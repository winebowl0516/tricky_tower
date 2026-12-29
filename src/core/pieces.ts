import { BLOCK_SIZE } from './constants';
import type { GridCell, PieceKind } from './types';

/** 原始方塊座標（單位：格） */
const RAW_SHAPES: Record<PieceKind, readonly GridCell[]> = {
  cap: [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 },
    { x: 0, y: 1 },                 { x: 2, y: 1 },
  ],
  I: [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 2, y: 0 },
    { x: 3, y: 0 },
  ],
  O: [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 0, y: 1 },
    { x: 1, y: 1 },
  ],
  T: [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 2, y: 0 },
    { x: 1, y: 1 },
  ],
  S: [
    { x: 1, y: 0 },
    { x: 2, y: 0 },
    { x: 0, y: 1 },
    { x: 1, y: 1 },
  ],
  Z: [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 2, y: 1 },
  ],
  J: [
    { x: 0, y: 0 },
    { x: 0, y: 1 },
    { x: 1, y: 1 },
    { x: 2, y: 1 },
  ],
  L: [
    { x: 2, y: 0 },
    { x: 0, y: 1 },
    { x: 1, y: 1 },
    { x: 2, y: 1 },
  ],
};

/**
 * 將每個方塊的各個方格偏移至「幾何質心 = (0, 0)」。
 * 這樣 Matter.js 複合剛體的旋轉中心會與渲染座標完全一致。
 */
function centerCells(cells: readonly GridCell[]): readonly GridCell[] {
  const cx = cells.reduce((sum, c) => sum + c.x, 0) / cells.length;
  const cy = cells.reduce((sum, c) => sum + c.y, 0) / cells.length;
  return cells.map((c) => ({ x: c.x - cx, y: c.y - cy }));
}

export const PIECE_CELLS: Record<PieceKind, readonly GridCell[]> = {
  cap: centerCells(RAW_SHAPES.cap),
  I: centerCells(RAW_SHAPES.I),
  O: centerCells(RAW_SHAPES.O),
  T: centerCells(RAW_SHAPES.T),
  S: centerCells(RAW_SHAPES.S),
  Z: centerCells(RAW_SHAPES.Z),
  J: centerCells(RAW_SHAPES.J),
  L: centerCells(RAW_SHAPES.L),
};

/** 合併後的平整碰撞長方形（相對於幾何質心，單位：格） */
export interface ColliderRect {
  cx: number;
  cy: number;
  w: number;
  h: number;
}

/**
 * 將方塊合併為平整的長方形碰撞盒（一般方塊 1～2 塊，拱形蓋 3 塊）。
 * 可大幅減少 Matter.js 接觸點數量，並確保底面為完全平直的線段，避免圓角與接縫造成的抖動。
 * 每一組的面積加權質心皆精確等於 (0, 0)，與 PIECE_CELLS 完全對齊。
 */
export const PIECE_COLLIDERS: Record<PieceKind, readonly ColliderRect[]> = {
  cap: [
    { cx: 0, cy: -0.4, w: 3, h: 1 },
    { cx: -1, cy: 0.6, w: 1, h: 1 },
    { cx: 1, cy: 0.6, w: 1, h: 1 },
  ],
  I: [{ cx: 0, cy: 0, w: 4, h: 1 }],
  O: [{ cx: 0, cy: 0, w: 2, h: 2 }],
  T: [
    { cx: 0, cy: -0.25, w: 3, h: 1 },
    { cx: 0, cy: 0.75, w: 1, h: 1 },
  ],
  J: [
    { cx: -0.75, cy: -0.75, w: 1, h: 1 },
    { cx: 0.25, cy: 0.25, w: 3, h: 1 },
  ],
  L: [
    { cx: 0.75, cy: -0.75, w: 1, h: 1 },
    { cx: -0.25, cy: 0.25, w: 3, h: 1 },
  ],
  S: [
    { cx: 0.5, cy: -0.5, w: 2, h: 1 },
    { cx: -0.5, cy: 0.5, w: 2, h: 1 },
  ],
  Z: [
    { cx: -0.5, cy: -0.5, w: 2, h: 1 },
    { cx: 0.5, cy: 0.5, w: 2, h: 1 },
  ],
};

/** 計算指定旋轉角度（弧度）下，各個方格的中心像素偏移（支援縮放倍率） */
export function getRotatedCellOffsets(kind: PieceKind, angle: number, scale = 1): GridCell[] {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const step = BLOCK_SIZE * scale;
  return PIECE_CELLS[kind].map((cell) => {
    const px = cell.x * step;
    const py = cell.y * step;
    return {
      x: px * cos - py * sin,
      y: px * sin + py * cos,
    };
  });
}

/** 計算指定旋轉角度下的水平與垂直包圍盒（相對於質心，像素，支援縮放倍率） */
export function getPieceLocalBounds(
  kind: PieceKind,
  angle: number,
  scale = 1
): {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
} {
  const offsets = getRotatedCellOffsets(kind, angle, scale);
  const half = (BLOCK_SIZE * scale) / 2;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const o of offsets) {
    if (o.x - half < minX) minX = o.x - half;
    if (o.x + half > maxX) maxX = o.x + half;
    if (o.y - half < minY) minY = o.y - half;
    if (o.y + half > maxY) maxY = o.y + half;
  }
  return { minX, maxX, minY, maxY };
}

/** 方塊旋轉後的實際最高點，包含每一格旋轉後突出的四角。 */
export function getPieceTopY(kind: PieceKind, y: number, angle: number, scale: number): number {
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const unit = BLOCK_SIZE * scale;
  const halfHeight = unit * (Math.abs(sin) + Math.abs(cos)) / 2;
  let topY = Infinity;
  for (const cell of PIECE_CELLS[kind]) {
    const cellY = y + unit * (cell.x * sin + cell.y * cos);
    topY = Math.min(topY, cellY - halfHeight);
  }
  return topY;
}
