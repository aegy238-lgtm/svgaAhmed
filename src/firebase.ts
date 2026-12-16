import {getApp, getApps, initializeApp} from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type Unsubscribe,
  updateProfile,
  type User,
} from 'firebase/auth';
import {doc, getDoc, getDocFromServer, getFirestore} from 'firebase/firestore';

export const ADMIN_EMAIL = 'hhghjfhjdgkxzz@gmail.com';

export function isFirebaseAdminUser(user: User | null | undefined): boolean {
  if (!user?.email) return false;
  return user.email.trim().toLowerCase() === ADMIN_EMAIL.toLowerCase();
}

export async function checkIsFirebaseAdmin(user: User | null | undefined): Promise<boolean> {
  if (!user) return false;
  if (isFirebaseAdminUser(user)) return true;
  try {
    const snap = await getDoc(doc(db, 'admins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export const firebaseConfig = {
  apiKey: 'AIzaSyAy4WXopWve015Ecir2GX18dwwpxM_DBJc',
  authDomain: 'ahmed-effects.firebaseapp.com',
  projectId: 'ahmed-effects',
  storageBucket: 'ahmed-effects.firebasestorage.app',
  messagingSenderId: '107345531359',
  appId: '1:107345531359:web:725fdf56bad38fe993f46a',
};

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
export const db = getFirestore(app);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({prompt: 'select_account'});

export {app};

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface FirebaseConnectionState {
  checked: boolean;
  connected: boolean;
  projectId: string;
  error: string | null;
}

let connectionState: FirebaseConnectionState = {
  checked: false,
  connected: false,
  projectId: firebaseConfig.projectId,
  error: null,
};

export function getFirebaseConnectionState(): FirebaseConnectionState {
  return connectionState;
}

export async function testConnection(): Promise<FirebaseConnectionState> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    connectionState = {
      checked: true,
      connected: true,
      projectId: firebaseConfig.projectId,
      error: null,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.', message);
      connectionState = {
        checked: true,
        connected: false,
        projectId: firebaseConfig.projectId,
        error: 'offline',
      };
    } else if (message.toLowerCase().includes('permission')) {
      connectionState = {
        checked: true,
        connected: true,
        projectId: firebaseConfig.projectId,
        error: 'permission-denied',
      };
    } else {
      connectionState = {
        checked: true,
        connected: false,
        projectId: firebaseConfig.projectId,
        error: message,
      };
    }
  }
  return connectionState;
}

if (typeof window !== 'undefined') {
  void testConnection();
}

export async function signInWithFirebaseGoogle(): Promise<User> {
  const credential = await signInWithPopup(auth, googleProvider);
  return credential.user;
}

export async function loginWithEmailPassword(
  email: string,
  password: string,
): Promise<User> {
  const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
  return credential.user;
}

export async function registerWithEmailPassword(
  email: string,
  password: string,
  displayName?: string,
): Promise<User> {
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
  const cleanName = displayName?.trim();
  if (cleanName) {
    await updateProfile(credential.user, {displayName: cleanName.slice(0, 80)}).catch(() => {});
  }
  await sendEmailVerification(credential.user).catch(() => {});
  return credential.user;
}

export async function sendFirebasePasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

export async function resendFirebaseVerification(user: User): Promise<void> {
  await sendEmailVerification(user);
}

export async function refreshFirebaseUser(user: User): Promise<User> {
  await reload(user);
  return auth.currentUser || user;
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export function onFirebaseAuthStateChanged(
  callback: (user: User | null) => void,
): Unsubscribe {
  return onAuthStateChanged(auth, callback);
}
