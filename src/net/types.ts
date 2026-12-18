import { RULES } from '../core/constants';
import type {
  GameMode,
  HazardLevel,
  PieceKind,
  PlatformType,
  RoundStatus,
  TowerSnapshot,
} from '../core/types';

export type RoomStatus = 'waiting' | 'playing';
export type MultiplayerMode = Extract<GameMode, 'race' | 'survival' | 'puzzle'>;

export interface RoomPlayer {
  uid: string;
  name: string;
  joinedAt: number;
}

/** [kindIndex, x, y, angle * 100]（極致省流量的精簡方塊格式） */
export type CompactPiece = [number, number, number, number];

/** 透過 Firebase 同步的精簡高塔快照（每座塔約 200~500 bytes） */
export interface CompactSnapshot {
  /** 目前高度（公尺，1 位小數） */
  h: number;
  /** 本局最高高度（公尺，1 位小數） */
  bh: number;
  /** 剩餘愛心（生存模式） */
  l: number;
  /** 競速模式達標累積秒數（2 位小數） */
  rh: number;
  /** 益智模式雷射線高度（1 位小數） */
  pl?: number;
  /** 益智模式有效安全方塊數 */
  sc?: number;
  /** 0 = playing, 1 = won, 2 = lost */
  st: 0 | 1 | 2;
  /** 鏡頭焦點 Y */
  cy: number;
  /** 最高穩定點 Y */
  hy: number;
  /** 已放方塊數 */
  p: number;
  /** 已堆疊方塊陣列 */
  s?: CompactPiece[];
  /** 空中方塊（若無則為 null / omitted） */
  a?: CompactPiece | null;
  /** 更新時間戳 */
  t: number;
}

export interface RoomData {
  code: string;
  hostId: string;
  status: RoomStatus;
  mode: MultiplayerMode;
  raceTargetMeters: number;
  hazardLevel?: HazardLevel;
  platformType?: PlatformType;
  /** 是否為錦標賽三模式輪換（競速 → 生存 → 益智） */
  rotateModes?: boolean;
  /** 錦標賽奪冠目標獎盃數（預設 10） */
  targetTrophies?: number;
  seed: string;
  /** 伺服器校正後的開賽時間戳（用於全房同步 3-2-1 倒數） */
  startAt: number;
  /** 回合序號（每次開始遞增，確保各端辨識新的一局） */
  roundId: number;
  /** 單回合第一名（用來觸發回合結算） */
  winnerId?: string;
  winnerName?: string;
  /** 已完成頒發獎盃的回合序號（防止重複加分） */
  awardedRoundId?: number;
  /** 各玩家累積獎盃數 */
  trophies?: Record<string, number>;
  /** 本回合各玩家獲得的獎盃（3 / 2 / 1 / 0） */
  lastAwarded?: Record<string, number>;
  /** 本回合排名順序（uid 由第一名排到最後一名） */
  lastRoundOrder?: string[];
  /** 整場錦標賽總冠軍 */
  championId?: string;
  championName?: string;
  createdAt: number;
  players?: Record<string, RoomPlayer>;
  snapshots?: Record<string, CompactSnapshot>;
}

const KIND_LIST: readonly PieceKind[] = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];

function kindToIndex(kind: PieceKind): number {
  const idx = KIND_LIST.indexOf(kind);
  return idx >= 0 ? idx : 0;
}

function indexToKind(idx: number): PieceKind {
  return KIND_LIST[idx] ?? 'I';
}

export function encodeCompactSnapshot(snap: TowerSnapshot): CompactSnapshot {
  const st: 0 | 1 | 2 = snap.status === 'won' ? 1 : snap.status === 'lost' ? 2 : 0;
  return {
    h: Math.round(snap.heightMeters * 10) / 10,
    bh: Math.round(snap.bestHeightMeters * 10) / 10,
    l: snap.lives,
    rh: Math.round(snap.raceHoldSeconds * 100) / 100,
    pl: Math.round(snap.puzzleLaserMeters * 10) / 10,
    sc: snap.puzzleScore,
    st,
    cy: Math.round(snap.cameraTargetY),
    hy: Math.round(snap.highestStableY),
    p: snap.placedCount,
    s: snap.stacked.map((item) => [
      kindToIndex(item.kind),
      Math.round(item.x),
      Math.round(item.y),
      Math.round(item.angle * 100),
    ]),
    a: snap.active
      ? [
          kindToIndex(snap.active.kind),
          Math.round(snap.active.x),
          Math.round(snap.active.y),
          Math.round(snap.active.angle * 100),
        ]
      : null,
    t: Date.now(),
  };
}

export function decodeCompactSnapshot(
  compact: CompactSnapshot,
  mode: MultiplayerMode,
  raceTargetMeters: number,
  platformType: PlatformType = 'normal'
): TowerSnapshot {
  const status: RoundStatus = compact.st === 1 ? 'won' : compact.st === 2 ? 'lost' : 'playing';
  const stacked = Array.isArray(compact.s)
    ? compact.s.map((arr, idx) => ({
        id: idx + 1,
        kind: indexToKind(arr[0]),
        x: arr[1],
        y: arr[2],
        angle: arr[3] / 100,
        stable: true,
      }))
    : [];

  const active =
    Array.isArray(compact.a) && compact.a.length === 4
      ? {
          id: 9999,
          kind: indexToKind(compact.a[0]),
          x: compact.a[1],
          y: compact.a[2],
          targetX: compact.a[1],
          angle: compact.a[3] / 100,
          rotationSteps: Math.round((compact.a[3] / 100) / (Math.PI / 2)) & 3,
          isHardDropping: false,
          isGrounded: false,
          projectedLandingY: null,
        }
      : null;

  return {
    seed: '',
    mode,
    status,
    elapsedSeconds: 0,
    raceTargetMeters,
    raceHoldSeconds: compact.rh || 0,
    raceHoldRequired: RULES.raceHoldSeconds,
    lives: compact.l ?? RULES.survivalLives,
    maxLives: RULES.survivalLives,
    puzzleLaserMeters: compact.pl ?? RULES.puzzleStartMeters,
    puzzleScore: compact.sc ?? 0,
    endReason: null,
    hazardLevel: 'off',
    platformType,
    hazard: {
      kind: null,
      phase: 'none',
      progress: 0,
      direction: 1,
      strikeX: 0,
      flashAlpha: 0,
    },
    stacked,
    active,
    nextKind: 'I',
    heightMeters: compact.h || 0,
    bestHeightMeters: compact.bh || 0,
    highestStableY: compact.hy || 0,
    cameraTargetY: compact.cy ?? -25,
    placedCount: compact.p || 0,
    droppedCount: 0,
    towerCenterOfMassX: null,
  };
}
