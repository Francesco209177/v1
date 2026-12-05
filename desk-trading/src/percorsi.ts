// Dove vive ogni file: il codice sta nella cartella del progetto, tutto il resto in ~/.desk-trading/.
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export type Ambito = "vivo" | "replay" | "addestramento";

export interface Ambiente {
  ambito: Ambito;
  /** radice di ~/.desk-trading (diario e segreti stanno qui) */
  casa: string;
  /** cartella di stato, portafoglio ed eventi di questo ambito */
  base: string;
}

export function casaDesk(): string {
  return process.env.DESK_HOME ?? join(homedir(), ".desk-trading");
}

/** Replay e addestramento scrivono in sottocartelle, così non toccano mai i file del vivo. */
export function ambienteDi(ambito: Ambito, sotto = "", casa = casaDesk()): Ambiente {
  return { ambito, casa, base: ambito === "vivo" ? casa : join(casa, ambito, sotto) };
}

export const fileSimulato = (a: Ambiente) => join(a.base, "simulato.json");
export const fileStato = (a: Ambiente) => join(a.base, "stato.json");
export const dirEventi = (a: Ambiente) => join(a.base, "eventi");
export const dirPagelle = (a: Ambiente) => join(a.base, "diario", "pagelle");
export const dirBarreOggi = (a: Ambiente) => join(a.base, "barre-oggi");
export const fileAppunti = (a: Ambiente) => join(a.casa, "diario", "appunti.md");
export const fileSegreti = (casa = casaDesk()) => join(casa, "secrets.json");
export const fileLucchetto = (casa = casaDesk()) => join(casa, "desk.lock");

export const dirProgetto = () => resolve(import.meta.dir, "..");
export const fileRegole = () => process.env.DESK_REGOLE ?? join(dirProgetto(), "REGOLE.md");
export const dirBarre = () => process.env.DESK_DATI ?? join(dirProgetto(), "dati", "barre");
