import {WifiOff} from 'lucide-react';
import {useOnlineStatus} from '../hooks/usePWAInstall';
import type {AppLanguage} from '../types/gift';

interface OfflineIndicatorProps {
  lang: AppLanguage;
}

export function OfflineIndicator({lang}: OfflineIndicatorProps) {
  const isOnline = useOnlineStatus();
  const isAr = lang === 'ar';

  if (isOnline) return null;

  return (
    <div
      className="fixed bottom-16 sm:bottom-5 end-3 sm:end-5 z-40 flex items-center gap-2 rounded-xl bg-[#0D1424]/95 border border-amber-400/40 px-3 py-2 text-[11px] sm:text-xs font-semibold text-amber-200 shadow-xl backdrop-blur-md"
      role="status"
      aria-live="polite"
    >
      <WifiOff className="w-3.5 h-3.5 text-amber-400 shrink-0" />
      <span>
        {isAr
          ? 'وضع عدم الاتصال — يتم العرض من كاش الهاتف'
          : 'Offline Mode — Cached data active'}
      </span>
    </div>
  );
}
