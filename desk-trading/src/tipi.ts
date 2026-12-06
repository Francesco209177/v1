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

/**
 * Da che parte si sta. Long: si compra per rivendere più in alto. Short: si vende allo scoperto per ricomprare più in basso.
 * Dove il verso non è scritto (tutto quello che è stato salvato prima dello short) vale long.
 */
export type Verso = "long" | "short";

export interface Posizione {
  titolo: string;
  quantita: number;
  /** il prezzo a cui si è entrati: comprando se long, vendendo allo scoperto se short */
  prezzoCarico: number;
  verso?: Verso;
  stop: number | null;
  obiettivo: number | null;
  regola: string;
  apertaAlle: number;
  idOperazione: string;
}

/** La prova che ho toccato «Procedi»: nasce solo da un aggiornamento Telegram della mia chat. */
export interface Tocco {
  idPreparazione: string;
  ricevutoAlle: number;
  idAggiornamento: number;
}

export interface Movimento {
  idOperazione: string;
  idPreparazione: string;
  ts: number;
  titolo: string;
  lato: Lato;
  verso?: Verso;
  quantita: number;
  prezzo: number;
  importo: number;
  /** solo per le uscite (la vendita di un long, il riacquisto di uno short): guadagno o perdita rispetto al prezzo di carico */
  risultato: number | null;
  regola: string;
  motivo: string;
  tocco: { ricevutoAlle: number; idAggiornamento: number };
}

export interface OperazioneProposta {
  idOperazione: string;
  titolo: string;
  lato: Lato;
  verso?: Verso;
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

export const versoDi = (x: { verso?: Verso }): Verso => x.verso ?? "long";
export const eShort = (x: { verso?: Verso }): boolean => x.verso === "short";

/** Con che lato si entra e con che lato si esce: long compra e poi vende, short vende e poi ricompra. */
export const latoIngresso = (verso: Verso): Lato => (verso === "short" ? "vendi" : "compra");
export const latoUscita = (verso: Verso): Lato => (verso === "short" ? "compra" : "vendi");

/** Vero se l'operazione apre una posizione, falso se la chiude. */
export const apre = (x: { lato: Lato; verso?: Verso }): boolean => x.lato === latoIngresso(versoDi(x));

type Tenuta = Pick<Posizione, "quantita" | "prezzoCarico" | "verso">;

/** Quanto ha guadagnato (o perso) una posizione se si chiudesse a questo prezzo. Lo short guadagna quando il prezzo scende. */
export const risultatoA = (p: Tenuta, prezzo: number): number => (eShort(p) ? p.prezzoCarico - prezzo : prezzo - p.prezzoCarico) * p.quantita;

/**
 * Quanto vale una posizione a questo prezzo. Per lo short il desk mette da parte l'intero importo venduto (niente leva):
 * la posizione vale quell'importo più il guadagno, o meno la perdita.
 */
export const valoreA = (p: Tenuta, prezzo: number): number => (eShort(p) ? p.quantita * p.prezzoCarico + risultatoA(p, prezzo) : p.quantita * prezzo);

/** Quanto costa una posizione se il prezzo arriva allo stop. Senza stop si conta tutto l'importo. */
export const rischioA = (p: { quantita: number; verso?: Verso }, prezzo: number, stop: number | null): number =>
  p.quantita * (stop === null ? prezzo : Math.max(0, eShort(p) ? stop - prezzo : prezzo - stop));
