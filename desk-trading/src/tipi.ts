// Le forme condivise tra i pezzi del desk.

export interface Barra {
  /** inizio del minuto, in millisecondi UTC */
  t: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export type Lato = "compra" | "vendi";

export interface Posizione {
  titolo: string;
  quantita: number;
  prezzoCarico: number;
  stop: number | null;
  obiettivo: number | null;
  regola: string;
  apertaAlle: number;
  idOperazione: string;
}

/** La prova che ho detto «Procedi»: nasce solo da un tasto toccato nella mia chat Telegram o da una mia risposta per posta col riferimento della proposta. */
export interface Tocco {
  idPreparazione: string;
  ricevutoAlle: number;
  idAggiornamento: number;
  /** da dove è arrivato; se manca, da Telegram */
  canale?: "posta";
}

export interface Movimento {
  idOperazione: string;
  idPreparazione: string;
  ts: number;
  titolo: string;
  lato: Lato;
  quantita: number;
  prezzo: number;
  importo: number;
  /** solo per le vendite: guadagno o perdita rispetto al prezzo di carico */
  risultato: number | null;
  regola: string;
  motivo: string;
  tocco: { ricevutoAlle: number; idAggiornamento: number; canale?: "posta" };
}

export interface OperazioneProposta {
  idOperazione: string;
  titolo: string;
  lato: Lato;
  quantita: number;
  prezzo: number;
  stop: number | null;
  obiettivo: number | null;
  regola: string;
  motivo: string;
}

export interface Preparazione extends OperazioneProposta {
  id: string;
  creataAlle: number;
  scadeAlle: number;
  stato: "attiva" | "registrata" | "annullata" | "scaduta";
}

export const centesimi = (x: number): number => Math.round(x * 100) / 100;
