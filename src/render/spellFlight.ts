/** 攻擊提示與網路事件分離，動畫不延後法術判定。 */
export function spellFlight(app: HTMLElement, card: HTMLElement | undefined, icon: string, incoming: boolean): void {
  if (!card || !card.offsetWidth || typeof card.animate !== 'function') return;
  const bounds = app.getBoundingClientRect();
  const target = card.getBoundingClientRect();
  const other = [target.left + target.width / 2 - bounds.left, target.top + target.height / 2 - bounds.top];
  const self = [bounds.width / 2, bounds.height * 0.58];
  const [start, end] = incoming ? [other, self] : [self, other];
  const orb = document.createElement('span');
  orb.className = 'spell-flight';
  orb.textContent = icon;
  orb.setAttribute('aria-hidden', 'true');
  app.append(orb);
  const frames = Array.from({ length: 17 }, (_, i) => {
    const t = i / 16;
    const x = start[0] + (end[0] - start[0]) * t;
    const y = start[1] + (end[1] - start[1]) * t - 76 * Math.sin(Math.PI * t);
    return { transform: `translate(${x}px,${y}px) scale(${0.7 + t * 0.6})`, opacity: Math.min(1, (1 - t) * 6) };
  });
  const flight = orb.animate(frames, { duration: 440, easing: 'ease-in' });
  flight.onfinish = flight.oncancel = () => orb.remove();
  card.animate([{ boxShadow: '0 0 22px 5px #da8bff' }, { boxShadow: '0 0 0 transparent' }],
    { duration: 480, delay: incoming ? 0 : 330 });
}
