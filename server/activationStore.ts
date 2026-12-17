import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

export type ActivationPlan = 'permanent' | 'monthly';

export interface ActivationCodeRecord {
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
}

export interface StudioLicensePayload {
  lid: string;
  code: string;
  plan: ActivationPlan;
  permanent: boolean;
  iat: number;
  exp: number | null;
}

interface AdminAuthState {
  salt: string;
  hash: string;
  claimedAt: string;
}

export const DEFAULT_WHATSAPP_PHONE = '201027633072';
export const ADMIN_EMAIL = 'admin@ahmed-effects.com';
const FIREBASE_PROJECT_ID = 'ahmed-effects';
const FIREBASE_WEB_API_KEY = 'AIzaSyAy4WXopWve015Ecir2GX18dwwpxM_DBJc';
const FIRESTORE_BASE_URL = `https://firestore.googleapis.com/v1/projects/${FIREBASE_PROJECT_ID}/databases/(default)/documents`;

interface PersistedActivationState {
  secretHex?: string;
  adminAuth?: AdminAuthState | null;
  whatsappPhone?: string;
  codes: ActivationCodeRecord[];
}

export class ActivationStore {
  private readonly primaryPath: string;
  private readonly fallbackPath: string;
  private state: PersistedActivationState;
  private runtimeSecret: Buffer;

  constructor(storageDir: string) {
    this.primaryPath = path.resolve(storageDir, 'activation-codes.json');
    this.fallbackPath = path.resolve(
      os.tmpdir(),
      'ahmed-effects-studio',
      'activation-codes.json',
    );
    this.state = this.loadInitialState();

    const envSecret = (process.env.ACTIVATION_SECRET || '').trim();
    if (envSecret.length >= 16) {
      this.runtimeSecret = crypto.createHash('sha256').update(envSecret).digest();
    } else if (this.state.secretHex && /^[0-9a-f]{64}$/i.test(this.state.secretHex)) {
      this.runtimeSecret = Buffer.from(this.state.secretHex, 'hex');
    } else {
      this.runtimeSecret = crypto.randomBytes(32);
      this.state.secretHex = this.runtimeSecret.toString('hex');
      this.persistState();
    }
  }

  private loadInitialState(): PersistedActivationState {
    for (const candidate of [this.primaryPath, this.fallbackPath]) {
      try {
        if (!fs.existsSync(candidate)) continue;
        const raw = fs.readFileSync(candidate, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedActivationState>;
        if (parsed && typeof parsed === 'object') {
          return {
            secretHex: typeof parsed.secretHex === 'string' ? parsed.secretHex : undefined,
            adminAuth:
              parsed.adminAuth &&
              typeof parsed.adminAuth.salt === 'string' &&
              typeof parsed.adminAuth.hash === 'string'
                ? parsed.adminAuth
                : null,
            whatsappPhone:
              typeof parsed.whatsappPhone === 'string' && parsed.whatsappPhone.trim()
                ? parsed.whatsappPhone.trim()
                : DEFAULT_WHATSAPP_PHONE,
            codes: Array.isArray(parsed.codes) ? parsed.codes : [],
          };
        }
      } catch {
        // Try fallback path
      }
    }
    return {adminAuth: null, whatsappPhone: DEFAULT_WHATSAPP_PHONE, codes: []};
  }

  private persistState(): void {
    const serialized = JSON.stringify(this.state, null, 2);
    for (const target of [this.primaryPath, this.fallbackPath]) {
      try {
        const dir = path.dirname(target);
        fs.mkdirSync(dir, {recursive: true});
        const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
        fs.writeFileSync(tmp, serialized, 'utf8');
        fs.renameSync(tmp, target);
        return;
      } catch {
        // Fall through to tmpdir fallback
      }
    }
  }

  // =========================================================================
  // Admin Passcode & Session Management
  // =========================================================================

  hasAdminPasscodeConfigured(): boolean {
    const envPass = (process.env.STUDIO_ADMIN_PASSCODE || '').trim();
    if (envPass.length >= 4) return true;
    return Boolean(this.state.adminAuth?.hash && this.state.adminAuth?.salt);
  }

  getWhatsappPhone(): string {
    const digits = (this.state.whatsappPhone || DEFAULT_WHATSAPP_PHONE).replace(/[^0-9]/g, '');
    return digits.length >= 8 ? digits : DEFAULT_WHATSAPP_PHONE;
  }

  setWhatsappPhone(raw: string): {ok: boolean; phone?: string; error?: string} {
    const digits = raw.replace(/[^0-9]/g, '');
    if (digits.length < 8 || digits.length > 15) {
      return {ok: false, error: 'أدخل رقم واتساب دولي صحيح (مثل 201027633072)'};
    }
    this.state.whatsappPhone = digits;
    this.persistState();
    return {ok: true, phone: digits};
  }

  isUsingEnvPasscode(): boolean {
    return (process.env.STUDIO_ADMIN_PASSCODE || '').trim().length >= 4;
  }

  bootstrapAdminPasscode(passcode: string): {ok: boolean; error?: string} {
    if (this.hasAdminPasscodeConfigured()) {
      return {ok: false, error: 'تم تعيين كلمة مرور الإدارة مسبقاً'};
    }
    const clean = passcode.trim();
    if (clean.length < 6 || clean.length > 128) {
      return {ok: false, error: 'يجب أن تكون كلمة المرور بين 6 و 128 حرفاً'};
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(clean, salt, 64).toString('hex');
    this.state.adminAuth = {
      salt,
      hash,
      claimedAt: new Date().toISOString(),
    };
    this.persistState();
    return {ok: true};
  }

  updateAdminPasscode(newPasscode: string): {ok: boolean; error?: string} {
    const clean = newPasscode.trim();
    if (clean.length < 6 || clean.length > 128) {
      return {ok: false, error: 'يجب أن تكون كلمة المرور بين 6 و 128 حرفاً'};
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hash = crypto.scryptSync(clean, salt, 64).toString('hex');
    this.state.adminAuth = {
      salt,
      hash,
      claimedAt: new Date().toISOString(),
    };
    this.persistState();
    return {ok: true};
  }

  verifyAdminPasscode(passcode: string): boolean {
    const candidate = passcode.trim();
    if (!candidate) return false;

    const envPass = (process.env.STUDIO_ADMIN_PASSCODE || '').trim();
    if (envPass.length >= 4) {
      const a = crypto.createHash('sha256').update(candidate).digest();
      const b = crypto.createHash('sha256').update(envPass).digest();
      return crypto.timingSafeEqual(a, b);
    }

    if (!this.state.adminAuth?.hash || !this.state.adminAuth?.salt) {
      return false;
    }
    const derived = crypto.scryptSync(candidate, this.state.adminAuth.salt, 64);
    const stored = Buffer.from(this.state.adminAuth.hash, 'hex');
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  }

  issueAdminToken(): string {
    const payload = {
      role: 'studio-admin',
      iat: Date.now(),
      exp: Date.now() + 12 * 60 * 60 * 1000,
      nonce: crypto.randomBytes(8).toString('hex'),
    };
    const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.runtimeSecret)
      .update(`adm:${b64}`)
      .digest('base64url');
    return `adm.${b64}.${sig}`;
  }

  verifyAdminToken(token: string | undefined | null): boolean {
    if (!token || !token.startsWith('adm.')) return false;
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const [, b64, sig] = parts;
    const expected = crypto
      .createHmac('sha256', this.runtimeSecret)
      .update(`adm:${b64}`)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
    try {
      const parsed = JSON.parse(Buffer.from(b64, 'base64url').toString('utf8')) as {
        role?: string;
        exp?: number;
      };
      return parsed.role === 'studio-admin' && typeof parsed.exp === 'number' && parsed.exp > Date.now();
    } catch {
      return false;
    }
  }

  // =========================================================================
  // Activation Code Generation, Redemption & License Tokens
  // =========================================================================

  normalizeCode(raw: string): string {
    return raw
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9-]/g, '');
  }

  private signCodeBody(body: string): string {
    return crypto
      .createHmac('sha256', this.runtimeSecret)
      .update(`code:${body}`)
      .digest('hex')
      .slice(0, 4)
      .toUpperCase();
  }

  createCode(options?: {
    plan?: ActivationPlan;
    note?: string;
    maxUses?: number;
  }): ActivationCodeRecord {
    const plan: ActivationPlan = options?.plan === 'monthly' ? 'monthly' : 'permanent';
    const maxUses =
      typeof options?.maxUses === 'number' && Number.isFinite(options.maxUses)
        ? Math.max(1, Math.min(500, Math.floor(options.maxUses)))
        : 1;
    const note = typeof options?.note === 'string' ? options.note.trim().slice(0, 80) : undefined;

    const prefix = plan === 'permanent' ? 'P' : 'M';
    const randA = crypto.randomBytes(2).toString('hex').toUpperCase();
    const randB = crypto.randomBytes(2).toString('hex').toUpperCase();
    const body = `${prefix}${randA}-${randB}`;
    const sig = this.signCodeBody(body);
    const code = `AE-${body}-${sig}`;

    const now = new Date();
    const record: ActivationCodeRecord = {
      id: `CODE_${Date.now().toString(36).toUpperCase()}_${crypto.randomBytes(2).toString('hex').toUpperCase()}`,
      code,
      plan,
      note: note || undefined,
      maxUses,
      uses: 0,
      revoked: false,
      createdAt: now.toISOString(),
      expiresAt: null, // Computed at redemption time for monthly; always null for permanent
      redeemedAt: null,
      lastUsedAt: null,
    };

    this.state.codes.unshift(record);
    this.persistState();
    return record;
  }

  listCodes(): ActivationCodeRecord[] {
    return this.state.codes;
  }

  revokeCode(id: string): boolean {
    const found = this.state.codes.find((c) => c.id === id);
    if (!found) return false;
    found.revoked = true;
    this.persistState();
    return true;
  }

  restoreCode(id: string): boolean {
    const found = this.state.codes.find((c) => c.id === id);
    if (!found) return false;
    found.revoked = false;
    this.persistState();
    return true;
  }

  deleteCode(id: string): boolean {
    const before = this.state.codes.length;
    this.state.codes = this.state.codes.filter((c) => c.id !== id);
    if (this.state.codes.length === before) return false;
    this.persistState();
    return true;
  }

  private signLicense(payload: StudioLicensePayload): string {
    const b64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.runtimeSecret)
      .update(`lic:${b64}`)
      .digest('base64url');
    return `lic.${b64}.${sig}`;
  }

  verifyLicenseToken(token: string | undefined | null): StudioLicensePayload | null {
    if (!token || !token.startsWith('lic.')) return null;
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [, b64, sig] = parts;
    const expected = crypto
      .createHmac('sha256', this.runtimeSecret)
      .update(`lic:${b64}`)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    try {
      const payload = JSON.parse(
        Buffer.from(b64, 'base64url').toString('utf8'),
      ) as StudioLicensePayload;
      if (!payload || !payload.code || !payload.lid) return null;

      // Check expiration for monthly codes; permanent codes never expire
      if (!payload.permanent && typeof payload.exp === 'number' && payload.exp <= Date.now()) {
        return null;
      }

      // Check if code was explicitly revoked in store
      const rec = this.state.codes.find((c) => c.code === payload.code);
      if (rec) {
        if (rec.revoked) return null;
        if (!rec.plan || rec.plan === 'monthly') {
          if (rec.expiresAt && new Date(rec.expiresAt).getTime() <= Date.now()) {
            return null;
          }
        }
      }

      return payload;
    } catch {
      return null;
    }
  }

  redeemCode(
    rawCode: string,
    existingLicenseToken?: string | null,
    externalRecord?: ActivationCodeRecord | null,
    verifiedUid?: string | null,
  ): {
    ok: boolean;
    error?: string;
    licenseToken?: string;
    payload?: StudioLicensePayload;
    record?: ActivationCodeRecord;
    reissuedForOwner?: boolean;
  } {
    const code = this.normalizeCode(rawCode);
    if (!/^AE-[PM][0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/.test(code)) {
      return {ok: false, error: 'صيغة كود التفعيل غير صحيحة'};
    }

    const existingValid = this.verifyLicenseToken(existingLicenseToken);
    if (existingValid && existingValid.code === code) {
      return {
        ok: true,
        licenseToken: existingLicenseToken || undefined,
        payload: existingValid,
        reissuedForOwner: true,
      };
    }

    let record = this.state.codes.find((c) => c.code === code);

    // Hydrate from verified Firestore record if present
    if (!record && externalRecord && externalRecord.code === code) {
      record = {
        ...externalRecord,
        code,
        plan: externalRecord.plan === 'monthly' ? 'monthly' : 'permanent',
        maxUses: Math.max(1, Number(externalRecord.maxUses) || 1),
        uses: Math.max(0, Number(externalRecord.uses) || 0),
        revoked: Boolean(externalRecord.revoked),
        redeemedByUid: externalRecord.redeemedByUid ?? null,
        redeemedByEmail: externalRecord.redeemedByEmail ?? null,
      };
      this.state.codes.unshift(record);
    } else if (record && externalRecord && externalRecord.code === code) {
      record.revoked = externalRecord.revoked;
      record.uses = Math.max(record.uses, Number(externalRecord.uses) || 0);
      if (externalRecord.expiresAt) record.expiresAt = externalRecord.expiresAt;
      if (externalRecord.redeemedAt && !record.redeemedAt) record.redeemedAt = externalRecord.redeemedAt;
      if (externalRecord.redeemedByUid) record.redeemedByUid = externalRecord.redeemedByUid;
      if (externalRecord.redeemedByEmail) record.redeemedByEmail = externalRecord.redeemedByEmail;
    }

    // If the code isn't in local JSON (e.g. generated on another container with same ACTIVATION_SECRET),
    // verify cryptographic HMAC signature.
    if (!record) {
      const match = code.match(/^AE-([PM][0-9A-F]{4}-[0-9A-F]{4})-([0-9A-F]{4})$/);
      if (!match || this.signCodeBody(match[1]) !== match[2]) {
        return {ok: false, error: 'كود التفعيل غير صحيح أو غير مسجل'};
      }
      const plan: ActivationPlan = match[1].startsWith('M') ? 'monthly' : 'permanent';
      record = {
        id: `CODE_EXT_${Date.now().toString(36).toUpperCase()}`,
        code,
        plan,
        maxUses: 1,
        uses: 0,
        revoked: false,
        createdAt: new Date().toISOString(),
        expiresAt: null,
        redeemedAt: null,
        lastUsedAt: null,
        redeemedByUid: null,
        redeemedByEmail: null,
      };
      this.state.codes.unshift(record);
    }

    if (record.revoked) {
      return {ok: false, error: 'تم تعطيل هذا الكود من قبل الإدارة'};
    }

    const now = Date.now();
    const isPermanent = record.plan !== 'monthly';
    const isReturningOwner = Boolean(
      verifiedUid && record.redeemedByUid && record.redeemedByUid === verifiedUid,
    );

    if (!isReturningOwner && record.uses >= record.maxUses) {
      return {ok: false, error: 'تم استخدام هذا الكود بالفعل على جهاز آخر'};
    }

    if (!record.redeemedAt) {
      record.redeemedAt = new Date(now).toISOString();
      if (!isPermanent && !record.expiresAt) {
        record.expiresAt = new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();
      }
    }

    if (!isPermanent && record.expiresAt && new Date(record.expiresAt).getTime() <= now) {
      return {ok: false, error: 'انتهت صلاحية كود الاشتراك الشهري'};
    }

    if (!isReturningOwner) {
      record.uses += 1;
      if (verifiedUid && !record.redeemedByUid) {
        record.redeemedByUid = verifiedUid;
      }
    }
    record.lastUsedAt = new Date(now).toISOString();
    this.persistState();

    const payload: StudioLicensePayload = {
      lid: crypto.randomBytes(8).toString('hex'),
      code: record.code,
      plan: record.plan,
      permanent: isPermanent,
      iat: now,
      exp: isPermanent ? null : record.expiresAt ? new Date(record.expiresAt).getTime() : null,
    };

    return {
      ok: true,
      licenseToken: this.signLicense(payload),
      payload,
      record,
      reissuedForOwner: isReturningOwner,
    };
  }

  private parseFirestoreString(field: Record<string, unknown> | undefined): string | null {
    if (!field || typeof field.stringValue !== 'string') return null;
    return field.stringValue;
  }

  private parseFirestoreNumber(field: Record<string, unknown> | undefined): number | null {
    if (!field) return null;
    if (typeof field.integerValue === 'string' || typeof field.integerValue === 'number') {
      const n = Number(field.integerValue);
      return Number.isFinite(n) ? n : null;
    }
    if (typeof field.doubleValue === 'number') {
      return Number.isFinite(field.doubleValue) ? field.doubleValue : null;
    }
    return null;
  }

  private parseFirestoreBool(field: Record<string, unknown> | undefined): boolean | null {
    if (!field || typeof field.booleanValue !== 'boolean') return null;
    return field.booleanValue;
  }

  async lookupCodeInFirestore(rawCode: string): Promise<ActivationCodeRecord | null> {
    const code = this.normalizeCode(rawCode);
    if (!/^AE-[PM][0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/.test(code)) {
      return null;
    }
    try {
      const res = await fetch(
        `${FIRESTORE_BASE_URL}/studio_activation_codes/${encodeURIComponent(code)}?key=${FIREBASE_WEB_API_KEY}`,
        {signal: AbortSignal.timeout(4500)},
      );
      if (!res.ok) return null;
      const docJson = (await res.json()) as {
        fields?: Record<string, Record<string, unknown>>;
      };
      const f = docJson.fields;
      if (!f) return null;
      const parsedCode = this.parseFirestoreString(f.code);
      if (!parsedCode || parsedCode !== code) return null;
      const planRaw = this.parseFirestoreString(f.plan);
      const plan: ActivationPlan = planRaw === 'monthly' ? 'monthly' : 'permanent';
      return {
        id: this.parseFirestoreString(f.id) || `CODE_FS_${Date.now().toString(36).toUpperCase()}`,
        code: parsedCode,
        plan,
        note: this.parseFirestoreString(f.note) || undefined,
        maxUses: Math.max(1, this.parseFirestoreNumber(f.maxUses) ?? 1),
        uses: Math.max(0, this.parseFirestoreNumber(f.uses) ?? 0),
        revoked: this.parseFirestoreBool(f.revoked) ?? false,
        createdAt: this.parseFirestoreString(f.createdAt) || new Date().toISOString(),
        expiresAt: this.parseFirestoreString(f.expiresAt),
        redeemedAt: this.parseFirestoreString(f.redeemedAt),
        lastUsedAt: this.parseFirestoreString(f.lastUsedAt),
        redeemedByUid: this.parseFirestoreString(f.redeemedByUid),
        redeemedByEmail: this.parseFirestoreString(f.redeemedByEmail),
      };
    } catch {
      return null;
    }
  }

  async fetchWhatsappFromFirestore(): Promise<string> {
    try {
      const res = await fetch(
        `${FIRESTORE_BASE_URL}/studio_config/settings?key=${FIREBASE_WEB_API_KEY}`,
        {signal: AbortSignal.timeout(3500)},
      );
      if (!res.ok) return this.getWhatsappPhone();
      const docJson = (await res.json()) as {
        fields?: Record<string, Record<string, unknown>>;
      };
      const phoneRaw = this.parseFirestoreString(docJson.fields?.whatsappPhone);
      if (phoneRaw) {
        const digits = phoneRaw.replace(/[^0-9]/g, '');
        if (digits.length >= 8 && digits.length <= 15) {
          if (this.state.whatsappPhone !== digits) {
            this.state.whatsappPhone = digits;
            this.persistState();
          }
          return digits;
        }
      }
    } catch {
      // Fallback to local stored WhatsApp
    }
    return this.getWhatsappPhone();
  }

  async verifyFirebaseUserToken(
    idToken: string,
  ): Promise<{ok: boolean; uid?: string; email?: string}> {
    if (!idToken || idToken.length < 40) {
      return {ok: false};
    }
    try {
      const res = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_WEB_API_KEY}`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({idToken}),
          signal: AbortSignal.timeout(4500),
        },
      );
      if (!res.ok) return {ok: false};
      const data = (await res.json()) as {
        users?: Array<{localId?: string; email?: string; disabled?: boolean}>;
      };
      const user = data.users?.[0];
      if (!user || user.disabled || !user.localId) {
        return {ok: false};
      }
      return {ok: true, uid: user.localId, email: user.email};
    } catch {
      return {ok: false};
    }
  }

  async redeemCodeAsync(
    rawCode: string,
    existingLicenseToken?: string | null,
    verifiedUid?: string | null,
  ): Promise<{
    ok: boolean;
    error?: string;
    licenseToken?: string;
    payload?: StudioLicensePayload;
    record?: ActivationCodeRecord;
    reissuedForOwner?: boolean;
  }> {
    const fsRecord = await this.lookupCodeInFirestore(rawCode);
    return this.redeemCode(rawCode, existingLicenseToken, fsRecord, verifiedUid);
  }

  async verifyFirebaseAdminIdToken(
    idToken: string,
  ): Promise<{ok: boolean; uid?: string; email?: string; error?: string}> {
    if (!idToken || idToken.length < 40) {
      return {ok: false, error: 'رمز المصادقة غير صالح'};
    }
    try {
      const res = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${FIREBASE_WEB_API_KEY}`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({idToken}),
          signal: AbortSignal.timeout(5000),
        },
      );
      if (!res.ok) {
        return {ok: false, error: 'انتهت جلسة حساب الإدارة، أعد تسجيل الدخول'};
      }
      const data = (await res.json()) as {
        users?: Array<{localId?: string; email?: string; emailVerified?: boolean; disabled?: boolean}>;
      };
      const user = data.users?.[0];
      if (!user || user.disabled || !user.email || !user.localId) {
        return {ok: false, error: 'تعذر التحقق من حساب الإدارة'};
      }
      if (user.email.trim().toLowerCase() === ADMIN_EMAIL.toLowerCase()) {
        return {ok: true, uid: user.localId, email: user.email};
      }

      // Check delegated admin registry /admins/{uid} in Firestore
      const adminDocRes = await fetch(
        `${FIRESTORE_BASE_URL}/admins/${encodeURIComponent(user.localId)}?key=${FIREBASE_WEB_API_KEY}`,
        {
          headers: {Authorization: `Bearer ${idToken}`},
          signal: AbortSignal.timeout(4500),
        },
      );
      if (adminDocRes.ok) {
        return {ok: true, uid: user.localId, email: user.email};
      }

      return {ok: false, error: 'هذا الحساب غير معيّن كأدمن في المنصة'};
    } catch {
      return {ok: false, error: 'تعذر الاتصال بخدمة التحقق من Firebase'};
    }
  }

  async lookupUserSubscriptionInFirestore(
    uid: string,
    idToken: string,
  ): Promise<{activeCode?: string | null; plan?: string | null; expiresAt?: string | null} | null> {
    if (!uid || !idToken) return null;
    try {
      const res = await fetch(
        `${FIRESTORE_BASE_URL}/users/${encodeURIComponent(uid)}?key=${FIREBASE_WEB_API_KEY}`,
        {
          headers: {Authorization: `Bearer ${idToken}`},
          signal: AbortSignal.timeout(4500),
        },
      );
      if (!res.ok) return null;
      const docJson = (await res.json()) as {
        fields?: Record<string, Record<string, unknown>>;
      };
      const f = docJson.fields;
      if (!f) return null;
      const activeCode = this.parseFirestoreString(f.activeCode);
      const plan = this.parseFirestoreString(f.plan);
      const expiresAt = this.parseFirestoreString(f.expiresAt);
      if (!activeCode) return null;
      return {activeCode, plan, expiresAt};
    } catch {
      return null;
    }
  }
}
