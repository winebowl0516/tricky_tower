import './style.css';
import { SoundEngine } from './audio/SoundEngine';
import { FIXED_DT, MAX_FRAME_DT, RULES } from './core/constants';
import { createRandomSeed } from './core/rng';
import { TowerEngine } from './core/TowerEngine';
import type { GameMode, PieceKind, TowerSnapshot } from './core/types';
import { InputManager } from './input/InputManager';
import { TowerRenderer } from './render/TowerRenderer';

const STORAGE_RECORDS_KEY = 'tricky_tower_records_v2';
const STORAGE_LOWFX_KEY = 'tricky_tower_low_fx_v1';

interface SavedRecords {
  endlessBestMeters: number;
  survivalBestMeters: number;
  /** 競速模式各目標高度的最快通關秒數 */
  raceBestSeconds: Record<string, number>;
}

function getRequiredEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`找不到必要 DOM 元素: #${id}`);
  return el as T;
}

const appEl = getRequiredEl<HTMLElement>('app');
const canvas = getRequiredEl<HTMLCanvasElement>('game-canvas');
const nextCanvas = getRequiredEl<HTMLCanvasElement>('next-canvas');

// HUD 元素
const hudHeight = getRequiredEl<HTMLElement>('hud-height');
const hudHeightUnit = getRequiredEl<HTMLElement>('hud-height-unit');
const cardTimer = getRequiredEl<HTMLElement>('card-timer');
const hudTimer = getRequiredEl<HTMLElement>('hud-timer');
const cardLives = getRequiredEl<HTMLElement>('card-lives');
const hudLives = getRequiredEl<HTMLElement>('hud-lives');
const hudBestLabel = getRequiredEl<HTMLElement>('hud-best-label');
const hudBest = getRequiredEl<HTMLElement>('hud-best');
const hudBestUnit = getRequiredEl<HTMLElement>('hud-best-unit');
const hudPlaced = getRequiredEl<HTMLElement>('hud-placed');
const cardDropped = getRequiredEl<HTMLElement>('card-dropped');
const hudDropped = getRequiredEl<HTMLElement>('hud-dropped');
const hudSeed = getRequiredEl<HTMLElement>('hud-seed');
const hudModeBadge = getRequiredEl<HTMLElement>('hud-mode-badge');

// 覆蓋層元素
const overlay = getRequiredEl<HTMLElement>('overlay');
const overlayBadge = getRequiredEl<HTMLElement>('overlay-badge');
const overlayTitle = getRequiredEl<HTMLElement>('overlay-title');
const overlaySubtitle = getRequiredEl<HTMLElement>('overlay-subtitle');
const overlayDesc = getRequiredEl<HTMLElement>('overlay-desc');
const modeSelector = getRequiredEl<HTMLElement>('mode-selector');
const raceTargetRow = getRequiredEl<HTMLElement>('race-target-row');
const modeRecord = getRequiredEl<HTMLElement>('mode-record');
const resultPanel = getRequiredEl<HTMLElement>('result-panel');
const resultNewRecord = getRequiredEl<HTMLElement>('result-new-record');
const res1Label = getRequiredEl<HTMLElement>('res-1-label');
const res1Val = getRequiredEl<HTMLElement>('res-1-val');
const res2Label = getRequiredEl<HTMLElement>('res-2-label');
const res2Val = getRequiredEl<HTMLElement>('res-2-val');
const res3Label = getRequiredEl<HTMLElement>('res-3-label');
const res3Val = getRequiredEl<HTMLElement>('res-3-val');
const overlaySeedRow = getRequiredEl<HTMLElement>('overlay-seed-row');

const btnStart = getRequiredEl<HTMLButtonElement>('btn-start');
const btnNewSeed = getRequiredEl<HTMLButtonElement>('btn-new-seed');
const btnMenu = getRequiredEl<HTMLButtonElement>('btn-menu');
const inputSeed = getRequiredEl<HTMLInputElement>('input-seed');

const btnSound = getRequiredEl<HTMLButtonElement>('btn-sound');
const btnGuides = getRequiredEl<HTMLButtonElement>('btn-guides');
const btnLowFx = getRequiredEl<HTMLButtonElement>('btn-lowfx');
const btnPause = getRequiredEl<HTMLButtonElement>('btn-pause');
const btnRestart = getRequiredEl<HTMLButtonElement>('btn-restart');

const modeTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.mode-tab'));
const racePills = Array.from(document.querySelectorAll<HTMLButtonElement>('.race-pill'));

const sound = new SoundEngine();
const renderer = new TowerRenderer(canvas);

let selectedMode: GameMode = 'race';
let selectedRaceTarget: number = RULES.raceTargets[0];
let screenState: 'menu' | 'playing' | 'paused' | 'result' = 'menu';
let showGuides = true;
let lowFx = loadLowFx();
let lastNextKind: PieceKind | null = null;
let needsIdleRedraw = true;
let brokeRecordThisRound = false;
let records = loadRecords();

const engine = new TowerEngine(
  undefined,
  {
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
      const cfg = engine.getConfig();
      if (cfg.mode === 'endless' && heightMeters > records.endlessBestMeters) {
        records.endlessBestMeters = heightMeters;
        brokeRecordThisRound = true;
        saveRecords(records);
      } else if (cfg.mode === 'survival' && heightMeters > records.survivalBestMeters) {
        records.survivalBestMeters = heightMeters;
        brokeRecordThisRound = true;
        saveRecords(records);
      }
      sound.playNewBest();
    },
    onHoldTick: () => sound.playHoldTick(),
    onRoundEnd: ({ status, snapshot }) => handleRoundEnd(status, snapshot),
  },
  {
    mode: selectedMode,
    raceTargetMeters: selectedRaceTarget,
    maxLives: RULES.survivalLives,
  }
);

const input = new InputManager({
  onMove: (dir) => engine.moveHorizontal(dir),
  onRotate: (dir) => engine.rotate(dir),
  onSoftDropChange: (held) => engine.setSoftDrop(held),
  onHardDrop: () => engine.hardDrop(),
  onPause: () => handlePauseKey(),
  onRestart: () => {
    if (screenState === 'menu') return;
    startRound(false);
  },
  isPlaying: () => screenState === 'playing',
});

function loadRecords(): SavedRecords {
  const fallback: SavedRecords = {
    endlessBestMeters: 0,
    survivalBestMeters: 0,
    raceBestSeconds: {},
  };
  try {
    const raw = localStorage.getItem(STORAGE_RECORDS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<SavedRecords>;
    return {
      endlessBestMeters:
        typeof parsed.endlessBestMeters === 'number' && Number.isFinite(parsed.endlessBestMeters)
          ? parsed.endlessBestMeters
          : 0,
      survivalBestMeters:
        typeof parsed.survivalBestMeters === 'number' && Number.isFinite(parsed.survivalBestMeters)
          ? parsed.survivalBestMeters
          : 0,
      raceBestSeconds:
        parsed.raceBestSeconds && typeof parsed.raceBestSeconds === 'object'
          ? parsed.raceBestSeconds
          : {},
    };
  } catch {
    return fallback;
  }
}

function saveRecords(next: SavedRecords): void {
  try {
    localStorage.setItem(STORAGE_RECORDS_KEY, JSON.stringify(next));
  } catch {
    // 忽略無痕模式等儲存錯誤
  }
}

function loadLowFx(): boolean {
  try {
    return localStorage.getItem(STORAGE_LOWFX_KEY) === '1';
  } catch {
    return false;
  }
}

function applyLowFx(enabled: boolean): void {
  lowFx = enabled;
  appEl.classList.toggle('low-fx', enabled);
  btnLowFx.classList.toggle('active', enabled);
  renderer.setLowFx(enabled);
  needsIdleRedraw = true;
  try {
    localStorage.setItem(STORAGE_LOWFX_KEY, enabled ? '1' : '0');
  } catch {
    // 忽略儲存錯誤
  }
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe * 10) % 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

function getModeBadgeText(mode: GameMode, target: number): string {
  if (mode === 'race') return `🏁 競速 ${target}m`;
  if (mode === 'survival') return '❤️ 生存';
  return '♾️ 無盡';
}

function updateModeSelectorUi(): void {
  modeTabs.forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.mode === selectedMode);
  });
  racePills.forEach((pill) => {
    pill.classList.toggle('active', Number(pill.dataset.target) === selectedRaceTarget);
  });

  raceTargetRow.classList.toggle('hidden', selectedMode !== 'race');

  if (selectedMode === 'race') {
    const best = records.raceBestSeconds[String(selectedRaceTarget)];
    modeRecord.textContent = best !== undefined ? `🏆 最佳通關：${formatTime(best)}` : '最佳通關：尚無紀錄';
    overlayDesc.textContent = `將高塔穩定疊過 ${selectedRaceTarget}m 終點線並撐住 ${RULES.raceHoldSeconds} 秒即過關！挑戰最快通關時間。`;
  } else if (selectedMode === 'survival') {
    modeRecord.textContent =
      records.survivalBestMeters > 0
        ? `🏆 最佳高度：${records.survivalBestMeters.toFixed(1)}m`
        : '最佳高度：尚無紀錄';
    overlayDesc.textContent = `共有 ${RULES.survivalLives} 顆愛心，方塊掉出平台會扣 1 顆，在愛心歸零前盡可能疊到最高！`;
  } else {
    modeRecord.textContent =
      records.endlessBestMeters > 0
        ? `🏆 歷史最高：${records.endlessBestMeters.toFixed(1)}m`
        : '歷史最高：尚無紀錄';
    overlayDesc.textContent = '自由練習模式！沒有失敗限制，適合熟悉半格微調、塞方塊與重心平衡。';
  }
}

function showMenu(): void {
  screenState = 'menu';
  engine.setSoftDrop(false);
  engine.reset(engine.getSeed(), {
    mode: selectedMode,
    raceTargetMeters: selectedRaceTarget,
    maxLives: RULES.survivalLives,
  });
  lastNextKind = null;

  overlay.classList.remove('hidden');
  overlayBadge.textContent = '單人挑戰 · Phase 1.5';
  overlayBadge.className = 'badge';
  overlayTitle.textContent = 'TRICKY TOWER';
  overlaySubtitle.textContent = '物理疊高塔 · 奇巧高塔';

  modeSelector.classList.remove('hidden');
  resultPanel.classList.add('hidden');
  overlaySeedRow.classList.remove('hidden');
  btnMenu.classList.add('hidden');
  btnNewSeed.classList.add('hidden');
  btnStart.textContent = '開始蓋塔';
  inputSeed.value = engine.getSeed();

  updateModeSelectorUi();
  syncHud();
  needsIdleRedraw = true;
}

function showPause(): void {
  screenState = 'paused';
  engine.setSoftDrop(false);
  btnPause.textContent = '▶️';

  const snap = engine.getSnapshot(1);
  overlay.classList.remove('hidden');
  overlayBadge.textContent = getModeBadgeText(snap.mode, snap.raceTargetMeters);
  overlayBadge.className = 'badge';
  overlayTitle.textContent = '遊戲暫停';
  overlaySubtitle.textContent = '先喘口氣，高塔幫你扶著';
  overlayDesc.textContent = `目前高度 ${snap.heightMeters.toFixed(1)}m · 經過時間 ${formatTime(snap.elapsedSeconds)} · 已放 ${snap.placedCount} 塊。`;

  modeSelector.classList.add('hidden');
  resultPanel.classList.add('hidden');
  overlaySeedRow.classList.remove('hidden');
  btnNewSeed.classList.remove('hidden');
  btnMenu.classList.remove('hidden');
  btnStart.textContent = '繼續蓋塔';
  inputSeed.value = engine.getSeed();
  needsIdleRedraw = true;
}

function handleRoundEnd(status: 'won' | 'lost', snap: TowerSnapshot): void {
  screenState = 'result';
  btnPause.textContent = '⏸️';

  let isNewRecord = false;
  if (status === 'won' && snap.mode === 'race') {
    const key = String(snap.raceTargetMeters);
    const prev = records.raceBestSeconds[key];
    if (prev === undefined || snap.elapsedSeconds < prev) {
      records.raceBestSeconds[key] = snap.elapsedSeconds;
      saveRecords(records);
      isNewRecord = true;
    }
    sound.playVictory();
  } else if (status === 'lost' && snap.mode === 'survival') {
    if (snap.bestHeightMeters > records.survivalBestMeters) {
      records.survivalBestMeters = snap.bestHeightMeters;
      brokeRecordThisRound = true;
      saveRecords(records);
    }
    isNewRecord = brokeRecordThisRound && snap.bestHeightMeters > 0;
    sound.playGameOver();
  }

  overlay.classList.remove('hidden');
  modeSelector.classList.add('hidden');
  resultPanel.classList.remove('hidden');
  overlaySeedRow.classList.add('hidden');
  btnNewSeed.classList.remove('hidden');
  btnMenu.classList.remove('hidden');

  resultNewRecord.classList.toggle('hidden', !isNewRecord);

  if (status === 'won') {
    overlayBadge.textContent = `🏁 競速 ${snap.raceTargetMeters}m · 勝利`;
    overlayBadge.className = 'badge badge-win';
    overlayTitle.textContent = '挑戰成功！';
    overlaySubtitle.textContent = '穩穩站上終點線了！';
    overlayDesc.textContent = isNewRecord
      ? '太厲害了！你刷新了這個高度的最快通關紀錄！'
      : '想挑戰更快的秒數，或試試更高的終點線嗎？';

    res1Label.textContent = '通關時間';
    res1Val.textContent = formatTime(snap.elapsedSeconds);
    res2Label.textContent = '已放方塊';
    res2Val.textContent = `${snap.placedCount}`;
    res3Label.textContent = '掉落失誤';
    res3Val.textContent = `${snap.droppedCount}`;
  } else {
    overlayBadge.textContent = '❤️ 生存模式 · 結束';
    overlayBadge.className = 'badge badge-lose';
    overlayTitle.textContent = '高塔失守！';
    overlaySubtitle.textContent = '愛心已經全部用完了';
    overlayDesc.textContent = isNewRecord
      ? '雖然倒了，但你創下了生存模式的新高度紀錄！'
      : '再試一次，小心重心或用側面微推把方塊塞穩吧！';

    res1Label.textContent = '最高高度';
    res1Val.textContent = `${snap.bestHeightMeters.toFixed(1)}m`;
    res2Label.textContent = '撐過時間';
    res2Val.textContent = formatTime(snap.elapsedSeconds);
    res3Label.textContent = '已放方塊';
    res3Val.textContent = `${snap.placedCount}`;
  }

  btnStart.textContent = '再玩一次（同種子）';
  syncHud();
  needsIdleRedraw = true;
}

function startRound(useNewRandomSeed: boolean): void {
  const nextSeed = useNewRandomSeed
    ? createRandomSeed()
    : inputSeed.value.trim().toUpperCase() || engine.getSeed();

  engine.reset(nextSeed, {
    mode: selectedMode,
    raceTargetMeters: selectedRaceTarget,
    maxLives: RULES.survivalLives,
  });
  lastNextKind = null;
  brokeRecordThisRound = false;
  screenState = 'playing';
  overlay.classList.add('hidden');
  btnPause.textContent = '⏸️';
  syncHud();
}

function resumeRound(): void {
  if (screenState !== 'paused') return;
  screenState = 'playing';
  overlay.classList.add('hidden');
  btnPause.textContent = '⏸️';
}

function handlePauseKey(): void {
  if (screenState === 'playing') showPause();
  else if (screenState === 'paused') resumeRound();
  else if (screenState === 'menu') startRound(false);
  else if (screenState === 'result') startRound(false);
}

function syncHud(): void {
  const snap = engine.getSnapshot(1);

  hudModeBadge.textContent = getModeBadgeText(snap.mode, snap.raceTargetMeters);
  hudSeed.textContent = snap.seed;
  hudPlaced.textContent = String(snap.placedCount);
  hudDropped.textContent = String(snap.droppedCount);
  hudTimer.textContent = formatTime(snap.elapsedSeconds);

  if (snap.mode === 'race') {
    hudHeight.textContent = snap.heightMeters.toFixed(1);
    hudHeightUnit.textContent = `/ ${snap.raceTargetMeters}m`;
    cardTimer.classList.remove('hidden');
    cardLives.classList.add('hidden');
    cardDropped.classList.remove('hidden');
    hudBestLabel.textContent = '最快紀錄';
    const bestSec = records.raceBestSeconds[String(snap.raceTargetMeters)];
    hudBest.textContent = bestSec !== undefined ? formatTime(bestSec) : '--:--.-';
    hudBestUnit.textContent = '';
  } else if (snap.mode === 'survival') {
    hudHeight.textContent = snap.heightMeters.toFixed(1);
    hudHeightUnit.textContent = 'm';
    cardTimer.classList.add('hidden');
    cardLives.classList.remove('hidden');
    cardDropped.classList.add('hidden');
    hudLives.textContent = '❤️'.repeat(snap.lives) + '🖤'.repeat(Math.max(0, snap.maxLives - snap.lives));
    hudBestLabel.textContent = '最佳高度';
    const bestM = Math.max(records.survivalBestMeters, snap.bestHeightMeters);
    hudBest.textContent = bestM.toFixed(1);
    hudBestUnit.textContent = 'm';
  } else {
    hudHeight.textContent = snap.heightMeters.toFixed(1);
    hudHeightUnit.textContent = 'm';
    cardTimer.classList.add('hidden');
    cardLives.classList.add('hidden');
    cardDropped.classList.remove('hidden');
    hudBestLabel.textContent = '最高紀錄';
    const bestM = Math.max(records.endlessBestMeters, snap.bestHeightMeters);
    hudBest.textContent = bestM.toFixed(1);
    hudBestUnit.textContent = 'm';
  }

  if (snap.nextKind !== lastNextKind) {
    lastNextKind = snap.nextKind;
    TowerRenderer.renderNextPreview(nextCanvas, snap.nextKind);
  }
}

// 綁定模式選擇器事件（即時同步背景終點線與 HUD 預覽）
function previewSelectedMode(): void {
  engine.reset(engine.getSeed(), {
    mode: selectedMode,
    raceTargetMeters: selectedRaceTarget,
    maxLives: RULES.survivalLives,
  });
  lastNextKind = null;
  updateModeSelectorUi();
  syncHud();
  needsIdleRedraw = true;
}

modeTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    const mode = tab.dataset.mode as GameMode | undefined;
    if (!mode || mode === selectedMode) return;
    selectedMode = mode;
    previewSelectedMode();
  });
});

racePills.forEach((pill) => {
  pill.addEventListener('click', () => {
    const target = Number(pill.dataset.target);
    if (!Number.isFinite(target) || target === selectedRaceTarget) return;
    selectedRaceTarget = target;
    previewSelectedMode();
  });
});

// 綁定主按鈕事件
btnStart.addEventListener('click', () => {
  if (screenState === 'paused') resumeRound();
  else startRound(false);
});
btnNewSeed.addEventListener('click', () => startRound(true));
btnMenu.addEventListener('click', () => showMenu());
btnPause.addEventListener('click', () => {
  if (screenState === 'playing') showPause();
  else if (screenState === 'paused') resumeRound();
});
btnRestart.addEventListener('click', () => startRound(false));

btnSound.addEventListener('click', () => {
  const enabled = sound.toggle();
  btnSound.textContent = enabled ? '🔊' : '🔇';
});

btnGuides.addEventListener('click', () => {
  showGuides = !showGuides;
  btnGuides.classList.toggle('active', showGuides);
  needsIdleRedraw = true;
});

btnLowFx.addEventListener('click', () => {
  applyLowFx(!lowFx);
});

window.addEventListener('resize', () => {
  renderer.resize();
  needsIdleRedraw = true;
});

// 套用初始設定並顯示主選單
applyLowFx(lowFx);
showMenu();

// 固定時間步長主迴圈（待機／暫停時自動降頻渲染，大幅節省筆電 GPU）
let lastTime = performance.now();
let lastIdleRender = 0;
let accumulator = 0;

function loop(now: number): void {
  const frameDt = Math.min(MAX_FRAME_DT, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;

  input.update(frameDt);

  if (screenState === 'playing') {
    accumulator += frameDt;
    while (accumulator >= FIXED_DT) {
      engine.step(FIXED_DT);
      accumulator -= FIXED_DT;
      if (screenState !== 'playing') break;
    }
    syncHud();
    const alpha = screenState === 'playing' ? accumulator / FIXED_DT : 1;
    renderer.render(engine.getSnapshot(alpha), frameDt, { showGuides, lowFx });
  } else {
    // 待機／暫停／結算：省效能模式僅在必要時重繪；一般模式降至 ~12fps
    const shouldDraw = needsIdleRedraw || (!lowFx && now - lastIdleRender >= 85);
    if (shouldDraw) {
      renderer.render(engine.getSnapshot(1), lowFx ? 0 : Math.min(0.1, (now - lastIdleRender) / 1000), {
        showGuides,
        lowFx,
      });
      lastIdleRender = now;
      needsIdleRedraw = false;
    }
  }

  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
