import { CONTROL } from '../core/constants';
import {
  cloneDefaultKeybinds,
  resolveActionForCode,
  type KeybindMap,
} from './keybinds';

type HeldAction = 'left' | 'right' | 'down';

export interface InputCallbacks {
  onMove: (dir: -1 | 1) => void;
  onRotate: (dir: -1 | 1) => void;
  onSoftDropChange: (held: boolean) => void;
  onHardDrop: () => void;
  onCastLight: () => void;
  onCastDark: () => void;
  onPause: () => void;
  onConfirm: () => void;
  onRestart: () => void;
  isPlaying: () => boolean;
}

/**
 * 分開追蹤每個按鍵與觸點。左右同時按住時，最近按下的方向優先。
 * DAS 控制首次連發延遲，ARR 控制後續連發間隔。
 */
export class InputManager {
  private readonly held = new Map<string, HeldAction>();
  private activeDir: -1 | 1 | 0 = 0;
  private delay: number = CONTROL.dasDelay;
  private interval: number = CONTROL.arrInterval;
  private repeatIn = 0;
  private softDropHeld = false;
  private keybinds: KeybindMap = cloneDefaultKeybinds();
  private capturingKeybind = false;
  private touchGesturesEnabled = false;
  private gestureState: {
    pointerId: number;
    startX: number;
    startY: number;
    anchorX: number;
    startTime: number;
    moved: boolean;
    softDropping: boolean;
    hardDropped: boolean;
  } | null = null;

  constructor(private readonly callbacks: InputCallbacks) {
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.clearHeld);
    this.bindTouchButtons();
    this.bindCanvasGestures();
  }

  setKeybinds(binds: KeybindMap): void {
    this.keybinds = { ...binds };
    this.clearHeld();
  }

  setCapturingKeybind(capturing: boolean): void {
    this.capturingKeybind = capturing;
    if (capturing) this.clearHeld();
  }

  setTouchGesturesEnabled(enabled: boolean): void {
    this.touchGesturesEnabled = enabled;
    if (!enabled) this.cancelGesture();
  }

  setRepeatTiming(delayMs: number, intervalMs: number): void {
    this.delay = delayMs / 1000;
    this.interval = intervalMs / 1000;
  }

  /** 每幀更新以處理左右長按連發 */
  update(dt: number): void {
    if (!this.callbacks.isPlaying()) {
      this.clearHeld();
      return;
    }
    if (this.activeDir === 0) return;

    this.repeatIn -= dt;
    if (this.repeatIn > 1e-9) return;
    // 保留跨幀的時間差，掉幀時至多補一步，避免一次跳過可塞入的位置。
    this.repeatIn = Math.max(0, this.repeatIn + this.interval);
    this.callbacks.onMove(this.activeDir);
  }

  private pressHeld(source: string, action: HeldAction): void {
    if (this.held.has(source)) return;
    this.held.set(source, action);
    this.syncHeld(true);
  }

  private releaseHeld(source: string): void {
    if (this.held.delete(source)) this.syncHeld(false);
  }

  private syncHeld(pressed: boolean): void {
    let nextDir: -1 | 1 | 0 = 0;
    let down = false;
    for (const action of this.held.values()) {
      if (action === 'down') down = true;
      else nextDir = action === 'left' ? -1 : 1;
    }
    this.setSoftDrop(down);
    if (nextDir === this.activeDir) return;
    this.activeDir = nextDir;
    this.repeatIn = this.delay;
    if (pressed && nextDir) this.callbacks.onMove(nextDir);
  }

  private setSoftDrop(pressed: boolean): void {
    if (this.softDropHeld === pressed) return;
    this.softDropHeld = pressed;
    this.callbacks.onSoftDropChange(pressed);
  }

  readonly clearHeld = (): void => {
    this.held.clear();
    this.activeDir = 0;
    this.setSoftDrop(false);
    this.cancelGesture();
  };

  private cancelGesture(): void {
    if (this.gestureState?.softDropping) {
      this.releaseHeld(`gesture:${this.gestureState.pointerId}`);
    }
    this.gestureState = null;
  }

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (this.capturingKeybind) return;
    const { code, repeat } = event;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey ||
        target?.isContentEditable) return;
    if (target?.closest('input, textarea, select') && !(code === 'Escape' && target.closest('input[type="range"]'))) return;

    const confirmKey = code === 'Space' || code === 'Enter';
    if (confirmKey && target?.closest('button, a[href], summary')) return;
    if (code === 'KeyP' || code === 'Escape') {
      if (!repeat) this.callbacks.onPause();
      return;
    }
    if (code === 'KeyR') {
      if (!repeat) this.callbacks.onRestart();
      return;
    }
    if (!this.callbacks.isPlaying()) {
      if (confirmKey && !repeat) this.callbacks.onConfirm();
      return;
    }
    const action = resolveActionForCode(this.keybinds, code);
    if (action || ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(code)) {
      event.preventDefault();
    }
    if (repeat || !action) return;

    if (action === 'left' || action === 'right' || action === 'down') {
      this.pressHeld(code, action);
    } else if (action === 'rotateCW') {
      this.callbacks.onRotate(1);
    } else if (action === 'rotateCCW') {
      this.callbacks.onRotate(-1);
    } else if (action === 'hardDrop') {
      this.callbacks.onHardDrop();
    } else if (action === 'castLight') {
      this.callbacks.onCastLight();
    } else if (action === 'castDark') {
      this.callbacks.onCastDark();
    }
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    this.releaseHeld(event.code);
  };

  private vibrate(ms: number): void {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(ms);
      }
    } catch {
      // 忽略不支援震動的瀏覽器環境
    }
  }

  private bindTouchButtons(): void {
    const buttons = document.querySelectorAll<HTMLButtonElement>('[data-action]');
    buttons.forEach((button) => {
      const action = button.dataset.action;
      button.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || !this.callbacks.isPlaying()) return;
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        if (action === 'left' || action === 'right' || action === 'down') {
          this.vibrate(6);
          this.pressHeld(`pointer:${event.pointerId}`, action);
        } else if (action === 'rotateCW') {
          this.vibrate(8);
          this.callbacks.onRotate(1);
        } else if (action === 'rotateCCW') {
          this.vibrate(8);
          this.callbacks.onRotate(-1);
        } else if (action === 'hardDrop') {
          this.vibrate(16);
          this.callbacks.onHardDrop();
        } else if (action === 'castLight') {
          this.vibrate(14);
          this.callbacks.onCastLight();
        } else if (action === 'castDark') {
          this.vibrate(14);
          this.callbacks.onCastDark();
        }
      });

      const release = (event: PointerEvent) => this.releaseHeld(`pointer:${event.pointerId}`);
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);
    });
  }

  /** 行動裝置可選的畫布滑動手勢：左右滑半格移動、輕點旋轉、慢拉加速、快甩急墜 */
  private bindCanvasGestures(): void {
    const canvas = document.getElementById('game-canvas');
    if (!canvas) return;
    const STEP_PX = 28;
    const SOFT_DROP_Y = 38;
    const HARD_DROP_Y = 78;
    const TAP_MAX_PX = 14;
    const TAP_MAX_MS = 260;

    canvas.addEventListener('pointerdown', (event) => {
      if (!this.touchGesturesEnabled || event.pointerType !== 'touch' || !this.callbacks.isPlaying()) return;
      if (this.gestureState) return;
      event.preventDefault();
      this.gestureState = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        anchorX: event.clientX,
        startTime: performance.now(),
        moved: false,
        softDropping: false,
        hardDropped: false,
      };
    }, { passive: false });

    canvas.addEventListener('pointermove', (event) => {
      const g = this.gestureState;
      if (!g || g.pointerId !== event.pointerId || !this.callbacks.isPlaying()) return;
      event.preventDefault();

      const dxFromAnchor = event.clientX - g.anchorX;
      if (Math.abs(dxFromAnchor) >= STEP_PX) {
        const steps = Math.trunc(dxFromAnchor / STEP_PX);
        const dir: -1 | 1 = steps > 0 ? 1 : -1;
        for (let i = 0; i < Math.abs(steps); i++) {
          this.callbacks.onMove(dir);
        }
        g.anchorX += steps * STEP_PX;
        g.moved = true;
        this.vibrate(5);
      }

      const totalDy = event.clientY - g.startY;
      const totalDx = Math.abs(event.clientX - g.startX);
      if (totalDy > SOFT_DROP_Y && totalDy > totalDx * 1.15 && !g.softDropping) {
        g.softDropping = true;
        g.moved = true;
        this.pressHeld(`gesture:${g.pointerId}`, 'down');
      } else if (totalDy <= SOFT_DROP_Y * 0.6 && g.softDropping) {
        g.softDropping = false;
        this.releaseHeld(`gesture:${g.pointerId}`);
      }
    }, { passive: false });

    const endGesture = (event: PointerEvent, cancelled: boolean) => {
      const g = this.gestureState;
      if (!g || g.pointerId !== event.pointerId) return;
      if (g.softDropping) {
        this.releaseHeld(`gesture:${g.pointerId}`);
      }
      this.gestureState = null;
      if (cancelled || !this.callbacks.isPlaying()) return;

      const dt = performance.now() - g.startTime;
      const totalDx = event.clientX - g.startX;
      const totalDy = event.clientY - g.startY;

      if (!g.moved && Math.hypot(totalDx, totalDy) <= TAP_MAX_PX && dt <= TAP_MAX_MS) {
        this.vibrate(8);
        this.callbacks.onRotate(1);
      } else if (totalDy >= HARD_DROP_Y && totalDy > Math.abs(totalDx) * 1.4 && dt <= 240 && !g.hardDropped) {
        this.vibrate(16);
        this.callbacks.onHardDrop();
      }
    };

    canvas.addEventListener('pointerup', (e) => endGesture(e, false));
    canvas.addEventListener('pointercancel', (e) => endGesture(e, true));
  }
}
