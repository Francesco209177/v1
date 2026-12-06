// Quello che il desk deve ricordare tra un minuto e l'altro, e dopo un riavvio.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { NotaMattino, Parere } from "./cervello.ts";
import type { Cursore } from "./posta.ts";
import type { Lato } from "./tipi.ts";

export type StatoGiro =
  | "segnale"
  | "scartato" // dal gestore, o per un suo errore
  | "rifiutato" // dal controllore
  | "doppione" // l'operazione era già preparata o registrata da un altro giro
  | "in_attesa" // proposta mandata, aspetta il mio tocco
  | "in_registrazione" // tocco arrivato, registrazione chiesta all'esecutore
  | "registrata"
  | "scaduta"
  | "lasciata" // ho toccato «Lascia stare»
  | "annullata" // dal desk (/stop, Telegram giù)
  | "non_registrata" // la registrazione è fallita in modo chiaro
  | "incerta";

export interface Giro {
  /** id deterministico AAAA-MM-GG-HHMM-TITOLO-lato-regola */
  id: string;
  giorno: string;
  titolo: string;
  lato: Lato;
  regola: string;
  motivo: string;
  stato: StatoGiro;
  quantita: number;
  prezzo: number;
  idPreparazione: string | null;
  scadeAlle: number | null;
  parere: Parere | null;
  riproposta: boolean;
  /** il riferimento scritto nella mail della proposta: chi risponde per posta deve riportarlo. Non finisce mai nel registro. */
  rifPosta?: string;
}

export interface Giornata {
  giorno: string;
  chiusaDetta: boolean;
  aperturaDetta: boolean;
  /** nei file di stato scritti prima che il desk conoscesse l'intervallo di metà seduta non c'è */
  intervalloDetto?: boolean;
  noteFatte: boolean;
  note: NotaMattino[];
  chiusuraDetta: boolean;
  pagellaFatta: boolean;
  /** uscite a cui oggi ho risposto «Lascia stare» (titolo:motivo): non si ripropongono */
  lasciate: string[];
  /** allarmi già mandati, per non ripeterli ogni minuto */
  allarmi: string[];
}

export interface StatoDesk {
  ultimoAggiornamento: number;
  /** /stop: niente operazioni nuove, si propone di chiudere tutto */
  fermo: boolean;
  /** non rispondo da troppo: niente operazioni nuove finché non scrivo /riprendi */
  inPausa: boolean;
  bloccati: Record<string, string>;
  /** da quando c'è una proposta a cui non ho ancora dato segni di vita */
  attesaDal: number | null;
  giri: Record<string, Giro>;
  giornata: Giornata;
  /** fin dove ho letto la casella di posta del desk; manca se il desk parla solo su Telegram */
  posta?: Cursore;
}

export const giornataNuova = (giorno: string): Giornata => ({
  giorno,
  chiusaDetta: false,
  aperturaDetta: false,
  intervalloDetto: false,
  noteFatte: false,
  note: [],
  chiusuraDetta: false,
  pagellaFatta: false,
  lasciate: [],
  allarmi: [],
});

export function caricaStato(file: string): StatoDesk {
  if (existsSync(file)) return JSON.parse(readFileSync(file, "utf8")) as StatoDesk;
  return { ultimoAggiornamento: 0, fermo: false, inPausa: false, bloccati: {}, attesaDal: null, giri: {}, giornata: giornataNuova("") };
}

export function salvaStato(file: string, stato: StatoDesk): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, JSON.stringify(stato, null, 1));
  renameSync(`${file}.tmp`, file);
}
