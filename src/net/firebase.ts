import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInAnonymously,
  signInWithPopup,
  signOut,
  type Unsubscribe,
  type User,
} from 'firebase/auth';
import { getDatabase, onValue, ref, set } from 'firebase/database';

/**
 * Firebase Web 應用程式設定（前端公開設定，安全性由 Realtime Database Rules 與登入驗證保護）。
 */
const firebaseConfig = {
  apiKey: 'AIzaSyAJjazmBjgkXjQMRD7kgQbu4DH2Wxuo7bA',
  authDomain: 'tricky-tower-a5e6c.firebaseapp.com',
  databaseURL: 'https://tricky-tower-a5e6c-default-rtdb.asia-southeast1.firebasedatabase.app',
  projectId: 'tricky-tower-a5e6c',
  storageBucket: 'tricky-tower-a5e6c.firebasestorage.app',
  messagingSenderId: '157012042088',
  appId: '1:157012042088:web:7d6aa7ff172f49514636dd',
  measurementId: 'G-81BDPMWGQ2',
};

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getDatabase(app);

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

let signInPromise: Promise<User> | null = null;

/** 判斷目前使用者是否為 Google 正式登入（非匿名訪客） */
export function isGoogleUser(user: User | null): user is User {
  if (!user || user.isAnonymous) return false;
  return user.providerData.some((p) => p.providerId === 'google.com');
}

/** 訂閱登入狀態變化 */
export function onAuthChange(callback: (user: User | null) => void): Unsubscribe {
  return onAuthStateChanged(auth, callback);
}

/** 使用 Google 帳號彈窗登入 */
export async function signInWithGoogle(): Promise<User> {
  const cred = await signInWithPopup(auth, googleProvider);
  signInPromise = null;
  return cred.user;
}

/** 登出目前帳號 */
export async function signOutUser(): Promise<void> {
  signInPromise = null;
  await signOut(auth);
}

/**
 * 確保玩家已完成登入（供多人聯機使用）。
 * 若已使用 Google 登入會直接沿用；否則自動以匿名訪客登入。
 */
export function ensureSignedIn(): Promise<User> {
  if (auth.currentUser) {
    return Promise.resolve(auth.currentUser);
  }
  if (!signInPromise) {
    signInPromise = signInAnonymously(auth)
      .then((cred) => cred.user)
      .catch((err) => {
        signInPromise = null;
        throw err;
      });
  }
  return signInPromise;
}


/** 專屬設定由資料庫規則比對已驗證信箱，未授權或離線時不授予新權限。 */
export function watchOwner(user: User, change: (enabled: boolean) => void): Unsubscribe {
  return onValue(ref(db, 'ownerAccess'), snapshot => {
    change(auth.currentUser?.uid === user.uid && user.emailVerified && !!user.email &&
      snapshot.child('email').val() === user.email);
  }, () => change(false));
}


/** 公開節點僅存開發者 UID，管理信箱留在私人設定內。 */
export function watchDeveloper(change: (uid: string | null) => void): Unsubscribe {
  return onValue(ref(db, 'developerUid'), snap => {
    change(typeof snap.val() === 'string' ? snap.val() : null);
  }, () => change(null));
}

export async function publishDeveloper(uid: string): Promise<void> {
  if (auth.currentUser?.uid === uid) await set(ref(db, 'developerUid'), uid);
}
