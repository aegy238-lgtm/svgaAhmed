import {
  AlertCircle,
  CheckCircle2,
  ClipboardPaste,
  Film,
  Link2,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import type {Category, Gift} from '../types/gift';
import {createGiftsFromUrlsBatch, mergeGiftToCode, uploadGiftFile} from '../utils/api';
import {
  cleanFileNameToTitle,
  computeGiftCoverTime,
  extractVideoMetadata,
  formatBytes,
  formatDuration,
  parseCoverTimeInput,
} from '../utils/media';

const MAX_URL_SLOTS = 50;

interface UrlSlotItem {
  key: string;
  videoUrl: string;
  name: string;
  categoryId: string;
  coverTime: string;
  status: 'idle' | 'saved' | 'error';
  createdGiftId?: string;
  errorMessage?: string;
}

function createUrlSlots(
  count: number,
  categoryId: string,
  coverTime = '',
  startIndex = 0,
): UrlSlotItem[] {
  return Array.from({length: count}, (_, i) => ({
    key: `slot-${Date.now()}-${startIndex + i}-${Math.random().toString(36).slice(2, 6)}`,
    videoUrl: '',
    name: '',
    categoryId,
    coverTime,
    status: 'idle',
  }));
}

function normalizeExternalVideoUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[a-z0-9.-]+\.[a-z]{2,}\/.+/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

function canonicalUrlKey(raw: string): string {
  try {
    return new URL(normalizeExternalVideoUrl(raw)).toString();
  } catch {
    return normalizeExternalVideoUrl(raw);
  }
}

function LocalFileFramePreview({
  file,
  duration,
  coverTime,
}: {
  file: File;
  duration: number;
  coverTime?: number;
}) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

  useEffect(() => {
    const url = URL.createObjectURL(file);
    setObjectUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [file]);

  if (!objectUrl) {
    return <Film className="w-5 h-5 text-slate-500" />;
  }

  const seekSec = computeGiftCoverTime(duration, coverTime);

  return (
    <video
      src={`${objectUrl}#t=${seekSec}`}
      muted
      playsInline
      preload="metadata"
      onLoadedMetadata={(e) => {
        const video = e.currentTarget;
        const realDur =
          Number.isFinite(video.duration) && video.duration > 0 ? video.duration : duration;
        const target = computeGiftCoverTime(realDur, coverTime);
        video.pause();
        if (Math.abs(video.currentTime - target) > 0.12) {
          try {
            video.currentTime = target;
          } catch {
            // Ignore seek timing error
          }
        }
      }}
      className="w-full h-full object-cover pointer-events-none select-none"
    />
  );
}

interface UploadQueueItem {
  localId: string;
  file: File;
  name: string;
  categoryId: string;
  duration: number;
  width: number;
  height: number;
  status: 'extracting' | 'ready' | 'uploading' | 'done' | 'error' | 'unplayable';
  createdGiftId?: string;
  finalSize?: number;
  savedPercent?: number;
  errorMessage?: string;
}

interface UploadModalProps {
  isOpen: boolean;
  categories: Category[];
  existingGifts?: Gift[];
  defaultCategoryId: string;
  onClose: () => void;
  onCompleted: (uploadedGifts: Gift[], mergedCount: number) => void;
}

export function UploadModal({
  isOpen,
  categories,
  existingGifts = [],
  defaultCategoryId,
  onClose,
  onCompleted,
}: UploadModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [mode, setMode] = useState<'file' | 'url'>('file');
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);
  const [bulkCategoryId, setBulkCategoryId] = useState<string>(
    defaultCategoryId !== 'all' ? defaultCategoryId : categories[0]?.id ?? 'animated-gifts',
  );
  const [fileCoverTimeInput, setFileCoverTimeInput] = useState('');
  const [autoMerge, setAutoMerge] = useState(true);
  const [markFeatured, setMarkFeatured] = useState(false);
  const [smartOptimize, setSmartOptimize] = useState(true);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

  // Multi-slot URL batch mode state (up to 50 separate gift slots)
  const [urlCoverTimeInput, setUrlCoverTimeInput] = useState('');
  const [urlSlots, setUrlSlots] = useState<UrlSlotItem[]>(() =>
    createUrlSlots(
      10,
      defaultCategoryId !== 'all' ? defaultCategoryId : categories[0]?.id ?? 'animated-gifts',
    ),
  );
  const [urlCategoryId, setUrlCategoryId] = useState<string>(
    defaultCategoryId !== 'all' ? defaultCategoryId : categories[0]?.id ?? 'animated-gifts',
  );
  const [bulkPasteOpen, setBulkPasteOpen] = useState(false);
  const [bulkPasteText, setBulkPasteText] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const [urlSubmitting, setUrlSubmitting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      const cat =
        defaultCategoryId !== 'all' ? defaultCategoryId : categories[0]?.id ?? 'animated-gifts';
      setBulkCategoryId(cat);
      setUrlCategoryId(cat);
      setUrlSlots((prev) =>
        prev.map((s) => (s.videoUrl.trim() === '' && s.status === 'idle' ? {...s, categoryId: cat} : s)),
      );
      setUrlError(null);
    }
  }, [isOpen, defaultCategoryId, categories]);

  if (!isOpen) return null;

  const addFiles = async (fileList: FileList | File[]) => {
    const incoming = Array.from(fileList).filter((f) => {
      return f.type === 'video/mp4' || f.name.toLowerCase().endsWith('.mp4');
    });
    if (incoming.length === 0) return;

    const initialItems: UploadQueueItem[] = incoming.map((file) => ({
      localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      file,
      name: cleanFileNameToTitle(file.name),
      categoryId: bulkCategoryId || categories[0]?.id || 'animated-gifts',
      duration: 0,
      width: 0,
      height: 0,
      status: 'extracting',
    }));

    setQueue((prev) => [...prev, ...initialItems]);

    for (const item of initialItems) {
      const info = await extractVideoMetadata(item.file);
      setQueue((prev) =>
        prev.map((q) =>
          q.localId === item.localId
            ? {
                ...q,
                duration: info.duration,
                width: info.width,
                height: info.height,
                status: info.playable ? 'ready' : 'unplayable',
                errorMessage: info.playable
                  ? undefined
                  : 'الفيديو تالف أو غير صالح للتشغيل — لن يتم رفعه أو دمجه في الكود',
              }
            : q,
        ),
      );
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      addFiles(e.dataTransfer.files);
    }
  };

  const applyCategoryToAll = (catId: string) => {
    setBulkCategoryId(catId);
    setQueue((prev) =>
      prev.map((item) =>
        item.status === 'ready' || item.status === 'extracting'
          ? {...item, categoryId: catId}
          : item,
      ),
    );
  };

  const removeItem = (localId: string) => {
    setQueue((prev) => prev.filter((i) => i.localId !== localId));
  };

  const handleUploadAll = async () => {
    const pending = queue.filter((i) => i.status === 'ready' || i.status === 'error');
    if (pending.length === 0 || isUploading) return;

    setIsUploading(true);
    const uploadedGifts: Gift[] = [];
    let mergedCount = 0;
    const parsedCoverTime = parseCoverTimeInput(fileCoverTimeInput);

    for (const item of pending) {
      setQueue((prev) =>
        prev.map((q) =>
          q.localId === item.localId ? {...q, status: 'uploading', errorMessage: undefined} : q,
        ),
      );

      try {
        const res = await uploadGiftFile({
          file: item.file,
          name: item.name.trim() || cleanFileNameToTitle(item.file.name),
          categoryId: item.categoryId,
          duration: item.duration,
          coverTime: parsedCoverTime,
          width: item.width || undefined,
          height: item.height || undefined,
          featured: markFeatured,
          optimize: smartOptimize,
        });

        if (!res?.gift?.id) {
          throw new Error('لم يرجع الخادم بيانات الهدية بعد الرفع — حاول مرة أخرى');
        }

        let finalGift = res.gift;
        if (autoMerge) {
          try {
            const mergeRes = await mergeGiftToCode(finalGift.id);
            if (mergeRes?.gift?.id) {
              finalGift = mergeRes.gift;
              mergedCount += 1;
            }
          } catch {
            // Gift uploaded safely even if merge skipped
          }
        }

        const createdGiftId = finalGift.id;
        uploadedGifts.push(finalGift);
        setQueue((prev) =>
          prev.map((q) =>
            q.localId === item.localId
              ? {
                  ...q,
                  status: 'done',
                  createdGiftId,
                  finalSize: finalGift.size,
                  savedPercent: finalGift.savedPercent,
                }
              : q,
          ),
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : 'فشل رفع الملف';
        setQueue((prev) =>
          prev.map((q) =>
            q.localId === item.localId
              ? {...q, status: 'error', errorMessage: message}
              : q,
          ),
        );
      }
    }

    setIsUploading(false);
    if (uploadedGifts.length > 0) {
      onCompleted(uploadedGifts, mergedCount);
    }
  };

  const applyUrlCategoryToAll = (catId: string) => {
    setUrlCategoryId(catId);
    setUrlSlots((prev) =>
      prev.map((slot) => (slot.status !== 'saved' ? {...slot, categoryId: catId} : slot)),
    );
  };

  const applyUrlCoverTimeToAll = (val: string) => {
    setUrlCoverTimeInput(val);
    setUrlSlots((prev) =>
      prev.map((slot) => (slot.status !== 'saved' ? {...slot, coverTime: val} : slot)),
    );
  };

  const expandUrlSlots = (targetOrDelta: number, absolute = false) => {
    setUrlSlots((prev) => {
      const nextCount = Math.min(
        MAX_URL_SLOTS,
        absolute ? Math.max(prev.length, targetOrDelta) : prev.length + targetOrDelta,
      );
      if (nextCount <= prev.length) return prev;
      return [
        ...prev,
        ...createUrlSlots(nextCount - prev.length, urlCategoryId, urlCoverTimeInput, prev.length),
      ];
    });
  };

  const existingUrlToId = (() => {
    const map = new Map<string, string>();
    for (const g of existingGifts) {
      for (const candidate of [g.externalVideoUrl, g.videoUrl, g.mergedFilePath]) {
        if (candidate && /^https?:\/\//i.test(candidate)) {
          map.set(canonicalUrlKey(candidate), g.id);
        }
      }
    }
    return map;
  })();

  const handleApplyBulkPaste = () => {
    const rawUrls = bulkPasteText
      .split(/[\r\n,\s]+/)
      .map((u) => normalizeExternalVideoUrl(u))
      .filter((u) => /^https?:\/\/.+/i.test(u));
    if (rawUrls.length === 0) {
      setUrlError('لم يتم العثور على روابط تبدأ بـ https:// أو http:// في النص الملصوق');
      return;
    }

    const seenKeys = new Set<string>();
    for (const s of urlSlots) {
      if (s.videoUrl.trim()) seenKeys.add(canonicalUrlKey(s.videoUrl));
    }

    const uniqueNewUrls: string[] = [];
    let skippedDuplicateCount = 0;
    for (const u of rawUrls) {
      const k = canonicalUrlKey(u);
      if (existingUrlToId.has(k) || seenKeys.has(k)) {
        skippedDuplicateCount += 1;
        continue;
      }
      seenKeys.add(k);
      uniqueNewUrls.push(u);
      if (uniqueNewUrls.length >= MAX_URL_SLOTS) break;
    }

    if (uniqueNewUrls.length === 0) {
      setUrlError(
        `التكرار غير مسموح: جميع الروابط (${skippedDuplicateCount}) مرفوعة مسبقاً أو مكررة`,
      );
      return;
    }

    setUrlError(
      skippedDuplicateCount > 0
        ? `تم تجاهل ${skippedDuplicateCount} رابط مكرر أو مرفوع مسبقاً (التكرار غير مسموح)`
        : null,
    );
    setUrlSlots((prev) => {
      const next = [...prev];
      for (const url of uniqueNewUrls) {
        const emptyIdx = next.findIndex((s) => s.videoUrl.trim() === '' && s.status !== 'saved');
        const derived = cleanFileNameToTitle(url.split('/').pop()?.split('?')[0] || '');
        if (emptyIdx !== -1) {
          next[emptyIdx] = {
            ...next[emptyIdx],
            videoUrl: url,
            name: next[emptyIdx].name || derived,
            status: 'idle',
            errorMessage: undefined,
          };
        } else if (next.length < MAX_URL_SLOTS) {
          next.push({
            key: `slot-${Date.now()}-${next.length}-${Math.random().toString(36).slice(2, 6)}`,
            videoUrl: url,
            name: derived,
            categoryId: urlCategoryId,
            coverTime: urlCoverTimeInput,
            status: 'idle',
          });
        }
      }
      return next;
    });
    setBulkPasteText('');
    setBulkPasteOpen(false);
  };

  const filledUrlSlots = urlSlots.filter(
    (s) => s.status !== 'saved' && s.videoUrl.trim().length > 0,
  );
  const savedUrlCount = urlSlots.filter((s) => s.status === 'saved').length;

  const handleSubmitUrlBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (filledUrlSlots.length === 0 || urlSubmitting) {
      setUrlError('أدخل رابطاً واحداً على الأقل يبدأ بـ https:// أو http://');
      return;
    }

    // Validate all filled slots before sending (including permanent anti-duplication rule)
    const invalidErrors = new Map<string, string>();
    const seenSubmitKeys = new Set<string>();
    const preparedSlots: Array<{slot: UrlSlotItem; cleanUrl: string; fallbackTitle: string}> = [];
    for (const slot of filledUrlSlots) {
      const normalized = normalizeExternalVideoUrl(slot.videoUrl);
      try {
        const parsed = new URL(normalized);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          throw new Error('Invalid protocol');
        }
        const cleanUrl = parsed.toString();
        const canonKey = canonicalUrlKey(cleanUrl);
        const existingId = existingUrlToId.get(canonKey);
        if (existingId) {
          invalidErrors.set(slot.key, `التكرار غير مسموح — مرفوع بالفعل برقم ${existingId}`);
          continue;
        }
        if (seenSubmitKeys.has(canonKey)) {
          invalidErrors.set(slot.key, 'التكرار غير مسموح — رابط مكرر في القائمة');
          continue;
        }
        seenSubmitKeys.add(canonKey);
        const fallbackTitle = cleanFileNameToTitle(
          parsed.pathname.split('/').pop() || 'هدية عبر رابط',
        );
        preparedSlots.push({slot, cleanUrl, fallbackTitle});
      } catch {
        invalidErrors.set(slot.key, 'رابط غير صالح (تأكد من https://)');
      }
    }

    if (invalidErrors.size > 0) {
      setUrlSlots((prev) =>
        prev.map((s) =>
          invalidErrors.has(s.key)
            ? {...s, status: 'error', errorMessage: invalidErrors.get(s.key)}
            : s,
        ),
      );
      if (preparedSlots.length === 0) {
        setUrlError('التكرار غير مسموح أو الروابط غير صالحة — لم يتم إرسال أي رابط مكرر');
        return;
      }
    }

    setUrlError(null);
    setUrlSubmitting(true);

    const allSavedGifts: Gift[] = [];
    let totalMergedCount = 0;
    const CHUNK_SIZE = 8;

    try {
      for (let start = 0; start < preparedSlots.length; start += CHUNK_SIZE) {
        const slice = preparedSlots.slice(start, start + CHUNK_SIZE);
        const payload = slice.map(({slot, cleanUrl, fallbackTitle}) => ({
          videoUrl: cleanUrl,
          name: slot.name.trim() || fallbackTitle,
          categoryId: slot.categoryId || urlCategoryId,
          coverTime: parseCoverTimeInput(slot.coverTime || urlCoverTimeInput),
          featured: markFeatured,
          autoMerge,
        }));

        const res = await createGiftsFromUrlsBatch(payload);
        totalMergedCount += res.mergedCount;
        allSavedGifts.push(...res.gifts);

        const giftByCanonUrl = new Map<string, Gift>();
        for (const g of res.gifts) {
          giftByCanonUrl.set(canonicalUrlKey(g.externalVideoUrl || g.videoUrl), g);
        }
        const failedByCanonUrl = new Map<string, string>();
        for (const f of res.failed || []) {
          failedByCanonUrl.set(canonicalUrlKey(f.videoUrl), f.error);
        }

        const chunkKeySet = new Set(slice.map((item) => item.slot.key));
        setUrlSlots((prev) =>
          prev.map((slot) => {
            if (!chunkKeySet.has(slot.key)) return slot;
            const key = canonicalUrlKey(slot.videoUrl);
            const matched = giftByCanonUrl.get(key);
            if (matched) {
              return {
                ...slot,
                videoUrl: matched.externalVideoUrl || matched.videoUrl,
                name: matched.name,
                status: 'saved',
                createdGiftId: matched.id,
                errorMessage: undefined,
              };
            }
            const failErr = failedByCanonUrl.get(key);
            if (failErr) {
              return {
                ...slot,
                status: 'error',
                errorMessage: failErr,
              };
            }
            return slot;
          }),
        );
      }

      if (allSavedGifts.length > 0) {
        onCompleted(allSavedGifts, totalMergedCount);
      }
    } catch (err) {
      setUrlError(err instanceof Error ? err.message : 'تعذر حفظ الروابط');
    } finally {
      setUrlSubmitting(false);
    }
  };

  const handleClose = () => {
    if (isUploading || urlSubmitting) return;
    setQueue([]);
    setUrlSlots(createUrlSlots(10, urlCategoryId, urlCoverTimeInput));
    setBulkPasteOpen(false);
    setBulkPasteText('');
    onClose();
  };

  const readyCount = queue.filter((i) => i.status === 'ready' || i.status === 'error').length;
  const extractingCount = queue.filter((i) => i.status === 'extracting').length;
  const doneCount = queue.filter((i) => i.status === 'done').length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-modal-title"
      onClick={handleClose}
    >
      <div
        className="w-full max-w-3xl max-h-[90vh] rounded-2xl bg-[#0A101B] border border-white/[0.1] shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4">
          <div>
            <h2
              id="upload-modal-title"
              className="text-base sm:text-lg font-bold text-white flex items-center gap-2"
            >
              <span className="font-brand text-[#2DD4BF]">ADD NEW GIFT</span>
              <span className="text-slate-500">·</span>
              <span>إضافة هدايا متحركة</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              ضغط ذكي مع الحفاظ على الجودة (SSIM-Guarded) أو ربط مباشر عبر روابط CDN/MP4
            </p>
          </div>
          <button
            type="button"
            disabled={isUploading || urlSubmitting}
            onClick={handleClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] disabled:opacity-40 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switcher Tabs */}
        <div className="px-6 pt-4 flex items-center gap-2">
          <div className="inline-flex p-1 rounded-xl bg-[#05080F] border border-white/[0.08]">
            <button
              type="button"
              disabled={isUploading || urlSubmitting}
              onClick={() => setMode('file')}
              className={`h-8 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                mode === 'file'
                  ? 'accent-gradient-bg text-[#04120F]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>رفع ملفات MP4</span>
            </button>
            <button
              type="button"
              disabled={isUploading || urlSubmitting}
              onClick={() => setMode('url')}
              className={`h-8 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                mode === 'url'
                  ? 'accent-gradient-bg text-[#04120F]'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>إضافة عبر رابط مباشر (URL)</span>
            </button>
          </div>
        </div>

        {mode === 'file' ? (
          <>
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => fileInputRef.current?.click()}
                className={`rounded-xl border-2 border-dashed p-7 text-center cursor-pointer transition-colors ${
                  isDragging
                    ? 'border-[#2DD4BF] bg-[#2DD4BF]/10'
                    : 'border-white/[0.14] bg-[#05080F]/70 hover:border-[#2DD4BF]/50'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/mp4,.mp4"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) addFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <div className="w-12 h-12 mx-auto rounded-xl bg-[#2DD4BF]/15 text-[#2DD4BF] flex items-center justify-center mb-3">
                  <Upload className="w-6 h-6" />
                </div>
                <p className="text-sm font-semibold text-white">
                  اسحب ملفات MP4 هنا أو اضغط لاختيار الملفات
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  يدعم رفع عدة فيديوهات دفعة واحدة · الحد الأقصى 150 MB لكل ملف
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/[0.07]">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <label htmlFor="bulk-cat" className="text-xs font-medium text-slate-300 shrink-0">
                      التصنيف:
                    </label>
                    <select
                      id="bulk-cat"
                      value={bulkCategoryId}
                      onChange={(e) => applyCategoryToAll(e.target.value)}
                      className="h-9 px-3 rounded-lg bg-[#05080F] border border-white/[0.1] text-xs text-slate-100 focus:outline-none focus:border-[#2DD4BF]/60"
                    >
                      {categories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <label htmlFor="file-cover-time" className="text-xs font-medium text-slate-300 shrink-0">
                      ثانية الغلاف:
                    </label>
                    <input
                      id="file-cover-time"
                      type="number"
                      step="0.1"
                      min="0"
                      dir="ltr"
                      value={fileCoverTimeInput}
                      onChange={(e) => setFileCoverTimeInput(e.target.value)}
                      placeholder="تلقائي"
                      title="ثانية التوقف لعرض واجهة الهدية من الفيديو (اتركه فارغاً للتحديد التلقائي)"
                      className="w-24 h-9 px-2.5 rounded-lg bg-[#05080F] border border-white/[0.1] text-xs font-code text-white placeholder-slate-500 focus:outline-none focus:border-[#2DD4BF]/60"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4">
                  <label className="inline-flex items-center gap-2 text-xs text-[#5EEAD4] font-medium cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={smartOptimize}
                      onChange={(e) => setSmartOptimize(e.target.checked)}
                      className="w-4 h-4 accent-[#2DD4BF] rounded cursor-pointer"
                    />
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>ضغط ذكي (SSIM-Guarded)</span>
                  </label>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={markFeatured}
                      onChange={(e) => setMarkFeatured(e.target.checked)}
                      className="w-4 h-4 accent-[#2DD4BF] rounded cursor-pointer"
                    />
                    <span>مختارات مميزة</span>
                  </label>

                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoMerge}
                      onChange={(e) => setAutoMerge(e.target.checked)}
                      className="w-4 h-4 accent-[#2DD4BF] rounded cursor-pointer"
                    />
                    <span>دمج تلقائي (MERGE)</span>
                  </label>
                </div>
              </div>

              {queue.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>قائمة الملفات ({queue.length})</span>
                    {doneCount > 0 && (
                      <span className="text-emerald-400 font-code">
                        تم رفع {doneCount} / {queue.length}
                      </span>
                    )}
                  </div>

                  <div className="space-y-2">
                    {queue.map((item) => (
                      <div
                        key={item.localId}
                        className="flex flex-col sm:flex-row sm:items-center gap-3 p-3 rounded-xl bg-[#05080F] border border-white/[0.08]"
                      >
                        <div className="w-14 h-16 rounded-lg bg-[#0E1828] overflow-hidden shrink-0 flex items-center justify-center border border-white/[0.06]">
                          <LocalFileFramePreview
                            file={item.file}
                            duration={item.duration}
                            coverTime={parseCoverTimeInput(fileCoverTimeInput)}
                          />
                        </div>

                        <div className="flex-1 min-w-0 grid grid-cols-1 sm:grid-cols-12 gap-2">
                          <input
                            type="text"
                            value={item.name}
                            disabled={item.status === 'uploading' || item.status === 'done'}
                            onChange={(e) => {
                              const val = e.target.value;
                              setQueue((prev) =>
                                prev.map((q) => (q.localId === item.localId ? {...q, name: val} : q)),
                              );
                            }}
                            placeholder="اسم الهدية"
                            className="sm:col-span-6 h-8 px-2.5 rounded-md bg-[#0A101B] border border-white/[0.09] text-xs text-white focus:outline-none focus:border-[#2DD4BF]/60 disabled:opacity-60"
                          />

                          <select
                            value={item.categoryId}
                            disabled={item.status === 'uploading' || item.status === 'done'}
                            onChange={(e) => {
                              const val = e.target.value;
                              setQueue((prev) =>
                                prev.map((q) =>
                                  q.localId === item.localId ? {...q, categoryId: val} : q,
                                ),
                              );
                            }}
                            className="sm:col-span-6 h-8 px-2 rounded-md bg-[#0A101B] border border-white/[0.09] text-xs text-slate-200 focus:outline-none focus:border-[#2DD4BF]/60 disabled:opacity-60"
                          >
                            {categories.map((cat) => (
                              <option key={cat.id} value={cat.id}>
                                {cat.name}
                              </option>
                            ))}
                          </select>

                          <div className="sm:col-span-12 flex flex-wrap items-center gap-2 text-[11px] font-code text-slate-400">
                            <span>MP4</span>
                            <span>·</span>
                            <span>{formatBytes(item.finalSize || item.file.size)}</span>
                            {item.savedPercent && item.savedPercent > 0 && (
                              <span className="text-emerald-400 font-semibold">
                                (-{item.savedPercent}%)
                              </span>
                            )}
                            <span>·</span>
                            <span>{formatDuration(item.duration)}</span>
                            {item.createdGiftId && (
                              <>
                                <span>·</span>
                                <span className="text-[#5EEAD4] font-semibold">
                                  {item.createdGiftId}
                                </span>
                              </>
                            )}
                            {item.errorMessage && (
                              <span className="text-rose-400 font-sans">{item.errorMessage}</span>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 shrink-0">
                          {item.status === 'extracting' && (
                            <span className="inline-flex items-center gap-1 text-xs text-slate-400">
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2DD4BF]" />
                              <span>تحليل</span>
                            </span>
                          )}
                          {item.status === 'uploading' && (
                            <span className="inline-flex items-center gap-1 text-xs text-[#2DD4BF]">
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span>{smartOptimize ? 'ضغط ورفع...' : 'رفع...'}</span>
                            </span>
                          )}
                          {item.status === 'done' && (
                            <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                          )}
                          {(item.status === 'error' || item.status === 'unplayable') && (
                            <AlertCircle className="w-5 h-5 text-rose-400" />
                          )}
                          {item.status !== 'uploading' && item.status !== 'done' && (
                            <button
                              type="button"
                              onClick={() => removeItem(item.localId)}
                              className="p-1.5 rounded-md text-slate-400 hover:text-rose-400 hover:bg-white/5 cursor-pointer"
                              title="إزالة من القائمة"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-[#070B14] border-t border-white/[0.08] flex items-center justify-between gap-3">
              <div className="text-xs text-slate-400">
                {extractingCount > 0
                  ? `جاري استخراج معلومات ${extractingCount} ملف...`
                  : readyCount > 0
                    ? `${readyCount} ملف جاهز للضغط والحفظ`
                    : doneCount > 0
                      ? `تم حفظ ${doneCount} هدية بنجاح`
                      : 'اختر ملفات MP4 للبدء'}
              </div>

              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  disabled={isUploading}
                  onClick={handleClose}
                  className="h-10 px-4 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs font-medium text-slate-200 transition-colors disabled:opacity-40 whitespace-nowrap cursor-pointer"
                >
                  {doneCount > 0 && readyCount === 0 ? 'إغلاق' : 'إلغاء'}
                </button>

                {readyCount > 0 && (
                  <button
                    type="button"
                    disabled={isUploading || extractingCount > 0}
                    onClick={handleUploadAll}
                    className="h-10 px-5 rounded-lg accent-gradient-bg text-[#04120F] font-bold text-xs inline-flex items-center gap-2 transition-all disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    {isUploading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>جاري المعالجة...</span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-4 h-4" />
                        <span>رفع وحفظ ({readyCount})</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>
          </>
        ) : (
          <form onSubmit={handleSubmitUrlBatch} noValidate className="flex-1 flex flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {/* Top Info & Bulk Controls */}
              <div className="rounded-xl bg-[#05080F] border border-[#2DD4BF]/25 p-3.5 text-xs text-slate-300 leading-relaxed flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <span>
                  ضع كل رابط MP4 في خانه منفصلة (حتى 50 هدية دفعة واحدة). تقف الواجهة الخارجية على جزء محدد من مدة الفيديو نفسه بدون إنشاء أي صور لتقليل حجم المشروع.
                </span>
                <button
                  type="button"
                  onClick={() => setBulkPasteOpen((v) => !v)}
                  className="h-8 px-3 rounded-lg bg-[#2DD4BF]/15 hover:bg-[#2DD4BF]/25 border border-[#2DD4BF]/35 text-[#5EEAD4] text-[11px] font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  <span>{bulkPasteOpen ? 'إخفاء اللصق السريع' : 'لصق قائمة روابط'}</span>
                </button>
              </div>

              {bulkPasteOpen && (
                <div className="rounded-xl bg-[#05080F] border border-white/[0.1] p-3.5 space-y-2.5">
                  <textarea
                    rows={4}
                    dir="ltr"
                    value={bulkPasteText}
                    onChange={(e) => setBulkPasteText(e.target.value)}
                    placeholder={'https://example.com/gift1.mp4\nhttps://example.com/gift2.mp4\n...'}
                    className="w-full p-3 rounded-lg bg-[#0A101B] border border-white/[0.12] text-xs font-code text-white placeholder-slate-500 focus:outline-none focus:border-[#2DD4BF]/60"
                  />
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setBulkPasteOpen(false)}
                      className="h-8 px-3 rounded-lg bg-white/[0.05] text-xs text-slate-300 cursor-pointer"
                    >
                      إلغاء
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyBulkPaste}
                      className="h-8 px-4 rounded-lg accent-gradient-bg text-[#04120F] text-xs font-bold cursor-pointer"
                    >
                      توزيع الروابط في الخانات
                    </button>
                  </div>
                </div>
              )}

              {/* Bulk Category + Cover Second + Flags + Expand Rows */}
              <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.07]">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="flex items-center gap-2">
                    <label htmlFor="url-bulk-cat" className="text-xs font-medium text-slate-300 shrink-0">
                      التصنيف:
                    </label>
                    <select
                      id="url-bulk-cat"
                      value={urlCategoryId}
                      onChange={(e) => applyUrlCategoryToAll(e.target.value)}
                      className="h-8 px-2.5 rounded-lg bg-[#05080F] border border-white/[0.1] text-xs text-slate-100 focus:outline-none focus:border-[#2DD4BF]/60"
                    >
                      {categories.map((cat) => (
                        <option key={cat.id} value={cat.id}>
                          {cat.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-center gap-2">
                    <label htmlFor="url-bulk-cover" className="text-xs font-medium text-slate-300 shrink-0">
                      ثانية الواجهة:
                    </label>
                    <input
                      id="url-bulk-cover"
                      type="number"
                      step="0.1"
                      min="0"
                      dir="ltr"
                      value={urlCoverTimeInput}
                      onChange={(e) => applyUrlCoverTimeToAll(e.target.value)}
                      placeholder="تلقائي 45%"
                      title="حدد الثانية التي يقف عليها الفيديو كواجهة (أو اتركه فارغاً لاختيار منتصف المدة تلقائياً)"
                      className="w-24 h-8 px-2 rounded-lg bg-[#05080F] border border-white/[0.1] text-xs font-code text-white placeholder-slate-500 focus:outline-none focus:border-[#2DD4BF]/60"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={markFeatured}
                      onChange={(e) => setMarkFeatured(e.target.checked)}
                      className="w-3.5 h-3.5 accent-[#2DD4BF] rounded cursor-pointer"
                    />
                    <span>مختارات مميزة</span>
                  </label>

                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoMerge}
                      onChange={(e) => setAutoMerge(e.target.checked)}
                      className="w-3.5 h-3.5 accent-[#2DD4BF] rounded cursor-pointer"
                    />
                    <span>دمج تلقائي (MERGE)</span>
                  </label>

                  {urlSlots.length < MAX_URL_SLOTS && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => expandUrlSlots(10, false)}
                        className="h-7 px-2.5 rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-[11px] font-semibold text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3 h-3 text-[#2DD4BF]" />
                        <span>10 خانات</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => expandUrlSlots(MAX_URL_SLOTS, true)}
                        className="h-7 px-2.5 rounded-md bg-[#2DD4BF]/12 hover:bg-[#2DD4BF]/22 border border-[#2DD4BF]/30 text-[11px] font-semibold text-[#5EEAD4] cursor-pointer"
                      >
                        فتح 50 خانة
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Numbered URL Slots List (1 .. 50) */}
              <div className="space-y-2">
                {urlSlots.map((slot, index) => (
                  <div
                    key={slot.key}
                    className={`flex flex-col sm:flex-row sm:items-center gap-2 p-2.5 rounded-xl border ${
                      slot.status === 'saved'
                        ? 'bg-emerald-500/[0.06] border-emerald-500/30'
                        : slot.status === 'error'
                          ? 'bg-rose-500/[0.06] border-rose-500/35'
                          : 'bg-[#05080F] border-white/[0.08]'
                    }`}
                  >
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                      <span
                        className="w-7 h-7 rounded-lg bg-[#0A101B] border border-white/[0.08] font-code text-[11px] text-slate-400 flex items-center justify-center shrink-0 tabular-nums"
                        dir="ltr"
                      >
                        {String(index + 1).padStart(2, '0')}
                      </span>

                      <input
                        type="text"
                        inputMode="url"
                        dir="ltr"
                        disabled={urlSubmitting || slot.status === 'saved'}
                        value={slot.videoUrl}
                        onChange={(e) => {
                          const val = e.target.value;
                          setUrlSlots((prev) =>
                            prev.map((s) =>
                              s.key === slot.key
                                ? {
                                    ...s,
                                    videoUrl: val,
                                    status: s.status === 'error' ? 'idle' : s.status,
                                    errorMessage: undefined,
                                    name:
                                      s.name ||
                                      (/^https?:\/\/.+\/.+/.test(normalizeExternalVideoUrl(val))
                                        ? cleanFileNameToTitle(
                                            normalizeExternalVideoUrl(val).split('/').pop()?.split('?')[0] || '',
                                          )
                                        : s.name),
                                  }
                                : s,
                            ),
                          );
                        }}
                        placeholder={`رابط الهدية #${index + 1} (https://...mp4)`}
                        className="flex-1 min-w-0 h-8 px-2.5 rounded-md bg-[#0A101B] border border-white/[0.1] text-xs font-code text-white placeholder-slate-500 focus:outline-none focus:border-[#2DD4BF]/60 disabled:opacity-65"
                      />
                    </div>

                    <div className="flex items-center gap-2 sm:w-[360px] shrink-0">
                      <input
                        type="text"
                        disabled={urlSubmitting || slot.status === 'saved'}
                        value={slot.name}
                        onChange={(e) => {
                          const val = e.target.value;
                          setUrlSlots((prev) =>
                            prev.map((s) => (s.key === slot.key ? {...s, name: val} : s)),
                          );
                        }}
                        placeholder="الاسم (اختياري)"
                        className="flex-1 min-w-0 h-8 px-2.5 rounded-md bg-[#0A101B] border border-white/[0.1] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#2DD4BF]/60 disabled:opacity-65"
                      />

                      <select
                        disabled={urlSubmitting || slot.status === 'saved'}
                        value={slot.categoryId}
                        onChange={(e) => {
                          const val = e.target.value;
                          setUrlSlots((prev) =>
                            prev.map((s) => (s.key === slot.key ? {...s, categoryId: val} : s)),
                          );
                        }}
                        className="w-[115px] h-8 px-2 rounded-md bg-[#0A101B] border border-white/[0.1] text-[11px] text-slate-200 focus:outline-none focus:border-[#2DD4BF]/60 disabled:opacity-65"
                      >
                        {categories.map((cat) => (
                          <option key={cat.id} value={cat.id}>
                            {cat.name}
                          </option>
                        ))}
                      </select>

                      <input
                        type="number"
                        step="0.1"
                        min="0"
                        dir="ltr"
                        disabled={urlSubmitting || slot.status === 'saved'}
                        value={slot.coverTime}
                        onChange={(e) => {
                          const val = e.target.value;
                          setUrlSlots((prev) =>
                            prev.map((s) => (s.key === slot.key ? {...s, coverTime: val} : s)),
                          );
                        }}
                        placeholder="تلقائي"
                        title="ثانية الواجهة من مدة الفيديو"
                        className="w-16 h-8 px-2 rounded-md bg-[#0A101B] border border-white/[0.1] text-[11px] font-code text-white placeholder-slate-500 focus:outline-none focus:border-[#2DD4BF]/60 disabled:opacity-65"
                      />

                      {slot.status === 'saved' ? (
                        <span
                          className="font-code text-[10px] font-semibold text-emerald-400 inline-flex items-center gap-1 shrink-0"
                          dir="ltr"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{slot.createdGiftId}</span>
                        </span>
                      ) : slot.videoUrl ? (
                        <button
                          type="button"
                          disabled={urlSubmitting}
                          onClick={() =>
                            setUrlSlots((prev) =>
                              prev.map((s) =>
                                s.key === slot.key ? {...s, videoUrl: '', name: ''} : s,
                              ),
                            )
                          }
                          className="p-1.5 rounded-md text-slate-400 hover:text-rose-400 hover:bg-white/5 cursor-pointer shrink-0"
                          title="مسح الخانة"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>

              {urlError && (
                <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-300">
                  {urlError}
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-[#070B14] border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs text-slate-400">
                {urlSubmitting
                  ? `جاري فحص المدة وحفظ ${filledUrlSlots.length} هدية عبر الروابط...`
                  : savedUrlCount > 0 && filledUrlSlots.length === 0
                    ? `تم حفظ ${savedUrlCount} هدية بالروابط بنجاح`
                    : `خانات معروضة: ${urlSlots.length} / ${MAX_URL_SLOTS} · جاهز للحفظ: ${filledUrlSlots.length}`}
              </div>

              <div className="flex items-center gap-2.5">
                {savedUrlCount > 0 && (
                  <button
                    type="button"
                    disabled={urlSubmitting}
                    onClick={() => setUrlSlots(createUrlSlots(10, urlCategoryId, urlCoverTimeInput))}
                    className="h-10 px-3.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs font-medium text-[#5EEAD4] cursor-pointer"
                  >
                    دفعة جديدة
                  </button>
                )}
                <button
                  type="button"
                  disabled={urlSubmitting}
                  onClick={handleClose}
                  className="h-10 px-4 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs font-medium text-slate-200 cursor-pointer"
                >
                  إغلاق
                </button>
                <button
                  type="submit"
                  disabled={urlSubmitting || filledUrlSlots.length === 0}
                  className="h-10 px-5 rounded-lg accent-gradient-bg text-[#04120F] font-bold text-xs inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                >
                  {urlSubmitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Link2 className="w-4 h-4" />
                  )}
                  <span>حفظ الكل دفعة واحدة ({filledUrlSlots.length})</span>
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
