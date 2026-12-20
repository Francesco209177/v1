// La piattaforma: Milano e Nasdaq su una pagina sola. Legge registro, stato e barre e non dà ordini: l'unica cosa che
// scrive è la richiesta del tasto «Chiudi posizioni aperte», per il desk acceso.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { partitoAlle } from "../src/lucchetto.ts";
import { ambienteDi, dirBarreOggi, dirEventi, fileChiusuraChiesta, fileChiusuraUna, fileLucchetto, fileStato } from "../src/percorsi.ts";
import { borseDelMondo, contiEssenziali, curvaGiorno, operazioniChiuse, daTelefono, indirizziDiCasa, riduciCurva, type DeskPiattaforma, deskDiCasa, Piattaforma, riassuntoStudio, servitorePiattaforma, sogliaDi, statisticheGiorno } from "../src/piattaforma.ts";
import type { Evento } from "../src/registro.ts";
import { servitoreConSito } from "../src/sito-pc.ts";
import type { Barra } from "../src/tipi.ts";
import { alle, cartellaNuova, GIORNO, REGOLE_PROVA } from "./aiuti.ts";

const ev = (ora: string, ruolo: string, tipo: string, titolo: string | null, dati: Record<string, unknown> = {}): Evento =>
  ({ ts: new Date(alle(GIORNO, ora)).toISOString(), ruolo, tipo, titolo, testo: `${ruolo} ${tipo}`, dati }) as Evento;

/** Un movimento registrato: senza risultato apre, con il risultato chiude. */
const mov = (ora: string, titolo: string, prezzo: number, quantita: number, risultato: number | null, verso: "long" | "short" = "long", saldo?: number) =>
  ev(ora, "esecutore", "registrata", titolo, {
    movimento: {
      idOperazione: `${titolo}-${ora}`,
      ts: alle(GIORNO, ora) + 2_000,
      titolo,
      lato: (verso === "long") === (risultato === null) ? "compra" : "vendi",
      ...(verso === "short" ? { verso } : {}),
      quantita,
      prezzo,
      importo: prezzo * quantita,
      risultato,
      regola: "prova",
      motivo: risultato === null ? "ingresso" : "stop",
    },
    ...(saldo === undefined ? {} : { saldo }),
  });

/** Barre al minuto dalle 09:30: prezzo fermo finché il copione non dice altro. */
function barre(copione: Record<string, number>, fino = "10:30"): Barra[] {
  const fuori: Barra[] = [];
  let p = 100;
  for (let t = alle(GIORNO, "09:30"); t <= alle(GIORNO, fino); t += 60_000) {
    const ora = new Date(t).toISOString();
    for (const [hhmm, prezzo] of Object.entries(copione)) if (alle(GIORNO, hhmm) === t) p = prezzo;
    fuori.push({ t, o: p, h: p, l: p, c: p, v: 1000 + (ora.length % 3) });
  }
  return fuori;
}

const GIORNATA = [
  ev("09:30", "sistema", "giornata", null, { saldo: 10000, posizioni: [], titoli: ["ALFA", "BETA"], fuso: "America/New_York", apertura: "09:35", chiusura: "15:45" }),
  ev("09:59", "tecnico", "segnale", "ALFA", { minuto: alle(GIORNO, "09:59"), prezzo: 100 }),
  mov("10:00", "ALFA", 100, 5, null, "long", 9500),
  ev("10:01", "tecnico", "segnale", "BETA", { minuto: alle(GIORNO, "10:00"), prezzo: 100, verso: "short" }),
  mov("10:02", "BETA", 100, 4, null, "short", 9100),
  ev("10:03", "controllore", "rifiuto", "GAMMA", {}),
  ev("10:04", "tecnico", "prezzo_fermo", "GAMMA", {}),
  mov("10:10", "ALFA", 102, 5, 10, "long", 9610),
  mov("10:20", "BETA", 101, 4, -4, "short", 10006),
];

describe("I numeri della piattaforma vengono dal registro", () => {
  test("una giornata: risultato, vinte, long e short, minuti dentro, patrimonio, segnali e rifiuti", () => {
    const s = statisticheGiorno(GIORNO, GIORNATA);
    expect(s).toEqual({
      giorno: GIORNO,
      risultato: 6,
      aperture: 2,
      chiuse: 2,
      vinte: 1,
      long: { chiuse: 1, risultato: 10 },
      short: { chiuse: 1, risultato: -4 },
      minutiMedi: 14, // ALFA 10 minuti, BETA 18
      patrimonio: 10006,
      segnali: 2,
      rifiuti: 1,
      allarmi: 1,
    });
  });

  test("a metà giornata il patrimonio conta anche i soldi fermi nelle posizioni aperte, non solo la cassa", () => {
    const aperta = ev("10:00", "esecutore", "registrata", "ALFA", {
      ...mov("10:00", "ALFA", 100, 5, null).dati,
      saldo: 9500,
      posizioni: [{ titolo: "ALFA", quantita: 5, prezzoCarico: 100, apertaAlle: alle(GIORNO, "10:00") }],
    });
    expect(statisticheGiorno(GIORNO, [GIORNATA[0]!, aperta]).patrimonio).toBe(10000);
  });

  test("la curva minuto per minuto: incassato più le posizioni aperte, con lo short che guadagna quando il prezzo scende", () => {
    const prezzi: Record<string, Barra[]> = { ALFA: barre({ "10:05": 102 }), BETA: barre({ "10:06": 98, "10:15": 101 }) };
    const curva = curvaGiorno(GIORNATA, (t) => prezzi[t] ?? []);
    const a = (ora: string) => curva.find((p) => p[0] === alle(GIORNO, ora))![1];
    expect(curva[0]![0]).toBe(alle(GIORNO, "09:30"));
    expect(a("09:59")).toBe(0);
    expect(a("10:05")).toBe(10); // ALFA +2 per 5 pezzi; BETA ancora a 100
    expect(a("10:06")).toBe(18); // e lo short su BETA guadagna 2 per 4 pezzi
    expect(a("10:12")).toBe(18); // ALFA chiusa: i suoi 10 sono incassati
    expect(a("10:15")).toBe(6); // BETA risale a 101: lo short perde 4
    expect(a("10:25")).toBe(6); // tutto chiuso: resta l'incassato
    expect(curvaGiorno([GIORNATA[0]!], () => [])).toEqual([]);
  });

  test("i conti del telefono: posizioni aperte agli ultimi prezzi, operazioni chiuse con entrata e uscita, patrimonio", () => {
    const pos = (titolo: string, verso: "long" | "short", quantita: number, ora: string) => ({
      titolo, quantita, prezzoCarico: 100, verso, stop: verso === "long" ? 99 : 101, obiettivo: verso === "long" ? 100.5 : 99.5, regola: "prova", apertaAlle: alle(GIORNO, ora), idOperazione: titolo,
    });
    const conPosizioni = (e: Evento, posizioni: unknown[]) => ({ ...e, dati: { ...e.dati, posizioni } }) as Evento;
    const meta = [
      GIORNATA[0]!,
      conPosizioni(GIORNATA[2]!, [pos("ALFA", "long", 5, "10:00")]),
      conPosizioni(GIORNATA[4]!, [pos("ALFA", "long", 5, "10:00"), pos("BETA", "short", 4, "10:02")]),
    ];
    // ALFA long sale a 102: +10; BETA short scende a 98: +8. Lo short vale il deposito più quello che fa.
    const c = contiEssenziali({ eventi: meta, ultimi: { ALFA: [alle(GIORNO, "10:07"), 102, 100], BETA: [alle(GIORNO, "10:08"), 98, 100] } });
    expect(c.risultato).toEqual({ totale: 18, incassato: 0, inCorso: 18 });
    expect(c.patrimonio).toBe(9100 + 5 * 102 + 4 * 100 + 8);
    expect(c.ultimoPrezzo).toBe(alle(GIORNO, "10:08"));
    expect(c.posizioni).toEqual([
      { titolo: "ALFA", verso: "long", quantita: 5, carico: 100, prezzo: 102, t: alle(GIORNO, "10:07"), risultato: 10, percento: 2, stop: 99, obiettivo: 100.5, dalle: alle(GIORNO, "10:00") },
      { titolo: "BETA", verso: "short", quantita: 4, carico: 100, prezzo: 98, t: alle(GIORNO, "10:08"), risultato: 8, percento: 2, stop: 101, obiettivo: 99.5, dalle: alle(GIORNO, "10:02") },
    ]);
    // senza un prezzo di oggi la posizione resta al carico: niente numeri inventati
    expect(contiEssenziali({ eventi: meta, ultimi: {} }).posizioni[0]).toMatchObject({ prezzo: null, t: null, risultato: 0, percento: 0 });

    // A fine giornata: tutto chiuso, dalla più recente, con il prezzo d'entrata preso dal registro.
    const fine = contiEssenziali({ eventi: GIORNATA, ultimi: {} });
    expect(fine).toMatchObject({ chiuse: 2, vinte: 1, risultato: { totale: 6, incassato: 6, inCorso: 0 }, patrimonio: 10006, posizioni: [], ultimoPrezzo: null });
    expect(fine.operazioni).toEqual([
      { titolo: "BETA", verso: "short", quantita: 4, entrata: 100, dalle: alle(GIORNO, "10:02") + 2_000, uscita: 101, alle: alle(GIORNO, "10:20") + 2_000, risultato: -4, motivo: "stop" },
      { titolo: "ALFA", verso: "long", quantita: 5, entrata: 100, dalle: alle(GIORNO, "10:00") + 2_000, uscita: 102, alle: alle(GIORNO, "10:10") + 2_000, risultato: 10, motivo: "stop" },
    ]);
    // una posizione portata da ieri: l'entrata viene dalla fotografia d'inizio giornata
    const daIeri = [ev("09:30", "sistema", "giornata", null, { saldo: 9500, posizioni: [pos("ALFA", "long", 5, "15:00")] }), GIORNATA[7]!];
    expect(contiEssenziali({ eventi: daIeri, ultimi: {} }).operazioni[0]).toMatchObject({ entrata: 100, dalle: alle(GIORNO, "15:00"), uscita: 102 });
  });

  test("le operazioni chiuse per lo storico: la regola è quella che ha aperto, anche per una posizione portata da ieri", () => {
    const conRegola = (e: Evento, regola: string) => ({ ...e, dati: { ...e.dati, movimento: { ...(e.dati.movimento as object), regola } } }) as Evento;
    const op = operazioniChiuse([GIORNATA[0]!, conRegola(GIORNATA[2]!, "sale-long"), conRegola(GIORNATA[7]!, "uscita della regola")]);
    expect(op).toEqual([
      { titolo: "ALFA", verso: "long", quantita: 5, entrata: 100, dalle: alle(GIORNO, "10:00") + 2_000, uscita: 102, alle: alle(GIORNO, "10:10") + 2_000, risultato: 10, motivo: "stop", regola: "sale-long" },
    ]);
    const daIeri = ev("09:30", "sistema", "giornata", null, { saldo: 9500, posizioni: [{ titolo: "ALFA", quantita: 5, prezzoCarico: 99, regola: "ieri-long", apertaAlle: alle(GIORNO, "09:00") }] });
    expect(operazioniChiuse([daIeri, GIORNATA[7]!])[0]).toMatchObject({ entrata: 99, dalle: alle(GIORNO, "09:00"), regola: "ieri-long" });
    // un'uscita senza entrata nel registro: la regola resta quella scritta sull'uscita, l'entrata non si inventa
    expect(operazioniChiuse([GIORNATA[7]!])[0]).toMatchObject({ entrata: null, dalle: null, regola: "prova" });
  });

  test("la curva del telefono si riduce a pochi punti e tiene sempre l'ultimo", () => {
    const lunga = Array.from({ length: 481 }, (_, i) => [i, i % 7] as [number, number]);
    const corta = riduciCurva(lunga);
    expect(corta.length).toBeLessThanOrEqual(121);
    expect(corta[0]).toEqual([0, 0]);
    expect(corta.at(-1)).toEqual([480, 480 % 7]);
    expect(riduciCurva(lunga.slice(0, 50))).toHaveLength(50);
  });

  test("dello studio salvato si tengono il periodo, le regole di adesso e il verdetto", () => {
    const testo = [
      "STUDIO DELLE REGOLE — desk del Nasdaq — SIMULAZIONE sul passato",
      "87 giornate, dal 2026-08-03 al 2026-12-04; 101 titoli; capitale 3000.",
      "",
      "1) LE REGOLE DI ADESSO, RIFATTE DA QUESTO STUDIO",
      "   operazioni 300, risultato +355.91 (prima parte +228.24, seconda +127.67); segnali visti 17172.",
      "VERDETTO: nessuna delle prime cinque regge il controllo.",
      "   Vuol dire che su questi prezzi non c'è una regola di cui fidarsi più delle altre.",
    ].join("\n");
    expect(riassuntoStudio(testo)).toEqual([
      "STUDIO DELLE REGOLE — desk del Nasdaq — SIMULAZIONE sul passato",
      "87 giornate, dal 2026-08-03 al 2026-12-04; 101 titoli; capitale 3000.",
      "Regole di adesso: operazioni 300, risultato +355.91 (prima parte +228.24, seconda +127.67); segnali visti 17172.",
      "VERDETTO: nessuna delle prime cinque regge il controllo.",
      "Vuol dire che su questi prezzi non c'è una regola di cui fidarsi più delle altre.",
    ]);
    expect(riassuntoStudio("niente di utile")).toEqual([]);
  });

  test("la soglia d'ingresso si legge solo dalla forma «incrocia sopra/sotto la chiusura di ieri per un numero»", () => {
    expect(sogliaDi("incrocia_sopra(chiusura, chiusura_ieri * 1.015)")).toEqual({ lato: "sopra", fattore: 1.015, daMinuto: null, aMinuto: null });
    expect(sogliaDi("  incrocia_sotto(chiusura,chiusura_ieri*0.985) ")).toEqual({ lato: "sotto", fattore: 0.985, daMinuto: null, aMinuto: null });
    // la forma delle regole di adesso: la soglia con la finestra da mezz'ora a cinque ore dopo l'apertura
    expect(sogliaDi("minuti_da_apertura >= 30 e minuti_da_apertura <= 300 e incrocia_sopra(chiusura, chiusura_ieri * 1.015)")).toEqual({ lato: "sopra", fattore: 1.015, daMinuto: 30, aMinuto: 300 });
    expect(sogliaDi("incrocia_sotto(chiusura, chiusura_ieri * 0.985) e minuti_da_apertura > 29")).toEqual({ lato: "sotto", fattore: 0.985, daMinuto: 30, aMinuto: null });
    expect(sogliaDi("minuti_da_apertura >= 30 e minuti_da_apertura <= 300")).toBeNull();
    expect(sogliaDi("minuti_da_apertura >= 30 o incrocia_sopra(chiusura, chiusura_ieri * 1.015)")).toBeNull();
    // Tutto il resto non ha soglia: la pagina non indovina.
    expect(sogliaDi("chiusura > prec(chiusura, 1) + 1")).toBeNull();
    expect(sogliaDi("incrocia_sopra(chiusura, media(chiusura, 20))")).toBeNull();
    expect(sogliaDi("incrocia_sopra(chiusura, chiusura_ieri * 1.015) e volume > 0")).toBeNull();
    expect(sogliaDi(undefined)).toBeNull();
  });
});

/** Una casa con la prova automatica di oggi: eventi, barre di oggi, stato e regole. */
function casaConProva(): { piattaforma: Piattaforma; desk: DeskPiattaforma[] } {
  const radice = cartellaNuova();
  const desk: DeskPiattaforma[] = ["milano", "nasdaq"].map((id) => ({
    id,
    nome: id === "milano" ? "Milano" : "Nasdaq",
    valuta: id === "milano" ? "€" : "$",
    casa: join(radice, id),
    barre: join(radice, id, "barre"),
    regole: join(radice, id, "REGOLE.md"),
  }));
  for (const d of desk) {
    mkdirSync(d.casa, { recursive: true });
    writeFileSync(d.regole, REGOLE_PROVA);
  }
  const prova = ambienteDi("replay", "automatica", desk[0]!.casa);
  mkdirSync(dirEventi(prova), { recursive: true });
  mkdirSync(dirBarreOggi(prova), { recursive: true });
  writeFileSync(join(dirEventi(prova), `${GIORNO}.jsonl`), `${GIORNATA.map((e) => JSON.stringify(e)).join("\n")}\n`);
  writeFileSync(join(dirEventi(prova), "2026-03-02.jsonl"), `${JSON.stringify(GIORNATA[0])}\n`);
  for (const [titolo, b] of Object.entries({ ALFA: barre({ "10:05": 102 }), BETA: barre({ "10:06": 98 }) })) {
    writeFileSync(join(dirBarreOggi(prova), `${titolo}.json`), JSON.stringify({ titolo, giorno: GIORNO, barre: b }));
  }
  writeFileSync(fileStato(prova), JSON.stringify({ fermo: false, inPausa: false, bloccati: { BETA: "esito incerto" } }));
  // la seduta prima (lunedì 2 marzo) salvata solo per ALFA: l'ultimo prezzo è 98
  const ieri = barre({ "09:30": 97, "15:59": 98 }, "15:59").map((b) => ({ ...b, t: b.t - 86_400_000 }));
  mkdirSync(join(desk[0]!.barre, "2026-03-02"), { recursive: true });
  writeFileSync(join(desk[0]!.barre, "2026-03-02", "ALFA.json"), JSON.stringify({ titolo: "ALFA", barre: ieri }));
  writeFileSync(join(desk[0]!.casa, "studio.txt"), "VERDETTO: nessuna regge.\n   Vuol dire poco.\n");
  return { piattaforma: new Piattaforma(desk, () => alle(GIORNO, "10:31"), "America/New_York"), desk };
}

describe("La piattaforma segue i due desk", () => {
  test("Milano nei posti di sempre, il Nasdaq nei suoi; una casa scelta a mano vale solo per Milano", () => {
    const [milano, nasdaq] = deskDiCasa({}, "/casa", "/progetto");
    expect(milano).toEqual({ id: "milano", nome: "Milano", valuta: "€", casa: "/casa/.desk-trading", barre: "/progetto/dati/barre", regole: "/progetto/REGOLE.md" });
    expect(nasdaq).toEqual({ id: "nasdaq", nome: "Nasdaq", valuta: "$", casa: "/casa/.desk-trading-nasdaq", barre: "/progetto/dati/barre-nasdaq", regole: "/progetto/REGOLE.nasdaq.md" });
    expect(deskDiCasa({ DESK_HOME: "/altrove" }, "/casa", "/progetto")[1]!.casa).toBe("/casa/.desk-trading-nasdaq");
  });

  test("la panoramica: la diretta è la giornata più recente, con le statistiche di ogni giornata, lo stato, lo studio e la borsa aperta", () => {
    const { piattaforma } = casaConProva();
    const p = piattaforma.panoramica();
    const [milano, nasdaq] = p.desk;
    expect(milano).toMatchObject({
      id: "milano",
      diretta: { ambito: "automatica", giorno: GIORNO },
      mercato: { aperto: true, perche: "chiude alle 16:00" },
      capitale: 10000,
      posizioniMassime: 2,
      stato: { fermo: false, inPausa: false, bloccati: ["BETA"] },
      studio: { righe: ["VERDETTO: nessuna regge.", "Vuol dire poco."] },
      erroreRegole: null,
    });
    expect(milano!.giornate.map((g) => [g.giorno, g.risultato, g.chiuse])).toEqual([["2026-03-02", 0, 0], [GIORNO, 6, 2]]);
    expect(milano!.regole.length).toBeGreaterThan(0);
    expect(milano!.regole[0]!.testo.ingresso).toBeTruthy();
    expect(milano!.oggi).toBe(GIORNO);
    expect(milano!.scritto).toBeGreaterThan(0);
    // la regola della prova non è della forma «incrocia la chiusura di ieri per un numero»: niente soglia
    expect(milano!.regole[0]!.soglia).toBeNull();
    // Il Nasdaq non ha ancora giornate: niente diretta, nessun errore.
    expect(nasdaq).toMatchObject({ id: "nasdaq", diretta: null, giornate: [], stato: null, studio: null, scritto: null });
  });

  test("gli orari di una borsa lontana si scrivono anche nell'ora di chi guarda", () => {
    const { desk } = casaConProva();
    const daRoma = new Piattaforma(desk, () => alle(GIORNO, "10:31"), "Europe/Rome").panoramica().desk[0]!;
    expect(daRoma.mercato).toEqual({ aperto: true, perche: "chiude alle 16:00 (22:00 da te)" });
    const prima = new Piattaforma(desk, () => alle(GIORNO, "08:00"), "Europe/Rome").panoramica().desk[0]!;
    expect(prima.mercato).toEqual({ aperto: false, perche: "apre alle 09:30 (15:30 da te)" });
  });

  test("l'essenziale per il telefono: come va il desk adesso, senza scena né candele", () => {
    const { piattaforma } = casaConProva();
    const e = piattaforma.essenziale();
    const [milano, nasdaq] = e.desk;
    expect(e.ora).toBe(alle(GIORNO, "10:31"));
    expect(milano).toMatchObject({
      id: "milano",
      nome: "Milano",
      valuta: "€",
      mercato: { aperto: true },
      oggi: GIORNO,
      giorno: GIORNO,
      ambito: "automatica",
      avviso: { tipo: "vivo", testo: "Al lavoro · prezzi delle 10:30" },
      capitale: 10000,
      patrimonio: 10006,
      risultato: { totale: 6, incassato: 6, inCorso: 0 },
      chiuse: 2,
      vinte: 1,
      posizioni: [],
    });
    expect(milano!.operazioni.map((o) => [o.titolo, o.risultato])).toEqual([["BETA", -4], ["ALFA", 10]]);
    expect(milano!.curva.length).toBeGreaterThan(1);
    expect(milano!.curva.at(-1)![1]).toBe(6);
    // il Nasdaq non ha giornate e la borsa è aperta: lo dice, senza numeri
    expect(nasdaq).toMatchObject({ giorno: null, ambito: null, avviso: { tipo: "guasto" }, posizioni: [], operazioni: [], curva: [], patrimonio: null });
    expect(nasdaq!.avviso.testo).toContain("la prova è accesa?");
  });

  test("l'essenziale dice quando il desk tace o la borsa è chiusa", () => {
    const { desk } = casaConProva();
    // le 10:45, e i file della prova sono fermi alle 10:30: quindici minuti di silenzio
    const prova = ambienteDi("replay", "automatica", desk[0]!.casa);
    const ora = (hhmm: string) => alle(GIORNO, hhmm) / 1000;
    for (const f of [join(dirEventi(prova), `${GIORNO}.jsonl`), dirBarreOggi(prova), fileStato(prova)]) utimesSync(f, ora("10:30"), ora("10:30"));
    const tace = new Piattaforma(desk, () => alle(GIORNO, "10:45"), "America/New_York").essenziale().desk[0]!;
    expect(tace.avviso).toEqual({ tipo: "guasto", testo: "Fermo da 15 minuti: la prova si è chiusa?", codice: "fermo" });
    const sera = new Piattaforma(desk, () => alle(GIORNO, "18:00"), "America/New_York").essenziale().desk[0]!;
    expect(sera.avviso).toEqual({ tipo: "quiete", testo: "Borsa chiusa: ha chiuso alle 16:00" });
    // la giornata resta lì da guardare
    expect(sera).toMatchObject({ giorno: GIORNO, chiuse: 2, risultato: { totale: 6 } });
  });

  test("se il desk dal vivo e la prova hanno tutti e due un file di oggi, la diretta è di chi ha scritto per ultimo", () => {
    const { piattaforma, desk } = casaConProva();
    const vivo = ambienteDi("vivo", "", desk[0]!.casa);
    const prova = ambienteDi("replay", "automatica", desk[0]!.casa);
    mkdirSync(dirEventi(vivo), { recursive: true });
    // il desk vero spento lascia solo una riga d'avviso, alle 9; la prova scrive fino alle 10:30
    writeFileSync(join(dirEventi(vivo), `${GIORNO}.jsonl`), `${JSON.stringify(GIORNATA[0])}\n`);
    const ora = (hhmm: string) => alle(GIORNO, hhmm) / 1000;
    utimesSync(join(dirEventi(vivo), `${GIORNO}.jsonl`), ora("09:00"), ora("09:00"));
    for (const f of [join(dirEventi(prova), `${GIORNO}.jsonl`), dirBarreOggi(prova), fileStato(prova)]) utimesSync(f, ora("10:30"), ora("10:30"));
    expect(piattaforma.panoramica().desk[0]!).toMatchObject({ diretta: { ambito: "automatica", giorno: GIORNO }, scritto: alle(GIORNO, "10:30") });
    // e se a scrivere per ultimo è il desk vero, la diretta passa a lui
    utimesSync(join(dirEventi(vivo), `${GIORNO}.jsonl`), ora("10:31"), ora("10:31"));
    expect(piattaforma.panoramica().desk[0]!.diretta).toEqual({ ambito: "vivo", giorno: GIORNO });
  });

  test("le quotazioni: ultimo prezzo di ogni titolo, la giornata in una lineetta e la chiusura di ieri dalle barre salvate", () => {
    const { piattaforma } = casaConProva();
    const v = piattaforma.quotazioni("milano", "automatica", GIORNO)!;
    expect(v).toMatchObject({ desk: "milano", ambito: "automatica", giorno: GIORNO, ieri: "2026-03-02", senzaPrezzo: [] });
    const [alfa, beta] = v.quotazioni;
    expect(alfa).toMatchObject({ titolo: "ALFA", t: alle(GIORNO, "10:30"), prezzo: 102, apertura: 100, massimo: 102, minimo: 100, ieri: 98 });
    expect(alfa!.linea.length).toBeLessThanOrEqual(62);
    expect(alfa!.linea[0]).toBe(100);
    expect(alfa!.linea.at(-1)).toBe(102);
    // di BETA ieri non è salvato: niente chiusura di ieri, non un numero inventato
    expect(beta).toMatchObject({ titolo: "BETA", prezzo: 98, ieri: null });
    // senza barre di oggi i titoli restano in fila come «senza prezzo»
    expect(piattaforma.quotazioni("nasdaq", "automatica", GIORNO)).toMatchObject({ quotazioni: [], senzaPrezzo: ["ALFA", "BETA"] });
    expect(piattaforma.quotazioni("broker", "automatica", GIORNO)).toBeNull();
    expect(piattaforma.quotazioni("milano", "conto", GIORNO)).toBeNull();
    expect(piattaforma.quotazioni("milano", "automatica", "../../etc")).toBeNull();
  });

  test("la giornata: eventi a partire da «da», barre solo del titolo chiesto, l'ultimo prezzo di tutti e la curva", () => {
    const { piattaforma } = casaConProva();
    const g = piattaforma.giornata("milano", "automatica", GIORNO, 0, "ALFA", true)!;
    expect(g.totale).toBe(GIORNATA.length);
    expect(g.eventi).toHaveLength(GIORNATA.length);
    expect(g.titoli).toEqual(["ALFA", "BETA", "GAMMA"]);
    expect(Object.keys(g.barre)).toEqual(["ALFA"]);
    expect(g.barre.ALFA).toHaveLength(61);
    expect(g.ultimi.ALFA).toEqual([alle(GIORNO, "10:30"), 102, 100]);
    expect(g.ultimi.BETA![1]).toBe(98);
    expect(g.ultimi.GAMMA).toBeUndefined();
    expect(g.curva.at(-1)![1]).toBe(6);
    expect(g.stato).toEqual({ fermo: false, inPausa: false, bloccati: ["BETA"] });
    const coda = piattaforma.giornata("milano", "automatica", GIORNO, GIORNATA.length - 2)!;
    expect(coda.eventi).toEqual(JSON.parse(JSON.stringify(GIORNATA.slice(-2))));
    expect(coda.barre).toEqual({});
    expect(coda.ultimi).toEqual({});
  });

  test("lo storico per scorrere il grafico: le giornate salvate prima del giorno chiesto, dalla più vecchia, saltando i buchi", () => {
    const { piattaforma, desk } = casaConProva();
    // un'altra giornata salvata di ALFA, venerdì 27 febbraio, nella cartella della sua settimana
    const venerdi = barre({ "09:30": 95 }, "09:40").map((b) => ({ ...b, t: b.t - 4 * 86_400_000 }));
    mkdirSync(join(desk[0]!.barre, "2026-02-23"), { recursive: true });
    writeFileSync(join(desk[0]!.barre, "2026-02-23", "ALFA.json"), JSON.stringify({ titolo: "ALFA", barre: venerdi }));
    const s = piattaforma.storico("milano", "automatica", "ALFA", GIORNO, 3)!;
    expect(s.giorni.map((g) => [g.giorno, g.barre.length])).toEqual([["2026-02-27", 11], ["2026-03-02", 390]]);
    expect(s.giorni[1]!.barre.at(-1)![4]).toBe(98);
    // più indietro non c'è niente di salvato: lo storico è finito, e non si inventa niente
    expect(s.finito).toBe(true);
    expect(piattaforma.storico("milano", "automatica", "ALFA", GIORNO, 1)).toMatchObject({ giorni: [{ giorno: "2026-03-02" }], finito: false });
    expect(piattaforma.storico("milano", "automatica", "ALFA", "2026-03-02", 3)!.giorni.map((g) => g.giorno)).toEqual(["2026-02-27"]);
    expect(piattaforma.storico("milano", "automatica", "BETA", GIORNO)).toMatchObject({ giorni: [], finito: true });
    expect(piattaforma.storico("milano", "automatica", "../../segreti", GIORNO)).toBeNull();
    expect(piattaforma.storico("milano", "automatica", "ALFA", "ieri")).toBeNull();
    expect(piattaforma.storico("milano", "automatica", "ALFA", GIORNO, 50)).toBeNull();
    expect(piattaforma.storico("broker", "automatica", "ALFA", GIORNO)).toBeNull();
  });

  test("lo storico delle operazioni: gli ultimi giorni registrati, dal più recente, con le operazioni chiuse di ognuno", () => {
    const { piattaforma } = casaConProva();
    const o = piattaforma.operazioni("milano", "automatica", 5)!;
    expect(o).toMatchObject({ desk: "milano", ambito: "automatica", fuso: "America/New_York", finito: true });
    expect(o.giorni.map((g) => [g.giorno, g.operazioni.map((x) => [x.titolo, x.risultato, x.regola])])).toEqual([
      [GIORNO, [["BETA", -4, "prova"], ["ALFA", 10, "prova"]]],
      ["2026-03-02", []],
    ]);
    expect(piattaforma.operazioni("milano", "automatica", 1)).toMatchObject({ giorni: [{ giorno: GIORNO }], finito: false });
    expect(piattaforma.operazioni("nasdaq", "automatica", 5)).toMatchObject({ giorni: [], finito: true });
    expect(piattaforma.operazioni("broker", "automatica", 5)).toBeNull();
    expect(piattaforma.operazioni("milano", "conto", 5)).toBeNull();
    for (const quanti of [0, -1, 1.5, 251, Number.NaN]) expect(piattaforma.operazioni("milano", "automatica", quanti)).toBeNull();
  });

  test("le cinque borse più grandi del mondo: aperta, pausa di metà giornata, festa e fine settimana", () => {
    const b = (iso: string) => Object.fromEntries(borseDelMondo(Date.parse(iso)).map((x) => [x.id, x]));
    // martedì 8 dicembre 2026, 10:31 a Milano
    const m = b("2026-12-08T09:31:00Z");
    expect(Object.keys(m)).toEqual(["nyse", "nasdaq", "shanghai", "tokyo", "euronext"]);
    expect(m.euronext!.sedute[0]).toEqual({ da: Date.parse("2026-12-08T08:00:00Z"), a: Date.parse("2026-12-08T16:30:00Z"), giorno: "2026-12-08" });
    expect(m.nyse!.sedute[0]!.da).toBe(Date.parse("2026-12-08T14:30:00Z"));
    expect(m.nasdaq!.chiusaOggi).toBeNull();
    // Tokyo ha già chiuso (18:31 lì): l'ultima seduta è finita alle 15:30, la prossima è domani alle 9
    expect(m.tokyo!.ultima).toEqual({ a: Date.parse("2026-12-08T06:30:00Z"), giorno: "2026-12-08" });
    expect(m.tokyo!.sedute[0]!.da).toBe(Date.parse("2026-12-09T00:00:00Z"));
    expect(m.shanghai!.feste).toBe(false);
    expect(m.tokyo!.feste).toBe(true);
    // a mezzogiorno di Tokyo: la mattina è finita e il pomeriggio è lo stesso giorno, cioè la pausa
    const pranzo = b("2026-12-08T03:00:00Z").tokyo!;
    expect(pranzo.ultima).toEqual({ a: Date.parse("2026-12-08T02:30:00Z"), giorno: "2026-12-08" });
    expect(pranzo.sedute[0]).toMatchObject({ da: Date.parse("2026-12-08T03:30:00Z"), giorno: "2026-12-08" });
    // Natale: New York è chiusa e riapre lunedì 28
    const natale = b("2026-12-25T15:00:00Z").nyse!;
    expect(natale.chiusaOggi).toBeTruthy();
    expect(natale.sedute[0]!.da).toBe(Date.parse("2026-12-28T14:30:00Z"));
    expect(b("2026-12-12T12:00:00Z").shanghai!.chiusaOggi).toBe("fine settimana");
    expect(new Piattaforma([], () => Date.parse("2026-12-08T09:31:00Z")).panoramica().mondo).toHaveLength(5);
  });

  test("desk, ambito, giorno o titolo inventati: niente dati, nessun errore", () => {
    const { piattaforma } = casaConProva();
    expect(piattaforma.giornata("broker", "automatica", GIORNO)).toBeNull();
    expect(piattaforma.giornata("milano", "conto", GIORNO)).toBeNull();
    expect(piattaforma.giornata("milano", "automatica", "../../etc")).toBeNull();
    expect(piattaforma.giornata("milano", "automatica", GIORNO, 0, "../../segreti")!.barre).toEqual({});
    expect(piattaforma.giornata("nasdaq", "automatica", GIORNO)).toMatchObject({ totale: 0, eventi: [], titoli: [], curva: [] });
  });
});

/** L'unica richiesta che non è una lettura, scritta così in tutte e due le pagine. */
const RICHIESTA_DEL_TASTO = 'fetch("/api/chiudi-posizioni?desk=" + encodeURIComponent(id), { method: "POST", headers: { "x-desk-tasto": "chiudi-posizioni" }, cache: "no-store" })';

/** Nella pagina c'è una sola richiesta che non è una lettura: quella del tasto «Chiudi posizioni aperte». */
function soloIlTasto(html: string): void {
  expect(html).not.toMatch(/<form|method=["']?post/i);
  expect(html.match(/method:/g)).toEqual(["method:"]);
  expect(html.split(RICHIESTA_DEL_TASTO)).toHaveLength(2);
  expect(html.match(/fetch\(/g)).toHaveLength(2); // la lettura dei dati e il tasto
}

describe("La piattaforma si guarda; l'unico tasto chiede al desk di chiudere le posizioni", () => {
  test("per il telefono si scrivono solo gli indirizzi della rete di casa, non quelli di internet o del computer stesso", () => {
    const rete = (address: string, internal = false, family: string = "IPv4") => ({ address, internal, family, netmask: "", mac: "", cidr: null }) as never;
    expect(
      indirizziDiCasa({
        lo: [rete("127.0.0.1", true)],
        wlan0: [rete("192.168.1.20"), rete("fe80::1", false, "IPv6")],
        eth0: [rete("10.0.0.5"), rete("169.254.3.3")],
        tun0: [rete("100.64.0.9"), rete("8.8.4.4")],
      }),
    ).toEqual(["192.168.1.20", "10.0.0.5"]);
    expect(indirizziDiCasa({})).toEqual([]);
  });

  const chiedi = (rispondi: (r: Request) => Response, percorso: string, opzioni: RequestInit & { host?: string } = {}) =>
    rispondi(new Request(`http://localhost:4180${percorso}`, { ...opzioni, headers: { host: opzioni.host ?? "localhost:4180" } }));

  test("pagina e dati solo in lettura, solo sulla rete di casa, con le testate che chiudono verso l'esterno", async () => {
    const { piattaforma } = casaConProva();
    const rispondi = servitorePiattaforma(piattaforma);
    const pagina = chiedi(rispondi, "/");
    expect(pagina.status).toBe(200);
    const html = await pagina.text();
    expect(html).toContain("SIMULAZIONE");
    expect(pagina.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(pagina.headers.get("content-security-policy")).toContain("connect-src 'self'");
    // La pagina non chiama niente fuori di qui e non ha moduli che mandino qualcosa: solo il tasto delle posizioni.
    expect(html).not.toMatch(/https?:\/\/(?!127\.0\.0\.1)/);
    soloIlTasto(html);

    const pan = (await chiedi(rispondi, "/api/panoramica").json()) as { desk: { id: string }[] };
    expect(pan.desk.map((d) => d.id)).toEqual(["milano", "nasdaq"]);
    const g = await chiedi(rispondi, `/api/giornata?desk=milano&ambito=automatica&giorno=${GIORNO}&titolo=BETA&ultimi=1`).json();
    expect(Object.keys((g as { barre: object }).barre)).toEqual(["BETA"]);
    const q = (await chiedi(rispondi, `/api/quotazioni?desk=milano&ambito=automatica&giorno=${GIORNO}`).json()) as { quotazioni: { titolo: string }[] };
    expect(q.quotazioni.map((x) => x.titolo)).toEqual(["ALFA", "BETA"]);
    expect(chiedi(rispondi, "/api/quotazioni?desk=milano&ambito=automatica&giorno=ieri").status).toBe(400);
    const st = (await chiedi(rispondi, `/api/storico?desk=milano&ambito=automatica&titolo=ALFA&prima=${GIORNO}&giorni=2`).json()) as { giorni: { giorno: string }[] };
    expect(st.giorni.map((x) => x.giorno)).toEqual(["2026-03-02"]);
    expect(chiedi(rispondi, `/api/storico?desk=milano&ambito=automatica&titolo=ALFA&prima=${GIORNO}&giorni=0`).status).toBe(400);
    expect(chiedi(rispondi, "/api/storico?desk=milano&ambito=automatica&titolo=ALFA&prima=ieri").status).toBe(400);

    const op = (await chiedi(rispondi, "/api/operazioni?desk=milano&ambito=automatica&giorni=5").json()) as { giorni: { giorno: string; operazioni: unknown[] }[] };
    expect(op.giorni.map((g) => [g.giorno, g.operazioni.length])).toEqual([[GIORNO, 2], ["2026-03-02", 0]]);
    expect(chiedi(rispondi, "/api/operazioni?desk=milano&ambito=automatica&giorni=0").status).toBe(400);
    expect(chiedi(rispondi, "/api/operazioni?desk=broker&ambito=automatica").status).toBe(400);
    expect(chiedi(rispondi, "/api/operazioni?desk=milano&ambito=automatica", { method: "POST" }).status).toBe(405);
    expect(chiedi(rispondi, "/api/panoramica", { method: "POST" }).status).toBe(405);
    expect(chiedi(rispondi, "/api/giornata?desk=milano&ambito=automatica&giorno=2026-3-3").status).toBe(400);
    expect(chiedi(rispondi, "/api/giornata?desk=milano&ambito=automatica&giorno=2026-03-03&da=-1").status).toBe(400);
    expect(chiedi(rispondi, "/api/ordine").status).toBe(404);
    expect(chiedi(rispondi, "/api/panoramica", { host: "sito-cattivo.example:4180" }).status).toBe(403);
  });

  test("sul telefono si apre la pagina semplice, con la completa a un tocco; sul computer quella completa", async () => {
    const { piattaforma } = casaConProva();
    const rispondi = servitorePiattaforma(piattaforma, () => "<p>COMPLETA SIMULAZIONE</p>", undefined, undefined, () => "<p>SEMPLICE SIMULAZIONE</p>");
    const app = "Mozilla/5.0 (Linux; Android 13; Pixel 7 Build/TQ3A.230805.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/116.0.0.0 Mobile Safari/537.36";
    const pc = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
    const con = (percorso: string, agente: string) => rispondi(new Request(`http://localhost:4180${percorso}`, { headers: { host: "localhost:4180", "user-agent": agente } }));
    expect(await con("/", app).text()).toContain("SEMPLICE");
    expect(con("/", app).headers.get("vary")).toBe("user-agent");
    expect(await con("/?completa=1", app).text()).toContain("COMPLETA");
    expect(await con("/", pc).text()).toContain("COMPLETA");
    expect(await con("/telefono", pc).text()).toContain("SEMPLICE");
    expect(await chiedi(rispondi, "/").text()).toContain("COMPLETA");
    expect(daTelefono(app)).toBe(true);
    expect(daTelefono("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1")).toBe(true);
    expect(daTelefono(pc)).toBe(false);
    expect(daTelefono(null)).toBe(false);
    const e = (await chiedi(rispondi, "/api/essenziale").json()) as { desk: { id: string }[]; daRiavviare: boolean };
    expect(e.desk.map((d) => d.id)).toEqual(["milano", "nasdaq"]);
    expect(typeof e.daRiavviare).toBe("boolean");
    expect(chiedi(rispondi, "/api/essenziale", { method: "POST" }).status).toBe(405);
  });

  test("la pagina del telefono: solo da guardare, niente fuori di qui, niente scena 3D", async () => {
    const { piattaforma } = casaConProva();
    const html = await chiedi(servitorePiattaforma(piattaforma), "/telefono").text();
    expect(html).toContain("SIMULAZIONE");
    expect(html).toContain("/api/essenziale");
    expect(html).toContain('href="/?completa=1"');
    expect(html).not.toMatch(/https?:\/\/(?!127\.0\.0\.1)/);
    soloIlTasto(html);
    expect(html).not.toMatch(/<canvas|webgl|getContext/i);
    // I tasti che fanno qualcosa: «Chiudi posizioni aperte» e, nella conferma, «Annulla» e «Sì, chiudi tutto». Gli altri
    // cambiano solo cosa si guarda (le due schermate, M e N, il tema, la pastiglia del desk solo): nessuno chiama il
    // computer, perché le richieste restano le due di soloIlTasto. Nient'altro.
    expect(html.match(/el\("button"[^)]*\)/g)).toEqual(['el("button", { type: "button" }, "Chiudi posizioni aperte")']);
    expect(html.match(/<button[^>]*>/g)!.map((b) => / (data-vai|data-desk|id)="([^"]+)"/.exec(b)?.slice(1).join("="))).toEqual([
      "data-vai=oggi", "data-desk=milano", "data-desk=nasdaq", "data-vai=indici", "id=tema", "id=soloChip", "id=confermaNo", "id=confermaSi",
    ]);
    expect(html).toContain('<button type="button" class="annulla" id="confermaNo">Annulla</button>');
    expect(html).toContain('<button type="button" class="si" id="confermaSi">Sì, chiudi tutto</button>');
  });

  test("il tasto: solo dalla pagina stessa, solo col desk acceso e la borsa aperta, una richiesta alla volta", async () => {
    const { piattaforma, desk } = casaConProva();
    const rispondi = servitorePiattaforma(piattaforma);
    const dallaPagina = { origin: "http://localhost:4180", "x-desk-tasto": "chiudi-posizioni" };
    const tocca = (percorso: string, testate: Record<string, string> = dallaPagina, metodo = "POST", host = "localhost:4180") =>
      rispondi(new Request(`http://localhost:4180${percorso}`, { method: metodo, headers: { host, ...testate } }));
    const milano = "/api/chiudi-posizioni?desk=milano";
    const file = fileChiusuraChiesta(desk[0]!.casa);
    const errore = async (r: Response) => ((await r.json()) as { errore: string }).errore;

    // Da un'altra pagina, senza la testata del tasto, da fuori casa o in lettura: no.
    expect(tocca(milano, {}).status).toBe(403);
    expect(tocca(milano, { ...dallaPagina, origin: "http://sito-cattivo.example" }).status).toBe(403);
    expect(tocca(milano, { origin: "http://localhost:4180" }).status).toBe(403);
    expect(tocca(milano, { ...dallaPagina, "x-desk-tasto": "altro" }).status).toBe(403);
    expect(tocca(milano, { ...dallaPagina, origin: "http://sito-cattivo.example:4180" }, "POST", "sito-cattivo.example:4180").status).toBe(403);
    expect(tocca(milano, dallaPagina, "GET").status).toBe(405);
    // Le altre strade restano in sola lettura.
    expect(tocca("/api/panoramica").status).toBe(405);
    expect(tocca("/api/ordine").status).toBe(405);
    expect(existsSync(file)).toBe(false);

    // Un desk che non c'è; un desk spento, anche con un lucchetto vecchio lasciato lì.
    expect(tocca("/api/chiudi-posizioni?desk=tokyo").status).toBe(400);
    expect(tocca("/api/chiudi-posizioni").status).toBe(400);
    const spento = tocca(milano);
    expect(spento.status).toBe(409);
    expect(await errore(spento)).toContain("Il desk Milano è spento");
    writeFileSync(fileLucchetto(desk[0]!.casa), JSON.stringify({ pid: Bun.spawnSync(["true"]).pid }));
    expect(tocca(milano).status).toBe(409);
    expect(piattaforma.panoramica().desk[0]!.chiusura).toEqual({ acceso: false, chiesta: null });
    expect(existsSync(file)).toBe(false);

    // Desk acceso: la richiesta resta nel file finché il desk non la prende, e le pagine la vedono.
    writeFileSync(fileLucchetto(desk[0]!.casa), JSON.stringify({ pid: process.pid, partito: partitoAlle(process.pid) }));
    expect(piattaforma.panoramica().desk[0]!.chiusura).toEqual({ acceso: true, chiesta: null });
    const mandata = tocca(milano);
    expect(mandata.status).toBe(202);
    expect(((await mandata.json()) as { testo: string }).testo).toContain("Richiesta mandata al desk Milano");
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ chiesta: alle(GIORNO, "10:31"), da: "piattaforma" });
    expect(piattaforma.panoramica().desk[0]!.chiusura).toEqual({ acceso: true, chiesta: alle(GIORNO, "10:31") });
    expect(piattaforma.essenziale().desk[0]!.chiusura).toEqual({ acceso: true, chiesta: alle(GIORNO, "10:31") });
    // Il Nasdaq non c'entra.
    expect(piattaforma.panoramica().desk[1]!.chiusura).toEqual({ acceso: false, chiesta: null });
    // Un secondo tocco prima che il desk la prenda: no.
    const doppio = tocca(milano);
    expect(doppio.status).toBe(409);
    expect(await errore(doppio)).toContain("già una richiesta");

    // Dal sito, una posizione sola: va nel suo file, accanto a quella per tutte, e non la tocca.
    const una = fileChiusuraUna(desk[0]!.casa);
    expect(piattaforma.chiediChiusura("milano", { da: "sito", titolo: "../storto" })).toEqual({ status: 400, testo: "titolo non valido" });
    expect(existsSync(una)).toBe(false);
    const sola = piattaforma.chiediChiusura("milano", { da: "sito", titolo: "ENI.MI" });
    expect(sola).toEqual({ status: 202, testo: "Richiesta mandata al desk Milano: entro un minuto propone di chiudere ENI.MI." });
    expect(JSON.parse(readFileSync(una, "utf8"))).toEqual({ chiesta: alle(GIORNO, "10:31"), da: "sito", titolo: "ENI.MI" });
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ chiesta: alle(GIORNO, "10:31"), da: "piattaforma" });
    expect(piattaforma.chiediChiusura("milano", { da: "sito", titolo: "ENI.MI" }).status).toBe(409);
    rmSync(una);

    // A borsa chiusa: no, e niente file.
    rmSync(file);
    const sera = servitorePiattaforma(new Piattaforma(desk, () => alle(GIORNO, "20:00"), "America/New_York"));
    const chiusa = sera(new Request(`http://localhost:4180${milano}`, { method: "POST", headers: { host: "localhost:4180", ...dallaPagina } }));
    expect(chiusa.status).toBe(409);
    expect(await errore(chiusa)).toContain("adesso è chiusa");
    expect(existsSync(file)).toBe(false);
  });
});

describe("Sul PC la stessa pagina del sito, coi dati di questo computer", () => {
  const pc = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
  const app = "Mozilla/5.0 (Linux; Android 13; Pixel 7 Build/TQ3A.230805.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/116.0.0.0 Mobile Safari/537.36";
  const montata = (bot: string | null = null) => {
    const { piattaforma, desk } = casaConProva();
    const prima = servitorePiattaforma(piattaforma, () => "<p>COMPLETA SIMULAZIONE</p>", undefined, undefined, () => "<p>SEMPLICE SIMULAZIONE</p>");
    const rispondi = servitoreConSito(piattaforma, { casa: cartellaNuova(), bot: () => bot, piattaforma: prima });
    const con = (percorso: string, agente = pc, opzioni: RequestInit = {}, host = "localhost:4180") =>
      rispondi(new Request(`http://localhost:4180${percorso}`, { ...opzioni, headers: { host, "user-agent": agente, ...(opzioni.headers as Record<string, string> | undefined) } }));
    return { piattaforma, desk, con };
  };

  test("sul computer la pagina del sito, senza GitHub e senza codice; quella di prima a /piattaforma; il telefono resta com'è", async () => {
    const { con } = montata();
    const pagina = con("/");
    const html = await pagina.text();
    expect(html).toContain('const REPO = "";');
    expect(html).toContain('const SUL_PC = REPO === "";');
    expect(html).not.toContain("__VERSIONE__");
    // la pagina parla solo col computer da cui arriva, e la regola di sicurezza lo dice due volte
    expect(html).not.toContain("connect-src https://api.github.com");
    expect(html).toContain("connect-src 'self'");
    expect(pagina.headers.get("content-security-policy")).toContain("connect-src 'self'");
    expect(pagina.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(html).toContain("SIMULAZIONE");
    // il telefono (l'app 08/18/28) ha ancora la sua pagina; la piattaforma di prima resta a un indirizzo
    expect(await con("/", app).text()).toContain("SEMPLICE");
    expect(await con("/?completa=1").text()).toContain("COMPLETA");
    expect(await con("/piattaforma").text()).toContain("COMPLETA");
    expect(await con("/sito", app).text()).toContain('const REPO = "";');
    // icone e manifesto, per la finestra
    expect(con("/manifest.webmanifest").status).toBe(200);
    expect(con("/icona-192.png").headers.get("content-type")).toBe("image/png");
    // le letture della piattaforma di prima passano come prima; le scritture e gli ospiti di fuori no
    expect(((await con("/api/panoramica").json()) as { desk: { id: string }[] }).desk.map((d) => d.id)).toEqual(["milano", "nasdaq"]);
    expect(con("/api/sito", pc, { method: "POST" }).status).toBe(405);
    expect(con("/", pc, {}, "sito-cattivo.example:4180").status).toBe(403);
    expect(con("/api/sito", pc, {}, "sito-cattivo.example:4180").status).toBe(403);
  });

  test("i dati sono quelli del sito, in chiaro: desk, giornate, strategia, Azioni, menu; il bot solo se il sito l'ha scritto", async () => {
    const { con } = montata();
    const dati = (await con("/api/sito").json()) as {
      desk: { id: string; giornate: unknown[]; azioni: unknown; strategia: unknown }[];
      bot: string | null;
      menu: { ingressi: unknown[] };
      storico: { k: string };
      daRiavviare: boolean;
    };
    expect(dati.desk.map((d) => d.id)).toEqual(["milano", "nasdaq"]);
    expect(dati.desk[0]!.giornate.length).toBeGreaterThan(0);
    expect(dati.desk[0]).toHaveProperty("azioni");
    expect(dati.desk[0]!.strategia).not.toBeNull();
    expect(dati.bot).toBeNull();
    expect(dati.menu.ingressi.length).toBeGreaterThan(0);
    expect(typeof dati.storico.k).toBe("string");
    expect(typeof dati.daRiavviare).toBe("boolean");
    expect(con("/api/sito/storico").status).toBe(200);
    expect(((await montata("desk_prova_bot").con("/api/sito").json()) as { bot: string }).bot).toBe("desk_prova_bot");
  });

  test("Londra: c'è solo se la piattaforma conosce la sua cartella, e mai con prezzi o quantità", async () => {
    const { piattaforma } = casaConProva();
    const pc = { host: "localhost:4180", "user-agent": "Mozilla/5.0 (X11; Linux x86_64) Chrome/120.0.0.0" };
    const chiedi = async (rispondi: (r: Request) => Response, percorso: string) => (await rispondi(new Request(`http://localhost:4180${percorso}`, { headers: pc })).json()) as Record<string, unknown>;
    // senza la cartella di Londra, la pagina resta quella di Milano e Nasdaq
    const senza = servitoreConSito(piattaforma, { casa: cartellaNuova(), bot: () => null });
    expect(await chiedi(senza, "/api/sito")).not.toHaveProperty("londra");
    expect(await chiedi(senza, "/api/sito/storico")).not.toHaveProperty("londra");
    // con la cartella: Londra c'è, letta e basta (il conto non si crea leggendo)
    const casaL = cartellaNuova();
    const con = servitoreConSito(piattaforma, { casa: cartellaNuova(), bot: () => null, londra: casaL });
    const dati = await chiedi(con, "/api/sito");
    const londra = dati.londra as { quadro: { tipo: string }; etichetta: string; conto: unknown };
    expect(londra.quadro.tipo).toBe("mai");
    expect(londra.etichetta).toBe("Londra · SIMULAZIONE SPERIMENTALE · D — Falsa rottura");
    expect(londra.conto).toBeNull();
    expect(existsSync(join(casaL, "conto-D.json"))).toBe(false);
    expect((dati.desk as { id: string }[]).map((d) => d.id)).toEqual(["milano", "nasdaq"]);
    expect(await chiedi(con, "/api/sito/storico")).toHaveProperty("londra", []);
    const testo = JSON.stringify(dati.londra);
    for (const k of ["prezzo", "quantita", "stopA", "obiettivoA", "ultimaC", "barre"]) expect(testo).not.toContain(`"${k}"`);
  });

  test("Excel: il foglio si scarica; senza operazioni, niente foglio", async () => {
    const { con, desk } = montata();
    expect(con("/api/sito/excel?desk=milano").status).toBe(404);
    expect(con("/api/sito/excel?desk=broker").status).toBe(404);
    const movimenti = GIORNATA.filter((e) => e.ruolo === "esecutore").map((e) => e.dati!.movimento);
    writeFileSync(join(ambienteDi("replay", "automatica", desk[0]!.casa).base, "simulato.json"), JSON.stringify({ saldo: 10006, posizioni: {}, movimenti }));
    const foglio = con("/api/sito/excel?desk=milano");
    expect(foglio.status).toBe(200);
    expect(foglio.headers.get("content-type")).toContain("spreadsheetml");
    expect(foglio.headers.get("content-disposition")).toMatch(/^attachment; filename="milano-prova-[0-9-]+\.xlsx"$/);
    expect([...new Uint8Array(await foglio.arrayBuffer()).slice(0, 2)]).toEqual([0x50, 0x4b]);
  });

  test("«Chiudi» accanto a una posizione: la richiesta di quella sola, segnata come della piattaforma, coi controlli di sempre", async () => {
    const { con, desk } = montata();
    const dallaPagina = { origin: "http://localhost:4180", "x-desk-tasto": "chiudi-posizioni" };
    const tocca = (percorso: string) => con(percorso, pc, { method: "POST", headers: dallaPagina });
    writeFileSync(fileLucchetto(desk[0]!.casa), JSON.stringify({ pid: process.pid, partito: partitoAlle(process.pid) }));
    expect(tocca("/api/chiudi-posizioni?desk=milano&titolo=..%2Fstorto").status).toBe(400);
    expect(con("/api/chiudi-posizioni?desk=milano&titolo=ENI.MI", pc, { method: "POST", headers: { origin: "http://sito-cattivo.example" } }).status).toBe(403);
    const sola = tocca("/api/chiudi-posizioni?desk=milano&titolo=ENI.MI");
    expect(sola.status).toBe(202);
    expect(((await sola.json()) as { testo: string }).testo).toContain("chiudere ENI.MI");
    expect(JSON.parse(readFileSync(fileChiusuraUna(desk[0]!.casa), "utf8"))).toEqual({ chiesta: alle(GIORNO, "10:31"), da: "piattaforma", titolo: "ENI.MI" });
    // quella per tutte resta un'altra cosa
    expect(existsSync(fileChiusuraChiesta(desk[0]!.casa))).toBe(false);
  });
});
