import {Film, Layers, Play, Plus} from 'lucide-react';
import {useState} from 'react';
import {useResilientVideo} from '../hooks/useResilientVideo';
import type {AppLanguage, Gift} from '../types/gift';
import {inferGiftFormat} from '../utils/media';
import {getPreferredPlayUrl} from '../utils/phoneCache';
import {warmVideoUrl} from '../utils/videoSpeedManager';
import {VideoFrameCover} from './VideoFrameCover';

interface HeroSectionProps {
  lang: AppLanguage;
  gifts: Gift[];
  categoriesCount: number;
  mergedCount: number;
  canShowDashboard: boolean;
  onExploreGallery: () => void;
  onSeeVisualPicks: () => void;
  onOpenEffectsStudio: () => void;
  onOpenGiftPreview: (gift: Gift) => void;
  onOpenUpload: () => void;
}

export function HeroSection({
  lang,
  gifts,
  categoriesCount,
  mergedCount,
  canShowDashboard,
  onExploreGallery,
  onSeeVisualPicks,
  onOpenEffectsStudio,
  onOpenGiftPreview,
  onOpenUpload,
}: HeroSectionProps) {
  const isAr = lang === 'ar';
  const [hoveredSide, setHoveredSide] = useState<'left' | 'right' | null>(null);

  // Select up to 3 showcase gifts (prioritizing featured Visual Picks, then newest)
  const featuredList = gifts.filter((g) => g.featured);
  const showcasePool = featuredList.length > 0 ? featuredList : gifts;
  const centerGift = showcasePool[0] ?? null;
  const sideLeftGift = showcasePool[1] ?? null;
  const sideRightGift = showcasePool[2] ?? null;
  const isCenterMp4 = centerGift
    ? inferGiftFormat(centerGift.videoUrl, centerGift.format) === 'mp4'
    : true;

  const {
    activeSrc: centerVideoSrc,
    failed: videoError,
    handleVideoError,
    markPlaybackStarted,
  } = useResilientVideo({gift: centerGift, enabled: Boolean(centerGift) && isCenterMp4});

  return (
    <section className="relative hero-ambient-glow border-b border-white/[0.06] overflow-hidden">
      <div className="max-w-[1360px] mx-auto px-3 sm:px-8 lg:px-12 py-6 sm:py-14 lg:py-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-8 items-center">
          {/* Primary Text Column */}
          <div className="lg:col-span-6 space-y-3.5 sm:space-y-6 text-center lg:text-start">
            <p className="text-[10px] sm:text-[11px] font-semibold tracking-[0.16em] uppercase text-[#5EEAD4]/85">
              {isAr
                ? 'مكتبة خاصة · معاينة كاملة · جودة أصلية'
                : 'CURATED · FULL LENGTH · READY TO PREVIEW'}
            </p>

            <h1 className="font-brand text-3xl sm:text-5xl xl:text-[62px] font-extrabold leading-[1.08] tracking-tight text-white [text-wrap:balance]">
              <span className="block">{isAr ? 'مكتبة أحمد' : 'Ahmed'}</span>
              <span className="block accent-gradient-text mt-1">
                {isAr ? 'للهدايا المتحركة' : 'Gift Effects'}
              </span>
            </h1>

            <p className="text-xs sm:text-base text-slate-400 max-w-md mx-auto lg:mx-0 leading-relaxed">
              {isAr
                ? 'أقوى تأثيرات وهدايا البث المباشر وغرف الصوت، مصنفة باحترافية وجاهزة للمعاينة الفورية والإضافة لصندوق الهدايا.'
                : 'The strongest live gift effects, organized by category and ready to preview or add to your gift box.'}
            </p>

            {/* Two Hero CTAs */}
            <div className="flex flex-wrap items-center justify-center lg:justify-start gap-2 sm:gap-3 pt-1">
              <button
                type="button"
                onClick={onExploreGallery}
                className="h-9 sm:h-11 px-4 sm:px-6 rounded-xl accent-gradient-bg text-[#04120F] text-xs sm:text-sm font-bold transition-all duration-200 shadow-[0_8px_28px_rgba(45,212,191,0.22)] cursor-pointer whitespace-nowrap shrink-0"
              >
                {isAr ? 'استكشف الهدايا' : 'Explore effects'}
              </button>

              <button
                type="button"
                onClick={onSeeVisualPicks}
                className="h-9 sm:h-11 px-4 sm:px-6 rounded-xl bg-white/[0.04] hover:bg-white/[0.08] border border-white/[0.12] hover:border-[#2DD4BF]/40 text-slate-100 text-xs sm:text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {isAr ? 'المختارات المميزة' : 'See visual picks'}
              </button>

              <button
                type="button"
                onClick={onOpenEffectsStudio}
                className="h-9 sm:h-11 px-4 sm:px-5 rounded-xl bg-[#2DD4BF]/12 hover:bg-[#2DD4BF]/22 border border-[#2DD4BF]/40 hover:border-[#5EEAD4]/65 text-[#5EEAD4] text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Layers className="w-4 h-4 shrink-0" />
                <span>{isAr ? 'عارض الصيغ (11)' : 'Effects Studio'}</span>
              </button>
            </div>

            {/* 3-Column Metric Row */}
            <div className="pt-3 sm:pt-4 grid grid-cols-3 gap-3 sm:gap-6 max-w-md mx-auto lg:mx-0 border-t border-white/[0.07]">
              <div>
                <p className="font-brand text-xl sm:text-3xl font-bold text-white tabular-nums">
                  {gifts.length}
                </p>
                <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5">
                  {isAr ? 'هدية متحركة' : 'effects'}
                </p>
              </div>
              <div>
                <p className="font-brand text-xl sm:text-3xl font-bold text-white tabular-nums">
                  {categoriesCount}
                </p>
                <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5">
                  {isAr ? 'تصنيفات' : 'categories'}
                </p>
              </div>
              <div>
                <p className="font-brand text-xl sm:text-3xl font-bold text-[#5EEAD4] tabular-nums">
                  {mergedCount}
                </p>
                <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5">
                  {isAr ? 'مدمجة بالكود' : 'in code'}
                </p>
              </div>
            </div>
          </div>

          {/* Iconic 3D Phone + Flanking Preview Cards Showcase */}
          <div className="lg:col-span-6 relative flex items-center justify-center min-h-[330px] sm:min-h-[480px]">
            {/* Ambient Emerald Aura Behind Phone */}
            <div
              className="pointer-events-none absolute w-[260px] h-[260px] sm:w-[390px] sm:h-[390px] rounded-full bg-[#2DD4BF]/12 blur-[75px]"
              aria-hidden="true"
            />

            {/* Left Flanking Recessed Card */}
            <div
              onMouseEnter={() => {
                setHoveredSide('left');
                if (sideLeftGift) warmVideoUrl(getPreferredPlayUrl(sideLeftGift));
              }}
              onMouseLeave={() => setHoveredSide((prev) => (prev === 'left' ? null : prev))}
              onPointerDown={() => sideLeftGift && warmVideoUrl(getPreferredPlayUrl(sideLeftGift))}
              onClick={() => sideLeftGift && onOpenGiftPreview(sideLeftGift)}
              className={`flex flex-col absolute left-0 sm:left-2 xl:left-4 top-1/2 -translate-y-1/2 w-[84px] sm:w-[148px] h-[152px] sm:h-[255px] rounded-xl sm:rounded-2xl bg-[#0A101C]/90 border border-white/[0.1] overflow-hidden shadow-2xl opacity-90 hover:opacity-100 hover:border-[#2DD4BF]/50 transition-all duration-300 ${
                sideLeftGift ? 'cursor-pointer' : 'pointer-events-none'
              }`}
            >
              {sideLeftGift ? (
                <VideoFrameCover
                  gift={sideLeftGift}
                  playing={hoveredSide === 'left'}
                  lazy={false}
                  className="w-full h-full object-cover"
                  fallback={
                    <div className="w-full h-full bg-gradient-to-b from-[#0E1B2A] via-[#09121F] to-[#060911] flex flex-col items-center justify-center p-2 sm:p-4 text-center">
                      <Film className="w-4 h-4 sm:w-6 sm:h-6 text-[#2DD4BF]/40 mb-1 sm:mb-2" />
                      <span className="font-code text-[8px] sm:text-[10px] text-slate-500">MP4 HD</span>
                    </div>
                  }
                />
              ) : (
                <div className="w-full h-full bg-gradient-to-b from-[#0E1B2A] via-[#09121F] to-[#060911] flex flex-col items-center justify-center p-2 sm:p-4 text-center">
                  <Film className="w-4 h-4 sm:w-6 sm:h-6 text-[#2DD4BF]/40 mb-1 sm:mb-2" />
                  <span className="font-code text-[8px] sm:text-[10px] text-slate-500">MP4 HD</span>
                </div>
              )}
              <div className="absolute inset-x-0 bottom-0 p-1.5 sm:p-2.5 bg-gradient-to-t from-black/90 to-transparent">
                <span className="font-code text-[8px] sm:text-[10px] text-slate-200 block truncate" dir="ltr">
                  {sideLeftGift ? sideLeftGift.id : 'GIFT_PREVIEW'}
                </span>
              </div>
            </div>

            {/* Right Flanking Recessed Card */}
            <div
              onMouseEnter={() => {
                setHoveredSide('right');
                if (sideRightGift) warmVideoUrl(getPreferredPlayUrl(sideRightGift));
              }}
              onMouseLeave={() => setHoveredSide((prev) => (prev === 'right' ? null : prev))}
              onPointerDown={() => sideRightGift && warmVideoUrl(getPreferredPlayUrl(sideRightGift))}
              onClick={() => sideRightGift && onOpenGiftPreview(sideRightGift)}
              className={`flex flex-col absolute right-0 sm:right-2 xl:right-4 top-1/2 -translate-y-1/2 w-[84px] sm:w-[148px] h-[152px] sm:h-[255px] rounded-xl sm:rounded-2xl bg-[#0A101C]/90 border border-white/[0.1] overflow-hidden shadow-2xl opacity-90 hover:opacity-100 hover:border-[#2DD4BF]/50 transition-all duration-300 ${
                sideRightGift ? 'cursor-pointer' : 'pointer-events-none'
              }`}
            >
              {sideRightGift ? (
                <VideoFrameCover
                  gift={sideRightGift}
                  playing={hoveredSide === 'right'}
                  lazy={false}
                  className="w-full h-full object-cover"
                  fallback={
                    <div className="w-full h-full bg-gradient-to-b from-[#0E1F28] via-[#09131C] to-[#060911] flex flex-col items-center justify-center p-2 sm:p-4 text-center">
                      <Film className="w-4 h-4 sm:w-6 sm:h-6 text-[#10B981]/40 mb-1 sm:mb-2" />
                      <span className="font-code text-[8px] sm:text-[10px] text-slate-500">FULL SCREEN</span>
                    </div>
                  }
                />
              ) : (
                <div className="w-full h-full bg-gradient-to-b from-[#0E1F28] via-[#09131C] to-[#060911] flex flex-col items-center justify-center p-2 sm:p-4 text-center">
                  <Film className="w-4 h-4 sm:w-6 sm:h-6 text-[#10B981]/40 mb-1 sm:mb-2" />
                  <span className="font-code text-[8px] sm:text-[10px] text-slate-500">FULL SCREEN</span>
                </div>
              )}
              <div className="absolute inset-x-0 bottom-0 p-1.5 sm:p-2.5 bg-gradient-to-t from-black/90 to-transparent">
                <span className="font-code text-[8px] sm:text-[10px] text-slate-200 block truncate" dir="ltr">
                  {sideRightGift ? sideRightGift.id : 'GIFT_EFFECT'}
                </span>
              </div>
            </div>

            {/* Center Iconic Smartphone Frame */}
            <div className="relative z-10 w-[176px] sm:w-[260px] h-[326px] sm:h-[480px] rounded-[30px] sm:rounded-[40px] p-1.5 sm:p-2.5 bg-gradient-to-b from-[#1E2B3E] via-[#0F1725] to-[#0A101B] border border-white/[0.16] shadow-[0_28px_80px_rgba(0,0,0,0.85),0_0_50px_rgba(45,212,191,0.14)]">
              {/* Dynamic Island Notch */}
              <div className="absolute top-3 sm:top-4 left-1/2 -translate-x-1/2 z-20 w-14 sm:w-20 h-3 sm:h-4 rounded-full bg-black border border-white/[0.08]" />

              {/* Inner Phone Screen */}
              <div
                onClick={() => centerGift && onOpenGiftPreview(centerGift)}
                onContextMenu={(e) => e.preventDefault()}
                className={`relative w-full h-full rounded-[24px] sm:rounded-[31px] overflow-hidden bg-[#04070D] flex flex-col items-center justify-center select-none ${
                  centerGift ? 'cursor-pointer group' : ''
                }`}
              >
                {centerGift ? (
                  <>
                    {!isCenterMp4 ? (
                      <VideoFrameCover
                        gift={centerGift}
                        playing
                        lazy={false}
                        className="w-full h-full object-cover"
                        fallback={
                          <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-gradient-to-b from-[#0A1824] via-[#060C16] to-[#04070D]">
                            <Film className="w-10 h-10 text-[#2DD4BF]/40 mb-2" />
                            <span className="font-code text-xs text-slate-400">{centerGift.id}</span>
                          </div>
                        }
                      />
                    ) : !videoError && centerVideoSrc ? (
                      <video
                        key={`${centerGift.id}-${centerVideoSrc}`}
                        src={centerVideoSrc}
                        autoPlay
                        muted
                        loop
                        playsInline
                        preload="auto"
                        controlsList="nodownload noplaybackrate"
                        disablePictureInPicture
                        onContextMenu={(e) => e.preventDefault()}
                        onDragStart={(e) => e.preventDefault()}
                        onLoadedData={markPlaybackStarted}
                        onPlaying={markPlaybackStarted}
                        onError={handleVideoError}
                        className="w-full h-full object-cover pointer-events-none select-none"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-gradient-to-b from-[#0A1824] via-[#060C16] to-[#04070D]">
                        <Film className="w-10 h-10 text-[#2DD4BF]/40 mb-2" />
                        <span className="font-code text-xs text-slate-400">{centerGift.id}</span>
                      </div>
                    )}
                    <div className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-black/75 to-transparent" />
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/90 via-black/40 to-transparent" />

                    <div className="pointer-events-none absolute top-9 left-4 right-4 flex items-center justify-between text-[9px] font-code tracking-widest text-white/75 uppercase">
                      <span>AHMED EFFECTS</span>
                      <span>HD</span>
                    </div>

                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                      <span className="w-12 h-12 rounded-full bg-[#2DD4BF]/90 text-[#04120F] flex items-center justify-center shadow-lg">
                        <Play className="w-5 h-5 fill-current mr-0.5" />
                      </span>
                    </div>

                    <div className="pointer-events-none absolute bottom-5 left-1/2 -translate-x-1/2 px-3.5 py-1 rounded-full bg-black/70 border border-[#2DD4BF]/40 backdrop-blur-md">
                      <span className="font-code text-[11px] font-semibold text-[#5EEAD4]" dir="ltr">
                        {centerGift.id}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center bg-gradient-to-b from-[#0A1824] via-[#060C16] to-[#04070D]">
                    <div className="w-14 h-14 rounded-2xl bg-[#2DD4BF]/15 border border-[#2DD4BF]/35 text-[#2DD4BF] flex items-center justify-center mb-4">
                      <Film className="w-7 h-7" />
                    </div>
                    <p className="font-brand text-sm font-bold text-white">
                      AHMED GIFT LIBRARY
                    </p>
                    <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">
                      {canShowDashboard
                        ? isAr
                          ? 'ارفع أول هدية MP4 من لوحة التحكم لتظهر هنا مباشرة داخل عرض الموبايل'
                          : 'Upload your first MP4 gift to showcase it live inside the phone preview'
                        : isAr
                          ? 'لا توجد هدايا مضافة حالياً'
                          : 'No gifts available yet'}
                    </p>
                    {canShowDashboard && (
                      <button
                        type="button"
                        onClick={onOpenUpload}
                        className="mt-5 h-9 px-4 rounded-lg accent-gradient-bg text-[#04120F] font-brand text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                        <span>{isAr ? 'رفع هدية الآن' : 'Upload Gift'}</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
