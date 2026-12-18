import { CONTROL } from '../core/constants';

export interface InputCallbacks {
  onMove: (dir: -1 | 1) => void;
  onRotate: (dir: -1 | 1) => void;
  onSoftDropChange: (held: boolean) => void;
  onHardDrop: () => void;
  onCastLight: () => void;
  onCastDark: () => void;
  onPause: () => void;
  onRestart: () => void;
  isPlaying: () => boolean;
}

/**
 * 鍵盤與觸控輸入管理器。
 * 實作 DAS（首次連發延遲）與 ARR（連發間隔），讓輕按可精準移半格、長按可滑順移動。
 */
export class InputManager {
  private readonly callbacks: InputCallbacks;
  private leftHeld = false;
  private rightHeld = false;
  private activeDir: -1 | 1 | 0 = 0;
  private dasTimer = 0;
  private arrTimer = 0;
  private softDropHeld = false;

  constructor(callbacks: InputCallbacks) {
    this.callbacks = callbacks;
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.clearHeld);
    this.bindTouchButtons();
  }

  /** 每幀更新以處理左右長按連發 */
  update(dt: number): void {
    if (!this.callbacks.isPlaying()) {
      if (this.softDropHeld) {
        this.softDropHeld = false;
        this.callbacks.onSoftDropChange(false);
      }
      return;
    }

    if (this.activeDir === 0) return;

    if (this.dasTimer > 0) {
      this.dasTimer -= dt;
      if (this.dasTimer <= 0) {
        this.callbacks.onMove(this.activeDir);
        this.arrTimer = CONTROL.arrInterval;
      }
    } else {
      this.arrTimer -= dt;
      if (this.arrTimer <= 0) {
        this.callbacks.onMove(this.activeDir);
        this.arrTimer = CONTROL.arrInterval;
      }
    }
  }

  private setDirection(dir: -1 | 1, pressed: boolean): void {
    if (dir === -1) this.leftHeld = pressed;
    else this.rightHeld = pressed;

    if (pressed) {
      if (this.activeDir !== dir && this.callbacks.isPlaying()) {
        this.activeDir = dir;
        this.dasTimer = CONTROL.dasDelay;
        this.arrTimer = 0;
        this.callbacks.onMove(dir);
      } else {
        this.activeDir = dir;
      }
    } else if (this.activeDir === dir) {
      if (this.leftHeld) {
        this.activeDir = -1;
        this.dasTimer = CONTROL.dasDelay;
      } else if (this.rightHeld) {
        this.activeDir = 1;
        this.dasTimer = CONTROL.dasDelay;
      } else {
        this.activeDir = 0;
      }
    }
  }

  private setSoftDrop(pressed: boolean): void {
    if (this.softDropHeld === pressed) return;
    this.softDropHeld = pressed;
    this.callbacks.onSoftDropChange(pressed);
  }

  private readonly clearHeld = (): void => {
    this.leftHeld = false;
    this.rightHeld = false;
    this.activeDir = 0;
    this.setSoftDrop(false);
  };

  private readonly handleKeyDown = (e: KeyboardEvent): void => {
    // 在輸入框內打字時不攔截快捷鍵
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
      return;
    }

    const code = e.code;
    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(code)) {
      e.preventDefault();
    }

    if (code === 'KeyP' || code === 'Escape') {
      if (!e.repeat) this.callbacks.onPause();
      return;
    }

    if (code === 'KeyR' && !e.repeat) {
      this.callbacks.onRestart();
      return;
    }

    if (!this.callbacks.isPlaying()) {
      if (code === 'Space' || code === 'Enter') {
        this.callbacks.onPause();
      }
      return;
    }

    if (code === 'ArrowLeft' || code === 'KeyA') {
      if (!e.repeat) this.setDirection(-1, true);
    } else if (code === 'ArrowRight' || code === 'KeyD') {
      if (!e.repeat) this.setDirection(1, true);
    } else if (code === 'ArrowDown' || code === 'KeyS') {
      this.setSoftDrop(true);
    } else if ((code === 'ArrowUp' || code === 'KeyW' || code === 'KeyX') && !e.repeat) {
      this.callbacks.onRotate(1);
    } else if ((code === 'KeyZ' || code === 'KeyQ') && !e.repeat) {
      this.callbacks.onRotate(-1);
    } else if (code === 'Space' && !e.repeat) {
      this.callbacks.onHardDrop();
    } else if ((code === 'KeyE' || code === 'Digit1' || code === 'ShiftLeft') && !e.repeat) {
      this.callbacks.onCastLight();
    } else if ((code === 'KeyC' || code === 'Digit2' || code === 'ShiftRight') && !e.repeat) {
      this.callbacks.onCastDark();
    }
  };

  private readonly handleKeyUp = (e: KeyboardEvent): void => {
    const code = e.code;
    if (code === 'ArrowLeft' || code === 'KeyA') {
      this.setDirection(-1, false);
    } else if (code === 'ArrowRight' || code === 'KeyD') {
      this.setDirection(1, false);
    } else if (code === 'ArrowDown' || code === 'KeyS') {
      this.setSoftDrop(false);
    }
  };

  private bindTouchButtons(): void {
    const buttons = document.querySelectorAll<HTMLButtonElement>('[data-action]');
    buttons.forEach((btn) => {
      const action = btn.dataset.action;
      if (!action) return;

      const onPress = (e: Event) => {
        e.preventDefault();
        if (!this.callbacks.isPlaying()) return;
        if (action === 'left') this.setDirection(-1, true);
        else if (action === 'right') this.setDirection(1, true);
        else if (action === 'down') this.setSoftDrop(true);
        else if (action === 'rotateCW') this.callbacks.onRotate(1);
        else if (action === 'rotateCCW') this.callbacks.onRotate(-1);
        else if (action === 'hardDrop') this.callbacks.onHardDrop();
        else if (action === 'castLight') this.callbacks.onCastLight();
        else if (action === 'castDark') this.callbacks.onCastDark();
      };

      const onRelease = (e: Event) => {
        e.preventDefault();
        if (action === 'left') this.setDirection(-1, false);
        else if (action === 'right') this.setDirection(1, false);
        else if (action === 'down') this.setSoftDrop(false);
      };

      btn.addEventListener('pointerdown', onPress);
      btn.addEventListener('pointerup', onRelease);
      btn.addEventListener('pointercancel', onRelease);
      btn.addEventListener('pointerleave', onRelease);
    });
  }
}
