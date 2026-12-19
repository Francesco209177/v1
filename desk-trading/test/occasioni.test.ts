// Le occasioni mancate e gli indizi: i conti fatti su giornate inventate, i perché letti da registri inventati.
import { describe, expect, test } from "bun:test";
import {
  type Caso,
  casiDelDesk,
  casoDaGiornata,
  casoDaMinuti,
  conMercato,
  type DatiDesk,
  dopoLaMezzora,
  giornoProva,
  indiziDi,
  notizieTra,
  occasioniDellaProva,
  type ParteDesk,
  percheMancata,
  primaSoglia,
  rigaIndizio,
  type Seduta,
  sedute,
  testoOccasioni,
  toccate,
  wallStreetDopoMilano,
} from "../ricerca/occasioni.ts";
import { type Giornaliera, leggiGiornaliere, leggiNotizie, type Notizia } from "../src/eodhd.ts";
import { istante } from "../src/orologio.ts";
import type { Evento } from "../src/registro.ts";
import type { Barra } from "../src/tipi.ts";

const NY = { fuso: "America/New_York", apertura: 9 * 60 + 30, chiusura: 15 * 60 + 45, borsa: "NASDAQ" as const };
const MI = { fuso: "Europe/Rome", apertura: 9 * 60, chiusura: 17 * 60 + 15, borsa: "MILANO" as const };

/** Una seduta di New York, dalle 9:30 alle 16, col prezzo minuto per minuto che dice «prezzo(minuti dall'apertura)». */
function giornataNY(giorno: string, prezzo: (k: number) => number): Barra[] {
  const barre: Barra[] = [];
  for (let k = 0; k < 390; k++) {
    const p = prezzo(k);
    barre.push({ t: +istante(giorno, NY.apertura + k, NY.fuso), o: p, h: p, l: p, c: p, v: 100 });
  }
  return barre;
}

const ieriEAltroIeri = (ieri: Giornaliera, altroIeri: Giornaliera) => new Map([ieri, altroIeri].map((g) => [g.giorno, g]));

/** Un caso fatto a mano, per i conti sugli indizi. */
function caso(fatto: Partial<Caso>): Caso {
  return {
    titolo: "ALFA",
    giorno: "2026-12-09",
    conMinuti: true,
    su: false,
    giu: false,
    primo: null,
    quandoSu: null,
    quandoGiu: null,
    massimo: 0,
    minimo: 0,
    ieri: null,
    posizioneIeri: null,
    salto: null,
    mezzora: null,
    dopoMezzora: undefined,
    mercato: null,
    notizie: null,
    ...fatto,
  };
}

describe("Le sedute e i casi coi minuti", () => {
  test("sale dell'1% alle 10:15, poi scende: «+1% prima», e la prima mezz'ora dice da dove si riparte", () => {
    // da 100 sale piano fino a 101,5 alle 10:15 (minuto 45), poi scende fino a 99,5 a fine giornata
    const barre = giornataNY("2026-12-10", (k) => (k <= 45 ? 100 + (1.5 * k) / 45 : 101.5 - (2 * (k - 45)) / 344));
    const [s] = sedute(barre, NY);
    expect(s!.giorno).toBe("2026-12-10");
    const g = ieriEAltroIeri({ giorno: "2026-12-09", o: 97, h: 99.5, l: 96, c: 99 }, { giorno: "2026-12-08", o: 95, h: 96, l: 94, c: 95 });
    const c = casoDaMinuti("ALFA.US", s!, g, NY);
    expect(c.su).toBe(true);
    expect(c.primo).toBe("su");
    expect(c.quandoSu).toBe(+istante("2026-12-10", NY.apertura + 30, NY.fuso)); // 100 + 1,5·30/45 = 101
    expect(c.massimo).toBeCloseTo(0.015, 6);
    expect(c.ieri).toBeCloseTo(99 / 95 - 1, 9);
    expect(c.posizioneIeri).toBeCloseTo(3 / 3.5, 9);
    expect(c.salto).toBeCloseTo(100 / 99 - 1, 9);
    // la prima mezz'ora finisce col minuto 29: 100 + 1,5·29/45
    expect(c.mezzora).toBeCloseTo((1.5 * 29) / 45 / 100, 9);
    // da lì (≈100,97) +1% sarebbe ≈101,98: non ci arriva; −1% ≈99,96: ci arriva nel pomeriggio
    expect(c.dopoMezzora).toBe("giu");
  });

  test("le soglie si guardano solo fino alla chiusura del desk (15:45): quello che succede dopo non conta", () => {
    const barre = giornataNY("2026-12-10", (k) => (k < 380 ? 100 : 98)); // il crollo arriva alle 15:50
    const [s] = sedute(barre, NY);
    const c = casoDaMinuti("ALFA.US", s!, new Map(), NY);
    expect(c.giu).toBe(false);
    expect(c.primo).toBeNull();
    // senza ieri nei dati, gli indizi di ieri non ci sono: non si inventano
    expect(c.ieri).toBeNull();
    expect(c.salto).toBeNull();
  });

  test("una seduta che comincia tardi o finisce presto non vale come giornata coi minuti", () => {
    const tardi = giornataNY("2026-12-10", () => 100).slice(20);
    const presto = giornataNY("2026-12-11", () => 100).slice(0, 200);
    expect(sedute([...tardi, ...presto], NY)).toEqual([]);
  });

  test("coi soli prezzi di fine giornata: tocca o non tocca, ma quale prima non si sa", () => {
    const g = new Map<string, Giornaliera>([["2026-12-09", { giorno: "2026-12-09", o: 10, h: 10.2, l: 9.8, c: 10 }]]);
    const c = casoDaGiornata("ENI.MI", { giorno: "2026-12-10", o: 10, h: 10.15, l: 9.85, c: 10 }, g, "MILANO");
    expect([c.su, c.giu, c.primo, c.mezzora]).toEqual([true, true, undefined, null]);
    expect(c.salto).toBeCloseTo(0, 9);
    expect(c.ieri).toBeNull(); // l'altro ieri non c'è
    expect(primaSoglia(c)).toBeNull();
    expect(toccate(c)).toEqual({ su: true, giu: true });
  });
});

describe("Notizie e mercato", () => {
  const nel = (giorno: string, ora: number) => +istante(giorno, ora, NY.fuso);
  test("contano solo le notizie della notte che parlano di quel titolo e di pochi altri; il tono negativo è a parte", () => {
    const notizie: Notizia[] = [
      { t: nel("2026-12-09", 17 * 60), simboli: ["ALFA.US", "ALFA.F"], polarita: -0.4 },
      { t: nel("2026-12-10", 7 * 60), simboli: ["ALFA.US", "BETA.US", "GAMMA.US"], polarita: 0.9 },
      { t: nel("2026-12-10", 8 * 60), simboli: ["ALFA.US", "BETA.US", "GAMMA.US", "DELTA.US"], polarita: -0.9 }, // di settore: no
      { t: nel("2026-12-10", 11 * 60), simboli: ["ALFA.US"], polarita: -0.9 }, // dopo l'apertura: no
      { t: nel("2026-12-09", 15 * 60), simboli: ["ALFA.US"], polarita: -0.9 }, // prima della chiusura di ieri: no
    ];
    expect(notizieTra(notizie, "ALFA.US", nel("2026-12-09", 16 * 60), nel("2026-12-10", NY.apertura))).toEqual({ n: 2, negative: 1 });
    expect(notizieTra(notizie, "BETA.US", nel("2026-12-09", 16 * 60), nel("2026-12-10", NY.apertura))).toEqual({ n: 1, negative: 0 });
  });

  test("Wall Street dopo Milano: la media dei titoli americani dalle 17:30 di Roma alla loro chiusura; con meno di 10 titoli niente", () => {
    // 10 dicembre: le 17:30 di Roma sono le 11:30 di New York, cioè il minuto 120 dalle 9:30
    const titoli = new Map<string, Seduta[]>();
    for (let i = 0; i < 10; i++) titoli.set(`T${i}.US`, sedute(giornataNY("2026-12-10", (k) => (k < 120 ? 100 : 100 + i * 0.1)), NY));
    const ws = wallStreetDopoMilano(titoli);
    expect(ws.get("2026-12-10")).toBeCloseTo(0.0045, 9); // da 100 a 100 + 0,1·i, in media +0,45%
    titoli.delete("T9.US");
    expect(wallStreetDopoMilano(titoli).has("2026-12-10")).toBe(false);
  });

  test("il mercato di Milano è Wall Street della sera prima; quello del Nasdaq il salto medio di quel giorno", () => {
    const milano = [caso({ titolo: "ENI.MI", giorno: "2026-12-11" })];
    conMercato(milano, "MILANO", new Map([["2026-12-10", 0.007]]));
    expect(milano[0]!.mercato).toBe(0.007);
    const nasdaq = Array.from({ length: 10 }, (_, i) => caso({ titolo: `T${i}.US`, giorno: "2026-12-11", salto: i % 2 ? 0.01 : 0 }));
    conMercato(nasdaq, "NASDAQ", null);
    expect(nasdaq[0]!.mercato).toBeCloseTo(0.005, 9);
  });
});

describe("Tutti i casi di un desk", () => {
  test("coi minuti dove ci sono, altrimenti coi prezzi ufficiali; per «ieri» valgono quelli ufficiali", () => {
    const minuti = new Map([["ENI.MI", [{ giorno: "2026-12-10", t: [+istante("2026-12-10", 540, MI.fuso)], m: [540], o: [10], h: [10.2], l: [10], c: [10.1] } as Seduta]]]);
    const ufficiali = new Map([
      [
        "ENI.MI",
        [
          { giorno: "2026-12-08", o: 9.5, h: 9.6, l: 9.4, c: 9.5 },
          { giorno: "2026-12-09", o: 9.8, h: 10, l: 9.7, c: 9.9 },
          { giorno: "2026-12-10", o: 10.05, h: 10.3, l: 9.9, c: 10.2 },
          { giorno: "2026-12-11", o: 10.2, h: 10.25, l: 10.0, c: 10.1 },
        ],
      ],
    ]);
    const d: DatiDesk = { id: "milano", nome: "Milano", orari: MI, titoli: ["ENI.MI"], minuti, ufficiali, notizie: new Map(), da: "2026-12-09", a: "2026-12-11" };
    const casi = casiDelDesk(d);
    expect(casi.map((c) => [c.giorno, c.conMinuti])).toEqual([
      ["2026-12-09", false],
      ["2026-12-10", true],
      ["2026-12-11", false],
    ]);
    const dieci = casi[1]!;
    expect(dieci.salto).toBeCloseTo(10 / 9.9 - 1, 9); // apertura dei minuti, chiusura ufficiale di ieri
    expect(dieci.ieri).toBeCloseTo(9.9 / 9.5 - 1, 9);
    expect(casi[2]!.su).toBe(false);
    expect(casi[2]!.giu).toBe(true); // 10,0 è sotto 10,2 di più dell'1%
    expect(casi.every((c) => c.notizie === null)).toBe(true); // nessuna notizia dalla fonte: l'indizio non c'è
  });
});

describe("Perché la prova non l'ha presa", () => {
  const ts = (ora: number) => istante("2026-12-10", ora, NY.fuso).toISOString();
  const ev = (ora: number, ruolo: Evento["ruolo"], tipo: string, titolo: string | null, dati: Record<string, unknown> = {}): Evento => ({ ts: ts(ora), ruolo, tipo, titolo, testo: "", dati });
  const eventi: Evento[] = [
    ev(570, "sistema", "apertura", null),
    ev(600, "tecnico", "segnale", "AAA.US", { idGiro: "g1" }),
    ev(600, "esecutore", "registrata", "AAA.US", { idGiro: "g1" }),
    ev(610, "tecnico", "segnale", "BBB.US", { idGiro: "g2", verso: "short" }),
    ev(610, "controllore", "rifiuto", "BBB.US", { idGiro: "g2", codice: "posizioni" }),
    ev(615, "tecnico", "segnale", "CCC.US", { idGiro: "g3" }),
    ev(615, "gestore", "parere", "CCC.US", { idGiro: "g3", decisione: "scarta" }),
    ev(620, "tecnico", "segnale", "DDD.US", { idGiro: "g4" }),
    ev(620, "controllore", "rifiuto", "DDD.US", { idGiro: "g4", codice: "operazioni" }),
    ev(630, "tecnico", "prezzo_fermo", "EEE.US"),
    ev(630, "tecnico", "prezzo_fermo", "GGG.US"),
    ev(633, "tecnico", "prezzo_ripartito", "GGG.US"),
  ];
  const g = giornoProva(eventi, +istante("2026-12-10", 570, NY.fuso));
  const quando = (ora: number) => +istante("2026-12-10", ora, NY.fuso);

  test("ogni occasione ha il suo perché, nell'ordine fissato", () => {
    expect(percheMancata(caso({ titolo: "AAA.US", su: true, quandoSu: quando(640) }), "long", g)).toBe("presa");
    expect(percheMancata(caso({ titolo: "BBB.US", giu: true, quandoGiu: quando(640) }), "short", g)).toBe("posizioni");
    // un segnale long non vale per un'occasione short
    expect(percheMancata(caso({ titolo: "AAA.US", giu: true, quandoGiu: quando(640) }), "short", g)).toBe("nessuno");
    expect(percheMancata(caso({ titolo: "CCC.US", su: true, quandoSu: quando(640) }), "long", g)).toBe("gestore");
    expect(percheMancata(caso({ titolo: "DDD.US", su: true, quandoSu: quando(640) }), "long", g)).toBe("limiti");
    expect(percheMancata(caso({ titolo: "EEE.US", su: true, quandoSu: quando(640) }), "long", g)).toBe("fermo");
    // fermo poco dopo la soglia: il desk quel minuto non l'ha potuto vedere; molto dopo, non c'entra
    expect(percheMancata(caso({ titolo: "EEE.US", su: true, quandoSu: quando(626) }), "long", g)).toBe("fermo");
    expect(percheMancata(caso({ titolo: "EEE.US", su: true, quandoSu: quando(620) }), "long", g)).toBe("nessuno");
    // fermo e poi ripartito prima della soglia: alla soglia il prezzo c'era
    expect(percheMancata(caso({ titolo: "GGG.US", su: true, quandoSu: quando(631) }), "long", g)).toBe("fermo");
    expect(percheMancata(caso({ titolo: "GGG.US", su: true, quandoSu: quando(640) }), "long", g)).toBe("nessuno");
    expect(percheMancata(caso({ titolo: "FFF.US", su: true, quandoSu: quando(640) }), "long", g)).toBe("nessuno");
  });

  test("spenta se quel giorno non è partita o è partita tardi; nei primi minuti se è partita in tempo", () => {
    const inizio = +istante("2026-12-10", 570, NY.fuso);
    const tardi = giornoProva([ev(700, "sistema", "apertura", null)], inizio);
    expect(percheMancata(caso({ titolo: "FFF.US", su: true, quandoSu: quando(640) }), "long", tardi)).toBe("spenta");
    expect(percheMancata(caso({ titolo: "FFF.US", su: true, quandoSu: quando(640) }), "long", giornoProva([], inizio))).toBe("spenta");
    // accesa da sempre: guarda i prezzi dalle 9:31, quando arriva il primo minuto. La soglia toccata alle 9:30 è «nei primi minuti».
    const inTempo = giornoProva([ev(571, "sistema", "apertura", null)], inizio);
    expect(percheMancata(caso({ titolo: "FFF.US", su: true, quandoSu: quando(570) }), "long", inTempo)).toBe("primi");
    expect(percheMancata(caso({ titolo: "FFF.US", su: true, quandoSu: quando(575) }), "long", inTempo)).toBe("nessuno");
  });

  test("le occasioni contano tutte e due le direzioni, solo nei giorni della prova e solo coi minuti", () => {
    const casi = [
      caso({ titolo: "AAA.US", giorno: "2026-12-10", su: true, giu: true, quandoSu: quando(640), quandoGiu: quando(700), massimo: 0.012, minimo: -0.02 }),
      caso({ titolo: "AAA.US", giorno: "2026-12-11", su: true, quandoSu: quando(640) }),
      caso({ titolo: "ZZZ.US", giorno: "2026-12-10", su: true, conMinuti: false }),
    ];
    const occ = occasioniDellaProva(casi, new Map([["2026-12-10", g]]));
    expect(occ.map((o) => [o.verso, o.perche, o.quanto])).toEqual([
      ["long", "presa", 0.012],
      ["short", "nessuno", 0.02],
    ]);
  });
});

describe("Gli indizi", () => {
  /** 40 giorni, 10 titoli al giorno: col salto ≥ +1% la soglia +1% arriva prima 8 volte su 10, senza 3 su 10. */
  function storia(): Caso[] {
    const casi: Caso[] = [];
    for (let d = 0; d < 40; d++) {
      const giorno = `2026-${String(9 + Math.floor(d / 28)).padStart(2, "0")}-${String((d % 28) + 1).padStart(2, "0")}`;
      for (let i = 0; i < 10; i++) {
        const salto = i < 2 ? 0.015 : 0;
        const su = i < 2 ? d % 5 !== 0 : i < 5;
        casi.push(caso({ titolo: `T${i}`, giorno, salto, primo: su ? "su" : null, su }));
      }
    }
    return casi;
  }

  test("la quota con l'indizio, quella di sempre, e se si ripete nelle due metà del periodo", () => {
    const [, , , , saltoSu] = indiziDi("NASDAQ");
    const r = rigaIndizio(saltoSu!, storia(), primaSoglia)!;
    expect(r.casi).toBe(80);
    expect(r.su).toBeCloseTo(0.8, 9);
    // di solito: (2·0,8 + 3) / 10 = 0,46
    expect(r.solitoSu).toBeCloseTo(0.46, 9);
    expect(r.ripeteSu).toBe(true);
    expect(r.giu).toBe(0);
    expect(r.ripeteGiu).toBe(false); // −1% non arriva mai prima, né con né senza: nessuna differenza
    expect(r.dallaMezzora).toBe(false);
  });

  test("non «si ripete» se nell'altra metà del periodo va al contrario, o se lì l'indizio non c'è", () => {
    // 40 giorni: la metà è il 21/9. Da lì in poi +1% arriva prima per T2…T6: i due titoli col salto mai.
    const alContrario = storia().map((c) => (c.giorno >= "2026-09-21" ? { ...c, primo: c.titolo >= "T2" && c.titolo <= "T6" ? ("su" as const) : null } : c));
    const [, , , , saltoSu] = indiziDi("NASDAQ");
    expect(rigaIndizio(saltoSu!, alContrario, primaSoglia)!.ripeteSu).toBe(false);
    const soloPrima = storia().map((c) => (c.giorno >= "2026-09-21" ? { ...c, salto: 0 } : c));
    expect(rigaIndizio(saltoSu!, soloPrima, primaSoglia)!.ripeteSu).toBe(false);
  });

  test("la prima mezz'ora guarda l'esito da lì in poi; un indizio senza casi non fa riga", () => {
    const ind = indiziDi("NASDAQ").find((i) => i.nome.startsWith("prima mezz'ora su"))!;
    expect(ind.esito).toBe(dopoLaMezzora);
    const casi = [caso({ mezzora: 0.006, dopoMezzora: "su" }), caso({ mezzora: 0, dopoMezzora: null }), caso({ mezzora: 0.007, dopoMezzora: undefined })];
    const r = rigaIndizio(ind, casi, primaSoglia)!;
    expect([r.casi, r.su, r.solitoSu, r.dallaMezzora]).toEqual([1, 1, 0.5, true]);
    const notizie = indiziDi("NASDAQ").find((i) => i.nome.startsWith("almeno una notizia specifica"))!;
    expect(rigaIndizio(notizie, casi, primaSoglia)).toBeNull();
  });
});

describe("Il testo", () => {
  test("solo fatti, in percentuale: nessun prezzo; i perché in ordine; Milano dice che le notizie non ci sono", () => {
    const quando = +istante("2026-12-10", 11 * 60, MI.fuso);
    const casi = Array.from({ length: 40 }, (_, i) =>
      caso({ titolo: "ENI.MI", giorno: `2026-11-${String((i % 28) + 1).padStart(2, "0")}`, su: i % 2 === 0, giu: i % 3 === 0, salto: i % 4 ? 0 : 0.012, ieri: 0.001, posizioneIeri: 0.5, mercato: 0 }),
    );
    const mancata = caso({ titolo: "ENI.MI", giorno: "2026-12-10", giu: true, quandoGiu: quando, minimo: -0.024, ieri: -0.008, salto: -0.003, mezzora: -0.006, mercato: 0.002 });
    const parte: ParteDesk = {
      nome: "Milano",
      borsa: "MILANO",
      fuso: MI.fuso,
      casi: [...casi, mancata],
      giorniProva: ["2026-12-10"],
      occasioni: [{ caso: mancata, verso: "short", perche: "nessuno", quanto: 0.024 }],
      esito: toccate,
      note: ["i minuti di Milano vengono da Cboe Europe."],
      apertura: MI.apertura,
    };
    const testo = testoOccasioni([parte], "2026-12-15");
    expect(testo).toContain("OCCASIONI MANCATE E INDIZI — fino al 15/12");
    expect(testo).toContain("Occasioni: 1 (0 long, 1 short). Prese dalla prova: 0.");
    expect(testo).toContain("1  la strategia non ha dato nessun segnale su quel titolo in quella direzione");
    expect(testo).toContain("Quando è arrivata la soglia, tra le mancate: 0 nella prima mezz'ora, 1 dopo.");
    expect(testo).toContain("10/12 ENI.MI");
    expect(testo).toContain("−2,4% (soglia alle 11:00)");
    expect(testo).toContain("ieri −0,8% · salto −0,3% · mezz'ora −0,6% · Wall Street ieri sera +0,2% · notizie n.d. → nessun segnale");
    expect(testo).toContain("• salto all'apertura di almeno +1%");
    expect(testo).toContain("• notizie: la fonte non le dà per i titoli di Milano");
    expect(testo).toContain("Nota: i minuti di Milano vengono da Cboe Europe.");
    expect(testo).toContain("Le regole e la strategia non sono state toccate.");
    // niente consigli
    expect(testo).not.toMatch(/consiglio|conviene|dovresti|proposta di regola/i);
  });
});

describe("Dalla fonte", () => {
  test("le giornate: tiene solo le righe coi quattro prezzi che stanno insieme, in ordine di giorno", () => {
    const corpo = JSON.stringify([
      { date: "2026-12-10", open: 10, high: 10.5, low: 9.8, close: 10.2, volume: 5 },
      { date: "2026-12-09", open: 9.9, high: 10.1, low: 9.7, close: 10, volume: 5 },
      { date: "2026-12-11", open: 10, high: 9.9, low: 9.8, close: 10.2 }, // massimo sotto la chiusura: no
      { date: "2026-12-12", open: null, high: 1, low: 1, close: 1 },
    ]);
    expect(leggiGiornaliere(corpo, "ENI.MI").map((g) => g.giorno)).toEqual(["2026-12-09", "2026-12-10"]);
  });

  test("le notizie: l'ora, i titoli collegati e il tono; del testo non resta niente", () => {
    const corpo = JSON.stringify([
      { date: "2026-12-15T13:02:53+00:00", title: "x", content: "lungo", symbols: ["ADSK.US", "WDAY.US"], sentiment: { polarity: 0.977 } },
      { date: "non è una data", symbols: [] },
      { date: "2026-12-14T17:20:00+00:00", symbols: ["ADSK.US"] },
    ]);
    expect(leggiNotizie(corpo, "ADSK.US")).toEqual([
      { t: Date.parse("2026-12-15T13:02:53Z"), simboli: ["ADSK.US", "WDAY.US"], polarita: 0.977 },
      { t: Date.parse("2026-12-14T17:20:00Z"), simboli: ["ADSK.US"], polarita: null },
    ]);
  });
});
