/** 月升、極光與高空行星。背景不使用遊戲亂數。 */
export function drawUpperSky(ctx: CanvasRenderingContext2D, w: number, h: number,
  meters: number, time: number, lowFx: boolean): void {
  const fade = (start: number, span: number) => Math.min(1, Math.max(0, (meters - start) / span));
  const moon = fade(16, 11);
  if (!moon) return;
  const aurora = fade(24, 13);
  const space = fade(38, 14);
  const tick = lowFx ? 0 : time;
  ctx.save();
  if (aurora > 0) {
    const steps = lowFx ? 18 : 48;
    for (let band = 0; band < 2; band++) {
      const y = h * (0.35 + 0.12 * band);
      const path = new Path2D();
      const color = band ? '129,180,255' : '68,255,197';
      const grad = ctx.createLinearGradient(0, y - h * .28, 0, y + h * .11);
      grad.addColorStop(0, 'rgba(' + color + ',0)');
      grad.addColorStop(.72, 'rgba(' + color + ',0.42)');
      grad.addColorStop(1, 'rgba(' + color + ',0.12)');
      path.moveTo(0, 0);
      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const wave = Math.sin(u * 6.8 + tick * .22 + band) * .064
          + Math.sin(u * 13 - tick * .33 + band * 2) * .023;
        path.lineTo(w * u, y + wave * h);
      }
      path.lineTo(w, 0);
      ctx.fillStyle = grad;
      ctx.globalAlpha = aurora * (1 - space * .62);
      ctx.fill(path);
    }
  }
  const x = w * .22;
  const y = h * (.4 - .15 * moon);
  const radius = Math.min(42, w * .058);
  ctx.globalAlpha = moon * (1 - space);
  const halo = ctx.createRadialGradient(x, y, radius * .75, x, y, radius * 3);
  halo.addColorStop(0, '#f2edff66'); halo.addColorStop(1, '#a6d5ff00');
  ctx.fillStyle = halo;
  ctx.fillRect(x - radius * 3, y - radius * 3, radius * 6, radius * 6);
  ctx.fillStyle = '#fff1cf';
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#dfbd933d';
  for (const [a,b,r] of [[-.3,-.32,.21],[.38,.28,.17],[-.4,.2,.09]]) {
    ctx.beginPath();
    ctx.arc(x + a * radius, y + b * radius, r * radius, 0, Math.PI * 2);
    ctx.fill();
  }
  if (space > 0) {
    ctx.globalAlpha = space * .89;
    ctx.translate(x, h * .29);
    ctx.rotate(-.34);
    const r = radius * 1.48;
    const body = ctx.createLinearGradient(0, -r, 0, r);
    body.addColorStop(0, '#fff3bd'); body.addColorStop(.43, '#e49299');
    body.addColorStop(.5, '#fcbea3'); body.addColorStop(.78, '#925c9c'); body.addColorStop(1, '#47376e');
    ctx.strokeStyle = '#fde5baaa'; ctx.lineWidth = r * .13;
    ctx.beginPath(); ctx.ellipse(0, 0, r * 1.95, r * .37, 0, Math.PI, 2 * Math.PI); ctx.stroke();
    ctx.fillStyle = body;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(0, 0, r * 1.95, r * .37, 0, 0, Math.PI); ctx.stroke();
  }
  ctx.restore();
}
