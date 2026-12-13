// Il banco di prova: un desk intero montato sui gemelli finti, con un orologio che si sposta a mano.
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Cervello, MotoreFinto } from "../src/cervello.ts";
import { Desk } from "../src/desk.ts";
import { PortafoglioSimulato } from "../src/esecutore.ts";
import { giornoLocale, istante, minutiDi, OrologioFinto } from "../src/orologio.ts";
import { type Ambiente, ambienteDi, fileSimulato } from "../src/percorsi.ts";
import { ErroreFonte, type FontePrezzi, salvaBarre, validaBarre } from "../src/prezzi.ts";
import { leggiRegole, type Regole } from "../src/regole.ts";
import { Telegram, TelegramFinto } from "../src/telegram.ts";
import type { Evento } from "../src/registro.ts";
import type { Barra, Movimento, Preparazione } from "../src/tipi.ts";

export const CHAT = "424242";
export const ESTRANEO = "999999";
/** Un martedì qualunque di borsa aperta. */
export const GIORNO = "2026-03-03";
export const FUSO = "America/New_York";
export const REGOLE_PROVA = readFileSync(join(import.meta.dir, "fixtures", "REGOLE.prova.md"), "utf8");
export const SORGENTI = join(import.meta.dir, "..", "src");

const MINUTO = 60_000;
const PREZZO_BASE = 100;

export const alle = (giorno: string, ora: string): number => +istante(giorno, minutiDi(ora)!, FUSO);
export const cartellaNuova = (): string => mkdtempSync(join(tmpdir(), "desk-prova-"));

/**
 * Il gemello finto della fonte dei prezzi. Ogni titolo sta fermo a 100 dalle 09:30;
 * si scrivono solo i minuti che interessano e il prezzo resta lì finché non se ne scrive un altro.
 */
export class FonteFinta implements FontePrezzi {
  nome = "fonte finta";
  richieste: string[] = [];
  /** muta: non risponde. limite: chiede di rallentare. campo: risponde con un campo in meno. */
  guasto: "muta" | "limite" | "campo" | null = null;
  private scritti = new Map<string, Map<number, number>>();
  private fermi = new Map<string, number>();

  scrivi(titolo: string, quando: number, chiusura: number): void {
    if (!this.scritti.has(titolo)) this.scritti.set(titolo, new Map());
    this.scritti.get(titolo)!.set(quando, chiusura);
  }

  /** Dopo quel minuto la fonte non manda più barre per quel titolo. */
  fermaDopo(titolo: string, quando: number): void {
    this.fermi.set(titolo, quando);
  }

  genera(titolo: string, da: number, fino: number): Barra[] {
    const scritti = this.scritti.get(titolo);
    const ultimo = Math.min(fino, this.fermi.get(titolo) ?? Infinity);
    const barre: Barra[] = [];
    let prezzo = PREZZO_BASE;
    for (let t = da; t <= ultimo; t += MINUTO) {
      prezzo = scritti?.get(t) ?? prezzo;
      barre.push({ t, o: prezzo, h: prezzo, l: prezzo, c: prezzo, v: 1000 });
    }
    return barre;
  }

  async barre(titolo: string, adesso: Date): Promise<Barra[]> {
    this.richieste.push(titolo);
    if (this.guasto === "muta") throw new ErroreFonte("la fonte dei prezzi non risponde", "rete");
    if (this.guasto === "limite") throw new ErroreFonte("la fonte dei prezzi ha risposto «troppe richieste»", "limite", 2 * MINUTO);
    const barre = this.genera(titolo, alle(giornoLocale(adesso, FUSO), "09:30"), +adesso - MINUTO);
    // Passa dallo stesso controllo delle fonti vere: stessa forma, stessi errori.
    return validaBarre(this.guasto === "campo" ? barre.map(({ c: _senza, ...resto }) => resto) : barre, titolo);
  }
}

export interface Banco {
  casa: string;
  ambiente: Ambiente;
  regole: Regole;
  /** il testo da cui sono state lette le regole */
  testoRegole: string;
  orologio: OrologioFinto;
  fonte: FonteFinta;
  esecutore: PortafoglioSimulato;
  motore: MotoreFinto;
  tg: TelegramFinto;
  desk: Desk;
  giorno: string;
  /** l'istante di quell'ora nel giorno corrente del banco */
  ts(ora: string): number;
  /** sposta l'orologio a quell'ora del giorno corrente */
  alle(ora: string): void;
  /** un giro del desk: il minuto, poi quello che è arrivato da Telegram */
  giro(): Promise<void>;
  preparazioni(): Promise<Preparazione[]>;
  movimenti(): Promise<Movimento[]>;
  /** gli eventi scritti nel registro nel giorno corrente del banco */
  eventi(ruolo?: string, tipo?: string): Evento[];
}

export interface OpzioniBanco {
  regole?: string;
  /** riusa una cartella: è il desk che riparte sugli stessi file */
  casa?: string;
  /** un secondo processo: stesso portafoglio, stesso Telegram, stessi prezzi e orologio di un altro banco */
  gemelloDi?: Banco;
  /** come dal vivo: tiene da parte le barre di oggi e a fine giornata le salva in questa cartella */
  salvaBarreIn?: string;
  /** come dal vivo: il file dove il tasto «Chiudi posizioni aperte» della piattaforma lascia la richiesta */
  chiusuraAMano?: string;
  /** come dal vivo: il file dove il sito lascia la richiesta di chiudere una posizione sola */
  chiusuraUna?: string;
}

export function banco(o: OpzioniBanco = {}): Banco {
  const casa = o.casa ?? cartellaNuova();
  const testoRegole = o.regole ?? REGOLE_PROVA;
  const regole = leggiRegole(testoRegole);
  const ambiente = ambienteDi("vivo", "", casa);
  const orologio = o.gemelloDi?.orologio ?? new OrologioFinto(alle(GIORNO, "09:30"));
  const fonte = o.gemelloDi?.fonte ?? new FonteFinta();
  const tg = o.gemelloDi?.tg ?? new TelegramFinto(CHAT, orologio);
  const motore = new MotoreFinto();
  const esecutore = new PortafoglioSimulato(o.gemelloDi ? fileSimulato(o.gemelloDi.ambiente) : fileSimulato(ambiente), regole.limiti.capitale);
  const desk = new Desk({ regole, orologio, fonte, esecutore, cervello: new Cervello(motore.motore), telegram: new Telegram(tg.trasporto, CHAT, orologio), ambiente, segreti: ["TOKEN-SEGRETISSIMO", CHAT], salvaBarreIn: o.salvaBarreIn, chiusuraAMano: o.chiusuraAMano, chiusuraUna: o.chiusuraUna });
  if (!o.gemelloDi) tg.prossimoAggiornamento = desk.stato.ultimoAggiornamento + 1;
  const b: Banco = {
    casa,
    ambiente,
    regole,
    testoRegole,
    orologio,
    fonte,
    esecutore,
    motore,
    tg,
    desk,
    giorno: GIORNO,
    ts: (ora) => alle(b.giorno, ora),
    alle: (ora) => orologio.imposta(alle(b.giorno, ora)),
    giro: async () => {
      await desk.minuto();
      await desk.ricevi();
    },
    preparazioni: () => esecutore.preparazioni(orologio.adesso()),
    movimenti: () => esecutore.movimenti(),
    eventi: (ruolo, tipo) => desk.registro.leggi(b.giorno).filter((e) => (!ruolo || e.ruolo === ruolo) && (!tipo || e.tipo === tipo)),
  };
  return b;
}

/** Fa scattare la regola di prova: il titolo sale da 100 a 102 nel minuto prima di `ora`, e il desk manda la proposta. */
export async function proposta(b: Banco, titolo = "ALFA", ora = "09:41", prezzo = 102): Promise<void> {
  b.fonte.scrivi(titolo, b.ts(ora) - MINUTO, prezzo);
  b.alle(ora);
  await b.giro();
}

/** Io che tocco «Procedi» sull'ultima domanda, e il desk che lo riceve. */
export async function procedi(b: Banco): Promise<void> {
  b.tg.tocca("si");
  await b.desk.ricevi();
}

/** Scrive in dati/barre una giornata intera (09:30–16:00) per ogni titolo, con i prezzi indicati ai minuti indicati. */
export function salvaGiornata(cartella: string, giorno: string, copione: Record<string, Record<string, number>>): void {
  const fonte = new FonteFinta();
  for (const [titolo, minuti] of Object.entries(copione)) {
    for (const [ora, prezzo] of Object.entries(minuti)) fonte.scrivi(titolo, alle(giorno, ora), prezzo);
    salvaBarre(cartella, titolo, fonte.genera(titolo, alle(giorno, "09:30"), alle(giorno, "15:59")), FUSO);
  }
}

/** Cambia una riga delle regole di prova. Se la riga non c'è il test si ferma: meglio che provare la cosa sbagliata. */
export function ritocca(testo: string, da: string, a: string): string {
  if (!testo.includes(da)) throw new Error(`nelle regole di prova non c'è «${da}»`);
  return testo.replace(da, a);
}

/** Le regole di prova con un terzo titolo inventato. */
export const CON_GAMMA = ritocca(REGOLE_PROVA, "- BETA", "- BETA\n- GAMMA");

/** Compro ALFA a 102 alle 09:41 e, col prezzo sceso a 99.10, la rivendo alle 09:42: 19 pezzi, 55.10 persi. */
export async function perdita(b: Banco): Promise<void> {
  await proposta(b, "ALFA", "09:41");
  await procedi(b);
  b.fonte.scrivi("ALFA", b.ts("09:41"), 99.1);
  b.alle("09:42");
  await b.giro();
  await procedi(b);
}

/** Il desk riparte da zero sugli stessi file (un riavvio del Mac): stesso Telegram, stessi prezzi, stesso orologio. */
export async function riavvia(prima: Banco): Promise<Banco> {
  const b = banco({ casa: prima.casa, gemelloDi: prima, regole: prima.testoRegole });
  b.giorno = prima.giorno;
  await b.desk.avvia();
  return b;
}
