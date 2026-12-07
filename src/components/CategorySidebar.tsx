import {Check, FolderPlus, Layers, Pencil, Trash2, X} from 'lucide-react';
import {useState} from 'react';
import type {Category, Gift} from '../types/gift';

interface CategorySidebarProps {
  categories: Category[];
  gifts: Gift[];
  selectedCategoryId: string;
  onSelectCategory: (id: string) => void;
  onAddCategory: (name: string) => Promise<void>;
  onRenameCategory: (id: string, name: string) => Promise<void>;
  onDeleteCategory: (id: string) => Promise<void>;
  isOpenMobile: boolean;
  onCloseMobile: () => void;
}

export function CategorySidebar({
  categories,
  gifts,
  selectedCategoryId,
  onSelectCategory,
  onAddCategory,
  onRenameCategory,
  onDeleteCategory,
  isOpenMobile,
  onCloseMobile,
}: CategorySidebarProps) {
  const [isAdding, setIsAdding] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [busy, setBusy] = useState(false);

  const countByCategory = new Map<string, number>();
  for (const g of gifts) {
    countByCategory.set(g.categoryId, (countByCategory.get(g.categoryId) || 0) + 1);
  }

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newCatName.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await onAddCategory(trimmed);
      setNewCatName('');
      setIsAdding(false);
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async (id: string) => {
    const trimmed = editingName.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await onRenameCategory(id, trimmed);
      setEditingId(null);
      setEditingName('');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (cat: Category) => {
    if (busy || categories.length <= 1) return;
    setBusy(true);
    try {
      await onDeleteCategory(cat.id);
      if (selectedCategoryId === cat.id) {
        onSelectCategory('all');
      }
    } finally {
      setBusy(false);
    }
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#0C121D] border-l border-white/[0.07]">
      {/* Sidebar Header */}
      <div className="px-5 pt-5 pb-4 border-b border-white/[0.06] flex items-center justify-between">
        <div>
          <h2 className="text-sm font-bold text-[#F4F1EA]">تصنيفات الهدايا</h2>
          <p className="text-[11px] font-code text-[#D4AF37]/80 mt-0.5 tracking-wider">
            UPLOAD • PREVIEW • ORGANIZE • MERGE
          </p>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5"
          aria-label="إغلاق القائمة"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Category List */}
      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
        <button
          type="button"
          onClick={() => {
            onSelectCategory('all');
            onCloseMobile();
          }}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm transition-colors ${
            selectedCategoryId === 'all'
              ? 'bg-[#D4AF37]/15 text-[#F3D98B] font-semibold'
              : 'text-slate-300 hover:bg-white/[0.04] hover:text-white'
          }`}
        >
          <span className="flex items-center gap-2.5 truncate">
            <Layers className="w-4 h-4 shrink-0 text-[#D4AF37]" />
            <span className="truncate">كل الهدايا</span>
          </span>
          <span className="font-code text-xs tabular-nums opacity-80">{gifts.length}</span>
        </button>

        <div className="pt-2 pb-1 px-3 flex items-center justify-between">
          <span className="text-xs font-medium text-slate-500">الأقسام ({categories.length})</span>
          <button
            type="button"
            onClick={() => setIsAdding((prev) => !prev)}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#D4AF37] hover:text-[#E5C453] transition-colors whitespace-nowrap shrink-0"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>تصنيف جديد</span>
          </button>
        </div>

        {isAdding && (
          <form onSubmit={handleCreate} className="px-2 pb-2">
            <div className="flex items-center gap-1.5 bg-[#080A0F] border border-[#D4AF37]/40 rounded-lg p-1.5">
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="اسم التصنيف..."
                autoFocus
                maxLength={60}
                className="flex-1 min-w-0 bg-transparent text-xs text-white placeholder-slate-500 px-1.5 py-1 focus:outline-none"
              />
              <button
                type="submit"
                disabled={busy || !newCatName.trim()}
                className="p-1.5 rounded-md bg-[#D4AF37] text-[#080A0F] hover:bg-[#E5C453] disabled:opacity-40 transition-colors shrink-0"
                title="حفظ"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsAdding(false);
                  setNewCatName('');
                }}
                className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/5 shrink-0"
                title="إلغاء"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </form>
        )}

        <div className="space-y-0.5">
          {categories.map((cat) => {
            const count = countByCategory.get(cat.id) || 0;
            const isSelected = selectedCategoryId === cat.id;
            const isEditing = editingId === cat.id;

            if (isEditing) {
              return (
                <div
                  key={cat.id}
                  className="flex items-center gap-1.5 bg-[#080A0F] border border-[#D4AF37]/40 rounded-lg p-1.5 mx-1"
                >
                  <input
                    type="text"
                    value={editingName}
                    onChange={(e) => setEditingName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleRename(cat.id);
                      if (e.key === 'Escape') setEditingId(null);
                    }}
                    autoFocus
                    maxLength={60}
                    className="flex-1 min-w-0 bg-transparent text-xs text-white px-1.5 py-1 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => handleRename(cat.id)}
                    disabled={busy || !editingName.trim()}
                    className="p-1 rounded bg-[#D4AF37] text-[#080A0F] hover:bg-[#E5C453] disabled:opacity-40 shrink-0"
                    title="حفظ"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingId(null)}
                    className="p-1 rounded text-slate-400 hover:text-white shrink-0"
                    title="إلغاء"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            }

            return (
              <div
                key={cat.id}
                className={`group flex items-center justify-between rounded-lg transition-colors ${
                  isSelected
                    ? 'bg-[#D4AF37]/15 text-[#F3D98B]'
                    : 'text-slate-300 hover:bg-white/[0.04] hover:text-white'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectCategory(cat.id);
                    onCloseMobile();
                  }}
                  className="flex-1 min-w-0 flex items-center justify-between gap-2 px-3 py-2 text-sm text-right"
                >
                  <span className={`truncate ${isSelected ? 'font-semibold' : 'font-normal'}`}>
                    {cat.name}
                  </span>
                  <span className="font-code text-xs tabular-nums text-slate-400 shrink-0">
                    {count}
                  </span>
                </button>

                <div className="flex items-center gap-0.5 pl-1.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingId(cat.id);
                      setEditingName(cat.name);
                    }}
                    className="p-1.5 rounded text-slate-400 hover:text-[#D4AF37] hover:bg-white/5"
                    title="تعديل اسم التصنيف"
                    aria-label={`تعديل ${cat.name}`}
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  {categories.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleDelete(cat)}
                      className="p-1.5 rounded text-slate-400 hover:text-rose-400 hover:bg-white/5"
                      title="حذف التصنيف"
                      aria-label={`حذف ${cat.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Footer note */}
      <div className="px-5 py-3.5 border-t border-white/[0.06] text-xs text-slate-500">
        <div className="flex items-center justify-between">
          <span>مجلد الدمج</span>
          <span className="font-code text-slate-300" dir="ltr">
            /gifts/*.mp4
          </span>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-[264px] shrink-0 sticky top-16 h-[calc(100vh-4rem)]">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {isOpenMobile && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-[280px] max-w-[85vw] h-full shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}
