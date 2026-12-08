import {Check, Film, Play} from 'lucide-react';
import {useEffect, useState} from 'react';
import {useGiftThumbnail} from '../hooks/useGiftThumbnail';
import {useResilientVideo} from '../hooks/useResilientVideo';
import type {AppLanguage, Gift} from '../types/gift';

interface PortraitGiftCardProps {
  gift: Gift;
  categoryName: string;
  lang: AppLanguage;
  inBox: boolean;
  onOpenPreview: (gift: Gift) => void;
  onToggleBox: (gift: Gift) => void;
  compact?: boolean;
}

export function PortraitGiftCard({
  gift,
  categoryName,
  lang,
  inBox,
  onOpenPreview,
  onToggleBox,
  compact = false,
}: PortraitGiftCardProps) {
  const isAr = lang === 'ar';
  const [hovered, setHovered] = useState(false);
  const [videoReady, setVideoReady] = useState(false);

  const {
    src: resolvedThumbSrc,
    failed: thumbFailed,
    handleError: handleThumbError,
  } = useGiftThumbnail(gift);

  const {
    activeSrc,
    failed: videoFailed,
    handleVideoError,
  } = useResilientVideo({gift, enabled: hovered});

  useEffect(() => {
    setVideoReady(false);
  }, [gift.id, activeSrc]);

  const canPlayHoverVideo = hovered && !videoFailed && Boolean(activeSrc);
  const showHoverVideo = canPlayHoverVideo && videoReady;

  const durationText =
    gift.duration > 0 ? `${gift.duration.toFixed(1)}s` : '—';

  return (
    <article
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => {
        setHovered(false);
        setVideoReady(false);
      }}
      className={`group flex flex-col rounded-lg sm:rounded-xl bg-[#0A101B] border transition-all duration-200 overflow-hidden ${
        inBox
          ? 'border-[#2DD4BF]/50 shadow-[0_0_24px_rgba(45,212,191,0.08)]'
          : 'border-white/[0.08] hover:border-[#2DD4BF]/40'
      } ${compact ? 'w-[calc((100%-18px)/4)] min-w-[78px] sm:w-[205px] shrink-0' : 'w-full'}`}
    >
      {/* Tall Vertical 9:14 Media Viewport matching reference video */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => onOpenPreview(gift)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpenPreview(gift);
          }
        }}
        onContextMenu={(e) => e.preventDefault()}
        aria-label={`${isAr ? 'معاينة' : 'Preview'} ${gift.name}`}
        className="relative aspect-[9/14] w-full bg-[#04070D] overflow-hidden cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2DD4BF] select-none"
      >
        {/* Thumbnail Image */}
        {resolvedThumbSrc && !thumbFailed ? (
          <img
            src={resolvedThumbSrc}
            alt={gift.name}
            loading="lazy"
            draggable={false}
            referrerPolicy="no-referrer"
            onContextMenu={(e) => e.preventDefault()}
            onDragStart={(e) => e.preventDefault()}
            onError={handleThumbError}
            className={`w-full h-full object-cover pointer-events-none select-none transition-opacity duration-200 ${
              showHoverVideo ? 'opacity-0' : 'opacity-100'
            }`}
          />
        ) : gift.videoUrl ? (
          <video
            src={`${gift.videoUrl}#t=0.5`}
            muted
            playsInline
            preload="metadata"
            controlsList="nodownload noplaybackrate"
            disablePictureInPicture
            onContextMenu={(e) => e.preventDefault()}
            onDragStart={(e) => e.preventDefault()}
            className={`w-full h-full object-cover bg-[#04070D] pointer-events-none select-none transition-opacity duration-200 ${
              showHoverVideo ? 'opacity-0' : 'opacity-100'
            }`}
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-b from-[#0E1828] via-[#080E1A] to-[#04070D] p-4 text-center">
            <div className="w-11 h-11 rounded-full bg-[#2DD4BF]/12 border border-[#2DD4BF]/30 text-[#2DD4BF] flex items-center justify-center mb-2.5">
              <Play className="w-4 h-4 fill-current mr-0.5" />
            </div>
            <Film className="w-4 h-4 text-slate-600 mb-1" />
            <span className="font-code text-[10px] text-slate-400" dir="ltr">
              {gift.id}
            </span>
          </div>
        )}

        {/* Lazy Single-Card Video on Hover (never plays all videos at once) */}
        {canPlayHoverVideo && activeSrc && (
          <video
            key={`${gift.id}-${activeSrc}`}
            src={activeSrc}
            autoPlay
            muted
            loop
            playsInline
            preload="metadata"
            controlsList="nodownload noplaybackrate"
            disablePictureInPicture
            onContextMenu={(e) => e.preventDefault()}
            onDragStart={(e) => e.preventDefault()}
            onLoadedData={() => setVideoReady(true)}
            onCanPlay={() => setVideoReady(true)}
            onError={() => {
              setVideoReady(false);
              handleVideoError();
            }}
            className={`absolute inset-0 w-full h-full object-cover bg-[#04070D] pointer-events-none select-none transition-opacity duration-200 ${
              videoReady ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )}

        {/* Subtle Top Header Brand Watermark inside Card Frame */}
        <div className="pointer-events-none absolute inset-x-0 top-0 h-10 sm:h-14 bg-gradient-to-b from-black/70 to-transparent px-1.5 sm:px-3 pt-1.5 sm:pt-2.5 flex items-start justify-between">
          <span className="font-code text-[6px] sm:text-[9px] tracking-[0.12em] sm:tracking-[0.14em] text-white/65 uppercase truncate">
            AHMED EFFECTS
          </span>
        </div>

        {/* Center Play Circle Affordance matching 00:01–00:04 */}
        <div
          className={`pointer-events-none absolute inset-0 flex items-center justify-center transition-opacity duration-200 ${
            hovered ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <span className="w-8 h-8 sm:w-11 sm:h-11 rounded-full bg-[#2DD4BF]/90 text-[#04120F] flex items-center justify-center shadow-[0_0_25px_rgba(45,212,191,0.5)]">
            <Play className="w-3.5 h-3.5 sm:w-4 sm:h-4 fill-current mr-0.5" />
          </span>
        </div>

        {/* Bottom subtle fade into card body */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-8 sm:h-12 bg-gradient-to-t from-[#0A101B] to-transparent" />
      </div>

      {/* Card Metadata & Action Button */}
      <div className="p-1.5 sm:p-3.5 pt-1.5 sm:pt-2.5 flex flex-col flex-1 gap-1 sm:gap-2">
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-1 sm:gap-2">
            <span
              className="font-code text-[9px] sm:text-xs font-bold text-white tracking-tight sm:tracking-wide truncate"
              dir="ltr"
            >
              {gift.id}
            </span>
            <span className="hidden sm:inline font-code text-[10px] uppercase text-slate-500 shrink-0">
              {gift.format}
            </span>
          </div>

          <p
            className="text-[9px] sm:text-xs text-slate-300 truncate mt-0.5"
            title={gift.name}
          >
            {gift.name}
          </p>

          <p className="text-[8px] sm:text-[11px] text-slate-500 truncate mt-0.5">
            {categoryName}
          </p>
        </div>

        <div className="flex items-center justify-between text-[8px] sm:text-[11px] text-slate-400 pt-0.5 sm:pt-1 gap-1">
          <span className="truncate">
            <span className="hidden sm:inline">{isAr ? 'المدة الكاملة' : 'Full duration'}</span>
            <span className="sm:hidden">{isAr ? 'المدة' : 'Dur.'}</span>
          </span>
          <span className="font-code text-slate-200 tabular-nums shrink-0" dir="ltr">
            {durationText}
          </span>
        </div>

        {/* Action Button matching Request -> Added ✓ */}
        <button
          type="button"
          onClick={() => onToggleBox(gift)}
          className={`mt-auto w-full h-7 sm:h-9 px-1 sm:px-2 rounded-md sm:rounded-lg text-[9px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1 sm:gap-1.5 transition-all duration-150 cursor-pointer whitespace-nowrap ${
            inBox
              ? 'bg-[#2DD4BF]/15 border border-[#2DD4BF]/50 text-[#5EEAD4] hover:bg-[#2DD4BF]/22'
              : 'bg-[#101829] hover:bg-[#162238] border border-white/[0.1] hover:border-[#2DD4BF]/40 text-slate-200 hover:text-white'
          }`}
        >
          {inBox ? (
            <>
              <span>{isAr ? 'في الصندوق' : 'Added'}</span>
              <Check className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
            </>
          ) : (
            <span>{isAr ? 'إضافة للصندوق' : 'Add to Box'}</span>
          )}
        </button>
      </div>
    </article>
  );
}
