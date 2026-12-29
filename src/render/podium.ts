import { markPlayer } from './developer';
import { validSkin } from './skins';
import { decodeCompactSnapshot, type RoomData, type RoomPlayer } from '../net/types';
import { drawPodiumTower } from './TowerRenderer';

/** 回合名次只用來打破累積獎盃同分。 */
export function showPodium(panel: HTMLElement, room: RoomData, players: RoomPlayer[], lowFx: boolean): void {
  panel.replaceChildren();
  panel.classList.toggle('hidden', !room.championId);
  if (!room.championId) return;
  panel.classList.toggle('still', lowFx);
  const cups = (id: string) => room.trophies?.[id] ?? 0;
  const leaders = [...players].sort((a, b) => cups(b.uid) - cups(a.uid)).slice(0, 3);
  const stage = document.createElement('div');
  stage.className = 'podium-stage';
  for (const [i, player] of leaders.entries()) {
    const place = document.createElement('div');
    place.className = 'podium-place';
    place.dataset.rank = String(i + 1);
    place.setAttribute('aria-label', `總排名第 ${i + 1} 名，${player.name}，${cups(player.uid)} 盃`);
    const tower = player.uid === room.winnerId ? room.ceremony?.tower ?? room.snapshots?.[player.uid]
      : room.snapshots?.[player.uid];
    if (tower?.s?.length) {
      const canvas = document.createElement('canvas');
      canvas.width = 240;
      canvas.height = 180;
      drawPodiumTower(canvas, decodeCompactSnapshot(tower, room.mode, room.raceTargetMeters,
        room.activePlatformType, room.seed).stacked, validSkin(tower.skin));
      place.appendChild(canvas);
    }
    const label = document.createElement('strong');
    label.textContent = player.name;
    markPlayer(label, player.uid);
    const step = document.createElement('div');
    step.className = 'podium-step';
    step.textContent = `${i === 0 ? '♛' : i + 1} · ${cups(player.uid)} 盃`;
    place.append(label, step);
    stage.appendChild(place);
  }
  if (!lowFx) {
    for (let i = 0; i < 3; i++) {
      const burst = document.createElement('i');
      burst.className = 'podium-burst';
      burst.setAttribute('aria-hidden', 'true');
      for (let j = 0; j < 12; j++) {
        const ray = document.createElement('b');
        ray.style.transform = `rotate(${30 * j}deg) translateY(-24px)`;
        burst.appendChild(ray);
      }
      stage.appendChild(burst);
    }
    for (let i = 0; i < 24; i++) {
      const strip = document.createElement('i');
      strip.className = 'podium-confetti';
      strip.style.left = `${(i * 37) % 100}%`;
      strip.style.animationDelay = `${0.45 + (i % 7) * 0.13}s`;
      strip.style.background = ['#ffdf74', '#84edf9', '#ff93c7', '#ad99ff'][i % 4];
      stage.appendChild(strip);
    }
  }
  const heading = document.createElement('strong');
  heading.textContent = '本輪獎牌';
  panel.append(stage, heading);
}
