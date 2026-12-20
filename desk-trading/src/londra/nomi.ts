// Londra: i nomi e lo stato del servizio, senza dipendenze pesanti (li legge anche il sito).
import type { ModelloD } from "./archivio.ts";
import type { Modalita } from "./giornata.ts";

export const ETICHETTA = "Londra · SIMULAZIONE SPERIMENTALE · D — Falsa rottura";
export const UNITA_LONDRA = "desk-londra.service";
/** Il risultato di riferimento della ricerca (London 2023, sedute dopo le 30 di addestramento): solo percentuali, mai nel conto. */
export const RIFERIMENTO = { sedute: 67, idonee: 33, attive: 17, operazioni: 22, stime: 1, totale: -0.25275, annuo220: -0.82754 };
export type ModoFonte = "vivo" | "intraday";
/** Le richieste che Londra usa in una giornata, al più (vivo: una per titolo per minuto, più la scelta e le verifiche). */
export const STIMA_RICHIESTE: Record<ModoFonte, number> = { vivo: 4_000, intraday: 15_000 };

export type NomeVerifica = "mercato" | "modello" | "licenza" | "quota" | "tempi" | "composizione" | "feed";
export const NOMI_VERIFICHE: Record<NomeVerifica, string> = {
  mercato: "Mercato e calendario",
  modello: "Modello datato",
  licenza: "Licenza e chiave della fonte",
  quota: "Quota condivisa con i desk",
  tempi: "Orologio e tempi di esecuzione",
  composizione: "Composizione FTSE 100 della seduta",
  feed: "Feed e latenza",
};
export interface Verifica {
  ok: boolean | null;
  perche: string;
  alle: number | null;
}

export interface StatoServizio {
  versione: 1;
  etichetta: string;
  pid: number;
  avviato: number;
  battito: number;
  giorno: string | null;
  fase: "mercato chiuso" | "in attesa" | "verifiche" | "scelta" | "segnali" | "giornata chiusa" | "errore";
  testo: string;
  modalita: Modalita | null;
  /** la simulazione può operare adesso? (diverso da «servizio acceso») */
  simulazione: { attiva: boolean; perche: string };
  motivi: string[];
  verifiche: Record<NomeVerifica, Verifica>;
  feed: { modo: ModoFonte | null; latenze: number[]; mediana: number | null; massima: number | null; ultimaOsservazione: number | null; errore: string | null; richieste: number };
  modello: Pick<ModelloD, "versione" | "addestramento" | "periodo"> | null;
}
