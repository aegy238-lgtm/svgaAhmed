import {Film} from 'lucide-react';
import {type ReactNode, useCallback, useEffect, useRef, useState} from 'react';
import {getEmbeddedCoverSync, loadEmbeddedCover} from '../data/embeddedCovers';
import {useResilientVideo} from '../hooks/useResilientVideo';
import type {Gift} from '../types/gift';
import {computeGiftCoverTime} from '../utils/media';
import {
  getCachedCoverUrl,
  getMemoryCoverUrl,
  getSameOriginCoverUrl,
  getStaticCoverUrl,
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
  const imgRef = useRef<HTMLImageElement | null>(null);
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

  const initialEmbedded = gift ? getEmbeddedCoverSync(gift.id) : null;
  const initialMemory = gift ? getMemoryCoverUrl(gift.id) : null;
  const frameReadyRef = useRef(Boolean(initialEmbedded || initialMemory));

  const [embeddedCoverUrl, setEmbeddedCoverUrl] = useState<string | null>(initialEmbedded);
  const [embeddedShardChecked, setEmbeddedShardChecked] = useState(() =>
    Boolean(initialEmbedded),
  );
  const [cachedCoverUrl, setCachedCoverUrl] = useState<string | null>(initialMemory);
  const [staticCoverFailed, setStaticCoverFailed] = useState(false);
  const [serverCoverFailed, setServerCoverFailed] = useState(false);
  const [hasEntered, setHasEntered] = useState(!lazy);
  const [slotGranted, setSlotGranted] = useState(
    () => !lazy || (gift ? hasLoadedCover(gift.id) : false),
  );
  const [frameReady, setFrameReady] = useState(() =>
    Boolean(initialEmbedded || initialMemory),
  );

  playingRef.current = playing;

  const clearRetryTimer = useCallback(() => {
    if (retryTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearRetryTimer, [clearRetryTimer]);

  // 1) Resolve cover directly from baked source-code shards first (zero network/black risk)
  // 2) Also hydrate from phone CacheStorage if locally captured
  useEffect(() => {
    setStaticCoverFailed(false);
    setServerCoverFailed(false);
    if (!gift) {
      setEmbeddedCoverUrl(null);
      setEmbeddedShardChecked(true);
      setCachedCoverUrl(null);
      return;
    }

    const syncEmbedded = getEmbeddedCoverSync(gift.id);
    if (syncEmbedded) {
      setEmbeddedCoverUrl(syncEmbedded);
      setEmbeddedShardChecked(true);
      frameReadyRef.current = true;
      setFrameReady(true);
      rememberLoadedCover(gift.id);
      return;
    }

    const syncMem = getMemoryCoverUrl(gift.id);
    if (syncMem) {
      setCachedCoverUrl(syncMem);
      setEmbeddedCoverUrl(null);
      setEmbeddedShardChecked(true);
      frameReadyRef.current = true;
      setFrameReady(true);
      rememberLoadedCover(gift.id);
      return;
    }

    setEmbeddedCoverUrl(null);
    setEmbeddedShardChecked(false);
    setCachedCoverUrl(null);

    let cancelled = false;
    void loadEmbeddedCover(gift.id).then((dataUri) => {
      if (cancelled) return;
      setEmbeddedShardChecked(true);
      if (dataUri) {
        setEmbeddedCoverUrl(dataUri);
        frameReadyRef.current = true;
        setFrameReady(true);
        rememberLoadedCover(gift.id);
        onFrameReady?.();
      }
    });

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

  // Only used if falling back all the way to <video> extraction (newly added unbaked gifts)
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

  const hasBakedOrCached = Boolean(embeddedCoverUrl || cachedCoverUrl);
  // Only try static /covers or /api/cover after confirming the gift is not in code shards
  const useStaticCoverImg =
    Boolean(gift) && embeddedShardChecked && !hasBakedOrCached && !staticCoverFailed;
  const useServerCoverImg =
    Boolean(gift) &&
    embeddedShardChecked &&
    !hasBakedOrCached &&
    staticCoverFailed &&
    !serverCoverFailed &&
    isCoverProxyLikelyAvailable();

  const needsVideoFallback =
    Boolean(gift) &&
    !playing &&
    embeddedShardChecked &&
    !hasBakedOrCached &&
    staticCoverFailed &&
    (!isCoverProxyLikelyAvailable() || serverCoverFailed);

  useEffect(() => {
    if (!gift || (!playing && !needsVideoFallback)) {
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
  }, [gift?.id, hasEntered, playing, lazy, needsVideoFallback]);

  const shouldEnableVideo =
    Boolean(gift) && (playing || (needsVideoFallback && hasEntered && slotGranted));

  const {activeSrc, failed, handleVideoError, markPlaybackStarted} = useResilientVideo({
    gift,
    enabled: shouldEnableVideo,
  });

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

  const staticCoverSrc =
    gift && useStaticCoverImg
      ? explicitCoverTime !== null
        ? `${getStaticCoverUrl(gift)}?t=${Number(explicitCoverTime.toFixed(2))}`
        : getStaticCoverUrl(gift)
      : undefined;
  const serverCoverSrc =
    gift && useServerCoverImg ? getSameOriginCoverUrl(gift) : undefined;
  const imgSrc = embeddedCoverUrl || cachedCoverUrl || staticCoverSrc || serverCoverSrc;

  useEffect(() => {
    clearRetryTimer();
    coverTimeRef.current =
      explicitCoverTime !== null ? computeGiftCoverTime(gift?.duration, explicitCoverTime) : 0;
    retryStageRef.current = 0;
    capturingRef.current = false;
    if (!hasBakedOrCached) {
      const el = imgRef.current;
      if (el && el.complete && el.naturalWidth > 0) {
        frameReadyRef.current = true;
        setFrameReady(true);
      } else {
        frameReadyRef.current = false;
        setFrameReady(false);
      }
    }
  }, [
    gift?.id,
    gift?.duration,
    explicitCoverTime,
    activeSrc,
    hasBakedOrCached,
    imgSrc,
    clearRetryTimer,
  ]);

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

  const tryCaptureCoverImage = useCallback(
    (video: HTMLVideoElement) => {
      if (!gift || hasBakedOrCached || capturingRef.current || playingRef.current) return;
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

        if (!check.hasPixels || !check.isBright) {
          const stage = retryStageRef.current;
          if (stage === 0) {
            retryStageRef.current = 1;
            clearRetryTimer();
            retryTimerRef.current = window.setTimeout(() => {
              if (videoRef.current === video && !playingRef.current && !hasBakedOrCached) {
                tryCaptureCoverImage(video);
              }
            }, 90);
            return;
          }
          if (stage === 1 && Number.isFinite(video.duration) && video.duration > 0.6) {
            retryStageRef.current = 2;
            try {
              video.currentTime = computeGiftCoverTime(video.duration);
            } catch {
              // Ignore seek failure
            }
            return;
          }
          if (stage === 2 && Number.isFinite(video.duration) && video.duration > 0.3) {
            retryStageRef.current = 3;
            try {
              video.currentTime = Math.min(0.2, video.duration * 0.2);
            } catch {
              // Ignore seek failure
            }
            return;
          }

          if (check.hasPixels) {
            markReady();
          }
          return;
        }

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
    [gift, hasBakedOrCached, clearRetryTimer, markReady],
  );

  return (
    <div ref={containerRef} className="relative w-full h-full overflow-hidden">
      {!gift ||
      (failed && !imgSrc) ||
      (shouldEnableVideo && !activeSrc && !imgSrc) ? (
        fallback ?? (
          <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-b from-[#132238] via-[#0B1525] to-[#070D18]">
            <Film className="w-5 h-5 text-slate-500" />
          </div>
        )
      ) : (
        <>
          {!frameReady && !hasBakedOrCached && (
            <div
              className={`absolute inset-0 bg-gradient-to-b from-[#132238] via-[#0B1525] to-[#070D18] animate-pulse ${placeholderClassName}`}
              aria-hidden="true"
            />
          )}

          {imgSrc && (
            <img
              ref={imgRef}
              src={imgSrc}
              alt=""
              loading={lazy ? 'lazy' : 'eager'}
              decoding={embeddedCoverUrl ? 'sync' : 'async'}
              fetchPriority={lazy ? 'auto' : 'high'}
              draggable={false}
              onLoad={(e) => {
                if (e.currentTarget.naturalWidth > 0) {
                  markReady();
                } else if (!hasBakedOrCached) {
                  if (!staticCoverFailed && staticCoverSrc) {
                    setStaticCoverFailed(true);
                  } else if (serverCoverSrc) {
                    setServerCoverFailed(true);
                  }
                }
              }}
              onError={() => {
                if (embeddedCoverUrl) {
                  setEmbeddedCoverUrl(null);
                } else if (!cachedCoverUrl) {
                  if (!staticCoverFailed && staticCoverSrc) {
                    setStaticCoverFailed(true);
                  } else if (serverCoverSrc) {
                    setServerCoverFailed(true);
                  }
                }
              }}
              onContextMenu={(e) => e.preventDefault()}
              onDragStart={(e) => e.preventDefault()}
              className={`relative z-[1] ${className} bg-transparent pointer-events-none select-none`}
            />
          )}

          {shouldEnableVideo && activeSrc && (
            <video
              ref={videoRef}
              key={`${gift.id}-${activeSrc}`}
              src={activeSrc}
              poster={imgSrc}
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
                markPlaybackStarted();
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
                markPlaybackStarted();
                const video = e.currentTarget;
                if (playingRef.current) {
                  markReady();
                  return;
                }
                if (!hasBakedOrCached && !frameReadyRef.current) {
                  video.pause();
                  tryCaptureCoverImage(video);
                }
              }}
              onPlaying={() => {
                markPlaybackStarted();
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
                imgSrc ? 'absolute inset-0 z-[2] ' : ''
              }${className} bg-transparent pointer-events-none select-none transition-opacity duration-150 ${
                frameReady ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}
        </>
      )}
    </div>
  );
}
