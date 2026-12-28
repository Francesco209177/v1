// La schermata «Azioni»: dove è entrato il desk, quando ha deciso, come è uscito, e le mosse grandi che non ha preso,
// ognuna col suo perché. Solo letture dal registro e dalle barre: fatti, nessuna regola proposta.
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { barreDellaSeduta, giorniConQuesteRegole, giornoAzioni, mossaDi, type OrariAzioni, regoleUsate } from "../src/azioni.ts";
import { istante, minutiDi } from "../src/orologio.ts";
import { ambienteDi, dirBarreOggi, dirEventi } from "../src/percorsi.ts";
import { type DeskPiattaforma, Piattaforma, servitorePiattaforma } from "../src/piattaforma.ts";
import type { Evento } from "../src/registro.ts";
import type { Barra } from "../src/tipi.ts";
import { alle, cartellaNuova, GIORNO, REGOLE_PROVA } from "./aiuti.ts";

const MINUTO = 60_000;
const ROMA = "Europe/Rome";
const VENERDI = "2026-12-18";
const a = (ora: string, giorno = VENERDI) => +istante(giorno, minutiDi(ora)!, ROMA);
const ORARI: OrariAzioni = { fuso: ROMA, apertura: 9 * 60, tInizio: a("09:00"), tApertura: a("09:00"), tChiusura: a("17:25") };

/** Minuti dalle 09:00 alle 17:29: il prezzo resta quello scritto finché il copione non ne scrive un altro. */
function seduta(copione: Record<string, number>, giorno = VENERDI): Barra[] {
  const fuori: Barra[] = [];
  let p = 100;
  for (let t = a("09:00", giorno); t <= a("17:29", giorno); t += MINUTO) {
    for (const [ora, prezzo] of Object.entries(copione)) if (a(ora, giorno) === t) p = prezzo;
    fuori.push({ t, o: p, h: p, l: p, c: p, v: 1000 });
  }
  return fuori;
}

const ev = (ora: string, ruolo: string, tipo: string, titolo: string | null, dati: Record<string, unknown> = {}, giorno = VENERDI): Evento =>
  ({ ts: new Date(a(ora, giorno) + 5_000).toISOString(), ruolo, tipo, titolo, testo: `${ruolo} ${tipo} ${titolo ?? ""}`.trim(), dati }) as Evento;

const movimento = (ora: string, titolo: string, prezzo: number, risultato: number | null, verso: "long" | "short", regola: string, motivo: string, giorno = VENERDI) => ({
  idOperazione: `${titolo}-${ora}`,
  idPreparazione: `p-${titolo}-${ora}`,
  ts: a(ora, giorno) + 8_000,
  titolo,
  lato: (verso === "long") === (risultato === null) ? "compra" : "vendi",
  ...(verso === "short" ? { verso } : {}),
  quantita: 4,
  prezzo,
  importo: prezzo * 4,
  risultato,
  regola,
  motivo,
  tocco: { ricevutoAlle: a(ora, giorno), idAggiornamento: 1 },
});

/** Un'operazione intera: segnale, gestore, controllore, proposta, tocco, entrata; poi l'uscita col suo segnale. */
function giro(titolo: string, verso: "long" | "short", dentro: [string, number], fuori: [string, string, number, number], stop: number, obiettivo: number, giorno = VENERDI): Evento[] {
  const regola = `slancio-30-${verso}`;
  const id = `g-${titolo}`;
  const idu = `u-${titolo}`;
  const [oraIn, prezzoIn] = dentro;
  const [oraOut, motivo, prezzoOut, risultato] = fuori;
  return [
    ev(oraIn, "tecnico", "segnale", titolo, { idGiro: id, regola, ...(verso === "short" ? { verso } : {}), prezzo: prezzoIn, stop, obiettivo, minuto: a(oraIn, giorno) - MINUTO }, giorno),
    ev(oraIn, "gestore", "parere", titolo, { idGiro: id, decisione: "proponi", fiducia: 0.7, perche: "movimento netto" }, giorno),
    ev(oraIn, "controllore", "via_libera", titolo, { idGiro: id, quantita: 4 }, giorno),
    ev(oraIn, "esecutore", "preparata", titolo, { idGiro: id }, giorno),
    ev(oraIn, "io", "tocco", titolo, { idGiro: id, scelta: "si" }, giorno),
    ev(oraIn, "esecutore", "registrata", titolo, { idGiro: id, movimento: movimento(oraIn, titolo, prezzoIn, null, verso, regola, "ingresso", giorno), stop, obiettivo }, giorno),
    ev(oraOut, "tecnico", "segnale_uscita", titolo, { idGiro: idu, motivo }, giorno),
    ev(oraOut, "esecutore", "registrata", titolo, { idGiro: idu, movimento: movimento(oraOut, titolo, prezzoOut, risultato, verso, `${regola}-${motivo}`, motivo, giorno) }, giorno),
  ];
}

// La giornata di prova, con Slancio che sceglie i 2 titoli più mossi alle 09:31:
//   AAA scende dell'1% nella prima mezz'ora: short, obiettivo alle 09:46, e poi scende ancora fino a −3% alle 13:00;
//   BBB sale dello 0,8%: long, stop alle 09:41, e poi sale del 3% dall'apertura;
//   CCC sale dello 0,6% (terzo, fuori dai 2) e poi del 2,5%; DDD si muove appena (0,2%) e poi scende del 2%;
//   EEE non si muove.
const BARRE: Record<string, Barra[]> = {
  AAA: seduta({ "09:29": 99, "09:45": 98, "13:00": 97, "13:01": 97.5 }),
  // sale a gradini: un salto di più del 3% in un minuto sarebbe un minuto sospetto, e il desk lo toglie
  BBB: seduta({ "09:29": 100.8, "09:40": 99.7, "11:50": 101, "11:55": 102, "12:00": 103 }),
  CCC: seduta({ "09:29": 100.6, "14:00": 102.5 }),
  DDD: seduta({ "09:29": 100.2, "15:00": 98 }),
  EEE: seduta({}),
};
const TITOLI = Object.keys(BARRE);
const GIORNATA: Evento[] = [
  ev("08:55", "sistema", "giornata", null, { saldo: 3000, posizioni: [], titoli: TITOLI, fuso: ROMA, apertura: "09:00", chiusura: "17:25" }),
  ev("09:00", "sistema", "apertura", null),
  ...giro("AAA", "short", ["09:31", 99], ["09:46", "obiettivo", 98, 4], 99.99, 98.01),
  ...giro("BBB", "long", ["09:31", 100.8], ["09:41", "stop", 99.7, -4.4], 99.79, 101.81),
];

const delGiorno = (eventi = GIORNATA) => giornoAzioni({ eventi, titoli: TITOLI, barreDi: (t) => barreDellaSeduta(BARRE[t] ?? [], ORARI), orari: ORARI, slancio: { posti: 2 } });

describe("Le mosse grandi di una giornata", () => {
  test("una salita: dall'apertura all'ultimo prezzo, partita dal minimo prima del massimo, e la prima volta oltre +1,5%", () => {
    const m = mossaDi(BARRE.BBB!)!;
    expect(m).toEqual({ verso: "long", percento: 3, partenza: a("09:40"), soglia: a("11:55"), daSoglia: 1.48 });
  });

  test("una discesa si legge a rovescio; sotto ±1,5% non è una mossa grande", () => {
    expect(mossaDi(BARRE.DDD!)).toMatchObject({ verso: "short", percento: -2, partenza: a("09:29"), soglia: a("15:00") });
    expect(mossaDi(seduta({ "11:00": 101.4 }))).toBeNull();
    expect(mossaDi([])).toBeNull();
  });

  test("le barre della seduta: in ordine, senza i minuti prima dell'apertura; una giornata partita tardi non vale", () => {
    const prima = { t: a("08:59"), o: 1, h: 1, l: 1, c: 1, v: 1 };
    expect(barreDellaSeduta([...BARRE.EEE!].reverse().concat(prima), ORARI)[0]!.t).toBe(a("09:00"));
    expect(barreDellaSeduta(BARRE.EEE!.slice(10), ORARI)).toEqual([]);
  });
});

describe("Le entrate del desk e le mosse che non ha preso", () => {
  test("le entrate: dalla migliore, con verso, prezzi, stop e obiettivo, l'ora del segnale e tutti i passi del registro", () => {
    const { entrate, conti } = delGiorno();
    expect(entrate.map((e) => [e.titolo, e.verso, e.risultato, e.percento, e.motivo, e.aperta])).toEqual([
      ["AAA", "short", 4, 1.01, "obiettivo", false],
      ["BBB", "long", -4.4, -1.09, "stop", false],
    ]);
    const aaa = entrate[0]!;
    expect(aaa).toMatchObject({ entrata: 99, uscita: 98, stop: 99.99, obiettivo: 98.01, regola: "slancio-30-short", deciso: a("09:31") + 5_000 });
    expect(aaa.passi.map((p) => `${p.ruolo}/${p.tipo}`)).toEqual([
      "tecnico/segnale", "gestore/parere", "controllore/via_libera", "esecutore/preparata", "io/tocco", "esecutore/registrata", "tecnico/segnale_uscita", "esecutore/registrata",
    ]);
    expect(aaa.slancio).toEqual({ movimento: expect.closeTo(-0.01, 10), posto: 1 });
    expect(conti).toEqual({ risultato: -0.4, operazioni: 2, vinte: 1, aperte: 0 });
  });

  test("dopo l'uscita: quanto è andato ancora a favore, com'è finita la giornata, e se fosse rimasto fino alla chiusura del desk", () => {
    const [aaa, bbb] = delGiorno().entrate;
    expect(aaa!.dopo).toEqual({
      ancora: { percento: 1.02, t: a("13:00") },
      chiusura: { t: a("17:29"), dallApertura: -2.5, dallUscita: 0.51 },
      seRimasto: { alle: a("17:25"), risultato: 6, percento: 1.52 },
    });
    // il long uscito con lo stop: dopo è salito del 3,31% dal prezzo d'uscita; rimasto dentro avrebbe fatto +8,80
    expect(bbb!.dopo).toEqual({
      ancora: { percento: 3.31, t: a("12:00") },
      chiusura: { t: a("17:29"), dallApertura: 3, dallUscita: 3.31 },
      seRimasto: { alle: a("17:25"), risultato: 8.8, percento: 2.18 },
    });
  });

  test("le mosse non prese, dalla più grande, ognuna col suo perché; quella presa no", () => {
    const { mancate, mosse } = delGiorno();
    expect(mancate.map((m) => [m.titolo, m.percento, m.codice, m.perche])).toEqual([
      ["BBB", 3, "uscita", "uscita prima: stop alle 09:41"],
      ["CCC", 2.5, "scelta", "non tra i 2 alle 09:31"],
      ["DDD", -2, "debole", "prima mezz'ora sotto ±0,5%"],
    ]);
    expect(mancate[1]!.slancio).toEqual({ movimento: expect.closeTo(0.006, 10), posto: 3 });
    expect(mosse.map((m) => [m.titolo, m.presa])).toEqual([["AAA", true], ["BBB", false], ["CCC", false], ["DDD", false]]);
  });

  test("senza Slancio i perché vengono dal registro: segnale rifiutato, scartato, prezzo fermo, nessun segnale, desk spento", () => {
    const giornata: Evento[] = [
      GIORNATA[0]!,
      GIORNATA[1]!,
      ev("10:00", "tecnico", "segnale", "BBB", { idGiro: "x1" }),
      ev("10:00", "controllore", "rifiuto", "BBB", { idGiro: "x1", codice: "posizioni" }),
      ev("10:05", "tecnico", "segnale", "CCC", { idGiro: "x2" }),
      ev("10:05", "gestore", "parere", "CCC", { idGiro: "x2", decisione: "scarta" }),
      ev("11:00", "tecnico", "prezzo_fermo", "DDD"),
      // il desk era short su AAA, e AAA... scende: presa. Qui la mettiamo long contro una discesa
      ...giro("AAA", "long", ["09:31", 99], ["09:46", "stop", 98, -4], 98.01, 99.99),
    ];
    const g = giornoAzioni({ eventi: giornata, titoli: TITOLI, barreDi: (t) => barreDellaSeduta(BARRE[t] ?? [], ORARI), orari: ORARI, slancio: null });
    expect(g.mancate.map((m) => [m.titolo, m.codice, m.perche])).toEqual([
      ["BBB", "posizioni", "segnale rifiutato: posizioni piene"],
      ["AAA", "contro", "il desk era long, contro la mossa"],
      ["CCC", "gestore", "segnale scartato dal gestore"],
      ["DDD", "fermo", "prezzo fermo durante la giornata"],
    ]);
    const spento = giornoAzioni({ eventi: [GIORNATA[0]!], titoli: ["CCC"], barreDi: (t) => barreDellaSeduta(BARRE[t] ?? [], ORARI), orari: ORARI, slancio: null });
    expect(spento.mancate.map((m) => m.perche)).toEqual(["il desk quel giorno non guardava"]);
  });

  test("una posizione ancora aperta: il risultato all'ultimo prezzo, niente uscita e niente «dopo»", () => {
    const aperta = GIORNATA.slice(0, 2 + 6); // AAA entrata, uscita non ancora
    const { entrate, conti, mancate } = delGiorno(aperta);
    expect(entrate).toHaveLength(1);
    expect(entrate[0]).toMatchObject({ titolo: "AAA", aperta: true, uscita: null, alle: null, dopo: null, risultato: 6, percento: 1.52 });
    expect(conti).toEqual({ risultato: 6, operazioni: 0, vinte: 0, aperte: 1 });
    // dentro nella stessa direzione: la mossa è presa, anche se non è ancora finita
    expect(mancate.map((m) => m.titolo)).not.toContain("AAA");
  });
});

describe("Il risultato della strategia si conta con le regole di adesso", () => {
  test("indietro finché le operazioni sono delle regole di adesso; una giornata senza operazioni non interrompe", () => {
    const usate: Record<string, string[]> = { "2026-12-14": ["vecchia"], "2026-12-15": ["slancio-30-long"], "2026-12-16": [], "2026-12-17": ["slancio-30-short", "slancio-30-long"], "2026-12-18": ["slancio-30-long"] };
    const giorni = Object.keys(usate);
    const nomi = ["slancio-30-long", "slancio-30-short"];
    expect(giorniConQuesteRegole(giorni, "2026-12-18", (g) => usate[g]!, nomi)).toEqual(["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"]);
    expect(giorniConQuesteRegole(giorni, "2026-12-16", (g) => usate[g]!, nomi)).toEqual(["2026-12-15", "2026-12-16"]);
    expect(giorniConQuesteRegole(giorni, "2026-12-14", (g) => usate[g]!, nomi)).toEqual([]);
    expect(regoleUsate(GIORNATA)).toEqual(["slancio-30-short", "slancio-30-long"]);
  });
});

// ───────────────────────────── la piattaforma

function casa() {
  const radice = cartellaNuova();
  const desk: DeskPiattaforma[] = ["milano", "nasdaq"].map((id) => ({ id, nome: id === "milano" ? "Milano" : "Nasdaq", valuta: id === "milano" ? "€" : "$", casa: join(radice, id), barre: join(radice, id, "barre"), regole: join(radice, id, "REGOLE.md") }));
  for (const d of desk) {
    mkdirSync(d.casa, { recursive: true });
    writeFileSync(d.regole, REGOLE_PROVA);
  }
  const prova = ambienteDi("replay", "automatica", desk[0]!.casa);
  mkdirSync(dirEventi(prova), { recursive: true });
  mkdirSync(dirBarreOggi(prova), { recursive: true });
  const FUSO = "America/New_York";
  const giornata = (g: string) => ({ ts: new Date(alle(g, "09:30")).toISOString(), ruolo: "sistema", tipo: "giornata", titolo: null, testo: "", dati: { saldo: 10000, posizioni: [], titoli: ["ALFA", "BETA"], fuso: FUSO, apertura: "09:35", chiusura: "15:45" } });
  const mov = (g: string, ora: string, prezzo: number, risultato: number | null, regola: string) => ({
    ts: new Date(alle(g, ora)).toISOString(), ruolo: "esecutore", tipo: "registrata", titolo: "ALFA", testo: "",
    dati: { idGiro: `${g}-${ora}`, movimento: { idOperazione: `${g}-${ora}`, ts: alle(g, ora), titolo: "ALFA", lato: risultato === null ? "compra" : "vendi", quantita: 5, prezzo, importo: prezzo * 5, risultato, regola, motivo: risultato === null ? "ingresso" : "obiettivo" } },
  });
  const scrivi = (g: string, eventi: object[]) => writeFileSync(join(dirEventi(prova), `${g}.jsonl`), `${eventi.map((e) => JSON.stringify(e)).join("\n")}\n`);
  // venerdì con una regola di prima, lunedì e martedì con «gradino», la regola di adesso
  scrivi("2026-02-27", [giornata("2026-02-27"), mov("2026-02-27", "10:00", 100, null, "vecchia"), mov("2026-02-27", "10:30", 99, -5, "vecchia")]);
  scrivi("2026-03-02", [giornata("2026-03-02"), mov("2026-03-02", "10:00", 100, null, "gradino"), mov("2026-03-02", "10:30", 102, 10, "gradino")]);
  scrivi(GIORNO, [giornata(GIORNO), mov(GIORNO, "10:00", 100, null, "gradino"), mov(GIORNO, "10:20", 98, -10, "gradino")]);
  // le barre di oggi: ALFA sale del 2% dopo le 11:00 (mossa grande), BETA ferma
  const barre = (copione: Record<string, number>) => {
    const fuori: Barra[] = [];
    let p = 100;
    for (let t = alle(GIORNO, "09:30"); t <= alle(GIORNO, "15:59"); t += MINUTO) {
      for (const [ora, prezzo] of Object.entries(copione)) if (alle(GIORNO, ora) === t) p = prezzo;
      fuori.push({ t, o: p, h: p, l: p, c: p, v: 100 });
    }
    return fuori;
  };
  for (const [titolo, b] of Object.entries({ ALFA: barre({ "10:20": 98, "11:00": 102 }), BETA: barre({}) })) {
    writeFileSync(join(dirBarreOggi(prova), `${titolo}.json`), JSON.stringify({ titolo, giorno: GIORNO, barre: b }));
  }
  return new Piattaforma(desk, () => alle(GIORNO, "16:10"), FUSO);
}

describe("La schermata «Azioni» della piattaforma", () => {
  test("il risultato della strategia: il giorno, le ultime cinque giornate e da quando ci sono le regole di adesso", () => {
    const v = casa().azioni("milano", "automatica", GIORNO)!;
    expect(v).toMatchObject({ desk: "milano", nome: "Milano", valuta: "€", giorno: GIORNO, apertura: "09:35", chiusura: "15:45", scelta: null, stesseRegole: true, soglia: 1.5, titolo: null, barre: [] });
    expect(v.giorni).toEqual(["2026-02-27", "2026-03-02", GIORNO]);
    expect(v.conti.giorno).toEqual({ risultato: -10, percento: -0.1, operazioni: 1, vinte: 0, giornate: 1, dal: GIORNO, aperte: 0, netto: -10.5 });
    // il venerdì con la regola di prima non conta
    expect(v.conti.regole).toEqual({ risultato: 0, percento: 0, operazioni: 2, vinte: 1, giornate: 2, dal: "2026-03-02", netto: -1 });
    expect(v.conti.cinque).toEqual(v.conti.regole);
    expect(v.entrate.map((e) => [e.titolo, e.risultato])).toEqual([["ALFA", -10]]);
    expect(v.mancate.map((m) => [m.titolo, m.percento, m.codice])).toEqual([["ALFA", 2, "uscita"]]);
    expect(v.dopoPrimaOra).toEqual({ ora: "10:35", dopo: 0, totale: 1 });
    expect(v.storia).toMatchObject({ giornate: 2, mosse: 1, prese: 0 });
  });

  test("un giorno con le regole di prima si conta con le sue; con «titolo» arrivano le barre per il grafico", () => {
    const p = casa();
    const prima = p.azioni("milano", "automatica", "2026-02-27")!;
    expect(prima.stesseRegole).toBe(false);
    expect(prima.conti.regole).toMatchObject({ risultato: -5, giornate: 1, dal: "2026-02-27" });
    const conBarre = p.azioni("milano", "automatica", GIORNO, "ALFA")!;
    expect(conBarre.titolo).toBe("ALFA");
    expect(conBarre.barre).toHaveLength(390);
    expect(conBarre.barre[0]).toEqual([alle(GIORNO, "09:30"), 100, 100, 100, 100, 100]);
    expect(p.azioni("milano", "automatica", GIORNO, "ZETA")!.barre).toEqual([]);
  });

  test("desk, ambito, giorno o titolo inventati: niente dati; dalla rete si chiede solo in lettura", async () => {
    const p = casa();
    expect(p.azioni("broker", "automatica", GIORNO)).toBeNull();
    expect(p.azioni("milano", "conto", GIORNO)).toBeNull();
    expect(p.azioni("milano", "automatica", "ieri")).toBeNull();
    expect(p.azioni("milano", "automatica", GIORNO, "../../segreti")).toBeNull();
    const servi = servitorePiattaforma(p, () => "<html></html>", "/non-c-e", Date.now(), () => "<html></html>");
    const chiedi = (percorso: string, method = "GET") => servi(new Request(`http://localhost:4180${percorso}`, { method, headers: { host: "localhost:4180" } }));
    const ok = chiedi(`/api/azioni?desk=milano&ambito=automatica&giorno=${GIORNO}&titolo=ALFA`);
    expect(ok.status).toBe(200);
    expect((await ok.json()).barre).toHaveLength(390);
    expect(chiedi("/api/azioni?desk=milano&ambito=automatica&giorno=ieri").status).toBe(400);
    expect(chiedi(`/api/azioni?desk=milano&ambito=automatica&giorno=${GIORNO}`, "POST").status).toBe(405);
  });

  test("la pagina: la schermata col suo tasto A, che legge solo /api/azioni e scrive i testi del registro come testo", () => {
    const html = readFileSync(join(import.meta.dir, "../src/piattaforma.html"), "utf8");
    expect(html).toContain('<section class="vista" id="vistaAzioni"');
    expect(html).toContain('data-vai="azioni"');
    expect(html).toContain("A azioni");
    // i perché del gestore possono venire da un modello: mai dentro innerHTML (l'unico è la prova dello spazio dei nomi SVG)
    expect(html.match(/innerHTML/g)).toEqual(["innerHTML"]);
    const js = html.slice(html.indexOf("const AZ = "), html.indexOf("// ───────────────────────────── orologi, tema e avvio"));
    expect(js.length).toBeGreaterThan(1000);
    expect(js.match(/prendi\("[^"]+/g)).toEqual(['prendi("/api/azioni?desk=']);
    expect(js).not.toContain("fetch(");
  });
});

test("nel grafico le candele cominciano dall'apertura della borsa e durano i loro minuti interi, anche dove mancano scambi", () => {
  const pagina = readFileSync(join(import.meta.dir, "..", "src", "sito.html"), "utf8");
  const testo = /function azAggrega\(barre, tf, da\) \{[\s\S]*?\n\}/.exec(pagina)![0];
  const azAggrega = new Function("MIN", `${testo}; return azAggrega;`)(60_000) as (b: number[][], tf: number, da?: number) => { t: number; fine: number; o: number; h: number; l: number; c: number; v: number }[];
  const apre = 1_000 * 300_000;
  // il primo scambio è alle +1, e dopo +6 nessuno scambia fino a +10
  const barre = [1, 2, 5, 6, 10].map((m, i) => [apre + m * 60_000, 100 + i, 101 + i, 99 + i, 100.5 + i, 10]);
  const minuti = (tf: number, da?: number) => azAggrega(barre, tf, da).map((c) => [(c.t - apre) / 60_000, (c.fine - apre) / 60_000]);
  expect(minuti(5, apre)).toEqual([[0, 5], [5, 10], [10, 15]]);
  expect(minuti(1, apre)).toEqual([[1, 2], [2, 3], [5, 6], [6, 7], [10, 11]]);
  expect(azAggrega(barre, 5, apre)[1]).toMatchObject({ o: 102, h: 104, l: 101, c: 103.5, v: 20 });
});
