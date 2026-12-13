// Il sito dei risultati: il PC pubblica su GitHub un riassunto delle due prove, chiuso a chiave. Si apre solo con un
// codice che chiedi al bot del sito su Telegram (/codice), o che il bot ti manda da solo ogni 15 minuti (/ogni15): ogni
// codice è nuovo, vale per poco e poi muore.
//
//   bun run sito github <utente/repository>   il repository del sito e il token per scriverci (una volta sola)
//   bun run sito bot                          il bot di Telegram del sito (una volta sola); «sito chat» rifà solo la chat
//   bun run sito email                        i link ogni 15 minuti arrivano anche per email (facoltativo); «email togli» li ferma
//   bun run sito                              acceso in questo terminale (Ctrl-C per spegnere)
//   bun run sito accendi | spegni | stato | riavvia    come servizio, parte da solo a ogni avvio del PC
//   bun run sito basta                        chiude subito tutti i link aperti e ferma quelli ogni 15 minuti
//
// Sopra ci sono solo i conti delle prove (risultato, posizioni, operazioni) e le loro regole, cifrati: le candele e i
// prezzi della fonte restano sul PC. Il sito da sé non manda niente a nessuno: i suoi tasti («Chiudi», «Cambia
// strategia») aprono il TUO Telegram su questo bot, che accetta solo la tua chat e poi lascia la richiesta al desk,
// come il tasto della piattaforma. Niente conti veri: solo i portafogli di prova.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { titoloValido } from "./chiusura-a-mano.ts";
import { OrologioVero, oraLocale } from "./orologio.ts";
import { dirProgetto } from "./percorsi.ts";
import {
  contiEssenziali,
  type EssenzialeDesk,
  type GiornataPiattaforma,
  type OperazioneEssenziale,
  type PanoramicaDesk,
  Piattaforma,
  type PosizioneEssenziale,
  riduciCurva,
} from "./piattaforma.ts";
import { difettoPasswordApp, ErrorePosta, indirizzoEmail, mandaEmail, type Posta, Postino, passwordApp, serverDi } from "./posta.ts";
import { riavviaPerRegole } from "./prove.ts";
import { chiediNascosto } from "./segreti.ts";
import { fileUnita, percorsoServizio, type Sistema, sc, sistemaVero, testoServizio, variabiliServizio } from "./servizio.ts";
import { type Cambio, CambiRegole, MENU, MODI, type Modo, type StrategiaSito } from "./strategia.ts";
import { ErroreTelegram, Telegram, TOKEN_RIFIUTATO, type Trasporto, trasportoVero } from "./telegram.ts";
import { prendiLucchetto } from "./vivo.ts";

const MINUTO = 60_000;
/** Un link vale un quarto d'ora, se non dici altro: «/codice 60» lo fa valere un'ora. */
export const MINUTI_DI_SOLITO = 15;
/** Con /ogni15 arriva un link nuovo ogni quarto d'ora; ognuno resta buono due minuti in più, così chi guarda non resta al buio. */
export const OGNI15_MS = 15 * MINUTO;
export const SOVRAPPOSIZIONE_MS = 2 * MINUTO;
export const MINUTI_AL_MASSIMO = 24 * 60;
/** Oltre, il bot non ne apre altri: prima si chiudono con /basta. */
export const LINK_AL_MASSIMO = 10;
/** Con un link aperto il sito si aggiorna ogni due minuti; la pagina guarda con lo stesso passo. */
export const OGNI_MS = 2 * MINUTO;
/** Il giro che controlla scadenze e aggiornamenti. */
const GIRO_MS = 30_000;
/** Una richiesta di chiusura che il desk non prende entro tanto: il bot te lo dice. */
export const ATTESA_PRESA_MS = 3 * MINUTO;
/** Dopo tante pubblicazioni fallite di fila, il bot te lo dice (una volta). */
const FALLITE_PER_AVVISARE = 3;
const QUANTE_OPERAZIONI = 100;
const QUANTE_GIORNATE = 10;
/** I giorni passati che si possono riaprire sul sito, dal più recente. */
export const GIORNI_STORICO = 60;
/** I punti della linea di un giorno passato: basta per vederne l'andamento. */
const PUNTI_STORICO = 60;

// ───────────────────────────── i file del sito

export const casaSito = (ambiente: Record<string, string | undefined> = process.env) => ambiente.DESK_SITO_HOME || join(ambiente.HOME || homedir(), ".desk-trading-sito");
export const fileSegretiSito = (casa = casaSito()) => join(casa, "segreti.json");
export const fileCodici = (casa = casaSito()) => join(casa, "codici.json");
export const fileLucchettoSito = (casa = casaSito()) => join(casa, "sito.lock");
export const fileOgni15 = (casa = casaSito()) => join(casa, "ogni15.json");
/** I cambi di regole chiesti dal sito che aspettano la fine della giornata del desk. */
export const fileRegoleInAttesa = (casa = casaSito()) => join(casa, "regole-in-attesa.json");

interface FileSegretiSito {
  telegram_token?: string;
  telegram_chat_id?: string;
  github_token?: string;
  /** utente/repository */
  repo?: string;
  /** solo se il sito sta a un indirizzo diverso da quello solito di GitHub Pages */
  indirizzo?: string;
  /** facoltativi: l'indirizzo Gmail che manda il link, dove arriva, e la password per le app di quell'account */
  email_da?: string;
  email_a?: string;
  email_password?: string;
}

export interface SegretiSito {
  telegram: string;
  chat: string;
  github: string;
  repo: string;
  indirizzo: string;
}

function scriviPrivato(file: string, testo: string): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, testo, { mode: 0o600 });
  chmodSync(file, 0o600);
}

function leggiFile(file: string): FileSegretiSito {
  if (!existsSync(file)) return {};
  if (statSync(file).mode & 0o077) throw new Error(`${file} è leggibile da altri: sistemalo con «chmod 600 ${file}».`);
  try {
    const x: unknown = JSON.parse(readFileSync(file, "utf8"));
    return x && typeof x === "object" ? (x as FileSegretiSito) : {};
  } catch {
    throw new Error(`${file} si è rovinato: non è più un JSON valido. Cancellalo e rifai «bun run sito github …» e «bun run sito bot».`);
  }
}

/** Aggiunge o cambia dei campi senza toccare gli altri. Il file resta leggibile solo da te. */
export function salvaNeiSegreti(campi: FileSegretiSito, file = fileSegretiSito()): void {
  scriviPrivato(file, `${JSON.stringify({ ...leggiFile(file), ...campi }, null, 2)}\n`);
}

const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

/** «utente/repository», anche se incolli l'indirizzo intero. null se non ha quella forma. */
export function repoDa(testo: string): string | null {
  const pulito = testo
    .trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
    .replace(/\.git$/i, "")
    .replace(/\/+$/, "");
  return REPO.test(pulito) ? pulito : null;
}

/** L'indirizzo di GitHub Pages di quel repository. */
export function indirizzoDi(repo: string): string {
  const [utente, nome] = repo.split("/") as [string, string];
  const dominio = `${utente.toLowerCase()}.github.io`;
  return nome.toLowerCase() === dominio ? `https://${dominio}/` : `https://${dominio}/${nome}/`;
}

/** Quello che serve per accendere il sito. Se manca qualcosa dice quale comando lo mette, senza mostrare niente. */
export function leggiSegretiSito(file = fileSegretiSito()): SegretiSito {
  if (!existsSync(file)) throw new Error("Il sito non è ancora preparato: prima «bun run sito github utente/repository», poi «bun run sito bot».");
  const s = leggiFile(file);
  const repo = repoDa(String(s.repo ?? ""));
  const github = String(s.github_token ?? "").trim();
  if (!repo || !github) throw new Error("Manca il repository del sito o il suo token: «bun run sito github utente/repository».");
  const telegram = String(s.telegram_token ?? "").trim();
  if (!telegram) throw new Error("Manca il bot del sito: «bun run sito bot».");
  const chat = String(s.telegram_chat_id ?? "").trim();
  if (!chat) throw new Error("Il bot del sito non sa ancora qual è la tua chat: «bun run sito bot», e scrivigli una parola mentre aspetta.");
  const indirizzo = String(s.indirizzo ?? "").trim() || indirizzoDi(repo);
  return { telegram, chat, github, repo, indirizzo: indirizzo.endsWith("/") ? indirizzo : `${indirizzo}/` };
}

/** L'email del link, se è preparata: null se no. Si rilegge a ogni link, così aggiungerla o toglierla vale subito. */
export function leggiPosta(file = fileSegretiSito()): Posta | null {
  if (!existsSync(file)) return null;
  const s = leggiFile(file);
  const da = indirizzoEmail(s.email_da);
  const server = da ? serverDi(da) : null;
  const password = passwordApp(String(s.email_password ?? ""));
  if (!da || !server || !password) return null;
  return { ...server, da, a: indirizzoEmail(s.email_a) ?? da, password };
}

// ───────────────────────────── i codici

export interface Codice {
  codice: string;
  /** fino a quando vale, in millisecondi */
  fino: number;
  creato: number;
}

/** 16 byte a caso: 22 lettere. Nessuno li indovina, neanche provando per anni. */
export const CODICE = /^[A-Za-z0-9_-]{22}$/;

export function nuovoCodice(casuale: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  return Buffer.from(casuale(16)).toString("base64url");
}

/** I codici salvati; quelli rovinati o scaduti non contano. */
export function codiciValidi(adesso: number, file = fileCodici()): Codice[] {
  let lista: unknown = [];
  try {
    lista = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
  if (!Array.isArray(lista)) return [];
  return lista.filter((c): c is Codice => c && typeof c.codice === "string" && CODICE.test(c.codice) && Number.isFinite(c.fino) && Number.isFinite(c.creato) && c.fino > adesso);
}

export function salvaCodici(lista: Codice[], file = fileCodici()): void {
  scriviPrivato(file, `${JSON.stringify(lista)}\n`);
}

/** Il link ogni quarto d'ora: se è acceso, quando arriva il prossimo, e il messaggio di quello di adesso (da cancellare). */
export interface Ogni15 {
  acceso: boolean;
  prossimo: number;
  messaggio: number | null;
}

const SPENTO: Ogni15 = { acceso: false, prossimo: 0, messaggio: null };

export function leggiOgni15(file = fileOgni15()): Ogni15 {
  try {
    const x = JSON.parse(readFileSync(file, "utf8")) as Partial<Ogni15>;
    return { acceso: x.acceso === true, prossimo: Number.isFinite(x.prossimo) ? Number(x.prossimo) : 0, messaggio: Number.isInteger(x.messaggio) ? Number(x.messaggio) : null };
  } catch {
    return SPENTO;
  }
}

export function salvaOgni15(stato: Ogni15, file = fileOgni15()): void {
  scriviPrivato(file, `${JSON.stringify(stato)}\n`);
}

// ───────────────────────────── la busta

/**
 * Quello che va su GitHub. I dati sono cifrati con una chiave nuova a ogni pubblicazione; quella chiave è chiusa una
 * volta per ogni codice aperto. Chi ha un codice apre la sua copia della chiave e legge; un codice scaduto non ha più
 * la sua copia, e non legge niente di quello che si pubblica dopo.
 */
export interface Busta {
  v: 1;
  pubblicato: number;
  chiavi: { sale: string; iv: string; dentro: string }[];
  iv: string | null;
  dati: string | null;
}

const INFO = new TextEncoder().encode("desk-sito/1");
const b64 = (u: Uint8Array | ArrayBuffer) => Buffer.from(u instanceof ArrayBuffer ? new Uint8Array(u) : u).toString("base64");
const aCaso = (n: number) => crypto.getRandomValues(new Uint8Array(n));

async function chiaveDelCodice(codice: string, sale: Uint8Array): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", Buffer.from(codice, "base64url"), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: sale, info: INFO }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt"]);
}

export async function chiudiInBusta(dati: unknown, codici: Codice[], pubblicato: number): Promise<Busta> {
  if (!codici.length) return { v: 1, pubblicato, chiavi: [], iv: null, dati: null };
  const grezza = aCaso(32);
  const chiave = await crypto.subtle.importKey("raw", grezza, "AES-GCM", false, ["encrypt"]);
  const iv = aCaso(12);
  const cifrati = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, chiave, new TextEncoder().encode(JSON.stringify(dati)));
  const chiavi: Busta["chiavi"] = [];
  for (const c of codici) {
    const sale = aCaso(16);
    const ivc = aCaso(12);
    const dentro = await crypto.subtle.encrypt({ name: "AES-GCM", iv: ivc }, await chiaveDelCodice(c.codice, sale), new TextEncoder().encode(JSON.stringify({ k: b64(grezza), fino: c.fino })));
    chiavi.push({ sale: b64(sale), iv: b64(ivc), dentro: b64(dentro) });
  }
  return { v: 1, pubblicato, chiavi, iv: b64(iv), dati: b64(cifrati) };
}

/**
 * I giorni passati non cambiano più: vanno in un file a parte, sul ramo «storico», chiusi con una chiave sola che viaggia
 * dentro la busta dei dati. Così si scrive di nuovo solo quando si aggiunge un giorno, e ogni volta con una chiave
 * nuova: chi aveva un link scaduto si tiene la chiave di prima, che non apre niente di quello che si scrive dopo.
 */
export interface BustaStorico {
  v: 1;
  iv: string;
  dati: string;
}

export async function chiudiStorico(dati: unknown, grezza: Uint8Array): Promise<BustaStorico> {
  const chiave = await crypto.subtle.importKey("raw", grezza, "AES-GCM", false, ["encrypt"]);
  const iv = aCaso(12);
  const cifrati = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, chiave, new TextEncoder().encode(JSON.stringify(dati)));
  return { v: 1, iv: b64(iv), dati: b64(cifrati) };
}

// ───────────────────────────── il riassunto

export interface GiornoSito {
  giorno: string;
  risultato: number;
  chiuse: number;
  vinte: number;
}

export type PosizioneSito = Omit<PosizioneEssenziale, "prezzo" | "t">;

export interface DeskSito extends Omit<EssenzialeDesk, "chiusura" | "posizioni" | "ultimoPrezzo"> {
  posizioni: PosizioneSito[];
  /** le regole di adesso, e il cambio chiesto dal sito che aspetta la sera */
  strategia?: StrategiaSito | null;
  /** le ultime giornate registrate, dalla più recente: quello che si è incassato */
  giornate: GiornoSito[];
  /** dall'inizio della prova: l'incassato di tutte le giornate più quello che fanno adesso le aperte */
  tutta: { giornate: number; risultato: number; chiuse: number; vinte: number };
}

export interface RiassuntoSito {
  ora: number;
  desk: DeskSito[];
  /** la chiave del file dei giorni passati, se è già sul sito */
  storico?: { k: string } | null;
  /** il bot del sito: i tasti della pagina aprono Telegram su di lui */
  bot?: string | null;
  /** le voci tra cui scegliere la strategia: quelle di «bun ricerca/metti.ts» */
  menu?: typeof MENU;
}

const cent = (x: number) => Math.round(x * 100) / 100;

/**
 * Dalla pagina del telefono, quello che va sul sito: i conti sì; lo stato del tasto della piattaforma no (i tasti del
 * sito passano dal bot), e nemmeno l'ultimo prezzo dei titoli, che è della fonte.
 */
export function riassuntoDa(essenziale: { ora: number; desk: EssenzialeDesk[] }, panoramica: { desk: Pick<PanoramicaDesk, "id" | "giornate">[] }): RiassuntoSito {
  return {
    ora: essenziale.ora,
    desk: essenziale.desk.map((d): DeskSito => {
      const { chiusura: _c, ultimoPrezzo: _u, posizioni, operazioni, ...resto } = d;
      const giornate = panoramica.desk.find((p) => p.id === d.id)?.giornate ?? [];
      return {
        ...resto,
        posizioni: posizioni.map(({ prezzo: _p, t: _t, ...p }) => p),
        operazioni: operazioni.slice(0, QUANTE_OPERAZIONI) as OperazioneEssenziale[],
        giornate: giornate
          .slice(-QUANTE_GIORNATE)
          .reverse()
          .map((g) => ({ giorno: g.giorno, risultato: cent(g.risultato), chiuse: g.chiuse, vinte: g.vinte })),
        tutta: {
          giornate: giornate.length,
          risultato: cent(giornate.reduce((s, g) => s + g.risultato, 0) + (d.giorno ? d.risultato.inCorso : 0)),
          chiuse: giornate.reduce((s, g) => s + g.chiuse, 0),
          vinte: giornate.reduce((s, g) => s + g.vinte, 0),
        },
      };
    }),
  };
}

/** Un giorno passato come lo mostra il sito: gli stessi conti di oggi, fermi alla fine di quel giorno. */
export interface GiornataSito {
  giorno: string;
  risultato: { totale: number; incassato: number; inCorso: number };
  chiuse: number;
  vinte: number;
  patrimonio: number | null;
  /** le posizioni rimaste aperte a fine giornata, ai suoi ultimi prezzi */
  posizioni: PosizioneSito[];
  /** tutte le operazioni chiuse quel giorno, dalla più recente */
  operazioni: OperazioneEssenziale[];
  curva: [number, number][];
}

export interface StoricoSito {
  desk: { id: string; giornate: GiornataSito[] }[];
}

/** I conti di un giorno passato, dal registro di quel giorno. */
export function giornataSito(g: GiornataPiattaforma): GiornataSito {
  const c = contiEssenziali(g);
  return {
    giorno: g.giorno,
    risultato: { totale: cent(c.risultato.totale), incassato: cent(c.risultato.incassato), inCorso: cent(c.risultato.inCorso) },
    chiuse: c.chiuse,
    vinte: c.vinte,
    patrimonio: c.patrimonio === null ? null : cent(c.patrimonio),
    posizioni: c.posizioni.map(({ prezzo: _p, t: _t, ...p }) => p),
    operazioni: c.operazioni,
    curva: riduciCurva(g.curva, PUNTI_STORICO),
  };
}

export type FonteStorico = {
  panoramica(): { desk: Pick<PanoramicaDesk, "id" | "ambiti" | "diretta">[] };
  giornata(desk: string, ambito: string, giorno: string, da?: number, titolo?: string, ultimi?: boolean): GiornataPiattaforma | null;
};

/**
 * Quali giorni passati ci sono (la firma: se non cambia, non c'è niente di nuovo da scrivere) e, solo se serve, i loro
 * conti. Sono i giorni della stessa prova che si vede adesso, tranne quello mostrato in alto, che si aggiorna ancora.
 */
export function giorniPassati(p: FonteStorico, quanti = GIORNI_STORICO): { firma: string; leggi: () => StoricoSito } {
  const elenco = p.panoramica().desk.map((d) => {
    const diretta = d.diretta;
    const giorni = diretta ? (d.ambiti.find((a) => a.id === diretta.ambito)?.giorni ?? []).filter((g) => g !== diretta.giorno) : [];
    return { id: d.id, ambito: diretta?.ambito ?? "", giorni: giorni.slice(-quanti).reverse() };
  });
  return {
    firma: elenco.map((e) => `${e.id}:${e.ambito}:${e.giorni.join(",")}`).join(";"),
    leggi: () => ({
      desk: elenco.map((e) => ({
        id: e.id,
        giornate: e.giorni.map((g) => p.giornata(e.id, e.ambito, g, 0, "", true)).filter((g): g is GiornataPiattaforma => g !== null).map(giornataSito),
      })),
    }),
  };
}

// ───────────────────────────── GitHub

export class ErroreGitHub extends Error {
  constructor(
    messaggio: string,
    public stato = 0,
  ) {
    super(messaggio);
  }
}

export type Chiamata = (indirizzo: string, init: RequestInit) => Promise<Response>;

/** Cosa vuol dire una risposta di GitHub, in parole: mai il token. */
function spiega(stato: number, messaggio: string, repo: string): string {
  if (stato === 401) return "GitHub non riconosce il token: è scaduto o copiato male. Fanne uno nuovo e salvalo con «bun run sito github».";
  if ((stato === 403 || stato === 429) && /rate limit|abuse/i.test(messaggio)) return "GitHub chiede di rallentare: riprovo tra poco.";
  if (stato === 403 || stato === 404) return `il token non può scrivere su ${repo}, o il repository non c'è: nel token serve quel repository con «Contents: Read and write».`;
  if (stato === 409) return `il repository ${repo} è vuoto: «bun run sito github ${repo}» ci mette la pagina.`;
  return `GitHub ha risposto ${stato}${messaggio ? `: ${messaggio.slice(0, 200)}` : ""}`;
}

export interface PortaSito {
  /** Mette la busta sul ramo «dati», al posto di quella di prima: il ramo resta di un passo solo. */
  pubblica(contenuto: string): Promise<void>;
  /** Lo stesso per i giorni passati, sul ramo «storico». */
  pubblicaStorico?(contenuto: string): Promise<void>;
}

export interface GitHub extends PortaSito {
  repository(): Promise<{ privato: boolean }>;
  /** l'impronta git della pagina sul ramo principale; null se non c'è */
  impronta(percorso: string): Promise<string | null>;
  scrivi(percorso: string, contenuto: string, impronta: string | null): Promise<void>;
}

export function gitHub(repo: string, token: string, chiama: Chiamata = fetch): GitHub {
  const api = async (metodo: string, percorso: string, corpo?: unknown): Promise<any> => {
    let r: Response;
    try {
      r = await chiama(`https://api.github.com/repos/${repo}${percorso}`, {
        method: metodo,
        headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "desk-sito" },
        body: corpo === undefined ? undefined : JSON.stringify(corpo),
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new ErroreGitHub("GitHub non è raggiungibile");
    }
    const x = (await r.json().catch(() => null)) as { message?: string } | null;
    if (!r.ok) throw new ErroreGitHub(spiega(r.status, String(x?.message ?? ""), repo), r.status);
    return x;
  };
  /** Un file solo su un ramo di un passo solo: senza genitori, ogni pubblicazione prende il posto della precedente. */
  const suRamo = async (ramo: string, file: string, messaggio: string, contenuto: string) => {
    const albero = await api("POST", "/git/trees", { tree: [{ path: file, mode: "100644", type: "blob", content: contenuto }] });
    const passo = await api("POST", "/git/commits", { message: messaggio, tree: albero.sha, parents: [] });
    try {
      await api("PATCH", `/git/refs/heads/${ramo}`, { sha: passo.sha, force: true });
    } catch (e) {
      if (!(e instanceof ErroreGitHub) || e.stato !== 422) throw e;
      await api("POST", "/git/refs", { ref: `refs/heads/${ramo}`, sha: passo.sha });
    }
  };
  return {
    pubblica: (contenuto) => suRamo("dati", "dati.json", "Il riassunto, cifrato", contenuto),
    pubblicaStorico: (contenuto) => suRamo("storico", "storico.json", "I giorni passati, cifrati", contenuto),
    async repository() {
      const x = await api("GET", "");
      return { privato: Boolean(x?.private) };
    },
    async impronta(percorso) {
      try {
        const x = await api("GET", `/contents/${percorso}`);
        return typeof x?.sha === "string" ? x.sha : null;
      } catch (e) {
        if (e instanceof ErroreGitHub && e.stato === 404) return null;
        throw e;
      }
    },
    async scrivi(percorso, contenuto, impronta) {
      await api("PUT", `/contents/${percorso}`, { message: "La pagina del sito", content: Buffer.from(contenuto).toString("base64"), ...(impronta ? { sha: impronta } : {}) });
    },
  };
}

// ───────────────────────────── la pagina

/** La pagina del sito, col nome del repository dentro: è lì che va a prendere la busta. */
export function testoPagina(repo: string, sorgente = readFileSync(join(dirProgetto(), "src", "sito.html"), "utf8")): string {
  if (!REPO.test(repo)) throw new Error("repository non valido");
  return sorgente.replaceAll("__REPO__", repo);
}

/** L'impronta che git darebbe a quel testo: se è uguale a quella su GitHub, la pagina è già quella giusta. */
export function improntaGit(testo: string): string {
  const byte = Buffer.from(testo);
  return new Bun.CryptoHasher("sha1").update(Buffer.concat([Buffer.from(`blob ${byte.length}\0`), byte])).digest("hex");
}

/** Mette la pagina sul ramo principale, se è cambiata. true se l'ha scritta adesso. */
export async function aggiornaPagina(g: GitHub, repo: string, sorgente?: string): Promise<boolean> {
  const pagina = testoPagina(repo, sorgente);
  const la = await g.impronta("index.html");
  if (la === improntaGit(pagina)) return false;
  await g.scrivi("index.html", pagina, la);
  return true;
}

// ───────────────────────────── il bot e il giro

export type Comando =
  | { tipo: "codice"; minuti: number }
  | { tipo: "ogni15" }
  | { tipo: "basta" }
  | { tipo: "stato" }
  | { tipo: "aiuto"; capito: boolean }
  /** dal tasto «Chiudi» del sito: un titolo solo, o tutte le posizioni (titolo null) */
  | { tipo: "chiudi"; desk: string; titolo: string | null }
  /** dal tasto «Cambia strategia» del sito */
  | { tipo: "regole"; desk: string; cambio: Cambio | "annulla" };

const SIGLA_MODO: Record<string, Modo> = { l: "long", s: "short", i: "insieme" };
const daB64 = (x: string): string | null => {
  const t = Buffer.from(x, "base64url").toString("utf8");
  return Buffer.from(t, "utf8").toString("base64url") === x ? t : null;
};

/**
 * Quello che porta un tasto del sito: il link «t.me/<bot>?start=…» fa arrivare qui «/start …». Le lettere maiuscole
 * contano (titoli e nomi sono in base64url), quindi si legge prima di tutto il resto.
 *   c-<desk>                         chiudi tutte le posizioni
 *   c-<desk>-<titolo>                chiudi quella posizione
 *   r-<desk>-<l|s|i>-<uscita>-<ingresso>   metti quelle regole
 *   r-<desk>-indietro | r-<desk>-annulla
 */
export function daSito(carico: string): Comando | null {
  let m = /^c-([a-z0-9]+)$/.exec(carico);
  if (m) return { tipo: "chiudi", desk: m[1]!, titolo: null };
  m = /^c-([a-z0-9]+)-([A-Za-z0-9_-]+)$/.exec(carico);
  if (m) {
    const titolo = daB64(m[2]!);
    return titolo && titoloValido(titolo) ? { tipo: "chiudi", desk: m[1]!, titolo } : null;
  }
  m = /^r-([a-z0-9]+)-(indietro|annulla)$/.exec(carico);
  if (m) return { tipo: "regole", desk: m[1]!, cambio: m[2] === "annulla" ? "annulla" : { tipo: "indietro" } };
  m = /^r-([a-z0-9]+)-([lsi])-([A-Z0-9]{1,4})-([A-Za-z0-9_-]+)$/.exec(carico);
  if (m) {
    const ingresso = daB64(m[4]!);
    return ingresso && MODI.includes(SIGLA_MODO[m[2]!]!) ? { tipo: "regole", desk: m[1]!, cambio: { tipo: "scelta", ingresso, uscita: m[3]!, modo: SIGLA_MODO[m[2]!]! } } : null;
  }
  return null;
}

/** /codice, /codice 60, /codice 2h, /ogni15, /basta, /stato, e i tasti del sito. Il resto riceve l'aiuto. */
export function leggiComando(testo: string): Comando {
  const avvio = /^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{1,64})$/.exec(testo.trim());
  const dalSito = avvio ? daSito(avvio[1]!) : null;
  if (dalSito) return dalSito;
  const t = testo.trim().toLowerCase().replace(/^\/(\w+)@\w+/, "/$1");
  const codice = /^\/?(?:codice|link|sito)(?:\s+(\d+)\s*(m|min|minuti|h|ora|ore)?)?$/.exec(t);
  if (codice) {
    const n = codice[1] ? Number(codice[1]) * (/^(h|ora|ore)$/.test(codice[2] ?? "") ? 60 : 1) : MINUTI_DI_SOLITO;
    return { tipo: "codice", minuti: Math.min(Math.max(n, 1), MINUTI_AL_MASSIMO) };
  }
  if (/^\/?(ogni\s*15|ogni15minuti|automatico)$/.test(t)) return { tipo: "ogni15" };
  if (/^\/?(basta|chiudi|chiudili|stop)$/.test(t)) return { tipo: "basta" };
  if (/^\/?stato$/.test(t)) return { tipo: "stato" };
  return { tipo: "aiuto", capito: /^\/?(start|aiuto|help)$/.test(t) || avvio !== null };
}

/** Sempre lo stesso oggetto: così le email del giorno stanno in una conversazione sola. */
export const OGGETTO_EMAIL = "🔑 Link del sito dei risultati";
const html_ = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const AIUTO = [
  "Sono il bot del sito dei risultati. Ogni link che ti mando è nuovo e vale per poco.",
  "",
  `/codice — un link nuovo, che vale ${MINUTI_DI_SOLITO} minuti`,
  "/codice 60 — lo stesso, per 60 minuti (al massimo 24 ore: /codice 24h)",
  "/ogni15 — un link nuovo ogni 15 minuti, da solo e senza suono, finché non scrivi /basta",
  "/basta — chiude subito tutti i link e ferma quelli ogni 15 minuti",
  "/stato — quali link sono aperti",
  "",
  "Sul sito i tasti «Chiudi» e «Cambia strategia» aprono questa chat: tocchi «Avvia» e la richiesta arriva al desk. Funzionano solo dal tuo Telegram.",
].join("\n");

/** Quello che i tasti del sito fanno fare: chiudere posizioni e cambiare le regole, sempre passando dal desk. */
export interface AzioniSito {
  chiudi(desk: string, titolo: string | null): { status: number; testo: string };
  /** la richiesta di chiusura è ancora lì: il desk non l'ha presa */
  inAttesa(desk: string, titolo: string | null): boolean;
  regole: Pick<CambiRegole, "chiedi" | "annulla" | "applica">;
}

export interface OpzioniSito {
  telegram: Telegram;
  porta: PortaSito;
  riassunto: () => RiassuntoSito;
  /** i giorni passati: se non c'è, il sito mostra solo la giornata di adesso */
  giorniPassati?: () => { firma: string; leggi: () => StoricoSito };
  fileCodici: string;
  indirizzo: string;
  adesso: () => number;
  /** il fuso in cui scrivere le ore nei messaggi */
  fuso: string;
  /** il link ogni quarto d'ora: dove sta scritto se è acceso */
  fileOgni15: string;
  /** i link ogni quarto d'ora arrivano senza suono, e quello di prima si cancella: in chat resta solo quello buono */
  messaggi?: { mandaZitto(testo: string): Promise<number | null>; cancella(id: number): Promise<void> };
  /** i link ogni quarto d'ora arrivano anche per email, se è preparata: false se non lo è, un errore se non parte */
  email?: (oggetto: string, testo: string, html: string) => Promise<boolean>;
  /** i tasti del sito: senza, il bot risponde che da qui non si fa niente */
  azioni?: AzioniSito;
  casuale?: (n: number) => Uint8Array;
  di?: (riga: string) => void;
}

export class Sito {
  /** i codici che c'erano nell'ultima busta pubblicata; null finché non se n'è pubblicata nessuna */
  private firma: string | null = null;
  private ultima = 0;
  private fallite = 0;
  private avvisato = false;
  /** l'email del link non parte: detto una volta su Telegram, e detto quando riparte */
  private emailGiu = false;
  /** il file dei giorni passati già sul sito: quali giorni ha, e la chiave che lo apre */
  private storico: { firma: string; k: string } | null = null;
  private storicoGiu = false;
  /** le richieste di chiusura mandate al desk, finché non le prende */
  private chiusure: { desk: string; titolo: string | null; chiesta: number }[] = [];
  private coda: Promise<unknown> = Promise.resolve();

  constructor(private o: OpzioniSito) {}

  private ora = (t: number) => oraLocale(t, this.o.fuso);
  private di = (riga: string) => this.o.di?.(riga);

  /** Pubblica adesso. Una pubblicazione alla volta: il bot e il giro non si pestano i piedi. */
  pubblica(): Promise<boolean> {
    const fatto = this.coda.then(() => this.pubblicaOra());
    this.coda = fatto.catch(() => undefined);
    return fatto;
  }

  private async pubblicaOra(): Promise<boolean> {
    const adesso = this.o.adesso();
    const codici = codiciValidi(adesso, this.o.fileCodici);
    const firma = codici.map((c) => c.codice).join(",");
    // I giorni passati solo se qualcuno può leggerli, e solo se ne è arrivato uno nuovo.
    if (codici.length) await this.aggiornaStorico();
    try {
      // Senza codici aperti sul sito non resta niente da leggere: solo la busta vuota.
      const busta = await chiudiInBusta(codici.length ? { ...this.o.riassunto(), storico: this.storico ? { k: this.storico.k } : null } : null, codici, adesso);
      await this.o.porta.pubblica(JSON.stringify(busta));
    } catch (e) {
      this.fallite++;
      const perche = e instanceof Error ? e.message : "errore imprevisto";
      this.di(`Il sito non si aggiorna: ${perche}`);
      if (this.fallite >= FALLITE_PER_AVVISARE && !this.avvisato) {
        this.avvisato = true;
        await this.o.telegram.manda(`⚠️ Il sito non si aggiorna: ${perche.replace(/[.:]?$/, ".")} Riprovo da solo ogni ${GIRO_MS / 1000} secondi.`);
      }
      return false;
    }
    if (this.avvisato) await this.o.telegram.manda("✅ Il sito si aggiorna di nuovo.");
    this.fallite = 0;
    this.avvisato = false;
    this.firma = firma;
    this.ultima = adesso;
    return true;
  }

  /**
   * Il file dei giorni passati, se ne è arrivato uno nuovo (o se non c'è ancora): con una chiave nuova ogni volta. Se
   * GitHub non lo prende resta quello di prima con la sua chiave, e il resto del sito va avanti lo stesso.
   */
  private async aggiornaStorico(): Promise<void> {
    if (!this.o.giorniPassati || !this.o.porta.pubblicaStorico) return;
    try {
      const { firma, leggi } = this.o.giorniPassati();
      if (this.storico?.firma === firma) return;
      const grezza = aCaso(32);
      await this.o.porta.pubblicaStorico(JSON.stringify(await chiudiStorico(leggi(), grezza)));
      this.storico = { firma, k: b64(grezza) };
      if (this.storicoGiu) this.di("I giorni passati sono di nuovo sul sito.");
      this.storicoGiu = false;
    } catch (e) {
      if (!this.storicoGiu) this.di(`I giorni passati non vanno sul sito: ${e instanceof Error ? e.message : "errore imprevisto"}`);
      this.storicoGiu = true;
    }
  }

  /**
   * Ogni mezzo minuto: se un link è scaduto, se uno è stato chiuso dal PC («bun run sito basta») o se è ora di
   * aggiornare, si pubblica. Senza link aperti non si pubblica niente, tranne la busta vuota quando l'ultimo muore.
   */
  async giro(): Promise<void> {
    const adesso = this.o.adesso();
    const regoleCambiate = await this.azioni(adesso);
    const ogni15 = leggiOgni15(this.o.fileOgni15);
    if (ogni15.acceso && adesso >= ogni15.prossimo) await this.ruota(adesso, ogni15, true);
    const codici = codiciValidi(adesso, this.o.fileCodici);
    const cambiati = codici.map((c) => c.codice).join(",") !== this.firma || (regoleCambiate && codici.length > 0);
    // Una pubblicazione fallita non cambia né la firma né l'ora dell'ultima: al giro dopo si riprova da sé.
    const daAggiornare = codici.length > 0 && adesso - this.ultima >= OGNI_MS;
    if (cambiati || daAggiornare) await this.pubblica();
  }

  /**
   * Ogni giro: i cambi di regole che aspettavano la fine della giornata, se adesso si possono mettere; e le richieste di
   * chiusura che il desk non ha preso. true se le regole sono cambiate (il sito va aggiornato).
   */
  private async azioni(adesso: number): Promise<boolean> {
    const a = this.o.azioni;
    if (!a) return false;
    let testi: string[] = [];
    try {
      testi = a.regole.applica();
    } catch (e) {
      this.di(`Cambio di regole non riuscito: ${e instanceof Error ? e.message : "errore imprevisto"}`);
    }
    for (const t of testi) await this.o.telegram.manda(t);
    const rimaste: typeof this.chiusure = [];
    for (const r of this.chiusure) {
      if (!a.inAttesa(r.desk, r.titolo)) continue;
      if (adesso - r.chiesta < ATTESA_PRESA_MS) {
        rimaste.push(r);
        continue;
      }
      const cosa = r.titolo ? `di chiudere ${r.titolo}` : "di chiudere le posizioni aperte";
      await this.o.telegram.manda(
        `⚠️ Il desk non ha ancora preso la richiesta ${cosa}. Forse è fermo, o gira col programma di prima${r.titolo ? ", che il tasto di una posizione sola non lo conosce" : ""}: in quel caso «bun run prove riavvia» e poi riprova. La richiesta scade da sola dopo cinque minuti.`,
      );
    }
    this.chiusure = rimaste;
    return testi.length > 0;
  }

  /**
   * Il link del quarto d'ora: uno nuovo, buono fino al prossimo più due minuti. I quarti restano fissi (15:00, 15:15…)
   * anche se il giro arriva qualche secondo dopo; se il PC era spento si riparte da adesso.
   */
  private async ruota(adesso: number, prima: Ogni15, zitto: boolean): Promise<void> {
    const base = prima.acceso && adesso - prima.prossimo < OGNI15_MS ? prima.prossimo : adesso;
    const prossimo = base + OGNI15_MS;
    const nuovo: Codice = { codice: nuovoCodice(this.o.casuale), fino: prossimo + SOVRAPPOSIZIONE_MS, creato: adesso };
    salvaCodici([...codiciValidi(adesso, this.o.fileCodici), nuovo], this.o.fileCodici);
    // Prima di pubblicare si segna il prossimo: se GitHub è lento, il giro dopo non ne fa un altro.
    salvaOgni15({ ...prima, acceso: true, prossimo }, this.o.fileOgni15);
    const ok = await this.pubblica();
    const testo = [
      ...(zitto ? [] : ["Fatto: da adesso ti mando un link nuovo ogni 15 minuti, senza suono, e cancello quello di prima. Per fermarli: /basta", ""]),
      `🔑 Link fino alle ${this.ora(nuovo.fino)} (il prossimo arriva alle ${this.ora(prossimo)}):`,
      `${this.o.indirizzo}#${nuovo.codice}`,
      ...(ok ? [] : ["", "GitHub adesso non risponde: il link funziona appena il sito si aggiorna."]),
    ].join("\n");
    const id = zitto && this.o.messaggi ? await this.o.messaggi.mandaZitto(testo) : await this.o.telegram.manda(testo);
    if (prima.messaggio !== null) await this.o.messaggi?.cancella(prima.messaggio).catch(() => undefined);
    salvaOgni15({ acceso: true, prossimo, messaggio: id }, this.o.fileOgni15);
    await this.perEmail(`${this.o.indirizzo}#${nuovo.codice}`, nuovo.fino, prossimo, ok);
  }

  /** Lo stesso link per email. Se non parte il link resta su Telegram, e il bot lo dice una volta sola. */
  private async perEmail(link: string, fino: number, prossimo: number, ok: boolean): Promise<void> {
    if (!this.o.email) return;
    const nota = ok ? "" : "GitHub adesso non risponde: il link funziona appena il sito si aggiorna.";
    const fine = "I link delle email di prima sono già scaduti. Per fermare questi link scrivi /basta al bot del sito, su Telegram.";
    const testo = [`Link nuovo, vale fino alle ${this.ora(fino)} (il prossimo arriva alle ${this.ora(prossimo)}):`, link, "", ...(nota ? [nota, ""] : []), fine].join("\n");
    const html = [
      `<p>Link nuovo, vale fino alle <b>${this.ora(fino)}</b> (il prossimo arriva alle ${this.ora(prossimo)}).</p>`,
      `<p><a href="${html_(link)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#1f6feb;color:#fff;text-decoration:none">Apri il sito dei risultati</a></p>`,
      ...(nota ? [`<p>${html_(nota)}</p>`] : []),
      `<p style="color:#666;font-size:13px">${html_(fine)}</p>`,
    ].join("\n");
    try {
      const mandata = await this.o.email(OGGETTO_EMAIL, testo, html);
      if (mandata && this.emailGiu) {
        this.emailGiu = false;
        await this.o.telegram.manda("✅ L'email col link riparte.");
      }
    } catch (e) {
      const perche = e instanceof ErrorePosta ? e.message : "errore imprevisto";
      this.di(`L'email col link non parte: ${perche}`);
      if (this.emailGiu) return;
      this.emailGiu = true;
      const frase = /[.!?]$/.test(perche) ? perche : perche.replace(/:?$/, ".");
      await this.o.telegram.manda(`⚠️ L'email col link non parte: ${frase} I link continuano ad arrivare qui; riprovo col prossimo.`);
    }
  }

  /** Un messaggio arrivato dalla tua chat. */
  async comando(testo: string): Promise<void> {
    const c = leggiComando(testo);
    const adesso = this.o.adesso();
    if (c.tipo === "chiudi" || c.tipo === "regole") {
      const a = this.o.azioni;
      if (!a) {
        await this.o.telegram.manda("Da qui non posso chiedere niente al desk.");
        return;
      }
      if (c.tipo === "chiudi") {
        const esito = a.chiudi(c.desk, c.titolo);
        if (esito.status === 202) {
          this.chiusure.push({ desk: c.desk, titolo: c.titolo, chiesta: adesso });
          await this.o.telegram.manda(`✋ ${esito.testo} Ogni chiusura passa dai controlli di sempre; la vedi sul sito tra le chiuse.`);
        } else await this.o.telegram.manda(`⚠️ ${esito.testo}`);
        return;
      }
      await this.o.telegram.manda(c.cambio === "annulla" ? a.regole.annulla(c.desk) : a.regole.chiedi(c.desk, c.cambio));
      // Il sito mostra subito il cambio in attesa (o le regole nuove).
      if (codiciValidi(adesso, this.o.fileCodici).length) await this.pubblica();
      return;
    }
    if (c.tipo === "aiuto") {
      await this.o.telegram.manda(c.capito ? AIUTO : `Non ho capito. ${AIUTO}`);
      return;
    }
    if (c.tipo === "stato") {
      const codici = codiciValidi(adesso, this.o.fileCodici);
      const ogni15 = leggiOgni15(this.o.fileOgni15);
      const quando = this.ultima ? `Ultimo aggiornamento del sito alle ${this.ora(this.ultima)}.` : "Il sito non è ancora stato aggiornato da quando è acceso.";
      const giro = ogni15.acceso ? ` Link ogni 15 minuti: acceso, il prossimo alle ${this.ora(ogni15.prossimo)}.` : "";
      await this.o.telegram.manda(`${codici.length ? `Link aperti: ${codici.length}, fino alle ${codici.map((x) => this.ora(x.fino)).join(", ")}.` : "Nessun link aperto: il sito non si legge."}${giro} ${quando}`);
      return;
    }
    if (c.tipo === "ogni15") {
      const ogni15 = leggiOgni15(this.o.fileOgni15);
      if (ogni15.acceso) {
        await this.o.telegram.manda(`I link ogni 15 minuti sono già accesi: il prossimo arriva alle ${this.ora(ogni15.prossimo)}. Per fermarli: /basta`);
        return;
      }
      await this.ruota(adesso, SPENTO, false);
      return;
    }
    if (c.tipo === "basta") {
      const quanti = codiciValidi(adesso, this.o.fileCodici).length;
      const ogni15 = leggiOgni15(this.o.fileOgni15);
      salvaCodici([], this.o.fileCodici);
      salvaOgni15(SPENTO, this.o.fileOgni15);
      if (ogni15.messaggio !== null) await this.o.messaggi?.cancella(ogni15.messaggio).catch(() => undefined);
      const ok = await this.pubblica();
      const fermo = ogni15.acceso ? " Fermati anche i link ogni 15 minuti." : "";
      await this.o.telegram.manda(
        quanti === 0
          ? `Non c'era nessun link aperto. Il sito non si legge.${fermo}`
          : `🔒 ${quanti === 1 ? "Chiuso l'unico link" : `Chiusi ${quanti} link`}: il sito non si legge più con nessuno${ok ? "" : " (appena GitHub risponde)"}.${fermo} Il prossimo /codice ne apre uno nuovo.`,
      );
      return;
    }
    const codici = codiciValidi(adesso, this.o.fileCodici);
    if (codici.length >= LINK_AL_MASSIMO) {
      await this.o.telegram.manda(`Ci sono già ${codici.length} link aperti: chiudili con /basta e poi chiedine uno nuovo.`);
      return;
    }
    const nuovo: Codice = { codice: nuovoCodice(this.o.casuale), fino: adesso + c.minuti * MINUTO, creato: adesso };
    salvaCodici([...codici, nuovo], this.o.fileCodici);
    const ok = await this.pubblica();
    const durata = c.minuti % 60 === 0 && c.minuti >= 60 ? `${c.minuti / 60} ${c.minuti === 60 ? "ora" : "ore"}` : `${c.minuti} minuti`;
    await this.o.telegram.manda(
      [
        `🔑 Link nuovo, vale fino alle ${this.ora(nuovo.fino)} (${durata}):`,
        `${this.o.indirizzo}#${nuovo.codice}`,
        "",
        ok ? "Chi lo apre vede i risultati fino a quell'ora: giralo solo a chi vuoi. Per chiuderlo prima: /basta" : "GitHub adesso non risponde: il link funziona appena il sito si aggiorna, riprovo da solo.",
      ].join("\n"),
    );
  }
}

// ───────────────────────────── il servizio

const UNITA = "desk-sito.service";
const fileUnitaSito = (s: Sistema) => join(dirname(fileUnita(s.ambiente)), UNITA);

export function testoUnitaSito(s: Pick<Sistema, "bun" | "progetto" | "dove" | "ambiente">): string {
  const variabili = variabiliServizio(s.ambiente);
  if (s.ambiente.DESK_SITO_HOME) variabili.DESK_SITO_HOME = s.ambiente.DESK_SITO_HOME;
  return testoServizio(
    { bun: s.bun, progetto: s.progetto, percorso: percorsoServizio(s), variabili },
    {
      nota: "Scritto da «bun run sito accendi». Per toglierlo: «bun run sito spegni».",
      descrizione: "Il sito dei risultati del desk di trading (solo lettura, nessun conto)",
      comando: "src/sito.ts",
      senzaLimite: true,
      attesaSec: 120,
    },
  );
}

function systemd(s: Sistema): boolean {
  if (s.piattaforma === "linux" && s.dove("systemctl") && s.esegui(sc("show-environment")).codice === 0) return true;
  s.di("Qui non c'è il systemd dell'utente: il sito si accende a mano, con «bun run sito», in un terminale da lasciare aperto.");
  return false;
}

const attivo = (s: Sistema) => s.esegui(sc("is-active", UNITA)).uscita.trim() === "active";
const righe = (s: Sistema, n: number) => s.esegui(["journalctl", "--user", "-u", UNITA, "-n", String(n), "--no-pager", "-o", "cat"]).uscita;

export function accendiSito(s: Sistema = sistemaVero(), attesaMs = 8000): boolean {
  if (!systemd(s)) return false;
  const file = fileUnitaSito(s);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, testoUnitaSito(s));
  s.esegui(sc("daemon-reload"));
  s.esegui(sc("reset-failed", UNITA));
  const avvio = s.esegui(sc("enable", "--now", UNITA));
  if (avvio.codice !== 0) {
    s.di(`Non riesco ad accendere il servizio del sito: ${avvio.uscita || "systemctl ha risposto con un errore"}`);
    return false;
  }
  if (attesaMs) Bun.sleepSync(attesaMs);
  if (!attivo(s)) {
    s.di("Il servizio del sito è scritto, ma non resta acceso. Ecco cosa dice:");
    s.di(righe(s, 15) || "(nessuna riga nel registro di sistema)");
    s.di("Riprova da solo ogni due minuti; «bun run sito stato» dice come va.");
    return false;
  }
  s.di("Sito ACCESO: riparte da solo ogni volta che entri nel computer. Scrivi /codice al bot del sito per avere il link.");
  s.di("Dopo un «git pull», per usare il programma nuovo: «bun run sito riavvia».");
  return true;
}

export function spegniSito(s: Sistema = sistemaVero()): boolean {
  if (!systemd(s)) return false;
  const esito = s.esegui(sc("disable", "--now", UNITA));
  if (esito.codice !== 0 && !/not loaded|does not exist|No such file/i.test(esito.uscita)) {
    s.di(`Non riesco a spegnere il servizio del sito: ${esito.uscita}`);
    return false;
  }
  s.di("Sito spento: il bot non risponde e la pagina resta all'ultima busta. I link aperti muoiono alla loro ora; per chiuderli subito, prima «bun run sito basta» col sito acceso.");
  return true;
}

export function statoSito(s: Sistema = sistemaVero()): boolean {
  if (!systemd(s)) return false;
  const acceso = attivo(s);
  const abilitato = s.esegui(sc("is-enabled", UNITA)).uscita.trim() === "enabled";
  s.di(`Sito ${acceso ? "ACCESO" : "SPENTO"} · avvio automatico ${abilitato ? "sì" : "no"}`);
  const r = righe(s, 6);
  if (r) s.di(r.split("\n").map((x) => `  ${x}`).join("\n"));
  return acceso;
}

export function riavviaSito(s: Sistema = sistemaVero()): boolean {
  if (!systemd(s)) return false;
  if (s.esegui(sc("is-enabled", UNITA)).uscita.trim() !== "enabled") {
    s.di("Il sito non è acceso come servizio: «bun run sito accendi».");
    return true;
  }
  const esito = s.esegui(sc("restart", UNITA));
  s.di(esito.codice === 0 ? "Sito riacceso col programma di adesso." : `Non riesco a riaccenderlo: ${esito.uscita}`);
  return esito.codice === 0;
}

// ───────────────────────────── i comandi

const INCOLLA = "Nel terminale si incolla con Ctrl+Maiusc+V, oppure col tasto destro del mouse → Incolla: Ctrl+V da solo non incolla.";

/**
 * Cosa non va in quello che è arrivato come token di GitHub, detto senza mostrarlo. null se ha la forma giusta.
 * Così un incolla andato male non diventa un «GitHub non riconosce il token» che non spiega niente.
 */
export function difettoTokenGitHub(incollato: string): string | null {
  const token = incollato.replace(/\x1b\[20[01]~/g, "").trim();
  if (!token) return `Non è arrivato niente. ${INCOLLA} Poi premi Invio una volta.`;
  if (/[\x00-\x1f\x7f]/.test(token)) return `Non è arrivato il token ma un tasto: di solito è Ctrl+V. ${INCOLLA}`;
  if (/\s/.test(token)) return "Il token ha uno spazio in mezzo: copialo di nuovo col tasto per copiare accanto al token, su GitHub.";
  if (/^(github_pat_[A-Za-z0-9_]{30,}|gh[pousr]_[A-Za-z0-9]{30,})$/.test(token)) return null;
  return `Quello che è arrivato (${token.length} caratteri) non è un token di GitHub: il token comincia con «github_pat_» ed è lungo più di 80 caratteri. Copialo col tasto per copiare accanto al token, appena creato. ${INCOLLA}`;
}

/** Come difettoTokenGitHub, per il token del bot: dice cosa è arrivato al posto del token, senza mostrarlo. */
export function difettoTokenBot(incollato: string): string | null {
  const token = incollato.replace(/\x1b\[20[01]~/g, "").trim();
  if (/^\d+:[A-Za-z0-9_-]{20,}$/.test(token)) return null;
  if (!token) return `Non è arrivato niente: forse la copia da Telegram non è riuscita. ${INCOLLA} Poi premi Invio una volta.`;
  if (/[\x00-\x1f\x7f]/.test(token)) return `Non è arrivato il token ma un tasto: di solito è Ctrl+V. ${INCOLLA}`;
  if (/^(github_pat_|gh[pousr]_)/.test(token)) return "È arrivato il token di GitHub, non quello del bot: la copia da Telegram non è riuscita e negli appunti c'era ancora quello di prima.";
  if (/\s/.test(token)) return "È arrivato più del token (c'è uno spazio in mezzo): copia solo la riga del token.";
  return `Quello che è arrivato (${token.length} caratteri) non è un token di BotFather: il token è un numero, i due punti e poi circa 35 lettere e cifre, tutto attaccato (tipo 123456789:AAF…). ${INCOLLA}`;
}

async function preparaGitHub(argomento: string | undefined): Promise<void> {
  const repo = repoDa(argomento ?? "");
  if (!repo) throw new Error("Scrivi anche il repository del sito, così: «bun run sito github nome-utente/nome-repository».");
  const incollato = await chiediNascosto("Incolla qui il token di GitHub e premi Invio (mentre incolli non compare niente): ");
  if (incollato === null) throw new Error(`Questo terminale non mi lascia nascondere quello che scrivi: metti il token a mano in ${fileSegretiSito()}, nel campo github_token.`);
  const difetto = difettoTokenGitHub(incollato);
  if (difetto) throw new Error(`Non ho salvato niente. ${difetto}`);
  const token = incollato.replace(/\x1b\[20[01]~/g, "").trim();
  const g = gitHub(repo, token);
  const { privato } = await g.repository();
  salvaNeiSegreti({ repo, github_token: token });
  console.log(`Token salvato (non lo mostro). Il repository ${repo} c'è.`);
  if (privato) {
    console.log("Attenzione: il repository è PRIVATO. La pagina legge i dati senza login, quindi da un repository privato non li trova,");
    console.log("e GitHub Pages da un repository privato vuole un piano a pagamento. Rendilo pubblico: i dati sopra sono cifrati.");
  }
  console.log((await aggiornaPagina(g, repo)) ? "Pagina del sito messa su GitHub." : "La pagina del sito su GitHub era già quella giusta.");
  console.log("");
  console.log("Ultimo passo su GitHub (una volta sola): nel repository, Settings → Pages → «Deploy from a branch»,");
  console.log("ramo «main» e cartella «/ (root)», poi Save. Dopo un paio di minuti il sito è qui:");
  console.log(`  ${indirizzoDi(repo)}`);
  console.log("Poi il bot: «bun run sito bot».");
}

async function preparaBot(): Promise<void> {
  const incollato = await chiediNascosto("Incolla qui il token del bot del sito, quello di BotFather, e premi Invio (non compare niente): ");
  if (incollato === null) throw new Error(`Questo terminale non mi lascia nascondere quello che scrivi: metti il token a mano in ${fileSegretiSito()}, nel campo telegram_token.`);
  const token = incollato.replace(/\x1b\[20[01]~/g, "").trim();
  const difetto = difettoTokenBot(incollato);
  if (difetto) throw new Error(`Non ho salvato niente. ${difetto}`);
  const chiama = trasportoVero(token);
  const bot = await nomeDelBot(chiama);
  if (existsSync(fileSegretiSito()) && leggiFile(fileSegretiSito()).telegram_token === token) {
    console.log(`È lo stesso bot di prima, @${bot}.`);
  } else {
    salvaNeiSegreti({ telegram_token: token, telegram_chat_id: "" });
    console.log(`Token salvato: è quello di @${bot} (non lo mostro).`);
  }
  await collegaChat(chiama, bot);
}

async function nomeDelBot(chiama: Trasporto): Promise<string> {
  try {
    return String(((await chiama("getMe", {})) as { username?: string }).username ?? "");
  } catch (e) {
    if (e instanceof ErroreTelegram && (e.stato === TOKEN_RIFIUTATO || e.stato === 404)) throw new Error("Telegram non riconosce il token del bot: prendine uno nuovo da BotFather (/token) e salvalo con «bun run sito bot».");
    throw new Error("Telegram non è raggiungibile: rilancia quando la rete torna.");
  }
}

/** Aspetta che tu scriva al bot, poi salva la tua chat: da lì in poi il bot risponde solo a te. */
async function collegaChat(chiama: Trasporto, bot: string): Promise<void> {
  console.log(`Adesso apri @${bot} su Telegram e scrivigli /start (o tocca «Avvia»): aspetto due minuti…`);
  let chat: string | null = null;
  for (let giro = 0; giro < 2 && !chat; giro++) chat = await aspettaChat(chiama, 55);
  if (!chat) throw new Error(`In due minuti non è arrivato niente. Scrivi /start proprio a @${bot}, in chat privata, poi lancia «bun run sito chat»: il token è già salvato, non serve rincollarlo.`);
  salvaNeiSegreti({ telegram_chat_id: chat });
  await chiama("sendMessage", { chat_id: chat, text: `Fatto: questo bot risponde solo a te. ${AIUTO}` }).catch(() => undefined);
  console.log("Chat salvata (non la mostro), e il bot ti ha scritto. Ora accendi il sito: «bun run sito accendi».");
}

/** Solo la chat, col token già salvato: se il tuo /start era arrivato tardi, lo trova adesso. */
async function soloChat(): Promise<void> {
  const token = String(leggiFile(fileSegretiSito()).telegram_token ?? "").trim();
  if (!token) throw new Error("Manca il token del bot: «bun run sito bot».");
  const chiama = trasportoVero(token);
  await collegaChat(chiama, await nomeDelBot(chiama));
}

/** La chat dell'ultimo messaggio privato arrivato al bot, aspettando fino a «sec» secondi. */
export async function aspettaChat(chiama: Trasporto, sec: number): Promise<string | null> {
  let lista: unknown;
  try {
    lista = await chiama("getUpdates", { timeout: sec, allowed_updates: ["message"] });
  } catch (e) {
    if (e instanceof ErroreTelegram && e.stato === 409) throw new Error("Un altro programma sta già leggendo i messaggi di questo bot (forse il sito è acceso): «bun run sito spegni», poi rilancia.");
    throw new Error(`Telegram non risponde (${e instanceof ErroreTelegram ? e.message : "errore di rete"}): rilancia tra poco.`);
  }
  const ultimo = [...((Array.isArray(lista) ? lista : []) as { update_id: number; message?: { chat?: { id?: number; type?: string } } }[])].reverse().find((u) => u.message?.chat?.type === "private" && u.message.chat.id !== undefined);
  if (!ultimo) return null;
  // Segna come letti i messaggi visti, così il sito acceso non li ritrova.
  await chiama("getUpdates", { offset: ultimo.update_id + 1, timeout: 0 }).catch(() => undefined);
  return String(ultimo.message!.chat!.id);
}

/**
 * Gli indirizzi chiesti uno alla volta, e si vedono mentre li scrivi: prima il Gmail che manda, poi dove arrivano
 * (Invio da solo = lo stesso). Se uno non va bene lo richiede, al massimo tre volte. null se non ne arriva uno buono.
 */
export function chiediIndirizzi(chiedi: (domanda: string) => string | null, di: (riga: string) => void): { da: string; a: string } | null {
  const chiedine = (spiegazione: string, domanda: string, vuotoVa: string | null, soloGmail: boolean): string | null => {
    di(spiegazione);
    for (let volta = 0; volta < 3; volta++) {
      const scritto = (chiedi(domanda) ?? "").trim();
      if (!scritto && vuotoVa) return vuotoVa;
      const indirizzo = indirizzoEmail(scritto);
      if (!scritto) di("Non è arrivato niente: scrivilo e premi Invio.");
      else if (!indirizzo) di(`«${scritto.slice(0, 80)}» non è un indirizzo email: deve essere tipo nome@gmail.com, senza spazi. Riprova.`);
      else if (soloGmail && !serverDi(indirizzo)) di("Per mandare so usare solo un indirizzo Gmail (…@gmail.com): riprova. Riceverle invece puoi dove vuoi: te lo chiedo dopo.");
      else return indirizzo;
    }
    return null;
  };
  const da = chiedine("Scrivi l'indirizzo Gmail da cui partono le email (tipo nome@gmail.com) e premi Invio.", "  Parte da:", null, true);
  if (!da) return null;
  const a = chiedine(`\nDove le vuoi ricevere? Premi solo Invio per riceverle a ${da}, oppure scrivi un altro indirizzo.`, "  Arriva a:", da, false);
  return a ? { da, a } : null;
}

/**
 * L'email dei link: l'indirizzo Gmail che manda (e, se vuoi, un altro che riceve), poi la password per le app.
 * Prima di salvare manda un'email di prova: se non arriva, non si salva niente.
 */
async function preparaEmail(argomenti: string[]): Promise<void> {
  if (argomenti[0] === "togli") {
    const file = fileSegretiSito();
    const s = existsSync(file) ? leggiFile(file) : {};
    const preparata = Boolean(s.email_da || s.email_a || s.email_password);
    if (preparata) salvaNeiSegreti({ email_da: undefined, email_a: undefined, email_password: undefined }, file);
    console.log(preparata ? "Email tolta, password per le app compresa: i link arrivano solo su Telegram. Su Google puoi revocare quella password (Password per le app → cestino)." : "L'email non era preparata.");
    return;
  }
  let indirizzi: { da: string; a: string } | null;
  if (argomenti.length) {
    const da = indirizzoEmail(argomenti[0]);
    if (!da) throw new Error("Il primo indirizzo non ha la forma di un indirizzo email. Oppure lancia solo «bun run sito email»: te lo chiedo io e lo vedi mentre lo scrivi.");
    const a = argomenti[1] === undefined ? da : indirizzoEmail(argomenti[1]);
    if (!a) throw new Error("Il secondo indirizzo, quello che riceve, non ha la forma di un indirizzo email.");
    if (!serverDi(da)) throw new Error("Per mandare so usare solo un indirizzo Gmail (…@gmail.com). Puoi però riceverle dove vuoi: «bun run sito email nome@gmail.com altro@indirizzo.it».");
    indirizzi = { da, a };
  } else {
    indirizzi = chiediIndirizzi((domanda) => prompt(domanda), console.log);
    if (!indirizzi) throw new Error("Non ho salvato niente. Rilancia «bun run sito email» quando hai l'indirizzo Gmail sotto mano.");
  }
  const { da, a } = indirizzi;
  const server = serverDi(da)!;
  console.log("");
  console.log(`Le email partono da ${da} e arrivano a ${a}.`);
  const incollato = await chiediNascosto("Incolla qui la password per le app di Google (16 lettere) e premi Invio (mentre incolli non compare niente): ");
  if (incollato === null) throw new Error(`Questo terminale non mi lascia nascondere quello che scrivi: metti la password a mano in ${fileSegretiSito()}, nel campo email_password.`);
  const difetto = difettoPasswordApp(incollato, INCOLLA);
  if (difetto) throw new Error(`Non ho salvato niente. ${difetto}`);
  const posta: Posta = { ...server, da, a, password: passwordApp(incollato) };
  console.log("Arrivate 16 lettere (•••• •••• •••• ••••). Mando un'email di prova…");
  try {
    await mandaEmail(posta, {
      oggetto: "Prova dal sito dei risultati",
      testo: "Funziona. Quando sul bot del sito è acceso /ogni15, ogni link nuovo arriva anche qui, ogni 15 minuti, tutti nella stessa conversazione del giorno.",
      id: `<${Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString("hex")}.desk-sito@${da.split("@")[1]}>`,
      data: Date.now(),
    });
  } catch (e) {
    throw new Error(`Non ho salvato niente: ${e instanceof ErrorePosta ? e.message : "errore imprevisto"}.`);
  }
  salvaNeiSegreti({ email_da: da, email_a: a, email_password: posta.password });
  console.log(`Email di prova mandata a ${a}: guarda se è arrivata (se non la vedi, guarda in Spam).`);
  console.log("Password salvata nel file dei segreti del sito (non la mostro). Da adesso, con /ogni15 acceso, ogni link arriva anche per email:");
  console.log("non serve riavviare il sito. Per smettere: «bun run sito email togli».");
}

/** Chiude tutti i link dal PC. Il sito acceso se ne accorge al suo prossimo giro e pubblica la busta vuota. */
function basta(): void {
  const quanti = codiciValidi(Date.now()).length;
  const ogni15 = leggiOgni15().acceso;
  salvaCodici([]);
  salvaOgni15(SPENTO);
  const fermo = ogni15 ? " Fermati anche i link ogni 15 minuti." : "";
  console.log(quanti ? `Chiusi ${quanti} link: entro mezzo minuto il sito acceso pubblica la busta vuota.${fermo}` : `Non c'era nessun link aperto.${fermo}`);
}

async function avvia(): Promise<void> {
  const segreti = leggiSegretiSito();
  if (!prendiLucchetto(fileLucchettoSito())) throw new Error("Il sito è già acceso (in un terminale o come servizio): «bun run sito stato».");
  const fuso = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const trasporto = trasportoVero(segreti.telegram);
  const telegram = new Telegram(trasporto, segreti.chat, new OrologioVero());
  const messaggi: OpzioniSito["messaggi"] = {
    async mandaZitto(testo) {
      const m = (await trasporto("sendMessage", { chat_id: segreti.chat, text: testo, disable_web_page_preview: true, disable_notification: true }).catch(() => null)) as { message_id?: number } | null;
      return typeof m?.message_id === "number" ? m.message_id : null;
    },
    async cancella(id) {
      await trasporto("deleteMessage", { chat_id: segreti.chat, message_id: id }).catch(() => undefined);
    },
  };
  const g = gitHub(segreti.repo, segreti.github);
  const postino = new Postino(() => leggiPosta(), fuso);
  const chiudi = () => rmSync(fileLucchettoSito(), { force: true });
  process.on("SIGINT", () => {
    chiudi();
    console.log("\nSito spento. I link aperti muoiono alla loro ora; per chiuderli subito: «bun run sito basta», poi riaccendilo un momento.");
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    chiudi();
    process.exit(0);
  });
  try {
    if (await aggiornaPagina(g, segreti.repo)) console.log("Pagina del sito aggiornata su GitHub.");
  } catch (e) {
    console.log(`La pagina del sito non si aggiorna (${e instanceof Error ? e.message : "errore imprevisto"}): resta quella di prima.`);
  }
  const piattaforma = new Piattaforma();
  // Il nome del bot serve ai tasti della pagina: senza, il sito si legge lo stesso, ma senza tasti.
  let bot = await nomeDelBot(trasporto).catch(() => "");
  const cambi = new CambiRegole({ desk: piattaforma.desk, file: fileRegoleInAttesa(), adesso: Date.now, riavvia: (d) => riavviaPerRegole(d.nome) });
  const sito = new Sito({
    telegram,
    porta: g,
    riassunto: () => {
      const r = riassuntoDa(piattaforma.essenziale(), piattaforma.panoramica());
      return { ...r, desk: r.desk.map((d) => ({ ...d, strategia: cambi.stato(d.id) })), bot: bot || null, menu: MENU };
    },
    azioni: {
      chiudi: (desk, titolo) => piattaforma.chiediChiusura(desk, { da: "sito", titolo }),
      inAttesa: (desk, titolo) => piattaforma.chiusuraInAttesa(desk, titolo !== null),
      regole: cambi,
    },
    giorniPassati: () => giorniPassati(piattaforma),
    fileCodici: fileCodici(),
    fileOgni15: fileOgni15(),
    messaggi,
    email: (oggetto, testo, html) => postino.manda(oggetto, testo, html),
    indirizzo: segreti.indirizzo,
    adesso: Date.now,
    fuso,
    di: (riga) => console.log(`${oraLocale(Date.now(), fuso)} ${riga}`),
  });
  // I messaggi arrivati mentre il sito era spento non contano: un /codice di ieri non deve aprire un link oggi.
  let dopo = 0;
  for (;;) {
    const lista = await telegram.aggiornamenti(dopo, 0);
    if (lista === null) throw new Error(`Telegram non risponde (${telegram.ultimoErrore}): il sito non parte, riprovo.`);
    if (!lista.length) break;
    dopo = Math.max(dopo, ...lista.map((a) => a.id));
  }
  console.log(`Sito acceso: ${segreti.indirizzo} — scrivi /codice al bot del sito per avere il link. Per spegnerlo: Ctrl-C.`);
  if (leggiPosta()) console.log("Con /ogni15 i link arrivano anche per email.");
  await sito.giro();
  (async () => {
    for (;;) {
      const lista = await telegram.aggiornamenti(dopo, 25);
      if (lista === null) {
        await Bun.sleep(5000);
        continue;
      }
      for (const a of lista) {
        dopo = Math.max(dopo, a.id);
        if (a.tipo === "messaggio") await sito.comando(a.testo).catch((e) => console.error("Errore col comando:", e instanceof Error ? e.message : "imprevisto"));
      }
    }
  })();
  for (;;) {
    await Bun.sleep(GIRO_MS);
    if (!bot) bot = await nomeDelBot(trasporto).catch(() => "");
    await sito.giro().catch((e) => console.error("Errore nel giro:", e instanceof Error ? e.message : "imprevisto"));
  }
}

if (import.meta.main) {
  const [azione, argomento, ...altri] = process.argv.slice(2);
  try {
    if (!azione || azione === "avvia") await avvia();
    else if (azione === "github") await preparaGitHub(argomento);
    else if (azione === "bot") await preparaBot();
    else if (azione === "chat") await soloChat();
    else if (azione === "email") await preparaEmail([argomento, ...altri].filter((x): x is string => x !== undefined));
    else if (azione === "basta") basta();
    else if (azione === "accendi") process.exit(accendiSito() ? 0 : 1);
    else if (azione === "spegni") process.exit(spegniSito() ? 0 : 1);
    else if (azione === "stato") process.exit(statoSito() ? 0 : 1);
    else if (azione === "riavvia") process.exit(riavviaSito() ? 0 : 1);
    else {
      console.error("Uso: bun run sito [github utente/repository | bot | chat | email | email togli | accendi | spegni | stato | riavvia | basta]");
      process.exit(1);
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : "errore imprevisto");
    process.exit(1);
  }
}
