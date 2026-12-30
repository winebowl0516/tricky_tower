import { getPlatformSegments, MAGIC, RULES } from '../core/constants';
import type {
  DarkSpellKind,
  GameMode,
  HazardLevel,
  HazardKind,
  PieceKind,
  PieceModifier,
  PlatformChoice,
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
  disconnectedAt?: number;
}

/** [kindIndex, x, y, angle * 100, flags?]（極致省流量的精簡方塊格式） */
export type CompactPiece = [number, number, number, number] | [number, number, number, number, number];
export const COMPACT_CROWN_FLAG = 1 << 5;

/** 透過 Firebase 即時傳遞的房間快捷表情 */
export interface EmoteEvent {
  emoji: string;
  name?: string;
  t: number;
}

/** 透過 Firebase 即時傳遞的黑魔法攻擊事件 */
export interface SpellEvent {
  from: string;
  fromName: string;
  to: string;
  spell: DarkSpellKind;
  roundId: number;
  t: number;
}

/** 透過 Firebase 同步的精簡高塔快照（每座塔約 200~500 bytes） */
export interface CompactSnapshot {
  skin?: string;
  /** 目前高度（公尺，1 位小數） */
  h: number;
  /** 本局最高高度（公尺，1 位小數） */
  bh: number;
  /** 剩餘愛心（生存模式） */
  l: number;
  /** 競速達標後已連續穩定的時間（2 位小數） */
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
  /** 白魔法生成的浮島清單 [cx, topY] */
  is?: [number, number][];
  /** 觀戰天氣：種類、階段、進度百分比、方向、落雷位置。 */
  hz?: [HazardKind, 'warning' | 'active', number, -1 | 1, number];
  /** 更新時間戳 */
  t: number;
  /** 發送快照時所在的回合 */
  r?: number;
}

export interface RoomData {
  code: string;
  hostId: string;
  status: RoomStatus;
  mode: MultiplayerMode;
  raceTargetMeters: number;
  hazardLevel?: HazardLevel;
  /** 房主選擇的底座設定（含 random 隨機抽取與 procedural 程序化地形） */
  platformType?: PlatformChoice;
  /** 本回合實際使用的底座形狀（開賽時由房主依種子解析寫入，全房同步） */
  activePlatformType?: PlatformType;
  /** 是否啟用黑白魔法系統（預設 true） */
  magicEnabled?: boolean;
  /** 是否為錦標賽三模式輪換（競速 → 生存 → 益智） */
  rotateModes?: boolean;
  /** 錦標賽奪冠目標獎盃數（預設 10） */
  targetTrophies?: number;
  seed: string;
  /** 伺服器校正後的開賽時間戳（用於全房同步 3-2-1 倒數） */
  startAt: number;
  /** 回合序號（每次開始遞增，確保各端辨識新的一局） */
  roundId: number;
  /** 新版競速回合由房主依完成快照結算。舊房間沿用原本的勝負通報。 */
  raceHostResolves?: boolean;
  initialPlayers?: number;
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
  /** 本輪冠軍的定格畫面和全房共用的播放起點。 */
  ceremony?: { startAt: number; tower: CompactSnapshot; players: RoomPlayer[] };
  /** 整場錦標賽總冠軍 */
  championId?: string;
  championName?: string;
  createdAt: number;
  players?: Record<string, RoomPlayer>;
  snapshots?: Record<string, CompactSnapshot>;
  spells?: Record<string, SpellEvent>;
  emotes?: Record<string, EmoteEvent>;
}

const KIND_LIST: readonly PieceKind[] = ['I', 'O', 'T', 'S', 'Z', 'J', 'L', 'cap'];

function kindToIndex(kind: PieceKind): number {
  const idx = KIND_LIST.indexOf(kind);
  return idx >= 0 ? idx : 0;
}

function indexToKind(idx: number): PieceKind {
  return KIND_LIST[idx] ?? 'I';
}

const MODIFIER_LIST: readonly PieceModifier[] = ['vine', 'rock', 'ice', 'bouncy'];

function encodePieceFlags(
  modifier?: PieceModifier | null,
  scale?: number,
  vineWrapped?: boolean,
  crown?: boolean
): number {
  const modCode = modifier ? MODIFIER_LIST.indexOf(modifier) + 1 : 0;
  const giantBit = (scale ?? 1) > 1.5 ? 8 : 0;
  const vineBit = vineWrapped ? 16 : 0;
  return modCode | giantBit | vineBit | (crown ? COMPACT_CROWN_FLAG : 0);
}

function decodePieceFlags(flags?: number): {
  modifier: PieceModifier | null;
  scale: number;
  vineWrapped: boolean;
  crown: boolean;
} {
  if (!flags) return { modifier: null, scale: 1, vineWrapped: false, crown: false };
  const modCode = flags & 7;
  const modifier = modCode > 0 ? MODIFIER_LIST[modCode - 1] ?? null : null;
  const scale = (flags & 8) !== 0 ? MAGIC.giantScale : 1;
  const vineWrapped = (flags & 16) !== 0;
  return { modifier, scale, vineWrapped, crown: (flags & COMPACT_CROWN_FLAG) !== 0 };
}

function encodeCompactPiece(
  kind: PieceKind,
  x: number,
  y: number,
  angle: number,
  modifier?: PieceModifier | null,
  scale?: number,
  vineWrapped?: boolean,
  crown?: boolean
): CompactPiece {
  const flags = encodePieceFlags(modifier, scale, vineWrapped, crown);
  if (flags > 0) {
    return [kindToIndex(kind), Math.round(x), Math.round(y), Math.round(angle * 100), flags];
  }
  return [kindToIndex(kind), Math.round(x), Math.round(y), Math.round(angle * 100)];
}

export function encodeCompactSnapshot(snap: TowerSnapshot): CompactSnapshot {
  const st: 0 | 1 | 2 = snap.status === 'won' ? 1 : snap.status === 'lost' ? 2 : 0;
  const h = snap.hazard;
  const hz: CompactSnapshot['hz'] = snap.mode === 'survival' && h.kind && h.phase !== 'none'
    ? [h.kind, h.phase, Math.round(h.progress * 100), h.direction, Math.round(h.strikeX)]
    : undefined;
  const islands =
    snap.magic.islands.length > 0
      ? snap.magic.islands.map((isl): [number, number] => [Math.round(isl.cx), Math.round(isl.topY)])
      : undefined;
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
    s: snap.stacked.map((item) =>
      encodeCompactPiece(
        item.kind,
        item.x,
        item.y,
        item.angle,
        item.modifier,
        item.scale,
        item.vineWrapped,
        item.crown
      )
    ),
    a: snap.active
      ? encodeCompactPiece(
          snap.active.kind,
          snap.active.x,
          snap.active.y,
          snap.active.angle,
          snap.active.modifier,
          snap.active.scale,
          undefined,
          snap.active.crown
        )
      : null,
    ...(hz ? { hz } : {}),
    ...(islands ? { is: islands } : {}),
    t: Date.now(),
  };
}

export function decodeCompactSnapshot(
  compact: CompactSnapshot,
  mode: MultiplayerMode,
  raceTargetMeters: number,
  platformType: PlatformType = 'normal',
  seed = ''
): TowerSnapshot {
  const status: RoundStatus = compact.st === 1 ? 'won' : compact.st === 2 ? 'lost' : 'playing';
  const stacked = Array.isArray(compact.s)
    ? compact.s.map((arr, idx) => {
        const { modifier, scale, vineWrapped, crown } = decodePieceFlags(arr[4]);
        return {
          id: idx + 1,
          kind: indexToKind(arr[0]),
          x: arr[1],
          y: arr[2],
          angle: arr[3] / 100,
          stable: true,
          modifier,
          scale,
          vineWrapped,
          crown,
        };
      })
    : [];

  const active =
    Array.isArray(compact.a) && compact.a.length >= 4
      ? (() => {
          const { modifier, scale, crown } = decodePieceFlags(compact.a[4]);
          return {
            id: 9999,
            kind: indexToKind(compact.a[0]),
            x: compact.a[1],
            y: compact.a[2],
            targetX: compact.a[1],
            angle: compact.a[3] / 100,
            rotationSteps: Math.round((compact.a[3] / 100) / (Math.PI / 2)) & 3,
            isHardDropping: false,
            projectedLandingY: null,
            modifier,
            scale,
            crown,
          };
        })()
      : null;

  const islands = Array.isArray(compact.is)
    ? compact.is.map((arr, idx) => ({
        id: idx + 1,
        cx: arr[0],
        topY: arr[1],
        w: MAGIC.islandWidth,
        h: MAGIC.islandHeight,
      }))
    : [];

  return {
    seed: '',
    skin: compact.skin ?? 'classic',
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
    platformSegments: getPlatformSegments(platformType, seed),
    hazard: compact.hz ? {
      kind: compact.hz[0],
      phase: compact.hz[1],
      progress: compact.hz[2] / 100,
      direction: compact.hz[3],
      strikeX: compact.hz[4],
      flashAlpha: 0,
    } : {
      kind: null,
      phase: 'none',
      progress: 0,
      direction: 1,
      strikeX: 0,
      flashAlpha: 0,
    },
    magic: {
      enabled: false,
      darkEnabled: false,
      ready: false,
      lightSpell: null,
      darkSpell: null,
      nextLineMeters: null,
      triggeredLines: [],
      puzzleCharge: 0,
      puzzleChargeRequired: MAGIC.puzzleBlocksPerCharge,
      pendingCurses: { giant: 0, noRotate: 0, ice: 0, dizzy: 0, ghost: 0, bouncy: 0 },
      islands,
      vines: [],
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
