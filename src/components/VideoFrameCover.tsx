import {Film} from 'lucide-react';
import {type ReactNode, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {useResilientVideo} from '../hooks/useResilientVideo';
import type {Gift} from '../types/gift';
import {computeGiftCoverTime} from '../utils/media';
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

function appendMediaFragment(src: string, coverTime: number): string {
  if (!src || src.startsWith('blob:') || src.includes('#')) return src;
  return `${src}#t=${coverTime}`;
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
  const seekIssuedRef = useRef(false);
  const safetyTimerRef = useRef<number | null>(null);

  const explicitCoverTime =
    typeof gift?.coverTime === 'number' && Number.isFinite(gift.coverTime) && gift.coverTime > 0
      ? gift.coverTime
      : null;

  const initialCoverTime = useMemo(
    () => computeGiftCoverTime(gift?.duration, explicitCoverTime),
    [gift?.duration, explicitCoverTime],
  );
  const coverTimeRef = useRef(initialCoverTime);
  const frameReadyRef = useRef(false);

  const [hasEntered, setHasEntered] = useState(!lazy);
  const [slotGranted, setSlotGranted] = useState(
    () => !lazy || (gift ? hasLoadedCover(gift.id) : false),
  );
  const [frameReady, setFrameReady] = useState(false);

  playingRef.current = playing;

  const clearSafetyTimer = useCallback(() => {
    if (safetyTimerRef.current !== null && typeof window !== 'undefined') {
      window.clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearSafetyTimer, [clearSafetyTimer]);

  // Reset state whenever gift changes
  useEffect(() => {
    clearSafetyTimer();
    seekIssuedRef.current = false;
    coverTimeRef.current = initialCoverTime;
    frameReadyRef.current = false;
    setFrameReady(false);
  }, [gift?.id, initialCoverTime, clearSafetyTimer]);

  // Viewport intersection observer for lazy grid/drawer cards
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
      {rootMargin: '380px'},
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [lazy, gift?.id]);

  // Concurrency slot limiter so visible cards load frames crisply without saturating mobile/desktop connections
  useEffect(() => {
    if (!gift) {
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
  }, [gift?.id, hasEntered, playing, lazy]);

  const shouldEnableVideo = Boolean(gift) && (playing || (hasEntered && slotGranted));

  const {activeSrc, failed, handleVideoError, markPlaybackStarted} = useResilientVideo({
    gift,
    enabled: shouldEnableVideo,
  });

  const videoSrc = useMemo(
    () => (activeSrc ? appendMediaFragment(activeSrc, initialCoverTime) : undefined),
    [activeSrc, initialCoverTime],
  );

  const revealFrame = useCallback(() => {
    clearSafetyTimer();
    if (gift) {
      rememberLoadedCover(gift.id);
    }
    if (!frameReadyRef.current) {
      frameReadyRef.current = true;
      setFrameReady(true);
      onFrameReady?.();
    }
  }, [gift, onFrameReady, clearSafetyTimer]);

  const revealAfterPaint = useCallback(() => {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        revealFrame();
      });
    } else {
      revealFrame();
    }
  }, [revealFrame]);

  // Handle hover play / pause-return-to-cover-frame cleanly without reloading src
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !videoSrc || failed || !shouldEnableVideo) return;

    if (playing) {
      video.preload = 'auto';
      seekIssuedRef.current = false;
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
      if (video.readyState >= 1) {
        const target = coverTimeRef.current;
        if (Math.abs(video.currentTime - target) > 0.2) {
          seekIssuedRef.current = true;
          try {
            video.currentTime = target;
          } catch {
            seekIssuedRef.current = false;
          }
        }
      }
    }
  }, [playing, videoSrc, failed, shouldEnableVideo]);

  return (
    <div ref={containerRef} className="relative w-full h-full overflow-hidden bg-[#070D18]">
      {!gift || failed || (shouldEnableVideo && !videoSrc) ? (
        fallback ?? (
          <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-b from-[#132238] via-[#0B1525] to-[#070D18]">
            <Film className="w-5 h-5 text-slate-500" />
          </div>
        )
      ) : (
        <>
          {/* Polished dark-glass loading state until exact cover frame is decoded */}
          {!frameReady && (
            <div
              className={`absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-b from-[#0F1B2E] via-[#09111F] to-[#050912] ${placeholderClassName}`}
              aria-hidden="true"
            >
              <div className="w-8 h-8 rounded-full border border-[#2DD4BF]/25 bg-[#2DD4BF]/[0.06] flex items-center justify-center animate-pulse">
                <Film className="w-3.5 h-3.5 text-[#2DD4BF]/60" />
              </div>
            </div>
          )}

          {shouldEnableVideo && videoSrc && (
            <video
              ref={videoRef}
              key={gift.id}
              src={videoSrc}
              muted
              loop
              playsInline
              preload={playing || !frameReady ? 'auto' : 'metadata'}
              controlsList="nodownload noplaybackrate"
              disablePictureInPicture
              onContextMenu={(e) => e.preventDefault()}
              onDragStart={(e) => e.preventDefault()}
              onLoadedMetadata={(e) => {
                const video = e.currentTarget;
                const realDuration =
                  Number.isFinite(video.duration) && video.duration > 0
                    ? video.duration
                    : gift.duration;
                const target = computeGiftCoverTime(realDuration, explicitCoverTime);
                coverTimeRef.current = target;

                if (playingRef.current) {
                  if (video.currentTime > 0.25) {
                    try {
                      video.currentTime = 0;
                    } catch {
                      // Ignore seek timing issues
                    }
                  }
                  void video.play().catch(() => {});
                  return;
                }

                video.pause();
                if (Math.abs(video.currentTime - target) > 0.22) {
                  seekIssuedRef.current = true;
                  try {
                    video.currentTime = target;
                  } catch {
                    seekIssuedRef.current = false;
                  }
                }

                // Safety guarantee: never leave a decoded video hidden if seeked event was coalesced
                clearSafetyTimer();
                if (typeof window !== 'undefined') {
                  safetyTimerRef.current = window.setTimeout(() => {
                    if (videoRef.current === video && video.readyState >= 2) {
                      revealAfterPaint();
                    }
                  }, 2200);
                }
              }}
              onLoadedData={(e) => {
                markPlaybackStarted();
                const video = e.currentTarget;
                if (playingRef.current) {
                  revealAfterPaint();
                  return;
                }
                video.pause();
                if (
                  !seekIssuedRef.current &&
                  Math.abs(video.currentTime - coverTimeRef.current) <= 0.35
                ) {
                  revealAfterPaint();
                } else if (Math.abs(video.currentTime - coverTimeRef.current) > 0.22) {
                  seekIssuedRef.current = true;
                  try {
                    video.currentTime = coverTimeRef.current;
                  } catch {
                    seekIssuedRef.current = false;
                    revealAfterPaint();
                  }
                }
              }}
              onCanPlay={(e) => {
                markPlaybackStarted();
                const video = e.currentTarget;
                if (playingRef.current) {
                  revealAfterPaint();
                  return;
                }
                if (
                  !frameReadyRef.current &&
                  !seekIssuedRef.current &&
                  Math.abs(video.currentTime - coverTimeRef.current) <= 0.35
                ) {
                  video.pause();
                  revealAfterPaint();
                }
              }}
              onPlaying={() => {
                markPlaybackStarted();
                if (playingRef.current) {
                  revealAfterPaint();
                }
              }}
              onSeeked={(e) => {
                const video = e.currentTarget;
                seekIssuedRef.current = false;
                if (playingRef.current) {
                  revealAfterPaint();
                  void video.play().catch(() => {});
                } else {
                  video.pause();
                  revealAfterPaint();
                }
              }}
              onError={() => {
                clearSafetyTimer();
                releaseCoverSlot(gift.id);
                handleVideoError();
              }}
              className={`${className} bg-transparent pointer-events-none select-none transition-opacity duration-300 ${
                frameReady ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}
        </>
      )}
    </div>
  );
}
