import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import {getEmbeddedCoverSync, loadEmbeddedCover} from '../data/embeddedCovers';
import {useResilientVideo} from '../hooks/useResilientVideo';
import type {AppLanguage, Gift} from '../types/gift';
import {
  downloadGiftMp4,
  getGiftBackendDownloadUrl,
  isDownloadProxyKnownAvailable,
  probeBackendDownloadSupport,
} from '../utils/download';
import {copyToClipboard, formatBytes, inferGiftFormat} from '../utils/media';
import {
  getPreferredPlayUrl,
  getSameOriginStreamUrl,
  isStreamProxyLikelyAvailable,
} from '../utils/phoneCache';
import {pauseOtherWarmVideos, setUrgentPlaybackLock, warmVideoUrl} from '../utils/videoSpeedManager';
import {SvgaPreview} from './SvgaPreview';

interface PhoneLightboxModalProps {
  gifts: Gift[];
  currentIndex: number | null;
  categoryMap: Map<string, string>;
  lang: AppLanguage;
  boxIds: Set<string>;
  canShowDashboard: boolean;
  mergingIds: Set<string>;
  onClose: () => void;
  onChangeIndex: (nextIndex: number) => void;
  onToggleBox: (gift: Gift) => void;
  onMergeGift: (gift: Gift) => void;
  onOpenDashboard?: () => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export function PhoneLightboxModal({
  gifts,
  currentIndex,
  categoryMap,
  lang,
  boxIds,
  canShowDashboard,
  mergingIds,
  onClose,
  onChangeIndex,
  onToggleBox,
  onMergeGift,
  onOpenDashboard,
  onNotify,
}: PhoneLightboxModalProps) {
  const isAr = lang === 'ar';
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoReady, setIsVideoReady] = useState(false);
  const [showSlowSpinner, setShowSlowSpinner] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [proxyReady, setProxyReady] = useState<boolean>(() => isDownloadProxyKnownAvailable());
  const [nonVideoFailed, setNonVideoFailed] = useState(false);
  const [imgAttempt, setImgAttempt] = useState(0);
  const [svgaRestartKey, setSvgaRestartKey] = useState(0);
  const shouldAutoPlayRef = useRef(true);

  const gift =
    currentIndex !== null && currentIndex >= 0 && currentIndex < gifts.length
      ? gifts[currentIndex]
      : null;

  const giftFormat = gift ? inferGiftFormat(gift.videoUrl, gift.format) : 'mp4';
  const isImageGift = giftFormat === 'png' || giftFormat === 'webp';
  const isSvgaGift = giftFormat === 'svga';
  const isMp4Gift = !isImageGift && !isSvgaGift;

  const [posterSrc, setPosterSrc] = useState<string | undefined>(() =>
    gift ? getEmbeddedCoverSync(gift.id) || undefined : undefined,
  );

  useEffect(() => {
    setNonVideoFailed(false);
    setImgAttempt(0);
    setSvgaRestartKey(0);
    if (!gift) {
      setPosterSrc(undefined);
      return;
    }
    const syncCover = getEmbeddedCoverSync(gift.id);
    if (syncCover) {
      setPosterSrc(syncCover);
    } else {
      setPosterSrc(undefined);
      let cancelled = false;
      void loadEmbeddedCover(gift.id).then((uri) => {
        if (!cancelled && uri) setPosterSrc(uri);
      });
      return () => {
        cancelled = true;
      };
    }
  }, [gift?.id]);

  useEffect(() => {
    if (!gift || isDownloadProxyKnownAvailable()) return;
    probeBackendDownloadSupport(gift.id).then(setProxyReady);
  }, [gift?.id]);

  const {
    activeSrc: mp4ActiveSrc,
    isRecovering: mp4Recovering,
    failed: mp4Unavailable,
    handleVideoError,
    markPlaybackStarted,
  } = useResilientVideo({gift, enabled: Boolean(gift) && isMp4Gift});

  const imageCandidates = useMemo(() => {
    if (!gift || !isImageGift) return [];
    const list = [
      gift.videoUrl,
      isStreamProxyLikelyAvailable() ? getSameOriginStreamUrl(gift.id) : undefined,
      gift.fallbackVideoUrl,
    ].filter((u): u is string => Boolean(u && u.trim()));
    return Array.from(new Set(list));
  }, [gift?.id, gift?.videoUrl, gift?.fallbackVideoUrl, isImageGift]);

  const activeImageSrc =
    imgAttempt < imageCandidates.length ? imageCandidates[imgAttempt] : undefined;

  const activeSrc = isMp4Gift ? mp4ActiveSrc : isImageGift ? activeImageSrc : gift?.videoUrl;
  const isRecovering = isMp4Gift ? mp4Recovering : false;
  const videoUnavailable = isMp4Gift
    ? mp4Unavailable
    : isImageGift
      ? nonVideoFailed || !activeImageSrc
      : nonVideoFailed || !gift;

  const hasPrev = currentIndex !== null && currentIndex > 0;
  const hasNext = currentIndex !== null && currentIndex < gifts.length - 1;

  const goPrev = () => {
    if (hasPrev && currentIndex !== null) onChangeIndex(currentIndex - 1);
  };
  const goNext = () => {
    if (hasNext && currentIndex !== null) onChangeIndex(currentIndex + 1);
  };

  useEffect(() => {
    if (!gift) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowRight') {
        if (isAr) goPrev();
        else goNext();
      }
      if (e.key === 'ArrowLeft') {
        if (isAr) goNext();
        else goPrev();
      }
      if (e.key === ' ' && document.activeElement?.tagName !== 'BUTTON') {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [gift, currentIndex, gifts.length, isAr]);

  useEffect(() => {
    if (!gift) {
      setUrgentPlaybackLock(false);
      setIsVideoReady(false);
      setShowSlowSpinner(false);
      return;
    }
    shouldAutoPlayRef.current = true;
    setIsPlaying(true);
    const alreadyBuffered = isMp4Gift
      ? Boolean(videoRef.current && videoRef.current.readyState >= 2)
      : false;
    setIsVideoReady(alreadyBuffered);
    setShowSlowSpinner(false);
    setUrgentPlaybackLock(!alreadyBuffered);
    if (isMp4Gift) {
      pauseOtherWarmVideos(activeSrc);
    }

    if (alreadyBuffered) {
      return () => {
        setUrgentPlaybackLock(false);
      };
    }

    const slowTimer = window.setTimeout(() => {
      setShowSlowSpinner(true);
    }, 600);

    return () => {
      window.clearTimeout(slowTimer);
      setUrgentPlaybackLock(false);
    };
  }, [gift?.id, activeSrc, isMp4Gift]);

  // Gently pre-warm ONLY immediate neighbor gifts after current gift starts playing
  useEffect(() => {
    if (!gift || currentIndex === null || !isVideoReady) return;
    const next1 = gifts[currentIndex + 1];
    const prev1 = gifts[currentIndex - 1];
    const t1 =
      next1 && inferGiftFormat(next1.videoUrl, next1.format) === 'mp4'
        ? window.setTimeout(() => {
            warmVideoUrl(getPreferredPlayUrl(next1));
          }, 180)
        : null;
    const t2 =
      prev1 && inferGiftFormat(prev1.videoUrl, prev1.format) === 'mp4'
        ? window.setTimeout(() => {
            warmVideoUrl(getPreferredPlayUrl(prev1));
          }, 420)
        : null;

    return () => {
      if (t1 !== null) window.clearTimeout(t1);
      if (t2 !== null) window.clearTimeout(t2);
    };
  }, [gift?.id, currentIndex, gifts, isVideoReady]);

  const tryAutoPlay = () => {
    if (!isMp4Gift) return;
    const video = videoRef.current;
    if (!video || !shouldAutoPlayRef.current) return;
    const p = video.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        setIsPlaying(true);
      }).catch(() => {
        video.muted = true;
        setIsMuted(true);
        const mutedPlay = video.play();
        if (mutedPlay && typeof mutedPlay.then === 'function') {
          mutedPlay
            .then(() => setIsPlaying(true))
            .catch(() => setIsPlaying(false));
        }
      });
    }
  };

  useEffect(() => {
    if (!gift || !isMp4Gift || !activeSrc || videoUnavailable || !videoRef.current) return;
    tryAutoPlay();
  }, [gift?.id, isMp4Gift, activeSrc, videoUnavailable]);

  if (!gift || currentIndex === null) return null;

  const inBox = boxIds.has(gift.id);
  const isMerging = mergingIds.has(gift.id);
  const categoryName = categoryMap.get(gift.categoryId) || (isAr ? 'هدايا' : 'Gifts');

  const togglePlay = () => {
    if (isSvgaGift) {
      setIsPlaying((prev) => !prev);
      return;
    }
    if (!isMp4Gift) return;
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      shouldAutoPlayRef.current = true;
      video.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      shouldAutoPlayRef.current = false;
      video.pause();
      setIsPlaying(false);
    }
  };

  const handleRestart = () => {
    if (isSvgaGift) {
      setSvgaRestartKey((k) => k + 1);
      setIsPlaying(true);
      return;
    }
    if (!isMp4Gift) return;
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = 0;
    video.play().then(() => setIsPlaying(true)).catch(() => {});
  };

  const handleCopyId = async () => {
    const ok = await copyToClipboard(gift.id);
    if (ok) {
      setCopiedId(true);
      onNotify('info', isAr ? `تم نسخ الكود ${gift.id}` : `Copied ${gift.id}`);
      window.setTimeout(() => setCopiedId(false), 1500);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#03050B]/95 backdrop-blur-xs flex items-start md:items-center justify-center pt-14 pb-8 px-4 sm:p-8 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="phone-lightbox-id"
      onClick={onClose}
    >
      {/* Top Close Button */}
      <button
        type="button"
        onClick={onClose}
        className="fixed top-3.5 end-3.5 sm:top-5 sm:end-5 z-20 w-10 h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-white/[0.14] text-slate-200 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
        aria-label={isAr ? 'إغلاق المعاينة' : 'Close preview'}
      >
        <X className="w-5 h-5" />
      </button>

      {/* Main Centered Two-Column Showcase */}
      <div
        className="relative w-full max-w-4xl grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-8 md:gap-12 items-center my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Phone Mockup Stage with Orbital Glow */}
        <div className="md:col-span-6 relative flex items-center justify-center py-1 sm:py-4">
          {/* Subtle Orbital Rings behind Phone */}
          <div
            className="pointer-events-none absolute w-[260px] sm:w-[360px] h-[120px] sm:h-[160px] rounded-full phone-orbital-ring -rotate-12 opacity-60"
            aria-hidden="true"
          />
          <div
            className="pointer-events-none absolute w-[220px] sm:w-[290px] h-[220px] sm:h-[290px] rounded-full bg-[#2DD4BF]/12 blur-[70px]"
            aria-hidden="true"
          />

          {/* Smartphone Bezel */}
          <div className="relative z-10 w-[212px] sm:w-[292px] h-[392px] sm:h-[570px] rounded-[34px] sm:rounded-[42px] p-2 sm:p-2.5 bg-gradient-to-b from-[#202D40] via-[#101826] to-[#0A101B] border border-white/[0.18] shadow-[0_30px_90px_rgba(0,0,0,0.9),0_0_60px_rgba(45,212,191,0.14)]">
            {/* Dynamic Island */}
            <div className="absolute top-3 sm:top-4 left-1/2 -translate-x-1/2 z-20 w-16 sm:w-20 h-3.5 sm:h-4 rounded-full bg-black border border-white/[0.08]" />

            {/* Phone Screen */}
            <div
              onClick={() => {
                if (!videoUnavailable) togglePlay();
              }}
              onContextMenu={(e) => e.preventDefault()}
              className="relative w-full h-full rounded-[29px] sm:rounded-[33px] overflow-hidden bg-[#04070D] cursor-pointer select-none"
            >
              {isRecovering ? (
                <div className="relative w-full h-full flex flex-col items-center justify-center bg-[#04070D]">
                  {posterSrc && (
                    <img
                      src={posterSrc}
                      alt=""
                      className="absolute inset-0 w-full h-full object-contain"
                    />
                  )}
                  <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-10 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-black/70 border border-[#2DD4BF]/30 backdrop-blur-md">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2DD4BF]" />
                  </div>
                </div>
              ) : videoUnavailable || !activeSrc ? (
                <div className="relative w-full h-full flex flex-col items-center justify-center bg-[#04070D]">
                  <div className="relative z-10 mx-4 p-4 rounded-2xl bg-[#070B14]/90 border border-amber-400/35 text-center space-y-2.5 backdrop-blur-md">
                    <div className="w-10 h-10 mx-auto rounded-full bg-amber-400/15 text-amber-300 flex items-center justify-center">
                      <AlertTriangle className="w-5 h-5" />
                    </div>
                    <p className="text-xs font-bold text-amber-200">
                      {isAr
                        ? 'ملف الفيديو (MP4) غير متوفر حالياً'
                        : 'Video file (MP4) is missing'}
                    </p>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      {isAr
                        ? 'تعذر تشغيل ملف الفيديو من الخادم حالياً.'
                        : 'Could not play this MP4 asset from the server.'}
                    </p>
                    {canShowDashboard && onOpenDashboard && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onClose();
                          onOpenDashboard();
                        }}
                        className="mt-1 h-8 px-3 rounded-lg accent-gradient-bg text-[#04120F] text-[11px] font-bold cursor-pointer"
                      >
                        {isAr ? 'استعادة MP4 من لوحة التحكم' : 'Restore MP4 in Dashboard'}
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  {!isVideoReady && posterSrc && (
                    <img
                      src={posterSrc}
                      alt=""
                      className="pointer-events-none absolute inset-0 z-[1] w-full h-full object-contain bg-[#04070D]"
                    />
                  )}
                  {!isVideoReady && showSlowSpinner && (
                    <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 z-10 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/65 border border-[#2DD4BF]/30 backdrop-blur-sm">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2DD4BF]" />
                    </div>
                  )}
                  {isImageGift && activeImageSrc ? (
                    <img
                      key={`${gift.id}-${activeImageSrc}`}
                      src={activeImageSrc}
                      alt={gift.name}
                      draggable={false}
                      onContextMenu={(e) => e.preventDefault()}
                      onDragStart={(e) => e.preventDefault()}
                      onLoad={() => {
                        setIsVideoReady(true);
                        setShowSlowSpinner(false);
                        setUrgentPlaybackLock(false);
                      }}
                      onError={() => {
                        if (imgAttempt + 1 < imageCandidates.length) {
                          setImgAttempt((idx) => idx + 1);
                        } else {
                          setUrgentPlaybackLock(false);
                          setNonVideoFailed(true);
                        }
                      }}
                      className={`relative z-[2] w-full h-full object-contain bg-transparent pointer-events-none select-none transition-opacity duration-150 ${
                        isVideoReady ? 'opacity-100' : 'opacity-0'
                      }`}
                    />
                  ) : isSvgaGift ? (
                    <div
                      className={`relative z-[2] w-full h-full transition-opacity duration-150 ${
                        isVideoReady ? 'opacity-100' : 'opacity-0'
                      }`}
                    >
                      <SvgaPreview
                        key={`${gift.id}-${svgaRestartKey}`}
                        gift={gift}
                        playing={isPlaying}
                        enabled
                        contentMode="AspectFit"
                        onReady={() => {
                          setIsVideoReady(true);
                          setShowSlowSpinner(false);
                          setUrgentPlaybackLock(false);
                        }}
                        onError={() => {
                          setUrgentPlaybackLock(false);
                          setNonVideoFailed(true);
                        }}
                      />
                    </div>
                  ) : (
                    <video
                      ref={videoRef}
                      key={gift.id}
                      src={activeSrc}
                      poster={posterSrc}
                      autoPlay
                      loop
                      muted={isMuted}
                      playsInline
                      preload="auto"
                      controlsList="nodownload noplaybackrate"
                      disablePictureInPicture
                      onContextMenu={(e) => e.preventDefault()}
                      onDragStart={(e) => e.preventDefault()}
                      onLoadedData={() => {
                        markPlaybackStarted();
                        setIsVideoReady(true);
                        setShowSlowSpinner(false);
                        setUrgentPlaybackLock(false);
                        if (videoRef.current?.paused && shouldAutoPlayRef.current) {
                          tryAutoPlay();
                        }
                      }}
                      onCanPlay={() => {
                        markPlaybackStarted();
                        setIsVideoReady(true);
                        setShowSlowSpinner(false);
                        setUrgentPlaybackLock(false);
                        if (videoRef.current?.paused && shouldAutoPlayRef.current) {
                          tryAutoPlay();
                        }
                      }}
                      onPlaying={() => {
                        markPlaybackStarted();
                        setIsVideoReady(true);
                        setShowSlowSpinner(false);
                        setIsPlaying(true);
                        setUrgentPlaybackLock(false);
                      }}
                      onPlay={() => setIsPlaying(true)}
                      onPause={() => setIsPlaying(false)}
                      onError={() => {
                        setUrgentPlaybackLock(false);
                        handleVideoError();
                      }}
                      className={`relative z-[2] w-full h-full object-contain bg-transparent pointer-events-none select-none transition-opacity duration-75 ${
                        isVideoReady ? 'opacity-100' : 'opacity-0'
                      }`}
                    />
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        {/* Controls Directly Under Video + ID & Details Underneath */}
        <div className="md:col-span-6 max-w-sm w-full mx-auto space-y-4 sm:space-y-5">
          {/* 1. Carousel Prev / Counter / Next */}
          <div className="flex items-center justify-between gap-4" dir="ltr">
            <button
              type="button"
              disabled={!hasPrev}
              onClick={goPrev}
              className="w-10 h-10 rounded-full bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.12] text-white flex items-center justify-center disabled:opacity-30 transition-colors cursor-pointer"
              aria-label="Previous gift"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <span className="font-code text-xs text-slate-300 tabular-nums">
              {currentIndex + 1} / {gifts.length}
            </span>

            <button
              type="button"
              disabled={!hasNext}
              onClick={goNext}
              className="w-10 h-10 rounded-full bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.12] text-white flex items-center justify-center disabled:opacity-30 transition-colors cursor-pointer"
              aria-label="Next gift"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* 2. Signature Primary Gradient CTA + Direct Download MP4 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => onToggleBox(gift)}
              className={`w-full h-11 sm:h-12 rounded-xl text-sm font-bold inline-flex items-center justify-center gap-2 transition-all cursor-pointer ${
                inBox
                  ? 'bg-[#2DD4BF]/18 border border-[#2DD4BF]/55 text-[#5EEAD4]'
                  : 'accent-gradient-bg text-[#04120F] shadow-[0_10px_30px_rgba(45,212,191,0.24)]'
              }`}
            >
              {inBox ? (
                <>
                  <Check className="w-4 h-4" />
                  <span>{isAr ? 'في الصندوق' : 'In Gift Box'}</span>
                </>
              ) : (
                <span>{isAr ? 'إضافة للصندوق' : 'Add to Box'}</span>
              )}
            </button>

            {proxyReady ? (
              <a
                href={getGiftBackendDownloadUrl(gift.id)}
                download={`${gift.id}.${giftFormat}`}
                onClick={() => {
                  onNotify(
                    'success',
                    isAr ? `بدأ تنزيل ${gift.id}.${giftFormat}` : `Downloading ${gift.id}.${giftFormat}`,
                  );
                }}
                className="w-full h-11 sm:h-12 rounded-xl bg-white/[0.07] hover:bg-[#2DD4BF]/18 border border-white/[0.14] hover:border-[#2DD4BF]/50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4 text-[#2DD4BF]" />
                <span>
                  {isAr
                    ? isMp4Gift
                      ? 'تنزيل الفيديو'
                      : 'تنزيل الملف'
                    : `Download ${giftFormat.toUpperCase()}`}
                </span>
              </a>
            ) : (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await downloadGiftMp4(gift);
                    onNotify(
                      'success',
                      isAr ? `بدأ تنزيل ${gift.id}.${giftFormat}` : `Downloading ${gift.id}.${giftFormat}`,
                    );
                  } catch {
                    onNotify('error', isAr ? `تعذر تنزيل ${gift.id}` : `Failed to download ${gift.id}`);
                  }
                }}
                className="w-full h-11 sm:h-12 rounded-xl bg-white/[0.07] hover:bg-[#2DD4BF]/18 border border-white/[0.14] hover:border-[#2DD4BF]/50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4 text-[#2DD4BF]" />
                <span>
                  {isAr
                    ? isMp4Gift
                      ? 'تنزيل الفيديو'
                      : 'تنزيل الملف'
                    : `Download ${giftFormat.toUpperCase()}`}
                </span>
              </button>
            )}
          </div>

          {/* 3. Gift ID & Details placed below the action buttons */}
          <div className="pt-3 border-t border-white/[0.08] text-center md:text-start">
            <p className="text-[11px] font-semibold tracking-[0.18em] uppercase text-[#5EEAD4]/85">
              {isAr ? 'تأثير مباشر' : 'LIVE EFFECT'}
            </p>
            <h2
              id="phone-lightbox-id"
              className="font-code text-2xl sm:text-3xl font-bold text-white mt-1 tracking-tight"
              dir="ltr"
            >
              {gift.id}
            </h2>
            <p className="text-sm text-slate-300 mt-1 font-medium">{gift.name}</p>

            {/* Quiet unboxed metadata line */}
            <div className="flex flex-wrap items-center justify-center md:justify-start gap-2 text-xs text-slate-400 mt-2.5">
              <span>{categoryName}</span>
              <span aria-hidden="true" className="text-slate-600">
                ·
              </span>
              <span>{isAr ? 'ملء الشاشة' : 'Full screen'}</span>
              {gift.width && gift.height && (
                <>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span className="font-code" dir="ltr">
                    {gift.width}×{gift.height}
                  </span>
                </>
              )}
              <span aria-hidden="true" className="text-slate-600">
                ·
              </span>
              <span className="font-code">{formatBytes(gift.size)}</span>
            </div>
          </div>

          {/* 4. Full duration hairline row */}
          <div className="py-3 border-y border-white/[0.08] flex items-center justify-between text-xs">
            <span className="text-slate-400">{isAr ? 'المدة الكاملة' : 'Full duration'}</span>
            <span className="font-code text-sm font-semibold text-white tabular-nums" dir="ltr">
              {gift.duration > 0 ? `${gift.duration.toFixed(1)}s` : '—'}
            </span>
          </div>

          {/* Compact Circular Utility Controls matching bottom icons in 00:24 */}
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={togglePlay}
              className="w-10 h-10 rounded-full bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.1] text-slate-200 flex items-center justify-center transition-colors cursor-pointer"
              title={isPlaying ? (isAr ? 'إيقاف مؤقت' : 'Pause') : isAr ? 'تشغيل' : 'Play'}
            >
              {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={handleRestart}
              className="w-10 h-10 rounded-full bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.1] text-slate-200 flex items-center justify-center transition-colors cursor-pointer"
              title={isAr ? 'إعادة التشغيل' : 'Replay'}
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                setIsMuted((prev) => !prev);
                if (videoRef.current) videoRef.current.muted = !isMuted;
              }}
              className="w-10 h-10 rounded-full bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.1] text-slate-200 flex items-center justify-center transition-colors cursor-pointer"
              title={isMuted ? (isAr ? 'تشغيل الصوت' : 'Unmute') : isAr ? 'كتم الصوت' : 'Mute'}
            >
              {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={handleCopyId}
              className="w-10 h-10 rounded-full bg-white/[0.05] hover:bg-white/[0.12] border border-white/[0.1] text-slate-200 flex items-center justify-center transition-colors cursor-pointer"
              title={isAr ? 'نسخ الكود' : 'Copy ID'}
            >
              {copiedId ? (
                <Check className="w-4 h-4 text-emerald-400" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
            </button>

            {canShowDashboard && (
              <button
                type="button"
                disabled={isMerging || gift.merged}
                onClick={() => onMergeGift(gift)}
                className={`h-10 px-3.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                  gift.merged
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300 cursor-default'
                    : 'bg-white/[0.05] hover:bg-[#2DD4BF]/15 border-white/[0.12] hover:border-[#2DD4BF]/50 text-[#5EEAD4]'
                }`}
                title="MERGE TO CODE"
              >
                {isMerging ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : gift.merged ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Code2 className="w-3.5 h-3.5" />
                )}
                <span className="font-code text-[11px]">
                  {gift.merged ? 'MERGED' : 'MERGE'}
                </span>
              </button>
            )}
          </div>

          <p className="text-center text-[11px] text-slate-500">
            {isAr ? 'اضغط بالخارج للإغلاق' : 'Tap outside to close'}
          </p>
        </div>
      </div>
    </div>
  );
}
