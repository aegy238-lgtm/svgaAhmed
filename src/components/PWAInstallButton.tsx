import {Download, Share, Smartphone, X} from 'lucide-react';
import {useState} from 'react';
import {usePWAInstall} from '../hooks/usePWAInstall';
import type {AppLanguage} from '../types/gift';

interface PWAInstallButtonProps {
  lang: AppLanguage;
}

export function PWAInstallButton({lang}: PWAInstallButtonProps) {
  const isAr = lang === 'ar';
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="h-7 sm:h-9 px-2 sm:px-3 rounded-lg bg-[#10B981]/18 hover:bg-[#10B981]/28 border border-[#10B981]/45 text-[#6EE7B7] inline-flex items-center gap-1 sm:gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
        aria-label={isAr ? 'تثبيت التطبيق على الهاتف' : 'Install App'}
        title={isAr ? 'تثبيت التطبيق على الهاتف' : 'Install App'}
      >
        <Download className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
        <span className="text-[10px] sm:text-xs font-semibold">
          <span className="sm:hidden">{isAr ? 'تثبيت' : 'App'}</span>
          <span className="hidden sm:inline">{isAr ? 'تثبيت التطبيق' : 'Install App'}</span>
        </span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="h-7 sm:h-9 px-2 sm:px-3 rounded-lg bg-[#10B981]/15 hover:bg-[#10B981]/25 border border-[#10B981]/40 text-[#6EE7B7] inline-flex items-center gap-1 sm:gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          aria-label={isAr ? 'إضافة للشاشة الرئيسية' : 'Add to Home Screen'}
          title={isAr ? 'إضافة للشاشة الرئيسية' : 'Add to Home Screen'}
        >
          <Smartphone className="w-3 h-3 sm:w-3.5 sm:h-3.5 shrink-0" />
          <span className="text-[10px] sm:text-xs font-semibold">
            {isAr ? 'تثبيت' : 'Install'}
          </span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
            role="dialog"
            aria-modal="true"
            onClick={() => setShowIOSGuide(false)}
          >
            <div
              className="w-full max-w-sm rounded-2xl bg-[#0A101B] border border-white/[0.12] p-5 shadow-2xl space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-brand text-base font-bold text-white">
                  {isAr ? 'تثبيت على iPhone / iPad' : 'Install on iPhone / iPad'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="w-8 h-8 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] flex items-center justify-center cursor-pointer"
                  aria-label={isAr ? 'إغلاق' : 'Close'}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-2.5 text-xs sm:text-sm text-slate-300 leading-relaxed">
                <p className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-[#2DD4BF]/15 text-[#5EEAD4] font-code text-xs font-bold flex items-center justify-center shrink-0">
                    1
                  </span>
                  <span>
                    {isAr ? 'اضغط على زر المشاركة' : 'Tap the Share button'}{' '}
                    <Share className="inline w-3.5 h-3.5 text-[#2DD4BF]" />
                  </span>
                </p>
                <p className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-full bg-[#2DD4BF]/15 text-[#5EEAD4] font-code text-xs font-bold flex items-center justify-center shrink-0">
                    2
                  </span>
                  <span>
                    {isAr
                      ? 'اختر "إضافة إلى الشاشة الرئيسية" (Add to Home Screen).'
                      : 'Tap "Add to Home Screen".'}
                  </span>
                </p>
              </div>

              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full h-10 rounded-xl accent-gradient-bg text-[#04120F] text-xs font-bold cursor-pointer"
              >
                {isAr ? 'حسناً' : 'Got it'}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
