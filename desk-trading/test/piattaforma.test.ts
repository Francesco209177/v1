// La piattaforma: Milano e Nasdaq su una pagina sola. Legge registro, stato e barre; non scrive niente e non dà ordini.
import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ambienteDi, dirBarreOggi, dirEventi, fileStato } from "../src/percorsi.ts";
import { curvaGiorno, type DeskPiattaforma, deskDiCasa, Piattaforma, riassuntoStudio, servitorePiattaforma, statisticheGiorno } from "../src/piattaforma.ts";
import type { Evento } from "../src/registro.ts";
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
  writeFileSync(join(desk[0]!.casa, "studio.txt"), "VERDETTO: nessuna regge.\n   Vuol dire poco.\n");
  return { piattaforma: new Piattaforma(desk, () => alle(GIORNO, "10:31")), desk };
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
    // Il Nasdaq non ha ancora giornate: niente diretta, nessun errore.
    expect(nasdaq).toMatchObject({ id: "nasdaq", diretta: null, giornate: [], stato: null, studio: null });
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

  test("desk, ambito, giorno o titolo inventati: niente dati, nessun errore", () => {
    const { piattaforma } = casaConProva();
    expect(piattaforma.giornata("broker", "automatica", GIORNO)).toBeNull();
    expect(piattaforma.giornata("milano", "conto", GIORNO)).toBeNull();
    expect(piattaforma.giornata("milano", "automatica", "../../etc")).toBeNull();
    expect(piattaforma.giornata("milano", "automatica", GIORNO, 0, "../../segreti")!.barre).toEqual({});
    expect(piattaforma.giornata("nasdaq", "automatica", GIORNO)).toMatchObject({ totale: 0, eventi: [], titoli: [], curva: [] });
  });
});

describe("La piattaforma si può solo guardare", () => {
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
    // La pagina non chiama niente fuori di qui e non ha moduli che mandino qualcosa.
    expect(html).not.toMatch(/https?:\/\/(?!127\.0\.0\.1)/);
    expect(html).not.toMatch(/<form|method=["']?post/i);
    expect(html).not.toMatch(/fetch\([^)]*method/);

    const pan = (await chiedi(rispondi, "/api/panoramica").json()) as { desk: { id: string }[] };
    expect(pan.desk.map((d) => d.id)).toEqual(["milano", "nasdaq"]);
    const g = await chiedi(rispondi, `/api/giornata?desk=milano&ambito=automatica&giorno=${GIORNO}&titolo=BETA&ultimi=1`).json();
    expect(Object.keys((g as { barre: object }).barre)).toEqual(["BETA"]);

    expect(chiedi(rispondi, "/api/panoramica", { method: "POST" }).status).toBe(405);
    expect(chiedi(rispondi, "/api/giornata?desk=milano&ambito=automatica&giorno=2026-3-3").status).toBe(400);
    expect(chiedi(rispondi, "/api/giornata?desk=milano&ambito=automatica&giorno=2026-03-03&da=-1").status).toBe(400);
    expect(chiedi(rispondi, "/api/ordine").status).toBe(404);
    expect(chiedi(rispondi, "/api/panoramica", { host: "sito-cattivo.example:4180" }).status).toBe(403);
  });
});
