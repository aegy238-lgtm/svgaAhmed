import {Film, Play} from 'lucide-react';
import {useState} from 'react';
import type {AppLanguage, Gift} from '../types/gift';
import {getPreferredPlayUrl} from '../utils/phoneCache';
import {warmVideoUrl} from '../utils/videoSpeedManager';
import {VideoFrameCover} from './VideoFrameCover';

interface GiftsSectionProps {
  lang: AppLanguage;
  gifts: Gift[];
  onOpenPreview: (gift: Gift) => void;
  onToggleBox: (gift: Gift) => void;
  boxIds: Set<string>;
}

export const SPECIAL_GIFTS: Gift[] = [
  {
    id: 'GIFT_GIFT_SECTION_01',
    name: '🎁 قسم الهدايا (dddccc.1)',
    categoryId: 'gift-section',
    format: 'mp4',
    size: 3691226,
    originalSize: 3691226,
    optimized: false,
    savedPercent: 0,
    duration: 10.01,
    width: 332,
    height: 720,
    featured: true,
    sourceType: 'external',
    externalVideoUrl: 'https://basepic.com/NmPpVJs5/dddccc.1.mp4',
    videoFileName: 'dddccc.1.mp4',
    thumbnailFileName: null,
    videoUrl: 'https://basepic.com/NmPpVJs5/dddccc.1.mp4',
    thumbnailUrl: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    merged: true,
    mergedAt: new Date().toISOString(),
    mergedFilePath: 'https://basepic.com/NmPpVJs5/dddccc.1.mp4',
    videoAvailable: true,
  },
  {
    id: 'GIFT_GIFT_SECTION_02',
    name: '🎁 قسم الهدايا (dddccc.2)',
    categoryId: 'gift-section',
    format: 'mp4',
    size: 2230475,
    originalSize: 2230475,
    optimized: false,
    savedPercent: 0,
    duration: 6.2,
    width: 404,
    height: 720,
    featured: true,
    sourceType: 'external',
    externalVideoUrl: 'https://basepic.com/9EGN95Bd/dddccc.2.mp4',
    videoFileName: 'dddccc.2.mp4',
    thumbnailFileName: null,
    videoUrl: 'https://basepic.com/9EGN95Bd/dddccc.2.mp4',
    thumbnailUrl: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    merged: true,
    mergedAt: new Date().toISOString(),
    mergedFilePath: 'https://basepic.com/9EGN95Bd/dddccc.2.mp4',
    videoAvailable: true,
  },
  {
    id: 'GIFT_GIFT_SECTION_03',
    name: '🎁 قسم الهدايا (dddccc.3)',
    categoryId: 'gift-section',
    format: 'mp4',
    size: 3069680,
    originalSize: 3069680,
    optimized: false,
    savedPercent: 0,
    duration: 8.0,
    width: 332,
    height: 720,
    featured: true,
    sourceType: 'external',
    externalVideoUrl: 'https://basepic.com/x4RErZWs/dddccc.3.mp4',
    videoFileName: 'dddccc.3.mp4',
    thumbnailFileName: null,
    videoUrl: 'https://basepic.com/x4RErZWs/dddccc.3.mp4',
    thumbnailUrl: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    merged: true,
    mergedAt: new Date().toISOString(),
    mergedFilePath: 'https://basepic.com/x4RErZWs/dddccc.3.mp4',
    videoAvailable: true,
  },
];

export function GiftsSection({
  lang,
  gifts,
  onOpenPreview,
  onToggleBox,
  boxIds,
}: GiftsSectionProps) {
  const isAr = lang === 'ar';
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const sectionGifts = gifts.filter((g) => g.categoryId === 'gift-section');
  const displayGifts = sectionGifts.length > 0 ? sectionGifts : SPECIAL_GIFTS;

  return (
    <section id="gifts-section" className="border-b border-white/[0.06] py-10 sm:py-16 bg-[#070D18]">
      <div className="max-w-[1360px] mx-auto px-3 sm:px-8 lg:px-10">
        {/* Header with 🎁 قسم الهدايا */}
        <div className="text-center sm:text-start mb-6 sm:mb-8">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#2DD4BF]/12 border border-[#2DD4BF]/35 text-[#5EEAD4] text-xs font-semibold mb-3">
            <span>🎁</span>
            <span>{isAr ? 'قسم الهدايا الخاصة' : 'Featured Gifts Section'}</span>
          </div>
          <h2 className="font-brand text-2xl sm:text-4xl font-extrabold text-white tracking-tight">
            {isAr ? '🎁 قسم الهدايا' : 'Gifts Section'}
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 mt-1 max-w-xl">
            {isAr
              ? 'الإطارات والهدايا المطلوبة مع معاينة فيديو مباشرة ومميزة.'
              : 'The requested gifts and frames with instant live video preview.'}
          </p>
        </div>

        {/* 3 Cards Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-6 max-w-4xl mx-auto sm:mx-0">
          {displayGifts.map((gift) => {
            const inBox = boxIds.has(gift.id);
            const isHovered = hoveredId === gift.id;

            return (
              <div
                key={gift.id}
                onMouseEnter={() => {
                  setHoveredId(gift.id);
                  warmVideoUrl(getPreferredPlayUrl(gift));
                }}
                onMouseLeave={() => setHoveredId(null)}
                className={`group flex flex-col rounded-2xl bg-[#0A101C] border transition-all duration-300 overflow-hidden shadow-xl ${
                  inBox ? 'border-[#2DD4BF]/60 shadow-[0_0_30px_rgba(45,212,191,0.12)]' : 'border-white/[0.1] hover:border-[#2DD4BF]/50'
                }`}
              >
                {/* Tall Media Frame */}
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
                  className="relative aspect-[9/14] w-full bg-[#040810] overflow-hidden cursor-pointer select-none focus:outline-none"
                >
                  <VideoFrameCover
                    gift={gift}
                    playing={isHovered}
                    lazy={false}
                    className="w-full h-full object-cover"
                    fallback={
                      <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center">
                        <Film className="w-8 h-8 text-[#2DD4BF]/40 mb-2" />
                        <span className="font-code text-xs text-slate-400">{gift.id}</span>
                      </div>
                    }
                  />

                  <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-black/40">
                    <span className="w-12 h-12 rounded-full bg-[#2DD4BF] text-[#04120F] flex items-center justify-center shadow-lg">
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    </span>
                  </div>

                  <div className="absolute top-3 left-3 px-2.5 py-1 rounded-md bg-black/70 border border-white/[0.1] backdrop-blur-md">
                    <span className="font-code text-[10px] text-slate-200">HD</span>
                  </div>
                </div>

                {/* Card Body with 🎁 قسم الهدايا label underneath */}
                <div className="p-4 flex flex-col flex-1 gap-2.5 bg-gradient-to-b from-[#0A101C] to-[#050913]">
                  <div>
                    <span className="font-code text-xs font-bold text-[#5EEAD4] block" dir="ltr">
                      {gift.id}
                    </span>
                    <p className="text-sm font-bold text-white mt-0.5 truncate">
                      {gift.name}
                    </p>
                  </div>

                  {/* Explicit Requirement: 🎁 قسم الهدايا underneath */}
                  <div className="py-1 px-3 rounded-lg bg-[#2DD4BF]/10 border border-[#2DD4BF]/30 text-center">
                    <span className="text-xs font-bold text-[#5EEAD4]">
                      🎁 قسم الهدايا
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => onToggleBox(gift)}
                    className={`mt-auto w-full h-9 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                      inBox
                        ? 'bg-[#2DD4BF]/20 border border-[#2DD4BF]/50 text-[#5EEAD4]'
                        : 'bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.12] text-white'
                    }`}
                  >
                    {inBox ? (isAr ? '✓ مضاف لصندوق الهدايا' : 'Added to Box') : (isAr ? 'إضافة للصندوق' : 'Add to Box')}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
