import {Film} from 'lucide-react';
import {type ReactNode, useEffect, useRef, useState} from 'react';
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
  const explicitCoverTime =
    typeof gift?.coverTime === 'number' && Number.isFinite(gift.coverTime) && gift.coverTime > 0
      ? gift.coverTime
      : null;
  const coverTimeRef = useRef(
    explicitCoverTime !== null ? computeGiftCoverTime(gift?.duration, explicitCoverTime) : 0,
  );
  const frameReadyRef = useRef(false);

  const [hasEntered, setHasEntered] = useState(!lazy);
  const [slotGranted, setSlotGranted] = useState(
    () => !lazy || (gift ? hasLoadedCover(gift.id) : false),
  );
  const [frameReady, setFrameReady] = useState(false);
  const [forceAutoPreload, setForceAutoPreload] = useState(false);

  playingRef.current = playing;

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
      {rootMargin: '180px'},
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [lazy, gift?.id]);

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

  const {activeSrc, failed, handleVideoError} = useResilientVideo({
    gift,
    enabled: shouldEnableVideo,
  });

  useEffect(() => {
    coverTimeRef.current =
      explicitCoverTime !== null ? computeGiftCoverTime(gift?.duration, explicitCoverTime) : 0;
    frameReadyRef.current = false;
    setFrameReady(false);
    setForceAutoPreload(false);
  }, [gift?.id, gift?.duration, explicitCoverTime, activeSrc]);

  // Fallback escalation: if metadata loaded without decoding a frame on mobile WebKit,
  // bump preload to auto briefly so the cover frame is guaranteed to render.
  useEffect(() => {
    if (!shouldEnableVideo || !activeSrc || frameReady || failed) return;
    const timer = window.setTimeout(() => {
      if (!frameReadyRef.current && videoRef.current && videoRef.current.readyState < 2) {
        setForceAutoPreload(true);
      }
    }, 900);
    return () => window.clearTimeout(timer);
  }, [shouldEnableVideo, activeSrc, frameReady, failed]);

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

  // Append lightweight #t= fragment so mobile browsers decode only the cover keyframe
  // while using preload="metadata" instead of downloading the entire MP4 upfront.
  const targetCoverSecond =
    explicitCoverTime !== null
      ? computeGiftCoverTime(gift?.duration, explicitCoverTime)
      : 0.05;
  const videoSrc =
    activeSrc && !activeSrc.startsWith('blob:') && !activeSrc.includes('#')
      ? `${activeSrc}#t=${targetCoverSecond}`
      : activeSrc;

  const markReady = () => {
    if (gift) {
      rememberLoadedCover(gift.id);
    }
    if (!frameReadyRef.current) {
      frameReadyRef.current = true;
      setFrameReady(true);
      onFrameReady?.();
    }
  };

  return (
    <div ref={containerRef} className="relative w-full h-full overflow-hidden">
      {!gift || failed || (shouldEnableVideo && !activeSrc) ? (
        fallback ?? (
          <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-b from-[#0E1828] via-[#080E1A] to-[#04070D]">
            <Film className="w-5 h-5 text-slate-500" />
          </div>
        )
      ) : (
        <>
          {!frameReady && (
            <div
              className={`absolute inset-0 bg-gradient-to-b from-[#0E1828] via-[#080E1A] to-[#04070D] animate-pulse ${placeholderClassName}`}
              aria-hidden="true"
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
              preload={playing || forceAutoPreload ? 'auto' : 'metadata'}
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
                  }
                }
              }}
              onLoadedData={(e) => {
                const video = e.currentTarget;
                if (!playingRef.current) {
                  video.pause();
                }
                markReady();
              }}
              onSeeked={(e) => {
                const video = e.currentTarget;
                if (!playingRef.current) {
                  video.pause();
                }
                markReady();
              }}
              onError={() => {
                releaseCoverSlot(gift.id);
                handleVideoError();
              }}
              className={`${className} bg-[#04070D] pointer-events-none select-none transition-opacity duration-150 ${
                frameReady ? 'opacity-100' : 'opacity-0'
              }`}
            />
          )}
        </>
      )}
    </div>
  );
}
