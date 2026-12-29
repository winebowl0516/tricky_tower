import { COMPACT_CROWN_FLAG, type RoomData } from './types';

/** 即時名次和房主結算共用排序，避免各端因名單順序不同而判出不同勝負。 */
export function rankRound(room: RoomData) {
  const players = Object.values(room.players ?? {});
  const snaps = room.snapshots ?? {};
  const finished = (id: string) => snaps[id]?.st === 1 &&
    (!room.raceHostResolves || snaps[id].r === room.roundId);
  const alive = players.filter(p => snaps[p.uid]?.st !== 2).length;
  const decided = Boolean(room.winnerId) || (room.mode === 'race'
    ? room.raceHostResolves === true && players.some(p => finished(p.uid))
    : alive === 0 || (room.mode === 'survival' && (room.initialPlayers ?? players.length) > 1 && alive === 1));

  const ranked = players.sort((a, b) => {
    if (a.uid === b.uid) return 0;
    if (a.uid === room.winnerId) return -1;
    if (b.uid === room.winnerId) return 1;
    const x = snaps[a.uid];
    const y = snaps[b.uid];
    const tie = a.joinedAt - b.joinedAt || (a.uid < b.uid ? -1 : 1);
    const height = (y?.bh ?? 0) - (x?.bh ?? 0);
    if (room.mode === 'race') {
      const fx = finished(a.uid);
      const fy = finished(b.uid);
      if (fx !== fy) return fx ? -1 : 1;
      if (fx) return x.t - y.t || tie;
      const progress = (s: typeof x) => ((s?.a?.[4] ?? 0) & COMPACT_CROWN_FLAG) ? 2 : s?.rh > 0 ? 1 : 0;
      return progress(y) - progress(x) || height || tie;
    }
    if (room.mode === 'puzzle') {
      const score = (y?.sc ?? 0) - (x?.sc ?? 0);
      return score || (x?.st === 2 && y?.st === 2 ? x.t - y.t : Number(y?.st === 2) - Number(x?.st === 2)) || tie;
    }
    if (x?.st === 2 && y?.st === 2) return y.t - x.t || height || tie;
    if (x?.st === 2 || y?.st === 2) return x?.st === 2 ? 1 : -1;
    return (y?.l ?? 0) - (x?.l ?? 0) || height || tie;
  });
  return { ranked, decided };
}
