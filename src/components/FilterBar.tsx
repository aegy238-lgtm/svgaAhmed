import {ArrowUpDown, RotateCcw, Search, SlidersHorizontal} from 'lucide-react';
import type {
  Category,
  DateFilter,
  DurationFilter,
  MergeStatusFilter,
  SizeFilter,
  SortOption,
} from '../types/gift';

interface FilterBarProps {
  searchQuery: string;
  onSearchChange: (value: string) => void;
  selectedCategoryId: string;
  onCategoryChange: (value: string) => void;
  categories: Category[];
  formatFilter: string;
  onFormatChange: (value: string) => void;
  sizeFilter: SizeFilter;
  onSizeChange: (value: SizeFilter) => void;
  durationFilter: DurationFilter;
  onDurationChange: (value: DurationFilter) => void;
  dateFilter: DateFilter;
  onDateChange: (value: DateFilter) => void;
  mergeStatusFilter: MergeStatusFilter;
  onMergeStatusChange: (value: MergeStatusFilter) => void;
  sortBy: SortOption;
  onSortChange: (value: SortOption) => void;
  onResetFilters: () => void;
  hasActiveFilters: boolean;
  filteredCount: number;
  totalCount: number;
  onOpenMobileCategories: () => void;
}

const selectClasses =
  'h-9 px-3 rounded-lg bg-[#0E1420] border border-white/[0.09] text-xs text-slate-200 focus:outline-none focus:border-[#D4AF37]/60 transition-colors cursor-pointer';

export function FilterBar({
  searchQuery,
  onSearchChange,
  selectedCategoryId,
  onCategoryChange,
  categories,
  formatFilter,
  onFormatChange,
  sizeFilter,
  onSizeChange,
  durationFilter,
  onDurationChange,
  dateFilter,
  onDateChange,
  mergeStatusFilter,
  onMergeStatusChange,
  sortBy,
  onSortChange,
  onResetFilters,
  hasActiveFilters,
  filteredCount,
  totalCount,
  onOpenMobileCategories,
}: FilterBarProps) {
  return (
    <div className="space-y-3 pb-5 border-b border-white/[0.07]">
      {/* Row 1: Search + Quick Mobile Categories + Sort */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <button
          type="button"
          onClick={onOpenMobileCategories}
          className="lg:hidden inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg bg-[#0E1420] border border-white/[0.1] text-sm font-medium text-slate-200 hover:border-[#D4AF37]/50 whitespace-nowrap shrink-0"
        >
          <SlidersHorizontal className="w-4 h-4 text-[#D4AF37]" />
          <span>التصنيفات</span>
        </button>

        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="ابحث باسم الهدية أو الرقم التعريفي مثل GIFT_000001..."
            className="w-full h-10 pr-10 pl-4 rounded-lg bg-[#0E1420] border border-white/[0.09] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#D4AF37]/60 transition-colors"
          />
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <ArrowUpDown className="w-4 h-4 text-slate-400 shrink-0" />
          <select
            value={sortBy}
            onChange={(e) => onSortChange(e.target.value as SortOption)}
            className="h-10 px-3 rounded-lg bg-[#0E1420] border border-white/[0.09] text-xs font-medium text-slate-200 focus:outline-none focus:border-[#D4AF37]/60 cursor-pointer"
            aria-label="ترتيب الهدايا"
          >
            <option value="newest">الأحدث أولاً</option>
            <option value="oldest">الأقدم أولاً</option>
            <option value="name_asc">الاسم (أ ← ي)</option>
            <option value="name_desc">الاسم (ي ← أ)</option>
            <option value="size_desc">الأكبر حجماً</option>
            <option value="duration_desc">الأطول مدة</option>
          </select>
        </div>
      </div>

      {/* Row 2: Structured Filters */}
      <div className="flex flex-wrap items-center gap-2.5">
        <select
          value={selectedCategoryId}
          onChange={(e) => onCategoryChange(e.target.value)}
          className={selectClasses}
          aria-label="تصفية حسب التصنيف"
        >
          <option value="all">التصنيف: الكل</option>
          {categories.map((cat) => (
            <option key={cat.id} value={cat.id}>
              {cat.name}
            </option>
          ))}
        </select>

        <select
          value={formatFilter}
          onChange={(e) => onFormatChange(e.target.value)}
          className={selectClasses}
          aria-label="تصفية حسب الصيغة"
        >
          <option value="all">الصيغة: الكل</option>
          <option value="mp4">MP4 فقط</option>
        </select>

        <select
          value={sizeFilter}
          onChange={(e) => onSizeChange(e.target.value as SizeFilter)}
          className={selectClasses}
          aria-label="تصفية حسب الحجم"
        >
          <option value="all">الحجم: الكل</option>
          <option value="small">صغير (أقل من 2 MB)</option>
          <option value="medium">متوسط (2 – 10 MB)</option>
          <option value="large">كبير (أكبر من 10 MB)</option>
        </select>

        <select
          value={durationFilter}
          onChange={(e) => onDurationChange(e.target.value as DurationFilter)}
          className={selectClasses}
          aria-label="تصفية حسب المدة"
        >
          <option value="all">المدة: الكل</option>
          <option value="short">قصيرة (حتى 5 ثوانٍ)</option>
          <option value="medium">متوسطة (5 – 15 ثانية)</option>
          <option value="long">طويلة (أكثر من 15 ثانية)</option>
        </select>

        <select
          value={dateFilter}
          onChange={(e) => onDateChange(e.target.value as DateFilter)}
          className={selectClasses}
          aria-label="تصفية حسب تاريخ الإضافة"
        >
          <option value="all">التاريخ: الكل</option>
          <option value="today">أضيفت اليوم</option>
          <option value="week">آخر 7 أيام</option>
          <option value="month">آخر 30 يوماً</option>
        </select>

        <select
          value={mergeStatusFilter}
          onChange={(e) => onMergeStatusChange(e.target.value as MergeStatusFilter)}
          className={selectClasses}
          aria-label="تصفية حسب حالة الدمج"
        >
          <option value="all">الحالة: الكل</option>
          <option value="merged">مدمجة في الكود</option>
          <option value="unmerged">غير مدمجة</option>
        </select>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={onResetFilters}
            className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-xs font-medium text-[#D4AF37] hover:bg-[#D4AF37]/10 transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>إعادة ضبط</span>
          </button>
        )}

        <div className="mr-auto text-xs text-slate-400 tabular-nums whitespace-nowrap">
          عرض <span className="font-code text-slate-200 font-semibold">{filteredCount}</span> من{' '}
          <span className="font-code text-slate-200 font-semibold">{totalCount}</span> هدية
        </div>
      </div>
    </div>
  );
}
