import type {User} from 'firebase/auth';
import {ADMIN_EMAIL, auth, checkIsFirebaseAdmin} from '../firebase';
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
    if (
      parsed.authInfo?.emailVerified === false &&
      parsed.authInfo?.email?.toLowerCase() !== ADMIN_EMAIL.toLowerCase()
    ) {
      return 'يجب تأكيد بريد حساب الإدارة لحفظ الأكواد في قاعدة البيانات';
    }
    if (msg.includes('permission') || msg.includes('insufficient')) {
      return `صلاحيات Firestore رفضت الكتابة — تأكد من تسجيل الدخول بحساب الإدارة (${ADMIN_EMAIL}) ونشر قواعد الأمان`;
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
let inMemoryFirestoreLicense: StudioLicenseState | null = null;

function maskActivationCode(code: string): string {
  const parts = code.trim().toUpperCase().split('-');
  if (parts.length < 4) return 'AE-****';
  return `${parts[0]}-${parts[1]}-****-${parts[parts.length - 1]}`;
}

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

export async function getStudioAuthHeadersAsync(
  extra?: Record<string, string>,
): Promise<Record<string, string>> {
  const headers = getStudioAuthHeaders(extra);
  if (auth.currentUser) {
    const idToken = await auth.currentUser.getIdToken().catch(() => undefined);
    if (idToken) {
      headers['X-Firebase-Id-Token'] = idToken;
    }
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
    const headers = await getStudioAuthHeadersAsync();
    const res = await fetch('/api/studio/activation/status', {
      credentials: 'include',
      headers,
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
    if (inMemoryFirestoreLicense?.activated) {
      return {...inMemoryFirestoreLicense, whatsappPhone};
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
    if (inMemoryFirestoreLicense?.activated) {
      return {
        ...inMemoryFirestoreLicense,
        whatsappPhone: remoteWhatsapp || DEFAULT_OWNER_WHATSAPP,
      };
    }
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
  if (!/^AE-[PM][0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/.test(normalized)) {
    throw new Error('صيغة كود التفعيل غير صحيحة');
  }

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
    if (
      firestoreRecord.plan === 'monthly' &&
      firestoreRecord.expiresAt &&
      new Date(firestoreRecord.expiresAt).getTime() <= Date.now()
    ) {
      throw new Error('انتهت صلاحية كود الاشتراك الشهري');
    }
  }

  const firebaseIdToken = user ? await user.getIdToken().catch(() => undefined) : undefined;

  interface RedeemServerPayload {
    error?: string;
    activated?: boolean;
    permanent?: boolean;
    plan?: ActivationPlan;
    expiresAt?: string | null;
    codeMask?: string;
    licenseToken?: string;
    record?: StudioAdminCodeRecord;
    reissuedForOwner?: boolean;
  }

  let serverRes: Response | null = null;
  let serverRawText = '';
  let parsedData: RedeemServerPayload | null = null;

  try {
    serverRes = await fetch('/api/studio/activation/redeem', {
      method: 'POST',
      credentials: 'include',
      headers: getStudioAuthHeaders({'Content-Type': 'application/json'}),
      body: JSON.stringify({code: normalized, firebaseIdToken}),
    });
    serverRawText = await serverRes.text();
    const contentType = serverRes.headers.get('content-type') || '';
    if (contentType.includes('application/json') || serverRawText.trim().startsWith('{')) {
      parsedData = JSON.parse(serverRawText) as RedeemServerPayload;
    }
  } catch {
    serverRes = null;
    parsedData = null;
  }

  // Case 1: Backend verified and issued signed server license
  if (serverRes?.ok && parsedData?.activated && parsedData.licenseToken) {
    if (firestoreRecord && !isOwnerRestore && !parsedData.reissuedForOwner) {
      const nowIso = new Date().toISOString();
      const base = parsedData.record || firestoreRecord;
      const nextUses = Math.min(firestoreRecord.maxUses, firestoreRecord.uses + 1);
      await redeemActivationCodeInFirestore(normalized, {
        uses: nextUses,
        redeemedAt: base.redeemedAt || nowIso,
        lastUsedAt: nowIso,
        expiresAt: parsedData.expiresAt ?? base.expiresAt ?? null,
        redeemedByUid: user?.uid ?? null,
        redeemedByEmail: user?.email ?? null,
      }).catch(() => {});
    }

    if (user) {
      await saveUserSubscriptionInFirestore(user, {
        activeCode: normalized,
        plan: parsedData.plan === 'monthly' ? 'monthly' : 'permanent',
        expiresAt: parsedData.expiresAt ?? null,
      }).catch(() => {});
    }

    inMemoryLicenseToken = parsedData.licenseToken;
    const state: StudioLicenseState = {
      checked: true,
      activated: true,
      permanent: Boolean(parsedData.permanent),
      plan: parsedData.plan,
      expiresAt: parsedData.expiresAt ?? null,
      codeMask: parsedData.codeMask,
      licenseToken: parsedData.licenseToken,
    };
    inMemoryFirestoreLicense = state;
    return state;
  }

  // Case 2: Backend explicitly rejected with a JSON business error (and not a missing route)
  if (serverRes && serverRes.status !== 404 && serverRes.status < 500 && parsedData?.error) {
    throw new Error(parsedData.error);
  }

  // Case 3: Static/Serverless deployment or backend endpoint unavailable — redeem directly via verified Firestore record
  if (firestoreRecord) {
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const isPermanent = firestoreRecord.plan !== 'monthly';
    const expiresAt = isPermanent
      ? null
      : firestoreRecord.expiresAt || new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();

    if (!isOwnerRestore) {
      await redeemActivationCodeInFirestore(normalized, {
        uses: Math.min(firestoreRecord.maxUses, firestoreRecord.uses + 1),
        redeemedAt: firestoreRecord.redeemedAt || nowIso,
        lastUsedAt: nowIso,
        expiresAt,
        redeemedByUid: user?.uid ?? null,
        redeemedByEmail: user?.email ?? null,
      });
    }

    if (user) {
      await saveUserSubscriptionInFirestore(user, {
        activeCode: normalized,
        plan: firestoreRecord.plan,
        expiresAt,
      }).catch(() => {});
    }

    const token = `firestore:${normalized}`;
    inMemoryLicenseToken = token;
    const state: StudioLicenseState = {
      checked: true,
      activated: true,
      permanent: isPermanent,
      plan: firestoreRecord.plan,
      expiresAt,
      codeMask: maskActivationCode(normalized),
      licenseToken: token,
    };
    inMemoryFirestoreLicense = state;
    return state;
  }

  throw new Error(
    parsedData?.error ||
      (serverRes
        ? `تعذر تفعيل الكود (${serverRes.status}) — تأكد من حفظ الكود في Firebase`
        : 'تعذر الاتصال بخدمة التفعيل — تأكد من اتصالك بالإنترنت'),
  );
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
  if (inMemoryLicenseToken?.startsWith('firestore:')) {
    return;
  }
  const headers = await getStudioAuthHeadersAsync({'Content-Type': 'application/json'});
  const res = await fetch('/api/studio/activation/authorize-export', {
    method: 'POST',
    credentials: 'include',
    headers,
    body: JSON.stringify({}),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as {error?: string};
    throw new Error(data.error || 'يتطلب التصدير تفعيل الحساب بكود تفعيل صالح');
  }
}

export async function resetLocalStudioActivation(): Promise<void> {
  inMemoryLicenseToken = null;
  inMemoryFirestoreLicense = null;
  await fetch('/api/studio/activation/reset-local', {
    method: 'POST',
    credentials: 'include',
    headers: {'X-Requested-With': 'fetch'},
  }).catch(() => {});
}

// ============================================================================
// Admin Codes API (Token held strictly in JS memory)
// ============================================================================

export function getAdminHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'fetch',
    ...(extra || {}),
  };
  if (inMemoryAdminToken) {
    headers.Authorization = `Bearer ${inMemoryAdminToken}`;
  }
  return headers;
}

export function getInMemoryAdminToken(): string | null {
  return inMemoryAdminToken;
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

async function ensureServerAdminTokenFromFirebase(): Promise<void> {
  if (inMemoryAdminToken || !auth.currentUser) return;
  try {
    const isAdmin = await checkIsFirebaseAdmin(auth.currentUser);
    if (!isAdmin) return;
    const idToken = await auth.currentUser.getIdToken();
    await loginStudioAdminWithFirebaseToken(idToken);
  } catch {
    // Non-fatal: Firestore direct path remains available for verified Firebase admins
  }
}

function generateClientActivationCodeRecord(params: {
  plan?: ActivationPlan;
  note?: string;
  maxUses?: number;
}): StudioAdminCodeRecord {
  const plan: ActivationPlan = params.plan === 'monthly' ? 'monthly' : 'permanent';
  const maxUses =
    typeof params.maxUses === 'number' && Number.isFinite(params.maxUses)
      ? Math.max(1, Math.min(500, Math.floor(params.maxUses)))
      : 1;
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const prefix = plan === 'monthly' ? 'M' : 'P';
  const code = `AE-${prefix}${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}`;
  const nowIso = new Date().toISOString();
  return {
    id: `CODE_${Date.now().toString(36).toUpperCase()}_${hex.slice(0, 4)}`,
    code,
    plan,
    note: params.note?.trim().slice(0, 120) || undefined,
    maxUses,
    uses: 0,
    revoked: false,
    createdAt: nowIso,
    expiresAt: null,
    redeemedAt: null,
    lastUsedAt: null,
  };
}

export async function updateStudioAdminWhatsapp(
  phone: string,
): Promise<{whatsappPhone: string; message: string; syncedToFirestore: boolean; syncError?: string}> {
  await ensureServerAdminTokenFromFirebase();
  const digits = phone.replace(/[^0-9]/g, '');
  if (digits.length < 8 || digits.length > 15) {
    throw new Error('أدخل رقم واتساب دولي صحيح (مثل 201027633072)');
  }

  let serverSaved = false;
  let resolvedPhone = digits;
  let serverMessage = 'تم تحديث رقم الواتساب المرتبط بالمنصة';
  let serverError: string | undefined;

  try {
    const res = await fetch('/api/studio/admin/whatsapp', {
      method: 'POST',
      headers: getAdminHeaders({'Content-Type': 'application/json'}),
      body: JSON.stringify({phone: digits}),
    });
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json')
      ? ((await res.json().catch(() => ({}))) as {
          whatsappPhone?: string;
          message?: string;
          error?: string;
        })
      : {};
    if (res.ok && data.whatsappPhone) {
      serverSaved = true;
      resolvedPhone = data.whatsappPhone;
      if (data.message) serverMessage = data.message;
    } else if (data.error) {
      serverError = data.error;
    }
  } catch (err) {
    serverError = err instanceof Error ? err.message : undefined;
  }

  try {
    await saveStudioConfigToFirestore({whatsappPhone: resolvedPhone});
    return {
      whatsappPhone: resolvedPhone,
      message: serverMessage,
      syncedToFirestore: true,
    };
  } catch (err) {
    if (!serverSaved) {
      throw new Error(serverError || formatFirestoreSyncError(err));
    }
    return {
      whatsappPhone: resolvedPhone,
      message: 'تم تحديث رقم الواتساب محلياً',
      syncedToFirestore: false,
      syncError: formatFirestoreSyncError(err),
    };
  }
}

export async function listStudioAdminCodes(): Promise<StudioAdminCodeRecord[]> {
  await ensureServerAdminTokenFromFirebase();

  let serverCodes: StudioAdminCodeRecord[] = [];
  let serverOk = false;
  let serverErr: string | null = null;

  try {
    const res = await fetch('/api/studio/admin/codes', {
      headers: getAdminHeaders(),
    });
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json')
      ? ((await res.json().catch(() => ({}))) as {
          codes?: StudioAdminCodeRecord[];
          error?: string;
        })
      : {};
    if (res.ok && Array.isArray(data.codes)) {
      serverCodes = data.codes;
      serverOk = true;
    } else {
      serverErr = data.error || `HTTP ${res.status}`;
    }
  } catch (err) {
    serverErr = err instanceof Error ? err.message : 'تعذر الاتصال بالخادم';
  }

  let remoteCodes: StudioAdminCodeRecord[] = [];
  let firestoreOk = false;
  let firestoreErr: unknown = null;

  try {
    remoteCodes = await listActivationCodesFromFirestore();
    firestoreOk = true;
  } catch (err) {
    firestoreErr = err;
  }

  if (!serverOk && !firestoreOk) {
    throw new Error(serverErr || formatFirestoreSyncError(firestoreErr));
  }

  const byCode = new Map<string, StudioAdminCodeRecord>();
  for (const r of remoteCodes) {
    const key = r.code.trim().toUpperCase();
    byCode.set(key, {...r, code: key, syncedToFirestore: true});
  }
  for (const s of serverCodes) {
    const key = s.code.trim().toUpperCase();
    const existing = byCode.get(key);
    if (!existing) {
      byCode.set(key, {
        ...s,
        code: key,
        syncedToFirestore: firestoreOk ? false : undefined,
      });
    } else {
      byCode.set(key, {
        ...existing,
        uses: Math.max(existing.uses, s.uses),
        note: existing.note || s.note,
        redeemedByUid: existing.redeemedByUid || s.redeemedByUid,
        redeemedByEmail: existing.redeemedByEmail || s.redeemedByEmail,
        syncedToFirestore: true,
      });
    }
  }

  return Array.from(byCode.values()).sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}

export async function createStudioAdminCode(params: {
  plan?: ActivationPlan;
  note?: string;
  maxUses?: number;
}): Promise<{record: StudioAdminCodeRecord; syncedToFirestore: boolean; syncError?: string}> {
  await ensureServerAdminTokenFromFirebase();

  let serverRecord: StudioAdminCodeRecord | null = null;
  let serverError: string | undefined;

  try {
    const res = await fetch('/api/studio/admin/codes', {
      method: 'POST',
      headers: getAdminHeaders({'Content-Type': 'application/json'}),
      body: JSON.stringify(params),
    });
    const contentType = res.headers.get('content-type') || '';
    const data = contentType.includes('application/json')
      ? ((await res.json().catch(() => ({}))) as {
          record?: StudioAdminCodeRecord;
          error?: string;
        })
      : {};
    if (res.ok && data.record) {
      serverRecord = data.record;
    } else if (data.error) {
      serverError = data.error;
    }
  } catch (err) {
    serverError = err instanceof Error ? err.message : undefined;
  }

  const candidateRecord = serverRecord || generateClientActivationCodeRecord(params);

  try {
    await saveActivationCodeToFirestore(candidateRecord);
    return {
      record: {...candidateRecord, syncedToFirestore: true},
      syncedToFirestore: true,
    };
  } catch (err) {
    if (!serverRecord) {
      throw new Error(serverError || formatFirestoreSyncError(err));
    }
    return {
      record: {...serverRecord, syncedToFirestore: false},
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
  await ensureServerAdminTokenFromFirebase();
  let serverUpdated = false;
  let serverErr: string | undefined;

  try {
    const res = await fetch(`/api/studio/admin/codes/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: getAdminHeaders({'Content-Type': 'application/json'}),
      body: JSON.stringify({revoked}),
    });
    if (res.ok) {
      serverUpdated = true;
    } else {
      const data = (await res.json().catch(() => ({}))) as {error?: string};
      serverErr = data.error;
    }
  } catch (err) {
    serverErr = err instanceof Error ? err.message : undefined;
  }

  if (code) {
    try {
      await toggleActivationCodeRevokedInFirestore(code, revoked);
      return {syncedToFirestore: true};
    } catch (err) {
      if (!serverUpdated) {
        throw new Error(serverErr || formatFirestoreSyncError(err));
      }
      return {syncedToFirestore: false, syncError: formatFirestoreSyncError(err)};
    }
  }
  if (!serverUpdated) {
    throw new Error(serverErr || 'تعذر تحديث حالة الكود');
  }
  return {syncedToFirestore: true};
}

export async function deleteStudioAdminCode(
  id: string,
  code?: string,
): Promise<{syncedToFirestore: boolean; syncError?: string}> {
  await ensureServerAdminTokenFromFirebase();
  let serverDeleted = false;
  let serverErr: string | undefined;

  try {
    const res = await fetch(`/api/studio/admin/codes/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: getAdminHeaders(),
    });
    if (res.ok) {
      serverDeleted = true;
    } else {
      const data = (await res.json().catch(() => ({}))) as {error?: string};
      serverErr = data.error;
    }
  } catch (err) {
    serverErr = err instanceof Error ? err.message : undefined;
  }

  if (code) {
    try {
      await deleteActivationCodeFromFirestore(code);
      return {syncedToFirestore: true};
    } catch (err) {
      if (!serverDeleted) {
        throw new Error(serverErr || formatFirestoreSyncError(err));
      }
      return {syncedToFirestore: false, syncError: formatFirestoreSyncError(err)};
    }
  }
  if (!serverDeleted) {
    throw new Error(serverErr || 'تعذر حذف الكود');
  }
  return {syncedToFirestore: true};
}
