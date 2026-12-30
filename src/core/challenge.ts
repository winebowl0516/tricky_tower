import { RULES } from './constants';
import { SeededRng } from './rng';
import type { GameMode, HazardLevel, PlatformType } from './types';

export interface ChallengeConfig {
  seed: string;
  mode: GameMode;
  raceTargetMeters: number;
  hazardLevel: HazardLevel;
  platformType: PlatformType;
  /** 發起人在該局的成績（競速：秒數；生存／無盡：高度公尺；益智：方塊數） */
  score?: number;
  /** 發起人名稱（選填） */
  challenger?: string;
}

const MODES = ['race', 'survival', 'puzzle', 'endless'] as const;
const HAZARDS = ['off', 'normal', 'chaos'] as const;
const PLATFORMS = ['normal', 'wide', 'stepped', 'narrow', 'split', 'procedural'] as const;
const taipeiDate = new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function normalizeSeed(value: string): string {
  return value.trim().toUpperCase().slice(0, 16).trimEnd();
}

export function getDailyChallenge(now = new Date()): { date: string; config: ChallengeConfig } {
  const parts = taipeiDate.formatToParts(now);
  const year = Number(parts.find(part => part.type === 'year')?.value);
  const month = Number(parts.find(part => part.type === 'month')?.value);
  const day = Number(parts.find(part => part.type === 'day')?.value);
  const dayIndex = Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
  const date = `${year}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
  const seed = `DAILY${date}`;
  const rng = new SeededRng(seed + '_CONFIG');
  const mode = MODES[dayIndex % 3];
  const raceTargetMeters = mode === 'race' && rng.next() < 0.5 ? 25 : 15;
  const hazardLevel = mode !== 'puzzle' && rng.next() < 0.5 ? 'normal' : 'off';
  const platformType = PLATFORMS[Math.floor(rng.next() * PLATFORMS.length)];
  return { date, config: { seed, mode, raceTargetMeters, hazardLevel, platformType } };
}

export function challengeParams(config: ChallengeConfig): URLSearchParams {
  const params = new URLSearchParams({
    challenge: '1',
    seed: config.seed,
    mode: config.mode,
    target: String(config.raceTargetMeters),
    hazard: config.hazardLevel,
    platform: config.platformType,
  });
  if (typeof config.score === 'number' && Number.isFinite(config.score) && config.score > 0) {
    const rounded = config.mode === 'puzzle'
      ? Math.round(config.score)
      : Math.round(config.score * 100) / 100;
    params.set('score', String(rounded));
  }
  const by = config.challenger?.trim().slice(0, 16);
  if (by) params.set('by', by);
  return params;
}

export function parseChallenge(params: URLSearchParams): ChallengeConfig | null {
  if (params.get('challenge') !== '1') return null;
  const seed = normalizeSeed(params.get('seed') ?? '');
  const mode = MODES.find(value => value === params.get('mode'));
  const raceTargetMeters = RULES.raceTargets.find(value => String(value) === params.get('target'));
  const hazardLevel = HAZARDS.find(value => value === params.get('hazard'));
  const platformType = PLATFORMS.find(value => value === params.get('platform'));
  if (!seed || !mode || !raceTargetMeters || !hazardLevel || !platformType) return null;
  const rawScore = params.get('score');
  const parsedScore = rawScore !== null ? Number(rawScore) : NaN;
  const score = Number.isFinite(parsedScore) && parsedScore > 0 && parsedScore <= 100000
    ? parsedScore
    : undefined;
  const challenger = params.get('by')?.trim().slice(0, 16) || undefined;
  return {
    seed,
    mode,
    raceTargetMeters,
    hazardLevel: mode === 'puzzle' ? 'off' : hazardLevel,
    platformType,
    ...(score !== undefined ? { score } : {}),
    ...(challenger ? { challenger } : {}),
  };
}
