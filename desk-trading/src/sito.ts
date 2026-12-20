// Il sito dei risultati: il PC pubblica su GitHub un riassunto delle due prove, chiuso a chiave. Si apre solo con un
// link che chiedi al bot del sito su Telegram: /codice te lo manda lì, /email all'indirizzo preparato sul PC. Ogni link
// è nuovo, vale cinque ore e poi muore.
//
//   bun run sito github <utente/repository>   il repository del sito e il token per scriverci (una volta sola)
//   bun run sito bot                          il bot di Telegram del sito (una volta sola); «sito chat» rifà solo la chat
//   bun run sito email                        l'indirizzo dove /email manda il link (facoltativo); «email togli» lo toglie
//   bun run sito                              acceso in questo terminale (Ctrl-C per spegnere)
//   bun run sito accendi | spegni | stato | riavvia    come servizio, parte da solo a ogni avvio del PC
//   bun run sito basta                        chiude subito tutti i link aperti
//
// Sopra ci sono solo i conti delle prove (risultato, posizioni, operazioni), le loro regole e il report di fine
// giornata, cifrati: le candele e i prezzi della fonte restano sul PC. Il sito da sé non manda niente a nessuno: i suoi
// tasti («Chiudi», «Cambia strategia», «Excel») aprono il TUO Telegram su questo bot, che accetta solo la tua chat e poi
// lascia la richiesta al desk, come il tasto della piattaforma. Niente conti veri: solo i portafogli di prova.
//
// Il bot del sito, da solo, scrive solo tre cose: il report di fine giornata di ogni desk, l'avviso se una prova si
// ferma a borsa aperta (e quando riparte), e se il sito non riesce più ad aggiornarsi.
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { titoloValido } from "./chiusura-a-mano.ts";
import { type DatiFoglio, didascaliaFoglio, foglioOperazioni, giorniDaiMovimenti } from "./foglio.ts";
import { fileDellApp } from "./icona.ts";
import { minutiLocali, OrologioVero, giornoLocale, oraLocale } from "./orologio.ts";
import { ambienteDi, dirEventi, dirProgetto, fileSimulato } from "./percorsi.ts";
import type { EntrataAzione, MossaMancata } from "./azioni.ts";
import {
  type AzioniPiattaforma,
  type BorsaDelMondo,
  contiEssenziali,
  type EssenzialeDesk,
  type GiornataPiattaforma,
  type IndiciPiattaforma,
  type OperazioneEssenziale,
  operazioniChiuse,
  type PanoramicaDesk,
  Piattaforma,
  type PosizioneEssenziale,
  type QuotazioniPiattaforma,
  riduciCurva,
  type StatisticheGiorno,
} from "./piattaforma.ts";
import { difettoPasswordApp, ErrorePosta, indirizzoEmail, mandaEmail, type Posta, Postino, passwordApp, serverDi } from "./posta.ts";
import { riavviaPerRegole } from "./prove.ts";
import { giorniRegistrati } from "./registro.ts";
import { leggiRegole } from "./regole.ts";
import { type OpzioniReport, type ProvaDelGiorno, Reports, type SintesiReport } from "./report.ts";
import { chiediNascosto } from "./segreti.ts";
import { fileUnita, percorsoServizio, type Sistema, sc, sistemaVero, testoServizio, variabiliServizio } from "./servizio.ts";
import { alLavoro, type Cambio, CambiRegole, type DeskRegole, etichettaStrategia, MENU, MODI, type Modo, NOME_COPIA, RegistroStrategie, type StrategiaSito } from "./strategia.ts";
import { ErroreTelegram, type FileDaMandare, mandaFile, Telegram, TOKEN_RIFIUTATO, type Trasporto, trasportoVero } from "./telegram.ts";
import { type Movimento, type Posizione, valoreA } from "./tipi.ts";
import { prendiLucchetto } from "./vivo.ts";
import { casaLondra } from "./londra/archivio.ts";
import { conStoricoLondra, type GiornataLondraSito, type LondraSito, londraSito, testoLondraTelegram } from "./londra/sito.ts";

const MINUTO = 60_000;
/** Ogni link vale cinque ore, non di più: quello di /codice e quello di /email. */
export const DURATA_LINK_MS = 5 * 60 * MINUTO;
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
/** I giorni passati che hanno anche la schermata «Azioni», dal più recente: il file resta leggero per il telefono. */
export const GIORNI_AZIONI_STORICO = 20;
/** Una prova ferma a borsa aperta: il bot lo dice se dura almeno tanto (all'apertura il desk ci mette un momento). */
export const ATTESA_GUASTO_MS = 5 * MINUTO;

// ───────────────────────────── i file del sito

export const casaSito = (ambiente: Record<string, string | undefined> = process.env) => ambiente.DESK_SITO_HOME || join(ambiente.HOME || homedir(), ".desk-trading-sito");
export const fileSegretiSito = (casa = casaSito()) => join(casa, "segreti.json");
export const fileCodici = (casa = casaSito()) => join(casa, "codici.json");
export const fileLucchettoSito = (casa = casaSito()) => join(casa, "sito.lock");
/** Dei link ogni 15 minuti, che non ci sono più: se è rimasto il file, all'accensione si toglie. */
const fileOgni15 = (casa = casaSito()) => join(casa, "ogni15.json");
/** I cambi di regole chiesti dal sito che aspettano la fine della giornata del desk. */
export const fileRegoleInAttesa = (casa = casaSito()) => join(casa, "regole-in-attesa.json");
/** La strategia di ogni giorno, desk per desk: la scrive il sito nell'orario del desk. */
export const fileStrategie = (casa = casaSito()) => join(casa, "strategie.json");
/** L'ultimo report di fine giornata mandato su Telegram, desk per desk. */
export const fileReportMandati = (casa = casaSito()) => join(casa, "report-mandati.json");
/**
 * Il nome del bot del sito (non è un segreto: è quello che si cerca su Telegram). Il sito lo scrive qui quando lo sa;
 * la piattaforma del PC lo legge per i tasti che aprono Telegram, come «Cambia strategia».
 */
export const fileBot = (casa = casaSito()) => join(casa, "bot.json");
const NOME_BOT = /^[A-Za-z0-9_]{3,40}$/;

export function salvaBot(nome: string, file = fileBot()): void {
  if (!NOME_BOT.test(nome)) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify({ bot: nome }));
  renameSync(`${file}.tmp`, file);
}

export function leggiBot(file = fileBot()): string | null {
  try {
    const { bot } = JSON.parse(readFileSync(file, "utf8")) as { bot?: unknown };
    return typeof bot === "string" && NOME_BOT.test(bot) ? bot : null;
  } catch {
    return null;
  }
}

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

/** I codici salvati; quelli rovinati o scaduti non contano. Nessuno vale più di cinque ore, anche se è di prima. */
export function codiciValidi(adesso: number, file = fileCodici()): Codice[] {
  let lista: unknown = [];
  try {
    lista = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return [];
  }
  if (!Array.isArray(lista)) return [];
  return lista
    .filter((c): c is Codice => c && typeof c.codice === "string" && CODICE.test(c.codice) && Number.isFinite(c.fino) && Number.isFinite(c.creato))
    .map((c) => ({ codice: c.codice, creato: c.creato, fino: Math.min(c.fino, c.creato + DURATA_LINK_MS) }))
    .filter((c) => c.fino > adesso);
}

export function salvaCodici(lista: Codice[], file = fileCodici()): void {
  scriviPrivato(file, `${JSON.stringify(lista)}\n`);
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
  /** la strategia di quel giorno, in breve; null se non si sa */
  strategia?: string | null;
}

export type PosizioneSito = Omit<PosizioneEssenziale, "prezzo" | "t">;

/** Un'operazione chiusa sul sito: quella del registro, e la regola che l'ha aperta ("" se non si sa). */
export type OperazioneSito = OperazioneEssenziale & { regola?: string };

export interface DeskSito extends Omit<EssenzialeDesk, "chiusura" | "posizioni" | "ultimoPrezzo"> {
  posizioni: PosizioneSito[];
  /** le regole di adesso, e il cambio chiesto dal sito che aspetta la sera */
  strategia?: StrategiaSito | null;
  /** le ultime giornate registrate, dalla più recente: quello che si è incassato */
  giornate: GiornoSito[];
  /** dall'inizio della prova: l'incassato di tutte le giornate più quello che fanno adesso le aperte */
  tutta: { giornate: number; risultato: number; chiuse: number; vinte: number };
  /** il patrimonio a fine giornata, giorno per giorno dall'inizio della prova (l'ultimo punto è quello di adesso) */
  linea?: { capitale: number | null; giorni: [string, number][] };
  /** il report di fine giornata del giorno mostrato, se è già fatto */
  report?: SintesiReport | null;
  /** la schermata «Azioni» del giorno mostrato */
  azioni?: AzioniDelGiorno | null;
  /** lo Strategy Lab, come sulla piattaforma del PC */
  lab?: LabSito | null;
}

/**
 * Un'entrata della schermata «Azioni» sul sito: come sulla piattaforma, ma dei passi del registro solo l'ora e chi
 * (i testi restano sul PC: possono citare prezzi della fonte).
 */
export interface EntrataSito extends Omit<EntrataAzione, "passi" | "quantita"> {
  quantita: number;
  passi: [number, string][];
}

/**
 * La schermata «Azioni» di un giorno, sul sito: il risultato della strategia, le entrate, le mosse grandi non prese col
 * loro perché. Le barre della fonte no: il grafico a candele resta sulla piattaforma del PC; qui ci sono le ore, le
 * percentuali e i prezzi delle operazioni del desk (gli stessi delle operazioni del sito).
 */
export interface AzioniDelGiorno {
  giorno: string;
  fuso: string;
  apertura: string;
  chiusura: string;
  seduta: { da: number; a: number };
  scelta: AzioniPiattaforma["scelta"];
  stesseRegole: boolean;
  conti: AzioniPiattaforma["conti"];
  soglia: number;
  dopoPrimaOra: AzioniPiattaforma["dopoPrimaOra"];
  storia: AzioniPiattaforma["storia"];
  entrate: EntrataSito[];
  mancate: MossaMancata[];
}

/** Dalla schermata della piattaforma, quello che va sul sito: niente barre, niente testi del registro. */
export function azioniSito(a: AzioniPiattaforma | null): AzioniDelGiorno | null {
  if (!a) return null;
  return {
    giorno: a.giorno,
    fuso: a.fuso,
    apertura: a.apertura,
    chiusura: a.chiusura,
    seduta: a.seduta,
    scelta: a.scelta,
    stesseRegole: a.stesseRegole,
    conti: a.conti,
    soglia: a.soglia,
    dopoPrimaOra: a.dopoPrimaOra,
    storia: a.storia,
    entrate: a.entrate.map(({ passi, ...e }) => ({ ...e, passi: passi.map((x): [number, string] => [x.t, `${x.ruolo}/${x.tipo}`]) })),
    mancate: a.mancate,
  };
}

/** Chi sa fare la schermata «Azioni»: la piattaforma. */
export type FonteAzioni = Pick<Piattaforma, "azioni">;

/** La schermata «Azioni» di un desk per il sito; null se non si può fare (e il resto del sito va avanti lo stesso). */
export function azioniDelDesk(p: FonteAzioni, desk: string, ambito: string | null | undefined, giorno: string | null | undefined): AzioniDelGiorno | null {
  if (!ambito || !giorno) return null;
  try {
    return azioniSito(p.azioni(desk, ambito, giorno));
  } catch {
    return null;
  }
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
  /** la versione della pagina che il PC ha messo su GitHub: una pagina più vecchia si ricarica da sola */
  pagina?: string;
  /** il nastro in fondo alla pagina */
  nastro?: NastroSito;
  /** le borse del mondo e gli indici, per la schermata «Mondo» */
  mondo?: MondoSito;
  /** Londra (SIMULAZIONE SPERIMENTALE, D — Falsa rottura): un campo a parte, solo dati derivati, nessun prezzo */
  londra?: LondraSito | null;
}

const cent = (x: number) => Math.round(x * 100) / 100;

// ───────────────────────────── lo Strategy Lab e il nastro, come sulla piattaforma del PC

/** Quante giornate di prova vanno nello Strategy Lab del sito: una barra per giornata nel grafico «Performance». */
export const GIORNI_LAB = 60;

/** Una giornata di prova nello Strategy Lab: i conti del desk, niente prezzi della fonte. */
export type GiornoLab = Pick<StatisticheGiorno, "giorno" | "risultato" | "chiuse" | "vinte" | "long" | "short" | "minutiMedi" | "patrimonio" | "segnali">;

/** Lo Strategy Lab di un desk: la prova, le regole (il grafo e il testo), i limiti, le giornate e l'ultimo studio. */
export interface LabSito {
  /** il nome della prova che si vede: «Prova automatica», «Desk dal vivo» */
  prova: string | null;
  regole: { nome: string; verso: string; testo: Record<string, string> }[];
  erroreRegole: string | null;
  titoli: number;
  capitale: number | null;
  posizioniMassime: number | null;
  /** dalla più vecchia alla più recente */
  giornate: GiornoLab[];
  studio: { quando: number; righe: string[] } | null;
  /** la borsa del desk e i suoi orari: servono alla Topologia, al Mondo e alle sedute */
  borsa?: string | null;
  fuso?: string | null;
  orari?: { apertura: string; chiusura: string } | null;
  seduta?: { da: string; a: string } | null;
}

export type InfoLab = Pick<PanoramicaDesk, "id" | "giornate"> &
  Partial<Pick<PanoramicaDesk, "regole" | "erroreRegole" | "titoli" | "capitale" | "posizioniMassime" | "ambiti" | "diretta" | "studio" | "borsa" | "fuso" | "orari" | "seduta">>;

/** Lo Strategy Lab dalla panoramica della piattaforma; null se la panoramica non ha le regole. */
export function labDi(info: InfoLab | undefined): LabSito | null {
  if (!info || !Array.isArray(info.regole)) return null;
  const prova = info.diretta ? (info.ambiti?.find((a) => a.id === info.diretta!.ambito)?.nome ?? null) : null;
  return {
    prova,
    regole: info.regole.map((r) => ({ nome: r.nome, verso: r.verso, testo: { ...r.testo } })),
    erroreRegole: info.erroreRegole ?? null,
    titoli: info.titoli ?? 0,
    capitale: info.capitale ?? null,
    posizioniMassime: info.posizioniMassime ?? null,
    giornate: info.giornate.slice(-GIORNI_LAB).map((g) => ({
      giorno: g.giorno,
      risultato: cent(g.risultato),
      chiuse: g.chiuse,
      vinte: g.vinte,
      long: { chiuse: g.long.chiuse, risultato: cent(g.long.risultato) },
      short: { chiuse: g.short.chiuse, risultato: cent(g.short.risultato) },
      minutiMedi: g.minutiMedi === null ? null : Math.round(g.minutiMedi * 10) / 10,
      patrimonio: g.patrimonio === null ? null : cent(g.patrimonio),
      segnali: g.segnali,
    })),
    studio: info.studio ? { quando: info.studio.quando, righe: [...info.studio.righe] } : null,
    borsa: info.borsa ?? null,
    fuso: info.fuso ?? null,
    orari: info.orari ?? null,
    seduta: info.seduta ?? null,
  };
}

/**
 * Un indice nella schermata «Mondo»: come va da ieri, in percentuale, e la linea della giornata in percentuale (lo zero
 * è la chiusura di ieri). Il valore, ieri e la linea in punti ci sono solo sul PC: sono prezzi della fonte.
 */
export interface IndiceSito {
  codice: string;
  nome: string;
  zona: string;
  paese: string;
  mercato: string;
  fuso: string;
  aperta: boolean;
  giornata: { da: number; a: number } | null;
  t: number | null;
  variazione: number | null;
  /** il più alto e il più basso della giornata, in percentuale da ieri */
  alto: number | null;
  basso: number | null;
  linea: [number, number][];
  valore?: number | null;
  ieri?: number | null;
}

/** Le cinque borse più grandi (quando sono aperte) e gli indici del mondo. */
export interface MondoSito {
  borse: BorsaDelMondo[];
  indici: IndiceSito[];
}

const PUNTI_INDICE = 90;

export function mondoDa(borse: BorsaDelMondo[], indici: Pick<IndiciPiattaforma, "indici"> | null, conValori = false): MondoSito {
  const pctDa = (v: number | null, ieri: number | null) => (v === null || !ieri ? null : cent((v / ieri - 1) * 100));
  return {
    borse,
    indici: (indici?.indici ?? []).map((v) => {
      const base = v.ieri ?? v.apertura;
      const punti = v.punti.length > PUNTI_INDICE ? v.punti.filter((_, i) => i % Math.ceil(v.punti.length / PUNTI_INDICE) === 0).concat([v.punti.at(-1)!]) : v.punti;
      const i: IndiceSito = {
        codice: v.codice,
        nome: v.nome,
        zona: v.zona,
        paese: v.paese,
        mercato: v.mercato,
        fuso: v.fuso,
        aperta: v.aperta,
        giornata: v.giornata,
        t: v.t,
        variazione: pctDa(v.valore, v.ieri),
        alto: pctDa(v.massimo, base),
        basso: pctDa(v.minimo, base),
        linea: base ? punti.map(([t, x]): [number, number] => [t, Math.round((x / base - 1) * 10000) / 100]) : [],
      };
      if (conValori) {
        i.valore = v.valore;
        i.ieri = v.ieri;
      }
      return i;
    }),
  };
}

/** Una voce del nastro in fondo alla pagina: quanto si muove da ieri. Il valore c'è solo sul PC: è un prezzo della fonte. */
export interface VoceNastro {
  nome: string;
  /** in percentuale, da ieri (o dall'apertura, se ieri non è salvato) */
  variazione: number;
  valore?: number;
}

/** Il nastro: gli indici del mondo e i titoli seguiti da ogni desk. */
export interface NastroSito {
  indici: VoceNastro[];
  desk: { id: string; titoli: VoceNastro[] }[];
}

/**
 * Il nastro dalla piattaforma: sul sito solo nomi e percentuali; sul PC (conValori) anche i valori, che restano lì.
 */
export function nastroDa(indici: Pick<IndiciPiattaforma, "indici"> | null, quotazioni: (Pick<QuotazioniPiattaforma, "desk" | "quotazioni"> | null)[], conValori = false): NastroSito {
  const voce = (nome: string, valore: number, base: number | null): VoceNastro | null => {
    if (!base || !Number.isFinite(valore) || !Number.isFinite(base)) return null;
    const v: VoceNastro = { nome, variazione: cent((valore / base - 1) * 100) };
    if (conValori) v.valore = valore;
    return v;
  };
  return {
    indici: (indici?.indici ?? []).map((v) => (v.valore === null ? null : voce(v.nome, v.valore, v.ieri))).filter((v): v is VoceNastro => v !== null),
    desk: quotazioni
      .filter((q): q is Pick<QuotazioniPiattaforma, "desk" | "quotazioni"> => q !== null)
      .map((q) => ({
        id: q.desk,
        titoli: [...q.quotazioni]
          .sort((a, b) => a.titolo.localeCompare(b.titolo))
          .map((x) => voce(x.titolo, x.prezzo, x.ieri ?? x.apertura))
          .filter((v): v is VoceNastro => v !== null),
      })),
  };
}

/**
 * Dalla pagina del telefono, quello che va sul sito: i conti sì; lo stato del tasto della piattaforma no (i tasti del
 * sito passano dal bot), e nemmeno l'ultimo prezzo dei titoli, che è della fonte.
 */
export function riassuntoDa(essenziale: { ora: number; desk: EssenzialeDesk[] }, panoramica: { desk: Pick<PanoramicaDesk, "id" | "giornate">[] }): RiassuntoSito {
  // Il patrimonio di fine giornata; se un giorno non l'ha scritto, quello di prima più l'incassato del giorno.
  const lineaDi = (d: EssenzialeDesk, giornate: Pick<PanoramicaDesk, "giornate">["giornate"]): NonNullable<DeskSito["linea"]> => {
    let prima = d.capitale;
    const giorni: [string, number][] = [];
    for (const g of giornate) {
      const p = g.patrimonio ?? (prima === null ? null : prima + g.risultato);
      if (p === null) continue;
      prima = p;
      giorni.push([g.giorno, cent(p)]);
    }
    const ultimo = giorni.at(-1);
    if (d.giorno && d.patrimonio !== null) {
      if (ultimo && ultimo[0] === d.giorno) ultimo[1] = cent(d.patrimonio);
      else giorni.push([d.giorno, cent(d.patrimonio)]);
    }
    return { capitale: d.capitale, giorni };
  };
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
        linea: lineaDi(d, giornate),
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
  operazioni: OperazioneSito[];
  curva: [number, number][];
  /** il report di fine giornata e la strategia di quel giorno, se ci sono */
  report?: SintesiReport | null;
  strategia?: string | null;
  /** la schermata «Azioni» di quel giorno */
  azioni?: AzioniDelGiorno | null;
}

export interface StoricoSito {
  desk: { id: string; giornate: GiornataSito[] }[];
  /** le giornate passate di Londra, a parte e senza prezzi */
  londra?: GiornataLondraSito[];
}

/** I conti di un giorno passato, dal registro di quel giorno. */
/** Le operazioni con la regola che le ha aperte (lo Storico del sito la mostra): le altre righe restano quelle del registro. */
export function conRegola(operazioni: OperazioneEssenziale[], conLaRegola: { titolo: string; alle: number; regola: string }[]): OperazioneSito[] {
  return operazioni.map((o) => ({ ...o, regola: conLaRegola.find((x) => x.titolo === o.titolo && x.alle === o.alle)?.regola ?? "" }));
}

export function giornataSito(g: GiornataPiattaforma): GiornataSito {
  const c = contiEssenziali(g);
  return {
    giorno: g.giorno,
    risultato: { totale: cent(c.risultato.totale), incassato: cent(c.risultato.incassato), inCorso: cent(c.risultato.inCorso) },
    chiuse: c.chiuse,
    vinte: c.vinte,
    patrimonio: c.patrimonio === null ? null : cent(c.patrimonio),
    posizioni: c.posizioni.map(({ prezzo: _p, t: _t, ...p }) => p),
    operazioni: conRegola(c.operazioni, operazioniChiuse(g.eventi)),
    curva: riduciCurva(g.curva, PUNTI_STORICO),
  };
}

export type FonteStorico = {
  panoramica(): { desk: Pick<PanoramicaDesk, "id" | "ambiti" | "diretta">[] };
  giornata(desk: string, ambito: string, giorno: string, da?: number, titolo?: string, ultimi?: boolean): GiornataPiattaforma | null;
  /** la schermata «Azioni» di un giorno: se c'è, va anche nei giorni passati */
  azioni?: FonteAzioni["azioni"];
};

/** Quello che si aggiunge ai giorni: il report di fine giornata e la strategia. «firma» cambia quando arriva qualcosa di nuovo. */
export interface DelGiorno {
  firma(): string;
  di(desk: string, giorno: string): { report: SintesiReport | null; strategia: string | null };
}

/**
 * Quali giorni passati ci sono (la firma: se non cambia, non c'è niente di nuovo da scrivere) e, solo se serve, i loro
 * conti. Sono i giorni della stessa prova che si vede adesso, tranne quello mostrato in alto, che si aggiorna ancora.
 */
export function giorniPassati(p: FonteStorico, quanti = GIORNI_STORICO, delGiorno?: DelGiorno): { firma: string; leggi: () => StoricoSito } {
  const elenco = p.panoramica().desk.map((d) => {
    const diretta = d.diretta;
    const giorni = diretta ? (d.ambiti.find((a) => a.id === diretta.ambito)?.giorni ?? []).filter((g) => g !== diretta.giorno) : [];
    return { id: d.id, ambito: diretta?.ambito ?? "", giorni: giorni.slice(-quanti).reverse() };
  });
  return {
    firma: elenco.map((e) => `${e.id}:${e.ambito}:${e.giorni.join(",")}`).join(";") + (delGiorno ? `|${delGiorno.firma()}` : ""),
    leggi: () => ({
      desk: elenco.map((e) => ({
        id: e.id,
        giornate: e.giorni
          .map((g) => p.giornata(e.id, e.ambito, g, 0, "", true))
          .filter((g): g is GiornataPiattaforma => g !== null)
          .map((g, i) => ({
            ...giornataSito(g),
            ...(delGiorno ? delGiorno.di(e.id, g.giorno) : {}),
            ...(p.azioni && i < GIORNI_AZIONI_STORICO ? { azioni: azioniDelDesk({ azioni: p.azioni.bind(p) }, e.id, e.ambito, g.giorno) } : {}),
          })),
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
  /** l'impronta git di un file sul ramo principale; null se non c'è */
  impronta(percorso: string): Promise<string | null>;
  scrivi(percorso: string, contenuto: string | Uint8Array, impronta: string | null): Promise<void>;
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
      await api("PUT", `/contents/${percorso}`, { message: percorso === "index.html" ? "La pagina del sito" : `Il sito come app: ${percorso}`, content: Buffer.from(contenuto).toString("base64"), ...(impronta ? { sha: impronta } : {}) });
    },
  };
}

// ───────────────────────────── la pagina

/** La pagina del sito, col nome del repository dentro: è lì che va a prendere la busta. */
const sorgentePagina = () => readFileSync(join(dirProgetto(), "src", "sito.html"), "utf8");

/** La versione della pagina: cambia quando cambia sito.html. Va anche nei dati, così una pagina vecchia si riconosce. */
export function versionePagina(sorgente = sorgentePagina()): string {
  return new Bun.CryptoHasher("sha256").update(sorgente).digest("hex").slice(0, 12);
}

export function testoPagina(repo: string, sorgente = sorgentePagina()): string {
  if (!REPO.test(repo)) throw new Error("repository non valido");
  return sorgente.replaceAll("__REPO__", repo).replaceAll("__VERSIONE__", versionePagina(sorgente));
}

/** Dove la pagina del sito va a prendere i dati: GitHub. Sul PC li chiede al computer stesso. */
const VERSO_GITHUB = "connect-src https://api.github.com https://raw.githubusercontent.com";

/**
 * La stessa pagina per la piattaforma del PC: senza repository (così la pagina sa di essere sul PC e chiede i dati al
 * computer stesso, in chiaro e senza codice) e con la regola di sicurezza che le lascia parlare solo con il PC.
 */
export function testoPaginaPc(sorgente = sorgentePagina()): string {
  if (!sorgente.includes(VERSO_GITHUB)) throw new Error("nella pagina del sito non trovo la regola connect-src");
  return sorgente.replaceAll("__REPO__", "").replaceAll("__VERSIONE__", versionePagina(sorgente)).replace(VERSO_GITHUB, "connect-src 'self'");
}

/** L'impronta che git darebbe a quel contenuto: se è uguale a quella su GitHub, il file è già quello giusto. */
export function improntaGit(contenuto: string | Uint8Array): string {
  const byte = Buffer.from(contenuto);
  return new Bun.CryptoHasher("sha1").update(Buffer.concat([Buffer.from(`blob ${byte.length}\0`), byte])).digest("hex");
}

/**
 * Mette la pagina sul ramo principale, se è cambiata, e accanto i file per aggiungere il sito alla schermata Home
 * (manifesto e icone). true se la pagina l'ha scritta adesso.
 */
export async function aggiornaPagina(g: GitHub, repo: string, sorgente?: string, app: { percorso: string; contenuto: string | Uint8Array }[] = fileDellApp()): Promise<boolean> {
  for (const f of app) {
    const la = await g.impronta(f.percorso);
    if (la !== improntaGit(f.contenuto)) await g.scrivi(f.percorso, f.contenuto, la);
  }
  const pagina = testoPagina(repo, sorgente);
  const la = await g.impronta("index.html");
  if (la === improntaGit(pagina)) return false;
  await g.scrivi("index.html", pagina, la);
  return true;
}

// ───────────────────────────── il bot e il giro

export type Comando =
  | { tipo: "codice" }
  | { tipo: "email" }
  | { tipo: "basta" }
  | { tipo: "stato" }
  /** Londra, simulazione sperimentale: lo stato di adesso, senza prezzi */
  | { tipo: "londra" }
  | { tipo: "aiuto"; capito: boolean }
  /** dal tasto «Chiudi» del sito: un titolo solo, o tutte le posizioni (titolo null) */
  | { tipo: "chiudi"; desk: string; titolo: string | null }
  /** dal tasto «Cambia strategia» del sito */
  | { tipo: "regole"; desk: string; cambio: Cambio | "annulla" }
  /** il foglio Excel delle operazioni: di un desk, o di tutti e due (desk null) */
  | { tipo: "excel"; desk: string | null };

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
 *   r-<desk>-k-<copia>               rimetti quella copia delle regole
 *   x-<desk>                         il foglio Excel di quel desk
 *   codice | email                   un link nuovo (dalla pagina senza link)
 */
export function daSito(carico: string): Comando | null {
  if (carico === "codice") return { tipo: "codice" };
  if (carico === "email") return { tipo: "email" };
  let m = /^x-([a-z0-9]+)$/.exec(carico);
  if (m) return { tipo: "excel", desk: m[1]! };
  m = /^r-([a-z0-9]+)-k-([0-9TZ-]{24})$/.exec(carico);
  if (m) return NOME_COPIA.test(m[2]!) ? { tipo: "regole", desk: m[1]!, cambio: { tipo: "copia", nome: m[2]! } } : null;
  m = /^c-([a-z0-9]+)$/.exec(carico);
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

/** /codice, /email, /basta, /stato, /excel, /londra, e i tasti del sito. Il resto riceve l'aiuto. */
export function leggiComando(testo: string): Comando {
  const avvio = /^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{1,64})$/.exec(testo.trim());
  const dalSito = avvio ? daSito(avvio[1]!) : null;
  if (dalSito) return dalSito;
  const t = testo.trim().toLowerCase().replace(/^\/(\w+)@\w+/, "/$1");
  // «/codice 60» era la durata: adesso ogni link vale cinque ore, e il numero non conta.
  if (/^\/?(?:codice|link|sito)(?:\s+\S+)?$/.test(t)) return { tipo: "codice" };
  if (/^\/?(?:email|e-mail|mail|posta)$/.test(t)) return { tipo: "email" };
  if (/^\/?(basta|chiudi|chiudili|stop)$/.test(t)) return { tipo: "basta" };
  if (/^\/?stato$/.test(t)) return { tipo: "stato" };
  if (/^\/?(londra|london|lse)$/.test(t)) return { tipo: "londra" };
  if (/^\/?(excel|foglio)$/.test(t)) return { tipo: "excel", desk: null };
  return { tipo: "aiuto", capito: /^\/?(start|aiuto|help)$/.test(t) || avvio !== null };
}

/** Un indirizzo email detto senza scriverlo tutto: «r•••@gmail.com». */
export const nascosto = (indirizzo: string) => {
  const [nome = "", dominio = ""] = indirizzo.split("@");
  return `${nome.slice(0, 1)}•••@${dominio}`;
};

/** Sempre lo stesso oggetto: così le email del giorno stanno in una conversazione sola. */
export const OGGETTO_EMAIL = "🔑 Link del sito dei risultati";
const html_ = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const AIUTO = [
  "Sono il bot del sito dei risultati. Ogni link è nuovo e vale cinque ore.",
  "",
  "/codice — un link nuovo, qui su Telegram",
  "/email — un link nuovo, all'indirizzo email preparato sul PC («bun run sito email»)",
  "/basta — chiude subito tutti i link aperti",
  "/stato — quali link sono aperti",
  "/excel — il foglio Excel con tutte le operazioni delle prove",
  "/londra — Londra, simulazione sperimentale: com'è andata oggi (senza prezzi)",
  "",
  "Da solo ti scrivo il report di fine giornata di ogni desk (com'è andata e come sarebbero andate le altre voci del menu), e ti avviso se una prova si ferma a borsa aperta.",
  "",
  "Sul sito i tasti «Chiudi», «Cambia strategia» ed «Excel» aprono questa chat: tocchi «Avvia» e la richiesta arriva al desk. Funzionano solo dal tuo Telegram.",
].join("\n");

/** Il menu dei comandi del bot su Telegram. */
export const COMANDI_DEL_MENU = [
  { command: "codice", description: "Un link nuovo al sito, qui (vale cinque ore)" },
  { command: "email", description: "Un link nuovo al sito, per email (vale cinque ore)" },
  { command: "basta", description: "Chiude subito tutti i link aperti" },
  { command: "stato", description: "Quali link sono aperti" },
  { command: "excel", description: "Il foglio Excel delle operazioni delle prove" },
  { command: "londra", description: "Londra, simulazione sperimentale: com'è andata oggi" },
];

/** Quello che i tasti del sito fanno fare: chiudere posizioni e cambiare le regole, sempre passando dal desk. */
export interface AzioniSito {
  chiudi(desk: string, titolo: string | null): { status: number; testo: string };
  /** la richiesta di chiusura è ancora lì: il desk non l'ha presa */
  inAttesa(desk: string, titolo: string | null): boolean;
  regole: Pick<CambiRegole, "chiedi" | "annulla" | "applica">;
  /** prepara il foglio Excel di un desk (o di tutti) e lo manda: il testo dice com'è andata */
  excel?(desk: string | null): Promise<string>;
}

/** Come sta una prova: null se va (o se non è la sua ora), altrimenti cosa non va. */
export interface SaluteDesk {
  id: string;
  nome: string;
  problema: string | null;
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
  /** l'email di /email: a chi arriva (null se non è preparata), e come si manda (un errore se non parte) */
  email?: { a: () => string | null; manda: (oggetto: string, testo: string, html: string) => Promise<boolean> };
  /** i tasti del sito: senza, il bot risponde che da qui non si fa niente */
  azioni?: AzioniSito;
  /** la versione della pagina sul sito (versionePagina) */
  pagina?: string;
  /** il report di fine giornata: a ogni giro i testi nuovi da mandare */
  report?: { giro(): string[] };
  /** come stanno le prove, nell'orario del desk a borsa aperta */
  salute?: () => SaluteDesk[];
  /** a ogni giro: segna la strategia del giorno dei desk al lavoro */
  segnaStrategie?: () => void;
  casuale?: (n: number) => Uint8Array;
  di?: (riga: string) => void;
}

export class Sito {
  /** i codici che c'erano nell'ultima busta pubblicata; null finché non se n'è pubblicata nessuna */
  private firma: string | null = null;
  private ultima = 0;
  private fallite = 0;
  private avvisato = false;
  /** il file dei giorni passati già sul sito: quali giorni ha, e la chiave che lo apre */
  private storico: { firma: string; k: string } | null = null;
  private storicoGiu = false;
  /** le richieste di chiusura mandate al desk, finché non le prende */
  private chiusure: { desk: string; titolo: string | null; chiesta: number }[] = [];
  /** le prove con un problema: da quando, e se il bot l'ha già detto */
  private guasti = new Map<string, { dal: number; detto: boolean }>();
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
      const busta = await chiudiInBusta(codici.length ? { ...this.o.riassunto(), storico: this.storico ? { k: this.storico.k } : null, ...(this.o.pagina ? { pagina: this.o.pagina } : {}) } : null, codici, adesso);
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
    try {
      this.o.segnaStrategie?.();
    } catch (e) {
      this.di(`La strategia del giorno non si segna: ${e instanceof Error ? e.message : "errore imprevisto"}`);
    }
    await this.controllaProve(adesso);
    for (const t of this.o.report?.giro() ?? []) await this.o.telegram.manda(t);
    const regoleCambiate = await this.azioni(adesso);
    const codici = codiciValidi(adesso, this.o.fileCodici);
    const cambiati = codici.map((c) => c.codice).join(",") !== this.firma || (regoleCambiate && codici.length > 0);
    // Una pubblicazione fallita non cambia né la firma né l'ora dell'ultima: al giro dopo si riprova da sé.
    const daAggiornare = codici.length > 0 && adesso - this.ultima >= OGNI_MS;
    if (cambiati || daAggiornare) await this.pubblica();
  }

  /**
   * Una prova ferma a borsa aperta, nell'orario del desk: se dura cinque minuti il bot lo dice, una volta; quando
   * riparte dice anche quello.
   */
  private async controllaProve(adesso: number): Promise<void> {
    if (!this.o.salute) return;
    let stati: SaluteDesk[];
    try {
      stati = this.o.salute();
    } catch (e) {
      this.di(`Non riesco a vedere come stanno le prove: ${e instanceof Error ? e.message : "errore imprevisto"}`);
      return;
    }
    for (const s of stati) {
      const g = this.guasti.get(s.id);
      if (s.problema === null) {
        if (g?.detto) await this.o.telegram.manda(`✅ ${s.nome}: la prova è di nuovo al lavoro.`);
        this.guasti.delete(s.id);
        continue;
      }
      if (!g) {
        this.guasti.set(s.id, { dal: adesso, detto: false });
        continue;
      }
      if (g.detto || adesso - g.dal < ATTESA_GUASTO_MS) continue;
      g.detto = true;
      await this.o.telegram.manda(
        `⚠️ ${s.nome}, borsa aperta: ${s.problema.replace(/[.?!]?$/, (x) => x || ".")} Sul PC «bun run prove stato» dice com'è, «bun run prove accendi» la riaccende. Quando riparte te lo scrivo.`,
      );
    }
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

  /** Un link nuovo, salvato e pubblicato; null se ce ne sono già troppi aperti (e il bot l'ha detto). */
  private async nuovoLink(adesso: number): Promise<{ nuovo: Codice; ok: boolean } | null> {
    const codici = codiciValidi(adesso, this.o.fileCodici);
    if (codici.length >= LINK_AL_MASSIMO) {
      await this.o.telegram.manda(`Ci sono già ${codici.length} link aperti: chiudili con /basta e poi chiedine uno nuovo.`);
      return null;
    }
    const nuovo: Codice = { codice: nuovoCodice(this.o.casuale), fino: adesso + DURATA_LINK_MS, creato: adesso };
    salvaCodici([...codici, nuovo], this.o.fileCodici);
    return { nuovo, ok: await this.pubblica() };
  }

  /**
   * /email: un link nuovo, all'indirizzo preparato sul PC. Se l'email non parte il link non è arrivato a nessuno: si
   * chiude subito, e il bot dice perché.
   */
  private async perEmail(adesso: number): Promise<void> {
    const a = this.o.email?.a() ?? null;
    if (!this.o.email || !a) {
      await this.o.telegram.manda("L'email non è preparata: sul PC «bun run sito email» (una volta sola). Intanto /codice ti manda il link qui.");
      return;
    }
    const fatto = await this.nuovoLink(adesso);
    if (!fatto) return;
    const { nuovo, ok } = fatto;
    const link = `${this.o.indirizzo}#${nuovo.codice}`;
    const nota = ok ? "" : "GitHub adesso non risponde: il link funziona appena il sito si aggiorna.";
    const fine = "Chi lo apre vede i risultati fino a quell'ora: giralo solo a chi vuoi. Per chiuderlo prima scrivi /basta al bot del sito, su Telegram.";
    const testo = [`Link nuovo, vale fino alle ${this.ora(nuovo.fino)} (cinque ore):`, link, "", ...(nota ? [nota, ""] : []), fine].join("\n");
    const html = [
      `<p>Link nuovo, vale fino alle <b>${this.ora(nuovo.fino)}</b> (cinque ore).</p>`,
      `<p><a href="${html_(link)}" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#1f6feb;color:#fff;text-decoration:none">Apri il sito dei risultati</a></p>`,
      ...(nota ? [`<p>${html_(nota)}</p>`] : []),
      `<p style="color:#666;font-size:13px">${html_(fine)}</p>`,
    ].join("\n");
    let perche: string | null = null;
    try {
      if (!(await this.o.email.manda(OGGETTO_EMAIL, testo, html))) perche = "l'email non è più preparata";
    } catch (e) {
      perche = e instanceof ErrorePosta ? e.message : "errore imprevisto";
    }
    if (perche !== null) {
      this.di(`L'email col link non parte: ${perche}`);
      salvaCodici(codiciValidi(this.o.adesso(), this.o.fileCodici).filter((c) => c.codice !== nuovo.codice), this.o.fileCodici);
      await this.pubblica();
      const frase = /[.!?]$/.test(perche) ? perche : perche.replace(/:?$/, ".");
      await this.o.telegram.manda(`⚠️ L'email non è partita: ${frase} Il link l'ho già chiuso. Riprova con /email, oppure /codice per averlo qui.`);
      return;
    }
    await this.o.telegram.manda(`📧 Link nuovo mandato per email a ${nascosto(a)}: vale fino alle ${this.ora(nuovo.fino)} (cinque ore).${ok ? "" : " GitHub adesso non risponde: funziona appena il sito si aggiorna."} Per chiuderlo prima: /basta`);
  }

  /** Un messaggio arrivato dalla tua chat. */
  async comando(testo: string): Promise<void> {
    const c = leggiComando(testo);
    const adesso = this.o.adesso();
    if (c.tipo === "excel") {
      const excel = this.o.azioni?.excel;
      const t = excel ? await excel(c.desk).catch((e) => `⚠️ Il foglio Excel non è partito: ${e instanceof Error ? e.message : "errore imprevisto"}.`) : "Da qui non posso preparare il foglio Excel.";
      if (t) await this.o.telegram.manda(t);
      return;
    }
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
    if (c.tipo === "londra") {
      let testo: string;
      try {
        testo = testoLondraTelegram(this.o.riassunto().londra);
      } catch (e) {
        testo = `⚠️ Londra non si legge, per ora: ${e instanceof Error ? e.message : "errore imprevisto"}. Milano e Nasdaq non c'entrano.`;
      }
      await this.o.telegram.manda(testo);
      return;
    }
    if (c.tipo === "stato") {
      const codici = codiciValidi(adesso, this.o.fileCodici);
      const quando = this.ultima ? `Ultimo aggiornamento del sito alle ${this.ora(this.ultima)}.` : "Il sito non è ancora stato aggiornato da quando è acceso.";
      await this.o.telegram.manda(`${codici.length ? `Link aperti: ${codici.length}, fino alle ${codici.map((x) => this.ora(x.fino)).join(", ")}.` : "Nessun link aperto: il sito non si legge."} ${quando}`);
      return;
    }
    if (c.tipo === "basta") {
      const quanti = codiciValidi(adesso, this.o.fileCodici).length;
      salvaCodici([], this.o.fileCodici);
      const ok = await this.pubblica();
      await this.o.telegram.manda(
        quanti === 0
          ? "Non c'era nessun link aperto. Il sito non si legge."
          : `🔒 ${quanti === 1 ? "Chiuso l'unico link" : `Chiusi ${quanti} link`}: il sito non si legge più con nessuno${ok ? "" : " (appena GitHub risponde)"}. Il prossimo /codice o /email ne apre uno nuovo.`,
      );
      return;
    }
    if (c.tipo === "email") {
      await this.perEmail(adesso);
      return;
    }
    const fatto = await this.nuovoLink(adesso);
    if (!fatto) return;
    const { nuovo, ok } = fatto;
    await this.o.telegram.manda(
      [
        `🔑 Link nuovo, vale fino alle ${this.ora(nuovo.fino)} (cinque ore):`,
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
    console.log(preparata ? "Email tolta, password per le app compresa: /email non manda più niente, i link arrivano solo su Telegram con /codice. Su Google puoi revocare quella password (Password per le app → cestino)." : "L'email non era preparata.");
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
      testo: "Funziona. Quando scrivi /email al bot del sito, il link nuovo arriva qui; quelli di un giorno stanno tutti nella stessa conversazione.",
      id: `<${Buffer.from(crypto.getRandomValues(new Uint8Array(12))).toString("hex")}.desk-sito@${da.split("@")[1]}>`,
      data: Date.now(),
    });
  } catch (e) {
    throw new Error(`Non ho salvato niente: ${e instanceof ErrorePosta ? e.message : "errore imprevisto"}.`);
  }
  salvaNeiSegreti({ email_da: da, email_a: a, email_password: posta.password });
  console.log(`Email di prova mandata a ${a}: guarda se è arrivata (se non la vedi, guarda in Spam).`);
  console.log("Password salvata nel file dei segreti del sito (non la mostro). Da adesso scrivi /email al bot del sito e il link");
  console.log("arriva qui: non serve riavviare il sito. Per smettere: «bun run sito email togli».");
}

/** Chiude tutti i link dal PC. Il sito acceso se ne accorge al suo prossimo giro e pubblica la busta vuota. */
function basta(): void {
  const quanti = codiciValidi(Date.now()).length;
  salvaCodici([]);
  console.log(quanti ? `Chiusi ${quanti} link: entro mezzo minuto il sito acceso pubblica la busta vuota.` : "Non c'era nessun link aperto.");
}

/** I giorni in cui la prova (o il desk) di quel desk ha lavorato: quelli col registro. */
function giorniDellaProva(p: Piattaforma, desk: string): string[] {
  const d = p.desk.find((x) => x.id === desk);
  if (!d) return [];
  const giorni = new Set([...giorniRegistrati(dirEventi(ambienteDi("replay", "automatica", d.casa))), ...giorniRegistrati(dirEventi(ambienteDi("vivo", "", d.casa)))]);
  return [...giorni].sort();
}

/** I conti veri della prova quel giorno, dalla piattaforma. */
function provaDelGiorno(p: Piattaforma, desk: string, giorno: string): ProvaDelGiorno | null {
  const g = p
    .panoramica()
    .desk.find((x) => x.id === desk)
    ?.giornate.find((x) => x.giorno === giorno);
  return g ? { risultato: g.risultato, chiuse: g.chiuse, vinte: g.vinte, patrimonio: g.patrimonio } : null;
}

/**
 * Il report fatto da un processo a parte: rigiocare tutte le voci del menu prende qualche secondo (di più col Nasdaq), e
 * intanto il sito deve continuare a rispondere. Se dopo un quarto d'ora non ha finito, si ferma.
 */
async function reportAParte(desk: string, giorni: string[]): Promise<void> {
  const figlio = Bun.spawn([process.execPath, join(dirProgetto(), "src", "report.ts"), desk, ...giorni], { stdout: "ignore", stderr: "pipe", env: process.env });
  const tempo = setTimeout(() => figlio.kill(), 15 * MINUTO);
  const codice = await figlio.exited;
  clearTimeout(tempo);
  if (codice !== 0) {
    const errore = (await new Response(figlio.stderr).text()).trim().split("\n").at(-1);
    throw new Error(errore || `il calcolo si è fermato (${codice})`);
  }
}

export interface OpzioniPartiSito {
  /** il nome del bot del sito, per i tasti che aprono Telegram; "" se non si sa */
  bot: () => string;
  /** riavvia la prova dopo un cambio di regole: serve solo al sito, che è l'unico a metterle */
  riavvia: (d: DeskRegole) => string;
  /** fa i report che mancano: serve solo al sito, la piattaforma del PC legge quelli già fatti */
  calcola: OpzioniReport["calcola"];
  di?: (riga: string) => void;
  /** la cartella del sito: ~/.desk-trading-sito */
  casa?: string;
  /** Londra, se c'è: si legge dalla sua cartella privata (mai prezzi) */
  londra?: () => LondraSito;
}

/**
 * Quello che il sito mostra, messo insieme in un posto solo: la strategia di ogni desk, i report, la strategia di ogni
 * giorno e il riassunto della pagina. Lo usano il sito (che lo cifra e lo mette su GitHub) e la piattaforma del PC (che
 * lo dà in chiaro alla stessa pagina, solo su questo computer): così le due pagine mostrano gli stessi numeri.
 */
export function partiDelSito(piattaforma: Piattaforma, o: OpzioniPartiSito) {
  const cambi = new CambiRegole({ desk: piattaforma.desk, file: fileRegoleInAttesa(o.casa), adesso: Date.now, riavvia: o.riavvia });
  const strategie = new RegistroStrategie(fileStrategie(o.casa));
  const strategiaDi = (desk: string, giorno: string) => strategie.di(desk, giorno);
  const report = new Reports({
    desk: piattaforma.desk,
    adesso: Date.now,
    calcola: o.calcola,
    giorniProva: (desk) => giorniDellaProva(piattaforma, desk),
    prova: (desk, giorno) => provaDelGiorno(piattaforma, desk, giorno),
    strategiaDi,
    fileMandati: fileReportMandati(o.casa),
    di: o.di,
  });
  const delGiorno: DelGiorno = {
    firma: () => `${report.firma()}|${JSON.stringify(strategie.leggi())}`,
    di: (desk, giorno) => {
      const s = strategiaDi(desk, giorno);
      return { report: report.sintesi(desk, giorno), strategia: s ? etichettaStrategia(s) : null };
    },
  };
  // Il nastro e il mondo: se gli indici o le barre non si leggono, il resto della pagina va avanti lo stesso.
  const prova = <T>(f: () => T): T | null => {
    try {
      return f();
    } catch {
      return null;
    }
  };
  const nastro = (pan: ReturnType<Piattaforma["panoramica"]>, indici: IndiciPiattaforma | null, conValori: boolean): NastroSito =>
    nastroDa(
      indici,
      pan.desk.map((d) => (d.diretta ? prova(() => piattaforma.quotazioni(d.id, d.diretta!.ambito, d.diretta!.giorno)) : null)),
      conValori,
    );
  /** Sul PC (conValori) il nastro ha anche i valori di indici e titoli: lì restano sul computer. */
  const riassunto = (conValori = false): RiassuntoSito => {
    const pan = piattaforma.panoramica();
    const r = riassuntoDa(piattaforma.essenziale(), pan);
    const indici = prova(() => piattaforma.indici());
    return {
      ...r,
      desk: r.desk.map((d) => ({
        ...d,
        strategia: cambi.stato(d.id),
        giornate: d.giornate.map((x) => ({ ...x, strategia: delGiorno.di(d.id, x.giorno).strategia })),
        report: d.giorno ? report.sintesi(d.id, d.giorno) : null,
        azioni: azioniDelDesk(piattaforma, d.id, d.ambito, d.giorno),
        lab: labDi(pan.desk.find((x) => x.id === d.id)),
        operazioni: conRegola(d.operazioni, (d.ambito && prova(() => piattaforma.operazioni(d.id, d.ambito!, 1))?.giorni.find((g) => g.giorno === d.giorno)?.operazioni) || []),
      })),
      bot: o.bot() || null,
      menu: MENU,
      nastro: nastro(pan, indici, conValori),
      mondo: mondoDa(pan.mondo, indici, conValori),
      ...(o.londra ? { londra: prova(o.londra) } : {}),
    };
  };
  return { cambi, strategie, strategiaDi, report, delGiorno, riassunto };
}

/**
 * Come stanno le prove: un problema solo nell'orario del desk (dall'apertura alla chiusura di REGOLE.md) a borsa
 * aperta, e solo se la prova è spenta, ferma o senza regole. «/stop» e la pausa li hai chiesti tu: non sono problemi.
 */
export function saluteProve(p: Pick<Piattaforma, "essenziale" | "panoramica">, adesso = Date.now()): SaluteDesk[] {
  const info = p.panoramica().desk;
  return p.essenziale().desk.map((d) => {
    const i = info.find((x) => x.id === d.id);
    let alLavoro = false;
    if (i?.fuso && i.orari && d.mercato.aperto) {
      const [ha, ma] = i.orari.apertura.split(":").map(Number) as [number, number];
      const [hc, mc] = i.orari.chiusura.split(":").map(Number) as [number, number];
      const m = minutiLocali(adesso, i.fuso);
      alLavoro = m >= ha * 60 + ma && m < hc * 60 + mc;
    }
    const guasto = d.avviso.tipo === "guasto" && (d.avviso.codice === "spento" || d.avviso.codice === "fermo" || d.avviso.codice === "regole");
    return { id: d.id, nome: d.nome, problema: alLavoro && guasto ? d.avviso.testo : null };
  });
}

/** Il foglio Excel di un desk, dal portafoglio della prova che si vede sul sito. Lo legge e basta. null se è vuoto. */
export function foglioDelDesk(p: Pick<Piattaforma, "panoramica" | "essenziale" | "desk">, desk: string): FileDaMandare | null {
  const d = p.desk.find((x) => x.id === desk);
  if (!d) return null;
  const ambito = p.panoramica().desk.find((x) => x.id === desk)?.diretta?.ambito ?? "automatica";
  const ambiente = ambito === "vivo" ? ambienteDi("vivo", "", d.casa) : ambienteDi("replay", "automatica", d.casa);
  let libro: { saldo: number; posizioni: Record<string, Posizione>; movimenti: Movimento[] };
  try {
    libro = JSON.parse(readFileSync(fileSimulato(ambiente), "utf8"));
  } catch {
    return null;
  }
  if (!Array.isArray(libro.movimenti) || !libro.movimenti.length) return null;
  const regole = leggiRegole(readFileSync(d.regole, "utf8"));
  const aperte = p.essenziale().desk.find((x) => x.id === desk)?.posizioni ?? [];
  const prezzi: Record<string, number> = {};
  for (const x of Object.values(libro.posizioni ?? {})) prezzi[x.titolo] = aperte.find((a) => a.titolo === x.titolo)?.prezzo ?? x.prezzoCarico;
  const dati: DatiFoglio = {
    prova: ambito === "vivo" ? `Desk dal vivo di ${d.nome} (simulato)` : `Prova automatica di ${d.nome}`,
    come:
      ambito === "vivo"
        ? "Prezzi veri seguiti in diretta; ogni operazione l'hai approvata tu su Telegram, su un portafoglio simulato."
        : "Prezzi veri seguiti in diretta; ogni proposta è stata approvata in automatico dal programma, su un portafoglio di prova separato da quello del desk.",
    regole,
    movimenti: libro.movimenti,
    giornate: giorniDaiMovimenti(libro.movimenti, regole.orari.fuso),
    patrimonio: cent(libro.saldo + Object.values(libro.posizioni ?? {}).reduce((t, x) => t + valoreA(x, prezzi[x.titolo]!), 0)),
    prezzi,
  };
  return { nome: `${d.id}-${ambito === "vivo" ? "desk" : "prova"}-${giornoLocale(Date.now(), regole.orari.fuso)}.xlsx`, contenuto: foglioOperazioni(dati), didascalia: didascaliaFoglio(dati) };
}

/** /excel e il tasto del sito: prepara i fogli e li manda. Il testo dice cosa non è andato; vuoto se sono partiti tutti. */
export async function mandaFogli(p: Pick<Piattaforma, "panoramica" | "essenziale" | "desk">, desk: string | null, manda: (f: FileDaMandare) => Promise<{ partito: boolean; perche?: string }>): Promise<string> {
  const quali = desk === null ? p.desk : p.desk.filter((d) => d.id === desk);
  if (!quali.length) return "Questo desk non lo conosco.";
  const righe: string[] = [];
  for (const d of quali) {
    let file: FileDaMandare | null;
    try {
      file = foglioDelDesk(p, d.id);
    } catch (e) {
      righe.push(`${d.nome}: il foglio non si prepara (${e instanceof Error ? e.message.split("\n")[0] : "errore imprevisto"}).`);
      continue;
    }
    if (!file) {
      righe.push(`${d.nome}: ancora nessuna operazione, il foglio sarebbe vuoto.`);
      continue;
    }
    const esito = await manda(file);
    if (!esito.partito) righe.push(`${d.nome}: Telegram non ha preso il foglio (${esito.perche ?? "non so perché"}).`);
  }
  return righe.join("\n");
}

async function avvia(): Promise<void> {
  const segreti = leggiSegretiSito();
  if (!prendiLucchetto(fileLucchettoSito())) throw new Error("Il sito è già acceso (in un terminale o come servizio): «bun run sito stato».");
  const fuso = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const trasporto = trasportoVero(segreti.telegram);
  const telegram = new Telegram(trasporto, segreti.chat, new OrologioVero());
  // I link ogni 15 minuti non ci sono più: se erano accesi, si spengono qui (quelli già mandati muoiono alla loro ora).
  rmSync(fileOgni15(), { force: true });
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
  // La versione va nei dati solo se su GitHub c'è davvero: altrimenti la pagina vecchia si ricaricherebbe per niente.
  let pagina: string | undefined;
  try {
    if (await aggiornaPagina(g, segreti.repo)) console.log("Pagina del sito aggiornata su GitHub: chi ha il sito aperto la vede tra un paio di minuti.");
    pagina = versionePagina();
  } catch (e) {
    console.log(`La pagina del sito non si aggiorna (${e instanceof Error ? e.message : "errore imprevisto"}): resta quella di prima.`);
  }
  const piattaforma = new Piattaforma();
  // Il nome del bot serve ai tasti della pagina: senza, il sito si legge lo stesso, ma senza tasti.
  // Lo si scrive anche in un file: la piattaforma del PC, che mostra la stessa pagina, lo usa per gli stessi tasti.
  const ricordaBot = (nome: string) => {
    try {
      if (nome) salvaBot(nome);
    } catch {
      // la piattaforma del PC farà senza i tasti di Telegram
    }
    return nome;
  };
  let bot = ricordaBot(await nomeDelBot(trasporto).catch(() => ""));
  // Il menu dei comandi che Telegram mostra toccando «/»: solo quelli che ci sono (via quelli di prima, come /ogni15).
  await trasporto("setMyCommands", { commands: COMANDI_DEL_MENU }).catch(() => undefined);
  const { cambi, strategie, report, delGiorno, riassunto } = partiDelSito(piattaforma, {
    bot: () => bot,
    riavvia: (d) => riavviaPerRegole(d.nome),
    calcola: (d, giorni) => reportAParte(d.id, giorni),
    di: (riga) => console.log(`${oraLocale(Date.now(), fuso)} ${riga}`),
    londra: () => londraSito(casaLondra()),
  });
  const sito = new Sito({
    telegram,
    porta: g,
    riassunto,
    azioni: {
      chiudi: (desk, titolo) => piattaforma.chiediChiusura(desk, { da: "sito", titolo }),
      inAttesa: (desk, titolo) => piattaforma.chiusuraInAttesa(desk, titolo !== null),
      regole: cambi,
      excel: (desk) => mandaFogli(piattaforma, desk, (file) => mandaFile(segreti.telegram, segreti.chat, file)),
    },
    giorniPassati: () => conStoricoLondra(giorniPassati(piattaforma, GIORNI_STORICO, delGiorno), casaLondra()),
    report,
    salute: () => saluteProve(piattaforma),
    segnaStrategie: () => {
      for (const { d, giorno } of alLavoro(piattaforma.desk, Date.now())) {
        const st = cambi.stato(d.id);
        if (st && !st.errore && strategie.segna(d.id, giorno, { scelta: st.attuale, nomi: st.nomi })) console.log(`${oraLocale(Date.now(), fuso)} ${d.nome}: oggi la strategia è ${etichettaStrategia({ scelta: st.attuale, nomi: st.nomi })}.`);
      }
    },
    fileCodici: fileCodici(),
    pagina,
    email: { a: () => leggiPosta()?.a ?? null, manda: (oggetto, testo, html) => postino.manda(oggetto, testo, html) },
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
  if (leggiPosta()) console.log("Con /email il link arriva per email.");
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
    if (!bot) bot = ricordaBot(await nomeDelBot(trasporto).catch(() => ""));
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
