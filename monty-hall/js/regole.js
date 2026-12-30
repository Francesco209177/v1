/*
 * Le regole del gioco e le probabilita': le stesse del programma in C (monty.c).
 */
export const rnd = n => Math.floor(Math.random() * n);

/* le k porte aperte dal conduttore: mai quella del giocatore; se sa = true evita anche l'auto */
export function apriPorte(N, k, auto, scelta, sa) {
  const c = [];
  for (let i = 0; i < N; i++) if (i !== scelta && !(sa && i === auto)) c.push(i);
  for (let i = 0; i < k; i++) { const j = i + rnd(c.length - i); [c[i], c[j]] = [c[j], c[i]]; }
  return c.slice(0, k);
}
/* un'altra porta ancora chiusa, a caso */
export function altraPorta(N, scelta, aperte) {
  const o = new Set(aperte);
  let p;
  do p = rnd(N); while (p === scelta || o.has(p));
  return p;
}
/* 1 = vinta, 0 = persa, -1 = annullata (il conduttore a caso ha scoperto l'auto) */
export function partita(N, k, sa, cambia) {
  const auto = rnd(N), s = rnd(N), a = apriPorte(N, k, auto, s, sa);
  if (a.includes(auto)) return -1;
  return +((cambia ? altraPorta(N, s, a) : s) === auto);
}
/* probabilita' di vincere [restando, cambiando] */
export const teoria = (N, k, sa) => sa ? [1 / N, (N - 1) / N / (N - 1 - k)] : [1 / (N - k), 1 / (N - k)];
