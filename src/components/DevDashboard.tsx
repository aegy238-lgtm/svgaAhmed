import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  FileJson,
  Folder,
  FolderPlus,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Unlink,
  Unlock,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type {User} from 'firebase/auth';
import {useEffect, useRef, useState} from 'react';
import {
  ADMIN_EMAIL,
  isFirebaseAdminUser,
  onFirebaseAuthStateChanged,
  refreshFirebaseUser,
  resendFirebaseVerification,
  signOutFirebase,
} from '../firebase';
import type {
  AppLanguage,
  Category,
  Gift,
  LibraryData,
  MergedGiftEntry,
  ResourceFolderLink,
} from '../types/gift';
import {compressProject, optimizeAllGifts, relinkGiftVideo, updateMediaConfig} from '../utils/api';
import {cleanFileNameToTitle, copyToClipboard, extractVideoMetadata, formatBytes, formatDuration} from '../utils/media';
import {clearInMemoryAdminToken, getAdminHeaders} from '../utils/studioActivationClient';
import {UsersAdminsPanel} from './admin/UsersAdminsPanel';
import {AdminCodesPanel} from './studio/ActivationModals';

interface DevDashboardProps {
  lang: AppLanguage;
  gifts: Gift[];
  categories: Category[];
  manifest: MergedGiftEntry[];
  folders: ResourceFolderLink[];
  initialTab?: 'gifts' | 'categories' | 'links' | 'folders' | 'manifest' | 'codes' | 'users';
  isDevMode?: boolean;
  onTabChange?: (tab: 'gifts' | 'categories' | 'links' | 'folders' | 'manifest' | 'codes' | 'users') => void;
  cdnBaseUrl?: string;
  stats?: LibraryData['stats'];
  mergingIds: Set<string>;
  isMergingAll: boolean;
  onBackToShowcase: () => void;
  onPreviewPublishedMode: () => void;
  onOpenUpload: () => void;
  onOpenFoldersPreview: () => void;
  onMergeSingle: (gift: Gift) => void;
  onUnmergeSingle: (gift: Gift) => void;
  onMergeAll: () => void;
  onInlineUpdateGift: (
    id: string,
    payload: {name?: string; categoryId?: string; featured?: boolean; coverTime?: number | null},
  ) => Promise<void>;
  onDeleteGift: (gift: Gift) => void;
  onPreviewGift: (gift: Gift) => void;
  onAddCategory: (name: string, nameEn?: string) => Promise<void>;
  onRenameCategory: (id: string, name: string, nameEn?: string) => Promise<void>;
  onDeleteCategory: (id: string) => Promise<void>;
  onAddFolder: (payload: {
    title: string;
    url: string;
    previewUrl?: string;
    description?: string;
  }) => Promise<void>;
  onUpdateFolder: (
    id: string,
    payload: {
      title?: string;
      url?: string;
      previewUrl?: string;
      description?: string;
    },
  ) => Promise<void>;
  onDeleteFolder: (id: string) => Promise<void>;
  onImportBackup: (file: File) => Promise<void>;
  onRefreshLibrary: () => Promise<void>;
  onAtomicDeleteAll: () => Promise<void>;
  onAdminLogout?: () => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export function DevDashboard({
  lang,
  gifts,
  categories,
  manifest,
  folders,
  initialTab = 'gifts',
  isDevMode = false,
  onTabChange,
  cdnBaseUrl = '',
  stats,
  mergingIds,
  isMergingAll,
  onBackToShowcase,
  onPreviewPublishedMode,
  onOpenUpload,
  onOpenFoldersPreview,
  onMergeSingle,
  onUnmergeSingle,
  onMergeAll,
  onInlineUpdateGift,
  onDeleteGift,
  onPreviewGift,
  onAddCategory,
  onRenameCategory,
  onDeleteCategory,
  onAddFolder,
  onUpdateFolder,
  onDeleteFolder,
  onImportBackup,
  onRefreshLibrary,
  onAtomicDeleteAll,
  onAdminLogout,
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
  const [activeTab, setActiveTab] = useState<
    'gifts' | 'categories' | 'links' | 'folders' | 'manifest' | 'codes' | 'users'
  >(initialTab);
  const [editingNames, setEditingNames] = useState<Record<string, string>>({});
  const [editingCoverTimes, setEditingCoverTimes] = useState<Record<string, string>>({});
  const [importing, setImporting] = useState(false);
  const [copiedManifest, setCopiedManifest] = useState(false);
  const [isOptimizingAll, setIsOptimizingAll] = useState(false);
  const [isCompressingProject, setIsCompressingProject] = useState(false);
  const [draftCdnUrl, setDraftCdnUrl] = useState(cdnBaseUrl);
  const [savingCdn, setSavingCdn] = useState(false);
  const [copiedLinksKind, setCopiedLinksKind] = useState<'txt' | 'json' | string | null>(null);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [verifyingEmailBusy, setVerifyingEmailBusy] = useState(false);

  useEffect(() => {
    const unsub = onFirebaseAuthStateChanged((user) => {
      setFirebaseUser(user);
    });
    return unsub;
  }, []);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const selectTab = (
    next: 'gifts' | 'categories' | 'links' | 'folders' | 'manifest' | 'codes' | 'users',
  ) => {
    setActiveTab(next);
    onTabChange?.(next);
  };

  useEffect(() => {
    setDraftCdnUrl(cdnBaseUrl);
  }, [cdnBaseUrl]);

  // Category CRUD state
  const [newCatAr, setNewCatAr] = useState('');
  const [newCatEn, setNewCatEn] = useState('');
  const [catBusy, setCatBusy] = useState(false);
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [editingCatAr, setEditingCatAr] = useState('');
  const [editingCatEn, setEditingCatEn] = useState('');

  // Folder Links CRUD state
  const [newFolderTitle, setNewFolderTitle] = useState('');
  const [newFolderUrl, setNewFolderUrl] = useState('');
  const [newFolderPreviewUrl, setNewFolderPreviewUrl] = useState('');
  const [newFolderDesc, setNewFolderDesc] = useState('');
  const [folderBusy, setFolderBusy] = useState(false);
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editFolderTitle, setEditFolderTitle] = useState('');
  const [editFolderUrl, setEditFolderUrl] = useState('');
  const [editFolderPreviewUrl, setEditFolderPreviewUrl] = useState('');
  const [editFolderDesc, setEditFolderDesc] = useState('');

  const missingVideoGifts = gifts.filter((g) => g.videoAvailable === false);
  const unmergedCount = gifts.filter((g) => !g.merged && g.videoAvailable !== false).length;
  const unoptimizedCount = gifts.filter(
    (g) => g.sourceType !== 'external' && g.videoAvailable !== false && !g.optimized,
  ).length;
  const totalCurrentBytes = stats?.totalSizeBytes ?? gifts.reduce((acc, g) => acc + g.size, 0);
  const totalOriginalBytes =
    stats?.totalOriginalSizeBytes ??
    gifts.reduce((acc, g) => acc + (g.originalSize || g.size), 0);
  const totalSavedBytes = Math.max(0, totalOriginalBytes - totalCurrentBytes);
  const totalSavedPercent =
    totalOriginalBytes > 0 ? ((totalSavedBytes / totalOriginalBytes) * 100).toFixed(1) : '0.0';

  const handleExportBackup = async () => {
    try {
      onNotify('info', isAr ? 'جاري تحميل النسخة الاحتياطية (JSON)' : 'Downloading library backup');
      const res = await fetch('/api/backup/export', {headers: getAdminHeaders()});
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as {error?: string};
        throw new Error(err.error || 'تعذر تصدير النسخة الاحتياطية');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `ahmed-gifts-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'تعذر تصدير النسخة الاحتياطية');
    }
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

  const handleCoverTimeCommit = async (gift: Gift) => {
    const draft = editingCoverTimes[gift.id];
    if (draft === undefined) return;
    const clearDraft = () => {
      setEditingCoverTimes((prev) => {
        const next = {...prev};
        delete next[gift.id];
        return next;
      });
    };
    const trimmed = draft.trim();
    if (!trimmed) {
      if (gift.coverTime !== undefined) {
        await onInlineUpdateGift(gift.id, {coverTime: null});
      }
      clearDraft();
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed >= 36000) {
      clearDraft();
      return;
    }
    const nextVal = parsed === 0 ? null : Number(parsed.toFixed(2));
    if ((gift.coverTime ?? null) === nextVal) {
      clearDraft();
      return;
    }
    await onInlineUpdateGift(gift.id, {coverTime: nextVal});
    clearDraft();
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

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderTitle.trim() || !newFolderUrl.trim() || folderBusy) return;
    setFolderBusy(true);
    try {
      await onAddFolder({
        title: newFolderTitle.trim(),
        url: newFolderUrl.trim(),
        previewUrl: newFolderPreviewUrl.trim() || undefined,
        description: newFolderDesc.trim() || undefined,
      });
      setNewFolderTitle('');
      setNewFolderUrl('');
      setNewFolderPreviewUrl('');
      setNewFolderDesc('');
    } finally {
      setFolderBusy(false);
    }
  };

  const handleSaveFolder = async (id: string) => {
    if (!editFolderTitle.trim() || !editFolderUrl.trim() || folderBusy) return;
    setFolderBusy(true);
    try {
      await onUpdateFolder(id, {
        title: editFolderTitle.trim(),
        url: editFolderUrl.trim(),
        previewUrl: editFolderPreviewUrl.trim(),
        description: editFolderDesc.trim(),
      });
      setEditingFolderId(null);
    } finally {
      setFolderBusy(false);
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

  const resolveGiftFullLink = (gift: Gift) => {
    const raw = gift.externalVideoUrl || gift.videoUrl;
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw)) return raw;
    return `${window.location.origin}${raw.startsWith('/') ? raw : `/${raw}`}`;
  };

  const handleOptimizeAll = async () => {
    if (isOptimizingAll) return;
    setIsOptimizingAll(true);
    try {
      const res = await optimizeAllGifts();
      await onRefreshLibrary();
      onNotify(res.optimizedCount > 0 ? 'success' : 'info', res.message);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'تعذر ضغط الفيديوهات');
    } finally {
      setIsOptimizingAll(false);
    }
  };

  const handleCompressProject = async () => {
    if (isCompressingProject) return;
    setIsCompressingProject(true);
    try {
      const res = await compressProject();
      await onRefreshLibrary();
      onNotify('success', res.message);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'تعذر ضغط المشروع');
    } finally {
      setIsCompressingProject(false);
    }
  };

  const handleSaveCdn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingCdn) return;
    setSavingCdn(true);
    try {
      const res = await updateMediaConfig(draftCdnUrl.trim());
      await onRefreshLibrary();
      onNotify('success', res.message);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'تعذر حفظ إعدادات CDN');
    } finally {
      setSavingCdn(false);
    }
  };

  const handleResendAdminVerification = async () => {
    if (!firebaseUser || verifyingEmailBusy) return;
    setVerifyingEmailBusy(true);
    try {
      await resendFirebaseVerification(firebaseUser);
      onNotify(
        'success',
        isAr ? 'تم إرسال رابط تأكيد البريد الإلكتروني' : 'Verification email sent',
        firebaseUser.email || undefined,
      );
    } catch (err) {
      onNotify(
        'error',
        isAr ? 'تعذر إرسال رابط التأكيد' : 'Failed to send verification email',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setVerifyingEmailBusy(false);
    }
  };

  const handleRefreshAdminStatus = async () => {
    if (!firebaseUser || verifyingEmailBusy) return;
    setVerifyingEmailBusy(true);
    try {
      const updated = await refreshFirebaseUser(firebaseUser);
      setFirebaseUser({...updated} as User);
      if (updated.emailVerified) {
        onNotify('success', isAr ? 'تم تأكيد بريد الإدارة بنجاح' : 'Admin email verified');
      } else {
        onNotify('info', isAr ? 'لم يتم تأكيد البريد بعد، افتح رابط التأكيد في بريدك' : 'Email not verified yet');
      }
    } finally {
      setVerifyingEmailBusy(false);
    }
  };

  const handleAdminSignOut = async () => {
    clearInMemoryAdminToken();
    await signOutFirebase().catch(() => {});
    onAdminLogout?.();
    onNotify('info', isAr ? 'تم تسجيل الخروج من حساب لوحة التحكم' : 'Signed out of admin account');
  };

  const handleCopyAllLinks = async (format: 'txt' | 'json') => {
    const payload =
      format === 'txt'
        ? gifts.map((g) => `${g.id} | ${g.name} | ${resolveGiftFullLink(g)}`).join('\n')
        : JSON.stringify(
            gifts.map((g) => ({
              id: g.id,
              name: g.name,
              categoryId: g.categoryId,
              size: g.size,
              duration: g.duration,
              coverTime: g.coverTime ?? null,
              videoUrl: resolveGiftFullLink(g),
            })),
            null,
            2,
          );
    const ok = await copyToClipboard(payload);
    if (ok) {
      setCopiedLinksKind(format);
      onNotify(
        'success',
        isAr
          ? `تم نسخ روابط ${gifts.length} هدية بصيغة ${format.toUpperCase()}`
          : `Copied ${gifts.length} streaming links (${format.toUpperCase()})`,
      );
      window.setTimeout(() => setCopiedLinksKind(null), 1600);
    }
  };

  return (
    <div className="w-full max-w-[1360px] mx-auto px-3 sm:px-8 lg:px-10 py-4 sm:py-8 space-y-4 sm:space-y-6">
      {/* Dev-Only Visibility Guarantee Banner */}
      <div className="rounded-xl bg-[#0B1C22] border border-[#2DD4BF]/30 px-3.5 sm:px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-2.5 text-xs text-[#CCFBF1]">
          <ShieldCheck className="w-4 h-4 text-[#2DD4BF] shrink-0 mt-0.5 sm:mt-0" />
          <span className="leading-relaxed">
            {isAr
              ? 'لوحة تحكم الإدارة الكاملة — متاحة لحساب المدير والأدمن المعيّنين فقط ومخفية تماماً عن الزوار والمستخدمين العاديين.'
              : 'Full Admin Control Panel — accessible exclusively to Manager & appointed Admins, hidden from visitors.'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
          <button
            type="button"
            onClick={onPreviewPublishedMode}
            className="flex-1 sm:flex-initial justify-center h-9 sm:h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
            <span>{isAr ? 'معاينة النسخة المنشورة' : 'Preview Published View'}</span>
          </button>

          <button
            type="button"
            onClick={onBackToShowcase}
            className="flex-1 sm:flex-initial justify-center h-9 sm:h-8 px-3 rounded-lg bg-[#2DD4BF]/15 hover:bg-[#2DD4BF]/25 text-xs font-semibold text-[#5EEAD4] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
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
                  ? 'بيانات الهدايا موجودة، لكن ملفات الفيديو في public/gifts غير موجودة (تحدث عند نسخ المشروع أو نقله دون ملفات MP4). اختر ملفات MP4 لاستعادتها تلقائياً حسب GIFT_XXXXXX.'
                  : 'Gift metadata is present, but MP4 files in public/gifts are missing. Select your MP4 files to auto-match by GIFT_XXXXXX ID and merge them.'}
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
          <h1 className="font-brand text-xl sm:text-2xl font-bold text-white">
            {isAr ? 'لوحة تحكم المكتبة (Dev Dashboard)' : 'Library Dev Dashboard'}
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            {isAr
              ? 'ارفع ملفات MP4، اختر المختارات المميزة، أدر التصنيفات وأكواد التفعيل، وادمج الهدايا فعلياً داخل الكود'
              : 'Upload MP4 gifts, star Visual Picks, manage categories & activation codes, and merge files into code'}
          </p>
        </div>

        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 sm:gap-2.5 w-full xl:w-auto">
          <button
            type="button"
            onClick={onOpenUpload}
            className="min-h-[40px] sm:h-9 px-3 sm:px-4 rounded-lg accent-gradient-bg text-[#04120F] font-brand text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4 stroke-[2.5] shrink-0" />
            <span>ADD NEW GIFT</span>
          </button>

          <button
            type="button"
            onClick={() => selectTab('codes')}
            className={`min-h-[40px] sm:h-9 px-3 sm:px-3.5 rounded-lg border text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'codes'
                ? 'accent-gradient-bg text-[#04120F] border-transparent'
                : 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/40 text-amber-200'
            }`}
            title={isAr ? 'إدارة وإصدار أكواد التفعيل' : 'Manage activation codes'}
          >
            <KeyRound className="w-4 h-4 shrink-0" />
            <span>{isAr ? 'أكواد التفعيل' : 'Activation Codes'}</span>
          </button>

          <button
            type="button"
            onClick={() => selectTab('folders')}
            className={`min-h-[40px] sm:h-9 px-3 sm:px-3.5 rounded-lg border text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'folders'
                ? 'bg-[#2DD4BF]/20 border-[#2DD4BF]/60 text-[#5EEAD4]'
                : 'bg-[#0E2429] hover:bg-[#133138] border-[#2DD4BF]/35 text-[#5EEAD4]'
            }`}
            title={isAr ? 'رفع رابط فولدر للزر العائم' : 'Upload folder download link'}
          >
            <FolderPlus className="w-4 h-4 shrink-0" />
            <span>{isAr ? `الفولدرات (${folders.length})` : `Folders (${folders.length})`}</span>
          </button>

          <button
            type="button"
            disabled={isMergingAll || unmergedCount === 0}
            onClick={onMergeAll}
            className="min-h-[40px] sm:h-9 px-3 sm:px-4 rounded-lg bg-[#0E2429] hover:bg-[#133138] text-[#5EEAD4] border border-[#2DD4BF]/35 font-brand text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45 whitespace-nowrap cursor-pointer"
          >
            {isMergingAll ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <Code2 className="w-4 h-4 shrink-0" />
            )}
            <span>MERGE ALL ({unmergedCount})</span>
          </button>

          <button
            type="button"
            disabled={isOptimizingAll || unoptimizedCount === 0}
            onClick={handleOptimizeAll}
            className="min-h-[40px] sm:h-9 px-3 sm:px-3.5 rounded-lg bg-emerald-500/12 hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/35 text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-45 whitespace-nowrap cursor-pointer"
            title={
              isAr
                ? 'ضغط الفيديوهات غير المضغوطة بخوارزمية SSIM مع الحفاظ على الجودة'
                : 'Compress unoptimized videos using SSIM-guarded encoding'
            }
          >
            {isOptimizingAll ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : (
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>
              {isAr ? `ضغط ذكي (${unoptimizedCount})` : `Optimize (${unoptimizedCount})`}
            </span>
          </button>

          <button
            type="button"
            onClick={handleExportBackup}
            className="min-h-[40px] sm:h-9 px-3 sm:px-3.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 text-[11px] sm:text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
            <span>{isAr ? 'تصدير نسخة' : 'Export Backup'}</span>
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
            className="min-h-[40px] sm:h-9 px-3 sm:px-3.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 text-[11px] sm:text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {importing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2DD4BF] shrink-0" />
            ) : (
              <Upload className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
            )}
            <span>{isAr ? 'استيراد نسخة' : 'Import Backup'}</span>
          </button>

          <div className="col-span-2 sm:col-span-1 flex flex-wrap items-center justify-between sm:justify-start gap-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-2.5 min-h-[40px] sm:h-9 text-xs text-emerald-200 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <Mail className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="font-code text-[11px] truncate max-w-[180px]" dir="ltr">
                {firebaseUser?.email || ADMIN_EMAIL}
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {firebaseUser && !isFirebaseAdminUser(firebaseUser) && !firebaseUser.emailVerified && (
                <>
                  <button
                    type="button"
                    disabled={verifyingEmailBusy}
                    onClick={handleResendAdminVerification}
                    className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-[10px] font-bold text-amber-200 cursor-pointer"
                    title={isAr ? 'إرسال رابط تأكيد البريد لتمكين الحفظ على Firebase' : 'Verify email for Firestore admin writes'}
                  >
                    {isAr ? 'تأكيد البريد' : 'Verify'}
                  </button>
                  <button
                    type="button"
                    disabled={verifyingEmailBusy}
                    onClick={handleRefreshAdminStatus}
                    className="p-1 rounded hover:bg-white/10 text-amber-200 cursor-pointer"
                    title={isAr ? 'تحديث حالة التأكيد' : 'Refresh status'}
                  >
                    <RefreshCw className={`w-3 h-3 ${verifyingEmailBusy ? 'animate-spin' : ''}`} />
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={handleAdminSignOut}
                className="p-1 rounded hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 cursor-pointer"
                title={isAr ? 'تسجيل الخروج من لوحة التحكم' : 'Sign out of admin dashboard'}
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {gifts.length > 0 && (
            <div className="col-span-2 sm:col-span-1 grid grid-cols-2 sm:inline-flex items-center rounded-lg border border-rose-500/30 bg-rose-500/[0.06] p-0.5 gap-1">
              <button
                type="button"
                onClick={() => setAtomicUnlocked((prev) => !prev)}
                className={`min-h-[36px] sm:h-8 px-2.5 rounded-md text-[11px] sm:text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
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
                  <Unlock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                ) : (
                  <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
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
                className="min-h-[36px] sm:h-8 px-3 rounded-md bg-rose-600 hover:bg-rose-500 disabled:bg-rose-950/50 disabled:text-rose-300/40 text-white text-[11px] sm:text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                <span>{isAr ? `حذف الكل (${gifts.length})` : `Delete All (${gifts.length})`}</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Tabs — responsive grid on mobile so all 7 tabs & buttons appear completely */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 p-1.5 rounded-xl bg-[#0A101B] border border-white/[0.08] w-full sm:w-auto">
          <button
            type="button"
            onClick={() => selectTab('gifts')}
            className={`min-h-[38px] sm:min-h-0 px-2.5 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors inline-flex items-center justify-center whitespace-nowrap cursor-pointer ${
              activeTab === 'gifts'
                ? 'accent-gradient-bg text-[#04120F]'
                : 'text-slate-300 hover:text-white bg-white/[0.02] sm:bg-transparent'
            }`}
          >
            {isAr ? `إدارة الهدايا (${gifts.length})` : `Gifts (${gifts.length})`}
          </button>
          <button
            type="button"
            onClick={() => selectTab('categories')}
            className={`min-h-[38px] sm:min-h-0 px-2.5 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors inline-flex items-center justify-center whitespace-nowrap cursor-pointer ${
              activeTab === 'categories'
                ? 'accent-gradient-bg text-[#04120F]'
                : 'text-slate-300 hover:text-white bg-white/[0.02] sm:bg-transparent'
            }`}
          >
            {isAr ? `التصنيفات (${categories.length})` : `Categories (${categories.length})`}
          </button>
          <button
            type="button"
            onClick={() => selectTab('links')}
            className={`min-h-[38px] sm:min-h-0 px-2.5 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
              activeTab === 'links'
                ? 'accent-gradient-bg text-[#04120F]'
                : 'text-slate-300 hover:text-white bg-white/[0.02] sm:bg-transparent'
            }`}
          >
            <Link2 className="w-3.5 h-3.5 shrink-0" />
            <span>{isAr ? 'الضغط وروابط البث' : 'Compression & Links'}</span>
          </button>
          <button
            type="button"
            onClick={() => selectTab('folders')}
            className={`min-h-[38px] sm:min-h-0 px-2.5 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
              activeTab === 'folders'
                ? 'accent-gradient-bg text-[#04120F]'
                : 'text-slate-300 hover:text-white bg-white/[0.02] sm:bg-transparent'
            }`}
          >
            <FolderPlus className="w-3.5 h-3.5 shrink-0" />
            <span>{isAr ? `روابط الفولدرات (${folders.length})` : `Folders (${folders.length})`}</span>
          </button>
          <button
            type="button"
            onClick={() => selectTab('manifest')}
            className={`min-h-[38px] sm:min-h-0 px-2.5 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
              activeTab === 'manifest'
                ? 'accent-gradient-bg text-[#04120F]'
                : 'text-slate-300 hover:text-white bg-white/[0.02] sm:bg-transparent'
            }`}
          >
            <FileJson className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isAr ? `ملف الكود JSON (${manifest.length})` : `Code Manifest (${manifest.length})`}
            </span>
          </button>
          <button
            type="button"
            onClick={() => selectTab('codes')}
            className={`min-h-[38px] sm:min-h-0 px-2.5 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
              activeTab === 'codes'
                ? 'accent-gradient-bg text-[#04120F]'
                : 'text-slate-300 hover:text-white bg-white/[0.02] sm:bg-transparent'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            <span>{isAr ? 'أكواد التفعيل' : 'Activation Codes'}</span>
          </button>
          <button
            type="button"
            onClick={() => selectTab('users')}
            className={`col-span-2 sm:col-span-1 min-h-[38px] sm:min-h-0 px-2.5 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
              activeTab === 'users'
                ? 'accent-gradient-bg text-[#04120F]'
                : 'text-slate-300 hover:text-white bg-white/[0.02] sm:bg-transparent'
            }`}
          >
            <Users className="w-3.5 h-3.5 shrink-0" />
            <span>{isAr ? 'الحسابات والأدمن' : 'Users & Admins'}</span>
          </button>
        </div>

        <div className="flex items-center gap-3 text-xs font-code text-slate-400" dir="ltr">
          <span>
            {formatBytes(totalCurrentBytes)}
            {totalSavedBytes > 0 ? ` (-${totalSavedPercent}%)` : ''}
          </span>
          <span>·</span>
          <span>public/gifts/</span>
        </div>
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
                      {isAr ? 'ثانية الغلاف' : 'Cover (s)'}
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
                    const coverValue =
                      editingCoverTimes[gift.id] !== undefined
                        ? editingCoverTimes[gift.id]
                        : gift.coverTime !== undefined && gift.coverTime > 0
                          ? String(gift.coverTime)
                          : '';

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
                          <div className="flex items-center gap-1.5">
                            <span>
                              {gift.sourceType === 'external' && gift.size === 0
                                ? 'URL'
                                : formatBytes(gift.size)}
                            </span>
                            {gift.savedPercent && gift.savedPercent > 0 ? (
                              <span className="text-[10px] text-emerald-400 font-semibold">
                                -{gift.savedPercent}%
                              </span>
                            ) : null}
                          </div>
                        </td>
                        <td className="py-2 px-4 font-code text-slate-300 tabular-nums whitespace-nowrap">
                          {formatDuration(gift.duration)}
                        </td>
                        <td className="py-2 px-4 whitespace-nowrap">
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            dir="ltr"
                            value={coverValue}
                            placeholder={isAr ? 'تلقائي' : 'Auto'}
                            onChange={(e) =>
                              setEditingCoverTimes((prev) => ({
                                ...prev,
                                [gift.id]: e.target.value,
                              }))
                            }
                            onBlur={() => handleCoverTimeCommit(gift)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                            }}
                            title={
                              isAr
                                ? 'الثانية التي يقف عليها الفيديو كواجهة (اتركه فارغاً للتلقائي)'
                                : 'Video frame timestamp in seconds (blank = auto)'
                            }
                            className="w-20 h-7 px-2 rounded-md bg-[#05080F] border border-white/[0.08] focus:border-[#2DD4BF]/50 text-[11px] font-code text-slate-200 placeholder-slate-500 focus:outline-none"
                          />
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

      {/* TAB 3: COMPRESSION STATS, CDN & DIRECT LINKS */}
      {activeTab === 'links' && (
        <div className="space-y-5">
          {/* Compression Summary Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl bg-[#0A101B] border border-white/[0.08] p-4">
              <p className="text-[11px] text-slate-400">
                {isAr ? 'الحجم الإجمالي الحالي' : 'Current Total Size'}
              </p>
              <p className="font-code text-xl font-bold text-white mt-1" dir="ltr">
                {formatBytes(totalCurrentBytes)}
              </p>
            </div>
            <div className="rounded-xl bg-[#0A101B] border border-white/[0.08] p-4">
              <p className="text-[11px] text-slate-400">
                {isAr ? 'الحجم قبل الضغط' : 'Original Size'}
              </p>
              <p className="font-code text-xl font-bold text-slate-300 mt-1" dir="ltr">
                {formatBytes(totalOriginalBytes)}
              </p>
            </div>
            <div className="rounded-xl bg-[#0A101B] border border-emerald-500/25 p-4">
              <p className="text-[11px] text-emerald-300/85">
                {isAr ? 'المساحة الموفّرة (SSIM-Guarded)' : 'Saved Space (SSIM-Guarded)'}
              </p>
              <p className="font-code text-xl font-bold text-emerald-400 mt-1" dir="ltr">
                -{totalSavedPercent}% ({formatBytes(totalSavedBytes)})
              </p>
            </div>
            <div className="rounded-xl bg-[#0A101B] border border-white/[0.08] p-4">
              <p className="text-[11px] text-slate-400">
                {isAr ? 'هدايا محسّنة / إجمالي' : 'Optimized / Total'}
              </p>
              <p className="font-code text-xl font-bold text-[#5EEAD4] mt-1" dir="ltr">
                {stats?.optimizedGifts ?? gifts.filter((g) => g.optimized).length} / {gifts.length}
              </p>
            </div>
          </div>

          {/* CDN Base URL Form + Programmatic Project Shrink */}
          <div className="rounded-xl bg-[#0A101B] border border-emerald-500/25 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-emerald-400" />
                <span>
                  {isAr
                    ? 'ضغط المشروع برمجياً (إزالة التكرار + ضغط 540p + تنظيف البقايا)'
                    : 'Programmatic Project Compression (Dedup + 540p + Cleanup)'}
                </span>
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                {isAr
                  ? 'يحذف أي نسخ أو صور زائدة ويضغط الفيديوهات المحلية بأقل حجم ممكن مع الاعتماد على الفيديو نفسه كواجهة.'
                  : 'Deduplicates storage vs public folders, shrinks local MP4s, and keeps zero stored thumbnail images.'}
              </p>
            </div>
            <button
              type="button"
              disabled={isCompressingProject}
              onClick={handleCompressProject}
              className="h-10 px-5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#04120F] font-bold text-xs inline-flex items-center justify-center gap-2 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isCompressingProject ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>{isAr ? 'ضغط المشروع الآن' : 'Compress Project Now'}</span>
            </button>
          </div>

          <form
            onSubmit={handleSaveCdn}
            className="rounded-xl bg-[#0A101B] border border-white/[0.08] p-5 space-y-3"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Globe className="w-4 h-4 text-[#2DD4BF]" />
                  <span>
                    {isAr
                      ? 'ربط دومين بث خارجي (CDN Base URL — اختياري)'
                      : 'External CDN Base URL (Optional)'}
                  </span>
                </h3>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  {isAr
                    ? 'إذا رفعت مجلد gifts على Cloudflare R2 أو BunnyCDN أو أي سيرفر، ضع الرابط الأساسي هنا ليتم تشغيل كل الهدايا عبر الروابط تلقائياً مع بقاء /gifts/ كنسخة احتياطية.'
                    : 'Point all /gifts/*.mp4 assets to an external CDN origin (e.g. Cloudflare R2 / BunnyCDN) with automatic local fallback.'}
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              <input
                type="text"
                dir="ltr"
                value={draftCdnUrl}
                onChange={(e) => setDraftCdnUrl(e.target.value)}
                placeholder="https://cdn.yourdomain.com"
                className="flex-1 h-10 px-3.5 rounded-lg bg-[#05080F] border border-white/[0.12] text-xs font-code text-white placeholder-slate-500 focus:outline-none focus:border-[#2DD4BF]/60"
              />
              <button
                type="submit"
                disabled={savingCdn}
                className="h-10 px-5 rounded-lg accent-gradient-bg text-[#04120F] font-bold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap cursor-pointer"
              >
                {savingCdn ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>{isAr ? 'حفظ رابط CDN' : 'Save CDN URL'}</span>
              </button>
            </div>
          </form>

          {/* Playable Direct Links Table */}
          <div className="rounded-xl border border-white/[0.08] bg-[#0A101B] overflow-hidden">
            <div className="px-5 py-3.5 bg-[#070B14] border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-slate-300 font-medium">
                {isAr
                  ? `روابط البث المباشر لكل الهدايا (${gifts.length})`
                  : `Direct playable streaming links (${gifts.length})`}
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopyAllLinks('txt')}
                  className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedLinksKind === 'txt' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{isAr ? 'نسخ كل الروابط (TXT)' : 'Copy All (TXT)'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCopyAllLinks('json')}
                  className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {copiedLinksKind === 'json' ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <FileJson className="w-3.5 h-3.5 text-[#2DD4BF]" />
                  )}
                  <span>{isAr ? 'نسخ JSON' : 'Copy JSON'}</span>
                </button>
              </div>
            </div>

            <div className="divide-y divide-white/[0.06] max-h-[460px] overflow-y-auto">
              {gifts.map((gift) => {
                const fullUrl = resolveGiftFullLink(gift);
                return (
                  <div
                    key={gift.id}
                    className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs hover:bg-white/[0.02]"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <span className="font-code text-[#5EEAD4] font-semibold shrink-0" dir="ltr">
                        {gift.id}
                      </span>
                      <span className="text-slate-200 truncate max-w-[170px] shrink-0">
                        {gift.name}
                      </span>
                      <span
                        className="font-code text-[11px] text-slate-400 truncate"
                        dir="ltr"
                        title={fullUrl}
                      >
                        {fullUrl}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await copyToClipboard(fullUrl);
                        if (ok) {
                          setCopiedLinksKind(gift.id);
                          onNotify('info', isAr ? `تم نسخ رابط ${gift.id}` : `Copied ${gift.id} URL`);
                          window.setTimeout(() => setCopiedLinksKind(null), 1400);
                        }
                      }}
                      className="h-7 px-2.5 rounded-md bg-white/[0.05] hover:bg-white/[0.12] text-[11px] text-slate-200 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      {copiedLinksKind === gift.id ? (
                        <Check className="w-3 h-3 text-emerald-400" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{isAr ? 'نسخ' : 'Copy'}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3B: RESOURCE FOLDERS & DOWNLOAD LINKS */}
      {activeTab === 'folders' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateFolder}
            className="lg:col-span-5 rounded-xl border border-white/[0.08] bg-[#0A101B] p-5 space-y-4 h-fit"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-white">
                <FolderPlus className="w-4 h-4 text-[#2DD4BF]" />
                <h2 className="text-sm font-bold">
                  {isAr ? 'إضافة رابط فولدر جديد' : 'Add New Folder Link'}
                </h2>
              </div>
              <button
                type="button"
                onClick={onOpenFoldersPreview}
                className="h-7 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-semibold text-[#5EEAD4] inline-flex items-center gap-1 cursor-pointer"
              >
                <Eye className="w-3 h-3" />
                <span>{isAr ? 'معاينة القائمة' : 'Preview Menu'}</span>
              </button>
            </div>

            <p className="text-[11px] text-slate-400 leading-relaxed">
              {isAr
                ? 'أي رابط تضيفه هنا يظهر تلقائياً في قائمة الزر العائم فوق أيقونة الواتساب، مع خيار المعاينة والتنزيل للزوار.'
                : 'Any link added here appears in the floating Folders button above WhatsApp for visitors to preview and download.'}
            </p>

            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">
                {isAr ? 'اسم الفولدر' : 'Folder Name'}
              </label>
              <input
                type="text"
                required
                value={newFolderTitle}
                onChange={(e) => setNewFolderTitle(e.target.value)}
                placeholder={isAr ? 'مثال: مجلد الهدايا الكامل 2026' : 'e.g. Full Gifts Pack 2026'}
                className="w-full h-10 px-3.5 rounded-lg bg-[#05080F] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-[#2DD4BF]/50"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">
                {isAr ? 'رابط الفولدر أو التنزيل المباشر' : 'Folder or Download URL'}
              </label>
              <input
                type="url"
                required
                dir="ltr"
                value={newFolderUrl}
                onChange={(e) => setNewFolderUrl(e.target.value)}
                placeholder="https://drive.google.com/... or https://..."
                className="w-full h-10 px-3.5 rounded-lg bg-[#05080F] border border-white/[0.1] text-xs font-code text-white focus:outline-none focus:border-[#2DD4BF]/50"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">
                {isAr ? 'رابط صورة أو فيديو للمعاينة (اختياري)' : 'Preview Image/Video URL (Optional)'}
              </label>
              <input
                type="url"
                dir="ltr"
                value={newFolderPreviewUrl}
                onChange={(e) => setNewFolderPreviewUrl(e.target.value)}
                placeholder="https://.../preview.jpg or .mp4"
                className="w-full h-10 px-3.5 rounded-lg bg-[#05080F] border border-white/[0.1] text-xs font-code text-white focus:outline-none focus:border-[#2DD4BF]/50"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs text-slate-400">
                {isAr ? 'وصف مختصر (اختياري)' : 'Short Description (Optional)'}
              </label>
              <input
                type="text"
                value={newFolderDesc}
                onChange={(e) => setNewFolderDesc(e.target.value)}
                placeholder={isAr ? 'مثال: يحتوي على 50 هدية بصيغة MP4' : 'e.g. Contains 50 MP4 gifts'}
                className="w-full h-10 px-3.5 rounded-lg bg-[#05080F] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-[#2DD4BF]/50"
              />
            </div>

            <button
              type="submit"
              disabled={folderBusy || !newFolderTitle.trim() || !newFolderUrl.trim()}
              className="w-full h-10 rounded-lg accent-gradient-bg text-[#04120F] text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {folderBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              <span>{isAr ? 'إضافة الفولدر للقائمة' : 'Add Folder to Menu'}</span>
            </button>
          </form>

          <div className="lg:col-span-7 rounded-xl border border-white/[0.08] bg-[#0A101B] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-white/[0.07] bg-[#070B14] flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-300">
                {isAr
                  ? `الفولدرات المضافة (${folders.length})`
                  : `Uploaded Folders (${folders.length})`}
              </h3>
              <span className="font-code text-[11px] text-slate-500">src/data/folders.json</span>
            </div>

            {folders.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <Folder className="w-8 h-8 text-slate-600 mx-auto" />
                <p className="text-xs font-semibold text-slate-300">
                  {isAr ? 'لم يتم رفع أي روابط فولدرات بعد' : 'No folder links uploaded yet'}
                </p>
                <p className="text-[11px] text-slate-500">
                  {isAr
                    ? 'أضف أول رابط من النموذج المجاور ليظهر فوراً في الزر العائم فوق الواتساب.'
                    : 'Add your first link using the form to publish it in the floating button.'}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {folders.map((folder) => {
                  const isEditing = editingFolderId === folder.id;
                  return (
                    <div key={folder.id} className="px-5 py-3.5 space-y-2.5">
                      {isEditing ? (
                        <div className="space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              value={editFolderTitle}
                              onChange={(e) => setEditFolderTitle(e.target.value)}
                              placeholder={isAr ? 'اسم الفولدر' : 'Title'}
                              className="h-9 px-3 rounded-lg bg-[#05080F] border border-[#2DD4BF]/40 text-xs text-white focus:outline-none"
                            />
                            <input
                              type="text"
                              value={editFolderDesc}
                              onChange={(e) => setEditFolderDesc(e.target.value)}
                              placeholder={isAr ? 'الوصف' : 'Description'}
                              className="h-9 px-3 rounded-lg bg-[#05080F] border border-white/[0.12] text-xs text-white focus:outline-none"
                            />
                          </div>
                          <input
                            type="url"
                            dir="ltr"
                            value={editFolderUrl}
                            onChange={(e) => setEditFolderUrl(e.target.value)}
                            placeholder="https://..."
                            className="w-full h-9 px-3 rounded-lg bg-[#05080F] border border-[#2DD4BF]/40 text-xs font-code text-white focus:outline-none"
                          />
                          <input
                            type="url"
                            dir="ltr"
                            value={editFolderPreviewUrl}
                            onChange={(e) => setEditFolderPreviewUrl(e.target.value)}
                            placeholder={isAr ? 'رابط المعاينة (اختياري)' : 'Preview URL (optional)'}
                            className="w-full h-9 px-3 rounded-lg bg-[#05080F] border border-white/[0.12] text-xs font-code text-white focus:outline-none"
                          />
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingFolderId(null)}
                              className="h-8 px-3 rounded-lg bg-white/[0.06] text-xs text-slate-300 cursor-pointer"
                            >
                              {isAr ? 'إلغاء' : 'Cancel'}
                            </button>
                            <button
                              type="button"
                              disabled={folderBusy}
                              onClick={() => handleSaveFolder(folder.id)}
                              className="h-8 px-3.5 rounded-lg bg-[#2DD4BF] text-[#04120F] text-xs font-bold cursor-pointer"
                            >
                              {isAr ? 'حفظ' : 'Save'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <Folder className="w-4 h-4 text-[#2DD4BF] shrink-0" />
                              <p className="text-sm font-semibold text-white truncate">
                                {folder.title}
                              </p>
                            </div>
                            <p
                              className="font-code text-[11px] text-[#5EEAD4]/80 truncate mt-0.5"
                              dir="ltr"
                            >
                              {folder.url}
                            </p>
                            {folder.description && (
                              <p className="text-[11px] text-slate-400 truncate mt-0.5">
                                {folder.description}
                              </p>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={async () => {
                                const ok = await copyToClipboard(folder.url);
                                if (ok) {
                                  onNotify('info', isAr ? 'تم نسخ الرابط' : 'Link copied');
                                }
                              }}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-[#5EEAD4] hover:bg-white/[0.06] cursor-pointer"
                              title={isAr ? 'نسخ الرابط' : 'Copy link'}
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingFolderId(folder.id);
                                setEditFolderTitle(folder.title);
                                setEditFolderUrl(folder.url);
                                setEditFolderPreviewUrl(folder.previewUrl || '');
                                setEditFolderDesc(folder.description || '');
                              }}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] cursor-pointer"
                              title={isAr ? 'تعديل' : 'Edit'}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteFolder(folder.id)}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                              title={isAr ? 'حذف' : 'Delete'}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: LIVE MANIFEST JSON */}
      {activeTab === 'manifest' && (() => {
        const limitPerFolder = 300;
        const totalEntries = manifest.length;
        const numFolders = totalEntries > 0 ? Math.max(1, Math.ceil(totalEntries / limitPerFolder)) : 0;
        const baseCount = numFolders > 0 ? Math.floor(totalEntries / numFolders) : 0;
        const remainder = numFolders > 0 ? totalEntries % numFolders : 0;
        const computedShards: Array<{
          partId: string;
          count: number;
          firstId: string | null;
          lastId: string | null;
        }> = [];
        let offset = 0;
        for (let i = 0; i < numFolders; i += 1) {
          const count = baseCount + (i < remainder ? 1 : 0);
          const slice = manifest.slice(offset, offset + count);
          computedShards.push({
            partId: `part-${String(i + 1).padStart(2, '0')}`,
            count: slice.length,
            firstId: slice[0]?.id ?? null,
            lastId: slice[slice.length - 1]?.id ?? null,
          });
          offset += count;
        }
        return (
        <div className="space-y-4">
          <div className="rounded-xl border border-white/[0.08] bg-[#0A101B] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-semibold text-white">
                {isAr
                  ? `تقسيم الكود المتناسق (${computedShards.length} فولدرات · حد أقصى ${limitPerFolder} لكل فولدر)`
                  : `Balanced Code Shards (${computedShards.length} folders · max ${limitPerFolder}/folder)`}
              </p>
              <span className="font-code text-[11px] text-[#5EEAD4]">
                src/data/gift-parts/
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {computedShards.map((shard) => (
                <div
                  key={shard.partId}
                  className="rounded-lg bg-[#05080F] border border-white/[0.08] px-3.5 py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="font-code text-xs font-bold text-[#5EEAD4]" dir="ltr">
                      {shard.partId}
                    </p>
                    <p className="font-code text-[10px] text-slate-400 truncate mt-0.5" dir="ltr">
                      {shard.firstId && shard.lastId
                        ? `${shard.firstId} → ${shard.lastId}`
                        : `src/data/gift-parts/${shard.partId}`}
                    </p>
                  </div>
                  <span className="font-code text-xs font-bold text-white bg-white/[0.06] px-2 py-1 rounded-md shrink-0 tabular-nums">
                    {shard.count}
                  </span>
                </div>
              ))}
            </div>
          </div>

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
        </div>
        );
      })()}

      {/* TAB 5: STUDIO ACTIVATION CODES */}
      {activeTab === 'codes' && (
        <AdminCodesPanel lang={lang} isDevMode={isDevMode} onNotify={onNotify} />
      )}

      {/* TAB 6: USER ACCOUNTS & ADMIN DELEGATION */}
      {activeTab === 'users' && (
        <UsersAdminsPanel lang={lang} onNotify={onNotify} />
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
                    ? 'جميع ملفات الفيديو MP4 وروابط الهدايا المحفوظة'
                    : 'All MP4 video files and saved gift URLs'}
                </li>
                <li>
                  {isAr
                    ? 'سجل المكتبة وملف الكود (gifts-manifest.json)'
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
