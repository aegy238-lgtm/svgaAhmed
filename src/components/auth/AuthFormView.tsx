import type {User} from 'firebase/auth';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Mail,
  ShieldCheck,
  User as UserIcon,
  UserPlus,
} from 'lucide-react';
import {type FormEvent, useEffect, useState} from 'react';
import {
  ADMIN_EMAIL,
  auth,
  checkIsFirebaseAdmin,
  isFirebaseAdminUser,
  loginWithEmailPassword,
  registerWithEmailPassword,
  sendFirebasePasswordReset,
  signInWithFirebaseGoogle,
  signOutFirebase,
} from '../../firebase';
import {upsertUserProfileInFirestore} from '../../services/firebaseSync';
import type {AppLanguage} from '../../types/gift';
import {
  bootstrapStudioAdminPasscode,
  fetchStudioAdminStatus,
  loginStudioAdmin,
  loginStudioAdminWithFirebaseToken,
  type StudioAdminStatus,
} from '../../utils/studioActivationClient';

export interface AuthFormViewProps {
  mode: 'customer' | 'admin';
  lang: AppLanguage;
  currentUser?: User | null;
  title?: string;
  subtitle?: string;
  onSuccess?: (user?: User) => void;
  onCancel?: () => void;
  onNotify?: (type: 'success' | 'error' | 'info', title: string, description?: string) => void;
}

function mapFirebaseAuthError(err: unknown, isAr: boolean): string {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  if (lower.includes('auth/invalid-credential') || lower.includes('auth/wrong-password')) {
    return isAr ? 'البريد الإلكتروني أو كلمة المرور غير صحيحة' : 'Invalid email or password';
  }
  if (lower.includes('auth/user-not-found')) {
    return isAr
      ? 'لا يوجد حساب مسجل بهذا البريد بعد، اضغط "إنشاء حساب" لإعداده'
      : 'No account found with this email yet. Switch to Create Account.';
  }
  if (lower.includes('auth/email-already-in-use')) {
    return isAr
      ? 'هذا البريد مسجل مسبقاً، يمكنك تسجيل الدخول أو استعادة كلمة المرور'
      : 'Email is already registered. Please sign in or reset password.';
  }
  if (lower.includes('auth/weak-password')) {
    return isAr ? 'كلمة المرور يجب أن تكون 6 أحرف على الأقل' : 'Password must be at least 6 characters';
  }
  if (lower.includes('auth/invalid-email')) {
    return isAr ? 'صيغة البريد الإلكتروني غير صحيحة' : 'Invalid email address format';
  }
  if (lower.includes('auth/operation-not-allowed')) {
    return isAr
      ? 'يرجى تفعيل تسجيل الدخول بالبريد وكلمة المرور من Firebase Console → Authentication'
      : 'Please enable Email/Password sign-in in Firebase Console → Authentication';
  }
  if (lower.includes('auth/popup-closed-by-user')) {
    return isAr ? 'تم إغلاق نافذة تسجيل الدخول' : 'Sign-in popup was closed';
  }
  if (lower.includes('auth/too-many-requests')) {
    return isAr ? 'محاولات كثيرة متتالية، انتظر قليلاً ثم أعد المحاولة' : 'Too many attempts, please wait';
  }
  return raw;
}

export function AuthFormView({
  mode,
  lang,
  currentUser,
  title,
  subtitle,
  onSuccess,
  onCancel,
  onNotify,
}: AuthFormViewProps) {
  const isAr = lang === 'ar';
  const isAdminMode = mode === 'admin';

  const [tab, setTab] = useState<'login' | 'register'>('login');
  const [adminStatus, setAdminStatus] = useState<StudioAdminStatus | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState(isAdminMode ? ADMIN_EMAIL : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  const [isCurrentUserAdmin, setIsCurrentUserAdmin] = useState(() =>
    isFirebaseAdminUser(currentUser),
  );

  useEffect(() => {
    let active = true;
    if (!currentUser) {
      setIsCurrentUserAdmin(false);
      return;
    }
    void checkIsFirebaseAdmin(currentUser).then((ok) => {
      if (active) setIsCurrentUserAdmin(ok);
    });
    return () => {
      active = false;
    };
  }, [currentUser?.uid]);

  const nonAdminSignedIn = isAdminMode && Boolean(currentUser) && !isCurrentUserAdmin;

  useEffect(() => {
    if (!isAdminMode) return;
    let active = true;
    void fetchStudioAdminStatus().then((st) => {
      if (!active) return;
      setAdminStatus(st);
      if (!st.hasPasscode) {
        setTab('register');
      }
    });
    return () => {
      active = false;
    };
  }, [isAdminMode]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErrorMsg(null);
    setInfoMsg(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMsg(isAr ? 'أدخل البريد الإلكتروني وكلمة المرور' : 'Enter email and password');
      return;
    }

    if (tab === 'register') {
      if (isAdminMode && trimmedEmail.toLowerCase() !== ADMIN_EMAIL.toLowerCase()) {
        setErrorMsg(
          isAr
            ? `تعيين كلمة المرور لأول مرة متاح لبريد المالك الرئيسي فقط (${ADMIN_EMAIL})`
            : `First-run admin setup is restricted to owner email (${ADMIN_EMAIL})`,
        );
        return;
      }
      if (password.length < 6) {
        setErrorMsg(
          isAr ? 'كلمة المرور يجب أن تكون 6 أحرف على الأقل' : 'Password must be at least 6 chars',
        );
        return;
      }
      if (password !== confirmPassword) {
        setErrorMsg(isAr ? 'كلمتا المرور غير متطابقتين' : 'Passwords do not match');
        return;
      }
    }

    setBusy(true);
    try {
      if (isAdminMode) {
        let fbUser: User | undefined;

        if (tab === 'register') {
          try {
            fbUser = await registerWithEmailPassword(trimmedEmail, password);
            await upsertUserProfileInFirestore(fbUser).catch(() => null);
          } catch (fbErr) {
            const raw = fbErr instanceof Error ? fbErr.message : String(fbErr);
            if (raw.toLowerCase().includes('auth/email-already-in-use')) {
              fbUser = await loginWithEmailPassword(trimmedEmail, password);
            } else if (!raw.toLowerCase().includes('auth/operation-not-allowed')) {
              throw fbErr;
            }
          }

          if (!adminStatus?.hasPasscode) {
            await bootstrapStudioAdminPasscode(password, trimmedEmail);
          } else {
            await loginStudioAdmin(password, trimmedEmail).catch(async () => {
              if (fbUser) {
                await loginStudioAdminWithFirebaseToken(await fbUser.getIdToken());
              }
            });
          }

          if (fbUser) {
            await loginStudioAdminWithFirebaseToken(await fbUser.getIdToken()).catch(() => {});
          }

          onNotify?.(
            'success',
            isAr ? 'تم إعداد حساب الإدارة وتسجيل الدخول بنجاح' : 'Admin account configured & signed in',
            trimmedEmail,
          );
          onSuccess?.(fbUser);
          return;
        }

        // Admin login flow: Firebase Auth (primary owner or delegated admin in /admins/{uid}) + backup passcode for ADMIN_EMAIL
        try {
          fbUser = await loginWithEmailPassword(trimmedEmail, password);
          await upsertUserProfileInFirestore(fbUser).catch(() => null);
          const hasAdminRole = await checkIsFirebaseAdmin(fbUser);
          if (!hasAdminRole) {
            await signOutFirebase();
            throw new Error(
              isAr
                ? 'هذا الحساب مسجّل كمستخدم عادي وليس معيّناً كأدمن'
                : 'This account does not have admin privileges',
            );
          }
          await loginStudioAdminWithFirebaseToken(await fbUser.getIdToken());
          onNotify?.(
            'success',
            isAr ? 'تم تسجيل دخول الإدارة بنجاح' : 'Admin signed in successfully',
            trimmedEmail,
          );
          onSuccess?.(fbUser);
          return;
        } catch (fbErr) {
          if (trimmedEmail.toLowerCase() === ADMIN_EMAIL.toLowerCase()) {
            try {
              await loginStudioAdmin(password, trimmedEmail);
              onNotify?.(
                'success',
                isAr ? 'تم تسجيل دخول الإدارة بنجاح' : 'Admin signed in successfully',
                trimmedEmail,
              );
              onSuccess?.(auth.currentUser ?? undefined);
              return;
            } catch {
              if (adminStatus && !adminStatus.hasPasscode) {
                setTab('register');
                setConfirmPassword('');
                setErrorMsg(
                  isAr
                    ? 'لم يتم تعيين كلمة مرور الإدارة بعد. أدخل تأكيد كلمة المرور واضغط تعيين للدخول.'
                    : 'Admin password is not configured yet. Confirm password below to set it for first run.',
                );
                return;
              }
            }
          }
          throw fbErr;
        }
      }

      // Customer login / registration flow
      const user =
        tab === 'register'
          ? await registerWithEmailPassword(trimmedEmail, password, displayName)
          : await loginWithEmailPassword(trimmedEmail, password);

      await upsertUserProfileInFirestore(user).catch(() => null);

      onNotify?.(
        'success',
        tab === 'register'
          ? isAr
            ? 'تم إنشاء الحساب بنجاح'
            : 'Account created successfully'
          : isAr
            ? 'تم تسجيل الدخول بنجاح'
            : 'Signed in successfully',
        user.email || undefined,
      );

      onSuccess?.(user);
    } catch (err) {
      setErrorMsg(mapFirebaseAuthError(err, isAr));
    } finally {
      setBusy(false);
    }
  };

  const handlePasswordReset = async () => {
    const targetEmail = email.trim();
    if (!targetEmail) {
      setErrorMsg(isAr ? 'اكتب البريد الإلكتروني أولاً' : 'Enter your email address first');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      await sendFirebasePasswordReset(targetEmail);
      const msg = isAr
        ? `تم إرسال رابط إعادة تعيين كلمة المرور إلى ${targetEmail}`
        : `Password reset email sent to ${targetEmail}`;
      setInfoMsg(msg);
      onNotify?.('info', msg);
    } catch (err) {
      setErrorMsg(mapFirebaseAuthError(err, isAr));
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (busy) return;
    setBusy(true);
    setErrorMsg(null);
    setInfoMsg(null);
    try {
      const user = await signInWithFirebaseGoogle();
      if (isAdminMode) {
        const hasAdminRole = await checkIsFirebaseAdmin(user);
        if (!hasAdminRole) {
          await signOutFirebase();
          setErrorMsg(
            isAr
              ? 'هذا الحساب غير معيّن كأدمن في لوحة التحكم'
              : 'This Google account does not have admin access',
          );
          return;
        }
      }
      await upsertUserProfileInFirestore(user).catch(() => null);
      if (isAdminMode) {
        await loginStudioAdminWithFirebaseToken(await user.getIdToken()).catch(() => {});
      }
      onNotify?.(
        'success',
        isAr ? 'تم تسجيل الدخول عبر Google' : 'Signed in with Google',
        user.email || undefined,
      );
      onSuccess?.(user);
    } catch (err) {
      setErrorMsg(mapFirebaseAuthError(err, isAr));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3">
        <span
          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
            isAdminMode
              ? 'bg-amber-500/15 border-amber-400/35 text-amber-300'
              : 'bg-[#2DD4BF]/15 border-[#2DD4BF]/35 text-[#2DD4BF]'
          }`}
        >
          {isAdminMode ? <ShieldCheck className="w-5 h-5" /> : <UserIcon className="w-5 h-5" />}
        </span>
        <div className="min-w-0">
          <h3 className="font-brand text-sm sm:text-base font-bold text-white">
            {title ||
              (isAdminMode
                ? isAr
                  ? 'حساب إدارة لوحة التحكم'
                  : 'Admin Control Panel Account'
                : isAr
                  ? 'تسجيل الدخول أو إنشاء حساب'
                  : 'Sign In or Create Account')}
          </h3>
          <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5 leading-relaxed">
            {subtitle ||
              (isAdminMode
                ? isAr
                  ? 'أدخل البريد الإلكتروني وكلمة المرور الخاصة بالإدارة لفتح لوحة التحكم وإدارة الأكواد'
                  : 'Sign in with the admin email and password to manage dashboard and activation codes'
                : isAr
                  ? 'التصفح والمعاينة مجانية للجميع — يُطلب الحساب فقط عند الاشتراك وتفعيل التحويل والتعديل'
                  : 'Browsing is free — an account is only needed when subscribing to unlock editing & export')}
          </p>
        </div>
      </div>

      {nonAdminSignedIn && currentUser && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 p-3 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-100">
          <span>
            {isAr
              ? `أنت مسجل حالياً بحساب مستخدم (${currentUser.email || ''}). بدّل إلى حساب الإدارة:`
              : `Signed in as ${currentUser.email || ''}. Switch to admin account:`}
          </span>
          <button
            type="button"
            onClick={() => void signOutFirebase()}
            className="h-7 px-2.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 font-bold inline-flex items-center gap-1 cursor-pointer"
          >
            <LogOut className="w-3 h-3" />
            <span>{isAr ? 'تبديل الحساب' : 'Switch'}</span>
          </button>
        </div>
      )}

      {/* Mode Switcher Tabs: Login vs Register */}
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#05080F] border border-white/[0.1] p-1">
        <button
          type="button"
          onClick={() => {
            setTab('login');
            setErrorMsg(null);
            setInfoMsg(null);
          }}
          className={`h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
            tab === 'login'
              ? 'accent-gradient-bg text-[#04120F]'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <LogIn className="w-3.5 h-3.5" />
          <span>{isAr ? 'تسجيل الدخول' : 'Sign In'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setTab('register');
            setErrorMsg(null);
            setInfoMsg(null);
          }}
          className={`h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
            tab === 'register'
              ? 'accent-gradient-bg text-[#04120F]'
              : 'text-slate-400 hover:text-white'
          }`}
        >
          <UserPlus className="w-3.5 h-3.5" />
          <span>
            {isAdminMode
              ? isAr
                ? 'أول مرة؟ تعيين كلمة سر'
                : 'First-Run Password'
              : isAr
                ? 'إنشاء حساب جديد'
                : 'Create Account'}
          </span>
        </button>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        {tab === 'register' && !isAdminMode && (
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-300 block">
              {isAr ? 'الاسم (اختياري)' : 'Name (optional)'}
            </label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={isAr ? 'اكتب اسمك...' : 'Your name...'}
              className="w-full h-10 px-3.5 rounded-xl bg-[#05080F] border border-white/[0.12] focus:border-[#2DD4BF] text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none"
            />
          </div>
        )}

        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-slate-300 block">
            {isAr ? 'البريد الإلكتروني' : 'Email Address'}
          </label>
          <div className="relative">
            <Mail className="w-4 h-4 text-slate-500 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="email"
              dir="ltr"
              required
              value={email}
              onChange={(e) => {
                setErrorMsg(null);
                setEmail(e.target.value);
              }}
              placeholder="name@example.com"
              className="w-full h-10 ps-9 pe-3 rounded-xl bg-[#05080F] border border-white/[0.12] focus:border-[#2DD4BF] text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none font-code"
            />
          </div>
        </div>

        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <label className="text-[11px] font-semibold text-slate-300">
              {isAr ? 'كلمة المرور' : 'Password'}
            </label>
            {tab === 'login' && (
              <button
                type="button"
                onClick={handlePasswordReset}
                disabled={busy}
                className="text-[11px] text-[#5EEAD4] hover:underline cursor-pointer disabled:opacity-50"
              >
                {isAr ? 'نسيت كلمة المرور؟' : 'Forgot password?'}
              </button>
            )}
          </div>
          <div className="relative">
            <Lock className="w-4 h-4 text-slate-500 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type={showPassword ? 'text' : 'password'}
              dir="ltr"
              required
              minLength={6}
              value={password}
              onChange={(e) => {
                setErrorMsg(null);
                setPassword(e.target.value);
              }}
              placeholder="••••••••"
              className="w-full h-10 ps-9 pe-10 rounded-xl bg-[#05080F] border border-white/[0.12] focus:border-[#2DD4BF] text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute end-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300 p-1 cursor-pointer"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
            >
              {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {tab === 'register' && (
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-slate-300 block">
              {isAr ? 'تأكيد كلمة المرور' : 'Confirm Password'}
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-slate-500 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type={showPassword ? 'text' : 'password'}
                dir="ltr"
                required
                minLength={6}
                value={confirmPassword}
                onChange={(e) => {
                  setErrorMsg(null);
                  setConfirmPassword(e.target.value);
                }}
                placeholder="••••••••"
                className="w-full h-10 ps-9 pe-3 rounded-xl bg-[#05080F] border border-white/[0.12] focus:border-[#2DD4BF] text-xs sm:text-sm text-white placeholder-slate-500 focus:outline-none"
              />
            </div>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl bg-rose-500/12 border border-rose-500/35 px-3 py-2 text-xs text-rose-200 text-center leading-relaxed">
            {errorMsg}
          </div>
        )}

        {infoMsg && (
          <div className="rounded-xl bg-emerald-500/12 border border-emerald-500/35 px-3 py-2 text-xs text-emerald-200 flex items-center justify-center gap-1.5 text-center">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{infoMsg}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          className="w-full h-11 rounded-xl accent-gradient-bg text-[#04120F] text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 disabled:opacity-45 cursor-pointer"
        >
          {busy ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : tab === 'register' ? (
            <UserPlus className="w-4 h-4" />
          ) : (
            <LogIn className="w-4 h-4" />
          )}
          <span>
            {tab === 'register'
              ? isAdminMode
                ? isAr
                  ? 'تعيين كلمة المرور والدخول'
                  : 'Set Admin Password & Enter'
                : isAr
                  ? 'إنشاء الحساب والمتابعة'
                  : 'Create Account & Continue'
              : isAdminMode
                ? isAr
                  ? 'دخول لوحة التحكم'
                  : 'Sign In to Dashboard'
                : isAr
                  ? 'تسجيل الدخول والمتابعة'
                  : 'Sign In & Continue'}
          </span>
        </button>
      </form>

      <div className="relative py-1 flex items-center">
        <div className="flex-1 border-t border-white/[0.08]" />
        <span className="px-2.5 text-[10px] text-slate-500 uppercase">
          {isAr ? 'أو' : 'OR'}
        </span>
        <div className="flex-1 border-t border-white/[0.08]" />
      </div>

      <button
        type="button"
        disabled={busy}
        onClick={handleGoogleSignIn}
        className="w-full h-10 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/[0.12] text-xs font-bold text-white inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
      >
        <svg viewBox="0 0 24 24" className="w-4 h-4 shrink-0" aria-hidden="true">
          <path
            fill="#4285F4"
            d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
          />
          <path
            fill="#34A853"
            d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
          />
          <path
            fill="#FBBC05"
            d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
          />
          <path
            fill="#EA4335"
            d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
          />
        </svg>
        <span>
          {isAdminMode
            ? isAr
              ? 'الدخول السريع بحساب Google الإداري'
              : 'Sign In with Admin Google'
            : isAr
              ? 'المتابعة باستخدام Google'
              : 'Continue with Google'}
        </span>
      </button>

      {onCancel && (
        <button
          type="button"
          onClick={onCancel}
          className="w-full h-9 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-white/[0.04] transition-colors cursor-pointer"
        >
          {isAr ? 'العودة للمعرض' : 'Back to Showcase'}
        </button>
      )}
    </div>
  );
}
