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

  if (firestoreRecord) {
    if (firestoreRecord.revoked) {
      throw new Error('تم تعطيل هذا الكود من قبل الإدارة');
    }
    if (firestoreRecord.uses >= firestoreRecord.maxUses) {
      throw new Error('تم استخدام هذا الكود بالفعل على جهاز آخر');
    }
  }

  const res = await fetch('/api/studio/activation/redeem', {
    method: 'POST',
    credentials: 'include',
    headers: getStudioAuthHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify({code: normalized, firestoreRecord}),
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
  };
  if (!res.ok || !data.activated || !data.licenseToken) {
    throw new Error(data.error || 'تعذر تفعيل الكود');
  }

  if (firestoreRecord || data.record) {
    const nowIso = new Date().toISOString();
    const base = data.record || firestoreRecord!;
    const nextUses = firestoreRecord ? Math.max(base.uses, firestoreRecord.uses + 1) : base.uses;
    void redeemActivationCodeInFirestore(normalized, {
      uses: Math.min(base.maxUses, nextUses),
      redeemedAt: base.redeemedAt || nowIso,
      lastUsedAt: nowIso,
      expiresAt: data.expiresAt ?? base.expiresAt ?? null,
      redeemedByUid: user?.uid ?? null,
      redeemedByEmail: user?.email ?? null,
    }).catch(() => {});
  }

  if (user) {
    void saveUserSubscriptionInFirestore(user, {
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
    const existing = await fetchStudioActivationStatus();
    if (existing.activated) {
      return existing;
    }
    // Check if the activation code still exists and isn't revoked before auto-re-issuing local license
    const codeRec = await fetchActivationCodeFromFirestore(profile.activeCode).catch(() => null);
    if (codeRec && codeRec.revoked) {
      return null;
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

export async function updateStudioAdminWhatsapp(phone: string): Promise<{whatsappPhone: string; message: string}> {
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
  void saveStudioConfigToFirestore({whatsappPhone: data.whatsappPhone}).catch(() => {});
  return {
    whatsappPhone: data.whatsappPhone,
    message: data.message || 'تم تحديث رقم الواتساب',
  };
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
    if (remoteCodes.length > 0) {
      const byCode = new Map<string, StudioAdminCodeRecord>();
      for (const r of remoteCodes) {
        byCode.set(r.code, r);
      }
      for (const s of serverCodes) {
        if (!byCode.has(s.code)) {
          byCode.set(s.code, s);
        }
      }
      return Array.from(byCode.values()).sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
    }
  } catch {
    // Fallback cleanly to server codes if Firestore rules deny list
  }
  return serverCodes;
}

export async function createStudioAdminCode(params: {
  plan?: ActivationPlan;
  note?: string;
  maxUses?: number;
}): Promise<StudioAdminCodeRecord> {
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
  void saveActivationCodeToFirestore(data.record).catch(() => {});
  return data.record;
}

export async function toggleStudioAdminCodeRevoked(
  id: string,
  revoked: boolean,
  code?: string,
): Promise<void> {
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
    void toggleActivationCodeRevokedInFirestore(code, revoked).catch(() => {});
  }
}

export async function deleteStudioAdminCode(id: string, code?: string): Promise<void> {
  const res = await fetch(`/api/studio/admin/codes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getAdminHeaders(),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as {error?: string};
    throw new Error(data.error || 'تعذر حذف الكود');
  }
  if (code) {
    void deleteActivationCodeFromFirestore(code).catch(() => {});
  }
}
