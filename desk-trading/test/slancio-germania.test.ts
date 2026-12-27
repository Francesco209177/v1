// Slancio sulla Germania, su prezzi finti. Nessuna rete.
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { COSTI, DAX, type Giornata, giornate, leggi, mattine, type Mattine, movimento, netti, operazione, PESO, regge, testo, USCITE } from "../ricerca/slancio-germania.ts";
import type { Scarica } from "../src/eodhd.ts";
import { istante } from "../src/orologio.ts";
import { cartellaNuova } from "./aiuti.ts";

type B = { o: number; h: number; l: number; c: number };
const ferma = (p: number): B => ({ o: p, h: p, l: p, c: p });
/** Una mattina: apre a 100, alle 09:30 è a «meta», poi le barre indicate. */
const mattina = (meta: number, dopo: Record<number, B> = {}): (B | undefined)[] => Array.from({ length: 20 }, (_, k) => dopo[k] ?? ferma(k === 0 ? 100 : meta));

describe("la regola", () => {
  test("il movimento va dall'apertura alle 09:30, e coi buchi non si decide", () => {
    expect(movimento(mattina(101))).toBeCloseTo(0.01, 12);
    const uno = mattina(101);
    uno[2] = undefined;
    expect(movimento(uno)).toBeCloseTo(0.01, 12);
    uno[3] = undefined;
    expect(movimento(uno)).toBeNull();
    const senzaFine = mattina(101);
    senzaFine[5] = undefined;
    expect(movimento(senzaFine)).toBeNull();
  });

  test("stop, obiettivo, un'ora, e lo stop vince se ci sono tutti e due", () => {
    expect(operazione(mattina(101, { 8: { o: 101, h: 103, l: 101, c: 102 } }), 1, 6)!).toBeCloseTo(0.01, 12);
    expect(operazione(mattina(101, { 8: { o: 101, h: 103, l: 99, c: 102 } }), 1, 6)!).toBeCloseTo(-0.01, 12);
    // apre già oltre lo stop: si esce a quel prezzo, non a quello dello stop
    expect(operazione(mattina(100, { 8: ferma(97) }), 1, 6)!).toBeCloseTo(-0.03, 12);
    expect(operazione(mattina(100, { 8: ferma(97) }), -1, 6)!).toBeCloseTo(0.01, 12);
    expect(operazione(mattina(100, { 8: ferma(103) }), -1, 6)!).toBeCloseTo(-0.03, 12);
    // dopo 60 minuti fuori: la barra 18 non conta più entrando alla 6
    expect(operazione(mattina(100, { 17: ferma(100.5), 18: ferma(150) }), 1, 6)!).toBeCloseTo(0.005, 12);
    const vuota = mattina(100);
    vuota[6] = undefined;
    expect(operazione(vuota, 1, 6)).toBeNull();
  });

  test("prende i 7 più mossi, sopra lo 0,5%, e short su chi scende", () => {
    const m = (meta: number, fine: number): Mattine => new Map([["2026-01-05", mattina(meta, { 17: ferma(fine) })]]);
    const titoli = new Map<string, Mattine>([["FERMO", m(100.4, 200)], ["GIU", m(97, 96.5)]]);
    for (let i = 1; i <= 7; i++) titoli.set(`T${i}`, m(100 + i / 2 + 0.1, 100 + i / 2 + 0.1));
    const [g] = giornate(titoli, 6);
    expect(g!.lordi).toHaveLength(7); // T1 (0,6%) resta fuori: ce ne sono sette più mossi
    expect(g!.lordi.filter((x) => x !== 0)).toHaveLength(1);
    expect(Math.max(...g!.lordi)).toBeCloseTo(1 - 96.5 / 97, 12);
    expect(netti([g!], 0.002)[0]!).toBeCloseTo(PESO * (1 - 96.5 / 97 - 7 * 0.002), 12);
    // un giorno con quasi tutti i titoli mancanti non è una seduta
    titoli.get("GIU")!.set("2026-01-06", mattina(90));
    expect(giornate(titoli, 6)).toHaveLength(1);
  });

  test("il verdetto chiede tutti i periodi, coi costi di Milano", () => {
    const finte = (r: (anno: number) => number): Giornata[] => [2021, 2023, 2025].flatMap((a) => Array.from({ length: 200 }, (_, i) => ({ giorno: `${a}-${String(1 + Math.floor(i / 28)).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`, lordi: [r(a) + COSTI[0]! + (i % 2 ? 0.002 : -0.002)] })));
    expect(regge(finte(() => 0.001))).toBe(true);
    expect(regge(finte((a) => (a === 2023 ? -0.0001 : 0.002)))).toBe(false);
    const t = testo(finte(() => 0.001), finte(() => 0), finte(() => 0));
    expect(t).toContain("VERDETTO: regge");
    expect(testo(finte(() => -0.001), finte(() => 0), finte(() => 0))).toContain("non regge");
  });
});

describe("i dati", () => {
  const alle = (g: string, m: number) => +istante(g, 9 * 60 + m, "Europe/Berlin") / 1000;
  const TESTA = "Timestamp,Gmtoffset,Datetime,Open,High,Low,Close,Volume";
  test("legge le ore di Berlino, estate e inverno, e salta le righe vuote", () => {
    const m = mattine(`${TESTA}\n${alle("2026-01-05", 0)},0,"x",1,2,1,2,\n${alle("2026-07-06", 30)},0,"x",3,4,3,4,9\n${alle("2026-07-06", 35)},0,"x",,,,,\n${alle("2026-07-06", 100)},0,"x",3,4,3,4,9`);
    expect(m.get("2026-01-05")![0]).toEqual({ o: 1, h: 2, l: 1, c: 2 });
    expect(m.get("2026-07-06")!.findIndex(Boolean)).toBe(6);
    expect(m.get("2026-07-06")!.filter(Boolean)).toHaveLength(1);
  });

  test("scarica una volta sola, riprova sui guasti e non salva risposte sbagliate", async () => {
    const casa = cartellaNuova();
    let chieste = 0;
    const fonte: Scarica = async () => (++chieste === 1 ? { stato: 500, corpo: "" } : { stato: 200, corpo: `${TESTA}\n${alle("2026-01-05", 0)},0,"x",1,2,1,2,3\n` });
    const adesso = new Date();
    const una = await leggi("SAP", casa, "finta", fonte, adesso, async () => {});
    expect(una.has("2026-01-05")).toBe(true);
    const pezzi = readdirSync(join(casa, "SAP")).length;
    expect(chieste).toBe(pezzi + 1);
    await leggi("SAP", casa, "finta", fonte, adesso, async () => {});
    expect(chieste).toBe(pezzi + 1);
    await expect(leggi("BMW", casa, "finta", async () => ({ stato: 200, corpo: "<html>" }), adesso, async () => {})).rejects.toThrow("Rilancia");
    await expect(leggi("BMW", casa, "finta", async () => ({ stato: 402, corpo: "" }), adesso, async () => {})).rejects.toThrow("domani");
    expect(readdirSync(join(casa, "BMW"))).toEqual([]);
  });

  test("40 titoli, e le uscite non sono tra loro", () => {
    expect(new Set(DAX).size).toBe(40);
    expect(USCITE.some((t) => DAX.includes(t))).toBe(false);
  });
});
