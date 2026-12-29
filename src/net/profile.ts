import { fresh, type Career } from '../career';

export interface SavedRecords {
  endlessBestMeters: number;
  survivalBestMeters: number;
  puzzleBestBlocks: number;
  raceBestSeconds: Record<string, number>;
}

export const newProfile = () => ({
  stats: fresh(),
  records: { endlessBestMeters: 0, survivalBestMeters: 0, puzzleBestBlocks: 0, raceBestSeconds: {} } as SavedRecords,
  skin: 'classic', cheer: 'cheer',
  daily: {} as Record<string, number>,
  imported: {} as Record<string, boolean>,
  applied: {} as Record<string, number>,
});
export type Profile = ReturnType<typeof newProfile>;
export type Change = {
  daily?: { date: string; score: number; race: boolean };
  stats?: Career; records?: SavedRecords; skin?: string; cheer?: string; importId?: string;
};

// 累加計數器只傳本次差額，成就門檻則取歷史最高值。
export function difference(before: Career, next: Career): Career {
  const delta = structuredClone(next);
  for (const group of ['solo', 'rounds', 'wins'] as const) {
    for (const mode of Object.keys(delta[group]) as (keyof Career['solo'])[]) {
      delta[group][mode] -= before[group][mode];
    }
  }
  delta.cups -= before.cups;
  delta.titles -= before.titles;
  delta.recent = next.recent.filter(item => !before.recent.some(old => old.key === item.key));
  return delta;
}

export function applyChange(profile: Profile, change: Change): void {
  const { stats, records, skin, cheer, importId } = change;
  if (importId) {
    if (profile.imported[importId]) return;
    profile.imported[importId] = true;
  }
  if (stats) {
    const target = profile.stats;
    const match = stats.recent[0];
    if (!importId && match && target.recent.some(r => r.key === match.key)) return;
    for (const group of ['solo', 'rounds', 'wins'] as const) {
      for (const mode of Object.keys(target[group]) as (keyof Career['solo'])[]) {
        target[group][mode] += stats[group][mode];
      }
    }
    target.cups += stats.cups;
    target.titles += stats.titles;
    if (importId) target.streak = Math.max(target.streak, stats.streak);
    else if (match) target.streak = match.rank === 1 ? target.streak + 1 : 0;
    for (const key of ['bestStreak','tuck','cleanRace','survivalHeight','puzzleBlocks'] as const) {
      target[key] = Math.max(target[key], stats[key]);
    }
    target.bestStreak = Math.max(target.streak, target.bestStreak);
    target.recent = (importId ? [...target.recent, ...stats.recent] : [...stats.recent, ...target.recent]).slice(0, 10);
  }
  if (records) {
    const best = profile.records;
    for (const key of ['survivalBestMeters','endlessBestMeters','puzzleBestBlocks'] as const) {
      best[key] = Math.max(best[key], records[key]);
    }
    for (const [key, time] of Object.entries(records.raceBestSeconds)) {
      if (Number.isFinite(time) && time > 0) best.raceBestSeconds[key] = Math.min(best.raceBestSeconds[key] ?? Infinity, time);
    }
  }
  if (change.daily) {
    const { date, score, race } = change.daily;
    const old = profile.daily[date];
    profile.daily[date] = old === undefined ? score : race ? Math.min(old, score) : Math.max(old, score);
    for (const key of Object.keys(profile.daily).sort().slice(0, -90)) delete profile.daily[key];
  }
  if (skin) profile.skin = skin;
  if (cheer) profile.cheer = cheer;
}

export type Entry = { seq: number; change: Change };
export function replay(base: Profile, device: string, queue: Entry[]): Profile {
  const profile = structuredClone(base);
  for (const { seq, change } of queue) {
    if (seq <= (profile.applied[device] ?? 0)) continue;
    applyChange(profile, change);
    profile.applied[device] = seq;
  }
  return profile;
}
