import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { banco, cartellaNuova, REGOLE_PROVA } from "./aiuti.ts";
import { metti, rimettiPrima, sceltaDi } from "../src/strategia.ts";
import { movimentoSlancio, SLANCIO_SCELTA } from "../src/slancio.ts";
import { esamina } from "../src/tecnico.ts";

const titoli = ["ALFA", "BETA", "GAMMA", "DELTA", "EPSILON", "ZETA", "ETA", "THETA", "IOTA"];
const prima = REGOLE_PROVA.replace("- ALFA\n- BETA", titoli.map(t => "- " + t).join("\n"))
  .replace("capitale simulato: 10000", "capitale simulato: 3000")
  .replace("borsa: NYSE", "borsa: MILANO").replace("note del mattino: 09:00", "note del mattino: 08:30")
  .replace("apertura: 09:35", "apertura: 09:00").replace("chiusura: 15:45", "chiusura: 17:15");
const sabato = new Date("2026-12-19T10:00:00Z");
function prepara(testo = prima) {
  const casa = cartellaNuova(), file = join(casa, "REGOLE.md");
  writeFileSync(file, testo);
  return { casa, file };
}
function profilo() {
  const { casa, file } = prepara();
  const { lette } = metti(file, casa, SLANCIO_SCELTA, sabato);
  return { lette, testo: readFileSync(file, "utf8") };
}
const apertura = Date.parse("2026-03-03T08:00:00Z");
const MIN = 60_000;
function barre(m: number) {
  return Array.from({ length: 32 }, (_, i) => {
    const p = i === 0 ? 100 : i >= 29 ? 100 + m : 100 + m * i / 29;
    return { t: apertura + i * MIN, o: p, c: p, h: p, l: p, v: 1000 };
  });
}
test("Slancio: applica soltanto a Milano fuori orario, copia integrale e ripristino", () => {
  const { file, casa } = prepara();
  expect(() => metti(file, casa, SLANCIO_SCELTA, new Date("2026-12-14T10:00:00Z"))).toThrow("fuori orario");
  const { lette, copia } = metti(file, casa, SLANCIO_SCELTA, sabato);
  expect(readFileSync(copia, "utf8")).toBe(prima);
  expect(sceltaDi(readFileSync(file, "utf8"))).toEqual(SLANCIO_SCELTA);
  expect(lette.limiti).toMatchObject({ capitale: 3000, posizioniAperte: 7, operazioniGiorno: 7, pesoPosizione: { valore: 427.71, percento: false } });
  expect(lette.regole.map(r => [r.nome, r.testo.uscita])).toEqual([["slancio-30-long","minuti_in_posizione >= 60"],["slancio-30-short","minuti_in_posizione >= 60"]]);
  rimettiPrima(file, casa, sabato);
  expect(readFileSync(file, "utf8")).toBe(prima);
  const nasdaq = prepara(prima.replace("borsa: MILANO", "borsa: NASDAQ"));
  expect(() => metti(nasdaq.file, nasdaq.casa, SLANCIO_SCELTA, sabato)).toThrow("solo per Milano");
});
test("Slancio: solo prezzi conosciuti, segnale alle 09:31, dati insufficienti esclusi", () => {
  const { lette } = profilo();
  const b = barre(1);
  expect(movimentoSlancio(b, 30, lette.orari)).toBeCloseTo(0.01);
  expect(movimentoSlancio(b.slice(1), 29, lette.orari)).toBeNull();
  expect(movimentoSlancio(b.filter((_,i)=> i < 10 || i >= 29), 11, lette.orari)).toBeNull();
  expect(esamina("ALFA", b, lette, new Date(apertura + 30 * MIN), null).ingressi).toHaveLength(0);
  const s = esamina("ALFA", b, lette, new Date(apertura + 31 * MIN), null).ingressi[0]!;
  expect(s.regola).toBe("slancio-30-long");
  expect(s.stop).toBeCloseTo(99.99);
  expect(s.obiettivo).toBeCloseTo(102.01);
  expect(esamina("BETA", barre(-1), lette, new Date(apertura + 31 * MIN), null).ingressi[0]!.verso).toBe("short");
  expect(esamina("ALFA", b, lette, new Date(apertura + 32 * MIN), null).ingressi).toHaveLength(0);
});
test("Slancio: il desk sceglie i sette più mossi, senza registrare né riproporre", async () => {
  const b = banco({ regole: profilo().testo });
  const movimenti = [0.6, -0.8, 1.4, -1.6, 1.8, -2, 0.9, 0.7, 0.2];
  b.fonte.barre = async (titolo, adesso) => barre(movimenti[titoli.indexOf(titolo)]!).filter(x => x.t + MIN <= +adesso);
  b.orologio.imposta(apertura + 30 * MIN);
  await b.giro();
  expect(b.eventi("tecnico","segnale")).toHaveLength(0);
  b.orologio.imposta(apertura + 31 * MIN);
  await b.giro();
  expect(b.eventi("tecnico","segnale").map(e=>e.titolo)).toEqual(["ZETA","EPSILON","DELTA","GAMMA","ETA","BETA","THETA"]);
  expect(await b.movimenti()).toHaveLength(0);
  await b.giro();
  b.orologio.imposta(apertura + 32 * MIN);
  await b.giro();
  expect(b.eventi("tecnico","segnale")).toHaveLength(7);
});
