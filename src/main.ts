import { isDeveloper, markPlayer, updateDeveloper } from './render/developer';
import { getPieceLocalBounds } from './core/pieces';
import { CloudSave } from './net/cloudSave';
import type { SavedRecords } from './net/profile';
import { loadSkin, saveGuestSkin, showSkins } from './render/skinPicker';
import { spellFlight } from './render/spellFlight';
import { setDeveloperUnlocks, guestCareer, countMatch, countSolo, recordPerformance, recordTuck, renderCareer } from './career';
import { showPodium } from './render/podium';
import { RemoteView } from './render/RemoteView';
import { showMedals } from './render/medals';
import { rankRound } from './net/ranking';
import './style.css';
import { BgmPlayer } from './audio/BgmPlayer';
import { SoundEngine } from './audio/SoundEngine';
import { challengeParams, getDailyChallenge, normalizeSeed, parseChallenge, type ChallengeConfig } from './core/challenge';
import {
  CONTROL,
  DARK_SPELL_META,
  FIXED_DT,
  LIGHT_SPELL_META,
  PIXELS_PER_METER,
  MAX_FRAME_DT,
  resolvePlatformChoice,
  RULES,
} from './core/constants';
import { createRandomSeed, isFunSeed } from './core/rng';
import { TowerEngine } from './core/TowerEngine';
import type {
  GameMode,
  HazardLevel,
  PieceKind,
  PlatformChoice,
  PlatformType,
  TowerSnapshot,
} from './core/types';
import { InputManager } from './input/InputManager';
import {
  assignKeybind,
  cloneDefaultKeybinds,
  formatKeyCode,
  KEYBIND_LABELS,
  loadKeybinds,
  RESERVED_KEY_CODES,
  saveKeybinds,
  type BindableAction,
  type KeybindMap,
} from './input/keybinds';
import {
  isGoogleUser,
  onAuthChange,
  signInWithGoogle,
  signOutUser,
  watchOwner,
  watchDeveloper,
  publishDeveloper,
} from './net/firebase';
import {
  fetchLeaderboard,
  getBaseBoardId,
  getBoardMeta,
  submitScore,
  type BaseBoardId,
  type LeaderboardEntry,
} from './net/leaderboard';
import { DEFAULT_TARGET_TROPHIES, MultiplayerManager } from './net/MultiplayerManager';
import {
  COMPACT_CROWN_FLAG,
  decodeCompactSnapshot,
  type MultiplayerMode,
  type RoomData,
  type RoomPlayer,
  type SpellEvent,
} from './net/types';
import { TowerRenderer } from './render/TowerRenderer';
import { createRoundScene, getCountedPieces, type RoundScene } from './render/roundScene';

const STORAGE_RECORDS_KEY = 'tricky_tower_records_v2';
const STORAGE_LOWFX_KEY = 'tricky_tower_low_fx_v1';
const STORAGE_NICK_KEY = 'tricky_tower_nickname_v1';
const STORAGE_SOUND_KEY = 'tricky_tower_sound_v1';
const STORAGE_GUIDES_KEY = 'tricky_tower_guides_v1';
const STORAGE_DAILY_KEY = 'tricky_tower_daily_v1';

type ScreenState =
  | 'menu'
  | 'playing'
  | 'paused'
  | 'result'
  | 'career'
  | 'leaderboard'
  | 'mp-lobby'
  | 'mp-room'
  | 'mp-countdown'
  | 'mp-spectating'
  | 'mp-settling'
  | 'mp-result';

interface OpponentView {
  card: HTMLElement;
  nameEl: HTMLElement;
  statEl: HTMLElement;
  pillEl: HTMLElement;
  canvas: HTMLCanvasElement;
  renderer: TowerRenderer;
  lastTimestamp: number;
  motion: RemoteView;
  drawUntil: number;
}

function getRequiredEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`找不到必要 DOM 元素: #${id}`);
  return el as T;
}

const appEl = getRequiredEl<HTMLElement>('app');
const canvas = getRequiredEl<HTMLCanvasElement>('game-canvas');
const nextCanvas = getRequiredEl<HTMLCanvasElement>('next-canvas');
const opponentsPanel = getRequiredEl<HTMLElement>('opponents-panel');
const countdownOverlay = getRequiredEl<HTMLElement>('countdown-overlay');
const countdownText = getRequiredEl<HTMLElement>('countdown-text');
const watchPrev = getRequiredEl<HTMLButtonElement>('watch-prev');
const watchNext = getRequiredEl<HTMLButtonElement>('watch-next');
const watchName = getRequiredEl<HTMLElement>('watch-name');
const watchStat = getRequiredEl<HTMLElement>('watch-stat');
const watchResult = getRequiredEl<HTMLElement>('watch-result');
const spectateBanner = getRequiredEl<HTMLElement>('spectate-banner');
const hazardBanner = getRequiredEl<HTMLElement>('hazard-banner');
const magicBanner = getRequiredEl<HTMLElement>('magic-banner');
const magicHud = getRequiredEl<HTMLElement>('magic-hud');
const magicCurses = getRequiredEl<HTMLElement>('magic-curses');
const btnCastLight = getRequiredEl<HTMLButtonElement>('btn-cast-light');
const btnCastDark = getRequiredEl<HTMLButtonElement>('btn-cast-dark');
const magicLightIcon = getRequiredEl<HTMLElement>('magic-light-icon');
const magicLightName = getRequiredEl<HTMLElement>('magic-light-name');
const magicLightDesc = getRequiredEl<HTMLElement>('magic-light-desc');
const magicDarkIcon = getRequiredEl<HTMLElement>('magic-dark-icon');
const magicDarkName = getRequiredEl<HTMLElement>('magic-dark-name');
const magicDarkDesc = getRequiredEl<HTMLElement>('magic-dark-desc');
const magicStatus = getRequiredEl<HTMLElement>('magic-status');
const hintMagic = getRequiredEl<HTMLElement>('hint-magic');
const touchCastLight = getRequiredEl<HTMLButtonElement>('touch-cast-light');
const touchCastDark = getRequiredEl<HTMLButtonElement>('touch-cast-dark');

// HUD 元素
const hudHeightLabel = getRequiredEl<HTMLElement>('hud-height-label');
const hudHeight = getRequiredEl<HTMLElement>('hud-height');
const hudHeightUnit = getRequiredEl<HTMLElement>('hud-height-unit');
const cardTimer = getRequiredEl<HTMLElement>('card-timer');
const hudTimer = getRequiredEl<HTMLElement>('hud-timer');
const cardLives = getRequiredEl<HTMLElement>('card-lives');
const hudLives = getRequiredEl<HTMLElement>('hud-lives');
const cardLaser = getRequiredEl<HTMLElement>('card-laser');
const hudLaser = getRequiredEl<HTMLElement>('hud-laser');
const hudBestLabel = getRequiredEl<HTMLElement>('hud-best-label');
const hudBest = getRequiredEl<HTMLElement>('hud-best');
const hudBestUnit = getRequiredEl<HTMLElement>('hud-best-unit');
const cardBest = getRequiredEl<HTMLElement>('card-best');
const hudPlaced = getRequiredEl<HTMLElement>('hud-placed');
const cardDropped = getRequiredEl<HTMLElement>('card-dropped');
const hudDropped = getRequiredEl<HTMLElement>('hud-dropped');
const hudSeedLabel = getRequiredEl<HTMLElement>('hud-seed-label');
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
const hazardRow = getRequiredEl<HTMLElement>('hazard-row');
const modeRecord = getRequiredEl<HTMLElement>('mode-record');
const dailyPanel = getRequiredEl<HTMLElement>('daily-panel');
const dailyDescription = getRequiredEl<HTMLElement>('daily-description');
const dailyResult = getRequiredEl<HTMLElement>('daily-result');
const btnDaily = getRequiredEl<HTMLButtonElement>('btn-daily');
const btnRollSeed = getRequiredEl<HTMLButtonElement>('btn-roll-seed');
const btnShare = getRequiredEl<HTMLButtonElement>('btn-share');
const btnFinishPractice = getRequiredEl<HTMLButtonElement>('btn-finish-practice');
const sharePanel = getRequiredEl<HTMLElement>('share-panel');
const shareLink = getRequiredEl<HTMLInputElement>('share-link');
const shareStatus = getRequiredEl<HTMLElement>('share-status');
const careerBack = getRequiredEl<HTMLButtonElement>('career-back');
const careerPanel = getRequiredEl<HTMLElement>('career-panel');
const btnCareer = getRequiredEl<HTMLButtonElement>('btn-career');
const preferences = getRequiredEl<HTMLDetailsElement>('preferences');
const playGuide = getRequiredEl<HTMLDetailsElement>('play-guide');

// 聯機面板元素
const mpLobbyPanel = getRequiredEl<HTMLElement>('mp-lobby-panel');
const mpRoomPanel = getRequiredEl<HTMLElement>('mp-room-panel');
const mpError = getRequiredEl<HTMLElement>('mp-error');
const inputNickname = getRequiredEl<HTMLInputElement>('input-nickname');
const inputRoomCode = getRequiredEl<HTMLInputElement>('input-room-code');
const roomCodeCopy = getRequiredEl<HTMLElement>('room-code-copy');
const roomCodeDisplay = getRequiredEl<HTMLElement>('room-code-display');
const roomCopyHint = getRequiredEl<HTMLElement>('room-copy-hint');
const mpHostConfig = getRequiredEl<HTMLElement>('mp-host-config');
const mpGuestConfig = getRequiredEl<HTMLElement>('mp-guest-config');
const mpRaceTargets = getRequiredEl<HTMLElement>('mp-race-targets');
const mpHazardRow = getRequiredEl<HTMLElement>('mp-hazard-row');
const roomPlayerCount = getRequiredEl<HTMLElement>('room-player-count');
const roomPlayerList = getRequiredEl<HTMLUListElement>('room-player-list');

// 帳號狀態列元素
const authGuest = getRequiredEl<HTMLElement>('auth-guest');
const authUser = getRequiredEl<HTMLElement>('auth-user');
const authAvatar = getRequiredEl<HTMLImageElement>('auth-avatar');
const authName = getRequiredEl<HTMLElement>('auth-name');
const btnGoogleLogin = getRequiredEl<HTMLButtonElement>('btn-google-login');
const btnGoogleLogout = getRequiredEl<HTMLButtonElement>('btn-google-logout');

// 排行榜元素
const leaderboardPanel = getRequiredEl<HTMLElement>('leaderboard-panel');
const lbStatus = getRequiredEl<HTMLElement>('lb-status');
const lbList = getRequiredEl<HTMLUListElement>('lb-list');
const lbTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.lb-tab'));
const lbHazardRow = getRequiredEl<HTMLElement>('lb-hazard-row');
const lbHazardPills = Array.from(document.querySelectorAll<HTMLButtonElement>('.lb-hazard-pill'));
const lbPlatformPills = Array.from(document.querySelectorAll<HTMLButtonElement>('.lb-platform-pill'));

// 結算元素
const resultPanel = getRequiredEl<HTMLElement>('result-panel');
const roundScenePanel = getRequiredEl<HTMLElement>('round-scene');
const roundSceneLabel = getRequiredEl<HTMLElement>('round-scene-label');
const roundSceneValue = getRequiredEl<HTMLElement>('round-scene-value');
const btnCloseRoundScene = getRequiredEl<HTMLButtonElement>('btn-close-round-scene');
const btnViewRoundScene = getRequiredEl<HTMLButtonElement>('btn-view-round-scene');
const resultNewRecord = getRequiredEl<HTMLElement>('result-new-record');
const resultGrid = getRequiredEl<HTMLElement>('result-grid');
const podium = getRequiredEl<HTMLElement>('podium');
const resultRanking = getRequiredEl<HTMLUListElement>('result-ranking');
const resultLbNote = getRequiredEl<HTMLElement>('result-lb-note');
const res1Label = getRequiredEl<HTMLElement>('res-1-label');
const res1Val = getRequiredEl<HTMLElement>('res-1-val');
const res2Label = getRequiredEl<HTMLElement>('res-2-label');
const res2Val = getRequiredEl<HTMLElement>('res-2-val');
const res3Label = getRequiredEl<HTMLElement>('res-3-label');
const res3Val = getRequiredEl<HTMLElement>('res-3-val');
const overlaySeedRow = getRequiredEl<HTMLElement>('overlay-seed-row');
const inputSeed = getRequiredEl<HTMLInputElement>('input-seed');

// 按鈕元素
const btnStart = getRequiredEl<HTMLButtonElement>('btn-start');
const btnMpStart = getRequiredEl<HTMLButtonElement>('btn-mp-start');
const btnMpNextRound = getRequiredEl<HTMLButtonElement>('btn-mp-next-round');
const btnMpBackRoom = getRequiredEl<HTMLButtonElement>('btn-mp-back-room');
const btnNewSeed = getRequiredEl<HTMLButtonElement>('btn-new-seed');
const btnMenu = getRequiredEl<HTMLButtonElement>('btn-menu');
const btnMultiplayer = getRequiredEl<HTMLButtonElement>('btn-multiplayer');
const btnLeaderboard = getRequiredEl<HTMLButtonElement>('btn-leaderboard');
const btnMpCreate = getRequiredEl<HTMLButtonElement>('btn-mp-create');
const btnMpJoin = getRequiredEl<HTMLButtonElement>('btn-mp-join');
const btnMpLeave = getRequiredEl<HTMLButtonElement>('btn-mp-leave');
const btnMpBackMenu = getRequiredEl<HTMLButtonElement>('btn-mp-back-menu');

const btnSound = getRequiredEl<HTMLButtonElement>('btn-sound');
const btnGuides = getRequiredEl<HTMLButtonElement>('btn-guides');
const btnLowFx = getRequiredEl<HTMLButtonElement>('btn-lowfx');
const btnPause = getRequiredEl<HTMLButtonElement>('btn-pause');
const btnRestart = getRequiredEl<HTMLButtonElement>('btn-restart');

const modeTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.mode-tab'));
const racePills = Array.from(document.querySelectorAll<HTMLButtonElement>('.race-pill'));
const hazardPills = Array.from(document.querySelectorAll<HTMLButtonElement>('.hazard-pill'));
const platformPills = Array.from(document.querySelectorAll<HTMLButtonElement>('.platform-pill'));
const soloMagicPills = Array.from(document.querySelectorAll<HTMLButtonElement>('.solo-magic-pill'));
const mpModeTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.mp-mode-tab'));
const mpRacePills = Array.from(document.querySelectorAll<HTMLButtonElement>('.mp-race-pill'));
const mpTrophyPills = Array.from(document.querySelectorAll<HTMLButtonElement>('.mp-trophy-pill'));
const mpHazardPills = Array.from(document.querySelectorAll<HTMLButtonElement>('.mp-hazard-pill'));
const mpPlatformPills = Array.from(document.querySelectorAll<HTMLButtonElement>('.mp-platform-pill'));
const mpMagicPills = Array.from(document.querySelectorAll<HTMLButtonElement>('.mp-magic-pill'));

/** 開發測試開關：網址帶 ?debugMagic=1 可於單人練習試玩魔法（按 B 立刻充能，黑魔打自己） */
const DEBUG_MAGIC = new URLSearchParams(window.location.search).get('debugMagic') === '1';
let magicBannerTimer: number | null = null;
let puzzleDropNoticeUntil = 0;

const sound = new SoundEngine(loadPreference(STORAGE_SOUND_KEY, true));
const bgm = new BgmPlayer();
const renderer = new TowerRenderer(canvas);
renderer.skin = loadSkin();
const opponentViews = new Map<string, OpponentView>();

let selectedMode: GameMode = 'race';
let selectedRaceTarget: number = RULES.raceTargets[0];
let selectedHazard: HazardLevel = 'normal';
let selectedPlatform: PlatformChoice = 'normal';
let screenState: ScreenState = 'menu';
interface Ceremony {
  uid: string;
  awardSeconds: number;
  name: string;
  startAt: number;
}

let roundScene: {
  ceremony?: Ceremony;
  reducedMotion: boolean;
  scene: RoundScene;
  snapshot: TowerSnapshot;
  startedAt: number;
  viewing: boolean;
  hold: boolean;
} | null = null;
let finishedLocalSnapshot: TowerSnapshot | null = null;
let retriedWithoutHost = false;
let showGuides = loadPreference(STORAGE_GUIDES_KEY, true);
let lowFx = loadPreference(STORAGE_LOWFX_KEY, matchMedia('(prefers-reduced-motion: reduce)').matches);
let lastNextKind: PieceKind | null = null;
let needsIdleRedraw = true;
let brokeRecordThisRound = false;
let landingStreak = 0;
const emoteStage = getRequiredEl<HTMLElement>('emote-stage');
const seenEmoteTs = new Map<string, number>();

function showEmoteBubble(senderName: string, emoji: string): void {
  const el = document.createElement('div');
  el.className = 'emote-bubble';
  el.innerHTML = `<span class="emote-icon">${escapeHtml(emoji)}</span><span>${escapeHtml(senderName)}</span>`;
  emoteStage.appendChild(el);
  while (emoteStage.children.length > 4) {
    emoteStage.firstElementChild?.remove();
  }
  window.setTimeout(() => el.remove(), 2150);
}

function syncRoomEmotes(room: RoomData): void {
  if (!room.emotes) return;
  const now = mp.getServerNow();
  for (const [uid, ev] of Object.entries(room.emotes)) {
    if (!ev || typeof ev.t !== 'number' || typeof ev.emoji !== 'string') continue;
    const prev = seenEmoteTs.get(uid) ?? 0;
    if (ev.t <= prev) continue;
    seenEmoteTs.set(uid, ev.t);
    // 僅顯示最近 5 秒內的新鮮表情，避免剛進房時重播舊紀錄
    if (Math.abs(now - ev.t) <= 5000) {
      const name = room.players?.[uid]?.name || ev.name || '玩家';
      showEmoteBubble(name, ev.emoji);
      sound.playEmotePop();
    }
  }
}
let cloud: CloudSave | null = null;
let records = loadRecords();
let activeDailyDate: string | null = null;

// 聯機與排行榜狀態追蹤
let activeRoundId = -1;
let lastCountdownDisplay = '';
let mpMenuOpenDuringMatch = false;
let currentBoard: BaseBoardId = 'race_15';
let currentBoardHazard: HazardLevel = 'normal';
let currentBoardPlatform: PlatformType = 'normal';
let currentAuthUid: string | null = null;
let stopOwner: (() => void) | undefined;
let developer = false;
let unlimited = false;
let soloMagicPractice = false;
const magicToggle = getRequiredEl<HTMLButtonElement>('owner-magic');

function isSoloMagicActive(): boolean {
  return DEBUG_MAGIC || unlimited || soloMagicPractice;
}

function syncOwnerTools(): void {
  getRequiredEl('owner-title').classList.toggle('hidden', !developer);
  getRequiredEl('owner-tools').classList.toggle('hidden', !developer);
  magicToggle.setAttribute('aria-pressed', String(unlimited));
  magicToggle.textContent = '單人無限魔法 · ' + (unlimited ? '開啟' : '關閉');
  if (screenState === 'menu') {
    dailyPanel.classList.toggle('hidden', isSoloMagicActive());
    btnStart.textContent = unlimited
      ? '開始練習（無限魔法）'
      : soloMagicPractice
        ? '開始練習（魔法練習）'
        : '開始練習';
  }
}

magicToggle.addEventListener('click', () => {
  if (!developer || screenState !== 'menu' || mp.isInRoom()) return;
  unlimited = !unlimited;
  syncOwnerTools();
  previewSelectedMode();
});

const mp = new MultiplayerManager({
  getSkin: () => renderer.skin,
  onConnection: online => appEl.classList.toggle('reconnecting', !online),
  onRoomUpdate: (room) => handleRoomUpdate(room),
  onSpellReceived: (event) => handleIncomingSpell(event),
  onError: (msg) => {
    showMpError(msg);
    if (screenState === 'mp-settling') spectateBanner.textContent = msg;
  },
});

const achievementToast = getRequiredEl<HTMLElement>('achievement-toast');
let achievementTimer: number | undefined;
const announcements = new Set<string>();

function announceAchievements(names: string[]): void {
  if (!names.length) return;
  for (const name of names) announcements.add(name);
  achievementToast.textContent = '成就解鎖　' + [...announcements].join(' · ');
  achievementToast.classList.remove('hidden');
  window.clearTimeout(achievementTimer);
  achievementTimer = window.setTimeout(() => {
    announcements.clear();
    achievementToast.classList.add('hidden');
  }, 2800);
}

function eligibleForAchievements(): boolean {
  const room = mp.getCurrentRoom();
  if (DEBUG_MAGIC) return false;
  if (isFunSeed(engine.getSnapshot(1).seed)) return false;
  return room ? (room.initialPlayers ?? Object.keys(room.players ?? {}).length) >= 2 : !engine.getConfig().magicEnabled;
}

const engine = new TowerEngine(
  undefined,
  {
    onMove: () => sound.playMove(),
    onRotate: () => sound.playRotate(),
    onLand: ({ x, y, hard, modifier, fallSpeed, tucked, sealed }) => {
      landingStreak++;
      if (sealed || tucked) sound.playCheer(sealed);
      if (tucked && eligibleForAchievements()) announceAchievements(recordTuck());
      if (modifier === 'rock') {
        sound.playRockSlam();
        renderer.emitLandingDust(x, y, CONTROL.hardDropSpeed);
        renderer.emitMagicBurst(x, y - 6, 'rgba(251, 191, 36, 0.9)', 24);
        renderer.triggerShake(7.5);
      } else {
        sound.playLand(hard, fallSpeed === CONTROL.softDropSpeed);
        renderer.emitLandingDust(x, y, fallSpeed);
      }
      if (landingStreak > 0 && landingStreak % 5 === 0) {
        const tier = Math.floor(landingStreak / 5);
        const label =
          landingStreak >= 20
            ? `${landingStreak} 連完美 👑`
            : landingStreak >= 15
              ? `${landingStreak} 連神手 🔥`
              : landingStreak >= 10
                ? `${landingStreak} 連穩 ✨`
                : `${landingStreak} 連穩！`;
        const color =
          landingStreak >= 20 ? '#fde047' : landingStreak >= 15 ? '#fb923c' : landingStreak >= 10 ? '#67e8f9' : '#bbf7d0';
        renderer.emitFloatingText(x, y - 14, label, color);
        sound.playStreakChime(tier);
      }
    },
    onSplash: x => {
      renderer.emitDropSplash(x);
      sound.playDrop();
    },
    onDrop: () => {
      landingStreak = 0;
      if (engine.getConfig().mode === 'puzzle') {
        puzzleDropNoticeUntil = performance.now() + 1500;
      }
    },
    onNewBest: (heightMeters) => {
      if (!mp.isInRoom()) {
        const cfg = engine.getConfig();
        if (cfg.magicEnabled || isFunSeed(engine.getSnapshot(1).seed)) return;
        if (cfg.mode === 'endless' && heightMeters > records.endlessBestMeters) {
          records.endlessBestMeters = heightMeters;
          brokeRecordThisRound = true;
          saveRecords(records);
        } else if (cfg.mode === 'survival' && heightMeters > records.survivalBestMeters) {
          records.survivalBestMeters = heightMeters;
          brokeRecordThisRound = true;
          saveRecords(records);
        }
      }
    },
    onHoldTick: () => sound.playHoldTick(),
    onRoundEnd: ({ status, snapshot }) => handleLocalRoundEnd(status, snapshot),
    onHazardEvent: ({ kind, phase }) => {
      if (phase === 'warning') {
        if (kind === 'wind') sound.playWindWarning();
        else if (kind === 'lightning') sound.playLightningWarning();
        else sound.playFogWarning();
      } else if (kind === 'lightning') {
        sound.playThunder();
        renderer.triggerShake(8.5);
      }
    },
    onMagicReady: () => {
      sound.playMagicReady();
    },
    onLightSpellCast: ({ spell, x, y }) => {
      sound.playSpellCall(false);
      sound.playLightSpell();
      const color =
        spell === 'vine'
          ? 'rgba(74, 222, 128, 0.95)'
          : spell === 'island'
            ? 'rgba(110, 231, 183, 0.95)'
            : spell === 'heal'
              ? 'rgba(251, 113, 133, 0.95)'
              : 'rgba(253, 224, 71, 0.95)';
      renderer.emitMagicBurst(x, y, color, spell === 'destroy' ? 28 : 20);
      const meta = LIGHT_SPELL_META[spell];
      showMagicBanner(`${meta.icon} 施放白魔法「${meta.name}」！`, 'light');
    },
    onRotateBlocked: () => {
      sound.playRotateBlocked();
      renderer.triggerShake(1.8);
    },
  },
  {
    mode: selectedMode,
    raceTargetMeters: selectedRaceTarget,
    maxLives: RULES.survivalLives,
    hazardLevel: selectedHazard,
    platformType: 'normal',
    magicEnabled: DEBUG_MAGIC,
  }
);

const input = new InputManager({
  onMove: (dir) => engine.moveHorizontal(dir),
  onRotate: (dir) => engine.rotate(dir),
  onSoftDropChange: (held) => engine.setSoftDrop(held),
  onHardDrop: () => engine.hardDrop(),
  onCastLight: () => handleCastLight(),
  onCastDark: () => handleCastDark(),
  onPause: () => handlePauseKey(),
  onConfirm: () => {
    if (!overlay.classList.contains('hidden') && !btnStart.classList.contains('hidden')) btnStart.click();
  },
  onRestart: () => restartSoloRound(),
  isPlaying: () => screenState === 'playing' && !mpMenuOpenDuringMatch,
});

function loadRecords(): SavedRecords {
  const fallback: SavedRecords = {
    endlessBestMeters: 0,
    survivalBestMeters: 0,
    puzzleBestBlocks: 0,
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
      puzzleBestBlocks:
        typeof parsed.puzzleBestBlocks === 'number' && Number.isFinite(parsed.puzzleBestBlocks)
          ? parsed.puzzleBestBlocks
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
  if (cloud) {
    cloud.add({ records: next });
    return;
  }
  try {
    localStorage.setItem(STORAGE_RECORDS_KEY, JSON.stringify(next));
  } catch {
    // 忽略儲存錯誤
  }
}

function loadPreference(key: string, fallback: boolean): boolean {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value === '1';
  } catch {
    return fallback;
  }
}

function savePreference(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // 儲存空間無法使用時仍可在本次遊玩調整設定。
  }
}

function applyLowFx(enabled: boolean): void {
  lowFx = enabled;
  appEl.classList.toggle('low-fx', enabled);
  btnLowFx.classList.toggle('active', enabled);
  btnLowFx.setAttribute('aria-pressed', String(enabled));
  renderer.setLowFx(enabled);
  needsIdleRedraw = true;
}

function syncPreferenceButtons(): void {
  btnSound.textContent = sound.isEnabled() ? '🔊' : '🔇';
  bgm.setMasterEnabled(sound.isEnabled());
  syncVolumeControls();
  btnSound.setAttribute('aria-pressed', String(sound.isEnabled()));
  btnGuides.classList.toggle('active', showGuides);
  btnGuides.setAttribute('aria-pressed', String(showGuides));
}

function loadNickname(): string {
  try {
    return localStorage.getItem(STORAGE_NICK_KEY) || '';
  } catch {
    return '';
  }
}

function saveNickname(name: string): void {
  try {
    localStorage.setItem(STORAGE_NICK_KEY, name);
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

function getHazardLabel(level: HazardLevel): string {
  if (level === 'chaos') return '⛈️ 狂暴';
  if (level === 'normal') return '🌪️ 標準';
  return '🌤️ 無干擾';
}

/** 選用隨機地形／隨機底座且未手動指定種子時，重開或重選應自動換新種子 */
function shouldAutoRollRandomSeed(): boolean {
  return (
    (selectedPlatform === 'procedural' || selectedPlatform === 'random') &&
    inputSeed.value.trim().length === 0
  );
}

function getPlatformLabel(type: PlatformChoice): string {
  if (type === 'narrow') return '🗼 狹窄';
  if (type === 'wide') return '🏟️ 寬廣';
  if (type === 'split') return '🌉 雙島';
  if (type === 'stepped') return '🪜 階梯';
  if (type === 'procedural') return '🏔️ 隨機地形';
  if (type === 'random') return '🎲 隨機';
  return '🏰 標準';
}

function getModeBadgeText(mode: GameMode, target: number): string {
  if (mode === 'race') return `🏁 競速 ${target}m`;
  if (mode === 'survival') return '❤️ 生存';
  if (mode === 'puzzle') return '🧩 益智';
  return '♾️ 無盡';
}

let activeChallengeTarget: ChallengeConfig | null = null;

function formatChallengeScore(mode: GameMode, score: number): string {
  if (mode === 'race') return formatTime(score);
  if (mode === 'puzzle') return `${Math.round(score)} 塊`;
  return `${score.toFixed(1)}m`;
}

function applyChallengeConfig(config: ChallengeConfig): void {
  selectedMode = config.mode;
  selectedRaceTarget = config.raceTargetMeters;
  selectedHazard = config.hazardLevel;
  selectedPlatform = config.platformType;
  inputSeed.value = config.seed;
  activeChallengeTarget = config.score !== undefined ? config : null;
}

function getDailyBest(date: string): number | null {
  if (cloud) return cloud.profile.daily[date] ?? null;
  try {
    const raw = localStorage.getItem(`${STORAGE_DAILY_KEY}_${date}`);
    const value = Number(raw);
    return raw !== null && Number.isFinite(value) && value >= 0 ? value : null;
  } catch {
    return null;
  }
}

function formatDailyScore(mode: GameMode, score: number): string {
  if (mode === 'race') return formatTime(score);
  if (mode === 'puzzle') return `${score} 塊`;
  return `${score.toFixed(1)}m`;
}

function updateDailyPanel(): void {
  const { date, config } = getDailyChallenge();
  const best = getDailyBest(date);
  const target = getModeBadgeText(config.mode, config.raceTargetMeters);
  const hazard = config.mode === 'puzzle' ? '' : ` · ${getHazardLabel(config.hazardLevel)}`;
  const record = best === null ? '' : ` · 最佳 ${formatDailyScore(config.mode, best)}`;
  dailyDescription.textContent = `${date.slice(4, 6)}/${date.slice(6)} · ${target} · ${getPlatformLabel(config.platformType)}${hazard}${record}`;
}

function updateDailyResult(snap: TowerSnapshot): void {
  if (!activeDailyDate) return;
  const score = snap.mode === 'race' ? snap.elapsedSeconds
    : snap.mode === 'puzzle' ? snap.puzzleScore : snap.bestHeightMeters;
  const previous = getDailyBest(activeDailyDate);
  const improved = previous === null || (snap.mode === 'race' ? score < previous : score > previous);
  if (improved) {
    try {
      if (cloud) cloud.add({ daily: { date: activeDailyDate, score, race: snap.mode === 'race' } });
      else localStorage.setItem(`${STORAGE_DAILY_KEY}_${activeDailyDate}`, String(score));
    } catch {
      dailyResult.textContent = `每日挑戰成績 ${formatDailyScore(snap.mode, score)}`;
      dailyResult.classList.remove('hidden');
      return;
    }
  }
  dailyResult.textContent = `${improved ? '每日挑戰新紀錄' : '每日挑戰最佳'} ${formatDailyScore(snap.mode, improved ? score : previous)}`;
  dailyResult.classList.remove('hidden');
}

function clearMpError(): void {
  mpError.textContent = '';
  mpError.classList.add('hidden');
}

function showMpError(msg: string): void {
  mpError.textContent = msg;
  mpError.classList.remove('hidden');
}

function hideAllOverlaySections(): void {
  modeSelector.classList.add('hidden');
  mpLobbyPanel.classList.add('hidden');
  mpRoomPanel.classList.add('hidden');
  careerPanel.classList.add('hidden');
  careerBack.classList.add('hidden');
  btnCareer.classList.add('hidden');
  leaderboardPanel.classList.add('hidden');
  resultPanel.classList.add('hidden');
  resultLbNote.classList.add('hidden');
  overlaySeedRow.classList.add('hidden');
  dailyPanel.classList.add('hidden');
  dailyResult.classList.add('hidden');
  preferences.classList.add('hidden');
  playGuide.classList.add('hidden');
  sharePanel.classList.add('hidden');
  shareLink.value = '';
  overlayDesc.classList.remove('hidden');

  btnStart.classList.add('hidden');
  btnMpStart.classList.add('hidden');
  btnMpNextRound.classList.add('hidden');
  btnMpBackRoom.classList.add('hidden');
  btnNewSeed.classList.add('hidden');
  btnFinishPractice.classList.add('hidden');
  btnViewRoundScene.classList.add('hidden');
  btnShare.classList.add('hidden');
  btnMenu.classList.add('hidden');
  btnMultiplayer.classList.add('hidden');
  btnLeaderboard.classList.add('hidden');
  btnMpLeave.classList.add('hidden');
  btnMpBackMenu.classList.add('hidden');
}

function updateModeSelectorUi(): void {
  modeTabs.forEach((tab) => {
    tab.classList.toggle('active', tab.dataset.mode === selectedMode);
  });
  racePills.forEach((pill) => {
    pill.classList.toggle('active', Number(pill.dataset.target) === selectedRaceTarget);
  });
  hazardPills.forEach((pill) => {
    pill.classList.toggle('active', pill.dataset.hazard === selectedHazard);
  });
  platformPills.forEach((pill) => {
    pill.classList.toggle('active', pill.dataset.platform === selectedPlatform);
  });
  soloMagicPills.forEach((pill) => {
    pill.classList.toggle('active', (pill.dataset.soloMagic === 'on') === soloMagicPractice);
  });

  raceTargetRow.classList.toggle('hidden', selectedMode !== 'race');
  // 益智模式不啟用自然災害，直接隱藏干擾選項
  hazardRow.classList.toggle('hidden', selectedMode === 'puzzle');

  if (selectedMode === 'race') {
    const best = records.raceBestSeconds[String(selectedRaceTarget)];
    modeRecord.textContent = best !== undefined ? `🏆 最佳通關：${formatTime(best)}` : '最佳通關：尚無紀錄';
    overlayDesc.textContent = `把高塔穩定疊過 ${selectedRaceTarget}m，連續穩住 ${RULES.raceHoldSeconds} 秒，再放上金色拱形蓋獲勝。`;
  } else if (selectedMode === 'survival') {
    modeRecord.textContent =
      records.survivalBestMeters > 0
        ? `🏆 最佳高度：${records.survivalBestMeters.toFixed(1)}m`
        : '最佳高度：尚無紀錄';
    overlayDesc.textContent = `共有 ${RULES.survivalLives} 顆愛心，方塊掉出平台會扣 1 顆，在愛心歸零前盡可能疊到最高！`;
  } else if (selectedMode === 'puzzle') {
    modeRecord.textContent =
      records.puzzleBestBlocks > 0
        ? `🏆 最多放置：${records.puzzleBestBlocks} 塊`
        : '最多放置：尚無紀錄';
    overlayDesc.textContent = `雷射線從 ${RULES.puzzleStartMeters}m 緩降。每掉一塊，線立刻下降最多 ${RULES.puzzleDropPenaltyMeters}m，降到塔頂就停。放好的新方塊超線就結算，比比誰在線下塞得更多。`;
  } else {
    modeRecord.textContent =
      records.endlessBestMeters > 0
        ? `🏆 歷史最高：${records.endlessBestMeters.toFixed(1)}m`
        : '歷史最高：尚無紀錄';
    overlayDesc.textContent = '自由練習模式！沒有失敗限制，適合熟悉半格微調、塞方塊與重心平衡。';
  }
  if (screenState === 'menu' && activeChallengeTarget?.score !== undefined) {
    const matchesCurrent =
      normalizeSeed(inputSeed.value) === activeChallengeTarget.seed &&
      selectedMode === activeChallengeTarget.mode &&
      selectedPlatform === activeChallengeTarget.platformType &&
      (selectedMode !== 'race' || selectedRaceTarget === activeChallengeTarget.raceTargetMeters);
    if (matchesCurrent) {
      const who = activeChallengeTarget.challenger ? `來自 ${activeChallengeTarget.challenger} 的` : '好友';
      const targetText = formatChallengeScore(activeChallengeTarget.mode, activeChallengeTarget.score);
      modeRecord.textContent = `🔥 ${who}速度挑戰 · 目標超越 ${targetText}`;
    }
  }
}

function clearOpponents(): void {
  renderer.rivals = [];
  appEl.querySelectorAll('.spell-flight').forEach(orb => orb.remove());
  opponentsPanel.innerHTML = '';
  opponentViews.clear();
  opponentsPanel.classList.add('hidden');
}

let watched: { uid: string; timestamp: number; motion: RemoteView } | null = null;
let lastMiniDraw = 0;

function updateSpectator(room: RoomData, direction = 0): void {
  if (screenState !== 'mp-spectating' || room.winnerId || room.status !== 'playing') return;
  const candidates = getSortedPlayers(room).filter(p =>
    p.uid !== mp.getUid() && !p.disconnectedAt && room.snapshots?.[p.uid]?.st === 0);
  const current = candidates.findIndex(p => p.uid === watched?.uid);
  const index = current < 0 ? 0 : (current + direction + candidates.length) % candidates.length;
  const player = candidates[index];
  watchPrev.disabled = watchNext.disabled = candidates.length < 2;
  if (!player) {
    watched = null;
    markPlayer(watchName, '');
    watchName.textContent = '等待其他玩家';
    watchStat.textContent = '正在同步回合狀態…';
    return;
  }
  const data = room.snapshots![player.uid];
  const name = `觀戰 ${index + 1}/${candidates.length} · ${player.name}`;
  markPlayer(watchName, player.uid);
  if (watchName.textContent !== name) watchName.textContent = name;
  const switched = watched?.uid !== player.uid;
  if (!switched && watched?.timestamp === data.t) return;
  const platform = room.activePlatformType ??
    resolvePlatformChoice(room.platformType ?? 'normal', room.seed, String(room.roundId || 0));
  const snapshot = decodeCompactSnapshot(data, room.mode, room.raceTargetMeters, platform, room.seed);
  const motion = !switched && watched ? watched.motion : new RemoteView();
  motion.push(snapshot, performance.now());
  watched = { uid: player.uid, timestamp: data.t, motion };
  watchStat.textContent = room.mode === 'puzzle'
    ? `有效 ${snapshot.puzzleScore} 塊 · 雷射線 ${snapshot.puzzleLaserMeters.toFixed(1)} m`
    : `❤️ × ${snapshot.lives} · 塔高 ${snapshot.heightMeters.toFixed(1)} m`;
  const hazard = snapshot.hazard;
  if (hazard.kind) {
    const title = { wind: '陣風', lightning: '落雷', fog: '濃霧' }[hazard.kind];
    watchStat.textContent += ` · ${title}${hazard.phase === 'warning' ? '預警' : ''}`;
  }
}

function cycleSpectator(direction: number): void {
  const room = mp.getCurrentRoom();
  if (room && !mpMenuOpenDuringMatch) updateSpectator(room, direction);
}

watchPrev.addEventListener('click', () => cycleSpectator(-1));
watchNext.addEventListener('click', () => cycleSpectator(1));
window.addEventListener('keydown', event => {
  if (screenState !== 'mp-spectating' || mpMenuOpenDuringMatch || event.defaultPrevented ||
      event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
  const left = event.code === 'ArrowLeft' || event.code === 'KeyA';
  if (!left && event.code !== 'ArrowRight' && event.code !== 'KeyD') return;
  event.preventDefault();
  if (!event.repeat) cycleSpectator(left ? -1 : 1);
});

function stopSpectating(): void {
  watched = null;
  appEl.classList.remove('watching');
}

function hideSpectateBanner(): void {
  stopSpectating();
  spectateBanner.classList.add('hidden');
  spectateBanner.textContent = '';
  hazardBanner.classList.add('hidden');
  hazardBanner.textContent = '';
  magicBanner.classList.add('hidden');
  magicBanner.textContent = '';
  if (magicBannerTimer !== null) {
    window.clearTimeout(magicBannerTimer);
    magicBannerTimer = null;
  }
}

function showMagicBanner(text: string, variant: 'light' | 'dark'): void {
  magicBanner.textContent = text;
  magicBanner.className = `magic-banner is-${variant}`;
  if (magicBannerTimer !== null) {
    window.clearTimeout(magicBannerTimer);
  }
  magicBannerTimer = window.setTimeout(() => {
    magicBanner.classList.add('hidden');
    magicBannerTimer = null;
  }, 2400);
}

function handleCastLight(): void {
  if (screenState !== 'playing' || mpMenuOpenDuringMatch) return;
  const cast = engine.castLightSpell();
  if (cast && unlimited && !mp.isInRoom()) engine.grantDebugMagic();
  if (cast && mp.isInRoom()) {
    mp.publishSnapshot(engine.getSnapshot(1), true);
  }
}

function handleCastDark(): void {
  if (screenState !== 'playing' || mpMenuOpenDuringMatch) return;
  const snap = engine.getSnapshot(1);
  if (!snap.magic.enabled || !snap.magic.darkEnabled || !snap.magic.ready || !snap.magic.darkSpell) {
    return;
  }

  // 多人模式：確認有可攻擊對手才消耗魔力
  if (mp.isInRoom()) {
    const room = mp.getCurrentRoom();
    const myUid = mp.getUid();
    const players = room?.players ? Object.values(room.players) : [];
    const hasOpponent = players.some((p) => {
      if (p.uid === myUid || p.disconnectedAt) return false;
      const s = room?.snapshots?.[p.uid];
      return !s || s.st !== 2;
    });
    if (!hasOpponent) {
      // 房裡只有自己 1 人練習時，直接把黑魔法套用在自己身上方便測試效果
      if (players.length <= 1) {
        const spell = engine.castDarkSpell();
        if (!spell) return;
        sound.playSpellCall(true);
        engine.receiveDarkSpell(spell);
        sound.playDarkSpellHit();
        renderer.triggerShake(4.5);
        mp.publishSnapshot(engine.getSnapshot(1), true);
        const meta = DARK_SPELL_META[spell];
        showMagicBanner(`${meta.icon} [單人練習] 自己中了「${meta.name}」！`, 'dark');
        return;
      }
      showMagicBanner('🔮 目前沒有可攻擊的對手！', 'dark');
      return;
    }
    const spell = engine.castDarkSpell();
    if (!spell) return;
    const sent = mp.sendDarkSpell(spell);
    sound.playSpellCall(true);
    sound.playDarkSpellCast();
    const meta = DARK_SPELL_META[spell];
    if (sent) {
      if (!lowFx) spellFlight(appEl, opponentViews.get(sent.targetUid)?.card, meta.icon, false);
      showMagicBanner(`${meta.icon} 已對「${sent.targetName}」施放「${meta.name}」！`, 'dark');
    }
    return;
  }

  // 單人魔法練習／測試模式：黑魔法直接套用在自己身上方便試手感
  if (isSoloMagicActive()) {
    const spell = engine.castDarkSpell();
    if (!spell) return;
    sound.playSpellCall(true);
    engine.receiveDarkSpell(spell);
    if (unlimited) engine.grantDebugMagic();
    sound.playDarkSpellHit();
    renderer.triggerShake(4.5);
    const meta = DARK_SPELL_META[spell];
    const tag = DEBUG_MAGIC || unlimited ? '[測試]' : '[練習]';
    showMagicBanner(`${meta.icon} ${tag} 自己中了「${meta.name}」！`, 'dark');
  }
}

function handleIncomingSpell(event: SpellEvent): void {
  if (screenState !== 'playing') return;
  engine.receiveDarkSpell(event.spell);
  sound.playDarkSpellHit();
  renderer.triggerShake(4.5);
  const meta = DARK_SPELL_META[event.spell];
  if (!lowFx) spellFlight(appEl, opponentViews.get(event.from)?.card, meta.icon, true);
  showMagicBanner(`⚠️ 受到「${event.fromName}」的 ${meta.icon} ${meta.name}！`, 'dark');
}

function showMenu(): void {
  clearRoundScene();
  screenState = 'menu';
  activeDailyDate = null;
  mpMenuOpenDuringMatch = false;
  activeRoundId = -1;
  countdownOverlay.classList.add('hidden');
  hideSpectateBanner();
  clearOpponents();
  clearMpError();

  input.clearHeld();

  hideAllOverlaySections();
  overlay.classList.remove('hidden');
  overlayBadge.textContent = '開始練習 · 多人聯機';
  overlayBadge.className = 'badge';
  overlayTitle.textContent = 'TRICKY TOWER';
  overlaySubtitle.textContent = '物理疊高塔 · 奇巧高塔';

  modeSelector.classList.remove('hidden');
  overlaySeedRow.classList.remove('hidden');
  btnStart.classList.remove('hidden');
  btnStart.textContent = '開始練習';
  btnMultiplayer.classList.remove('hidden');
  btnCareer.classList.remove('hidden');
  btnLeaderboard.classList.remove('hidden');
  btnRestart.classList.remove('hidden');
  preferences.classList.remove('hidden');
  playGuide.classList.remove('hidden');
  syncOwnerTools();
  if (!isSoloMagicActive()) {
    updateDailyPanel();
    dailyPanel.classList.remove('hidden');
  }
  previewSelectedMode(shouldAutoRollRandomSeed());
}

function showCareer(): void {
  screenState = 'career';
  hideAllOverlaySections();
  overlayBadge.textContent = cloud ? 'Google 帳號' : '本機紀錄';
  overlayBadge.className = 'badge';
  overlayTitle.textContent = '戰績與成就';
  overlaySubtitle.textContent = cloud?.status ?? '訪客紀錄保存在本機，登入 Google 可同步成就';
  overlayDesc.classList.add('hidden');
  btnMpBackMenu.classList.remove('hidden');
  careerPanel.classList.remove('hidden');
  careerBack.classList.remove('hidden');
  renderCareerPanel();
  overlay.querySelector('.overlay-card')?.scrollTo(0, 0);
  careerBack.focus({ preventScroll: true });
}

function renderCareerPanel(): void {
  const times = RULES.raceTargets.flatMap(target => {
    const seconds = records.raceBestSeconds[String(target)];
    return seconds === undefined ? [] : [`${target} m　${formatTime(seconds)}`];
  });
  renderCareer(careerPanel, {
    race: times.join('\n') || '—',
    puzzle: records.puzzleBestBlocks ? `${records.puzzleBestBlocks} 塊` : '—',
    survival: records.survivalBestMeters ? `${records.survivalBestMeters.toFixed(1)} m` : '—',
    endless: records.endlessBestMeters ? `${records.endlessBestMeters.toFixed(1)} m` : '—',
  });
  showSkins(careerPanel, renderer.skin, skin => {
    if (cloud) cloud.add({ skin });
    else saveGuestSkin(skin);
    renderer.skin = skin;
    lastNextKind = null;
    needsIdleRedraw = true;
    syncHud();
  });
  if (cloud?.canImport) {
    const stats = guestCareer();
    const best = loadRecords();
    if (!stats.tuck && !stats.cleanRace && !stats.puzzleBlocks && !stats.survivalHeight &&
        !Object.values(stats.solo).some(Boolean) && !Object.values(stats.rounds).some(Boolean) &&
        !best.puzzleBestBlocks && !best.endlessBestMeters && !best.survivalBestMeters &&
        !Object.keys(best.raceBestSeconds).length) return;
    const button = document.createElement('button');
    button.className = 'btn btn-secondary';
    button.textContent = '合併這台裝置的訪客紀錄';
    const account = cloud;
    button.onclick = () => {
      if (cloud !== account || !confirm('要將本機訪客戰績、最佳成績和成就合併至「' + authName.textContent +
        '」嗎？場次與獎盃會累加，保留訪客原檔。每台裝置限合併一次。')) return;
      account.importGuest({ stats, records: best });
      refreshProfile();
    };
    careerPanel.prepend(button);
  }
}

function showLeaderboard(
  initialBoard?: BaseBoardId,
  initialHazard?: HazardLevel,
  initialPlatform?: PlatformType
): void {
  clearRoundScene();
  screenState = 'leaderboard';
  clearMpError();
  hideAllOverlaySections();

  overlay.classList.remove('hidden');
  overlayBadge.textContent = '🏆 全球排行榜 · Top 20';
  overlayBadge.className = 'badge';
  overlayTitle.textContent = '排行榜';
  overlaySubtitle.textContent = '依模式、干擾強度與底座形狀分別計算排名';
  overlayDesc.classList.add('hidden');

  leaderboardPanel.classList.remove('hidden');
  btnMpBackMenu.classList.remove('hidden');

  currentBoard = initialBoard ?? getBaseBoardId(selectedMode, selectedRaceTarget) ?? 'race_15';
  currentBoardHazard = initialHazard ?? selectedHazard;
  currentBoardPlatform =
    initialPlatform ??
    (selectedPlatform === 'random' ? engine.getSnapshot(1).platformType : selectedPlatform);
  void loadLeaderboardBoard(currentBoard, currentBoardHazard, currentBoardPlatform);
  needsIdleRedraw = true;
}

async function loadLeaderboardBoard(
  boardId: BaseBoardId,
  hazardLevel: HazardLevel,
  platformType: PlatformType
): Promise<void> {
  currentBoard = boardId;
  currentBoardHazard = hazardLevel;
  currentBoardPlatform = platformType;
  const isPuzzle = boardId === 'puzzle';
  lbTabs.forEach((tab) => tab.classList.toggle('active', tab.dataset.board === boardId));
  lbHazardRow.classList.toggle('hidden', isPuzzle);
  lbHazardPills.forEach((pill) =>
    pill.classList.toggle('active', pill.dataset.lbHazard === hazardLevel)
  );
  lbPlatformPills.forEach((pill) =>
    pill.classList.toggle('active', pill.dataset.lbPlatform === platformType)
  );
  lbList.innerHTML = '';
  lbStatus.textContent = '載入排行榜中…';
  lbStatus.classList.remove('hidden');

  try {
    const entries = await fetchLeaderboard(boardId, isPuzzle ? 'off' : hazardLevel, platformType, 20);
    if (
      currentBoard !== boardId ||
      currentBoardHazard !== hazardLevel ||
      currentBoardPlatform !== platformType
    ) {
      return;
    }

    if (entries.length === 0) {
      const platLabel = getPlatformLabel(platformType);
      const label = isPuzzle
        ? `${getBoardMeta(boardId).label} · ${platLabel}`
        : `${getBoardMeta(boardId).label} · ${getHazardLabel(hazardLevel)} · ${platLabel}`;
      lbStatus.textContent = `「${label}」還沒有紀錄，快來當第一名！`;
      return;
    }

    lbStatus.classList.add('hidden');
    renderLeaderboardEntries(entries, boardId);
  } catch {
    if (
      currentBoard !== boardId ||
      currentBoardHazard !== hazardLevel ||
      currentBoardPlatform !== platformType
    ) {
      return;
    }
    lbStatus.textContent = '讀取排行榜失敗，請稍後再試。';
  }
}

function formatBoardValue(boardId: BaseBoardId, value: number): string {
  if (boardId.startsWith('race_')) return formatTime(value);
  if (boardId === 'puzzle') return `${Math.round(value)} 塊`;
  return `${value.toFixed(1)}m`;
}

function formatRecordDate(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '';
  const d = new Date(ts);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d.getFullYear() !== now.getFullYear()) {
    return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
  }
  return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function renderLeaderboardEntries(entries: LeaderboardEntry[], boardId: BaseBoardId): void {
  lbList.innerHTML = '';
  entries.forEach((entry, idx) => {
    const li = document.createElement('li');
    if (idx === 0) li.classList.add('is-winner');
    if (currentAuthUid && entry.uid === currentAuthUid) li.classList.add('is-me');

    const medal = idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`;
    const isMe = currentAuthUid && entry.uid === currentAuthUid ? '（你）' : '';
    const avatarHtml = entry.photo
      ? `<img class="lb-avatar" src="${escapeHtml(entry.photo)}" alt="" referrerpolicy="no-referrer" />`
      : '<span class="lb-avatar" aria-hidden="true"></span>';
    const dateText = formatRecordDate(entry.updatedAt);
    const seedHtml = entry.seed
      ? `<button class="lb-seed-btn" type="button" data-lb-seed="${escapeHtml(entry.seed)}" title="點擊帶入此種子並挑戰同張圖">#${escapeHtml(entry.seed)}</button>`
      : '';

    li.innerHTML = `<span class="lb-player"><span>${medal}</span>${avatarHtml}<span class="lb-info"><span class="lb-name">${escapeHtml(entry.name + isMe)}</span>${dateText ? `<span class="lb-date">${dateText}</span>` : ''}</span></span><span class="lb-right"><span class="pl-meta">${formatBoardValue(boardId, entry.value)}</span>${seedHtml}</span>`;

    markPlayer(li.querySelector<HTMLElement>('.lb-name')!, entry.uid);
    const seedBtn = li.querySelector<HTMLButtonElement>('.lb-seed-btn');
    if (seedBtn && entry.seed) {
      const targetSeed = entry.seed;
      seedBtn.addEventListener('click', () => {
        if (boardId === 'race_15') {
          selectedMode = 'race';
          selectedRaceTarget = 15;
        } else if (boardId === 'race_25') {
          selectedMode = 'race';
          selectedRaceTarget = 25;
        } else if (boardId === 'race_40') {
          selectedMode = 'race';
          selectedRaceTarget = 40;
        } else if (boardId === 'survival') {
          selectedMode = 'survival';
        } else if (boardId === 'puzzle') {
          selectedMode = 'puzzle';
        }
        if (boardId !== 'puzzle') {
          selectedHazard = currentBoardHazard;
        }
        selectedPlatform = currentBoardPlatform;
        inputSeed.value = normalizeSeed(targetSeed);
        showMenu();
      });
    }

    lbList.appendChild(li);
  });
}

function syncPersonalBestGuide(): void {
  if (mp.isInRoom() || isSoloMagicActive()) {
    renderer.personalBestMeters = null;
    return;
  }
  const cfg = engine.getConfig();
  if (cfg.mode === 'survival' && records.survivalBestMeters > 0) {
    renderer.personalBestMeters = records.survivalBestMeters;
  } else if (cfg.mode === 'endless' && records.endlessBestMeters > 0) {
    renderer.personalBestMeters = records.endlessBestMeters;
  } else {
    renderer.personalBestMeters = null;
  }
}

function showMpLobby(): void {
  renderer.personalBestMeters = null;
  clearRoundScene();
  screenState = 'mp-lobby';
  mpMenuOpenDuringMatch = false;
  countdownOverlay.classList.add('hidden');
  hideSpectateBanner();
  clearOpponents();
  clearMpError();

  hideAllOverlaySections();
  overlay.classList.remove('hidden');
  overlayBadge.textContent = '🌐 線上聯機 · 2～4 人';
  overlayBadge.className = 'badge';
  overlayTitle.textContent = '多人對戰大廳';
  overlaySubtitle.textContent = '透過 Firebase Realtime Database 即時同步';
  overlayDesc.classList.add('hidden');

  mpLobbyPanel.classList.remove('hidden');
  btnMpBackMenu.classList.remove('hidden');

  if (!inputNickname.value) {
    inputNickname.value = loadNickname();
  }
  needsIdleRedraw = true;
}

function showMpRoom(room: RoomData): void {
  clearRoundScene();
  screenState = 'mp-room';
  mpMenuOpenDuringMatch = false;
  countdownOverlay.classList.add('hidden');
  hideSpectateBanner();
  clearOpponents();

  hideAllOverlaySections();
  overlay.classList.remove('hidden');
  overlayBadge.textContent = mp.isHost() ? '👑 你是房主' : '🌐 等待房主開始';
  overlayBadge.className = 'badge';
  preferences.classList.remove('hidden');
  overlayTitle.textContent = '錦標賽等待室';
  overlaySubtitle.textContent = '每回合第 1 名 +3🏆、第 2 名 +2🏆、第 3 名 +1🏆';
  overlayDesc.classList.add('hidden');

  mpRoomPanel.classList.remove('hidden');
  roomCodeDisplay.textContent = room.code;

  const isHost = mp.isHost();
  mpHostConfig.classList.toggle('hidden', !isHost);
  mpGuestConfig.classList.toggle('hidden', isHost);

  const isRotate = room.rotateModes ?? true;
  const targetTrophies = room.targetTrophies ?? DEFAULT_TARGET_TROPHIES;
  const roomHazard: HazardLevel = room.hazardLevel ?? 'normal';
  const roomPlatform: PlatformChoice = room.platformType ?? 'normal';
  const roomMagic = room.magicEnabled !== false;
  const isPuzzleOnly = !isRotate && room.mode === 'puzzle';
  if (isHost) {
    mpModeTabs.forEach((tab) => {
      const m = tab.dataset.mpMode;
      const active = isRotate ? m === 'rotate' : m === room.mode;
      tab.classList.toggle('active', active);
    });
    mpRaceTargets.classList.toggle('hidden', isRotate || room.mode !== 'race');
    mpHazardRow.classList.toggle('hidden', isPuzzleOnly);
    mpRacePills.forEach((pill) =>
      pill.classList.toggle('active', Number(pill.dataset.mpTarget) === room.raceTargetMeters)
    );
    mpTrophyPills.forEach((pill) =>
      pill.classList.toggle('active', Number(pill.dataset.mpTrophy) === targetTrophies)
    );
    mpHazardPills.forEach((pill) =>
      pill.classList.toggle('active', pill.dataset.mpHazard === roomHazard)
    );
    mpPlatformPills.forEach((pill) =>
      pill.classList.toggle('active', pill.dataset.mpPlatform === roomPlatform)
    );
    mpMagicPills.forEach((pill) =>
      pill.classList.toggle('active', (pill.dataset.mpMagic === 'on') === roomMagic)
    );
    btnMpStart.classList.remove('hidden');
    const count = room.players ? Object.keys(room.players).length : 0;
    btnMpStart.textContent = count >= 2 ? `開始錦標賽（${count} 人）` : '1 人先開局練習';
  } else {
    const modeText = isRotate ? '🏆 三模式輪換' : getModeBadgeText(room.mode, room.raceTargetMeters);
    const hazText = isPuzzleOnly ? '' : ` · ${getHazardLabel(roomHazard)}`;
    const magicText = roomMagic ? ' · 🪄 魔法開' : ' · 🚫 無魔法';
    mpGuestConfig.textContent = `${modeText} · ${targetTrophies}🏆 · ${getPlatformLabel(roomPlatform)}${hazText}${magicText}`;
  }

  btnMpLeave.classList.remove('hidden');

  renderRoomPlayerList(room);
  syncHud();
  needsIdleRedraw = true;
}

function renderRoomPlayerList(room: RoomData): void {
  const players = getSortedPlayers(room);
  const myUid = mp.getUid();
  const target = room.targetTrophies ?? DEFAULT_TARGET_TROPHIES;
  roomPlayerCount.textContent = `${players.length} / 4`;
  roomPlayerList.innerHTML = '';

  for (const p of players) {
    const li = document.createElement('li');
    if (p.uid === myUid) li.classList.add('is-me');
    const host = p.uid === room.hostId ? '🏠 ' : '';
    const meTag = p.uid === myUid ? '（你）' : '';
    const cups = room.trophies?.[p.uid] ?? 0;
    li.innerHTML = `<span>${escapeHtml(host + p.name + meTag)}</span><span class="pl-meta">🏆 ${cups} / ${target}</span>`;
    markPlayer(li.querySelector('span')!, p.uid);
    roomPlayerList.appendChild(li);
  }
}

function showSoloPause(): void {
  screenState = 'paused';
  input.clearHeld();
  btnPause.textContent = '▶️';

  const snap = engine.getSnapshot(1);
  hideAllOverlaySections();
  overlay.classList.remove('hidden');
  overlayBadge.textContent = getModeBadgeText(snap.mode, snap.raceTargetMeters);
  overlayBadge.className = 'badge';
  overlayTitle.textContent = '遊戲暫停';
  overlaySubtitle.textContent = `種子 ${snap.seed}`;
  overlayDesc.textContent = `目前高度 ${snap.heightMeters.toFixed(1)}m · 經過時間 ${formatTime(snap.elapsedSeconds)} · 已放 ${snap.placedCount} 塊 · 掉落 ${snap.droppedCount} 塊`;

  btnStart.classList.remove('hidden');
  btnStart.textContent = '繼續練習';
  btnNewSeed.classList.remove('hidden');
  btnFinishPractice.classList.toggle('hidden', snap.mode !== 'endless');
  btnMenu.classList.remove('hidden');
  btnShare.classList.toggle('hidden', snap.magic.enabled);
  preferences.classList.remove('hidden');
  playGuide.classList.remove('hidden');
  if (!document.hidden) btnStart.focus({ preventScroll: true });
  syncHud();
  needsIdleRedraw = true;
}

function toggleMpMatchMenu(): void {
  if (!mp.isInRoom()) return;
  if (screenState !== 'playing' && screenState !== 'mp-spectating' && screenState !== 'mp-settling') return;

  mpMenuOpenDuringMatch = !mpMenuOpenDuringMatch;
  if (mpMenuOpenDuringMatch) {
    input.clearHeld();
    hideAllOverlaySections();
    overlay.classList.remove('hidden');
    overlayBadge.textContent = `🌐 房號 ${mp.getCurrentRoom()?.code ?? '----'}`;
    overlayBadge.className = 'badge';
    preferences.classList.remove('hidden');
    const watching = screenState === 'mp-spectating';
    const settling = screenState === 'mp-settling';
    overlayTitle.textContent = settling ? '正在同步結算' : '對戰進行中';
    overlaySubtitle.textContent = settling ? '等待房主確認本回合成績' : '聯機對戰不會暫停物理模擬喔';
    overlayDesc.textContent = settling
      ? '同步完成後會顯示名次與獎盃。'
      : watching ? '使用左右方向鍵或畫面按鈕切換觀戰對象。' : '按下「返回對戰」繼續蓋塔，或選擇離開目前房間。';
    btnStart.classList.remove('hidden');
    btnStart.textContent = watching ? '返回觀戰' : '返回對戰';
    btnMpLeave.classList.remove('hidden');
  } else {
    overlay.classList.add('hidden');
    canvas.focus({ preventScroll: true });
  }
}

function getSubmittableScore(
  status: 'won' | 'lost',
  snap: TowerSnapshot
): {
  boardId: BaseBoardId;
  hazardLevel: HazardLevel;
  platformType: PlatformType;
  value: number;
  seed: string;
} | null {
  // 未開啟魔法且非彩蛋種子的成績皆可依「模式 × 干擾強度 × 實際底座」計入全球排行榜
  if (snap.magic.enabled || isFunSeed(snap.seed)) return null;

  if (snap.mode === 'race' && status === 'won') {
    return {
      boardId: getBaseBoardId('race', snap.raceTargetMeters) ?? 'race_15',
      hazardLevel: snap.hazardLevel,
      platformType: snap.platformType,
      value: snap.elapsedSeconds,
      seed: snap.seed,
    };
  }
  if (snap.mode === 'survival' && snap.bestHeightMeters > 0) {
    return {
      boardId: 'survival',
      hazardLevel: snap.hazardLevel,
      platformType: snap.platformType,
      value: snap.bestHeightMeters,
      seed: snap.seed,
    };
  }
  if (snap.mode === 'puzzle' && snap.puzzleScore > 0) {
    return {
      boardId: 'puzzle',
      hazardLevel: 'off',
      platformType: snap.platformType,
      value: snap.puzzleScore,
      seed: snap.seed,
    };
  }
  return null;
}

function clearRoundScene(): void {
  renderer.clearEffects();
  roundScene = null;
  btnViewRoundScene.textContent = '查看高塔';
  btnMpNextRound.disabled = btnMpBackRoom.disabled = false;
  finishedLocalSnapshot = null;
  retriedWithoutHost = false;
  appEl.classList.remove('viewing-round-scene');
  appEl.classList.remove('race-overview');
  roundScenePanel.classList.add('hidden');
}

function setRoundSceneView(viewing: boolean, hold = false): void {
  if (!roundScene) return;
  roundScene.viewing = viewing;
  roundScene.hold = hold;
  appEl.classList.toggle('viewing-round-scene', viewing);
  roundScenePanel.classList.toggle('hidden', !viewing);
  overlay.classList.toggle('hidden', viewing);
  btnCloseRoundScene.textContent = hold ? '返回結算' : '查看結算';
  if (viewing) btnCloseRoundScene.focus({ preventScroll: true });
  else btnViewRoundScene.focus({ preventScroll: true });
  needsIdleRedraw = true;
}

function startRoundScene(snapshot: TowerSnapshot, ceremony?: Ceremony): void {
  const scene = createRoundScene(snapshot, Boolean(ceremony));
  if (!scene) return;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  roundScene = { ceremony, reducedMotion, scene, snapshot, startedAt: performance.now(), viewing: false, hold: false };
  btnViewRoundScene.classList.remove('hidden');
  if (ceremony) {
    const remaining = ceremony.startAt + scene.duration * 1000 - mp.getServerNow();
    btnMpNextRound.disabled = btnMpBackRoom.disabled = remaining > -ceremony.awardSeconds * 1000;
    if (remaining > 0) setRoundSceneView(true);
  } else if (!reducedMotion) setRoundSceneView(true);
}

function showMpSettling(): void {
  if (screenState === 'mp-settling' || screenState === 'mp-result') return;
  stopSpectating();
  screenState = 'mp-settling';
  input.clearHeld();
  mpMenuOpenDuringMatch = false;
  countdownOverlay.classList.add('hidden');
  overlay.classList.add('hidden');
  spectateBanner.textContent = '正在同步回合名次與獎盃…';
  spectateBanner.classList.remove('hidden');
  syncHud();
  needsIdleRedraw = true;
}

function handleLocalRoundEnd(status: 'won' | 'lost' | 'finished', snap: TowerSnapshot): void {
  const scorePayload = status === 'finished' ? null : getSubmittableScore(status, snap);

  // 聯機模式
  if (mp.isInRoom()) {
    finishedLocalSnapshot = snap;
    if (status === 'won') {
      showMpSettling();
      void mp.claimVictory(snap);
    } else {
      mp.publishSnapshot(snap, true);
    }
    if (scorePayload) {
      void submitScore(
        scorePayload.boardId,
        scorePayload.hazardLevel,
        scorePayload.value,
        scorePayload.platformType,
        scorePayload.seed
      );
    }
    if (status === 'lost') {
      sound.playGameOver();
      // 生存淘汰、益智鎖分後觀戰，保留本人的結算快照。
      const room = mp.getCurrentRoom();
      if (room && !room.winnerId) {
        screenState = 'mp-spectating';
        input.clearHeld();
        clearOpponents();
        appEl.classList.add('watching');
        watchResult.textContent = snap.mode === 'puzzle'
          ? `你的成績已鎖定 · ${snap.puzzleScore} 塊`
          : '你已淘汰';
        updateSpectator(room);
      }
    }
    syncHud();
    return;
  }

  // 單人模式結算
  const unrankedSolo = snap.magic.enabled || isFunSeed(snap.seed);
  if (!unrankedSolo) {
    countSolo(snap.mode);
    announceAchievements(recordPerformance(snap));
  }
  screenState = 'result';
  input.clearHeld();
  btnPause.textContent = '⏸️';

  let isNewRecord = false;
  if (status === 'won' && snap.mode === 'race') {
    const key = String(snap.raceTargetMeters);
    const prev = records.raceBestSeconds[key];
    if (!unrankedSolo && (prev === undefined || snap.elapsedSeconds < prev)) {
      records.raceBestSeconds[key] = snap.elapsedSeconds;
      saveRecords(records);
      isNewRecord = true;
    }
    sound.playVictory();
  } else if (status === 'lost' && snap.mode === 'survival') {
    if (!unrankedSolo && snap.bestHeightMeters > records.survivalBestMeters) {
      records.survivalBestMeters = snap.bestHeightMeters;
      brokeRecordThisRound = true;
      saveRecords(records);
    }
    isNewRecord = brokeRecordThisRound && snap.bestHeightMeters > 0;
    sound.playGameOver();
  } else if (status === 'lost' && snap.mode === 'puzzle') {
    if (!unrankedSolo && snap.puzzleScore > records.puzzleBestBlocks) {
      records.puzzleBestBlocks = snap.puzzleScore;
      saveRecords(records);
      isNewRecord = true;
    }
    sound.playGameOver();
  } else if (status === 'finished') {
    isNewRecord = brokeRecordThisRound;
  }

  hideAllOverlaySections();
  overlay.classList.remove('hidden');
  resultPanel.classList.remove('hidden');
  resultGrid.classList.remove('hidden');
  podium.classList.add('hidden');
  resultRanking.classList.add('hidden');
  btnStart.classList.remove('hidden');
  btnStart.textContent = '再練一次（同種子）';
  btnNewSeed.classList.remove('hidden');
  btnMenu.classList.remove('hidden');
  btnShare.classList.toggle('hidden', snap.magic.enabled);
  resultNewRecord.classList.toggle('hidden', !isNewRecord);
  if (!snap.magic.enabled) updateDailyResult(snap);

  // 若為好友速度挑戰，顯示與發起人成績的勝負對決
  if (
    activeChallengeTarget?.score !== undefined &&
    snap.seed === activeChallengeTarget.seed &&
    snap.mode === activeChallengeTarget.mode &&
    snap.platformType === activeChallengeTarget.platformType &&
    (snap.mode !== 'race' || snap.raceTargetMeters === activeChallengeTarget.raceTargetMeters)
  ) {
    const targetScore = activeChallengeTarget.score;
    const who = activeChallengeTarget.challenger || '發起人';
    let vsText = '';
    if (snap.mode === 'race') {
      if (status === 'won') {
        const diff = targetScore - snap.elapsedSeconds;
        vsText = diff > 0.01
          ? `🏆 挑戰成功！你比 ${who}（${formatTime(targetScore)}）快了 ${diff.toFixed(1)} 秒！`
          : diff < -0.01
            ? `🔥 差一點！比 ${who}（${formatTime(targetScore)}）慢了 ${Math.abs(diff).toFixed(1)} 秒`
            : `🤝 與 ${who}（${formatTime(targetScore)}）完全平手！`;
      } else {
        vsText = `🎯 挑戰目標：在 ${formatTime(targetScore)} 內通關（${who}）`;
      }
    } else if (snap.mode === 'puzzle') {
      const diff = snap.puzzleScore - Math.round(targetScore);
      vsText = diff > 0
        ? `🏆 挑戰成功！你比 ${who}（${Math.round(targetScore)} 塊）多塞了 ${diff} 塊！`
        : diff < 0
          ? `🔥 差一點！離 ${who}（${Math.round(targetScore)} 塊）還差 ${Math.abs(diff)} 塊`
          : `🤝 與 ${who}（${Math.round(targetScore)} 塊）平手！`;
    } else {
      const diff = snap.bestHeightMeters - targetScore;
      vsText = diff > 0.05
        ? `🏆 挑戰成功！你比 ${who}（${targetScore.toFixed(1)}m）高了 ${diff.toFixed(1)}m！`
        : diff < -0.05
          ? `🔥 差一點！離 ${who}（${targetScore.toFixed(1)}m）還差 ${Math.abs(diff).toFixed(1)}m`
          : `🤝 與 ${who}（${targetScore.toFixed(1)}m）平手！`;
    }
    dailyResult.textContent = vsText;
    dailyResult.classList.remove('hidden');
  }

  if (scorePayload) {
    void submitScore(
      scorePayload.boardId,
      scorePayload.hazardLevel,
      scorePayload.value,
      scorePayload.platformType,
      scorePayload.seed
    ).then((res) => {
      if (screenState !== 'result') return;
      const platLabel = getPlatformLabel(scorePayload.platformType);
      const boardLabel =
        scorePayload.boardId === 'puzzle'
          ? `${getBoardMeta(scorePayload.boardId).label} · ${platLabel}`
          : `${getBoardMeta(scorePayload.boardId).label} · ${getHazardLabel(scorePayload.hazardLevel)} · ${platLabel}`;
      if (res.status === 'uploaded') {
        resultLbNote.textContent = `🌐 已更新「${boardLabel}」全球榜！`;
        resultLbNote.classList.remove('hidden');
      } else if (res.status === 'guest') {
        resultLbNote.textContent = '登入 Google 即可將成績登上全球排行榜';
        resultLbNote.classList.remove('hidden');
      }
    });
  } else if (isFunSeed(snap.seed) && snap.mode !== 'endless') {
    resultLbNote.textContent = '🎉 本局使用彩蛋種子（不計入全球排行榜）';
    resultLbNote.classList.remove('hidden');
  } else if (snap.magic.enabled && snap.mode !== 'endless') {
    resultLbNote.textContent = '本局已開啟魔法（不計入全球排行榜）';
    resultLbNote.classList.remove('hidden');
  }

  if (status === 'finished') {
    overlayBadge.textContent = '♾️ 無盡模式 · 練習結算';
    overlayBadge.className = 'badge';
    overlayTitle.textContent = '練習結束';
    overlaySubtitle.textContent = `練習時間 ${formatTime(snap.elapsedSeconds)}`;
    overlayDesc.textContent = `無盡模式最佳高度 ${records.endlessBestMeters.toFixed(1)}m`;
    res1Label.textContent = '最高高度';
    res1Val.textContent = `${snap.bestHeightMeters.toFixed(1)}m`;
    res2Label.textContent = '已放方塊';
    res2Val.textContent = String(snap.placedCount);
    res3Label.textContent = '掉落失誤';
    res3Val.textContent = String(snap.droppedCount);
  } else if (status === 'won') {
    overlayBadge.textContent = `🏁 競速 ${snap.raceTargetMeters}m · 勝利`;
    overlayBadge.className = 'badge badge-win';
    overlayTitle.textContent = '挑戰成功！';
    overlaySubtitle.textContent = '你親手完成了最後一層！';
    overlayDesc.textContent = isNewRecord
      ? '太厲害了！你刷新了這個高度的最快通關紀錄！'
      : '想挑戰更快的秒數，或試試更高的終點線嗎？';

    res1Label.textContent = '通關時間';
    res1Val.textContent = formatTime(snap.elapsedSeconds);
    res2Label.textContent = '已放方塊';
    res2Val.textContent = `${snap.placedCount}`;
    res3Label.textContent = '掉落失誤';
    res3Val.textContent = `${snap.droppedCount}`;
  } else if (snap.mode === 'puzzle') {
    overlayBadge.textContent = '🧩 益智模式 · 鎖定結算';
    overlayBadge.className = 'badge badge-lose';
    overlayTitle.textContent = '挑戰結束！';
    overlayDesc.textContent = isNewRecord
      ? `新紀錄！這次在線下放進了 ${snap.puzzleScore} 塊。`
      : '往低處橫向填滿，能在線下放進更多方塊。';

    res1Label.textContent = '有效方塊';
    res1Val.textContent = `${snap.puzzleScore} 塊`;
    overlaySubtitle.textContent = '最後放下的方塊超過雷射線，未計入成績';
    res2Label.textContent = '遊戲時間';
    res2Val.textContent = formatTime(snap.elapsedSeconds);
    res3Label.textContent = '雷射線高度';
    res3Val.textContent = `${snap.puzzleLaserMeters.toFixed(1)}m`;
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

  syncHud();
  startRoundScene(snap);
  needsIdleRedraw = true;
}

function showMpResult(room: RoomData): void {
  const wasResult = screenState === 'mp-result';
  // 頒獎名單已固定，僅在房主交接時更新操作按鈕。
  if (wasResult && room.ceremony && mp.isHost() === !btnMpNextRound.classList.contains('hidden')) return;
  screenState = 'mp-result';
  mpMenuOpenDuringMatch = false;
  countdownOverlay.classList.add('hidden');
  engine.setSoftDrop(false);

  const myUid = mp.getUid();
  const target = room.targetTrophies ?? DEFAULT_TARGET_TROPHIES;
  const hasChampion = Boolean(room.championId);
  if (myUid && eligibleForAchievements() && room.lastRoundOrder?.includes(myUid)) {
    announceAchievements(countMatch(room, myUid));
    announceAchievements(recordPerformance(finishedLocalSnapshot ?? engine.getSnapshot(1)));
  }
  const isMeTop = hasChampion ? room.championId === myUid : room.winnerId === myUid;

  if (!wasResult) {
    if (isMeTop) sound.playVictory();
    else sound.playGameOver();
  }

  hideAllOverlaySections();
  overlay.classList.toggle('hidden', roundScene?.viewing === true);
  resultPanel.classList.remove('hidden');
  resultGrid.classList.add('hidden');
  resultRanking.classList.remove('hidden');
  resultNewRecord.classList.add('hidden');

  if (hasChampion) {
    overlayBadge.textContent = `👑 錦標賽總冠軍 · 共 ${room.roundId} 回合`;
    overlayBadge.className = isMeTop ? 'badge badge-win' : 'badge badge-lose';
    overlayTitle.textContent = isMeTop ? '你奪得總冠軍！' : `${room.championName || '對手'} 奪冠！`;
    overlaySubtitle.textContent = `錦標賽總排名 · 目標 ${target} 盃`;
  } else {
    overlayBadge.textContent = `🏆 第 ${room.roundId} 回合結算 · 目標 ${target} 盃`;
    overlayBadge.className = isMeTop ? 'badge badge-win' : 'badge';
    overlayTitle.textContent = isMeTop ? '本回合第一名！' : `${room.winnerName || '對手'} 拿下本回合`;
    overlaySubtitle.textContent = `${getModeBadgeText(room.mode, room.raceTargetMeters)} · 房號 ${room.code}`;
  }
  overlayDesc.classList.add('hidden');

  const players = room.ceremony?.players?.slice() ?? getSortedPlayers(room);
  // 最終回合也保留當輪獎牌，錦標賽總冠軍另列於標題。
  const order = room.lastRoundOrder ?? [];
  const position = (id: string) => order.includes(id) ? order.indexOf(id) : 99;
  players.sort((a, b) => position(a.uid) - position(b.uid));
  if (!wasResult) showPodium(podium, room, players, lowFx);
  showMedals(resultRanking, room, players, myUid, target);

  if (mp.isHost()) {
    btnMpNextRound.classList.remove('hidden');
    btnMpNextRound.textContent = hasChampion
      ? '開始新錦標賽（歸零重賽）'
      : `進入第 ${room.roundId + 1} 回合`;
    btnMpBackRoom.classList.remove('hidden');
  } else {
    overlayDesc.classList.remove('hidden');
    overlayDesc.textContent = hasChampion
      ? '等待房主開啟新錦標賽或返回等待室…'
      : '等待房主開始下一回合…';
  }
  btnMpLeave.classList.remove('hidden');
  if (!wasResult && room.winnerId) {
    const tower = room.ceremony?.tower ?? room.snapshots?.[room.winnerId];
    const local = finishedLocalSnapshot ?? engine.getSnapshot(1);
    const winner = tower
      ? decodeCompactSnapshot(tower, room.mode, room.raceTargetMeters, local.platformType, room.seed)
      : room.winnerId === myUid ? local : null;
    if (winner) {
      startRoundScene({ ...winner, status: 'won', active: null }, {
        uid: room.winnerId,
        name: room.winnerName || '玩家',
        awardSeconds: hasChampion && !lowFx && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 2.7 : 1.15,
        startAt: room.ceremony?.startAt ?? mp.getServerNow(),
      });
    }
  }
  btnViewRoundScene.textContent = '查看冠軍塔';
  btnViewRoundScene.classList.toggle('hidden', roundScene === null);
  needsIdleRedraw = true;
}

function handleRoomUpdate(room: RoomData | null): void {
  if (!room) {
    showMpLobby();
    showMpError('房間已被房主關閉或連線中斷。');
    return;
  }

  clearMpError();
  syncRoomEmotes(room);

  if (room.status === 'waiting') {
    activeRoundId = -1;
    showMpRoom(room);
    return;
  }

  // status === 'playing'
  if (room.roundId !== activeRoundId) {
    clearRoundScene();
    hideSpectateBanner();
    activeRoundId = room.roundId;
    mpMenuOpenDuringMatch = false;
    lastCountdownDisplay = '';
    lastNextKind = null;
    btnRestart.classList.add('hidden');
    overlay.classList.add('hidden');

    const roundPlatform =
      room.activePlatformType ??
      resolvePlatformChoice(room.platformType ?? 'normal', room.seed, String(room.roundId || 0));

    engine.reset(room.seed, {
      mode: room.mode,
      raceTargetMeters: room.raceTargetMeters,
      maxLives: RULES.survivalLives,
      hazardLevel: room.hazardLevel ?? 'normal',
      platformType: roundPlatform,
      magicEnabled: room.magicEnabled !== false,
    });
    // 開賽先推送一次初始快照
    mp.publishSnapshot(engine.getSnapshot(1), true);

    const remaining = room.startAt - mp.getServerNow();
    if (remaining > 100) {
      screenState = 'mp-countdown';
      countdownOverlay.classList.remove('hidden');
    } else {
      screenState = 'playing';
      countdownOverlay.classList.add('hidden');
    }
    syncHud();
    needsIdleRedraw = true;
  }

  // 更新對手迷你高塔
  if (screenState === 'mp-spectating') updateSpectator(room);
  else syncOpponents(room);

  // 房主確認名次與獎盃後才開啟結算，避免過早開下一局。
  const hostPresent = Boolean(room.players?.[room.hostId]);
  if (room.winnerId) {
    if (room.awardedRoundId !== room.roundId && hostPresent) {
      showMpSettling();
      return;
    }
    hideSpectateBanner();
    showMpResult(room);
  } else if (room.raceHostResolves && !hostPresent && finishedLocalSnapshot?.status === 'won' && !retriedWithoutHost) {
    retriedWithoutHost = true;
    void mp.claimVictory(finishedLocalSnapshot);
  }
}

function syncOpponents(room: RoomData): void {
  const myUid = mp.getUid();
  const others = getSortedPlayers(room).filter((p) => p.uid !== myUid);

  if (others.length === 0 || room.status !== 'playing') {
    clearOpponents();
    return;
  }

  opponentsPanel.classList.remove('hidden');
  const order = room.awardedRoundId === room.roundId && room.lastRoundOrder
    ? room.lastRoundOrder
    : rankRound(room).ranked.map(player => player.uid);
  if (myUid) opponentsPanel.dataset.rank = `你 · 第 ${order.indexOf(myUid) + 1} 名`;
  renderer.rivals = room.mode === 'race' && !room.winnerId ? others.flatMap(p => {
    const snap = room.snapshots?.[p.uid];
    return snap && !p.disconnectedAt ? [{ name: (isDeveloper(p.uid) ? '👑' : '') + p.name, height: snap.h }] : [];
  }) : [];
  const activeIds = new Set(others.map((p) => p.uid));

  // 移除已離開的對手卡片
  for (const [uid, view] of opponentViews.entries()) {
    if (!activeIds.has(uid)) {
      view.card.remove();
      opponentViews.delete(uid);
    }
  }

  const snaps = room.snapshots || {};

  for (const p of others) {
    let view = opponentViews.get(p.uid);
    if (!view) {
      const card = document.createElement('div');
      card.className = 'opp-card';

      const head = document.createElement('div');
      head.className = 'opp-head';
      const nameEl = document.createElement('span');
      nameEl.className = 'opp-name';
      const statEl = document.createElement('span');
      statEl.className = 'opp-stat';
      head.append(nameEl, statEl);

      const wrap = document.createElement('div');
      wrap.className = 'opp-canvas-wrap';
      const oppCanvas = document.createElement('canvas');
      oppCanvas.width = 136;
      oppCanvas.height = 152;
      const pillEl = document.createElement('span');
      pillEl.className = 'opp-status-pill hidden';
      wrap.append(oppCanvas, pillEl);

      card.append(head, wrap);
      opponentsPanel.appendChild(card);

      const oppRenderer = new TowerRenderer(oppCanvas);
      oppRenderer.setLowFx(true);

      view = {
        card,
        nameEl,
        statEl,
        pillEl,
        canvas: oppCanvas,
        renderer: oppRenderer,
        lastTimestamp: -1,
        motion: new RemoteView(),
        drawUntil: 0,
      };
      opponentViews.set(p.uid, view);
    }

    markPlayer(view.nameEl, p.uid);
    view.nameEl.textContent = `#${order.indexOf(p.uid) + 1} ${p.name}`;
    const compact = snaps[p.uid];
    if (!compact) {
      view.statEl.textContent = p.disconnectedAt ? '重連中…' : '同步中…';
      view.pillEl.classList.add('hidden');
      continue;
    }

    view.card.classList.toggle('opp-lost', compact.st === 2);
    view.card.classList.toggle('opp-won', room.winnerId === p.uid || compact.st === 1);

    if (room.mode === 'puzzle') {
      view.statEl.textContent = `${compact.sc ?? 0} 塊`;
    } else if (room.mode === 'survival') {
      view.statEl.textContent = compact.st === 2 ? '淘汰' : '❤️'.repeat(compact.l);
    } else {
      view.statEl.textContent = `${compact.h.toFixed(1)}m`;
    }

    if (p.disconnectedAt) {
      view.pillEl.textContent = '重連中…';
      view.pillEl.classList.remove('hidden');
    } else if (room.winnerId === p.uid) {
      view.pillEl.textContent = '👑 勝出';
      view.pillEl.classList.remove('hidden');
    } else if (compact.st === 2) {
      view.pillEl.textContent = room.mode === 'puzzle' ? '🔒 已鎖定' : '💥 淘汰';
      view.pillEl.classList.remove('hidden');
    } else if (room.mode === 'race' && compact.rh > 0) {
      const left = Math.max(0, RULES.raceHoldSeconds - compact.rh).toFixed(1);
      view.pillEl.textContent = `穩住塔頂 · ${left}s`;
      view.pillEl.classList.remove('hidden');
    } else if (room.mode === 'race' && ((compact.a?.[4] ?? 0) & COMPACT_CROWN_FLAG) !== 0) {
      view.pillEl.textContent = '準備封頂';
      view.pillEl.classList.remove('hidden');
    } else {
      view.pillEl.classList.add('hidden');
    }

    // 每份快照只解碼一次，省效能模式直接顯示最新位置。
    if (compact.t !== view.lastTimestamp) {
      view.lastTimestamp = compact.t;
      const oppPlatform =
        room.activePlatformType ??
        resolvePlatformChoice(room.platformType ?? 'normal', room.seed, String(room.roundId || 0));
      const decoded = decodeCompactSnapshot(
        compact,
        room.mode,
        room.raceTargetMeters,
        oppPlatform,
        room.seed
      );
      const now = performance.now();
      view.motion.push(decoded, now);
      view.drawUntil = now + 150;
      if (lowFx) view.renderer.render(decoded, 0, { showGuides: false, lowFx: true, compact: true });
    }
  }
}

function startSoloRound(useNewRandomSeed: boolean): void {
  if (mp.isInRoom()) return;
  clearRoundScene();
  input.clearHeld();
  if (useNewRandomSeed) inputSeed.value = '';
  const nextSeed = useNewRandomSeed
    ? createRandomSeed()
    : (screenState === 'menu' ? normalizeSeed(inputSeed.value) : '') || engine.getSeed();
  const config: ChallengeConfig = {
    seed: nextSeed,
    mode: selectedMode,
    raceTargetMeters: selectedRaceTarget,
    hazardLevel: selectedMode === 'puzzle' ? 'off' : selectedHazard,
    platformType: resolvePlatformChoice(selectedPlatform, nextSeed),
  };
  const daily = getDailyChallenge();
  const matchesDaily = nextSeed === daily.config.seed
    && config.mode === daily.config.mode
    && config.platformType === daily.config.platformType
    && config.hazardLevel === daily.config.hazardLevel
    && (config.mode !== 'race' || config.raceTargetMeters === daily.config.raceTargetMeters);
  if (useNewRandomSeed || screenState === 'menu' || !activeDailyDate) {
    activeDailyDate = !isSoloMagicActive() && matchesDaily ? daily.date : null;
  }
  engine.reset(nextSeed, {
    mode: config.mode,
    raceTargetMeters: config.raceTargetMeters,
    maxLives: RULES.survivalLives,
    hazardLevel: config.hazardLevel,
    platformType: config.platformType,
    magicEnabled: isSoloMagicActive(),
  });
  syncPersonalBestGuide();
  if (unlimited) engine.grantDebugMagic();
  lastNextKind = null;
  brokeRecordThisRound = false;
  landingStreak = 0;
  accumulator = 0;
  lastTime = performance.now();
  screenState = 'playing';
  overlay.classList.add('hidden');
  canvas.focus({ preventScroll: true });
  btnPause.textContent = '⏸️';
  syncHud();
}

function restartSoloRound(): void {
  if (mp.isInRoom() || !['playing', 'paused', 'result'].includes(screenState)) return;
  startSoloRound(!activeDailyDate && shouldAutoRollRandomSeed());
}

function resumeSoloRound(): void {
  if (screenState !== 'paused') return;
  lastTime = performance.now();
  screenState = 'playing';
  overlay.classList.add('hidden');
  canvas.focus({ preventScroll: true });
  btnPause.textContent = '⏸️';
}

function handlePauseKey(): void {
  if (screenState === 'career') {
    showMenu();
    btnCareer.focus();
    return;
  }
  if (roundScene?.viewing) {
    setRoundSceneView(false);
    return;
  }
  if (mp.isInRoom()) {
    toggleMpMatchMenu();
    return;
  }
  if (screenState === 'playing') showSoloPause();
  else if (screenState === 'paused') resumeSoloRound();
}

function syncHud(): void {
  const snap = engine.getSnapshot(1);
  const inMp = mp.isInRoom();
  const room = mp.getCurrentRoom();
  appEl.classList.toggle('race-overview', screenState === 'playing' && snap.mode === 'race' && snap.raceHoldSeconds > 0);

  const platSuffix = snap.platformType !== 'normal' ? ` · ${getPlatformLabel(snap.platformType)}` : '';
  hudModeBadge.textContent = inMp && room
      ? `R${room.roundId || 1} · ${getModeBadgeText(snap.mode, snap.raceTargetMeters)}${platSuffix}`
      : `${activeDailyDate ? '📅 每日 · ' : ''}${getModeBadgeText(snap.mode, snap.raceTargetMeters)}${platSuffix}`;
  hudSeedLabel.textContent = inMp ? '房號' : '種子';
  hudSeed.textContent = inMp && room ? room.code : snap.seed;
  if (!inMp) {
    inputSeed.placeholder = snap.seed;
  }
  hudPlaced.textContent = String(snap.placedCount);
  hudDropped.textContent = String(snap.droppedCount);
  hudTimer.textContent = formatTime(snap.elapsedSeconds);
  cardBest.classList.toggle('hidden', inMp);

  if (snap.mode === 'race') {
    hudHeightLabel.textContent = '目前高度';
    hudHeight.textContent = snap.heightMeters.toFixed(1);
    hudHeightUnit.textContent = `/ ${snap.raceTargetMeters}m`;
    cardTimer.classList.remove('hidden');
    cardLives.classList.add('hidden');
    cardLaser.classList.add('hidden');
    cardDropped.classList.remove('hidden');
    hudBestLabel.textContent = '最快紀錄';
    const bestSec = records.raceBestSeconds[String(snap.raceTargetMeters)];
    hudBest.textContent = bestSec !== undefined ? formatTime(bestSec) : '--:--.-';
    hudBestUnit.textContent = '';
  } else if (snap.mode === 'survival') {
    hudHeightLabel.textContent = '目前高度';
    hudHeight.textContent = snap.heightMeters.toFixed(1);
    hudHeightUnit.textContent = 'm';
    cardTimer.classList.add('hidden');
    cardLives.classList.remove('hidden');
    cardLaser.classList.add('hidden');
    cardDropped.classList.add('hidden');
    hudLives.textContent = '❤️'.repeat(snap.lives) + '🖤'.repeat(Math.max(0, snap.maxLives - snap.lives));
    hudBestLabel.textContent = '最佳高度';
    const bestM = Math.max(records.survivalBestMeters, snap.bestHeightMeters);
    hudBest.textContent = bestM.toFixed(1);
    hudBestUnit.textContent = 'm';
  } else if (snap.mode === 'puzzle') {
    hudHeightLabel.textContent = '有效方塊';
    hudHeight.textContent = String(snap.puzzleScore);
    hudHeightUnit.textContent = '塊';
    cardTimer.classList.add('hidden');
    cardLives.classList.add('hidden');
    cardLaser.classList.remove('hidden');
    hudLaser.textContent = snap.puzzleLaserMeters.toFixed(1);
    cardDropped.classList.add('hidden');
    hudBestLabel.textContent = '最多紀錄';
    const bestB = Math.max(records.puzzleBestBlocks, snap.puzzleScore);
    hudBest.textContent = String(bestB);
    hudBestUnit.textContent = '塊';
  } else {
    hudHeightLabel.textContent = '目前高度';
    hudHeight.textContent = snap.heightMeters.toFixed(1);
    hudHeightUnit.textContent = 'm';
    cardTimer.classList.add('hidden');
    cardLives.classList.add('hidden');
    cardLaser.classList.add('hidden');
    cardDropped.classList.remove('hidden');
    hudBestLabel.textContent = '最高紀錄';
    const bestM = Math.max(records.endlessBestMeters, snap.bestHeightMeters);
    hudBest.textContent = bestM.toFixed(1);
    hudBestUnit.textContent = 'm';
  }

  if (snap.nextKind !== lastNextKind) {
    lastNextKind = snap.nextKind;
    TowerRenderer.renderNextPreview(nextCanvas, snap.nextKind, renderer.skin);
    nextCanvas.setAttribute('aria-label', `下一個方塊 ${snap.nextKind}`);
  }

  // 益智模式用同一個提示位置顯示掉落懲罰。
  const h = snap.hazard;
  const holding = snap.mode === 'race' && snap.raceHoldSeconds > 0;
  if (screenState === 'playing' && (holding || (snap.active?.crown && h.phase === 'none'))) {
    const hint = snap.raceHoldSeconds > 0
      ? `🏁 穩住塔頂 · 還有 ${(Math.ceil((snap.raceHoldRequired - snap.raceHoldSeconds) * 10 - 1e-9) / 10).toFixed(1)} 秒`
      : '🏁 放上五格金色拱形蓋即可獲勝';
    if (hazardBanner.textContent !== hint) hazardBanner.textContent = hint;
    hazardBanner.classList.remove('hidden', 'is-active');
  } else if (screenState === 'playing' && snap.mode === 'puzzle' && snap.droppedCount > 0 &&
      performance.now() < puzzleDropNoticeUntil) {
    hazardBanner.classList.remove('hidden');
    hazardBanner.classList.add('is-active');
    hazardBanner.textContent = `⚠️ 方塊掉落 · 雷射線最多下降 ${RULES.puzzleDropPenaltyMeters}m／塊`;
  } else if (screenState === 'playing' && showGuides && snap.mode === 'puzzle' &&
      snap.active && !snap.active.canTuck && snap.active.projectedLandingY !== null) {
    const a = snap.active;
    const box = getPieceLocalBounds(a.kind, a.rotationSteps * Math.PI / 2, a.scale);
    const gap = snap.puzzleLaserMeters + (snap.active.projectedLandingY - box.maxY + box.minY) / PIXELS_PER_METER;
    const danger = gap < -1e-6;
    const amount = Math.abs(gap) < 0.05 ? '不到 0.1 m' : Math.abs(gap).toFixed(1) + ' m';
    hazardBanner.classList.toggle('hidden', gap > 3);
    hazardBanner.classList.toggle('is-active', danger);
    const hint = danger ? `⚠ 預估超線 ${amount}` : gap < 0.05 ? '預估貼線' : `距雷射線約 ${amount}`;
    if (hazardBanner.textContent !== hint) hazardBanner.textContent = hint;
  } else if (screenState === 'playing' && h.kind && h.phase !== 'none') {
    const isActive = h.phase === 'active';
    hazardBanner.classList.toggle('is-active', isActive);
    if (h.kind === 'wind') {
      const arrow = h.direction === 1 ? '→' : '←';
      hazardBanner.textContent = isActive
        ? `💨 強風吹襲中 ${arrow}`
        : `💨 強風預警 ${arrow}`;
    } else if (h.kind === 'lightning') {
      hazardBanner.textContent = isActive ? '⚡ 雷擊落下！' : '⚡ 閃電預警！注意落點';
    } else {
      hazardBanner.textContent = isActive ? '🌫️ 濃霧籠罩！' : '🌫️ 濃霧即將來襲…';
    }
    hazardBanner.classList.remove('hidden');
  } else {
    hazardBanner.classList.add('hidden');
  }

  syncMagicHud(snap);
}

function syncMagicHud(snap: TowerSnapshot): void {
  const m = snap.magic;
  const visible = m.enabled && (screenState === 'playing' || screenState === 'mp-countdown');
  magicHud.classList.toggle('hidden', !visible);
  hintMagic.classList.toggle('hidden', !visible);
  touchCastLight.classList.toggle('hidden', !visible);
  touchCastDark.classList.toggle('hidden', !visible || !m.darkEnabled);

  if (!visible) return;

  btnCastDark.classList.toggle('hidden', !m.darkEnabled);

  const canLight = m.ready && m.lightSpell !== null;
  const canDark = m.ready && m.darkEnabled && m.darkSpell !== null;

  btnCastLight.classList.toggle('is-ready', canLight);
  btnCastLight.disabled = !canLight;
  touchCastLight.classList.toggle('is-ready', canLight);

  if (m.lightSpell) {
    const meta = LIGHT_SPELL_META[m.lightSpell];
    magicLightIcon.textContent = meta.icon;
    magicLightName.textContent = meta.name;
    magicLightDesc.textContent = meta.shortDesc;
    touchCastLight.textContent = meta.icon;
  } else {
    magicLightIcon.textContent = '✨';
    magicLightName.textContent = '白魔法';
    magicLightDesc.textContent = '等待充能';
    touchCastLight.textContent = '✨';
  }

  btnCastDark.classList.toggle('is-ready', canDark);
  btnCastDark.disabled = !canDark;
  touchCastDark.classList.toggle('is-ready', canDark);

  if (m.darkSpell) {
    const meta = DARK_SPELL_META[m.darkSpell];
    magicDarkIcon.textContent = meta.icon;
    magicDarkName.textContent = meta.name;
    magicDarkDesc.textContent = meta.shortDesc;
    touchCastDark.textContent = meta.icon;
  } else {
    magicDarkIcon.textContent = '🔮';
    magicDarkName.textContent = '黑魔法';
    magicDarkDesc.textContent = '等待充能';
    touchCastDark.textContent = '🔮';
  }

  if (m.ready) {
    magicStatus.textContent = m.darkEnabled
      ? '✨ 魔法就緒！按 E 或 C 二選一'
      : '✨ 白魔法就緒！按 E 施放';
  } else if (snap.mode === 'puzzle') {
    magicStatus.textContent = `🧩 放方塊充能：${m.puzzleCharge} / ${m.puzzleChargeRequired}`;
  } else if (m.nextLineMeters !== null) {
    magicStatus.textContent = `🪄 下一條充能線：${m.nextLineMeters}m`;
  } else {
    magicStatus.textContent = '🪄 本局能量線已全數觸發';
  }

  // 待發黑魔法負面狀態提示標籤
  const curseTags: string[] = [];
  if (m.pendingCurses.giant > 0) curseTags.push(`🎹 巨型×${m.pendingCurses.giant}`);
  if (m.pendingCurses.noRotate > 0) curseTags.push(`🔒 鎖轉×${m.pendingCurses.noRotate}`);
  if (m.pendingCurses.ice > 0) curseTags.push(`🧊 寒冰×${m.pendingCurses.ice}`);
  if (m.pendingCurses.dizzy > 0) curseTags.push(`🌀 亂轉×${m.pendingCurses.dizzy}`);
  if (m.pendingCurses.ghost > 0) curseTags.push(`👻 幽靈×${m.pendingCurses.ghost}`);
  if (m.pendingCurses.bouncy > 0) curseTags.push(`🫧 氣球×${m.pendingCurses.bouncy}`);

  if (curseTags.length > 0) {
    magicCurses.innerHTML = curseTags.map((t) => `<span class="curse-pill">${t}</span>`).join('');
    magicCurses.classList.remove('hidden');
  } else {
    magicCurses.classList.add('hidden');
  }
}

function previewSelectedMode(rerollSeed = false): void {
  const previewSeed = rerollSeed ? createRandomSeed() : normalizeSeed(inputSeed.value) || engine.getSeed();
  engine.reset(previewSeed, {
    mode: selectedMode,
    raceTargetMeters: selectedRaceTarget,
    maxLives: RULES.survivalLives,
    hazardLevel: selectedMode === 'puzzle' ? 'off' : selectedHazard,
    platformType: resolvePlatformChoice(selectedPlatform, previewSeed),
    magicEnabled: isSoloMagicActive(),
  });
  syncPersonalBestGuide();
  lastNextKind = null;
  updateModeSelectorUi();
  syncHud();
  needsIdleRedraw = true;
}

function getSortedPlayers(room: RoomData): RoomPlayer[] {
  const list = Object.entries(room.players ?? {}).filter(([uid, player]) => uid === player.uid).map(([, player]) => player);
  return list.sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0));
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// 綁定單人模式選擇器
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

hazardPills.forEach((pill) => {
  pill.addEventListener('click', () => {
    const level = pill.dataset.hazard as HazardLevel | undefined;
    if (!level || level === selectedHazard) return;
    selectedHazard = level;
    previewSelectedMode();
  });
});

platformPills.forEach((pill) => {
  pill.addEventListener('click', () => {
    const plat = pill.dataset.platform as PlatformChoice | undefined;
    if (!plat) return;
    const isRandomChoice = plat === 'procedural' || plat === 'random';
    const isSame = plat === selectedPlatform;
    // 固定底座重複點擊不動作；隨機地形／隨機底座重複點擊（且未手動填種子）則立刻重抽預覽
    if (isSame && !(isRandomChoice && inputSeed.value.trim().length === 0)) return;
    selectedPlatform = plat;
    previewSelectedMode(isRandomChoice && inputSeed.value.trim().length === 0);
  });
});

soloMagicPills.forEach((pill) => {
  pill.addEventListener('click', () => {
    const enabled = pill.dataset.soloMagic === 'on';
    if (enabled === soloMagicPractice) return;
    soloMagicPractice = enabled;
    syncOwnerTools();
    previewSelectedMode();
  });
});

// 綁定房主聯機錦標賽設定
mpModeTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    const raw = tab.dataset.mpMode;
    const room = mp.getCurrentRoom();
    if (!raw || !room) return;
    if (raw === 'rotate') {
      void mp.updateRoomConfig(
        room.mode,
        room.raceTargetMeters,
        room.hazardLevel ?? 'normal',
        true,
        room.targetTrophies ?? DEFAULT_TARGET_TROPHIES
      );
    } else {
      void mp.updateRoomConfig(
        raw as MultiplayerMode,
        room.raceTargetMeters,
        room.hazardLevel ?? 'normal',
        false,
        room.targetTrophies ?? DEFAULT_TARGET_TROPHIES
      );
    }
  });
});

mpRacePills.forEach((pill) => {
  pill.addEventListener('click', () => {
    const target = Number(pill.dataset.mpTarget);
    const room = mp.getCurrentRoom();
    if (!Number.isFinite(target) || !room || room.raceTargetMeters === target) return;
    void mp.updateRoomConfig(
      room.mode,
      target,
      room.hazardLevel ?? 'normal',
      false,
      room.targetTrophies ?? DEFAULT_TARGET_TROPHIES
    );
  });
});

mpTrophyPills.forEach((pill) => {
  pill.addEventListener('click', () => {
    const cups = Number(pill.dataset.mpTrophy);
    const room = mp.getCurrentRoom();
    if (!Number.isFinite(cups) || !room) return;
    void mp.updateRoomConfig(
      room.mode,
      room.raceTargetMeters,
      room.hazardLevel ?? 'normal',
      room.rotateModes ?? true,
      cups
    );
  });
});

mpHazardPills.forEach((pill) => {
  pill.addEventListener('click', () => {
    const level = pill.dataset.mpHazard as HazardLevel | undefined;
    const room = mp.getCurrentRoom();
    if (!level || !room || (room.hazardLevel ?? 'normal') === level) return;
    void mp.updateRoomConfig(
      room.mode,
      room.raceTargetMeters,
      level,
      room.rotateModes ?? true,
      room.targetTrophies ?? DEFAULT_TARGET_TROPHIES,
      room.platformType ?? 'normal'
    );
  });
});

mpPlatformPills.forEach((pill) => {
  pill.addEventListener('click', () => {
    const plat = pill.dataset.mpPlatform as PlatformChoice | undefined;
    const room = mp.getCurrentRoom();
    if (!plat || !room || (room.platformType ?? 'normal') === plat) return;
    void mp.updateRoomConfig(
      room.mode,
      room.raceTargetMeters,
      room.hazardLevel ?? 'normal',
      room.rotateModes ?? true,
      room.targetTrophies ?? DEFAULT_TARGET_TROPHIES,
      plat,
      room.magicEnabled !== false
    );
  });
});

mpMagicPills.forEach((pill) => {
  pill.addEventListener('click', () => {
    const enabled = pill.dataset.mpMagic === 'on';
    const room = mp.getCurrentRoom();
    if (!room || (room.magicEnabled !== false) === enabled) return;
    void mp.updateRoomConfig(
      room.mode,
      room.raceTargetMeters,
      room.hazardLevel ?? 'normal',
      room.rotateModes ?? true,
      room.targetTrophies ?? DEFAULT_TARGET_TROPHIES,
      room.platformType ?? 'normal',
      enabled
    );
  });
});

btnCastLight.addEventListener('click', () => handleCastLight());
btnCastDark.addEventListener('click', () => handleCastDark());

window.addEventListener('keydown', (e) => {
  if ((DEBUG_MAGIC || unlimited) && !mp.isInRoom() && e.code === 'KeyB' && !e.repeat && screenState === 'playing') {
    engine.grantDebugMagic();
  }
});

// 綁定主按鈕事件
btnStart.addEventListener('click', () => {
  if (mp.isInRoom() && mpMenuOpenDuringMatch) {
    toggleMpMatchMenu();
  } else if (screenState === 'paused') {
    resumeSoloRound();
  } else {
    startSoloRound(false);
  }
});
btnNewSeed.addEventListener('click', () => startSoloRound(true));
btnViewRoundScene.addEventListener('click', () => setRoundSceneView(true, true));
btnCloseRoundScene.addEventListener('click', () => setRoundSceneView(false));
btnFinishPractice.addEventListener('click', () => {
  if (screenState === 'paused' && !mp.isInRoom() && engine.getConfig().mode === 'endless') {
    handleLocalRoundEnd('finished', engine.getSnapshot(1));
  }
});
btnDaily.addEventListener('click', () => {
  if (screenState !== 'menu') return;
  applyChallengeConfig(getDailyChallenge().config);
  startSoloRound(false);
});
btnRollSeed.addEventListener('click', () => {
  inputSeed.value = '';
  previewSelectedMode(true);
});
inputSeed.addEventListener('change', () => {
  if (screenState !== 'menu') return;
  inputSeed.value = normalizeSeed(inputSeed.value);
  previewSelectedMode();
});
inputSeed.addEventListener('keydown', (event) => {
  if (event.code === 'Enter' && !event.isComposing && !event.repeat && screenState === 'menu') {
    event.preventDefault();
    btnStart.click();
  }
});
btnShare.addEventListener('click', async () => {
  if (screenState !== 'paused' && screenState !== 'result') return;
  const config = engine.getConfig();
  const snap = engine.getSnapshot(1);
  const challenger = (authName.textContent?.trim() && !authUser.classList.contains('hidden'))
    ? authName.textContent.trim().slice(0, 16)
    : (inputNickname.value.trim() || loadNickname()).slice(0, 16);

  let shareScore: number | undefined;
  if (screenState === 'result') {
    if (config.mode === 'race' && snap.status === 'won') shareScore = snap.elapsedSeconds;
    else if (config.mode === 'puzzle' && snap.puzzleScore > 0) shareScore = snap.puzzleScore;
    else if ((config.mode === 'survival' || config.mode === 'endless') && snap.bestHeightMeters > 0) {
      shareScore = snap.bestHeightMeters;
    }
  }

  const url = new URL(window.location.href);
  url.hash = '';
  url.search = challengeParams({
    seed: engine.getSeed(),
    mode: config.mode,
    raceTargetMeters: config.raceTargetMeters,
    hazardLevel: config.hazardLevel,
    platformType: config.platformType,
    ...(shareScore !== undefined ? { score: shareScore } : {}),
    ...(challenger ? { challenger } : {}),
  }).toString();

  const modeTitle =
    config.mode === 'race'
      ? `競速 ${config.raceTargetMeters}m`
      : config.mode === 'survival'
        ? '生存'
        : config.mode === 'puzzle'
          ? '益智'
          : '無盡';
  const shareText =
    shareScore !== undefined
      ? config.mode === 'race'
        ? `🏁 我在奇巧高塔「${modeTitle}」只花了 ${formatTime(shareScore)}！點連結用同一組方塊挑戰我的速度：\n${url.href}`
        : `🏗️ 我在奇巧高塔「${modeTitle}」達成 ${formatChallengeScore(config.mode, shareScore)}（用時 ${formatTime(snap.elapsedSeconds)}）！點連結用同一組方塊來挑戰我：\n${url.href}`
      : `🏗️ 來挑戰我在奇巧高塔「${modeTitle}」的這一局（種子 ${engine.getSeed()}）：\n${url.href}`;

  shareLink.value = url.href;
  sharePanel.classList.remove('hidden');
  shareStatus.textContent = '可手動複製連結';
  sharePanel.scrollIntoView({ block: 'nearest' });
  try {
    await navigator.clipboard.writeText(shareText);
    if (shareLink.value === url.href) {
      shareStatus.textContent = shareScore !== undefined
        ? '✅ 已複製本局速度戰績與挑戰連結！'
        : '✅ 已複製挑戰連結！';
    }
  } catch {
    if (shareLink.value === url.href) {
      shareLink.focus();
      shareLink.select();
    }
  }
});
btnCareer.addEventListener('click', showCareer);
careerBack.addEventListener('click', () => { showMenu(); btnCareer.focus(); });
btnMenu.addEventListener('click', () => showMenu());
btnMultiplayer.addEventListener('click', () => showMpLobby());
btnLeaderboard.addEventListener('click', () => showLeaderboard());
btnMpBackMenu.addEventListener('click', () => showMenu());

lbTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    const boardId = tab.dataset.board as BaseBoardId | undefined;
    if (!boardId || boardId === currentBoard) return;
    void loadLeaderboardBoard(boardId, currentBoardHazard, currentBoardPlatform);
  });
});

lbHazardPills.forEach((pill) => {
  pill.addEventListener('click', () => {
    const level = pill.dataset.lbHazard as HazardLevel | undefined;
    if (!level || level === currentBoardHazard) return;
    void loadLeaderboardBoard(currentBoard, level, currentBoardPlatform);
  });
});

lbPlatformPills.forEach((pill) => {
  pill.addEventListener('click', () => {
    const plat = pill.dataset.lbPlatform as PlatformType | undefined;
    if (!plat || plat === currentBoardPlatform) return;
    void loadLeaderboardBoard(currentBoard, currentBoardHazard, plat);
  });
});

btnGoogleLogin.addEventListener('click', async () => {
  clearMpError();
  btnGoogleLogin.disabled = true;
  try {
    await signInWithGoogle();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '無法完成登入';
    if (!msg.includes('popup-closed-by-user')) {
      showMpError(`Google 登入失敗：${msg}`);
    }
  } finally {
    btnGoogleLogin.disabled = false;
  }
});

btnGoogleLogout.addEventListener('click', async () => {
  clearMpError();
  if (mp.isInRoom()) {
    await mp.leaveRoom();
  }
  await signOutUser();
  if (screenState !== 'playing') {
    showMenu();
  }
});

function refreshProfile(): void {
  records = cloud ? structuredClone(cloud.profile.records) : loadRecords();
  renderer.skin = loadSkin(cloud?.profile.skin);
  let cheer: string | null = cloud?.profile.cheer ?? null;
  if (!cloud) {
    try { cheer = localStorage.getItem(cheerKey); } catch { /* 使用預設 */ }
  }
  if (preferences.querySelector<HTMLButtonElement>('[data-cheer][aria-pressed="true"]')?.dataset.cheer !== (cheer ?? 'cheer')) {
    chooseCheer(cheer, false, false);
  }
  lastNextKind = null;
  needsIdleRedraw = true;
  if (screenState === 'career') {
    overlayBadge.textContent = cloud ? 'Google 帳號' : '本機紀錄';
    overlaySubtitle.textContent = cloud?.status ?? '訪客紀錄保存在本機，登入 Google 可同步成就';
    renderCareerPanel();
  } else if (screenState === 'menu') {
    updateDailyPanel();
    updateModeSelectorUi();
    syncHud();
  }
}

watchDeveloper(updateDeveloper);

onAuthChange((user) => {
  const previous = currentAuthUid;
  if (isGoogleUser(user)) {
    currentAuthUid = user.uid;
    authGuest.classList.add('hidden');
    authUser.classList.remove('hidden');
    const display = user.displayName || user.email?.split('@')[0] || '高塔玩家';
    authName.textContent = display;
    if (user.photoURL) {
      authAvatar.src = user.photoURL;
      authAvatar.classList.remove('hidden');
    } else {
      authAvatar.classList.add('hidden');
    }
    if (!inputNickname.value.trim()) {
      inputNickname.value = display.slice(0, 12);
    }
  } else {
    currentAuthUid = null;
    authGuest.classList.remove('hidden');
    authUser.classList.add('hidden');
  }
  if (previous !== currentAuthUid) {
    stopOwner?.();
    stopOwner = undefined;
    developer = unlimited = false;
    setDeveloperUnlocks(false);
    syncOwnerTools();
    cloud?.stop();
    cloud = currentAuthUid ? new CloudSave(currentAuthUid, refreshProfile) : null;
    refreshProfile();
    cloud?.start();
    if (isGoogleUser(user)) {
      stopOwner = watchOwner(user, enabled => {
        if (currentAuthUid !== user.uid || developer === enabled) return;
        developer = enabled;
        if (enabled && !isDeveloper(user.uid)) {
          void publishDeveloper(user.uid).catch(() => {
            if (currentAuthUid === user.uid) showMpError('開發者徽章同步失敗，請稍後重新登入。');
          });
        }
        if (!enabled) unlimited = false;
        setDeveloperUnlocks(enabled);
        syncOwnerTools();
        refreshProfile();
      });
    }
  }
  if (screenState === 'leaderboard') {
    void loadLeaderboardBoard(currentBoard, currentBoardHazard, currentBoardPlatform);
  }
});

document.querySelectorAll<HTMLButtonElement>('[data-emote]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const emoji = btn.dataset.emote;
    if (emoji) mp.sendEmote(emoji);
  });
});

// 註冊離線 PWA Service Worker（僅於安全環境啟用，失敗靜默忽略）
if ('serviceWorker' in navigator && (window.location.protocol === 'https:' || window.location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}

btnMpCreate.addEventListener('click', async () => {
  clearMpError();
  const nick = inputNickname.value.trim();
  if (nick) saveNickname(nick);
  const mpMode: MultiplayerMode =
    selectedMode === 'survival' || selectedMode === 'puzzle' ? selectedMode : 'race';
  btnMpCreate.disabled = true;
  btnMpCreate.textContent = '建立中…';
  await mp.createRoom(
    nick,
    mpMode,
    selectedRaceTarget,
    selectedHazard,
    true,
    DEFAULT_TARGET_TROPHIES,
    selectedPlatform
  );
  btnMpCreate.disabled = false;
  btnMpCreate.textContent = '建立新房間';
});

btnMpJoin.addEventListener('click', async () => {
  clearMpError();
  const nick = inputNickname.value.trim();
  if (nick) saveNickname(nick);
  btnMpJoin.disabled = true;
  btnMpJoin.textContent = '加入中…';
  await mp.joinRoom(inputRoomCode.value, nick);
  btnMpJoin.disabled = false;
  btnMpJoin.textContent = '加入';
});

btnMpStart.addEventListener('click', () => {
  clearMpError();
  void mp.startMatch(false);
});

btnMpNextRound.addEventListener('click', () => {
  clearMpError();
  const hasChampion = Boolean(mp.getCurrentRoom()?.championId);
  void mp.startMatch(hasChampion);
});

btnMpBackRoom.addEventListener('click', () => {
  clearMpError();
  const hasChampion = Boolean(mp.getCurrentRoom()?.championId);
  void mp.backToLobby(hasChampion);
});

btnMpLeave.addEventListener('click', async () => {
  await mp.leaveRoom();
  showMenu();
});

roomCodeCopy.addEventListener('click', async () => {
  const code = mp.getCurrentRoom()?.code;
  if (!code) return;
  const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${encodeURIComponent(code)}`;
  try {
    await navigator.clipboard.writeText(inviteUrl);
    roomCopyHint.textContent = `✅ 已複製邀請連結（房號 ${code}）！`;
    setTimeout(() => {
      roomCopyHint.textContent = '複製連結分享給朋友即可一鍵加入';
    }, 2200);
  } catch {
    roomCopyHint.textContent = `請手動複製房號：${code}`;
  }
});

btnPause.addEventListener('click', () => {
  if (mp.isInRoom()) toggleMpMatchMenu();
  else if (screenState === 'playing') showSoloPause();
  else if (screenState === 'paused') resumeSoloRound();
});

btnRestart.addEventListener('click', restartSoloRound);

const delaySlider = getRequiredEl<HTMLInputElement>('repeat-delay');
const gapSlider = getRequiredEl<HTMLInputElement>('repeat-gap');
const volumeSlider = getRequiredEl<HTMLInputElement>('effect-volume');
const bgmVolumeSlider = getRequiredEl<HTMLInputElement>('bgm-volume');
const btnTouchGestures = getRequiredEl<HTMLButtonElement>('btn-touch-gestures');
const keybindGrid = getRequiredEl<HTMLElement>('keybind-grid');
const previewSound = getRequiredEl<HTMLButtonElement>('preview-sound');
const paceButtons = preferences.querySelectorAll<HTMLButtonElement>('[data-pace]');
const paces: Record<string, number[]> = {
  slow: [190, 86],
  normal: [CONTROL.dasDelay * 1000, CONTROL.arrInterval * 1000],
  fast: [60, 32],
};

function readSlider(slider: HTMLInputElement): number {
  try {
    const stored = localStorage.getItem('tricky_tower_' + slider.id);
    if (stored && Number.isFinite(Number(stored))) slider.value = stored;
  } catch { /* 無法存取時保留預設值。 */ }
  return slider.valueAsNumber;
}

function saveSlider(slider: HTMLInputElement): void {
  try {
    localStorage.setItem('tricky_tower_' + slider.id, slider.value);
  } catch { /* 僅本次生效。 */ }
}

function syncTiming(): void {
  const delay = delaySlider.valueAsNumber;
  const gap = gapSlider.valueAsNumber;
  input.setRepeatTiming(delay, gap);
  getRequiredEl('delay-label').textContent = `${delay} 毫秒`;
  getRequiredEl('gap-label').textContent = `${gap} 毫秒`;
  for (const button of paceButtons) {
    const [d, g] = paces[button.dataset.pace!];
    button.setAttribute('aria-pressed', String(delay === d && gap === g));
  }
}

function choosePace(name: string): void {
  const [delay, gap] = paces[name];
  delaySlider.value = String(delay);
  gapSlider.value = String(gap);
  saveSlider(delaySlider);
  saveSlider(gapSlider);
  syncTiming();
}

const cheerKey = 'tower_cheer_v1';
const cheerButtons = preferences.querySelectorAll<HTMLButtonElement>('[data-cheer]');
function chooseCheer(value: string | null, preview = false, save = true): void {
  const selected = sound.setCheer(value, preview);
  for (const button of cheerButtons) {
    button.setAttribute('aria-pressed', String(button.dataset.cheer === selected));
  }
  if (!save) return;
  if (cloud) return cloud.add({ cheer: selected });
  try { localStorage.setItem(cheerKey, selected); } catch { /* 本次遊戲仍可切換 */ }
}
try { chooseCheer(localStorage.getItem(cheerKey)); } catch { chooseCheer(null); }
for (const button of cheerButtons) {
  button.addEventListener('click', () => chooseCheer(button.dataset.cheer!, true));
}

function syncVolumeControls(): void {
  getRequiredEl('cheer-hint').textContent = sound.isEnabled()
    ? '側塞與封頂歡呼聲 · 點選試聽並套用' : '側塞與封頂歡呼聲 · 靜音中，仍可切換';
  volumeSlider.value = sound.isEnabled() ? String(volumePercent) : '0';
  getRequiredEl('volume-label').textContent = sound.isEnabled() ? `${volumePercent}%` : '靜音';
  const bgmVol = bgm.getVolume();
  bgmVolumeSlider.value = String(bgmVol);
  getRequiredEl('bgm-volume-label').textContent =
    !sound.isEnabled() ? '總靜音中' : bgmVol > 0 ? `${bgmVol}%` : '關閉';
  previewSound.disabled = !sound.isEnabled();
}

function changeVolume(percent: number): void {
  // 靜音時保留最後一次非零音量，從工具列重新開啟時沿用。
  if (percent > 0) {
    volumePercent = percent;
    sound.setVolume(percent);
    volumeSlider.value = String(percent);
    saveSlider(volumeSlider);
  }
  if (sound.isEnabled() !== (percent > 0)) savePreference(STORAGE_SOUND_KEY, sound.toggle());
  syncPreferenceButtons();
}

readSlider(delaySlider);
readSlider(gapSlider);
syncTiming();
let volumePercent = readSlider(volumeSlider) || 100;
sound.setVolume(volumePercent);
const initialBgmVol = readSlider(bgmVolumeSlider);
bgm.setVolume(initialBgmVol);
bgm.setEnabled(initialBgmVol > 0);
bgm.setMasterEnabled(sound.isEnabled());

const STORAGE_GESTURES_KEY = 'tricky_tower_touch_gestures';
let touchGesturesEnabled = loadPreference(STORAGE_GESTURES_KEY, false);
function syncTouchGestures(): void {
  input.setTouchGesturesEnabled(touchGesturesEnabled);
  btnTouchGestures.setAttribute('aria-pressed', String(touchGesturesEnabled));
  btnTouchGestures.textContent = '手機畫布滑動手勢 · ' + (touchGesturesEnabled ? '開啟' : '關閉');
}
syncTouchGestures();
btnTouchGestures.addEventListener('click', () => {
  touchGesturesEnabled = !touchGesturesEnabled;
  savePreference(STORAGE_GESTURES_KEY, touchGesturesEnabled);
  syncTouchGestures();
});

let currentKeybinds: KeybindMap = loadKeybinds();
let listeningAction: BindableAction | null = null;
const KEYBIND_ORDER: readonly BindableAction[] = [
  'left',
  'right',
  'rotateCW',
  'rotateCCW',
  'down',
  'hardDrop',
  'castLight',
  'castDark',
];

function syncKeybindUi(): void {
  input.setKeybinds(currentKeybinds);
  const k = (a: BindableAction) => escapeHtml(formatKeyCode(currentKeybinds[a]));
  getRequiredEl('hint-key-move').innerHTML = `<kbd>${k('left')}</kbd><kbd>${k('right')}</kbd> 半格移動／微推`;
  getRequiredEl('hint-key-rot').innerHTML = `<kbd>${k('rotateCW')}</kbd> / <kbd>${k('rotateCCW')}</kbd> 旋轉`;
  getRequiredEl('hint-key-down').innerHTML = `<kbd>${k('down')}</kbd> 加速`;
  getRequiredEl('hint-key-drop').innerHTML = `<kbd>${k('hardDrop')}</kbd> 急墜`;
  getRequiredEl('hint-magic').innerHTML = `<kbd>${k('castLight')}</kbd> 白魔 <kbd>${k('castDark')}</kbd> 黑魔`;
  const lightSlotKey = btnCastLight.querySelector('.magic-slot-key');
  const darkSlotKey = btnCastDark.querySelector('.magic-slot-key');
  if (lightSlotKey) lightSlotKey.textContent = formatKeyCode(currentKeybinds.castLight);
  if (darkSlotKey) darkSlotKey.textContent = formatKeyCode(currentKeybinds.castDark);

  keybindGrid.innerHTML = '';
  for (const action of KEYBIND_ORDER) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'keybind-btn' + (listeningAction === action ? ' listening' : '');
    const keyText = listeningAction === action ? '請按鍵…' : formatKeyCode(currentKeybinds[action]);
    btn.innerHTML = `<span>${KEYBIND_LABELS[action]}</span><kbd>${escapeHtml(keyText)}</kbd>`;
    btn.addEventListener('click', () => {
      listeningAction = listeningAction === action ? null : action;
      input.setCapturingKeybind(listeningAction !== null);
      syncKeybindUi();
    });
    keybindGrid.appendChild(btn);
  }
}
syncKeybindUi();

window.addEventListener('keydown', (event) => {
  if (!listeningAction) return;
  event.preventDefault();
  event.stopPropagation();
  if (event.code === 'Escape') {
    listeningAction = null;
    input.setCapturingKeybind(false);
    syncKeybindUi();
    return;
  }
  if (RESERVED_KEY_CODES.has(event.code)) return;
  currentKeybinds = assignKeybind(currentKeybinds, listeningAction, event.code);
  saveKeybinds(currentKeybinds);
  listeningAction = null;
  input.setCapturingKeybind(false);
  syncKeybindUi();
}, true);

for (const slider of [delaySlider, gapSlider]) {
  slider.addEventListener('input', () => {
    syncTiming();
    saveSlider(slider);
  });
}
for (const button of paceButtons) {
  button.addEventListener('click', () => choosePace(button.dataset.pace!));
}
volumeSlider.addEventListener('input', () => changeVolume(volumeSlider.valueAsNumber));
bgmVolumeSlider.addEventListener('input', () => {
  const val = bgmVolumeSlider.valueAsNumber;
  bgm.setVolume(val);
  bgm.setEnabled(val > 0);
  saveSlider(bgmVolumeSlider);
  syncVolumeControls();
});
previewSound.addEventListener('click', () => sound.playLand(false));
getRequiredEl('reset-preferences').addEventListener('click', () => {
  choosePace('normal');
  chooseCheer(null);
  changeVolume(100);
  bgmVolumeSlider.value = '45';
  bgm.setVolume(45);
  bgm.setEnabled(true);
  saveSlider(bgmVolumeSlider);
  touchGesturesEnabled = false;
  savePreference(STORAGE_GESTURES_KEY, false);
  syncTouchGestures();
  currentKeybinds = cloneDefaultKeybinds();
  saveKeybinds(currentKeybinds);
  listeningAction = null;
  input.setCapturingKeybind(false);
  syncKeybindUi();
  syncVolumeControls();
});
preferences.addEventListener('toggle', () => {
  if (preferences.open) preferences.scrollIntoView({ block: 'nearest' });
});

btnSound.addEventListener('click', () => {
  savePreference(STORAGE_SOUND_KEY, sound.toggle());
  syncPreferenceButtons();
});

btnGuides.addEventListener('click', () => {
  showGuides = !showGuides;
  savePreference(STORAGE_GUIDES_KEY, showGuides);
  syncPreferenceButtons();
  needsIdleRedraw = true;
});

btnLowFx.addEventListener('click', () => {
  applyLowFx(!lowFx);
  savePreference(STORAGE_LOWFX_KEY, lowFx);
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    bgm.setPlaying(false);
    input.clearHeld();
    if (screenState === 'playing' && !mp.isInRoom()) showSoloPause();
  } else if (screenState === 'menu' && !DEBUG_MAGIC) {
    updateDailyPanel();
  }
});

window.addEventListener('resize', () => {
  renderer.resize();
  needsIdleRedraw = true;
  for (const view of opponentViews.values()) {
    view.renderer.resize();
  }
});

window.addEventListener('beforeunload', () => {
  if (mp.isInRoom()) {
    void mp.leaveRoom();
  }
});

// 套用初始設定並顯示主選單（若網址帶 ?room=XXXX 則直接開啟多人大廳並預填房號）
applyLowFx(lowFx);
syncPreferenceButtons();
const initialParams = new URLSearchParams(window.location.search);
const invitedRoomRaw = (initialParams.get('room') ?? '').trim().toUpperCase();
const invitedRoomCode = /^[A-Z0-9]{4}$/.test(invitedRoomRaw) ? invitedRoomRaw : null;
const linkedChallenge = invitedRoomCode ? null : parseChallenge(initialParams);
if (linkedChallenge) applyChallengeConfig(linkedChallenge);
showMenu();
if (invitedRoomCode) {
  showMpLobby();
  inputRoomCode.value = invitedRoomCode;
  // 清掉網址列的 room 參數，避免重新整理時重複彈出
  try {
    const cleanUrl = new URL(window.location.href);
    cleanUrl.searchParams.delete('room');
    window.history.replaceState(null, '', cleanUrl.toString());
  } catch { /* 忽略不支援 history API 的環境 */ }
  if (inputNickname.value.trim()) {
    btnMpJoin.focus();
  } else {
    inputNickname.focus();
  }
}
window.setInterval(() => {
  if (screenState === 'menu' && !DEBUG_MAGIC && !document.hidden) updateDailyPanel();
}, 30_000);

// 固定時間步長主迴圈（待機／暫停時自動降頻渲染，大幅節省筆電 GPU）
let lastTime = performance.now();
let lastIdleRender = 0;
let accumulator = 0;

function loop(now: number): void {
  const frameDt = Math.min(MAX_FRAME_DT, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;

  if (roundScene && (screenState === 'result' || screenState === 'mp-result')) {
    const { scene, snapshot, viewing, hold, startedAt, ceremony, reducedMotion } = roundScene;
    const animating = viewing && !hold;
    const progress = (ceremony ? mp.getServerNow() - ceremony.startAt : now - startedAt) / 1000;
    if (ceremony && progress >= scene.duration + ceremony.awardSeconds && btnMpNextRound.disabled) {
      btnMpNextRound.disabled = btnMpBackRoom.disabled = false;
    }
    const elapsed = animating && !reducedMotion ? Math.min(scene.duration, Math.max(0, progress)) : scene.duration;
    if (viewing) {
      const counted = getCountedPieces(scene, elapsed);
      const label = ceremony ? `本輪冠軍 · ${isDeveloper(ceremony.uid) ? '👑 ' : ''}${ceremony.name}` : scene.mode === 'puzzle' ? '已計入的方塊'
        : scene.mode === 'survival' ? '本局最高高度' : '競速塔頂';
      const value = scene.mode === 'puzzle' ? `${counted} 塊`
        : scene.mode === 'survival' ? `${snapshot.bestHeightMeters.toFixed(1)} m`
        : ceremony ? `封頂 · ${snapshot.bestHeightMeters.toFixed(1)} m` : '封頂完成';
      if (roundSceneLabel.textContent !== label) roundSceneLabel.textContent = label;
      if (roundSceneValue.textContent !== value) roundSceneValue.textContent = value;
      if (animating && progress >= scene.duration) setRoundSceneView(false);
    }
    if (animating || needsIdleRedraw) {
      renderer.render(snapshot, frameDt, { showGuides: false, lowFx, ending: { scene, elapsed } });
      needsIdleRedraw = false;
    }
    requestAnimationFrame(loop);
    return;
  }

  // 聯機 3-2-1 同步倒數
  if (screenState === 'mp-countdown') {
    const room = mp.getCurrentRoom();
    if (!room) {
      countdownOverlay.classList.add('hidden');
    } else {
      const remaining = room.startAt - mp.getServerNow();
      if (remaining <= 0) {
        screenState = 'playing';
        countdownOverlay.classList.add('hidden');
        sound.playNewBest();
      } else {
        const label = remaining <= 600 ? 'GO!' : String(Math.ceil(remaining / 1000));
        if (label !== lastCountdownDisplay) {
          lastCountdownDisplay = label;
          countdownText.textContent = label;
          sound.playHoldTick();
        }
      }
    }
  }

  input.update(frameDt);

  if (screenState === 'playing' && !lowFx && now - lastMiniDraw >= 1000 / 30) {
    for (const view of opponentViews.values()) {
      if (view.drawUntil <= lastMiniDraw) continue;
      const frame = view.motion.sample(now);
      if (frame) view.renderer.render(frame, 0, { showGuides: false, lowFx: true, compact: true });
    }
    lastMiniDraw = now;
  }

  bgm.setPlaying(screenState === 'playing' && !document.hidden);

  if (screenState === 'mp-spectating') {
    // 只播放收到的高塔快照，保留自己的最終成績，不再推進本機物理。
    const snapshot = watched?.motion.sample(now) ?? finishedLocalSnapshot;
    if (snapshot) renderer.render(snapshot, frameDt, { showGuides: false, lowFx });
  } else if (screenState === 'playing') {
    accumulator += frameDt;
    while (accumulator >= FIXED_DT) {
      engine.step(FIXED_DT);
      accumulator -= FIXED_DT;
      if (screenState !== 'playing') break;
    }
    syncHud();
    if (mp.isInRoom() && screenState === 'playing') {
      const meta = engine.getPublishMeta();
      if (meta.status === 'playing' && mp.shouldPublishSnapshot(meta)) {
        mp.publishSnapshot(engine.getSnapshot(1));
      }
    }
    const alpha =
      screenState === 'playing' ? accumulator / FIXED_DT : 1;
    const renderSnap = engine.getSnapshot(alpha);
    const isTense =
      renderSnap.raceHoldSeconds > 0 ||
      Boolean(renderSnap.active?.crown) ||
      (renderSnap.mode === 'survival' && renderSnap.lives <= 1) ||
      (renderSnap.mode === 'puzzle' && renderSnap.puzzleLaserMeters - renderSnap.heightMeters <= 2.5) ||
      (renderSnap.hazard.phase === 'active' && renderSnap.hazardLevel === 'chaos');
    bgm.setTense(isTense);
    renderer.render(renderSnap, frameDt, { showGuides, lowFx });
  } else {
    const shouldDraw = needsIdleRedraw || (!lowFx && now - lastIdleRender >= 85);
    if (shouldDraw) {
      renderer.render(
        engine.getSnapshot(1),
        lowFx ? 0 : Math.min(0.1, (now - lastIdleRender) / 1000),
        { showGuides, lowFx }
      );
      lastIdleRender = now;
      needsIdleRedraw = false;
    }
  }

  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
