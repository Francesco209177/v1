// La borsa di Tokyo: un altro fuso, altre festività e un intervallo a metà seduta in cui non si scambia.
import { describe, expect, test } from "bun:test";
import { borsaChiusa, FUSO_BORSA } from "../src/calendario.ts";
import { Cervello, MotoreFinto } from "../src/cervello.ts";
import { riassuntoRegole } from "../src/controlla.ts";
import { Desk } from "../src/desk.ts";
import { PortafoglioSimulato } from "../src/esecutore.ts";
import { controllaFonte, type DoveViva, FONTI, fonteDalVivo, FonteViva, indicaFonte, nonCopre, raccontaControllo, sedutaPrima, senzaFonte } from "../src/fonte.ts";
import { aggiungiGiorni, giornoSettimana, istante, minutiDi, OrologioFinto } from "../src/orologio.ts";
import { ambienteDi, fileSimulato } from "../src/percorsi.ts";
import { ErroreFonte, type FontePrezzi } from "../src/prezzi.ts";
import { leggiRegole } from "../src/regole.ts";
import { salvaChiaveFonte } from "../src/segreti.ts";
import { Telegram, TelegramFinto } from "../src/telegram.ts";
import { ambienteTokyo, COMANDI_TOKYO, usoTokyo } from "../src/tokyo.ts";
import type { Barra } from "../src/tipi.ts";
import { cartellaNuova, CHAT, REGOLE_PROVA, ritocca } from "./aiuti.ts";
import { join } from "node:path";

const MINUTO = 60_000;
const TOKYO = "Asia/Tokyo";
/** Un lunedì di borsa aperta a Tokyo. */
const LUNEDI = "2026-12-07";
const alle = (ora: string, giorno = LUNEDI): number => +istante(giorno, minutiDi(ora)!, TOKYO);

/** Le regole di prova portate a Tokyo: stessi titoli finti, stessa regola «gradino», orari della borsa giapponese. */
const REGOLE_TOKYO = ritocca(
  ritocca(ritocca(ritocca(REGOLE_PROVA, "- borsa: NYSE", "- borsa: TOKYO"), "- note del mattino: 09:00\n", ""), "- apertura: 09:35", "- apertura: 09:00"),
  "- chiusura: 15:45",
  "- chiusura: 15:10",
);

/** Le chiusure ufficiali nei giorni feriali, dalla pagina «Market Holidays» della borsa (aggiornata il 6 febbraio 2026). */
const UFFICIALI: Record<number, string[]> = {
  2026: ["01-01", "01-02", "01-12", "02-11", "02-23", "03-20", "04-29", "05-04", "05-05", "05-06", "07-20", "08-11", "09-21", "09-22", "09-23", "10-12", "11-03", "11-23", "12-31"],
  2027: ["01-01", "01-11", "02-11", "02-23", "03-22", "04-29", "05-03", "05-04", "05-05", "07-19", "08-11", "09-20", "09-23", "10-11", "11-03", "11-23", "12-31"],
};

describe("Tokyo: il calendario", () => {
  for (const [anno, attese] of Object.entries(UFFICIALI)) {
    test(`nel ${anno} i giorni feriali di borsa chiusa sono quelli dell'elenco ufficiale, né uno di più né uno di meno`, () => {
      const trovate: string[] = [];
      for (let g = `${anno}-01-01`; g.startsWith(anno); g = aggiungiGiorni(g, 1)) {
        if (giornoSettimana(g) <= 5 && borsaChiusa(g, "TOKYO")) trovate.push(g.slice(5));
      }
      expect(trovate).toEqual(attese);
    });
  }

  test("il fuso è quello di Tokyo, e il 7 dicembre 2026 la borsa è aperta", () => {
    expect(FUSO_BORSA.TOKYO).toBe(TOKYO);
    expect(borsaChiusa(LUNEDI, "TOKYO")).toBeNull();
    expect(borsaChiusa("2026-12-06", "TOKYO")).toBe("fine settimana");
  });

  test("le feste hanno un nome, anche quelle recuperate e quella stretta tra due feste", () => {
    expect(borsaChiusa("2026-05-06", "TOKYO")).toContain("recupero");
    expect(borsaChiusa("2026-09-22", "TOKYO")).toBe("festa tra due feste");
    expect(borsaChiusa("2026-12-31", "TOKYO")).toContain("fine anno");
  });

  test("la seduta prima del 24 settembre 2026 è il 18: in mezzo ci sono il fine settimana e tre feste", () => {
    expect(sedutaPrima("2026-09-24", "TOKYO")).toBe("2026-09-18");
  });
});

describe("Tokyo: REGOLE.md", () => {
  test("con «borsa: TOKYO» il desk sa da solo fuso e intervallo di metà seduta", () => {
    const { orari } = leggiRegole(REGOLE_TOKYO);
    expect(orari.fuso).toBe(TOKYO);
    expect(orari.intervallo).toEqual({ da: 11 * 60 + 30, a: 12 * 60 + 30 });
  });

  test("le altre borse non hanno intervallo", () => {
    expect(leggiRegole(REGOLE_PROVA).orari.intervallo).toBeNull();
  });

  test("«bun run regole» ripete l'intervallo e traduce gli orari sul mio orologio: a Roma l'apertura è all'una di notte", () => {
    const righe = riassuntoRegole(leggiRegole(REGOLE_TOKYO), new Date(alle("08:00"))).join("\n");
    expect(righe).toContain("intervallo:       11:30–12:30");
    expect(righe).toContain("dalle 01:00 alle 07:10, con l'intervallo dalle 03:30 alle 04:30");
  });
});

/** Una fonte finta che fa quello che fa la borsa: un minuto alla volta dalle 09:00, e niente tra le 11:30 e le 12:30. */
class FonteTokyo implements FontePrezzi {
  nome = "tokyo finta";
  private scritti = new Map<string, Map<number, number>>();
  /** dopo quel minuto non manda più niente */
  muta: number | null = null;

  scrivi(titolo: string, ora: string, prezzo: number): void {
    if (!this.scritti.has(titolo)) this.scritti.set(titolo, new Map());
    this.scritti.get(titolo)!.set(alle(ora), prezzo);
  }

  async barre(titolo: string, adesso: Date): Promise<Barra[]> {
    const barre: Barra[] = [];
    let prezzo = 100;
    for (let t = alle("09:00"); t <= Math.min(+adesso - MINUTO, this.muta ?? Infinity); t += MINUTO) {
      prezzo = this.scritti.get(titolo)?.get(t) ?? prezzo;
      if (t >= alle("11:30") && t < alle("12:30")) continue;
      barre.push({ t, o: prezzo, h: prezzo, l: prezzo, c: prezzo, v: 1000 });
    }
    return barre;
  }
}

function deskTokyo() {
  const regole = leggiRegole(REGOLE_TOKYO);
  const ambiente = ambienteDi("vivo", "", cartellaNuova());
  const orologio = new OrologioFinto(alle("09:00"));
  const fonte = new FonteTokyo();
  const tg = new TelegramFinto(CHAT, orologio);
  const esecutore = new PortafoglioSimulato(fileSimulato(ambiente), regole.limiti.capitale);
  const desk = new Desk({ regole, orologio, fonte, esecutore, cervello: new Cervello(new MotoreFinto().motore), telegram: new Telegram(tg.trasporto, CHAT, orologio), ambiente, segreti: ["TOKEN-SEGRETISSIMO", CHAT] });
  tg.prossimoAggiornamento = desk.stato.ultimoAggiornamento + 1;
  const giro = async (ora: string) => {
    orologio.imposta(alle(ora));
    await desk.minuto();
    await desk.ricevi();
  };
  const eventi = (tipo: string) => desk.registro.leggi(LUNEDI).filter((e) => e.tipo === tipo);
  return { desk, fonte, tg, esecutore, orologio, giro, eventi };
}

describe("Tokyo: il desk nell'intervallo di metà seduta", () => {
  test("la mattina lavora come sempre: la regola scatta e arriva la proposta", async () => {
    const b = deskTokyo();
    await b.giro("09:20");
    b.fonte.scrivi("ALFA", "09:40", 102);
    await b.giro("09:41");
    expect(b.tg.testi().at(-1)).toContain("SIMULAZIONE");
    expect(await b.esecutore.preparazioni(b.orologio.adesso())).toHaveLength(1);
  });

  test("dalle 11:30 alle 12:30 aspetta: lo dice una volta sola, e i prezzi fermi non sono un allarme", async () => {
    const b = deskTokyo();
    await b.giro("11:29");
    for (const ora of ["11:30", "11:31", "11:45", "12:00", "12:29"]) await b.giro(ora);
    expect(b.eventi("intervallo")).toHaveLength(1);
    expect(b.tg.testi().filter((t) => t.includes("intervallo di metà seduta"))).toHaveLength(1);
    expect(b.eventi("prezzo_fermo")).toHaveLength(0);
    expect(b.tg.testi().some((t) => t.includes("Prezzo fermo"))).toBe(false);
  });

  test("alla ripresa non dà l'allarme nei primi minuti, e poi propone di nuovo", async () => {
    const b = deskTokyo();
    await b.giro("11:29");
    await b.giro("12:00");
    // Alle 12:30 l'ultimo prezzo è ancora quello delle 11:29: è vecchio, quindi niente segnali, ma non è un guasto.
    await b.giro("12:30");
    expect(b.eventi("prezzo_fermo")).toHaveLength(0);
    b.fonte.scrivi("ALFA", "12:40", 102);
    await b.giro("12:41");
    expect(await b.esecutore.preparazioni(b.orologio.adesso())).toHaveLength(1);
  });

  test("se dopo l'intervallo i prezzi non ripartono, l'allarme arriva: l'attesa dura cinque minuti, non di più", async () => {
    const b = deskTokyo();
    await b.giro("11:29");
    b.fonte.muta = alle("11:29");
    for (const ora of ["12:30", "12:33", "12:34"]) await b.giro(ora);
    expect(b.eventi("prezzo_fermo")).toHaveLength(0);
    await b.giro("12:35");
    expect(b.eventi("prezzo_fermo").length).toBeGreaterThan(0);
    expect(b.tg.testi().some((t) => t.includes("Prezzo fermo"))).toBe(true);
  });

  test("una proposta arrivata alle 11:29 non si registra con un tocco dato nell'intervallo: lì nessuno scambia", async () => {
    const b = deskTokyo();
    await b.giro("11:20");
    b.fonte.scrivi("ALFA", "11:28", 102);
    await b.giro("11:29");
    expect(await b.esecutore.preparazioni(b.orologio.adesso())).toHaveLength(1);
    await b.giro("11:30");
    b.orologio.imposta(alle("11:32"));
    b.tg.tocca("si");
    await b.desk.ricevi();
    expect(await b.esecutore.movimenti()).toHaveLength(0);
    expect(b.eventi("registrata")).toHaveLength(0);
    // Passati i dieci minuti la proposta scade come tutte le altre.
    await b.giro("11:40");
    expect(b.tg.testi().at(-1)).toContain("scaduta");
    expect(await b.esecutore.movimenti()).toHaveLength(0);
  });

  test("il controllore rifiuta un ingresso chiesto nell'intervallo, e dice perché", async () => {
    const b = deskTokyo();
    await b.giro("11:29");
    await b.giro("11:45");
    await b.desk.giroIngresso({ titolo: "ALFA", regola: "gradino", minuto: alle("11:29"), prezzo: 102, stop: 100, obiettivo: 106 });
    expect(b.eventi("rifiuto").at(-1)?.testo ?? "").toContain("intervallo di metà seduta (11:30–12:30)");
    expect(await b.esecutore.preparazioni(b.orologio.adesso())).toHaveLength(0);
  });
});

/** Una barra al minuto tra due ore, a prezzo fisso. */
function minuti(da: string, a: string): Barra[] {
  const barre: Barra[] = [];
  for (let t = alle(da); t < alle(a); t += MINUTO) barre.push({ t, o: 100, h: 100, l: 100, c: 100, v: 100 });
  return barre;
}

async function incompleto(barre: Barra[], adesso: string): Promise<string | null> {
  const dove: DoveViva = { cartella: cartellaNuova(), cartellaOggi: cartellaNuova(), fuso: TOKYO, borsa: "TOKYO", apertura: 9 * 60, intervallo: leggiRegole(REGOLE_TOKYO).orari.intervallo };
  const fonte = new FonteViva({ nome: "finta", barre: async () => barre }, dove);
  await fonte.barre("ALFA", new Date(alle(adesso)));
  return fonte.incompleto("ALFA", new Date(alle(adesso)));
}

describe("Tokyo: la giornata è intera anche con l'ora dell'intervallo in mezzo", () => {
  test("i minuti che mancano tra le 11:30 e le 12:30 non sono un vuoto", async () => {
    expect(await incompleto([...minuti("09:00", "11:30"), ...minuti("12:30", "13:00")], "13:00")).toBeNull();
  });

  test("un vuoto vero nel pomeriggio si vede ancora", async () => {
    expect(await incompleto([...minuti("09:00", "11:30"), ...minuti("12:30", "12:40"), ...minuti("13:30", "13:40")], "13:40")).toContain("mancano i prezzi tra le 12:40 e le 13:30");
  });

  test("se il desk era spento già da prima dell'intervallo, conta solo il tempo in cui la borsa scambiava", async () => {
    // Dalle 11:05 alle 11:30 sono 25 minuti di borsa aperta: sotto la soglia. Dalle 10:30 sono 60: sopra.
    expect(await incompleto([...minuti("09:00", "11:05"), ...minuti("12:30", "13:00")], "13:00")).toBeNull();
    expect(await incompleto([...minuti("09:00", "10:30"), ...minuti("12:30", "13:00")], "13:00")).toContain("mancano i prezzi");
  });
});

describe("Tokyo: la fonte dei prezzi", () => {
  const eodhd = FONTI.find((f) => f.chiave === "eodhd")!;

  test("EODHD non copre Tokyo dal vivo, e il desk lo dice invece di partire su prezzi vecchi", () => {
    expect(nonCopre(eodhd, "MILANO")).toBeNull();
    expect(nonCopre(eodhd, "CONTINUA")).toBeNull();
    expect(nonCopre(eodhd, "TOKYO")).toContain("non dà i minuti in tempo reale della borsa TOKYO");
  });

  test("con quella fonte indicata, dal vivo su Tokyo il desk non parte; su Milano sì", () => {
    const casa = cartellaNuova();
    indicaFonte("eodhd", casa);
    salvaChiaveFonte("CHIAVE-SEGRETISSIMA-123", join(casa, "secrets.json"));
    expect(fonteDalVivo(casa, "MILANO").nome).toBe("EODHD");
    let errore: unknown;
    try {
      fonteDalVivo(casa, "TOKYO");
    } catch (e) {
      errore = e;
    }
    expect(errore).toBeInstanceOf(ErroreFonte);
    expect((errore as ErroreFonte).tipo).toBe("configurazione");
    expect((errore as ErroreFonte).message).toContain("dal vivo, su TOKYO, non parte");
    expect((errore as ErroreFonte).message).not.toContain("CHIAVE-SEGRETISSIMA");
  });

  test("nessuna fonte nota copre Tokyo: il desk lo dice prima ancora di chiedere Telegram e chiavi", () => {
    expect(senzaFonte("MILANO")).toBeNull();
    expect(senzaFonte("CONTINUA")).toBeNull();
    expect(senzaFonte("TOKYO")).toContain("dal vivo, su TOKYO, non parte");
  });

  test("«bun run fonte» nell'intervallo non giudica il ritardo: i prezzi vecchi lì sono normali", async () => {
    const regole = leggiRegole(REGOLE_TOKYO);
    const adesso = new Date(alle("12:00"));
    const fonte: FontePrezzi = { nome: "finta", barre: async () => minuti("09:00", "11:30") };
    const righe = raccontaControllo(await controllaFonte(fonte, ["ALFA"], adesso), regole, adesso).join("\n");
    expect(righe).toContain("è nell'intervallo di metà seduta");
    expect(righe).not.toContain("troppo vecchio");
  });
});

describe("Tokyo: file suoi, separati da quelli del desk di sempre", () => {
  test("regole, dati e portafoglio stanno in posti diversi: yen ed euro non si mescolano", () => {
    expect(ambienteTokyo({}, "/home/io", "/home/io/desk")).toEqual({
      DESK_HOME: "/home/io/.desk-trading-tokyo",
      DESK_REGOLE: "/home/io/desk/REGOLE.tokyo.md",
      DESK_DATI: "/home/io/desk/dati/barre-tokyo",
    });
  });

  test("un posto già indicato a mano non viene scavalcato", () => {
    expect(ambienteTokyo({ DESK_HOME: "/altrove" }, "/home/io", "/home/io/desk").DESK_HOME).toBe("/altrove");
  });

  test("il servizio in sottofondo non è tra i comandi: ce n'è uno solo, ed è del desk di sempre", () => {
    expect(Object.keys(COMANDI_TOKYO)).not.toContain("accendi");
    expect(usoTokyo()).toContain("vale solo per il desk di sempre");
  });
});
