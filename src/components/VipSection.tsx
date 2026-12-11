import {Crown, Film, Play} from 'lucide-react';
import {useState} from 'react';
import type {AppLanguage, Gift} from '../types/gift';
import {getPreferredPlayUrl} from '../utils/phoneCache';
import {warmVideoUrl} from '../utils/videoSpeedManager';
import {VideoFrameCover} from './VideoFrameCover';

interface VipSectionProps {
  lang: AppLanguage;
  gifts: Gift[];
  onOpenPreview: (gift: Gift) => void;
  onToggleBox: (gift: Gift) => void;
  boxIds: Set<string>;
}

export const VIP_SPECIAL_GIFTS: Gift[] = [
  {
    id: 'GIFT_VIP_03',
    name: 'فيديو هدايا VIP 21-30',
    categoryId: 'vip-badges',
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
    externalVideoUrl: 'https://basepic.com/ecSHc9b8/video-03-gifts-21-30.mp4',
    videoFileName: 'video-03-gifts-21-30.mp4',
    thumbnailFileName: null,
    videoUrl: 'https://basepic.com/ecSHc9b8/video-03-gifts-21-30.mp4',
    thumbnailUrl: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    merged: true,
    mergedAt: new Date().toISOString(),
    mergedFilePath: 'https://basepic.com/ecSHc9b8/video-03-gifts-21-30.mp4',
    videoAvailable: true,
  },
  {
    id: 'GIFT_VIP_02',
    name: 'فيديو هدايا VIP 11-20',
    categoryId: 'vip-badges',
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
    externalVideoUrl: 'https://basepic.com/VuYmZ9RN/video-02-gifts-11-20.mp4',
    videoFileName: 'video-02-gifts-11-20.mp4',
    thumbnailFileName: null,
    videoUrl: 'https://basepic.com/VuYmZ9RN/video-02-gifts-11-20.mp4',
    thumbnailUrl: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    merged: true,
    mergedAt: new Date().toISOString(),
    mergedFilePath: 'https://basepic.com/VuYmZ9RN/video-02-gifts-11-20.mp4',
    videoAvailable: true,
  },
  {
    id: 'GIFT_VIP_01',
    name: 'فيديو هدايا VIP 1-10',
    categoryId: 'vip-badges',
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
    externalVideoUrl: 'https://basepic.com/QpjyedYN/video-01-gifts-1-10.mp4',
    videoFileName: 'video-01-gifts-1-10.mp4',
    thumbnailFileName: null,
    videoUrl: 'https://basepic.com/QpjyedYN/video-01-gifts-1-10.mp4',
    thumbnailUrl: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    merged: true,
    mergedAt: new Date().toISOString(),
    mergedFilePath: 'https://basepic.com/QpjyedYN/video-01-gifts-1-10.mp4',
    videoAvailable: true,
  },
];

export function VipSection({
  lang,
  gifts,
  onOpenPreview,
  onToggleBox,
  boxIds,
}: VipSectionProps) {
  const isAr = lang === 'ar';
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const vipGifts = gifts.filter((g) => g.categoryId === 'vip-badges' && g.externalVideoUrl?.includes('video-'));
  const displayGifts = vipGifts.length > 0 ? vipGifts : VIP_SPECIAL_GIFTS;

  return (
    <section id="vip-section" className="border-b border-white/[0.06] py-10 sm:py-16 bg-[#0B0814]">
      <div className="max-w-[1360px] mx-auto px-3 sm:px-8 lg:px-10">
        {/* Header with VIP ❤️ */}
        <div className="text-center sm:text-start mb-6 sm:mb-8">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-500/12 border border-amber-500/35 text-amber-300 text-xs font-semibold mb-3">
            <Crown className="w-3.5 h-3.5 text-amber-400" />
            <span>{isAr ? 'قسم الـ VIP الحصري' : 'Exclusive VIP Section'}</span>
          </div>
          <h2 className="font-brand text-2xl sm:text-4xl font-extrabold text-white tracking-tight">
            {isAr ? 'قسم الـ VIP ❤️' : 'VIP Section ❤️'}
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 mt-1 max-w-xl">
            {isAr
              ? 'مجموعة الفيديوهات والهدايا الحصرية الخاصة بقسم الـ VIP مع معاينة فورية.'
              : 'Exclusive VIP video gifts and effects with instant live preview.'}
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
                className={`group flex flex-col rounded-2xl bg-[#100D1C] border transition-all duration-300 overflow-hidden shadow-xl ${
                  inBox ? 'border-amber-500/60 shadow-[0_0_30px_rgba(245,158,11,0.15)]' : 'border-white/[0.1] hover:border-amber-500/50'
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
                  className="relative aspect-[9/14] w-full bg-[#06040C] overflow-hidden cursor-pointer select-none focus:outline-none"
                >
                  <VideoFrameCover
                    gift={gift}
                    playing={isHovered}
                    lazy={false}
                    className="w-full h-full object-cover"
                    fallback={
                      <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center">
                        <Film className="w-8 h-8 text-amber-500/40 mb-2" />
                        <span className="font-code text-xs text-slate-400">{gift.id}</span>
                      </div>
                    }
                  />

                  <div className="absolute inset-0 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity bg-black/40">
                    <span className="w-12 h-12 rounded-full bg-amber-500 text-slate-950 flex items-center justify-center shadow-lg">
                      <Play className="w-5 h-5 fill-current ml-0.5" />
                    </span>
                  </div>

                  <div className="absolute top-3 left-3 px-2.5 py-1 rounded-md bg-black/70 border border-amber-500/30 backdrop-blur-md flex items-center gap-1 text-amber-300">
                    <Crown className="w-3 h-3" />
                    <span className="font-code text-[10px]">VIP</span>
                  </div>
                </div>

                {/* Card Body with VIP label */}
                <div className="p-4 flex flex-col flex-1 gap-2.5 bg-gradient-to-b from-[#100D1C] to-[#07050E]">
                  <div>
                    <span className="font-code text-xs font-bold text-amber-400 block" dir="ltr">
                      {gift.id}
                    </span>
                    <p className="text-sm font-bold text-white mt-0.5 truncate">
                      {gift.name}
                    </p>
                  </div>

                  {/* Explicit VIP Label */}
                  <div className="py-1 px-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-center">
                    <span className="text-xs font-bold text-amber-300">
                      قسم الـ VIP ❤️
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => onToggleBox(gift)}
                    className={`mt-auto w-full h-9 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                      inBox
                        ? 'bg-amber-500/20 border border-amber-500/50 text-amber-300'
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
