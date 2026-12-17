import type {User} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {db, handleFirestoreError, OperationType} from '../firebase';
import type {ActivationPlan, StudioAdminCodeRecord} from '../utils/studioActivationClient';

const DEFAULT_WHATSAPP = '201027633072';

export interface FirestoreStudioConfig {
  whatsappPhone: string;
  updatedAt: string;
}

export interface FirestoreUserAccount {
  uid: string;
  email: string;
  displayName: string | null;
  activeCode: string | null;
  plan: ActivationPlan | null;
  expiresAt: string | null;
  activatedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

function sanitizeStudioConfig(input: Partial<FirestoreStudioConfig>): FirestoreStudioConfig {
  const digits = String(input.whatsappPhone || DEFAULT_WHATSAPP).replace(/[^0-9]/g, '');
  const whatsappPhone = digits.length >= 8 && digits.length <= 15 ? digits : DEFAULT_WHATSAPP;
  return {
    whatsappPhone,
    updatedAt: (input.updatedAt || new Date().toISOString()).slice(0, 64),
  };
}

function sanitizeActivationCodeRecord(
  rec: StudioAdminCodeRecord & {redeemedByUid?: string | null; redeemedByEmail?: string | null},
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: String(rec.id).slice(0, 80),
    code: String(rec.code).trim().toUpperCase().slice(0, 32),
    plan: rec.plan === 'monthly' ? 'monthly' : 'permanent',
    maxUses: Math.max(1, Math.min(500, Math.floor(Number(rec.maxUses) || 1))),
    uses: Math.max(0, Math.floor(Number(rec.uses) || 0)),
    revoked: Boolean(rec.revoked),
    createdAt: String(rec.createdAt || new Date().toISOString()).slice(0, 64),
    expiresAt: rec.expiresAt ? String(rec.expiresAt).slice(0, 64) : null,
    redeemedAt: rec.redeemedAt ? String(rec.redeemedAt).slice(0, 64) : null,
    lastUsedAt: rec.lastUsedAt ? String(rec.lastUsedAt).slice(0, 64) : null,
    note: typeof rec.note === 'string' && rec.note.trim() ? rec.note.trim().slice(0, 120) : null,
    redeemedByUid: rec.redeemedByUid ? String(rec.redeemedByUid).slice(0, 128) : null,
    redeemedByEmail: rec.redeemedByEmail ? String(rec.redeemedByEmail).slice(0, 160) : null,
  };
  return out;
}

// ============================================================================
// Studio Config (Linked Owner WhatsApp)
// ============================================================================

export async function fetchStudioConfigFromFirestore(): Promise<FirestoreStudioConfig | null> {
  const path = 'studio_config/settings';
  try {
    const snap = await getDoc(doc(db, 'studio_config', 'settings'));
    if (!snap.exists()) return null;
    const data = snap.data() as Partial<FirestoreStudioConfig>;
    return sanitizeStudioConfig(data);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function saveStudioConfigToFirestore(
  partial: Partial<FirestoreStudioConfig>,
): Promise<FirestoreStudioConfig> {
  const path = 'studio_config/settings';
  const next = sanitizeStudioConfig({
    ...partial,
    updatedAt: new Date().toISOString(),
  });
  try {
    await setDoc(doc(db, 'studio_config', 'settings'), next);
    return next;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

// ============================================================================
// Activation Codes Sync (ONLY Activation Codes & Subscriptions in Firestore)
// ============================================================================

export async function fetchActivationCodeFromFirestore(
  rawCode: string,
): Promise<StudioAdminCodeRecord | null> {
  const code = rawCode.trim().toUpperCase();
  const path = `studio_activation_codes/${code}`;
  try {
    const snap = await getDoc(doc(db, 'studio_activation_codes', code));
    if (!snap.exists()) return null;
    const data = snap.data() as StudioAdminCodeRecord;
    return {
      ...data,
      note: data.note ?? undefined,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function listActivationCodesFromFirestore(): Promise<StudioAdminCodeRecord[]> {
  const path = 'studio_activation_codes';
  try {
    const q = query(
      collection(db, path),
      orderBy('createdAt', 'desc'),
      limit(200),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as StudioAdminCodeRecord;
      return {
        ...data,
        id: data.id || d.id,
        code: (data.code || d.id).trim().toUpperCase(),
        note: data.note ?? undefined,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveActivationCodeToFirestore(
  record: StudioAdminCodeRecord,
): Promise<void> {
  const code = record.code.trim().toUpperCase();
  const path = `studio_activation_codes/${code}`;
  try {
    await setDoc(doc(db, 'studio_activation_codes', code), sanitizeActivationCodeRecord(record));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function redeemActivationCodeInFirestore(
  code: string,
  updates: {
    uses: number;
    redeemedAt: string | null;
    lastUsedAt: string | null;
    expiresAt: string | null;
    redeemedByUid?: string | null;
    redeemedByEmail?: string | null;
  },
): Promise<void> {
  const normalized = code.trim().toUpperCase();
  const path = `studio_activation_codes/${normalized}`;
  try {
    await updateDoc(doc(db, 'studio_activation_codes', normalized), {
      uses: updates.uses,
      redeemedAt: updates.redeemedAt,
      lastUsedAt: updates.lastUsedAt,
      expiresAt: updates.expiresAt,
      ...(updates.redeemedByUid !== undefined
        ? {redeemedByUid: updates.redeemedByUid ? String(updates.redeemedByUid).slice(0, 128) : null}
        : {}),
      ...(updates.redeemedByEmail !== undefined
        ? {redeemedByEmail: updates.redeemedByEmail ? String(updates.redeemedByEmail).slice(0, 160) : null}
        : {}),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function toggleActivationCodeRevokedInFirestore(
  code: string,
  revoked: boolean,
): Promise<void> {
  const normalized = code.trim().toUpperCase();
  const path = `studio_activation_codes/${normalized}`;
  try {
    await updateDoc(doc(db, 'studio_activation_codes', normalized), {revoked});
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteActivationCodeFromFirestore(code: string): Promise<void> {
  const normalized = code.trim().toUpperCase();
  const path = `studio_activation_codes/${normalized}`;
  try {
    await deleteDoc(doc(db, 'studio_activation_codes', normalized));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ============================================================================
// User Accounts & Bound Subscription State (users/{uid})
// ============================================================================

export async function fetchUserProfileFromFirestore(
  uid: string,
): Promise<FirestoreUserAccount | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return snap.data() as FirestoreUserAccount;
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export async function upsertUserProfileInFirestore(user: User): Promise<FirestoreUserAccount> {
  const path = `users/${user.uid}`;
  const now = new Date().toISOString();
  let existing: FirestoreUserAccount | null = null;
  try {
    existing = await fetchUserProfileFromFirestore(user.uid);
  } catch {
    existing = null;
  }

  const next: FirestoreUserAccount = {
    uid: user.uid.slice(0, 128),
    email: String(user.email || '').slice(0, 160),
    displayName: user.displayName ? user.displayName.slice(0, 100) : existing?.displayName ?? null,
    activeCode: existing?.activeCode ?? null,
    plan: existing?.plan ?? null,
    expiresAt: existing?.expiresAt ?? null,
    activatedAt: existing?.activatedAt ?? null,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  try {
    if (existing) {
      await updateDoc(doc(db, 'users', user.uid), {
        displayName: next.displayName,
        email: next.email,
        updatedAt: next.updatedAt,
      });
    } else {
      await setDoc(doc(db, 'users', user.uid), next);
    }
    return next;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveUserSubscriptionInFirestore(
  user: User,
  subscription: {
    activeCode: string;
    plan: ActivationPlan;
    expiresAt: string | null;
  },
): Promise<void> {
  const path = `users/${user.uid}`;
  const now = new Date().toISOString();
  try {
    await upsertUserProfileInFirestore(user).catch(() => null);
    await updateDoc(doc(db, 'users', user.uid), {
      activeCode: subscription.activeCode.trim().toUpperCase().slice(0, 32),
      plan: subscription.plan === 'monthly' ? 'monthly' : 'permanent',
      expiresAt: subscription.expiresAt ? subscription.expiresAt.slice(0, 64) : null,
      activatedAt: now,
      updatedAt: now,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface FirestoreAdminRecord {
  uid: string;
  email: string;
  displayName: string | null;
  role: 'admin' | 'super-admin';
  grantedBy: string | null;
  createdAt: string;
}

export async function listUserAccountsFromFirestore(): Promise<FirestoreUserAccount[]> {
  const path = 'users';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(300));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as FirestoreUserAccount);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteUserAccountFromFirestore(uid: string): Promise<void> {
  const cleanUid = uid.trim();
  const path = `users/${cleanUid}`;
  try {
    await deleteDoc(doc(db, 'users', cleanUid));
    await deleteDoc(doc(db, 'admins', cleanUid)).catch(() => {});
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function listAdminUsersFromFirestore(): Promise<FirestoreAdminRecord[]> {
  const path = 'admins';
  try {
    const q = query(collection(db, path), limit(150));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as FirestoreAdminRecord);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function grantAdminRoleInFirestore(
  target: {uid: string; email: string; displayName?: string | null},
  grantedByEmail: string,
): Promise<FirestoreAdminRecord> {
  const uid = target.uid.trim().slice(0, 128);
  const path = `admins/${uid}`;
  const record: FirestoreAdminRecord = {
    uid,
    email: target.email.trim().slice(0, 160),
    displayName: target.displayName ? target.displayName.trim().slice(0, 100) : null,
    role: 'admin',
    grantedBy: grantedByEmail.trim().slice(0, 160) || null,
    createdAt: new Date().toISOString(),
  };
  try {
    await setDoc(doc(db, 'admins', uid), record);
    return record;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function revokeAdminRoleInFirestore(uid: string): Promise<void> {
  const cleanUid = uid.trim();
  const path = `admins/${cleanUid}`;
  try {
    await deleteDoc(doc(db, 'admins', cleanUid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
