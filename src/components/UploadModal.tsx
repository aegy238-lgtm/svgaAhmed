import {
  AlertCircle,
  CheckCircle2,
  Film,
  Loader2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import type {Category, Gift} from '../types/gift';
import {mergeGiftToCode, uploadGiftFile} from '../utils/api';
import {
  cleanFileNameToTitle,
  extractVideoMetadata,
  formatBytes,
  formatDuration,
} from '../utils/media';

interface UploadQueueItem {
  localId: string;
  file: File;
  name: string;
  categoryId: string;
  duration: number;
  width: number;
  height: number;
  thumbnailBlob: Blob | null;
  thumbnailPreviewUrl: string | null;
  status: 'extracting' | 'ready' | 'uploading' | 'done' | 'error' | 'unplayable';
  createdGiftId?: string;
  errorMessage?: string;
}

interface UploadModalProps {
  isOpen: boolean;
  categories: Category[];
  defaultCategoryId: string;
  onClose: () => void;
  onCompleted: (uploadedGifts: Gift[], mergedCount: number) => void;
}

export function UploadModal({
  isOpen,
  categories,
  defaultCategoryId,
  onClose,
  onCompleted,
}: UploadModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [queue, setQueue] = useState<UploadQueueItem[]>([]);
  const [bulkCategoryId, setBulkCategoryId] = useState<string>(
    defaultCategoryId !== 'all' ? defaultCategoryId : categories[0]?.id ?? 'animated-gifts',
  );
  const [autoMerge, setAutoMerge] = useState(true);
  const [markFeatured, setMarkFeatured] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setBulkCategoryId(
        defaultCategoryId !== 'all' ? defaultCategoryId : categories[0]?.id ?? 'animated-gifts',
      );
    }
  }, [isOpen, defaultCategoryId, categories]);

  useEffect(() => {
    return () => {
      for (const item of queue) {
        if (item.thumbnailPreviewUrl) URL.revokeObjectURL(item.thumbnailPreviewUrl);
      }
    };
  }, []);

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
      thumbnailBlob: null,
      thumbnailPreviewUrl: null,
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
                thumbnailBlob: info.thumbnailBlob,
                thumbnailPreviewUrl: info.thumbnailPreviewUrl,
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
    setQueue((prev) => {
      const target = prev.find((i) => i.localId === localId);
      if (target?.thumbnailPreviewUrl) URL.revokeObjectURL(target.thumbnailPreviewUrl);
      return prev.filter((i) => i.localId !== localId);
    });
  };

  const handleUploadAll = async () => {
    const pending = queue.filter((i) => i.status === 'ready' || i.status === 'error');
    if (pending.length === 0 || isUploading) return;

    setIsUploading(true);
    const uploadedGifts: Gift[] = [];
    let mergedCount = 0;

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
          width: item.width || undefined,
          height: item.height || undefined,
          featured: markFeatured,
          thumbnailBlob: item.thumbnailBlob,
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
              ? {...q, status: 'done', createdGiftId}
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

  const handleClose = () => {
    if (isUploading) return;
    for (const item of queue) {
      if (item.thumbnailPreviewUrl) URL.revokeObjectURL(item.thumbnailPreviewUrl);
    }
    setQueue([]);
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
              <span>رفع هدايا متحركة (MP4)</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              يتم إنشاء ID تلقائي واستخراج الصورة المصغرة والمدة ودمج الملف في الكود تلقائياً
            </p>
          </div>
          <button
            type="button"
            disabled={isUploading}
            onClick={handleClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] disabled:opacity-40 cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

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
            <div className="flex items-center gap-2.5">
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

            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={markFeatured}
                  onChange={(e) => setMarkFeatured(e.target.checked)}
                  className="w-4 h-4 accent-[#2DD4BF] rounded cursor-pointer"
                />
                <span>إضافة للمختارات المميزة</span>
              </label>

              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={autoMerge}
                  onChange={(e) => setAutoMerge(e.target.checked)}
                  className="w-4 h-4 accent-[#2DD4BF] rounded cursor-pointer"
                />
                <span>دمج تلقائي في الكود (MERGE TO CODE)</span>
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
                      {item.thumbnailPreviewUrl ? (
                        <img
                          src={item.thumbnailPreviewUrl}
                          alt={item.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <Film className="w-5 h-5 text-slate-500" />
                      )}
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
                        <span>{formatBytes(item.file.size)}</span>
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
                          <span>رفع...</span>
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
                ? `${readyCount} ملف جاهز للرفع والحفظ`
                : doneCount > 0
                  ? `تم رفع ${doneCount} هدية بنجاح`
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
                    <span>جاري الرفع...</span>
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
      </div>
    </div>
  );
}
