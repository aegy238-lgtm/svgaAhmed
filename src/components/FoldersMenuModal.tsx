import {
  ArrowRight,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Folder,
  FolderOpen,
  Plus,
  X,
} from 'lucide-react';
import {useEffect, useState} from 'react';
import type {AppLanguage, ResourceFolderLink} from '../types/gift';
import {copyToClipboard} from '../utils/media';
import {preconnectUrlOrigin, warmVideoUrl} from '../utils/videoSpeedManager';

interface FoldersMenuModalProps {
  isOpen: boolean;
  lang: AppLanguage;
  folders: ResourceFolderLink[];
  canShowDashboard: boolean;
  onClose: () => void;
  onOpenDashboardFolders?: () => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

function getHostnameLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'link';
  }
}

function isVideoUrl(url?: string): boolean {
  return Boolean(url && /\.(mp4|webm|mov)(\?|$)/i.test(url));
}

function isImageUrl(url?: string): boolean {
  return Boolean(url && /\.(jpg|jpeg|png|webp|gif|svg)(\?|$)/i.test(url));
}

function isDirectDownloadFile(url: string): boolean {
  return /\.(zip|rar|7z|tar|gz|mp4|svga|apk|pdf|json)(\?|$)/i.test(url);
}

function isSameOriginUrl(url: string): boolean {
  if (!/^https?:\/\//i.test(url)) return true;
  if (typeof window === 'undefined') return false;
  try {
    return new URL(url).origin === window.location.origin;
  } catch {
    return false;
  }
}

export function FoldersMenuModal({
  isOpen,
  lang,
  folders,
  canShowDashboard,
  onClose,
  onOpenDashboardFolders,
  onNotify,
}: FoldersMenuModalProps) {
  const isAr = lang === 'ar';
  const [previewFolder, setPreviewFolder] = useState<ResourceFolderLink | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setPreviewFolder(null);
      return;
    }
    for (const folder of folders) {
      preconnectUrlOrigin(folder.url);
      if (folder.previewUrl) {
        preconnectUrlOrigin(folder.previewUrl);
        if (isVideoUrl(folder.previewUrl)) {
          warmVideoUrl(folder.previewUrl);
        }
      } else if (isVideoUrl(folder.url)) {
        warmVideoUrl(folder.url);
      }
    }
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (previewFolder) setPreviewFolder(null);
        else onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isOpen, previewFolder, folders, onClose]);

  if (!isOpen) return null;

  const handleCopyLink = async (folder: ResourceFolderLink) => {
    const ok = await copyToClipboard(folder.url);
    if (ok) {
      setCopiedId(folder.id);
      onNotify('info', isAr ? `تم نسخ رابط "${folder.title}"` : `Copied "${folder.title}" link`);
      window.setTimeout(() => setCopiedId((prev) => (prev === folder.id ? null : prev)), 1600);
    }
  };

  const renderPreviewMedia = (folder: ResourceFolderLink) => {
    const mediaTarget = folder.previewUrl || folder.url;
    if (isVideoUrl(mediaTarget)) {
      return (
        <div className="rounded-xl overflow-hidden bg-[#04070D] border border-white/[0.1] aspect-video max-h-[280px] w-full flex items-center justify-center">
          <video
            src={mediaTarget}
            controls
            autoPlay
            loop
            playsInline
            preload="auto"
            className="w-full h-full object-contain"
          />
        </div>
      );
    }
    if (isImageUrl(mediaTarget)) {
      return (
        <div className="rounded-xl overflow-hidden bg-[#04070D] border border-white/[0.1] max-h-[280px] w-full flex items-center justify-center">
          <img
            src={mediaTarget}
            alt={folder.title}
            className="w-full max-h-[280px] object-contain"
          />
        </div>
      );
    }

    return (
      <div className="rounded-xl bg-gradient-to-br from-[#0F1B2E] via-[#09101E] to-[#05080F] border border-[#2DD4BF]/25 p-5 flex flex-col items-center text-center gap-3">
        <div className="w-14 h-14 rounded-2xl bg-[#2DD4BF]/15 border border-[#2DD4BF]/35 text-[#2DD4BF] flex items-center justify-center shadow-[0_0_25px_rgba(45,212,191,0.18)]">
          <FolderOpen className="w-7 h-7" />
        </div>
        <div className="space-y-1 max-w-full">
          <p className="text-sm font-bold text-white">{folder.title}</p>
          <p className="font-code text-[11px] text-[#5EEAD4] break-all" dir="ltr">
            {folder.url}
          </p>
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="folders-menu-title"
      onClick={onClose}
    >
      <div
        className="relative w-full sm:max-w-lg max-h-[88vh] bg-[#080D18] border border-white/[0.12] rounded-t-3xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3 bg-[#060A13]">
          <div className="flex items-center gap-2.5 min-w-0">
            {previewFolder ? (
              <button
                type="button"
                onClick={() => setPreviewFolder(null)}
                className="w-9 h-9 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-slate-200 flex items-center justify-center shrink-0 cursor-pointer"
                aria-label={isAr ? 'العودة للقائمة' : 'Back to list'}
              >
                <ArrowRight className={`w-4 h-4 ${isAr ? '' : 'rotate-180'}`} />
              </button>
            ) : (
              <span className="w-9 h-9 rounded-xl bg-[#2DD4BF]/15 border border-[#2DD4BF]/35 text-[#2DD4BF] flex items-center justify-center shrink-0">
                <Folder className="w-4 h-4" />
              </span>
            )}
            <div className="min-w-0">
              <h2
                id="folders-menu-title"
                className="font-brand text-base sm:text-lg font-bold text-white truncate"
              >
                {previewFolder
                  ? previewFolder.title
                  : isAr
                    ? 'قائمة الفولدرات والتنزيلات'
                    : 'Folders & Downloads'}
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                {previewFolder
                  ? isAr
                    ? 'معاينة الفولدر وتفاصيل التنزيل'
                    : 'Folder preview & download details'
                  : isAr
                    ? 'اختر الفولدر للمعاينة أو التنزيل المباشر'
                    : 'Choose a folder to preview or download'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] flex items-center justify-center transition-colors shrink-0 cursor-pointer"
            aria-label={isAr ? 'إغلاق' : 'Close'}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {previewFolder ? (
            <div className="space-y-4">
              {renderPreviewMedia(previewFolder)}

              <div className="rounded-xl bg-[#0C1322] border border-white/[0.08] p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-white">{previewFolder.title}</span>
                  <span
                    className="font-code text-[10px] px-2 py-0.5 rounded-md bg-[#2DD4BF]/12 text-[#5EEAD4] border border-[#2DD4BF]/25"
                    dir="ltr"
                  >
                    {getHostnameLabel(previewFolder.url)}
                  </span>
                </div>
                {previewFolder.description && (
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {previewFolder.description}
                  </p>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <a
                  href={previewFolder.url}
                  {...(isSameOriginUrl(previewFolder.url) && isDirectDownloadFile(previewFolder.url)
                    ? {
                        download:
                          previewFolder.url.split('/').pop()?.split('?')[0] || previewFolder.title,
                      }
                    : {target: '_blank', rel: 'noopener noreferrer'})}
                  className="flex-1 h-11 px-4 rounded-xl accent-gradient-bg text-[#04120F] font-bold text-sm inline-flex items-center justify-center gap-2 shadow-[0_8px_24px_rgba(45,212,191,0.25)] transition-all"
                >
                  <Download className="w-4 h-4" />
                  <span>{isAr ? 'تنزيل الفولدر' : 'Download Folder'}</span>
                  {(!isSameOriginUrl(previewFolder.url) || !isDirectDownloadFile(previewFolder.url)) && (
                    <ExternalLink className="w-3.5 h-3.5 opacity-75" />
                  )}
                </a>

                <button
                  type="button"
                  onClick={() => handleCopyLink(previewFolder)}
                  className="h-11 px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-semibold text-slate-100 inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copiedId === previewFolder.id ? (
                    <Check className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <Copy className="w-4 h-4 text-[#2DD4BF]" />
                  )}
                  <span>{isAr ? 'نسخ الرابط' : 'Copy Link'}</span>
                </button>
              </div>
            </div>
          ) : folders.length === 0 ? (
            <div className="py-10 px-4 text-center space-y-3">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-[#2DD4BF]/10 border border-[#2DD4BF]/25 text-[#2DD4BF] flex items-center justify-center">
                <Folder className="w-7 h-7" />
              </div>
              <p className="text-sm font-semibold text-slate-200">
                {isAr ? 'لا توجد فولدرات مضافة حالياً' : 'No folders added yet'}
              </p>
              <p className="text-xs text-slate-400 max-w-xs mx-auto leading-relaxed">
                {isAr
                  ? 'سيتم عرض روابط الفولدرات المضافة هنا للمعاينة والتنزيل المباشر.'
                  : 'Uploaded folder links will appear here for instant preview and download.'}
              </p>
              {canShowDashboard && onOpenDashboardFolders && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenDashboardFolders();
                  }}
                  className="mt-2 h-9 px-4 rounded-lg accent-gradient-bg text-[#04120F] text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>{isAr ? 'إضافة رابط فولدر من الداشبورد' : 'Add Folder in Dashboard'}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {folders.map((folder) => {
                const thumbMedia = folder.previewUrl;
                const hasThumbImage = Boolean(thumbMedia && isImageUrl(thumbMedia));
                return (
                  <div
                    key={folder.id}
                    onMouseEnter={() => {
                      preconnectUrlOrigin(folder.url);
                      const target = folder.previewUrl || folder.url;
                      if (isVideoUrl(target)) warmVideoUrl(target);
                    }}
                    onPointerDown={() => {
                      preconnectUrlOrigin(folder.url);
                      const target = folder.previewUrl || folder.url;
                      if (isVideoUrl(target)) warmVideoUrl(target);
                    }}
                    onTouchStart={() => {
                      preconnectUrlOrigin(folder.url);
                      const target = folder.previewUrl || folder.url;
                      if (isVideoUrl(target)) warmVideoUrl(target);
                    }}
                    className="p-3 rounded-xl bg-[#0D1424] border border-white/[0.08] hover:border-[#2DD4BF]/35 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-11 h-11 rounded-xl bg-[#2DD4BF]/12 border border-[#2DD4BF]/30 text-[#2DD4BF] flex items-center justify-center shrink-0 overflow-hidden">
                        {hasThumbImage && thumbMedia ? (
                          <img
                            src={thumbMedia}
                            alt={folder.title}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Folder className="w-5 h-5" />
                        )}
                      </div>

                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white truncate">{folder.title}</p>
                        <div className="flex items-center gap-2 text-[11px] text-slate-400 mt-0.5">
                          <span className="font-code text-[#5EEAD4]/85 truncate" dir="ltr">
                            {getHostnameLabel(folder.url)}
                          </span>
                          {folder.description && (
                            <>
                              <span>·</span>
                              <span className="truncate">{folder.description}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => setPreviewFolder(folder)}
                        className="flex-1 sm:flex-none h-9 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-semibold text-slate-100 inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5 text-[#2DD4BF]" />
                        <span>{isAr ? 'معاينة' : 'Preview'}</span>
                      </button>

                      <a
                        href={folder.url}
                        {...(isSameOriginUrl(folder.url) && isDirectDownloadFile(folder.url)
                          ? {download: folder.url.split('/').pop()?.split('?')[0] || folder.title}
                          : {target: '_blank', rel: 'noopener noreferrer'})}
                        className="flex-1 sm:flex-none h-9 px-3.5 rounded-lg accent-gradient-bg text-[#04120F] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{isAr ? 'تنزيل' : 'Download'}</span>
                      </a>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
