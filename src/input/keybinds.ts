export type BindableAction =
  | 'left'
  | 'right'
  | 'down'
  | 'rotateCW'
  | 'rotateCCW'
  | 'hardDrop'
  | 'castLight'
  | 'castDark';

export type KeybindMap = Record<BindableAction, string>;

export const DEFAULT_KEYBINDS: Readonly<KeybindMap> = {
  left: 'ArrowLeft',
  right: 'ArrowRight',
  down: 'ArrowDown',
  rotateCW: 'ArrowUp',
  rotateCCW: 'KeyZ',
  hardDrop: 'Space',
  castLight: 'KeyE',
  castDark: 'KeyC',
};

/** 預設輔助鍵（僅在未被使用者重綁到其他動作時生效，保持原本 WASD / Q / X / Shift 手感） */
export const SECONDARY_KEYBINDS: Readonly<Record<BindableAction, readonly string[]>> = {
  left: ['KeyA'],
  right: ['KeyD'],
  down: ['KeyS'],
  rotateCW: ['KeyW', 'KeyX'],
  rotateCCW: ['KeyQ'],
  hardDrop: [],
  castLight: ['Digit1', 'ShiftLeft'],
  castDark: ['Digit2', 'ShiftRight'],
};

export const KEYBIND_LABELS: Readonly<Record<BindableAction, string>> = {
  left: '往左移動',
  right: '往右移動',
  down: '加速下落',
  rotateCW: '順時針旋轉',
  rotateCCW: '逆時針旋轉',
  hardDrop: '急墜',
  castLight: '白魔法',
  castDark: '黑魔法',
};

const STORAGE_KEY = 'tricky_tower_keybinds_v1';

/** 保留給系統功能（暫停／重來）的按鍵，不可綁定為遊戲操作鍵 */
export const RESERVED_KEY_CODES = new Set(['Escape', 'KeyP', 'KeyR', 'Tab']);

export function cloneDefaultKeybinds(): KeybindMap {
  return { ...DEFAULT_KEYBINDS };
}

export function loadKeybinds(): KeybindMap {
  const base = cloneDefaultKeybinds();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Partial<Record<BindableAction, unknown>>;
    for (const action of Object.keys(DEFAULT_KEYBINDS) as BindableAction[]) {
      const val = parsed[action];
      if (typeof val === 'string' && val.length > 0 && !RESERVED_KEY_CODES.has(val)) {
        base[action] = val;
      }
    }
  } catch {
    // 忽略儲存空間異常，回傳預設值
  }
  return base;
}

export function saveKeybinds(binds: KeybindMap): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(binds));
  } catch {
    // 忽略無痕模式寫入限制
  }
}

/**
 * 更新單一動作的按鍵；若目標按鍵已被其他動作使用，則與其互換避免衝突。
 */
export function assignKeybind(
  current: KeybindMap,
  action: BindableAction,
  code: string
): KeybindMap {
  if (!code || RESERVED_KEY_CODES.has(code)) return current;
  const next: KeybindMap = { ...current };
  const prevCode = current[action];
  for (const other of Object.keys(next) as BindableAction[]) {
    if (other !== action && next[other] === code) {
      next[other] = prevCode;
    }
  }
  next[action] = code;
  return next;
}

/** 依照目前主鍵與輔助鍵反查對應動作（主鍵優先於輔助鍵） */
export function resolveActionForCode(binds: KeybindMap, code: string): BindableAction | null {
  for (const action of Object.keys(binds) as BindableAction[]) {
    if (binds[action] === code) return action;
  }
  // 輔助鍵不可覆蓋已被主鍵占用的按鍵
  for (const action of Object.keys(SECONDARY_KEYBINDS) as BindableAction[]) {
    if (SECONDARY_KEYBINDS[action].includes(code)) return action;
  }
  return null;
}

/** 將 KeyboardEvent.code 格式化成簡潔易讀的按鈕標籤 */
export function formatKeyCode(code: string): string {
  switch (code) {
    case 'ArrowLeft':
      return '←';
    case 'ArrowRight':
      return '→';
    case 'ArrowUp':
      return '↑';
    case 'ArrowDown':
      return '↓';
    case 'Space':
      return 'Space';
    case 'ShiftLeft':
      return 'L-Shift';
    case 'ShiftRight':
      return 'R-Shift';
    case 'ControlLeft':
      return 'L-Ctrl';
    case 'ControlRight':
      return 'R-Ctrl';
    case 'Enter':
      return 'Enter';
    default:
      if (code.startsWith('Key') && code.length === 4) return code.slice(3);
      if (code.startsWith('Digit') && code.length === 6) return code.slice(5);
      if (code.startsWith('Numpad')) return 'Num' + code.slice(6);
      return code;
  }
}
