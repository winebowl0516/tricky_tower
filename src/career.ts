import type { GameMode } from './core/types';
import type { RoomData } from './net/types';

const storageKey = 'tricky_tower_career_v1';
const modes = ['race', 'survival', 'puzzle', 'endless'] as const;
const names = { race: '競速', survival: '生存', puzzle: '益智', endless: '無盡' };
const fresh = () => ({
  solo: { race: 0, survival: 0, puzzle: 0, endless: 0 },
  rounds: { race: 0, survival: 0, puzzle: 0, endless: 0 },
  wins: { race: 0, survival: 0, puzzle: 0, endless: 0 },
  streak: 0, bestStreak: 0, titles: 0, cups: 0,
  recent: [] as { key: string; mode: GameMode; rank: number }[],
});

type Career = ReturnType<typeof fresh>;
let session = fresh();
let memoryOnly = false;

function read(): Career {
  if (memoryOnly) return session;
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return session;
    const data: Career = JSON.parse(raw);
    const counters = [data.streak, data.bestStreak, data.titles, data.cups,
      ...modes.flatMap(mode => [data.solo[mode], data.rounds[mode], data.wins[mode]])];
    if (counters.every(n => Number.isSafeInteger(n) && n >= 0) && Array.isArray(data.recent)
      && data.recent.every(r => modes.includes(r.mode) && Number.isInteger(r.rank))) return data;
  } catch { /* 儲存空間不可用時保留本次統計。 */ }
  return session;
}

function save(data: Career): void {
  session = data;
  try { localStorage.setItem(storageKey, JSON.stringify(data)); } catch { memoryOnly = true; }
}

export function countSolo(mode: GameMode): void {
  const stats = read();
  stats.solo[mode]++;
  save(stats);
}

export function countMatch(room: RoomData, uid: string): void {
  const order = room.lastRoundOrder ?? [];
  const rank = order.indexOf(uid) + 1;
  if (!rank || (room.initialPlayers ?? order.length) < 2 || room.awardedRoundId !== room.roundId) return;
  const stats = read();
  const key = [room.code, room.createdAt, room.roundId, room.startAt].join('/');
  if (stats.recent.some(r => r.key === key)) return;
  stats.rounds[room.mode]++;
  if (rank === 1) stats.wins[room.mode]++;
  stats.streak = rank === 1 ? stats.streak + 1 : 0;
  stats.bestStreak = Math.max(stats.bestStreak, stats.streak);
  if (room.championId === uid) stats.titles++;
  stats.cups += Number(room.lastAwarded?.[uid] ?? 0);
  stats.recent.unshift({ key, mode: room.mode, rank });
  stats.recent.length = Math.min(10, stats.recent.length);
  save(stats);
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
    <h3>最近聯機名次 <small>最新在左</small></h3>
    <div class="career-history"></div>
    <h3>各模式戰績 <small>單人共 ${sum(stats.solo)} 局</small></h3>
    <table><thead><tr><th>模式</th><th>單人局數</th><th>聯機勝場／回合</th></tr></thead>
    <tbody>${modes.map(m => `<tr><th scope="row">${names[m]}</th><td>${stats.solo[m]}</td>
      <td>${m === 'endless' ? '—' : stats.wins[m] + ' / ' + stats.rounds[m]}</td></tr>`).join('')}</tbody></table>
    <h3>單人最佳紀錄</h3><dl></dl>
    <p>場次從更新後開始累積。只計已結算的單人局及至少兩人開局的聯機回合。</p>`;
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
