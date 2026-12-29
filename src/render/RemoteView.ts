import type { TowerSnapshot } from '../core/types';

/** 只平滑同一顆方塊的連續移動，旋轉、急墜或換人時立即對齊。 */
export class RemoteView {
  private latest?: TowerSnapshot;
  private from?: TowerSnapshot;
  private start = 0;
  private interval = 110;

  push(next: TowerSnapshot, now: number): void {
    this.from = this.sample(now);
    this.interval = Math.max(65, Math.min(150, now - this.start));
    this.start = now;
    this.latest = next;
  }

  sample(now: number): TowerSnapshot | undefined {
    const current = this.latest;
    const previous = this.from;
    if (!current || !previous) return current;
    const t = Math.max(0, Math.min(1, (now - this.start) / this.interval));
    if (t >= 1 || current.status !== 'playing') return current;
    const mix = (a: number, b: number) => a + (b - a) * t;
    const a = previous.active;
    const b = current.active;
    const continuous = a && b && a.kind === b.kind && a.angle === b.angle &&
      a.scale === b.scale && previous.placedCount === current.placedCount &&
      Math.abs(a.x - b.x) <= 48 && Math.abs(a.y - b.y) <= 72;
    return {
      ...current,
      cameraTargetY: mix(previous.cameraTargetY, current.cameraTargetY),
      active: continuous ? { ...b, x: mix(a.x, b.x), y: mix(a.y, b.y) } : b,
    };
  }
}
