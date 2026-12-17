import Matter from 'matter-js';
import {
  BLOCK_SIZE,
  CONTROL,
  DROP_FAIL_Y,
  HALF_BLOCK,
  PHYSICS,
  PIXELS_PER_METER,
  PLATFORM_HEIGHT,
  PLATFORM_WIDTH,
  PLAYFIELD_HALF_WIDTH,
} from './constants';
import { getPieceLocalBounds, getRotatedCellOffsets, PIECE_COLLIDERS } from './pieces';
import { createRandomSeed, PieceBag } from './rng';
import type {
  ActivePieceSnapshot,
  PieceKind,
  PieceSnapshot,
  TowerEvents,
  TowerSnapshot,
} from './types';

interface StackedPiece {
  id: number;
  kind: PieceKind;
  body: Matter.Body;
  stable: boolean;
  /** 上一個固定物理步長的狀態，用於高更新率螢幕的渲染插值 */
  prevX: number;
  prevY: number;
  prevAngle: number;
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
}

const HALF_PI = Math.PI / 2;

/**
 * 單座高塔的核心模擬引擎。
 * 特色：
 * 1. 空中階段採 Kinematic 精準操控（半格對齊、等速滑順移動、順暢旋轉、支援沿塔側滑下）。
 * 2. 碰到底座或已堆疊方塊的瞬間，以二分法精準貼合後轉為 Matter.js 平整複合剛體，避免嵌入反彈。
 * 3. 支援固定時間步長渲染插值（getSnapshot(alpha)），徹底消除 60/120/144Hz 微卡頓。
 * 4. 完全獨立於 DOM 與 Canvas，並輸出可序列化的 TowerSnapshot，方便未來串接 Firebase 聯機。
 */
export class TowerEngine {
  private readonly engine: Matter.Engine;
  private readonly world: Matter.World;
  private readonly platform: Matter.Body;
  /** 垂直落地探測剛體（精確尺寸，避免嵌入下方方塊才觸發釋放） */
  private readonly probeExact: Matter.Body[];
  /** 水平側滑探測剛體（微縮 1.4px，允許緊貼高塔側面滑下不卡住） */
  private readonly probeSlide: Matter.Body[];
  private readonly events: TowerEvents;

  private seed: string;
  private bag: PieceBag;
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

  constructor(seed?: string, events: TowerEvents = {}) {
    this.seed = seed && seed.trim().length > 0 ? seed.trim().toUpperCase() : createRandomSeed();
    this.events = events;
    this.bag = new PieceBag(this.seed);

    this.engine = Matter.Engine.create({
      gravity: { x: 0, y: PHYSICS.gravityY, scale: 0.001 },
      enableSleeping: true,
      positionIterations: PHYSICS.positionIterations,
      velocityIterations: PHYSICS.velocityIterations,
      constraintIterations: PHYSICS.constraintIterations,
    });
    this.world = this.engine.world;

    // 城堡石造底座（頂面位於 y = 0）
    this.platform = Matter.Bodies.rectangle(
      0,
      PLATFORM_HEIGHT / 2,
      PLATFORM_WIDTH,
      PLATFORM_HEIGHT,
      {
        isStatic: true,
        friction: PHYSICS.platformFriction,
        frictionStatic: PHYSICS.platformFrictionStatic,
        restitution: 0.0,
        slop: PHYSICS.blockSlop,
        label: 'platform',
      }
    );
    Matter.Composite.add(this.world, this.platform);

    // 垂直落地探測與水平側滑探測採用一致的微縮容差，避免緊貼側面時誤觸發落地
    this.probeExact = Array.from({ length: 4 }, () =>
      Matter.Bodies.rectangle(0, 0, BLOCK_SIZE - 0.8, BLOCK_SIZE - 0.1, { isStatic: true })
    );
    this.probeSlide = Array.from({ length: 4 }, () =>
      Matter.Bodies.rectangle(0, 0, BLOCK_SIZE - 0.8, BLOCK_SIZE - 0.8, { isStatic: true })
    );

    this.spawnNextPiece();
  }

  /** 重新開始本局（可指定新種子；省略則沿用目前種子） */
  reset(newSeed?: string): void {
    for (const item of this.stacked) {
      Matter.Composite.remove(this.world, item.body);
    }
    this.stacked = [];
    this.active = null;
    this.spawnTimer = 0;
    this.nextId = 1;
    this.softDropHeld = false;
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

    if (newSeed !== undefined) {
      this.seed = newSeed.trim().length > 0 ? newSeed.trim().toUpperCase() : createRandomSeed();
    }
    this.bag = new PieceBag(this.seed);
    Matter.Engine.clear(this.engine);

    this.spawnNextPiece();
  }

  getSeed(): string {
    return this.seed;
  }

  /** 左右移動半格（-1 往左，1 往右） */
  moveHorizontal(dir: -1 | 1): void {
    if (!this.active || this.active.isHardDropping) return;

    const bounds = getPieceLocalBounds(this.active.kind, this.active.rotationSteps * HALF_PI);
    const minCenterX = -PLAYFIELD_HALF_WIDTH - bounds.minX;
    const maxCenterX = PLAYFIELD_HALF_WIDTH - bounds.maxX;
    const candidate = Math.max(minCenterX, Math.min(maxCenterX, this.active.targetX + dir * HALF_BLOCK));

    if (Math.abs(candidate - this.active.targetX) < 0.01) return;

    if (!this.wouldCollide(this.active.kind, candidate, this.active.y, this.active.rotationSteps, true)) {
      this.active.targetX = candidate;
      this.events.onMove?.();
    }
  }

  /** 旋轉 90°（1 順時針，-1 逆時針），內建簡易 Wall Kick 推開 */
  rotate(dir: -1 | 1): void {
    if (!this.active || this.active.isHardDropping) return;
    if (this.active.kind === 'O') return;

    const nextRot = (this.active.rotationSteps + dir + 4) % 4;
    const kickSteps = [0, -1, 1, -2, 2];

    for (const kick of kickSteps) {
      const testX = this.active.x + kick * HALF_BLOCK;
      const bounds = getPieceLocalBounds(this.active.kind, nextRot * HALF_PI);
      if (testX + bounds.minX < -PLAYFIELD_HALF_WIDTH || testX + bounds.maxX > PLAYFIELD_HALF_WIDTH) {
        continue;
      }
      if (!this.wouldCollide(this.active.kind, testX, this.active.y, nextRot, true)) {
        this.active.rotationSteps = nextRot;
        const aligned = this.alignToHalfGrid(testX, this.active.kind, nextRot);
        const minCenterX = -PLAYFIELD_HALF_WIDTH - bounds.minX;
        const maxCenterX = PLAYFIELD_HALF_WIDTH - bounds.maxX;
        this.active.targetX = Math.max(minCenterX, Math.min(maxCenterX, aligned));
        this.events.onRotate?.();
        return;
      }
    }
  }

  setSoftDrop(held: boolean): void {
    this.softDropHeld = held;
  }

  /** 觸發急墜（保留物理下落與撞擊感，非瞬間傳送） */
  hardDrop(): void {
    if (!this.active || this.active.isHardDropping) return;
    this.active.isHardDropping = true;
    this.active.x = this.trySlideHorizontal(this.active.x, this.active.targetX);
    this.active.targetX = this.active.x;
    this.active.angle = this.active.rotationSteps * HALF_PI;
    this.active.prevAngle = this.active.angle;
  }

  /** 推進固定時間步長（dt 單位為秒） */
  step(dt: number): void {
    // 0. 記錄上一幀位置供渲染插值
    this.prevCameraFocusY = this.cameraFocusY;
    for (const item of this.stacked) {
      item.prevX = item.body.position.x;
      item.prevY = item.body.position.y;
      item.prevAngle = item.body.angle;
    }
    if (this.active) {
      this.active.prevX = this.active.x;
      this.active.prevY = this.active.y;
      this.active.prevAngle = this.active.angle;
    }

    // 1. 更新空中方塊
    this.updateActivePiece(dt);

    // 2. 推進 Matter.js 物理世界（交給原生休眠機制處理靜止，不人為介入速度阻尼）
    Matter.Engine.update(this.engine, dt * 1000);

    // 3. 更新穩定度、高度、鏡頭焦點與移除掉落方塊
    this.evaluateTower(dt);
  }

  /**
   * 取得目前整座塔的快照。
   * @param alpha 固定時間步長渲染插值係數（0~1，預設 1 為最新物理狀態；Firebase 同步請傳 1）
   */
  getSnapshot(alpha = 1): TowerSnapshot {
    const t = Math.max(0, Math.min(1, alpha));

    const stackedSnapshots: PieceSnapshot[] = this.stacked.map((item) => ({
      id: item.id,
      kind: item.kind,
      x: item.prevX + (item.body.position.x - item.prevX) * t,
      y: item.prevY + (item.body.position.y - item.prevY) * t,
      angle: item.prevAngle + normalizeAngleDiff(item.body.angle - item.prevAngle) * t,
      stable: item.stable,
    }));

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
        projectedLandingY: this.computeProjectedLandingY(this.active, interpX, interpY),
      };
    }

    // 計算已堆疊穩定方塊的整體質心 X
    let massSum = 0;
    let weightedX = 0;
    for (const item of this.stacked) {
      if (item.stable) {
        massSum += item.body.mass;
        weightedX += item.body.position.x * item.body.mass;
      }
    }

    const interpCamY = this.prevCameraFocusY + (this.cameraFocusY - this.prevCameraFocusY) * t;

    return {
      seed: this.seed,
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

  private spawnNextPiece(): void {
    const kind = this.bag.draw();
    const spawnRefY = Math.min(this.cameraDesiredY, this.highestStableY);
    const spawnY = Math.min(CONTROL.minSpawnY, spawnRefY - CONTROL.spawnOffsetY);
    const alignedX = this.alignToHalfGrid(0, kind, 0);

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
    };
  }

  /** 確保方塊邊緣對齊半格刻度，左右微調時視覺最整齊 */
  private alignToHalfGrid(x: number, kind: PieceKind, rotationSteps: number): number {
    const bounds = getPieceLocalBounds(kind, rotationSteps * HALF_PI);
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

    // 1. 水平等速平滑追蹤（長按時滑順無頓挫，輕按時乾脆俐落）
    const diffX = piece.targetX - piece.x;
    if (Math.abs(diffX) > 0.01) {
      const maxMove = CONTROL.horizontalMoveSpeed * dt;
      const desiredX = Math.abs(diffX) <= maxMove ? piece.targetX : piece.x + Math.sign(diffX) * maxMove;
      piece.x = this.trySlideHorizontal(piece.x, desiredX);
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

    // 3. 垂直下落（子步進避免穿透，碰撞時用二分法精準貼合）
    const fallSpeed = piece.isHardDropping
      ? CONTROL.hardDropSpeed
      : this.softDropHeld
        ? CONTROL.softDropSpeed
        : CONTROL.normalFallSpeed;

    let remainingY = fallSpeed * dt;
    while (remainingY > 0) {
      const stepY = Math.min(remainingY, CONTROL.maxCollisionStep);
      const nextY = piece.y + stepY;

      if (this.wouldCollide(piece.kind, piece.x, nextY, piece.rotationSteps, false)) {
        // 用二分法找最接近但不重疊的精準 Y，避免剛體生成時因重疊而被彈飛
        let low = piece.y;
        let high = nextY;
        for (let i = 0; i < 6; i++) {
          const mid = (low + high) * 0.5;
          if (this.wouldCollide(piece.kind, piece.x, mid, piece.rotationSteps, false)) {
            high = mid;
          } else {
            low = mid;
          }
        }
        piece.y = low;
        this.releaseActivePiece(false, fallSpeed);
        return;
      }

      piece.y = nextY;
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
      if (this.wouldCollide(this.active.kind, nextX, this.active.y, this.active.rotationSteps, true)) {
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
    const piece = this.active;
    const exactAngle = piece.rotationSteps * HALF_PI;
    const colliders = PIECE_COLLIDERS[piece.kind];

    const bodyOptions: Matter.IBodyDefinition = {
      friction: PHYSICS.blockFriction,
      frictionStatic: PHYSICS.blockFrictionStatic,
      frictionAir: PHYSICS.blockFrictionAir,
      restitution: PHYSICS.blockRestitution,
      density: PHYSICS.blockDensity,
      slop: PHYSICS.blockSlop,
      sleepThreshold: PHYSICS.sleepThreshold,
    };

    // 使用合併後的平整長方形碰撞盒，大幅減少接觸點與抖動
    let body: Matter.Body;
    if (colliders.length === 1) {
      const c = colliders[0];
      body = Matter.Bodies.rectangle(
        piece.x + c.cx * BLOCK_SIZE,
        piece.y + c.cy * BLOCK_SIZE,
        c.w * BLOCK_SIZE,
        c.h * BLOCK_SIZE,
        {
          ...bodyOptions,
          label: `piece_${piece.kind}_${piece.id}`,
        }
      );
      Matter.Body.setAngle(body, exactAngle);
    } else {
      const parts = colliders.map((c) =>
        Matter.Bodies.rectangle(
          c.cx * BLOCK_SIZE,
          c.cy * BLOCK_SIZE,
          c.w * BLOCK_SIZE,
          c.h * BLOCK_SIZE,
          bodyOptions
        )
      );
      body = Matter.Body.create({
        parts,
        friction: PHYSICS.blockFriction,
        frictionStatic: PHYSICS.blockFrictionStatic,
        frictionAir: PHYSICS.blockFrictionAir,
        restitution: PHYSICS.blockRestitution,
        slop: PHYSICS.blockSlop,
        sleepThreshold: PHYSICS.sleepThreshold,
        label: `piece_${piece.kind}_${piece.id}`,
      });
      Matter.Body.setPosition(body, { x: piece.x, y: piece.y });
      Matter.Body.setAngle(body, exactAngle);
    }

    const releaseVy = isFreeFall
      ? currentFallSpeed / 60
      : piece.isHardDropping
        ? CONTROL.releaseVyHard
        : this.softDropHeld
          ? CONTROL.releaseVySoft
          : CONTROL.releaseVyNormal;
    Matter.Body.setVelocity(body, { x: 0, y: releaseVy });
    Matter.Body.setAngularVelocity(body, 0);

    // 喚醒塔上已休眠的方塊，確保新的重量與重心變化能正確傳遞
    this.wakeAllStacked();

    Matter.Composite.add(this.world, body);
    this.stacked.push({
      id: piece.id,
      kind: piece.kind,
      body,
      stable: false,
      prevX: body.position.x,
      prevY: body.position.y,
      prevAngle: body.angle,
    });

    if (!isFreeFall) {
      const bounds = getPieceLocalBounds(piece.kind, exactAngle);
      this.events.onLand?.({
        x: piece.x,
        y: piece.y + bounds.maxY,
        kind: piece.kind,
        hard: piece.isHardDropping,
      });
    }

    this.placedCount += 1;
    this.active = null;
    this.spawnTimer = CONTROL.spawnDelay;
  }

  private wakeAllStacked(): void {
    for (const item of this.stacked) {
      if (item.body.isSleeping) {
        Matter.Sleeping.set(item.body, false);
      }
    }
  }

  private evaluateTower(dt: number): void {
    let minStableY = 0;
    let minCameraRefY = 0;

    for (let i = this.stacked.length - 1; i >= 0; i--) {
      const item = this.stacked[i];
      const { body } = item;

      // 判定是否掉出平台下方
      if (body.position.y > DROP_FAIL_Y) {
        Matter.Composite.remove(this.world, body);
        this.stacked.splice(i, 1);
        this.droppedCount += 1;
        this.wakeAllStacked();
        this.events.onDrop?.({ x: body.position.x, kind: item.kind });
        continue;
      }

      const isStable =
        body.speed < PHYSICS.stableLinearSpeed &&
        Math.abs(body.angularVelocity) < PHYSICS.stableAngularSpeed;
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

    if (this.heightMeters > this.bestHeightMeters) {
      this.bestHeightMeters = this.heightMeters;
      if (this.bestHeightMeters - this.lastAnnouncedBest >= 0.5) {
        this.lastAnnouncedBest = this.bestHeightMeters;
        this.events.onNewBest?.(this.bestHeightMeters);
      }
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

  private getObstacles(): Matter.Body[] {
    const bodies: Matter.Body[] = [this.platform];
    for (const item of this.stacked) {
      bodies.push(item.body);
    }
    return bodies;
  }

  private wouldCollide(
    kind: PieceKind,
    x: number,
    y: number,
    rotationSteps: number,
    useSlideTolerance: boolean
  ): boolean {
    const angle = rotationSteps * HALF_PI;
    const offsets = getRotatedCellOffsets(kind, angle);
    const obstacles = this.getObstacles();
    const probes = useSlideTolerance ? this.probeSlide : this.probeExact;

    for (let i = 0; i < 4; i++) {
      const part = probes[i];
      Matter.Body.setPosition(part, { x: x + offsets[i].x, y: y + offsets[i].y });
      Matter.Body.setAngle(part, angle);
      const hits = Matter.Query.collides(part, obstacles);
      for (const hit of hits) {
        if (useSlideTolerance) {
          return true;
        }
        // 垂直落地探測只接受真正的上下接觸（法線 Y 分量足夠大），忽略純左右擦邊
        if (Math.abs(hit.normal.y) > 0.35) {
          return true;
        }
      }
    }
    return false;
  }

  /** 粗略估算空中方塊直落時的落點 Y 座標（給輔助虛線使用） */
  private computeProjectedLandingY(
    piece: ActivePieceState,
    x: number,
    y: number
  ): number | null {
    const angle = piece.rotationSteps * HALF_PI;
    const bounds = getPieceLocalBounds(piece.kind, angle);
    const left = x + bounds.minX + 1;
    const right = x + bounds.maxX - 1;
    const bottom = y + bounds.maxY;

    let landingY: number | null = null;

    if (right > -PLATFORM_WIDTH / 2 && left < PLATFORM_WIDTH / 2 && 0 >= bottom) {
      landingY = 0;
    }

    for (const item of this.stacked) {
      const b = item.body.bounds;
      if (right > b.min.x && left < b.max.x && b.min.y >= bottom - 4) {
        if (landingY === null || b.min.y < landingY) {
          landingY = b.min.y;
        }
      }
    }

    return landingY;
  }
}

function normalizeAngleDiff(diff: number): number {
  let d = diff % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
