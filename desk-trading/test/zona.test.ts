// «Fuori dalla zona» su prezzi finti: la regola, i conti e i file salvati. Nessuna rete.
import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { BARRE, coiFondi, conLeva, conto, COSTO_BASE, decidi, finestre, type Giorno, leggi, netti, operazioni, regge, type Seduta, sedute, testo, trimestri } from "../ricerca/zona.ts";
import type { Barra } from "../src/tipi.ts";
import { alle, cartellaNuova } from "./aiuti.ts";

const MIN = 60_000;
/** Una seduta che apre a «apre» e a certe barre salta a un prezzo nuovo e ci resta. */
function giornata(giorno: string, apre: number, salti: [number, number][] = []): Seduta {
  const s: Seduta = { giorno, o: [], h: [], l: [], c: [], v: [] };
  for (let k = 0; k < BARRE; k++) {
    const p = salti.filter(([b]) => b <= k).at(-1)?.[1] ?? apre;
    s.o.push(k ? p : apre);
    s.h.push(p);
    s.l.push(p);
    s.c.push(p);
    s.v.push(100);
  }
  return s;
}
/** 14 sedute che si allontanano sempre dell'1% dall'apertura e chiudono a 101: la zona è l'1%. */
const prima = Array.from({ length: 14 }, (_, i) => giornata(`2026-03-${String(i + 1).padStart(2, "0")}`, 100, [[1, 101]]));
const OGGI = "2026-03-16";
// apre a 101 come la chiusura di ieri: zona da 99,99 a 102,01. Sale alle 10:30, rientra alle 12:00, scende alle 13:40
const movimento: [number, number][] = [[12, 103], [30, 101.5], [50, 98], [70, 97]];
const oggi = giornata(OGGI, 101, movimento);

describe("la regola", () => {
  test("decide solo con prezzo, zona e prezzo medio", () => {
    expect(decidi(0, 103, 102, 100, 101)).toBe(1);
    expect(decidi(0, 103, 102, 100, 104)).toBe(0); // sopra la zona ma sotto il prezzo medio
    expect(decidi(0, 101, 102, 100, 101)).toBe(0);
    expect(decidi(0, 99, 102, 100, 101)).toBe(-1);
    expect(decidi(1, 101.9, 102, 100, 101)).toBe(0);
    expect(decidi(1, 99, 102, 100, 101)).toBe(-1); // si gira
    expect(decidi(-1, 99.5, 102, 100, 99.2)).toBe(0);
  });

  test("entra alla mezz'ora dopo la rottura, esce quando rientra, e non resta niente di notte", () => {
    const fatte = operazioni([...prima, oggi]);
    expect(fatte.slice(0, 14).every((g) => g.operazioni === null)).toBe(true);
    // rottura alle 10:30: la vede alle 11:00 (barra 18). Rientro alle 12:00: lo vede alle 12:30. Discesa 13:40: alle 14:00
    expect(fatte[14]!.operazioni).toEqual([
      { giorno: OGGI, verso: 1, da: 18, a: 36 },
      { giorno: OGGI, verso: -1, da: 54, a: BARRE },
    ]);
    const [g] = conLeva([...prima, oggi]);
    expect(g!.lordi[0]!).toBeCloseTo(3 * (101.5 / 103 - 1), 12);
    expect(g!.lordi[1]!).toBeCloseTo(-3 * (97 / 98 - 1), 12);
  });

  test("niente senno di poi: cambiare il pomeriggio non cambia la mattina", () => {
    const altro = operazioni([...prima, giornata(OGGI, 101, [...movimento.slice(0, 2), [37, 140]])])[14]!.operazioni!;
    expect(altro[0]).toEqual({ giorno: OGGI, verso: 1, da: 18, a: 36 });
    // e i giorni dopo non cambiano quelli prima
    expect(operazioni([...prima, oggi, giornata("2026-03-17", 97, [[1, 150]])])[14]).toEqual(operazioni([...prima, oggi])[14]!);
  });

  test("un salto da frazionamento non si conta", () => {
    expect(operazioni([...prima, giornata(OGGI, 50, [[12, 60]])])[14]!.operazioni).toBeNull();
  });

  test("coi fondi veri: il primo per il long, il secondo per lo short; senza prezzi il giorno si salta", () => {
    const [su, giu] = [giornata(OGGI, 50, [[12, 53], [30, 51]]), giornata(OGGI, 40, [[50, 44], [70, 45]])];
    const [g] = coiFondi([...prima, oggi], [su], [giu]);
    expect(g!.lordi[0]!).toBeCloseTo(51 / 53 - 1, 12);
    expect(g!.lordi[1]!).toBeCloseTo(45 / 44 - 1, 12);
    expect(coiFondi([...prima, oggi], [su], [])).toEqual([]);
  });
});

describe("i conti", () => {
  test("costi per lato, rendimento in 220 sedute e discesa massima", () => {
    expect(netti([{ giorno: OGGI, lordi: [0.01, -0.02] }, { giorno: "2026-03-17", lordi: [] }], 0.001)).toEqual([(1 + 0.01 - 0.002) * (1 - 0.02 - 0.002) - 1, 0]);
    const x = Array.from({ length: 440 }, () => 1.25 ** (1 / 220) - 1);
    expect(conto(x).annuo).toBeCloseTo(0.25, 9);
    expect(conto([0.1, -0.2, 0.05]).calo).toBeCloseTo(-0.2, 12);
    expect(finestre(x)).toMatchObject({ perdita: 0 });
    expect(finestre(x)!.mediana).toBeCloseTo(0.25, 9);
    expect(finestre(x.slice(0, 219))).toBeNull();
  });

  const finti = (r: (anno: number) => number): Giorno[] =>
    [2012, 2018, 2022, 2025].flatMap((anno) => Array.from({ length: 200 }, (_, i) => ({ giorno: `${anno}-${String(6 + Math.floor(i / 28) % 6).padStart(2, "0")}-${String(1 + (i % 28)).padStart(2, "0")}`, lordi: [r(anno) + (i % 2 ? 0.004 : -0.004) + 2 * COSTO_BASE] })));
  test("regge solo se è sopra zero in tutti e quattro i periodi", () => {
    expect(regge(finti(() => 0.001))).toBe(true);
    expect(regge(finti((a) => (a === 2018 ? -0.0001 : 0.002)))).toBe(false);
    const t = testo(finti(() => 0.001), finti(() => 0.001));
    expect(t).toContain("VERDETTO: regge");
    expect(t).toContain("costo 0,10% per lato");
    expect(testo(finti((a) => (a === 2018 ? -0.0001 : 0.002)), [])).toContain("VERDETTO: non regge");
  });
});

describe("i minuti", () => {
  const minuti = (giorno: string, quanti = 390): Barra[] => Array.from({ length: quanti }, (_, m) => ({ t: alle(giorno, "09:30") + m * MIN, o: 100 + m, h: 101 + m, l: 99 + m, c: 100.5 + m, v: 1 }));

  test("cinque minuti diventano una barra; fuori le sedute corte e quelle bucate", () => {
    const fuori: Barra = { t: alle("2026-03-03", "08:00"), o: 1, h: 1, l: 1, c: 1, v: 1 };
    const bucata = minuti("2026-03-04", 300);
    const pochi = minuti("2026-03-05").filter((_, m) => m < 100 || m > 104);
    const ss = sedute([fuori, ...minuti("2026-03-03"), ...bucata, ...pochi, ...minuti("2026-12-24")]);
    expect(ss.map((s) => s.giorno)).toEqual(["2026-03-03", "2026-03-05"]);
    expect([ss[0]!.o[1], ss[0]!.h[1], ss[0]!.l[1], ss[0]!.c[1], ss[0]!.v[1]]).toEqual([105, 110, 104, 109.5, 5]);
    // il buco tiene l'ultimo prezzo e non ha scambi
    expect([ss[1]!.o[20], ss[1]!.c[20], ss[1]!.v[20]]).toEqual([ss[1]!.c[19]!, ss[1]!.c[19]!, 0]);
  });

  test("un trimestre finito si scarica una volta sola, quello in corso sempre", async () => {
    const casa = cartellaNuova();
    const chieste: string[] = [];
    const fonte = {
      storico: async (_: string, da: Date) => {
        chieste.push(da.toISOString().slice(0, 7));
        return minuti(da.toISOString().startsWith("2026-01") ? "2026-02-03" : "2026-04-07");
      },
    };
    const adesso = new Date("2026-05-10T12:00:00Z");
    const una = await leggi(fonte, casa, "QQQ.US", "2026-01-01", () => {}, adesso);
    expect(await leggi(fonte, casa, "QQQ.US", "2026-01-01", () => {}, adesso)).toEqual(una);
    expect(una.map((s) => s.giorno)).toEqual(["2026-02-03", "2026-04-07"]);
    expect(chieste).toEqual(["2026-01", "2026-04", "2026-04"]);
    expect(readdirSync(join(casa, "QQQ.US"))).toEqual(["2026-T1.json.gz"]);
    // appena finito non è ancora «finito»: la fonte chiude le giornate qualche ora dopo
    expect(trimestri("2026-01-01", new Date("2026-04-01T12:00:00Z")).map((t) => t.finito)).toEqual([false, false]);
  });
});
