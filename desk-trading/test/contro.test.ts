// Le stesse entrate girate al contrario. Prezzi inventati.
import { expect, test } from "bun:test";
import { andamento, PROVE, SEDICI, studio } from "../ricerca/contro.ts";
import { type Giorno, SEI, testo } from "../ricerca/contro-germania.ts";
import { giornata, type Giro } from "../ricerca/dinamica-europa.ts";
import type { Seduta, Vista } from "../ricerca/germania.ts";
import type { Anno } from "../ricerca/tua.ts";
import { completa, M, vuota } from "../ricerca/venti.ts";

const cinque = (diverse: Record<number, [number, number, number, number, number]> = {}): Seduta => {
  const v = () => new Float32Array(102);
  const s = { o: v(), h: v(), l: v(), c: v(), v: v() };
  let p = 100;
  for (let k = 0; k < 102; k++) {
    [s.o[k], s.h[k], s.l[k], s.c[k], s.v[k]] = diverse[k] ?? [p, p, p, p, 100];
    p = s.c[k]!;
  }
  return s as Seduta;
};
test("Germania al contrario: dove si comprava si vende, e le uscite si possono cambiare", () => {
  const ferme = Array.from({ length: 5 }, (_, i): Vista => ({ titolo: `F${i}`, s: cinque(), ieri: 100, prima: null, allora: null, passate: [] }));
  // sale dell'1% alla barra 10, poi scende dello 0,3%
  const s = cinque({ 10: [100, 101, 100, 101, 300], 11: [101, 101, 100.697, 100.697, 100] });
  const vv: Vista[] = [{ titolo: "A", s, ieri: 100, prima: null, allora: null, passate: Array.from({ length: 28 }, () => ({ s: cinque(), f: 1 })) }, ...ferme];
  expect(giornata(vv, false)[0]).toMatchObject({ verso: 1, da: 11 });
  expect(giornata(vv, false, undefined, { contro: true })[0]).toMatchObject({ verso: -1, da: 11, fine: "obiettivo", lordo: expect.closeTo(0.002, 6) });
  expect(giornata(vv, false, undefined, { contro: true, guadagno: 0.004, perdita: 0.002 })[0]).toMatchObject({ fine: "tempo", lordo: expect.closeTo(0.003, 5) });
  expect(giornata(vv, false, undefined, { contro: true, soglia: 0.02 })).toEqual([]);
});
test("Germania: si sceglie sul 2020–2022 e il resto si apre solo per la scelta", () => {
  const giro = (lordo: number): Giro[] => [{ titolo: "A", verso: -1, da: 1, a: 2, lordo, fine: "obiettivo" }];
  const gg = (prima: number, dopo: number): Giorno[] => Array.from({ length: 700 }, (_, i) => { const n = i % 2 ? 0.0002 : -0.0002; const anno = 2020 + Math.floor(i / 100); return { giorno: `${anno}-03-${String(1 + (i % 28)).padStart(2, "0")}`, segue: giro(-0.0004 + n), contro: giro(0.0004 + n), generoso: giro(0.0005 + n), sei: SEI.map((_, k) => giro((k === 2 ? (anno < 2023 ? prima : dopo) : 0.0002) + n)) }; });
  expect(testo(gg(0.002, 0.0015))).toMatchObject({ scelta: 2, regge: true });
  expect(testo(gg(0.002, 0.0005))).toMatchObject({ scelta: 2, regge: false });
  const no = testo(gg(0.0009, 0.005));
  expect(no.scelta).toBeNull();
  expect(no.testo).toContain("il 2023–2026 non si apre");
  expect(no.testo).toContain("Al contrario perde meno, ma perde");
});
test("Nasdaq: passano solo le otto al contrario, dopo i costi e in tutti e due i periodi", () => {
  const anni = (quale: number, prima: number, dopo: number, verifica: number): Anno[] =>
    Array.from({ length: 20 }, (_, y) => {
      const giorni = Array.from({ length: 40 }, (_, i) => `${2004 + y}-03-${String(1 + (i % 28)).padStart(2, "0")}`);
      const conti = new Float64Array(40 * PROVE.length * 5);
      giorni.forEach((_, g) => PROVE.forEach((_, n) => { const x = (n === quale ? (y < 7 ? prima : y < 15 ? dopo : verifica) : -0.001) + (g % 2 ? 0.0002 : -0.0002); [10, 10 * x, 10 * (x + 0.001), 5, 5 * 0.003].forEach((v, k) => (conti[(g * PROVE.length + n) * 5 + k] = v)); }));
      return { giorni, conti };
    });
  expect([SEDICI, PROVE.length]).toEqual([16, 24]);
  const si = studio(anni(3, 0.001, 0.0008, 0.0005));
  expect(si.buone).toEqual([3]);
  expect(si.testo).toContain(": REGGE");
  expect(studio(anni(3, 0.001, 0.0008, -0.0005)).testo).toContain("NON REGGE");
  expect(studio(anni(3, 0.003, -0.0002, 1)).buone).toEqual([]);
  expect(studio(anni(11, 0.001, 0.001, 0.001)).buone).toEqual([11]);
  // il verso del desk è solo un confronto: non passa mai
  expect(studio(anni(18, 0.003, 0.003, 1)).buone).toEqual([]);
});
test("il verso: al contrario, solo d'accordo col mercato, o nel verso del mercato", () => {
  const giu = { giorno: -0.004, mezzora: 0.001 };
  const verso = (n: number, v: 1 | -1, mossa = 0.006) => PROVE[n]!.verso(v, giu, mossa) || 0;
  // al contrario: tutte, almeno 0,5%, almeno 1%
  expect([verso(0, 1), verso(1, 1), verso(2, 1), verso(0, -1)]).toEqual([-1, -1, 0, 1]);
  // il Nasdaq scende dall'apertura: un segnale long si salta, oppure diventa short
  expect([PROVE[8]!.nome, verso(8, 1), verso(8, -1), verso(9, 1), verso(9, -1)]).toEqual(["solo d'accordo, dall'apertura", 0, -1, -1, -1]);
  // ma nell'ultima mezz'ora sale
  expect([verso(10, 1), verso(10, -1), verso(11, -1)]).toEqual([1, 0, 1]);
  const a = vuota(1), b = vuota(1);
  for (let m = 0; m < M; m++) { [a.o[m], a.h[m], a.l[m], a.c[m]] = [100, 100, 100, m < 50 ? 100 : 102]; [b.o[m], b.h[m], b.l[m], b.c[m]] = [50, 50, 50, m < 70 ? 50 : 49]; }
  const due = [completa(a), completa(b)];
  expect(andamento(due, 0, -1, 60)).toBeCloseTo(0.01, 6);
  expect(andamento(due, 0, 60, 90)).toBeCloseTo(-0.01, 6);
});
