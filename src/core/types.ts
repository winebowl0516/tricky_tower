/** 經典七種四格方塊類型 */
export type PieceKind = 'I' | 'O' | 'T' | 'S' | 'Z' | 'J' | 'L';

/** 遊戲模式：競速、生存、益智（下降死亡線）、無盡練習 */
export type GameMode = 'race' | 'survival' | 'puzzle' | 'endless';

/** 地圖環境干擾強度 */
export type HazardLevel = 'off' | 'normal' | 'chaos';

/** 城堡底座形狀（物理與渲染共用幾何定義） */
export type PlatformType = 'normal' | 'narrow' | 'wide' | 'split' | 'stepped';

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
export type RoundEndReason = 'race_win' | 'lives_out' | 'puzzle_drop' | 'puzzle_laser' | null;

/** 單局規則設定 */
export interface GameConfig {
  mode: GameMode;
  /** 競速模式目標高度（公尺） */
  raceTargetMeters: number;
  /** 生存模式最大愛心數 */
  maxLives: number;
  /** 地圖環境干擾強度 */
  hazardLevel: HazardLevel;
  /** 底座形狀 */
  platformType: PlatformType;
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
  /** 是否正處於接觸下方後的短暫滑步緩衝期（Tuck Window） */
  isGrounded: boolean;
  /** 預計最先碰到的下方 Y 座標（用於繪製落點輔助線，null 表示下方無阻擋） */
  projectedLandingY: number | null;
}

/** 整座塔的唯讀狀態快照（渲染器與未來 Firebase 同步皆使用此格式） */
export interface TowerSnapshot {
  seed: string;
  mode: GameMode;
  status: RoundStatus;
  /** 本局經過秒數 */
  elapsedSeconds: number;
  /** 競速模式目標高度（公尺） */
  raceTargetMeters: number;
  /** 競速模式目前穩定撐在終點線上的累積秒數 */
  raceHoldSeconds: number;
  /** 競速模式達標所需撐住的總秒數 */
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
  /** 底座形狀 */
  platformType: PlatformType;
  /** 目前地圖干擾事件狀態 */
  hazard: HazardSnapshot;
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
  onLand?: (info: { x: number; y: number; kind: PieceKind; hard: boolean }) => void;
  onDrop?: (info: { x: number; kind: PieceKind }) => void;
  onNewBest?: (heightMeters: number) => void;
  onHoldTick?: (secondsLeft: number) => void;
  onRoundEnd?: (result: { status: 'won' | 'lost'; snapshot: TowerSnapshot }) => void;
  onHazardEvent?: (info: { kind: HazardKind; phase: 'warning' | 'active'; strikeX?: number }) => void;
}
