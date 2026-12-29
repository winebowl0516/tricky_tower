import { CONTROL } from '../core/constants';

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
  private dasTimer = 0;
  private arrTimer = 0;
  private softDropHeld = false;

  constructor(private readonly callbacks: InputCallbacks) {
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.clearHeld);
    this.bindTouchButtons();
  }

  /** 每幀更新以處理左右長按連發 */
  update(dt: number): void {
    if (!this.callbacks.isPlaying()) {
      this.clearHeld();
      return;
    }
    if (this.activeDir === 0) return;

    if (this.dasTimer > 0) {
      this.dasTimer -= dt;
      if (this.dasTimer > 0) return;
    } else {
      this.arrTimer -= dt;
      if (this.arrTimer > 0) return;
    }
    this.callbacks.onMove(this.activeDir);
    this.arrTimer = CONTROL.arrInterval;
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
    this.dasTimer = CONTROL.dasDelay;
    this.arrTimer = 0;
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
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    const { code, repeat } = event;
    const target = event.target instanceof HTMLElement ? event.target : null;
    if (event.defaultPrevented || event.isComposing || event.ctrlKey || event.altKey || event.metaKey ||
        target?.isContentEditable || target?.closest('input, textarea, select')) return;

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
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(code)) {
      event.preventDefault();
    }
    if (repeat) return;

    if (code === 'ArrowLeft' || code === 'KeyA') this.pressHeld(code, 'left');
    else if (code === 'ArrowRight' || code === 'KeyD') this.pressHeld(code, 'right');
    else if (code === 'ArrowDown' || code === 'KeyS') this.pressHeld(code, 'down');
    else if (code === 'ArrowUp' || code === 'KeyW' || code === 'KeyX') this.callbacks.onRotate(1);
    else if (code === 'KeyZ' || code === 'KeyQ') this.callbacks.onRotate(-1);
    else if (code === 'Space') this.callbacks.onHardDrop();
    else if (code === 'KeyE' || code === 'Digit1' || code === 'ShiftLeft') this.callbacks.onCastLight();
    else if (code === 'KeyC' || code === 'Digit2' || code === 'ShiftRight') this.callbacks.onCastDark();
  };

  private readonly handleKeyUp = (event: KeyboardEvent): void => {
    this.releaseHeld(event.code);
  };

  private bindTouchButtons(): void {
    const buttons = document.querySelectorAll<HTMLButtonElement>('[data-action]');
    buttons.forEach((button) => {
      const action = button.dataset.action;
      button.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || !this.callbacks.isPlaying()) return;
        event.preventDefault();
        button.setPointerCapture(event.pointerId);
        if (action === 'left' || action === 'right' || action === 'down') {
          this.pressHeld(`pointer:${event.pointerId}`, action);
        } else if (action === 'rotateCW') this.callbacks.onRotate(1);
        else if (action === 'rotateCCW') this.callbacks.onRotate(-1);
        else if (action === 'hardDrop') this.callbacks.onHardDrop();
        else if (action === 'castLight') this.callbacks.onCastLight();
        else if (action === 'castDark') this.callbacks.onCastDark();
      });

      const release = (event: PointerEvent) => this.releaseHeld(`pointer:${event.pointerId}`);
      button.addEventListener('pointerup', release);
      button.addEventListener('pointercancel', release);
      button.addEventListener('lostpointercapture', release);
    });
  }
}
