// Il sito dei risultati: i dati vanno su GitHub chiusi a chiave e si aprono solo con un codice vivo, chiesto al bot.
import { describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OrologioFinto } from "../src/orologio.ts";
import type { EssenzialeDesk, GiornataPiattaforma, StatisticheGiorno } from "../src/piattaforma.ts";
import {
  aggiornaPagina,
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
  indirizzoDi,
  ATTESA_PRESA_MS,
  type AzioniSito,
  daSito,
  leggiComando,
  leggiPosta,
  leggiSegretiSito,
  leggiOgni15,
  LINK_AL_MASSIMO,
  OGGETTO_EMAIL,
  type OpzioniSito,
  riassuntoDa,
  repoDa,
  salvaCodici,
  salvaNeiSegreti,
  Sito,
  testoPagina,
  testoUnitaSito,
} from "../src/sito.ts";
import { ErrorePosta } from "../src/posta.ts";
import { Telegram } from "../src/telegram.ts";
import { cartellaNuova } from "./aiuti.ts";

const MINUTO = 60_000;
const INIZIO = Date.UTC(2026, 11, 14, 14, 0);
const PAGINA = readFileSync(join(import.meta.dir, "..", "src", "sito.html"), "utf8");

/** La funzione con cui la pagina apre la busta, presa dalla pagina stessa: si prova quella che girerà nel browser. */
const { apri, apriStorico } = new Function(`${PAGINA.split("// apri:inizio")[1]!.split("// apri:fine")[0]}; return { apri, apriStorico };`)() as {
  apri: (busta: Busta, codice: string) => Promise<{ dati: any; fino: number } | null>;
  apriStorico: (busta: BustaStorico, k: string) => Promise<any>;
};

/** Come la pagina scrive i carichi dei tasti per il bot: presi dalla pagina, come sopra. */
const tasti = new Function(`${PAGINA.split("// comandi:inizio")[1]!.split("// comandi:fine")[0]}; return { caricoChiudi, caricoRegole, linkBot };`)() as {
  caricoChiudi: (desk: string, titolo: string | null) => string;
  caricoRegole: (desk: string, cosa: string | { ingresso: string; uscita: string; modo: string }) => string;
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
  oltre: { fallisce?: () => boolean; email?: OpzioniSito["email"]; giorniPassati?: OpzioniSito["giorniPassati"]; storicoFallisce?: () => boolean; azioni?: AzioniSito } = {},
) {
  const cartella = cartellaNuova();
  const fileCodici = join(cartella, "codici.json");
  const fileOgni15 = join(cartella, "ogni15.json");
  const mandati: string[] = [];
  const zitti: string[] = [];
  const cancellati: number[] = [];
  const pubblicate: Busta[] = [];
  const storici: BustaStorico[] = [];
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
    riassunto: riassuntoFinto,
    fileCodici,
    fileOgni15,
    messaggi: {
      async mandaZitto(testo) {
        zitti.push(testo);
        return 100 + zitti.length;
      },
      async cancella(id) {
        cancellati.push(id);
      },
    },
    email: oltre.email,
    azioni: oltre.azioni,
    indirizzo: "https://utente.github.io/risultati/",
    adesso: () => adesso,
    fuso: "Europe/Rome",
    // codici diversi a ogni richiesta, ma ripetibili
    casuale: (n) => new Uint8Array(n).fill(++byte),
  });
  return { sito, mandati, zitti, cancellati, pubblicate, storici, fileCodici, fileOgni15, cartella, avanza: (ms: number) => (adesso += ms), ultima: () => pubblicate.at(-1)! };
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
    expect(leggiComando("/codice")).toEqual({ tipo: "codice", minuti: 15 });
    expect(leggiComando("codice")).toEqual({ tipo: "codice", minuti: 15 });
    expect(leggiComando("/ogni15")).toEqual({ tipo: "ogni15" });
    expect(leggiComando("/ogni 15")).toEqual({ tipo: "ogni15" });
    expect(leggiComando("/codice 60")).toEqual({ tipo: "codice", minuti: 60 });
    expect(leggiComando("/codice@IlMioBot 5")).toEqual({ tipo: "codice", minuti: 5 });
    expect(leggiComando("/codice 2h")).toEqual({ tipo: "codice", minuti: 120 });
    expect(leggiComando("/codice 99999")).toEqual({ tipo: "codice", minuti: 24 * 60 });
    expect(leggiComando("/basta")).toEqual({ tipo: "basta" });
    expect(leggiComando("/stato")).toEqual({ tipo: "stato" });
    expect(leggiComando("/start")).toEqual({ tipo: "aiuto", capito: true });
    expect(leggiComando("ciao")).toEqual({ tipo: "aiuto", capito: false });
  });

  test("/codice: un link nuovo che apre il sito, con l'ora in cui muore", async () => {
    const b = banco();
    await b.sito.comando("/codice");
    expect(b.mandati).toHaveLength(1);
    expect(b.mandati[0]).toContain("vale fino alle 15:15 (15 minuti)");
    expect(b.mandati[0]).toContain("https://utente.github.io/risultati/#");
    const codice = codiceDalTesto(b.mandati[0]!)!;
    const aperta = await apri(b.ultima(), codice);
    expect(aperta?.fino).toBe(INIZIO + 15 * MINUTO);
    expect(aperta?.dati.desk[0].nome).toBe("Milano");
    // il codice sta in un file leggibile solo da me
    expect(statSync(b.fileCodici).mode & 0o777).toBe(0o600);

    await b.sito.comando("/codice 2h");
    const secondo = codiceDalTesto(b.mandati[1]!)!;
    expect(secondo).not.toBe(codice);
    expect(b.mandati[1]).toContain("(2 ore)");
    // tutti e due aprono la busta nuova
    expect(await apri(b.ultima(), codice)).not.toBeNull();
    expect(await apri(b.ultima(), secondo)).not.toBeNull();
  });

  test("/ogni15: un link nuovo ogni quarto d'ora, senza suono; quello di prima si cancella e muore poco dopo", async () => {
    const b = banco();
    await b.sito.comando("/ogni15");
    // il primo arriva subito, col suono, e spiega cosa succede
    expect(b.mandati).toHaveLength(1);
    expect(b.mandati[0]).toContain("ogni 15 minuti");
    expect(b.mandati[0]).toContain("Link fino alle 15:17 (il prossimo arriva alle 15:15)");
    const primo = codiceDalTesto(b.mandati[0]!)!;
    expect(await apri(b.ultima(), primo)).not.toBeNull();
    await b.sito.comando("/ogni15");
    expect(b.mandati.at(-1)).toContain("già accesi");

    // il giro arriva qualche secondo dopo il quarto: i quarti restano fissi
    b.avanza(15 * MINUTO + 20_000);
    await b.sito.giro();
    expect(b.zitti).toHaveLength(1);
    expect(b.zitti[0]).toContain("Link fino alle 15:32 (il prossimo arriva alle 15:30)");
    expect(b.zitti[0]).not.toContain("Fatto");
    expect(b.cancellati).toEqual([1]);
    const secondo = codiceDalTesto(b.zitti[0]!)!;
    // per due minuti valgono tutti e due, poi solo il nuovo
    expect(await apri(b.ultima(), primo)).not.toBeNull();
    expect(await apri(b.ultima(), secondo)).not.toBeNull();
    b.avanza(2 * MINUTO);
    await b.sito.giro();
    expect(await apri(b.ultima(), primo)).toBeNull();
    expect(await apri(b.ultima(), secondo)).not.toBeNull();
    expect(b.zitti).toHaveLength(1);

    // col PC spento per un'ora si riparte da adesso, con un link solo
    b.avanza(60 * MINUTO);
    await b.sito.giro();
    expect(b.zitti).toHaveLength(2);
    expect(b.cancellati).toEqual([1, 101]);
    expect(leggiOgni15(b.fileOgni15)).toMatchObject({ acceso: true, messaggio: 102 });

    await b.sito.comando("/stato");
    expect(b.mandati.at(-1)).toContain("Link ogni 15 minuti: acceso");
    await b.sito.comando("/basta");
    expect(b.mandati.at(-1)).toContain("Fermati anche i link ogni 15 minuti");
    expect(b.cancellati).toEqual([1, 101, 102]);
    expect(leggiOgni15(b.fileOgni15).acceso).toBe(false);
    expect(b.ultima().chiavi).toEqual([]);
    b.avanza(30 * MINUTO);
    await b.sito.giro();
    expect(b.zitti).toHaveLength(2);
  });

  test("un link scaduto non apre quello che si pubblica dopo; quando muore l'ultimo resta la busta vuota", async () => {
    const b = banco();
    await b.sito.comando("/codice 5");
    const codice = codiceDalTesto(b.mandati[0]!)!;
    const quante = b.pubblicate.length;
    b.avanza(MINUTO);
    await b.sito.giro();
    expect(b.pubblicate).toHaveLength(quante); // niente di nuovo prima dei due minuti
    b.avanza(MINUTO);
    await b.sito.giro();
    expect(b.pubblicate).toHaveLength(quante + 1);
    expect(await apri(b.ultima(), codice)).not.toBeNull();
    b.avanza(3 * MINUTO);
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

  test("con l'email preparata, ogni link del quarto d'ora arriva anche lì, uguale a quello di Telegram", async () => {
    const email: { oggetto: string; testo: string; html: string }[] = [];
    const b = banco({
      email: async (oggetto, testo, html) => {
        email.push({ oggetto, testo, html });
        return true;
      },
    });
    await b.sito.comando("/codice");
    expect(email).toHaveLength(0);
    await b.sito.comando("/ogni15");
    expect(email).toHaveLength(1);
    const primo = codiceDalTesto(b.mandati.at(-1)!)!;
    expect(email[0]!.oggetto).toBe(OGGETTO_EMAIL);
    expect(email[0]!.testo).toContain("vale fino alle 15:17 (il prossimo arriva alle 15:15)");
    expect(email[0]!.testo).toContain(`https://utente.github.io/risultati/#${primo}`);
    expect(email[0]!.html).toContain(`href="https://utente.github.io/risultati/#${primo}"`);
    expect(email[0]!.testo).toContain("/basta");
    b.avanza(15 * MINUTO);
    await b.sito.giro();
    expect(email).toHaveLength(2);
    expect(email[1]!.testo).toContain(`#${codiceDalTesto(b.zitti[0]!)!}`);
    expect(email[1]!.oggetto).toBe(OGGETTO_EMAIL);
    // dopo /basta non arriva più niente
    await b.sito.comando("/basta");
    b.avanza(30 * MINUTO);
    await b.sito.giro();
    expect(email).toHaveLength(2);
  });

  test("se l'email non parte il link resta su Telegram; il bot lo dice una volta, e quando riparte lo dice", async () => {
    let giu = true;
    const b = banco({
      email: async () => {
        if (giu) throw new ErrorePosta("il server della posta (smtp.gmail.com) non si raggiunge: c'è la rete?");
        return true;
      },
    });
    await b.sito.comando("/ogni15");
    expect(b.mandati[0]).toContain("Link fino alle");
    expect(b.mandati[1]).toBe("⚠️ L'email col link non parte: il server della posta (smtp.gmail.com) non si raggiunge: c'è la rete? I link continuano ad arrivare qui; riprovo col prossimo.");
    b.avanza(15 * MINUTO);
    await b.sito.giro();
    expect(b.zitti).toHaveLength(1);
    expect(b.mandati.filter((m) => m.startsWith("⚠️"))).toHaveLength(1);
    giu = false;
    b.avanza(15 * MINUTO);
    await b.sito.giro();
    expect(b.zitti).toHaveLength(2);
    expect(b.mandati.at(-1)).toBe("✅ L'email col link riparte.");
    // un errore imprevisto non mostra cosa c'è dentro
    giu = true;
    const strano = banco({
      email: async () => {
        throw new Error("dettagli interni con password abcdefghijklmnop");
      },
    });
    await strano.sito.comando("/ogni15");
    expect(strano.mandati[1]).toContain("errore imprevisto");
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
    expect(() => testoPagina('x/y"; alert(1); "')).toThrow();
    // la stessa impronta di «git hash-object»
    expect(improntaGit("hello\n")).toBe("ce013625030ba8dba906f756967f9e9ca394464a");

    const scritte: [string, string, string | null][] = [];
    const g = (impronta: string | null): GitHub => ({
      pubblica: async () => {},
      repository: async () => ({ privato: false }),
      impronta: async () => impronta,
      scrivi: async (percorso, contenuto, sha) => {
        scritte.push([percorso, contenuto, sha]);
      },
    });
    expect(await aggiornaPagina(g(improntaGit(pagina)), "utente/risultati")).toBe(false);
    expect(await aggiornaPagina(g("vecchia"), "utente/risultati")).toBe(true);
    expect(await aggiornaPagina(g(null), "utente/risultati")).toBe(true);
    expect(scritte.map(([p, , sha]) => [p, sha])).toEqual([
      ["index.html", "vecchia"],
      ["index.html", null],
    ]);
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
