// «A +0,2% basta per oggi»: il conto della giornata, il desk che chiude tutto, il comando, e la prova sul passato. Prezzi inventati.
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { giornata } from "../ricerca/traguardo.ts";
import { type Azione, completa, M, vuota } from "../ricerca/venti.ts";
import { leggiRegole } from "../src/regole.ts";
import { mettiTraguardo, rimettiPrima } from "../src/strategia.ts";
import { nettoDiOggi, sogliaTraguardo } from "../src/traguardo.ts";
import type { Movimento, Posizione } from "../src/tipi.ts";
import { alle, banco, cartellaNuova, GIORNO, procedi, proposta, REGOLE_PROVA } from "./aiuti.ts";

// 0,2% di 10.000: 20
const COL_TRAGUARDO = REGOLE_PROVA.replace("- capitale simulato: 10000", "- capitale simulato: 10000\n- traguardo giorno: 0,2%");

test("il traguardo è facoltativo, e si mette e si toglie senza toccare il resto", () => {
  expect(sogliaTraguardo(leggiRegole(REGOLE_PROVA))).toBeNull();
  expect(leggiRegole(REGOLE_PROVA).limiti).not.toHaveProperty("traguardoGiorno");
  expect(sogliaTraguardo(leggiRegole(COL_TRAGUARDO))).toBeCloseTo(20, 9);
  const casa = cartellaNuova(), file = join(casa, "REGOLE.md");
  writeFileSync(file, REGOLE_PROVA);
  expect(sogliaTraguardo(mettiTraguardo(file, casa, "0,2%").lette)).toBeCloseTo(20, 9);
  expect(readFileSync(file, "utf8").replace("- traguardo giorno: 0,2%\n", "")).toBe(REGOLE_PROVA);
  expect(sogliaTraguardo(mettiTraguardo(file, casa, "35").lette)).toBe(35);
  expect(readFileSync(file, "utf8").match(/traguardo giorno/g)).toHaveLength(1);
  mettiTraguardo(file, casa, null);
  expect(readFileSync(file, "utf8")).toBe(REGOLE_PROVA);
  rimettiPrima(file, casa);
  expect(sogliaTraguardo(leggiRegole(readFileSync(file, "utf8")))).toBe(35);
  expect(() => mettiTraguardo(file, casa, "ciao")).toThrow();
  expect(sogliaTraguardo(leggiRegole(readFileSync(file, "utf8")))).toBe(35);
});
test("il conto della giornata: chiuse di oggi più aperte, tolti i costi, long e short", () => {
  const r = leggiRegole(COL_TRAGUARDO);
  const m = (giorno: string, risultato: number | null, verso?: "short"): Movimento => ({ idOperazione: "x", idPreparazione: "x", ts: alle(giorno, "10:00"), titolo: "ALFA", lato: (risultato === null) === (verso === "short") ? "vendi" : "compra", ...(verso ? { verso } : {}), quantita: 10, prezzo: 100, importo: 1000, risultato, regola: "x", motivo: "x" }) as Movimento;
  const adesso = new Date(alle(GIORNO, "11:00"));
  expect(nettoDiOggi([m("2026-03-02", 50), m(GIORNO, null), m(GIORNO, 12)], [], r, adesso)).toBeCloseTo(12 - 0.5, 9);
  expect(nettoDiOggi([m(GIORNO, 12, "short")], [], r, adesso)).toBeCloseTo(12 - 0.7, 9);
  const pos = (verso?: "short") => ({ titolo: "BETA", quantita: 10, prezzoCarico: 200, ...(verso ? { verso } : {}), stop: null, obiettivo: null, regola: "x", apertaAlle: 0, idOperazione: "y" }) as Posizione;
  expect(nettoDiOggi([], [{ pos: pos(), prezzo: 203 }, { pos: pos("short"), prezzo: 203 }], r, adesso)).toBeCloseTo(30 - 1 - 30 - 1.4, 9);
});
test("il desk arriva al traguardo: chiude tutto, non apre più, ma continua a guardare i prezzi; domani riparte", async () => {
  const b = banco({ regole: COL_TRAGUARDO });
  await proposta(b);
  await procedi(b);
  const [aperta] = await b.esecutore.posizioni();
  expect(aperta!.titolo).toBe("ALFA");
  // il prezzo sale fin quasi al traguardo: 20 più i costi
  const serve = (20 + aperta!.quantita * aperta!.prezzoCarico * 0.0005) / aperta!.quantita;
  b.fonte.scrivi("ALFA", b.ts("09:45"), aperta!.prezzoCarico + serve - 0.05);
  b.alle("09:46");
  await b.giro();
  expect(b.eventi("controllore", "traguardo")).toEqual([]);
  b.fonte.scrivi("ALFA", b.ts("09:46"), aperta!.prezzoCarico + serve + 0.05);
  b.alle("09:47");
  await b.giro();
  expect(b.eventi("controllore", "traguardo")).toHaveLength(1);
  expect(b.eventi("sistema", "chiusura").map((e) => [e.titolo, e.dati?.motivo])).toEqual([["ALFA", "traguardo"]]);
  await procedi(b);
  expect(await b.esecutore.posizioni()).toEqual([]);
  // un segnale nuovo, che senza traguardo sarebbe entrato: niente
  const prima = b.eventi("tecnico", "segnale").length;
  await proposta(b, "BETA", "10:05");
  expect(b.eventi("tecnico", "segnale")).toHaveLength(prima);
  expect(b.eventi("controllore", "traguardo")).toHaveLength(1);
  // anche dopo un riavvio
  const c = banco({ regole: COL_TRAGUARDO, casa: b.casa });
  expect(c.desk.stato.giornata.traguardo).toBe(b.desk.stato.giornata.traguardo!);
});
test("senza traguardo nelle regole non cambia niente", async () => {
  const b = banco();
  await proposta(b);
  await procedi(b);
  const [aperta] = await b.esecutore.posizioni();
  b.fonte.scrivi("ALFA", b.ts("09:46"), aperta!.prezzoCarico + 1);
  b.alle("09:47");
  await b.giro();
  expect(b.eventi("controllore", "traguardo")).toEqual([]);
  expect(b.eventi("sistema", "chiusura")).toEqual([]);
});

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
test("sul passato: al traguardo si chiude al minuto dopo e non si rientra; se no si arriva a sera", () => {
  const sale = azione({ 0: 100, 60: 101, 70: 102, 71: 101.8, 200: 97 });
  const altra = azione({ 0: 50, 120: 40 });
  const ss = [{ m: 40, t: 0, verso: 1 as const }, { m: 100, t: 1, verso: 1 as const }];
  const casa = giornata([sale, altra], 0, M, ss, 6, Number.POSITIVE_INFINITY);
  // +2% su 428,57 fa 8,57 meno 0,21: basta. Si esce all'apertura del 71, ancora a 102
  expect(casa).toEqual({ netto: expect.closeTo((3000 / 7) * (0.02 - 0.0005), 3), operazioni: 1, toccato: true });
  const sera = giornata([sale, altra], 0, M, ss, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
  expect(sera).toEqual({ netto: expect.closeTo((3000 / 7) * (-0.02 - 0.02 - 0.001), 3), operazioni: 2, toccato: true });
  const giu = giornata([altra], 0, M, [{ m: 100, t: 0, verso: -1 }, { m: 130, t: 0, verso: 1 }], 6, 6);
  expect(giu).toMatchObject({ operazioni: 1, toccato: true });
});
