// Lo studio «+1% al giorno» (ricerca/uno-per-cento.ts): entrate, stop, obiettivo, uscita a tempo, trailing, limiti e
// la divisione dei mesi, su prezzi inventati di cui si sa a mano il risultato giusto.
import { describe, expect, test } from "bun:test";
import { istante } from "../src/orologio.ts";
import type { Barra } from "../src/tipi.ts";
import {
  APERTURA,
  CHIUSURA_FORZATA,
  COSTO_LATO,
  combinazioni,
  conto,
  dimensione,
  FUSO,
  forbice,
  giocaGiorno,
  menoMesi,
  type Regola,
  type Seduta,
  segnali,
  sedute,
  simula,
  valuta,
} from "../ricerca/uno-per-cento.ts";

const MINUTO = 60_000;
const GIRO = 2 * COSTO_LATO;

/** Una seduta dalle 9:30 alle 15:59, un minuto per riga: [apertura, massimo, minimo, chiusura]. I minuti non scritti
 *  restano fermi all'ultima chiusura. */
function seduta(righe: Record<number, [number, number, number, number]>, base = 100, ieri: number | null = 100): Seduta {
  const s: Seduta = { giorno: "2026-11-10", minuto: [], o: [], h: [], l: [], c: [], v: [], ieri };
  let ultimo = base;
  for (let m = APERTURA; m < 16 * 60; m++) {
    const r = righe[m] ?? [ultimo, ultimo, ultimo, ultimo];
    s.minuto.push(m);
    s.o.push(r[0]);
    s.h.push(r[1]);
    s.l.push(r[2]);
    s.c.push(r[3]);
    s.v.push(1000);
    ultimo = r[3];
  }
  return s;
}
const min = (hh: number, mm: number) => hh * 60 + mm;
const idx = (hh: number, mm: number) => min(hh, mm) - APERTURA;

const regola = (r: Partial<Regola> = {}): Regola => ({
  ingresso: "apertura-15",
  volume: false,
  fine: min(14, 30),
  stop: { tipo: "fisso", quota: 0.005 },
  minuti: null,
  trailing: null,
  ...r,
});

describe("Una operazione", () => {
  test("long all'obiettivo: +1% sul prezzo, meno i costi, sulla parte di capitale usata", () => {
    const s = seduta({ [min(10, 0)]: [100, 100.2, 99.9, 100.1], [min(10, 5)]: [100.5, 101.2, 100.4, 101] });
    const op = simula(s, idx(10, 0), 1, 0.005, regola());
    expect(op.come).toBe("obiettivo");
    expect(op.prezzoUscita).toBeCloseTo(101, 10);
    expect(op.dimensione).toBeCloseTo(0.005 / 0.007, 10);
    expect(op.risultato).toBeCloseTo(dimensione(0.005) * (0.01 - GIRO), 10);
    expect(op.raggiunto).toBe(true);
  });

  test("stop e obiettivo nello stesso minuto: conta lo stop, e lo stop costa lo 0,5% del capitale", () => {
    const s = seduta({ [min(10, 0)]: [100, 100, 100, 100], [min(10, 1)]: [100, 101.5, 99.4, 100] });
    const op = simula(s, idx(10, 0), 1, 0.005, regola());
    expect(op.come).toBe("stop");
    expect(op.prezzoUscita).toBeCloseTo(99.5, 10);
    expect(op.risultato).toBeCloseTo(-0.005, 10);
  });

  test("se il prezzo salta oltre lo stop si esce all'apertura, e la perdita supera lo 0,5%", () => {
    const s = seduta({ [min(10, 0)]: [100, 100, 100, 100], [min(10, 1)]: [99, 99.1, 98.8, 99] });
    const op = simula(s, idx(10, 0), 1, 0.005, regola());
    expect(op.come).toBe("stop");
    expect(op.prezzoUscita).toBe(99);
    expect(op.risultato).toBeLessThan(-0.005);
  });

  test("short: lo stop è sopra, l'obiettivo sotto", () => {
    const s = seduta({ [min(10, 0)]: [100, 100, 100, 100], [min(10, 30)]: [99.5, 99.6, 98.9, 99] });
    const op = simula(s, idx(10, 0), -1, 0.003, regola());
    expect(op.come).toBe("obiettivo");
    expect(op.prezzoUscita).toBeCloseTo(99, 10);
    expect(op.dimensione).toBe(1);
    expect(op.risultato).toBeCloseTo(0.01 - GIRO, 10);
  });

  test("uscita a tempo alla chiusura del minuto, e alle 15:45 si chiude comunque", () => {
    const s = seduta({ [min(10, 0)]: [100, 100, 100, 100], [min(10, 59)]: [100.3, 100.3, 100.3, 100.3] });
    const tempo = simula(s, idx(10, 0), 1, 0.005, regola({ minuti: 60 }));
    expect(tempo.come).toBe("tempo");
    expect(s.minuto[tempo.k]).toBe(min(10, 59));
    expect(tempo.prezzoUscita).toBe(100.3);
    const sera = simula(s, idx(10, 0), 1, 0.005, regola({ minuti: null }));
    expect(sera.come).toBe("15:45");
    expect(s.minuto[sera.k]).toBe(CHIUSURA_FORZATA - 1);
  });

  test("Regola 2: raggiunto il +1% si resta dentro e si esce quando il prezzo torna indietro della soglia dal meglio", () => {
    const s = seduta({
      [min(10, 0)]: [100, 100, 100, 100],
      [min(10, 10)]: [100.5, 101.1, 100.5, 101.05],
      [min(10, 20)]: [101.5, 102.5, 101.4, 102.4],
      [min(10, 30)]: [102.3, 102.3, 101.5, 101.6],
    });
    const op = simula(s, idx(10, 0), 1, 0.005, regola({ trailing: 0.005 }));
    expect(op.come).toBe("dopo il +1%");
    expect(s.minuto[op.k]).toBe(min(10, 30));
    expect(op.prezzoUscita).toBeCloseTo(102.5 * 0.995, 10);
    expect(op.raggiunto).toBe(true);
  });

  test("Regola 2: il +1% non si restituisce, e l'uscita a tempo non vale più dopo il +1%", () => {
    const s = seduta({
      [min(10, 0)]: [100, 100, 100, 100],
      [min(10, 10)]: [100.5, 101.2, 100.5, 101.15],
      [min(11, 30)]: [101.1, 101.1, 100.7, 100.8],
    });
    const op = simula(s, idx(10, 0), 1, 0.005, regola({ trailing: 0.0075, minuti: 60 }));
    expect(op.come).toBe("dopo il +1%");
    expect(s.minuto[op.k]).toBe(min(11, 30));
    expect(op.prezzoUscita).toBeCloseTo(101, 10);
  });
});

describe("Una giornata", () => {
  test("raggiunto il +1% la giornata è chiusa: i segnali dopo non si guardano", () => {
    const s = seduta({ [min(10, 1)]: [100, 101.5, 100, 101.2] });
    const g = giocaGiorno(s, [{ i: idx(10, 0), verso: 1 }, { i: idx(11, 0), verso: -1 }], regola());
    expect(g.operazioni).toHaveLength(1);
    expect(g.raggiunto).toBe(true);
  });

  test("due stop pieni fanno −1%: il limite del giorno ferma la terza", () => {
    const s = seduta({
      [min(10, 1)]: [100, 100, 99.4, 99.6],
      [min(10, 30)]: [100, 100, 100, 100],
      [min(10, 31)]: [100, 100, 99.4, 99.6],
      [min(11, 0)]: [100, 100, 100, 100],
    });
    const lista = [idx(10, 0), idx(10, 30), idx(11, 0)].map((i) => ({ i, verso: 1 as const }));
    const g = giocaGiorno(s, lista, regola());
    expect(g.operazioni).toHaveLength(2);
    expect(g.risultato).toBeCloseTo(-0.01, 10);
    expect(g.fermato).toBe(true);
  });

  test("un'operazione che potrebbe portare oltre −1% non si apre", () => {
    const s = seduta({
      [min(10, 0)]: [100, 100, 100, 100],
      [min(10, 59)]: [99.8, 99.8, 99.8, 99.8],
      [min(11, 30)]: [100, 100, 100, 100],
      [min(11, 31)]: [100, 100, 99.4, 99.6],
    });
    const r = regola({ minuti: 60 });
    const lista = [{ i: idx(9, 59), verso: 1 as const }, { i: idx(11, 30), verso: 1 as const }, { i: idx(12, 30), verso: 1 as const }];
    const g = giocaGiorno(s, lista, r);
    // −0,2% a tempo (meno i costi), poi uno stop da −0,5%: siamo a circa −0,84%, e un altro stop porterebbe oltre −1%.
    expect(g.operazioni).toHaveLength(2);
    expect(g.risultato).toBeGreaterThan(-0.01);
    expect(g.fermato).toBe(true);
  });

  test("i segnali nati dopo la finestra non si usano", () => {
    const s = seduta({});
    const g = giocaGiorno(s, [{ i: idx(14, 30), verso: 1 }], regola({ fine: min(14, 30) }));
    expect(g.operazioni).toHaveLength(0);
  });
});

describe("Le entrate", () => {
  test("rottura dei primi 15 minuti: segnale sul minuto che chiude sopra il massimo, uno per attraversamento", () => {
    const s = seduta({
      [min(9, 35)]: [100, 100.6, 99.7, 100.2],
      [min(9, 50)]: [100.3, 100.8, 100.3, 100.7],
      [min(10, 10)]: [100.5, 100.5, 100.4, 100.4],
      [min(10, 20)]: [100.5, 100.9, 100.5, 100.8],
      [min(11, 0)]: [99.8, 99.8, 99.6, 99.6],
    });
    const lista = segnali(s, "apertura-15", false);
    expect(lista.map((x) => [s.minuto[x.i], x.verso])).toEqual([
      [min(9, 50), 1],
      [min(10, 20), 1],
      [min(11, 0), -1],
    ]);
  });

  test("±1,5% da ieri: dalle 10:00, sopra e sotto la chiusura di ieri", () => {
    const s = seduta({ [min(9, 40)]: [101.6, 101.6, 101.6, 101.6], [min(9, 41)]: [100, 100, 100, 100], [min(10, 15)]: [101, 101.7, 101, 101.6], [min(11, 0)]: [98.4, 98.4, 98.4, 98.4] });
    const lista = segnali(s, "ieri-1,5", false);
    expect(lista.map((x) => [s.minuto[x.i], x.verso])).toEqual([
      [min(10, 15), 1],
      [min(11, 0), -1],
    ]);
    expect(segnali({ ...s, ieri: null }, "ieri-1,5", false)).toEqual([]);
  });

  test("col filtro del volume passa solo il minuto con almeno il doppio della media", () => {
    const s = seduta({ [min(9, 50)]: [100.3, 100.8, 100.3, 100.7] });
    expect(segnali(s, "apertura-15", true)).toEqual([]);
    s.v[idx(9, 50)] = 2000;
    expect(segnali(s, "apertura-15", true).map((x) => s.minuto[x.i])).toEqual([min(9, 50)]);
  });
});

describe("Dai prezzi salvati alle sedute, e la divisione dei mesi", () => {
  const minuti = (giorno: string, da: number, a: number, prezzo: (m: number) => number): Barra[] => {
    const fuori: Barra[] = [];
    for (let m = da; m < a; m++) {
      const p = prezzo(m);
      fuori.push({ t: +istante(giorno, m, FUSO), o: p, h: p, l: p, c: p, v: 100 });
    }
    return fuori;
  };

  test("solo la seduta regolare; le mezze giornate escono; «ieri» è l'ultima chiusura della seduta prima", () => {
    const barre = [
      ...minuti("2026-11-25", min(4, 0), min(20, 0), () => 50),
      ...minuti("2026-11-27", min(9, 30), min(13, 0), () => 51),
      ...minuti("2026-11-30", min(9, 30), min(16, 0), (m) => (m < min(10, 0) ? 52 : 53)),
    ];
    const ss = sedute(barre);
    expect(ss.map((s) => s.giorno)).toEqual(["2026-11-25", "2026-11-30"]);
    expect(ss[0]!.minuto[0]).toBe(APERTURA);
    expect(ss[0]!.minuto.at(-1)).toBe(16 * 60 - 1);
    expect(ss[1]!.ieri).toBe(51);
  });

  test("valuta conta giornate, operazioni e +1% solo dentro il periodo chiesto", () => {
    const barre = [
      ...minuti("2026-11-09", min(9, 30), min(16, 0), () => 100),
      ...minuti("2026-11-10", min(9, 30), min(16, 0), (m) => (m < min(9, 50) ? 100 : m < min(10, 30) ? 100.5 : 102)),
    ];
    const c = conto("PROVA", barre);
    const m = valuta([c], regola(), "2026-11-09", "2026-11-10");
    expect(m.giornate).toBe(1);
    expect(m.operazioni).toBe(1);
    expect(m.raggiunte).toBe(1);
    expect(m.perGiorno.get("2026-11-10")?.[1]).toBe(1);
  });

  test("menoMesi tiene il giorno, e il 31 diventa l'ultimo del mese", () => {
    expect(menoMesi("2026-12-08", 1)).toBe("2026-11-08");
    expect(menoMesi("2026-12-08", 3)).toBe("2026-09-08");
    expect(menoMesi("2026-03-31", 1)).toBe("2026-02-28");
    expect(menoMesi("2026-01-15", 2)).toBe("2025-11-15");
  });

  test("le combinazioni sono quelle dichiarate, e la forbice contiene la media", () => {
    expect(combinazioni()).toHaveLength(192);
    const giorni = new Map<string, [number, number]>([
      ["a", [0.01, 1]],
      ["b", [-0.005, 1]],
      ["c", [0.002, 1]],
      ["d", [0.004, 1]],
    ]);
    const [basso, alto] = forbice(giorni);
    expect(basso).toBeLessThanOrEqual(0.00275);
    expect(alto).toBeGreaterThanOrEqual(0.00275);
  });
});
