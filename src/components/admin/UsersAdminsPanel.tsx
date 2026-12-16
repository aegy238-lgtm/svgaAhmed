import type {User} from 'firebase/auth';
import {
  AlertTriangle,
  Check,
  Crown,
  KeyRound,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldOff,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {type FormEvent, useCallback, useEffect, useMemo, useState} from 'react';
import {
  ADMIN_EMAIL,
  auth,
  checkIsFirebaseAdmin,
  isFirebaseAdminUser,
  onFirebaseAuthStateChanged,
  refreshFirebaseUser,
  resendFirebaseVerification,
} from '../../firebase';
import {
  deleteUserAccountFromFirestore,
  type FirestoreAdminRecord,
  type FirestoreUserAccount,
  grantAdminRoleInFirestore,
  listAdminUsersFromFirestore,
  listUserAccountsFromFirestore,
  revokeAdminRoleInFirestore,
} from '../../services/firebaseSync';
import type {AppLanguage} from '../../types/gift';
import {AuthFormView} from '../auth/AuthFormView';

interface UsersAdminsPanelProps {
  lang: AppLanguage;
  onNotify: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

function formatSyncError(err: unknown, isAr: boolean): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  try {
    const parsed = JSON.parse(raw) as {
      error?: string;
      authInfo?: {userId?: string | null; emailVerified?: boolean | null};
    };
    const msg = (parsed.error || raw).toLowerCase();
    if (!parsed.authInfo?.userId) {
      return isAr
        ? 'سجّل الدخول بحساب الإدارة لعرض الحسابات وتعيين الأدمن'
        : 'Sign in with an admin account to manage users';
    }
    if (msg.includes('permission') || msg.includes('insufficient')) {
      return isAr
        ? 'صلاحيات Firestore رفضت العملية — تأكد من نشر قواعد الأمان وتأكيد بريد الإدارة'
        : 'Firestore permission denied — publish rules and verify admin email';
    }
    return parsed.error || raw;
  } catch {
    return raw || (isAr ? 'تعذر الاتصال بقاعدة البيانات' : 'Database error');
  }
}

export function UsersAdminsPanel({lang, onNotify}: UsersAdminsPanelProps) {
  const isAr = lang === 'ar';
  const [firebaseUser, setFirebaseUser] = useState<User | null>(() => auth.currentUser);
  const [hasAdminAccess, setHasAdminAccess] = useState<boolean>(() =>
    isFirebaseAdminUser(auth.currentUser),
  );
  const [checkingAuth, setCheckingAuth] = useState(true);

  const [users, setUsers] = useState<FirestoreUserAccount[]>([]);
  const [admins, setAdmins] = useState<FirestoreAdminRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'admins' | 'subscribed'>('all');
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [confirmDeleteUid, setConfirmDeleteUid] = useState<string | null>(null);

  const [manualOpen, setManualOpen] = useState(false);
  const [manualEmail, setManualEmail] = useState('');
  const [manualUid, setManualUid] = useState('');
  const [manualName, setManualName] = useState('');
  const [addingManual, setAddingManual] = useState(false);
  const [verifyBusy, setVerifyBusy] = useState(false);

  useEffect(() => {
    const unsub = onFirebaseAuthStateChanged((u) => {
      setFirebaseUser(u);
    });
    return unsub;
  }, []);

  const loadData = useCallback(async () => {
    setCheckingAuth(true);
    const current = auth.currentUser;
    const ok = await checkIsFirebaseAdmin(current);
    setHasAdminAccess(ok);
    setCheckingAuth(false);

    if (!ok || !current) {
      setUsers([]);
      setAdmins([]);
      return;
    }

    if (isFirebaseAdminUser(current) && !current.emailVerified) {
      setLoadError(
        isAr
          ? 'يرجى تأكيد بريد الإدارة الرئيسي للوصول إلى قوائم الحسابات والأدمن في Firebase'
          : 'Please verify owner email to list users and admins in Firestore',
      );
      return;
    }

    setLoading(true);
    setLoadError(null);
    try {
      const [userList, adminList] = await Promise.all([
        listUserAccountsFromFirestore(),
        listAdminUsersFromFirestore(),
      ]);
      setUsers(userList);
      setAdmins(adminList);
    } catch (err) {
      setLoadError(formatSyncError(err, isAr));
    } finally {
      setLoading(false);
    }
  }, [isAr]);

  useEffect(() => {
    void loadData();
  }, [loadData, firebaseUser?.uid, firebaseUser?.emailVerified]);

  const adminByUid = useMemo(() => {
    const map = new Map<string, FirestoreAdminRecord>();
    for (const a of admins) {
      map.set(a.uid, a);
    }
    return map;
  }, [admins]);

  // Combine registered users + any admins that might not have a users/{uid} doc yet
  const mergedAccounts = useMemo(() => {
    const byUid = new Map<
      string,
      {
        uid: string;
        email: string;
        displayName: string | null;
        activeCode: string | null;
        plan: 'permanent' | 'monthly' | null;
        expiresAt: string | null;
        createdAt: string;
        isPrimaryOwner: boolean;
        isAdmin: boolean;
        adminRecord?: FirestoreAdminRecord;
        hasUserDoc: boolean;
      }
    >();

    for (const u of users) {
      const isPrimaryOwner = u.email.trim().toLowerCase() === ADMIN_EMAIL.toLowerCase();
      const adm = adminByUid.get(u.uid);
      byUid.set(u.uid, {
        uid: u.uid,
        email: u.email,
        displayName: u.displayName,
        activeCode: u.activeCode,
        plan: u.plan,
        expiresAt: u.expiresAt,
        createdAt: u.createdAt,
        isPrimaryOwner,
        isAdmin: isPrimaryOwner || Boolean(adm),
        adminRecord: adm,
        hasUserDoc: true,
      });
    }

    for (const a of admins) {
      if (!byUid.has(a.uid)) {
        const isPrimaryOwner = a.email.trim().toLowerCase() === ADMIN_EMAIL.toLowerCase();
        byUid.set(a.uid, {
          uid: a.uid,
          email: a.email,
          displayName: a.displayName,
          activeCode: null,
          plan: null,
          expiresAt: null,
          createdAt: a.createdAt,
          isPrimaryOwner,
          isAdmin: true,
          adminRecord: a,
          hasUserDoc: false,
        });
      }
    }

    return Array.from(byUid.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  }, [admins, adminByUid, users]);

  const filteredAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return mergedAccounts.filter((acc) => {
      if (filterMode === 'admins' && !acc.isAdmin) return false;
      if (filterMode === 'subscribed' && !acc.activeCode) return false;
      if (!q) return true;
      return (
        acc.email.toLowerCase().includes(q) ||
        (acc.displayName || '').toLowerCase().includes(q) ||
        acc.uid.toLowerCase().includes(q) ||
        (acc.activeCode || '').toLowerCase().includes(q)
      );
    });
  }, [filterMode, mergedAccounts, searchQuery]);

  const statsSummary = useMemo(() => {
    return {
      total: mergedAccounts.length,
      admins: mergedAccounts.filter((a) => a.isAdmin).length,
      subscribed: mergedAccounts.filter((a) => Boolean(a.activeCode)).length,
    };
  }, [mergedAccounts]);

  const handleToggleAdmin = async (acc: (typeof mergedAccounts)[number]) => {
    if (acc.isPrimaryOwner) return;
    if (firebaseUser?.uid === acc.uid && acc.isAdmin) {
      onNotify(
        'error',
        isAr ? 'لا يمكنك إزالة صلاحية الأدمن عن نفسك' : 'You cannot remove your own admin role',
      );
      return;
    }

    setBusyUid(acc.uid);
    try {
      if (acc.isAdmin) {
        await revokeAdminRoleInFirestore(acc.uid);
        setAdmins((prev) => prev.filter((a) => a.uid !== acc.uid));
        onNotify(
          'info',
          isAr ? 'تم إزالة صلاحية الأدمن عن الحساب' : 'Admin role revoked',
          acc.email,
        );
      } else {
        const granted = await grantAdminRoleInFirestore(
          {uid: acc.uid, email: acc.email, displayName: acc.displayName},
          firebaseUser?.email || ADMIN_EMAIL,
        );
        setAdmins((prev) => [granted, ...prev.filter((a) => a.uid !== acc.uid)]);
        onNotify(
          'success',
          isAr ? 'تم تعيين الحساب كأدمن بنجاح' : 'Account appointed as Admin',
          acc.email,
        );
      }
    } catch (err) {
      onNotify('error', formatSyncError(err, isAr));
    } finally {
      setBusyUid(null);
    }
  };

  const handleDeleteAccount = async (acc: (typeof mergedAccounts)[number]) => {
    if (acc.isPrimaryOwner) return;
    if (firebaseUser?.uid === acc.uid) {
      onNotify('error', isAr ? 'لا يمكنك حذف حسابك الحالي أثناء تسجيل الدخول' : 'Cannot delete current session');
      return;
    }

    setBusyUid(acc.uid);
    try {
      if (acc.hasUserDoc) {
        await deleteUserAccountFromFirestore(acc.uid);
      } else if (acc.isAdmin) {
        await revokeAdminRoleInFirestore(acc.uid);
      }
      setUsers((prev) => prev.filter((u) => u.uid !== acc.uid));
      setAdmins((prev) => prev.filter((a) => a.uid !== acc.uid));
      setConfirmDeleteUid(null);
      onNotify(
        'success',
        isAr ? 'تم حذف الحساب وصلاحياته من قاعدة البيانات' : 'Account removed from database',
        acc.email,
      );
    } catch (err) {
      onNotify('error', formatSyncError(err, isAr));
    } finally {
      setBusyUid(null);
    }
  };

  const handleManualAddAdmin = async (e: FormEvent) => {
    e.preventDefault();
    if (addingManual) return;
    const cleanUid = manualUid.trim();
    const cleanEmail = manualEmail.trim();
    if (!cleanUid || !cleanEmail) {
      onNotify(
        'error',
        isAr ? 'أدخل معرّف المستخدم (UID) والبريد الإلكتروني' : 'Enter User UID and Email',
      );
      return;
    }
    setAddingManual(true);
    try {
      const granted = await grantAdminRoleInFirestore(
        {uid: cleanUid, email: cleanEmail, displayName: manualName.trim() || null},
        firebaseUser?.email || ADMIN_EMAIL,
      );
      setAdmins((prev) => [granted, ...prev.filter((a) => a.uid !== granted.uid)]);
      setManualEmail('');
      setManualUid('');
      setManualName('');
      setManualOpen(false);
      onNotify(
        'success',
        isAr ? 'تم تعيين الحساب كأدمن بنجاح' : 'Admin granted successfully',
        granted.email,
      );
    } catch (err) {
      onNotify('error', formatSyncError(err, isAr));
    } finally {
      setAddingManual(false);
    }
  };

  if (checkingAuth) {
    return (
      <div className="p-8 flex items-center justify-center gap-2 text-xs text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin text-[#2DD4BF]" />
        <span>{isAr ? 'جاري التحقق من صلاحية الإدارة...' : 'Checking admin permissions...'}</span>
      </div>
    );
  }

  if (!firebaseUser || !hasAdminAccess) {
    return (
      <div className="max-w-md mx-auto rounded-2xl bg-[#0A101B] border border-white/[0.1] p-5 space-y-4">
        <AuthFormView
          mode="admin"
          lang={lang}
          currentUser={firebaseUser}
          title={isAr ? 'دخول الإدارة لعرض الحسابات وتعيين الأدمن' : 'Admin Sign-In for User Management'}
          subtitle={
            isAr
              ? 'سجّل الدخول بحساب الإدارة لعرض جميع الحسابات المسجلة وتعيين الأدمن أو حذف الحسابات'
              : 'Sign in with your admin account to view users, assign admins, or remove accounts'
          }
          onSuccess={() => void loadData()}
          onNotify={onNotify}
        />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Verification Warning for Super Admin if email isn't verified yet */}
      {isFirebaseAdminUser(firebaseUser) && !firebaseUser.emailVerified && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-4 py-3 space-y-2.5">
          <div className="flex items-start gap-2 text-xs text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold">
                {isAr
                  ? 'يرجى تأكيد بريد الإدارة للتحكم الكامل في الحسابات وتعيين الأدمن'
                  : 'Verify owner email for full user & admin management'}
              </p>
              <p className="text-[11px] text-amber-200/80 mt-0.5">
                {isAr
                  ? `افتح رابط التأكيد المرسل إلى ${firebaseUser.email} ثم اضغط تحديث.`
                  : `Confirm the verification email sent to ${firebaseUser.email} then click Refresh.`}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={verifyBusy}
              onClick={async () => {
                setVerifyBusy(true);
                try {
                  await resendFirebaseVerification(firebaseUser);
                  onNotify('success', isAr ? 'تم إرسال رابط التأكيد' : 'Verification email sent');
                } catch (err) {
                  onNotify('error', err instanceof Error ? err.message : 'Error');
                } finally {
                  setVerifyBusy(false);
                }
              }}
              className="h-8 px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-[11px] font-semibold text-white cursor-pointer"
            >
              {isAr ? 'إرسال رابط التأكيد' : 'Send Link'}
            </button>
            <button
              type="button"
              disabled={verifyBusy}
              onClick={async () => {
                setVerifyBusy(true);
                try {
                  const updated = await refreshFirebaseUser(firebaseUser);
                  setFirebaseUser(updated);
                  await loadData();
                } finally {
                  setVerifyBusy(false);
                }
              }}
              className="h-8 px-3 rounded-lg accent-gradient-bg text-[#04120F] text-[11px] font-extrabold cursor-pointer"
            >
              {isAr ? 'تم التأكيد — تحديث' : 'Verified — Refresh'}
            </button>
          </div>
        </div>
      )}

      {/* Summary & Toolbar */}
      <div className="rounded-2xl bg-[#0A101B] border border-white/[0.08] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-[#2DD4BF]/15 border border-[#2DD4BF]/35 text-[#2DD4BF] flex items-center justify-center shrink-0">
              <Users className="w-4 h-4" />
            </span>
            <div>
              <h3 className="text-sm font-bold text-white">
                {isAr ? 'الحسابات المسجلة وصلاحيات الأدمن' : 'Registered Accounts & Admins'}
              </h3>
              <p className="text-[11px] text-slate-400">
                {isAr
                  ? `الإجمالي: ${statsSummary.total} · الأدمن: ${statsSummary.admins} · المشتركون: ${statsSummary.subscribed}`
                  : `Total: ${statsSummary.total} · Admins: ${statsSummary.admins} · Subscribed: ${statsSummary.subscribed}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setManualOpen((v) => !v)}
              className="h-9 px-3 rounded-lg bg-[#2DD4BF]/15 hover:bg-[#2DD4BF]/25 border border-[#2DD4BF]/35 text-xs font-semibold text-[#5EEAD4] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{isAr ? 'تعيين أدمن بالـ UID' : 'Add Admin by UID'}</span>
            </button>

            <button
              type="button"
              disabled={loading}
              onClick={() => void loadData()}
              className="h-9 px-3 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{isAr ? 'تحديث' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {/* Manual Grant Admin Form */}
        {manualOpen && (
          <form
            onSubmit={handleManualAddAdmin}
            className="rounded-xl bg-[#05080F] border border-[#2DD4BF]/25 p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-2"
          >
            <input
              type="email"
              dir="ltr"
              required
              value={manualEmail}
              onChange={(e) => setManualEmail(e.target.value)}
              placeholder={isAr ? 'البريد الإلكتروني للحساب...' : 'User email...'}
              className="sm:col-span-4 h-9 px-3 rounded-lg bg-[#0A101B] border border-white/[0.1] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#2DD4BF]"
            />
            <input
              type="text"
              dir="ltr"
              required
              value={manualUid}
              onChange={(e) => setManualUid(e.target.value)}
              placeholder={isAr ? 'معرّف Firebase UID...' : 'Firebase UID...'}
              className="sm:col-span-4 h-9 px-3 rounded-lg bg-[#0A101B] border border-white/[0.1] font-code text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#2DD4BF]"
            />
            <input
              type="text"
              value={manualName}
              onChange={(e) => setManualName(e.target.value)}
              placeholder={isAr ? 'الاسم (اختياري)' : 'Name (optional)'}
              className="sm:col-span-2 h-9 px-3 rounded-lg bg-[#0A101B] border border-white/[0.1] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#2DD4BF]"
            />
            <button
              type="submit"
              disabled={addingManual}
              className="sm:col-span-2 h-9 rounded-lg accent-gradient-bg text-[#04120F] text-xs font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
            >
              {addingManual ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              <span>{isAr ? 'حفظ' : 'Grant'}</span>
            </button>
          </form>
        )}

        {/* Search & Filter Row */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isAr ? 'ابحث بالبريد أو الاسم أو الكود أو الـ UID...' : 'Search email, name, code, or UID...'
              }
              className="w-full h-9 ps-9 pe-3 rounded-xl bg-[#05080F] border border-white/[0.1] text-xs text-white placeholder-slate-500 focus:outline-none focus:border-[#2DD4BF]"
            />
          </div>

          <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#05080F] border border-white/[0.1] p-1">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                filterMode === 'all' ? 'accent-gradient-bg text-[#04120F]' : 'text-slate-400 hover:text-white'
              }`}
            >
              {isAr ? 'الكل' : 'All'}
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('admins')}
              className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                filterMode === 'admins' ? 'bg-amber-400 text-[#04120F]' : 'text-slate-400 hover:text-white'
              }`}
            >
              {isAr ? 'الأدمن' : 'Admins'}
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('subscribed')}
              className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold cursor-pointer ${
                filterMode === 'subscribed'
                  ? 'bg-emerald-400 text-[#04120F]'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {isAr ? 'مشتركين' : 'Active'}
            </button>
          </div>
        </div>
      </div>

      {loadError && (
        <div className="rounded-xl bg-rose-500/12 border border-rose-500/35 px-4 py-3 text-xs text-rose-200">
          {loadError}
        </div>
      )}

      {/* Accounts List */}
      {loading && mergedAccounts.length === 0 ? (
        <div className="rounded-xl border border-white/[0.08] bg-[#0A101B] p-8 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin text-[#2DD4BF]" />
          <span>{isAr ? 'جاري تحميل الحسابات...' : 'Loading accounts...'}</span>
        </div>
      ) : filteredAccounts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-white/[0.12] bg-[#0A101B] p-8 text-center text-xs text-slate-400">
          {isAr
            ? 'لا توجد حسابات مطابقة للبحث. يظهر أي مستخدم هنا تلقائياً فور تسجيل دخوله أو إنشاء حسابه.'
            : 'No matching accounts found. Accounts appear here once users sign in or register.'}
        </div>
      ) : (
        <div className="space-y-2">
          {filteredAccounts.map((acc) => {
            const isBusy = busyUid === acc.uid;
            const isSelf = firebaseUser?.uid === acc.uid;
            const confirmingDelete = confirmDeleteUid === acc.uid;

            return (
              <div
                key={acc.uid}
                className={`rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  acc.isPrimaryOwner
                    ? 'bg-[#0C1720] border-amber-400/35'
                    : acc.isAdmin
                      ? 'bg-[#0B1520] border-[#2DD4BF]/35'
                      : 'bg-[#0A101B] border-white/[0.08]'
                }`}
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs sm:text-sm font-bold text-white truncate">
                      {acc.displayName || acc.email.split('@')[0]}
                    </span>
                    {acc.isPrimaryOwner ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-400/15 border border-amber-400/40 text-[10px] font-bold text-amber-300">
                        <Crown className="w-3 h-3" />
                        <span>{isAr ? 'المالك الرئيسي' : 'Owner'}</span>
                      </span>
                    ) : acc.isAdmin ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#2DD4BF]/15 border border-[#2DD4BF]/40 text-[10px] font-bold text-[#5EEAD4]">
                        <ShieldCheck className="w-3 h-3" />
                        <span>{isAr ? 'أدمن' : 'Admin'}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/[0.06] text-[10px] text-slate-300">
                        <UserCheck className="w-3 h-3" />
                        <span>{isAr ? 'مستخدم' : 'User'}</span>
                      </span>
                    )}

                    {acc.activeCode && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 font-code text-[10px] text-emerald-300" dir="ltr">
                        <KeyRound className="w-2.5 h-2.5" />
                        <span>{acc.activeCode}</span>
                        <span>· {acc.plan === 'monthly' ? (isAr ? 'شهري' : '30d') : isAr ? 'دائم' : 'Life'}</span>
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-400">
                    <span className="font-code text-slate-200" dir="ltr">
                      {acc.email}
                    </span>
                    <span className="font-code text-[10px] text-slate-500 truncate max-w-[160px]" dir="ltr" title={acc.uid}>
                      UID: {acc.uid.slice(0, 12)}…
                    </span>
                    <span className="font-code text-[10px]" dir="ltr">
                      {new Date(acc.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {!acc.isPrimaryOwner && (
                    <>
                      <button
                        type="button"
                        disabled={isBusy || (isSelf && acc.isAdmin)}
                        onClick={() => void handleToggleAdmin(acc)}
                        className={`h-8 px-3 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 ${
                          acc.isAdmin
                            ? 'bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-200'
                            : 'bg-[#2DD4BF]/15 hover:bg-[#2DD4BF]/25 border border-[#2DD4BF]/35 text-[#5EEAD4]'
                        }`}
                      >
                        {isBusy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : acc.isAdmin ? (
                          <ShieldOff className="w-3.5 h-3.5" />
                        ) : (
                          <ShieldCheck className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {acc.isAdmin
                            ? isAr
                              ? 'إزالة الأدمن'
                              : 'Revoke Admin'
                            : isAr
                              ? 'تعيين كأدمن'
                              : 'Make Admin'}
                        </span>
                      </button>

                      {!isSelf &&
                        (confirmingDelete ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDeleteAccount(acc)}
                              className="h-8 px-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                            >
                              <Check className="w-3 h-3" />
                              <span>{isAr ? 'تأكيد الحذف' : 'Confirm'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setConfirmDeleteUid(null)}
                              className="h-8 px-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-slate-300 cursor-pointer"
                              aria-label={isAr ? 'إلغاء' : 'Cancel'}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setConfirmDeleteUid(acc.uid)}
                            className="h-8 px-2.5 rounded-lg bg-white/[0.05] hover:bg-rose-500/20 border border-white/[0.08] hover:border-rose-500/40 text-slate-300 hover:text-rose-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                            title={isAr ? 'حذف الحساب' : 'Delete Account'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{isAr ? 'حذف' : 'Delete'}</span>
                          </button>
                        ))}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
