import { BLOCK_SIZE, PIXELS_PER_METER } from '../core/constants';
import { getPieceLocalBounds, getPieceTopY, PIECE_CELLS } from '../core/pieces';
import type { PieceSnapshot, TowerSnapshot } from '../core/types';

interface ViewBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface RoundScene {
  mode: 'race' | 'survival' | 'puzzle';
  bounds: ViewBounds;
  duration: number;
  cap?: { x: number; y: number; width: number };
  pieceOrder: ReadonlyMap<number, number>;
  cellTotals: readonly number[];
  countStep: number;
}

function pieceBounds(piece: PieceSnapshot): ViewBounds {
  const scale = piece.scale ?? 1;
  const bounds = getPieceLocalBounds(piece.kind, piece.angle, scale);
  const extra = BLOCK_SIZE * scale / 2 * (Math.abs(Math.sin(piece.angle)) + Math.abs(Math.cos(piece.angle)) - 1);
  return {
    left: piece.x + bounds.minX - extra,
    right: piece.x + bounds.maxX + extra,
    top: piece.y + bounds.minY - extra,
    bottom: piece.y + bounds.maxY + extra,
  };
}

export function createRoundScene(snapshot: TowerSnapshot): RoundScene | null {
  const { mode } = snapshot;
  if (mode === 'endless' || (mode === 'race' && snapshot.status !== 'won')) return null;

  const bounds = { left: -BLOCK_SIZE, right: BLOCK_SIZE, top: 0, bottom: BLOCK_SIZE };
  function include(box: ViewBounds): void {
    bounds.left = Math.min(bounds.left, box.left);
    bounds.right = Math.max(bounds.right, box.right);
    bounds.top = Math.min(bounds.top, box.top);
    bounds.bottom = Math.max(bounds.bottom, box.bottom);
  }

  for (const segment of [...snapshot.platformSegments, ...snapshot.magic.islands]) {
    include({
      left: segment.cx - segment.w / 2,
      right: segment.cx + segment.w / 2,
      top: segment.topY,
      bottom: segment.topY + segment.h,
    });
  }
  let highest: ViewBounds | null = null;
  for (const piece of snapshot.stacked) {
    const box = pieceBounds(piece);
    include(box);
    if ((piece.stable || mode !== 'race') && (!highest || box.top < highest.top)) highest = box;
  }
  if (mode === 'race' && !highest) return null;

  const pieceOrder = new Map<number, number>();
  const cellTotals = [0];
  const scene: RoundScene = { mode, bounds, duration: 1.65, pieceOrder, cellTotals, countStep: 0 };
  if (mode === 'race' && highest) {
    const x = (highest.left + highest.right) / 2;
    const y = highest.top;
    const width = Math.max(BLOCK_SIZE * 1.1, highest.right - highest.left + 6);
    scene.cap = { x, y, width };
    scene.bounds = {
      left: x - width / 2 - 3 * BLOCK_SIZE,
      right: x + width / 2 + 3 * BLOCK_SIZE,
      top: y - 4 * BLOCK_SIZE,
      bottom: y + 5 * BLOCK_SIZE,
    };
  } else if (mode === 'puzzle') {
    const laserY = -snapshot.puzzleLaserMeters * PIXELS_PER_METER;
    const safePieces = snapshot.stacked
      .filter(piece => getPieceTopY(piece.kind, piece.y, piece.angle, piece.scale ?? 1) >= laserY - 1e-6)
      .sort((a, b) => a.id - b.id);
    for (const piece of safePieces) {
      pieceOrder.set(piece.id, pieceOrder.size);
      cellTotals.push(cellTotals[cellTotals.length - 1] + PIECE_CELLS[piece.kind].length);
    }
    scene.countStep = Math.min(0.24, 3.2 / Math.max(1, pieceOrder.size));
    scene.duration = 1.15 + pieceOrder.size * scene.countStep;
  }
  return scene;
}

export function getCountedPieces(scene: RoundScene, elapsed: number): number {
  if (scene.countStep === 0) return 0;
  return Math.max(0, Math.min(scene.pieceOrder.size, Math.floor((elapsed - 0.48) / scene.countStep)));
}
