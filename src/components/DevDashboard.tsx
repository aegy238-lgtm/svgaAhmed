import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  FileJson,
  FolderPlus,
  Loader2,
  Lock,
  Pencil,
  Plus,
  ShieldCheck,
  Star,
  Trash2,
  Unlink,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import {useRef, useState} from 'react';
import type {AppLanguage, Category, Gift, MergedGiftEntry} from '../types/gift';
import {relinkGiftVideo} from '../utils/api';
import {cleanFileNameToTitle, copyToClipboard, extractVideoMetadata, formatBytes, formatDuration} from '../utils/media';

interface DevDashboardProps {
  lang: AppLanguage;
  gifts: Gift[];
  categories: Category[];
  manifest: MergedGiftEntry[];
  mergingIds: Set<string>;
  isMergingAll: boolean;
  onBackToShowcase: () => void;
  onPreviewPublishedMode: () => void;
  onOpenUpload: () => void;
  onMergeSingle: (gift: Gift) => void;
  onUnmergeSingle: (gift: Gift) => void;
  onMergeAll: () => void;
  onInlineUpdateGift: (
    id: string,
    payload: {name?: string; categoryId?: string; featured?: boolean},
  ) => Promise<void>;
  onDeleteGift: (gift: Gift) => void;
  onPreviewGift: (gift: Gift) => void;
  onAddCategory: (name: string, nameEn?: string) => Promise<void>;
  onRenameCategory: (id: string, name: string, nameEn?: string) => Promise<void>;
  onDeleteCategory: (id: string) => Promise<void>;
  onImportBackup: (file: File) => Promise<void>;
  onRefreshLibrary: () => Promise<void>;
  onAtomicDeleteAll: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export function DevDashboard({
  lang,
  gifts,
  categories,
  manifest,
  mergingIds,
  isMergingAll,
  onBackToShowcase,
  onPreviewPublishedMode,
  onOpenUpload,
  onMergeSingle,
  onUnmergeSingle,
  onMergeAll,
  onInlineUpdateGift,
  onDeleteGift,
  onPreviewGift,
  onAddCategory,
  onRenameCategory,
  onDeleteCategory,
  onImportBackup,
  onRefreshLibrary,
  onAtomicDeleteAll,
  onNotify,
}: DevDashboardProps) {
  const isAr = lang === 'ar';
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const batchRelinkInputRef = useRef<HTMLInputElement | null>(null);
  const singleRelinkInputRef = useRef<HTMLInputElement | null>(null);
  const [singleRelinkTargetId, setSingleRelinkTargetId] = useState<string | null>(null);
  const [relinkingState, setRelinkingState] = useState<{done: number; total: number} | null>(null);
  const [atomicUnlocked, setAtomicUnlocked] = useState(false);
  const [atomicModalOpen, setAtomicModalOpen] = useState(false);
  const [atomicConfirmChecked, setAtomicConfirmChecked] = useState(false);
  const [isAtomicDeleting, setIsAtomicDeleting] = useState(false);
  const [activeTab, setActiveTab] = useState<'gifts' | 'categories' | 'manifest'>('gifts');
  const [editingNames, setEditingNames] = useState<Record<string, string>>({});
  const [importing, setImporting] = useState(false);
  const [copiedManifest, setCopiedManifest] = useState(false);

  // Category CRUD state
  const [newCatAr, setNewCatAr] = useState('');
  const [newCatEn, setNewCatEn] = useState('');
  const [catBusy, setCatBusy] = useState(false);
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editingCatAr, setEditingCatAr] = useState('');
  const [editingCatEn, setEditingCatEn] = useState('');

  const missingVideoGifts = gifts.filter((g) => g.videoAvailable === false);
  const unmergedCount = gifts.filter((g) => !g.merged && g.videoAvailable !== false).length;

  const handleExportBackup = () => {
    window.location.href = '/api/backup/export';
    onNotify('info', isAr ? 'جاري تحميل النسخة الاحتياطية (JSON)' : 'Downloading library backup');
  };

  const handleImportFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    try {
      await onImportBackup(file);
    } finally {
      setImporting(false);
    }
  };

  const handleSingleRelinkChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetId = singleRelinkTargetId;
    e.target.value = '';
    setSingleRelinkTargetId(null);
    if (!file || !targetId) return;

    setRelinkingState({done: 0, total: 1});
    try {
      const info = await extractVideoMetadata(file);
      if (!info.playable) {
        onNotify('error', isAr ? 'ملف الفيديو تالف أو غير صالح للتشغيل' : 'Video file is corrupt or unplayable');
        return;
      }
      const res = await relinkGiftVideo({id: targetId, file, duration: info.duration});
      await onRefreshLibrary();
      notifySuccessRelink(res.message);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'فشل ربط ملف الفيديو');
    } finally {
      setRelinkingState(null);
    }
  };

  const notifySuccessRelink = (msg: string) => {
    onNotify('success', msg);
  };

  const handleBatchRelinkChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).filter(
      (f) => f.type === 'video/mp4' || f.name.toLowerCase().endsWith('.mp4'),
    );
    e.target.value = '';
    if (files.length === 0) return;

    const giftsById = new Map(gifts.map((g) => [g.id.toUpperCase(), g]));
    const giftsByName = new Map(gifts.map((g) => [g.name.trim().toLowerCase(), g]));
    const matches: Array<{gift: Gift; file: File}> = [];

    for (const file of files) {
      const upper = file.name.toUpperCase();
      const idMatch = upper.match(/GIFT_(\d{6,})/);
      let matched: Gift | undefined;
      if (idMatch) {
        matched = giftsById.get(`GIFT_${idMatch[1]}`);
      }
      if (!matched) {
        const numMatch = file.name.replace(/\.[^/.]+$/, '').match(/^(\d{1,6})$/);
        if (numMatch) {
          const padded = `GIFT_${numMatch[1].padStart(6, '0')}`;
          matched = giftsById.get(padded);
        }
      }
      if (!matched) {
        matched = giftsByName.get(cleanFileNameToTitle(file.name).toLowerCase());
      }
      if (matched) {
        matches.push({gift: matched, file});
      }
    }

    if (matches.length === 0) {
      onNotify(
        'error',
        isAr
          ? 'لم يتم مطابقة أي ملف MP4 مع الهدايا الحالية'
          : 'No MP4 files matched existing Gift IDs',
        isAr
          ? 'تأكد أن أسماء الملفات تبدأ برقم الهدية مثل GIFT_000001.mp4 أو استخدم زر الرفع في صف الهدية.'
          : 'Ensure filenames match IDs like GIFT_000001.mp4, or upload individually per row.',
      );
      return;
    }

    setRelinkingState({done: 0, total: matches.length});
    let restored = 0;
    for (let i = 0; i < matches.length; i += 1) {
      const {gift, file} = matches[i];
      try {
        const info = await extractVideoMetadata(file);
        if (info.playable) {
          await relinkGiftVideo({id: gift.id, file, duration: info.duration});
          restored += 1;
        }
      } catch {
        // Continue restoring remaining files
      }
      setRelinkingState({done: i + 1, total: matches.length});
    }

    await onRefreshLibrary();
    setRelinkingState(null);
    onNotify(
      restored > 0 ? 'success' : 'error',
      isAr
        ? `تم استعادة ودمج ${restored} من ${matches.length} ملف فيديو بنجاح`
        : `Restored & merged ${restored} of ${matches.length} MP4 files`,
    );
  };

  const handleNameCommit = async (gift: Gift) => {
    const draft = editingNames[gift.id];
    if (draft === undefined) return;
    const trimmed = draft.trim();
    if (!trimmed || trimmed === gift.name) {
      setEditingNames((prev) => {
        const next = {...prev};
        delete next[gift.id];
        return next;
      });
      return;
    }
    await onInlineUpdateGift(gift.id, {name: trimmed});
    setEditingNames((prev) => {
      const next = {...prev};
      delete next[gift.id];
      return next;
    });
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatAr.trim() || catBusy) return;
    setCatBusy(true);
    try {
      await onAddCategory(newCatAr.trim(), newCatEn.trim() || newCatAr.trim());
      setNewCatAr('');
      setNewCatEn('');
    } finally {
      setCatBusy(false);
    }
  };

  const handleSaveCategory = async (id: string) => {
    if (!editingCatAr.trim() || catBusy) return;
    setCatBusy(true);
    try {
      await onRenameCategory(id, editingCatAr.trim(), editingCatEn.trim() || editingCatAr.trim());
      setEditingCatId(null);
    } finally {
      setCatBusy(false);
    }
  };

  const manifestText = JSON.stringify(manifest, null, 2);

  const handleCopyManifest = async () => {
    const ok = await copyToClipboard(manifestText);
    if (ok) {
      setCopiedManifest(true);
      onNotify('success', isAr ? 'تم نسخ ملف الكود JSON' : 'Copied manifest JSON');
      window.setTimeout(() => setCopiedManifest(false), 1600);
    }
  };

  return (
    <div className="max-w-[1360px] mx-auto px-5 sm:px-8 lg:px-10 py-8 space-y-6">
      {/* Dev-Only Visibility Guarantee Banner */}
      <div className="rounded-xl bg-[#0B1C22] border border-[#2DD4BF]/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs text-[#CCFBF1]">
          <ShieldCheck className="w-4 h-4 text-[#2DD4BF] shrink-0" />
          <span>
            {isAr
              ? 'لوحة التحكم الخاصة بالتطوير فقط — هذه اللوحة وأزرار الرفع والدمج تختفي تلقائياً ولا تظهر في النسخة المنشورة.'
              : 'Development-Only Dashboard — hidden automatically and blocked in published/shared builds.'}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onPreviewPublishedMode}
            className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5 text-[#2DD4BF]" />
            <span>{isAr ? 'معاينة النسخة المنشورة' : 'Preview Published View'}</span>
          </button>

          <button
            type="button"
            onClick={onBackToShowcase}
            className="h-8 px-3 rounded-lg bg-[#2DD4BF]/15 hover:bg-[#2DD4BF]/25 text-xs font-semibold text-[#5EEAD4] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{isAr ? 'العودة للعرض' : 'Back to Showcase'}</span>
          </button>
        </div>
      </div>

      {/* Missing MP4 Recovery Banner */}
      {missingVideoGifts.length > 0 && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-400/35 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-100">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-bold">
                {isAr
                  ? `تنبيه: ${missingVideoGifts.length} هدية بدون ملف فيديو (MP4) على الخادم`
                  : `Warning: ${missingVideoGifts.length} gifts are missing their MP4 video files`}
              </p>
              <p className="text-amber-200/80 leading-relaxed">
                {isAr
                  ? 'البيانات والصور المصغرة موجودة، لكن ملفات الفيديو في public/gifts غير موجودة (تحدث عند نسخ المشروع أو نقله دون ملفات MP4). اختر ملفات MP4 لاستعادتها تلقائياً حسب GIFT_XXXXXX.'
                  : 'Metadata and thumbnails are present, but MP4 files in public/gifts are missing. Select your MP4 files to auto-match by GIFT_XXXXXX ID and merge them.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <input
              ref={batchRelinkInputRef}
              type="file"
              accept="video/mp4,.mp4"
              multiple
              className="hidden"
              onChange={handleBatchRelinkChange}
            />
            <input
              ref={singleRelinkInputRef}
              type="file"
              accept="video/mp4,.mp4"
              className="hidden"
              onChange={handleSingleRelinkChange}
            />
            <button
              type="button"
              disabled={Boolean(relinkingState)}
              onClick={() => batchRelinkInputRef.current?.click()}
              className="h-9 px-4 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#0A101B] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {relinkingState ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>
                    {relinkingState.done}/{relinkingState.total}
                  </span>
                </>
              ) : (
                <>
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {isAr ? 'استعادة ملفات MP4 دفعة واحدة' : 'Restore MP4s (Batch)'}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Header + Primary Actions */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
        <div>
          <h1 className="font-brand text-2xl font-bold text-white">
            {isAr ? 'لوحة تحكم المكتبة (Dev Dashboard)' : 'Library Dev Dashboard'}
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            {isAr
              ? 'ارفع ملفات MP4، اختر المختارات المميزة، أدر التصنيفات، وادمج الهدايا فعلياً داخل الكود قبل النشر'
              : 'Upload MP4 gifts, star Visual Picks, manage categories, and merge files into project code before publishing'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenUpload}
            className="h-9 px-4 rounded-lg accent-gradient-bg text-[#04120F] font-brand text-xs font-bold inline-flex items-center gap-1.5 transition-all whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4 stroke-[2.5]" />
            <span>ADD NEW GIFT</span>
          </button>

          <button
            type="button"
            disabled={isMergingAll || unmergedCount === 0}
            onClick={onMergeAll}
            className="h-9 px-4 rounded-lg bg-[#0E2429] hover:bg-[#133138] text-[#5EEAD4] border border-[#2DD4BF]/35 font-brand text-xs font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-45 whitespace-nowrap cursor-pointer"
          >
            {isMergingAll ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Code2 className="w-4 h-4" />
            )}
            <span>MERGE ALL ({unmergedCount})</span>
          </button>

          <button
            type="button"
            onClick={handleExportBackup}
            className="h-9 px-3.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#2DD4BF]" />
            <span>{isAr ? 'تصدير نسخة احتياطية' : 'Export Backup'}</span>
          </button>

          <input
            ref={backupInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={handleImportFileChange}
          />
          <button
            type="button"
            disabled={importing}
            onClick={() => backupInputRef.current?.click()}
            className="h-9 px-3.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {importing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2DD4BF]" />
            ) : (
              <Upload className="w-3.5 h-3.5 text-[#2DD4BF]" />
            )}
            <span>{isAr ? 'استيراد نسخة' : 'Import Backup'}</span>
          </button>

          {gifts.length > 0 && (
            <div className="inline-flex items-center rounded-lg border border-rose-500/30 bg-rose-500/[0.06] p-0.5 gap-1">
              <button
                type="button"
                onClick={() => setAtomicUnlocked((prev) => !prev)}
                className={`h-8 px-2.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                  atomicUnlocked
                    ? 'bg-amber-400/20 text-amber-200 border border-amber-400/40'
                    : 'text-slate-300 hover:text-white hover:bg-white/[0.06]'
                }`}
                title={
                  isAr
                    ? 'قفل أمان لتفعيل زر الحذف الذري لكل الهدايا'
                    : 'Safety lock for atomic delete all'
                }
              >
                {atomicUnlocked ? (
                  <Unlock className="w-3.5 h-3.5 text-amber-300" />
                ) : (
                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                )}
                <span>{atomicUnlocked ? (isAr ? 'مفتوح' : 'Unlocked') : isAr ? 'القفل الذري' : 'Atomic Lock'}</span>
              </button>

              <button
                type="button"
                disabled={!atomicUnlocked || isAtomicDeleting}
                onClick={() => {
                  setAtomicConfirmChecked(false);
                  setAtomicModalOpen(true);
                }}
                className="h-8 px-3 rounded-md bg-rose-600 hover:bg-rose-500 disabled:bg-rose-950/50 disabled:text-rose-300/40 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isAr ? `حذف الكل (${gifts.length})` : `Delete All (${gifts.length})`}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#0A101B] border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setActiveTab('gifts')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'gifts'
                ? 'accent-gradient-bg text-[#04120F]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {isAr ? `إدارة الهدايا (${gifts.length})` : `Gifts (${gifts.length})`}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('categories')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'categories'
                ? 'accent-gradient-bg text-[#04120F]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            {isAr ? `التصنيفات (${categories.length})` : `Categories (${categories.length})`}
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('manifest')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              activeTab === 'manifest'
                ? 'accent-gradient-bg text-[#04120F]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <FileJson className="w-3.5 h-3.5" />
            <span>
              {isAr ? `ملف الكود JSON (${manifest.length})` : `Code Manifest (${manifest.length})`}
            </span>
          </button>
        </div>

        <span className="font-code text-xs text-slate-400" dir="ltr">
          public/gifts/ · public/gifts-manifest.json
        </span>
      </div>

      {/* TAB 1: GIFTS TABLE */}
      {activeTab === 'gifts' && (
        gifts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#2DD4BF]/30 bg-[#0A101B] p-12 text-center space-y-3">
            <p className="text-sm font-semibold text-white">
              {isAr ? 'لا توجد هدايا مرفوعة بعد' : 'No gifts uploaded yet'}
            </p>
            <p className="text-xs text-slate-400">
              {isAr
                ? 'ارفع ملفات MP4 الآن ليتم توليد ID تلقائي ودمجها في المشروع قبل النشر'
                : 'Upload MP4 files to assign automatic IDs and merge them into project code'}
            </p>
            <button
              type="button"
              onClick={onOpenUpload}
              className="mt-2 h-10 px-5 rounded-lg accent-gradient-bg text-[#04120F] font-brand text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
            >
              <Plus className="w-4 h-4 stroke-[2.5]" />
              <span>ADD NEW GIFT</span>
            </button>
          </div>
        ) : (
          <div className="rounded-xl border border-white/[0.08] bg-[#0A101B] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-start border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#070B14] text-[11px] font-semibold text-slate-400">
                    <th className="py-3 px-4 whitespace-nowrap text-start">ID</th>
                    <th className="py-3 px-4 min-w-[190px] text-start">
                      {isAr ? 'الاسم (تعديل مباشر)' : 'Name (Inline edit)'}
                    </th>
                    <th className="py-3 px-4 min-w-[155px] text-start">
                      {isAr ? 'التصنيف' : 'Category'}
                    </th>
                    <th className="py-3 px-4 whitespace-nowrap text-center">
                      {isAr ? 'مميزة' : 'Pick'}
                    </th>
                    <th className="py-3 px-4 whitespace-nowrap text-start">
                      {isAr ? 'الحجم' : 'Size'}
                    </th>
                    <th className="py-3 px-4 whitespace-nowrap text-start">
                      {isAr ? 'المدة' : 'Duration'}
                    </th>
                    <th className="py-3 px-4 whitespace-nowrap text-start">
                      {isAr ? 'الكود' : 'Code'}
                    </th>
                    <th className="py-3 px-4 whitespace-nowrap text-end">
                      {isAr ? 'إجراءات' : 'Actions'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-xs">
                  {gifts.map((gift) => {
                    const isMerging = mergingIds.has(gift.id);
                    const nameValue =
                      editingNames[gift.id] !== undefined ? editingNames[gift.id] : gift.name;

                    return (
                      <tr key={gift.id} className="hover:bg-white/[0.025] h-12">
                        <td
                          className="py-2 px-4 font-code text-[#5EEAD4] font-semibold whitespace-nowrap"
                          dir="ltr"
                        >
                          {gift.id}
                        </td>
                        <td className="py-2 px-4">
                          <input
                            type="text"
                            value={nameValue}
                            onChange={(e) =>
                              setEditingNames((prev) => ({...prev, [gift.id]: e.target.value}))
                            }
                            onBlur={() => handleNameCommit(gift)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                            }}
                            className="w-full h-8 px-2.5 rounded-md bg-transparent hover:bg-[#05080F] focus:bg-[#05080F] border border-transparent focus:border-[#2DD4BF]/50 text-slate-100 focus:outline-none"
                          />
                        </td>
                        <td className="py-2 px-4">
                          <select
                            value={gift.categoryId}
                            onChange={(e) =>
                              onInlineUpdateGift(gift.id, {categoryId: e.target.value})
                            }
                            className="h-8 px-2 rounded-md bg-[#05080F] border border-white/[0.08] text-slate-200 focus:outline-none focus:border-[#2DD4BF]/50 cursor-pointer"
                          >
                            {categories.map((cat) => (
                              <option key={cat.id} value={cat.id}>
                                {isAr ? cat.name : cat.nameEn || cat.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 px-4 text-center">
                          <button
                            type="button"
                            onClick={() =>
                              onInlineUpdateGift(gift.id, {featured: !gift.featured})
                            }
                            className={`p-1.5 rounded-md transition-colors cursor-pointer ${
                              gift.featured
                                ? 'text-[#2DD4BF] bg-[#2DD4BF]/12'
                                : 'text-slate-600 hover:text-slate-300'
                            }`}
                            title={isAr ? 'تمييز في Visual Picks' : 'Feature in Visual Picks'}
                          >
                            <Star
                              className={`w-4 h-4 ${gift.featured ? 'fill-current' : ''}`}
                            />
                          </button>
                        </td>
                        <td className="py-2 px-4 font-code text-slate-300 tabular-nums whitespace-nowrap">
                          {formatBytes(gift.size)}
                        </td>
                        <td className="py-2 px-4 font-code text-slate-300 tabular-nums whitespace-nowrap">
                          {formatDuration(gift.duration)}
                        </td>
                        <td className="py-2 px-4 whitespace-nowrap">
                          {gift.videoAvailable === false ? (
                            <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              <span>{isAr ? 'MP4 مفقود' : 'Missing MP4'}</span>
                            </span>
                          ) : gift.merged ? (
                            <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                              <Check className="w-3.5 h-3.5" />
                              <span>{isAr ? 'مدمجة' : 'Merged'}</span>
                            </span>
                          ) : (
                            <span className="text-slate-500">
                              {isAr ? 'غير مدمجة' : 'Unmerged'}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-4 whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => onPreviewGift(gift)}
                              className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
                              title={isAr ? 'معاينة' : 'Preview'}
                            >
                              <Eye className="w-4 h-4" />
                            </button>

                            {gift.videoAvailable === false ? (
                              <button
                                type="button"
                                disabled={Boolean(relinkingState)}
                                onClick={() => {
                                  setSingleRelinkTargetId(gift.id);
                                  singleRelinkInputRef.current?.click();
                                }}
                                className="h-7 px-2.5 rounded-md bg-amber-400/20 hover:bg-amber-400/30 border border-amber-400/40 text-amber-200 text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                              >
                                <Upload className="w-3 h-3" />
                                <span>{isAr ? 'رفع MP4' : 'Upload MP4'}</span>
                              </button>
                            ) : !gift.merged ? (
                              <button
                                type="button"
                                disabled={isMerging}
                                onClick={() => onMergeSingle(gift)}
                                className="h-7 px-2.5 rounded-md accent-gradient-bg text-[#04120F] font-brand text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50 cursor-pointer"
                              >
                                {isMerging ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Code2 className="w-3 h-3" />
                                )}
                                <span>MERGE</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isMerging}
                                onClick={() => onUnmergeSingle(gift)}
                                className="p-1.5 rounded-md text-slate-400 hover:text-amber-300 hover:bg-white/[0.06] cursor-pointer"
                                title={isAr ? 'فك الدمج' : 'Unmerge'}
                              >
                                <Unlink className="w-4 h-4" />
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => onDeleteGift(gift)}
                              className="p-1.5 rounded-md text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                              title={isAr ? 'حذف' : 'Delete'}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}

      {/* TAB 2: CATEGORIES MANAGER */}
      {activeTab === 'categories' && (
        <div className="space-y-5">
          <form
            onSubmit={handleCreateCategory}
            className="rounded-xl bg-[#0A101B] border border-white/[0.08] p-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
          >
            <input
              type="text"
              value={newCatAr}
              onChange={(e) => setNewCatAr(e.target.value)}
              placeholder={isAr ? 'اسم التصنيف بالعربي...' : 'Category Arabic name...'}
              className="flex-1 h-10 px-3.5 rounded-lg bg-[#05080F] border border-white/[0.1] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#2DD4BF]/50"
            />
            <input
              type="text"
              value={newCatEn}
              onChange={(e) => setNewCatEn(e.target.value)}
              placeholder={isAr ? 'الاسم بالإنجليزي (اختياري)...' : 'English name (optional)...'}
              className="flex-1 h-10 px-3.5 rounded-lg bg-[#05080F] border border-white/[0.1] text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#2DD4BF]/50"
            />
            <button
              type="submit"
              disabled={catBusy || !newCatAr.trim()}
              className="h-10 px-5 rounded-lg accent-gradient-bg text-[#04120F] font-bold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-45 whitespace-nowrap cursor-pointer"
            >
              <FolderPlus className="w-4 h-4" />
              <span>{isAr ? 'إضافة تصنيف' : 'Add Category'}</span>
            </button>
          </form>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {categories.map((cat) => {
              const count = gifts.filter((g) => g.categoryId === cat.id).length;
              const isEditing = editingCatId === cat.id;

              return (
                <div
                  key={cat.id}
                  className="rounded-xl bg-[#0A101B] border border-white/[0.08] p-4 flex items-center justify-between gap-3"
                >
                  {isEditing ? (
                    <div className="flex-1 flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={editingCatAr}
                        onChange={(e) => setEditingCatAr(e.target.value)}
                        className="flex-1 min-w-[120px] h-8 px-2.5 rounded-md bg-[#05080F] border border-[#2DD4BF]/50 text-xs text-white focus:outline-none"
                      />
                      <input
                        type="text"
                        value={editingCatEn}
                        onChange={(e) => setEditingCatEn(e.target.value)}
                        className="flex-1 min-w-[120px] h-8 px-2.5 rounded-md bg-[#05080F] border border-white/[0.15] text-xs text-slate-200 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleSaveCategory(cat.id)}
                        className="p-1.5 rounded-md accent-gradient-bg text-[#04120F]"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingCatId(null)}
                        className="p-1.5 rounded-md text-slate-400 hover:text-white"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{cat.name}</p>
                        <p className="text-xs text-slate-400 mt-0.5 flex items-center gap-2">
                          <span>{cat.nameEn || cat.id}</span>
                          <span>·</span>
                          <span className="font-code text-[#5EEAD4]">{count}</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCatId(cat.id);
                            setEditingCatAr(cat.name);
                            setEditingCatEn(cat.nameEn || '');
                          }}
                          className="p-2 rounded-lg text-slate-400 hover:text-[#2DD4BF] hover:bg-white/[0.06] cursor-pointer"
                          title={isAr ? 'تعديل' : 'Edit'}
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        {categories.length > 1 && (
                          <button
                            type="button"
                            onClick={() => onDeleteCategory(cat.id)}
                            className="p-2 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                            title={isAr ? 'حذف' : 'Delete'}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: LIVE MANIFEST JSON */}
      {activeTab === 'manifest' && (
        <div className="rounded-xl border border-white/[0.08] bg-[#0A101B] overflow-hidden">
          <div className="px-5 py-3.5 bg-[#070B14] border-b border-white/[0.07] flex items-center justify-between gap-3">
            <p className="text-xs text-slate-300">
              {isAr
                ? 'ملف الهدايا المدمجة فعلياً داخل المشروع (يُقرأ تلقائياً في النسخة المنشورة)'
                : 'Live merged gifts registry saved to disk and served in published builds'}
            </p>
            <button
              type="button"
              onClick={handleCopyManifest}
              className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedManifest ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedManifest ? (isAr ? 'نُسخ' : 'Copied') : 'JSON'}</span>
            </button>
          </div>
          <div className="p-5 bg-[#05080F]">
            <pre
              className="font-code text-xs leading-relaxed text-slate-300 overflow-x-auto max-h-[520px]"
              dir="ltr"
            >
              {manifestText}
            </pre>
          </div>
        </div>
      )}

      {/* Atomic Delete Confirmation Modal */}
      {atomicModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="atomic-delete-title"
          onClick={() => !isAtomicDeleting && setAtomicModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#0A101B] border border-rose-500/40 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
              <div className="flex items-center gap-2 text-rose-400">
                <AlertTriangle className="w-5 h-5" />
                <h2 id="atomic-delete-title" className="text-base font-bold text-white">
                  {isAr ? 'الحذف الذري لكل الهدايا المرفوعة' : 'Atomic Delete All Gifts'}
                </h2>
              </div>
              <button
                type="button"
                disabled={isAtomicDeleting}
                onClick={() => setAtomicModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white cursor-pointer"
                aria-label={isAr ? 'إغلاق' : 'Close'}
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              <p className="text-sm text-slate-200 leading-relaxed">
                {isAr
                  ? `سيتم حذف جميع الهدايا المرفوعة وعددها (${gifts.length}) نهائياً، بما يشمل:`
                  : `All ${gifts.length} uploaded gifts will be permanently deleted, including:`}
              </p>

              <ul className="text-xs text-slate-400 space-y-1.5 list-disc list-inside leading-relaxed">
                <li>
                  {isAr
                    ? 'جميع ملفات الفيديو MP4 والصور المصغرة (Thumbnails)'
                    : 'All MP4 videos and thumbnail files'}
                </li>
                <li>
                  {isAr
                    ? 'سجل المكتبة وملفات الكود (gifts-manifest.json و gifts.json)'
                    : 'Library registry and manifest JSON files'}
                </li>
                <li>
                  {isAr
                    ? 'إعادة عداد الترقيم التلقائي إلى GIFT_000001 (مع الإبقاء على التصنيفات)'
                    : 'Reset ID sequence back to GIFT_000001 (categories are preserved)'}
                </li>
              </ul>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-100 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={atomicConfirmChecked}
                  onChange={(e) => setAtomicConfirmChecked(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-rose-500 rounded cursor-pointer"
                />
                <span>
                  {isAr
                    ? 'أفهم أن الحذف الذري نهائي ولا يمكن التراجع عنه'
                    : 'I understand this atomic wipe is permanent and irreversible'}
                </span>
              </label>
            </div>

            <div className="px-6 py-4 bg-[#070B14] border-t border-white/[0.08] flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={isAtomicDeleting}
                onClick={() => setAtomicModalOpen(false)}
                className="h-9 px-4 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs font-medium text-slate-200 cursor-pointer"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={!atomicConfirmChecked || isAtomicDeleting}
                onClick={async () => {
                  setIsAtomicDeleting(true);
                  try {
                    await onAtomicDeleteAll();
                    setAtomicModalOpen(false);
                    setAtomicUnlocked(false);
                    setAtomicConfirmChecked(false);
                  } finally {
                    setIsAtomicDeleting(false);
                  }
                }}
                className="h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer"
              >
                {isAtomicDeleting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>{isAr ? 'تنفيذ الحذف الذري' : 'Execute Atomic Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
