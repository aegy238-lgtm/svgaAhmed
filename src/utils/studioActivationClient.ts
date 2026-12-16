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
        whatsappPhone: DEFAULT_OWNER_WHATSAPP,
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
    const whatsappPhone = data.whatsappPhone || DEFAULT_OWNER_WHATSAPP;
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
      whatsappPhone: DEFAULT_OWNER_WHATSAPP,
    };
  }
}

export async function redeemStudioActivationCode(code: string): Promise<StudioLicenseState> {
  const res = await fetch('/api/studio/activation/redeem', {
    method: 'POST',
    credentials: 'include',
    headers: getStudioAuthHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify({code}),
  });
  const data = (await res.json().catch(() => ({}))) as {
    error?: string;
    activated?: boolean;
    permanent?: boolean;
    plan?: ActivationPlan;
    expiresAt?: string | null;
    codeMask?: string;
    licenseToken?: string;
  };
  if (!res.ok || !data.activated || !data.licenseToken) {
    throw new Error(data.error || 'تعذر تفعيل الكود');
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

export async function bootstrapStudioAdminPasscode(passcode: string): Promise<string> {
  const res = await fetch('/api/studio/admin/bootstrap', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Requested-With': 'fetch'},
    body: JSON.stringify({passcode}),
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

export async function loginStudioAdmin(passcode: string): Promise<void> {
  const res = await fetch('/api/studio/admin/login', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', 'X-Requested-With': 'fetch'},
    body: JSON.stringify({passcode}),
  });
  const data = (await res.json().catch(() => ({}))) as {adminToken?: string; error?: string};
  if (!res.ok || !data.adminToken) {
    throw new Error(data.error || 'كلمة مرور الإدارة غير صحيحة');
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
  return Array.isArray(data.codes) ? data.codes : [];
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
  return data.record;
}

export async function toggleStudioAdminCodeRevoked(id: string, revoked: boolean): Promise<void> {
  const res = await fetch(`/api/studio/admin/codes/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: getAdminHeaders({'Content-Type': 'application/json'}),
    body: JSON.stringify({revoked}),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as {error?: string};
    throw new Error(data.error || 'تعذر تحديث حالة الكود');
  }
}

export async function deleteStudioAdminCode(id: string): Promise<void> {
  const res = await fetch(`/api/studio/admin/codes/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: getAdminHeaders(),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as {error?: string};
    throw new Error(data.error || 'تعذر حذف الكود');
  }
}
