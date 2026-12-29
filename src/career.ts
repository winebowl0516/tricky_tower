import type { GameMode, TowerSnapshot } from './core/types';
import type { RoomData } from './net/types';

const storageKey = 'tricky_tower_career_v1';
const modes = ['race', 'survival', 'puzzle', 'endless'] as const;
const names = { race: '競速', survival: '生存', puzzle: '益智', endless: '無盡' };
export const fresh = () => ({
  solo: { race: 0, survival: 0, puzzle: 0, endless: 0 },
  rounds: { race: 0, survival: 0, puzzle: 0, endless: 0 },
  wins: { race: 0, survival: 0, puzzle: 0, endless: 0 },
  streak: 0, bestStreak: 0, titles: 0, cups: 0,
  cleanRace: 0, tuck: 0, survivalHeight: 0, puzzleBlocks: 0,
  recent: [] as { key: string; mode: GameMode; rank: number }[],
});

export type Career = ReturnType<typeof fresh>;
let session = fresh();
let memoryOnly = false;

let account: { read: () => Career; save: (data: Career) => void } | null = null;

export function useCareer(source: typeof account): void {
  account = source;
}

function read(): Career {
  return account ? structuredClone(account.read()) : guestCareer();
}

export function guestCareer(): Career {
  if (memoryOnly) return session;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return session;
    const data: Career = { ...fresh(), ...JSON.parse(raw) };
    const counters = [data.cleanRace, data.tuck, data.survivalHeight, data.puzzleBlocks, data.streak, data.bestStreak, data.titles, data.cups,
      ...modes.flatMap(mode => [data.solo[mode], data.rounds[mode], data.wins[mode]])];
    if (counters.every(n => Number.isSafeInteger(n) && n >= 0) && Array.isArray(data.recent)
      && data.recent.every(r => modes.includes(r.mode) && Number.isInteger(r.rank))) return data;
  } catch { /* 儲存空間不可用時保留本次統計。 */ }
  return session;
}

function save(data: Career): void {
  if (account) return account.save(data);
  session = data;
  try { localStorage.setItem(storageKey, JSON.stringify(data)); } catch { memoryOnly = true; }
}

// 開發者解鎖只影響呈現及外觀選擇，保留真實成就進度。
let allUnlocked = false;
export function setDeveloperUnlocks(enabled: boolean): void {
  allUnlocked = enabled;
}

const milestones = [
  ['cleanRace', '🏁', '零失誤封頂', '競速零掉塊，穩住 3 秒後封頂', 1],
  ['tuck', '🧩', '極限塞塊', '從側面塞入缺口並在裡面落地', 1],
  ['survivalHeight', '🛡️', '屹立不搖', '生存單局穩定塔高達 10 公尺', 10],
  ['puzzleBlocks', '💎', '寸土寸金', '益智單局結算有 10 塊有效方塊', 10],
  ['bestStreak', '🔥', '五連勝', '連續 5 個聯機回合拿下第一名', 5],
  ['titles', '👑', '首座王冠', '贏得一次多人錦標賽總冠軍', 1],
] as const;

function commitProgress(before: Career, after: Career): string[] {
  const unlocked = milestones.filter(([key, , , , goal]) =>
    before[key] < goal && after[key] >= goal);
  save(after);
  return unlocked.map(([, icon, name]) => icon + ' ' + name);
}

export function recordTuck(): string[] {
  const stats = read();
  if (stats.tuck) return [];
  return commitProgress(stats, { ...stats, tuck: 1 });
}

export function recordPerformance(snap: TowerSnapshot): string[] {
  const stats = read();
  if (snap.mode === 'endless') return [];
  const next = { ...stats };
  if (snap.mode === 'race' && snap.status === 'won' && snap.droppedCount === 0) next.cleanRace = 1;
  if (snap.mode === 'survival') next.survivalHeight = Math.max(stats.survivalHeight, Math.floor(snap.bestHeightMeters));
  if (snap.mode === 'puzzle') next.puzzleBlocks = Math.max(stats.puzzleBlocks, snap.puzzleScore);
  if (next.cleanRace === stats.cleanRace && next.survivalHeight === stats.survivalHeight &&
      next.puzzleBlocks === stats.puzzleBlocks) return [];
  return commitProgress(stats, next);
}

function renderMilestones(panel: HTMLElement, stats: Career): void {
  const count = allUnlocked ? milestones.length : milestones.filter(([key, , , , goal]) => stats[key] >= goal).length;
  panel.innerHTML = `<h3>成就收藏 <small>已解鎖 ${count} / ${milestones.length}</small></h3>` +
    milestones.map(([key, icon, name, rule, goal]) => {
      const done = allUnlocked || stats[key] >= goal;
      return `<div class="milestone ${done ? 'earned' : ''}">
        <span aria-hidden="true">${icon}</span>
        <div><strong>${name}</strong><small>${rule}</small>
        ${!done && goal > 1 ? `<progress aria-label="${name}" max="${goal}" value="${stats[key]}"></progress>` : ''}</div>
        <b>${done ? '已解鎖' : goal > 1 ? stats[key] + ' / ' + goal : '未解鎖'}</b>
      </div>`;
    }).join('');
}

export function countSolo(mode: GameMode): void {
  const stats = read();
  stats.solo[mode]++;
  save(stats);
}

export function countMatch(room: RoomData, uid: string): string[] {
  const order = room.lastRoundOrder ?? [];
  const rank = order.indexOf(uid) + 1;
  if (!rank || (room.initialPlayers ?? order.length) < 2 || room.awardedRoundId !== room.roundId) return [];
  const stats = read();
  const key = [room.code, room.createdAt, room.roundId, room.startAt].join('/');
  if (stats.recent.some(r => r.key === key)) return [];
  const before = { ...stats };
  stats.rounds[room.mode]++;
  if (rank === 1) stats.wins[room.mode]++;
  stats.streak = rank === 1 ? stats.streak + 1 : 0;
  stats.bestStreak = Math.max(stats.bestStreak, stats.streak);
  if (room.championId === uid) stats.titles++;
  stats.cups += Number(room.lastAwarded?.[uid] ?? 0);
  stats.recent.unshift({ key, mode: room.mode, rank });
  stats.recent.length = Math.min(10, stats.recent.length);
  return commitProgress(before, stats);
}

export function renderCareer(panel: HTMLElement, best: Record<GameMode, string>): void {
  const stats = read();
  const sum = (counts: Career['rounds']) => modes.reduce((a, mode) => a + counts[mode], 0);
  const played = sum(stats.rounds);
  const won = sum(stats.wins);
  const rate = played ? Math.round(1000 * won / played) / 10 + '%' : '—';
  panel.innerHTML = `
    <div class="career-highlight">
      <div><small>聯機勝率</small><strong>${rate}</strong><span>${played} 回合 · ${won} 勝</span></div>
      <div><small>目前連勝</small><strong>${stats.streak}</strong><span>最高 ${stats.bestStreak} 連勝</span></div>
      <div><small>錦標賽冠軍</small><strong>${stats.titles}</strong><span>累積 ${stats.cups} 盃</span></div>
    </div>
    <section class="milestones" aria-label="成就收藏"></section>
    <h3>最近聯機名次 <small>最新在左</small></h3>
    <div class="career-history"></div>
    <h3>各模式戰績 <small>單人共 ${sum(stats.solo)} 局</small></h3>
    <table><thead><tr><th>模式</th><th>單人局數</th><th>聯機勝場／回合</th></tr></thead>
    <tbody>${modes.map(m => `<tr><th scope="row">${names[m]}</th><td>${stats.solo[m]}</td>
      <td>${m === 'endless' ? '—' : stats.wins[m] + ' / ' + stats.rounds[m]}</td></tr>`).join('')}</tbody></table>
    <h3>單人最佳紀錄</h3><dl></dl>
    <p>場次從更新後開始累積。只計已結算的單人局及至少兩人開局的聯機回合。</p>`;
  renderMilestones(panel.querySelector<HTMLElement>('.milestones')!, stats);
  const history = panel.querySelector('.career-history')!;
  if (!stats.recent.length) history.textContent = '完成第一場多人對戰後，這裡會顯示最近 10 回合。';
  for (const { rank, mode } of stats.recent) {
    const badge = document.createElement('span');
    badge.dataset.rank = String(rank);
    badge.textContent = names[mode] + ' #' + rank;
    history.append(badge);
  }
  const list = panel.querySelector('dl')!;
  for (const m of modes) {
    const label = document.createElement('dt');
    const value = document.createElement('dd');
    label.textContent = names[m];
    value.textContent = best[m];
    list.append(label, value);
  }
}

/** 外觀沿用成就門檻，不另外儲存解鎖清單。 */
export function skinRequirements() {
  const stats = read();
  function requirement(key: typeof milestones[number][0]): string {
    const [, , title, , goal] = milestones.find(row => row[0] === key)!;
    return allUnlocked || stats[key] >= goal ? '' : title;
  }
  return {
    classic: '', wood: requirement('tuck'), ice: requirement('puzzleBlocks'),
    jade: requirement('survivalHeight'), lava: requirement('bestStreak'),
  };
}
