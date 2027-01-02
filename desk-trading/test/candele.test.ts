// Le candele da 5 minuti: le figure, niente sguardi al futuro, la strategia (assottigliarsi, stop, cambio) e l'esame col 2025 chiuso. Prezzi inventati.
import { expect, test } from "bun:test";
import { type AnnoGiri, type AnnoMappa, type Candele, candele, CELLE, cella, conto, FIGURE, figure, giornata, mappa, MODI, N, scegli, type Segnale, testoConto } from "../ricerca/candele.ts";
import { type Azione, completa, M, vuota } from "../ricerca/venti.ts";

const NOMI = FIGURE.map(([n]) => n);
const indice = (n: (typeof NOMI)[number]) => NOMI.indexOf(n);
/** candele già fatte: [apre, massimo, minimo, chiude], con un passo solito di 1 */
function fatte(cc: [number, number, number, number][]): Candele {
  const v = (i: number) => Float32Array.from(cc, (c) => c[i]!);
  return { o: v(0), h: v(1), l: v(2), c: v(3), s: new Float32Array(cc.length).fill(1) };
}
const piatta: [number, number, number, number] = [100, 100.5, 99.5, 100.01];
function trovate(cc: [number, number, number, number][]): Record<string, number> {
  const f = new Int8Array(FIGURE.length);
  const tutte = [...Array.from({ length: Math.max(0, 6 - cc.length) }, () => piatta), ...cc];
  figure(fatte(tutte), 0, tutte.length - 1, f);
  return Object.fromEntries(NOMI.flatMap((n, i) => (f[i] ? [[n, f[i]!]] : [])));
}
const specchio = (cc: [number, number, number, number][]) => cc.map(([o, h, l, c]) => [200 - o, 200 - l, 200 - h, 200 - c] as [number, number, number, number]);

test("le figure si riconoscono, long e short a specchio", () => {
  const casi: [string, number, [number, number, number, number][]][] = [
    ["si assottiglia", -1, [[100, 102, 100, 102], [102, 103, 102, 103], [103, 103.5, 103, 103.4]]],
    ["cresce", 1, [[100, 100.6, 100, 100.5], [100.5, 101.5, 100.5, 101.5], [101.5, 103.5, 101.5, 103.4]]],
    ["tre decise", 1, [[100, 101, 100, 101], [101, 102.1, 101, 102], [102, 103, 102, 103]]],
    ["ombra lunga", 1, [[105, 105, 104, 104], [104, 104, 103, 103], [103, 103, 102, 102], [102, 102, 101, 101], [101, 101, 100, 100], [100, 100.2, 98.5, 100.1]]],
    ["ingloba", 1, [[105, 105, 104, 104], [104, 104, 103, 103], [103, 103, 102, 102], [102, 102, 101, 101], [101, 101, 100.2, 100.3], [100.2, 101.6, 100.1, 101.5]]],
    ["doji", -1, [[100, 101, 100, 101], [101, 102, 101, 102], [102, 103, 102, 103], [103, 103.5, 102.5, 103.02]]],
    ["stella", 1, [[102, 102, 100, 100], [100, 100.3, 99.8, 100.1], [100.1, 101.7, 100.1, 101.6]]],
    ["enorme", 1, [[100, 103.2, 100, 103.1]]],
    ["enorme e pausa", 1, [[100, 103.2, 100, 103.1], [103.1, 103.5, 103, 103.2]]],
    ["trend", 1, [[100, 101, 100, 101], [101, 102, 101, 102], [102, 102.2, 101.8, 101.9], [101.9, 103, 101.9, 103], [103, 104, 103, 104], [104, 105, 104, 105]]],
    ["trend che si spegne", -1, [[100, 101, 100, 101], [101, 102, 101, 102], [102, 102.2, 101.8, 101.9], [101.9, 103, 101.9, 103], [103, 104, 103, 104], [104, 105, 104, 105], [105, 105.3, 104.9, 105.1]]],
  ];
  for (const [nome, verso, cc] of casi) {
    expect([nome, trovate(cc)[nome]]).toEqual([nome, verso]);
    expect([nome, trovate(specchio(cc))[nome]]).toEqual([nome, -verso]);
  }
  const strette = Array.from({ length: 5 }, (_, i) => [100 + (i % 2) * 0.1, 100.3, 99.9, 100.1 - (i % 2) * 0.1] as [number, number, number, number]);
  expect(trovate([...strette, [100, 101.8, 100, 101.7]]).molla).toBe(1);
  expect(trovate([piatta])).toEqual({});
});

/** un'azione che segue i prezzi detti, minuto per minuto */
function azione(prezzi: (m: number) => number, giorni = 1): Azione {
  const a = vuota(giorni);
  for (let m = 0; m < M * giorni; m++) {
    const [o, c] = [prezzi(m), prezzi(m + 1)];
    [a.o[m], a.c[m], a.h[m], a.l[m]] = [o, c, Math.max(o, c), Math.min(o, c)];
  }
  return completa(a);
}
test("le candele raccolgono cinque minuti, e la misura solita guarda solo quelle prima", () => {
  const a = azione((m) => 100 + (m % 10 < 5 ? m % 10 : 10 - (m % 10)), 2);
  const x = candele(a, 2);
  expect([x.o[0], x.h[0], x.l[0], x.c[0]]).toEqual([100, 105, 100, 105]);
  expect(x.s[39]).toBeNaN();
  expect(x.s[40]).toBeCloseTo(5, 5);
  const b = azione((m) => (m < 300 ? 100 + (m % 10 < 5 ? m % 10 : 10 - (m % 10)) : 500), 2);
  expect([...candele(b, 2).s.slice(40, 60)]).toEqual([...x.s.slice(40, 60)]);
});
const caso = (seme: number) => {
  let s = seme;
  return () => ((s = (s * 48271) % 2147483647), s / 2147483647 - 0.5);
};
function aCaso(seme: number, giorni: number, da = Number.POSITIVE_INFINITY): Azione {
  const [u, v] = [caso(seme), caso(seme + 999)];
  const p = [100];
  for (let m = 0; m < M * giorni; m++) p.push(p[m]! * (1 + 0.004 * (m >= da ? v() : u())));
  return azione((m) => p[m]!, giorni);
}
const SEGNALI: Segnale[] = [{ figura: indice("trend"), gruppo: 0, orizzonte: 2, verso: 1, vale: 0.001 }, { figura: indice("ingloba"), gruppo: 0, orizzonte: 1, verso: 1, vale: 0.002 }];
test("nessuno sguardo al futuro: cambiando i prezzi da un minuto in poi, le operazioni già chiuse restano uguali", () => {
  const taglio = M * 2 + 200;
  const [prima, dopo] = [[3, 5, 7, 11].map((s) => aCaso(s, 3)), [3, 5, 7, 11].map((s) => aCaso(s, 3, taglio))];
  for (const modo of [0, 1, 2]) {
    const fa = (aa: Azione[]) => giornata(aa, aa.map((a) => candele(a, 3)), 2, M, SEGNALI, modo).filter((g) => g.esce < 199);
    expect(fa(prima).length).toBeGreaterThan(0);
    expect(fa(prima)).toEqual(fa(dopo));
  }
});
test("entra un minuto dopo la candela, e mai più di tre posti; col cambio lascia la debole per la più forte", () => {
  const aa = [3, 5, 7, 11, 13, 17, 19, 23].map((s) => aCaso(s, 3));
  const xx = aa.map((a) => candele(a, 3));
  for (const modo of [0, 1, 2]) {
    const gg = giornata(aa, xx, 2, M, SEGNALI, modo);
    for (const g of gg) {
      expect(g.entra % 5).toBe(1);
      expect(g.esce).toBeGreaterThan(g.entra);
      expect(g.esce).toBeLessThan(M);
      expect(gg.filter((q) => q.entra <= g.entra && q.esce > g.entra).length).toBeLessThanOrEqual(3);
      expect(g.lordo).toBeCloseTo(g.verso * (aa[g.t]!.o[M * 2 + g.esce]! / aa[g.t]!.o[M * 2 + g.entra]! - 1), 5);
      if (g.perche === "cambio") expect(g.esce - g.entra).toBeGreaterThanOrEqual(15);
      if (g.perche === "assottiglia") expect(g.lordo).toBeGreaterThan(-0.01);
    }
    expect(gg.some((g) => g.perche === "cambio")).toBe(modo === 2);
  }
});
test("lo stop all'1% si vede a minuto finito e si esce a quello dopo", () => {
  // trend in su, poi un crollo al minuto 300 del terzo giorno
  const u = caso(5);
  const p = [100];
  for (let m = 0; m < M * 3; m++) { const k = m - 2 * M; p.push(p[m]! * (1 + 0.0015 * u() + (k >= 100 && k < 130 ? 0.0015 : k === 140 ? -0.03 : 0))); }
  const a = azione((m) => p[m]!, 3);
  const gg = giornata([a], [candele(a, 3)], 2, M, [SEGNALI[0]!], 1).filter((g) => g.entra > 105 && g.entra <= 140);
  expect(gg.length).toBeGreaterThan(0);
  expect(gg.at(-1)).toMatchObject({ verso: 1, perche: "stop", esce: 141 });
});
test("la mappa conta nel verso della figura, e sceglie solo effetti veri guardando fino al 2018", () => {
  const aa = [3, 5, 7].map((s) => aCaso(s, 3));
  const x = mappa(aa, [{ giorno: "2015-01-05", minuti: M }, { giorno: "2015-01-06", minuti: M }, { giorno: "2015-01-07", minuti: M }], [1, 2]);
  expect(x.giorni).toEqual(["2015-01-06", "2015-01-07"]);
  expect(x.casi.reduce((s, y) => s + y, 0)).toBeGreaterThan(50);
  const finta = (resa: (anno: number) => number): AnnoMappa[] =>
    Array.from({ length: 21 }, (_, y) => {
      const giorni = Array.from({ length: 50 }, (_, i) => `${2004 + y}-03-${String(1 + (i % 28)).padStart(2, "0")}`);
      const a: AnnoMappa = { giorni, casi: new Float32Array(50 * CELLE), rese: new Float32Array(50 * CELLE) };
      giorni.forEach((_, g) => { const n = g * CELLE + cella(3, 1, 2, 1); a.casi[n] = 4; a.rese[n] = 4 * (resa(2004 + y) + (g % 2 ? 0.001 : -0.001)); });
      return a;
    });
  expect(scegli(finta(() => 0.002))).toEqual([{ figura: 3, gruppo: 1, orizzonte: 2, verso: 1, vale: expect.closeTo(0.002, 5) }]);
  expect(scegli(finta(() => -0.002))[0]).toMatchObject({ verso: -1 });
  expect(scegli(finta((a) => (a < 2011 ? 0.004 : -0.001)))).toEqual([]);
  // un effetto che c'è solo dopo il 2018 non si può scegliere
  expect(scegli(finta((a) => (a < 2019 ? 0 : 0.01)))).toEqual([]);
  expect(N).toBe(78);
});
test("il 2025 si apre solo se il modo scelto regge anche nel 2019–2024", () => {
  const V = 15;
  const finti = (resa: (anno: number, modo: number) => number): AnnoGiri[] =>
    Array.from({ length: 21 }, (_, y) => {
      const giorni = Array.from({ length: 60 }, (_, i) => `${2004 + y}-0${1 + Math.floor(i / 28)}-${String(1 + (i % 28)).padStart(2, "0")}`);
      const conti = new Float32Array(60 * MODI.length * V);
      giorni.forEach((_, g) => MODI.forEach((_, m) => { [2, 2 * (resa(2004 + y, m) + (g % 2 ? 0.002 : -0.002)), 0.002, 1, 1].forEach((v, j) => (conti[(g * MODI.length + m) * V + j] = v)); }));
      return { giorni, conti };
    });
  expect(testoConto(finti((_, m) => (m === 2 ? 0.003 : 0)))).toMatchObject({ scelto: 2, passa: true });
  const no = testoConto(finti((a, m) => (m === 2 && a < 2019 ? 0.003 : 0)));
  expect(no).toMatchObject({ scelto: 2, passa: false });
  expect(no.testo).toContain("il 2025 resta chiuso");
  expect(testoConto(finti(() => 0))).toMatchObject({ scelto: null, passa: false });
  expect(conto(finti(() => 0.003), 0, "2004", "2005").medio).toBeCloseTo((10_000 / 3) * 2 * 0.002, 2);
});
