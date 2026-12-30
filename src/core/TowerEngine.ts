import Matter from 'matter-js';
import {
  BLOCK_SIZE,
  CONTROL,
  DROP_FAIL_Y,
  FIXED_DT,
  SEA_Y,
  getPlatformSegments,
  HALF_BLOCK,
  HAZARDS,
  MAGIC,
  PHYSICS,
  PIXELS_PER_METER,
  PLATFORM_HALF_WIDTH,
  PLAYFIELD_HALF_WIDTH,
  RULES,
} from './constants';
import { getPieceLocalBounds, getPieceTopY, getRotatedCellOffsets, PIECE_CELLS, PIECE_COLLIDERS } from './pieces';
import { createRandomSeed, PieceBag, SeededRng } from './rng';
import type {
  ActivePieceSnapshot,
  DarkSpellKind,
  GameConfig,
  HazardKind,
  HazardSnapshot,
  LightSpellKind,
  MagicSnapshot,
  PieceKind,
  PieceModifier,
  PieceSnapshot,
  PlatformSegment,
  PlatformType,
  RoundEndReason,
  RoundStatus,
  TowerEvents,
  TowerSnapshot,
} from './types';

interface StackedPiece {
  id: number;
  kind: PieceKind;
  body: Matter.Body;
  stable: boolean;
  modifier: PieceModifier | null;
  scale: number;
  /** 是否已被藤蔓融合成一體 */
  vineWrapped: boolean;
  /** 相對於所屬剛體質心的局部偏移與角度（單體時為 0，藤蔓融合後為相對偏移） */
  localOffsetX: number;
  localOffsetY: number;
  localAngle: number;
  /** 彈力氣球已彈跳次數（達到上限後停止主動彈跳以免卡死） */
  bounceIndex: number;
  /** 彈跳冷卻（秒），避免同一幀重複觸發 */
  bounceCooldown: number;
  /** 上一個固定物理步長的世界座標，用於高更新率螢幕的渲染插值 */
  prevX: number;
  prevY: number;
  prevAngle: number;
}

interface FloatingIslandBody {
  id: number;
  cx: number;
  topY: number;
  w: number;
  h: number;
  body: Matter.Body;
}

/** 藤蔓融合後的視覺連線（物理已透過複合剛體完全一體化，此處僅作繪製用） */
interface VineLinkVisual {
  pieceAId: number;
  pieceBId?: number;
  staticBody?: Matter.Body;
  staticPoint?: { x: number; y: number };
}

interface ActivePieceState {
  id: number;
  kind: PieceKind;
  x: number;
  y: number;
  prevX: number;
  prevY: number;
  prevAngle: number;
  targetX: number;
  /** 0, 1, 2, 3 分別代表 0°、90°、180°、270° */
  rotationSteps: number;
  /** 顯示與平滑補間用角度（弧度） */
  angle: number;
  isHardDropping: boolean;
  /** 接觸側邊有缺口的台面時，僅等待塞入指令。 */
  tuckContact: { y: number; timeLeft: number; targets?: { x: number; y: number }[] } | null;
  /** 正沿已確認的側向入口移動。 */
  tuckTravel: boolean;
  /** 完整走完側塞路徑時的位置，落地後才認列。 */
  tuckEnd?: { x: number; y: number; rotation: number };
  /** 推擠冷卻（秒），避免同一幀連續施加過大推力 */
  nudgeCooldown: number;
  modifier: PieceModifier | null;
  scale: number;
  rotationLocked: boolean;
  dizzy: boolean;
  dizzyTimer: number;
  ghost: boolean;
}

const HALF_PI = Math.PI / 2;

/**
 * 單座高塔的核心模擬引擎。
 * 特色：
 * 1. 空中階段採 Kinematic 精準操控（半格即時步進、順暢旋轉、支援沿塔側滑下）。
 * 2. 碰到底座或已堆疊方塊的瞬間，以二分法精準貼合後轉為 Matter.js 平整複合剛體，避免嵌入反彈。
 * 3. 支援固定時間步長渲染插值（getSnapshot(alpha)），徹底消除 60/120/144Hz 微卡頓。
 * 4. 完全獨立於 DOM 與 Canvas，並輸出可序列化的 TowerSnapshot，方便未來串接 Firebase 聯機。
 */
export class TowerEngine {
  private readonly engine: Matter.Engine;
  private readonly world: Matter.World;
  private platformBodies: Matter.Body[] = [];
  private platformSegments: PlatformSegment[] = [];
  /** 垂直落地探測剛體（精確尺寸，避免嵌入下方方塊才觸發釋放） */
  private readonly probeExact: Matter.Body[];
  /** 水平側滑探測剛體（微縮 1.4px，允許緊貼高塔側面滑下不卡住） */
  private readonly probeSlide: Matter.Body[];
  /** 巨型化（2×）專用探測剛體 */
  private readonly probeExactGiant: Matter.Body[];
  private readonly probeSlideGiant: Matter.Body[];
  /** 塞塊使用與落地剛體相同的單格寬度，不借用側滑容差。 */
  private readonly probeTuck: Matter.Body[];
  private readonly probeTuckGiant: Matter.Body[];
  /** 浮島防重疊探測剛體 */
  private readonly islandProbe: Matter.Body;
  private readonly events: TowerEvents;

  private seed: string;
  private config: GameConfig;
  private status: RoundStatus = 'playing';
  private elapsedSeconds = 0;
  private raceHoldSeconds: number | null = null;
  private raceCrownId: number | null = null;
  private lastHoldTickSec = -1;
  private lives: number;
  private puzzleLaserMeters: number = RULES.puzzleStartMeters;
  private puzzleScore = 0;
  private puzzlePlacementId: number | null = null;
  private endReason: RoundEndReason = null;
  private bag: PieceBag;
  private hazardRng: SeededRng;
  private magicRng: SeededRng;
  private magicReady = false;
  private readyLightSpell: LightSpellKind | null = null;
  private readyDarkSpell: DarkSpellKind | null = null;
  private triggeredLines = new Set<number>();
  private puzzleCharge = 0;
  private pendingLightModifier: 'vine' | 'rock' | null = null;
  private pendingCurses = {
    giant: 0,
    noRotate: 0,
    ice: 0,
    dizzy: 0,
    ghost: 0,
    bouncy: 0,
  };
  private islands: FloatingIslandBody[] = [];
  private vines: VineLinkVisual[] = [];
  private nextIslandId = 1;
  private lastIslandSide: -1 | 1 = 1;
  private hazardCooldown = 0;
  private hazardKind: HazardKind | null = null;
  private lastHazardKind: HazardKind | null = null;
  private hazardPhase: 'none' | 'warning' | 'active' = 'none';
  private hazardTimer = 0;
  private hazardDuration = 1;
  private hazardDirection: -1 | 1 = 1;
  private hazardStrikeX = 0;
  private hazardFlashAlpha = 0;
  private nextId = 1;
  private stacked: StackedPiece[] = [];
  private active: ActivePieceState | null = null;
  private spawnTimer = 0;

  private softDropHeld = false;
  private heightMeters = 0;
  private bestHeightMeters = 0;
  private highestStableY = 0;
  /** 鏡頭焦點（對準塔頂附近，開局稍微高於底座讓畫面比例舒適） */
  private cameraFocusY = -BLOCK_SIZE * 0.6;
  private prevCameraFocusY = -BLOCK_SIZE * 0.6;
  /** 鏡頭目標焦點（含死區與向下延遲，避免晃動時上下亂跳） */
  private cameraDesiredY = -BLOCK_SIZE * 0.6;
  private cameraDropDelay = 0;

  private placedCount = 0;
  private droppedCount = 0;
  private lastAnnouncedBest = 0;

  constructor(seed?: string, events: TowerEvents = {}, config?: Partial<GameConfig>) {
    this.seed = seed && seed.trim().length > 0 ? seed.trim().toUpperCase() : createRandomSeed();
    this.events = events;
    this.config = {
      mode: config?.mode ?? 'race',
      raceTargetMeters: config?.raceTargetMeters ?? RULES.raceTargets[0],
      maxLives: config?.maxLives ?? RULES.survivalLives,
      hazardLevel: config?.hazardLevel ?? 'normal',
      platformType: config?.platformType ?? 'normal',
      magicEnabled: Boolean(config?.magicEnabled),
    };
    this.lives = this.config.maxLives;
    this.bag = new PieceBag(this.seed);
    this.hazardRng = new SeededRng(`${this.seed}_HAZARD`);
    this.magicRng = new SeededRng(`${this.seed}_MAGIC`);
    this.resetHazardState();

    this.engine = Matter.Engine.create({
      gravity: { x: 0, y: PHYSICS.gravityY, scale: 0.001 },
      enableSleeping: true,
      positionIterations: PHYSICS.positionIterations,
      velocityIterations: PHYSICS.velocityIterations,
      constraintIterations: PHYSICS.constraintIterations,
    });
    this.world = this.engine.world;

    // 監聽碰撞事件：讓「彈力氣球」方塊在碰撞時主動彈跳（繞過 Matter.js 低速靜止門檻）
    Matter.Events.on(this.engine, 'collisionStart', (event) => {
      for (const pair of event.pairs) {
        const rootA = pair.bodyA.parent || pair.bodyA;
        const rootB = pair.bodyB.parent || pair.bodyB;
        this.tryTriggerBouncyBody(rootA);
        this.tryTriggerBouncyBody(rootB);
      }
    });

    // 依底座類型建立城堡石造靜態剛體
    this.rebuildPlatform(this.config.platformType);

    // 垂直落地探測與水平側滑探測採用與實際剛體一致的微縮容差，讓 1 格寬縫隙好進且不誤觸發側面落地
    const maxCells = Math.max(...Object.values(PIECE_CELLS).map(cells => cells.length));
    const exactSize = BLOCK_SIZE - PHYSICS.colliderInset;
    this.probeExact = Array.from({ length: maxCells }, () =>
      Matter.Bodies.rectangle(0, 0, exactSize - 0.6, exactSize, { isStatic: true })
    );
    this.probeSlide = Array.from({ length: maxCells }, () =>
      Matter.Bodies.rectangle(0, 0, exactSize - 0.8, exactSize - 0.8, { isStatic: true })
    );
    const giantExact = BLOCK_SIZE * MAGIC.giantScale - PHYSICS.colliderInset;
    this.probeExactGiant = Array.from({ length: maxCells }, () =>
      Matter.Bodies.rectangle(0, 0, giantExact - 0.6, giantExact, { isStatic: true })
    );
    this.probeSlideGiant = Array.from({ length: maxCells }, () =>
      Matter.Bodies.rectangle(0, 0, giantExact - 0.8, giantExact - 0.8, { isStatic: true })
    );
    this.probeTuck = Array.from({ length: maxCells }, () =>
      Matter.Bodies.rectangle(0, 0, exactSize, exactSize, { isStatic: true })
    );
    this.probeTuckGiant = Array.from({ length: maxCells }, () =>
      Matter.Bodies.rectangle(0, 0, giantExact, giantExact, { isStatic: true })
    );
    this.islandProbe = Matter.Bodies.rectangle(0, 0, MAGIC.islandWidth, MAGIC.islandHeight, {
      isStatic: true,
    });

    this.spawnNextPiece();
  }

  /** 重新開始本局（可指定新種子與規則設定；省略則沿用目前設定） */
  reset(newSeed?: string, newConfig?: Partial<GameConfig>): void {
    const removedBodies = new Set<number>();
    for (const item of this.stacked) {
      if (!removedBodies.has(item.body.id)) {
        removedBodies.add(item.body.id);
        Matter.Composite.remove(this.world, item.body);
      }
    }
    for (const island of this.islands) {
      Matter.Composite.remove(this.world, island.body);
    }
    this.stacked = [];
    this.vines = [];
    this.islands = [];
    this.nextIslandId = 1;
    this.lastIslandSide = 1;
    this.active = null;
    this.spawnTimer = 0;
    this.nextId = 1;
    this.softDropHeld = false;
    this.status = 'playing';
    this.elapsedSeconds = 0;
    this.raceHoldSeconds = null;
    this.raceCrownId = null;
    this.lastHoldTickSec = -1;
    this.puzzleLaserMeters = RULES.puzzleStartMeters;
    this.puzzleScore = 0;
    this.puzzlePlacementId = null;
    this.endReason = null;
    this.heightMeters = 0;
    this.bestHeightMeters = 0;
    this.highestStableY = 0;
    this.cameraFocusY = -BLOCK_SIZE * 0.6;
    this.prevCameraFocusY = -BLOCK_SIZE * 0.6;
    this.cameraDesiredY = -BLOCK_SIZE * 0.6;
    this.cameraDropDelay = 0;
    this.placedCount = 0;
    this.droppedCount = 0;
    this.lastAnnouncedBest = 0;

    let platformChanged = false;
    if (newConfig) {
      const nextPlatform = newConfig.platformType ?? this.config.platformType;
      platformChanged = nextPlatform !== this.config.platformType;
      this.config = {
        mode: newConfig.mode ?? this.config.mode,
        raceTargetMeters: newConfig.raceTargetMeters ?? this.config.raceTargetMeters,
        maxLives: newConfig.maxLives ?? this.config.maxLives,
        hazardLevel: newConfig.hazardLevel ?? this.config.hazardLevel,
        platformType: nextPlatform,
        magicEnabled: newConfig.magicEnabled ?? this.config.magicEnabled,
      };
    }
    this.lives = this.config.maxLives;

    const prevSeed = this.seed;
    if (newSeed !== undefined) {
      this.seed = newSeed.trim().length > 0 ? newSeed.trim().toUpperCase() : createRandomSeed();
    }
    const seedChanged = this.seed !== prevSeed;
    if (platformChanged || (this.config.platformType === 'procedural' && seedChanged)) {
      this.rebuildPlatform(this.config.platformType);
    }
    this.bag = new PieceBag(this.seed);
    this.hazardRng = new SeededRng(`${this.seed}_HAZARD`);
    this.magicRng = new SeededRng(`${this.seed}_MAGIC`);
    this.resetHazardState();
    this.resetMagicState();
    Matter.Engine.clear(this.engine);

    this.spawnNextPiece();
  }

  getConfig(): GameConfig {
    return { ...this.config };
  }

  getSeed(): string {
    return this.seed;
  }

  /** 達標倒數期間暫停操作與計時。 */
  private isRaceHolding(): boolean {
    return this.status === 'playing' && this.raceHoldSeconds !== null;
  }

  /** 左右移動半格（-1 往左，1 往右）；若途中遇阻則盡量貼近並輕推側面方塊 */
  moveHorizontal(dir: -1 | 1): void {
    if (!this.active || this.active.isHardDropping || this.active.tuckTravel || this.isRaceHolding()) return;

    const piece = this.active;
    const bounds = getPieceLocalBounds(piece.kind, piece.rotationSteps * HALF_PI, piece.scale);
    const minCenterX = -PLAYFIELD_HALF_WIDTH - bounds.minX;
    const maxCenterX = PLAYFIELD_HALF_WIDTH - bounds.maxX;
    const limit = dir < 0 ? minCenterX : maxCenterX;
    const entrance = this.findTuckEntrance(piece, dir, limit);
    if (entrance !== null) {
      piece.targetX = entrance.x;
      piece.y = piece.prevY = entrance.y;
      piece.angle = piece.prevAngle = piece.rotationSteps * HALF_PI;
      piece.tuckContact = null;
      piece.tuckEnd = undefined;
      piece.tuckTravel = true;
      this.events.onMove?.();
      return;
    }
    if (piece.tuckContact && piece.tuckContact.timeLeft > 0) return;
    const startX = piece.x;
    const desired = Math.max(minCenterX, Math.min(maxCenterX, startX + dir * HALF_BLOCK));

    if (Math.abs(desired - startX) < 0.01) return;

    // 細分掃描：能移多少就移多少（讓 8px / 16px 的微縫也能貼進去）
    let bestX = startX;
    const steps = 10;
    let blockedBody: Matter.Body | null = null;
    for (let i = 1; i <= steps; i++) {
      const testX = startX + ((desired - startX) * i) / steps;
      const hit = this.findCollision(piece.kind, testX, piece.y, piece.rotationSteps, true, piece.scale);
      if (hit) {
        blockedBody = hit;
        break;
      }
      bestX = testX;
    }

    if (Math.abs(bestX - startX) > 0.2) {
      // 當次輸入直接完成位移，畫面與碰撞位置同步，不累積尚未走完的步數。
      piece.x = piece.prevX = piece.targetX = bestX;
      this.events.onMove?.();
    } else if (blockedBody && !blockedBody.isStatic && piece.nudgeCooldown <= 0) {
      // 溫和推擠旁邊的動態方塊，用來撐開極細微縫隙或把微歪的方塊輕輕推正
      this.applyGentleNudge(blockedBody, dir);
      piece.nudgeCooldown = 0.09;
    }
  }

  /** 旋轉 90°，受阻時嘗試水平與微幅上抬的踢牆位移。 */
  rotate(dir: -1 | 1): void {
    this.tryRotate(dir, false);
  }

  private tryRotate(dir: -1 | 1, ignoreLock: boolean): boolean {
    if (!this.active || this.active.isHardDropping || this.active.tuckTravel || this.isRaceHolding()) return false;
    if (!ignoreLock && this.active.rotationLocked) {
      this.events.onRotateBlocked?.();
      return false;
    }
    if (this.active.kind === 'O') return false;

    const piece = this.active;
    if (piece.tuckContact && piece.tuckContact.timeLeft > 0) return false;
    const nextRot = (piece.rotationSteps + dir + 4) % 4;
    const nextAngle = nextRot * HALF_PI;
    const bounds = getPieceLocalBounds(piece.kind, nextAngle, piece.scale);
    const minCenterX = -PLAYFIELD_HALF_WIDTH - bounds.minX;
    const maxCenterX = PLAYFIELD_HALF_WIDTH - bounds.maxX;
    const kickScale = piece.scale;
    const xKickOffsets = [0, -0.5, 0.5, -1, 1, -1.5, 1.5, -2, 2].map(v => v * HALF_BLOCK * kickScale);
    const yKickOffsets = [0, -6, -12];
    let placement: { x: number; y: number } | null = null;

    search:
    for (const ky of yKickOffsets) {
      for (const kx of xKickOffsets) {
        const testX = piece.x + kx;
        const testY = piece.y + ky * kickScale;
        if (testX < minCenterX || testX > maxCenterX) {
          continue;
        }
        if (this.wouldCollide(piece.kind, testX, testY, nextRot, true, piece.scale)) continue;

        placement = { x: testX, y: testY };
        break search;
      }
    }
    if (!placement) return false;

    const { x, y } = placement;
    // 踢牆的位移與旋轉一起生效，避免在原地用新角度穿進旁邊的方塊。
    if (x !== piece.x || y !== piece.y) {
      piece.x = piece.prevX = x;
      piece.y = piece.prevY = y;
      piece.angle = piece.prevAngle = nextAngle;
    }
    piece.rotationSteps = nextRot;
    const aligned = this.alignToHalfGrid(x, piece.kind, nextRot, piece.scale);
    const clampedAligned = Math.max(minCenterX, Math.min(maxCenterX, aligned));
    piece.targetX = this.wouldCollide(piece.kind, clampedAligned, y, nextRot, true, piece.scale)
      ? x
      : clampedAligned;
    piece.prevX = piece.x = this.trySlideHorizontal(x, piece.targetX);
    piece.targetX = piece.x;
    if (!ignoreLock) this.events.onRotate?.();
    return true;
  }

  setSoftDrop(held: boolean): void {
    this.softDropHeld = this.isRaceHolding() ? false : held;
  }

  /** 觸發急墜（保留物理下落與撞擊感，非瞬間傳送） */
  hardDrop(): void {
    if (!this.active || this.active.isHardDropping || this.isRaceHolding()) return;
    this.active.isHardDropping = true;
    if (this.active.tuckTravel) {
      this.active.tuckTravel = false;
      this.active.targetX = this.active.x;
    }
    this.active.x = this.trySlideHorizontal(this.active.x, this.active.targetX);
    this.active.targetX = this.active.x;
    this.active.angle = this.active.rotationSteps * HALF_PI;
    this.active.prevAngle = this.active.angle;
  }

  private checkSplash(kind: PieceKind, scale: number, x: number, y: number, angle: number,
    prevY: number, prevAngle: number): void {
    if (!this.events.onSplash || y < SEA_Y - BLOCK_SIZE * scale * 2.2) return;
    const bottom = -getPieceTopY(kind, -y, angle + Math.PI, scale);
    const previous = -getPieceTopY(kind, -prevY, prevAngle + Math.PI, scale);
    if (previous < SEA_Y && bottom >= SEA_Y) this.events.onSplash(x);
  }

  /** 推進固定時間步長（dt 單位為秒） */
  step(dt: number): void {
    // 0. 記錄上一幀世界座標供渲染插值，並更新彈力氣球冷卻
    this.prevCameraFocusY = this.cameraFocusY;
    for (const item of this.stacked) {
      const world = this.getPieceWorldTransform(item);
      item.prevX = world.x;
      item.prevY = world.y;
      item.prevAngle = world.angle;
      if (item.bounceCooldown > 0) {
        item.bounceCooldown = Math.max(0, item.bounceCooldown - dt);
      }
    }
    if (this.active) {
      this.active.prevX = this.active.x;
      this.active.prevY = this.active.y;
      this.active.prevAngle = this.active.angle;
    }

    // 1. 達標後仍推進物理，暫停干擾並由穩定判定處理計時。
    if (this.status === 'playing') {
      if (!this.isRaceHolding()) {
        this.updateHazards(dt);
        const falling = this.active;
        this.updateActivePiece(dt);
        // 巨型長條有機會在轉為剛體之前先碰到水面。
        if (falling) this.checkSplash(falling.kind, falling.scale, falling.x, falling.y,
          falling.angle, falling.prevY, falling.prevAngle);
        if (!this.isRaceHolding()) this.elapsedSeconds += dt;
      } else {
        this.softDropHeld = false;
      }
    } else if (this.hazardFlashAlpha > 0) {
      this.hazardFlashAlpha = Math.max(0, this.hazardFlashAlpha - dt * 2.5);
    }

    // 2. 以 2 次子步進推進 Matter.js 物理世界（等效 120Hz）並限制最高速度，徹底防止高速穿模
    const subDtMs = (dt * 1000) / 2;
    this.clampDynamicVelocities();
    Matter.Engine.update(this.engine, subDtMs);
    this.clampDynamicVelocities();
    Matter.Engine.update(this.engine, subDtMs);

    // 3. 更新穩定度、高度、鏡頭焦點、勝負規則與移除掉落方塊
    this.evaluateTower(dt);
  }

  /** 供多人同步節流預檢用的輕量狀態（避免每幀重複產生完整快照與落點掃描） */
  getPublishMeta(): {
    status: RoundStatus;
    lives: number;
    racePhase: 'crown' | 'holding' | null;
  } {
    const racePhase =
      (this.raceHoldSeconds ?? 0) > 0
        ? 'holding'
        : this.active && this.active.id === this.raceCrownId
          ? 'crown'
          : null;
    return {
      status: this.status,
      lives: this.lives,
      racePhase,
    };
  }

  /**
   * 取得目前整座塔的快照。
   * @param alpha 固定時間步長渲染插值係數（0~1，預設 1 為最新物理狀態；Firebase 同步請傳 1）
   */
  getSnapshot(alpha = 1): TowerSnapshot {
    const t = Math.max(0, Math.min(1, alpha));

    const stackedSnapshots: PieceSnapshot[] = this.stacked.map((item) => {
      const world = this.getPieceWorldTransform(item);
      return {
        id: item.id,
        kind: item.kind,
        x: item.prevX + (world.x - item.prevX) * t,
        y: item.prevY + (world.y - item.prevY) * t,
        angle: item.prevAngle + normalizeAngleDiff(world.angle - item.prevAngle) * t,
        stable: item.stable,
        fallSpeed: (world.y - item.prevY) / FIXED_DT,
        modifier: item.modifier,
        scale: item.scale,
        vineWrapped: item.vineWrapped,
        crown: item.id === this.raceCrownId,
      };
    });

    let activeSnapshot: ActivePieceSnapshot | null = null;
    if (this.active) {
      const interpX = this.active.prevX + (this.active.x - this.active.prevX) * t;
      const interpY = this.active.prevY + (this.active.y - this.active.prevY) * t;
      const interpAngle =
        this.active.prevAngle + normalizeAngleDiff(this.active.angle - this.active.prevAngle) * t;

      activeSnapshot = {
        id: this.active.id,
        kind: this.active.kind,
        x: interpX,
        y: interpY,
        targetX: this.active.targetX,
        angle: interpAngle,
        rotationSteps: this.active.rotationSteps,
        isHardDropping: this.active.isHardDropping,
        canTuck: Boolean(this.active.tuckContact?.targets?.length && this.active.tuckContact.timeLeft > 0),
        tuckTargets: this.active.tuckContact?.targets,
        tuckRemaining: (this.active.tuckContact?.timeLeft ?? 0) / CONTROL.tuckInputWindow,
        crown: this.active.id === this.raceCrownId,
        projectedLandingY: this.computeProjectedLandingY(this.active, interpX, interpY),
        modifier: this.active.modifier,
        scale: this.active.scale,
        rotationLocked: this.active.rotationLocked,
        dizzy: this.active.dizzy,
        ghost: this.active.ghost,
      };
    }

    // 計算已堆疊穩定方塊的整體質心 X（對共用複合剛體去重，並跳過靜態藤蔓團以免 Infinity）
    let massSum = 0;
    let weightedX = 0;
    const seenMassBodies = new Set<number>();
    for (const item of this.stacked) {
      if (item.stable && !item.body.isStatic && !seenMassBodies.has(item.body.id)) {
        seenMassBodies.add(item.body.id);
        massSum += item.body.mass;
        weightedX += item.body.position.x * item.body.mass;
      }
    }

    const interpCamY = this.prevCameraFocusY + (this.cameraFocusY - this.prevCameraFocusY) * t;

    return {
      seed: this.seed,
      mode: this.config.mode,
      status: this.status,
      elapsedSeconds: this.elapsedSeconds,
      raceTargetMeters: this.config.raceTargetMeters,
      raceHoldSeconds: this.raceHoldSeconds ?? 0,
      raceHoldRequired: RULES.raceHoldSeconds,
      lives: this.lives,
      maxLives: this.config.maxLives,
      puzzleLaserMeters: this.puzzleLaserMeters,
      puzzleScore: this.puzzleScore,
      endReason: this.endReason,
      hazardLevel: this.config.hazardLevel,
      platformType: this.config.platformType,
      platformSegments: this.platformSegments,
      hazard: this.getHazardSnapshot(),
      magic: this.getMagicSnapshot(),
      stacked: stackedSnapshots,
      active: activeSnapshot,
      nextKind: this.bag.peek(),
      heightMeters: this.heightMeters,
      bestHeightMeters: this.bestHeightMeters,
      highestStableY: this.highestStableY,
      cameraTargetY: interpCamY,
      placedCount: this.placedCount,
      droppedCount: this.droppedCount,
      towerCenterOfMassX: massSum > 0 ? weightedX / massSum : null,
    };
  }

  private spawnNextPiece(asCrown = false): void {
    const kind = asCrown ? 'cap' : this.bag.draw();
    let scale = 1;
    let modifier: PieceModifier | null = null;
    let rotationLocked = false;
    let dizzy = false;
    let ghost = false;

    if (this.config.magicEnabled && !asCrown) {
      if (this.pendingLightModifier) {
        modifier = this.pendingLightModifier;
        this.pendingLightModifier = null;
      }
      if (this.pendingCurses.giant > 0) {
        scale = MAGIC.giantScale;
        this.pendingCurses.giant -= 1;
      }
      if (this.pendingCurses.noRotate > 0) {
        rotationLocked = true;
        this.pendingCurses.noRotate -= 1;
      }
      if (this.pendingCurses.dizzy > 0) {
        dizzy = true;
        this.pendingCurses.dizzy -= 1;
      }
      if (this.pendingCurses.ghost > 0) {
        ghost = true;
        this.pendingCurses.ghost -= 1;
      }
      // 白魔法詞綴優先於黑魔法物理詞綴；若尚未附魔則套用寒冰或彈力
      if (!modifier && this.pendingCurses.ice > 0) {
        modifier = 'ice';
        this.pendingCurses.ice -= 1;
      } else if (!modifier && this.pendingCurses.bouncy > 0) {
        modifier = 'bouncy';
        this.pendingCurses.bouncy -= 1;
      }
    }

    const spawnRefY = Math.min(this.cameraDesiredY, this.highestStableY);
    const extraOffset = scale > 1 ? BLOCK_SIZE * 1.6 : 0;
    const spawnY = asCrown
      ? spawnRefY - 4 * BLOCK_SIZE
      : Math.min(CONTROL.minSpawnY - extraOffset, spawnRefY - CONTROL.spawnOffsetY - extraOffset);
    const alignedX = this.alignToHalfGrid(0, kind, 0, scale);

    this.active = {
      id: this.nextId++,
      kind,
      x: alignedX,
      y: spawnY,
      prevX: alignedX,
      prevY: spawnY,
      prevAngle: 0,
      targetX: alignedX,
      rotationSteps: 0,
      angle: 0,
      isHardDropping: false,
      tuckContact: null,
      tuckTravel: false,
      nudgeCooldown: 0,
      modifier,
      scale,
      rotationLocked,
      dizzy,
      dizzyTimer: MAGIC.dizzyIntervalSec,
      ghost,
    };
    if (asCrown) this.raceCrownId = this.active.id;
  }

  /** 確保方塊邊緣對齊半格刻度，左右微調時視覺最整齊 */
  private alignToHalfGrid(x: number, kind: PieceKind, rotationSteps: number, scale = 1): number {
    const bounds = getPieceLocalBounds(kind, rotationSteps * HALF_PI, scale);
    const leftEdge = x + bounds.minX;
    const snappedLeft = Math.round(leftEdge / HALF_BLOCK) * HALF_BLOCK;
    return snappedLeft - bounds.minX;
  }

  private updateActivePiece(dt: number): void {
    if (!this.active) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        this.spawnNextPiece();
      }
      return;
    }

    const piece = this.active;
    const fallSpeed = piece.isHardDropping
      ? CONTROL.hardDropSpeed
      : this.softDropHeld
        ? CONTROL.softDropSpeed
        : CONTROL.normalFallSpeed;
    if (piece.tuckTravel) {
      this.advanceSideTuck(piece, dt);
      if (piece.tuckTravel) return;
    }
    const contact = piece.tuckContact;
    if (contact && contact.timeLeft > 0) {
      const supported = !this.depenetrateActivePiece() &&
        this.wouldCollide(piece.kind, piece.x, piece.y + 1, piece.rotationSteps, false, piece.scale);
      if (supported && !piece.isHardDropping) {
        const previous = contact.timeLeft;
        contact.timeLeft = Math.max(0, previous - dt);
        // 塔仍可能移動，短暫等待期間定期更新提示，按鍵時仍會重新檢查整條路徑。
        if (contact.timeLeft > 0 && Math.ceil(previous * 10) !== Math.ceil(contact.timeLeft * 10)) {
          contact.targets = this.tuckTargets(piece);
        }
        if (contact.timeLeft === 0) this.releaseActivePiece(false, fallSpeed);
        return;
      }
      contact.timeLeft = 0;
    }

    if (piece.nudgeCooldown > 0) {
      piece.nudgeCooldown = Math.max(0, piece.nudgeCooldown - dt);
    }

    // 黑魔法「隨機亂轉」：在空中未接觸時定期自動旋轉 90°
    if (piece.dizzy && !piece.isHardDropping) {
      piece.dizzyTimer -= dt;
      if (piece.dizzyTimer <= 0) {
        piece.dizzyTimer = MAGIC.dizzyIntervalSec;
        const dir: -1 | 1 = this.magicRng.next() < 0.5 ? -1 : 1;
        this.tryRotate(dir, true);
      }
    }

    // 2. 角度平滑補間（走最短旋轉方向）
    const targetAngle = piece.rotationSteps * HALF_PI;
    const diffAngle = normalizeAngleDiff(targetAngle - piece.angle);
    if (Math.abs(diffAngle) < 0.002) {
      piece.angle = targetAngle;
    } else {
      const rAlpha = 1 - Math.exp(-CONTROL.rotationLerpRate * dt);
      piece.angle += diffAngle * rAlpha;
    }

    // 2.5 防穿模推出：僅在實質嵌入（depth > 2.5px）時向上推出，避免 0.1px 側面擦邊把方塊頂飛或卡在空中
    this.depenetrateActivePiece();

    // 3. 垂直下落（子步進避免穿透；有窄縫才保留一次塞入時機）
    let remainingY = fallSpeed * dt;
    while (remainingY > 0) {
      const stepY = Math.min(remainingY, CONTROL.maxCollisionStep);
      const nextY = piece.y + stepY;

      if (this.wouldCollide(piece.kind, piece.x, nextY, piece.rotationSteps, false, piece.scale)) {
        // 用二分法找最接近但不重疊的精準 Y，避免剛體生成時因重疊而被彈飛
        let low = piece.y;
        let high = nextY;
        for (let i = 0; i < 6; i++) {
          const mid = (low + high) * 0.5;
          if (this.wouldCollide(piece.kind, piece.x, mid, piece.rotationSteps, false, piece.scale)) {
            high = mid;
          } else {
            low = mid;
          }
        }
        piece.y = low;

        const targets = !piece.isHardDropping && !piece.tuckContact ? this.tuckTargets(piece) : [];
        if (targets.length) {
          piece.targetX = piece.x;
          piece.tuckContact = { y: piece.y, timeLeft: CONTROL.tuckInputWindow, targets };
        } else {
          this.releaseActivePiece(false, fallSpeed);
        }
        return;
      }

      piece.y = nextY;
      if (piece.tuckContact && piece.y >= piece.tuckContact.y + CONTROL.tuckVerticalReachPx) {
        piece.tuckContact = null;
      }
      remainingY -= stepY;

      // 若玩家故意移到平台外掉下去，保留原下落速度讓它自然墜落
      if (piece.y > BLOCK_SIZE * 2.5) {
        this.releaseActivePiece(true, fallSpeed);
        return;
      }
    }
  }

  private trySlideHorizontal(currentX: number, desiredX: number): number {
    if (!this.active) return currentX;
    const delta = desiredX - currentX;
    if (Math.abs(delta) < 0.001) return currentX;

    const dir = Math.sign(delta);
    let remaining = Math.abs(delta);
    let x = currentX;

    while (remaining > 0) {
      const step = Math.min(remaining, CONTROL.maxCollisionStep);
      const nextX = x + dir * step;
      if (
        this.wouldCollide(
          this.active.kind,
          nextX,
          this.active.y,
          this.active.rotationSteps,
          true,
          this.active.scale
        )
      ) {
        this.active.targetX = x;
        return x;
      }
      x = nextX;
      remaining -= step;
    }
    return x;
  }

  private releaseActivePiece(isFreeFall: boolean, currentFallSpeed: number): void {
    if (!this.active) return;
    const pushed = this.depenetrateActivePiece(true);
    const piece = this.active;
    if (pushed) {
      // 重新從安全位置下探，避免在推出後的空中位置鎖定或把重疊交給剛體求解器。
      return;
    }
    const exactAngle = piece.rotationSteps * HALF_PI;
    const bottomY = piece.y + getPieceLocalBounds(piece.kind, exactAngle, piece.scale).maxY;
    const crown = piece.id === this.raceCrownId;
    const sealed = crown && !isFreeFall && this.capAtFinish(piece.x, piece.y, exactAngle);
    if (crown && !sealed) this.raceCrownId = null;
    const colliders = PIECE_COLLIDERS[piece.kind];
    const unit = BLOCK_SIZE * piece.scale;

    let friction: number = PHYSICS.blockFriction;
    let frictionStatic: number = PHYSICS.blockFrictionStatic;
    let restitution: number = PHYSICS.blockRestitution;
    let density: number = PHYSICS.blockDensity * (piece.scale > 1.5 ? MAGIC.giantDensityMult : 1);

    if (piece.modifier === 'rock') {
      density *= MAGIC.rockDensityMult;
      friction = MAGIC.rockFriction;
      frictionStatic *= MAGIC.rockFrictionStaticMult;
    } else if (piece.modifier === 'ice') {
      friction = MAGIC.iceFriction;
      frictionStatic = MAGIC.iceFrictionStatic;
    } else if (piece.modifier === 'bouncy') {
      restitution = MAGIC.bouncyRestitution;
      density *= MAGIC.bouncyDensityMult;
      friction = MAGIC.bouncyFriction;
      frictionStatic = MAGIC.bouncyFriction;
    }

    const bodyOptions: Matter.IBodyDefinition = {
      friction,
      frictionStatic,
      frictionAir: PHYSICS.blockFrictionAir,
      restitution,
      density,
      slop: PHYSICS.blockSlop,
      sleepThreshold: PHYSICS.sleepThreshold,
    };

    // 使用合併後的平整長方形碰撞盒（微縮 colliderInset，讓剛好 1 格寬的縫隙好插且底面不抖動）
    const inset = PHYSICS.colliderInset;
    let body: Matter.Body;
    if (colliders.length === 1) {
      const c = colliders[0];
      body = Matter.Bodies.rectangle(
        piece.x + c.cx * unit,
        piece.y + c.cy * unit,
        c.w * unit - inset,
        c.h * unit - inset,
        {
          ...bodyOptions,
          label: `piece_${piece.kind}_${piece.id}`,
        }
      );
      Matter.Body.setAngle(body, exactAngle);
    } else {
      const parts = colliders.map((c) =>
        Matter.Bodies.rectangle(
          c.cx * unit,
          c.cy * unit,
          c.w * unit - inset,
          c.h * unit - inset,
          bodyOptions
        )
      );
      body = Matter.Body.create({
        parts,
        friction,
        frictionStatic,
        frictionAir: PHYSICS.blockFrictionAir,
        restitution,
        slop: PHYSICS.blockSlop,
        sleepThreshold: PHYSICS.sleepThreshold,
        label: `piece_${piece.kind}_${piece.id}`,
      });
      Matter.Body.setPosition(body, { x: piece.x, y: piece.y });
      Matter.Body.setAngle(body, exactAngle);
    }

    const releaseVy = isFreeFall
      ? currentFallSpeed / 60
      : !sealed && piece.isHardDropping
        ? CONTROL.releaseVyHard
        : !sealed && this.softDropHeld
          ? CONTROL.releaseVySoft
          : CONTROL.releaseVyNormal;
    Matter.Body.setVelocity(body, { x: 0, y: releaseVy });
    Matter.Body.setAngularVelocity(body, 0);

    // 喚醒塔上已休眠的方塊，確保新的重量與重心變化能正確傳遞
    this.wakeAllStacked();

    Matter.Composite.add(this.world, body);
    const stackedItem: StackedPiece = {
      id: piece.id,
      kind: piece.kind,
      body,
      stable: false,
      modifier: piece.modifier,
      scale: piece.scale,
      vineWrapped: piece.modifier === 'vine',
      localOffsetX: 0,
      localOffsetY: 0,
      localAngle: 0,
      bounceIndex: 0,
      bounceCooldown: 0,
      prevX: body.position.x,
      prevY: body.position.y,
      prevAngle: body.angle,
    };
    this.stacked.push(stackedItem);
    if (this.config.mode === 'puzzle' && !isFreeFall) {
      this.puzzlePlacementId = stackedItem.id;
    }

    // 白魔法「藤蔓」：落地後將周圍最近的 3～4 個方塊直接融合成單一剛體（連到底座／浮島則整團固定）
    if (piece.modifier === 'vine' && !isFreeFall) {
      this.fuseVineCluster(stackedItem);
    }

    // 黑魔法「彈力氣球」：落地瞬間立刻觸發第 1 下明顯彈跳（繞過 Matter.js 低速靜止門檻）
    if (piece.modifier === 'bouncy' && !isFreeFall) {
      this.tryTriggerBouncyBody(body);
    }

    // 白魔法「岩石」：落地瞬間發動「鎮壓」光環，大幅衰減周圍方塊的晃動速度與旋轉
    if (piece.modifier === 'rock' && !isFreeFall) {
      this.applyRockStabilize(piece.x, piece.y);
    }

    if (!isFreeFall) {
      this.events.onLand?.({
        x: piece.x,
        y: bottomY,
        kind: piece.kind,
        hard: piece.isHardDropping,
        fallSpeed: currentFallSpeed,
        sealed,
        tucked: !!piece.tuckEnd && piece.rotationSteps === piece.tuckEnd.rotation &&
          Math.abs(piece.x - piece.tuckEnd.x) < 1 && Math.abs(piece.y - piece.tuckEnd.y) <= CONTROL.tuckVerticalReachPx,
        modifier: piece.modifier,
      });
    }

    this.placedCount += 1;
    // 益智模式：每安全放置指定數量方塊充能 1 次
    if (this.config.magicEnabled && this.config.mode === 'puzzle' && !isFreeFall && !this.magicReady) {
      this.puzzleCharge += 1;
      if (this.puzzleCharge >= MAGIC.puzzleBlocksPerCharge) {
        this.puzzleCharge = 0;
        this.grantMagicCharge();
      }
    }
    this.active = null;
    this.spawnTimer = CONTROL.spawnDelay;
    if (sealed) this.finishRound('won', 'race_win');
  }

  private resetHazardState(): void {
    this.hazardKind = null;
    this.lastHazardKind = null;
    this.hazardPhase = 'none';
    this.hazardTimer = 0;
    this.hazardDuration = 1;
    this.hazardDirection = 1;
    this.hazardStrikeX = 0;
    this.hazardFlashAlpha = 0;
    this.hazardCooldown =
      this.config.hazardLevel === 'chaos'
        ? HAZARDS.chaos.initialGraceSec
        : HAZARDS.normal.initialGraceSec;
  }

  private getHazardSnapshot(): HazardSnapshot {
    return {
      kind: this.hazardKind,
      phase: this.hazardPhase,
      progress: this.hazardDuration > 0 ? Math.min(1, this.hazardTimer / this.hazardDuration) : 0,
      direction: this.hazardDirection,
      strikeX: this.hazardStrikeX,
      flashAlpha: this.hazardFlashAlpha,
    };
  }

  private updateHazards(dt: number): void {
    if (this.hazardFlashAlpha > 0) {
      this.hazardFlashAlpha = Math.max(0, this.hazardFlashAlpha - dt * 2.6);
    }
    // 益智模式或關閉干擾時不觸發自然災害
    if (this.config.hazardLevel === 'off' || this.config.mode === 'puzzle') return;

    const tuning = this.config.hazardLevel === 'chaos' ? HAZARDS.chaos : HAZARDS.normal;

    if (this.hazardPhase === 'none') {
      this.hazardCooldown -= dt;
      if (this.hazardCooldown <= 0) {
        this.startNextHazardWarning();
      }
      return;
    }

    this.hazardTimer += dt;

    if (this.hazardPhase === 'warning') {
      if (this.hazardTimer >= this.hazardDuration && this.hazardKind) {
        this.hazardPhase = 'active';
        this.hazardTimer = 0;
        if (this.hazardKind === 'wind') {
          this.hazardDuration = HAZARDS.durations.windActive;
          this.wakeAllStacked();
        } else if (this.hazardKind === 'lightning') {
          this.hazardDuration = HAZARDS.durations.lightningActive;
          this.triggerLightningStrike(tuning.lightningImpulseX, tuning.lightningImpulseY);
        } else {
          this.hazardDuration = HAZARDS.durations.fogActive;
        }
        this.events.onHazardEvent?.({
          kind: this.hazardKind,
          phase: 'active',
          strikeX: this.hazardStrikeX,
        });
      }
      return;
    }

    // phase === 'active'
    if (this.hazardKind === 'wind') {
      this.applyWind(tuning.windForce);
    }

    if (this.hazardTimer >= this.hazardDuration) {
      this.hazardKind = null;
      this.hazardPhase = 'none';
      this.hazardTimer = 0;
      const span = tuning.maxCooldownSec - tuning.minCooldownSec;
      this.hazardCooldown = tuning.minCooldownSec + this.hazardRng.next() * span;
    }
  }

  private startNextHazardWarning(): void {
    const all: HazardKind[] = ['wind', 'lightning', 'fog'];
    const pool = this.lastHazardKind ? all.filter((k) => k !== this.lastHazardKind) : all;
    const picked = pool[Math.floor(this.hazardRng.next() * pool.length)];

    this.hazardKind = picked;
    this.lastHazardKind = picked;
    this.hazardPhase = 'warning';
    this.hazardTimer = 0;
    this.hazardDirection = this.hazardRng.next() < 0.5 ? -1 : 1;

    if (picked === 'wind') {
      this.hazardDuration = HAZARDS.durations.windWarning;
    } else if (picked === 'lightning') {
      this.hazardDuration = HAZARDS.durations.lightningWarning;
      // 鎖定高處方塊附近（若有），否則在底座寬度內隨機選點
      const highBlocks = this.stacked.filter((item) => item.body.position.y < -BLOCK_SIZE * 0.5);
      if (highBlocks.length >= 2) {
        const sorted = [...highBlocks].sort((a, b) => a.body.position.y - b.body.position.y);
        const target = sorted[Math.floor(this.hazardRng.next() * Math.min(3, sorted.length))];
        const jitter = (this.hazardRng.next() - 0.5) * BLOCK_SIZE * 1.4;
        this.hazardStrikeX = Math.max(
          -PLATFORM_HALF_WIDTH,
          Math.min(PLATFORM_HALF_WIDTH, target.body.position.x + jitter)
        );
      } else {
        this.hazardStrikeX = (this.hazardRng.next() * 2 - 1) * (PLATFORM_HALF_WIDTH - BLOCK_SIZE * 0.5);
      }
    } else {
      this.hazardDuration = HAZARDS.durations.fogWarning;
    }

    this.events.onHazardEvent?.({
      kind: picked,
      phase: 'warning',
      strikeX: this.hazardStrikeX,
    });
  }

  private applyWind(baseForce: number): void {
    const dir = this.hazardDirection;
    // 陣風強度採柔和正弦波（頭尾漸強漸弱）
    const env = Math.sin(Math.min(1, this.hazardTimer / Math.max(0.1, this.hazardDuration)) * Math.PI);
    const strength = 0.35 + 0.65 * env;

    // 吹動高處已堆疊方塊（對共用複合剛體去重；靜態與岩石方塊免疫陣風）
    const seenBodies = new Set<number>();
    for (const item of this.stacked) {
      if (item.body.isStatic || seenBodies.has(item.body.id)) continue;
      seenBodies.add(item.body.id);
      if (this.bodyHasModifier(item.body.id, 'rock')) continue;
      const heightPx = -item.body.position.y;
      if (heightPx < BLOCK_SIZE * 1.2) continue;
      if (item.body.isSleeping) Matter.Sleeping.set(item.body, false);
      const heightFactor = Math.min(2.2, (heightPx - BLOCK_SIZE) / (BLOCK_SIZE * 6));
      Matter.Body.applyForce(item.body, item.body.position, {
        x: dir * baseForce * strength * heightFactor * item.body.mass,
        y: 0,
      });
    }
  }

  private triggerLightningStrike(impulseX: number, impulseY: number): void {
    this.hazardFlashAlpha = 0.72;
    this.wakeAllStacked();

    // 找出閃電落點附近最上方的 1 塊方塊施加震飛衝量
    let hitItem: StackedPiece | null = null;
    for (const item of this.stacked) {
      const dx = Math.abs(item.body.position.x - this.hazardStrikeX);
      if (dx <= BLOCK_SIZE * 1.25) {
        if (!hitItem || item.body.position.y < hitItem.body.position.y) {
          hitItem = item;
        }
      }
    }

    if (hitItem && !hitItem.body.isStatic && !this.bodyHasModifier(hitItem.body.id, 'rock')) {
      const pushDir =
        hitItem.body.position.x >= this.hazardStrikeX
          ? 1
          : -1;
      Matter.Body.setVelocity(hitItem.body, {
        x: hitItem.body.velocity.x + pushDir * impulseX,
        y: hitItem.body.velocity.y + impulseY,
      });
      Matter.Body.setAngularVelocity(hitItem.body, hitItem.body.angularVelocity + pushDir * 0.09);
    }
  }

  private wakeAllStacked(): void {
    const seen = new Set<number>();
    for (const item of this.stacked) {
      if (item.body.isStatic || seen.has(item.body.id)) continue;
      seen.add(item.body.id);
      if (item.body.isSleeping) {
        Matter.Sleeping.set(item.body, false);
      }
    }
  }

  /** 限制所有動態剛體的最高線速度與角速度，防止缺乏 CCD 的 Matter.js 發生高速穿模 */
  private clampDynamicVelocities(): void {
    const maxSpeed = 13;
    const maxAngSpeed = 0.35;
    const seen = new Set<number>();
    for (const item of this.stacked) {
      const b = item.body;
      if (b.isStatic || b.isSleeping || seen.has(b.id)) continue;
      seen.add(b.id);
      const speed = Math.hypot(b.velocity.x, b.velocity.y);
      if (speed > maxSpeed) {
        const ratio = maxSpeed / speed;
        Matter.Body.setVelocity(b, { x: b.velocity.x * ratio, y: b.velocity.y * ratio });
      }
      if (Math.abs(b.angularVelocity) > maxAngSpeed) {
        Matter.Body.setAngularVelocity(b, Math.sign(b.angularVelocity) * maxAngSpeed);
      }
    }
  }

  /** 沿上方推出嵌入的空中方塊。轉成剛體前加嚴上下接觸，仍保留極薄的側滑容差。 */
  private depenetrateActivePiece(forRelease = false): boolean {
    if (!this.active) return false;
    const piece = this.active;
    let pushed = false;
    for (let i = 0; i < 24; i++) {
      if (!this.hasDeepOverlap(piece.kind, piece.x, piece.y, piece.rotationSteps, piece.scale, forRelease)) {
        break;
      }
      piece.y -= 2;
      pushed = true;
    }
    if (pushed) {
      piece.prevY = piece.y;
    }
    return pushed;
  }

  /** 檢查指定位置是否與障礙物實質重疊（保留極薄側面擦邊） */
  private hasDeepOverlap(
    kind: PieceKind,
    x: number,
    y: number,
    rotationSteps: number,
    scale: number,
    forRelease: boolean
  ): boolean {
    const angle = rotationSteps * HALF_PI;
    const probes = scale > 1.5 ? this.probeExactGiant : this.probeExact;
    return this.findProbeCollision(kind, x, y, angle, scale, probes, (hit) =>
      forRelease
        ? hit.depth > (Math.abs(hit.normal.y) > 0.35 ? 0.5 : 2.2)
        : hit.depth > 2.5
    ) !== null;
  }

  private applyGentleNudge(body: Matter.Body, dir: -1 | 1): void {
    const root = body.parent || body;
    if (root.isStatic) return;
    this.wakeAllStacked();
    const maxVx = 1.6;
    const nextVx = Math.max(-maxVx, Math.min(maxVx, root.velocity.x + dir * CONTROL.gentleNudgeSpeed));
    Matter.Body.setVelocity(root, { x: nextVx, y: root.velocity.y });
  }

  private tuckTargets(piece: ActivePieceState): { x: number; y: number }[] {
    const bounds = getPieceLocalBounds(piece.kind, piece.rotationSteps * HALF_PI, piece.scale);
    return [
      this.findTuckEntrance(piece, -1, -PLAYFIELD_HALF_WIDTH - bounds.minX),
      this.findTuckEntrance(piece, 1, PLAYFIELD_HALF_WIDTH - bounds.maxX),
    ].filter(target => target !== null);
  }

  private findTuckEntrance(piece: ActivePieceState, dir: -1 | 1, limit: number): { x: number; y: number } | null {
    const { kind, x, y, scale, rotationSteps } = piece;
    const angle = rotationSteps * HALF_PI;
    const bounds = getPieceLocalBounds(kind, angle, scale);
    const reach = CONTROL.tuckVerticalReachPx;
    const approach = Math.min(HALF_BLOCK, (limit - x) * dir);
    if (approach <= 0) return null;

    // 先看方塊前緣附近有沒有上蓋，避免在空地和直落槽做側塞探測。
    const front = x + (dir > 0 ? bounds.maxX : bounds.minX);
    const frontEnd = front + dir * approach;
    const top = y + bounds.minY;
    const obstacles = this.getObstacles();
    const hasRoof = obstacles.some(body => body.parts.some(part =>
      (part !== body || body.parts.length === 1) &&
      part.bounds.min.x < Math.max(front, frontEnd) &&
      part.bounds.max.x > Math.min(front, frontEnd) &&
      part.bounds.min.y < top + reach &&
      part.bounds.max.y > top - reach
    ));
    if (!hasRoof) return null;

    const probes = scale > 1.5 ? this.probeTuckGiant : this.probeTuck;
    const blockedSide = (testX: number, testY: number): number | null => {
      let side = 0;
      let sideWall = false;
      const collision = this.findProbeCollision(kind, testX, testY, angle, scale, probes, (hit, probe) => {
        if (hit.depth <= 0.001) return false;
        if (Math.abs(hit.normal.y) <= Math.abs(hit.normal.x)) {
          // 長條的前段可能先擦過上蓋邊角，其餘方格仍要檢查上下接觸。
          sideWall = true;
          return false;
        }
        side = Math.sign(hit.normal.y) * (hit.bodyA === probe ? 1 : -1);
        return true;
      }, obstacles);
      return collision ? side : sideWall ? 0 : null;
    };
    const inPocket = (testX: number, testY: number): boolean =>
      blockedSide(testX, testY - reach) === 1 && blockedSide(testX, testY + reach) === -1;

    const steps = Math.ceil(approach / CONTROL.maxCollisionStep);
    for (let step = 1; step <= steps; step++) {
      const entryX = x + dir * approach * step / steps;
      const entryY = this.findSideTuckHeight(y, reach, candidate => blockedSide(entryX, candidate));
      if (entryY === null || !inPocket(entryX, entryY)) continue;

      const clearAt = (testX: number, testY: number) => blockedSide(testX, testY) === null;
      if (!this.isTuckPathClear(y, entryY, testY => clearAt(x, testY)) ||
          !this.isTuckPathClear(x, entryX, testX => clearAt(testX, entryY))) continue;

      // 找到側口後，在同一高度繼續探測，最多推進一個方塊寬度。
      const maxDistance = Math.min(approach + bounds.maxX - bounds.minX, (limit - x) * dir);
      let distance = Math.abs(entryX - x);
      let endX = entryX;
      while (distance < maxDistance) {
        distance = Math.min(maxDistance, distance + CONTROL.maxCollisionStep);
        const candidateX = x + dir * distance;
        if (!clearAt(candidateX, entryY) || !inPocket(candidateX, entryY)) break;
        endX = candidateX;
      }
      return { x: endX, y: entryY };
    }
    return null;
  }

  private findSideTuckHeight(y: number, reach: number, blockedSide: (y: number) => number | null): number | null {
    let top = y - reach;
    let bottom = y + reach;
    if (blockedSide(top) !== 1 || blockedSide(bottom) !== -1) return null;
    // 以上下兩側的接觸法線夾出可用高度，縫隙不到 1px 也可對準。
    for (let step = 0; step < 12; step++) {
      const mid = (top + bottom) / 2;
      const side = blockedSide(mid);
      if (side === null) return mid;
      if (side === 1) top = mid;
      else if (side === -1) bottom = mid;
      else return null;
    }
    return null;
  }

  private isTuckPathClear(from: number, to: number, clearAt: (value: number) => boolean): boolean {
    const steps = Math.max(1, Math.ceil(Math.abs(to - from) / CONTROL.maxCollisionStep));
    for (let step = 1; step <= steps; step++) {
      if (!clearAt(from + (to - from) * step / steps)) return false;
    }
    return true;
  }

  private advanceSideTuck(piece: ActivePieceState, dt: number): void {
    const distance = piece.targetX - piece.x;
    const advance = Math.min(Math.abs(distance), CONTROL.tuckTravelSpeed * dt);
    const nextX = piece.x + Math.sign(distance) * advance;
    const probes = piece.scale > 1.5 ? this.probeTuckGiant : this.probeTuck;
    const obstacles = this.getObstacles();
    const clear = this.isTuckPathClear(piece.x, nextX, x =>
      !this.findProbeCollision(piece.kind, x, piece.y, piece.rotationSteps * HALF_PI, piece.scale, probes,
        hit => hit.depth > 0.001, obstacles)
    );
    if (clear) piece.x = nextX;
    if (clear && advance >= Math.abs(distance)) {
      piece.tuckEnd = { x: piece.x, y: piece.y, rotation: piece.rotationSteps };
    }
    if (!clear || advance >= Math.abs(distance)) {
      piece.targetX = piece.x;
      piece.tuckTravel = false;
      piece.tuckContact = { y: piece.y, timeLeft: 0 };
    }
  }

  private evaluateTower(dt: number): void {
    let minStableY = 0;
    let minCameraRefY = 0;
    const droppedBefore = this.droppedCount;

    const removedBodies = new Set<number>();
    for (let i = this.stacked.length - 1; i >= 0; i--) {
      const item = this.stacked[i];
      const { body } = item;

      // 以方塊下緣穿過水面的瞬間觸發水花，不提前扣命。
      if (this.events.onSplash && !body.isStatic && body.bounds.max.y >= SEA_Y - 2) {
        const pose = this.getPieceWorldTransform(item);
        this.checkSplash(item.kind, item.scale, pose.x, pose.y, pose.angle, item.prevY, item.prevAngle);
      }

      // 判定是否掉出平台下方（若整個藤蔓融合團掉落，依剛體去重移除）
      if (!body.isStatic && body.position.y > DROP_FAIL_Y) {
        this.removeVinesForPiece(item.id);
        if (!removedBodies.has(body.id)) {
          removedBodies.add(body.id);
          Matter.Composite.remove(this.world, body);
        }
        this.stacked.splice(i, 1);
        this.droppedCount += 1;
        this.wakeAllStacked();
        this.events.onDrop?.({ x: body.position.x, kind: item.kind });

        if (this.status === 'playing' && this.config.mode === 'survival') {
          this.lives = Math.max(0, this.lives - 1);
          if (this.lives === 0) {
            this.finishRound('lost', 'lives_out');
          }
        }
        continue;
      }

      // 使用遲滯門檻（Hysteresis）防止方塊在臨界速度附近每幀在 stable ↔ unstable 之間乒乓跳動
      const enterStable =
        body.speed < PHYSICS.stableLinearSpeed &&
        Math.abs(body.angularVelocity) < PHYSICS.stableAngularSpeed;
      const stayStable =
        body.speed < PHYSICS.stableLinearSpeed * 1.65 &&
        Math.abs(body.angularVelocity) < PHYSICS.stableAngularSpeed * 1.65;
      const isStable = body.isSleeping || (item.stable ? stayStable : enterStable);
      item.stable = isStable;

      if (isStable && body.bounds.min.y < minStableY) {
        minStableY = body.bounds.min.y;
      }

      // 鏡頭參考高度使用較寬鬆的速度條件，避免方塊在 stable 邊緣切換時讓鏡頭突然彈跳
      if (body.position.y < 80 && Math.abs(body.velocity.y) < 1.2 && body.bounds.min.y < minCameraRefY) {
        minCameraRefY = body.bounds.min.y;
      }
    }

    this.highestStableY = minStableY;
    this.heightMeters = Math.max(0, -minStableY / PIXELS_PER_METER);

    // 檢查高度能量線充能（非益智模式）
    if (this.status === 'playing' && this.config.magicEnabled && this.config.mode !== 'puzzle') {
      this.checkMagicHeightLines();
    }

    if (this.heightMeters > this.bestHeightMeters) {
      this.bestHeightMeters = this.heightMeters;
      if (this.bestHeightMeters - this.lastAnnouncedBest >= 0.5) {
        this.lastAnnouncedBest = this.bestHeightMeters;
        this.events.onNewBest?.(this.bestHeightMeters);
      }
    }

    // 穩定高度連續達標後才發出五格拱形蓋。
    if (this.status === 'playing' && this.config.mode === 'race') {
      if (this.raceHoldSeconds !== null) {
        this.updateRaceHold(dt);
      } else if (this.raceCrownId === null && this.heightMeters >= this.config.raceTargetMeters) {
        this.active = null;
        this.softDropHeld = false;
        this.spawnTimer = 0;
        this.raceHoldSeconds = 0;
        this.resetHazardState();
      }
    }

    if (this.status === 'playing' && this.config.mode === 'puzzle') {
      this.updatePuzzleLaser(dt, this.droppedCount - droppedBefore);
    }

    // 鏡頭焦點跟隨：往上跟得順暢、往下有 0.65 秒延遲與死區（防抖動）
    const baseFocusY = -BLOCK_SIZE * 0.6;
    const rawTargetY = Math.min(baseFocusY, minCameraRefY + BLOCK_SIZE * 0.4);

    if (rawTargetY < this.cameraDesiredY - BLOCK_SIZE * 0.45) {
      // 塔變高了：立即更新目標高度
      this.cameraDesiredY = rawTargetY;
      this.cameraDropDelay = 0.65;
    } else if (rawTargetY > this.cameraDesiredY + BLOCK_SIZE * 1.1) {
      // 塔變矮了：先等待一小段確認真的倒塌或滑落，再溫和下降
      this.cameraDropDelay -= dt;
      if (this.cameraDropDelay <= 0) {
        this.cameraDesiredY = rawTargetY;
      }
    } else {
      this.cameraDropDelay = 0.65;
    }

    const followRate = this.cameraDesiredY < this.cameraFocusY ? 2.6 : 1.6;
    const camAlpha = 1 - Math.exp(-followRate * dt);
    this.cameraFocusY += (this.cameraDesiredY - this.cameraFocusY) * camAlpha;
  }

  /** 平頂沿用半格容差。正向套住塔尖時，允許兩腳跨過終點線。 */
  private capAtFinish(x: number, y: number, angle: number, body?: Matter.Body): boolean {
    const limit = -this.config.raceTargetMeters * PIXELS_PER_METER + HALF_BLOCK + 1;
    const bottom = -getPieceTopY('cap', -y, angle + Math.PI, 1);
    if (bottom <= limit) return true;
    const cos = Math.cos(angle);
    if (cos < 0.9) return false;
    // 沿拱形蓋中軸確認缺口內有塔身，排除自己的複合剛體。
    const depth = (limit - y) / cos;
    if (depth < BLOCK_SIZE * 0.1 || depth > BLOCK_SIZE * 1.1) return false;
    const point = { x: x - Math.sin(angle) * depth, y: limit };
    return Matter.Query.point(this.getObstacles(), point).some(hit => hit.id !== body?.id);
  }

  private updateRaceHold(dt: number): void {
    const held = this.raceHoldSeconds ?? 0;
    if (this.heightMeters < this.config.raceTargetMeters) {
      // 失穩時補回停表時間，恢復一般出塊。
      this.elapsedSeconds += held + dt;
      this.lastHoldTickSec = -1;
      this.raceHoldSeconds = null;
      return;
    }

    this.raceHoldSeconds = held + dt;
    const remaining = RULES.raceHoldSeconds - this.raceHoldSeconds;
    if (remaining <= 1e-9) {
      this.raceHoldSeconds = null;
      this.lastHoldTickSec = -1;
      this.spawnNextPiece(true);
      return;
    }
    const secondsLeft = Math.ceil(remaining - 1e-9);
    if (secondsLeft !== this.lastHoldTickSec) {
      this.lastHoldTickSec = secondsLeft;
      this.events.onHoldTick?.(secondsLeft);
    }
  }

  private updatePuzzleLaser(dt: number, dropped: number): void {
    const laserY = -this.puzzleLaserMeters * PIXELS_PER_METER;
    let highestTopY = 0;
    let placementCrossed = false;
    this.puzzleScore = 0;

    for (const item of this.stacked) {
      const { y, angle } = this.getPieceWorldTransform(item);
      const topY = getPieceTopY(item.kind, y, angle, item.scale);
      highestTopY = Math.min(highestTopY, topY);
      // 藤蔓融合後仍按個別方塊的外緣計分與判定，避免整團一起被判出界。
      if (topY >= laserY - 1e-6) {
        this.puzzleScore += 1;
      } else if (item.id === this.puzzlePlacementId) {
        placementCrossed = true;
      }
    }
    this.puzzlePlacementId = null;

    if (placementCrossed) {
      this.finishRound('lost', 'puzzle_laser');
      return;
    }

    // 線只會降到塔頂，塔變高時也不會推著線往上跑。
    const towerTopMeters = -highestTopY / PIXELS_PER_METER;
    const requestedDescent = dropped > 0 ? dropped * RULES.puzzleDropPenaltyMeters : RULES.puzzleDropRate * dt;
    this.puzzleLaserMeters -= Math.min(requestedDescent, Math.max(0, this.puzzleLaserMeters - towerTopMeters));
  }

  private finishRound(result: 'won' | 'lost', reason: RoundEndReason): void {
    if (this.status !== 'playing') return;
    this.status = result;
    this.endReason = reason;
    this.active = null;
    this.softDropHeld = false;
    this.events.onRoundEnd?.({ status: result, snapshot: this.getSnapshot(1) });
  }

  private rebuildPlatform(type: PlatformType): void {
    for (const body of this.platformBodies) {
      Matter.Composite.remove(this.world, body);
    }
    const segments = getPlatformSegments(type, this.seed);
    this.platformSegments = segments;
    this.platformBodies = segments.map((seg, idx) =>
      Matter.Bodies.rectangle(seg.cx, seg.topY + seg.h / 2, seg.w, seg.h, {
        isStatic: true,
        friction: PHYSICS.platformFriction,
        frictionStatic: PHYSICS.platformFrictionStatic,
        restitution: 0.0,
        slop: PHYSICS.blockSlop,
        label: `platform_${type}_${idx}`,
      })
    );
    Matter.Composite.add(this.world, this.platformBodies);
  }

  private getObstacles(): Matter.Body[] {
    const bodies: Matter.Body[] = [...this.platformBodies];
    for (const island of this.islands) {
      bodies.push(island.body);
    }
    const seen = new Set<number>();
    for (const item of this.stacked) {
      if (!seen.has(item.body.id)) {
        seen.add(item.body.id);
        bodies.push(item.body);
      }
    }
    return bodies;
  }

  private findCollision(
    kind: PieceKind,
    x: number,
    y: number,
    rotationSteps: number,
    useSlideTolerance: boolean,
    scale = 1
  ): Matter.Body | null {
    const angle = rotationSteps * HALF_PI;
    const isGiant = scale > 1.5;
    const probes = useSlideTolerance
      ? isGiant
        ? this.probeSlideGiant
        : this.probeSlide
      : isGiant
        ? this.probeExactGiant
        : this.probeExact;

    return this.findProbeCollision(kind, x, y, angle, scale, probes, (hit) =>
      // 垂直落地只忽略極薄的純左右擦邊。
      useSlideTolerance || Math.abs(hit.normal.y) > 0.35 || hit.depth > 2.2
    );
  }

  private findProbeCollision(
    kind: PieceKind,
    x: number,
    y: number,
    angle: number,
    scale: number,
    probes: Matter.Body[],
    blocks: (hit: Matter.Collision, probe: Matter.Body) => boolean,
    obstacles = this.getObstacles()
  ): Matter.Body | null {
    const offsets = getRotatedCellOffsets(kind, angle, scale);
    for (let i = 0; i < offsets.length; i++) {
      const part = probes[i];
      Matter.Body.setPosition(part, { x: x + offsets[i].x, y: y + offsets[i].y });
      Matter.Body.setAngle(part, angle);
      for (const body of obstacles) {
        if (!Matter.Bounds.overlaps(part.bounds, body.bounds)) continue;
        // 複合剛體的第一個接觸面可能只是擦邊，還要檢查其他部件有沒有擋住下落。
        const start = body.parts.length === 1 ? 0 : 1;
        for (let j = start; j < body.parts.length; j++) {
          const obstacle = body.parts[j];
          if (!Matter.Bounds.overlaps(part.bounds, obstacle.bounds)) continue;
          const hit = Matter.Collision.collides(part, obstacle);
          if (hit && blocks(hit, part)) return body;
        }
      }
    }
    return null;
  }

  private wouldCollide(
    kind: PieceKind,
    x: number,
    y: number,
    rotationSteps: number,
    useSlideTolerance: boolean,
    scale = 1
  ): boolean {
    return this.findCollision(kind, x, y, rotationSteps, useSlideTolerance, scale) !== null;
  }

  /** 逐格檢查垂直路徑與各碰撞盒邊線的交點，回傳預估落地時方塊的最下緣。 */
  private computeProjectedLandingY(piece: ActivePieceState, x: number, y: number): number | null {
    const cells = getRotatedCellOffsets(piece.kind, piece.rotationSteps * HALF_PI, piece.scale);
    const half = BLOCK_SIZE * piece.scale / 2;
    // 垂直探測盒的橫向內縮也跟著方塊旋轉。
    const insetHalf = half - PHYSICS.colliderInset / 2;
    const sideways = piece.rotationSteps % 2 !== 0;
    const halfHeight = insetHalf - (sideways ? 0.3 : 0);
    const halfWidth = insetHalf - (sideways ? 0 : 0.3);
    const obstacles = this.getObstacles();
    let distance = Infinity;
    let bottom = -Infinity;
    for (const cell of cells) {
      const left = x + cell.x - halfWidth;
      const right = x + cell.x + halfWidth;
      const base = y + cell.y + halfHeight;
      bottom = Math.max(bottom, base);
      for (const body of obstacles) {
        if (body.bounds.max.x <= left || body.bounds.min.x >= right ||
            body.bounds.max.y < base || body.bounds.min.y >= base + distance) continue;
        // 複合剛體的第一項是整體外框，不能把內部空隙當成實心。
        for (let i = body.parts.length > 1 ? 1 : 0; i < body.parts.length; i++) {
          const part = body.parts[i];
          if (part.bounds.max.x <= left || part.bounds.min.x >= right) continue;
          const points = part.vertices;
          let top = Infinity;
          for (let k = 0; k < points.length; k++) {
            const a = points[k];
            const b = points[(k + 1) % points.length];
            if (a.x >= left && a.x <= right) top = Math.min(top, a.y);
            if (a.x === b.x) continue;
            const slope = (b.y - a.y) / (b.x - a.x);
            if ((a.x < left) !== (b.x < left)) top = Math.min(top, a.y + (left - a.x) * slope);
            if ((a.x > right) !== (b.x > right)) top = Math.min(top, a.y + (right - a.x) * slope);
          }
          if (top >= base - 0.5) distance = Math.min(distance, Math.max(0, top - base));
        }
      }
    }
    return Number.isFinite(distance) ? bottom + distance + half - halfHeight : null;
  }

  // ==================== 黑白魔法系統 ====================

  /** 施放目前待命的白魔法；成功回傳法術類型，否則回傳 null */
  castLightSpell(): LightSpellKind | null {
    if (this.status !== 'playing' || !this.config.magicEnabled || this.isRaceHolding()) return null;
    if (!this.magicReady || !this.readyLightSpell) return null;

    const spell = this.readyLightSpell;
    let fxX = this.active ? this.active.x : 0;
    let fxY = this.active ? this.active.y : this.highestStableY;

    if (spell === 'destroy') {
      if (!this.active || this.active.id === this.raceCrownId) return null;
      this.active = null;
      this.spawnTimer = CONTROL.spawnDelay;
    } else if (spell === 'vine' || spell === 'rock') {
      if (this.active) {
        this.active.modifier = spell;
      } else {
        this.pendingLightModifier = spell;
      }
    } else if (spell === 'island') {
      const created = this.spawnFloatingIsland();
      fxX = created.cx;
      fxY = created.topY;
    } else if (spell === 'heal') {
      this.lives = Math.min(this.config.maxLives, this.lives + 1);
      fxX = 0;
      fxY = this.highestStableY - BLOCK_SIZE * 2;
    }

    this.consumeMagicCharge();
    this.events.onLightSpellCast?.({ spell, x: fxX, y: fxY });
    return spell;
  }

  /** 施放目前待命的黑魔法（回傳法術類型交由呼叫端透過網路送給對手） */
  castDarkSpell(): DarkSpellKind | null {
    if (this.status !== 'playing' || !this.config.magicEnabled || this.isRaceHolding()) return null;
    if (this.config.mode === 'puzzle') return null;
    if (!this.magicReady || !this.readyDarkSpell) return null;

    const spell = this.readyDarkSpell;
    this.consumeMagicCharge();
    return spell;
  }

  /** 承受來自對手的黑魔法 */
  receiveDarkSpell(spell: DarkSpellKind): void {
    if (this.status !== 'playing' || !this.config.magicEnabled || this.isRaceHolding()) return;
    if (this.config.mode === 'puzzle') return;

    if (spell === 'giant') {
      this.pendingCurses.giant += 1;
    } else if (spell === 'noRotate') {
      this.pendingCurses.noRotate += MAGIC.noRotateCharges;
    } else if (spell === 'ice') {
      // 若目前空中方塊尚未附魔則直接凍結，否則給下一塊
      if (this.active && !this.active.modifier) {
        this.active.modifier = 'ice';
      } else {
        this.pendingCurses.ice += 1;
      }
    } else if (spell === 'dizzy') {
      this.pendingCurses.dizzy += MAGIC.dizzyCharges;
    } else if (spell === 'ghost') {
      this.pendingCurses.ghost += MAGIC.ghostCharges;
    } else if (spell === 'bouncy') {
      this.pendingCurses.bouncy += 1;
    }

    this.events.onDarkSpellReceived?.({ spell });
  }

  /** 開發測試用：立即補滿一次魔法充能 */
  grantDebugMagic(): void {
    if (!this.config.magicEnabled) return;
    this.grantMagicCharge();
  }

  private resetMagicState(): void {
    this.magicReady = false;
    this.readyLightSpell = null;
    this.readyDarkSpell = null;
    this.triggeredLines.clear();
    this.puzzleCharge = 0;
    this.pendingLightModifier = null;
    this.pendingCurses = {
      giant: 0,
      noRotate: 0,
      ice: 0,
      dizzy: 0,
      ghost: 0,
      bouncy: 0,
    };
  }

  private consumeMagicCharge(): void {
    this.magicReady = false;
    this.readyLightSpell = null;
    this.readyDarkSpell = null;
  }

  private checkMagicHeightLines(): void {
    const interval = MAGIC.lineIntervalMeters;
    const maxLine =
      this.config.mode === 'race'
        ? Math.floor((this.config.raceTargetMeters - 0.5) / interval) * interval
        : Math.floor(this.heightMeters / interval) * interval;

    for (let m = interval; m <= maxLine && m <= this.heightMeters; m += interval) {
      if (!this.triggeredLines.has(m)) {
        this.triggeredLines.add(m);
        // 若目前尚未施放則保留原法術不疊加
        if (!this.magicReady) {
          this.grantMagicCharge();
        }
      }
    }
  }

  private grantMagicCharge(): void {
    const light = this.drawLightSpell();
    const dark = this.config.mode === 'puzzle' ? null : this.drawDarkSpell();
    this.magicReady = true;
    this.readyLightSpell = light;
    this.readyDarkSpell = dark;
    this.events.onMagicReady?.({ light, dark });
  }

  private drawLightSpell(): LightSpellKind {
    const pool: LightSpellKind[] = ['vine', 'rock', 'island', 'destroy'];
    // 生存模式且尚未滿血時，加入「回血」白魔法
    if (this.config.mode === 'survival' && this.lives < this.config.maxLives) {
      pool.push('heal');
    }
    return pool[Math.floor(this.magicRng.next() * pool.length)];
  }

  private drawDarkSpell(): DarkSpellKind {
    const pool: DarkSpellKind[] = ['giant', 'noRotate', 'ice', 'dizzy', 'ghost', 'bouncy'];
    return pool[Math.floor(this.magicRng.next() * pool.length)];
  }

  private spawnFloatingIsland(): FloatingIslandBody {
    const w = MAGIC.islandWidth;
    const h = MAGIC.islandHeight;
    const minX = -PLAYFIELD_HALF_WIDTH + w / 2 + HALF_BLOCK;
    const maxX = PLAYFIELD_HALF_WIDTH - w / 2 - HALF_BLOCK;

    // 找出目前最高處的方塊 X 座標作為基準（不看玩家目前空中方塊位置）
    let peakX = 0;
    let peakY = this.highestStableY;
    for (const item of this.stacked) {
      if (item.stable && item.body.bounds.min.y <= peakY + 4) {
        const tr = this.getPieceWorldTransform(item);
        peakY = Math.min(peakY, item.body.bounds.min.y);
        peakX = tr.x;
      }
    }

    // 決定偏左或偏右：若某側空間太窄就自動選另一側，否則與上次方向交替（首次隨機）
    const canGoLeft = peakX - MAGIC.islandSideOffsetX >= minX;
    const canGoRight = peakX + MAGIC.islandSideOffsetX <= maxX;
    let side: -1 | 1;
    if (canGoLeft && !canGoRight) {
      side = -1;
    } else if (!canGoLeft && canGoRight) {
      side = 1;
    } else if (this.islands.length === 0) {
      side = this.magicRng.next() < 0.5 ? -1 : 1;
    } else {
      side = this.lastIslandSide === 1 ? -1 : 1;
    }
    this.lastIslandSide = side;

    const rawX = peakX + side * MAGIC.islandSideOffsetX;
    const cx = Math.max(minX, Math.min(maxX, Math.round(rawX / HALF_BLOCK) * HALF_BLOCK));

    let topY = Math.min(peakY - MAGIC.islandOffsetAboveTop, -BLOCK_SIZE * 1.8);
    const obstacles = this.getObstacles();
    for (let i = 0; i < 14; i++) {
      Matter.Body.setPosition(this.islandProbe, { x: cx, y: topY + h / 2 });
      const hits = Matter.Query.collides(this.islandProbe, obstacles);
      if (hits.length === 0) break;
      topY -= HALF_BLOCK;
    }

    const id = this.nextIslandId++;
    const body = Matter.Bodies.rectangle(cx, topY + h / 2, w, h, {
      isStatic: true,
      friction: PHYSICS.platformFriction,
      frictionStatic: PHYSICS.platformFrictionStatic,
      restitution: 0.0,
      slop: PHYSICS.blockSlop,
      label: `island_${id}`,
    });
    Matter.Composite.add(this.world, body);
    const island: FloatingIslandBody = { id, cx, topY, w, h, body };
    this.islands.push(island);

    // 若目前空中方塊剛好會與新浮島重疊或低於浮島，將其溫和上推避免卡死
    if (this.active) {
      const bounds = getPieceLocalBounds(
        this.active.kind,
        this.active.rotationSteps * HALF_PI,
        this.active.scale
      );
      if (
        this.active.x + bounds.maxX > cx - w / 2 &&
        this.active.x + bounds.minX < cx + w / 2 &&
        this.active.y + bounds.maxY > topY - 8
      ) {
        const safeY = topY - bounds.maxY - BLOCK_SIZE * 1.1;
        this.active.y = Math.min(this.active.y, safeY);
        this.active.prevY = this.active.y;
        this.active.tuckContact = null;
      }
    }

    return island;
  }

  /** 取得已堆疊方塊目前的世界座標與角度（支援藤蔓融合後的複合剛體局部偏移） */
  private getPieceWorldTransform(item: StackedPiece): { x: number; y: number; angle: number } {
    if (item.localOffsetX === 0 && item.localOffsetY === 0 && item.localAngle === 0) {
      return {
        x: item.body.position.x,
        y: item.body.position.y,
        angle: item.body.angle,
      };
    }
    const cos = Math.cos(item.body.angle);
    const sin = Math.sin(item.body.angle);
    return {
      x: item.body.position.x + item.localOffsetX * cos - item.localOffsetY * sin,
      y: item.body.position.y + item.localOffsetX * sin + item.localOffsetY * cos,
      angle: item.body.angle + item.localAngle,
    };
  }

  private bodyHasModifier(bodyId: number, modifier: PieceModifier): boolean {
    return this.stacked.some((item) => item.body.id === bodyId && item.modifier === modifier);
  }

  /** 白魔法「岩石」落地鎮壓：瞬間壓穩周圍半徑內正在晃動的動態方塊 */
  private applyRockStabilize(cx: number, cy: number): void {
    const seen = new Set<number>();
    const r = MAGIC.rockStabilizeRadius;
    for (const item of this.stacked) {
      if (item.body.isStatic || seen.has(item.body.id)) continue;
      seen.add(item.body.id);
      const dist = Math.hypot(item.body.position.x - cx, item.body.position.y - cy);
      if (dist <= r) {
        Matter.Body.setVelocity(item.body, {
          x: item.body.velocity.x * 0.15,
          y: item.body.velocity.y * 0.15,
        });
        Matter.Body.setAngularVelocity(item.body, item.body.angularVelocity * 0.15);
      }
    }
  }

  /** 觸發「彈力氣球」的主動彈跳衝量（最多彈跳 4 次，力道遞減，避免卡死） */
  private tryTriggerBouncyBody(body: Matter.Body): void {
    if (body.isStatic) return;
    const item = this.stacked.find(
      (s) => s.body.id === body.id && s.modifier === 'bouncy' && !s.vineWrapped
    );
    if (!item) return;
    if (item.bounceCooldown > 0) return;
    if (item.bounceIndex >= MAGIC.bouncyBounceSpeeds.length) return;

    const upSpeed = MAGIC.bouncyBounceSpeeds[item.bounceIndex];
    item.bounceIndex += 1;
    item.bounceCooldown = 0.16;

    const jitterVx = (this.magicRng.next() - 0.5) * 3.4;
    const jitterAng = (this.magicRng.next() - 0.5) * 0.1;
    if (body.isSleeping) Matter.Sleeping.set(body, false);
    Matter.Body.setVelocity(body, {
      x: Math.max(-4.5, Math.min(4.5, body.velocity.x * 0.5 + jitterVx)),
      y: -upSpeed,
    });
    Matter.Body.setAngularVelocity(body, jitterAng);
    this.wakeAllStacked();
  }

  /**
   * 白魔法「藤蔓」：將周圍最近的 3～4 個方塊直接合併為單一 Matter.js 複合剛體（完全剛性一體）。
   * 若連結目標包含底座、浮島或已被固定的藤蔓團，整團會直接成為靜態剛體。
   */
  private fuseVineCluster(sourcePiece: StackedPiece): void {
    const srcWorld = this.getPieceWorldTransform(sourcePiece);
    const sx = srcWorld.x;
    const sy = srcWorld.y;

    interface Candidate {
      kind: 'piece' | 'static';
      piece?: StackedPiece;
      staticBody?: Matter.Body;
      staticPoint?: { x: number; y: number };
      dist: number;
    }
    const candidates: Candidate[] = [];

    // 1. 其他已堆疊方塊
    for (const item of this.stacked) {
      if (item.id === sourcePiece.id || item.body.id === sourcePiece.body.id) continue;
      const w = this.getPieceWorldTransform(item);
      candidates.push({
        kind: 'piece',
        piece: item,
        dist: Math.hypot(w.x - sx, w.y - sy),
      });
    }

    // 2. 底座與浮島（取最近點）
    const statics = [...this.platformBodies, ...this.islands.map((isl) => isl.body)];
    for (const sb of statics) {
      const b = sb.bounds;
      const closestX = Math.max(b.min.x, Math.min(b.max.x, sx));
      const closestY = Math.max(b.min.y, Math.min(b.max.y, sy));
      candidates.push({
        kind: 'static',
        staticBody: sb,
        staticPoint: { x: closestX - sb.position.x, y: closestY - sb.position.y },
        dist: Math.hypot(closestX - sx, closestY - sy),
      });
    }

    candidates.sort((a, b) => a.dist - b.dist);
    let chosen = candidates.filter((c) => c.dist <= MAGIC.vineSearchRadius);
    if (chosen.length < MAGIC.vineMinTargets) {
      chosen = candidates.filter((c) => c.dist <= MAGIC.vineFallbackRadius);
    }
    chosen = chosen.slice(0, MAGIC.vineMaxTargets);
    if (chosen.length === 0) return;

    // 收集所有要合併進同一剛體的 bodyId（若目標屬於既有藤蔓團，整團一起納入）
    let becomeStatic = false;
    const bodyIdsToMerge = new Set<number>([sourcePiece.body.id]);
    for (const c of chosen) {
      if (c.kind === 'static') {
        becomeStatic = true;
      } else if (c.piece) {
        if (c.piece.body.isStatic) becomeStatic = true;
        bodyIdsToMerge.add(c.piece.body.id);
      }
    }

    const memberPieces = this.stacked.filter((s) => bodyIdsToMerge.has(s.body.id));
    const snapshotTransforms = new Map<number, { x: number; y: number; angle: number }>();
    for (const mp of memberPieces) {
      snapshotTransforms.set(mp.id, this.getPieceWorldTransform(mp));
    }

    // 移除舊剛體
    const removedBodies = new Set<number>();
    for (const mp of memberPieces) {
      if (!removedBodies.has(mp.body.id)) {
        removedBodies.add(mp.body.id);
        Matter.Composite.remove(this.world, mp.body);
      }
    }

    // 計算整團合併後的物理參數（若有岩石則保留超重與高摩擦；被藤蔓融合後取消彈力）
    let friction: number = PHYSICS.blockFriction;
    let frictionStatic: number = PHYSICS.blockFrictionStatic * 1.25;
    let density: number = PHYSICS.blockDensity;
    for (const mp of memberPieces) {
      if (mp.modifier === 'rock') {
        density = Math.max(density, PHYSICS.blockDensity * MAGIC.rockDensityMult);
        frictionStatic = Math.max(frictionStatic, PHYSICS.blockFrictionStatic * MAGIC.rockFrictionStaticMult);
      }
      mp.vineWrapped = true;
      mp.bounceIndex = MAGIC.bouncyBounceSpeeds.length;
    }

    // 依每個團員的世界座標與角度重建乾淨的平整碰撞盒，避免舊複合剛體殘留偏移
    const inset = PHYSICS.colliderInset;
    const allParts: Matter.Body[] = [];
    for (const mp of memberPieces) {
      const tr = snapshotTransforms.get(mp.id)!;
      const cos = Math.cos(tr.angle);
      const sin = Math.sin(tr.angle);
      const unit = BLOCK_SIZE * mp.scale;
      for (const c of PIECE_COLLIDERS[mp.kind]) {
        const lx = c.cx * unit;
        const ly = c.cy * unit;
        const wx = tr.x + lx * cos - ly * sin;
        const wy = tr.y + lx * sin + ly * cos;
        const part = Matter.Bodies.rectangle(wx, wy, c.w * unit - inset, c.h * unit - inset, {
          friction,
          frictionStatic,
          frictionAir: PHYSICS.blockFrictionAir,
          restitution: 0.0,
          density,
          slop: PHYSICS.blockSlop,
        });
        Matter.Body.setAngle(part, tr.angle);
        allParts.push(part);
      }
    }

    const mergedBody = Matter.Body.create({
      parts: allParts,
      isStatic: becomeStatic,
      friction,
      frictionStatic,
      frictionAir: PHYSICS.blockFrictionAir,
      restitution: 0.0,
      slop: PHYSICS.blockSlop,
      sleepThreshold: PHYSICS.sleepThreshold,
      label: `vine_cluster_${sourcePiece.id}`,
    });
    if (!becomeStatic) {
      Matter.Body.setVelocity(mergedBody, { x: 0, y: 0 });
      Matter.Body.setAngularVelocity(mergedBody, 0);
    }
    Matter.Composite.add(this.world, mergedBody);

    // 反算每個團員相對於新質心的局部偏移與角度
    const invCos = Math.cos(-mergedBody.angle);
    const invSin = Math.sin(-mergedBody.angle);
    for (const mp of memberPieces) {
      const tr = snapshotTransforms.get(mp.id)!;
      const dx = tr.x - mergedBody.position.x;
      const dy = tr.y - mergedBody.position.y;
      mp.body = mergedBody;
      mp.localOffsetX = dx * invCos - dy * invSin;
      mp.localOffsetY = dx * invSin + dy * invCos;
      mp.localAngle = tr.angle - mergedBody.angle;
      mp.prevX = tr.x;
      mp.prevY = tr.y;
      mp.prevAngle = tr.angle;
    }

    // 記錄視覺用藤蔓連線（會永遠跟隨對應方塊的世界座標）
    for (const c of chosen) {
      if (c.kind === 'piece' && c.piece) {
        this.vines.push({ pieceAId: sourcePiece.id, pieceBId: c.piece.id });
      } else if (c.kind === 'static' && c.staticBody && c.staticPoint) {
        this.vines.push({
          pieceAId: sourcePiece.id,
          staticBody: c.staticBody,
          staticPoint: c.staticPoint,
        });
      }
    }
  }

  private removeVinesForPiece(pieceId: number): void {
    for (let i = this.vines.length - 1; i >= 0; i--) {
      const v = this.vines[i];
      if (v.pieceAId === pieceId || v.pieceBId === pieceId) {
        this.vines.splice(i, 1);
      }
    }
  }

  private getMagicSnapshot(): MagicSnapshot {
    const enabled = Boolean(this.config.magicEnabled);
    const darkEnabled = enabled && this.config.mode !== 'puzzle';
    let nextLineMeters: number | null = null;
    if (enabled && this.config.mode !== 'puzzle') {
      const interval = MAGIC.lineIntervalMeters;
      const limit =
        this.config.mode === 'race' ? this.config.raceTargetMeters - 0.5 : Infinity;
      let m = interval;
      while (this.triggeredLines.has(m)) {
        m += interval;
      }
      if (m <= limit) nextLineMeters = m;
    }

    const piecePosMap = new Map<number, { x: number; y: number }>();
    for (const s of this.stacked) {
      const tr = this.getPieceWorldTransform(s);
      piecePosMap.set(s.id, { x: tr.x, y: tr.y });
    }
    const vineSnapshots: MagicSnapshot['vines'] = [];
    for (const v of this.vines) {
      const pA = piecePosMap.get(v.pieceAId);
      if (!pA) continue;
      if (v.pieceBId !== undefined) {
        const pB = piecePosMap.get(v.pieceBId);
        if (!pB) continue;
        vineSnapshots.push({ x1: pA.x, y1: pA.y, x2: pB.x, y2: pB.y });
      } else if (v.staticBody && v.staticPoint) {
        vineSnapshots.push({
          x1: pA.x,
          y1: pA.y,
          x2: v.staticBody.position.x + v.staticPoint.x,
          y2: v.staticBody.position.y + v.staticPoint.y,
        });
      }
    }

    return {
      enabled,
      darkEnabled,
      ready: this.magicReady,
      lightSpell: this.readyLightSpell,
      darkSpell: this.readyDarkSpell,
      nextLineMeters,
      triggeredLines: Array.from(this.triggeredLines).sort((a, b) => a - b),
      puzzleCharge: this.puzzleCharge,
      puzzleChargeRequired: MAGIC.puzzleBlocksPerCharge,
      pendingCurses: { ...this.pendingCurses },
      islands: this.islands.map(({ id, cx, topY, w, h }) => ({ id, cx, topY, w, h })),
      vines: vineSnapshots,
    };
  }
}

function normalizeAngleDiff(diff: number): number {
  let d = diff % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
