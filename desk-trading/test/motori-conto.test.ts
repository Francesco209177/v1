// Il conto finto «Tre motori»: stesse regole della ricerca, ordini all'ora giusta, commissioni, tasse, avvisi. Prezzi inventati, nessuna rete.
import { expect, test } from "bun:test";
import { MERCATI, motori, prepara, rimbalzo } from "../ricerca/motori.ts";
import { borsaDa } from "../src/insieme.ts";
import { accendi, CAPITALE, COMMISSIONE, daQui, type Giornata, leggiAvvio, prossimaSeduta, simula, spegni, stato } from "../src/motori.ts";
import { aggiungiGiorni, istante } from "../src/orologio.ts";
import { cartellaNuova } from "./aiuti.ts";

const newYork = (giorno: string, ore: number) => +istante(giorno, ore * 60, "America/New_York");
function sedute(dal: string, al: string): string[] {
  const out: string[] = [];
  for (let g = borsaDa(dal); g <= al; g = borsaDa(aggiungiGiorni(g, 1))) out.push(g);
  return out;
}
function mosso(giorni: string[], seme: number, spinta = 0.0004): Giornata[] {
  let [s, p] = [seme, 100];
  const caso = () => ((s = (s * 48271) % 2147483647), s / 2147483647 - 0.5);
  return giorni.map((giorno) => { const o = p * (1 + 0.006 * caso()); p = o * (1 + spinta + 0.024 * caso()); return { giorno, o, c: p }; });
}
const fermo = (giorni: string[]) => giorni.map((giorno) => ({ giorno, o: 100, c: 100 }));
const giorni = sedute("2022-01-03", "2026-12-29");
const tassi = new Map(giorni.map((g) => [g, 2.52]));

test("un'operazione cominciata prima di partire non si prende in corsa: si aspetta la prossima", () => {
  expect([...daQui([0, 1, 1, 1, 0, 1, 0], 3)]).toEqual([0, 0, 0, 0, 0, 1, 0]);
  expect([...daQui([0, 0, 0, 1, 1, 0, -1], 3)]).toEqual([0, 0, 0, 1, 1, 0, -1]);
  expect([...daQui([1, 1, 1, -1, -1], 2)]).toEqual([0, 0, 0, -1, -1]);
});
test("azioni e rimbalzo fanno gli stessi numeri della ricerca, giorno per giorno", () => {
  const f = { SPY: mosso(giorni, 11), QQQ: mosso(giorni, 23, 0.0002), DBMF: fermo(giorni) };
  const d = prepara(f, tassi);
  const [w1, w2] = [rimbalzo(d.c.SPY!), rimbalzo(d.c.QQQ!)];
  // si parte un giorno in cui il rimbalzo è fuori da un po'
  const k = giorni.findIndex((_, i) => i > 450 && [i - 1, i - 2, i - 3].every((j) => !w1[j] && !w2[j]));
  const e = simula(f, tassi, giorni[k]!);
  const m = motori(d);
  const composto = (x: Float64Array, da: number) => x.slice(da).reduce((s, y) => s * (1 + y), 1) - 1;
  expect(e.motori.b).toBeCloseTo(composto(m.b, k), 10);
  expect(e.rimbalzi.length).toBeGreaterThan(10);
  // le azioni: la ricerca c'era già dentro, il conto compra alla chiusura del primo giorno
  const entrata = e.motori.a + 1;
  const dopo = composto(m.a, k + 1) + 1;
  expect(entrata / dopo).toBeCloseTo(e.daFare.length >= 0 && d.c.SPY![k - 1]! > d.c.SPY!.slice(k - 200, k).reduce((s, x) => s + x, 0) / 200 ? 0.999 : 1, 6);
});
test("con prezzi fermi restano il BOT, le commissioni e i costi, e il BOT da solo vince", () => {
  const f = { SPY: fermo(giorni), QQQ: fermo(giorni), DBMF: fermo(giorni) };
  const e = simula(f, tassi, "2026-01-02");
  expect(e.ordini).toBe(1); // solo il fondo di tendenza: l'S&P 500 fermo non è sopra la sua media
  expect(e.bot).toBeCloseTo(CAPITALE * 1.0262 ** (361 / 365), 0);
  const [prudente, normale, spinto] = e.profili;
  expect(normale!.vale).toBeLessThan(e.bot - COMMISSIONE);
  expect(prudente!.vale).toBeGreaterThan(normale!.vale);
  expect(normale!.vale).toBeGreaterThan(spinto!.vale);
  expect(normale!.dopoTasse).toBeCloseTo(normale!.vale, 10);
});
test("chi guadagna paga il 26% sui motori, e la leva 2 muove il doppio", () => {
  const sale = giorni.map((giorno, i) => ({ giorno, o: 100 * 1.001 ** i, c: 100 * 1.001 ** i }));
  const e = simula({ SPY: sale, QQQ: fermo(giorni), DBMF: fermo(giorni) }, tassi, "2026-10-01");
  const [, normale, spinto] = e.profili;
  expect(normale!.vale).toBeGreaterThan(e.bot);
  expect((spinto!.vale - e.bot) / (normale!.vale - e.bot)).toBeGreaterThan(1.9);
  expect((normale!.vale - normale!.dopoTasse) / (normale!.vale - e.bot)).toBeCloseTo(0.26, 1);
});
test("quando si parte: prima dell'apertura di New York oggi, dopo la prossima; Capodanno si salta", () => {
  expect(prossimaSeduta(newYork("2026-12-30", 9))).toBe("2026-12-30");
  expect(prossimaSeduta(newYork("2026-12-30", 10))).toBe("2026-12-31");
  expect(prossimaSeduta(newYork("2026-12-31", 20))).toBe("2027-01-04");
});
test("accendi, che cosa fare, com'è andata, spegni: niente prezzi, e l'avviso se la fonte è indietro", async () => {
  const casa = cartellaNuova();
  // sale per un anno; il 30 un calo forte: si compra il rimbalzo il 31
  const tutte = sedute("2025-01-02", "2027-01-08");
  const sale = tutte.map((giorno, i) => { const p = 317.77 + i * 0.3 - (giorno >= "2026-12-30" ? 6 : 0); return { giorno, o: p, c: p }; });
  const chiesti: string[] = [];
  const prende = (fino = "9999") => () => ({
    giornate: async (t: string, da: string, a: string) => (chiesti.push(t), sale.filter((g) => g.giorno >= da && g.giorno <= a && g.giorno <= fino)),
    tassi: async () => [...tassi] as [string, number][],
  });
  expect((await stato(casa, newYork("2026-12-30", 8), prende())).join()).toContain("SPENTO");
  expect(chiesti).toEqual([]);
  expect(accendi(casa, newYork("2026-12-30", 10))[0]).toContain("giovedì 31/12");
  expect(accendi(casa, newYork("2027-01-02", 10))[0]).toContain("Era già acceso");
  expect(leggiAvvio(casa)).toEqual({ dal: "2026-12-31", capitale: CAPITALE });

  const prima = (await stato(casa, newYork("2026-12-31", 8), prende())).join("\n");
  expect(prima).toContain("Parte giovedì 31/12");
  expect(prima).toContain("Rimbalzo, S&P 500: COMPRA (long) all'apertura, circa 1.667 €");
  expect(prima).toContain("Azioni col freno: COMPRA S&P 500 in chiusura, circa 3.333 €");
  expect(prima).toContain("Tendenza: COMPRA il fondo in chiusura");
  expect(prima).not.toContain("ATTENZIONE");
  expect(new Set(chiesti)).toEqual(new Set(["SPY.US", "QQQ.US", "DBMF.US"]));

  const dopo = (await stato(casa, newYork("2027-01-07", 8), prende())).join("\n");
  expect(dopo).toContain("Giornate: 4, l'ultima mercoledì 06/01");
  expect(dopo).toContain("DA FARE nella seduta di giovedì 07/01");
  expect(dopo).toMatch(/S&P 500 long da giovedì 31\/12/);
  for (const n of ["PRUDENTE", "NORMALE", "SPINTO", "tutto nel BOT"]) expect(dopo).toContain(n);
  expect(prima + dopo).not.toMatch(/31\d[.,]\d|46\d[.,]\d/);

  // di sera, prima che la fonte abbia la giornata: è normale, non è un guasto
  const sera = (await stato(casa, newYork("2027-01-07", 15), prende("2027-01-06"))).join("\n");
  expect(sera).toContain("La giornata di oggi non è ancora chiusa");
  expect(sera).not.toContain("ATTENZIONE");
  expect((await stato(casa, newYork("2027-01-07", 8), prende("2027-01-05"))).join("\n")).toContain("ATTENZIONE: la fonte è ferma a martedì 05/01");
  expect(spegni(casa, 5)[0]).toContain("conto-chiuso-5.json");
  expect(leggiAvvio(casa)).toBeNull();
  expect(spegni(casa, 6)[0]).toContain("già spento");
  expect(Object.keys(MERCATI)).toHaveLength(15);
});
