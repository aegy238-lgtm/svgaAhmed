import {
  Code2,
  Crown,
  Loader2,
  Plus,
  Upload,
} from 'lucide-react';
import {useCallback, useEffect, useMemo, useState} from 'react';
import {CategorySidebar} from './components/CategorySidebar';
import {ConfirmDeleteModal} from './components/ConfirmDeleteModal';
import {EditGiftModal} from './components/EditGiftModal';
import {FilterBar} from './components/FilterBar';
import {GiftCard} from './components/GiftCard';
import {GiftPreviewModal} from './components/GiftPreviewModal';
import {ManagementPanel} from './components/ManagementPanel';
import {ToastContainer} from './components/ToastContainer';
import {UploadModal} from './components/UploadModal';
import type {
  DateFilter,
  DurationFilter,
  Gift,
  LibraryData,
  MergeStatusFilter,
  SizeFilter,
  SortOption,
  ToastMessage,
} from './types/gift';
import {
  createCategory,
  deleteCategory,
  deleteGift,
  fetchLibrary,
  importBackupJson,
  mergeAllGiftsToCode,
  mergeGiftToCode,
  renameCategory,
  unmergeGiftFromCode,
  updateGift,
} from './utils/api';
import {formatBytes} from './utils/media';

const PAGE_SIZE = 48;

export default function App() {
  const [library, setLibrary] = useState<LibraryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Navigation View
  const [activeView, setActiveView] = useState<'library' | 'manage' | 'manifest'>('library');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

  // Filters & Pagination
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [formatFilter, setFormatFilter] = useState('all');
  const [sizeFilter, setSizeFilter] = useState<SizeFilter>('all');
  const [durationFilter, setDurationFilter] = useState<DurationFilter>('all');
  const [dateFilter, setDateFilter] = useState<DateFilter>('all');
  const [mergeStatusFilter, setMergeStatusFilter] = useState<MergeStatusFilter>('all');
  const [sortBy, setSortBy] = useState<SortOption>('newest');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  // Modals & Busy States
  const [uploadOpen, setUploadOpen] = useState(false);
  const [previewGiftId, setPreviewGiftId] = useState<string | null>(null);
  const [editGift, setEditGift] = useState<Gift | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Gift | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [mergingIds, setMergingIds] = useState<Set<string>>(new Set());
  const [isMergingAll, setIsMergingAll] = useState(false);

  // Toasts
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const notify = useCallback(
    (type: ToastMessage['type'], title: string, description?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev, {id, type, title, description}]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshLibrary = useCallback(async () => {
    try {
      const data = await fetchLibrary();
      setLibrary(data);
      setLoadError(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تحميل المكتبة';
      setLoadError(msg);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshLibrary();
  }, [refreshLibrary]);

  // Reset pagination when filters change
  useEffect(() => {
    setVisibleCount(PAGE_SIZE);
  }, [
    selectedCategoryId,
    searchQuery,
    formatFilter,
    sizeFilter,
    durationFilter,
    dateFilter,
    mergeStatusFilter,
    sortBy,
  ]);

  const categories = library?.categories ?? [];
  const gifts = library?.gifts ?? [];
  const manifest = library?.manifest ?? [];

  const categoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const cat of categories) {
      map.set(cat.id, cat.name);
    }
    return map;
  }, [categories]);

  const previewGift = useMemo(
    () => (previewGiftId ? gifts.find((g) => g.id === previewGiftId) ?? null : null),
    [gifts, previewGiftId],
  );

  const filteredGifts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const now = Date.now();
    const DAY_MS = 86_400_000;

    const list = gifts.filter((gift) => {
      if (selectedCategoryId !== 'all' && gift.categoryId !== selectedCategoryId) return false;
      if (formatFilter !== 'all' && gift.format !== formatFilter) return false;

      if (sizeFilter === 'small' && gift.size >= 2 * 1024 * 1024) return false;
      if (sizeFilter === 'medium' && (gift.size < 2 * 1024 * 1024 || gift.size > 10 * 1024 * 1024))
        return false;
      if (sizeFilter === 'large' && gift.size <= 10 * 1024 * 1024) return false;

      if (durationFilter === 'short' && gift.duration > 5) return false;
      if (durationFilter === 'medium' && (gift.duration <= 5 || gift.duration > 15)) return false;
      if (durationFilter === 'long' && gift.duration <= 15) return false;

      if (dateFilter !== 'all') {
        const createdMs = new Date(gift.createdAt).getTime();
        const ageMs = now - createdMs;
        if (dateFilter === 'today' && ageMs > DAY_MS) return false;
        if (dateFilter === 'week' && ageMs > 7 * DAY_MS) return false;
        if (dateFilter === 'month' && ageMs > 30 * DAY_MS) return false;
      }

      if (mergeStatusFilter === 'merged' && !gift.merged) return false;
      if (mergeStatusFilter === 'unmerged' && gift.merged) return false;

      if (q) {
        const catName = (categoryMap.get(gift.categoryId) || '').toLowerCase();
        const matches =
          gift.name.toLowerCase().includes(q) ||
          gift.id.toLowerCase().includes(q) ||
          catName.includes(q);
        if (!matches) return false;
      }

      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      switch (sortBy) {
        case 'oldest':
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        case 'name_asc':
          return a.name.localeCompare(b.name, 'ar');
        case 'name_desc':
          return b.name.localeCompare(a.name, 'ar');
        case 'size_desc':
          return b.size - a.size;
        case 'duration_desc':
          return b.duration - a.duration;
        case 'newest':
        default:
          return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      }
    });

    return sorted;
  }, [
    gifts,
    selectedCategoryId,
    searchQuery,
    formatFilter,
    sizeFilter,
    durationFilter,
    dateFilter,
    mergeStatusFilter,
    sortBy,
    categoryMap,
  ]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      selectedCategoryId !== 'all' ||
      formatFilter !== 'all' ||
      sizeFilter !== 'all' ||
      durationFilter !== 'all' ||
      dateFilter !== 'all' ||
      mergeStatusFilter !== 'all',
  );

  const resetFilters = () => {
    setSearchQuery('');
    setSelectedCategoryId('all');
    setFormatFilter('all');
    setSizeFilter('all');
    setDurationFilter('all');
    setDateFilter('all');
    setMergeStatusFilter('all');
    setSortBy('newest');
  };

  // Handlers
  const handleAddCategory = async (name: string) => {
    try {
      const res = await createCategory(name);
      await refreshLibrary();
      notify('success', res.message);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر إضافة التصنيف');
    }
  };

  const handleRenameCategory = async (id: string, name: string) => {
    try {
      const res = await renameCategory(id, name);
      await refreshLibrary();
      notify('success', res.message);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تعديل التصنيف');
    }
  };

  const handleDeleteCategory = async (id: string) => {
    try {
      const res = await deleteCategory(id);
      await refreshLibrary();
      notify('success', res.message);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حذف التصنيف');
    }
  };

  const handleUpdateGift = async (id: string, payload: {name?: string; categoryId?: string}) => {
    try {
      const res = await updateGift(id, payload);
      await refreshLibrary();
      notify('success', res.message);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر تحديث بيانات الهدية');
    }
  };

  const handleConfirmDelete = async (gift: Gift) => {
    setIsDeleting(true);
    try {
      const res = await deleteGift(gift.id);
      if (previewGiftId === gift.id) setPreviewGiftId(null);
      setDeleteTarget(null);
      await refreshLibrary();
      notify('success', res.message);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر حذف الهدية');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleMergeGift = async (gift: Gift) => {
    setMergingIds((prev) => new Set(prev).add(gift.id));
    try {
      const res = await mergeGiftToCode(gift.id);
      await refreshLibrary();
      notify(
        'success',
        `تم دمج ${gift.id} داخل الكود بنجاح`,
        `تم نسخ الفيديو إلى ${res.entry.file} وتحديث gifts-manifest.json`,
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'فشل دمج الهدية');
    } finally {
      setMergingIds((prev) => {
        const next = new Set(prev);
        next.delete(gift.id);
        return next;
      });
    }
  };

  const handleUnmergeGift = async (gift: Gift) => {
    setMergingIds((prev) => new Set(prev).add(gift.id));
    try {
      const res = await unmergeGiftFromCode(gift.id);
      await refreshLibrary();
      notify('info', res.message);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر فك الدمج');
    } finally {
      setMergingIds((prev) => {
        const next = new Set(prev);
        next.delete(gift.id);
        return next;
      });
    }
  };

  const handleMergeAll = async () => {
    if (isMergingAll) return;
    setIsMergingAll(true);
    try {
      const res = await mergeAllGiftsToCode();
      await refreshLibrary();
      notify(
        res.mergedCount > 0 ? 'success' : 'info',
        res.message,
        `إجمالي الهدايا المدمجة في المشروع الآن: ${res.manifestCount}`,
      );
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر دمج الهدايا');
    } finally {
      setIsMergingAll(false);
    }
  };

  const handleImportBackup = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await importBackupJson(parsed);
      await refreshLibrary();
      notify('success', res.message);
    } catch (err) {
      notify(
        'error',
        'فشل استيراد النسخة الاحتياطية',
        err instanceof Error ? err.message : 'تأكد من أن الملف بصيغة JSON صالحة',
      );
    }
  };

  const visibleGifts = filteredGifts.slice(0, visibleCount);
  const unmergedCount = gifts.filter((g) => !g.merged).length;

  return (
    <div className="min-h-screen flex flex-col bg-[#080A0F] text-[#F4F1EA]">
      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 h-16 bg-[#0B101A]/95 backdrop-blur-md border-b border-white/[0.08] px-4 sm:px-6 flex items-center justify-between gap-8">
        {/* Zone 1: Brand Wordmark */}
        <button
          type="button"
          onClick={() => setActiveView('library')}
          className="inline-flex items-center gap-2.5 text-right whitespace-nowrap shrink-0 cursor-pointer focus:outline-none"
        >
          <span className="w-8 h-8 rounded-lg bg-[#D4AF37]/15 border border-[#D4AF37]/40 text-[#D4AF37] flex items-center justify-center shrink-0">
            <Crown className="w-4 h-4" />
          </span>
          <span className="font-brand text-base sm:text-lg font-extrabold tracking-wide text-[#F4F1EA]">
            AHMED <span className="text-[#D4AF37]">GIFT LIBRARY</span>
          </span>
        </button>

        {/* Zone 2: Clean Single-Line Nav Links */}
        <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
          <button
            type="button"
            onClick={() => setActiveView('library')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeView === 'library'
                ? 'border-[#D4AF37] text-[#F4F1EA]'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            المكتبة
          </button>
          <button
            type="button"
            onClick={() => setActiveView('manage')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeView === 'manage'
                ? 'border-[#D4AF37] text-[#F4F1EA]'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            لوحة الإدارة
          </button>
          <button
            type="button"
            onClick={() => setActiveView('manifest')}
            className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeView === 'manifest'
                ? 'border-[#D4AF37] text-[#F4F1EA]'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            ملف الكود JSON
          </button>
        </nav>

        {/* Zone 3: Single Primary Action CTA */}
        <button
          type="button"
          onClick={() => setUploadOpen(true)}
          className="h-10 px-4 sm:px-5 rounded-lg bg-[#D4AF37] hover:bg-[#E5C453] text-[#080A0F] font-brand text-xs sm:text-sm font-bold inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4 stroke-[2.5]" />
          <span>ADD NEW GIFT</span>
        </button>
      </header>

      {/* Mobile Compact Navigation Bar */}
      <div className="md:hidden border-b border-white/[0.07] bg-[#0B101A] px-4 py-2 flex items-center gap-4 text-xs font-medium overflow-x-auto">
        <button
          type="button"
          onClick={() => setActiveView('library')}
          className={`whitespace-nowrap shrink-0 py-1 ${
            activeView === 'library' ? 'text-[#D4AF37] font-bold' : 'text-slate-400'
          }`}
        >
          المكتبة
        </button>
        <button
          type="button"
          onClick={() => setActiveView('manage')}
          className={`whitespace-nowrap shrink-0 py-1 ${
            activeView === 'manage' ? 'text-[#D4AF37] font-bold' : 'text-slate-400'
          }`}
        >
          لوحة الإدارة
        </button>
        <button
          type="button"
          onClick={() => setActiveView('manifest')}
          className={`whitespace-nowrap shrink-0 py-1 ${
            activeView === 'manifest' ? 'text-[#D4AF37] font-bold' : 'text-slate-400'
          }`}
        >
          ملف الكود JSON
        </button>
      </div>

      {/* Main Workspace Layout */}
      <div className="flex-1 flex min-w-0">
        {activeView === 'library' && (
          <CategorySidebar
            categories={categories}
            gifts={gifts}
            selectedCategoryId={selectedCategoryId}
            onSelectCategory={setSelectedCategoryId}
            onAddCategory={handleAddCategory}
            onRenameCategory={handleRenameCategory}
            onDeleteCategory={handleDeleteCategory}
            isOpenMobile={mobileSidebarOpen}
            onCloseMobile={() => setMobileSidebarOpen(false)}
          />
        )}

        <main className="flex-1 min-w-0 p-5 sm:p-7 max-w-[1600px] mx-auto w-full">
          {loading ? (
            <div className="space-y-6">
              <div className="h-14 rounded-xl bg-[#0E1522] animate-pulse" />
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                {Array.from({length: 8}).map((_, i) => (
                  <div
                    key={i}
                    className="h-72 rounded-xl bg-[#0E1522] border border-white/[0.06] animate-pulse"
                  />
                ))}
              </div>
            </div>
          ) : loadError ? (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-8 text-center space-y-3">
              <p className="text-sm font-bold text-rose-200">{loadError}</p>
              <button
                type="button"
                onClick={refreshLibrary}
                className="h-9 px-4 rounded-lg bg-[#D4AF37] text-[#080A0F] text-xs font-bold"
              >
                إعادة المحاولة
              </button>
            </div>
          ) : activeView === 'library' ? (
            <div className="space-y-6">
              {/* Clean Summary Strip (Zero nested card clutter) */}
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-white/[0.07]">
                <div>
                  <h1 className="text-xl sm:text-2xl font-bold text-[#F4F1EA]">
                    {selectedCategoryId === 'all'
                      ? 'مكتبة الهدايا المتحركة'
                      : categoryMap.get(selectedCategoryId) || 'مكتبة الهدايا'}
                  </h1>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1.5 text-xs text-slate-400">
                    <span>
                      إجمالي الهدايا:{' '}
                      <strong className="font-code text-[#F4F1EA]">{gifts.length}</strong>
                    </span>
                    <span aria-hidden="true" className="text-slate-600">
                      ·
                    </span>
                    <span>
                      مدمجة في الكود:{' '}
                      <strong className="font-code text-emerald-400">
                        {library?.stats.mergedGifts ?? 0}
                      </strong>
                    </span>
                    <span aria-hidden="true" className="text-slate-600">
                      ·
                    </span>
                    <span>
                      الحجم الكلي:{' '}
                      <strong className="font-code text-slate-200">
                        {formatBytes(library?.stats.totalSizeBytes ?? 0)}
                      </strong>
                    </span>
                  </div>
                </div>

                {gifts.length > 0 && (
                  <div className="flex items-center gap-2.5 shrink-0">
                    <button
                      type="button"
                      disabled={isMergingAll || unmergedCount === 0}
                      onClick={handleMergeAll}
                      className="h-9 px-4 rounded-lg bg-[#121D30] hover:bg-[#192842] text-[#F3D98B] border border-[#D4AF37]/30 font-brand text-xs font-bold inline-flex items-center gap-2 transition-colors disabled:opacity-45 whitespace-nowrap cursor-pointer"
                    >
                      {isMergingAll ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Code2 className="w-3.5 h-3.5" />
                      )}
                      <span>MERGE ALL TO CODE ({unmergedCount})</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Filters & Search */}
              <FilterBar
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                selectedCategoryId={selectedCategoryId}
                onCategoryChange={setSelectedCategoryId}
                categories={categories}
                formatFilter={formatFilter}
                onFormatChange={setFormatFilter}
                sizeFilter={sizeFilter}
                onSizeChange={setSizeFilter}
                durationFilter={durationFilter}
                onDurationChange={setDurationFilter}
                dateFilter={dateFilter}
                onDateChange={setDateFilter}
                mergeStatusFilter={mergeStatusFilter}
                onMergeStatusChange={setMergeStatusFilter}
                sortBy={sortBy}
                onSortChange={setSortBy}
                onResetFilters={resetFilters}
                hasActiveFilters={hasActiveFilters}
                filteredCount={filteredGifts.length}
                totalCount={gifts.length}
                onOpenMobileCategories={() => setMobileSidebarOpen(true)}
              />

              {/* Gift Grid OR Empty State */}
              {gifts.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-[#D4AF37]/30 bg-[#0C121E] px-6 py-16 text-center max-w-2xl mx-auto my-8">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-[#D4AF37]/15 border border-[#D4AF37]/30 text-[#D4AF37] flex items-center justify-center mb-5">
                    <Upload className="w-7 h-7" />
                  </div>
                  <h2 className="text-xl font-bold text-[#F4F1EA]">
                    ابدأ برفع أول هدية متحركة إلى مكتبتك
                  </h2>
                  <p className="text-sm text-slate-400 mt-2 max-w-md mx-auto leading-relaxed">
                    ارفع ملفاً واحداً أو عدة ملفات MP4 دفعة واحدة. سيحصل كل ملف على ID تلقائي
                    وصورة مصغرة ومدة وحجم، ثم ادمجه مباشرة في الكود بضغطة زر.
                  </p>
                  <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-xs text-slate-400">
                    <span>1. ارفع MP4</span>
                    <span className="text-[#D4AF37]">←</span>
                    <span>2. ID تلقائي</span>
                    <span className="text-[#D4AF37]">←</span>
                    <span>3. معاينة فورية</span>
                    <span className="text-[#D4AF37]">←</span>
                    <span className="font-code text-[#F3D98B]">4. MERGE TO CODE</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setUploadOpen(true)}
                    className="mt-7 h-11 px-6 rounded-lg bg-[#D4AF37] hover:bg-[#E5C453] text-[#080A0F] font-brand text-sm font-bold inline-flex items-center gap-2 transition-colors cursor-pointer"
                  >
                    <Plus className="w-4 h-4 stroke-[2.5]" />
                    <span>ADD NEW GIFT</span>
                  </button>
                </div>
              ) : filteredGifts.length === 0 ? (
                <div className="rounded-xl border border-white/[0.08] bg-[#0E1522] p-12 text-center space-y-3">
                  <p className="text-sm font-semibold text-slate-200">
                    لا توجد هدايا تطابق معايير البحث أو الفلترة الحالية
                  </p>
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="h-9 px-4 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-[#D4AF37]"
                  >
                    عرض جميع الهدايا
                  </button>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                    {visibleGifts.map((gift) => (
                      <GiftCard
                        key={gift.id}
                        gift={gift}
                        categoryName={categoryMap.get(gift.categoryId) || 'غير مصنف'}
                        isMerging={mergingIds.has(gift.id)}
                        onPreview={(g) => setPreviewGiftId(g.id)}
                        onEdit={(g) => setEditGift(g)}
                        onDelete={(g) => setDeleteTarget(g)}
                        onMerge={handleMergeGift}
                        onCopiedId={(id) => notify('info', `تم نسخ المعرّف ${id}`)}
                      />
                    ))}
                  </div>

                  {visibleCount < filteredGifts.length && (
                    <div className="pt-4 text-center">
                      <button
                        type="button"
                        onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                        className="h-10 px-6 rounded-lg bg-[#0E1522] hover:bg-[#162134] border border-white/[0.1] text-xs font-semibold text-slate-200 transition-colors cursor-pointer"
                      >
                        عرض المزيد ({filteredGifts.length - visibleCount} هدية متبقية)
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : (
            <ManagementPanel
              key={activeView}
              gifts={gifts}
              categories={categories}
              manifest={manifest}
              mergingIds={mergingIds}
              isMergingAll={isMergingAll}
              onOpenUpload={() => setUploadOpen(true)}
              onMergeSingle={handleMergeGift}
              onUnmergeSingle={handleUnmergeGift}
              onMergeAll={handleMergeAll}
              onInlineUpdateGift={handleUpdateGift}
              onDeleteGift={(g) => setDeleteTarget(g)}
              onPreviewGift={(g) => setPreviewGiftId(g.id)}
              onImportBackup={handleImportBackup}
              onNotify={notify}
              initialFocusManifest={activeView === 'manifest'}
            />
          )}
        </main>
      </div>

      {/* Modals */}
      <UploadModal
        isOpen={uploadOpen}
        categories={categories}
        defaultCategoryId={selectedCategoryId}
        onClose={() => setUploadOpen(false)}
        onCompleted={async (uploadedGifts, mergedCount) => {
          await refreshLibrary();
          notify(
            'success',
            `تم رفع ${uploadedGifts.length} هدية بنجاح`,
            mergedCount > 0
              ? `تم دمج ${mergedCount} هدية تلقائياً داخل الكود`
              : `أول معرّف تم إنشاؤه: ${uploadedGifts[0]?.id}`,
          );
        }}
      />

      <GiftPreviewModal
        gift={previewGift}
        categoryName={previewGift ? categoryMap.get(previewGift.categoryId) || 'غير مصنف' : ''}
        isMerging={previewGift ? mergingIds.has(previewGift.id) : false}
        onClose={() => setPreviewGiftId(null)}
        onMerge={handleMergeGift}
        onUnmerge={handleUnmergeGift}
        onEdit={(g) => setEditGift(g)}
        onDelete={(g) => setDeleteTarget(g)}
        onNotify={notify}
      />

      <EditGiftModal
        gift={editGift}
        categories={categories}
        onClose={() => setEditGift(null)}
        onSave={handleUpdateGift}
      />

      <ConfirmDeleteModal
        gift={deleteTarget}
        isDeleting={isDeleting}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={handleConfirmDelete}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
