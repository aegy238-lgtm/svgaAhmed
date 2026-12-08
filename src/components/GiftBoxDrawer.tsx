import {
  Check,
  Code2,
  Copy,
  Download,
  Film,
  Gift as GiftIcon,
  Loader2,
  MessageCircle,
  Trash2,
  X,
} from 'lucide-react';
import {useEffect, useState} from 'react';
import {useGiftThumbnail} from '../hooks/useGiftThumbnail';
import type {AppLanguage, Gift} from '../types/gift';
import {
  downloadGiftMp4,
  getGiftBackendDownloadUrl,
  isDownloadProxyKnownAvailable,
  probeBackendDownloadSupport,
} from '../utils/download';
import {copyToClipboard} from '../utils/media';

const WHATSAPP_PHONE = '201027633072';

function GiftDrawerThumb({gift}: {gift: Gift}) {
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

interface GiftBoxDrawerProps {
  isOpen: boolean;
  lang: AppLanguage;
  selectedGifts: Gift[];
  canShowDashboard: boolean;
  isMergingSelected: boolean;
  onClose: () => void;
  onRemoveGift: (id: string) => void;
  onClearAll: () => void;
  onOpenPreview: (gift: Gift) => void;
  onMergeSelected: (ids: string[]) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export function GiftBoxDrawer({
  isOpen,
  lang,
  selectedGifts,
  canShowDashboard,
  isMergingSelected,
  onClose,
  onRemoveGift,
  onClearAll,
  onOpenPreview,
  onMergeSelected,
  onNotify,
}: GiftBoxDrawerProps) {
  const isAr = lang === 'ar';
  const [copied, setCopied] = useState(false);
  const [proxyReady, setProxyReady] = useState<boolean>(() => isDownloadProxyKnownAvailable());
  const [isDownloadingBox, setIsDownloadingBox] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    probeBackendDownloadSupport(selectedGifts[0]?.id).then(setProxyReady);
  }, [isOpen, selectedGifts]);

  if (!isOpen) return null;

  const handleDownloadAllVideos = async () => {
    if (selectedGifts.length === 0 || isDownloadingBox) return;
    setIsDownloadingBox(true);
    let okCount = 0;
    try {
      for (let i = 0; i < selectedGifts.length; i += 1) {
        try {
          await downloadGiftMp4(selectedGifts[i], {isSecondaryBatchItem: i > 0});
          okCount += 1;
        } catch {
          // continue batch
        }
        if (i < selectedGifts.length - 1) {
          await new Promise((r) => window.setTimeout(r, 700));
        }
      }
      if (okCount > 0) {
        onNotify(
          'success',
          isAr
            ? `بدأ تنزيل ${okCount} فيديو على جهازك`
            : `Started downloading ${okCount} MP4 video(s)`,
        );
      } else {
        onNotify('error', isAr ? 'تعذر تنزيل الفيديوهات' : 'Failed to download videos');
      }
    } finally {
      setIsDownloadingBox(false);
    }
  };

  const buildWhatsappMessage = () => {
    const header = isAr
      ? 'مرحباً، هذه قائمة الهدايا المختارة:'
      : 'Hello, here are my selected gifts:';
    const itemsList = selectedGifts
      .map((g, index) => `${index + 1}. ${g.id} — ${g.name}`)
      .join('\n');
    const footer = isAr
      ? `الإجمالي: ${selectedGifts.length} هدية`
      : `Total: ${selectedGifts.length} gift(s)`;
    return `${header}\n\n${itemsList}\n\n${footer}`;
  };

  const whatsappHref = `https://wa.me/${WHATSAPP_PHONE}?text=${encodeURIComponent(
    buildWhatsappMessage(),
  )}`;

  const handleCopyAllCodes = async () => {
    if (selectedGifts.length === 0) return;
    const text = selectedGifts.map((g) => `${g.id} — ${g.name}`).join('\n');
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopied(true);
      onNotify(
        'success',
        isAr
          ? `تم نسخ أكواد ${selectedGifts.length} هدية من صندوق الهدايا`
          : `Copied ${selectedGifts.length} gift codes`,
      );
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownloadJson = () => {
    if (selectedGifts.length === 0) return;
    const payload = selectedGifts.map((g) => ({
      id: g.id,
      name: g.name,
      format: g.format,
      duration: g.duration,
      size: g.size,
    }));
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gift-box-selection-${selectedGifts.length}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify(
      'info',
      isAr ? 'تم تحميل قائمة صندوق الهدايا (JSON)' : 'Downloaded Gift Box JSON',
    );
  };

  const unmergedSelectedIds = selectedGifts.filter((g) => !g.merged).map((g) => g.id);

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gift-box-title"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/75 backdrop-blur-xs"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Slide-Over Panel */}
      <aside className="relative z-10 w-full max-w-[92vw] sm:max-w-[390px] h-full bg-[#090E19] border-s border-white/[0.1] shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-6 py-5 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <GiftIcon className="w-5 h-5 text-[#2DD4BF]" />
            <h2 id="gift-box-title" className="font-brand text-lg font-bold text-white">
              {isAr ? 'صندوق الهدايا' : 'Gift Box'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] flex items-center justify-center transition-colors cursor-pointer"
            aria-label={isAr ? 'إغلاق صندوق الهدايا' : 'Close gift box'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Selected Gift Rows */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-2.5">
          {selectedGifts.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center py-12 px-4">
              <div className="w-14 h-14 rounded-2xl bg-[#2DD4BF]/10 border border-[#2DD4BF]/25 text-[#2DD4BF] flex items-center justify-center mb-4">
                <GiftIcon className="w-7 h-7" />
              </div>
              <p className="text-sm font-semibold text-slate-200">
                {isAr ? 'صندوق الهدايا فارغ حالياً' : 'Your Gift Box is empty'}
              </p>
              <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                {isAr
                  ? 'اضغط على زر "إضافة للصندوق" أسفل أي هدية لتجميعها هنا ونسخ أكوادها أو تصديرها دفعة واحدة.'
                  : 'Click "Add to Box" on any gift card to collect and export them together.'}
              </p>
            </div>
          ) : (
            selectedGifts.map((gift) => (
              <div
                key={gift.id}
                className="flex items-center gap-3 p-2.5 rounded-xl bg-[#0F1626] border border-white/[0.07] hover:border-[#2DD4BF]/35 transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onOpenPreview(gift)}
                  className="w-12 h-14 rounded-lg bg-[#05080F] overflow-hidden shrink-0 border border-white/[0.08] flex items-center justify-center cursor-pointer"
                  title={isAr ? 'معاينة' : 'Preview'}
                >
                  <GiftDrawerThumb gift={gift} />
                </button>

                <div className="flex-1 min-w-0">
                  <p className="font-code text-xs font-bold text-white truncate" dir="ltr">
                    {gift.id}
                  </p>
                  <p className="text-xs text-slate-400 truncate mt-0.5">{gift.name}</p>
                </div>

                {proxyReady ? (
                  <a
                    href={getGiftBackendDownloadUrl(gift.id)}
                    download={`${gift.id}.mp4`}
                    onClick={() =>
                      onNotify('success', isAr ? `بدأ تنزيل ${gift.id}.mp4` : `Downloading ${gift.id}.mp4`)
                    }
                    className="w-8 h-8 rounded-lg text-[#2DD4BF] hover:bg-[#2DD4BF]/15 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                    aria-label={isAr ? `تنزيل ${gift.id}` : `Download ${gift.id}`}
                    title={isAr ? `تنزيل ${gift.id}.mp4` : `Download ${gift.id}.mp4`}
                  >
                    <Download className="w-4 h-4" />
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => downloadGiftMp4(gift)}
                    className="w-8 h-8 rounded-lg text-[#2DD4BF] hover:bg-[#2DD4BF]/15 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                    aria-label={isAr ? `تنزيل ${gift.id}` : `Download ${gift.id}`}
                    title={isAr ? `تنزيل ${gift.id}.mp4` : `Download ${gift.id}.mp4`}
                  >
                    <Download className="w-4 h-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onRemoveGift(gift.id)}
                  className="w-8 h-8 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                  aria-label={isAr ? `إزالة ${gift.id}` : `Remove ${gift.id}`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            ))
          )}
        </div>

        {/* Sticky Footer matching 00:08–00:11 */}
        <div className="p-5 bg-[#070B14] border-t border-white/[0.08] space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-400">
              {isAr ? 'عدد الهدايا:' : 'Items:'}{' '}
              <strong className="font-code text-white text-sm tabular-nums">
                {selectedGifts.length}
              </strong>
            </span>
            {selectedGifts.length > 0 && (
              <button
                type="button"
                onClick={onClearAll}
                className="text-xs text-slate-400 hover:text-rose-400 inline-flex items-center gap-1 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isAr ? 'تفريغ الصندوق' : 'Clear'}</span>
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={selectedGifts.length === 0}
            onClick={handleCopyAllCodes}
            className="w-full h-11 rounded-xl accent-gradient-bg text-[#04120F] font-bold text-sm inline-flex items-center justify-center gap-2 transition-all disabled:opacity-40 cursor-pointer"
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            <span>
              {copied
                ? isAr
                  ? 'تم نسخ الأكواد ✓'
                  : 'Copied codes ✓'
                : isAr
                  ? 'نسخ جميع أكواد الصندوق'
                  : 'Copy all gift codes'}
            </span>
          </button>

          <a
            href={selectedGifts.length > 0 ? whatsappHref : undefined}
            target="_blank"
            rel="noopener noreferrer"
            aria-disabled={selectedGifts.length === 0}
            onClick={(e) => {
              if (selectedGifts.length === 0) e.preventDefault();
            }}
            className={`w-full h-11 rounded-xl font-bold text-sm inline-flex items-center justify-center gap-2 transition-all ${
              selectedGifts.length === 0
                ? 'bg-[#25D366]/20 text-white/40 pointer-events-none'
                : 'bg-[#25D366] hover:bg-[#20BD5A] text-white shadow-[0_8px_24px_rgba(37,211,102,0.28)] cursor-pointer'
            }`}
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            <span>{isAr ? 'إرسال عبر واتساب' : 'Send via WhatsApp'}</span>
          </a>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={selectedGifts.length === 0 || isDownloadingBox}
              onClick={handleDownloadAllVideos}
              className="flex-1 h-9 rounded-lg bg-[#2DD4BF]/14 hover:bg-[#2DD4BF]/22 border border-[#2DD4BF]/40 text-xs font-bold text-[#5EEAD4] inline-flex items-center justify-center gap-1.5 disabled:opacity-40 transition-colors cursor-pointer"
            >
              {isDownloadingBox ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>{isAr ? 'تنزيل الفيديوهات' : 'Download MP4s'}</span>
            </button>

            <button
              type="button"
              disabled={selectedGifts.length === 0}
              onClick={handleDownloadJson}
              className="h-9 px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-slate-200 inline-flex items-center justify-center gap-1.5 disabled:opacity-40 transition-colors cursor-pointer"
            >
              <span>JSON</span>
            </button>

            {canShowDashboard && unmergedSelectedIds.length > 0 && (
              <button
                type="button"
                disabled={isMergingSelected}
                onClick={() => onMergeSelected(unmergedSelectedIds)}
                className="flex-1 h-9 rounded-lg bg-[#10262A] hover:bg-[#143439] border border-[#2DD4BF]/35 text-xs font-semibold text-[#5EEAD4] inline-flex items-center justify-center gap-1.5 disabled:opacity-50 transition-colors cursor-pointer"
              >
                {isMergingSelected ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Code2 className="w-3.5 h-3.5" />
                )}
                <span>
                  {isAr
                    ? `دمج (${unmergedSelectedIds.length})`
                    : `Merge (${unmergedSelectedIds.length})`}
                </span>
              </button>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
