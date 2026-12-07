import {Loader2, Save, X} from 'lucide-react';
import {useEffect, useState} from 'react';
import type {Category, Gift} from '../types/gift';

interface EditGiftModalProps {
  gift: Gift | null;
  categories: Category[];
  onClose: () => void;
  onSave: (id: string, payload: {name: string; categoryId: string}) => Promise<void>;
}

export function EditGiftModal({gift, categories, onClose, onSave}: EditGiftModalProps) {
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (gift) {
      setName(gift.name);
      setCategoryId(gift.categoryId);
    }
  }, [gift]);

  if (!gift) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || saving) return;
    setSaving(true);
    try {
      await onSave(gift.id, {name: trimmed, categoryId});
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-gift-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#0D1320] border border-white/[0.1] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between">
          <div>
            <h2 id="edit-gift-title" className="text-base font-bold text-[#F4F1EA]">
              تعديل بيانات الهدية
            </h2>
            <p className="font-code text-xs text-[#D4AF37] mt-0.5" dir="ltr">
              {gift.id}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06]"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="edit-gift-name" className="block text-xs font-medium text-slate-300">
              اسم الهدية
            </label>
            <input
              id="edit-gift-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              required
              className="w-full h-10 px-3.5 rounded-lg bg-[#080A0F] border border-white/[0.1] text-sm text-white focus:outline-none focus:border-[#D4AF37]/60"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="edit-gift-cat" className="block text-xs font-medium text-slate-300">
              التصنيف
            </label>
            <select
              id="edit-gift-cat"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              className="w-full h-10 px-3 rounded-lg bg-[#080A0F] border border-white/[0.1] text-sm text-slate-100 focus:outline-none focus:border-[#D4AF37]/60"
            >
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                </option>
              ))}
            </select>
          </div>

          {gift.merged && (
            <p className="text-xs text-slate-400 leading-relaxed">
              ملاحظة: هذه الهدية مدمجة في الكود، وسيتم تحديث اسمها وتصنيفها تلقائياً داخل ملف JSON الرئيسي أيضاً.
            </p>
          )}

          <div className="pt-2 flex items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-xs font-medium text-slate-200"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="h-9 px-5 rounded-lg bg-[#D4AF37] hover:bg-[#E5C453] text-[#080A0F] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              <span>حفظ التعديلات</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
