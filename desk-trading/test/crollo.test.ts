// Comprare dopo un crollo con un conto vero: posti, ritardo, prezzi sbagliati, stop, e il verdetto. Prezzi inventati.
import { expect, test } from "bun:test";
import { type Anno, crolli, giornata, MODI, REGOLE, studio } from "../ricerca/crollo-conto.ts";
import { type Azione, completa, M, vuota } from "../ricerca/venti.ts";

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
const fa = (azioni: Azione[], i = 0, soglia = 0.06) => giornata(azioni, 0, M, crolli(azioni, 0, M, 60, soglia), soglia, MODI[i]!);

test("dopo il crollo compra al minuto dopo e vende dopo un'ora; prima i crolli più grandi, e tre posti", () => {
  const giu = (x: number) => azione({ 0: 100, 100: 100 - x, 130: 100 - x / 2 });
  const gg = fa([giu(6.5), giu(9), giu(3), giu(7), giu(8)]);
  expect(gg.map((g) => [g.t, g.entra, g.esce])).toEqual([[1, 101, 161], [4, 101, 161], [3, 101, 161]]);
  expect(gg[0]!.lordo).toBeCloseTo(95.5 / 91 - 1, 5);
  // sotto i 10 $ non si compra
  expect(fa([azione({ 0: 9, 100: 8 })])).toEqual([]);
});
test("un prezzo sbagliato che torna subito a posto non si compra, se si controlla che il crollo ci sia ancora", () => {
  const sbagliato = azione({ 0: 100, 100: 92, 102: 100 });
  expect(fa([sbagliato], 0)[0]!.lordo).toBeCloseTo(100 / 92 - 1, 5);
  expect(fa([sbagliato], 1)[0]!.lordo).toBeCloseTo(0, 6);
  expect(fa([sbagliato], 2)).toEqual([]);
  const vero = azione({ 0: 100, 100: 92, 140: 96 });
  expect(fa([vero], 2)[0]).toMatchObject({ entra: 103, esce: 163, lordo: expect.closeTo(96 / 92 - 1, 5) });
  expect(fa([vero], 3)[0]).toMatchObject({ entra: 106 });
});
test("lo stop al 3% si vede a minuto finito", () => {
  const scende = azione({ 0: 100, 100: 93, 110: 90, 111: 89 });
  expect(fa([scende], 4)[0]).toMatchObject({ entra: 101, esce: 111, lordo: expect.closeTo(90 / 93 - 1, 5) });
  expect(fa([scende], 0)[0]).toMatchObject({ esce: 161, lordo: expect.closeTo(89 / 93 - 1, 5) });
});
test("il verdetto: tutti e tre i periodi, il ritardo, il crollo ancora lì, e non solo venti giorni fortunati", () => {
  const anni = (rende: (y: number, modo: number, giorno: number) => number): Anno[] =>
    Array.from({ length: 20 }, (_, y) => {
      const giorni = Array.from({ length: 100 }, (_, i) => `${2004 + y}-${String(1 + Math.floor(i / 25)).padStart(2, "0")}-${String(1 + (i % 25)).padStart(2, "0")}`);
      const conti = new Float64Array(100 * REGOLE.length * MODI.length * 4);
      giorni.forEach((_, g) => MODI.forEach((_, i) => { [1, rende(y, i, y * 100 + g) + (g % 2 ? 0.002 : -0.002), 1, -0.01].forEach((v, j) => (conti[((g * REGOLE.length + 1) * MODI.length + i) * 4 + j] = v)); }));
      return { giorni, conti };
    });
  expect(studio(anni(() => 0.004)).buone).toEqual([1]);
  expect(studio(anni(() => 0.004)).testo).toContain("SI PUÒ METTERE IN PROVA");
  expect(studio(anni((y) => (y >= 15 ? 0.001 : 0.006))).buone).toEqual([]);
  expect(studio(anni((_, i) => (i === 1 ? 0.001 : 0.006))).buone).toEqual([]);
  expect(studio(anni((_, i) => (i === 2 ? 0.001 : 0.006))).buone).toEqual([]);
  // tutto il guadagno in un giorno all'anno
  expect(studio(anni((_, __, g) => (g % 100 === 7 ? 0.5 : 0.0015))).buone).toEqual([]);
  expect(studio(anni(() => 0.0015)).testo).toContain("non si accende");
});
