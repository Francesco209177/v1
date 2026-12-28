// Il desk «dinamico»: incassa subito, scappa subito, cerca un'altra azione. Prezzi inventati.
import { describe, expect, test } from "bun:test";
import { type Anno, giornata, MOSSE, occasioni, posto, PROVE, studio } from "../ricerca/dinamico.ts";
import { type Azione, CAPITALE, completa, COSTI, M, POSTI, vuota } from "../ricerca/venti.ts";

const QUOTA = CAPITALE / POSTI;
/** Un'azione coi prezzi scritti, { minuto: prezzo }, fermi in mezzo; ogni minuto apre dove ha chiuso l'altro. */
function azione(g: Record<number, number>): Azione {
  const a = vuota(1);
  let p = g[0]!;
  for (let m = 0; m < M; m++) {
    const [o, c] = [p, g[m] ?? p];
    [a.o[m], a.c[m], a.h[m], a.l[m]] = [o, c, Math.max(o, c), Math.min(o, c)];
    p = c;
  }
  return completa(a);
}
const prova = (azioni: Azione[], modo: "segue" | "contro" | "a caso", pazienza: number, costo = 0, mossa = 0.003) => giornata(azioni, 0, M, occasioni(azioni, 0, M, mossa), { modo, pazienza }, costo, () => 0.3);

describe("Le occasioni", () => {
  test("solo chi si è mosso abbastanza negli ultimi 5 minuti, dalla più forte; mai negli ultimi 30 minuti", () => {
    const x = occasioni([azione({ 0: 100, 20: 101.5 }), azione({ 0: 100, 20: 97 }), azione({ 0: 100, 20: 100.1, 370: 103 })], 0, M, 0.01);
    expect(x[20]).toEqual([[1, -1], [0, 1]]);
    expect(x[24]).toHaveLength(2);
    expect(x[25]).toEqual([]);
    expect(x[371]).toEqual([]);
    expect(MOSSE).toEqual([0.003, 0.01, 0.02]);
  });
});

describe("La giornata", () => {
  test("«se fa +0,2% subito, porta a casa»: long su chi sale, short su chi scende, netto dei costi", () => {
    const su = prova([azione({ 0: 100, 20: 101, 22: 101.5 })], "segue", 3, 0.0005);
    expect([su.operazioni, su.fini]).toEqual([1, [1, 0, 0, 0]]);
    expect(su.netto).toBeCloseTo(QUOTA * 0.002, 6);
    const giu = prova([azione({ 0: 100, 20: 99, 22: 98.5 })], "segue", 3, 0.0005);
    expect(giu.netto).toBeCloseTo(QUOTA * 0.002, 6);
  });
  test("«se ritraccia subito, esci»: dopo i minuti di pazienza, all'apertura del minuto dopo", () => {
    const a = azione({ 0: 100, 20: 101, 21: 100.8 });
    expect(prova([a], "segue", 1)).toMatchObject({ operazioni: 1, fini: [0, 1, 0, 0], netto: expect.closeTo(QUOTA * (100.8 / 101 - 1), 2) });
    // con più pazienza fa in tempo a risalire
    expect(prova([azione({ 0: 100, 20: 101, 21: 100.8, 23: 101.6 })], "segue", 5).fini).toEqual([1, 0, 0, 0]);
  });
  test("un crollo esce allo 0,5%, o peggio se il prezzo salta; dopo mezz'ora si esce comunque", () => {
    expect(prova([azione({ 0: 100, 20: 101, 22: 99 })], "segue", 5).netto).toBeCloseTo(-QUOTA * 0.005, 2);
    const salta = azione({ 0: 100, 20: 101 });
    for (let m = 22; m < M; m++) salta.o[m] = salta.h[m] = salta.l[m] = salta.c[m] = salta.f[m] = 98;
    expect(giornata([salta], 0, M, occasioni([salta], 0, 22, 0.003).concat(Array.from({ length: M - 22 }, () => [])), { modo: "segue", pazienza: 5 }, 0, () => 0).fini).toEqual([0, 0, 0, 0]);
    expect(prova([azione({ 0: 100, 20: 101 })], "segue", 3).fini).toEqual([0, 0, 0, 1]);
  });
  test("«cerca un'altra opportunità»: il posto si libera e si riusa; la stessa azione riposa un quarto d'ora; mai più di tre insieme", () => {
    const zig = azione({ 0: 100, 20: 101, 22: 101.5, 26: 102.5, 60: 103.5, 62: 104 });
    const x = prova([zig, azione({ 0: 100, 24: 101, 26: 101.5 })], "segue", 3);
    expect([x.operazioni, x.fini[0]]).toEqual([3, 3]);
    const cinque = Array.from({ length: 5 }, () => azione({ 0: 100, 20: 101 }));
    expect(prova(cinque, "segue", 5).operazioni).toBe(3);
  });
  test("«contro» fa l'opposto, e «a caso» non guarda la mossa", () => {
    expect(prova([azione({ 0: 100, 20: 101, 22: 100.5 })], "contro", 5).netto).toBeCloseTo(QUOTA * 0.002, 6);
    expect(prova([azione({ 0: 100, 20: 101, 22: 101.5 })], "a caso", 5).fini).toEqual([1, 0, 0, 0]);
  });
});

test("il verdetto: scelta fino al 2018, verifica dal 2019, e «a caso» non si sceglie mai", () => {
  const anni = (n: number, prima: number, dopo: number): Anno[] =>
    Array.from({ length: 20 }, (_, a) => {
      const giorni = Array.from({ length: 40 }, (_, i) => `${2004 + a}-03-${String(1 + (i % 28)).padStart(2, "0")}`);
      const e: Anno = { giorni, netti: new Float32Array(40 * PROVE.length * COSTI.length), operazioni: new Uint16Array(40 * PROVE.length).fill(10), fini: PROVE.map(() => [160, 200, 20, 20]) };
      giorni.forEach((_, g) => PROVE.forEach((_, p) => COSTI.forEach((_, k) => (e.netti[posto(g, p, k)] = (p === n ? (a < 15 ? prima : dopo) : -9) + (g % 2 ? 3 : -3)))));
      return e;
    });
  expect(studio(anni(4, 8, 6))).toMatchObject({ scelta: 4, regge: true });
  expect(studio(anni(4, 8, -1))).toMatchObject({ scelta: 4, regge: false });
  const male = studio(anni(PROVE.length - 1, 50, 50));
  expect(male.scelta).toBeNull();
  expect(male.testo).toContain("40 su 100 incassano lo 0,2%, 50 escono perché in rosso, 5 allo stop, 5 per tempo");
  expect(PROVE).toHaveLength(21);
});
