/** 七種一般方塊和競速專用的五格拱形蓋 */
export type PieceKind = 'I' | 'O' | 'T' | 'S' | 'Z' | 'J' | 'L' | 'cap';

/** 遊戲模式：競速、生存、益智（下降死亡線）、無盡練習 */
export type GameMode = 'race' | 'survival' | 'puzzle' | 'endless';

/** 地圖環境干擾強度 */
export type HazardLevel = 'off' | 'normal' | 'chaos';

/** 5 種固定城堡底座形狀 */
export type FixedPlatformType = 'normal' | 'narrow' | 'wide' | 'split' | 'stepped';

/** 單局實際使用的底座形狀（含依種子程序化生成的隨機地形） */
export type PlatformType = FixedPlatformType | 'procedural';

/** 選單／房間可選的底座設定（random 代表每局從 5 種固定底座中隨機抽取） */
export type PlatformChoice = PlatformType | 'random';

/** 單一底座區塊（世界座標，以頂面中心 (topCenterX, topY) 定義） */
export interface PlatformSegment {
  /** 中心 X */
  cx: number;
  /** 頂面 Y（往上為負，0 為基準海平面上方高度） */
  topY: number;
  /** 寬度（像素） */
  w: number;
  /** 厚度（像素） */
  h: number;
}

/** 地圖干擾事件類型 */
export type HazardKind = 'wind' | 'lightning' | 'fog';

/** 白魔法類型（輔助／防禦／自救） */
export type LightSpellKind = 'vine' | 'rock' | 'island' | 'destroy' | 'heal';

/** 黑魔法類型（干擾對手） */
export type DarkSpellKind = 'giant' | 'noRotate' | 'ice' | 'dizzy' | 'ghost' | 'bouncy';

/** 留存在方塊上的魔法物理／外觀詞綴 */
export type PieceModifier = 'vine' | 'rock' | 'ice' | 'bouncy';

/** 藤蔓約束連線快照（世界座標，供渲染器繪製） */
export interface VineLinkSnapshot {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** 白魔法「浮島」生成的靜態魔法平台快照 */
export interface FloatingIslandSnapshot {
  id: number;
  cx: number;
  topY: number;
  w: number;
  h: number;
}

/** 魔法系統即時狀態快照 */
export interface MagicSnapshot {
  enabled: boolean;
  /** 是否允許使用黑魔法（益智模式停用） */
  darkEnabled: boolean;
  /** 是否已充能完畢（可施放白／黑二選一） */
  ready: boolean;
  /** 目前抽到的待命白魔法 */
  lightSpell: LightSpellKind | null;
  /** 目前抽到的待命黑魔法 */
  darkSpell: DarkSpellKind | null;
  /** 下一條尚未越過的高度能量線（公尺）；益智模式為 null */
  nextLineMeters: number | null;
  /** 已觸發過的高度能量線列表（公尺） */
  triggeredLines: number[];
  /** 益智模式目前累積的安全放置進度（0 ~ puzzleBlocksRequired） */
  puzzleCharge: number;
  /** 益智模式每次充能所需方塊數 */
  puzzleChargeRequired: number;
  /** 剩餘待觸發的黑魔法負面效果次數（供 HUD 提示） */
  pendingCurses: {
    giant: number;
    noRotate: number;
    ice: number;
    dizzy: number;
    ghost: number;
    bouncy: number;
  };
  /** 浮島清單 */
  islands: FloatingIslandSnapshot[];
  /** 藤蔓連線清單 */
  vines: VineLinkSnapshot[];
}

/** 目前地圖干擾事件快照 */
export interface HazardSnapshot {
  kind: HazardKind | null;
  phase: 'none' | 'warning' | 'active';
  /** 目前階段進度（0 ~ 1） */
  progress: number;
  /** 風向（-1 往左，1 往右） */
  direction: -1 | 1;
  /** 閃電落點 X（世界座標） */
  strikeX: number;
  /** 閃電擊中瞬間的畫面閃光強度（0 ~ 1） */
  flashAlpha: number;
}

/** 單局勝負狀態 */
export type RoundStatus = 'playing' | 'won' | 'lost';

/** 結束原因（供結算畫面顯示具體說明） */
export type RoundEndReason = 'race_win' | 'lives_out' | 'puzzle_laser' | null;

/** 單局規則設定 */
export interface GameConfig {
  mode: GameMode;
  /** 競速模式目標高度（公尺） */
  raceTargetMeters: number;
  /** 生存模式最大愛心數 */
  maxLives: number;
  /** 地圖環境干擾強度 */
  hazardLevel: HazardLevel;
  /** 本局實際底座形狀 */
  platformType: PlatformType;
  /** 是否啟用黑白魔法系統（僅多人對戰或 debug 測試開啟） */
  magicEnabled?: boolean;
}

/** 相對於質心的方格座標（單位：格） */
export interface GridCell {
  x: number;
  y: number;
}

/**
 * 單一方塊的可序列化狀態快照。
 * 設計為精簡結構，方便未來第二階段直接透過 Firebase 同步給對手端渲染。
 */
export interface PieceSnapshot {
  id: number;
  kind: PieceKind;
  x: number;
  y: number;
  angle: number;
  /** 是否已大致穩定（計入有效高度） */
  stable: boolean;
  fallSpeed?: number;
  /** 魔法詞綴（藤蔓／岩石／寒冰／彈力） */
  modifier?: PieceModifier | null;
  /** 縮放倍率（預設 1，巨型化為 2） */
  scale?: number;
  /** 是否已被藤蔓融合成一體（保留原色並纏繞藤蔓貼圖） */
  vineWrapped?: boolean;
  /** 競速最後的封頂方塊。 */
  crown?: boolean;
}

/** 正在空中受玩家操控的方塊快照 */
export interface ActivePieceSnapshot {
  id: number;
  kind: PieceKind;
  x: number;
  y: number;
  targetX: number;
  angle: number;
  rotationSteps: number;
  isHardDropping: boolean;
  /** 接觸台面後，旁邊有可用方向鍵塞入的缺口。 */
  canTuck?: boolean;
  tuckTargets?: readonly { x: number; y: number }[];
  tuckRemaining?: number;
  crown?: boolean;
  /** 預計最先碰到的下方 Y 座標（用於繪製落點輔助線，null 表示下方無阻擋） */
  projectedLandingY: number | null;
  /** 魔法詞綴（藤蔓／岩石／寒冰／彈力） */
  modifier?: PieceModifier | null;
  /** 縮放倍率（預設 1，巨型化為 2） */
  scale?: number;
  /** 是否被黑魔法鎖定旋轉 */
  rotationLocked?: boolean;
  /** 是否處於隨機亂轉狀態 */
  dizzy?: boolean;
  /** 是否處於幽靈閃爍狀態 */
  ghost?: boolean;
}

/** 整座塔的唯讀狀態快照（渲染器與未來 Firebase 同步皆使用此格式） */
export interface TowerSnapshot {
  skin?: string;
  seed: string;
  mode: GameMode;
  status: RoundStatus;
  /** 本局經過秒數 */
  elapsedSeconds: number;
  /** 競速模式目標高度（公尺） */
  raceTargetMeters: number;
  /** 競速達標後已連續穩定的時間 */
  raceHoldSeconds: number;
  /** 競速達標後所需的穩定時間 */
  raceHoldRequired: number;
  /** 生存模式剩餘愛心 */
  lives: number;
  /** 生存模式最大愛心 */
  maxLives: number;
  /** 益智模式目前雷射死亡線高度（公尺） */
  puzzleLaserMeters: number;
  /** 益智模式目前有效安全方塊數（在雷射線以下且未掉落） */
  puzzleScore: number;
  /** 本局結束原因 */
  endReason: RoundEndReason;
  /** 地圖干擾強度 */
  hazardLevel: HazardLevel;
  /** 本局實際底座形狀 */
  platformType: PlatformType;
  /** 本局實際底座幾何區塊（物理與渲染共用，支援程序化隨機地形） */
  platformSegments: PlatformSegment[];
  /** 目前地圖干擾事件狀態 */
  hazard: HazardSnapshot;
  /** 目前魔法系統狀態（未啟用時 enabled 為 false） */
  magic: MagicSnapshot;
  stacked: PieceSnapshot[];
  active: ActivePieceSnapshot | null;
  nextKind: PieceKind;
  /** 目前穩定最高高度（公尺） */
  heightMeters: number;
  /** 本局曾經達到的最高穩定高度（公尺） */
  bestHeightMeters: number;
  /** 穩定最高點的 Y 座標（世界座標，往上為負；0 代表底座頂面） */
  highestStableY: number;
  /** 建議攝影機對準的 Y 座標（世界座標） */
  cameraTargetY: number;
  /** 已放下方塊數 */
  placedCount: number;
  /** 掉落失誤次數 */
  droppedCount: number;
  /** 整個已堆疊塔的質心 X 座標（用於輔助顯示重心偏移） */
  towerCenterOfMassX: number | null;
}

/** 引擎向外發出的事件，用來驅動音效、粒子與畫面震動 */
export interface TowerEvents {
  onMove?: () => void;
  onRotate?: () => void;
  onLand?: (info: {
    x: number;
    y: number;
    kind: PieceKind;
    hard: boolean;
    fallSpeed: number;
    tucked: boolean;
    sealed: boolean;
    modifier?: PieceModifier | null;
  }) => void;
  onSplash?: (x: number) => void;
  onDrop?: (info: { x: number; kind: PieceKind }) => void;
  onNewBest?: (heightMeters: number) => void;
  onHoldTick?: (secondsLeft: number) => void;
  onRoundEnd?: (result: { status: 'won' | 'lost'; snapshot: TowerSnapshot }) => void;
  onHazardEvent?: (info: { kind: HazardKind; phase: 'warning' | 'active'; strikeX?: number }) => void;
  onMagicReady?: (info: { light: LightSpellKind; dark: DarkSpellKind | null }) => void;
  onLightSpellCast?: (info: { spell: LightSpellKind; x: number; y: number }) => void;
  onDarkSpellReceived?: (info: { spell: DarkSpellKind }) => void;
  onRotateBlocked?: () => void;
}
