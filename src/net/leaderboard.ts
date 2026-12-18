import { get, limitToFirst, limitToLast, orderByChild, query, ref, set } from 'firebase/database';
import type { GameMode, HazardLevel, PlatformType } from '../core/types';
import { auth, db, isGoogleUser } from './firebase';

export type BaseBoardId = 'race_15' | 'race_25' | 'race_40' | 'survival' | 'puzzle';

export interface LeaderboardEntry {
  uid: string;
  name: string;
  photo: string;
  value: number;
  updatedAt: number;
  /** 本筆紀錄使用的種子碼（舊紀錄可能沒有） */
  seed?: string;
}

export interface BoardMeta {
  id: BaseBoardId;
  label: string;
  /** 競速模式秒數越少越好；其餘模式越高越好 */
  lowerIsBetter: boolean;
}

export const BOARDS: readonly BoardMeta[] = [
  { id: 'race_15', label: '🏁 15m', lowerIsBetter: true },
  { id: 'race_25', label: '🏁 25m', lowerIsBetter: true },
  { id: 'race_40', label: '🏁 40m', lowerIsBetter: true },
  { id: 'survival', label: '❤️ 生存', lowerIsBetter: false },
  { id: 'puzzle', label: '🧩 益智', lowerIsBetter: false },
];

export function getBaseBoardId(mode: GameMode, raceTargetMeters: number): BaseBoardId | null {
  if (mode === 'race') {
    if (raceTargetMeters === 25) return 'race_25';
    if (raceTargetMeters === 40) return 'race_40';
    return 'race_15';
  }
  if (mode === 'survival') return 'survival';
  if (mode === 'puzzle') return 'puzzle';
  return null;
}

export function getBoardMeta(baseId: BaseBoardId): BoardMeta {
  return BOARDS.find((b) => b.id === baseId) ?? BOARDS[0];
}

/**
 * 組合 Firebase Realtime Database 中的榜單 key。
 * - 益智模式沒有自然災害，一律省略干擾強度後綴。
 * - 其餘模式在無干擾（off）時省略後綴，標準／狂暴分別加上 `_normal` / `_chaos`。
 * - 標準底座（normal）沿用既有 key 以完整保留舊紀錄；其餘底座加上 `_p_${platformType}`。
 */
export function getBoardKey(
  baseId: BaseBoardId,
  hazardLevel: HazardLevel,
  platformType: PlatformType = 'normal'
): string {
  const modeKey = baseId === 'puzzle' || hazardLevel === 'off' ? baseId : `${baseId}_${hazardLevel}`;
  if (platformType === 'normal') return modeKey;
  return `${modeKey}_p_${platformType}`;
}

export type SubmitScoreResult =
  | { status: 'uploaded' }
  | { status: 'not_better' }
  | { status: 'guest' }
  | { status: 'error' };

/**
 * 將成績上傳至對應「模式 × 干擾強度 × 底座」的全球排行榜（僅限 Google 登入使用者，且刷新個人雲端紀錄時才寫入）。
 */
export async function submitScore(
  baseId: BaseBoardId,
  hazardLevel: HazardLevel,
  rawValue: number,
  platformType: PlatformType = 'normal',
  seed = ''
): Promise<SubmitScoreResult> {
  const user = auth.currentUser;
  if (!isGoogleUser(user)) {
    return { status: 'guest' };
  }
  if (!Number.isFinite(rawValue) || rawValue <= 0) {
    return { status: 'not_better' };
  }

  const meta = getBoardMeta(baseId);
  const boardKey = getBoardKey(baseId, hazardLevel, platformType);
  const value = baseId === 'puzzle' ? Math.round(rawValue) : Math.round(rawValue * 100) / 100;
  const entryRef = ref(db, `leaderboards/${boardKey}/${user.uid}`);

  try {
    const snap = await get(entryRef);
    if (snap.exists()) {
      const prev = snap.val() as Partial<LeaderboardEntry>;
      if (typeof prev.value === 'number' && Number.isFinite(prev.value)) {
        const isBetter = meta.lowerIsBetter ? value < prev.value : value > prev.value;
        if (!isBetter) {
          return { status: 'not_better' };
        }
      }
    }

    const name = (user.displayName || user.email?.split('@')[0] || '高塔玩家').trim().slice(0, 32);
    const photo = typeof user.photoURL === 'string' ? user.photoURL : '';

    const cleanSeed = seed.trim().toUpperCase().slice(0, 16);
    await set(entryRef, {
      name,
      photo,
      value,
      updatedAt: Date.now(),
      ...(cleanSeed ? { seed: cleanSeed } : {}),
    });
    return { status: 'uploaded' };
  } catch {
    return { status: 'error' };
  }
}

/** 讀取指定「模式 × 干擾強度 × 底座」排行榜前 N 名（已依規則排序完成） */
export async function fetchLeaderboard(
  baseId: BaseBoardId,
  hazardLevel: HazardLevel,
  platformType: PlatformType = 'normal',
  limit = 20
): Promise<LeaderboardEntry[]> {
  const meta = getBoardMeta(baseId);
  const boardKey = getBoardKey(baseId, hazardLevel, platformType);
  const boardRef = ref(db, `leaderboards/${boardKey}`);
  const q = query(
    boardRef,
    orderByChild('value'),
    meta.lowerIsBetter ? limitToFirst(limit) : limitToLast(limit)
  );

  const snap = await get(q);
  if (!snap.exists()) return [];

  const entries: LeaderboardEntry[] = [];
  snap.forEach((child) => {
    const val = child.val() as Partial<LeaderboardEntry> | null;
    if (!val || typeof val.value !== 'number' || typeof val.name !== 'string') return;
    entries.push({
      uid: child.key || '',
      name: val.name,
      photo: typeof val.photo === 'string' ? val.photo : '',
      value: val.value,
      updatedAt: typeof val.updatedAt === 'number' ? val.updatedAt : 0,
      seed: typeof val.seed === 'string' ? val.seed : undefined,
    });
  });

  entries.sort((a, b) => (meta.lowerIsBetter ? a.value - b.value : b.value - a.value));
  return entries;
}
