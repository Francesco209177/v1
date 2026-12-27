// I due desk QQQ: le formule delle varianti 15 e 16, CONGELATE. Sono quelle dei programmi di ricerca di Codex
// (ricerca/chatgpt: motore_qqq.py, motore_qqq_regimi.py, motore_qqq_perdite.py, motore_qqq_controllo_2025_perdite.py) e
// danno gli stessi numeri al centesimo: test/qqq-parita.test.ts. Non si ottimizzano e non si cambiano da qui.
//
// Qui non c'è rete, non c'è orologio e non c'è nessun ordine: entrano barre da un minuto già chiuse, escono decisioni.
// Il minuto 0 è quello delle 09:30 di New York; il minuto m si conosce solo quando è finito.
import type { Barra } from "../tipi.ts";

export const BANDA = 28;
export const MOLTIPLICATORE = 1.5;
/** Short vietati se QQQ è cresciuto più di così nelle 20 sedute precedenti. */
export const BLOCCO_SHORT = 0.02;
export const SEDUTE_CRESCITA = 20;
/** L'ultimo minuto noto a ogni sguardo: 10:00, 10:30 … 15:30. */
export const SGUARDI = Array.from({ length: 12 }, (_, i) => 29 + 30 * i);
/** Non si entra se manca meno di un'ora alla fine della seduta: l'ultimo ingresso possibile è alle 15:00 (alle 12:00 nelle corte). */
export const MINIMO_ALLA_FINE = 60;
export const CAPITALE = 10_000;
export const RISERVA = 0.33;
export const COSTO = 0.0005;
/** Euro a ordine. */
export const COMMISSIONE = 1;
/** Dollari per un euro, fisso come nei backtest: qui non si scambia valuta e il cambio vero non entra nei conti. */
export const CAMBIO = 1.1;

export interface Variante {
  id: 15 | 16;
  nome: string;
  /** stop sull'ETF, dal prezzo d'ingresso */
  stop: number;
  /** quanto si accetta di perdere se scatta lo stop, costi compresi, sul capitale operativo */
  rischio: number;
}
export const VARIANTI: readonly Variante[] = [
  { id: 15, nome: "Desk 1", stop: 0.02, rischio: 0.015 },
  { id: 16, nome: "Desk 2", stop: 0.02, rischio: 0.02 },
];

export type Verso = 1 | -1;
export const fondoDi = (verso: Verso) => (verso > 0 ? "TQQQ" : "SQQQ");
/** Una seduta: la barra del minuto m, o niente se quel minuto manca. */
export type Riga = (Barra | undefined)[];

/** La barra come la leggono i backtest: numeri a 32 bit, e fuori quelle impossibili. */
export function pulita(b: Barra): Barra | undefined {
  const [o, h, l, c, v] = [b.o, b.h, b.l, b.c, b.v].map(Math.fround) as [number, number, number, number, number];
  return [o, h, l, c, v].every(Number.isFinite) && l > 0 && h >= l && l <= o && o <= h && l <= c && c <= h && v > 0 ? { t: b.t, o, h, l, c, v } : undefined;
}

/** Mette le barre al loro minuto. Quelle fuori dalla seduta non contano; un minuto doppio si scarta, come nei backtest. */
export function riga(barre: Iterable<Barra>, apertura: number, minuti: number): Riga {
  const r: Riga = new Array(minuti).fill(undefined);
  const visti = new Set<number>();
  for (const b of barre) {
    const m = (b.t - apertura) / 60_000;
    if (!Number.isInteger(m) || m < 0 || m >= minuti) continue;
    r[m] = visti.has(m) ? undefined : pulita(b);
    visti.add(m);
  }
  return r;
}

export interface Indicatori {
  /** la chiusura di QQQ della seduta prima; null se quel minuto manca */
  ieri: number | null;
  /** per ogni sguardo, la distanza media dall'apertura nelle 28 sedute prima, in punti; null se anche una sola non ha quel minuto */
  media: (number | null)[];
  /** la crescita di QQQ nelle 20 sedute prima; null se non si può calcolare */
  crescita: number | null;
}

/** Dalle 28 sedute precedenti, la più vecchia per prima. «divisore»: 1, o il rapporto se dopo quella seduta QQQ si è frazionato. */
export function indicatori(prima: { riga: Riga; divisore?: number }[]): Indicatori {
  const s = prima.slice(-BANDA);
  if (s.length < BANDA) return { ieri: null, media: SGUARDI.map(() => null), crescita: null };
  const chiusura = (k: number) => {
    const c = s.at(k)!.riga.at(-1)?.c;
    return c === undefined ? null : c / (s.at(k)!.divisore ?? 1);
  };
  const [ieri, allora] = [chiusura(-1), chiusura(-1 - SEDUTE_CRESCITA)];
  return {
    ieri,
    media: SGUARDI.map((m) => {
      let somma = 0;
      for (const { riga: r, divisore = 1 } of s) {
        const [a, c] = [r[0]?.o, r[m]?.c];
        if (a === undefined || c === undefined) return null;
        somma += Math.abs(c / divisore - a / divisore);
      }
      return somma / BANDA;
    }),
    crescita: ieri === null || allora === null ? null : ieri / allora - 1,
  };
}

/** Il prezzo medio pesato coi volumi fino al minuto m; null se manca quel minuto o più del 2% dei minuti. */
export function vwap(oggi: Riga, m: number): number | null {
  let [peso, volume, quanti] = [0, 0, 0];
  for (let i = 0; i <= m; i++) {
    const b = oggi[i];
    if (!b) continue;
    peso += ((b.h + b.l + b.c) / 3) * b.v;
    volume += b.v;
    quanti++;
  }
  return oggi[m] && quanti >= 0.98 * (m + 1) ? peso / volume : null;
}

export interface Sguardo {
  m: number;
  /** 1 long, -1 short, 0 niente */
  verso: Verso | 0;
  /** c'era lo short ma la crescita di QQQ lo vieta */
  vietato: boolean;
  /** perché non si può nemmeno guardare: manca un dato, e i backtest in quel caso non entrano */
  manca: "apertura" | "minuto" | "vwap" | "media" | "ieri" | null;
}

/** Lo sguardo alla fine del minuto m, solo con quello che si sa in quel momento. */
export function guarda(oggi: Riga, m: number, ind: Indicatori): Sguardo {
  const niente = (manca: Sguardo["manca"]): Sguardo => ({ m, verso: 0, vietato: false, manca });
  const [a, c, media] = [oggi[0]?.o, oggi[m]?.c, ind.media[SGUARDI.indexOf(m)] ?? null];
  if (a === undefined) return niente("apertura");
  if (c === undefined) return niente("minuto");
  if (ind.ieri === null) return niente("ieri");
  if (media === null) return niente("media");
  const vw = vwap(oggi, m);
  if (vw === null) return niente("vwap");
  const larga = media * MOLTIPLICATORE;
  if (c > Math.max(a, ind.ieri) + larga && c > vw) return { m, verso: 1, vietato: false, manca: null };
  if (!(c < Math.min(a, ind.ieri) - larga && c < vw)) return niente(null);
  const permesso = ind.crescita !== null && ind.crescita <= BLOCCO_SHORT;
  return { m, verso: permesso ? -1 : 0, vietato: !permesso, manca: null };
}

/** Quanti pezzi: il più piccolo tra quelli che si possono pagare e quelli che, allo stop, perdono al massimo il rischio, costi compresi. */
export function pezzi(operativo: number, prezzo: number, v: Variante): number {
  const pagabili = Math.floor((Math.max(0, operativo - COMMISSIONE) * CAMBIO) / (prezzo * (1 + COSTO)));
  const rischioPezzo = (prezzo * (v.stop + COSTO * (2 - v.stop))) / CAMBIO;
  return Math.min(pagabili, Math.floor(Math.max(0, operativo * v.rischio - 2 * COMMISSIONE) / rischioPezzo));
}
export const soglia = (prezzo: number, v: Variante): number => prezzo * (1 - v.stop);

export function esito(quanti: number, prezzo: number, uscita: number): { lordo: number; costi: number; netto: number } {
  const lordo = (quanti * (uscita - prezzo)) / CAMBIO;
  const costi = (quanti * (prezzo + uscita) * COSTO) / CAMBIO + 2 * COMMISSIONE;
  return { lordo, costi, netto: lordo - costi };
}

// ───────────────────────────── il conto di un desk, un minuto alla volta

export interface Posizione {
  verso: Verso;
  /** il minuto in cui si è entrati, all'apertura */
  m: number;
  prezzo: number;
  pezzi: number;
  stop: number;
  /** la perdita obiettivo in euro: rischio × capitale operativo all'ingresso */
  obiettivo: number;
}
export interface Operazione extends Posizione {
  giorno: string;
  uscitaM: number;
  uscita: number;
  perche: "stop" | "chiusura";
  lordo: number;
  costi: number;
  netto: number;
  /** quanti secondi dopo la fine del minuto si è saputo il segnale; null se rigiocata */
  ritardo: number | null;
  /** l'ultimo prezzo del giorno mancava: si è usato quello prima */
  stimata?: true;
}
export interface Oggi {
  giorno: string;
  /** i minuti della seduta: 390, o 210 se è corta */
  minuti: number;
  /** l'ultimo minuto già elaborato, -1 all'inizio */
  fatto: number;
  sguardi: (Sguardo & { ritardo: number | null; usato: boolean })[];
  /** deciso: si entra all'apertura di questo minuto */
  ingresso: { verso: Verso; m: number; ritardo: number | null } | null;
  posizione: (Posizione & { ritardo: number | null }) | null;
  /** lo stop è scattato: si esce alla prima apertura da questo minuto in poi */
  uscita: number | null;
  /** oggi non si entra più: già fatto, o segnale perso */
  basta: "fatta" | "persa" | "piccola" | null;
}
export interface Giornata {
  giorno: string;
  prima: number;
  patrimonio: number;
  operativo: number;
  riserva: number;
  verso: Verso | 0;
  netto: number;
}
export interface Conto {
  id: Variante["id"];
  operativo: number;
  riserva: number;
  /** il massimo del patrimonio a fine giornata: sopra questo un terzo va in riserva */
  massimo: number;
  /** il massimo minuto per minuto, e i due cali più grandi (0,1 = −10%) */
  massimoMinuto: number;
  caloGiornate: number;
  caloMinuto: number;
  oggi: Oggi | null;
  operazioni: Operazione[];
  giornate: Giornata[];
}
export const contoNuovo = (v: Variante): Conto => ({ id: v.id, operativo: CAPITALE, riserva: 0, massimo: CAPITALE, massimoMinuto: CAPITALE, caloGiornate: 0, caloMinuto: 0, oggi: null, operazioni: [], giornate: [] });
export const patrimonio = (c: Conto): number => c.operativo + c.riserva;

export function apri(c: Conto, giorno: string, minuti: number): void {
  c.oggi = { giorno, minuti, fatto: -1, sguardi: [], ingresso: null, posizione: null, uscita: null, basta: null };
}

/** I titoli di cui serve il minuto m prima di poterlo elaborare. */
export function serve(o: Oggi, m: number): ("QQQ" | "TQQQ" | "SQQQ")[] {
  const x: ("QQQ" | "TQQQ" | "SQQQ")[] = SGUARDI.includes(m) ? ["QQQ"] : [];
  if (o.posizione) x.push(fondoDi(o.posizione.verso));
  else if (o.ingresso?.m === m) x.push(fondoDi(o.ingresso.verso));
  return x;
}

function valuta(c: Conto, valore: number): void {
  c.massimoMinuto = Math.max(c.massimoMinuto, valore);
  c.caloMinuto = Math.max(c.caloMinuto, 1 - valore / c.massimoMinuto);
}

function esci(c: Conto, o: Oggi, m: number, prezzo: number, perche: Operazione["perche"], stimata = false): void {
  const p = o.posizione!;
  const e = esito(p.pezzi, p.prezzo, prezzo);
  c.operazioni.push({ ...p, giorno: o.giorno, uscitaM: m, uscita: prezzo, perche, ...e, ...(stimata ? { stimata: true as const } : {}) });
  c.operativo += e.netto;
  valuta(c, patrimonio(c));
  o.posizione = null;
  o.uscita = null;
}

export interface Mercato {
  QQQ: Riga;
  TQQQ: Riga;
  SQQQ: Riga;
}

/**
 * Un minuto finito. Nell'ordine dei backtest: prima si esce o si entra all'apertura, poi si guarda se il minimo ha toccato lo
 * stop (già nel minuto dell'ingresso; si esce all'apertura di quello dopo), poi, ogni mezz'ora, si guarda QQQ.
 * «ritardo»: secondi tra la fine del minuto e quando lo si è saputo. «perso»: troppo tardi per entrare.
 */
export function avanza(c: Conto, v: Variante, mercato: Mercato, ind: Indicatori, ritardo: number | null = null, perso = false): void {
  const o = c.oggi!;
  const m = ++o.fatto;
  const ultimo = m === o.minuti - 1;
  if (o.uscita !== null && o.posizione) {
    const b = mercato[fondoDi(o.posizione.verso)][m];
    if (b) esci(c, o, m, b.o, "stop");
  }
  if (o.ingresso?.m === m) {
    const { verso } = o.ingresso;
    const b = mercato[fondoDi(verso)][m];
    // senza quel prezzo non si rincorre: si aspetta il prossimo sguardo
    if (b) {
      const quanti = pezzi(c.operativo, b.o, v);
      o.basta = quanti < 1 ? "piccola" : "fatta";
      if (quanti >= 1) o.posizione = { verso, m, prezzo: b.o, pezzi: quanti, stop: soglia(b.o, v), obiettivo: c.operativo * v.rischio, ritardo: o.ingresso.ritardo };
    }
    o.ingresso = null;
  }
  if (o.posizione) {
    const p = o.posizione;
    const b = mercato[fondoDi(p.verso)][m];
    if (b) {
      valuta(c, patrimonio(c) + esito(p.pezzi, p.prezzo, b.c).netto);
      // i backtest confrontano a 32 bit
      if (o.uscita === null && b.l <= Math.fround(p.stop)) o.uscita = m + 1;
      if (ultimo) esci(c, o, o.minuti, b.c, o.uscita === null ? "chiusura" : "stop");
    }
  }
  if (SGUARDI.includes(m)) {
    const s = guarda(mercato.QQQ, m, ind);
    const usato = s.verso !== 0 && !o.basta && !o.posizione && !o.ingresso && o.minuti - (m + 1) >= MINIMO_ALLA_FINE;
    o.sguardi.push({ ...s, ritardo, usato: usato && !perso });
    if (usato && perso) o.basta = "persa";
    else if (usato) o.ingresso = { verso: s.verso as Verso, m: m + 1, ritardo };
  }
}

/** L'ultimo minuto non ha un prezzo: si chiude con l'ultimo che c'è, e resta scritto. false se non ce n'è nessuno. */
export function chiudiStimata(c: Conto, mercato: Mercato): boolean {
  const o = c.oggi!;
  if (!o.posizione) return true;
  const p = o.posizione;
  const b = mercato[fondoDi(p.verso)].findLast((x, m) => x !== undefined && m >= p.m);
  if (!b) return false;
  esci(c, o, o.minuti, b.c, o.uscita === null ? "chiusura" : "stop", true);
  return true;
}

/** Fine giornata: se il patrimonio ha fatto un nuovo massimo, il 33% dell'aumento passa in riserva. */
export function finisci(c: Conto): Giornata {
  const o = c.oggi!;
  if (o.posizione) throw new Error("C'è ancora una posizione aperta.");
  const fatta = c.operazioni.findLast((x) => x.giorno === o.giorno);
  const prima = c.giornate.at(-1)?.patrimonio ?? CAPITALE;
  const totale = patrimonio(c);
  const sposta = Math.max(0, totale - c.massimo) * RISERVA;
  c.riserva += sposta;
  c.operativo -= sposta;
  c.massimo = Math.max(c.massimo, totale);
  c.caloGiornate = Math.max(c.caloGiornate, 1 - totale / c.massimo);
  const g: Giornata = { giorno: o.giorno, prima, patrimonio: patrimonio(c), operativo: c.operativo, riserva: c.riserva, verso: fatta?.verso ?? 0, netto: fatta?.netto ?? 0 };
  c.giornate.push(g);
  c.oggi = null;
  return g;
}

/** Una seduta intera già finita: la stessa macchina del dal vivo, un minuto dopo l'altro. */
export function rigioca(c: Conto, v: Variante, giorno: string, minuti: number, mercato: Mercato, ind: Indicatori): Giornata {
  apri(c, giorno, minuti);
  for (let m = 0; m < minuti; m++) avanza(c, v, mercato, ind);
  if (!chiudiStimata(c, mercato)) throw new Error(`${giorno}: nessun prezzo per chiudere.`);
  return finisci(c);
}
