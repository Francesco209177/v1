// Il conto finto «Insieme»: il Nasdaq col freno più «Fuori dalla zona» a leva 1. Prezzi inventati, nessuna rete.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Giornaliera } from "../src/eodhd.ts";
import { accendi, borsaDa, CAPITALE, COSTO_ZONA, leggiAvvio, passi, prossimoControllo, simula, spegni, stato } from "../src/insieme.ts";
import { aggiungiGiorni } from "../src/orologio.ts";
import { contoNuovo } from "../src/zona.ts";
import { alle, cartellaNuova } from "./aiuti.ts";

/** Giornate di borsa vere, con la chiusura decisa da «c»; apre dov'era ieri più «notte». */
function giornate(dal: string, al: string, c: (i: number, g: string) => number, notte = 0): Giornaliera[] {
  const out: Giornaliera[] = [];
  for (let g = borsaDa(dal); g <= al; g = borsaDa(aggiungiGiorni(g, 1))) {
    const [chiude, ieri] = [c(out.length, g), out.at(-1)?.c ?? c(0, g)];
    const o = ieri * (1 + notte);
    out.push({ giorno: g, o, h: Math.max(o, chiude), l: Math.min(o, chiude), c: chiude });
  }
  return out;
}
const op = (giorno: string, resa: number) => ({ giorno, prezzo: 50, prezzoUscita: 50 * (1 + 3 * resa) });

describe("Il freno", () => {
  test("decide solo a fine mese, dopo dieci fini mese; sopra la media dentro, sotto fuori", () => {
    const pp = passi(giornate("2025-01-02", "2026-06-30", (i, g) => (g < "2026-03-01" ? 100 + i * 0.1 : 60)));
    const cambi = pp.filter((p, i) => p.dentro !== (pp[i - 1]?.dentro ?? false)).map((p) => [p.giorno, p.dentro]);
    // dieci fini mese: da gennaio a ottobre 2025; il crollo di marzo 2026 si vede solo alla fine di marzo
    expect(cambi).toEqual([["2025-10-31", true], ["2026-03-31", false]]);
  });
  test("un frazionamento non è un crollo", () => {
    const pp = passi(giornate("2025-01-02", "2026-06-30", (i, g) => (100 + i * 0.1) / (g < "2026-03-10" ? 1 : 4)).map((g) => ({ ...g, o: g.giorno === "2026-03-10" ? g.c : g.o })));
    expect(pp.at(-1)!.dentro).toBe(true);
    expect(pp.every((p) => p.notte > 0.8 && p.notte < 1.25)).toBe(true);
  });
  test("la prossima fine mese: il 31 dicembre 2026 c'è borsa, e il 29 gennaio 2027 è l'ultimo venerdì", () => {
    expect(prossimoControllo("2026-12-28")).toBe("2026-12-31");
    expect(prossimoControllo("2027-01-01")).toBe("2027-01-29");
  });
});

describe("Il conto", () => {
  const sale = giornate("2025-01-02", "2026-06-30", (i) => 100 * 1.001 ** i, 0.0004);
  test("compra all'apertura del primo giorno: quella notte non c'è, le altre sì; costi e spese tolti", () => {
    const pp = passi(sale), dal = "2026-06-01", e = simula(pp, [], dal);
    const i0 = pp.findIndex((p) => p.giorno === dal);
    const atteso = pp.slice(i0).reduce((c, p, k) => c * ((k ? p.notte : 1) * p.seduta - (k ? 0 : 0.0001) - 0.002 / 252), CAPITALE);
    expect(e.capitale).toBeCloseTo(atteso, 6);
    expect(e.giorni[0]).toMatchObject({ giorno: dal, tiene: true });
    expect(e.zona).toBe(0);
    expect(e.dopoTasse).toBeCloseTo(e.capitale - 0.26 * (e.capitale - CAPITALE), 6);
    expect(e.sempre).toBeGreaterThan(e.capitale);
  });
  test("fuori dal fondo restano solo le operazioni della zona, a un terzo dei fondi a leva 3; contano solo dal primo giorno", () => {
    const giu = passi(giornate("2025-01-02", "2026-06-30", (i) => 100 * 0.999 ** i));
    const e = simula(giu, [op("2026-05-29", 0.5), op("2026-06-02", 0.01), op("2026-06-02", -0.004), op("2026-06-03", 0.002)], "2026-06-01");
    const [a, b] = [1 + 0.006 - 2 * COSTO_ZONA, 1 + 0.002 - COSTO_ZONA];
    expect(e.capitale).toBeCloseTo(CAPITALE * a * b, 6);
    expect([e.operazioni, e.fondo]).toEqual([3, 0]);
    expect(e.giorni.every((g) => !g.tiene)).toBe(true);
    // le perdite della zona si scalano nello stesso anno
    expect(e.dopoTasse).toBeCloseTo(e.capitale - 0.26 * (e.capitale - CAPITALE), 6);
  });
  test("quando il freno scatta si vende all'apertura dopo: quella notte la si prende, la seduta no", () => {
    const pp = passi(giornate("2025-01-02", "2026-06-30", (i, g) => (g < "2026-03-01" ? 100 + i * 0.1 : 70), -0.001));
    const e = simula(pp, [], "2026-03-02");
    const aprile = e.giorni.find((g) => g.giorno === "2026-04-01")!;
    expect(aprile.tiene).toBe(false);
    expect(aprile.fondo / (aprile.capitale - aprile.fondo)).toBeCloseTo(-0.001 - 0.0001, 9);
    expect(e.giorni.filter((g) => g.giorno > "2026-04-01").every((g) => g.fondo === 0)).toBe(true);
    expect(e.calo).toBeLessThan(-0.3);
  });
});

describe("Accendere, guardare, spegnere", () => {
  const finta = (gg: Giornaliera[]) => () => ({ giornaliere: async (_: string, da: string, a: string) => gg.filter((g) => g.giorno >= da && g.giorno <= a) });
  const gg = giornate("2025-06-02", "2027-01-08", (i) => 100 + i * 0.05);
  test("prima dell'apertura si parte oggi, dopo dalla prossima seduta; riaccendere non cambia niente", () => {
    const casa = cartellaNuova();
    expect(accendi(casa, alle("2026-12-29", "08:00"))[0]).toContain("dalla seduta di martedì 29/12");
    expect(accendi(casa, alle("2027-01-05", "08:00"))[0]).toContain("Era già acceso");
    expect(leggiAvvio(casa)).toEqual({ dal: "2026-12-29", capitale: CAPITALE });
    const altra = cartellaNuova();
    accendi(altra, alle("2026-12-31", "11:00"));
    expect(leggiAvvio(altra)!.dal).toBe("2027-01-04");
  });
  test("lo stato: spento, appena acceso, e dopo qualche giorno; la giornata in corso non si conta e i prezzi non si vedono", async () => {
    const [casa, zona] = [cartellaNuova(), cartellaNuova()];
    const quando = alle("2026-12-29", "08:00");
    expect((await stato(casa, zona, quando, finta(gg))).join("\n")).toContain("SPENTO");
    accendi(casa, quando);
    const subito = (await stato(casa, zona, alle("2026-12-29", "12:00"), finta(gg))).join("\n");
    expect(subito).toContain("ancora nessuna giornata chiusa");
    expect(subito).toContain("alla chiusura di lunedì 30/11 il Nasdaq era sopra");
    expect(subito).toContain("Prossimo controllo: chiusura di giovedì 31/12");
    expect(subito).toContain("«Fuori dalla zona» non si muove");
    writeFileSync(join(zona, "conto.json"), JSON.stringify({ ...contoNuovo(), operazioni: [{ ...op("2026-12-30", 0.01), verso: 1, pezzi: 1, entrata: 0, uscita: 0, lordo: 0, costi: 0, perche: "chiusura" }] }));
    writeFileSync(join(zona, "stato.json"), JSON.stringify({ battito: alle("2027-01-04", "17:50"), testo: "" }));
    const dopo = await stato(casa, zona, alle("2027-01-04", "18:00"), finta(gg));
    expect(dopo[1]).toContain("Giornate: 4, l'ultima lunedì 04/01");
    expect(dopo.join("\n")).toContain("in 1 operazioni");
    expect(dopo.join("\n")).toContain("Prossimo controllo: chiusura di venerdì 29/01");
    expect(dopo.join("\n")).not.toContain("non si muove");
    expect(dopo.join("\n")).not.toContain(String(gg.at(-1)!.c));
  });
  test("spegnere mette da parte il conto, e «Fuori dalla zona» non si tocca", () => {
    const casa = cartellaNuova();
    expect(spegni(casa, 1)[0]).toBe("Era già spento.");
    accendi(casa, alle("2026-12-29", "08:00"));
    expect(spegni(casa, 7)[0]).toContain("conto-chiuso-7.json");
    expect(readdirSync(casa)).toEqual(["conto-chiuso-7.json"]);
    const testo = readFileSync(join(import.meta.dir, "..", "src", "insieme.ts"), "utf8");
    expect(testo).not.toMatch(/scriviJson\(join\(zona|casaZona\(\), "conto/);
    mkdirSync(casa, { recursive: true });
    expect(existsSync(join(casa, "conto.json"))).toBe(false);
  });
});
