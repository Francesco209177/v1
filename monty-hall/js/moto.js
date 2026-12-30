/* Animazioni a tempo: anima(durata, passo, {ritardo, curva, gruppo, dopo}) */
export const curve = {
  piano: t => t, morbida: t => t * t * (3 - 2 * t), esce: t => 1 - (1 - t) ** 3, entra: t => t * t * t,
  lunga: t => t < .5 ? 8 * t ** 4 : 1 - 8 * (1 - t) ** 4,
  molla: t => 1 - Math.exp(-6 * t) * Math.cos(9 * t) * (1 - t)
};
export const calmo = matchMedia('(prefers-reduced-motion:reduce)').matches;
let vivi = [];
export function anima(durata, passo, { ritardo = 0, curva = curve.morbida, gruppo = '', dopo } = {}) {
  if (calmo) { passo(1); dopo?.(); return; }
  vivi.push({ durata, t: -ritardo, passo, curva, gruppo, dopo });
}
export const ferma = gruppo => { vivi = vivi.filter(v => v.gruppo !== gruppo); };
export function scorri(dt) {
  const ora = vivi;
  vivi = [];
  for (const v of ora) {
    v.t += dt;
    const t = Math.min(1, v.t / v.durata);
    if (t >= 0) v.passo(v.curva(t));
    if (t < 1) vivi.push(v); else v.dopo?.();
  }
  return vivi.length;
}
export const mischia = (a, b, t) => a + (b - a) * t;
export const taglia = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const rampa = (a, b, v) => { const t = taglia((v - a) / (b - a)); return t * t * (3 - 2 * t); };
