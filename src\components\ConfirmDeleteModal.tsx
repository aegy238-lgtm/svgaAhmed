import {AlertTriangle, Loader2, Trash2, X} from 'lucide-react';
import type {Gift} from '../types/gift';

interface ConfirmDeleteModalProps {
  gift: Gift | null;
  isDeleting: boolean;
  onCancel: () => void;
  onConfirm: (gift: Gift) => void;
}

export function ConfirmDeleteModal({
  gift,
  isDeleting,
  onCancel,
  onConfirm,
}: ConfirmDeleteModalProps) {
  if (!gift) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-delete-title"
      onClick={() => !isDeleting && onCancel()}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#0A101B] border border-rose-500/25 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <div className="flex items-center gap-2 text-rose-400">
            <AlertTriangle className="w-5 h-5" />
            <h2 id="confirm-delete-title" className="text-base font-bold text-white">
              تأكيد حذف الهدية
            </h2>
          </div>
          <button
            type="button"
            disabled={isDeleting}
            onClick={onCancel}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white cursor-pointer"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-3">
          <p className="text-sm text-slate-200 leading-relaxed">
            هل أنت متأكد من حذف الهدية{' '}
            <span className="font-bold text-white">"{gift.name}"</span> (
            <span className="font-code text-[#5EEAD4]" dir="ltr">
              {gift.id}
            </span>
            )؟
          </p>
          <p className="text-xs text-slate-400 leading-relaxed">
            {gift.sourceType === 'external'
              ? 'سيتم إزالة رابط الهدية وبياناتها من المكتبة'
              : 'سيتم حذف ملف الفيديو نهائياً'}
            {gift.merged ? '، بالإضافة إلى إزالتها من سجل الكود وملف JSON الرئيسي.' : '.'}
          </p>
        </div>

        <div className="px-6 py-4 bg-[#070B14] border-t border-white/[0.08] flex items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={isDeleting}
            onClick={onCancel}
            className="h-9 px-4 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs font-medium text-slate-200 cursor-pointer"
          >
            إلغاء
          </button>
          <button
            type="button"
            disabled={isDeleting}
            onClick={() => onConfirm(gift)}
            className="h-9 px-4 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
          >
            {isDeleting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Trash2 className="w-3.5 h-3.5" />
            )}
            <span>حذف نهائي</span>
          </button>
        </div>
      </div>
    </div>
  );
}
