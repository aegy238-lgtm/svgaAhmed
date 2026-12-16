import {
  ArrowDown,
  ArrowUp,
  Check,
  Download,
  ImagePlus,
  Layers,
  Loader2,
  Lock,
  Music,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {type ChangeEvent, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {AppLanguage} from '../../types/gift';
import {
  formatBytesCompact,
  resolveRemoteEffectProxyUrl,
  type StudioEffectItem,
} from '../../utils/effectFormats';
import {
  buildOrderedSvgaArchive,
  deleteSvgaSpritePart,
  disposeSvgaMovieUrls,
  getOrderedSvgaParts,
  moveSvgaSpritePart,
  parseSvgaMovieFromBytes,
  replaceSvgaPartImage,
  type SvgaEditableMovie,
} from '../../utils/svgaEditor';

interface SvgaPartsPanelProps {
  item: StudioEffectItem | null;
  lang: AppLanguage;
  isLicensed: boolean;
  onApplyModifiedSvga: (bytes: Uint8Array, partCount: number) => void;
  onExportModifiedSvga: (bytes: Uint8Array, suggestedName: string) => Promise<void> | void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

type PartKindFilter = 'all' | 'image' | 'vector';

export function SvgaPartsPanel({
  item,
  lang,
  isLicensed,
  onApplyModifiedSvga,
  onExportModifiedSvga,
  onNotify,
}: SvgaPartsPanelProps) {
  const isAr = lang === 'ar';
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const pendingReplaceKeyRef = useRef<string | null>(null);
  const loadedItemIdRef = useRef<string | null>(null);
  const initialBytesRef = useRef<Uint8Array | null>(null);
  const lastEmittedBytesRef = useRef<Uint8Array | null>(null);
  const movieRef = useRef<SvgaEditableMovie | null>(null);

  const [movie, setMovie] = useState<SvgaEditableMovie | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [fitToOriginalSize, setFitToOriginalSize] = useState(true);
  const [hasEdits, setHasEdits] = useState(false);
  const [editCount, setEditCount] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<PartKindFilter>('all');

  const updateMovieState = useCallback((nextMovie: SvgaEditableMovie | null) => {
    movieRef.current = nextMovie;
    setMovie(nextMovie);
  }, []);

  useEffect(() => {
    return () => {
      disposeSvgaMovieUrls(movieRef.current);
      movieRef.current = null;
    };
  }, []);

  const readItemBytes = useCallback(
    async (target: StudioEffectItem): Promise<Uint8Array> => {
      if (target.arrayBuffer && target.arrayBuffer.byteLength > 0) {
        return new Uint8Array(target.arrayBuffer);
      }
      if (target.file) {
        return new Uint8Array(await target.file.arrayBuffer());
      }
      if (target.url) {
        const fetchUrl = /^https?:\/\//i.test(target.url)
          ? resolveRemoteEffectProxyUrl(target.url)
          : target.url;
        const res = await fetch(fetchUrl);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return new Uint8Array(await res.arrayBuffer());
      }
      throw new Error(isAr ? 'لا يتوفر مصدر بيانات لملف SVGA' : 'No SVGA binary source available');
    },
    [isAr],
  );

  useEffect(() => {
    if (!item || item.format !== 'svga') {
      loadedItemIdRef.current = null;
      initialBytesRef.current = null;
      lastEmittedBytesRef.current = null;
      disposeSvgaMovieUrls(movieRef.current);
      updateMovieState(null);
      setErrorMsg(null);
      setHasEdits(false);
      setEditCount(0);
      setSearchQuery('');
      setKindFilter('all');
      return;
    }

    if (
      loadedItemIdRef.current === item.id &&
      item.arrayBuffer &&
      lastEmittedBytesRef.current &&
      item.arrayBuffer.byteLength === lastEmittedBytesRef.current.byteLength &&
      movieRef.current
    ) {
      return;
    }

    let cancelled = false;
    setLoading(true);
    setErrorMsg(null);
    setHasEdits(false);
    setEditCount(0);
    setSearchQuery('');
    setKindFilter('all');

    void readItemBytes(item)
      .then(async (rawBytes) => {
        if (cancelled) return;
        initialBytesRef.current = rawBytes;
        const parsed = await parseSvgaMovieFromBytes(rawBytes);
        if (cancelled) {
          disposeSvgaMovieUrls(parsed);
          return;
        }
        disposeSvgaMovieUrls(movieRef.current);
        loadedItemIdRef.current = item.id;
        updateMovieState(parsed);
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : isAr
                ? 'تعذر قراءة طبقات ملف SVGA'
                : 'Failed to inspect SVGA parts',
          );
          disposeSvgaMovieUrls(movieRef.current);
          updateMovieState(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [item, item?.id, item?.format, item?.arrayBuffer, isAr, readItemBytes, updateMovieState]);

  const parts = useMemo(() => (movie ? getOrderedSvgaParts(movie) : []), [movie]);

  const isFiltered = Boolean(searchQuery.trim() || kindFilter !== 'all');

  const filteredParts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return parts
      .map((part, originalIdx) => ({part, originalIdx}))
      .filter(({part, originalIdx}) => {
        const hasImageAsset = Boolean(part.asset && part.asset.kind === 'image');
        if (kindFilter === 'image' && !hasImageAsset) return false;
        if (kindFilter === 'vector' && hasImageAsset) return false;
        if (!q) return true;
        const name = (part.imageKey || `vector #${originalIdx + 1}`).toLowerCase();
        const idxLabel = `#${String(originalIdx + 1).padStart(2, '0')}`;
        return (
          name.includes(q) ||
          idxLabel.includes(q) ||
          (part.matteKey && part.matteKey.toLowerCase().includes(q))
        );
      });
  }, [parts, searchQuery, kindFilter]);

  const commitMovieChange = useCallback(
    async (nextMovie: SvgaEditableMovie, actionLabel?: string) => {
      const rebuilt = await buildOrderedSvgaArchive(nextMovie);
      lastEmittedBytesRef.current = rebuilt.bytes;
      updateMovieState(nextMovie);
      setHasEdits(true);
      setEditCount((c) => c + 1);
      onApplyModifiedSvga(rebuilt.bytes, nextMovie.sprites.length);
      if (actionLabel) {
        onNotify('success', actionLabel);
      }
    },
    [onApplyModifiedSvga, onNotify, updateMovieState],
  );

  const handleTriggerReplace = (imageKey: string) => {
    pendingReplaceKeyRef.current = imageKey;
    replaceInputRef.current?.click();
  };

  const handleReplaceFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const imageKey = pendingReplaceKeyRef.current;
    pendingReplaceKeyRef.current = null;
    if (!file || !imageKey || !movie) return;

    setBusyUid(imageKey);
    try {
      const nextMovie = await replaceSvgaPartImage(movie, imageKey, file, fitToOriginalSize);
      await commitMovieChange(
        nextMovie,
        isAr ? `تم استبدال القطعة (${imageKey})` : `Replaced part (${imageKey})`,
      );
    } catch (err) {
      onNotify(
        'error',
        isAr ? 'تعذر استبدال القطعة' : 'Failed to replace part',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setBusyUid(null);
    }
  };

  const handleDeletePart = async (uid: string, imageKey: string) => {
    if (!movie || busyUid) return;
    if (movie.sprites.length <= 1) {
      onNotify(
        'info',
        isAr ? 'لا يمكن حذف آخر قطعة متبقية في الملف' : 'Cannot delete the last remaining sprite',
      );
      return;
    }
    setBusyUid(uid);
    try {
      const nextMovie = deleteSvgaSpritePart(movie, uid);
      await commitMovieChange(
        nextMovie,
        isAr ? `تم حذف القطعة (${imageKey || 'Vector'})` : `Deleted part (${imageKey || 'Vector'})`,
      );
    } catch (err) {
      onNotify(
        'error',
        isAr ? 'تعذر حذف القطعة' : 'Failed to delete part',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setBusyUid(null);
    }
  };

  const handleMovePart = async (uid: string, direction: 'up' | 'down') => {
    if (!movie || busyUid) return;
    setBusyUid(uid);
    try {
      const nextMovie = moveSvgaSpritePart(movie, uid, direction);
      if (nextMovie !== movie) {
        await commitMovieChange(nextMovie);
      }
    } catch (err) {
      onNotify(
        'error',
        isAr ? 'تعذر تغيير ترتيب القطعة' : 'Failed to reorder part',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setBusyUid(null);
    }
  };

  const handleRestoreOriginal = async () => {
    if (!initialBytesRef.current || busyUid) return;
    setBusyUid('__restore__');
    try {
      const parsed = await parseSvgaMovieFromBytes(initialBytesRef.current);
      const rebuilt = await buildOrderedSvgaArchive(parsed);
      lastEmittedBytesRef.current = rebuilt.bytes;
      disposeSvgaMovieUrls(movieRef.current);
      updateMovieState(parsed);
      setHasEdits(false);
      setEditCount(0);
      onApplyModifiedSvga(rebuilt.bytes, parsed.sprites.length);
      onNotify('info', isAr ? 'تمت استعادة ملف SVGA الأصلي' : 'Original SVGA parts restored');
    } catch (err) {
      onNotify(
        'error',
        isAr ? 'تعذر استعادة الأصل' : 'Failed to restore original',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setBusyUid(null);
    }
  };

  const handleExport = async () => {
    if (!movie || !item || exporting) return;
    setExporting(true);
    try {
      const {bytes} = await buildOrderedSvgaArchive(movie);
      const baseName = (item.name || 'effect').replace(/\.[^/.]+$/, '');
      const cleanName = `${baseName}-edited-v2.svga`;
      await onExportModifiedSvga(bytes, cleanName);
    } catch (err) {
      onNotify(
        'error',
        isAr ? 'تعذر تصدير ملف SVGA' : 'Failed to export SVGA',
        err instanceof Error ? err.message : undefined,
      );
    } finally {
      setExporting(false);
    }
  };

  if (!item || item.format !== 'svga') {
    return (
      <div className="p-4 sm:p-5">
        <div className="rounded-xl bg-[#0A101B] border border-white/[0.08] p-6 text-center space-y-2.5">
          <div className="w-11 h-11 mx-auto rounded-xl bg-[#2DD4BF]/12 border border-[#2DD4BF]/30 text-[#2DD4BF] flex items-center justify-center">
            <Layers className="w-5 h-5" />
          </div>
          <p className="text-sm font-bold text-white">
            {isAr ? 'محرر قطع SVGA 2.0' : 'SVGA 2.0 Parts Editor'}
          </p>
          <p className="text-xs text-slate-400 leading-relaxed">
            {isAr
              ? 'اختر صيغة SVGA من الشريط العلوي أو ارفع ملف .svga لاستعراض كل القطع، استبدالها أو حذفها، وإعادة التصدير مرتبة.'
              : 'Select or upload an .svga file to inspect all layers, replace or delete parts, and export cleanly in order.'}
          </p>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="p-4 sm:p-5">
        <div className="rounded-xl bg-[#0A101B] border border-white/[0.08] p-8 flex flex-col items-center justify-center gap-3">
          <Loader2 className="w-6 h-6 animate-spin text-[#2DD4BF]" />
          <p className="text-xs text-slate-300">
            {isAr ? 'جاري استخراج قطع وطبقات SVGA 2.0...' : 'Extracting SVGA 2.0 sprites & assets...'}
          </p>
        </div>
      </div>
    );
  }

  if (errorMsg || !movie) {
    return (
      <div className="p-4 sm:p-5">
        <div className="rounded-xl bg-rose-950/30 border border-rose-500/35 p-5 text-center space-y-2">
          <p className="text-xs font-bold text-rose-200">
            {errorMsg || (isAr ? 'تعذر تحليل ملف SVGA' : 'Failed to parse SVGA')}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col lg:h-full lg:min-h-0">
      <input
        ref={replaceInputRef}
        type="file"
        accept="image/png,image/webp,image/jpeg,.png,.webp,.jpg,.jpeg"
        onChange={handleReplaceFileChange}
        className="hidden"
      />

      {/* Pinned Summary, Export & Search Controls */}
      <div className="shrink-0 p-3.5 sm:p-4 border-b border-white/[0.07] bg-[#070B14] space-y-3">
        {/* Header Row + Unboxed Specs */}
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-bold text-white flex items-center gap-1.5">
              <Layers className="w-4 h-4 text-[#2DD4BF] shrink-0" />
              <span className="truncate">
                {isAr ? 'قطع وطبقات SVGA 2.0' : 'SVGA 2.0 Parts & Layers'}
              </span>
            </h2>
            <p className="font-code text-[11px] text-slate-400 mt-0.5 tabular-nums" dir="ltr">
              v{movie.version || '2.0'} · {Math.round(movie.params.viewBoxWidth)}×
              {Math.round(movie.params.viewBoxHeight)} · {movie.params.fps} FPS · {parts.length}{' '}
              {isAr ? 'قطعة' : 'parts'}
            </p>
          </div>

          {hasEdits && (
            <button
              type="button"
              disabled={Boolean(busyUid)}
              onClick={() => void handleRestoreOriginal()}
              className="min-h-[36px] px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-[11px] font-semibold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#2DD4BF]" />
              <span>{isAr ? 'استعادة الأصل' : 'Reset'}</span>
            </button>
          )}
        </div>

        {/* Fit Option & Embedded Audio Line */}
        <div className="space-y-1.5">
          <label className="flex items-center justify-between gap-2 text-[11px] text-slate-300 cursor-pointer">
            <span className="leading-snug">
              {isAr
                ? 'مطابقة أبعاد القطعة الأصلية عند الاستبدال'
                : 'Fit replacement image to original piece size'}
            </span>
            <input
              type="checkbox"
              checked={fitToOriginalSize}
              onChange={(e) => setFitToOriginalSize(e.target.checked)}
              className="w-4 h-4 accent-[#2DD4BF] cursor-pointer shrink-0"
            />
          </label>

          {movie.audios.length > 0 && (
            <div className="flex items-center gap-1.5 text-[11px] text-[#5EEAD4]">
              <Music className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isAr
                  ? `${movie.audios.length} مقطع صوتي مدمج محفوظ تلقائياً`
                  : `${movie.audios.length} embedded audio track(s) preserved`}
              </span>
            </div>
          )}
        </div>

        {/* Primary Ordered Export CTA */}
        <button
          type="button"
          disabled={exporting || parts.length === 0}
          onClick={() => void handleExport()}
          className="w-full min-h-[42px] px-4 rounded-xl accent-gradient-bg text-[#04120F] text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-[0_6px_20px_rgba(45,212,191,0.25)] disabled:opacity-45 cursor-pointer whitespace-nowrap"
        >
          {exporting ? (
            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
          ) : !isLicensed ? (
            <Lock className="w-4 h-4 shrink-0" />
          ) : (
            <Download className="w-4 h-4 stroke-[2.4] shrink-0" />
          )}
          <span className="truncate">
            {exporting
              ? isAr
                ? 'جاري تجميع وتصدير SVGA 2.0...'
                : 'Building Ordered SVGA 2.0...'
              : isAr
                ? `تصدير SVGA 2.0 مرتّب (${parts.length} قطعة)${editCount > 0 ? ' · معدّل' : ''}`
                : `Export Ordered SVGA 2.0 (${parts.length} parts)`}
          </span>
        </button>

        {hasEdits && (
          <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 flex items-center gap-2 text-[11px] text-emerald-200">
            <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>
              {isAr
                ? 'تم تحديث المعاينة الحية! اضغط التصدير لحفظ الملف المعدّل.'
                : 'Live preview updated! Click Export to save.'}
            </span>
          </div>
        )}

        {/* Search & Filter Bar for Large Layer Stacks */}
        {parts.length > 4 && (
          <div className="flex items-center gap-1.5 pt-0.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={isAr ? 'بحث في القطع...' : 'Filter layers...'}
                className="w-full h-9 ps-8 pe-7 rounded-lg bg-[#0A101B] border border-white/[0.08] focus:border-[#2DD4BF]/50 text-xs text-white placeholder-slate-500 focus:outline-none"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute top-1/2 -translate-y-1/2 end-1.5 w-6 h-6 rounded-md text-slate-400 hover:text-white flex items-center justify-center cursor-pointer"
                  aria-label={isAr ? 'مسح البحث' : 'Clear filter'}
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            <div className="inline-flex items-center rounded-lg bg-[#0A101B] border border-white/[0.08] p-0.5 shrink-0">
              {(
                [
                  ['all', isAr ? 'الكل' : 'All'],
                  ['image', isAr ? 'صور' : 'Img'],
                  ['vector', isAr ? 'متجه' : 'Vec'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setKindFilter(k)}
                  className={`h-8 px-2 rounded-md text-[11px] font-semibold cursor-pointer whitespace-nowrap ${
                    kindFilter === k
                      ? 'bg-[#2DD4BF]/18 text-[#5EEAD4]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Scrollable Layer Stack (Bounded on mobile so page stays ergonomic, fills height on PC) */}
      <div className="lg:flex-1 lg:min-h-0 max-h-[56vh] lg:max-h-none overflow-y-auto p-3 sm:p-4 space-y-2">
        <div className="flex items-center justify-between text-[11px] text-slate-400 px-0.5 pb-1">
          <span>
            {isAr
              ? 'ترتيب الطبقات (من الخلف للأمام)'
              : 'Layer Stack (Back to Front)'}
          </span>
          <span className="font-code tabular-nums">
            {isFiltered ? `${filteredParts.length} / ${parts.length}` : parts.length}
          </span>
        </div>

        {filteredParts.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/[0.1] bg-[#0A101B] p-6 text-center space-y-2">
            <p className="text-xs text-slate-400">
              {isAr ? 'لا توجد قطع مطابقة للبحث الحالي' : 'No layers match your filter'}
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setKindFilter('all');
              }}
              className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-semibold text-[#5EEAD4] cursor-pointer"
            >
              {isAr ? 'عرض كل القطع' : 'Show all layers'}
            </button>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#0A101B] overflow-hidden">
            {filteredParts.map(({part, originalIdx}) => {
              const isBusy = busyUid === part.uid || (part.imageKey && busyUid === part.imageKey);
              const hasImageAsset = Boolean(
                part.asset && part.asset.kind === 'image' && part.asset.previewUrl,
              );

              return (
                <div
                  key={part.uid}
                  className="p-2.5 sm:p-3 hover:bg-white/[0.025] transition-colors flex flex-col gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {/* Layer Index */}
                    <span className="font-code text-[11px] font-bold text-slate-500 w-7 text-center shrink-0 tabular-nums">
                      #{String(originalIdx + 1).padStart(2, '0')}
                    </span>

                    {/* Checkerboard Part Thumbnail */}
                    <div
                      className="w-11 h-11 sm:w-12 sm:h-12 rounded-lg border border-white/[0.12] shrink-0 overflow-hidden flex items-center justify-center"
                      style={{
                        backgroundColor: '#0A101B',
                        backgroundImage:
                          'linear-gradient(45deg, #162235 25%, transparent 25%), linear-gradient(-45deg, #162235 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #162235 75%), linear-gradient(-45deg, transparent 75%, #162235 75%)',
                        backgroundSize: '10px 10px',
                        backgroundPosition: '0 0, 0 5px, 5px -5px, -5px 0',
                      }}
                    >
                      {hasImageAsset ? (
                        <img
                          src={part.asset!.previewUrl}
                          alt={part.imageKey}
                          loading="lazy"
                          className="w-full h-full object-contain select-none"
                        />
                      ) : (
                        <span className="font-code text-[10px] font-bold text-[#5EEAD4]">
                          {part.hasVectorShapes ? 'VEC' : 'LYR'}
                        </span>
                      )}
                    </div>

                    {/* Key & Unboxed Technical Metadata */}
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="font-code text-xs font-bold text-white truncate" dir="ltr">
                        {part.imageKey ||
                          (isAr ? `طبقة متجهات #${originalIdx + 1}` : `Vector #${originalIdx + 1}`)}
                      </p>
                      <p
                        className="font-code text-[11px] text-slate-400 truncate tabular-nums"
                        dir="ltr"
                      >
                        {[
                          part.asset?.width && part.asset?.height
                            ? `${part.asset.width}×${part.asset.height}`
                            : null,
                          part.asset?.bytes
                            ? formatBytesCompact(part.asset.bytes.byteLength)
                            : null,
                          `${part.visibleFrameCount}/${part.frameCount}f`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      {part.matteKey && (
                        <p className="font-code text-[10px] text-amber-300/90 truncate" dir="ltr">
                          Mask: {part.matteKey}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Ergonomic Action Row */}
                  <div className="flex items-center justify-between gap-1.5 ps-9 sm:ps-9">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={originalIdx === 0 || Boolean(busyUid) || isFiltered}
                        onClick={() => void handleMovePart(part.uid, 'up')}
                        className="min-w-[38px] min-h-[38px] sm:min-w-[34px] sm:min-h-[34px] rounded-lg bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 hover:text-white flex items-center justify-center disabled:opacity-30 cursor-pointer"
                        title={
                          isFiltered
                            ? isAr
                              ? 'امسح البحث لإعادة الترتيب'
                              : 'Clear filter to reorder'
                            : isAr
                              ? 'نقل للخلف'
                              : 'Move up'
                        }
                        aria-label={isAr ? 'نقل لأعلى' : 'Move up'}
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={originalIdx === parts.length - 1 || Boolean(busyUid) || isFiltered}
                        onClick={() => void handleMovePart(part.uid, 'down')}
                        className="min-w-[38px] min-h-[38px] sm:min-w-[34px] sm:min-h-[34px] rounded-lg bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] text-slate-300 hover:text-white flex items-center justify-center disabled:opacity-30 cursor-pointer"
                        title={
                          isFiltered
                            ? isAr
                              ? 'امسح البحث لإعادة الترتيب'
                              : 'Clear filter to reorder'
                            : isAr
                              ? 'نقل للأمام'
                              : 'Move down'
                        }
                        aria-label={isAr ? 'نقل لأسفل' : 'Move down'}
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {part.imageKey && (
                        <button
                          type="button"
                          disabled={Boolean(busyUid)}
                          onClick={() => handleTriggerReplace(part.imageKey)}
                          className="min-h-[38px] sm:min-h-[34px] px-3 rounded-lg bg-[#2DD4BF]/12 hover:bg-[#2DD4BF]/22 border border-[#2DD4BF]/35 text-[11px] font-bold text-[#5EEAD4] inline-flex items-center gap-1.5 disabled:opacity-45 cursor-pointer whitespace-nowrap"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <ImagePlus className="w-3.5 h-3.5" />
                          )}
                          <span>{isAr ? 'استبدال' : 'Replace'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={Boolean(busyUid) || parts.length <= 1}
                        onClick={() => void handleDeletePart(part.uid, part.imageKey)}
                        className="min-w-[38px] min-h-[38px] sm:min-h-[34px] px-2.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/22 border border-rose-500/25 text-[11px] font-semibold text-rose-300 inline-flex items-center justify-center gap-1 disabled:opacity-30 cursor-pointer whitespace-nowrap"
                        title={isAr ? 'حذف هذه القطعة' : 'Delete part'}
                        aria-label={isAr ? 'حذف القطعة' : 'Delete part'}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">{isAr ? 'حذف' : 'Delete'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
