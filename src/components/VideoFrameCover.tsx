import {Film} from 'lucide-react';
import {type ReactNode, useCallback, useEffect, useRef, useState} from 'react';
import {useResilientVideo} from '../hooks/useResilientVideo';
import type {Gift} from '../types/gift';
import {computeGiftCoverTime} from '../utils/media';
import {
  getCachedCoverUrl,
  getMemoryCoverUrl,
  getSameOriginCoverUrl,
  isCoverProxyLikelyAvailable,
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

interface CanvasFrameCheck {
  hasPixels: boolean;
  isBright: boolean;
}

function inspectCanvasFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
): CanvasFrameCheck {
  try {
    const imgData = ctx.getImageData(0, 0, w, h).data;
    const cols = 10;
    const rows = 10;
    let totalSamples = 0;
    let brightSamples = 0;
    let opaqueSamples = 0;

    for (let r = 0; r < rows; r += 1) {
      const y = Math.min(h - 1, Math.floor(((r + 0.5) / rows) * h));
      for (let c = 0; c < cols; c += 1) {
        const x = Math.min(w - 1, Math.floor(((c + 0.5) / cols) * w));
        const idx = (y * w + x) * 4;
        const lum = imgData[idx] + imgData[idx + 1] + imgData[idx + 2];
        const alpha = imgData[idx + 3];
        totalSamples += 1;
        if (alpha > 10) opaqueSamples += 1;
        if (alpha > 10 && lum > 36) brightSamples += 1;
      }
    }

    return {
      hasPixels: opaqueSamples > 0,
      isBright: totalSamples > 0 && brightSamples / totalSamples >= 0.03,
    };
  } catch {
    return {hasPixels: false, isBright: false};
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
  const retryStageRef = useRef(0);
  const retryTimerRef = useRef<number | null>(null);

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
  const [serverCoverFailed, setServerCoverFailed] = useState(false);
  const [hasEntered, setHasEntered] = useState(!lazy);
  const [slotGranted, setSlotGranted] = useState(
    () => !lazy || (gift ? hasLoadedCover(gift.id) : false),
  );
  const [frameReady, setFrameReady] = useState(() =>
    Boolean(gift && getMemoryCoverUrl(gift.id)),
  );

  playingRef.current = playing;

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearRetryTimer, [clearRetryTimer]);

  // Hydrate cover image immediately from phone CacheStorage (v2)
  useEffect(() => {
    setServerCoverFailed(false);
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
      {rootMargin: '260px'},
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [lazy, gift?.id]);

  const useServerCoverImg =
    Boolean(gift) &&
    !cachedCoverUrl &&
    !serverCoverFailed &&
    !playing &&
    hasEntered &&
    isCoverProxyLikelyAvailable();

  useEffect(() => {
    if (!gift || useServerCoverImg) {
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
  }, [gift?.id, hasEntered, playing, lazy, cachedCoverUrl, useServerCoverImg]);

  // Mount <video> ONLY when hovered/playing OR when neither local CacheStorage nor server WebP cover is available
  const shouldEnableVideo =
    Boolean(gift) &&
    (playing || (!cachedCoverUrl && !useServerCoverImg && hasEntered && slotGranted));

  const {activeSrc, failed, handleVideoError} = useResilientVideo({
    gift,
    enabled: shouldEnableVideo,
  });

  useEffect(() => {
    clearRetryTimer();
    coverTimeRef.current =
      explicitCoverTime !== null ? computeGiftCoverTime(gift?.duration, explicitCoverTime) : 0;
    retryStageRef.current = 0;
    capturingRef.current = false;
    if (!cachedCoverUrl && !useServerCoverImg) {
      frameReadyRef.current = false;
      setFrameReady(false);
    }
  }, [gift?.id, gift?.duration, explicitCoverTime, activeSrc, cachedCoverUrl, useServerCoverImg, clearRetryTimer]);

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
      if (!gift || cachedCoverUrl || capturingRef.current || playingRef.current) return;
      if (video.seeking || video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
        return;
      }

      try {
        const targetW = 240;
        const targetH = Math.max(120, Math.round((video.videoHeight / video.videoWidth) * targetW));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.drawImage(video, 0, 0, targetW, targetH);
        const check = inspectCanvasFrame(ctx, targetW, targetH);

        // Reject undecoded/black frames — NEVER mark ready or poison CacheStorage with a black frame
        if (!check.hasPixels || !check.isBright) {
          const stage = retryStageRef.current;
          if (stage === 0) {
            // Stage 0: Wait briefly for GPU video surface flush at current frame
            retryStageRef.current = 1;
            clearRetryTimer();
            retryTimerRef.current = window.setTimeout(() => {
              if (videoRef.current === video && !playingRef.current && !cachedCoverUrl) {
                tryCaptureCoverImage(video);
              }
            }, 90);
            return;
          }
          if (stage === 1 && Number.isFinite(video.duration) && video.duration > 0.6) {
            // Stage 1: Seek to interior midpoint frame
            retryStageRef.current = 2;
            try {
              video.currentTime = computeGiftCoverTime(video.duration);
            } catch {
              // Ignore seek failure
            }
            return;
          }
          if (stage === 2 && Number.isFinite(video.duration) && video.duration > 0.3) {
            // Stage 2: Seek to early frame (0.2s)
            retryStageRef.current = 3;
            try {
              video.currentTime = Math.min(0.2, video.duration * 0.2);
            } catch {
              // Ignore seek failure
            }
            return;
          }

          // After exhausting retries: show <video> only if pixels were actually painted, but NEVER cache a black blob
          if (check.hasPixels) {
            markReady();
          }
          return;
        }

        // Verified bright frame! Show immediately and persist as lightweight WebP cover
        markReady();
        capturingRef.current = true;
        canvas.toBlob(
          (blob) => {
            capturingRef.current = false;
            if (!blob || blob.size < 120) return;
            void saveCachedCoverBlob(gift.id, blob).then((url) => {
              if (url) {
                setCachedCoverUrl(url);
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
    [gift, cachedCoverUrl, clearRetryTimer, markReady],
  );

  const serverCoverSrc = gift && useServerCoverImg ? getSameOriginCoverUrl(gift) : undefined;
  const imgSrc = cachedCoverUrl || serverCoverSrc;

  return (
    <div ref={containerRef} className="relative w-full h-full overflow-hidden">
      {!gift ||
      (failed && !imgSrc) ||
      (shouldEnableVideo && !activeSrc && !imgSrc) ? (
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

          {imgSrc && (
            <img
              src={imgSrc}
              alt=""
              decoding="async"
              draggable={false}
              onLoad={(e) => {
                if (e.currentTarget.naturalWidth > 0) {
                  markReady();
                } else if (!cachedCoverUrl && serverCoverSrc) {
                  setServerCoverFailed(true);
                }
              }}
              onError={() => {
                if (!cachedCoverUrl && serverCoverSrc) {
                  setServerCoverFailed(true);
                }
              }}
              onContextMenu={(e) => e.preventDefault()}
              onDragStart={(e) => e.preventDefault()}
              className={`${className} bg-[#04070D] pointer-events-none select-none transition-opacity duration-150 ${
                frameReady || cachedCoverUrl ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}

          {shouldEnableVideo && activeSrc && (
            <video
              ref={videoRef}
              key={`${gift.id}-${activeSrc}`}
              src={activeSrc}
              muted
              loop
              playsInline
              preload="auto"
              crossOrigin={isSameOriginSrc(activeSrc) ? 'anonymous' : undefined}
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
                    return;
                  }
                }
                if (playingRef.current) {
                  void video.play().catch(() => {});
                } else if (!video.seeking && video.readyState >= 2) {
                  video.pause();
                  tryCaptureCoverImage(video);
                }
              }}
              onLoadedData={(e) => {
                const video = e.currentTarget;
                if (playingRef.current) {
                  markReady();
                  return;
                }
                if (explicitCoverTime !== null && Math.abs(video.currentTime - coverTimeRef.current) > 0.15) {
                  return;
                }
                video.pause();
                tryCaptureCoverImage(video);
              }}
              onCanPlay={(e) => {
                const video = e.currentTarget;
                if (playingRef.current) {
                  markReady();
                  return;
                }
                if (!cachedCoverUrl && !frameReadyRef.current) {
                  video.pause();
                  tryCaptureCoverImage(video);
                }
              }}
              onPlaying={() => {
                if (playingRef.current) {
                  markReady();
                }
              }}
              onSeeked={(e) => {
                const video = e.currentTarget;
                if (!playingRef.current) {
                  video.pause();
                  tryCaptureCoverImage(video);
                } else {
                  markReady();
                }
              }}
              onError={() => {
                releaseCoverSlot(gift.id);
                handleVideoError();
              }}
              className={`${
                imgSrc ? 'absolute inset-0 ' : ''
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
