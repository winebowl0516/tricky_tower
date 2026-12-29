import { PIECE_PALETTES, type PiecePalette } from '../core/constants';
import type { PieceKind } from '../core/types';

export const skins = {
  classic: '經典石磚', wood: '暖木工坊', ice: '冰晶稜鏡', jade: '翡翠庭園', lava: '熔岩裂紋',
};
export type Skin = keyof typeof skins;

export function validSkin(value: unknown): Skin {
  return typeof value === 'string' && Object.hasOwn(skins, value) ? value as Skin : 'classic';
}

const shades = { I: 0, O: 1, T: 2, S: 3, Z: 4, J: 5, L: 6, cap: 0 };
const hues = {
  wood: [30, 42, 20, 35, 12, 26, 16],
  ice: [186, 205, 255, 175, 225, 214, 195],
  jade: [171, 84, 145, 122, 160, 182, 103],
  lava: [17, 35, 350, 28, 3, 337, 9],
};
const cache = new Map<string, PiecePalette>();
export function skinPalette(kind: PieceKind, skin: Skin): PiecePalette {
  if (skin === 'classic' || kind === 'cap') return PIECE_PALETTES[kind];
  const key = skin + kind;
  const saved = cache.get(key);
  if (saved) return saved;
  const hue = hues[skin][shades[kind]];
  const saturation = skin === 'wood' ? 58 : 74;
  const l = (skin === 'lava' ? 29 : skin === 'ice' ? 63 : 43) + shades[kind] % 3 * 5;
  const color = (light: number) => `hsl(${hue} ${saturation}% ${light}%)`;
  const palette = { base: color(l), dark: color(l - 17), border: color(Math.max(8, l - 32)),
    light: color(l + 19), accent: color(l + 26) };
  cache.set(key, palette);
  return palette;
}

/** 以方塊邊長為單位畫材質，讓縮圖與主畫面共用紋理。 */
export function drawTexture(ctx: CanvasRenderingContext2D, skin: Skin, x: number, y: number, unit: number): void {
  if (skin === 'classic') return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(unit, unit);
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.lineWidth = .04;
  ctx.beginPath();
  if (skin === 'wood') {
    ctx.strokeStyle = '#50261188';
    for (const d of [-.16, .02, .20]) {
      ctx.moveTo(-.31, d);
      ctx.bezierCurveTo(-.06, d - .13, .07, d + .1, .31, d - .035);
    }
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(.09, -.045, .11, .05, .1, 0, Math.PI * 2);
    ctx.stroke();
  } else if (skin === 'ice') {
    ctx.fillStyle = '#ffffff76';
    ctx.moveTo(-.35, .25); ctx.lineTo(-.15, -.33); ctx.lineTo(.29, -.33);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#eefcff9c';
    ctx.beginPath();
    ctx.moveTo(-.22, .33); ctx.lineTo(.34, -.19); ctx.lineTo(.34, -.06);
    ctx.closePath(); ctx.fill();
  } else if (skin === 'jade') {
    ctx.strokeStyle = '#d5ffcbac';
    ctx.moveTo(-.22, .22); ctx.quadraticCurveTo(-.33, -.19, .24, -.24);
    ctx.quadraticCurveTo(.23, .27, -.22, .22); ctx.lineTo(.08, -.08); ctx.stroke();
  } else {
    ctx.moveTo(-.32, -.28); ctx.lineTo(-.05, -.02); ctx.lineTo(-.15, .15);
    ctx.lineTo(.06, .34); ctx.moveTo(-.05, -.02); ctx.lineTo(.14, -.06); ctx.lineTo(.31, -.26);
    ctx.strokeStyle = '#ff651d'; ctx.lineWidth = .11; ctx.stroke();
    ctx.strokeStyle = '#ffe276'; ctx.lineWidth = .045; ctx.stroke();
  }
  ctx.restore();
}
