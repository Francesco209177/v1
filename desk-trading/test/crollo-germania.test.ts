// I Crolli in Germania: quando compra e quando vende, i posti, e il verdetto. Prezzi inventati.
import { expect, test } from "bun:test";
import { type Giorno, giornata, SOGLIE, testo } from "../ricerca/crollo-germania.ts";
import type { Seduta } from "../ricerca/germania.ts";

/** il prezzo cambia alle barre dette e poi resta lì */
function s(passi: Record<number, number>): Seduta {
  const v = () => new Float32Array(102).fill(Number.NaN);
  const x: Seduta = { o: v(), h: v(), l: v(), c: v(), v: v() };
  let p = passi[0]!;
  for (let k = 0; k < 102; k++) {
    [x.o[k], p] = [p, passi[k] ?? p];
    x.c[k] = p;
  }
  return x;
}
test("compra alla barra dopo, o una barra più tardi se è ancora giù, e vende dopo un'ora", () => {
  const vv = [{ titolo: "A", s: s({ 0: 100, 20: 95, 30: 97 }) }, { titolo: "B", s: s({ 0: 100, 20: 95, 21: 99 }) }, { titolo: "C", s: s({ 0: 100, 40: 99 }) }];
  expect(giornata(vv, 0.04, 0).map((g) => [g.titolo, g.da, g.a])).toEqual([["A", 21, 33], ["B", 21, 33]]);
  const [a, ...altri] = giornata(vv, 0.04, 1);
  expect(altri).toEqual([]);
  expect([a!.titolo, a!.da, a!.a]).toEqual(["A", 22, 34]);
  expect(a!.lordo).toBeCloseTo(97 / 95 - 1, 5);
  expect(giornata(vv, 0.06, 0)).toEqual([]);
  // nell'ultima ora non si compra, e sotto i 10 € nemmeno
  expect(giornata([{ titolo: "A", s: s({ 0: 100, 92: 90 }) }, { titolo: "B", s: s({ 0: 9, 20: 8 }) }], 0.04, 0)).toEqual([]);
});
test("tre posti, prima i crolli più grandi", () => {
  const vv = [6, 9, 5, 8, 7].map((x) => ({ titolo: `G${x}`, s: s({ 0: 100, 20: 100 - x }) }));
  expect(giornata(vv, 0.04, 0).map((g) => g.titolo)).toEqual(["G9", "G8", "G7"]);
});
test("il verdetto: tutti e due i periodi, i due modi, e non per una sola azione", () => {
  const fa = (rende: (anno: number, modo: number) => number, una = false): Giorno[] =>
    Array.from({ length: 700 }, (_, i) => {
      const anno = 2020 + Math.floor(i / 100);
      const giro = (modo: number) => [{ titolo: una && i % 10 === 0 ? "W" : `T${i % 5}`, da: 21, a: 33, lordo: una ? (i % 10 === 0 ? 0.1 : 0.0015) : rende(anno, modo) + (i % 2 ? 0.003 : -0.003) }];
      return { giorno: `${anno}-05-${String(1 + (i % 28)).padStart(2, "0")}`, giri: SOGLIE.flatMap((_, k) => [0, 1].map((m) => (k === 2 ? giro(m) : []))) };
    });
  expect(testo(fa(() => 0.006)).buone).toEqual([2]);
  expect(testo(fa((a) => (a >= 2023 ? 0.001 : 0.009))).buone).toEqual([]);
  expect(testo(fa((_, m) => (m ? 0.001 : 0.009))).buone).toEqual([]);
  expect(testo(fa(() => 0, true)).buone).toEqual([]);
  expect(testo(fa(() => 0.001)).testo).toContain("NON passa");
});
