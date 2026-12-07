import {
  Check,
  Code2,
  Copy,
  Loader2,
  Pause,
  Pencil,
  Play,
  Repeat,
  RotateCcw,
  Trash2,
  Unlink,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {useEffect, useRef, useState} from 'react';
import type {Gift} from '../types/gift';
import {copyToClipboard, formatBytes, formatDateArabic, formatDuration} from '../utils/media';

interface GiftPreviewModalProps {
  gift: Gift | null;
  categoryName: string;
  isMerging: boolean;
  onClose: () => void;
  onMerge: (gift: Gift) => void;
  onUnmerge: (gift: Gift) => void;
  onEdit: (gift: Gift) => void;
  onDelete: (gift: Gift) => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

type StageBg = 'black' | 'navy' | 'checker';

export function GiftPreviewModal({
  gift,
  categoryName,
  isMerging,
  onClose,
  onMerge,
  onUnmerge,
  onEdit,
  onDelete,
  onNotify,
}: GiftPreviewModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isLoop, setIsLoop] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [stageBg, setStageBg] = useState<StageBg>('black');
  const [copiedId, setCopiedId] = useState(false);
  const [copiedJson, setCopiedJson] = useState(false);

  useEffect(() => {
    if (!gift) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === ' ' && document.activeElement?.tagName !== 'BUTTON') {
        e.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [gift, onClose]);

  useEffect(() => {
    if (!gift || !videoRef.current) return;
    const video = videoRef.current;
    video.currentTime = 0;
    setCurrentTime(0);
    setDuration(gift.duration || 0);

    // Autoplay cleanly; if browser blocks unmuted autoplay, retry muted so playback always starts smoothly
    const attemptPlay = async () => {
      try {
        await video.play();
        setIsPlaying(true);
      } catch {
        video.muted = true;
        setIsMuted(true);
        try {
          await video.play();
          setIsPlaying(true);
        } catch {
          setIsPlaying(false);
        }
      }
    };
    attemptPlay();
  }, [gift?.id]);

  if (!gift) return null;

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      video.pause();
      setIsPlaying(false);
    }
  };

  const handleRestart = () => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = 0;
    video.play().then(() => setIsPlaying(true)).catch(() => {});
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    const val = Number(e.target.value);
    setCurrentTime(val);
    if (video) {
      video.currentTime = val;
    }
  };

  const jsonPreview = JSON.stringify(
    {
      id: gift.id,
      name: gift.name,
      format: gift.format,
      file: gift.mergedFilePath ?? `/gifts/${gift.id}.mp4`,
    },
    null,
    2,
  );

  const handleCopyId = async () => {
    const ok = await copyToClipboard(gift.id);
    if (ok) {
      setCopiedId(true);
      onNotify('info', `تم نسخ المعرّف ${gift.id}`);
      window.setTimeout(() => setCopiedId(false), 1500);
    }
  };

  const handleCopyJson = async () => {
    const ok = await copyToClipboard(jsonPreview);
    if (ok) {
      setCopiedJson(true);
      onNotify('info', 'تم نسخ كود JSON للهدية');
      window.setTimeout(() => setCopiedJson(false), 1500);
    }
  };

  const stageBgClass =
    stageBg === 'checker'
      ? 'preview-checkerboard'
      : stageBg === 'navy'
        ? 'bg-[#0B172A]'
        : 'bg-[#05070B]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="preview-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl max-h-[92vh] rounded-2xl bg-[#0D1320] border border-white/[0.1] shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Modal Header */}
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4">
          <div className="min-w-0 flex items-center gap-3">
            <h2
              id="preview-modal-title"
              className="text-base sm:text-lg font-bold text-[#F4F1EA] truncate"
            >
              {gift.name}
            </h2>
            <span className="font-code text-xs text-[#D4AF37] shrink-0" dir="ltr">
              {gift.id}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors shrink-0"
            aria-label="إغلاق المعاينة"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body: Stage + Info */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-12">
          {/* Left / Main Video Stage */}
          <div className="lg:col-span-7 flex flex-col border-b lg:border-b-0 lg:border-l border-white/[0.08]">
            <div
              className={`relative flex-1 min-h-[300px] sm:min-h-[420px] flex items-center justify-center p-4 ${stageBgClass}`}
            >
              <video
                ref={videoRef}
                src={gift.videoUrl}
                loop={isLoop}
                muted={isMuted}
                playsInline
                autoPlay
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onLoadedMetadata={(e) => {
                  if (Number.isFinite(e.currentTarget.duration)) {
                    setDuration(e.currentTarget.duration);
                  }
                }}
                onClick={togglePlay}
                className="max-h-[460px] w-full object-contain cursor-pointer rounded-lg"
              />
            </div>

            {/* Playback Controls Bar */}
            <div className="px-5 py-4 bg-[#0A0F1A] border-t border-white/[0.07] space-y-3">
              {/* Scrub Bar */}
              <div className="flex items-center gap-3" dir="ltr">
                <span className="font-code text-xs text-slate-400 w-11 text-right">
                  {formatDuration(currentTime)}
                </span>
                <input
                  type="range"
                  min={0}
                  max={duration || 1}
                  step={0.05}
                  value={Math.min(currentTime, duration || 1)}
                  onChange={handleSeek}
                  className="flex-1 accent-[#D4AF37] h-1.5 bg-white/10 rounded-lg cursor-pointer"
                  aria-label="شريط تقدم الفيديو"
                />
                <span className="font-code text-xs text-slate-400 w-11">
                  {formatDuration(duration)}
                </span>
              </div>

              {/* Control Buttons */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={togglePlay}
                    className="h-9 px-3.5 rounded-lg bg-[#D4AF37] text-[#080A0F] hover:bg-[#E5C453] font-semibold text-xs inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                  >
                    {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                    <span>{isPlaying ? 'إيقاف مؤقت' : 'تشغيل'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleRestart}
                    className="h-9 px-3 rounded-lg bg-white/[0.05] text-slate-200 hover:bg-white/[0.1] text-xs inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                    title="إعادة التشغيل"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>إعادة</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsLoop((prev) => !prev)}
                    className={`h-9 px-3 rounded-lg text-xs inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      isLoop
                        ? 'bg-[#D4AF37]/18 text-[#F3D98B] border border-[#D4AF37]/35'
                        : 'bg-white/[0.05] text-slate-400 hover:text-white'
                    }`}
                    title="تكرار الفيديو"
                  >
                    <Repeat className="w-3.5 h-3.5" />
                    <span>تكرار</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setIsMuted((prev) => !prev);
                      if (videoRef.current) videoRef.current.muted = !isMuted;
                    }}
                    className="h-9 w-9 rounded-lg bg-white/[0.05] text-slate-300 hover:text-white hover:bg-white/[0.1] inline-flex items-center justify-center transition-colors"
                    title={isMuted ? 'تشغيل الصوت' : 'كتم الصوت'}
                    aria-label={isMuted ? 'تشغيل الصوت' : 'كتم الصوت'}
                  >
                    {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                </div>

                {/* Backdrop Selector */}
                <div className="flex items-center gap-1 p-1 rounded-lg bg-[#080A0F] border border-white/[0.07] text-[11px]">
                  <button
                    type="button"
                    onClick={() => setStageBg('black')}
                    className={`px-2.5 py-1 rounded-md transition-colors ${
                      stageBg === 'black' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    أسود
                  </button>
                  <button
                    type="button"
                    onClick={() => setStageBg('navy')}
                    className={`px-2.5 py-1 rounded-md transition-colors ${
                      stageBg === 'navy' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    أزرق داكن
                  </button>
                  <button
                    type="button"
                    onClick={() => setStageBg('checker')}
                    className={`px-2.5 py-1 rounded-md transition-colors ${
                      stageBg === 'checker' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    شبكي
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Right Technical Details Panel */}
          <div className="lg:col-span-5 p-6 flex flex-col gap-5 bg-[#0D1320]">
            {/* ID Box */}
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-white/[0.07]">
              <div>
                <p className="text-xs text-slate-400">المعرّف التلقائي (ID)</p>
                <p className="font-code text-lg font-semibold text-[#D4AF37] mt-0.5" dir="ltr">
                  {gift.id}
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopyId}
                className="h-9 px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                {copiedId ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedId ? 'تم النسخ' : 'نسخ ID'}</span>
              </button>
            </div>

            {/* Technical Specs Grid */}
            <dl className="grid grid-cols-2 gap-y-3.5 gap-x-4 text-sm">
              <div>
                <dt className="text-xs text-slate-500">التصنيف</dt>
                <dd className="text-slate-100 font-medium mt-0.5">{categoryName}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">صيغة الملف</dt>
                <dd className="font-code text-slate-100 uppercase mt-0.5">{gift.format}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">حجم الملف</dt>
                <dd className="font-code text-slate-100 mt-0.5">{formatBytes(gift.size)}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">مدة الحركة</dt>
                <dd className="font-code text-slate-100 mt-0.5">{formatDuration(gift.duration)}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">الأبعاد</dt>
                <dd className="font-code text-slate-100 mt-0.5" dir="ltr">
                  {gift.width && gift.height ? `${gift.width} × ${gift.height}` : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">تاريخ الإضافة</dt>
                <dd className="text-slate-100 mt-0.5">{formatDateArabic(gift.createdAt)}</dd>
              </div>
            </dl>

            {/* Code Integration Section */}
            <div className="pt-4 border-t border-white/[0.07] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-300">بيانات الدمج في الكود</span>
                <span
                  className={`text-xs font-medium inline-flex items-center gap-1 ${
                    gift.merged ? 'text-emerald-400' : 'text-slate-400'
                  }`}
                >
                  {gift.merged ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>مدمجة فعلياً في المشروع</span>
                    </>
                  ) : (
                    <span>غير مدمجة بعد</span>
                  )}
                </span>
              </div>

              <div className="relative rounded-lg bg-[#080A0F] border border-white/[0.08] p-3.5">
                <pre
                  className="font-code text-[11px] leading-relaxed text-slate-300 overflow-x-auto"
                  dir="ltr"
                >
                  {jsonPreview}
                </pre>
                <button
                  type="button"
                  onClick={handleCopyJson}
                  className="absolute top-2.5 left-2.5 p-1.5 rounded-md bg-white/[0.06] text-slate-300 hover:text-[#D4AF37] transition-colors"
                  title="نسخ JSON"
                >
                  {copiedJson ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              {gift.merged && gift.mergedFilePath && (
                <p className="text-xs text-slate-400">
                  مسار الملف المنسوخ:{' '}
                  <span className="font-code text-emerald-300" dir="ltr">
                    {gift.mergedFilePath}
                  </span>
                </p>
              )}
            </div>

            {/* Action Buttons */}
            <div className="mt-auto pt-4 border-t border-white/[0.07] space-y-2.5">
              {!gift.merged ? (
                <button
                  type="button"
                  disabled={isMerging}
                  onClick={() => onMerge(gift)}
                  className="w-full h-11 rounded-lg bg-[#D4AF37] hover:bg-[#E5C453] text-[#080A0F] font-brand font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
                >
                  {isMerging ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>جاري الدمج في المشروع...</span>
                    </>
                  ) : (
                    <>
                      <Code2 className="w-4 h-4" />
                      <span>MERGE TO CODE</span>
                    </>
                  )}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isMerging}
                  onClick={() => onUnmerge(gift)}
                  className="w-full h-10 rounded-lg bg-white/[0.05] hover:bg-rose-500/15 text-slate-200 hover:text-rose-300 border border-white/[0.08] text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <Unlink className="w-4 h-4" />
                  <span>فك الدمج من ملفات المشروع</span>
                </button>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => onEdit(gift)}
                  className="h-9 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>تعديل البيانات</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDelete(gift)}
                  className="h-9 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>حذف الهدية</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
