// «20 euro e a casa»: il ritracciamento su long e short, il +20 e il −20 della giornata, i segnali, la scelta. Prezzi inventati.
import { describe, expect, test } from "bun:test";
import { type Anno, type AnnoOp, type Azione, BASE, CAPITALE, completa, COSTI, giornata, M, operazione, POSTI, posto, postoOp, PROVE, PROVE_OP, segnali, type Segnale, studio, studioOp, TRAGUARDO, vuota } from "../ricerca/venti.ts";

const QUOTA = CAPITALE / POSTI;
/** Un'azione che in un giorno fa i prezzi scritti: { minuto: prezzo }, fermi in mezzo. Ogni minuto apre dove ha chiuso l'altro. */
function azione(giorni: Record<number, number>[]): Azione {
  const a = vuota(giorni.length);
  giorni.forEach((g, d) => {
    let p = g[0]!;
    for (let m = 0; m < M; m++) {
      const [o, c] = [p, g[m] ?? p];
      const k = d * M + m;
      [a.o[k], a.c[k], a.h[k], a.l[k]] = [o, c, Math.max(o, c), Math.min(o, c)];
      p = c;
    }
  });
  return completa(a);
}
const entra = (m: number, verso: 1 | -1, t = 0): Segnale => ({ m, t, verso });
const solo = (a: Azione, s: Segnale[], r: number, limite = Number.POSITIVE_INFINITY, costo = 0) => giornata([a], 0, M, s, r, limite, costo);

describe("Il ritracciamento", () => {
  test("long: sale dello 0,4% e torna indietro: esce all'1% sotto il massimo, non sotto l'ingresso", () => {
    const x = solo(azione([{ 0: 100, 50: 100.4, 60: 99 }]), [entra(30, 1)], 0.01);
    expect(x.operazioni).toBe(1);
    expect(x.netto).toBeCloseTo(QUOTA * (100.4 * 0.99) / 100 - QUOTA, 2);
  });
  test("short: uguale e contrario", () => {
    const x = solo(azione([{ 0: 100, 50: 99.6, 60: 101 }]), [entra(30, -1)], 0.01);
    expect(x.netto).toBeCloseTo(QUOTA * (1 - (99.6 * 1.01) / 100), 2);
  });
  test("vale anche se si perde subito: fuori appena torna indietro dall'ingresso", () => {
    expect(solo(azione([{ 0: 100, 40: 98 }]), [entra(30, 1)], 0.005).netto).toBeCloseTo(-QUOTA * 0.005, 2);
    expect(solo(azione([{ 0: 100, 40: 102 }]), [entra(30, -1)], 0.005).netto).toBeCloseTo(-QUOTA * 0.005, 2);
  });
  test("se il prezzo salta oltre, si esce al prezzo che c'è, peggiore", () => {
    const a = azione([{ 0: 100 }]);
    for (let m = 50; m < M; m++) a.o[m] = a.h[m] = a.l[m] = a.c[m] = a.f[m] = 97;
    expect(solo(a, [entra(30, 1)], 0.01).netto).toBeCloseTo(-QUOTA * 0.03, 2);
  });
});

describe("La giornata", () => {
  test("a +20 € netti si chiude tutto al minuto dopo, e non si entra più", () => {
    const a = azione([{ 0: 100, 50: 100.7, 51: 100.8, 52: 105 }]);
    const x = giornata([a, azione([{ 0: 100, 200: 90 }])], 0, M, [entra(30, 1), entra(100, 1, 1)], 0.02, 20, 0);
    // a 50 fa +0,7% di un terzo, cioè 23 €; si esce all'apertura del 51
    expect(x).toEqual({ netto: expect.closeTo(QUOTA * 0.007, 2), operazioni: 1 });
  });
  test("i costi contano prima del traguardo: +0,62% è 20,7 € lordi, ma tolto lo 0,05% non basta", () => {
    const a = azione([{ 0: 100, 50: 100.62, 300: 100 }]);
    expect(solo(a, [entra(30, 1)], 0.02).netto).toBeCloseTo(QUOTA * 0.0062, 2);
    expect(solo(a, [entra(30, 1)], 0.02, 20, 0.0005).netto).toBeCloseTo(-QUOTA * 0.0005, 2);
    // lo short costa lo 0,02% in più
    expect(solo(azione([{ 0: 100 }]), [entra(30, -1)], 0.02, 20, 0.0005).netto).toBeCloseTo(-QUOTA * 0.0007, 2);
  });
  test("a −20 € si va a casa; senza limite si resta e può andare peggio o meglio", () => {
    const giu = [0, 1].map(() => azione([{ 0: 100, 50: 99.6, 60: 98.5, 200: 101 }]));
    const ss = [entra(30, 1, 0), entra(30, 1, 1)];
    expect(giornata(giu, 0, M, ss, 0.02, 20, 0).netto).toBeCloseTo(-2 * QUOTA * 0.004, 2);
    expect(giornata(giu, 0, M, ss, 0.02, Number.POSITIVE_INFINITY, 0).netto).toBeCloseTo(2 * QUOTA * 0.01, 2);
  });
  test("mai più di tre posti, mai due volte dentro lo stesso titolo, e a fine giornata tutto chiuso", () => {
    const ferme = Array.from({ length: 5 }, () => azione([{ 0: 100, 389: 100.1 }]));
    const x = giornata(ferme, 0, M, [0, 1, 2, 3, 4].map((t) => entra(30, 1, t)).concat(entra(90, 1, 0)), 0.02, 20, 0);
    expect(x.operazioni).toBe(3);
    expect(x.netto).toBeCloseTo(3 * QUOTA * 0.001, 2);
  });
  test("senza prezzo in quel minuto non si entra, e chi deve uscire aspetta il primo prezzo", () => {
    const a = azione([{ 0: 100, 50: 101, 51: 102, 55: 100.5 }]);
    a.o[31] = Number.NaN;
    expect(solo(a, [entra(30, 1)], 0.02).operazioni).toBe(0);
    const b = azione([{ 0: 100, 50: 101, 55: 100.5 }]);
    for (const m of [51, 52, 53]) b.o[m] = b.h[m] = b.l[m] = b.c[m] = Number.NaN;
    b.o[54] = 100.9;
    expect(solo(b, [entra(30, 1)], 0.02).netto).toBeCloseTo(QUOTA * 0.009, 2);
  });
});

describe("I segnali", () => {
  test("«segue» al passaggio dell'1,5% da ieri; «i più mossi» e «contro» sono opposti; «a caso» si ripete uguale", () => {
    const azioni = [azione([{ 0: 100 }, { 0: 100, 60: 101.6 }]), azione([{ 0: 100 }, { 0: 100, 10: 98, 100: 97 }]), azione([{ 0: 100 }, { 0: 100 }])];
    const [segue, meno, mossi, col, contro, caso] = segnali(azioni, 1, M, 5);
    // la seconda era già oltre −1,5% prima della mezz'ora: non è un passaggio
    expect(segue).toEqual([{ m: 60, t: 0, verso: 1 }]);
    // con lo 0,75% ci sono anche i movimenti più piccoli, e chi sale adagio ci passa prima
    expect(meno).toEqual([{ m: 60, t: 0, verso: 1 }]);
    const adagio = [azione([{ 0: 100 }, { 0: 100, 40: 100.8, 90: 101.6 }]), azione([{ 0: 100 }, { 0: 100, 70: 99.2 }])];
    expect(segnali(adagio, 1, M, 5).slice(0, 2)).toEqual([[{ m: 90, t: 0, verso: 1 }], [{ m: 40, t: 0, verso: 1 }, { m: 70, t: 1, verso: -1 }]]);
    expect(mossi!.map((s) => [s.m, s.t, s.verso])).toEqual([[29, 1, -1], [89, 0, 1], [119, 1, -1]]);
    expect(contro!.map((s) => [s.m, s.t, s.verso])).toEqual([[29, 1, 1], [89, 0, -1], [119, 1, 1]]);
    // la borsa scende fino alla fine: solo short, e quella che sale non si tocca
    expect(col!.map((s) => [s.m, s.t, s.verso])).toEqual([[29, 1, -1], [119, 1, -1]]);
    expect(caso!.length).toBe(30);
    expect(segnali(azioni, 1, M, 5)[5]).toEqual(caso!);
    expect(segnali(azioni, 1, M, 6)[5]).not.toEqual(caso!);
  });
  test("un frazionamento tra ieri e oggi non è un segnale, e una punta assurda si toglie", () => {
    expect(segnali([azione([{ 0: 400 }, { 0: 100, 60: 102 }])], 1, M, 1)[0]).toEqual([]);
    const a = azione([{ 0: 100 }]);
    a.h[40] = 150;
    expect(completa(a).h[40]).toBe(100);
  });
});

describe("Il verdetto", () => {
  /** Anni finti: tutte le prove perdono 1 € al giorno, tranne quella scelta. */
  const anni = (n: number, prima: number, dopo: number): Anno[] =>
    Array.from({ length: 20 }, (_, a) => {
      const giorni = Array.from({ length: 50 }, (_, i) => `${2004 + a}-${String(1 + Math.floor(i / 25)).padStart(2, "0")}-${String(1 + (i % 25)).padStart(2, "0")}`);
      const netti = new Float32Array(giorni.length * PROVE.length * COSTI.length);
      giorni.forEach((_, g) => PROVE.forEach((_, p) => COSTI.forEach((_, k) => (netti[posto(g, p, k)] = (p === n ? (2004 + a < 2019 ? prima : dopo) : -1) + (g % 2 ? 20 : -20)))));
      return { giorni, netti, operazioni: PROVE.map(() => 0), borsa: giorni.map((_, g) => (g % 5 ? 0.01 : -0.01)) };
    });
  test("se niente è sopra zero la verifica non si apre", () => {
    const x = studio(anni(4, -1, 5));
    expect([x.scelta, x.regge]).toEqual([null, false]);
    expect(x.testo).toContain("LA TUA VERSIONE");
    expect(x.testo).toContain("quando la borsa sale (600 giornate)");
    expect(x.testo).toContain("quando la borsa scende (150 giornate)");
    expect(x.testo).not.toContain("LA VERIFICA");
  });
  test("se una va bene si guarda dal 2019: regge solo se va bene anche lì", () => {
    expect(studio(anni(4, 5, 5))).toMatchObject({ scelta: 4, regge: true });
    expect(studio(anni(4, 5, -2))).toMatchObject({ scelta: 4, regge: false });
    // «a caso» è solo un confronto: non si sceglie mai
    const caso = PROVE.findIndex((p) => p.ingresso === "a caso");
    expect(studio(anni(caso, 9, 9)).scelta).toBeNull();
    expect(COSTI[BASE]).toBe(0.0005);
  });
});

describe("Lo 0,2% a operazione", () => {
  const una = (a: Azione, verso: 1 | -1, r: number, costo = 0, insegue = true) => operazione(a, 0, M, entra(30, verso), { r, insegue }, costo)!;
  test("chiude a +0,2% NETTO: il prezzo deve coprire anche i costi, e lo short ne ha un po' di più", () => {
    const su = azione([{ 0: 100, 50: 100.22, 90: 100.26 }]), giu = azione([{ 0: 100, 50: 99.74, 90: 99.7 }]);
    expect(una(su, 1, 0.01)).toEqual({ netto: TRAGUARDO, fine: "traguardo" });
    expect(una(azione([{ 0: 100, 50: 100.22 }]), 1, 0.01, 0.0005)).toEqual({ netto: expect.closeTo(0.0022 - 0.0005, 6), fine: "sera" });
    expect(una(su, 1, 0.01, 0.0005)).toEqual({ netto: TRAGUARDO, fine: "traguardo" });
    expect(una(giu, -1, 0.01, 0.0005)).toEqual({ netto: TRAGUARDO, fine: "traguardo" });
    expect(una(azione([{ 0: 100, 50: 99.74 }]), -1, 0.01, 0.0005).fine).toBe("sera");
  });
  test("il ritracciamento, su long e short e anche in perdita; se si toccano tutti e due vale lui", () => {
    expect(una(azione([{ 0: 100, 50: 100.1, 60: 99 }]), 1, 0.005)).toEqual({ netto: expect.closeTo(1.001 * 0.995 - 1, 6), fine: "stop" });
    expect(una(azione([{ 0: 100, 60: 101 }]), -1, 0.005)).toEqual({ netto: expect.closeTo(-0.005, 6), fine: "stop" });
    // fermo: conta l'ingresso, non il punto migliore
    const x = azione([{ 0: 100, 50: 100.1, 60: 99.55, 70: 99 }]);
    expect(una(x, 1, 0.005, 0, true).netto).toBeCloseTo(1.001 * 0.995 - 1, 6);
    expect(una(x, 1, 0.005, 0, false).netto).toBeCloseTo(-0.005, 6);
    expect(Math.min(...PROVE_OP.map((p) => p.stop.r))).toBe(0.005);
    const a = azione([{ 0: 100 }]);
    [a.h[60], a.l[60]] = [101, 99];
    expect(una(a, 1, 0.005).fine).toBe("stop");
    expect(una(azione([{ 0: 100, 60: 90 }]), 1, Number.POSITIVE_INFINITY)).toEqual({ netto: expect.closeTo(-0.1, 6), fine: "sera" });
    a.o[31] = Number.NaN;
    expect(operazione(a, 0, M, entra(30, 1), { r: 0.01, insegue: true }, 0)).toBeNull();
  });
  test("il verdetto: si sceglie fino al 2018 e si verifica dal 2019", () => {
    const anni = (n: number, prima: number, dopo: number): AnnoOp[] =>
      Array.from({ length: 20 }, (_, a) => {
        const giorni = Array.from({ length: 40 }, (_, i) => `${2004 + a}-03-${String(1 + (i % 28)).padStart(2, "0")}`);
        const e: AnnoOp = { giorni, somme: new Float64Array(40 * PROVE_OP.length * COSTI.length), quante: new Uint16Array(40 * PROVE_OP.length).fill(10), fini: PROVE_OP.map(() => [240, 120, 40]) };
        giorni.forEach((_, g) => PROVE_OP.forEach((_, p) => COSTI.forEach((_, k) => (e.somme[postoOp(g, p, k)] = 10 * ((p === n ? (a < 15 ? prima : dopo) : -0.0005) + (g % 2 ? 0.0002 : -0.0002))))));
        return e;
      });
    expect(studioOp(anni(3, 0.0003, 0.0003))).toMatchObject({ scelta: 3, regge: true });
    expect(studioOp(anni(3, 0.0003, -0.0001))).toMatchObject({ scelta: 3, regge: false });
    const male = studioOp(anni(3, -0.0004, 1));
    expect(male.scelta).toBeNull();
    expect(male.testo).toContain("6.000 entrate e altrettante uscite: 3600 al traguardo, 1800 allo stop, 600 la sera");
    expect(male.testo).not.toContain("LA VERIFICA");
  });
});
