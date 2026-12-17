import type { PieceKind } from './types';

/** 單一正方形格子的像素尺寸 */
export const BLOCK_SIZE = 42;

/** 半格微調步進（還原 Tricky Towers 的精準移動手感） */
export const HALF_BLOCK = BLOCK_SIZE / 2;

/** 換算公尺的比例（1 格 = 1 公尺） */
export const PIXELS_PER_METER = BLOCK_SIZE;

/** 城堡底座寬度（6 格）與高度 */
export const PLATFORM_WIDTH = BLOCK_SIZE * 6;
export const PLATFORM_HALF_WIDTH = PLATFORM_WIDTH / 2;
export const PLATFORM_HEIGHT = 76;

/** 操控方塊的水平移動邊界 */
export const PLAYFIELD_HALF_WIDTH = PLATFORM_HALF_WIDTH + BLOCK_SIZE * 4.5;

/** 方塊掉出此 Y 座標（底座頂面為 0，往下為正）即判定掉落失誤 */
export const DROP_FAIL_Y = 360;

/** 固定物理時間步長（秒） */
export const FIXED_DT = 1 / 60;
export const MAX_FRAME_DT = 0.05;

/** Matter.js 物理參數（針對堆高塔的穩定性與真實傾倒感調校） */
export const PHYSICS = {
  gravityY: 1.15,
  positionIterations: 14,
  velocityIterations: 10,
  constraintIterations: 4,
  blockFriction: 0.78,
  blockFrictionStatic: 1.25,
  blockFrictionAir: 0.008,
  blockRestitution: 0.0,
  blockDensity: 0.0022,
  blockSlop: 0.04,
  /** 原生休眠門檻（約 0.65 秒靜止後自動休眠消除抖動，有碰撞或變動立刻喚醒） */
  sleepThreshold: 40,
  platformFriction: 0.92,
  platformFrictionStatic: 1.6,
  /** 碰撞盒每邊微縮容差（總共少 1.0px），讓剛好 1 格寬的縫隙更容易順利插進去，外觀繪製仍維持滿格 */
  colliderInset: 1.0,
  /** 判定為「穩定方塊」的速度門檻 */
  stableLinearSpeed: 0.55,
  stableAngularSpeed: 0.03,
} as const;

/** 遊戲模式規則常數 */
export const RULES = {
  /** 競速模式可選目標高度（公尺） */
  raceTargets: [15, 25, 40] as const,
  /** 競速模式達標後需穩定撐住的秒數 */
  raceHoldSeconds: 2.0,
  /** 生存模式初始愛心數 */
  survivalLives: 3,
  /** 益智模式雷射死亡線初始高度（公尺） */
  puzzleStartMeters: 13.0,
  /** 益智模式雷射死亡線下降速度（公尺 / 秒） */
  puzzleDropRate: 0.12,
} as const;

/** 地圖環境干擾參數 */
export const HAZARDS = {
  normal: {
    initialGraceSec: 9.0,
    minCooldownSec: 8.5,
    maxCooldownSec: 13.0,
    windForce: 0.00028,
    windActiveDriftPxPerSec: 18,
    lightningImpulseX: 2.8,
    lightningImpulseY: -2.2,
  },
  chaos: {
    initialGraceSec: 5.5,
    minCooldownSec: 4.8,
    maxCooldownSec: 7.8,
    windForce: 0.00048,
    windActiveDriftPxPerSec: 32,
    lightningImpulseX: 4.2,
    lightningImpulseY: -3.2,
  },
  durations: {
    windWarning: 1.6,
    windActive: 8.0,
    lightningWarning: 2.1,
    lightningActive: 0.55,
    fogWarning: 1.2,
    fogActive: 9.5,
  },
} as const;

/** 空中操控速度（像素 / 秒） */
export const CONTROL = {
  normalFallSpeed: 108,
  softDropSpeed: 390,
  hardDropSpeed: 1180,
  /** 水平等速平滑移動速度（像素 / 秒），避免指數緩動造成的每步急起急停 */
  horizontalMoveSpeed: 640,
  rotationLerpRate: 30,
  /** 碰撞掃描最大子步進，避免高速穿透 */
  maxCollisionStep: 4,
  /** 接觸下方後的短暫滑步緩衝時間（秒），讓玩家來得及橫向塞進凹槽（Tuck）或微調旋轉 */
  lockDelay: 0.2,
  /** 單一塊方塊最多可因移動／旋轉重置緩衝的次數，避免無限卡在塔上 */
  maxLockResets: 3,
  /** 空中方塊往側面頂住已堆疊方塊時，施加的溫和水平推力（用來撐開微縫或輕推歪掉的方塊） */
  gentleNudgeSpeed: 0.42,
  /** 下落時若僅被邊角擦到（≤ 此像素），自動微幅滑導進洞口 */
  cornerAssistMaxPx: 6,
  /** 方塊放下後到生成下一塊的短暫間隔（秒） */
  spawnDelay: 0.22,
  /** 新方塊生成在目前塔頂上方的距離（像素） */
  spawnOffsetY: BLOCK_SIZE * 8.5,
  /** 新方塊最低生成高度 */
  minSpawnY: -BLOCK_SIZE * 9.0,
  /** 放下時交給物理引擎的初始垂直速度（對齊空中 px/frame 速度，銜接自然） */
  releaseVyNormal: 1.65,
  releaseVySoft: 3.6,
  releaseVyHard: 6.0,
  /** 鍵盤按住連發延遲與間隔（秒） */
  dasDelay: 0.1,
  arrInterval: 0.036,
} as const;

export interface PiecePalette {
  /** 主色 */
  base: string;
  /** 上方／左側亮面高光 */
  light: string;
  /** 下方／右側陰影 */
  dark: string;
  /** 外框線顏色 */
  border: string;
  /** 內部細節／符文點綴 */
  accent: string;
}

/** 7 種方塊的奇幻繪本石磚配色 */
export const PIECE_PALETTES: Record<PieceKind, PiecePalette> = {
  I: {
    base: '#38bdf8',
    light: '#bae6fd',
    dark: '#0284c7',
    border: '#075985',
    accent: '#e0f2fe',
  },
  O: {
    base: '#fbbf24',
    light: '#fef08a',
    dark: '#d97706',
    border: '#92400e',
    accent: '#fef9c3',
  },
  T: {
    base: '#c084fc',
    light: '#f3e8ff',
    dark: '#9333ea',
    border: '#581c87',
    accent: '#faf5ff',
  },
  S: {
    base: '#4ade80',
    light: '#dcfce7',
    dark: '#16a34a',
    border: '#14532d',
    accent: '#f0fdf4',
  },
  Z: {
    base: '#fb7185',
    light: '#ffe4e6',
    dark: '#e11d48',
    border: '#881337',
    accent: '#fff1f2',
  },
  J: {
    base: '#60a5fa',
    light: '#dbeafe',
    dark: '#2563eb',
    border: '#1e3a8a',
    accent: '#eff6ff',
  },
  L: {
    base: '#fb923c',
    light: '#ffedd5',
    dark: '#ea580c',
    border: '#7c2d12',
    accent: '#fff7ed',
  },
};
