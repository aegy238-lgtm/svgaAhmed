import {Film} from 'lucide-react';
import {type ReactNode, useCallback, useEffect, useRef, useState} from 'react';
import {useResilientVideo} from '../hooks/useResilientVideo';
import type {Gift} from '../types/gift';
import {computeGiftCoverTime} from '../utils/media';
import {
  getCachedCoverUrl,
  getMemoryCoverUrl,
  saveCachedCoverBlob,
} from '../utils/phoneCache';
import {
  acquireCoverSlot,
  hasLoadedCover,
  releaseCoverSlot,
  rememberLoadedCover,
} from '../utils/videoSpeedManager';

interface VideoFrameCoverProps {
  gift: Gift | null;
  playing?: boolean;
  lazy?: boolean;
  className?: string;
  placeholderClassName?: string;
  fallback?: ReactNode;
  onFrameReady?: () => void;
}

function isSameOriginSrc(src?: string): boolean {
  if (!src) return false;
  if (src.startsWith('blob:') || src.startsWith('/')) return true;
  if (typeof window === 'undefined') return false;
  try {
    return new URL(src).origin === window.location.origin;
  } catch {
    return false;
  }
}

function isCanvasMostlyBlack(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  try {
    const samples = [
      [0.25, 0.25],
      [0.5, 0.25],
      [0.75, 0.25],
      [0.25, 0.5],
      [0.5, 0.5],
      [0.75, 0.5],
      [0.25, 0.75],
      [0.5, 0.75],
      [0.75, 0.75],
    ];
    for (const [fx, fy] of samples) {
      const data = ctx.getImageData(
        Math.min(w - 1, Math.max(0, Math.floor(w * fx))),
        Math.min(h - 1, Math.max(0, Math.floor(h * fy))),
        1,
        1,
      ).data;
      if (data[0] + data[1] + data[2] > 28) {
        return false;
      }
    }
    return true;
  } catch {
    return false;
  }
}

export function VideoFrameCover({
  gift,
  playing = false,
  lazy = true,
  className = 'w-full h-full object-cover',
  placeholderClassName = '',
  fallback,
  onFrameReady,
}: VideoFrameCoverProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const playingRef = useRef(playing);
  const capturingRef = useRef(false);
  const retriedBlackFrameRef = useRef(false);

  const explicitCoverTime =
    typeof gift?.coverTime === 'number' && Number.isFinite(gift.coverTime) && gift.coverTime > 0
      ? gift.coverTime
      : null;
  const coverTimeRef = useRef(
    explicitCoverTime !== null ? computeGiftCoverTime(gift?.duration, explicitCoverTime) : 0,
  );
  const frameReadyRef = useRef(false);

  const [cachedCoverUrl, setCachedCoverUrl] = useState<string | null>(() =>
    gift ? getMemoryCoverUrl(gift.id) : null,
  );
  const [hasEntered, setHasEntered] = useState(!lazy);
  const [slotGranted, setSlotGranted] = useState(
    () => !lazy || (gift ? hasLoadedCover(gift.id) : false),
  );
  const [frameReady, setFrameReady] = useState(() =>
    Boolean(gift && getMemoryCoverUrl(gift.id)),
  );

  playingRef.current = playing;

  // Hydrate cover image immediately from phone CacheStorage if saved from an earlier visit
  useEffect(() => {
    if (!gift) {
      setCachedCoverUrl(null);
      return;
    }
    const syncMem = getMemoryCoverUrl(gift.id);
    if (syncMem) {
      setCachedCoverUrl(syncMem);
      frameReadyRef.current = true;
      setFrameReady(true);
      rememberLoadedCover(gift.id);
      return;
    }
    setCachedCoverUrl(null);
    let cancelled = false;
    void getCachedCoverUrl(gift.id).then((url) => {
      if (cancelled || !url) return;
      setCachedCoverUrl(url);
      frameReadyRef.current = true;
      setFrameReady(true);
      rememberLoadedCover(gift.id);
      onFrameReady?.();
    });
    return () => {
      cancelled = true;
    };
  }, [gift?.id]);

  useEffect(() => {
    if (!lazy) {
      setHasEntered(true);
      return;
    }
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setHasEntered(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setHasEntered(true);
          observer.disconnect();
        }
      },
      {rootMargin: '220px'},
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [lazy, gift?.id]);

  useEffect(() => {
    if (!gift) {
      setSlotGranted(false);
      return;
    }
    if (cachedCoverUrl && !playing) {
      setSlotGranted(false);
      return;
    }
    if (playing || hasLoadedCover(gift.id)) {
      setSlotGranted(true);
      return;
    }
    if (!hasEntered) {
      setSlotGranted(false);
      return;
    }
    const priority = lazy ? 1 : 0;
    return acquireCoverSlot(gift.id, priority, () => {
      setSlotGranted(true);
    });
  }, [gift?.id, hasEntered, playing, lazy, cachedCoverUrl]);

  // Only mount <video> when actively hovered/playing OR when cover image hasn't been cached yet
  const shouldEnableVideo =
    Boolean(gift) && (playing || (!cachedCoverUrl && hasEntered && slotGranted));

  const {activeSrc, failed, handleVideoError} = useResilientVideo({
    gift,
    enabled: shouldEnableVideo,
  });

  useEffect(() => {
    coverTimeRef.current =
      explicitCoverTime !== null ? computeGiftCoverTime(gift?.duration, explicitCoverTime) : 0;
    retriedBlackFrameRef.current = false;
    capturingRef.current = false;
    if (!cachedCoverUrl) {
      frameReadyRef.current = false;
      setFrameReady(false);
    }
  }, [gift?.id, gift?.duration, explicitCoverTime, activeSrc, cachedCoverUrl]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !activeSrc || failed || !shouldEnableVideo) return;

    if (playing) {
      video.preload = 'auto';
      if (video.readyState >= 1 && video.currentTime > 0.25) {
        try {
          video.currentTime = 0;
        } catch {
          // Ignore seek errors before metadata is ready
        }
      }
      void video.play().catch(() => {});
    } else {
      video.pause();
      if (explicitCoverTime !== null && video.readyState >= 1) {
        const target = coverTimeRef.current;
        if (Math.abs(video.currentTime - target) > 0.12) {
          try {
            video.currentTime = target;
          } catch {
            // Ignore seek errors before metadata is ready
          }
        }
      }
    }
  }, [playing, activeSrc, failed, shouldEnableVideo, explicitCoverTime]);

  const targetCoverSecond =
    explicitCoverTime !== null
      ? computeGiftCoverTime(gift?.duration, explicitCoverTime)
      : 0.05;
  const videoSrc =
    activeSrc && !activeSrc.startsWith('blob:') && !activeSrc.includes('#')
      ? `${activeSrc}#t=${targetCoverSecond}`
      : activeSrc;

  const markReady = useCallback(() => {
    if (gift) {
      rememberLoadedCover(gift.id);
    }
    if (!frameReadyRef.current) {
      frameReadyRef.current = true;
      setFrameReady(true);
      onFrameReady?.();
    }
  }, [gift, onFrameReady]);

  const tryCaptureCoverImage = useCallback(
    (video: HTMLVideoElement) => {
      if (!gift || cachedCoverUrl || capturingRef.current) return;
      if (video.videoWidth <= 0 || video.videoHeight <= 0) return;

      try {
        const targetW = 240;
        const targetH = Math.max(120, Math.round((video.videoHeight / video.videoWidth) * targetW));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.drawImage(video, 0, 0, targetW, targetH);

        // If first keyframe at t=0.05 is pure black fade-in, seek once to midpoint frame
        if (
          explicitCoverTime === null &&
          !retriedBlackFrameRef.current &&
          Number.isFinite(video.duration) &&
          video.duration > 0.6 &&
          isCanvasMostlyBlack(ctx, targetW, targetH)
        ) {
          retriedBlackFrameRef.current = true;
          try {
            video.currentTime = computeGiftCoverTime(video.duration);
          } catch {
            // Ignore seek failure
          }
          return;
        }

        capturingRef.current = true;
        canvas.toBlob(
          (blob) => {
            capturingRef.current = false;
            if (!blob) return;
            void saveCachedCoverBlob(gift.id, blob).then((url) => {
              if (url) {
                setCachedCoverUrl(url);
                markReady();
              }
            });
          },
          'image/webp',
          0.78,
        );
      } catch {
        capturingRef.current = false;
      }
    },
    [gift, cachedCoverUrl, explicitCoverTime, markReady],
  );

  return (
    <div ref={containerRef} className="relative w-full h-full overflow-hidden">
      {!gift || (failed && !cachedCoverUrl) || (shouldEnableVideo && !activeSrc && !cachedCoverUrl) ? (
        fallback ?? (
          <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-b from-[#0E1828] via-[#080E1A] to-[#04070D]">
            <Film className="w-5 h-5 text-slate-500" />
          </div>
        )
      ) : (
        <>
          {!frameReady && !cachedCoverUrl && (
            <div
              className={`absolute inset-0 bg-gradient-to-b from-[#0E1828] via-[#080E1A] to-[#04070D] animate-pulse ${placeholderClassName}`}
              aria-hidden="true"
            />
          )}

          {cachedCoverUrl && (
            <img
              src={cachedCoverUrl}
              alt=""
              loading="lazy"
              decoding="async"
              draggable={false}
              onContextMenu={(e) => e.preventDefault()}
              onDragStart={(e) => e.preventDefault()}
              className={`${className} bg-[#04070D] pointer-events-none select-none`}
            />
          )}

          {shouldEnableVideo && videoSrc && (
            <video
              ref={videoRef}
              key={`${gift.id}-${videoSrc}`}
              src={videoSrc}
              muted
              loop
              playsInline
              preload={playing ? 'auto' : 'metadata'}
              crossOrigin={isSameOriginSrc(videoSrc) ? 'anonymous' : undefined}
              controlsList="nodownload noplaybackrate"
              disablePictureInPicture
              onContextMenu={(e) => e.preventDefault()}
              onDragStart={(e) => e.preventDefault()}
              onLoadedMetadata={(e) => {
                const video = e.currentTarget;
                if (explicitCoverTime !== null) {
                  const realDuration =
                    Number.isFinite(video.duration) && video.duration > 0
                      ? video.duration
                      : gift.duration;
                  const target = computeGiftCoverTime(realDuration, explicitCoverTime);
                  coverTimeRef.current = target;
                  if (!playingRef.current && Math.abs(video.currentTime - target) > 0.12) {
                    try {
                      video.currentTime = target;
                    } catch {
                      // Ignore seek timing issues
                    }
                  }
                }
                if (playingRef.current) {
                  void video.play().catch(() => {});
                } else {
                  video.pause();
                  if (video.readyState >= 2) {
                    markReady();
                    tryCaptureCoverImage(video);
                  }
                }
              }}
              onLoadedData={(e) => {
                const video = e.currentTarget;
                if (!playingRef.current) {
                  video.pause();
                  tryCaptureCoverImage(video);
                }
                markReady();
              }}
              onSeeked={(e) => {
                const video = e.currentTarget;
                if (!playingRef.current) {
                  video.pause();
                  tryCaptureCoverImage(video);
                }
                markReady();
              }}
              onError={() => {
                releaseCoverSlot(gift.id);
                handleVideoError();
              }}
              className={`${
                cachedCoverUrl ? 'absolute inset-0 ' : ''
              }${className} bg-[#04070D] pointer-events-none select-none transition-opacity duration-150 ${
                frameReady ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}
        </>
      )}
    </div>
  );
}
