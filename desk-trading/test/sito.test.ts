// Il sito dei risultati: i dati vanno su GitHub chiusi a chiave e si aprono solo con un codice vivo, chiesto al bot.
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OrologioFinto } from "../src/orologio.ts";
import type { AzioniPiattaforma, EssenzialeDesk, GiornataPiattaforma, StatisticheGiorno } from "../src/piattaforma.ts";
import {
  aggiornaPagina,
  ATTESA_GUASTO_MS,
  aspettaChat,
  chiediIndirizzi,
  type Busta,
  type BustaStorico,
  chiudiInBusta,
  chiudiStorico,
  type Codice,
  codiciValidi,
  ErroreGitHub,
  giorniPassati,
  gitHub,
  type GitHub,
  difettoTokenBot,
  difettoTokenGitHub,
  improntaGit,
  conRegola,
  labDi,
  mondoDa,
  nastroDa,
  indirizzoDi,
  ATTESA_PRESA_MS,
  COMANDI_DEL_MENU,
  type AzioniSito,
  azioniDelDesk,
  azioniSito,
  daSito,
  foglioDelDesk,
  leggiComando,
  leggiPosta,
  leggiSegretiSito,
  LINK_AL_MASSIMO,
  mandaFogli,
  DURATA_LINK_MS,
  nascosto,
  OGGETTO_EMAIL,
  type OpzioniSito,
  riassuntoDa,
  repoDa,
  salvaCodici,
  salvaNeiSegreti,
  type SaluteDesk,
  saluteProve,
  Sito,
  leggiBot,
  salvaBot,
  testoPagina,
  testoPaginaPc,
  testoUnitaSito,
  versionePagina,
} from "../src/sito.ts";
import { ErrorePosta } from "../src/posta.ts";
import { fileDellApp } from "../src/icona.ts";
import { ambienteDi, fileSimulato } from "../src/percorsi.ts";
import type { Movimento } from "../src/tipi.ts";
import { Telegram } from "../src/telegram.ts";
import { cartellaNuova, REGOLE_PROVA } from "./aiuti.ts";

const MINUTO = 60_000;
const INIZIO = Date.UTC(2026, 11, 14, 14, 0);
const PAGINA = readFileSync(join(import.meta.dir, "..", "src", "sito.html"), "utf8");

/** La funzione con cui la pagina apre la busta, presa dalla pagina stessa: si prova quella che girerà nel browser. */
const { apri, apriStorico } = new Function(`${PAGINA.split("// apri:inizio")[1]!.split("// apri:fine")[0]}; return { apri, apriStorico };`)() as {
  apri: (busta: Busta, codice: string) => Promise<{ dati: any; fino: number } | null>;
  apriStorico: (busta: BustaStorico, k: string) => Promise<any>;
};

/** Come la pagina scrive i carichi dei tasti per il bot: presi dalla pagina, come sopra. */
const tasti = new Function(`${PAGINA.split("// comandi:inizio")[1]!.split("// comandi:fine")[0]}; return { caricoChiudi, caricoRegole, caricoExcel, linkBot };`)() as {
  caricoChiudi: (desk: string, titolo: string | null) => string;
  caricoRegole: (desk: string, cosa: string | { ingresso: string; uscita: string; modo: string } | { copia: string }) => string;
  caricoExcel: (desk: string) => string;
  linkBot: (bot: string | null, carico: string) => string | null;
};

const codiceDalTesto = (testo: string) => /#([A-Za-z0-9_-]{22})/.exec(testo)?.[1] ?? null;

function essenziale(id: string, oltre: Partial<EssenzialeDesk> = {}): EssenzialeDesk {
  return {
    id,
    nome: id === "nasdaq" ? "Nasdaq" : "Milano",
    valuta: id === "nasdaq" ? "$" : "€",
    mercato: { aperto: true, perche: "chiude alle 17:30" },
    oggi: "2026-12-14",
    giorno: "2026-12-14",
    ambito: "automatica",
    avviso: { tipo: "vivo", testo: "Al lavoro" },
    ultimoPrezzo: INIZIO,
    capitale: 1000,
    patrimonio: 1003.5,
    risultato: { totale: 3.5, incassato: 2, inCorso: 1.5 },
    chiuse: 2,
    vinte: 1,
    posizioni: [{ titolo: "ENI.MI", verso: "long", quantita: 10, carico: 14.2, prezzo: 14.35, t: INIZIO, risultato: 1.5, percento: 1.06, stop: 13.9, obiettivo: null, dalle: INIZIO - 30 * MINUTO }],
    operazioni: [{ titolo: "ISP.MI", verso: "short", quantita: 100, entrata: 5.1, dalle: INIZIO - 90 * MINUTO, uscita: 5.08, alle: INIZIO - 20 * MINUTO, risultato: 2, motivo: "stop" }],
    curva: [
      [INIZIO - 60 * MINUTO, 0],
      [INIZIO, 3.5],
    ],
    chiusura: { acceso: true, chiesta: null },
    ...oltre,
  };
}

const giornata = (giorno: string, risultato: number, chiuse: number, vinte: number) => ({ giorno, risultato, chiuse, vinte }) as StatisticheGiorno;

function riassuntoFinto() {
  return riassuntoDa({ ora: INIZIO, desk: [essenziale("milano"), essenziale("nasdaq")] }, { desk: [{ id: "milano", giornate: [giornata("2026-12-11", -1.25, 3, 1), giornata("2026-12-14", 2, 2, 1)] }, { id: "nasdaq", giornate: [] }] });
}

/** Un banco: il bot finto, GitHub finto, i file in una cartella nuova e un orologio che si sposta a mano. */
function banco(
  oltre: Pick<OpzioniSito, "email" | "giorniPassati" | "azioni" | "pagina" | "report" | "salute" | "segnaStrategie"> & { fallisce?: () => boolean; storicoFallisce?: () => boolean } = {},
) {
  const cartella = cartellaNuova();
  const fileCodici = join(cartella, "codici.json");
  const mandati: string[] = [];
  const pubblicate: Busta[] = [];
  const storici: BustaStorico[] = [];
  const righe: string[] = [];
  let adesso = INIZIO;
  let byte = 0;
  const telegram = new Telegram(
    async (metodo, p) => {
      if (metodo === "sendMessage") mandati.push(String(p.text));
      return { message_id: mandati.length };
    },
    "42",
    new OrologioFinto(INIZIO),
  );
  const sito = new Sito({
    telegram,
    porta: {
      async pubblica(contenuto) {
        if (oltre.fallisce?.()) throw new ErroreGitHub("GitHub non è raggiungibile");
        pubblicate.push(JSON.parse(contenuto));
      },
      async pubblicaStorico(contenuto) {
        if (oltre.storicoFallisce?.()) throw new ErroreGitHub("GitHub non è raggiungibile");
        storici.push(JSON.parse(contenuto));
      },
    },
    giorniPassati: oltre.giorniPassati,
    report: oltre.report,
    salute: oltre.salute,
    segnaStrategie: oltre.segnaStrategie,
    riassunto: riassuntoFinto,
    fileCodici,
    email: oltre.email,
    azioni: oltre.azioni,
    pagina: oltre.pagina,
    indirizzo: "https://utente.github.io/risultati/",
    adesso: () => adesso,
    fuso: "Europe/Rome",
    // codici diversi a ogni richiesta, ma ripetibili
    casuale: (n) => new Uint8Array(n).fill(++byte),
    di: (riga) => righe.push(riga),
  });
  return { sito, mandati, pubblicate, storici, righe, fileCodici, cartella, avanza: (ms: number) => (adesso += ms), ultima: () => pubblicate.at(-1)! };
}

describe("La busta", () => {
  test("si apre solo col codice giusto, e dentro c'è il riassunto e la sua scadenza", async () => {
    const dati = riassuntoFinto();
    const codici: Codice[] = [
      { codice: "A".repeat(22), fino: INIZIO + 30 * MINUTO, creato: INIZIO },
      { codice: "b".repeat(22), fino: INIZIO + 60 * MINUTO, creato: INIZIO },
    ];
    const busta = await chiudiInBusta(dati, codici, INIZIO);
    expect(JSON.stringify(busta)).not.toContain("ENI.MI");
    expect(await apri(busta, "A".repeat(22))).toEqual({ dati, fino: INIZIO + 30 * MINUTO });
    expect((await apri(busta, "b".repeat(22)))?.fino).toBe(INIZIO + 60 * MINUTO);
    expect(await apri(busta, "C".repeat(22))).toBeNull();
    // ogni volta una chiave nuova: la stessa busta rifatta non somiglia alla prima
    const di_nuovo = await chiudiInBusta(dati, codici, INIZIO);
    expect(di_nuovo.dati).not.toBe(busta.dati);
  });

  test("senza codici aperti non porta dati: è vuota", async () => {
    const busta = await chiudiInBusta(riassuntoFinto(), [], INIZIO);
    expect(busta).toEqual({ v: 1, pubblicato: INIZIO, chiavi: [], iv: null, dati: null });
    expect(await apri(busta, "A".repeat(22))).toBeNull();
  });
});

describe("I giorni passati", () => {
  /** Una piattaforma finta: per ogni desk i giorni registrati, e per ogni giorno un'operazione. */
  function piattaformaFinta(giorni: Record<string, string[]>) {
    const lette: string[] = [];
    return {
      lette,
      panoramica: () => ({
        desk: Object.entries(giorni).map(([id, g]) => ({ id, ambiti: [{ id: "automatica", nome: "prova", giorni: g }], diretta: g.length ? { ambito: "automatica", giorno: g.at(-1)! } : null })),
      }),
      giornata(desk: string, ambito: string, giorno: string): GiornataPiattaforma {
        lette.push(`${desk}/${ambito}/${giorno}`);
        const t = Date.parse(`${giorno}T10:00:00Z`);
        return {
          desk,
          ambito,
          giorno,
          totale: 3,
          fuso: "Europe/Rome",
          apertura: "09:05",
          chiusura: "17:25",
          titoli: ["ENI.MI"],
          barre: {},
          ultimi: {},
          stato: null,
          curva: [
            [t, 0],
            [t + 60 * MINUTO, 1.5],
          ],
          eventi: [
            { t: t - MINUTO, ruolo: "sistema", tipo: "giornata", titolo: null, testo: "", dati: { saldo: 1000, posizioni: [] } },
            { t, ruolo: "esecutore", tipo: "registrata", titolo: "ENI.MI", testo: "", dati: { saldo: 860, posizioni: [{ titolo: "ENI.MI", quantita: 10, prezzoCarico: 14, apertaAlle: t }], movimento: { ts: t, titolo: "ENI.MI", lato: "buy", quantita: 10, prezzo: 14, risultato: null } } },
            { t: t + 60 * MINUTO, ruolo: "esecutore", tipo: "registrata", titolo: "ENI.MI", testo: "", dati: { saldo: 1001.5, posizioni: [], movimento: { ts: t + 60 * MINUTO, titolo: "ENI.MI", lato: "sell", quantita: 10, prezzo: 14.15, risultato: 1.5, motivo: "obiettivo" } } },
          ],
        } as unknown as GiornataPiattaforma;
      },
    };
  }

  test("i giorni della prova che si vede, tranne quello in alto, dal più recente; e li legge solo se servono", () => {
    const p = piattaformaFinta({ milano: ["2026-12-09", "2026-12-10", "2026-12-11"], nasdaq: [] });
    const { firma, leggi } = giorniPassati(p);
    expect(firma).toBe("milano:automatica:2026-12-10,2026-12-09;nasdaq::");
    expect(p.lette).toHaveLength(0);
    const storico = leggi();
    expect(storico.desk.map((d) => [d.id, d.giornate.map((g) => g.giorno)])).toEqual([
      ["milano", ["2026-12-10", "2026-12-09"]],
      ["nasdaq", []],
    ]);
    const g = storico.desk[0]!.giornate[0]!;
    expect(g.curva).toHaveLength(2);
    expect(g.chiuse).toBe(1);
    expect(JSON.stringify(g)).not.toContain('"prezzo"');
    // al massimo quanti se ne chiedono
    expect(giorniPassati(piattaformaFinta({ milano: ["2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11"] }), 2).firma).toBe("milano:automatica:2026-12-10,2026-12-09");
  });

  test("il file si apre con la chiave dei dati, nella pagina; un'altra chiave non apre niente", async () => {
    const k = crypto.getRandomValues(new Uint8Array(32));
    const dati = { desk: [{ id: "milano", giornate: [] }] };
    const busta = await chiudiStorico(dati, k);
    expect(JSON.stringify(busta)).not.toContain("milano");
    expect(await apriStorico(busta, Buffer.from(k).toString("base64"))).toEqual(dati);
    expect(await apriStorico(busta, Buffer.from(new Uint8Array(32)).toString("base64"))).toBeNull();
  });

  test("si scrive solo quando arriva un giorno nuovo, ogni volta con una chiave nuova che viaggia nei dati", async () => {
    let giorni = ["2026-12-10", "2026-12-11"];
    let giu = false;
    const b = banco({ giorniPassati: () => giorniPassati(piattaformaFinta({ milano: giorni })), storicoFallisce: () => giu });
    // senza link aperti non si scrive niente
    await b.sito.giro();
    expect(b.storici).toHaveLength(0);
    await b.sito.comando("/codice");
    const codice = codiceDalTesto(b.mandati[0]!)!;
    expect(b.storici).toHaveLength(1);
    const k1 = (await apri(b.ultima(), codice))!.dati.storico.k;
    expect((await apriStorico(b.storici[0]!, k1)).desk[0].giornate.map((g: { giorno: string }) => g.giorno)).toEqual(["2026-12-10"]);
    // gli aggiornamenti di ogni due minuti non lo riscrivono
    b.avanza(3 * MINUTO);
    await b.sito.giro();
    expect(b.pubblicate.length).toBeGreaterThan(1);
    expect(b.storici).toHaveLength(1);
    expect((await apri(b.ultima(), codice))!.dati.storico.k).toBe(k1);
    // un giorno nuovo: chiave nuova, e la vecchia non apre il file nuovo
    giorni = [...giorni, "2026-12-14"];
    b.avanza(3 * MINUTO);
    await b.sito.giro();
    expect(b.storici).toHaveLength(2);
    const k2 = (await apri(b.ultima(), codice))!.dati.storico.k;
    expect(k2).not.toBe(k1);
    expect(await apriStorico(b.storici[1]!, k1)).toBeNull();
    expect((await apriStorico(b.storici[1]!, k2)).desk[0].giornate).toHaveLength(2);
    // se GitHub non prende il file nuovo, resta quello di prima con la sua chiave, e i dati vanno lo stesso
    giu = true;
    giorni = [...giorni, "2026-12-15"];
    b.avanza(3 * MINUTO);
    const prima = b.pubblicate.length;
    await b.sito.giro();
    expect(b.pubblicate.length).toBe(prima + 1);
    expect((await apri(b.ultima(), codice))!.dati.storico.k).toBe(k2);
    giu = false;
    b.avanza(3 * MINUTO);
    await b.sito.giro();
    expect(b.storici).toHaveLength(3);
    expect((await apri(b.ultima(), codice))!.dati.storico.k).not.toBe(k2);
  });
});

describe("La schermata Azioni sul sito", () => {
  /** Una schermata della piattaforma: un'entrata coi suoi passi, una mossa non presa e le barre di un titolo. */
  function schermata(giorno = "2026-12-11"): AzioniPiattaforma {
    const t = Date.parse(`${giorno}T08:31:00Z`);
    return {
      desk: "milano",
      nome: "Milano",
      valuta: "EUR",
      ambito: "automatica",
      giorno,
      fuso: "Europe/Rome",
      apertura: "09:00",
      chiusura: "17:30",
      seduta: { da: t - 31 * MINUTO, a: t + 509 * MINUTO },
      scelta: { alle: "09:31", posti: 7 },
      giorni: ["2026-12-10", giorno],
      stesseRegole: true,
      conti: {
        giorno: { risultato: 4.2, operazioni: 1, vinte: 1, aperte: 0 },
        cinque: { risultato: 9, operazioni: 6, vinte: 4 },
        regole: { risultato: 12, operazioni: 9, vinte: 5 },
      } as AzioniPiattaforma["conti"],
      entrate: [
        {
          titolo: "ENI.MI",
          verso: "long",
          regola: "slancio",
          quantita: 30,
          entrata: 14.2,
          dalle: t,
          uscita: 14.34,
          alle: t + 40 * MINUTO,
          motivo: "obiettivo",
          risultato: 4.2,
          percento: 0.99,
          aperta: false,
          stop: 14.05,
          obiettivo: 14.34,
          deciso: t,
          passi: [
            { t, ruolo: "tecnico", tipo: "segnale", testo: "ENI.MI ultimo 14,1987: sopra" },
            { t: t + 40 * MINUTO, ruolo: "esecutore", tipo: "registrata", testo: "venduto a 14,34" },
          ],
          dopo: { ancora: { percento: 0.4, t: t + 90 * MINUTO }, chiusura: { t: t + 509 * MINUTO, dallApertura: 1.2, dallUscita: 0.2 }, seRimasto: { alle: t + 509 * MINUTO, risultato: 6, percento: 1.4 } },
          slancio: { movimento: 0.008, posto: 1 },
        },
      ],
      mancate: [
        { titolo: "STLAM.MI", verso: "short", percento: -2.1, partenza: t + 60 * MINUTO, soglia: t + 120 * MINUTO, daSoglia: 0.6, codice: "scelta", perche: "non tra i 7 alle 09:31", slancio: { movimento: -0.006, posto: 9 } },
      ],
      soglia: 1.5,
      dopoPrimaOra: { ora: "10:00", dopo: 1, totale: 1 },
      storia: { giornate: 2, mosse: 3, dopo: 2, prima: 1, prese: 1 },
      titolo: "ENI.MI",
      barre: [[t, 14.1987, 14.25, 14.18, 14.2213, 5000]],
    };
  }

  test("i conti, le entrate e le mosse non prese ci sono; le barre della fonte e i testi del registro no", () => {
    const a = azioniSito(schermata())!;
    expect(a).toMatchObject({ giorno: "2026-12-11", apertura: "09:00", chiusura: "17:30", scelta: { alle: "09:31", posti: 7 }, soglia: 1.5, stesseRegole: true });
    expect(a.conti.giorno.risultato).toBe(4.2);
    expect(a.seduta.a).toBeGreaterThan(a.seduta.da);
    const e = a.entrate[0]!;
    // i prezzi del desk restano, come nelle operazioni del sito
    expect(e).toMatchObject({ titolo: "ENI.MI", entrata: 14.2, uscita: 14.34, stop: 14.05, obiettivo: 14.34, percento: 0.99 });
    // dei passi solo l'ora e chi
    expect(e.passi).toEqual([
      [Date.parse("2026-12-11T08:31:00Z"), "tecnico/segnale"],
      [Date.parse("2026-12-11T09:11:00Z"), "esecutore/registrata"],
    ]);
    expect(a.mancate[0]).toMatchObject({ titolo: "STLAM.MI", codice: "scelta", percento: -2.1 });
    expect("barre" in a).toBe(false);
    expect("titolo" in a).toBe(false);
    expect("giorni" in a).toBe(false);
    const testo = JSON.stringify(a);
    for (const prezzoFonte of ["14.1987", "14.2213", "14,1987", "venduto"]) expect(testo).not.toContain(prezzoFonte);
    expect(azioniSito(null)).toBeNull();
  });

  test("senza giorno o se la piattaforma si inceppa: niente schermata, e il resto va avanti", () => {
    const p = { azioni: (_d: string, _a: string, g: string) => schermata(g) };
    expect(azioniDelDesk(p, "milano", "automatica", "2026-12-11")?.giorno).toBe("2026-12-11");
    expect(azioniDelDesk(p, "milano", null, "2026-12-11")).toBeNull();
    expect(azioniDelDesk(p, "milano", "automatica", null)).toBeNull();
    expect(
      azioniDelDesk(
        {
          azioni: () => {
            throw new Error("rotto");
          },
        },
        "milano",
        "automatica",
        "2026-12-11",
      ),
    ).toBeNull();
  });

  test("la pagina ha la schermata Azioni (tasto A), disegnata solo con testo e senza chiedere niente a nessuno", () => {
    expect(PAGINA).toContain('<main class="vista" id="vistaAzioni" hidden></main>');
    expect(PAGINA).toContain('data-vai="azioni"');
    expect(PAGINA).toContain('else if (k === "a") vaiVista("azioni");');
    const blocco = PAGINA.split("// ───────────────────────────── Azioni")[1]!.split("// ───────────────────────────── le schermate")[0]!;
    // come la piattaforma di prima: un desk e una giornata alla volta, a sinistra le voci, a destra il grafico e i passi
    expect(blocco).toContain("function azDisegna()");
    // le barre le chiede solo il PC, alla piattaforma sullo stesso computer: il sito non chiede niente di nuovo
    expect(blocco).toContain('if (!SUL_PC || VISTA !== "azioni"');
    expect(blocco.match(/prendiDalPc\(/g)).toHaveLength(1);
    // il grafico del sito si fa senza barre: le ore e i prezzi delle operazioni del desk
    expect(blocco.split("function azSenzaCandele")[1]).not.toContain("barre");
    // i titoli e i perché arrivano dal PC: entrano solo come testo
    for (const vietato of ["innerHTML", "insertAdjacentHTML", "document.write", "fetch(", "XMLHttpRequest", "eval("]) expect(blocco).not.toContain(vietato);
    expect(PAGINA.match(/innerHTML/g)).toHaveLength(2);
  });

  test("la variazione di ogni candela: sulla chiusura di quella prima, niente per la prima e niente quando fa 0,00%", () => {
    const corpo = PAGINA.split("function azVariazione(tutte, i) {")[1]!.split("\n}\n")[0]!;
    const pct = (x: number) => `${x > 0 ? "+" : "−"}${Math.abs(x).toFixed(2).replace(".", ",")}%`;
    const azVariazione = new Function("pct", `return (tutte, i) => {${corpo}\n};`)(pct) as (t: { c: number }[], i: number) => string;
    const candele = [100, 100.83, 100.83, 100.834, 100.33, 100.339].map((c) => ({ c }));
    expect(candele.map((_, i) => azVariazione(candele, i))).toEqual(["", "+0,83%", "", "", "−0,50%", "+0,01%"]);
    // sul sito web le candele non ci sono, e quindi nemmeno questi numeri
    expect(PAGINA.split("function azSenzaCandele")[1]).not.toContain("azVariazioni(");
  });

  test("anche i giorni passati hanno la loro schermata, senza barre", () => {
    const p = {
      panoramica: () => ({ desk: [{ id: "milano", ambiti: [{ id: "automatica", nome: "prova", giorni: ["2026-12-10", "2026-12-11"] }], diretta: { ambito: "automatica", giorno: "2026-12-11" } }] }),
      giornata: (desk: string, ambito: string, giorno: string) =>
        ({ desk, ambito, giorno, totale: 0, fuso: "Europe/Rome", apertura: "09:00", chiusura: "17:30", titoli: [], barre: {}, ultimi: {}, stato: null, curva: [], eventi: [] }) as unknown as GiornataPiattaforma,
      azioni: (_d: string, _a: string, g: string) => schermata(g),
    } as unknown as Parameters<typeof giorniPassati>[0];
    const g = giorniPassati(p).leggi().desk[0]!.giornate[0]!;
    expect(g.giorno).toBe("2026-12-10");
    expect(g.azioni?.giorno).toBe("2026-12-10");
    expect(g.azioni?.entrate).toHaveLength(1);
    expect(JSON.stringify(g)).not.toContain("14.1987");
  });
});

describe("Il riassunto", () => {
  test("i conti ci sono; il tasto per chiudere e gli ultimi prezzi della fonte no", () => {
    const r = riassuntoFinto();
    const m = r.desk[0]!;
    expect(m.risultato).toEqual({ totale: 3.5, incassato: 2, inCorso: 1.5 });
    expect(m.posizioni[0]).toMatchObject({ titolo: "ENI.MI", carico: 14.2, risultato: 1.5, percento: 1.06 });
    expect("prezzo" in m.posizioni[0]!).toBe(false);
    expect("t" in m.posizioni[0]!).toBe(false);
    expect("chiusura" in m).toBe(false);
    expect("ultimoPrezzo" in m).toBe(false);
    expect(JSON.stringify(r)).not.toContain("14.35");
    // le giornate dalla più recente; tutta la prova: l'incassato di ogni giornata più quello che fanno le aperte
    expect(m.giornate.map((g) => g.giorno)).toEqual(["2026-12-14", "2026-12-11"]);
    expect(m.tutta).toEqual({ giornate: 2, risultato: 2.25, chiuse: 5, vinte: 2 });
    expect(r.desk[1]!.tutta).toEqual({ giornate: 0, risultato: 1.5, chiuse: 0, vinte: 0 });
  });
});

describe("Il bot del sito", () => {
  test("capisce i comandi, anche scritti alla buona", () => {
    expect(leggiComando("/codice")).toEqual({ tipo: "codice" });
    expect(leggiComando("codice")).toEqual({ tipo: "codice" });
    expect(leggiComando("/codice@IlMioBot")).toEqual({ tipo: "codice" });
    // la durata non si sceglie più: un numero scritto per abitudine non cambia niente
    expect(leggiComando("/codice 60")).toEqual({ tipo: "codice" });
    expect(leggiComando("/codice 24h")).toEqual({ tipo: "codice" });
    expect(leggiComando("/email")).toEqual({ tipo: "email" });
    expect(leggiComando("Email")).toEqual({ tipo: "email" });
    expect(leggiComando("/mail@IlMioBot")).toEqual({ tipo: "email" });
    // i link ogni 15 minuti non ci sono più
    expect(leggiComando("/ogni15")).toEqual({ tipo: "aiuto", capito: false });
    // ogni comando del menu di Telegram il bot lo capisce
    for (const { command } of COMANDI_DEL_MENU) expect(leggiComando(`/${command}`).tipo).toBe(command);
    expect(leggiComando("/basta")).toEqual({ tipo: "basta" });
    expect(leggiComando("/stato")).toEqual({ tipo: "stato" });
    expect(leggiComando("/start")).toEqual({ tipo: "aiuto", capito: true });
    expect(leggiComando("ciao")).toEqual({ tipo: "aiuto", capito: false });
  });

  test("Londra non c'è più: /londra riceve l'aiuto, e il menu non la nomina", () => {
    expect(leggiComando("/londra")).toEqual({ tipo: "aiuto", capito: false });
    expect(JSON.stringify(COMANDI_DEL_MENU).toLowerCase()).not.toContain("londra");
  });

  test("nei dati va la versione della pagina, se il sito la conosce", async () => {
    const b = banco({ pagina: "abc123def456" });
    await b.sito.comando("/codice");
    expect((await apri(b.ultima(), codiceDalTesto(b.mandati[0]!)!))?.dati.pagina).toBe("abc123def456");
    const senza = banco();
    await senza.sito.comando("/codice");
    expect((await apri(senza.ultima(), codiceDalTesto(senza.mandati[0]!)!))?.dati.pagina).toBeUndefined();
  });

  test("/codice: un link nuovo che apre il sito, con l'ora in cui muore", async () => {
    const b = banco();
    await b.sito.comando("/codice");
    expect(b.mandati).toHaveLength(1);
    expect(b.mandati[0]).toContain("vale fino alle 20:00 (cinque ore)");
    expect(b.mandati[0]).toContain("https://utente.github.io/risultati/#");
    const codice = codiceDalTesto(b.mandati[0]!)!;
    const aperta = await apri(b.ultima(), codice);
    expect(aperta?.fino).toBe(INIZIO + 5 * 60 * MINUTO);
    expect(DURATA_LINK_MS).toBe(5 * 60 * MINUTO);
    expect(aperta?.dati.desk[0].nome).toBe("Milano");
    // il codice sta in un file leggibile solo da me
    expect(statSync(b.fileCodici).mode & 0o777).toBe(0o600);

    await b.sito.comando("/codice 24h");
    const secondo = codiceDalTesto(b.mandati[1]!)!;
    expect(secondo).not.toBe(codice);
    expect(b.mandati[1]).toContain("(cinque ore)");
    // tutti e due aprono la busta nuova
    expect(await apri(b.ultima(), codice)).not.toBeNull();
    expect(await apri(b.ultima(), secondo)).not.toBeNull();
  });

  test("nessun link vale più di cinque ore, neanche uno di prima che durava 24 ore", async () => {
    const b = banco();
    salvaCodici([{ codice: "A".repeat(22), fino: INIZIO + 24 * 60 * MINUTO, creato: INIZIO - 30 * MINUTO }], b.fileCodici);
    expect(codiciValidi(INIZIO, b.fileCodici)).toEqual([{ codice: "A".repeat(22), creato: INIZIO - 30 * MINUTO, fino: INIZIO + 270 * MINUTO }]);
    await b.sito.giro();
    expect((await apri(b.ultima(), "A".repeat(22)))?.fino).toBe(INIZIO + 270 * MINUTO);
    b.avanza(270 * MINUTO);
    await b.sito.giro();
    expect(b.ultima().chiavi).toEqual([]);
    expect(await apri(b.ultima(), "A".repeat(22))).toBeNull();
  });

  test("un link scaduto non apre quello che si pubblica dopo; quando muore l'ultimo resta la busta vuota", async () => {
    const b = banco();
    await b.sito.comando("/codice");
    const codice = codiceDalTesto(b.mandati[0]!)!;
    const quante = b.pubblicate.length;
    b.avanza(MINUTO);
    await b.sito.giro();
    expect(b.pubblicate).toHaveLength(quante); // niente di nuovo prima dei due minuti
    b.avanza(MINUTO);
    await b.sito.giro();
    expect(b.pubblicate).toHaveLength(quante + 1);
    expect(await apri(b.ultima(), codice)).not.toBeNull();
    b.avanza(5 * 60 * MINUTO - 2 * MINUTO - 1);
    await b.sito.giro();
    expect(await apri(b.ultima(), codice)).not.toBeNull();
    b.avanza(1);
    await b.sito.giro();
    expect(b.ultima().chiavi).toEqual([]);
    expect(b.ultima().dati).toBeNull();
    expect(await apri(b.ultima(), codice)).toBeNull();
    // senza link aperti non si pubblica più niente
    const dopo = b.pubblicate.length;
    b.avanza(10 * MINUTO);
    await b.sito.giro();
    expect(b.pubblicate).toHaveLength(dopo);
  });

  test("/basta chiude subito tutti i link", async () => {
    const b = banco();
    await b.sito.comando("/codice");
    await b.sito.comando("/codice 60");
    await b.sito.comando("/basta");
    expect(b.mandati.at(-1)).toContain("Chiusi 2 link");
    expect(b.ultima().chiavi).toEqual([]);
    expect(codiciValidi(INIZIO, b.fileCodici)).toEqual([]);
    await b.sito.comando("/stato");
    expect(b.mandati.at(-1)).toContain("Nessun link aperto");
  });

  test("i link chiusi dal PC («bun run sito basta») spariscono al giro dopo", async () => {
    const b = banco();
    await b.sito.comando("/codice");
    salvaCodici([], b.fileCodici);
    await b.sito.giro();
    expect(b.ultima().chiavi).toEqual([]);
  });

  test("oltre dieci link aperti non ne apre altri", async () => {
    const b = banco();
    for (let i = 0; i < LINK_AL_MASSIMO; i++) await b.sito.comando("/codice");
    await b.sito.comando("/codice");
    expect(b.mandati.at(-1)).toContain(`Ci sono già ${LINK_AL_MASSIMO} link aperti`);
    expect(codiciValidi(INIZIO, b.fileCodici)).toHaveLength(LINK_AL_MASSIMO);
  });

  test("se GitHub non risponde lo dice una volta sola, e quando torna lo dice", async () => {
    let giu = true;
    const b = banco({ fallisce: () => giu });
    await b.sito.comando("/codice");
    expect(b.mandati[0]).toContain("GitHub adesso non risponde");
    for (let i = 0; i < 4; i++) {
      b.avanza(30_000);
      await b.sito.giro();
    }
    const avvisi = b.mandati.filter((m) => m.startsWith("⚠️ Il sito non si aggiorna"));
    expect(avvisi).toEqual(["⚠️ Il sito non si aggiorna: GitHub non è raggiungibile. Riprovo da solo ogni 30 secondi."]);
    giu = false;
    b.avanza(30_000);
    await b.sito.giro();
    expect(b.mandati.at(-1)).toBe("✅ Il sito si aggiorna di nuovo.");
    expect(await apri(b.ultima(), codiceDalTesto(b.mandati[0]!)!)).not.toBeNull();
  });

  test("/email: un link nuovo arriva all'indirizzo preparato; su Telegram solo la conferma, senza il link", async () => {
    const email: { oggetto: string; testo: string; html: string }[] = [];
    const b = banco({
      email: {
        a: () => "rossi.mario@example.com",
        manda: async (oggetto, testo, html) => {
          email.push({ oggetto, testo, html });
          return true;
        },
      },
    });
    await b.sito.comando("/codice");
    expect(email).toHaveLength(0);
    await b.sito.comando("/email");
    expect(email).toHaveLength(1);
    const link = codiceDalTesto(email[0]!.testo)!;
    expect(email[0]!.oggetto).toBe(OGGETTO_EMAIL);
    expect(email[0]!.testo).toContain("vale fino alle 20:00 (cinque ore)");
    expect(email[0]!.testo).toContain(`https://utente.github.io/risultati/#${link}`);
    expect(email[0]!.html).toContain(`href="https://utente.github.io/risultati/#${link}"`);
    expect(email[0]!.testo).toContain("/basta");
    expect((await apri(b.ultima(), link))?.fino).toBe(INIZIO + 5 * 60 * MINUTO);
    expect(b.mandati.at(-1)).toBe("📧 Link nuovo mandato per email a r•••@example.com: vale fino alle 20:00 (cinque ore). Per chiuderlo prima: /basta");
    expect(b.mandati.at(-1)).not.toContain(link);
    expect(nascosto("io@gmail.com")).toBe("i•••@gmail.com");
    await b.sito.comando("/stato");
    expect(b.mandati.at(-1)).toContain("Link aperti: 2");
    // /basta chiude anche quello dell'email
    await b.sito.comando("/basta");
    expect(await apri(b.ultima(), link)).toBeNull();
  });

  test("/email senza email preparata: lo dice, e non apre nessun link", async () => {
    const senza = banco({ email: { a: () => null, manda: async () => false } });
    await senza.sito.comando("/email");
    expect(senza.mandati).toEqual(["L'email non è preparata: sul PC «bun run sito email» (una volta sola). Intanto /codice ti manda il link qui."]);
    expect(codiciValidi(INIZIO, senza.fileCodici)).toEqual([]);
    expect(senza.pubblicate).toHaveLength(0);
    const vecchio = banco();
    await vecchio.sito.comando("/email");
    expect(vecchio.mandati[0]).toContain("L'email non è preparata");
  });

  test("se l'email non parte il link si chiude subito, e il bot dice perché senza mostrare segreti", async () => {
    const b = banco({
      email: {
        a: () => "io@example.com",
        manda: async () => {
          throw new ErrorePosta("il server della posta (smtp.gmail.com) non si raggiunge: c'è la rete?");
        },
      },
    });
    await b.sito.comando("/email");
    expect(b.mandati).toEqual(["⚠️ L'email non è partita: il server della posta (smtp.gmail.com) non si raggiunge: c'è la rete? Il link l'ho già chiuso. Riprova con /email, oppure /codice per averlo qui."]);
    expect(codiciValidi(INIZIO, b.fileCodici)).toEqual([]);
    expect(b.ultima().chiavi).toEqual([]);
    // un errore imprevisto non mostra cosa c'è dentro
    const strano = banco({
      email: {
        a: () => "io@example.com",
        manda: async () => {
          throw new Error("dettagli interni con password abcdefghijklmnop");
        },
      },
    });
    await strano.sito.comando("/email");
    expect(strano.mandati[0]).toContain("errore imprevisto");
    expect(strano.mandati.join()).not.toContain("abcdefghijklmnop");
  });

  test("appena acceso pubblica la busta vuota una volta: un link di prima di spegnerlo che è scaduto non resta aperto", async () => {
    const b = banco();
    salvaCodici([{ codice: "A".repeat(22), fino: INIZIO - MINUTO, creato: INIZIO - 31 * MINUTO }], b.fileCodici);
    await b.sito.giro();
    expect(b.pubblicate).toHaveLength(1);
    expect(b.ultima().chiavi).toEqual([]);
    await b.sito.giro();
    expect(b.pubblicate).toHaveLength(1);
  });

  test("dei codici salvati conta solo quello che ha la forma giusta ed è vivo", () => {
    const cartella = cartellaNuova();
    const file = join(cartella, "codici.json");
    writeFileSync(file, JSON.stringify([{ codice: "corto", fino: INIZIO + MINUTO, creato: INIZIO }, { codice: "A".repeat(22), fino: INIZIO + MINUTO, creato: INIZIO }, { codice: "B".repeat(22), fino: INIZIO - 1, creato: INIZIO }, null]));
    expect(codiciValidi(INIZIO, file).map((c) => c.codice)).toEqual(["A".repeat(22)]);
    writeFileSync(file, "rovinato");
    expect(codiciValidi(INIZIO, file)).toEqual([]);
    expect(codiciValidi(INIZIO, join(cartella, "manca.json"))).toEqual([]);
  });

  test("la chat: prende l'ultima chat privata e segna i messaggi come letti", async () => {
    const chiamate: [string, Record<string, unknown>][] = [];
    const chiama = async (metodo: string, p: Record<string, unknown>) => {
      chiamate.push([metodo, p]);
      return p.offset ? [] : [{ update_id: 7, message: { chat: { id: 111, type: "private" } } }, { update_id: 8, message: { chat: { id: -5, type: "group" } } }];
    };
    expect(await aspettaChat(chiama, 1)).toBe("111");
    expect(chiamate.at(-1)).toEqual(["getUpdates", { offset: 8, timeout: 0 }]);
    expect(await aspettaChat(async () => [], 1)).toBeNull();
    // un guasto non si spaccia per «non è arrivato niente»
    const { ErroreTelegram } = await import("../src/telegram.ts");
    await expect(aspettaChat(async () => { throw new ErroreTelegram("Conflict: terminated by other getUpdates request", 0, 409); }, 1)).rejects.toThrow("bun run sito spegni");
    await expect(aspettaChat(async () => { throw new ErroreTelegram("Telegram non è raggiungibile"); }, 1)).rejects.toThrow("Telegram non risponde");
  });
});

describe("I tasti del sito, attraverso il bot", () => {
  test("i carichi che scrive la pagina il bot li legge uguali; le maiuscole contano, e uno storto non vale niente", () => {
    expect(tasti.caricoChiudi("milano", null)).toBe("c-milano");
    expect(leggiComando("/start c-milano")).toEqual({ tipo: "chiudi", desk: "milano", titolo: null });
    for (const titolo of ["ENI.MI", "AAPL", "BRK-B", "STLAM.MI", "A2A.MI"]) {
      const carico = tasti.caricoChiudi("nasdaq", titolo);
      expect(carico).toMatch(/^[A-Za-z0-9_-]{1,64}$/);
      expect(leggiComando(`/start ${carico}`)).toEqual({ tipo: "chiudi", desk: "nasdaq", titolo });
    }
    const scelta = { ingresso: "segue-1.5-dopo-30", uscita: "A15", modo: "short" };
    const carico = tasti.caricoRegole("milano", scelta);
    expect(carico.length).toBeLessThanOrEqual(64);
    expect(leggiComando(`/start ${carico}`)).toEqual({ tipo: "regole", desk: "milano", cambio: { tipo: "scelta", ...scelta } });
    expect(leggiComando(`/start@IlMioBot ${tasti.caricoRegole("nasdaq", "indietro")}`)).toEqual({ tipo: "regole", desk: "nasdaq", cambio: { tipo: "indietro" } });
    expect(leggiComando(`/start ${tasti.caricoRegole("nasdaq", "annulla")}`)).toEqual({ tipo: "regole", desk: "nasdaq", cambio: "annulla" });
    // tutto in minuscolo (come se l'avesse riscritto qualcuno) non è più lo stesso titolo: non passa
    expect(daSito(tasti.caricoChiudi("milano", "ENI.MI").toLowerCase())).toBeNull();
    expect(daSito("c-milano-Li4vZXRj")).toBeNull(); // «../etc»: non è un titolo
    expect(daSito("c-Milano")).toBeNull();
    expect(daSito("r-milano-x-A-YWJj")).toBeNull();
    expect(leggiComando("/start qualcosa")).toEqual({ tipo: "aiuto", capito: true });
    // il link: solo un nome di bot vero e un carico pulito
    expect(tasti.linkBot("IlMioBot", "c-milano")).toBe("https://t.me/IlMioBot?start=c-milano");
    expect(tasti.linkBot(null, "c-milano")).toBeNull();
    expect(tasti.linkBot("bot/../altro", "c-milano")).toBeNull();
    expect(tasti.linkBot("IlMioBot", "c milano")).toBeNull();
  });

  test("i tasti nuovi: rimettere una copia delle regole, il foglio Excel, e un link chiesto dalla pagina senza link", () => {
    const copia = "2026-12-14T22-30-00-000Z";
    expect(tasti.caricoRegole("milano", { copia })).toBe(`r-milano-k-${copia}`);
    expect(leggiComando(`/start ${tasti.caricoRegole("milano", { copia })}`)).toEqual({ tipo: "regole", desk: "milano", cambio: { tipo: "copia", nome: copia } });
    expect(daSito("r-milano-k-2026-12-14T22-30-00-00Z")).toBeNull();
    expect(daSito("r-milano-k-2026-12-14T22-30-00-0000")).toBeNull();
    expect(daSito("r-milano-k-..%2F..%2FREGOLE")).toBeNull();
    expect(tasti.caricoExcel("nasdaq")).toBe("x-nasdaq");
    expect(leggiComando(`/start ${tasti.caricoExcel("nasdaq")}`)).toEqual({ tipo: "excel", desk: "nasdaq" });
    expect(daSito("x-Nasdaq")).toBeNull();
    for (const t of ["/excel", "excel", "/foglio", "/Excel@IlMioBot"]) expect(leggiComando(t)).toEqual({ tipo: "excel", desk: null });
    expect(leggiComando("/start codice")).toEqual({ tipo: "codice" });
    expect(leggiComando("/start email")).toEqual({ tipo: "email" });
    expect(COMANDI_DEL_MENU.map((c) => c.command)).toContain("excel");
  });

  test("/excel e il tasto Excel: il foglio parte dal bot; se tutto va il bot non aggiunge parole, se no dice cosa", async () => {
    const chiesti: (string | null)[] = [];
    let risposta = "";
    const b = banco({
      azioni: {
        chiudi: () => ({ status: 202, testo: "" }),
        inAttesa: () => false,
        regole: { chiedi: () => "", annulla: () => "", applica: () => [] },
        excel: async (desk) => {
          chiesti.push(desk);
          if (risposta === "rotto") throw new Error("disco pieno");
          return risposta;
        },
      },
    });
    await b.sito.comando("/excel");
    await b.sito.comando(`/start ${tasti.caricoExcel("milano")}`);
    expect(chiesti).toEqual([null, "milano"]);
    expect(b.mandati).toEqual([]);
    risposta = "Nasdaq: ancora nessuna operazione, il foglio sarebbe vuoto.";
    await b.sito.comando("/excel");
    expect(b.mandati).toEqual([risposta]);
    risposta = "rotto";
    await b.sito.comando("/excel");
    expect(b.mandati.at(-1)).toBe("⚠️ Il foglio Excel non è partito: disco pieno.");
    const vecchio = banco();
    await vecchio.sito.comando("/excel");
    expect(vecchio.mandati).toEqual(["Da qui non posso preparare il foglio Excel."]);
  });

  function azioniFinte(esito = { status: 202, testo: "Richiesta mandata al desk Milano: entro un minuto propone di chiudere ENI.MI." }) {
    const chieste: [string, string | null][] = [];
    const regole: string[] = [];
    let inAttesa = true;
    let daMettere: string[] = [];
    const azioni: AzioniSito = {
      chiudi: (desk, titolo) => (chieste.push([desk, titolo]), esito),
      inAttesa: () => inAttesa,
      regole: {
        chiedi: (desk, cambio) => (regole.push(`${desk} ${JSON.stringify(cambio)}`), "📝 Milano, regole nuove: …"),
        annulla: (desk) => (regole.push(`${desk} annulla`), "↩️ Annullato: Milano tiene le regole di adesso."),
        applica: () => {
          const t = daMettere;
          daMettere = [];
          return t;
        },
      },
    };
    return { azioni, chieste, regole, presa: () => (inAttesa = false), daMettere: (t: string[]) => (daMettere = t) };
  }

  test("«Chiudi»: la richiesta va al desk; se non la prende entro tre minuti, il bot lo dice una volta", async () => {
    const a = azioniFinte();
    const b = banco({ azioni: a.azioni });
    await b.sito.comando(`/start ${tasti.caricoChiudi("milano", "ENI.MI")}`);
    expect(a.chieste).toEqual([["milano", "ENI.MI"]]);
    expect(b.mandati.at(-1)).toStartWith("✋ Richiesta mandata al desk Milano: entro un minuto propone di chiudere ENI.MI.");
    b.avanza(ATTESA_PRESA_MS - 1);
    await b.sito.giro();
    expect(b.mandati).toHaveLength(1);
    b.avanza(1);
    await b.sito.giro();
    expect(b.mandati.at(-1)).toContain("⚠️ Il desk non ha ancora preso la richiesta di chiudere ENI.MI");
    expect(b.mandati.at(-1)).toContain("bun run prove riavvia");
    b.avanza(MINUTO);
    await b.sito.giro();
    expect(b.mandati).toHaveLength(2);

    // presa in tempo: nessun avviso
    await b.sito.comando(`/start ${tasti.caricoChiudi("milano", null)}`);
    expect(a.chieste.at(-1)).toEqual(["milano", null]);
    a.presa();
    b.avanza(ATTESA_PRESA_MS);
    await b.sito.giro();
    expect(b.mandati).toHaveLength(3);
  });

  test("«Chiudi» rifiutato (borsa chiusa, desk spento…): il bot dice perché, e non aspetta niente", async () => {
    const a = azioniFinte({ status: 409, testo: "La borsa di Milano adesso è chiusa (è sabato): non si può chiudere niente." });
    const b = banco({ azioni: a.azioni });
    await b.sito.comando(`/start ${tasti.caricoChiudi("milano", "ENI.MI")}`);
    expect(b.mandati).toEqual(["⚠️ La borsa di Milano adesso è chiusa (è sabato): non si può chiudere niente."]);
    b.avanza(ATTESA_PRESA_MS);
    await b.sito.giro();
    expect(b.mandati).toHaveLength(1);
    // senza le azioni (un sito di prima) non si chiede niente a nessuno
    const vecchio = banco();
    await vecchio.sito.comando("/start c-milano");
    expect(vecchio.mandati).toEqual(["Da qui non posso chiedere niente al desk."]);
  });

  test("«Cambia strategia»: il bot gira la scelta, il sito si aggiorna, e quando il cambio si mette lo dice", async () => {
    const a = azioniFinte();
    const b = banco({ azioni: a.azioni });
    await b.sito.comando("/codice");
    const prima = b.mandati.length;
    const pubblicate = b.pubblicate.length;
    await b.sito.comando(`/start ${tasti.caricoRegole("nasdaq", { ingresso: "rottura-60", uscita: "D", modo: "insieme" })}`);
    expect(a.regole).toEqual(['nasdaq {"tipo":"scelta","ingresso":"rottura-60","uscita":"D","modo":"insieme"}']);
    expect(b.mandati.at(-1)).toBe("📝 Milano, regole nuove: …");
    expect(b.pubblicate.length).toBe(pubblicate + 1);
    await b.sito.comando(`/start ${tasti.caricoRegole("nasdaq", "annulla")}`);
    expect(a.regole.at(-1)).toBe("nasdaq annulla");
    // al giro, i cambi che si possono mettere: il testo va su Telegram e il sito si aggiorna subito
    a.daMettere(["✅ Nasdaq: regole cambiate (rottura-60-long, rottura-60-short)."]);
    const dopo = b.pubblicate.length;
    await b.sito.giro();
    expect(b.mandati.at(-1)).toBe("✅ Nasdaq: regole cambiate (rottura-60-long, rottura-60-short).");
    expect(b.mandati.length).toBe(prima + 3);
    expect(b.pubblicate.length).toBe(dopo + 1);
  });
});

describe("GitHub", () => {
  function finto(risposte: Record<string, { stato: number; corpo?: unknown }> = {}) {
    const chiamate: { metodo: string; indirizzo: string; corpo: any; token: string }[] = [];
    const chiama = async (indirizzo: string, init: RequestInit) => {
      const metodo = String(init.method);
      chiamate.push({ metodo, indirizzo, corpo: init.body ? JSON.parse(String(init.body)) : null, token: String((init.headers as Record<string, string>).authorization) });
      const chiave = `${metodo} ${indirizzo.replace("https://api.github.com/repos/utente/risultati", "")}`;
      const r = risposte[chiave] ?? { stato: 200, corpo: { sha: `sha-${chiamate.length}` } };
      return new Response(JSON.stringify(r.corpo ?? {}), { status: r.stato });
    };
    return { chiamate, g: gitHub("utente/risultati", "il-token-segreto", chiama) };
  }

  test("pubblica: un passo senza genitori che prende il posto del ramo «dati»", async () => {
    const { chiamate, g } = finto();
    await g.pubblica('{"v":1}');
    expect(chiamate.map((c) => `${c.metodo} ${c.indirizzo.split("/risultati")[1]}`)).toEqual(["POST /git/trees", "POST /git/commits", "PATCH /git/refs/heads/dati"]);
    expect(chiamate[0]!.corpo.tree).toEqual([{ path: "dati.json", mode: "100644", type: "blob", content: '{"v":1}' }]);
    expect(chiamate[1]!.corpo).toMatchObject({ tree: "sha-1", parents: [] });
    expect(chiamate[2]!.corpo).toEqual({ sha: "sha-2", force: true });
    expect(chiamate[0]!.token).toBe("Bearer il-token-segreto");
  });

  test("la prima volta il ramo «dati» non c'è: lo crea", async () => {
    const { chiamate, g } = finto({ "PATCH /git/refs/heads/dati": { stato: 422, corpo: { message: "Reference does not exist" } } });
    await g.pubblica("{}");
    expect(chiamate.at(-1)).toMatchObject({ metodo: "POST", corpo: { ref: "refs/heads/dati", sha: "sha-2" } });
  });

  test("gli errori si spiegano in parole, e il token non compare mai", async () => {
    for (const [stato, attesa] of [
      [401, "GitHub non riconosce il token"],
      [404, "Contents: Read and write"],
      [409, "è vuoto"],
    ] as const) {
      const { g } = finto({ "POST /git/trees": { stato, corpo: { message: "x" } } });
      const errore = await g.pubblica("{}").catch((e) => e as ErroreGitHub);
      expect(errore).toBeInstanceOf(ErroreGitHub);
      expect((errore as ErroreGitHub).message).toContain(attesa);
      expect((errore as ErroreGitHub).message).not.toContain("il-token-segreto");
    }
    const giu = gitHub("utente/risultati", "il-token-segreto", async () => {
      throw new Error("https://api.github.com con il-token-segreto");
    });
    expect((await giu.pubblica("{}").catch((e) => e as Error)).message).toBe("GitHub non è raggiungibile");
  });

  test("la pagina: col nome del repository dentro, e riscritta solo se è cambiata", async () => {
    const pagina = testoPagina("utente/risultati");
    expect(pagina).toContain('const REPO = "utente/risultati";');
    expect(pagina).not.toContain("__REPO__");
    // la versione: dentro la pagina, e cambia quando cambia la pagina
    expect(versionePagina()).toMatch(/^[0-9a-f]{12}$/);
    expect(pagina).toContain(`const VERSIONE = "${versionePagina()}";`);
    expect(versionePagina("<p>altra</p>")).not.toBe(versionePagina());
    expect(() => testoPagina('x/y"; alert(1); "')).toThrow();
    // la stessa impronta di «git hash-object»
    expect(improntaGit("hello\n")).toBe("ce013625030ba8dba906f756967f9e9ca394464a");

    const scritte: [string, string | Uint8Array, string | null][] = [];
    const g = (impronta: string | null): GitHub => ({
      pubblica: async () => {},
      repository: async () => ({ privato: false }),
      impronta: async () => impronta,
      scrivi: async (percorso, contenuto, sha) => {
        scritte.push([percorso, contenuto, sha]);
      },
    });
    expect(await aggiornaPagina(g(improntaGit(pagina)), "utente/risultati", undefined, [])).toBe(false);
    expect(await aggiornaPagina(g("vecchia"), "utente/risultati", undefined, [])).toBe(true);
    expect(await aggiornaPagina(g(null), "utente/risultati", undefined, [])).toBe(true);
    expect(scritte.map(([p, , sha]) => [p, sha])).toEqual([
      ["index.html", "vecchia"],
      ["index.html", null],
    ]);
  });

  test("accanto alla pagina il manifesto e le icone, per aggiungere il sito alla schermata Home: scritti solo se cambiano", async () => {
    const app = fileDellApp();
    expect(app.map((f) => f.percorso)).toEqual(["manifest.webmanifest", "icona-180.png", "icona-192.png", "icona-512.png"]);
    const manifesto = JSON.parse(app[0]!.contenuto as string);
    expect(manifesto).toMatchObject({ short_name: "Desk", start_url: "./", display: "standalone" });
    expect(manifesto.icons.map((i: { src: string }) => i.src)).toEqual(["icona-192.png", "icona-512.png", "icona-512.png"]);
    // le icone sono PNG veri, della misura che dice il nome
    for (const f of app.slice(1)) {
      const b = f.contenuto as Uint8Array;
      expect([...b.slice(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
      const lato = Number(f.percorso.match(/\d+/)![0]);
      const v = new DataView(b.buffer, b.byteOffset);
      expect([v.getUint32(16), v.getUint32(20)]).toEqual([lato, lato]);
    }
    // la pagina li chiama per nome, e la regola di sicurezza della pagina li lascia caricare
    const pagina = testoPagina("utente/risultati");
    expect(pagina).toContain('<link rel="manifest" href="manifest.webmanifest">');
    expect(pagina).toContain('<link rel="apple-touch-icon" href="icona-180.png">');
    expect(pagina).toContain("manifest-src 'self'");

    const scritte: string[] = [];
    const sul: Record<string, string> = { "icona-180.png": improntaGit(app[1]!.contenuto), "index.html": improntaGit(pagina) };
    const g: GitHub = {
      pubblica: async () => {},
      repository: async () => ({ privato: false }),
      impronta: async (percorso) => sul[percorso] ?? null,
      scrivi: async (percorso) => {
        scritte.push(percorso);
      },
    };
    expect(await aggiornaPagina(g, "utente/risultati")).toBe(false);
    expect(scritte).toEqual(["manifest.webmanifest", "icona-192.png", "icona-512.png"]);
  });
});

describe("Il token di GitHub incollato", () => {
  test("un incolla andato male si riconosce prima di chiedere a GitHub, senza mostrare niente", () => {
    const vero = `github_pat_${"A1b2".repeat(6)}_${"x".repeat(59)}`;
    expect(difettoTokenGitHub(vero)).toBeNull();
    expect(difettoTokenGitHub(`\x1b[200~${vero}\x1b[201~\n`)).toBeNull();
    expect(difettoTokenGitHub(`ghp_${"a".repeat(36)}`)).toBeNull();
    expect(difettoTokenGitHub("")).toContain("Non è arrivato niente");
    // Ctrl+V nel terminale di Linux non incolla: scrive un carattere invisibile
    expect(difettoTokenGitHub("\x16")).toContain("Ctrl+Maiusc+V");
    expect(difettoTokenGitHub("github_pat_ abc")).toContain("spazio");
    const corto = difettoTokenGitHub("sito desk")!;
    expect(corto).toContain("spazio");
    const nome = difettoTokenGitHub("risultati")!;
    expect(nome).toContain("9 caratteri");
    expect(nome).not.toContain("risultati");
  });
});

describe("Il token del bot incollato", () => {
  test("dice cosa è arrivato al posto del token, senza mostrarlo", () => {
    const vero = `123456789:AAF${"x".repeat(32)}`;
    expect(difettoTokenBot(vero)).toBeNull();
    expect(difettoTokenBot(`\x1b[200~${vero}\x1b[201~`)).toBeNull();
    expect(difettoTokenBot("")).toContain("Non è arrivato niente");
    expect(difettoTokenBot("\x16")).toContain("Ctrl+Maiusc+V");
    expect(difettoTokenBot(`github_pat_${"a".repeat(80)}`)).toContain("token di GitHub");
    expect(difettoTokenBot(`Use this token: ${vero}`)).toContain("più del token");
    const strano = difettoTokenBot("risultati_desk_bot")!;
    expect(strano).toContain("18 caratteri");
    expect(strano).not.toContain("risultati_desk_bot");
  });
});

describe("Il repository, i segreti e il servizio", () => {
  test("il repository si scrive come si vuole; l'indirizzo è quello di GitHub Pages", () => {
    expect(repoDa("utente/risultati")).toBe("utente/risultati");
    expect(repoDa("https://github.com/Utente/risultati.git")).toBe("Utente/risultati");
    expect(repoDa("solo-un-nome")).toBeNull();
    expect(repoDa("a/b c")).toBeNull();
    expect(indirizzoDi("Utente/risultati")).toBe("https://utente.github.io/risultati/");
    expect(indirizzoDi("Utente/utente.github.io")).toBe("https://utente.github.io/");
  });

  test("i segreti: un campo alla volta, leggibili solo da me; se manca qualcosa dice quale comando lo mette", () => {
    const file = join(cartellaNuova(), "sito", "segreti.json");
    expect(() => leggiSegretiSito(file)).toThrow("bun run sito github");
    salvaNeiSegreti({ repo: "utente/risultati", github_token: "gh" }, file);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(() => leggiSegretiSito(file)).toThrow("bun run sito bot");
    salvaNeiSegreti({ telegram_token: "1:abc" }, file);
    expect(() => leggiSegretiSito(file)).toThrow("scrivigli una parola");
    salvaNeiSegreti({ telegram_chat_id: "42" }, file);
    expect(leggiSegretiSito(file)).toEqual({ telegram: "1:abc", chat: "42", github: "gh", repo: "utente/risultati", indirizzo: "https://utente.github.io/risultati/" });
    // l'email è facoltativa: c'è solo con l'indirizzo Gmail e la password per le app; riceve lo stesso indirizzo, se non si dice altro
    expect(leggiPosta(file)).toBeNull();
    salvaNeiSegreti({ email_da: "Mittente@Gmail.com", email_password: "abcd efgh ijkl mnop" }, file);
    expect(leggiPosta(file)).toEqual({ server: "smtp.gmail.com", porta: 465, da: "mittente@gmail.com", a: "mittente@gmail.com", password: "abcdefghijklmnop" });
    salvaNeiSegreti({ email_a: "arrivo@example.org" }, file);
    expect(leggiPosta(file)?.a).toBe("arrivo@example.org");
    salvaNeiSegreti({ email_da: "mittente@libero.it" }, file);
    expect(leggiPosta(file)).toBeNull();
    // toglierla toglie anche la password dal file; il resto resta
    salvaNeiSegreti({ email_da: undefined, email_a: undefined, email_password: undefined }, file);
    expect(readFileSync(file, "utf8")).not.toContain("email");
    expect(leggiSegretiSito(file).repo).toBe("utente/risultati");
    expect(leggiPosta(join(cartellaNuova(), "non-c-e.json"))).toBeNull();
    chmodSync(file, 0o644);
    expect(() => leggiSegretiSito(file)).toThrow("chmod 600");
  });

  test("gli indirizzi dell'email si chiedono uno alla volta; uno sbagliato si richiede, Invio da solo vuol dire lo stesso", () => {
    const chiedi = (risposte: (string | null)[]) => {
      const domande: string[] = [];
      const righe: string[] = [];
      const esito = chiediIndirizzi(
        (domanda) => {
          domande.push(domanda);
          return risposte.shift() ?? null;
        },
        (riga) => righe.push(riga),
      );
      return { esito, domande, righe };
    };
    // Invio da solo (prompt dà null o "") = arrivano allo stesso indirizzo
    expect(chiedi([" Nome@Gmail.com ", null]).esito).toEqual({ da: "nome@gmail.com", a: "nome@gmail.com" });
    expect(chiedi(["nome@gmail.com", ""]).esito).toEqual({ da: "nome@gmail.com", a: "nome@gmail.com" });
    const altro = chiedi(["nome@gmail.com", "altro@example.org"]);
    expect(altro.esito).toEqual({ da: "nome@gmail.com", a: "altro@example.org" });
    expect(altro.righe[1]).toContain("Premi solo Invio per riceverle a nome@gmail.com");
    // sbagliati: si richiede, e si dice perché
    const sbagliati = chiedi(["nome gmail.com", "nome@libero.it", "nome@gmail.com", "non va", "altro@example.org"]);
    expect(sbagliati.esito).toEqual({ da: "nome@gmail.com", a: "altro@example.org" });
    expect(sbagliati.righe[1]).toContain("non è un indirizzo email");
    expect(sbagliati.righe[2]).toContain("solo un indirizzo Gmail");
    expect(sbagliati.righe[4]).toContain("«non va» non è un indirizzo email");
    // tre volte niente: ci si ferma
    const niente = chiedi([null, "", "x"]);
    expect(niente.esito).toBeNull();
    expect(niente.domande).toHaveLength(3);
    expect(niente.righe[1]).toContain("Non è arrivato niente");
  });

  test("il servizio lancia il sito, riprova per sempre e non porta segreti", () => {
    const testo = testoUnitaSito({ bun: "/home/io/.bun/bin/bun", progetto: "/home/io/desk-trading", dove: () => null, ambiente: { DESK_SITO_HOME: "/altrove", HOME: "/home/io" } });
    expect(testo).toContain('ExecStart="/home/io/.bun/bin/bun" run src/sito.ts\n');
    expect(testo).toContain("StartLimitIntervalSec=0\n");
    expect(testo).toContain('Environment="DESK_SITO_HOME=/altrove"');
    expect(testo.toLowerCase()).not.toContain("token");
  });
});

describe("Gli avvisi del bot: le prove ferme e il report", () => {
  test("una prova ferma a borsa aperta: dopo cinque minuti il bot lo dice, una volta; quando riparte dice anche quello", async () => {
    let stati: SaluteDesk[] = [];
    const b = banco({ salute: () => stati });
    const ferma = (problema: string | null): SaluteDesk[] => [
      { id: "milano", nome: "Milano", problema },
      { id: "nasdaq", nome: "Nasdaq", problema: null },
    ];
    await b.sito.giro();
    stati = ferma("Fermo da 15 minuti: la prova si è chiusa?");
    await b.sito.giro();
    b.avanza(ATTESA_GUASTO_MS - 1);
    await b.sito.giro();
    expect(b.mandati).toEqual([]);
    b.avanza(1);
    await b.sito.giro();
    expect(b.mandati).toEqual([
      "⚠️ Milano, borsa aperta: Fermo da 15 minuti: la prova si è chiusa? Sul PC «bun run prove stato» dice com'è, «bun run prove accendi» la riaccende. Quando riparte te lo scrivo.",
    ]);
    b.avanza(10 * MINUTO);
    await b.sito.giro();
    expect(b.mandati).toHaveLength(1);
    stati = ferma(null);
    await b.sito.giro();
    expect(b.mandati.at(-1)).toBe("✅ Milano: la prova è di nuovo al lavoro.");
    // un problema di un minuto solo non fa scrivere niente, né all'inizio né alla fine
    stati = ferma("La prova è spenta.");
    await b.sito.giro();
    b.avanza(MINUTO);
    stati = ferma(null);
    await b.sito.giro();
    expect(b.mandati).toHaveLength(2);
  });

  test("se non si vede come stanno le prove, o la strategia non si segna, il sito va avanti lo stesso", async () => {
    let segnate = 0;
    const b = banco({
      salute: () => {
        throw new Error("piattaforma rotta");
      },
      segnaStrategie: () => {
        segnate++;
        throw new Error("disco pieno");
      },
      report: { giro: () => ["📊 Milano · venerdì 11 dicembre — report di fine giornata (SIMULAZIONE)"] },
    });
    await b.sito.giro();
    expect(segnate).toBe(1);
    expect(b.righe).toEqual(["La strategia del giorno non si segna: disco pieno", "Non riesco a vedere come stanno le prove: piattaforma rotta"]);
    // il report arriva lo stesso
    expect(b.mandati).toEqual(["📊 Milano · venerdì 11 dicembre — report di fine giornata (SIMULAZIONE)"]);
  });

  test("la salute delle prove: un problema solo nell'orario del desk a borsa aperta, e solo se la prova è spenta, ferma o senza regole", () => {
    // lunedì 14 dicembre 2026, 15:00 a Milano; il desk lavora dalle 09:05 alle 17:25
    const alle = (ora: string) => Date.parse(`2026-12-14T${ora}:00+01:00`);
    const p = (avviso: EssenzialeDesk["avviso"], aperto = true) => ({
      essenziale: () => ({ ora: 0, desk: [essenziale("milano", { avviso, mercato: { aperto, perche: "" } })] }),
      panoramica: () => ({ desk: [{ id: "milano", fuso: "Europe/Rome", orari: { apertura: "09:05", chiusura: "17:25" } }] }) as unknown as ReturnType<Parameters<typeof saluteProve>[0]["panoramica"]>,
    });
    const ferma: EssenzialeDesk["avviso"] = { tipo: "guasto", testo: "Fermo da 15 minuti: la prova si è chiusa?", codice: "fermo" };
    expect(saluteProve(p(ferma), alle("15:00"))).toEqual([{ id: "milano", nome: "Milano", problema: "Fermo da 15 minuti: la prova si è chiusa?" }]);
    expect(saluteProve(p({ ...ferma, codice: "spento" }), alle("09:05"))[0]!.problema).not.toBeNull();
    expect(saluteProve(p({ ...ferma, codice: "regole" }), alle("17:24"))[0]!.problema).not.toBeNull();
    // fuori orario, a borsa chiusa, o fermata da te (/stop, pausa): niente
    expect(saluteProve(p(ferma), alle("08:59"))[0]!.problema).toBeNull();
    expect(saluteProve(p(ferma), alle("17:25"))[0]!.problema).toBeNull();
    expect(saluteProve(p(ferma, false), alle("15:00"))[0]!.problema).toBeNull();
    expect(saluteProve(p({ ...ferma, codice: "stop" }), alle("15:00"))[0]!.problema).toBeNull();
    expect(saluteProve(p({ ...ferma, codice: "pausa" }), alle("15:00"))[0]!.problema).toBeNull();
    expect(saluteProve(p({ tipo: "vivo", testo: "Al lavoro" }), alle("15:00"))[0]!.problema).toBeNull();
  });
});

describe("La linea del patrimonio e i giorni col report", () => {
  test("il patrimonio di fine giornata, giorno per giorno; dove manca si somma il risultato al giorno prima; l'ultimo è quello di adesso", () => {
    const r = riassuntoDa(
      { ora: INIZIO, desk: [essenziale("milano"), essenziale("nasdaq", { giorno: null as unknown as string, patrimonio: null })] },
      {
        desk: [
          { id: "milano", giornate: [giornata("2026-12-10", -1.25, 3, 1), { ...giornata("2026-12-11", 4, 1, 1), patrimonio: 1010.004 }, giornata("2026-12-14", 2, 2, 1)] },
          { id: "nasdaq", giornate: [giornata("2026-12-11", 5, 1, 1)] },
        ],
      },
    );
    expect(r.desk[0]!.linea).toEqual({
      capitale: 1000,
      giorni: [
        ["2026-12-10", 998.75],
        ["2026-12-11", 1010],
        ["2026-12-14", 1003.5],
      ],
    });
    expect(r.desk[1]!.linea).toEqual({ capitale: 1000, giorni: [["2026-12-11", 1005]] });
  });

  test("ai giorni passati si aggiunge il report e la strategia del giorno; se arriva un report nuovo cambia la firma", () => {
    let nuovi = "a";
    const delGiorno = {
      firma: () => nuovi,
      di: (desk: string, giorno: string) => ({ report: null, strategia: `${desk} ${giorno}` }),
    };
    const t = Date.parse("2026-12-10T10:00:00Z");
    const p = {
      panoramica: () => ({ desk: [{ id: "milano", ambiti: [{ id: "automatica", nome: "prova", giorni: ["2026-12-10", "2026-12-11"] }], diretta: { ambito: "automatica", giorno: "2026-12-11" } }] }),
      giornata: (desk: string, ambito: string, giorno: string) =>
        ({ desk, ambito, giorno, totale: 0, fuso: "Europe/Rome", apertura: "09:05", chiusura: "17:25", titoli: [], barre: {}, ultimi: {}, stato: null, curva: [[t, 0]], eventi: [] }) as unknown as GiornataPiattaforma,
    } as unknown as Parameters<typeof giorniPassati>[0];
    const prima = giorniPassati(p, 10, delGiorno);
    expect(prima.firma).toBe("milano:automatica:2026-12-10|a");
    expect(prima.leggi().desk[0]!.giornate[0]).toMatchObject({ giorno: "2026-12-10", report: null, strategia: "milano 2026-12-10" });
    nuovi = "b";
    expect(giorniPassati(p, 10, delGiorno).firma).not.toBe(prima.firma);
  });
});

describe("Il foglio Excel dal sito", () => {
  function deskConLibro(movimenti: Movimento[] | null) {
    const casa = cartellaNuova();
    const regole = join(casa, "REGOLE.md");
    writeFileSync(regole, REGOLE_PROVA);
    if (movimenti) {
      const a = ambienteDi("replay", "automatica", casa);
      mkdirSync(a.base, { recursive: true });
      writeFileSync(fileSimulato(a), JSON.stringify({ saldo: 10001.5, posizioni: {}, movimenti }));
    }
    return {
      desk: [{ id: "milano", nome: "Milano", casa, regole }],
      panoramica: () => ({ desk: [{ id: "milano", diretta: { ambito: "automatica", giorno: "2026-03-03" } }] }),
      essenziale: () => ({ ora: 0, desk: [{ id: "milano", posizioni: [] }] }),
    } as unknown as Parameters<typeof foglioDelDesk>[0];
  }
  const mov = (n: number, lato: "compra" | "vendi", prezzo: number, risultato: number | null): Movimento => ({
    idOperazione: "g-1",
    idPreparazione: `P-${n}`,
    ts: Date.parse(`2026-03-03T1${4 + n}:00:00Z`),
    titolo: "ALFA",
    lato,
    quantita: 10,
    prezzo,
    importo: 10 * prezzo,
    risultato,
    regola: "gradino",
    motivo: lato === "compra" ? "segnale" : "obiettivo",
    tocco: { ricevutoAlle: 0, idAggiornamento: n },
  });

  test("il foglio della prova che si vede sul sito, letto dal portafoglio di prova senza toccarlo", async () => {
    const p = deskConLibro([mov(0, "compra", 100, null), mov(1, "vendi", 100.15, 1.5)]);
    const prima = readFileSync(fileSimulato(ambienteDi("replay", "automatica", p.desk[0]!.casa)), "utf8");
    const f = foglioDelDesk(p, "milano")!;
    expect(f.nome).toMatch(/^milano-prova-\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(String.fromCharCode(...(f.contenuto as Uint8Array).slice(0, 2))).toBe("PK");
    expect(f.didascalia).toContain("Milano");
    expect(readFileSync(fileSimulato(ambienteDi("replay", "automatica", p.desk[0]!.casa)), "utf8")).toBe(prima);
    const partiti: string[] = [];
    expect(await mandaFogli(p, "milano", async (x) => (partiti.push(x.nome), { partito: true }))).toBe("");
    expect(partiti).toEqual([f.nome]);
    expect(await mandaFogli(p, null, async () => ({ partito: false, perche: "file troppo grande" }))).toBe("Milano: Telegram non ha preso il foglio (file troppo grande).");
    expect(await mandaFogli(p, "tokyo", async () => ({ partito: true }))).toBe("Questo desk non lo conosco.");
  });

  test("senza operazioni non manda un foglio vuoto", async () => {
    for (const p of [deskConLibro(null), deskConLibro([])]) {
      expect(foglioDelDesk(p, "milano")).toBeNull();
      expect(await mandaFogli(p, null, async () => ({ partito: true }))).toBe("Milano: ancora nessuna operazione, il foglio sarebbe vuoto.");
    }
  });
});

describe("La stessa pagina sul PC", () => {
  test("senza repository e coi dati chiesti al computer stesso; tutto il resto uguale", () => {
    const pc = testoPaginaPc();
    const sito = testoPagina("utente/risultati");
    expect(pc).toContain('const REPO = "";');
    expect(pc).toContain("connect-src 'self'");
    expect(pc).not.toContain("api.github.com https://raw");
    expect(pc).toContain(`const VERSIONE = "${versionePagina()}";`);
    // a parte il repository e la regola connect-src, la pagina è la stessa riga per riga
    const diverse = pc.split("\n").filter((riga, i) => riga !== sito.split("\n")[i]);
    expect(diverse).toHaveLength(2);
    expect(() => testoPaginaPc("<p>senza regola</p>")).toThrow();
  });

  test("il nome del bot: il sito lo scrive, la piattaforma lo legge; un nome storto non vale", () => {
    const file = join(cartellaNuova(), "sito", "bot.json");
    expect(leggiBot(file)).toBeNull();
    salvaBot("desk_sito_bot", file);
    expect(leggiBot(file)).toBe("desk_sito_bot");
    salvaBot("no; davvero", file);
    expect(leggiBot(file)).toBe("desk_sito_bot");
    writeFileSync(file, JSON.stringify({ bot: "<script>" }));
    expect(leggiBot(file)).toBeNull();
  });
});

describe("Lo Strategy Lab e il nastro, come sulla piattaforma", () => {
  const giorno = (g: string, risultato: number): StatisticheGiorno => ({
    giorno: g, risultato, aperture: 3, chiuse: 3, vinte: 2, long: { chiuse: 2, risultato: risultato - 1 }, short: { chiuse: 1, risultato: 1 },
    minutiMedi: 42.333, patrimonio: 3000 + risultato, segnali: 9, rifiuti: 1, allarmi: 0,
  });
  test("lo Strategy Lab: la prova, le regole, i limiti, le giornate e lo studio; senza regole niente", () => {
    const lab = labDi({
      id: "milano",
      giornate: [giorno("2026-12-17", 12.3456), giorno("2026-12-18", -4)],
      regole: [{ nome: "slancio-30-long", verso: "long", testo: { ingresso: "minuti_da_apertura == 30", stop: "chiusura * 0.99" }, soglia: null }],
      erroreRegole: null,
      titoli: 40,
      capitale: 3000,
      posizioniMassime: 7,
      ambiti: [{ id: "automatica", nome: "Prova automatica", giorni: ["2026-12-17", "2026-12-18"] }],
      diretta: { ambito: "automatica", giorno: "2026-12-18" },
      studio: { quando: 1, righe: ["vinte 60%"] },
    })!;
    expect(lab.prova).toBe("Prova automatica");
    expect(lab.regole).toEqual([{ nome: "slancio-30-long", verso: "long", testo: { ingresso: "minuti_da_apertura == 30", stop: "chiusura * 0.99" } }]);
    expect([lab.titoli, lab.capitale, lab.posizioniMassime]).toEqual([40, 3000, 7]);
    expect(lab.giornate.map((g) => g.giorno)).toEqual(["2026-12-17", "2026-12-18"]);
    expect(lab.giornate[0]).toEqual({ giorno: "2026-12-17", risultato: 12.35, chiuse: 3, vinte: 2, long: { chiuse: 2, risultato: 11.35 }, short: { chiuse: 1, risultato: 1 }, minutiMedi: 42.3, patrimonio: 3012.35, segnali: 9 });
    expect(lab.studio).toEqual({ quando: 1, righe: ["vinte 60%"] });
    expect(labDi({ id: "milano", giornate: [] })).toBeNull();
    expect(labDi(undefined)).toBeNull();
  });
  test("il nastro: sul sito nomi e percentuali, i valori solo sul PC", () => {
    const indici = { indici: [{ nome: "DAX", valore: 25464.88, ieri: 25175.37 }, { nome: "Nikkei 225", valore: null, ieri: 50000 }] } as never;
    const quotazioni = [{ desk: "milano", quotazioni: [{ titolo: "ENI.MI", prezzo: 15, ieri: 14.5, apertura: 14.8 }, { titolo: "A2A.MI", prezzo: 2.2, ieri: null, apertura: 2.2 }] }, null] as never;
    const sito = nastroDa(indici, quotazioni);
    expect(sito.indici).toEqual([{ nome: "DAX", variazione: 1.15 }]);
    expect(sito.desk).toEqual([{ id: "milano", titoli: [{ nome: "A2A.MI", variazione: 0 }, { nome: "ENI.MI", variazione: 3.45 }] }]);
    expect(JSON.stringify(sito)).not.toContain("valore");
    const pc = nastroDa(indici, quotazioni, true);
    expect(pc.indici[0]).toEqual({ nome: "DAX", variazione: 1.15, valore: 25464.88 });
    expect(pc.desk[0]!.titoli[1]).toEqual({ nome: "ENI.MI", variazione: 3.45, valore: 15 });
    expect(nastroDa(null, [])).toEqual({ indici: [], desk: [] });
  });
  test("il mondo: le borse e gli indici in percentuale da ieri; i valori solo sul PC", () => {
    const borse = [{ id: "euronext", nome: "Euronext", citta: "Milano", fuso: "Europe/Rome", feste: true, indice: "FTSEMIB.INDX", chiusaOggi: null, sedute: [{ da: 1, a: 2, giorno: "2026-12-18" }], ultima: null }] as never;
    const punti: [number, number][] = Array.from({ length: 200 }, (_, i) => [i * 60000, 100 + i / 100]);
    const indici = { indici: [{ codice: "FTSEMIB.INDX", nome: "FTSE MIB", zona: "Europa", paese: "Italia", mercato: "euronext", fuso: "Europe/Rome", aperta: true,
      giornata: { da: 0, a: 1 }, t: 5, valore: 102, ieri: 100, apertura: 101, massimo: 103, minimo: 99.5, punti }] } as never;
    const sito = mondoDa(borse, indici);
    expect(sito.borse).toBe(borse);
    const i = sito.indici[0]!;
    expect([i.codice, i.variazione, i.alto, i.basso]).toEqual(["FTSEMIB.INDX", 2, 3, -0.5]);
    expect(i.linea.length).toBeLessThanOrEqual(92);
    expect(i.linea.at(-1)).toEqual([199 * 60000, 1.99]);
    expect(JSON.stringify(sito)).not.toContain("valore");
    expect(JSON.stringify(sito)).not.toContain("ieri");
    const pc = mondoDa(borse, indici, true).indici[0]!;
    expect([pc.valore, pc.ieri]).toEqual([102, 100]);
    expect(mondoDa([], null)).toEqual({ borse: [], indici: [] });
  });
  test("un indice letto da un fondo che lo copia: la variazione sì, il prezzo del fondo mai, nemmeno sul PC", () => {
    const fondo = { codice: "DBXI.XETRA", nome: "FTSE MIB", zona: "Europa", paese: "Italia", mercato: "euronext", fuso: "Europe/Rome", aperta: true,
      giornata: { da: 0, a: 1 }, t: 5, valore: 51, ieri: 50, apertura: 50.5, massimo: 51, minimo: 50, punti: [[1, 51]], fondo: true };
    const indici = { indici: [fondo, { ...fondo, codice: "GDAXI.INDX", nome: "DAX", fondo: undefined }] } as never;
    const [mib, dax] = mondoDa([], indici, true).indici;
    expect(mib).toMatchObject({ nome: "FTSE MIB", variazione: 2, alto: 2, basso: 0, fondo: true });
    expect([mib!.valore, mib!.ieri]).toEqual([undefined, undefined]);
    expect([dax!.valore, dax!.fondo]).toEqual([51, undefined]);
    expect(nastroDa(indici, [], true).indici).toEqual([{ nome: "FTSE MIB", variazione: 2 }, { nome: "DAX", variazione: 2, valore: 51 }]);
  });
  test("le operazioni chiuse col nome della regola che le ha aperte", () => {
    const op = (titolo: string, alle: number) => ({ titolo, verso: "long" as const, quantita: 1, entrata: 10, dalle: alle - 60000, uscita: 11, alle, risultato: 1, motivo: "obiettivo" });
    const fuori = conRegola([op("ENI.MI", 2000), op("ENI.MI", 1000), op("A2A.MI", 2000)], [{ titolo: "ENI.MI", alle: 1000, regola: "slancio-30-long" }, { titolo: "A2A.MI", alle: 2000, regola: "slancio-30-short" }]);
    expect(fuori.map((o) => o.regola)).toEqual(["", "slancio-30-long", "slancio-30-short"]);
  });
});
