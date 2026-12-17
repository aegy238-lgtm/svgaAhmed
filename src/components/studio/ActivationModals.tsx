import type {User} from 'firebase/auth';
import {
  AlertTriangle,
  Ban,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  KeyRound,
  Layers,
  Link2,
  Loader2,
  Lock,
  LogOut,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Unlock,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import {type FormEvent, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ADMIN_EMAIL,
  auth,
  checkIsFirebaseAdmin,
  isFirebaseAdminUser,
  onFirebaseAuthStateChanged,
  signOutFirebase,
} from '../../firebase';
import type {AppLanguage} from '../../types/gift';
import {copyToClipboard} from '../../utils/media';
import {
  type ActivationPlan,
  bootstrapStudioAdminPasscode,
  clearInMemoryAdminToken,
  createStudioAdminCode,
  DEFAULT_OWNER_WHATSAPP,
  deleteStudioAdminCode,
  fetchStudioAdminStatus,
  isInMemoryAdminAuthenticated,
  listStudioAdminCodes,
  loginStudioAdmin,
  loginStudioAdminWithFirebaseToken,
  obtainDevAdminSession,
  redeemStudioActivationCode,
  resetLocalStudioActivation,
  restoreUserSubscriptionFromFirestore,
  type StudioAdminCodeRecord,
  type StudioAdminStatus,
  type StudioLicenseState,
  syncCodesToFirestore,
  toggleStudioAdminCodeRevoked,
  updateStudioAdminWhatsapp,
} from '../../utils/studioActivationClient';
import {UsersAdminsPanel} from '../admin/UsersAdminsPanel';
import {AuthFormView} from '../auth/AuthFormView';

const FULL_CODE_REGEX = /^AE-[PM][0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/;

interface ActivationGateModalProps {
  isOpen: boolean;
  lang: AppLanguage;
  whatsappPhone?: string;
  initialCode?: string;
  activeLicense?: StudioLicenseState | null;
  isAdmin?: boolean;
  onClose: () => void;
  onActivated: (license: StudioLicenseState) => void;
  onSignedOut?: () => void;
  onOpenStudio?: () => void;
  onOpenDashboard?: () => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export function ActivationGateModal({
  isOpen,
  lang,
  whatsappPhone,
  initialCode,
  activeLicense,
  isAdmin = false,
  onClose,
  onActivated,
  onSignedOut,
  onOpenStudio,
  onOpenDashboard,
  onNotify,
}: ActivationGateModalProps) {
  const isAr = lang === 'ar';
  const [code, setCode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [customerName, setCustomerName] = useState('');
  const [requestedPlan, setRequestedPlan] = useState<ActivationPlan>('permanent');
  const [requestRef, setRequestRef] = useState('');
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => auth.currentUser);
  const [checkedUserIsAdmin, setCheckedUserIsAdmin] = useState<boolean>(() =>
    isFirebaseAdminUser(auth.currentUser),
  );
  const [checkingSavedSub, setCheckingSavedSub] = useState(false);
  const [enteringAnotherCode, setEnteringAnotherCode] = useState(false);
  const lastAutoTriedRef = useRef<string>('');

  const ownerPhone = (whatsappPhone || DEFAULT_OWNER_WHATSAPP).replace(/[^0-9]/g, '') || DEFAULT_OWNER_WHATSAPP;

  useEffect(() => {
    const unsub = onFirebaseAuthStateChanged((u) => {
      setFirebaseUser(u);
      if (u) {
        void checkIsFirebaseAdmin(u).then(setCheckedUserIsAdmin);
      } else {
        setCheckedUserIsAdmin(false);
      }
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!isOpen) {
      setErrorMsg(null);
      setEnteringAnotherCode(false);
      lastAutoTriedRef.current = '';
    } else {
      const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
      setRequestRef(`REQ-${rand}`);
      if (initialCode && !code) {
        setCode(initialCode.trim().toUpperCase());
      }
      if (firebaseUser?.displayName && !customerName) {
        setCustomerName(firebaseUser.displayName);
      }
    }
  }, [isOpen, firebaseUser?.displayName, initialCode]);

  // If the signed-in user already has an active subscription in Firestore, restore it automatically
  useEffect(() => {
    if (!isOpen || !firebaseUser) return;
    let active = true;
    setCheckingSavedSub(true);
    void restoreUserSubscriptionFromFirestore(firebaseUser)
      .then((restored) => {
        if (active && restored?.activated && !activeLicense?.activated) {
          onNotify(
            'success',
            isAr ? 'تمت استعادة اشتراكك المرتبط بالحساب' : 'Account subscription restored',
          );
          onActivated(restored);
        }
      })
      .finally(() => {
        if (active) setCheckingSavedSub(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen, firebaseUser?.uid]);

  const submitCode = useCallback(
    async (rawCode: string) => {
      const normalized = rawCode.trim().toUpperCase();
      if (!normalized || submitting || !firebaseUser) return;
      setSubmitting(true);
      setErrorMsg(null);
      try {
        const nextLicense = await redeemStudioActivationCode(normalized, firebaseUser);
        onNotify(
          'success',
          isAr ? 'تم تفعيل حسابك بنجاح!' : 'Activation Successful!',
          nextLicense.permanent
            ? isAr
              ? 'تم تفعيل التحويل والتصدير بشكل دائم على حسابك.'
              : 'Permanent conversion & export unlocked.'
            : isAr
              ? 'تم تفعيل اشتراك التحويل لمدة 30 يوم.'
              : '30-day conversion access unlocked.',
        );
        setCode('');
        onActivated(nextLicense);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : isAr ? 'كود التفعيل غير صالح' : 'Invalid code');
      } finally {
        setSubmitting(false);
      }
    },
    [firebaseUser, isAr, onActivated, onNotify, submitting],
  );

  // Auto-activate immediately when signed-in user types or pastes a full valid code format
  useEffect(() => {
    const clean = code.trim().toUpperCase();
    if (
      isOpen &&
      firebaseUser &&
      FULL_CODE_REGEX.test(clean) &&
      lastAutoTriedRef.current !== clean &&
      !submitting
    ) {
      lastAutoTriedRef.current = clean;
      void submitCode(clean);
    }
  }, [code, firebaseUser, isOpen, submitCode, submitting]);

  const requestWhatsappHref = useMemo(() => {
    const appOrigin = typeof window !== 'undefined' ? window.location.origin : '';
    const planLabel =
      requestedPlan === 'monthly'
        ? isAr
          ? 'اشتراك شهري (30 يوم)'
          : 'Monthly Plan (30 Days)'
        : isAr
          ? 'تفعيل دائم (مدى الحياة)'
          : 'Permanent Plan (Lifetime)';

    const lines = isAr
      ? [
          'مرحباً، أطلب كود تفعيل ستوديو الصيغ والتحويل:',
          `• رقم الطلب: ${requestRef || 'REQ'}`,
          customerName.trim() ? `• الاسم: ${customerName.trim()}` : null,
          firebaseUser?.email ? `• بريد الحساب: ${firebaseUser.email}` : null,
          `• الباقة المطلوبة: ${planLabel}`,
          appOrigin ? `• رابط المنصة: ${appOrigin}` : null,
        ].filter(Boolean)
      : [
          'Hello, I would like to request an Effects Studio activation code:',
          `• Request ID: ${requestRef || 'REQ'}`,
          customerName.trim() ? `• Name: ${customerName.trim()}` : null,
          firebaseUser?.email ? `• Account Email: ${firebaseUser.email}` : null,
          `• Requested Plan: ${planLabel}`,
          appOrigin ? `• App URL: ${appOrigin}` : null,
        ].filter(Boolean);

    return `https://wa.me/${ownerPhone}?text=${encodeURIComponent(lines.join('\n'))}`;
  }, [customerName, firebaseUser?.email, isAr, ownerPhone, requestRef, requestedPlan]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-md max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-[#0A101B] border border-[#2DD4BF]/35 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-[#2DD4BF]/15 border border-[#2DD4BF]/35 text-[#2DD4BF] flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4" />
            </span>
            <div>
              <h2 className="font-brand text-sm sm:text-base font-bold text-white">
                {firebaseUser
                  ? isAr
                    ? 'تفعيل التحويل وتصدير الملفات'
                    : 'Activate Format Conversion'
                  : isAr
                    ? 'تسجيل الدخول للاشتراك والتعديل'
                    : 'Sign In to Subscribe & Edit'}
              </h2>
              <p className="text-[11px] text-slate-400">
                {isAr ? 'الرفع والمعاينة متاحة مجاناً للجميع' : 'Preview & upload are free for everyone'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.06] flex items-center justify-center cursor-pointer"
            aria-label={isAr ? 'إغلاق' : 'Close'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 overflow-y-auto">
          {!firebaseUser ? (
            <AuthFormView
              mode="customer"
              lang={lang}
              currentUser={firebaseUser}
              onSuccess={(user) => {
                if (user) {
                  setFirebaseUser(user);
                  if (user.displayName) setCustomerName(user.displayName);
                }
              }}
              onNotify={onNotify}
            />
          ) : (
            <>
              {/* Signed-In Account Chip */}
              <div className="rounded-xl bg-[#05080F] border border-[#2DD4BF]/25 px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <UserIcon className="w-4 h-4 text-[#2DD4BF] shrink-0" />
                  <div className="min-w-0">
                    {firebaseUser.displayName && (
                      <p className="text-xs font-bold text-white truncate">
                        {firebaseUser.displayName}
                      </p>
                    )}
                    <p className="font-code text-[11px] text-[#5EEAD4] truncate" dir="ltr">
                      {firebaseUser.email}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await signOutFirebase();
                    await resetLocalStudioActivation();
                    onSignedOut?.();
                  }}
                  className="h-7 px-2.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[11px] text-slate-300 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3 h-3" />
                  <span>{isAr ? 'خروج / تبديل' : 'Sign Out'}</span>
                </button>
              </div>

              {(isAdmin || checkedUserIsAdmin) && onOpenDashboard && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenDashboard();
                  }}
                  className="w-full h-11 rounded-xl bg-amber-500/18 hover:bg-amber-500/28 border border-amber-400/45 text-amber-200 text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4 text-amber-300" />
                  <span>{isAr ? 'فتح لوحة التحكم وإدارة الأكواد والحسابات' : 'Open Admin Control Panel'}</span>
                </button>
              )}

              {checkingSavedSub && (
                <div className="flex items-center justify-center gap-2 text-xs text-[#5EEAD4]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>
                    {isAr ? 'جاري التحقق من اشتراك الحساب...' : 'Checking account subscription...'}
                  </span>
                </div>
              )}

              {activeLicense?.activated && !enteringAnotherCode ? (
                <div className="rounded-2xl bg-[#061812] border border-emerald-500/35 p-4 space-y-3">
                  <div className="flex items-center gap-2 text-emerald-300">
                    <CheckCircle2 className="w-5 h-5 shrink-0" />
                    <div>
                      <p className="text-sm font-bold text-white">
                        {isAr ? 'اشتراكك مفعّل بنجاح' : 'Your Subscription is Active'}
                      </p>
                      <p className="text-[11px] text-emerald-300/90">
                        {activeLicense.permanent
                          ? isAr
                            ? 'تفعيل دائم (مدى الحياة) مرتبط بحسابك'
                            : 'Permanent (Lifetime) access bound to your account'
                          : isAr
                            ? 'اشتراك شهري نشط (30 يوم)'
                            : 'Active Monthly Plan (30 Days)'}
                      </p>
                    </div>
                  </div>

                  {activeLicense.codeMask && (
                    <div className="rounded-xl bg-[#05080F] border border-white/[0.08] px-3 py-2 flex items-center justify-between text-xs">
                      <span className="text-slate-400">{isAr ? 'الكود المفعّل:' : 'Code:'}</span>
                      <span className="font-code text-[#5EEAD4]" dir="ltr">
                        {activeLicense.codeMask}
                      </span>
                    </div>
                  )}

                  {onOpenStudio && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenStudio();
                      }}
                      className="w-full h-11 rounded-xl accent-gradient-bg text-[#04120F] text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Layers className="w-4 h-4" />
                      <span>{isAr ? 'فتح عارض الصيغ والتحويل' : 'Open Effects Studio'}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setEnteringAnotherCode(true)}
                    className="w-full h-9 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-semibold text-slate-300 cursor-pointer"
                  >
                    {isAr ? 'تفعيل كود آخر' : 'Activate Another Code'}
                  </button>
                </div>
              ) : (
              <>
              {/* Code Redemption Form */}
              <form
                onSubmit={(e: FormEvent) => {
                  e.preventDefault();
                  void submitCode(code);
                }}
                className="space-y-3.5"
              >
                <div className="space-y-2">
                  <label className="text-xs font-semibold text-slate-200 block">
                    {isAr ? 'أدخل كود التفعيل' : 'Enter Activation Code'}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={code}
                    onChange={(e) => {
                      setErrorMsg(null);
                      setCode(e.target.value.toUpperCase());
                    }}
                    placeholder="AE-PXXXX-XXXX-XXXX"
                    autoFocus
                    className="w-full h-12 px-4 rounded-xl bg-[#05080F] border border-white/[0.14] focus:border-[#2DD4BF] font-code text-sm tracking-wider text-center text-white placeholder-slate-600 focus:outline-none"
                  />
                  <p className="text-[11px] text-slate-400 text-center">
                    {isAr
                      ? 'يتم التفعيل وربطه بحسابك تلقائياً فور إدخال الكود الصحيح'
                      : 'Activates and binds to your account automatically'}
                  </p>
                </div>

                {errorMsg && (
                  <div className="rounded-xl bg-rose-500/12 border border-rose-500/35 px-3.5 py-2.5 text-xs text-rose-200 text-center">
                    {errorMsg}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || !code.trim()}
                  className="w-full h-11 rounded-xl accent-gradient-bg text-[#04120F] text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-45 cursor-pointer"
                >
                  {submitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Unlock className="w-4 h-4" />
                  )}
                  <span>
                    {submitting
                      ? isAr
                        ? 'جاري التفعيل التلقائي...'
                        : 'Activating...'
                      : isAr
                        ? 'تفعيل الآن'
                        : 'Activate Now'}
                  </span>
                </button>
              </form>

          {/* Direct Customer-to-Owner WhatsApp Activation Request */}
          <div className="pt-4 border-t border-white/[0.08] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-white flex items-center gap-1.5">
                <MessageCircle className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  {isAr ? 'ليس لديك كود؟ اطلب التفعيل عبر واتساب' : 'Need a code? Request via WhatsApp'}
                </span>
              </p>
              {requestRef && (
                <span className="font-code text-[10px] text-slate-400 tabular-nums" dir="ltr">
                  {requestRef}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder={isAr ? 'اسمك (اختياري)...' : 'Your name (optional)...'}
                className="h-10 px-3 rounded-xl bg-[#05080F] border border-white/[0.1] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-emerald-400/50"
              />

              <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#05080F] border border-white/[0.1] p-0.5">
                <button
                  type="button"
                  onClick={() => setRequestedPlan('permanent')}
                  className={`h-8 rounded-lg text-[11px] font-semibold cursor-pointer ${
                    requestedPlan === 'permanent'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {isAr ? 'دائم' : 'Lifetime'}
                </button>
                <button
                  type="button"
                  onClick={() => setRequestedPlan('monthly')}
                  className={`h-8 rounded-lg text-[11px] font-semibold cursor-pointer ${
                    requestedPlan === 'monthly'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {isAr ? '30 يوم' : '30 Days'}
                </button>
              </div>
            </div>

            <a
              href={requestWhatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[44px] px-4 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-[0_8px_22px_rgba(22,163,74,0.28)] transition-colors"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>
                {isAr
                  ? 'طلب كود التفعيل عبر واتساب مباشرة'
                  : 'Request Activation Code on WhatsApp'}
              </span>
            </a>

            <p className="text-[11px] text-slate-400 text-center leading-relaxed">
              {isAr
                ? 'سيفتح الواتساب مباشرة مع الإدارة لإرسال كود التفعيل أو رابط التفعيل الفوري لك.'
                : 'Opens a direct WhatsApp chat with support to receive your activation code.'}
            </p>
          </div>
              </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Admin Codes Manager Panel (Used inside DevDashboard & Published Admin Modal)
// ============================================================================

interface AdminCodesPanelProps {
  lang: AppLanguage;
  isDevMode?: boolean;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export function AdminCodesPanel({lang, isDevMode = false, onNotify}: AdminCodesPanelProps) {
  const isAr = lang === 'ar';
  const [status, setStatus] = useState<StudioAdminStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [authBusy, setAuthBusy] = useState(false);

  const [codes, setCodes] = useState<StudioAdminCodeRecord[]>([]);
  const [creating, setCreating] = useState(false);
  const [plan, setPlan] = useState<ActivationPlan>('permanent');
  const [note, setNote] = useState('');
  const [maxUses, setMaxUses] = useState(1);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [latestCreated, setLatestCreated] = useState<StudioAdminCodeRecord | null>(null);
  const [ownerWhatsapp, setOwnerWhatsapp] = useState<string>(DEFAULT_OWNER_WHATSAPP);
  const [editingWhatsapp, setEditingWhatsapp] = useState(false);
  const [whatsappInput, setWhatsappInput] = useState(DEFAULT_OWNER_WHATSAPP);
  const [savingWhatsapp, setSavingWhatsapp] = useState(false);
  const [adminUser, setAdminUser] = useState<User | null>(() => auth.currentUser);
  const [showLegacyPasscode, setShowLegacyPasscode] = useState(false);
  const [syncingCloud, setSyncingCloud] = useState(false);
  const [cloudAuthOpen, setCloudAuthOpen] = useState(false);
  const [isDelegatedAdmin, setIsDelegatedAdmin] = useState(false);
  const [codesError, setCodesError] = useState<string | null>(null);
  const [refreshingCodes, setRefreshingCodes] = useState(false);

  const isFirebaseVerifiedAdmin = isFirebaseAdminUser(adminUser) || isDelegatedAdmin;
  const unsyncedCodes = useMemo(
    () => codes.filter((c) => c.syncedToFirestore === false),
    [codes],
  );
  const codesSummary = useMemo(() => {
    let available = 0;
    let activated = 0;
    for (const c of codes) {
      if (c.revoked) continue;
      if (c.uses > 0) activated += 1;
      if (c.uses < c.maxUses) available += 1;
    }
    return {total: codes.length, available, activated};
  }, [codes]);

  useEffect(() => {
    const unsub = onFirebaseAuthStateChanged((u) => {
      setAdminUser(u);
      if (u) {
        void checkIsFirebaseAdmin(u).then(setIsDelegatedAdmin);
      } else {
        setIsDelegatedAdmin(false);
      }
    });
    return unsub;
  }, []);

  const loadCodes = useCallback(async () => {
    setRefreshingCodes(true);
    setCodesError(null);
    try {
      const list = await listStudioAdminCodes();
      setCodes(list);
    } catch (err) {
      setCodesError(err instanceof Error ? err.message : isAr ? 'تعذر جلب الأكواد' : 'Failed to load codes');
    } finally {
      setRefreshingCodes(false);
    }
  }, [isAr]);

  const hydrate = useCallback(async () => {
    setLoading(true);
    try {
      let st = await fetchStudioAdminStatus();
      const firebaseIsAdmin = auth.currentUser ? await checkIsFirebaseAdmin(auth.currentUser) : false;
      if (firebaseIsAdmin) {
        setIsDelegatedAdmin(true);
      }
      if (!st.authenticated && firebaseIsAdmin && auth.currentUser) {
        try {
          const token = await auth.currentUser.getIdToken();
          await loginStudioAdminWithFirebaseToken(token);
          st = await fetchStudioAdminStatus();
        } catch {
          // Fall through to dev session or direct Firebase Admin Firestore mode
        }
      }
      if ((isDevMode || st.isDevEnv) && (firebaseIsAdmin || isInMemoryAdminAuthenticated()) && !st.authenticated) {
        const ok = await obtainDevAdminSession();
        if (ok) {
          st = await fetchStudioAdminStatus();
        }
      }
      setStatus(st);
      const resolvedPhone = st.whatsappPhone || DEFAULT_OWNER_WHATSAPP;
      setOwnerWhatsapp(resolvedPhone);
      setWhatsappInput(resolvedPhone);
      if (st.authenticated || firebaseIsAdmin) {
        await loadCodes();
      }
    } finally {
      setLoading(false);
    }
  }, [isDevMode, loadCodes]);

  useEffect(() => {
    void hydrate();
  }, [hydrate, adminUser?.uid, isDelegatedAdmin]);

  const handleBootstrap = async (e: FormEvent) => {
    e.preventDefault();
    if (passcodeInput.trim().length < 6) {
      onNotify(
        'error',
        isAr ? 'يجب أن تكون كلمة المرور 6 أحرف على الأقل' : 'Passcode must be at least 6 characters',
      );
      return;
    }
    if (passcodeInput !== confirmPasscode) {
      onNotify('error', isAr ? 'كلمتا المرور غير متطابقتين' : 'Passcodes do not match');
      return;
    }
    setAuthBusy(true);
    try {
      const msg = await bootstrapStudioAdminPasscode(passcodeInput);
      onNotify('success', msg);
      setPasscodeInput('');
      setConfirmPasscode('');
      await hydrate();
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Error');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    if (!passcodeInput.trim()) return;
    setAuthBusy(true);
    try {
      await loginStudioAdmin(passcodeInput);
      setPasscodeInput('');
      await hydrate();
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : isAr ? 'كلمة المرور غير صحيحة' : 'Invalid passcode',
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleCreateCode = async (e: FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    try {
      const res = await createStudioAdminCode({
        plan,
        note: note.trim() || undefined,
        maxUses,
      });
      setCodes((prev) => [res.record, ...prev]);
      setLatestCreated(res.record);
      setNote('');
      await copyToClipboard(res.record.code);
      setCopiedId(res.record.id);
      window.setTimeout(() => setCopiedId(null), 2000);
      if (res.syncedToFirestore) {
        onNotify(
          'success',
          isAr ? 'تم إنشاء الكود وحفظه في قاعدة البيانات ونسخه' : 'Code Created, Synced & Copied',
          res.record.code,
        );
      } else {
        onNotify(
          'info',
          isAr
            ? `تم إنشاء الكود (${res.record.code}) محلياً فقط — لم يُحفظ في Firebase`
            : `Code created locally only: ${res.record.code}`,
          res.syncError,
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'تعذر إنشاء الكود');
    } finally {
      setCreating(false);
    }
  };

  const handleSyncToCloud = async (targets: StudioAdminCodeRecord[]) => {
    if (syncingCloud || targets.length === 0) return;
    setSyncingCloud(true);
    try {
      const res = await syncCodesToFirestore(targets);
      if (res.syncedCodes.length > 0) {
        const syncedSet = new Set(res.syncedCodes);
        setCodes((prev) =>
          prev.map((c) => (syncedSet.has(c.code) ? {...c, syncedToFirestore: true} : c)),
        );
        onNotify(
          'success',
          isAr
            ? `تم حفظ ${res.syncedCodes.length} كود في قاعدة بيانات Firebase`
            : `Synced ${res.syncedCodes.length} code(s) to Firebase`,
        );
      }
      if (res.failedCount > 0) {
        onNotify(
          'error',
          isAr ? 'تعذر مزامنة بعض الأكواد مع Firebase' : 'Failed to sync some codes',
          res.syncError,
        );
      }
    } finally {
      setSyncingCloud(false);
    }
  };

  const handleSaveWhatsapp = async (e: FormEvent) => {
    e.preventDefault();
    if (savingWhatsapp) return;
    setSavingWhatsapp(true);
    try {
      const res = await updateStudioAdminWhatsapp(whatsappInput);
      setOwnerWhatsapp(res.whatsappPhone);
      setWhatsappInput(res.whatsappPhone);
      setEditingWhatsapp(false);
      onNotify(
        res.syncedToFirestore ? 'success' : 'info',
        res.syncedToFirestore ? res.message : `${res.message} (${res.syncError || 'محلي'})`,
        `+${res.whatsappPhone}`,
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'تعذر حفظ رقم الواتساب');
    } finally {
      setSavingWhatsapp(false);
    }
  };

  const buildPrivateWhatsappHref = (rec: StudioAdminCodeRecord) => {
    const autoLink =
      typeof window !== 'undefined'
        ? `${window.location.origin}/?code=${encodeURIComponent(rec.code)}`
        : '';
    const planLabel =
      rec.plan === 'monthly'
        ? isAr
          ? 'اشتراك شهري (30 يوم)'
          : '30 Days'
        : isAr
          ? 'تفعيل دائم (مدى الحياة)'
          : 'Permanent';
    const lines = [
      isAr ? 'كود تفعيل ستوديو الصيغ والتحويل:' : 'Effects Studio Activation Code:',
      `${rec.code}`,
      '',
      isAr ? `• الباقة: ${planLabel}` : `• Plan: ${planLabel}`,
      isAr ? `• عدد الأجهزة: ${rec.maxUses}` : `• Max Devices: ${rec.maxUses}`,
      rec.note ? (isAr ? `• العميل: ${rec.note}` : `• Note: ${rec.note}`) : null,
      autoLink ? (isAr ? `• رابط التفعيل التلقائي:\n${autoLink}` : `• Auto-Activation Link:\n${autoLink}`) : null,
    ].filter((x) => x !== null);
    return `https://wa.me/${ownerWhatsapp}?text=${encodeURIComponent(lines.join('\n'))}`;
  };

  const buildCustomerShareWhatsappHref = (rec: StudioAdminCodeRecord) => {
    const autoLink =
      typeof window !== 'undefined'
        ? `${window.location.origin}/?code=${encodeURIComponent(rec.code)}`
        : '';
    const lines = isAr
      ? [
          'أهلاً بك! إليك كود تفعيل ستوديو الصيغ والتحويل الخاص بك:',
          `${rec.code}`,
          '',
          autoLink ? `أو اضغط مباشرة على رابط التفعيل التلقائي:\n${autoLink}` : null,
        ].filter(Boolean)
      : [
          'Welcome! Here is your Effects Studio activation code:',
          `${rec.code}`,
          '',
          autoLink ? `Or click this direct auto-activation link:\n${autoLink}` : null,
        ].filter(Boolean);
    return `https://wa.me/?text=${encodeURIComponent(lines.join('\n'))}`;
  };

  const handleCopyCode = async (rec: StudioAdminCodeRecord, asLink = false) => {
    const text = asLink
      ? `${window.location.origin}/?code=${encodeURIComponent(rec.code)}`
      : rec.code;
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedId(`${rec.id}-${asLink ? 'link' : 'code'}`);
      onNotify(
        'success',
        asLink
          ? isAr
            ? 'تم نسخ رابط التفعيل التلقائي'
            : 'Auto-activation link copied'
          : isAr
            ? 'تم نسخ الكود'
            : 'Code copied',
      );
      window.setTimeout(() => setCopiedId(null), 1800);
    }
  };

  const handleToggleRevoke = async (rec: StudioAdminCodeRecord) => {
    try {
      const res = await toggleStudioAdminCodeRevoked(rec.id, !rec.revoked, rec.code);
      setCodes((prev) =>
        prev.map((c) => (c.id === rec.id ? {...c, revoked: !rec.revoked} : c)),
      );
      if (!res.syncedToFirestore && res.syncError) {
        onNotify('info', isAr ? 'تم التحديث محلياً فقط' : 'Updated locally only', res.syncError);
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'تعذر تحديث الكود');
    }
  };

  const handleDelete = async (rec: StudioAdminCodeRecord) => {
    try {
      const res = await deleteStudioAdminCode(rec.id, rec.code);
      setCodes((prev) => prev.filter((c) => c.id !== rec.id));
      if (latestCreated?.id === rec.id) setLatestCreated(null);
      if (!res.syncedToFirestore && res.syncError) {
        onNotify('info', isAr ? 'تم الحذف محلياً فقط' : 'Deleted locally only', res.syncError);
      } else {
        onNotify('info', isAr ? 'تم حذف الكود' : 'Code deleted');
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'تعذر حذف الكود');
    }
  };

  if (loading) {
    return (
      <div className="p-8 flex items-center justify-center gap-2 text-xs text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin text-[#2DD4BF]" />
        <span>{isAr ? 'جاري تحميل إدارة الأكواد...' : 'Loading activation manager...'}</span>
      </div>
    );
  }

  if (!status?.authenticated && !isFirebaseVerifiedAdmin) {
    return (
      <div className="rounded-2xl bg-[#0A101B] border border-white/[0.1] p-5 space-y-4 max-w-md mx-auto">
        {!showLegacyPasscode ? (
          <>
            <AuthFormView
              mode="admin"
              lang={lang}
              currentUser={adminUser}
              onSuccess={async (user) => {
                try {
                  if (user) {
                    const idToken = await user.getIdToken();
                    await loginStudioAdminWithFirebaseToken(idToken);
                  }
                  await hydrate();
                } catch (err) {
                  onNotify(
                    'error',
                    err instanceof Error ? err.message : 'تعذر دخول الإدارة',
                  );
                }
              }}
              onNotify={onNotify}
            />
            <button
              type="button"
              onClick={() => setShowLegacyPasscode(true)}
              className="w-full text-[11px] text-slate-400 hover:text-[#5EEAD4] text-center cursor-pointer"
            >
              {isAr ? 'أو الدخول بكلمة مرور الأكواد الاحتياطية' : 'Or sign in with backup admin passcode'}
            </button>
          </>
        ) : !status?.hasPasscode ? (
          <form onSubmit={handleBootstrap} className="space-y-4">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-5 h-5 text-[#2DD4BF] shrink-0" />
              <div>
                <h3 className="text-sm font-bold text-white">
                  {isAr ? 'إعداد كلمة مرور الإدارة لأول مرة' : 'First-Run Admin Setup'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  {isAr
                    ? 'عيّن كلمة مرور احتياطية لإدارة الأكواد'
                    : 'Set a backup admin passcode for activation codes'}
                </p>
              </div>
            </div>

            <div className="space-y-2.5">
              <input
                type="password"
                value={passcodeInput}
                onChange={(e) => setPasscodeInput(e.target.value)}
                placeholder={isAr ? 'كلمة المرور (6 أحرف فأكثر)' : 'Passcode (min 6 chars)'}
                className="w-full h-11 px-3.5 rounded-xl bg-[#05080F] border border-white/[0.12] text-sm text-white focus:outline-none focus:border-[#2DD4BF]"
              />
              <input
                type="password"
                value={confirmPasscode}
                onChange={(e) => setConfirmPasscode(e.target.value)}
                placeholder={isAr ? 'تأكيد كلمة المرور' : 'Confirm passcode'}
                className="w-full h-11 px-3.5 rounded-xl bg-[#05080F] border border-white/[0.12] text-sm text-white focus:outline-none focus:border-[#2DD4BF]"
              />
            </div>

            <button
              type="submit"
              disabled={authBusy}
              className="w-full h-11 rounded-xl accent-gradient-bg text-[#04120F] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {authBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
              <span>{isAr ? 'حفظ والدخول لإدارة الأكواد' : 'Save & Open Manager'}</span>
            </button>
            <button
              type="button"
              onClick={() => setShowLegacyPasscode(false)}
              className="w-full text-[11px] text-slate-400 hover:text-white cursor-pointer"
            >
              {isAr ? 'العودة لتسجيل الدخول بالبريد وكلمة المرور' : 'Back to Email & Password Login'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleLogin} className="space-y-4">
            <div className="flex items-center gap-2.5">
              <Lock className="w-5 h-5 text-[#2DD4BF] shrink-0" />
              <div>
                <h3 className="text-sm font-bold text-white">
                  {isAr ? 'دخول الإدارة — أكواد التفعيل' : 'Admin Login — Activation Codes'}
                </h3>
                <p className="text-[11px] text-slate-400">
                  {isAr
                    ? 'أدخل كلمة مرور الإدارة لإنشاء ونسخ أكواد التفعيل'
                    : 'Enter admin passcode to create and manage codes'}
                </p>
              </div>
            </div>

            <input
              type="password"
              value={passcodeInput}
              onChange={(e) => setPasscodeInput(e.target.value)}
              placeholder={isAr ? 'كلمة مرور الإدارة...' : 'Admin passcode...'}
              autoFocus
              className="w-full h-11 px-3.5 rounded-xl bg-[#05080F] border border-white/[0.12] text-sm text-white focus:outline-none focus:border-[#2DD4BF]"
            />

            <button
              type="submit"
              disabled={authBusy || !passcodeInput.trim()}
              className="w-full h-11 rounded-xl accent-gradient-bg text-[#04120F] text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
            >
              {authBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Unlock className="w-4 h-4" />}
              <span>{isAr ? 'دخول' : 'Unlock'}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowLegacyPasscode(false)}
              className="w-full text-[11px] text-slate-400 hover:text-white cursor-pointer"
            >
              {isAr ? 'العودة لتسجيل الدخول بالبريد وكلمة المرور' : 'Back to Email & Password Login'}
            </button>
          </form>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Firebase Cloud Sync Status Banner */}
      {isFirebaseVerifiedAdmin ? (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs min-w-0">
            <Cloud className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="text-emerald-200 font-semibold">
              {isAr
                ? 'متصل بقاعدة بيانات Firebase (ahmed-effects) — الأكواد تُحفظ سحابياً للعملاء'
                : 'Connected to Firebase (ahmed-effects) — codes sync to cloud'}
            </span>
          </div>
          {unsyncedCodes.length > 0 && (
            <button
              type="button"
              disabled={syncingCloud}
              onClick={() => void handleSyncToCloud(unsyncedCodes)}
              className="h-8 px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#04120F] text-[11px] font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {syncingCloud ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>
                {isAr
                  ? `مزامنة ${unsyncedCodes.length} كود إلى Firebase`
                  : `Sync ${unsyncedCodes.length} to Cloud`}
              </span>
            </button>
          )}
        </div>
      ) : (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-3.5 py-3 space-y-2.5">
          <div className="flex items-start gap-2 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-bold">
                {isAr
                  ? 'الأكواد الحالية تُحفظ محلياً فقط — سجّل دخول Firebase الإدارة للمزامنة السحابية'
                  : 'Codes save locally only — sign in with Firebase Admin to sync to cloud'}
              </p>
              <p className="text-[11px] text-amber-200/80">
                {isAr
                  ? 'لكي يستطيع العميل تسجيل الدخول وتفعيل الكود من أي جهاز، يجب حفظ الكود في قاعدة البيانات بحساب الإدارة.'
                  : 'Customers can redeem codes from any device once synced with your admin account.'}
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setCloudAuthOpen((v) => !v)}
              className="h-8 px-3 rounded-lg bg-amber-400 hover:bg-amber-300 text-[#04120F] text-[11px] font-extrabold cursor-pointer"
            >
              {cloudAuthOpen
                ? isAr
                  ? 'إخفاء نموذج الدخول'
                  : 'Hide Login'
                : isAr
                  ? `ربط حساب الإدارة السحابي (${ADMIN_EMAIL})`
                  : `Connect Firebase Admin (${ADMIN_EMAIL})`}
            </button>
            {cloudAuthOpen && (
              <div className="rounded-xl bg-[#05080F] border border-white/[0.1] p-3.5">
                <AuthFormView
                  mode="admin"
                  lang={lang}
                  currentUser={adminUser}
                  onSuccess={async (user) => {
                    setCloudAuthOpen(false);
                    if (user) setAdminUser(user);
                    await hydrate();
                  }}
                  onNotify={onNotify}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Linked Owner WhatsApp Number Bar */}
      <div className="rounded-xl bg-[#0A101B] border border-emerald-500/25 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs min-w-0">
          <MessageCircle className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="text-slate-300">
            {isAr ? 'الواتساب الخاص المرتبط:' : 'Linked WhatsApp:'}
          </span>
          <span className="font-code font-bold text-emerald-300 tabular-nums" dir="ltr">
            +{ownerWhatsapp}
          </span>
        </div>

        {!editingWhatsapp ? (
          <button
            type="button"
            onClick={() => setEditingWhatsapp(true)}
            className="text-[11px] font-semibold text-slate-300 hover:text-white inline-flex items-center gap-1 cursor-pointer"
          >
            <Pencil className="w-3 h-3 text-[#2DD4BF]" />
            <span>{isAr ? 'تعديل الرقم' : 'Edit'}</span>
          </button>
        ) : (
          <form onSubmit={handleSaveWhatsapp} className="flex items-center gap-1.5 w-full sm:w-auto">
            <input
              type="tel"
              dir="ltr"
              value={whatsappInput}
              onChange={(e) => setWhatsappInput(e.target.value)}
              placeholder="201027633072"
              className="h-8 w-36 px-2.5 rounded-lg bg-[#05080F] border border-white/[0.15] font-code text-xs text-white focus:outline-none focus:border-emerald-400"
            />
            <button
              type="submit"
              disabled={savingWhatsapp}
              className="h-8 px-2.5 rounded-lg bg-emerald-500 text-[#04120F] text-[11px] font-bold cursor-pointer disabled:opacity-50"
            >
              {isAr ? 'حفظ' : 'Save'}
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingWhatsapp(false);
                setWhatsappInput(ownerWhatsapp);
              }}
              className="h-8 px-2 rounded-lg bg-white/[0.06] text-[11px] text-slate-300 cursor-pointer"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
          </form>
        )}
      </div>

      {/* Generator Bar */}
      <form
        onSubmit={handleCreateCode}
        className="rounded-2xl bg-[#0A101B] border border-[#2DD4BF]/25 p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#2DD4BF]" />
            <h3 className="text-sm font-bold text-white">
              {isAr ? 'توليد كود تفعيل جديد' : 'Generate Activation Code'}
            </h3>
          </div>

          <button
            type="button"
            onClick={() => {
              clearInMemoryAdminToken();
              void signOutFirebase();
              void hydrate();
            }}
            className="text-[11px] text-slate-400 hover:text-white cursor-pointer"
          >
            {isAr ? 'قفل الجلسة' : 'Lock Session'}
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={isAr ? 'اسم العميل أو ملاحظة (اختياري)...' : 'Customer note (optional)...'}
            className="sm:col-span-5 h-10 px-3 rounded-xl bg-[#05080F] border border-white/[0.1] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#2DD4BF]"
          />

          <select
            value={plan}
            onChange={(e) => setPlan(e.target.value as ActivationPlan)}
            className="sm:col-span-3 h-10 px-2.5 rounded-xl bg-[#05080F] border border-white/[0.1] text-xs text-slate-200 focus:outline-none focus:border-[#2DD4BF] cursor-pointer"
          >
            <option value="permanent">{isAr ? 'تفعيل دائم (مدى الحياة)' : 'Permanent'}</option>
            <option value="monthly">{isAr ? 'اشتراك شهري (30 يوم)' : '30 Days'}</option>
          </select>

          <select
            value={maxUses}
            onChange={(e) => setMaxUses(Number(e.target.value))}
            className="sm:col-span-2 h-10 px-2.5 rounded-xl bg-[#05080F] border border-white/[0.1] text-xs text-slate-200 focus:outline-none focus:border-[#2DD4BF] cursor-pointer"
          >
            <option value={1}>{isAr ? 'جهاز واحد' : '1 Device'}</option>
            <option value={3}>{isAr ? '3 أجهزة' : '3 Devices'}</option>
            <option value={10}>{isAr ? '10 أجهزة' : '10 Devices'}</option>
          </select>

          <button
            type="submit"
            disabled={creating}
            className="sm:col-span-2 h-10 px-4 rounded-xl accent-gradient-bg text-[#04120F] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-4 h-4" />}
            <span>{isAr ? 'إنشاء ونسخ' : 'Generate'}</span>
          </button>
        </div>

        {/* Instant Private WhatsApp Dispatch Banner for Newly Created Code */}
        {latestCreated && (
          <div className="rounded-xl bg-[#061812] border border-emerald-500/35 p-3 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-emerald-300">
                  {isAr ? 'الكود جاهز! أرسله إلى واتسابك الخاص أو للعميل مباشرة:' : 'Code ready! Send to your WhatsApp or forward to customer:'}
                </p>
                <p className="font-code text-sm font-bold text-white mt-0.5" dir="ltr">
                  {latestCreated.code}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <a
                href={buildPrivateWhatsappHref(latestCreated)}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[40px] px-3 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>{isAr ? 'إرسال إلى واتسابي الخاص' : 'Send to My WhatsApp'}</span>
              </a>

              <a
                href={buildCustomerShareWhatsappHref(latestCreated)}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[40px] px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] border border-white/[0.12] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Send className="w-3.5 h-3.5 text-[#2DD4BF] shrink-0" />
                <span>{isAr ? 'توجيه للعميل عبر واتساب' : 'Forward to Customer'}</span>
              </a>
            </div>
          </div>
        )}

        <p className="text-[11px] text-slate-400">
          {isAr
            ? 'عند إرسال الكود أو رابط التفعيل التلقائي للمستخدم، يتم تفعيله فورياً ويظل مفعّلاً بشكل دائم لتحويل وتصدير جميع الصيغ.'
            : 'Sharing the code or direct activation link automatically activates the user permanently.'}
        </p>
      </form>

      {/* Codes Summary & Refresh Bar */}
      <div className="rounded-xl bg-[#0A101B] border border-white/[0.08] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-bold text-white inline-flex items-center gap-1.5">
            <KeyRound className="w-3.5 h-3.5 text-[#2DD4BF]" />
            <span>{isAr ? 'سجل أكواد التفعيل' : 'Activation Codes'}</span>
          </span>
          <span className="font-code text-[11px] text-slate-400">
            {isAr
              ? `الإجمالي: ${codesSummary.total} · متاح: ${codesSummary.available} · مفعّل: ${codesSummary.activated}`
              : `Total: ${codesSummary.total} · Ready: ${codesSummary.available} · Active: ${codesSummary.activated}`}
          </span>
        </div>

        <button
          type="button"
          disabled={refreshingCodes}
          onClick={() => void loadCodes()}
          className="h-8 px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#2DD4BF] ${refreshingCodes ? 'animate-spin' : ''}`} />
          <span>{isAr ? 'تحديث الأكواد' : 'Refresh'}</span>
        </button>
      </div>

      {codesError && (
        <div className="rounded-xl bg-rose-500/12 border border-rose-500/35 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-200">
          <span>{codesError}</span>
          <button
            type="button"
            onClick={() => void loadCodes()}
            className="h-7 px-3 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 font-semibold text-rose-100 cursor-pointer"
          >
            {isAr ? 'إعادة المحاولة' : 'Retry'}
          </button>
        </div>
      )}

      {/* Codes List */}
      <div className="space-y-2">
        {codes.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/[0.12] bg-[#0A101B] p-8 text-center text-xs text-slate-400">
            {refreshingCodes
              ? isAr
                ? 'جاري تحميل أكواد التفعيل...'
                : 'Loading activation codes...'
              : isAr
                ? 'لم يتم إنشاء أكواد تفعيل بعد. اضغط "إنشاء ونسخ" لتوليد أول كود.'
                : 'No activation codes yet. Click Generate to create one.'}
          </div>
        ) : (
          codes.map((rec) => {
            const exhausted = rec.uses >= rec.maxUses;
            const statusText = rec.revoked
              ? isAr
                ? 'معطّل'
                : 'Revoked'
              : rec.uses > 0
                ? isAr
                  ? `مفعّل (${rec.uses}/${rec.maxUses})`
                  : `Activated (${rec.uses}/${rec.maxUses})`
                : isAr
                  ? `متاح (0/${rec.maxUses})`
                  : `Ready (0/${rec.maxUses})`;

            return (
              <div
                key={rec.id}
                className={`rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  rec.revoked
                    ? 'bg-[#080B13] border-rose-500/25 opacity-70'
                    : exhausted
                      ? 'bg-[#0A101B] border-white/[0.08]'
                      : 'bg-[#0B1620] border-[#2DD4BF]/30'
                }`}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-code text-sm font-bold text-[#5EEAD4]" dir="ltr">
                      {rec.code}
                    </span>
                    <span className="text-[11px] text-slate-400">·</span>
                    <span
                      className={`text-[11px] font-semibold ${
                        rec.revoked
                          ? 'text-rose-300'
                          : rec.uses > 0
                            ? 'text-emerald-300'
                            : 'text-amber-300'
                      }`}
                    >
                      {statusText}
                    </span>
                    <span className="text-[11px] text-slate-500">·</span>
                    <span className="text-[11px] text-slate-300">
                      {rec.plan === 'monthly'
                        ? isAr
                          ? 'شهري 30 يوم'
                          : '30 Days'
                        : isAr
                          ? 'دائم'
                          : 'Permanent'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
                    {rec.note && <span className="text-slate-200 font-medium">{rec.note}</span>}
                    {rec.redeemedByEmail && (
                      <span className="font-code text-emerald-300" dir="ltr">
                        {rec.redeemedByEmail}
                      </span>
                    )}
                    {rec.syncedToFirestore === true && (
                      <span className="text-emerald-400 font-medium">
                        {isAr ? 'محفوظ في Firebase' : 'Synced'}
                      </span>
                    )}
                    {rec.syncedToFirestore === false && (
                      <span className="text-amber-300 font-medium">
                        {isAr ? 'محلي فقط' : 'Local only'}
                      </span>
                    )}
                    <span className="font-code" dir="ltr">
                      {new Date(rec.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto shrink-0">
                  <a
                    href={buildPrivateWhatsappHref(rec)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-9 px-3 rounded-lg bg-[#16A34A]/18 hover:bg-[#16A34A]/30 border border-emerald-500/40 text-xs font-bold text-emerald-300 inline-flex items-center gap-1.5 whitespace-nowrap"
                    title={isAr ? 'إرسال هذا الكود إلى واتسابك الخاص' : 'Send code to my WhatsApp'}
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>{isAr ? 'لواتسابي' : 'My WA'}</span>
                  </a>

                  <button
                    type="button"
                    onClick={() => void handleCopyCode(rec, false)}
                    className="h-9 px-3 rounded-lg bg-[#2DD4BF]/14 hover:bg-[#2DD4BF]/25 border border-[#2DD4BF]/35 text-xs font-semibold text-[#5EEAD4] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedId === rec.id || copiedId === `${rec.id}-code` ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{isAr ? 'نسخ الكود' : 'Copy'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCopyCode(rec, true)}
                    className="h-9 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                    title={isAr ? 'نسخ رابط التفعيل التلقائي المباشر' : 'Copy auto-activation link'}
                  >
                    {copiedId === `${rec.id}-link` ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Link2 className="w-3.5 h-3.5 text-[#2DD4BF]" />
                    )}
                    <span>{isAr ? 'رابط تلقائي' : 'Auto Link'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleToggleRevoke(rec)}
                    className="h-9 px-2.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] text-slate-300 hover:text-amber-300 cursor-pointer"
                    title={rec.revoked ? (isAr ? 'إعادة تفعيل' : 'Restore') : isAr ? 'تعطيل' : 'Revoke'}
                  >
                    {rec.revoked ? <RotateCcw className="w-3.5 h-3.5" /> : <Ban className="w-3.5 h-3.5" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleDelete(rec)}
                    className="h-9 px-2.5 rounded-lg bg-white/[0.05] hover:bg-rose-500/15 text-slate-400 hover:text-rose-400 cursor-pointer"
                    title={isAr ? 'حذف' : 'Delete'}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

// ============================================================================
// Modal Wrapper for Admin Codes Panel inside Effects Studio
// ============================================================================

interface AdminCodesModalProps {
  isOpen: boolean;
  lang: AppLanguage;
  isDevMode?: boolean;
  onClose: () => void;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

export function AdminCodesModal({
  isOpen,
  lang,
  isDevMode,
  onClose,
  onNotify,
}: AdminCodesModalProps) {
  const isAr = lang === 'ar';
  const [tab, setTab] = useState<'codes' | 'users'>('codes');
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/85 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-3xl max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-[#070B14] border border-white/[0.12] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-white/[0.08] flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-[#2DD4BF]" />
            <h2 className="font-brand text-sm sm:text-base font-bold text-white">
              {isAr ? 'لوحة الإدارة — الأكواد والحسابات' : 'Admin Panel — Codes & Users'}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] rounded-xl text-slate-400 hover:text-white hover:bg-white/[0.06] flex items-center justify-center cursor-pointer"
            aria-label={isAr ? 'إغلاق' : 'Close'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 sm:px-5 py-2.5 border-b border-white/[0.07] bg-[#0A101B] flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setTab('codes')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
              tab === 'codes'
                ? 'accent-gradient-bg text-[#04120F]'
                : 'text-slate-300 hover:text-white bg-white/[0.04]'
            }`}
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>{isAr ? 'أكواد التفعيل' : 'Activation Codes'}</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
              tab === 'users'
                ? 'accent-gradient-bg text-[#04120F]'
                : 'text-slate-300 hover:text-white bg-white/[0.04]'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>{isAr ? 'الحسابات والأدمن' : 'Users & Admins'}</span>
          </button>
        </div>

        <div className="p-4 sm:p-5 overflow-y-auto flex-1">
          {tab === 'codes' ? (
            <AdminCodesPanel lang={lang} isDevMode={isDevMode} onNotify={onNotify} />
          ) : (
            <UsersAdminsPanel lang={lang} onNotify={onNotify} />
          )}
        </div>
      </div>
    </div>
  );
}
