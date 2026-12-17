import type { PieceKind } from './types';

const ALL_KINDS: readonly PieceKind[] = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];

/** 將任意字串雜湊為 32 位元無號整數（FNV-1a） */
export function hashSeed(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** 產生容易閱讀與分享的 6 碼隨機英數種子 */
export function createRandomSeed(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let result = '';
  for (let i = 0; i < 6; i++) {
    result += chars[Math.floor(Math.random() * chars.length)];
  }
  return result;
}

/**
 * Mulberry32 偽隨機數產生器。
 * 只要種子相同，不同裝置就會產生完全一致的方塊順序（供未來多人聯機使用）。
 */
export class SeededRng {
  private state: number;

  constructor(seed: string) {
    this.state = hashSeed(seed) || 0x9e3779b9;
  }

  /** 回傳 [0, 1) 區間的浮點數 */
  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}

/** 經典 7-Bag 方塊生成器，避免連續抽到太多重複或完全抽不到特定方塊 */
export class PieceBag {
  private readonly rng: SeededRng;
  private queue: PieceKind[] = [];

  constructor(seed: string) {
    this.rng = new SeededRng(seed);
    this.refill();
  }

  peek(): PieceKind {
    if (this.queue.length === 0) {
      this.refill();
    }
    return this.queue[0];
  }

  draw(): PieceKind {
    if (this.queue.length === 0) {
      this.refill();
    }
    const next = this.queue.shift()!;
    if (this.queue.length === 0) {
      this.refill();
    }
    return next;
  }

  private refill(): void {
    const bag = [...ALL_KINDS];
    // Fisher-Yates 洗牌演算法
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng.next() * (i + 1));
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
    this.queue.push(...bag);
  }
}
