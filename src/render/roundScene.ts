import { BLOCK_SIZE, PIXELS_PER_METER } from '../core/constants';
import { getPieceLocalBounds, getPieceTopY } from '../core/pieces';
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
  pieceOrder: ReadonlyMap<number, number>;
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

export function createRoundScene(snapshot: TowerSnapshot, shared = false): RoundScene | null {
  const { mode } = snapshot;
  if (mode === 'endless' ||
      (mode === 'race' && snapshot.status !== 'won' && snapshot.raceHoldSeconds <= 0)) return null;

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
  for (const piece of snapshot.stacked) {
    include(pieceBounds(piece));
  }

  const pieceOrder = new Map<number, number>();
  const scene: RoundScene = { mode, bounds, duration: 1.65, pieceOrder, countStep: 0 };
  if (mode === 'race') {
    bounds.top -= BLOCK_SIZE;
    scene.duration = snapshot.raceHoldRequired;
  } else if (mode === 'puzzle') {
    const laserY = -snapshot.puzzleLaserMeters * PIXELS_PER_METER;
    const top = (piece: PieceSnapshot) => getPieceTopY(piece.kind, piece.y, piece.angle, piece.scale ?? 1);
    // 聯機座標經過取整，依正式得分選取上緣最低的方塊，再依放置順序計數。
    const safePieces = shared
      ? [...snapshot.stacked].sort((a, b) => top(b) - top(a)).slice(0, snapshot.puzzleScore)
      : snapshot.stacked.filter(piece => top(piece) >= laserY - 1e-6);
    safePieces.sort((a, b) => a.id - b.id);
    for (const piece of safePieces) {
      pieceOrder.set(piece.id, pieceOrder.size);
    }
    scene.countStep = Math.min(0.24, 3.2 / Math.max(1, pieceOrder.size));
    scene.duration = 1.15 + pieceOrder.size * scene.countStep;
  }
  if (shared) scene.duration = Math.max(2.4, scene.duration + 0.65);
  return scene;
}

const COUNT_DELAY = 0.48;

/** 同步數字與掃光的開始時間，每個有效方塊只計一次。 */
export function pieceCountTime(scene: RoundScene, index: number): number {
  return COUNT_DELAY + (index + 1) * scene.countStep;
}

export function getCountedPieces(scene: RoundScene, elapsed: number): number {
  if (scene.countStep === 0) return 0;
  const count = Math.floor((elapsed - COUNT_DELAY + 1e-9) / scene.countStep);
  return Math.max(0, Math.min(scene.pieceOrder.size, count));
}
