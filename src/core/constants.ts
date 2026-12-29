import { SeededRng } from './rng';
import type {
  DarkSpellKind,
  FixedPlatformType,
  LightSpellKind,
  PieceKind,
  PieceModifier,
  PlatformChoice,
  PlatformSegment,
  PlatformType,
} from './types';

/** 單一正方形格子的像素尺寸 */
export const BLOCK_SIZE = 42;

/** 半格微調步進（還原 Tricky Towers 的精準移動手感） */
export const HALF_BLOCK = BLOCK_SIZE / 2;

/** 換算公尺的比例（1 格 = 1 公尺） */
export const PIXELS_PER_METER = BLOCK_SIZE;

/** 城堡標準底座寬度（6 格）與高度 */
export const PLATFORM_WIDTH = BLOCK_SIZE * 6;
export const PLATFORM_HALF_WIDTH = PLATFORM_WIDTH / 2;
export const PLATFORM_HEIGHT = 76;

/** 5 種固定底座列表（供「隨機」模式抽取與排行榜篩選使用） */
export const FIXED_PLATFORMS: readonly FixedPlatformType[] = [
  'normal',
  'narrow',
  'wide',
  'split',
  'stepped',
];

/**
 * 5 種固定底座形狀的共用幾何定義（Matter.js 靜態剛體與 Canvas 渲染完全一致）。
 * 所有區塊皆以 (cx, topY, w, h) 表示，topY = 0 為基準頂面。
 */
export const PLATFORM_SHAPES: Record<FixedPlatformType, readonly PlatformSegment[]> = {
  // 標準：6 格平整平台
  normal: [{ cx: 0, topY: 0, w: BLOCK_SIZE * 6, h: PLATFORM_HEIGHT }],
  // 狹窄：4 格平整平台（高難度重心平衡）
  narrow: [{ cx: 0, topY: 0, w: BLOCK_SIZE * 4, h: PLATFORM_HEIGHT }],
  // 寬廣：8 格平整平台（適合練習塞方塊）
  wide: [{ cx: 0, topY: 0, w: BLOCK_SIZE * 8, h: PLATFORM_HEIGHT }],
  // 雙島：左右各 2.5 格，中間留 1.5 格裂縫
  split: [
    { cx: -BLOCK_SIZE * 2.0, topY: 0, w: BLOCK_SIZE * 2.5, h: PLATFORM_HEIGHT },
    { cx: BLOCK_SIZE * 2.0, topY: 0, w: BLOCK_SIZE * 2.5, h: PLATFORM_HEIGHT },
  ],
  // 階梯：左 3 格高 1 格（吻合四格方塊），右 3 格在基準面
  stepped: [
    { cx: -BLOCK_SIZE * 1.5, topY: -BLOCK_SIZE, w: BLOCK_SIZE * 3, h: PLATFORM_HEIGHT + BLOCK_SIZE },
    { cx: BLOCK_SIZE * 1.5, topY: 0, w: BLOCK_SIZE * 3, h: PLATFORM_HEIGHT },
  ],
};

/** 依種子從 5 種固定底座中隨機抽取一種（相同種子與局數結果完全一致） */
export function resolvePlatformChoice(choice: PlatformChoice, seed: string, salt = ''): PlatformType {
  if (choice !== 'random') return choice;
  const rng = new SeededRng(`${seed.trim().toUpperCase()}_PLAT_${salt}`);
  return FIXED_PLATFORMS[Math.floor(rng.next() * FIXED_PLATFORMS.length)];
}

/** 依據底座類型與種子取得本局的底座幾何區塊（procedural 會以獨立種子程序化生成） */
export function getPlatformSegments(type: PlatformType, seed = ''): PlatformSegment[] {
  if (type !== 'procedural') {
    const base = PLATFORM_SHAPES[type] ?? PLATFORM_SHAPES.normal;
    return base.map((seg) => ({ ...seg }));
  }

  const rng = new SeededRng(`${seed.trim().toUpperCase()}_MAP`);
  const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(rng.next() * arr.length)];
  const template = Math.floor(rng.next() * 4);
  const raw: { cxGrid: number; topGrid: number; wGrid: number }[] = [];

  if (template === 0) {
    // 1. 雙峰裂谷：兩塊可不等寬平台＋中間裂縫，可能有 1 格落差
    const leftW = pick([2, 2.5, 3, 3.5]);
    const rightW = pick([2, 2.5, 3, 3.5]);
    const gap = pick([1, 1.5, 2]);
    const total = leftW + gap + rightW;
    const diff = pick([-1, 0, 0, 1]);
    raw.push({ cxGrid: -total / 2 + leftW / 2, topGrid: diff < 0 ? -1 : 0, wGrid: leftW });
    raw.push({ cxGrid: total / 2 - rightW / 2, topGrid: diff > 0 ? -1 : 0, wGrid: rightW });
  } else if (template === 1) {
    // 2. 三島群島：三塊 2 格小島，中間略高或略低
    const gap = pick([0.5, 1]);
    const centerElev = pick([-1, 0, 1]);
    const sideElev = centerElev === 1 ? -1 : 0;
    raw.push({ cxGrid: -(2 + gap), topGrid: sideElev, wGrid: 2 });
    raw.push({ cxGrid: 0, topGrid: centerElev === -1 ? -1 : 0, wGrid: 2 });
    raw.push({ cxGrid: 2 + gap, topGrid: sideElev, wGrid: 2 });
  } else if (template === 2) {
    // 3. 多階梯台：3 階連續平台（高低起伏、凸起或凹槽）
    const w1 = pick([2, 2.5]);
    const w2 = pick([2, 3]);
    const w3 = pick([2, 2.5]);
    const total = w1 + w2 + w3;
    const pattern = pick([
      [-2, -1, 0],
      [0, -1, -2],
      [0, -1, 0],
      [-1, 0, -1],
    ] as const);
    raw.push({ cxGrid: -total / 2 + w1 / 2, topGrid: pattern[0], wGrid: w1 });
    raw.push({ cxGrid: -total / 2 + w1 + w2 / 2, topGrid: pattern[1], wGrid: w2 });
    raw.push({ cxGrid: total / 2 - w3 / 2, topGrid: pattern[2], wGrid: w3 });
  } else {
    // 4. 主島＋側翼：中間寬主島搭配左或右側（或雙側）懸浮側翼
    const mainW = pick([3.5, 4]);
    const wingW = pick([1.5, 2]);
    const gap = pick([1, 1.5]);
    const side = pick([-1, 1, 0] as const);
    const wingElev = pick([-1, 0]);
    raw.push({ cxGrid: 0, topGrid: 0, wGrid: mainW });
    if (side === -1 || side === 0) {
      raw.push({ cxGrid: -(mainW / 2 + gap + wingW / 2), topGrid: wingElev, wGrid: wingW });
    }
    if (side === 1 || side === 0) {
      raw.push({ cxGrid: mainW / 2 + gap + wingW / 2, topGrid: wingElev, wGrid: wingW });
    }
  }

  // 確保至少有一塊的 topY === 0（往上為負）
  const lowestTop = Math.max(...raw.map((r) => r.topGrid));
  return raw.map((r) => {
    const topY = (r.topGrid - lowestTop) * BLOCK_SIZE;
    return {
      cx: Math.round(r.cxGrid * 2) * HALF_BLOCK,
      topY,
      w: Math.round(r.wGrid * 2) * HALF_BLOCK,
      h: PLATFORM_HEIGHT - topY,
    };
  });
}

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
  /** 原生休眠門檻（配合 120Hz 雙子步進，約 0.6 秒靜止後自動休眠消除抖動） */
  sleepThreshold: 72,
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
  /** 每掉落一塊，雷射線立刻下降的高度（公尺） */
  puzzleDropPenaltyMeters: 1,
} as const;

/** 地圖環境干擾參數 */
export const HAZARDS = {
  normal: {
    initialGraceSec: 9.0,
    minCooldownSec: 8.5,
    maxCooldownSec: 13.0,
    windForce: 0.00028,
    lightningImpulseX: 2.8,
    lightningImpulseY: -2.2,
  },
  chaos: {
    initialGraceSec: 5.5,
    minCooldownSec: 4.8,
    maxCooldownSec: 7.8,
    windForce: 0.00048,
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

/** 黑白魔法系統平衡參數 */
export const MAGIC = {
  /** 高度能量線間距（公尺） */
  lineIntervalMeters: 4,
  /** 益智模式每次充能所需放置方塊數 */
  puzzleBlocksPerCharge: 4,
  /** 藤蔓最少／最多捆綁目標數 */
  vineMinTargets: 3,
  vineMaxTargets: 4,
  /** 藤蔓優先搜尋半徑（像素） */
  vineSearchRadius: BLOCK_SIZE * 2.8,
  /** 藤蔓擴展搜尋半徑（若優先半徑內不足 3 個；避免隔空過遠抓到底座造成懸空） */
  vineFallbackRadius: BLOCK_SIZE * 3.2,
  vineStiffness: 0.85,
  vineDamping: 0.2,
  /** 岩石密度、摩擦倍率與落地鎮壓範圍（避免過大質量比導致 Matter.js 求解器壓穿下方方塊） */
  rockDensityMult: 2.5,
  rockFriction: 1.4,
  rockFrictionStaticMult: 4.0,
  rockStabilizeRadius: BLOCK_SIZE * 4.0,
  /** 浮島尺寸（像素）與生成偏移（固定在目前最高處偏左或偏右；物理厚度加厚防高速穿透） */
  islandWidth: BLOCK_SIZE * 2,
  islandHeight: Math.round(BLOCK_SIZE * 0.72),
  islandOffsetAboveTop: BLOCK_SIZE * 0.8,
  islandSideOffsetX: BLOCK_SIZE * 2.8,
  /** 巨型化縮放倍率與密度補償（面積 4×，密度 0.65× → 實質質量 2.6×，避免壓穿普通方塊） */
  giantScale: 2,
  giantDensityMult: 0.65,
  /** 寒冰摩擦係數 */
  iceFriction: 0.04,
  iceFrictionStatic: 0.08,
  /** 彈力氣球物理參數（靠主動彈跳衝量表現輕盈，維持穩定質量比防穿模） */
  bouncyRestitution: 0.94,
  bouncyDensityMult: 0.85,
  bouncyFriction: 0.22,
  bouncyBounceSpeeds: [7.6, 6.0, 4.5, 3.1] as readonly number[],
  /** 鎖定旋轉影響方塊數 */
  noRotateCharges: 3,
  /** 隨機亂轉影響方塊數與旋轉間隔（秒） */
  dizzyCharges: 2,
  dizzyIntervalSec: 1.2,
  /** 幽靈閃爍影響方塊數與閃爍週期（秒） */
  ghostCharges: 2,
  ghostPeriodSec: 1.2,
} as const;

export interface SpellMeta {
  icon: string;
  name: string;
  shortDesc: string;
}

export const LIGHT_SPELL_META: Record<LightSpellKind, SpellMeta> = {
  vine: { icon: '🌿', name: '藤蔓', shortDesc: '與周圍 3～4 塊融為一體' },
  rock: { icon: '🪨', name: '岩石', shortDesc: '超重鎮壓並免疫風雷' },
  island: { icon: '🏝️', name: '浮島', shortDesc: '於塔頂側邊生成浮空小島' },
  destroy: { icon: '💥', name: '摧毀', shortDesc: '粉碎目前空中方塊' },
  heal: { icon: '❤️', name: '回血', shortDesc: '回復 1 顆愛心' },
};

export const DARK_SPELL_META: Record<DarkSpellKind, SpellMeta> = {
  giant: { icon: '🎹', name: '巨型化', shortDesc: '下 1 塊放大 2 倍' },
  noRotate: { icon: '🔒', name: '鎖旋轉', shortDesc: '下 3 塊無法旋轉' },
  ice: { icon: '🧊', name: '寒冰', shortDesc: '下 1 塊變超滑冰磚' },
  dizzy: { icon: '🌀', name: '亂轉', shortDesc: '下 2 塊空中自動亂轉' },
  ghost: { icon: '👻', name: '幽靈', shortDesc: '下 2 塊空中閃爍隱形' },
  bouncy: { icon: '🫧', name: '氣球', shortDesc: '下 1 塊落地彈跳' },
};

/** 特殊魔法詞綴方塊的覆蓋配色 */
export const MODIFIER_PALETTES: Record<PieceModifier, PiecePalette> = {
  vine: {
    base: '#22c55e',
    light: '#bbf7d0',
    dark: '#15803d',
    border: '#14532d',
    accent: '#dcfce7',
  },
  rock: {
    base: '#64748b',
    light: '#cbd5e1',
    dark: '#334155',
    border: '#0f172a',
    accent: '#e2e8f0',
  },
  ice: {
    base: '#7dd3fc',
    light: '#f0f9ff',
    dark: '#0284c7',
    border: '#0369a1',
    accent: '#ffffff',
  },
  bouncy: {
    base: '#f472b6',
    light: '#fce7f3',
    dark: '#db2777',
    border: '#831843',
    accent: '#fdf2f8',
  },
};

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
  lockDelay: 0.7,
  /** 單一塊方塊最多可因移動／旋轉重置緩衝的次數，避免無限卡在塔上 */
  maxLockResets: 3,
  /** 接觸支撐時，旋轉可在這個距離內逐像素尋找能放入凹槽的位置 */
  tuckKickMaxPx: 8,
  /** 確認方塊能向下移動這段距離，才當作找到可塞入的缺口 */
  tuckEntryDepthPx: 8,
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

/** 固定的直條塞塊練習關卡，沿用一般模式的碰撞與鎖定流程。 */
export const TUCK_PRACTICE = {
  relaxedLockDelay: 2.5,
  shelfTopY: -3 * BLOCK_SIZE,
  floorTopY: BLOCK_SIZE / 3,
  startX: -10,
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
