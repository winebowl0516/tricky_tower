import { drawUpperSky } from './upperSky';
import { drawTexture, skinPalette, validSkin, type Skin } from './skins';
import {
  BLOCK_SIZE,
  CONTROL,
  HALF_BLOCK,
  MAGIC,
  MODIFIER_PALETTES,
  PIECE_PALETTES,
  PIXELS_PER_METER,
  PLAYFIELD_HALF_WIDTH,
  PLATFORM_HALF_WIDTH,
  PLATFORM_WIDTH,
  SEA_Y,
} from '../core/constants';
import { getPieceLocalBounds, getPieceTopY, PIECE_CELLS } from '../core/pieces';
import type {
  FloatingIslandSnapshot,
  PieceKind,
  PieceModifier,
  PlatformSegment,
  PieceSnapshot,
  TowerSnapshot,
  VineLinkSnapshot,
} from '../core/types';
import { getCountedPieces, pieceCountTime, type RoundScene } from './roundScene';

const CROWN_STONE = PIECE_PALETTES.cap;

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  color: string;
}

interface FloatingText {
  x: number;
  y: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
}

interface Cloud {
  x: number;
  y: number;
  scale: number;
  speed: number;
  opacity: number;
}

interface Star {
  xRatio: number;
  yRatio: number;
  size: number;
  phase: number;
}

export interface RenderOptions {
  showGuides: boolean;
  lowFx: boolean;
  /** 迷你對手畫布模式（固定 dpr=1、略過雲朵與標尺文字以節省效能） */
  compact?: boolean;
  ending?: { scene: RoundScene; elapsed: number };
}

/**
 * 高解析度 Canvas 2D 渲染器。
 * 僅依賴唯讀的 TowerSnapshot，不直接存取 Matter.js，方便未來並排渲染遠端玩家的塔。
 */
export class TowerRenderer {
  skin: Skin = 'classic';
  rivals: { name: string; height: number }[] = [];
  /** 單人生存／無盡模式的歷史個人最佳高度（公尺），用於繪製幽靈紀錄標線 */
  personalBestMeters: number | null = null;
  private frameSkin: Skin = 'classic';
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private ripples: { x: number; time: number }[] = [];
  private readonly particles: Particle[] = [];
  private readonly floatingTexts: FloatingText[] = [];
  private readonly clouds: Cloud[];
  private readonly stars: Star[];

  private width = 800;
  private height = 600;
  private dpr = 1;
  private lowFx = false;
  private elapsed = 0;
  private shakeIntensity = 0;
  /** 專供背景天空漸層使用的平滑高度，避免高度瞬間跳動導致天空閃爍 */
  private visualHeightMeters = 0;
  /** 專供濃霧與閃電圖示使用的平滑塔頂 Y，避免方塊穩定切換時上下跳閃 */
  private visualTopY = 0;
  private hasVisualInit = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('無法取得 2D Canvas 繪圖環境');
    }
    this.ctx = ctx;

    // 預先產生柔和背景雲朵（世界高度分佈）
    this.clouds = Array.from({ length: 14 }, (_, i) => ({
      x: ((i * 293) % 1400) - 700,
      y: -120 - i * 190 - ((i * 73) % 110),
      scale: 0.7 + ((i * 37) % 10) * 0.09,
      speed: 8 + ((i * 19) % 12),
      opacity: 0.45 + ((i * 13) % 5) * 0.09,
    }));

    // 預先產生高空閃爍星星
    this.stars = Array.from({ length: 65 }, (_, i) => ({
      xRatio: ((i * 173 + 29) % 1000) / 1000,
      yRatio: ((i * 317 + 71) % 1000) / 1000,
      size: 1 + (i % 3) * 0.85,
      phase: (i * 1.37) % (Math.PI * 2),
    }));

    this.resize();
  }

  setLowFx(lowFx: boolean): void {
    if (this.lowFx === lowFx) return;
    this.lowFx = lowFx;
    this.resize();
  }

  triggerShake(amount: number): void {
    if (this.lowFx) return;
    this.shakeIntensity = Math.min(10, this.shakeIntensity + amount);
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = this.lowFx ? 1 : Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(80, rect.width || this.canvas.width || window.innerWidth);
    this.height = Math.max(100, rect.height || this.canvas.height || window.innerHeight);
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  /** 在指定世界座標飄出輕巧連放／提示浮字 */
  emitFloatingText(x: number, y: number, text: string, color = '#fef08a'): void {
    this.floatingTexts.push({
      x,
      y: y - 16,
      text,
      color,
      life: 0,
      maxLife: 1.15,
    });
    if (this.floatingTexts.length > 8) this.floatingTexts.shift();
  }

  /** 在方塊落地處噴出柔和石粉粒子 */
  emitLandingDust(x: number, y: number, fallSpeed: number): void {
    const strength = Math.sqrt(clamp01((fallSpeed - CONTROL.normalFallSpeed) /
      (CONTROL.hardDropSpeed - CONTROL.normalFallSpeed)));
    const count = Math.round((this.lowFx ? 2 : 6) * (1 + strength * 2));
    for (let i = 0; i < count; i++) {
      const side = i % 2 === 0 ? -1 : 1;
      const speed = (36 + 82 * strength) * (0.65 + Math.random());
      this.particles.push({
        x: x + side * Math.random() * BLOCK_SIZE * 0.55,
        y: y - 2,
        vx: side * speed,
        vy: -speed * (0.18 + Math.random() * 0.5),
        size: 2 + strength * 1.5 + Math.random() * 3,
        life: 0,
        maxLife: 0.24 + strength * 0.14 + Math.random() * 0.2,
        color: strength > 0.8 ? 'rgba(255, 239, 191, 0.92)' : 'rgba(241, 245, 249, 0.78)',
      });
    }
    this.triggerShake(0.5 + strength * 3.7);
  }

  clearEffects(): void {
    this.particles.length = 0;
    this.ripples.length = 0;
    this.shakeIntensity = 0;
  }

  emitDropSplash(x: number): void {
    if (this.ripples.some(r => r.time < 0.1 && Math.abs(r.x - x) < BLOCK_SIZE)) return;
    if (this.ripples.length >= 8) this.ripples.shift();
    this.ripples.push({ x, time: 0 });
    const count = this.lowFx ? 5 : 18;
    for (let i = 0; i < count; i++) {
      const side = i % 2 ? 1 : -1;
      const speed = 85 + Math.random() * 115;
      this.particles.push({
        x: x + side * Math.random() * 20,
        y: SEA_Y,
        vx: side * (28 + Math.random() * 95),
        vy: -speed,
        size: 2 + Math.random() * 4,
        life: 0,
        maxLife: Math.min(0.95, speed / 130),
        color: i % 3 ? '#b3edff' : '#ffffff',
      });
    }
  }

  private drawRipples(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    for (const ripple of this.ripples) {
      for (const delay of [0, 0.16]) {
        const t = (ripple.time - delay) / 0.72;
        if (t < 0 || t >= 1) continue;
        const radius = 10 + 78 * (1 - (1 - t) ** 2);
        ctx.strokeStyle = '#e0faff';
        ctx.lineWidth = 3 - t * 2;
        ctx.globalAlpha = (1 - t) ** 2;
        ctx.beginPath();
        ctx.ellipse(ripple.x, SEA_Y + 5, radius, radius * 0.13, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** 魔法施放／粉碎方塊時的放射狀光點粒子 */
  emitMagicBurst(x: number, y: number, color = 'rgba(253, 224, 71, 0.95)', count = 20): void {
    const actual = this.lowFx ? Math.max(6, Math.floor(count / 3)) : count;
    for (let i = 0; i < actual; i++) {
      const angle = (Math.PI * 2 * i) / actual + Math.random() * 0.35;
      const speed = 60 + Math.random() * 150;
      this.particles.push({
        x: x + (Math.random() - 0.5) * 24,
        y: y + (Math.random() - 0.5) * 24,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 20,
        size: 3 + Math.random() * 4.5,
        life: 0,
        maxLife: 0.42 + Math.random() * 0.32,
        color,
      });
    }
  }

  render(snapshot: TowerSnapshot, dt: number, options: RenderOptions): void {
    this.frameSkin = validSkin(snapshot.skin ?? this.skin);
    this.elapsed += dt;
    this.updateEffects(dt);

    const ctx = this.ctx;
    ctx.save();

    const isCompact = Boolean(options.compact);
    const effectiveLowFx = options.lowFx || isCompact;

    // 平滑追蹤視覺高度與塔頂 Y（重開局／迷你畫布則直接同步，避免殘留）
    if (!this.hasVisualInit || isCompact || (snapshot.placedCount === 0 && snapshot.heightMeters === 0)) {
      this.visualHeightMeters = snapshot.heightMeters;
      this.visualTopY = snapshot.highestStableY;
      this.hasVisualInit = true;
    } else if (dt > 0) {
      const hAlpha = 1 - Math.exp(-1.8 * dt);
      const yAlpha = 1 - Math.exp(-3.2 * dt);
      this.visualHeightMeters += (snapshot.heightMeters - this.visualHeightMeters) * hAlpha;
      this.visualTopY += (snapshot.highestStableY - this.visualTopY) * yAlpha;
    }

    // 1. 動態漸層天空（使用平滑視覺高度，從蔚藍 → 黃昏 → 星空絕不閃爍）
    this.drawSky(ctx, this.visualHeightMeters, effectiveLowFx, isCompact);

    // 同時依據視窗寬度與高度計算縮放，確保無論寬窄或迷你畫布都有舒適的垂直視野
    const desiredWorldWidth = isCompact ? BLOCK_SIZE * 11.5 : 2 * PLAYFIELD_HALF_WIDTH + BLOCK_SIZE;
    const desiredWorldHeight = BLOCK_SIZE * (isCompact ? 15.5 : 16.0);
    const minScale = isCompact ? 0.16 : 0.56;
    const widthScale = this.width / desiredWorldWidth;
    const fittedScale = Math.min(1.18, Math.max(minScale, Math.min(widthScale, this.height / desiredWorldHeight)));
    let scale = isCompact ? fittedScale : Math.min(fittedScale, widthScale);
    const ending = options.ending;
    let cameraX = 0;
    let cameraY = snapshot.cameraTargetY;
    let anchorY = this.height * (isCompact ? 0.76 : 0.72);

    if (ending) {
      const { bounds } = ending.scene;
      const top = Math.min(42, this.height * 0.1);
      const bottom = Math.min(126, this.height * 0.27);
      const targetScale = Math.min(
        scale,
        this.width * 0.88 / (bounds.right - bounds.left),
        (this.height - top - bottom) / (bounds.bottom - bounds.top)
      );
      const ease = 1 - (1 - Math.min(1, ending.elapsed / 0.92)) ** 3;
      scale += (targetScale - scale) * ease;
      cameraX = (bounds.left + bounds.right) / 2 * ease;
      cameraY += ((bounds.top + bounds.bottom) / 2 - cameraY) * ease;
      anchorY += ((top + this.height - bottom) / 2 - anchorY) * ease;
    }

    // 鏡頭震動
    const shake = !ending && !isCompact && this.shakeIntensity > 0 ? this.shakeIntensity : 0;
    const shakeX = shake ? (Math.random() - 0.5) * 2 * shake : 0;
    const shakeY = shake ? (Math.random() - 0.5) * 2 * shake : 0;

    // 2. 遠景雲朵（帶視差捲動，迷你畫布略過以節省效能）
    if (!isCompact) {
      ctx.save();
      ctx.globalAlpha = 1 - clamp01((this.visualHeightMeters - 18) / 22);
      if (this.visualHeightMeters < 40) this.drawClouds(ctx, cameraY, scale, anchorY);
      ctx.restore();
    }

    // 進入世界座標系（x = 0 在畫面水平正中央）
    ctx.save();
    ctx.translate(this.width / 2 + shakeX, anchorY + shakeY);
    ctx.scale(scale, scale);
    ctx.translate(-cameraX, -cameraY);

    // 3. 高度標尺背景線（每 5 公尺一條；競速模式跳過與終點線重疊的高度）
    if (!isCompact && !ending) {
      this.drawAltitudeRuler(
        ctx,
        cameraY,
        snapshot.mode === 'race' ? snapshot.raceTargetMeters : undefined
      );
    }

    // 4. 低處柔和海面
    this.drawOcean(ctx, ending ? Math.max(1200, this.width / (2 * scale) + Math.abs(cameraX) + 60) : 1200,
      ending ? Math.max(615, cameraY + (this.height - anchorY) / scale) : 615);

    // 5. 城堡石造底座（依 platformSegments 繪製固定或程序化隨機地形）
    this.drawPlatform(
      ctx,
      snapshot.platformSegments,
      options.showGuides && !isCompact,
      snapshot.towerCenterOfMassX
    );

    // 5.5 白魔法生成的浮島
    if (snapshot.magic.islands.length > 0) {
      this.drawFloatingIslands(ctx, snapshot.magic.islands, effectiveLowFx);
    }

    // 6. 最高紀錄、目前有效高度線、魔法能量線、競速終點線與益智雷射死亡線
    if (!isCompact && !ending) {
      this.drawHeightLines(ctx, snapshot);
      if (snapshot.magic.enabled && snapshot.mode !== 'puzzle') {
        this.drawMagicHeightLines(ctx, snapshot);
      }
    }
    if (snapshot.mode === 'race' && !ending) {
      this.drawRaceFinishLine(ctx, snapshot);
    } else if (snapshot.mode === 'puzzle') {
      this.drawPuzzleLaserLine(ctx, snapshot, isCompact, Boolean(ending));
    }

    const isHolding = snapshot.mode === 'race' && snapshot.raceHoldSeconds > 0;

    // 7. 空中方塊的落點輔助線（競速達標鎖定等待時隱藏）
    const ghostAlpha =
      snapshot.active?.ghost && !isHolding
        ? 0.08 + 0.87 * (0.5 + 0.5 * Math.sin((this.elapsed / MAGIC.ghostPeriodSec) * Math.PI * 2))
        : 1;
    if (!ending && options.showGuides && !isCompact && !isHolding && snapshot.active) {
      this.drawActiveGuides(ctx, snapshot.active, ghostAlpha,
        snapshot.mode === 'puzzle' ? -snapshot.puzzleLaserMeters * PIXELS_PER_METER : undefined);
    }

    // 8. 已堆疊的物理方塊
    const counted = ending ? getCountedPieces(ending.scene, ending.elapsed) : 0;
    for (const piece of snapshot.stacked) {
      const speed = piece.fallSpeed ?? 0;
      if (!ending && !effectiveLowFx && speed > 270 && piece.y < SEA_Y) {
        const length = Math.min(85, (speed - 270) * 0.16);
        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(255,255,255,0.45)';
        ctx.beginPath();
        for (const offset of [-13, 0, 13]) {
          ctx.moveTo(piece.x + offset, piece.y);
          ctx.lineTo(piece.x + offset, piece.y - 18 - length * (offset ? 0.75 : 1));
        }
        ctx.stroke();
        ctx.restore();
      }
      const tallyIndex = ending?.scene.pieceOrder.get(piece.id);
      const tallying = ending?.scene.mode === 'puzzle';
      const scored = tallyIndex !== undefined && tallyIndex < counted;
      this.drawTetromino(
        ctx,
        piece.kind,
        piece.x,
        piece.y,
        piece.angle,
        tallying && !scored ? (tallyIndex === undefined ? 0.33 : 0.66) : 1,
        !piece.stable,
        false,
        effectiveLowFx,
        piece.modifier ?? null,
        piece.scale ?? 1,
        false,
        false,
        Boolean(piece.vineWrapped || piece.modifier === 'vine'),
        piece.crown ? CROWN_STONE : undefined
      );
      if (scored && ending) {
        const age = ending.elapsed - pieceCountTime(ending.scene, tallyIndex);
        this.drawCountHighlight(ctx, piece, age, effectiveLowFx);
      }
    }

    // 8.5 白魔法「藤蔓」交錯攀附連線
    if (snapshot.magic.vines.length > 0) {
      this.drawVineLinks(ctx, snapshot.magic.vines, isCompact);
    }

    // 9. 正在空中操控的方塊（競速達標鎖定等待時淡化凍結提示不可操作）
    if (!ending && snapshot.active) {
      this.drawTetromino(
        ctx,
        snapshot.active.kind,
        snapshot.active.x,
        snapshot.active.y,
        snapshot.active.angle,
        isHolding ? 0.35 : 0.96 * ghostAlpha,
        false,
        !isHolding,
        effectiveLowFx,
        snapshot.active.modifier ?? null,
        snapshot.active.scale ?? 1,
        Boolean(snapshot.active.rotationLocked),
        Boolean(snapshot.active.dizzy),
        snapshot.active.modifier === 'vine',
        snapshot.active.crown ? CROWN_STONE : undefined
      );
    }

    if (!ending && !isCompact && options.showGuides && snapshot.active?.canTuck) {
      this.drawTuckHints(ctx, snapshot.active);
    }

    // 10. 世界空間地圖干擾（閃電預警／劈落、以及精準遮住第 2~4 層的局部濃霧）
    const crown = snapshot.stacked.find(piece => piece.crown);
    if (crown) this.drawCrownFlag(ctx, crown);

    if (!ending && !isCompact && snapshot.hazard.kind === 'lightning' && snapshot.hazard.phase !== 'none') {
      this.drawLightningWorld(ctx, snapshot, snapshot.cameraTargetY);
    }
    if (!ending && !isCompact && snapshot.hazard.kind === 'fog' && snapshot.hazard.phase === 'active') {
      this.drawFogWorld(ctx, snapshot, effectiveLowFx);
    }

    // 11. 粒子特效與連放浮字
    if (!ending && !isCompact && this.ripples.length) this.drawRipples(ctx);
    this.drawParticles(ctx);
    if (!ending && !isCompact) this.drawFloatingTexts(ctx);

    ctx.restore();

    // 12. 螢幕空間地圖干擾（陣風流線、濃霧霧帶、閃電白閃）
    if (!ending && !isCompact) {
      this.drawHazardScreenEffects(ctx, snapshot, effectiveLowFx);
      if (snapshot.mode === 'race' && snapshot.status === 'playing' && this.rivals.length) {
        this.drawRivals(ctx, cameraY, anchorY, scale);
      }
      if (anchorY + (SEA_Y - cameraY) * scale > this.height) {
        for (const ripple of this.ripples) {
          const x = Math.max(20, Math.min(this.width - 20, this.width / 2 + ripple.x * scale));
          ctx.save();
          ctx.translate(x, this.height - 35 + (effectiveLowFx ? 0 : ripple.time * 18));
          ctx.globalAlpha = Math.max(0, 1 - ripple.time / 0.78);
          ctx.lineCap = ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(-9, -7); ctx.lineTo(0, 0); ctx.lineTo(9, -7);
          ctx.moveTo(-12, 6); ctx.quadraticCurveTo(-6, 2, 0, 6); ctx.quadraticCurveTo(6, 10, 12, 6);
          ctx.lineWidth = 6;
          ctx.strokeStyle = '#12456d';
          ctx.stroke();
          ctx.lineWidth = 3;
          ctx.strokeStyle = '#aff6ff';
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    ctx.restore();
  }

  /** 只描整塊的外緣，讓同一塊內的磚縫保留原色。 */
  private drawCountHighlight(ctx: CanvasRenderingContext2D, piece: PieceSnapshot, age: number, lowFx: boolean): void {
    const cells = PIECE_CELLS[piece.kind];
    const unit = BLOCK_SIZE * (piece.scale ?? 1);
    const glow = clamp01(1 - age / 0.38);
    ctx.save();
    ctx.translate(piece.x, piece.y);
    ctx.rotate(piece.angle);
    ctx.scale(unit, unit);
    ctx.beginPath();
    for (const { x, y } of cells) ctx.rect(x - 0.5, y - 0.5, 1, 1);
    ctx.clip();
    ctx.fillStyle = 'rgba(255, 211, 119, 0.10)';
    ctx.fill();
    if (!lowFx && glow > 0) {
      const x = 3.5 - 7 * glow;
      const gleam = ctx.createLinearGradient(x - 0.9, -0.32, x + 0.9, 0.32);
      gleam.addColorStop(0, 'rgba(255,255,220,0)');
      gleam.addColorStop(0.5, 'rgba(255,254,217,0.72)');
      gleam.addColorStop(1, 'rgba(255,255,220,0)');
      ctx.fillStyle = gleam;
      ctx.fill();
    }
    ctx.beginPath();
    for (const { x, y } of cells) {
      for (const [dx, dy] of [[0,-1], [1,0], [0,1], [-1,0]]) {
        if (cells.some(c => c.x === x + dx && c.y === y + dy)) continue;
        const mx = x + dx * 0.5;
        const my = y + dy * 0.5;
        ctx.moveTo(mx - dy * 0.5, my + dx * 0.5);
        ctx.lineTo(mx + dy * 0.5, my - dx * 0.5);
      }
    }
    ctx.lineCap = 'round';
    ctx.lineWidth = 0.105 + 0.09 * glow;
    ctx.strokeStyle = `rgba(255, 226, 139, ${0.7 + glow * 0.3})`;
    ctx.stroke();
    ctx.restore();
  }

  private drawCrownFlag(ctx: CanvasRenderingContext2D, crown: PieceSnapshot): void {
    const x = crown.x;
    const flagBase = getPieceTopY(crown.kind, crown.y, crown.angle, crown.scale ?? 1);
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(x - 1.5, flagBase - BLOCK_SIZE * 0.9, 3, BLOCK_SIZE * 0.9);
    ctx.fillStyle = '#fb7185';
    ctx.beginPath();
    ctx.moveTo(x, flagBase - BLOCK_SIZE * 0.9);
    ctx.lineTo(x + BLOCK_SIZE * 0.65, flagBase - BLOCK_SIZE * 0.72);
    ctx.lineTo(x, flagBase - BLOCK_SIZE * 0.54);
    ctx.fill();
  }

  /** 在右上角小畫布繪製下一個方塊預覽 */
  static renderNextPreview(canvas: HTMLCanvasElement, kind: PieceKind, skin: Skin = 'classic'): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = 96;
    const h = 68;
    if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
      canvas.width = w * dpr;
      canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    ctx.clearRect(0, 0, w, h);
    const cellSize = kind === 'I' ? 19 : 21;
    const palette = skinPalette(kind, skin);
    const cells = PIECE_CELLS[kind];

    ctx.save();
    ctx.translate(w / 2, h / 2);
    for (const cell of cells) {
      drawStyledCell(ctx, cell.x * cellSize, cell.y * cellSize, cellSize, palette, false, skin);
    }
    ctx.restore();
  }

  private updateEffects(dt: number): void {
    this.shakeIntensity = Math.max(0, this.shakeIntensity - dt * 22);
    for (const ripple of this.ripples) ripple.time += dt;
    while (this.ripples.length && this.ripples[0].time > 0.88) this.ripples.shift();

    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life += dt;
      if (p.life >= p.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 260 * dt;
    }

    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const f = this.floatingTexts[i];
      f.life += dt;
      if (f.life >= f.maxLife) {
        this.floatingTexts.splice(i, 1);
        continue;
      }
      f.y -= 36 * dt;
    }

    for (const cloud of this.clouds) {
      cloud.x += cloud.speed * dt;
      if (cloud.x > 820) cloud.x = -820;
    }
  }

  private drawSky(
    ctx: CanvasRenderingContext2D,
    heightMeters: number,
    lowFx: boolean,
    isCompact = false
  ): void {
    // 0m = 清爽白晝, 18m = 金橘黃昏, 38m+ = 深紫星空
    const tSunset = clamp01(heightMeters / 18);
    const tNight = clamp01((heightMeters - 18) / 22);

    const dayTop = [56, 152, 240];
    const dayMid = [132, 206, 255];
    const dayBot = [224, 244, 255];

    const sunTop = [59, 62, 138];
    const sunMid = [229, 118, 122];
    const sunBot = [253, 206, 132];

    const nightTop = [15, 23, 56];
    const nightMid = [38, 35, 92];
    const nightBot = [74, 52, 118];

    const top = lerpRgb(lerpRgb(dayTop, sunTop, tSunset), nightTop, tNight);
    const mid = lerpRgb(lerpRgb(dayMid, sunMid, tSunset), nightMid, tNight);
    const bot = lerpRgb(lerpRgb(dayBot, sunBot, tSunset), nightBot, tNight);

    const grad = ctx.createLinearGradient(0, 0, 0, this.height);
    grad.addColorStop(0, rgbStr(top));
    grad.addColorStop(0.58, rgbStr(mid));
    grad.addColorStop(1, rgbStr(bot));
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.width, this.height);
    if (heightMeters > 38) {
      ctx.fillStyle = `rgba(4, 8, 27, ${clamp01((heightMeters - 38) / 16) * .72})`;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    // 太陽／月亮光暈（省效能模式改為簡潔實心圓，迷你畫布略過）
    const sunAlpha = clamp01(1 - tNight * 2.2);
    if (!isCompact && sunAlpha > 0.02) {
      const sunX = this.width * 0.18;
      const sunY = this.height * (0.22 + tSunset * 0.25);
      if (lowFx) {
        ctx.fillStyle = `rgba(255, 248, 200, ${0.42 * sunAlpha})`;
        ctx.beginPath();
        ctx.arc(sunX, sunY, 52, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const glow = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, 150);
        glow.addColorStop(0, `rgba(255, 250, 214, ${0.85 * sunAlpha})`);
        glow.addColorStop(0.35, `rgba(255, 226, 156, ${0.3 * sunAlpha})`);
        glow.addColorStop(1, 'rgba(255, 226, 156, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(sunX, sunY, 150, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 星空（超過約 14m 漸漸浮現）
    const starAlpha = clamp01((heightMeters - 14) / 20);
    if (starAlpha > 0.02) {
      for (const s of this.stars) {
        const twinkle = lowFx ? 0.7 : 0.55 + 0.45 * Math.sin(this.elapsed * 2.4 + s.phase);
        ctx.fillStyle = `rgba(255, 252, 230, ${starAlpha * twinkle})`;
        ctx.beginPath();
        ctx.arc(s.xRatio * this.width, s.yRatio * this.height * 0.85, s.size, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (!isCompact) drawUpperSky(ctx, this.width, this.height, heightMeters, this.elapsed, lowFx);
  }

  private drawClouds(
    ctx: CanvasRenderingContext2D,
    cameraTargetY: number,
    scale: number,
    anchorY: number
  ): void {
    const parallax = 0.35;
    for (const c of this.clouds) {
      const screenX = this.width / 2 + c.x * scale * 0.9;
      const screenY = anchorY + (c.y - cameraTargetY * parallax) * scale;
      if (screenY < -120 || screenY > this.height + 120) continue;

      ctx.save();
      ctx.translate(screenX, screenY);
      ctx.scale(c.scale * scale, c.scale * scale);
      ctx.fillStyle = `rgba(255, 255, 255, ${c.opacity})`;
      ctx.beginPath();
      ctx.arc(0, 0, 28, 0, Math.PI * 2);
      ctx.arc(28, 4, 22, 0, Math.PI * 2);
      ctx.arc(-26, 6, 20, 0, Math.PI * 2);
      ctx.arc(10, -14, 20, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawRivals(ctx: CanvasRenderingContext2D, cameraY: number, anchor: number, scale: number): void {
    const top = Math.min(120, this.height * 0.24);
    const bottom = Math.max(top + 50, this.height - 112);
    const rivals = [...this.rivals].sort((a, b) => b.height - a.height);
    let next = top;
    ctx.save();
    ctx.font = 'bold 12px system-ui';
    ctx.textBaseline = 'middle';
    rivals.forEach(({ height, name }, i) => {
      const target = anchor - (height * PIXELS_PER_METER + cameraY) * scale;
      const y = Math.min(bottom - (rivals.length - 1 - i) * 25, Math.max(next, target));
      next = y + 25;
      const arrow = target < top ? '↑' : target > bottom ? '↓' : '';
      const width = Math.min(119, this.width * 0.29);
      const label = Array.from(name).slice(0, this.width < 450 ? 3 : 5).join('');
      ctx.strokeStyle = '#ffdf85';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(8, y);
      ctx.lineTo(3, Math.min(bottom, Math.max(top, target)));
      ctx.stroke();
      ctx.fillStyle = '#101c37e6';
      roundRect(ctx, 7, y - 10, width, 21, 7);
      ctx.fill();
      ctx.fillStyle = '#fff0b9';
      ctx.fillText(`${arrow}${label} · ${height.toFixed(1)}m`, 13, y, width - 12);
    });
    ctx.restore();
  }

  private drawAltitudeRuler(
    ctx: CanvasRenderingContext2D,
    cameraTargetY: number,
    skipMeter?: number
  ): void {
    const minMeter = Math.max(5, Math.floor((-cameraTargetY - 520) / PIXELS_PER_METER / 5) * 5);
    const maxMeter = Math.ceil((-cameraTargetY + 620) / PIXELS_PER_METER / 5) * 5;

    ctx.save();
    ctx.font = '600 13px "Fredoka", "Noto Sans TC", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (let m = minMeter; m <= maxMeter; m += 5) {
      if (m <= 0 || m === skipMeter) continue;
      const y = -m * PIXELS_PER_METER;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 8]);
      ctx.beginPath();
      ctx.moveTo(-PLATFORM_HALF_WIDTH - 140, y);
      ctx.lineTo(PLATFORM_HALF_WIDTH + 140, y);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
      ctx.fillText(`${m}m`, -PLATFORM_HALF_WIDTH - 148, y);
    }
    ctx.restore();
  }

  private drawOcean(ctx: CanvasRenderingContext2D, halfWidth: number, bottom: number): void {
    const seaTop = SEA_Y;
    const grad = ctx.createLinearGradient(0, seaTop, 0, seaTop + 340);
    grad.addColorStop(0, '#0ea5e9');
    grad.addColorStop(0.28, '#0284c7');
    grad.addColorStop(1, '#0c4a6e');

    ctx.save();
    ctx.fillStyle = grad;
    ctx.beginPath();
    const step = Math.max(60, halfWidth / 20);
    ctx.moveTo(-halfWidth, bottom);
    for (let x = -halfWidth; x <= halfWidth; x += step) {
      const wave = Math.sin(x * 0.018 + this.elapsed * 2.1) * 6;
      ctx.lineTo(x, seaTop + wave);
    }
    ctx.lineTo(halfWidth, bottom);
    ctx.closePath();
    ctx.fill();

    // 浪花高光
    ctx.strokeStyle = 'rgba(224, 242, 254, 0.65)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    for (let x = -halfWidth; x <= halfWidth; x += step) {
      const wave = Math.sin(x * 0.018 + this.elapsed * 2.1) * 6;
      if (x === -halfWidth) ctx.moveTo(x, seaTop + wave);
      else ctx.lineTo(x, seaTop + wave);
    }
    ctx.stroke();
    ctx.restore();
  }

  private drawPlatform(
    ctx: CanvasRenderingContext2D,
    segments: readonly PlatformSegment[],
    showGuides: boolean,
    centerOfMassX: number | null
  ): void {
    let minLeft = Infinity;
    let maxRight = -Infinity;

    ctx.save();

    // 1. 先繪製每個區塊下方延伸至海中的石柱（雙島會有兩根獨立石柱）
    for (const seg of segments) {
      const left = seg.cx - seg.w / 2;
      const right = seg.cx + seg.w / 2;
      if (left < minLeft) minLeft = left;
      if (right > maxRight) maxRight = right;

      const pillarWidth = Math.max(32, seg.w - 28);
      const pillarLeft = seg.cx - pillarWidth / 2;
      const pillarTop = seg.topY + seg.h - 6;
      const pillarGrad = ctx.createLinearGradient(pillarLeft, 0, pillarLeft + pillarWidth, 0);
      pillarGrad.addColorStop(0, '#475569');
      pillarGrad.addColorStop(0.25, '#64748b');
      pillarGrad.addColorStop(0.75, '#475569');
      pillarGrad.addColorStop(1, '#334155');
      ctx.fillStyle = pillarGrad;
      ctx.fillRect(pillarLeft, pillarTop, pillarWidth, 340);
    }

    // 2. 繪製每個城堡主平台區塊、高亮頂緣、磚塊接縫與半格刻度
    for (const seg of segments) {
      const left = seg.cx - seg.w / 2;
      const top = seg.topY;
      const platGrad = ctx.createLinearGradient(0, top, 0, top + seg.h);
      platGrad.addColorStop(0, '#94a3b8');
      platGrad.addColorStop(0.2, '#64748b');
      platGrad.addColorStop(1, '#334155');
      ctx.fillStyle = platGrad;
      roundRect(ctx, left, top, seg.w, seg.h, 6);
      ctx.fill();

      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 3;
      ctx.stroke();

      // 頂部高亮石緣
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(left + 3, top + 2, seg.w - 6, 8);

      // 裝飾性磚塊接縫
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.35)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      const row1 = top + 28;
      const row2 = top + 52;
      if (row1 < top + seg.h - 8) {
        ctx.moveTo(left + 2, row1);
        ctx.lineTo(left + seg.w - 2, row1);
      }
      if (row2 < top + seg.h - 8) {
        ctx.moveTo(left + 2, row2);
        ctx.lineTo(left + seg.w - 2, row2);
      }
      for (let x = left + BLOCK_SIZE; x < left + seg.w - 2; x += BLOCK_SIZE) {
        ctx.moveTo(x, top + 10);
        ctx.lineTo(x, Math.min(row1, top + seg.h - 2));
        if (row2 < top + seg.h - 4) {
          ctx.moveTo(x, row2);
          ctx.lineTo(x, top + seg.h - 2);
        }
      }
      if (row2 < top + seg.h - 4) {
        for (let x = left + HALF_BLOCK; x < left + seg.w - 2; x += BLOCK_SIZE) {
          ctx.moveTo(x, row1);
          ctx.lineTo(x, row2);
        }
      }
      ctx.stroke();

      // 頂部半格刻度點（方便精準對齊）
      if (showGuides) {
        const startX = Math.ceil(left / HALF_BLOCK) * HALF_BLOCK;
        const endX = Math.floor((left + seg.w) / HALF_BLOCK) * HALF_BLOCK;
        for (let x = startX; x <= endX + 0.01; x += HALF_BLOCK) {
          const isWhole = Math.abs(Math.round(x / HALF_BLOCK) % 2) === 0;
          ctx.fillStyle = isWhole ? '#0f172a' : 'rgba(15, 23, 42, 0.4)';
          ctx.fillRect(x - (isWhole ? 1 : 0.75), top, isWhole ? 2 : 1.5, isWhole ? 7 : 4);
        }
      }
    }

    // 3. 整座塔的即時質心水平位置指標
    if (showGuides && centerOfMassX !== null && Number.isFinite(minLeft)) {
      const halfSpan = Math.max(BLOCK_SIZE, (maxRight - minLeft) / 2);
      const midX = (minLeft + maxRight) / 2;
      const clamped = Math.max(minLeft + 8, Math.min(maxRight - 8, centerOfMassX));
      const ratio = Math.abs(centerOfMassX - midX) / halfSpan;
      const danger = ratio > 0.72;
      const pulse = danger ? 0.65 + 0.35 * Math.sin(this.elapsed * 12) : 1;
      ctx.fillStyle = danger ? '#f43f5e' : ratio > 0.45 ? '#f59e0b' : '#22c55e';
      ctx.globalAlpha = pulse;
      ctx.beginPath();
      ctx.moveTo(clamped, 14);
      ctx.lineTo(clamped - (danger ? 8 : 6), danger ? 26 : 24);
      ctx.lineTo(clamped + (danger ? 8 : 6), danger ? 26 : 24);
      ctx.closePath();
      ctx.fill();

      if (danger) {
        ctx.font = '700 11px "Fredoka", "Noto Sans TC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#fda4af';
        const lean = centerOfMassX < midX ? '⚠️ 偏左' : '⚠️ 偏右';
        ctx.fillText(lean, clamped, 28);
      }
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  private drawHeightLines(ctx: CanvasRenderingContext2D, snapshot: TowerSnapshot): void {
    // 歷史個人最佳高度幽靈線（單人生存／無盡模式）
    if (
      this.personalBestMeters !== null &&
      this.personalBestMeters > 0.5 &&
      (snapshot.mode === 'survival' || snapshot.mode === 'endless')
    ) {
      const pbY = -this.personalBestMeters * PIXELS_PER_METER;
      const beaten = snapshot.bestHeightMeters > this.personalBestMeters;
      ctx.save();
      ctx.strokeStyle = beaten ? 'rgba(52, 211, 153, 0.72)' : 'rgba(167, 139, 250, 0.78)';
      ctx.lineWidth = 2;
      ctx.setLineDash([10, 6]);
      ctx.beginPath();
      ctx.moveTo(-PLATFORM_HALF_WIDTH - 108, pbY);
      ctx.lineTo(PLATFORM_HALF_WIDTH + 108, pbY);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.fillStyle = beaten ? '#6ee7b7' : '#ddd6fe';
      ctx.font = '700 12px "Fredoka", "Noto Sans TC", sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(
        beaten ? `✨ 已超越 PB ${this.personalBestMeters.toFixed(1)}m` : `👻 PB ${this.personalBestMeters.toFixed(1)}m`,
        -PLATFORM_HALF_WIDTH - 112,
        pbY + 4
      );
      ctx.restore();
    }

    // 本局最高紀錄虛線（金色）
    if (snapshot.bestHeightMeters > 0.3) {
      const bestY = -snapshot.bestHeightMeters * PIXELS_PER_METER;
      ctx.save();
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(-PLATFORM_HALF_WIDTH - 95, bestY);
      ctx.lineTo(PLATFORM_HALF_WIDTH + 95, bestY);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.fillStyle = '#fef08a';
      ctx.font = '700 12px "Fredoka", "Noto Sans TC", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`BEST ${snapshot.bestHeightMeters.toFixed(1)}m`, PLATFORM_HALF_WIDTH + 100, bestY + 4);
      ctx.restore();
    }

    // 目前穩定高度線（柔和白色）
    if (snapshot.heightMeters > 0.3 && Math.abs(snapshot.bestHeightMeters - snapshot.heightMeters) > 0.25) {
      const curY = snapshot.highestStableY;
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.moveTo(-PLATFORM_HALF_WIDTH - 65, curY);
      ctx.lineTo(PLATFORM_HALF_WIDTH + 65, curY);
      ctx.stroke();
      ctx.restore();
    }
  }

  /** 繪製競速模式的黑白棋盤終點線與達標倒數進度條 */
  private drawRaceFinishLine(ctx: CanvasRenderingContext2D, snapshot: TowerSnapshot): void {
    const goalY = -snapshot.raceTargetMeters * PIXELS_PER_METER;
    const left = -PLATFORM_HALF_WIDTH - 150;
    const right = PLATFORM_HALF_WIDTH + 150;
    const width = right - left;
    const bandH = 12;
    const cell = 12;
    const isHolding = snapshot.raceHoldSeconds > 0;
    const ratio = clamp01(snapshot.raceHoldSeconds / Math.max(0.1, snapshot.raceHoldRequired));

    ctx.save();

    // 達標時發出金色脈衝光帶
    if (isHolding) {
      const pulse = 0.28 + 0.18 * Math.sin(this.elapsed * 10);
      ctx.fillStyle = `rgba(250, 204, 21, ${pulse})`;
      ctx.fillRect(left, goalY - 18, width, 36);
    }

    // 黑白棋盤終點帶
    ctx.globalAlpha = isHolding ? 0.98 : 0.78;
    const cols = Math.ceil(width / cell);
    for (let i = 0; i < cols; i++) {
      const x = left + i * cell;
      ctx.fillStyle = i % 2 === 0 ? '#ffffff' : '#0f172a';
      ctx.fillRect(x, goalY - bandH / 2, cell, bandH / 2);
      ctx.fillStyle = i % 2 === 0 ? '#0f172a' : '#ffffff';
      ctx.fillRect(x, goalY, cell, bandH / 2);
    }
    ctx.globalAlpha = 1;

    // 上下金色邊線
    ctx.strokeStyle = isHolding ? '#facc15' : 'rgba(250, 204, 21, 0.8)';
    ctx.lineWidth = isHolding ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(left, goalY - bandH / 2);
    ctx.lineTo(right, goalY - bandH / 2);
    ctx.moveTo(left, goalY + bandH / 2);
    ctx.lineTo(right, goalY + bandH / 2);
    ctx.stroke();

    // 左側 GOAL 標籤
    ctx.fillStyle = '#fef08a';
    ctx.font = '700 14px "Fredoka", "Noto Sans TC", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`🏁 ${snapshot.raceTargetMeters}m`, left - 8, goalY);

    // 達標時在終點線正上方顯示倒數進度條
    if (isHolding) {
      const barW = 190;
      const barH = 12;
      const barX = -barW / 2;
      const barY = goalY - 34;

      ctx.fillStyle = 'rgba(15, 23, 42, 0.8)';
      roundRect(ctx, barX, barY, barW, barH, 6);
      ctx.fill();

      ctx.fillStyle = '#4ade80';
      roundRect(ctx, barX + 2, barY + 2, (barW - 4) * ratio, barH - 4, 4);
      ctx.fill();

      const leftSec = Math.max(0, snapshot.raceHoldRequired - snapshot.raceHoldSeconds).toFixed(1);
      ctx.fillStyle = '#fef9c3';
      ctx.font = '700 13px "Fredoka", "Noto Sans TC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`穩住塔頂 · 剩餘 ${leftSec}s`, 0, barY - 4);
    }

    ctx.restore();
  }

  /** 繪製益智模式的下降紅色雷射死亡線 */
  private drawPuzzleLaserLine(
    ctx: CanvasRenderingContext2D,
    snapshot: TowerSnapshot,
    isCompact: boolean,
    tallying: boolean
  ): void {
    const laserY = -snapshot.puzzleLaserMeters * PIXELS_PER_METER;
    const left = -PLATFORM_HALF_WIDTH - 150;
    const right = PLATFORM_HALF_WIDTH + 150;
    const width = right - left;
    const clearance = snapshot.puzzleLaserMeters - snapshot.heightMeters;
    const isDanger = clearance <= 2.2;
    const pulseSpeed = isDanger ? 14 : 4;
    const pulse = tallying ? 0.6 : 0.72 + 0.28 * Math.sin(this.elapsed * pulseSpeed);

    ctx.save();

    // 雷射線上方淡淡的紅色危險區域遮罩（表示禁止疊入）
    if (!isCompact) {
      const dangerGrad = ctx.createLinearGradient(0, laserY - 120, 0, laserY);
      dangerGrad.addColorStop(0, 'rgba(244, 63, 94, 0)');
      dangerGrad.addColorStop(1, `rgba(244, 63, 94, ${isDanger ? 0.28 * pulse : 0.14})`);
      ctx.fillStyle = dangerGrad;
      ctx.fillRect(left, laserY - 120, width, 120);
    }

    // 外層發光紅帶
    ctx.strokeStyle = `rgba(244, 63, 94, ${0.55 * pulse})`;
    ctx.lineWidth = isCompact ? 8 : isDanger ? 14 : 10;
    ctx.beginPath();
    ctx.moveTo(left, laserY);
    ctx.lineTo(right, laserY);
    ctx.stroke();

    // 中層亮紅線
    ctx.strokeStyle = '#fb7185';
    ctx.lineWidth = isCompact ? 4 : 5;
    ctx.beginPath();
    ctx.moveTo(left, laserY);
    ctx.lineTo(right, laserY);
    ctx.stroke();

    // 核心亮白光束
    ctx.strokeStyle = `rgba(255, 241, 242, ${0.95 * pulse})`;
    ctx.lineWidth = isCompact ? 1.8 : 2;
    ctx.beginPath();
    ctx.moveTo(left, laserY);
    ctx.lineTo(right, laserY);
    ctx.stroke();

    if (!isCompact) {
      // 兩側雷射發射器三角形
      ctx.fillStyle = '#e11d48';
      ctx.beginPath();
      ctx.moveTo(left - 14, laserY - 10);
      ctx.lineTo(left + 4, laserY);
      ctx.lineTo(left - 14, laserY + 10);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(right + 14, laserY - 10);
      ctx.lineTo(right - 4, laserY);
      ctx.lineTo(right + 14, laserY + 10);
      ctx.closePath();
      ctx.fill();

    }
    if (!isCompact && !tallying) {
      // 左側即時高度標籤
      ctx.fillStyle = isDanger ? '#fecdd3' : '#fda4af';
      ctx.font = '700 14px "Fredoka", "Noto Sans TC", sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(`⚠️ ${snapshot.puzzleLaserMeters.toFixed(1)}m ↓`, left - 20, laserY);
    }

    ctx.restore();
  }

  private drawFootprint(
    ctx: CanvasRenderingContext2D, active: NonNullable<TowerSnapshot['active']>,
    x: number, y: number, tuck: boolean, danger = false
  ): void {
    const unit = BLOCK_SIZE * (active.scale ?? 1);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(active.rotationSteps * Math.PI / 2);
    ctx.setLineDash([]);
    ctx.fillStyle = danger ? '#e11d4866' : tuck ? '#ffcd4045' : '#25579228';
    for (const cell of PIECE_CELLS[active.kind]) {
      const px = (cell.x - 0.5) * unit + 2;
      const py = (cell.y - 0.5) * unit + 2;
      ctx.fillRect(px, py, unit - 4, unit - 4);
      ctx.strokeStyle = '#0e28476b';
      ctx.lineWidth = tuck ? 4 : 3;
      ctx.strokeRect(px, py, unit - 4, unit - 4);
      ctx.strokeStyle = danger ? '#ff476b' : tuck ? '#ffe380' : '#ddfaffda';
      ctx.lineWidth = tuck ? 2.5 : 1.5;
      ctx.strokeRect(px, py, unit - 4, unit - 4);
    }
    ctx.restore();
  }

  private drawTuckHints(ctx: CanvasRenderingContext2D, active: NonNullable<TowerSnapshot['active']>): void {
    const bounds = getPieceLocalBounds(active.kind, active.rotationSteps * Math.PI / 2, active.scale);
    for (const target of active.tuckTargets ?? []) {
      this.drawFootprint(ctx, active, target.x, target.y, true);
      const right = target.x > active.x;
      ctx.save();
      ctx.translate(active.x + (right ? bounds.maxX : bounds.minX), active.y + bounds.minY - 21);
      ctx.fillStyle = '#14213dec';
      ctx.beginPath();
      ctx.arc(0, 0, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffdb64';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(0, 0, 16, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (active.tuckRemaining ?? 0));
      ctx.stroke();
      ctx.scale(right ? 1 : -1, 1);
      ctx.lineCap = ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-7, 0); ctx.lineTo(7, 0);
      ctx.moveTo(1, -6); ctx.lineTo(7, 0); ctx.lineTo(1, 6);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawActiveGuides(
    ctx: CanvasRenderingContext2D,
    active: NonNullable<TowerSnapshot['active']>,
    ghostAlpha = 1,
    laserY?: number
  ): void {
    const exactAngle = active.rotationSteps * (Math.PI / 2);
    const bounds = getPieceLocalBounds(active.kind, exactAngle, active.scale ?? 1);
    // 光柱跟著實際插值位置 active.x 滑順移動，避免視覺上與方塊分離
    const leftX = active.x + bounds.minX;
    const rightX = active.x + bounds.maxX;
    const startY = active.y + bounds.minY;
    const endY = active.projectedLandingY !== null ? active.projectedLandingY : Math.max(active.y + 420, 40);

    ctx.save();
    ctx.globalAlpha = Math.max(0.15, ghostAlpha);

    const gap = laserY === undefined || active.projectedLandingY === null
      ? null : endY - bounds.maxY + bounds.minY - laserY;
    const danger = gap !== null && gap < -1e-6;
    if (!active.canTuck && active.projectedLandingY !== null && endY - bounds.maxY > active.y + 5) {
      this.drawFootprint(ctx, active, active.x, endY - bounds.maxY, false, danger);
    }

    // 只有確認旁邊有窄縫、正在等待塞入指令時，落點輔助線才轉為暖黃。
    const beamGrad = ctx.createLinearGradient(0, startY, 0, endY);
    beamGrad.addColorStop(0, active.canTuck ? 'rgba(254, 240, 138, 0.28)' : 'rgba(255, 255, 255, 0.14)');
    beamGrad.addColorStop(1, active.canTuck ? 'rgba(254, 240, 138, 0.08)' : 'rgba(255, 255, 255, 0.03)');
    ctx.fillStyle = beamGrad;
    ctx.fillRect(leftX, startY, rightX - leftX, Math.max(0, endY - startY));

    // 左右兩條對齊虛線
    ctx.strokeStyle = danger && !active.canTuck ? '#ff5876' : active.canTuck ? 'rgba(250, 204, 21, 0.85)' : 'rgba(255, 255, 255, 0.6)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(leftX, startY);
    ctx.lineTo(leftX, endY);
    ctx.moveTo(rightX, startY);
    ctx.lineTo(rightX, endY);
    ctx.stroke();

    ctx.restore();
  }

  private drawTetromino(
    ctx: CanvasRenderingContext2D,
    kind: PieceKind,
    x: number,
    y: number,
    angle: number,
    alpha: number,
    isMoving: boolean,
    isActive = false,
    lowFx = false,
    modifier: PieceModifier | null = null,
    scale = 1,
    rotationLocked = false,
    dizzy = false,
    vineWrapped = false,
    paletteOverride?: typeof CROWN_STONE
  ): void {
    // 藤蔓保留原方塊石磚配色再纏繞常春藤貼圖，其餘詞綴使用專屬配色
    const palette =
      paletteOverride ?? (modifier && modifier !== 'vine' ? MODIFIER_PALETTES[modifier] : skinPalette(kind, this.frameSkin));
    const cells = PIECE_CELLS[kind];
    const cellSize = BLOCK_SIZE * scale;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.globalAlpha = alpha;

    // 輕微投影增加立體層次（省效能模式關閉 shadowBlur 大幅降低 GPU 負擔）
    if (!lowFx) {
      if (vineWrapped) {
        ctx.shadowColor = 'rgba(74, 222, 128, 0.5)';
      } else if (modifier === 'ice') {
        ctx.shadowColor = 'rgba(125, 211, 252, 0.55)';
      } else if (modifier === 'bouncy') {
        ctx.shadowColor = 'rgba(244, 114, 182, 0.6)';
      } else if (scale > 1.5 || dizzy) {
        ctx.shadowColor = 'rgba(192, 132, 252, 0.55)';
      } else {
        ctx.shadowColor = isActive ? 'rgba(255, 255, 255, 0.35)' : 'rgba(15, 23, 42, 0.25)';
      }
      ctx.shadowBlur = isActive ? 14 : 6;
      ctx.shadowOffsetY = isActive ? 0 : 3;
    }

    cells.forEach((cell, idx) => {
      const cx = cell.x * cellSize;
      const cy = cell.y * cellSize;
      drawStyledCell(ctx, cx, cy, cellSize, palette, isMoving,
        paletteOverride || modifier || kind === 'cap' ? 'classic' : this.frameSkin);

      // 特殊詞綴細節點綴
      if (paletteOverride) {
        const radius = cellSize * 0.27;
        ctx.fillStyle = 'rgba(236, 254, 255, 0.64)';
        ctx.beginPath();
        ctx.moveTo(cx - radius, cy);
        ctx.lineTo(cx, cy - radius);
        ctx.lineTo(cx + radius, cy);
        ctx.lineTo(cx, cy + radius);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(14, 116, 144, 0.61)';
        ctx.beginPath();
        ctx.moveTo(cx + radius, cy);
        ctx.lineTo(cx, cy + radius);
        ctx.lineTo(cx, cy);
        ctx.closePath();
        ctx.fill();
      } else if (modifier === 'ice') {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
        ctx.lineWidth = Math.max(1.5, cellSize * 0.05);
        ctx.beginPath();
        ctx.moveTo(cx - cellSize * 0.26, cy + cellSize * 0.22);
        ctx.lineTo(cx + cellSize * 0.18, cy - cellSize * 0.26);
        ctx.stroke();
        ctx.restore();
      } else if (modifier === 'bouncy') {
        ctx.save();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.68)';
        ctx.beginPath();
        ctx.ellipse(
          cx - cellSize * 0.17,
          cy - cellSize * 0.19,
          cellSize * 0.14,
          cellSize * 0.09,
          -0.6,
          0,
          Math.PI * 2
        );
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cx - cellSize * 0.02, cy - cellSize * 0.27, cellSize * 0.045, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (modifier === 'rock') {
        ctx.save();
        // 粗獷石紋裂痕
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
        ctx.lineWidth = Math.max(1.4, cellSize * 0.048);
        ctx.lineCap = 'round';
        ctx.beginPath();
        if (idx % 2 === 0) {
          ctx.moveTo(cx - cellSize * 0.22, cy - cellSize * 0.14);
          ctx.lineTo(cx - cellSize * 0.04, cy + cellSize * 0.02);
          ctx.lineTo(cx + cellSize * 0.18, cy - cellSize * 0.08);
          ctx.moveTo(cx - cellSize * 0.04, cy + cellSize * 0.02);
          ctx.lineTo(cx + cellSize * 0.04, cy + cellSize * 0.2);
        } else {
          ctx.moveTo(cx + cellSize * 0.2, cy - cellSize * 0.18);
          ctx.lineTo(cx + cellSize * 0.02, cy + cellSize * 0.04);
          ctx.lineTo(cx - cellSize * 0.2, cy + cellSize * 0.14);
        }
        ctx.stroke();

        // 四角金屬鉚釘
        ctx.fillStyle = '#cbd5e1';
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1;
        const r = Math.max(1.8, cellSize * 0.055);
        const off = cellSize * 0.3;
        const corners = [
          [-off, -off],
          [off, -off],
          [-off, off],
          [off, off],
        ];
        for (const [rx, ry] of corners) {
          ctx.beginPath();
          ctx.arc(cx + rx, cy + ry, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }

        // 微發光琥珀金鎮塔符文點綴
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.72)';
        ctx.lineWidth = Math.max(1.2, cellSize * 0.04);
        ctx.beginPath();
        ctx.moveTo(cx, cy - cellSize * 0.11);
        ctx.lineTo(cx + cellSize * 0.09, cy);
        ctx.lineTo(cx, cy + cellSize * 0.11);
        ctx.lineTo(cx - cellSize * 0.09, cy);
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }

      // 常春藤纏繞貼圖（枝條、青苔與小葉片）
      if (vineWrapped) {
        drawVineOverlayOnCell(ctx, cx, cy, cellSize, idx);
      }
    });

    // 巨型化暗紫描邊警示
    if (scale > 1.5 && isActive) {
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = 'rgba(192, 132, 252, 0.75)';
      ctx.lineWidth = 3;
      for (const cell of cells) {
        roundRect(
          ctx,
          cell.x * cellSize - cellSize / 2 + 2,
          cell.y * cellSize - cellSize / 2 + 2,
          cellSize - 4,
          cellSize - 4,
          6
        );
        ctx.stroke();
      }
    }

    ctx.restore();

    // 鎖定旋轉 / 隨機亂轉 / 彈力氣球 / 岩石狀態小徽章（不跟著方塊旋轉，保持正向易讀）
    if (isActive && (rotationLocked || dizzy || modifier === 'bouncy' || modifier === 'rock')) {
      ctx.save();
      ctx.globalAlpha = Math.max(0.55, alpha);
      ctx.font = `700 ${Math.round(16 * Math.min(1.4, scale))}px "Fredoka", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const parts: string[] = [];
      if (rotationLocked) parts.push('🔒');
      if (dizzy) parts.push('🌀');
      if (modifier === 'bouncy') parts.push('🫧');
      if (modifier === 'rock') parts.push('🪨');
      ctx.fillText(parts.join(''), x, y);
      ctx.restore();
    }
  }

  /** 繪製白魔法「浮島」精緻倒錐形懸浮小島（頂面平整對齊物理碰撞盒） */
  private drawFloatingIslands(
    ctx: CanvasRenderingContext2D,
    islands: FloatingIslandSnapshot[],
    lowFx: boolean
  ): void {
    for (const isl of islands) {
      const left = isl.cx - isl.w / 2;
      const right = isl.cx + isl.w / 2;
      const top = isl.topY;
      const coneDepth = Math.round(isl.h * 1.45);
      const bob = Math.sin(this.elapsed * 2.6 + isl.id) * 2.8;
      ctx.save();

      // 底部魔法漂浮微光
      if (!lowFx) {
        const glow = ctx.createRadialGradient(
          isl.cx,
          top + coneDepth * 0.72,
          4,
          isl.cx,
          top + coneDepth * 0.75,
          isl.w * 0.62
        );
        glow.addColorStop(0, 'rgba(110, 231, 183, 0.58)');
        glow.addColorStop(0.55, 'rgba(56, 189, 248, 0.22)');
        glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.fillStyle = glow;
        ctx.fillRect(left - 24, top + isl.h * 0.3, isl.w + 48, coneDepth + 24);
      }

      // 倒錐形懸浮岩體主體
      const rockGrad = ctx.createLinearGradient(0, top, 0, top + coneDepth);
      rockGrad.addColorStop(0, '#78716c');
      rockGrad.addColorStop(0.55, '#57534e');
      rockGrad.addColorStop(1, '#292524');
      ctx.fillStyle = rockGrad;
      ctx.beginPath();
      ctx.moveTo(left + 2, top + 6);
      ctx.lineTo(right - 2, top + 6);
      ctx.lineTo(right - 8, top + coneDepth * 0.45);
      ctx.lineTo(isl.cx + isl.w * 0.2, top + coneDepth * 0.76);
      ctx.lineTo(isl.cx + 2, top + coneDepth);
      ctx.lineTo(isl.cx - isl.w * 0.18, top + coneDepth * 0.8);
      ctx.lineTo(left + 10, top + coneDepth * 0.48);
      ctx.closePath();
      ctx.fill();

      // 左側受光切面
      ctx.fillStyle = 'rgba(214, 211, 209, 0.22)';
      ctx.beginPath();
      ctx.moveTo(left + 3, top + 8);
      ctx.lineTo(isl.cx - 2, top + 8);
      ctx.lineTo(isl.cx - isl.w * 0.1, top + coneDepth * 0.62);
      ctx.lineTo(left + 11, top + coneDepth * 0.46);
      ctx.closePath();
      ctx.fill();

      // 右側暗面陰影
      ctx.fillStyle = 'rgba(12, 10, 9, 0.32)';
      ctx.beginPath();
      ctx.moveTo(isl.cx + 4, top + 8);
      ctx.lineTo(right - 3, top + 8);
      ctx.lineTo(right - 9, top + coneDepth * 0.45);
      ctx.lineTo(isl.cx + 2, top + coneDepth - 2);
      ctx.closePath();
      ctx.fill();

      // 岩體外框線
      ctx.strokeStyle = '#1c1917';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(left + 2, top + 6);
      ctx.lineTo(right - 2, top + 6);
      ctx.lineTo(right - 8, top + coneDepth * 0.45);
      ctx.lineTo(isl.cx + isl.w * 0.2, top + coneDepth * 0.76);
      ctx.lineTo(isl.cx + 2, top + coneDepth);
      ctx.lineTo(isl.cx - isl.w * 0.18, top + coneDepth * 0.8);
      ctx.lineTo(left + 10, top + coneDepth * 0.48);
      ctx.closePath();
      ctx.stroke();

      // 頂部平整草皮（精準貼齊物理頂面 topY，下緣呈可愛波浪垂邊）
      const grassGrad = ctx.createLinearGradient(0, top, 0, top + 12);
      grassGrad.addColorStop(0, '#86efac');
      grassGrad.addColorStop(0.45, '#4ade80');
      grassGrad.addColorStop(1, '#16a34a');
      ctx.fillStyle = grassGrad;
      ctx.beginPath();
      ctx.moveTo(left + 3, top);
      ctx.lineTo(right - 3, top);
      ctx.quadraticCurveTo(right + 1, top, right + 1, top + 5);
      ctx.quadraticCurveTo(right - 6, top + 13, isl.cx + isl.w * 0.22, top + 9);
      ctx.quadraticCurveTo(isl.cx + isl.w * 0.06, top + 14, isl.cx - isl.w * 0.08, top + 9);
      ctx.quadraticCurveTo(isl.cx - isl.w * 0.28, top + 14, left - 1, top + 6);
      ctx.quadraticCurveTo(left - 1, top, left + 3, top);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#14532d';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // 底下兩顆上下緩緩漂浮的魔法小碎石
      const rocks = [
        { rx: isl.cx - isl.w * 0.26, ry: top + coneDepth + 2 + bob, r: 4 },
        { rx: isl.cx + isl.w * 0.24, ry: top + coneDepth + 6 - bob * 0.8, r: 3 },
      ];
      for (const rk of rocks) {
        ctx.fillStyle = '#57534e';
        ctx.strokeStyle = '#1c1917';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.arc(rk.rx, rk.ry, rk.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  /** 繪製高度能量線（下一條未觸發者發光提示，已觸發者淡化） */
  private drawMagicHeightLines(ctx: CanvasRenderingContext2D, snapshot: TowerSnapshot): void {
    const { nextLineMeters, triggeredLines } = snapshot.magic;
    const halfW = PLATFORM_HALF_WIDTH + BLOCK_SIZE * 4.2;

    // 已觸發的能量線（微淡虛線）
    ctx.save();
    ctx.setLineDash([4, 8]);
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = 'rgba(253, 224, 71, 0.16)';
    for (const m of triggeredLines) {
      const y = -m * PIXELS_PER_METER;
      ctx.beginPath();
      ctx.moveTo(-halfW, y);
      ctx.lineTo(halfW, y);
      ctx.stroke();
    }
    ctx.restore();

    // 下一條待觸發的能量線
    if (nextLineMeters === null) return;
    const y = -nextLineMeters * PIXELS_PER_METER;
    const pulse = 0.55 + 0.35 * Math.sin(this.elapsed * 3.8);

    ctx.save();
    const grad = ctx.createLinearGradient(-halfW, y, halfW, y);
    grad.addColorStop(0, `rgba(250, 204, 21, ${0.15 * pulse})`);
    grad.addColorStop(0.5, `rgba(253, 224, 71, ${0.95 * pulse})`);
    grad.addColorStop(1, `rgba(192, 132, 252, ${0.45 * pulse})`);
    ctx.strokeStyle = grad;
    ctx.lineWidth = 2.4;
    ctx.setLineDash([10, 6]);
    ctx.beginPath();
    ctx.moveTo(-halfW, y);
    ctx.lineTo(halfW, y);
    ctx.stroke();

    // 右側標籤
    ctx.setLineDash([]);
    ctx.font = '700 12px "Fredoka", "Noto Sans TC", sans-serif';
    ctx.fillStyle = `rgba(254, 240, 138, ${0.95 * pulse})`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`🪄 ${nextLineMeters}m 充能`, halfW - 4, y - 4);
    ctx.restore();
  }

  /** 繪製白魔法「藤蔓」雙股交錯攀附連線與多片葉子 */
  private drawVineLinks(
    ctx: CanvasRenderingContext2D,
    vines: VineLinkSnapshot[],
    isCompact: boolean
  ): void {
    ctx.save();
    ctx.lineCap = 'round';
    for (const v of vines) {
      const dx = v.x2 - v.x1;
      const dy = v.y2 - v.y1;
      const len = Math.max(1, Math.hypot(dx, dy));
      const nx = -dy / len;
      const ny = dx / len;
      const baseAngle = Math.atan2(dy, dx);
      const amp = Math.min(8, len * 0.14);

      const cp1x = v.x1 + dx * 0.33 + nx * amp;
      const cp1y = v.y1 + dy * 0.33 + ny * amp;
      const cp2x = v.x1 + dx * 0.67 - nx * amp;
      const cp2y = v.y1 + dy * 0.67 - ny * amp;

      // 主藤蔓（深綠描邊＋翠綠亮心）
      ctx.strokeStyle = '#14532d';
      ctx.lineWidth = isCompact ? 3.2 : 5.2;
      ctx.beginPath();
      ctx.moveTo(v.x1, v.y1);
      ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, v.x2, v.y2);
      ctx.stroke();

      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = isCompact ? 1.6 : 2.6;
      ctx.beginPath();
      ctx.moveTo(v.x1, v.y1);
      ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, v.x2, v.y2);
      ctx.stroke();

      if (!isCompact) {
        // 交錯細藤蔓
        ctx.strokeStyle = '#15803d';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(v.x1, v.y1);
        ctx.bezierCurveTo(
          v.x1 + dx * 0.33 - nx * amp * 0.75,
          v.y1 + dy * 0.33 - ny * amp * 0.75,
          v.x1 + dx * 0.67 + nx * amp * 0.75,
          v.y1 + dy * 0.67 + ny * amp * 0.75,
          v.x2,
          v.y2
        );
        ctx.stroke();

        // 沿途點綴葉片
        const leafStops = [0.28, 0.52, 0.76];
        leafStops.forEach((s, i) => {
          const side = i % 2 === 0 ? 1 : -1;
          const lx = v.x1 + dx * s + nx * side * (amp * 0.5 + 3.5);
          const ly = v.y1 + dy * s + ny * side * (amp * 0.5 + 3.5);
          ctx.fillStyle = i === 1 ? '#86efac' : '#4ade80';
          ctx.strokeStyle = '#14532d';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.ellipse(lx, ly, 4.8, 2.5, baseAngle + side * 0.75, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        });
      }
    }
    ctx.restore();
  }

  /** 世界空間：繪製閃電雷擊的預警光柱與劈下瞬間的鋸齒閃電 */
  private drawLightningWorld(
    ctx: CanvasRenderingContext2D,
    snapshot: TowerSnapshot,
    cameraTargetY: number
  ): void {
    const h = snapshot.hazard;
    const x = h.strikeX;
    const topY = cameraTargetY - BLOCK_SIZE * 14;
    const botY = 40;

    ctx.save();
    if (h.phase === 'warning') {
      const blink = 0.45 + 0.55 * Math.abs(Math.sin(this.elapsed * (6 + h.progress * 14)));
      const colW = BLOCK_SIZE * 1.5;
      const grad = ctx.createLinearGradient(0, topY, 0, botY);
      grad.addColorStop(0, `rgba(250, 204, 21, ${0.08 * blink})`);
      grad.addColorStop(0.5, `rgba(250, 204, 21, ${0.26 * blink})`);
      grad.addColorStop(1, `rgba(244, 63, 94, ${0.22 * blink})`);
      ctx.fillStyle = grad;
      ctx.fillRect(x - colW / 2, topY, colW, botY - topY);

      ctx.strokeStyle = `rgba(254, 240, 138, ${0.85 * blink})`;
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(x, topY);
      ctx.lineTo(x, botY);
      ctx.stroke();

      // 頂部閃電警告圖示（跟隨平滑塔頂 Y）
      ctx.setLineDash([]);
      ctx.font = '700 26px "Fredoka", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = `rgba(254, 240, 138, ${0.95 * blink})`;
      ctx.fillText('⚡', x, this.visualTopY - BLOCK_SIZE * 5.2);
    } else if (h.phase === 'active') {
      const alpha = Math.max(0, 1 - h.progress * 1.6);
      if (alpha > 0.02) {
        // 鋸齒閃電折線
        ctx.strokeStyle = `rgba(250, 204, 21, ${alpha * 0.7})`;
        ctx.lineWidth = 14;
        ctx.lineJoin = 'round';
        ctx.beginPath();
        const segs = 12;
        for (let i = 0; i <= segs; i++) {
          const py = topY + ((botY - topY) * i) / segs;
          const jitter = i === 0 || i === segs ? 0 : Math.sin(i * 19.7 + h.strikeX) * 24;
          if (i === 0) ctx.moveTo(x + jitter, py);
          else ctx.lineTo(x + jitter, py);
        }
        ctx.stroke();

        ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
        ctx.lineWidth = 5;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** 世界空間：90% 不透明的柔和羽化雲霧，只露出塔頂最上面 1 層，其餘向下自然淹沒 */
  private drawFogWorld(
    ctx: CanvasRenderingContext2D,
    snapshot: TowerSnapshot,
    lowFx: boolean
  ): void {
    const h = snapshot.hazard;
    const fadeIn = Math.min(1, h.progress / 0.12);
    const fadeOut = Math.min(1, (1 - h.progress) / 0.14);
    const visibility = Math.min(fadeIn, fadeOut);
    if (visibility <= 0.02) return;

    // 90% 不透明度（保留 10% 若隱若現的輪廓，避免死白貼圖感）
    const maxOpacity = 0.9 * visibility;
    // 只露出最上面 1 層（使用平滑塔頂 visualTopY，往下約 1.4 格柔和過渡到 90% 濃霧）
    const fadeStartY = this.visualTopY + BLOCK_SIZE * 0.7;
    const solidStartY = this.visualTopY + BLOCK_SIZE * 2.1;
    const botY = Math.max(snapshot.cameraTargetY + BLOCK_SIZE * 18, 620);
    const leftX = -PLATFORM_HALF_WIDTH - BLOCK_SIZE * 18;
    const rightX = PLATFORM_HALF_WIDTH + BLOCK_SIZE * 18;
    const totalH = Math.max(1, botY - fadeStartY);
    const solidStop = Math.min(0.6, (solidStartY - fadeStartY) / totalH);

    ctx.save();

    // 1. 寬廣的柔和垂直漸層霧幕（無硬邊矩形）
    const gradY = ctx.createLinearGradient(0, fadeStartY, 0, botY);
    gradY.addColorStop(0, 'rgba(226, 232, 240, 0)');
    gradY.addColorStop(solidStop * 0.5, `rgba(226, 232, 240, ${maxOpacity * 0.45})`);
    gradY.addColorStop(solidStop, `rgba(218, 226, 236, ${maxOpacity})`);
    gradY.addColorStop(1, `rgba(195, 206, 220, ${Math.min(0.95, maxOpacity + 0.04)})`);
    ctx.fillStyle = gradY;
    ctx.fillRect(leftX, fadeStartY, rightX - leftX, totalH);

    // 2. 霧頂多層放射狀羽化雲團（交錯緩慢漂移，完全消除生硬邊界）
    if (!lowFx) {
      const span = PLATFORM_WIDTH + BLOCK_SIZE * 14;
      const puffCount = 9;
      for (let i = 0; i < puffCount; i++) {
        const dir = i % 2 === 0 ? 1 : -1;
        const speed = 12 + (i % 3) * 6;
        const raw = ((i * 137 + this.elapsed * speed * dir) % span + span) % span;
        const cx = raw - span / 2;
        const cy = fadeStartY + BLOCK_SIZE * (0.9 + (i % 3) * 0.45) + Math.sin(this.elapsed * 0.6 + i * 1.8) * 10;
        const r = 95 + (i % 4) * 28;
        const puffAlpha = visibility * (0.42 + (i % 2) * 0.14);

        const rg = ctx.createRadialGradient(cx, cy, r * 0.12, cx, cy, r);
        rg.addColorStop(0, `rgba(241, 245, 249, ${puffAlpha})`);
        rg.addColorStop(0.55, `rgba(226, 232, 240, ${puffAlpha * 0.55})`);
        rg.addColorStop(1, 'rgba(226, 232, 240, 0)');
        ctx.fillStyle = rg;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }

  /** 螢幕空間：陣風流線與閃電白閃 */
  private drawHazardScreenEffects(
    ctx: CanvasRenderingContext2D,
    snapshot: TowerSnapshot,
    lowFx: boolean
  ): void {
    const h = snapshot.hazard;

    // 閃電瞬間白閃
    if (!lowFx && h.flashAlpha > 0.01) {
      ctx.fillStyle = `rgba(255, 253, 232, ${h.flashAlpha * 0.65})`;
      ctx.fillRect(0, 0, this.width, this.height);
    }

    // 陣風飛舞流線
    if (h.kind === 'wind' && h.phase !== 'none') {
      const isWarning = h.phase === 'warning';
      const env = isWarning
        ? h.progress * 0.45
        : Math.sin(h.progress * Math.PI) * 0.85;
      const lineCount = lowFx ? 7 : 14;
      const dir = h.direction;

      ctx.save();
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.42 * env})`;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';

      for (let i = 0; i < lineCount; i++) {
        const speed = (isWarning ? 320 : 680) + (i % 4) * 140;
        const len = 70 + (i % 3) * 45;
        const rawX = (this.elapsed * speed * dir + i * 211) % (this.width + len * 2);
        const x = rawX < -len ? rawX + this.width + len * 2 : rawX;
        const y = ((i * 97 + 40) % (this.height * 0.82)) + 30;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - dir * len, y + 6);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawParticles(ctx: CanvasRenderingContext2D): void {
    ctx.save();
    for (const p of this.particles) {
      const t = 1 - p.life / p.maxLife;
      ctx.globalAlpha = t;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * (0.5 + 0.5 * t), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawFloatingTexts(ctx: CanvasRenderingContext2D): void {
    if (this.floatingTexts.length === 0) return;
    ctx.save();
    ctx.font = '900 16px "Fredoka", "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 4;
    for (const f of this.floatingTexts) {
      const progress = f.life / f.maxLife;
      const alpha = progress < 0.2 ? progress / 0.2 : 1 - (progress - 0.2) / 0.8;
      const pop = progress < 0.15 ? 0.85 + (progress / 0.15) * 0.25 : 1.05 - progress * 0.05;
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.scale(pop, pop);
      ctx.globalAlpha = clamp01(alpha);
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.strokeText(f.text, 0, 0);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, 0, 0);
      ctx.restore();
    }
    ctx.restore();
  }
}

/** 繪製單一帶有斜角高光與細微磚紋的繪本石磚 */
function drawStyledCell(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  palette: (typeof PIECE_PALETTES)[PieceKind],
  isMoving: boolean,
  skin: Skin = 'classic'
): void {
  const half = size / 2;
  const x = cx - half;
  const y = cy - half;
  const pad = 0.8;
  const inner = size - pad * 2;
  const bevel = Math.max(3.5, size * 0.14);

  ctx.save();

  // 底色方塊（保留外層陰影）
  ctx.fillStyle = palette.base;
  roundRect(ctx, x + pad, y + pad, inner, inner, 4);
  ctx.fill();

  // 上側與左側亮面斜角（關閉陰影以免內部髒汙）
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = palette.light;
  ctx.beginPath();
  ctx.moveTo(x + pad + 2, y + pad + 2);
  ctx.lineTo(x + size - pad - 2, y + pad + 2);
  ctx.lineTo(x + size - pad - bevel, y + pad + bevel);
  ctx.lineTo(x + pad + bevel, y + pad + bevel);
  ctx.lineTo(x + pad + bevel, y + size - pad - bevel);
  ctx.lineTo(x + pad + 2, y + size - pad - 2);
  ctx.closePath();
  ctx.fill();

  // 下側與右側暗面斜角
  ctx.fillStyle = palette.dark;
  ctx.beginPath();
  ctx.moveTo(x + size - pad - 2, y + pad + 2);
  ctx.lineTo(x + size - pad - 2, y + size - pad - 2);
  ctx.lineTo(x + pad + 2, y + size - pad - 2);
  ctx.lineTo(x + pad + bevel, y + size - pad - bevel);
  ctx.lineTo(x + size - pad - bevel, y + size - pad - bevel);
  ctx.lineTo(x + size - pad - bevel, y + pad + bevel);
  ctx.closePath();
  ctx.fill();

  // 中央微微高光點綴（石磚質感）
  const prevAlpha = ctx.globalAlpha;
  ctx.fillStyle = palette.accent;
  ctx.globalAlpha = prevAlpha * (isMoving ? 0.35 : 0.22);
  ctx.fillRect(x + pad + bevel + 2, y + pad + bevel + 2, inner - bevel * 2 - 4, 3);
  ctx.globalAlpha = prevAlpha;

  drawTexture(ctx, skin, cx, cy, size);
  // 外框線
  ctx.strokeStyle = palette.border;
  ctx.lineWidth = Math.max(1.4, size * 0.05);
  roundRect(ctx, x + pad, y + pad, inner, inner, 4);
  ctx.stroke();

  ctx.restore();
}

/** 在單一方格石磚表面繪製常春藤纏繞枝條、青苔與葉片貼圖 */
function drawVineOverlayOnCell(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  seedIdx: number
): void {
  const half = size / 2;
  const flip = seedIdx % 2 === 0 ? 1 : -1;
  ctx.save();
  ctx.shadowColor = 'transparent';
  ctx.translate(cx, cy);
  ctx.scale(flip, 1);

  // 角落柔和水苔
  ctx.fillStyle = 'rgba(22, 163, 74, 0.34)';
  ctx.beginPath();
  ctx.arc(-half + size * 0.2, -half + size * 0.2, size * 0.2, 0, Math.PI * 2);
  ctx.arc(half - size * 0.22, half - size * 0.2, size * 0.16, 0, Math.PI * 2);
  ctx.fill();

  // 斜向纏繞藤蔓枝條（深綠底＋亮綠芯）
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#14532d';
  ctx.lineWidth = Math.max(2.4, size * 0.085);
  ctx.beginPath();
  ctx.moveTo(-half + 3, half * 0.45);
  ctx.bezierCurveTo(-size * 0.1, size * 0.1, size * 0.08, -size * 0.22, half - 3, -half * 0.55);
  ctx.stroke();

  ctx.strokeStyle = '#4ade80';
  ctx.lineWidth = Math.max(1.2, size * 0.042);
  ctx.beginPath();
  ctx.moveTo(-half + 3, half * 0.45);
  ctx.bezierCurveTo(-size * 0.1, size * 0.1, size * 0.08, -size * 0.22, half - 3, -half * 0.55);
  ctx.stroke();

  // 兩片小葉片
  const lr = Math.max(2.8, size * 0.11);
  ctx.fillStyle = '#4ade80';
  ctx.strokeStyle = '#14532d';
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.ellipse(-size * 0.14, size * 0.02, lr, lr * 0.52, -0.9, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#86efac';
  ctx.beginPath();
  ctx.ellipse(size * 0.16, -size * 0.06, lr * 0.9, lr * 0.48, 0.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // 偶爾點綴一朵迷你小黃花
  if (seedIdx === 1) {
    ctx.fillStyle = '#fef08a';
    ctx.beginPath();
    ctx.arc(size * 0.02, -size * 0.18, Math.max(1.8, size * 0.055), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function lerpRgb(a: number[], b: number[], t: number): number[] {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ];
}

function rgbStr(c: number[]): string {
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}
/** 依各玩家結算時的實際磚塊位置繪製頒獎台縮圖。 */
export function drawPodiumTower(canvas: HTMLCanvasElement, pieces: readonly PieceSnapshot[], skin: Skin = 'classic'): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const tower = pieces.filter(p => p.y < 0);
  if (!tower.length) return;
  let left = 0, right = 0, top = 0;
  for (const p of tower) {
    const bounds = getPieceLocalBounds(p.kind, p.angle, p.scale);
    left = Math.min(left, p.x + bounds.minX);
    right = Math.max(right, p.x + bounds.maxX);
    top = Math.min(top, getPieceTopY(p.kind, p.y, p.angle, p.scale ?? 1));
  }
  const scale = Math.min(0.65, (canvas.width - 16) / (right - left), (canvas.height - 8) / -top);
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height);
  ctx.scale(scale, scale);
  ctx.translate(-(left + right) / 2, 0);
  for (const p of tower) {
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.angle);
    const size = BLOCK_SIZE * (p.scale ?? 1);
    const palette = p.crown ? CROWN_STONE : p.modifier && p.modifier !== 'vine'
      ? MODIFIER_PALETTES[p.modifier] : skinPalette(p.kind, skin);
    for (const cell of PIECE_CELLS[p.kind]) {
      drawStyledCell(ctx, cell.x * size, cell.y * size, size, palette, false, p.modifier || p.kind === 'cap' ? 'classic' : skin);
    }
    ctx.restore();
  }
  ctx.restore();
}
