import {
  Award,
  Car,
  Crown,
  Flame,
  Frame,
  Gift as GiftIcon,
  Layers,
  LayoutGrid,
  MessageSquare,
  Rocket,
  Sparkles,
  Tag,
  User,
  X,
} from 'lucide-react';
import type {AppLanguage, Category, Gift} from '../types/gift';

interface ShowcaseSidebarProps {
  lang: AppLanguage;
  categories: Category[];
  gifts: Gift[];
  selectedCategoryId: string;
  onSelectCategory: (id: string) => void;
  onOpenEffectsStudio: () => void;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

function getCategoryIcon(catId: string) {
  switch (catId) {
    case 'animated-gifts':
      return Flame;
    case 'gift-section':
      return GiftIcon;
    case 'cars':
      return Car;
    case 'entry-effects':
      return Rocket;
    case 'avatar-frames':
      return Frame;
    case 'vip-badges':
      return Crown;
    case 'level-badges':
      return Award;
    case 'chat-bubbles':
      return MessageSquare;
    case 'profile-effects':
      return User;
    case 'name-frames':
      return Tag;
    default:
      return Layers;
  }
}

export function ShowcaseSidebar({
  lang,
  categories,
  gifts,
  selectedCategoryId,
  onSelectCategory,
  onOpenEffectsStudio,
  isOpenMobile,
  onCloseMobile,
}: ShowcaseSidebarProps) {
  const isAr = lang === 'ar';
  const countByCat = new Map<string, number>();
  for (const g of gifts) {
    countByCat.set(g.categoryId, (countByCat.get(g.categoryId) || 0) + 1);
  }

  const content = (
    <div className="flex flex-col h-full bg-[#070B14] border-e border-white/[0.06]">
      {/* Dedicated Full-Page Effects Format Studio Section Launcher */}
      <div className="px-3 pt-4 pb-3 border-b border-white/[0.06]">
        <button
          type="button"
          onClick={() => {
            onCloseMobile();
            onOpenEffectsStudio();
          }}
          className="group w-full text-start p-3 rounded-xl bg-gradient-to-br from-[#2DD4BF]/18 via-[#0D1A29] to-[#09111E] border border-[#2DD4BF]/40 hover:border-[#5EEAD4]/75 shadow-[0_6px_24px_rgba(45,212,191,0.12)] hover:shadow-[0_8px_28px_rgba(45,212,191,0.22)] transition-all cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-bold text-white whitespace-nowrap">
              <span className="w-6 h-6 rounded-lg accent-gradient-bg text-[#04120F] flex items-center justify-center shrink-0">
                <Sparkles className="w-3.5 h-3.5 stroke-[2.3]" />
              </span>
              <span>{isAr ? 'قسم عرض الصيغ' : 'Effects Studio'}</span>
            </span>
            <span className="font-code text-[10px] font-bold text-[#5EEAD4] shrink-0">
              11
            </span>
          </div>
          <p className="font-code text-[10px] text-slate-400 mt-2 truncate" dir="ltr">
            PAG · SVGA · Lottie · VAP · YYEVA
          </p>
        </button>
      </div>

      {/* Header matching video's CATEGORIES + total count */}
      <div className="px-5 pt-4 pb-3 flex items-center justify-between">
        <span className="text-[11px] font-semibold tracking-[0.14em] text-slate-400 uppercase">
          {isAr ? 'التصنيفات' : 'CATEGORIES'}
        </span>
        <div className="flex items-center gap-2">
          <span className="font-code text-xs text-slate-300 tabular-nums">
            {gifts.length}
          </span>
          <button
            type="button"
            onClick={onCloseMobile}
            className="lg:hidden p-1 rounded-md text-slate-400 hover:text-white"
            aria-label={isAr ? 'إغلاق القائمة' : 'Close categories'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Category Navigation Items */}
      <nav className="flex-1 overflow-y-auto px-3 pb-4 space-y-1">
        <button
          type="button"
          onClick={() => {
            onSelectCategory('all');
            onCloseMobile();
          }}
          className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-xs sm:text-[13px] transition-all duration-150 cursor-pointer border ${
            selectedCategoryId === 'all'
              ? 'bg-[#2DD4BF]/12 border-[#2DD4BF]/40 text-white font-semibold shadow-[0_0_20px_rgba(45,212,191,0.08)]'
              : 'bg-transparent border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'
          }`}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <LayoutGrid
              className={`w-4 h-4 shrink-0 ${
                selectedCategoryId === 'all' ? 'text-[#2DD4BF]' : 'text-slate-500'
              }`}
            />
            <span className="truncate">{isAr ? 'الكل' : 'All'}</span>
          </span>
          <span className="font-code text-[11px] tabular-nums opacity-80 shrink-0">
            {gifts.length}
          </span>
        </button>

        <div className="pt-1 space-y-1">
          {categories.map((cat) => {
            const Icon = getCategoryIcon(cat.id);
            const count = countByCat.get(cat.id) || 0;
            const active = selectedCategoryId === cat.id;
            const label = isAr ? cat.name : cat.nameEn || cat.name;

            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => {
                  onSelectCategory(cat.id);
                  onCloseMobile();
                }}
                className={`w-full flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl text-xs sm:text-[13px] transition-all duration-150 cursor-pointer border ${
                  active
                    ? 'bg-[#2DD4BF]/12 border-[#2DD4BF]/40 text-white font-semibold shadow-[0_0_20px_rgba(45,212,191,0.08)]'
                    : 'bg-transparent border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-[#2DD4BF]' : 'text-slate-500'
                    }`}
                  />
                  <span className="truncate">{label}</span>
                </span>
                <span className="font-code text-[11px] tabular-nums text-slate-500 shrink-0">
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Bottom Subtle Footer Note matching video's bottom-left note */}
      <div className="px-5 py-4 border-t border-white/[0.06] text-[11px] text-slate-500 leading-relaxed">
        {isAr
          ? 'معاينة كاملة عالية الدقة · تشغيل فوري داخل العرض'
          : 'Full-length HD previews · Originals play instantly'}
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-[244px] shrink-0 sticky top-16 h-[calc(100vh-4rem)]">
        {content}
      </aside>

      {isOpenMobile && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[272px] max-w-[84vw] h-full shadow-2xl">
            {content}
          </aside>
        </div>
      )}
    </>
  );
}
