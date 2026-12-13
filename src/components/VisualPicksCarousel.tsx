import {ChevronLeft, ChevronRight} from 'lucide-react';
import {useRef} from 'react';
import type {AppLanguage, Gift} from '../types/gift';
import {PortraitGiftCard} from './PortraitGiftCard';

interface VisualPicksCarouselProps {
  lang: AppLanguage;
  gifts: Gift[];
  categoryMap: Map<string, string>;
  boxIds: Set<string>;
  onOpenPreview: (gift: Gift) => void;
  onToggleBox: (gift: Gift) => void;
}

export function VisualPicksCarousel({
  lang,
  gifts,
  categoryMap,
  boxIds,
  onOpenPreview,
  onToggleBox,
}: VisualPicksCarouselProps) {
  const isAr = lang === 'ar';
  const scrollRef = useRef<HTMLDivElement | null>(null);

  if (gifts.length === 0) return null;

  const featured = gifts.filter((g) => g.featured);
  const picks = (featured.length > 0 ? featured : gifts).slice(0, 12);

  const scrollByAmount = (direction: 'prev' | 'next') => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = 440;
    const delta =
      direction === 'next' ? (isAr ? -distance : distance) : isAr ? distance : -distance;
    el.scrollBy({left: delta, behavior: 'smooth'});
  };

  return (
    <section
      id="visual-picks"
      className="border-b border-white/[0.06] py-8 sm:py-12"
    >
      <div className="max-w-[1360px] mx-auto px-3 sm:px-8 lg:px-10">
        <div className="flex items-end justify-between gap-3 mb-4 sm:mb-6">
          <div>
            <h2 className="font-brand text-lg sm:text-[28px] font-bold text-white tracking-tight">
              {isAr ? 'المختارات المميزة' : 'Visual picks'}
            </h2>
            <p className="text-[11px] sm:text-sm text-slate-400 mt-0.5 sm:mt-1">
              {isAr
                ? 'هدايا مختارة بعناية بناءً على جودة الحركة والمعاينة الفعلية.'
                : 'Selected by inspecting real frames, not file names.'}
            </p>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => scrollByAmount('prev')}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.1] text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              aria-label={isAr ? 'السابق' : 'Previous'}
            >
              {isAr ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => scrollByAmount('next')}
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.1] text-slate-300 hover:text-white flex items-center justify-center transition-colors cursor-pointer"
              aria-label={isAr ? 'التالي' : 'Next'}
            >
              {isAr ? <ChevronLeft className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            </button>
          </div>
        </div>

        <div
          ref={scrollRef}
          className="flex items-stretch gap-1.5 sm:gap-4 overflow-x-auto no-scrollbar pb-2"
        >
          {picks.map((gift, idx) => (
            <PortraitGiftCard
              key={gift.id}
              gift={gift}
              categoryName={categoryMap.get(gift.categoryId) || (isAr ? 'هدايا' : 'Gifts')}
              lang={lang}
              inBox={boxIds.has(gift.id)}
              onOpenPreview={onOpenPreview}
              onToggleBox={onToggleBox}
              compact
              lazy={idx >= 4}
            />
          ))}
        </div>
      </div>
    </section>
  );
}
