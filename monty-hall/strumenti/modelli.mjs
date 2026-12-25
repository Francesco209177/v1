/*
 * Genera lib/modelli.js: capra, conduttore e auto dello studio 3D.
 * Serve solo a chi vuole cambiare i modelli. Uso: node strumenti/modelli.mjs
 *
 * Ogni forma e' una funzione f(x,y,z): negativa dentro, positiva fuori.
 * Le forme si fondono tra loro (unisci) e poi si ricava la superficie f = 0.
 */
import { writeFileSync } from 'node:fs';

const { sqrt, abs, max, min, hypot, sin, cos, exp } = Math;
const stringi = (v, a, b) => max(a, min(b, v));
const liscio = v => { const t = stringi(v, 0, 1); return t * t * (3 - 2 * t); };
const unisci = (k, ...d) => d.reduce((a, b) => { const h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k / 4; });
const taglia = (k, ...d) => -unisci(k, ...d.map(v => -v));
/* tronco di cono con le punte tonde, da A (raggio r) a B (raggio s) */
const osso = (x, y, z, A, B, r, s) => {
  const bx = B[0] - A[0], by = B[1] - A[1], bz = B[2] - A[2], px = x - A[0], py = y - A[1], pz = z - A[2];
  const t = stringi((px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz), 0, 1);
  return hypot(px - bx * t, py - by * t, pz - bz * t) - (r + (s - r) * t);
};
const uovo = (x, y, z, C, R) => {
  const a = x - C[0], b = y - C[1], c = z - C[2], k = hypot(a / R[0], b / R[1], c / R[2]), q = hypot(a / R[0] ** 2, b / R[1] ** 2, c / R[2] ** 2);
  return q < 1e-9 ? -min(...R) : k * (k - 1) / q;
};
const scatola = (x, y, z, C, H, r) => { const a = abs(x - C[0]) - H[0] + r, b = abs(y - C[1]) - H[1] + r, c = abs(z - C[2]) - H[2] + r; return hypot(max(a, 0), max(b, 0), max(c, 0)) + min(max(a, b, c), 0) - r; };
/* curva morbida che passa per i punti [[x, y], ...] */
const curva = p => v => {
  if (v <= p[0][0]) return p[0][1]; if (v >= p.at(-1)[0]) return p.at(-1)[1];
  let i = 0; while (v > p[i + 1][0]) i++;
  const a = p[max(i - 1, 0)], b = p[i], c = p[i + 1], d = p[min(i + 2, p.length - 1)], t = (v - b[0]) / (c[0] - b[0]), L = c[0] - b[0];
  const m = (c[1] - a[1]) / (c[0] - a[0] || 1) * L, n = (d[1] - b[1]) / (d[0] - b[0] || 1) * L, t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * b[1] + (t3 - 2 * t2 + t) * m + (-2 * t3 + 3 * t2) * c[1] + (t3 - t2) * n;
};

/* ---------- dalla formula alla superficie ---------- */
function superficie(f, A, B, h) {
  const n = [0, 1, 2].map(i => Math.ceil((B[i] - A[i]) / h) + 1), [nx, ny, nz] = n, V = new Float32Array(nx * ny * nz), I = (i, j, k) => i + nx * (j + ny * k);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) V[I(i, j, k)] = f(A[0] + i * h, A[1] + j * h, A[2] + k * h);
  const id = new Int32Array(nx * ny * nz).fill(-1), P = [], N = [], T = [];
  const grad = (x, y, z) => { const e = 1e-3; return [(f(x + e, y, z) - f(x - e, y, z)) / (2 * e), (f(x, y + e, z) - f(x, y - e, z)) / (2 * e), (f(x, y, z + e) - f(x, y, z - e)) / (2 * e)]; };
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let s = [0, 0, 0], c = 0;
    const v = (a, b, d) => V[I(i + a, j + b, k + d)];
    const lato = (a, b) => { const p = v(...a), q = v(...b); if ((p < 0) !== (q < 0)) { const t = p / (p - q); for (let m = 0; m < 3; m++) s[m] += a[m] + (b[m] - a[m]) * t; c++; } };
    for (const [u, w] of [[0, 0], [0, 1], [1, 0], [1, 1]]) { lato([0, u, w], [1, u, w]); lato([u, 0, w], [u, 1, w]); lato([u, w, 0], [u, w, 1]); }
    if (!c) continue;
    let p = [A[0] + (i + s[0] / c) * h, A[1] + (j + s[1] / c) * h, A[2] + (k + s[2] / c) * h], g;
    for (let m = 0; m < 4; m++) { g = grad(...p); const q = g[0] ** 2 + g[1] ** 2 + g[2] ** 2 + 1e-6, d = stringi(f(...p) / q, -h * .5, h * .5) * .8; p = p.map((x, a) => x - stringi(d * g[a], -h * .4, h * .4)); }
    g = grad(...p); const l = hypot(...g) || 1;
    id[I(i, j, k)] = P.length / 3; P.push(...p); N.push(g[0] / l, g[1] / l, g[2] / l);
  }
  const quad = (a, b, c, d, su) => { if (min(a, b, c, d) < 0) return; su ? T.push(a, b, c, a, c, d) : T.push(a, c, b, a, d, c); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const o = V[I(i, j, k)] < 0;
    if (o !== V[I(i + 1, j, k)] < 0) quad(id[I(i, j - 1, k - 1)], id[I(i, j, k - 1)], id[I(i, j, k)], id[I(i, j - 1, k)], o);
    if (o !== V[I(i, j + 1, k)] < 0) quad(id[I(i - 1, j, k - 1)], id[I(i - 1, j, k)], id[I(i, j, k)], id[I(i, j, k - 1)], o);
    if (o !== V[I(i, j, k + 1)] < 0) quad(id[I(i - 1, j - 1, k)], id[I(i, j - 1, k)], id[I(i, j, k)], id[I(i - 1, j, k)], o);
  }
  return { P, N, T };
}
const b64 = a => Buffer.from(a.buffer).toString('base64');
function impacca(nome, { P, N, T }) {
  const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
  P.forEach((v, i) => { lo[i % 3] = min(lo[i % 3], v); hi[i % 3] = max(hi[i % 3], v); });
  const d = hi.map((v, i) => v - lo[i] || 1), nv = P.length / 3;
  if (nv > 65535) throw new Error(nome + ': troppi vertici');
  console.log(nome.padEnd(18), String(nv).padStart(6), 'vertici', String(T.length / 3).padStart(6), 'triangoli');
  return { lo: lo.map(v => +v.toFixed(4)), d: d.map(v => +v.toFixed(4)), p: b64(Uint16Array.from(P, (v, i) => Math.round((v - lo[i % 3]) / d[i % 3] * 65535))), n: b64(Int8Array.from(N, v => Math.round(v * 127))), t: b64(Uint16Array.from(T)) };
}

/* ================= CAPRA (guarda verso +z) ================= */
const ciuffi = (x, y, z) => .008 * sin(x * 46 + sin(y * 9 + z * 4) * 2.4) * sin(z * 37 + sin(y * 7 + x * 5) * 3) + .004 * sin(y * 61 + z * 23);
const capraCorpo = (x0, y, z) => {
  const x = abs(x0);
  const tronco = unisci(.3, uovo(x, y, z, [0, 1.04, -.5], [.35, .39, .68]), uovo(x, y, z, [0, 1.06, .02], [.31, .4, .34]), uovo(x, y, z, [0, 1.08, -.98], [.3, .35, .33]));
  const collo = osso(x, y, z, [0, 1.2, .16], [0, 1.72, .4], .25, .155);
  const avanti = unisci(.08, osso(x, y, z, [.17, .95, .06], [.18, .52, .1], .135, .078), osso(x, y, z, [.18, .52, .1], [.18, .13, .06], .076, .056));
  const dietro = unisci(.09, osso(x, y, z, [.17, .98, -.98], [.19, .62, -.86], .19, .095), osso(x, y, z, [.19, .62, -.86], [.19, .42, -1.07], .092, .06), osso(x, y, z, [.19, .42, -1.07], [.19, .13, -1.02], .06, .054));
  const coda = osso(x, y, z, [0, 1.32, -1.26], [0, 1.5, -1.42], .07, .03);
  return unisci(.12, unisci(.16, tronco, collo), avanti, dietro, coda) + ciuffi(x0, y, z) * stringi((y - .45) * 3, 0, 1);
};
/* testa attorno al proprio perno, che sta in (0, 1.74, .4) */
const capraTesta = (x0, y, z) => {
  const x = abs(x0);
  const cranio = unisci(.12, uovo(x, y, z, [0, .12, .03], [.155, .17, .19]), osso(x, y, z, [0, .07, .12], [0, -.12, .44], .135, .088), uovo(x, y, z, [.085, .13, .15], [.07, .05, .08]));
  const mento = osso(x, y, z, [0, -.06, .16], [0, -.19, .4], .09, .058);
  const orecchio = uovo(x * .9 + y * .42, y * .9 - x * .42, z, [.31, -.05, -.02], [.2, .075, .034]);
  const barba = unisci(.05, osso(x, y, z, [0, -.2, .35], [0, -.42, .33], .055, .032), osso(x, y, z, [0, -.42, .33], [0, -.6, .27], .032, .006));
  const occhio = uovo(x, y, z, [.128, .115, .2], [.042, .036, .05]);
  const narice = uovo(x, y, z, [.04, -.09, .525], [.02, .013, .03]), bocca = uovo(x, y, z, [0, -.175, .5], [.08, .007, .1]);
  return taglia(.02, unisci(.05, unisci(.06, cranio, mento), orecchio, barba), -occhio, -narice, -bocca) + ciuffi(x0, y, z) * .35 * (z < .2 ? 1 : 0);
};

/* ================= CONDUTTORE (frac, maschera, cilindro) ================= */
const busto = (x0, y, z0) => {
  const x = abs(x0), z = z0 * 1.38;
  return unisci(.14, osso(x, y, z, [0, 2.12, .02], [0, 1.66, 0], .285, .205), osso(x, y, z, [0, 1.66, 0], [0, 1.4, 0], .205, .235), osso(x, y, z, [0, 2.25, 0], [.27, 2.19, 0], .1, .125));
};
const gambe = (x0, y, z) => { const x = abs(x0); return unisci(.06, osso(x, y, z, [.115, 1.4, 0], [.135, .76, .02], .145, .09), osso(x, y, z, [.135, .76, .02], [.145, .14, -.01], .092, .078)); };
const frac = (x0, y, z) => {
  const x = abs(x0), code = scatola(x, y, z, [.115 + (1.2 - y) * .02, 1.0, -.185 - (1.4 - y) * .05], [.1 - max(0, .85 - y) * .11, .5, .022], .02);
  return unisci(.07, busto(x0, y, z) - .012, code);
};
/* sparato bianco a V e revers di raso: stessa superficie del busto, appena piu' fuori */
const vu = y => .012 + max(0, y - 1.62) * .27;
const sparato = (x, y, z) => taglia(.008, busto(x, y, z) - .017, abs(x) - vu(y), -z, 1.62 - y, y - 2.31);
const revers = (x, y, z) => taglia(.012, busto(x, y, z) - .032, abs(abs(x) - vu(y) - .045 - stringi((y - 1.95) * .16, 0, .04)) - .048 - stringi((y - 1.8) * .1, 0, .03), -z + .02, 1.6 - y, y - 2.27);
const testaU = (x0, y, z) => { const x = abs(x0); return unisci(.08, uovo(x, y, z, [0, 2.72, 0], [.185, .245, .2]), uovo(x, y, z, [0, 2.6, .06], [.12, .13, .13]), osso(x, y, z, [0, 2.5, -.02], [0, 2.32, -.02], .085, .1)); };
const maschera = (x0, y, z) => {
  const x = abs(x0);
  const viso = unisci(.05, uovo(x, y, z, [0, 2.71, .012], [.182, .238, .2]), uovo(x, y, z, [0, 2.58, .1], [.09, .09, .1]), uovo(x, y, z, [.095, 2.655, .115], [.06, .045, .075]), osso(x, y, z, [0, 2.79, .195], [0, 2.665, .238], .018, .031), osso(x, y, z, [.03, 2.795, .188], [.13, 2.8, .14], .02, .016));
  const occhio = uovo(x * .97 + (y - 2.735) * -.22, y - 2.735 + x * .1, z, [.078, .008, .2], [.05, .019, .16]);
  const bocca = uovo(x, y + x * x * -2.2, z, [0, 2.572, .22], [.07, .009, .08]);
  return taglia(.012, viso - .014, -(testaU(x, y, z) - .002), .035 - z, -occhio, -bocca);
};
const papillon = (x0, y, z) => { const x = abs(x0); return unisci(.02, uovo(x, y, z, [0, 2.335, .175], [.03, .032, .028]), taglia(.02, osso(x, y, z, [.02, 2.335, .17], [.125, 2.335, .15], .022, .068), x - .15)); };
const benda = (x, y, z) => taglia(.012, unisci(.02, testaU(x, y, z), maschera(x, y, z)) - .02, abs(y - 2.745 - z * .06) - .062);
const nodo = (x, y, z) => unisci(.03, uovo(x, y, z, [0, 2.73, -.235], [.045, .04, .03]), osso(x, y, z, [.02, 2.71, -.24], [.09, 2.42, -.3], .03, .018), osso(x, y, z, [-.02, 2.71, -.24], [-.06, 2.46, -.33], .03, .018));
const scarpe = (x0, y, z) => { const x = abs(x0); return taglia(.015, unisci(.06, uovo(x, y, z, [.15, .08, .13], [.085, .085, .2]), uovo(x, y, z, [.148, .1, -.03], [.08, .1, .1])), .012 - y); };
/* braccia: il perno della spalla sta nell'origine */
const manicaD = (x, y, z) => unisci(.05, osso(x, y, z, [0, 0, 0], [.015, -.5, 0], .118, .086), osso(x, y, z, [.015, -.5, 0], [0, -.95, .02], .086, .064));
const polsoD = (x, y, z) => osso(x, y, z, [0, -.95, .02], [0, -1.0, .022], .056, .056);
const guantoD = (x, y, z) => unisci(.022, uovo(x, y, z, [0, -1.1, .025], [.036, .085, .062]), osso(x, y, z, [0, -1.15, .07], [0, -1.36, .075], .021, .016), ...[.035, 0, -.032].map(k => unisci(.015, osso(x, y, z, [0, -1.16, k], [.045, -1.22, k], .021, .019), osso(x, y, z, [.045, -1.22, k], [.05, -1.15, k], .019, .017))), unisci(.015, osso(x, y, z, [.0, -1.07, .08], [.03, -1.15, .118], .021, .017)));
const manicaS = (x, y, z) => unisci(.06, osso(x, y, z, [0, 0, 0], [-.1, -.5, .02], .118, .088), osso(x, y, z, [-.1, -.5, .02], [.06, -.6, .4], .088, .064));
const polsoS = (x, y, z) => osso(x, y, z, [.06, -.6, .4], [.075, -.607, .45], .056, .056);
const guantoS = (x, y, z) => unisci(.025, uovo(x, y, z, [.1, -.61, .54], [.06, .05, .07]), ...[-.045, -.012, .02, .05].map((k, i) => osso(x, y, z, [.05, -.63 + k * .5, .56 + k * .3], [.135, -.63 + k, .6 - abs(k)], .023, .021)), osso(x, y, z, [.07, -.57, .5], [.13, -.565, .58], .022, .018));

/* ================= AUTO (coupe' anni Sessanta, muso verso +z) ================= */
const alto = curva([[-1.95, .5], [-1.8, .68], [-1.45, .83], [-1, .9], [-.4, .865], [.3, .85], [1, .8], [1.5, .7], [1.8, .57], [1.95, .42]]);
const largo = curva([[-1.95, .45], [-1.78, .68], [-1.4, .82], [-1, .865], [0, .8], [.6, .82], [1.1, .85], [1.5, .76], [1.8, .56], [1.95, .34]]);
const scocca = (x0, y, z) => {
  const x = abs(x0), w = largo(z) - .16 * max(0, (y - .52) / .4) ** 2 - .12 * max(0, (.42 - y) / .25) ** 2, t = alto(z) + .035 * exp(-(((x - .62) / .2) ** 2)) * exp(-(((abs(z) - 1.12) / .5) ** 2)) + .03 * exp(-((x / .16) ** 2)) * liscio((z - .45) / .5) * liscio((1.75 - z) / .6);
  const corpo = taglia(.11, x - w, y - t, .2 + .1 * (z / 1.9) ** 4 - y, abs(z) - 1.93);
  const ruota = max(hypot(y - .35, abs(z) - 1.14) - .405, .5 - x);
  return taglia(.025, corpo, -ruota);
};
const tetto = curva([[-1.62, .8], [-1.2, 1.0], [-.75, 1.19], [-.3, 1.27], [.05, 1.235], [.35, 1.05], [.68, .8]]);
const vetri = (x, y, z) => taglia(.07, abs(x) - .665 + .42 * max(0, y - .82) + .1 * max(0, -z - .5) ** 2, y - tetto(z), .72 - y);
const cappotta = (x0, y, z) => {
  const x = abs(x0), bordo = .665 - .42 * max(0, y - .82) - .1 * max(0, -z - .5) ** 2;
  const sopra = max(tetto(z) - .06 - y, z - .06, -.86 - z), dietro = max(z + .72, .3 + (-z - .72) * .1 - x), davanti = max(bordo - .055 - x, -z - .02), giro = y - .885;
  return taglia(.01, vetri(x0, y, z) - .012, min(sopra, dietro, davanti, giro));
};
const fari = (x, y, z) => taglia(.008, scocca(x, y, z) - .012, uovo(abs(x), y, z, [.52, .585, 1.62], [.125, .095, .3]));
const griglia = (x, y, z) => taglia(.01, scocca(x, y, z) - .008, uovo(x, y, z, [0, .43, 1.9], [.33, .085, .3]));
const code = (x, y, z) => taglia(.008, scocca(x, y, z) - .012, scatola(abs(x), y, z, [.42, .63, -1.85], [.2, .035, .3], .03));
const cromo = (x, y, z) => taglia(.012, scocca(x, y, z) - .03, abs(y - .33) - .032, 1.42 - abs(z));

const lista = [
  ['capraCorpo', capraCorpo, [-.5, .08, -1.6], [.5, 2.0, .7], .027], ['capraTesta', capraTesta, [-.6, -.7, -.3], [.6, .4, .62], .019],
  ['frac', frac, [-.5, .4, -.42], [.5, 2.5, .36], .026], ['gambe', gambe, [-.36, .02, -.24], [.36, 1.62, .24], .026], ['sparato', sparato, [-.3, 1.56, -.04], [.3, 2.36, .34], .015], ['revers', revers, [-.42, 1.54, -.06], [.42, 2.34, .36], .014],
  ['testaU', testaU, [-.26, 2.18, -.28], [.26, 3.02, .28], .024], ['maschera', maschera, [-.27, 2.4, -.02], [.27, 3.02, .32], .0095], ['papillon', papillon, [-.2, 2.22, .06], [.2, 2.45, .26], .011], ['benda', benda, [-.27, 2.6, -.28], [.27, 2.88, .33], .013], ['nodo', nodo, [-.14, 2.36, -.4], [.16, 2.82, -.16], .014], ['scarpe', scarpe, [-.28, -.03, -.18], [.28, .24, .38], .018],
  ['manicaD', manicaD, [-.17, -1.06, -.16], [.17, .16, .16], .021], ['polsoD', polsoD, [-.08, -1.08, -.08], [.08, -.86, .12], .014], ['guantoD', guantoD, [-.09, -1.42, -.1], [.12, -.98, .17], .011],
  ['manicaS', manicaS, [-.26, -.74, -.16], [.18, .16, .52], .021], ['polsoS', polsoS, [-.03, -.7, .3], [.16, -.5, .54], .014], ['guantoS', guantoS, [-.01, -.74, .42], [.2, -.5, .69], .011],
  ['scocca', scocca, [-1, .1, -2.02], [1, 1.06, 2.02], .042], ['vetri', vetri, [-.76, .66, -1.75], [.76, 1.36, .8], .04], ['cappotta', cappotta, [-.76, .7, -1.76], [.76, 1.36, .8], .032], ['fari', fari, [-.72, .42, 1.25], [.72, .76, 1.98], .018], ['griglia', griglia, [-.42, .28, 1.5], [.42, .58, 2.0], .018], ['code', code, [-.72, .54, -2.0], [.72, .74, -1.45], .016], ['cromo', cromo, [-1, .24, -2.02], [1, .42, 2.02], .024]
];
const out = {};
for (const [n, f, a, b, h] of lista) out[n] = impacca(n, superficie(f, a, b, h));
const file = new URL('../lib/modelli.js', import.meta.url);
writeFileSync(file, '/* Generato da strumenti/modelli.mjs: non modificare a mano. */\nconst MODELLI = ' + JSON.stringify(out).replace(/"(\w+)":\{"lo"/g, '\n"$1":{"lo"') + ';\n');
console.log('scritto lib/modelli.js');
