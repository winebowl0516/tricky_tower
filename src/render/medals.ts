import { markPlayer } from './developer';
import type { RoomData, RoomPlayer } from '../net/types';

const metals = [
  ['金牌', '#fff8ae', '#ffbf31', '#9a4909'],
  ['銀牌', '#ffffff', '#c3dcf5', '#536e99'],
  ['銅牌', '#ffe2b7', '#f49b61', '#863e28'],
];

function insignia(rank: number): string {
  const metal = metals[rank - 1];
  if (!metal) return `<span class="place-number">第 ${rank} 名</span>`;
  const [name, light, mid, dark] = metal;
  const id = `round-metal-${rank}`;
  return `<svg class="round-medal" viewBox="0 0 64 72" role="img" aria-label="第 ${rank} 名，${name}">
    <defs>
      <linearGradient id="${id}" x2="75%" y2="100%">
        <stop stop-color="${mid}"/><stop offset=".32" stop-color="${light}"/>
        <stop offset=".58" stop-color="${mid}"/><stop offset="1" stop-color="${dark}"/>
      </linearGradient>
    </defs>
    <path fill="#3852ba" d="M9 2h17l13 23-14 8Z"/>
    <path fill="#658cff" d="M55 2H38L25 25l14 8Z"/>
    <path stroke="#abd5ff" stroke-width="3" d="M15 2l12 21M49 2 37 23"/>
    <circle cx="32" cy="44" r="25" fill="${dark}"/>
    <circle cx="32" cy="42" r="25" fill="url(#${id})" stroke="${light}"/>
    <circle cx="32" cy="42" r="20" fill="none" stroke="${dark}" opacity=".68" stroke-width="2"/>
    <path fill="${light}" d="m13 11 2 6 6 2-6 2-2 6-2-6-6-2 6-2zm38 37 2 5 5 2-5 2-2 5-2-5-5-2 5-2z"/>
    <text x="32" y="52" text-anchor="middle" fill="${dark}" stroke="${light}" stroke-width="1.5" paint-order="stroke" font-family="Fredoka, sans-serif" font-weight="900" font-size="28">${rank}</text>
  </svg>`;
}

export function showMedals(list: HTMLElement, room: RoomData, players: RoomPlayer[], me: string | null, target: number) {
  const order = room.lastRoundOrder ?? [];
  const awards = room.awardedRoundId === room.roundId ? room.lastAwarded : undefined;
  const rows = players.map((p, index) => {
    const rank = order.indexOf(p.uid) + 1 || index + 1;
    return { uid: p.uid, name: p.name, mine: p.uid === me, rank, total: room.trophies?.[p.uid] ?? 0, gain: awards?.[p.uid] };
  });
  // 對手的最後幾次快照可能晚到，避免重播頒獎動畫。
  const key = JSON.stringify([room.code, room.roundId, target, room.championId, rows]);
  if (list.dataset.result === key) return;
  list.dataset.result = key;
  list.setAttribute('aria-label', '本回合獎牌與累積獎盃');
  const overall = [...rows].sort((a, b) => b.total - a.total || a.rank - b.rank);
  const items = rows.map((row, index) => {
    const { name, mine, rank, total, gain } = row;
    const li = document.createElement('li');
    li.classList.toggle('is-me', mine);
    li.classList.toggle('is-winner', rank === 1);
    li.style.setProperty('--delay', `${(rows.length - index - 1) * 220}ms`);
    li.innerHTML = `${insignia(rank)}
      <div class="medal-details">
        ${room.championId ? `<small>總排名 第 ${overall.indexOf(row) + 1} 名</small>` : ''}
        <div class="medal-owner"><strong></strong>${mine ? '<b>你</b>' : ''}</div>
        <div class="cup-progress"><progress aria-label="累積獎盃" max="${Number(target)}" value="${Number(total)}"></progress>
        <span>🏆 ${Number(total)} / ${Number(target)}</span></div>
      </div>
      <span class="medal-gain">${gain == null ? '—' : '+' + Number(gain)}<small>本輪獎盃</small></span>`;
    const label = li.querySelector('strong')!;
    label.textContent = name;
    markPlayer(label, row.uid);
    return li;
  });
  list.replaceChildren(...items);
}
