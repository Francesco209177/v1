// Le formule dei due desk QQQ contro il codice originale di Codex: «fixtures/qqq-codex.json» l'hanno scritto i suoi programmi
// (signal_frozen, events, stopped_events, net, monthly) su questo stesso mercato inventato. Se un numero cambia, qui si vede.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { aperturaDi, minutiDi, sedutePrima } from "../src/qqq/motore.ts";
import { BANDA, contoNuovo, esito, guarda, indicatori, patrimonio, pezzi, pulita, type Riga, riga, rigioca, SGUARDI, VARIANTI, vwap } from "../src/qqq/regole.ts";
import { mercatoFinto, perSeduta } from "./qqq-finto.ts";

const codex = JSON.parse(readFileSync(join(import.meta.dir, "fixtures", "qqq-codex.json"), "utf8"));
const giorni = sedutePrima("2023-12-12", 83);
// la prima seduta è vuota: per 28 sedute quella mancanza spegne i segnali, come nel riferimento
const barre = perSeduta(mercatoFinto(giorni.slice(1), 11), giorni);
const righe = (t: keyof typeof barre) => giorni.map((g): Riga => riga(barre[t].get(g)!, aperturaDi(g), minutiDi(g)));
const [QQQ, TQQQ, SQQQ] = [righe("QQQ"), righe("TQQQ"), righe("SQQQ")];

for (const v of VARIANTI) {
  test(`${v.nome}, variante ${v.id}: stesse operazioni e stessi conti del codice di Codex`, () => {
    const suo = codex[v.id];
    const c = contoNuovo(v);
    for (let i = BANDA; i < giorni.length; i++) {
      const g = rigioca(c, v, giorni[i]!, minutiDi(giorni[i]!), { QQQ: QQQ[i]!, TQQQ: TQQQ[i]!, SQQQ: SQQQ[i]! }, indicatori(QQQ.slice(i - BANDA, i).map((r) => ({ riga: r }))));
      const [giorno, netto, costi, tutto, operativo, riserva] = suo.giornate[i - BANDA];
      const op = c.operazioni.at(-1)?.giorno === g.giorno ? c.operazioni.at(-1)! : null;
      expect(g.giorno).toBe(giorno);
      for (const [a, b] of [[g.netto, netto], [op?.costi ?? 0, costi], [g.patrimonio, tutto], [g.operativo, operativo], [g.riserva, riserva]]) expect(Math.abs(a - b)).toBeLessThan(0.0051);
    }
    expect(c.operazioni.map((o) => [o.giorno, o.verso, o.prezzo, o.uscita, o.m, o.uscitaM, o.perche === "stop"])).toEqual(suo.operazioni);
    const f = suo.finale;
    expect([c.operazioni.length, c.operazioni.filter((o) => o.netto > 0).length, c.operazioni.filter((o) => o.verso > 0).length, c.operazioni.filter((o) => o.perche === "stop").length]).toEqual([f.operazioni, f.vinte, f.long, f.stop]);
    expect(f.long * f.short * f.stop).toBeGreaterThan(0);
    expect(100 * c.caloGiornate).toBeCloseTo(f.drawdown_seduta_pct, 3);
    expect(100 * c.caloMinuto).toBeCloseTo(f.drawdown_intraday_close_pct, 3);
    expect(Math.max(...c.operazioni.map((o) => -o.netto))).toBeCloseTo(f.perdita_massima_eur, 1);
    // ogni mese come il loro
    const mesi = new Map<string, [number, number]>();
    for (const g of c.giornate) mesi.set(g.giorno.slice(0, 7), [mesi.get(g.giorno.slice(0, 7))?.[0] ?? g.prima, g.patrimonio]);
    for (const [mese, resa] of suo.mesi) expect(100 * (mesi.get(mese)![1] / mesi.get(mese)![0] - 1)).toBeCloseTo(resa, 3);
    expect(patrimonio(c)).toBeCloseTo(f.patrimonio, 2);
  });
}

test("i pezzi: allo stop si perde al massimo il rischio, costi compresi, e mai più del capitale", () => {
  for (const v of VARIANTI)
    for (const p of [7.31, 52.4, 93.17, 410]) {
      const n = pezzi(10_000, p, v);
      const perdita = -esito(n, p, p * (1 - v.stop)).netto;
      expect(perdita).toBeLessThanOrEqual(10_000 * v.rischio + 1e-9);
      expect(-esito(n + 1, p, p * (1 - v.stop)).netto).toBeGreaterThan(10_000 * v.rischio);
      expect((n * p * 1.0005) / 1.1 + 1).toBeLessThanOrEqual(10_000);
    }
  // col rischio al 3% limiterebbe il capitale: nessuna leva
  expect((pezzi(10_000, 50, { ...VARIANTI[1]!, rischio: 0.03 }) * 50) / 1.1).toBeLessThan(10_000);
  expect(pezzi(100, 50, VARIANTI[0]!)).toBe(0);
});

test("lo sguardo: dati mancanti, short vietato dopo una salita, minuti futuri mai guardati", () => {
  const ind = { ieri: 400, media: SGUARDI.map(() => 1), crescita: 0 };
  const seduta = (fine: number): Riga => Array.from({ length: 390 }, (_, m) => pulita({ t: m, o: 400 + ((fine - 400) * Math.min(m, 30)) / 30, h: 500, l: 300, c: 400 + ((fine - 400) * Math.min(m + 1, 30)) / 30, v: 10 }));
  const piatta = (r: Riga) => r.map((b) => b && { ...b, h: Math.max(b.o, b.c), l: Math.min(b.o, b.c) });
  const [su, giu] = [piatta(seduta(404)), piatta(seduta(396))];
  expect(guarda(su, 29, ind)).toMatchObject({ verso: 1, vietato: false, manca: null });
  expect(guarda(giu, 29, ind)).toMatchObject({ verso: -1 });
  expect(guarda(giu, 29, { ...ind, crescita: 0.02 })).toMatchObject({ verso: -1 });
  expect(guarda(giu, 29, { ...ind, crescita: 0.0201 })).toMatchObject({ verso: 0, vietato: true });
  expect(guarda(giu, 29, { ...ind, crescita: null })).toMatchObject({ verso: 0, vietato: true });
  expect(guarda(su, 29, { ...ind, media: SGUARDI.map(() => 3) }).verso).toBe(0);
  expect(guarda(su, 29, { ...ind, media: SGUARDI.map(() => null) }).manca).toBe("media");
  expect(guarda(su, 29, { ...ind, ieri: null }).manca).toBe("ieri");
  expect(guarda([undefined, ...su.slice(1)], 29, ind).manca).toBe("apertura");
  expect(guarda(su.with(29, undefined), 29, ind).manca).toBe("minuto");
  expect(guarda(su.with(10, undefined), 29, ind).manca).toBe("vwap");
  // quello che viene dopo non cambia niente
  expect(guarda(su.map((b, m) => (m > 29 ? undefined : b)), 29, ind)).toEqual(guarda(su, 29, ind));
  expect(vwap(su, 0)).toBeCloseTo((su[0]!.h + su[0]!.l + su[0]!.c) / 3, 9);
  expect(pulita({ t: 0, o: 10, h: 9, l: 8, c: 9, v: 1 })).toBeUndefined();
  // fuori seduta non conta, doppio si scarta
  const b = (m: number) => ({ t: m * 60_000, o: 10, h: 11, l: 9, c: 10, v: 1 });
  expect(riga([b(-1), b(0), b(1), b(1), b(2), b(3)], 0, 3).map(Boolean)).toEqual([true, false, true]);
});
