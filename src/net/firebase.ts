import { initializeApp } from 'firebase/app';
import { getAuth, signInAnonymously, type User } from 'firebase/auth';
import { getDatabase } from 'firebase/database';

/**
 * Firebase Web 應用程式設定（前端公開設定，安全性由 Realtime Database Rules 與匿名登入保護）。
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

let signInPromise: Promise<User> | null = null;

/** 確保玩家已完成匿名登入，並回傳 User 物件 */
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
