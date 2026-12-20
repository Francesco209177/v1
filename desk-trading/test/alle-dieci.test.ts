// «Alle dieci» (ricerca/alle-dieci.ts): la scelta delle 10:00, l'entrata, l'uscita a tempo, la protezione, la direzione
// dai portafogli virtuali e il Profilo B, su prezzi inventati di cui si sa a mano il risultato giusto.
import { describe, expect, test } from "bun:test";
import { istante } from "../src/orologio.ts";
import type { Barra } from "../src/tipi.ts";
import {
  APERTURA,
  backtest,
  type BarraValida,
  classifica,
  COSTO_LATO,
  direzioneDa,
  FINE_SEDUTA,
  FUSO,
  type Giornata,
  giornateDa,
  giocaSeduta,
  moltiplicatoreB,
  PESO,
  PROFILO_A,
  RIFERIMENTO,
  racconto,
  statistiche,
} from "../ricerca/alle-dieci.ts";

const MINUTO = 60_000;
const m = (h: number, mi: number) => h * 60 + mi;

type Titolo = { prezzo: (minuto: number) => number; manca?: number[]; barre?: Record<number, [number, number, number, number]> };

/** Una seduta 9:30–15:59: ogni minuto apre alla chiusura del minuto prima, salvo le barre scritte a mano. */
function giornata(giorno: string, titoli: Record<string, Titolo>): Giornata {
  const g: Giornata = { giorno, titoli: new Map() };
  for (const [nome, t] of Object.entries(titoli)) {
    const barre = new Map<number, BarraValida>();
    for (let k = APERTURA; k < FINE_SEDUTA; k++) {
      if (t.manca?.includes(k)) continue;
      const scritta = t.barre?.[k];
      if (scritta) barre.set(k, { o: scritta[0], h: scritta[1], l: scritta[2], c: scritta[3] });
      else {
        const c = t.prezzo(k);
        const o = k === APERTURA ? c : t.prezzo(k - 1);
        barre.set(k, { o, h: Math.max(o, c), l: Math.min(o, c), c });
      }
    }
    g.titoli.set(nome, barre);
  }
  return g;
}

/** Il valore netto atteso di una posizione del 20%, entrata a e, uscita a u. */
const atteso = (verso: 1 | -1, e: number, u: number) => PESO * verso * (u / e - 1) - COSTO_LATO * PESO - COSTO_LATO * PESO * (u / e);

/** Un titolo che sale di x tra la chiusura delle 9:56 e quella delle 9:59, poi resta fermo. */
const sale = (x: number): Titolo => ({ prezzo: (k) => (k < m(9, 57) ? 100 : 100 * (1 + x)) });

describe("Alle dieci: la scelta delle 10:00", () => {
  test("le prime 5 salite dalla 9:56 alla 9:59 sopra +0,40%, a parità in ordine alfabetico; con le quattro barre valide", () => {
    const g = giornata("2026-11-10", {
      CCC: sale(0.01),
      BBB: sale(0.005),
      AAA: sale(0.005),
      DDD: sale(0.003),
      EEE: { ...sale(0.006), manca: [m(9, 57)] },
      FFF: sale(0.0045),
      GGG: sale(0.0041),
      HHH: sale(0.0042),
      III: sale(-0.01),
    });
    expect(classifica(g, 0.004).map((s) => s.titolo)).toEqual(["CCC", "AAA", "BBB", "FFF", "HHH"]);
    expect(classifica(g, 0.004)[0]!.salita).toBeCloseTo(0.01, 12);
    // i portafogli virtuali: basta una salita sopra zero (DDD entra in classifica, III no)
    expect(classifica(g, "positiva").map((s) => s.titolo)).toEqual(["CCC", "AAA", "BBB", "FFF", "HHH"]);
    const pochi = giornata("2026-11-10", { DDD: sale(0.003), III: sale(-0.01), ZZZ: sale(0) });
    expect(classifica(pochi, "positiva").map((s) => s.titolo)).toEqual(["DDD"]);
    expect(classifica(pochi, 0.004)).toEqual([]);
  });
});

describe("Alle dieci: una seduta", () => {
  const piatto = (barre: Record<number, [number, number, number, number]> = {}, manca: number[] = []): Titolo => ({ prezzo: () => 100, barre, manca });

  test("si entra all'apertura delle 10:00 e si esce all'apertura delle 12:00, costi dello 0,10% per lato; long e short", () => {
    const g = giornata("2026-11-10", { AAA: piatto({ [m(12, 0)]: [101, 101, 101, 101] }) });
    const long = giocaSeduta(g, ["AAA"], 1, null);
    expect(long.netto).toBeCloseTo(atteso(1, 100, 101), 12);
    expect(long.netto).toBeCloseTo(0.001598, 12);
    expect(long).toMatchObject({ motivo: "tempo", entrati: ["AAA"], saltati: [], vecchi: 0, stimati: [] });
    const short = giocaSeduta(g, ["AAA"], -1, null);
    expect(short.netto).toBeCloseTo(-0.002402, 12);
    // col Profilo A: il risultato non arriva mai a +0,20%, quindi esce a tempo come il controllo
    expect(giocaSeduta(g, ["AAA"], 1, PROFILO_A).netto).toBeCloseTo(long.netto, 12);
  });

  test("senza barra alle 10:00 si entra alle 10:01; senza nemmeno quella il titolo si salta, senza sostituti", () => {
    const g = giornata("2026-11-10", {
      AAA: piatto({ [m(10, 1)]: [99, 99, 99, 99], [m(12, 0)]: [99, 99, 99, 99] }, [m(10, 0)]),
      BBB: piatto({}, [m(10, 0), m(10, 1)]),
    });
    const e = giocaSeduta(g, ["AAA", "BBB"], 1, null);
    expect(e.entrati).toEqual(["AAA"]);
    expect(e.saltati).toEqual(["BBB"]);
    expect(e.netto).toBeCloseTo(atteso(1, 99, 99), 12);
    expect(giocaSeduta(giornata("2026-11-10", { BBB: piatto({}, [m(10, 0), m(10, 1)]) }), ["BBB"], 1, null)).toMatchObject({ motivo: "nessuna", netto: 0, entrati: [] });
  });

  test("Profilo A: accesa a +0,20%, torna indietro di 0,10 punti dal massimo: tutto chiuso all'apertura dopo", () => {
    const g = giornata("2026-11-10", {
      AAA: piatto({
        [m(10, 10)]: [100, 101.5, 100, 101.5],
        [m(10, 11)]: [101.5, 101.5, 100.9, 100.9],
        [m(10, 12)]: [100.8, 100.8, 100.8, 100.8],
      }),
    });
    const a = giocaSeduta(g, ["AAA"], 1, PROFILO_A);
    expect(a.motivo).toBe("protezione");
    expect(a.scattata).toBe(m(10, 11));
    expect(a.netto).toBeCloseTo(atteso(1, 100, 100.8), 12);
    expect(a.massimo).toBeCloseTo(atteso(1, 100, 101.5), 12);
    expect(a.drawdown).toBeGreaterThan(0.001);
    // il controllo resta dentro fino alle 12:00: lì il prezzo è tornato a 100
    const c = giocaSeduta(g, ["AAA"], 1, null);
    expect(c.motivo).toBe("tempo");
    expect(c.netto).toBeCloseTo(atteso(1, 100, 100), 12);
    // con un ritorno più largo di tutto il calo (dal +0,26% al −0,04%) la protezione non scatta
    expect(giocaSeduta(g, ["AAA"], 1, { attiva: 0.002, ritorno: 0.005 }).motivo).toBe("tempo");
    // e se non si accende mai, non scatta
    expect(giocaSeduta(g, ["AAA"], 1, { attiva: 0.003, ritorno: 0.0001 }).motivo).toBe("tempo");
  });

  test("un minuto che manca usa l'ultima barra e si segna; senza un'apertura valida fino alla fine, il valore è una stima", () => {
    const fino = Array.from({ length: FINE_SEDUTA - m(12, 0) }, (_, i) => m(12, 0) + i);
    const g = giornata("2026-11-10", { AAA: piatto({}, [m(10, 30), m(10, 31)]), BBB: piatto({}, fino) });
    const e = giocaSeduta(g, ["AAA", "BBB"], 1, null);
    expect(e.vecchi).toBe(2 + fino.length);
    expect(e.stimati).toEqual(["BBB"]);
    expect(e.motivo).toBe("tempo");
    expect(e.netto).toBeCloseTo(2 * atteso(1, 100, 100), 12);
  });
});

describe("Alle dieci: la direzione, il Profilo B e il backtest", () => {
  test("la direzione: il migliore dei due portafogli virtuali composti, se positivo; se no FERMO", () => {
    const cinque = (long: number, short: number) => Array.from({ length: 5 }, () => ({ long, short }));
    expect(direzioneDa(cinque(0.01, 0.01).slice(0, 4)).direzione).toBe("FERMO");
    expect(direzioneDa(cinque(0.001, -0.001))).toMatchObject({ direzione: "LONG" });
    expect(direzioneDa(cinque(-0.003, 0.001))).toMatchObject({ direzione: "SHORT" });
    expect(direzioneDa(cinque(-0.001, -0.002))).toMatchObject({ direzione: "FERMO", perche: "nessuno dei due positivo" });
    expect(direzioneDa(cinque(0.002, 0.002))).toMatchObject({ direzione: "FERMO", perche: "long e short pari" });
    // si compongono solo le ultime 5
    const d = direzioneDa([{ long: 0.5, short: -0.5 }, ...cinque(-0.001, 0.001)]);
    expect(d.direzione).toBe("SHORT");
    expect(d.short).toBeCloseTo(Math.pow(1.001, 5) - 1, 12);
  });

  test("il moltiplicatore del Profilo B guarda solo la seduta prima", () => {
    expect(moltiplicatoreB(0.002)).toBe(1.1);
    expect(moltiplicatoreB(-0.001)).toBe(0.9);
    expect(moltiplicatoreB(0)).toBe(1);
    expect(moltiplicatoreB(null)).toBe(1);
    expect(RIFERIMENTO * 100).toBeCloseTo(0.10148, 5);
  });

  test("sette sedute: cinque di storia, poi LONG; B cambia i valori dopo una seduta positiva; i conti composti", () => {
    // ogni giorno AAA sale dello 0,5% prima delle 10 e poi dell'1% fino alle 12: il long virtuale guadagna
    const sedute = ["2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-09", "2026-11-10"].map((d) =>
      giornata(d, { AAA: { prezzo: (k) => (k < m(9, 57) ? 100 : k < m(10, 30) ? 100.5 : 101.5) }, BBB: { prezzo: () => 50 } }),
    );
    const giorni = backtest(sedute, 10_000);
    expect(giorni.slice(0, 5).every((g) => g.riscaldamento && g.direzione === "FERMO")).toBe(true);
    const sesto = giorni[5]!;
    expect(sesto).toMatchObject({ riscaldamento: false, direzione: "LONG" });
    expect(sesto.scelti.map((s) => s.titolo)).toEqual(["AAA"]);
    expect(sesto.profili.B.protezione).toEqual({ attiva: 0.003, ritorno: 0.0005 });
    expect(sesto.profili.C.netto).toBeCloseTo(atteso(1, 100.5, 101.5), 12);
    expect(sesto.profili.A.capitale).toBe(10_000);
    const settimo = giorni[6]!;
    expect(settimo.profili.B.protezione!.attiva).toBeCloseTo(0.0033, 12);
    expect(settimo.profili.B.protezione!.ritorno).toBeCloseTo(0.00055, 12);
    expect(settimo.profili.C.capitale).toBeCloseTo(10_000 * (1 + sesto.profili.C.netto), 6);
    const s = statistiche(giorni, "C");
    expect(s).toMatchObject({ sedute: 2, conOperazioni: 2, operazioni: 2, anticipate: 0, positive: 2 });
    expect(s.composto).toBeCloseTo(Math.pow(1 + sesto.profili.C.netto, 2) - 1, 12);
    // il testo: percentuali, simboli e capitale; nessun prezzo
    const testo = racconto(giorni, 10_000, []).join("\n");
    expect(testo).toContain("LONG");
    expect(testo).toContain("comprati AAA");
    expect(testo).not.toMatch(/\b(100|101|50)[,.]\d/);
  });

  test("dalle barre salvate: solo le sedute complete, senza le barre sospette", () => {
    const barre = (giorno: string, da: number, a: number, prezzo: (k: number) => number): Barra[] =>
      Array.from({ length: a - da }, (_, i) => {
        const k = da + i;
        const c = prezzo(k);
        return { t: +istante(giorno, k, FUSO), o: c, h: c, l: c, c, v: 1000 };
      });
    const intera = barre("2026-11-10", APERTURA, FINE_SEDUTA, (k) => (k === m(9, 57) ? 130 : k < m(9, 57) ? 100 : 100.5));
    const mezza = barre("2026-11-27", APERTURA, m(13, 0), () => 100);
    // un giorno salvato dal desk acceso: finisce alle 15:44, ed è completo lo stesso
    const desk = barre("2026-12-11", APERTURA, m(15, 45), () => 100);
    const { giornate, incomplete } = giornateDa(new Map([["AAA", [...intera, ...mezza, ...desk]]]));
    expect(giornate.map((g) => g.giorno)).toEqual(["2026-11-10", "2026-12-11"]);
    expect(incomplete).toEqual([{ giorno: "2026-11-27", titoli: 1, completi: 0, dalle: APERTURA, alle: m(13, 0) }]);
    // la barra delle 9:57 a 130 è sospetta: senza le quattro barre il titolo non si sceglie
    expect(giornate[0]!.titoli.get("AAA")!.has(m(9, 57))).toBe(false);
    expect(classifica(giornate[0]!, 0.004)).toEqual([]);
    expect(MINUTO).toBe(60_000);
  });
});
