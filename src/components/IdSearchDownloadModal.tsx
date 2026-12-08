import {
  AlertCircle,
  Check,
  CheckSquare,
  ClipboardPaste,
  Download,
  Film,
  Gift as GiftIcon,
  Loader2,
  Play,
  Search,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {useEffect, useMemo, useRef, useState} from 'react';
import {useGiftThumbnail} from '../hooks/useGiftThumbnail';
import type {AppLanguage, Gift} from '../types/gift';
import {
  downloadGiftMp4,
  getGiftBackendDownloadUrl,
  isDownloadProxyKnownAvailable,
  probeBackendDownloadSupport,
} from '../utils/download';
import {formatBytes} from '../utils/media';

interface IdSearchDownloadModalProps {
  isOpen: boolean;
  lang: AppLanguage;
  gifts: Gift[];
  boxGifts: Gift[];
  categoryMap: Map<string, string>;
  onClose: () => void;
  onOpenPreview: (gift: Gift, list: Gift[]) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

function normalizeGiftId(rawDigits: string): string {
  const digits = rawDigits.replace(/^0+/, '') || '0';
  return `GIFT_${digits.padStart(6, '0')}`;
}

/**
 * Smart multi-ID parser:
 * - Supports GIFT_000183, gift_183, GIFT-183, or plain numbers like 183 184 185
 * - Supports comma, Arabic comma (،), newline, space, semicolon, tab
 * - Ignores WhatsApp list numbering (e.g. "1. GIFT_000183 — name") when a GIFT_ token is on the line
 */
export function parseGiftIdsInput(input: string): string[] {
  const trimmed = input.trim();
  if (!trimmed) return [];

  const result: string[] = [];
  const seen = new Set<string>();
  const addId = (id: string) => {
    if (!seen.has(id)) {
      seen.add(id);
      result.push(id);
    }
  };

  const lines = trimmed.split(/\r?\n+/);
  for (const rawLine of lines) {
    // Ignore leading numbered-list bullet before a GIFT_ token (e.g. "1. GIFT_000183 — name")
    const line = rawLine.replace(/^\s*\d{1,4}[.)]\s+(?=GIFT)/i, '');

    const remainder = line.replace(/GIFT[_\-\s]?(\d{1,8})/gi, (_full, digits: string) => {
      addId(normalizeGiftId(digits));
      return ' ';
    });

    const tokens = remainder
      .split(/[\s,،;|/]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    for (const token of tokens) {
      const cleaned = token.replace(/^[#\-_.]+|[.,:;]+$/g, '');
      if (/^\d{1,8}$/.test(cleaned)) {
        addId(normalizeGiftId(cleaned));
      }
    }
  }

  return result;
}

function ModalGiftThumb({gift}: {gift: Gift}) {
  const {src, failed, handleError} = useGiftThumbnail(gift);
  if (!src || failed) return <Film className="w-4 h-4 text-slate-500" />;
  return (
    <img
      src={src}
      alt={gift.name}
      draggable={false}
      referrerPolicy="no-referrer"
      onContextMenu={(e) => e.preventDefault()}
      onError={handleError}
      className="w-full h-full object-cover select-none pointer-events-none"
    />
  );
}

// Download helpers imported from ../utils/download

export function IdSearchDownloadModal({
  isOpen,
  lang,
  gifts,
  boxGifts,
  categoryMap,
  onClose,
  onOpenPreview,
  onNotify,
}: IdSearchDownloadModalProps) {
  const isAr = lang === 'ar';
  const [rawInput, setRawInput] = useState('');
  const [uncheckedIds, setUncheckedIds] = useState<Set<string>>(new Set());
  const [isDownloadingBatch, setIsDownloadingBatch] = useState(false);
  const [activeDownloadId, setActiveDownloadId] = useState<string | null>(null);
  const [downloadedIds, setDownloadedIds] = useState<Set<string>>(new Set());
  const [failedIds, setFailedIds] = useState<Set<string>>(new Set());
  const [batchProgress, setBatchProgress] = useState<{done: number; total: number}>({
    done: 0,
    total: 0,
  });

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const [proxyReady, setProxyReady] = useState<boolean>(() => isDownloadProxyKnownAvailable());

  useEffect(() => {
    if (!isOpen) return;
    probeBackendDownloadSupport(gifts[0]?.id).then(setProxyReady);
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isDownloadingBatch) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, isDownloadingBatch, onClose, gifts]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const giftById = useMemo(() => {
    const map = new Map<string, Gift>();
    for (const gift of gifts) {
      map.set(gift.id.toUpperCase(), gift);
    }
    return map;
  }, [gifts]);

  const parsedIds = useMemo(() => parseGiftIdsInput(rawInput), [rawInput]);

  const {matchedGifts, missingIds} = useMemo(() => {
    const matched: Gift[] = [];
    const missing: string[] = [];
    for (const id of parsedIds) {
      const found = giftById.get(id.toUpperCase());
      if (found) {
        matched.push(found);
      } else {
        missing.push(id);
      }
    }
    return {matchedGifts: matched, missingIds: missing};
  }, [parsedIds, giftById]);

  const selectedGifts = useMemo(
    () => matchedGifts.filter((g) => !uncheckedIds.has(g.id)),
    [matchedGifts, uncheckedIds],
  );

  const totalSelectedBytes = useMemo(
    () => selectedGifts.reduce((sum, g) => sum + (g.size || 0), 0),
    [selectedGifts],
  );

  if (!isOpen) return null;

  const handlePasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && text.trim()) {
        setRawInput((prev) => (prev.trim() ? `${prev.trim()}\n${text.trim()}` : text.trim()));
        setUncheckedIds(new Set());
      } else {
        onNotify('info', isAr ? 'الحافظة فارغة' : 'Clipboard is empty');
      }
    } catch {
      inputRef.current?.focus();
      onNotify(
        'info',
        isAr ? 'الصق الآيديهات مباشرة في المربع' : 'Paste the IDs directly in the box',
      );
    }
  };

  const handleImportFromBox = () => {
    if (boxGifts.length === 0) return;
    const idsText = boxGifts.map((g) => g.id).join('\n');
    setRawInput(idsText);
    setUncheckedIds(new Set());
    setDownloadedIds(new Set());
    setFailedIds(new Set());
  };

  const handleClear = () => {
    if (isDownloadingBatch) return;
    setRawInput('');
    setUncheckedIds(new Set());
    setDownloadedIds(new Set());
    setFailedIds(new Set());
    setBatchProgress({done: 0, total: 0});
    inputRef.current?.focus();
  };

  const toggleGiftCheck = (id: string) => {
    setUncheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    if (selectedGifts.length === matchedGifts.length) {
      setUncheckedIds(new Set(matchedGifts.map((g) => g.id)));
    } else {
      setUncheckedIds(new Set());
    }
  };

  const handleDownloadSingle = async (gift: Gift) => {
    if (activeDownloadId === gift.id) return;
    setActiveDownloadId(gift.id);
    setFailedIds((prev) => {
      const next = new Set(prev);
      next.delete(gift.id);
      return next;
    });

    try {
      await downloadGiftMp4(gift);
      setDownloadedIds((prev) => new Set(prev).add(gift.id));
      onNotify('success', isAr ? `بدأ تنزيل ${gift.id}.mp4` : `Downloading ${gift.id}.mp4`);
    } catch {
      setFailedIds((prev) => new Set(prev).add(gift.id));
      onNotify('error', isAr ? `تعذر تنزيل ${gift.id}` : `Failed to download ${gift.id}`);
    } finally {
      setActiveDownloadId((curr) => (curr === gift.id ? null : curr));
    }
  };

  const handleDownloadAll = async () => {
    if (isDownloadingBatch || selectedGifts.length === 0) return;

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setIsDownloadingBatch(true);
    setFailedIds(new Set());
    setBatchProgress({done: 0, total: selectedGifts.length});

    let successCount = 0;
    let errorCount = 0;

    for (let i = 0; i < selectedGifts.length; i += 1) {
      if (controller.signal.aborted) break;
      const gift = selectedGifts[i];
      setActiveDownloadId(gift.id);

      try {
        await downloadGiftMp4(gift, {
          signal: controller.signal,
          isSecondaryBatchItem: i > 0,
        });
        successCount += 1;
        setDownloadedIds((prev) => new Set(prev).add(gift.id));
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          break;
        }
        errorCount += 1;
        setFailedIds((prev) => new Set(prev).add(gift.id));
      }

      setBatchProgress({done: i + 1, total: selectedGifts.length});

      if (i < selectedGifts.length - 1 && !controller.signal.aborted) {
        await new Promise((r) => window.setTimeout(r, 700));
      }
    }

    setActiveDownloadId(null);
    setIsDownloadingBatch(false);
    abortControllerRef.current = null;

    if (controller.signal.aborted) {
      onNotify('info', isAr ? 'تم إيقاف تنزيل الفيديوهات' : 'Batch download cancelled');
      return;
    }

    if (successCount > 0 && errorCount === 0) {
      onNotify(
        'success',
        isAr
          ? `تم تنزيل ${successCount} فيديو على جهازك بنجاح`
          : `Downloaded ${successCount} video(s) successfully`,
      );
    } else if (successCount > 0) {
      onNotify(
        'info',
        isAr
          ? `تم تنزيل ${successCount} فيديو وتعذر تنزيل ${errorCount}`
          : `Downloaded ${successCount}, failed ${errorCount}`,
      );
    } else {
      onNotify('error', isAr ? 'تعذر تنزيل الفيديوهات المحددة' : 'Failed to download videos');
    }
  };

  const handleCancelBatch = () => {
    abortControllerRef.current?.abort();
  };

  const handleScrollToResults = () => {
    resultsRef.current?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="id-search-download-title"
      onClick={() => {
        if (!isDownloadingBatch) onClose();
      }}
    >
      <div
        className="relative w-full sm:max-w-2xl max-h-[92vh] sm:max-h-[88vh] bg-[#080D18] border border-white/[0.12] rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3 bg-[#060A13]">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-[#2DD4BF]/15 border border-[#2DD4BF]/35 text-[#2DD4BF] flex items-center justify-center shrink-0">
              <Search className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h2
                id="id-search-download-title"
                className="font-brand text-base sm:text-lg font-bold text-white truncate"
              >
                {isAr ? 'البحث بالآيديهات وتنزيل الفيديوهات' : 'Search by IDs & Download Videos'}
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                {isAr
                  ? 'اكتب أو الصق آيديهات الهدايا لتظهر تلقائياً وتنزيلها على الجوال'
                  : 'Paste gift IDs to display them automatically and download MP4s'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={isDownloadingBatch}
            onClick={onClose}
            className="w-9 h-9 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] flex items-center justify-center transition-colors disabled:opacity-40 shrink-0 cursor-pointer"
            aria-label={isAr ? 'إغلاق' : 'Close'}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* ID Input Area */}
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="bulk-gift-ids-input"
                className="text-xs font-semibold text-slate-200"
              >
                {isAr
                  ? 'أدخل آيديهات الهدايا (مثال: GIFT_000183 أو 183 184 185)'
                  : 'Enter Gift IDs (e.g. GIFT_000183 or 183 184 185)'}
              </label>

              <div className="flex items-center gap-1.5">
                {boxGifts.length > 0 && (
                  <button
                    type="button"
                    disabled={isDownloadingBatch}
                    onClick={handleImportFromBox}
                    className="h-7 px-2.5 rounded-lg bg-[#2DD4BF]/12 hover:bg-[#2DD4BF]/20 border border-[#2DD4BF]/30 text-[11px] font-semibold text-[#5EEAD4] inline-flex items-center gap-1 transition-colors disabled:opacity-40 cursor-pointer"
                  >
                    <GiftIcon className="w-3 h-3" />
                    <span>
                      {isAr
                        ? `من الصندوق (${boxGifts.length})`
                        : `From Box (${boxGifts.length})`}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isDownloadingBatch}
                  onClick={handlePasteClipboard}
                  className="h-7 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-[11px] font-medium text-slate-200 inline-flex items-center gap-1 transition-colors disabled:opacity-40 cursor-pointer"
                >
                  <ClipboardPaste className="w-3 h-3 text-[#2DD4BF]" />
                  <span>{isAr ? 'لصق' : 'Paste'}</span>
                </button>

                {rawInput && (
                  <button
                    type="button"
                    disabled={isDownloadingBatch}
                    onClick={handleClear}
                    className="h-7 px-2 rounded-lg bg-white/[0.04] hover:bg-rose-500/15 border border-white/[0.08] text-[11px] text-slate-400 hover:text-rose-300 inline-flex items-center gap-1 transition-colors disabled:opacity-40 cursor-pointer"
                    title={isAr ? 'مسح' : 'Clear'}
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>{isAr ? 'مسح' : 'Clear'}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="relative">
              <textarea
                ref={inputRef}
                id="bulk-gift-ids-input"
                dir="ltr"
                rows={3}
                disabled={isDownloadingBatch}
                value={rawInput}
                onChange={(e) => {
                  setRawInput(e.target.value);
                  setUncheckedIds(new Set());
                }}
                placeholder={
                  isAr
                    ? 'GIFT_000183, GIFT_000184, GIFT_000185\nأو اكتب الأرقام مباشرة: 183 184 185'
                    : 'GIFT_000183, GIFT_000184, GIFT_000185\nor just numbers: 183 184 185'
                }
                className="w-full rounded-xl bg-[#05080F] border border-white/[0.12] focus:border-[#2DD4BF]/60 focus:outline-none px-3.5 py-2.5 text-xs sm:text-sm font-code text-white placeholder:text-slate-600 resize-y min-h-[82px]"
              />
            </div>

            <div className="flex items-center justify-between gap-3 text-[11px] text-slate-400">
              <span>
                {parsedIds.length > 0
                  ? isAr
                    ? `تم التعرف تلقائياً على ${parsedIds.length} معرّف`
                    : `Auto-detected ${parsedIds.length} ID(s)`
                  : isAr
                    ? 'يدعم الفواصل أو الأسطر الجديدة أو الأرقام فقط'
                    : 'Supports commas, new lines, spaces, or numbers only'}
              </span>

              {matchedGifts.length > 0 && (
                <button
                  type="button"
                  onClick={handleScrollToResults}
                  className="h-7 px-3 rounded-lg bg-[#2DD4BF]/15 border border-[#2DD4BF]/35 text-[#5EEAD4] font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Search className="w-3 h-3" />
                  <span>{isAr ? `عرض النتائج (${matchedGifts.length})` : `Results (${matchedGifts.length})`}</span>
                </button>
              )}
            </div>
          </div>

          {/* Missing IDs notice */}
          {missingIds.length > 0 && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-200">
              <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="font-semibold">
                  {isAr
                    ? `آيديهات غير موجودة في المكتبة (${missingIds.length}):`
                    : `IDs not found (${missingIds.length}):`}
                </p>
                <p className="font-code text-[11px] text-amber-300/90 mt-0.5 break-all" dir="ltr">
                  {missingIds.join(', ')}
                </p>
              </div>
            </div>
          )}

          {/* Matched Results */}
          <div ref={resultsRef} className="space-y-2.5">
            {matchedGifts.length > 0 ? (
              <>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isDownloadingBatch}
                    onClick={toggleSelectAll}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-200 hover:text-[#5EEAD4] transition-colors disabled:opacity-40 cursor-pointer"
                  >
                    {selectedGifts.length === matchedGifts.length ? (
                      <CheckSquare className="w-4 h-4 text-[#2DD4BF]" />
                    ) : (
                      <Square className="w-4 h-4 text-slate-500" />
                    )}
                    <span>
                      {isAr
                        ? `الهدايا المطابقة (${selectedGifts.length} / ${matchedGifts.length})`
                        : `Matched Gifts (${selectedGifts.length} / ${matchedGifts.length})`}
                    </span>
                  </button>

                  <span className="font-code text-[11px] text-slate-400 tabular-nums" dir="ltr">
                    {formatBytes(totalSelectedBytes)}
                  </span>
                </div>

                <div className="space-y-2 max-h-[300px] overflow-y-auto pe-1">
                  {matchedGifts.map((gift) => {
                    const isChecked = !uncheckedIds.has(gift.id);
                    const isDownloadingThis = activeDownloadId === gift.id;
                    const isDone = downloadedIds.has(gift.id);
                    const isFailed = failedIds.has(gift.id);
                    const catName =
                      categoryMap.get(gift.categoryId) || (isAr ? 'هدايا' : 'Gifts');

                    return (
                      <div
                        key={gift.id}
                        className={`flex items-center gap-2.5 sm:gap-3 p-2.5 rounded-xl border transition-colors ${
                          isChecked
                            ? 'bg-[#0E1627] border-white/[0.1]'
                            : 'bg-[#0A101B]/60 border-white/[0.05] opacity-60'
                        }`}
                      >
                        <button
                          type="button"
                          disabled={isDownloadingBatch}
                          onClick={() => toggleGiftCheck(gift.id)}
                          className="shrink-0 text-slate-300 hover:text-[#2DD4BF] disabled:opacity-40 cursor-pointer"
                          aria-label={isAr ? `تحديد ${gift.id}` : `Select ${gift.id}`}
                        >
                          {isChecked ? (
                            <CheckSquare className="w-4 h-4 text-[#2DD4BF]" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-600" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => onOpenPreview(gift, matchedGifts)}
                          className="relative w-11 h-14 rounded-lg bg-[#04070D] overflow-hidden shrink-0 border border-white/[0.08] flex items-center justify-center group cursor-pointer"
                          title={isAr ? 'معاينة الفيديو' : 'Preview video'}
                        >
                          <ModalGiftThumb gift={gift} />
                          <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                            <Play className="w-3.5 h-3.5 text-[#5EEAD4] fill-current" />
                          </span>
                        </button>

                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className="font-code text-xs font-bold text-white truncate"
                              dir="ltr"
                            >
                              {gift.id}
                            </span>
                            {isDone && (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-300">
                                <Check className="w-3 h-3" />
                                {isAr ? 'تم' : 'Done'}
                              </span>
                            )}
                            {isFailed && (
                              <span className="text-[10px] font-semibold text-rose-300">
                                {isAr ? 'فشل' : 'Failed'}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-slate-300 truncate mt-0.5">{gift.name}</p>
                          <div className="flex items-center gap-2 text-[10px] text-slate-500 mt-0.5">
                            <span className="truncate">{catName}</span>
                            <span>·</span>
                            <span className="font-code tabular-nums" dir="ltr">
                              {gift.duration > 0 ? `${gift.duration.toFixed(1)}s` : '—'}
                            </span>
                            <span>·</span>
                            <span className="font-code tabular-nums" dir="ltr">
                              {formatBytes(gift.size)}
                            </span>
                          </div>
                        </div>

                        {proxyReady && !isDownloadingBatch && !isDownloadingThis ? (
                          <a
                            href={getGiftBackendDownloadUrl(gift.id)}
                            download={`${gift.id}.mp4`}
                            onClick={() => {
                              setDownloadedIds((prev) => new Set(prev).add(gift.id));
                              onNotify(
                                'success',
                                isAr ? `بدأ تنزيل ${gift.id}.mp4` : `Downloading ${gift.id}.mp4`,
                              );
                            }}
                            className="h-8 px-2.5 sm:px-3 rounded-lg bg-white/[0.06] hover:bg-[#2DD4BF]/18 border border-white/[0.1] hover:border-[#2DD4BF]/45 text-xs font-semibold text-slate-100 inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
                            title={isAr ? `تنزيل ${gift.id}.mp4` : `Download ${gift.id}.mp4`}
                          >
                            <Download className="w-3.5 h-3.5 text-[#2DD4BF]" />
                            <span className="text-[11px] sm:text-xs">
                              {isAr ? 'تنزيل' : 'Save'}
                            </span>
                          </a>
                        ) : (
                          <button
                            type="button"
                            disabled={isDownloadingBatch || isDownloadingThis}
                            onClick={() => handleDownloadSingle(gift)}
                            className="h-8 px-2.5 sm:px-3 rounded-lg bg-white/[0.06] hover:bg-[#2DD4BF]/18 border border-white/[0.1] hover:border-[#2DD4BF]/45 text-xs font-semibold text-slate-100 inline-flex items-center gap-1.5 shrink-0 transition-colors disabled:opacity-40 cursor-pointer"
                            title={isAr ? `تنزيل ${gift.id}.mp4` : `Download ${gift.id}.mp4`}
                          >
                            {isDownloadingThis ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2DD4BF]" />
                            ) : (
                              <Download className="w-3.5 h-3.5 text-[#2DD4BF]" />
                            )}
                            <span className="text-[11px] sm:text-xs">
                              {isAr ? 'تنزيل' : 'Save'}
                            </span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="rounded-xl border border-dashed border-white/[0.1] bg-[#060A13]/70 py-8 px-4 text-center space-y-2">
                <div className="w-11 h-11 mx-auto rounded-xl bg-[#2DD4BF]/10 border border-[#2DD4BF]/25 text-[#2DD4BF] flex items-center justify-center">
                  <Download className="w-5 h-5" />
                </div>
                <p className="text-xs sm:text-sm font-semibold text-slate-200">
                  {parsedIds.length > 0
                    ? isAr
                      ? 'لا توجد هدايا مطابقة للآيديهات المدخلة'
                      : 'No matching gifts for the entered IDs'
                    : isAr
                      ? 'ضع آيديهات الهدايا في الأعلى لتظهر هنا فوراً'
                      : 'Enter gift IDs above to show them here instantly'}
                </p>
                <p className="text-[11px] text-slate-500">
                  {isAr
                    ? 'بعد ظهور الهدايا يمكنك تنزيلها جميعاً بصيغة MP4 بضغطة واحدة على جوالك.'
                    : 'Once matched, download all selected MP4 videos directly to your phone.'}
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Sticky Footer with Main "تنزيل الفيديوهات" CTA */}
        <div className="p-4 sm:p-5 bg-[#060A13] border-t border-white/[0.08] space-y-2.5">
          {isDownloadingBatch && batchProgress.total > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-300">
                <span>
                  {isAr
                    ? `جاري تنزيل ${activeDownloadId || ''}...`
                    : `Downloading ${activeDownloadId || ''}...`}
                </span>
                <span className="font-code tabular-nums" dir="ltr">
                  {batchProgress.done} / {batchProgress.total}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full accent-gradient-bg transition-all duration-300"
                  style={{
                    width: `${Math.round((batchProgress.done / Math.max(1, batchProgress.total)) * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}

          <div className="flex items-center gap-2.5">
            {isDownloadingBatch ? (
              <button
                type="button"
                onClick={handleCancelBatch}
                className="w-full h-11 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-200 font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>
                  {isAr
                    ? `إيقاف التنزيل (${batchProgress.done}/${batchProgress.total})`
                    : `Cancel (${batchProgress.done}/${batchProgress.total})`}
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled={selectedGifts.length === 0}
                onClick={handleDownloadAll}
                className="w-full h-11 rounded-xl accent-gradient-bg text-[#04120F] font-bold text-sm inline-flex items-center justify-center gap-2 shadow-[0_10px_28px_rgba(45,212,191,0.22)] transition-all disabled:opacity-40 disabled:shadow-none cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>
                  {isAr
                    ? selectedGifts.length > 0
                      ? `تنزيل الفيديوهات (${selectedGifts.length})`
                      : 'تنزيل الفيديوهات'
                    : selectedGifts.length > 0
                      ? `Download Videos (${selectedGifts.length})`
                      : 'Download Videos'}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
