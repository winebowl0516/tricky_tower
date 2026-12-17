import './style.css';
import { SoundEngine } from './audio/SoundEngine';
import { FIXED_DT, MAX_FRAME_DT } from './core/constants';
import { createRandomSeed } from './core/rng';
import { TowerEngine } from './core/TowerEngine';
import type { PieceKind } from './core/types';
import { InputManager } from './input/InputManager';
import { TowerRenderer } from './render/TowerRenderer';

const STORAGE_BEST_KEY = 'tricky_tower_all_time_best_v1';

function getRequiredEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`找不到必要 DOM 元素: #${id}`);
  return el as T;
}

const canvas = getRequiredEl<HTMLCanvasElement>('game-canvas');
const nextCanvas = getRequiredEl<HTMLCanvasElement>('next-canvas');
const hudHeight = getRequiredEl<HTMLElement>('hud-height');
const hudBest = getRequiredEl<HTMLElement>('hud-best');
const hudPlaced = getRequiredEl<HTMLElement>('hud-placed');
const hudDropped = getRequiredEl<HTMLElement>('hud-dropped');
const hudSeed = getRequiredEl<HTMLElement>('hud-seed');

const overlay = getRequiredEl<HTMLElement>('overlay');
const overlayDesc = getRequiredEl<HTMLElement>('overlay-desc');
const btnStart = getRequiredEl<HTMLButtonElement>('btn-start');
const btnNewSeed = getRequiredEl<HTMLButtonElement>('btn-new-seed');
const inputSeed = getRequiredEl<HTMLInputElement>('input-seed');

const btnSound = getRequiredEl<HTMLButtonElement>('btn-sound');
const btnGuides = getRequiredEl<HTMLButtonElement>('btn-guides');
const btnPause = getRequiredEl<HTMLButtonElement>('btn-pause');
const btnRestart = getRequiredEl<HTMLButtonElement>('btn-restart');

const sound = new SoundEngine();
const renderer = new TowerRenderer(canvas);

let isStarted = false;
let isPaused = true;
let showGuides = true;
let lastNextKind: PieceKind | null = null;
let allTimeBest = loadAllTimeBest();

const engine = new TowerEngine(undefined, {
  onMove: () => sound.playMove(),
  onRotate: () => sound.playRotate(),
  onLand: ({ x, y, hard }) => {
    sound.playLand(hard);
    renderer.emitLandingDust(x, y, hard);
  },
  onDrop: ({ x }) => {
    sound.playDrop();
    renderer.emitDropSplash(x);
  },
  onNewBest: (heightMeters) => {
    if (heightMeters > allTimeBest) {
      allTimeBest = heightMeters;
      saveAllTimeBest(allTimeBest);
    }
    sound.playNewBest();
  },
});

const input = new InputManager({
  onMove: (dir) => engine.moveHorizontal(dir),
  onRotate: (dir) => engine.rotate(dir),
  onSoftDropChange: (held) => engine.setSoftDrop(held),
  onHardDrop: () => engine.hardDrop(),
  onPause: () => togglePause(),
  onRestart: () => restartGame(false),
  isPlaying: () => isStarted && !isPaused,
});

function loadAllTimeBest(): number {
  try {
    const raw = localStorage.getItem(STORAGE_BEST_KEY);
    const val = raw ? Number(raw) : 0;
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

function saveAllTimeBest(value: number): void {
  try {
    localStorage.setItem(STORAGE_BEST_KEY, value.toFixed(2));
  } catch {
    // 忽略無痕模式等儲存錯誤
  }
}

function showOverlay(mode: 'start' | 'pause'): void {
  overlay.classList.remove('hidden');
  inputSeed.value = engine.getSeed();
  if (mode === 'start') {
    btnStart.textContent = '開始蓋塔';
    overlayDesc.textContent =
      '疊起你的魔法石塔！方塊落地後會交由真實物理引擎接管，小心重心偏移，越蓋越高就能看見黃昏與星空。';
  } else {
    btnStart.textContent = '繼續蓋塔';
    overlayDesc.textContent = `已暫停｜目前高度 ${hudHeight.textContent}m、已放 ${hudPlaced.textContent} 塊、掉落 ${hudDropped.textContent} 次。`;
  }
}

function hideOverlay(): void {
  overlay.classList.add('hidden');
}

function startOrResume(): void {
  const typedSeed = inputSeed.value.trim().toUpperCase();
  if (!isStarted && typedSeed && typedSeed !== engine.getSeed()) {
    engine.reset(typedSeed);
    lastNextKind = null;
  }
  isStarted = true;
  isPaused = false;
  hideOverlay();
  btnPause.textContent = '⏸️';
}

function togglePause(): void {
  if (!isStarted) {
    startOrResume();
    return;
  }
  isPaused = !isPaused;
  if (isPaused) {
    engine.setSoftDrop(false);
    btnPause.textContent = '▶️';
    showOverlay('pause');
  } else {
    btnPause.textContent = '⏸️';
    hideOverlay();
  }
}

function restartGame(useNewRandomSeed: boolean): void {
  const nextSeed = useNewRandomSeed
    ? createRandomSeed()
    : inputSeed.value.trim().toUpperCase() || engine.getSeed();
  engine.reset(nextSeed);
  lastNextKind = null;
  isStarted = true;
  isPaused = false;
  hideOverlay();
  btnPause.textContent = '⏸️';
  syncHud();
}

function syncHud(): void {
  const snap = engine.getSnapshot();
  const displayBest = Math.max(allTimeBest, snap.bestHeightMeters);

  hudHeight.textContent = snap.heightMeters.toFixed(1);
  hudBest.textContent = displayBest.toFixed(1);
  hudPlaced.textContent = String(snap.placedCount);
  hudDropped.textContent = String(snap.droppedCount);
  hudSeed.textContent = snap.seed;

  if (snap.nextKind !== lastNextKind) {
    lastNextKind = snap.nextKind;
    TowerRenderer.renderNextPreview(nextCanvas, snap.nextKind);
  }
}

// 綁定按鈕事件
btnStart.addEventListener('click', () => startOrResume());
btnNewSeed.addEventListener('click', () => restartGame(true));
btnPause.addEventListener('click', () => togglePause());
btnRestart.addEventListener('click', () => restartGame(false));

btnSound.addEventListener('click', () => {
  const enabled = sound.toggle();
  btnSound.textContent = enabled ? '🔊' : '🔇';
});

btnGuides.addEventListener('click', () => {
  showGuides = !showGuides;
  btnGuides.classList.toggle('active', showGuides);
});

window.addEventListener('resize', () => renderer.resize());

// 初始畫面同步
inputSeed.value = engine.getSeed();
syncHud();

// 固定時間步長主迴圈（避免不同螢幕更新率造成物理速度差異）
let lastTime = performance.now();
let accumulator = 0;

function loop(now: number): void {
  const frameDt = Math.min(MAX_FRAME_DT, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;

  input.update(frameDt);

  if (isStarted && !isPaused) {
    accumulator += frameDt;
    while (accumulator >= FIXED_DT) {
      engine.step(FIXED_DT);
      accumulator -= FIXED_DT;
    }
    syncHud();
  }

  const alpha = isStarted && !isPaused ? accumulator / FIXED_DT : 1;
  const snapshot = engine.getSnapshot(alpha);
  renderer.render(snapshot, frameDt, { showGuides });

  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
