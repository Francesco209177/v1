// Il conto finto «Intraday»: zona senza leva più Crolli, tutto chiuso la sera. Prezzi inventati, nessuna rete.
import { expect, test } from "bun:test";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { calendario } from "../ricerca/qqq-azioni.ts";
import type { Giorno } from "../src/crolli.ts";
import { accendi, CAPITALE, leggiAvvio, simula, spegni, stato } from "../src/intraday.ts";
import { istante } from "../src/orologio.ts";
import type { Barra } from "../src/tipi.ts";
import { contoNuovo } from "../src/zona.ts";
import { cartellaNuova } from "./aiuti.ts";

const newYork = (giorno: string, ore: number) => +istante(giorno, Math.round(ore * 60), "America/New_York");
/** un'operazione della zona che sull'indice ha reso «resa»: il fondo fa il triplo */
const zona = (giorno: string, resa: number) => ({ giorno, prezzo: 50, prezzoUscita: 50 * (1 + 3 * resa) });
const crollo = (giorno: string, lordo: number, aperta = false): Giorno => ({ giorno, visti: 1, operazioni: [{ titolo: "AAA.US", giorno, dal: 0, al: 0, aperta, crollo: 0.07, lordo }] });

test("metà e metà non muove mai più del conto; il pieno muove il doppio; costi e commissioni tolti", () => {
  const e = simula([zona("2027-01-04", 0.01)], [crollo("2027-01-05", 0.03)], "2027-01-04", "2027-01-05");
  expect(e.giornate).toEqual(["2027-01-04", "2027-01-05"]);
  const [meta, pieno] = e.profili;
  const a = CAPITALE * 0.5 * (0.01 - 0.0002) - 2;
  expect(meta!.zona.soldi).toBeCloseTo(a, 6);
  expect(meta!.crolli.soldi).toBeCloseTo((((CAPITALE + a) * 0.5) / 3) * (0.03 - 0.002), 6);
  expect(pieno!.zona.soldi).toBeCloseTo(CAPITALE * (0.01 - 0.0002) - 2, 6);
  expect(meta!.vale).toBeCloseTo(CAPITALE + meta!.zona.soldi + meta!.crolli.soldi, 8);
  expect(meta!.dopoTasse).toBeCloseTo(meta!.vale - 0.26 * (meta!.vale - CAPITALE), 8);
  expect(e.commissioni).toBe(2);
});
test("le perdite non pagano tasse, il calo si vede, e un'operazione aperta non conta", () => {
  const e = simula([zona("2027-01-04", 0.01), zona("2027-01-05", -0.02)], [crollo("2027-01-05", 0.5, true)], "2027-01-04", "2027-01-08");
  const [meta] = e.profili;
  expect(meta!.crolli.operazioni).toBe(0);
  expect(meta!.zona).toMatchObject({ operazioni: 2, vinte: 1 });
  expect(meta!.vale).toBeLessThan(CAPITALE);
  expect(meta!.dopoTasse).toBe(meta!.vale);
  expect(meta!.calo).toBeCloseTo(meta!.giornataPeggiore / (CAPITALE + CAPITALE * 0.5 * 0.0098 - 2), 6);
  expect(e.giornate).toHaveLength(5);
  // senza operazioni il conto resta fermo, e il BOT va avanti
  const fermo = simula([], [], "2027-01-04", "2027-02-04");
  expect(fermo.profili.map((p) => p.vale)).toEqual([CAPITALE, CAPITALE]);
  expect(fermo.bot).toBeGreaterThan(CAPITALE);
});

function seduta(giorno: string, passi: Record<number, number>, fino = 390): Barra[] {
  const c = calendario(giorno, new Date(Date.parse(giorno) + 86_400_000).toISOString().slice(0, 10))[0]!;
  let p = passi[0]!;
  return Array.from({ length: Math.min(fino, c.minuti) }, (_, m) => { const o = p; p = passi[m] ?? p; return { t: c.da + m * 60_000, o, h: Math.max(o, p), l: Math.min(o, p), c: p, v: 1 }; });
}
test("accendi, com'è andata, avvisi, spegni; niente prezzi", () => {
  const [casa, z] = [cartellaNuova(), cartellaNuova()];
  const metti = (ops: object[], battito: number, posizione: object | null = null) => {
    mkdirSync(z, { recursive: true });
    writeFileSync(join(z, "conto.json"), JSON.stringify({ ...contoNuovo(), operazioni: ops, posizione }));
    writeFileSync(join(z, "stato.json"), JSON.stringify({ battito, testo: "" }));
  };
  const nomi = ["GIU.US", "FERMA.US"];
  const crollata = { 0: 100, 100: 93, 140: 95 };
  const ferma = { 0: 50 };
  const minuti = (fino: number) => () => ({ nomi, titoli: [[...seduta("2026-12-30", crollata), ...seduta("2027-01-04", crollata, fino)], [...seduta("2026-12-30", ferma), ...seduta("2027-01-04", ferma, fino)]] });

  expect(stato(casa, z, newYork("2027-01-02", 10), () => { throw new Error("non deve leggere"); }).join()).toContain("SPENTO");
  expect(accendi(casa, newYork("2027-01-02", 10))[0]).toContain("lunedì 04/01");
  expect(accendi(casa, newYork("2027-01-09", 10))[0]).toContain("Era già acceso");
  expect(leggiAvvio(casa)).toEqual({ dal: "2027-01-04", capitale: CAPITALE });

  // domenica: ancora niente, ma si vede che cosa sarebbe successo prima
  metti([zona("2026-12-29", 0.004)], 0);
  const prima = stato(casa, z, newYork("2027-01-03", 10), () => { const m = minuti(1)(); return { nomi, titoli: m.titoli.map((b) => b.slice(0, 390)) }; }).join("\n");
  expect(prima).toContain("ancora nessuna giornata");
  expect(prima).toContain("«Fuori dalla zona» è ferma");
  expect(prima).toContain("Prima di accendere, dal martedì 29/12, non contato: zona 1 operazioni (1 vinte), Crolli 1 (1 vinte)");

  // lunedì, a metà seduta: un crollo è ancora aperto e la zona è short
  const adesso = newYork("2027-01-04", 9.5 + 130 / 60);
  metti([zona("2026-12-29", 0.004)], adesso, { giorno: "2027-01-04", verso: -1, entrata: 0, prezzo: 45.67, pezzi: 1 });
  const meta = stato(casa, z, adesso, minuti(130)).join("\n");
  expect(meta).toContain("Fuori dalla zona: SHORT sul Nasdaq");
  expect(meta).toContain("GIU    crollata del 7,0%");
  expect(meta).toContain("ANCORA APERTA");
  expect(meta).not.toContain("ATTENZIONE");

  // il giorno dopo è tutto chiuso e contato
  const dopo = newYork("2027-01-05", 8);
  metti([zona("2026-12-29", 0.004), zona("2027-01-04", 0.01)], dopo);
  const fine = stato(casa, z, dopo, minuti(390)).join("\n");
  expect(fine).toContain("Giornate: 1. zona 1 operazioni (1 vinte), Crolli 1 (1 vinte)");
  for (const n of ["SENZA LEVA", "PIENO", "tutto nel BOT"]) expect(fine).toContain(n);
  expect(prima + meta + fine).not.toMatch(/45,67|\b9[35][.,]\d/);
  expect(spegni(casa, 7)[0]).toContain("conto-chiuso-7.json");
  expect(readdirSync(casa).sort()).toEqual(["conto-chiuso-7.json", "giornate-chiuse-7.json"]);
  expect(spegni(casa, 8)[0]).toContain("già spento");
});
