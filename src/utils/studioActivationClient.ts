import type {User} from 'firebase/auth';
import {
  deleteActivationCodeFromFirestore,
  fetchActivationCodeFromFirestore,
  fetchStudioConfigFromFirestore,
  fetchUserProfileFromFirestore,
  listActivationCodesFromFirestore,
  redeemActivationCodeInFirestore,
  saveActivationCodeToFirestore,
  saveStudioConfigToFirestore,
  saveUserSubscriptionInFirestore,
  toggleActivationCodeRevokedInFirestore,
} from '../services/firebaseSync';

export type ActivationPlan = 'permanent' | 'monthly';

export const DEFAULT_OWNER_WHATSAPP = '201027633072';

export interface StudioLicenseState {
  checked: boolean;
  activated: boolean;
  permanent: boolean;
  plan?: ActivationPlan;
  expiresAt: string | null;
  codeMask?: string;
  licenseToken: string | null;
  whatsappPhone?: string;
}

export interface StudioAdminCodeRecord {
  id: string;
  code: string;
  plan: ActivationPlan;
  note?: string;
  maxUses: number;
  uses: number;
  revoked: boolean;
  createdAt: string;
  expiresAt: string | null;
  redeemedAt: string | null;
  lastUsedAt: string | null;
  redeemedByUid?: string | null;
  redeemedByEmail?: string | null;
  syncedToFirestore?: boolean;
}

function formatFirestoreSyncError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  try {
    const parsed = JSON.parse(raw) as {
      error?: string;
      authInfo?: {email?: string | null; emailVerified?: boolean | null; userId?: string | null};
    };
    const msg = (parsed.error || raw).toLowerCase();
    if (!parsed.authInfo?.userId) {
      return 'لم يتم تسجيل الدخول بحساب Firebase الخاص بالإدارة لحفظ الكود سحابياً';
    }
    if (parsed.authInfo?.emailVerified === false) {
      return 'يجب تأكيد بريد حساب الإدارة (hhghjfhjdgkxzz@gmail.com) لحفظ الأكواد في قاعدة البيانات';
    }
    if (msg.includes('permission') || msg.includes('insufficient')) {
      return 'صلاحيات Firestore رفضت الكتابة — تأكد من تسجيل الدخول بحساب الإدارة المؤكّد ونشر قواعد الأمان';
    }
    return parsed.error || raw;
  } catch {
    if (raw.toLowerCase().includes('permission')) {
      return 'صلاحيات Firestore رفضت الحفظ — تأكد من حساب الإدارة المؤكّد';
    }
    return raw || 'تعذر المزامنة مع Firebase';
  }
}

export interface StudioAdminStatus {
  hasPasscode: boolean;
  isEnvPasscode: boolean;
  isDevEnv: boolean;
  authenticated: boolean;
  whatsappPhone?: string;
  adminEmail?: string;
}

// Keep tokens strictly in JS memory (never in localStorage/sessionStorage)
let inMemoryLicenseToken: string | null = null;
let inMemoryAdminToken: string | null = null;

export function getInMemoryLicenseToken(): string | null {
  return inMemoryLicenseToken;
}

export function getStudioAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'fetch',
    ...(extra || {}),
  };
  if (inMemoryLicenseToken) {
    headers.Authorization = `Bearer ${inMemoryLicenseToken}`;
  }
  return headers;
}

export async function fetchStudioActivationStatus(): Promise<StudioLicenseState> {
  let remoteWhatsapp: string | null = null;
  try {
    const cfg = await fetchStudioConfigFromFirestore().catch(() => null);
    if (cfg?.whatsappPhone) {
      remoteWhatsapp = cfg.whatsappPhone;
    }
  } catch {
    // Ignore non-blocking Firestore fallback error
  }

  try {
    const res = await fetch('/api/studio/activation/status', {
      credentials: 'include',
      headers: getStudioAuthHeaders(),
    });
    if (!res.ok) {
      return {
        checked: true,
        activated: false,
        permanent: false,
        expiresAt: null,
        licenseToken: null,
        whatsappPhone: remoteWhatsapp || DEFAULT_OWNER_WHATSAPP,
      };
    }
    const data = (await res.json()) as {
      activated?: boolean;
      permanent?: boolean;
      plan?: ActivationPlan;
      expiresAt?: string | null;
      codeMask?: string;
      licenseToken?: string;
      whatsappPhone?: string;
    };
    const whatsappPhone = remoteWhatsapp || data.whatsappPhone || DEFAULT_OWNER_WHATSAPP;
    if (data.activated && data.licenseToken) {
      inMemoryLicenseToken = data.licenseToken;
      return {
        checked: true,
        activated: true,
        permanent: Boolean(data.permanent),
        plan: data.plan,
        expiresAt: data.expiresAt ?? null,
        codeMask: data.codeMask,
        licenseToken: data.licenseToken,
        whatsappPhone,
      };
    }
    inMemoryLicenseToken = null;
    return {
      checked: true,
      activated: false,
      permanent: false,
      expiresAt: null,
      licenseToken: null,
      whatsappPhone,
    };
  } catch {
    return {
      checked: true,
      activated: false,
      permanent: false,
      expiresAt: null,
      licenseToken: null,
      whatsappPhone: remoteWhatsapp || DEFAULT_OWNER_WHATSAPP,
    };
  }
}

export async function redeemStudioActivationCode(
  code: string,
  user?: User | null,
): Promise<StudioLicenseState> {
  const normalized = code.trim().toUpperCase();
  let firestoreRecord: StudioAdminCodeRecord | null = null;
  try {
    firestoreRecord = await fetchActivationCodeFromFirestore(normalized);
  } catch {
    firestoreRecord = null;
  }

  const isOwnerRestore = Boolean(
    firestoreRecord && user?.uid && firestoreRecord.redeemedByUid === user.uid,
  );

  if (firestoreRecord) {
    if (firestoreRecord.revoked) {
      throw new Error('تم تعطيل هذا الكود من قبل الإدارة');
    }
    if (!isOwnerRestore && firestoreRecord.uses >= firestoreRecord.maxUses) {
      throw new Error('تم استخدام هذا الكود بالفعل على جهاز آخر');
    }
  }

  const firebaseIdToken = user ? await user.getIdToken().catch(() => undefined) : undefined;

  const res = await fetch('/api/studio/activation/redeem', {
    method: 'POST',
    credentials: 'include',
    headers: getStudioAuthHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify({code: normalized, firebaseIdToken}),
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    activated?: boolean;
    permanent?: boolean;
    plan?: ActivationPlan;
    expiresAt?: string | null;
    codeMask?: string;
    licenseToken?: string;
    record?: StudioAdminCodeRecord;
    reissuedForOwner?: boolean;
  };
  if (!res.ok || !data.activated || !data.licenseToken) {
    throw new Error(data.error || 'تعذر تفعيل الكود');
  }

  if (firestoreRecord && !isOwnerRestore && !data.reissuedForOwner) {
    const nowIso = new Date().toISOString();
    const base = data.record || firestoreRecord;
    const nextUses = Math.min(firestoreRecord.maxUses, firestoreRecord.uses + 1);
    await redeemActivationCodeInFirestore(normalized, {
      uses: nextUses,
      redeemedAt: base.redeemedAt || nowIso,
      lastUsedAt: nowIso,
      expiresAt: data.expiresAt ?? base.expiresAt ?? null,
      redeemedByUid: user?.uid ?? null,
      redeemedByEmail: user?.email ?? null,
    }).catch(() => {});
  }

  if (user) {
    await saveUserSubscriptionInFirestore(user, {
      activeCode: normalized,
      plan: data.plan === 'monthly' ? 'monthly' : 'permanent',
      expiresAt: data.expiresAt ?? null,
    }).catch(() => {});
  }

  inMemoryLicenseToken = data.licenseToken;
  return {
    checked: true,
    activated: true,
    permanent: Boolean(data.permanent),
    plan: data.plan,
    expiresAt: data.expiresAt ?? null,
    codeMask: data.codeMask,
    licenseToken: data.licenseToken,
  };
}

export async function restoreUserSubscriptionFromFirestore(
  user: User,
): Promise<StudioLicenseState | null> {
  try {
    const profile = await fetchUserProfileFromFirestore(user.uid);
    if (!profile?.activeCode) return null;
    if (profile.plan === 'monthly' && profile.expiresAt) {
      if (new Date(profile.expiresAt).getTime() <= Date.now()) {
        return null;
      }
    }
    const codeRec = await fetchActivationCodeFromFirestore(profile.activeCode).catch(() => null);
    if (codeRec && codeRec.revoked) {
      return null;
    }
    const existing = await fetchStudioActivationStatus();
    const parts = profile.activeCode.trim().toUpperCase().split('-');
    const expectedMask =
      parts.length >= 4 ? `${parts[0]}-${parts[1]}-****-${parts[parts.length - 1]}` : '';
    if (existing.activated && expectedMask && existing.codeMask === expectedMask) {
      return existing;
    }
    return await redeemStudioActivationCode(profile.activeCode, user).catch(() => null);
  } catch {
    return null;
  }
}

export async function authorizeStudioClientExport(): Promise<void> {
  const res = await fetch('/api/studio/activation/authorize-export', {
    method: 'POST',
    credentials: 'include',
    headers: getStudioAuthHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify({}),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as {error?: string};
    throw new Error(data.error || 'يتطلب التصدير تفعيل الحساب بكود تفعيل صالح');
  }
}

export async function resetLocalStudioActivation(): Promise<void> {
  inMemoryLicenseToken = null;
  await fetch('/api/studio/activation/reset-local', {
    method: 'POST',
    credentials: 'include',
    headers: {'X-Requested-With': 'fetch'},
  }).catch(() => {});
}

// ============================================================================
// Admin Codes API (Token held strictly in JS memory)
// ============================================================================

function getAdminHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'fetch',
    ...(extra || {}),
  };
  if (inMemoryAdminToken) {
    headers.Authorization = `Bearer ${inMemoryAdminToken}`;
  }
  return headers;
}

export function clearInMemoryAdminToken(): void {
  inMemoryAdminToken = null;
}

export function isInMemoryAdminAuthenticated(): boolean {
  return Boolean(inMemoryAdminToken);
}

export async function fetchStudioAdminStatus(): Promise<StudioAdminStatus> {
  const res = await fetch('/api/studio/admin/status', {
    headers: getAdminHeaders(),
  });
  if (!res.ok) {
    return {hasPasscode: false, isEnvPasscode: false, isDevEnv: false, authenticated: false};
  }
  return (await res.json()) as StudioAdminStatus;
}

export async function obtainDevAdminSession(): Promise<boolean> {
  try {
    const res = await fetch('/api/studio/admin/dev-session', {
      method: 'POST',
      headers: {'X-Requested-With': 'fetch'},
    });
    if (!res.ok) return false;
    const data = (await res.json()) as {adminToken?: string};
    if (data.adminToken) {
      inMemoryAdminToken = data.adminToken;
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function bootstrapStudioAdminPasscode(
  passcode: string,
  email?: string,
): Promise<string> {
  const res = await fetch('/api/studio/admin/bootstrap', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Requested-With': 'fetch'},
    body: JSON.stringify({passcode, email}),
  });
  const data = (await res.json().catch(() => ({}))) as {
    adminToken?: string;
    message?: string;
    error?: string;
  };
  if (!res.ok || !data.adminToken) {
    throw new Error(data.error || 'تعذر تعيين كلمة مرور الإدارة');
  }
  inMemoryAdminToken = data.adminToken;
  return data.message || 'تم تعيين كلمة المرور بنجاح';
}

export async function loginStudioAdmin(passcode: string, email?: string): Promise<void> {
  const res = await fetch('/api/studio/admin/login', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Requested-With': 'fetch'},
    body: JSON.stringify({passcode, email}),
  });
  const data = (await res.json().catch(() => ({}))) as {adminToken?: string; error?: string};
  if (!res.ok || !data.adminToken) {
    throw new Error(data.error || 'كلمة مرور الإدارة غير صحيحة');
  }
  inMemoryAdminToken = data.adminToken;
}

export async function loginStudioAdminWithFirebaseToken(idToken: string): Promise<void> {
  const res = await fetch('/api/studio/admin/firebase-login', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Requested-With': 'fetch'},
    body: JSON.stringify({idToken}),
  });
  const data = (await res.json().catch(() => ({}))) as {adminToken?: string; error?: string};
  if (!res.ok || !data.adminToken) {
    throw new Error(data.error || 'تعذر توثيق جلسة الإدارة');
  }
  inMemoryAdminToken = data.adminToken;
}

export async function updateStudioAdminPasscode(passcode: string): Promise<string> {
  const res = await fetch('/api/studio/admin/passcode', {
    method: 'POST',
    headers: getAdminHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify({passcode}),
  });
  const data = (await res.json().catch(() => ({}))) as {message?: string; error?: string};
  if (!res.ok) {
    throw new Error(data.error || 'تعذر تحديث كلمة المرور');
  }
  return data.message || 'تم تحديث كلمة المرور';
}

export async function updateStudioAdminWhatsapp(
  phone: string,
): Promise<{whatsappPhone: string; message: string; syncedToFirestore: boolean; syncError?: string}> {
  const res = await fetch('/api/studio/admin/whatsapp', {
    method: 'POST',
    headers: getAdminHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify({phone}),
  });
  const data = (await res.json().catch(() => ({}))) as {
    whatsappPhone?: string;
    message?: string;
    error?: string;
  };
  if (!res.ok || !data.whatsappPhone) {
    throw new Error(data.error || 'تعذر حفظ رقم الواتساب');
  }
  try {
    await saveStudioConfigToFirestore({whatsappPhone: data.whatsappPhone});
    return {
      whatsappPhone: data.whatsappPhone,
      message: data.message || 'تم تحديث رقم الواتساب',
      syncedToFirestore: true,
    };
  } catch (err) {
    return {
      whatsappPhone: data.whatsappPhone,
      message: data.message || 'تم تحديث رقم الواتساب محلياً',
      syncedToFirestore: false,
      syncError: formatFirestoreSyncError(err),
    };
  }
}

export async function listStudioAdminCodes(): Promise<StudioAdminCodeRecord[]> {
  const res = await fetch('/api/studio/admin/codes', {
    headers: getAdminHeaders(),
  });
  const data = (await res.json().catch(() => ({}))) as {
    codes?: StudioAdminCodeRecord[];
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'تعذر جلب الأكواد');
  }
  const serverCodes = Array.isArray(data.codes) ? data.codes : [];
  try {
    const remoteCodes = await listActivationCodesFromFirestore();
    const byCode = new Map<string, StudioAdminCodeRecord>();
    for (const r of remoteCodes) {
      byCode.set(r.code, {...r, syncedToFirestore: true});
    }
    for (const s of serverCodes) {
      if (!byCode.has(s.code)) {
        byCode.set(s.code, {...s, syncedToFirestore: false});
      }
    }
    return Array.from(byCode.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
  } catch {
    // Fallback cleanly to server codes if Firestore rules deny list
    return serverCodes.map((s) => ({...s, syncedToFirestore: undefined}));
  }
}

export async function createStudioAdminCode(params: {
  plan?: ActivationPlan;
  note?: string;
  maxUses?: number;
}): Promise<{record: StudioAdminCodeRecord; syncedToFirestore: boolean; syncError?: string}> {
  const res = await fetch('/api/studio/admin/codes', {
    method: 'POST',
    headers: getAdminHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify(params),
  });
  const data = (await res.json().catch(() => ({}))) as {
    record?: StudioAdminCodeRecord;
    error?: string;
  };
  if (!res.ok || !data.record) {
    throw new Error(data.error || 'تعذر إنشاء الكود');
  }
  try {
    await saveActivationCodeToFirestore(data.record);
    return {
      record: {...data.record, syncedToFirestore: true},
      syncedToFirestore: true,
    };
  } catch (err) {
    return {
      record: {...data.record, syncedToFirestore: false},
      syncedToFirestore: false,
      syncError: formatFirestoreSyncError(err),
    };
  }
}

export async function syncCodesToFirestore(
  records: StudioAdminCodeRecord[],
): Promise<{syncedCodes: string[]; failedCount: number; syncError?: string}> {
  const syncedCodes: string[] = [];
  let failedCount = 0;
  let lastError: string | undefined;

  for (const rec of records) {
    try {
      await saveActivationCodeToFirestore(rec);
      syncedCodes.push(rec.code);
    } catch (err) {
      failedCount += 1;
      lastError = formatFirestoreSyncError(err);
    }
  }

  return {syncedCodes, failedCount, syncError: lastError};
}

export async function toggleStudioAdminCodeRevoked(
  id: string,
  revoked: boolean,
  code?: string,
): Promise<{syncedToFirestore: boolean; syncError?: string}> {
  const res = await fetch(`/api/studio/admin/codes/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: getAdminHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify({revoked}),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as {error?: string};
    throw new Error(data.error || 'تعذر تحديث حالة الكود');
  }
  if (code) {
    try {
      await toggleActivationCodeRevokedInFirestore(code, revoked);
      return {syncedToFirestore: true};
    } catch (err) {
      return {syncedToFirestore: false, syncError: formatFirestoreSyncError(err)};
    }
  }
  return {syncedToFirestore: true};
}

export async function deleteStudioAdminCode(
  id: string,
  code?: string,
): Promise<{syncedToFirestore: boolean; syncError?: string}> {
  const res = await fetch(`/api/studio/admin/codes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getAdminHeaders(),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as {error?: string};
    throw new Error(data.error || 'تعذر حذف الكود');
  }
  if (code) {
    try {
      await deleteActivationCodeFromFirestore(code);
      return {syncedToFirestore: true};
    } catch (err) {
      return {syncedToFirestore: false, syncError: formatFirestoreSyncError(err)};
    }
  }
  return {syncedToFirestore: true};
}
