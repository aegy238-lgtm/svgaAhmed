import {
  Check,
  Code2,
  Copy,
  Download,
  Eye,
  FileJson,
  Loader2,
  Plus,
  Trash2,
  Unlink,
  Upload,
} from 'lucide-react';
import {useRef, useState} from 'react';
import type {Category, Gift, MergedGiftEntry} from '../types/gift';
import {copyToClipboard, formatBytes, formatDuration} from '../utils/media';

interface ManagementPanelProps {
  gifts: Gift[];
  categories: Category[];
  manifest: MergedGiftEntry[];
  mergingIds: Set<string>;
  isMergingAll: boolean;
  onOpenUpload: () => void;
  onMergeSingle: (gift: Gift) => void;
  onUnmergeSingle: (gift: Gift) => void;
  onMergeAll: () => void;
  onInlineUpdateGift: (id: string, payload: {name?: string; categoryId?: string}) => Promise<void>;
  onDeleteGift: (gift: Gift) => void;
  onPreviewGift: (gift: Gift) => void;
  onImportBackup: (file: File) => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
  initialFocusManifest?: boolean;
}

export function ManagementPanel({
  gifts,
  categories,
  manifest,
  mergingIds,
  isMergingAll,
  onOpenUpload,
  onMergeSingle,
  onUnmergeSingle,
  onMergeAll,
  onInlineUpdateGift,
  onDeleteGift,
  onPreviewGift,
  onImportBackup,
  onNotify,
  initialFocusManifest = false,
}: ManagementPanelProps) {
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [activeTab, setActiveTab] = useState<'table' | 'manifest'>(
    initialFocusManifest ? 'manifest' : 'table',
  );
  const [editingNames, setEditingNames] = useState<Record<string, string>>({});
  const [importing, setImporting] = useState(false);
  const [copiedManifest, setCopiedManifest] = useState(false);

  const unmergedCount = gifts.filter((g) => !g.merged).length;

  const handleExportBackup = () => {
    window.location.href = '/api/backup/export';
    onNotify('info', 'جاري تحميل النسخة الاحتياطية للمكتبة (JSON)');
  };

  const handleImportFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    try {
      await onImportBackup(file);
    } finally {
      setImporting(false);
    }
  };

  const handleNameCommit = async (gift: Gift) => {
    const draft = editingNames[gift.id];
    if (draft === undefined) return;
    const trimmed = draft.trim();
    if (!trimmed || trimmed === gift.name) {
      setEditingNames((prev) => {
        const next = {...prev};
        delete next[gift.id];
        return next;
      });
      return;
    }
    await onInlineUpdateGift(gift.id, {name: trimmed});
    setEditingNames((prev) => {
      const next = {...prev};
      delete next[gift.id];
      return next;
    });
  };

  const manifestText = JSON.stringify(manifest, null, 2);

  const handleCopyManifest = async () => {
    const ok = await copyToClipboard(manifestText);
    if (ok) {
      setCopiedManifest(true);
      onNotify('success', 'تم نسخ محتوى ملف JSON الرئيسي');
      window.setTimeout(() => setCopiedManifest(false), 1600);
    }
  };

  return (
    <section className="space-y-6">
      {/* Management Header & Primary Operations */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 pb-5 border-b border-white/[0.08]">
        <div>
          <h1 className="text-xl font-bold text-[#F4F1EA]">لوحة إدارة الهدايا والدمج البرمجي</h1>
          <p className="text-xs text-slate-400 mt-1">
            تحكم سريع في تعديل الأسماء، تغيير التصنيفات، دمج الهدايا دفعة واحدة، والنسخ الاحتياطي
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenUpload}
            className="h-9 px-4 rounded-lg bg-[#D4AF37] hover:bg-[#E5C453] text-[#080A0F] font-brand text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>ADD NEW GIFT</span>
          </button>

          <button
            type="button"
            disabled={isMergingAll || unmergedCount === 0}
            onClick={onMergeAll}
            className="h-9 px-4 rounded-lg bg-[#162238] hover:bg-[#1D2D4A] text-[#F3D98B] border border-[#D4AF37]/35 font-brand text-xs font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isMergingAll ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Code2 className="w-4 h-4" />
            )}
            <span>
              MERGE ALL ({unmergedCount})
            </span>
          </button>

          <button
            type="button"
            onClick={handleExportBackup}
            className="h-9 px-3.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#D4AF37]" />
            <span>تصدير المكتبة</span>
          </button>

          <input
            ref={backupInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={handleImportFileChange}
          />
          <button
            type="button"
            disabled={importing}
            onClick={() => backupInputRef.current?.click()}
            className="h-9 px-3.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {importing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D4AF37]" />
            ) : (
              <Upload className="w-3.5 h-3.5 text-[#D4AF37]" />
            )}
            <span>استيراد نسخة احتياطية</span>
          </button>
        </div>
      </div>

      {/* Segmented View Switch */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#0E1420] border border-white/[0.08]">
          <button
            type="button"
            onClick={() => setActiveTab('table')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
              activeTab === 'table'
                ? 'bg-[#D4AF37] text-[#080A0F]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            جدول إدارة الهدايا ({gifts.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('manifest')}
            className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${
              activeTab === 'manifest'
                ? 'bg-[#D4AF37] text-[#080A0F]'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <FileJson className="w-3.5 h-3.5" />
            <span>ملف الكود الرئيسي JSON ({manifest.length})</span>
          </button>
        </div>

        <div className="text-xs text-slate-400 font-code" dir="ltr">
          public/gifts-manifest.json &amp; src/data/gifts.json
        </div>
      </div>

      {/* Tab 1: High-Density Management Table */}
      {activeTab === 'table' ? (
        gifts.length === 0 ? (
          <div className="rounded-xl border border-white/[0.08] bg-[#0E1522] p-12 text-center">
            <p className="text-sm font-semibold text-slate-200">لا توجد هدايا في المكتبة حتى الآن</p>
            <p className="text-xs text-slate-400 mt-1">
              اضغط على ADD NEW GIFT لرفع أول ملف MP4 ثم إدارته ودمجه داخل الكود
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-white/[0.08] bg-[#0E1522] overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] bg-[#0A0F1A] text-[11px] font-semibold text-slate-400">
                    <th className="py-3 px-4 whitespace-nowrap">ID</th>
                    <th className="py-3 px-4 min-w-[200px]">اسم الهدية (تعديل مباشر)</th>
                    <th className="py-3 px-4 min-w-[160px]">التصنيف</th>
                    <th className="py-3 px-4 whitespace-nowrap">الحجم</th>
                    <th className="py-3 px-4 whitespace-nowrap">المدة</th>
                    <th className="py-3 px-4 whitespace-nowrap">حالة الدمج</th>
                    <th className="py-3 px-4 whitespace-nowrap text-left">إجراءات</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06] text-xs">
                  {gifts.map((gift) => {
                    const isMerging = mergingIds.has(gift.id);
                    const nameValue =
                      editingNames[gift.id] !== undefined ? editingNames[gift.id] : gift.name;

                    return (
                      <tr
                        key={gift.id}
                        className="hover:bg-white/[0.025] transition-colors h-12"
                      >
                        <td className="py-2 px-4 font-code text-[#D4AF37] whitespace-nowrap" dir="ltr">
                          {gift.id}
                        </td>
                        <td className="py-2 px-4">
                          <input
                            type="text"
                            value={nameValue}
                            onChange={(e) =>
                              setEditingNames((prev) => ({...prev, [gift.id]: e.target.value}))
                            }
                            onBlur={() => handleNameCommit(gift)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                (e.target as HTMLInputElement).blur();
                              }
                            }}
                            className="w-full h-8 px-2.5 rounded-md bg-transparent hover:bg-[#080A0F] focus:bg-[#080A0F] border border-transparent focus:border-[#D4AF37]/50 text-slate-100 focus:outline-none transition-colors"
                          />
                        </td>
                        <td className="py-2 px-4">
                          <select
                            value={gift.categoryId}
                            onChange={(e) =>
                              onInlineUpdateGift(gift.id, {categoryId: e.target.value})
                            }
                            className="h-8 px-2 rounded-md bg-[#080A0F] border border-white/[0.08] text-slate-200 focus:outline-none focus:border-[#D4AF37]/50 cursor-pointer"
                          >
                            {categories.map((cat) => (
                              <option key={cat.id} value={cat.id}>
                                {cat.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 px-4 font-code text-slate-300 tabular-nums whitespace-nowrap">
                          {formatBytes(gift.size)}
                        </td>
                        <td className="py-2 px-4 font-code text-slate-300 tabular-nums whitespace-nowrap">
                          {formatDuration(gift.duration)}
                        </td>
                        <td className="py-2 px-4 whitespace-nowrap">
                          {gift.merged ? (
                            <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                              <Check className="w-3.5 h-3.5" />
                              <span>مدمجة</span>
                            </span>
                          ) : (
                            <span className="text-slate-500">غير مدمجة</span>
                          )}
                        </td>
                        <td className="py-2 px-4 whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => onPreviewGift(gift)}
                              className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-white/[0.06]"
                              title="معاينة"
                            >
                              <Eye className="w-4 h-4" />
                            </button>

                            {!gift.merged ? (
                              <button
                                type="button"
                                disabled={isMerging}
                                onClick={() => onMergeSingle(gift)}
                                className="h-7 px-2.5 rounded-md bg-[#D4AF37] hover:bg-[#E5C453] text-[#080A0F] font-brand text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-50"
                              >
                                {isMerging ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Code2 className="w-3 h-3" />
                                )}
                                <span>MERGE</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                disabled={isMerging}
                                onClick={() => onUnmergeSingle(gift)}
                                className="p-1.5 rounded-md text-slate-400 hover:text-amber-300 hover:bg-white/[0.06]"
                                title="فك الدمج من المشروع"
                              >
                                <Unlink className="w-4 h-4" />
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => onDeleteGift(gift)}
                              className="p-1.5 rounded-md text-slate-400 hover:text-rose-400 hover:bg-rose-500/10"
                              title="حذف"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      ) : (
        /* Tab 2: Live Project Manifest JSON Viewer */
        <div className="rounded-xl border border-white/[0.08] bg-[#0E1522] overflow-hidden">
          <div className="px-5 py-3.5 bg-[#0A0F1A] border-b border-white/[0.07] flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-xs font-semibold text-[#F4F1EA]">
                المحتوى الحقيقي المحفوظ على السيرفر داخل ملف الهدايا الرئيسي
              </p>
              <p className="text-[11px] text-slate-400">
                كل هدية مدمجة يتم نسخ ملفها الفعلي إلى مجلد{' '}
                <span className="font-code text-[#D4AF37]" dir="ltr">
                  public/gifts/
                </span>{' '}
                وتحديث{' '}
                <span className="font-code text-[#D4AF37]" dir="ltr">
                  /gifts-manifest.json
                </span>{' '}
                تلقائياً
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleCopyManifest}
                className="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-slate-200 inline-flex items-center gap-1.5 transition-colors"
              >
                {copiedManifest ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedManifest ? 'تم النسخ' : 'نسخ JSON'}</span>
              </button>
            </div>
          </div>

          <div className="p-5 bg-[#080A0F]">
            <pre
              className="font-code text-xs leading-relaxed text-slate-300 overflow-x-auto max-h-[520px]"
              dir="ltr"
            >
              {manifestText}
            </pre>
          </div>
        </div>
      )}
    </section>
  );
}
