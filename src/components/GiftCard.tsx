import {
  Check,
  Code2,
  Copy,
  Eye,
  Film,
  Loader2,
  Pencil,
  Play,
  Trash2,
} from 'lucide-react';
import {useState} from 'react';
import type {Gift} from '../types/gift';
import {copyToClipboard, formatBytes, formatDuration} from '../utils/media';

interface GiftCardProps {
  gift: Gift;
  categoryName: string;
  isMerging: boolean;
  onPreview: (gift: Gift) => void;
  onEdit: (gift: Gift) => void;
  onDelete: (gift: Gift) => void;
  onMerge: (gift: Gift) => void;
  onCopiedId: (id: string) => void;
}

export function GiftCard({
  gift,
  categoryName,
  isMerging,
  onPreview,
  onEdit,
  onDelete,
  onMerge,
  onCopiedId,
}: GiftCardProps) {
  const [isHovered, setIsHovered] = useState(false);
  const [copied, setCopied] = useState(false);
  const [thumbFailed, setThumbFailed] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    const ok = await copyToClipboard(gift.id);
    if (ok) {
      setCopied(true);
      onCopiedId(gift.id);
      window.setTimeout(() => setCopied(false), 1600);
    }
  };

  return (
    <article
      className="group flex flex-col rounded-xl bg-[#0E1522] border border-white/[0.08] hover:border-[#D4AF37]/45 transition-colors duration-200 overflow-hidden"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {/* Visual Preview Area — Thumbnail by default, lazy single-card video only on hover */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => onPreview(gift)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onPreview(gift);
          }
        }}
        className="relative aspect-[4/3] w-full bg-[#070A10] overflow-hidden cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#D4AF37]"
        aria-label={`معاينة الهدية ${gift.name}`}
      >
        {gift.thumbnailUrl && !thumbFailed ? (
          <img
            src={gift.thumbnailUrl}
            alt={gift.name}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setThumbFailed(true)}
            className={`w-full h-full object-contain transition-opacity duration-200 ${
              isHovered ? 'opacity-0' : 'opacity-100'
            }`}
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-[#0F1829] via-[#0A0F1A] to-[#080A0F] text-slate-500">
            <Film className="w-9 h-9 text-[#D4AF37]/50 mb-2" />
            <span className="font-code text-[11px] text-slate-400">{gift.id}</span>
          </div>
        )}

        {/* Lazy Hover Video Preview — only mounted while cursor is over this single card */}
        {isHovered && (
          <video
            src={gift.videoUrl}
            autoPlay
            muted
            loop
            playsInline
            preload="metadata"
            className="absolute inset-0 w-full h-full object-contain bg-[#070A10]"
          />
        )}

        {/* Measured Bottom Scrim */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-black/85 via-black/40 to-transparent" />

        {/* Play Affordance on Hover */}
        <div
          className={`pointer-events-none absolute inset-0 flex items-center justify-center transition-opacity duration-200 ${
            isHovered ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <span className="w-11 h-11 rounded-full bg-black/65 border border-[#D4AF37]/60 text-[#F4D986] flex items-center justify-center backdrop-blur-xs">
            <Play className="w-4 h-4 fill-current mr-0.5" />
          </span>
        </div>

        {/* Clean Unboxed Media Footer Overlay */}
        <div className="pointer-events-none absolute inset-x-3 bottom-2.5 flex items-center justify-between text-[11px] font-code text-slate-200">
          <span className="uppercase tracking-wider text-[#E5C453]">{gift.format}</span>
          <span className="tabular-nums">{formatDuration(gift.duration)}</span>
        </div>
      </div>

      {/* Card Content */}
      <div className="p-4 flex flex-col flex-1 gap-3">
        <div className="space-y-1.5 min-w-0">
          <div className="flex items-start justify-between gap-2">
            <h3
              className="text-sm font-bold text-[#F4F1EA] truncate leading-snug"
              title={gift.name}
            >
              {gift.name}
            </h3>
            {gift.merged && (
              <span
                className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400 shrink-0 whitespace-nowrap"
                title={`مدمجة في ${gift.mergedFilePath}`}
              >
                <Check className="w-3.5 h-3.5" />
                <span>مدمجة</span>
              </span>
            )}
          </div>

          {/* Unboxed ID + Category Metadata */}
          <div className="flex items-center gap-2 text-xs text-slate-400 min-w-0">
            <span className="font-code text-[#D4AF37] font-medium shrink-0" dir="ltr">
              {gift.id}
            </span>
            <span aria-hidden="true" className="text-slate-600">
              ·
            </span>
            <span className="truncate">{categoryName}</span>
          </div>

          {/* Unboxed Technical Specs */}
          <div className="flex items-center gap-2 text-xs text-slate-400 font-code tabular-nums">
            <span className="uppercase">{gift.format}</span>
            <span aria-hidden="true" className="text-slate-600">
              ·
            </span>
            <span>{formatBytes(gift.size)}</span>
            <span aria-hidden="true" className="text-slate-600">
              ·
            </span>
            <span>{formatDuration(gift.duration)}</span>
          </div>
        </div>

        {/* Primary Merge CTA + Compact Action Row */}
        <div className="mt-auto pt-3 border-t border-white/[0.06] space-y-2.5">
          <button
            type="button"
            disabled={isMerging || gift.merged}
            onClick={() => onMerge(gift)}
            className={`w-full h-9 px-3 rounded-lg font-brand text-xs font-bold tracking-wide inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
              gift.merged
                ? 'bg-emerald-500/12 text-emerald-300 border border-emerald-500/25 cursor-default'
                : 'bg-[#D4AF37] text-[#080A0F] hover:bg-[#E5C453] disabled:opacity-60 cursor-pointer'
            }`}
          >
            {isMerging ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>جاري الدمج...</span>
              </>
            ) : gift.merged ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>MERGED IN CODE</span>
              </>
            ) : (
              <>
                <Code2 className="w-3.5 h-3.5" />
                <span>MERGE TO CODE</span>
              </>
            )}
          </button>

          {/* Compact Action Strip */}
          <div className="grid grid-cols-4 gap-1">
            <button
              type="button"
              onClick={() => onPreview(gift)}
              className="h-8 rounded-md flex items-center justify-center gap-1 text-[11px] text-slate-300 hover:text-white hover:bg-white/[0.06] transition-colors"
              title="معاينة"
            >
              <Eye className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">معاينة</span>
            </button>
            <button
              type="button"
              onClick={handleCopy}
              className="h-8 rounded-md flex items-center justify-center gap-1 text-[11px] text-slate-300 hover:text-[#D4AF37] hover:bg-white/[0.06] transition-colors"
              title="نسخ ID"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">{copied ? 'نُسخ' : 'نسخ ID'}</span>
            </button>
            <button
              type="button"
              onClick={() => onEdit(gift)}
              className="h-8 rounded-md flex items-center justify-center gap-1 text-[11px] text-slate-300 hover:text-white hover:bg-white/[0.06] transition-colors"
              title="تعديل"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">تعديل</span>
            </button>
            <button
              type="button"
              onClick={() => onDelete(gift)}
              className="h-8 rounded-md flex items-center justify-center gap-1 text-[11px] text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
              title="حذف"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">حذف</span>
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
