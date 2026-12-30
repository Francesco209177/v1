// «Tre motori»: segnali, esecuzione dopo la decisione, niente sguardi al futuro, e il programma che parte. Prezzi inventati.
import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dodiciMesi, fineMese, MERCATI, misto, misura, motori, oggi, prepara, rimbalzo, rsi2, tendenza, testo } from "../ricerca/motori.ts";
import { FonteEodhd } from "../src/eodhd.ts";

const NOMI = Object.keys(MERCATI);
function giorniFeriali(dal: string, quanti: number): string[] {
  const out: string[] = [];
  for (let t = Date.parse(dal); out.length < quanti; t += 86_400_000) if (![0, 6].includes(new Date(t).getUTCDay())) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
/** prezzi a caso ma sempre gli stessi: ogni fondo con la sua spinta */
function fondi(giorni: string[], spinta: (nome: string) => number, seme = 7) {
  let s = seme;
  const caso = () => ((s = (s * 48271) % 2147483647), s / 2147483647 - 0.5);
  return Object.fromEntries(NOMI.map((n) => {
    let p = 100;
    return [n, giorni.map((giorno) => { const o = p * (1 + 0.004 * caso()); p = o * (1 + spinta(n) + 0.02 * caso()); return { giorno, o, c: p }; })];
  }));
}
const giorni = giorniFeriali("1999-01-04", 1500);
const tassi = new Map(giorni.map((g) => [g, 2.52]));

test("RSI a 2 giorni: tra 0 e 100, basso dopo i cali e alto dopo i rialzi", () => {
  expect(rsi2(Float64Array.from([100, 101, 102, 103]))[3]).toBe(100);
  expect(rsi2(Float64Array.from([100, 99, 98, 97]))[3]).toBe(0);
  // media dei rialzi (2 → 1) contro media dei cali (0 → 0,5): due terzi
  expect(rsi2(Float64Array.from([100, 102, 101]))[2]).toBeCloseTo(200 / 3, 6);
});
test("il rimbalzo compra un calo sopra la media lunga, vende un rialzo sotto, ed esce alla media di 5 giorni", () => {
  const sale = Array.from({ length: 220 }, (_, i) => 100 + i * 0.2);
  const w = rimbalzo(Float64Array.from([...sale, 141.5, 140, 141, 145]));
  expect([...w.slice(219)]).toEqual([0, 1, 1, 1, 0]);
  const scende = Array.from({ length: 220 }, (_, i) => 200 - i * 0.2);
  expect([...rimbalzo(Float64Array.from([...scende, 158.5, 160, 150])).slice(219)]).toEqual([0, -1, -1, 0]);
});
test("la tendenza va long su quello che è salito in un anno e short su quello che è sceso, col rischio tenuto fermo", () => {
  const d = prepara(fondi(giorni, (n) => (["TLT", "USO"].includes(n) ? -0.002 : 0.002)), tassi);
  const r = Object.fromEntries(NOMI.map((n) => [n, Float64Array.from(d.c[n]!, (x, i) => (i ? x / d.c[n]![i - 1]! - 1 : Number.NaN))]));
  const t = tendenza(d, r);
  const ultima = t.findLast((w) => w)!;
  expect(ultima.TLT).toBeLessThan(0);
  expect(ultima.USO).toBeLessThan(0);
  expect(ultima.SPY).toBeGreaterThan(0);
  expect(Object.values(ultima).reduce((s, x) => s + Math.abs(x), 0)).toBeLessThanOrEqual(3 + 1e-9);
  // si decide solo a fine mese, e solo dopo 12 mesi interi
  t.forEach((w, i) => w && expect(fineMese(d.giorni, i)).toBe(true));
  expect(t.findIndex((w) => w)).toBeGreaterThan(250);
  expect(oggi(d).join("\n")).toMatch(/SHORT .*petrolio/);
});
test("nessuno sguardo al futuro: cambiando i prezzi da un giorno in poi, i risultati di prima restano uguali", () => {
  const f = fondi(giorni, () => 0.0003);
  const taglio = 1200;
  const g = Object.fromEntries(NOMI.map((n) => [n, f[n]!.map((r, i) => (i < taglio ? r : { ...r, o: r.o * (1 + 0.01 * (i % 7)), c: r.c * (1 - 0.01 * (i % 5)) }))]));
  const [x, y] = [motori(prepara(f, tassi)), motori(prepara(g, tassi))];
  const fino = x.giorni.indexOf(giorni[taglio]!);
  expect(fino).toBeGreaterThan(500);
  for (const k of ["a", "b", "c"] as const) expect([...x[k].slice(0, fino)]).toEqual([...y[k].slice(0, fino)]);
  expect([...misto(x)]).not.toEqual([...misto(y)]);
});
test("i conti: senza motori resta il titolo di Stato, e la perdita di dodici mesi cresce con la quota", () => {
  const m = motori(prepara(fondi(giorni, () => 0), tassi));
  const fermo = misura(m.giorni, m.cassa, new Float64Array(m.giorni.length));
  expect(fermo.anno).toBeCloseTo(fermo.stato, 10);
  expect(fermo.stato).toBeCloseTo((1 + 0.0252 / 252) ** 252 - 1, 6);
  expect(dodiciMesi(misto(m), 0)).toMatchObject({ perde: 0, batte: 0, medio: expect.closeTo(262, 6) });
  expect(dodiciMesi(misto(m), 1).peggiore).toBeLessThan(dodiciMesi(misto(m), 0.2).peggiore);
  // senza spinta nei prezzi i motori non guadagnano: perdono i costi
  expect(misura(m.giorni, m.cassa, misto(m)).forza).toBeLessThan(2);
  expect(testo(m)).toContain("QUANTO RISCHIARE");
});
test("la fonte dà le giornate corrette per i dividendi, e il programma parte coi file salvati", async () => {
  const fonte = new FonteEodhd("chiave-finta", async (u) => {
    expect(u).toContain("/eod/SPY.US?from=1993-01-01");
    return { stato: 200, corpo: JSON.stringify([{ date: "2020-01-03", open: 10, close: 20, adjusted_close: 10 }, { date: "2020-01-02", open: 1, close: 1, adjusted_close: 1 }, { date: "2020-01-06", open: 1, close: null, adjusted_close: 1 }]) };
  });
  expect(await fonte.rettificate("SPY.US", "1993-01-01", "2020-02-01")).toEqual([{ giorno: "2020-01-02", o: 1, c: 1 }, { giorno: "2020-01-03", o: 5, c: 10 }]);
  const casa = mkdtempSync(join(tmpdir(), "motori-"));
  mkdirSync(casa, { recursive: true });
  for (const [n, righe] of Object.entries(fondi(giorni, () => 0.0003))) writeFileSync(join(casa, `${n}.json`), JSON.stringify({ preso: "2020-01-01", righe }));
  writeFileSync(join(casa, "tasso.json"), JSON.stringify({ preso: "2020-01-01", righe: [...tassi] }));
  const p = Bun.spawn([process.execPath, join(import.meta.dir, "..", "ricerca", "motori.ts")], { env: { ...process.env, DESK_RICERCA_FONDI: casa }, stdout: "pipe", stderr: "pipe" });
  const [fuori, errori] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  expect([await p.exited, errori]).toEqual([0, ""]);
  expect(fuori).toContain("ALL'ULTIMA CHIUSURA");
});
