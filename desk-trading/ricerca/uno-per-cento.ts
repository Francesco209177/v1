// Obiettivo +1% al giorno: due regole intraday, long e short, sui titoli del Nasdaq. NON fa parte del desk e non lo
// cambia: legge soltanto le barre al minuto già salvate sul computer e scrive un testo. Nessuna fonte esterna.
//
//   bun ricerca/uno-per-cento.ts                          (tutti i titoli salvati dal desk del Nasdaq)
//   bun ricerca/uno-per-cento.ts AAPL                     (un titolo solo)
//   bun ricerca/uno-per-cento.ts --cartella CARTELLA [TITOLO]
//                                                         (barre nello stesso formato del desk, in un'altra cartella)
//
// Le regole del gioco, tutte fissate qui prima di guardare i numeri:
//   - orari di New York: si guarda la seduta 9:30–16:00 ET, alle 15:45 ET si chiude tutto, niente notte;
//   - ogni titolo è un conto di prova a sé, con le stesse regole; i risultati sono in % del capitale di quel conto;
//   - una posizione alla volta, long o short, senza leva (al massimo tutto il capitale);
//   - obiettivo +1% dal prezzo d'entrata: raggiunto quello, per quel giorno non si opera più;
//   - una perdita costa al massimo lo 0,5% del capitale, costi compresi: più lo stop è largo, meno capitale si usa;
//   - perdite del giorno al massimo 1%: un'operazione che potrebbe superarlo non si apre;
//   - costi: 0,05% di slittamento più 0,05% di spread per lato, cioè 0,2% il giro completo;
//   - si entra all'apertura del minuto dopo il segnale; stop e obiettivo scattano al loro prezzo (all'apertura, se il
//     prezzo ci salta oltre); se nello stesso minuto si toccano stop e obiettivo, conta lo stop.
// Le giornate: si scelgono le regole sui primi due mesi degli ultimi tre, e l'ultimo mese si guarda una volta sola,
// alla fine, per verificare. Le combinazioni da provare sono poche e scritte qui sotto: più se ne provano, più è facile
// che una sembri buona per caso.
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ambienteNasdaq } from "../src/nasdaq.ts";
import { giornoLocale, hhmm, minutiLocali } from "../src/orologio.ts";
import { casaDesk, dirBarre } from "../src/percorsi.ts";
import { FonteSalvata, segnaSospette } from "../src/prezzi.ts";
import type { Barra } from "../src/tipi.ts";

const MINUTO = 60_000;
export const FUSO = "America/New_York";
export const APERTURA = 9 * 60 + 30;
export const CHIUSURA_FORZATA = 15 * 60 + 45;
export const FINE_SEDUTA = 16 * 60;
/** 0,05% di slittamento + 0,05% di spread, per lato. */
export const COSTO_LATO = 0.001;
export const OBIETTIVO = 0.01;
export const RISCHIO_OPERAZIONE = 0.005;
export const RISCHIO_GIORNO = 0.01;
/** Se tra il minuto del segnale e quello dopo mancano più minuti di così, il segnale è vecchio e si lascia stare. */
const MINUTI_BUCO = 5;
const MESI_TOTALI = 3;
const MESI_VERIFICA = 1;
/** Con meno giornate di così nell'ultimo mese il verdetto non si dà. */
const GIORNI_MINIMI_VERIFICA = 15;
/** Si sceglie solo tra le combinazioni che operano almeno in una giornata su quattro, con almeno 20 operazioni: una
 *  regola che non opera quasi mai «vince» perché non perde, ma non punta a nessun +1% al giorno. */
const QUOTA_GIORNI_ATTIVI = 0.25;
const OPERAZIONI_MINIME = 20;
const EPS = 1e-9;

// ---------------------------------------------------------------------------------------------------------------
// Le sedute: un giorno di un titolo, solo i minuti della seduta regolare.

export interface Seduta {
  giorno: string;
  /** minuti dalla mezzanotte di New York */
  minuto: number[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  v: number[];
  /** chiusura della seduta prima (null se nei dati non c'è) */
  ieri: number | null;
}

/** Le sedute complete di un titolo. I minuti sospetti escono come nel desk; le mezze giornate e i buchi grandi no. */
export function sedute(grezze: Barra[]): Seduta[] {
  const giorni = grezze.map((b) => giornoLocale(b.t, FUSO));
  const sospette = segnaSospette(grezze, giorni);
  const fuori: Seduta[] = [];
  let ieri: number | null = null;
  for (let i = 0; i < grezze.length; ) {
    let j = i;
    while (j < grezze.length && giorni[j] === giorni[i]) j++;
    // Dentro una giornata l'ora legale non cambia (cambia alle 2 di notte): basta un'ora locale per tutte.
    const t0 = grezze[i]!.t;
    const m0 = minutiLocali(t0, FUSO);
    const s: Seduta = { giorno: giorni[i]!, minuto: [], o: [], h: [], l: [], c: [], v: [], ieri };
    for (let k = i; k < j; k++) {
      if (sospette[k]) continue;
      const b = grezze[k]!;
      const m = m0 + Math.round((b.t - t0) / MINUTO);
      if (m < APERTURA || m >= FINE_SEDUTA) continue;
      s.minuto.push(m);
      s.o.push(b.o);
      s.h.push(b.h);
      s.l.push(b.l);
      s.c.push(b.c);
      s.v.push(b.v);
    }
    if (s.c.length) {
      if (s.minuto[0]! <= APERTURA + 5 && s.minuto.at(-1)! >= CHIUSURA_FORZATA - 5) fuori.push(s);
      ieri = s.c.at(-1)!;
    }
    i = j;
  }
  return fuori;
}

// ---------------------------------------------------------------------------------------------------------------
// Le entrate. Ognuna è simmetrica: un segnale long e uno short. Il segnale nasce sulla chiusura di un minuto.

export type Ingresso = "apertura-15" | "apertura-30" | "ieri-1,5" | "vwap";
export const INGRESSI: Ingresso[] = ["apertura-15", "apertura-30", "ieri-1,5", "vwap"];
const DA_QUANDO: Record<Ingresso, number> = { "apertura-15": APERTURA + 15, "apertura-30": APERTURA + 30, "ieri-1,5": 10 * 60, vwap: 10 * 60 };
const VOLUME_VOLTE = 2;
const VOLUME_MINUTI = 20;

export interface Segnale {
  /** il minuto (indice nella seduta) sulla cui chiusura nasce il segnale: si entra al minuto dopo */
  i: number;
  verso: 1 | -1;
}

function volumeForte(s: Seduta, i: number): boolean {
  let somma = 0;
  let n = 0;
  for (let k = i - 1; k >= 0 && n < VOLUME_MINUTI; k--, n++) somma += s.v[k]!;
  return n >= VOLUME_MINUTI / 2 && somma > 0 && s.v[i]! >= (VOLUME_VOLTE * somma) / n;
}

export function segnali(s: Seduta, ingresso: Ingresso, conVolume: boolean): Segnale[] {
  const n = s.c.length;
  const fuori: Segnale[] = [];
  const da = DA_QUANDO[ingresso];
  let su = Number.NaN;
  let giu = Number.NaN;
  if (ingresso === "apertura-15" || ingresso === "apertura-30") {
    su = Number.NEGATIVE_INFINITY;
    giu = Number.POSITIVE_INFINITY;
    for (let k = 0; k < n && s.minuto[k]! < da; k++) {
      su = Math.max(su, s.h[k]!);
      giu = Math.min(giu, s.l[k]!);
    }
    if (!Number.isFinite(su)) return fuori;
  } else if (ingresso === "ieri-1,5") {
    if (s.ieri === null) return fuori;
    su = s.ieri * 1.015;
    giu = s.ieri * 0.985;
  }
  const vwap: number[] = [];
  if (ingresso === "vwap") {
    let pv = 0;
    let vv = 0;
    let pc = 0;
    for (let k = 0; k < n; k++) {
      const tipico = (s.h[k]! + s.l[k]! + s.c[k]!) / 3;
      pv += tipico * s.v[k]!;
      vv += s.v[k]!;
      pc += s.c[k]!;
      vwap.push(vv > 0 ? pv / vv : pc / (k + 1));
    }
  }
  for (let i = 1; i < n; i++) {
    if (s.minuto[i]! < da) continue;
    const prima = s.c[i - 1]!;
    const ora = s.c[i]!;
    let lungo: boolean;
    let corto: boolean;
    if (ingresso === "vwap") {
      lungo = prima <= vwap[i - 1]! && ora > vwap[i]! && ora > s.o[0]!;
      corto = prima >= vwap[i - 1]! && ora < vwap[i]! && ora < s.o[0]!;
    } else {
      lungo = prima <= su && ora > su;
      corto = prima >= giu && ora < giu;
    }
    if (!lungo && !corto) continue;
    if (conVolume && !volumeForte(s, i)) continue;
    fuori.push({ i, verso: lungo ? 1 : -1 });
  }
  return fuori;
}

// ---------------------------------------------------------------------------------------------------------------
// Le regole e una giornata giocata.

export type Stop = { tipo: "fisso"; quota: number } | { tipo: "atr"; volte: number };

export interface Regola {
  ingresso: Ingresso;
  volume: boolean;
  /** il segnale deve nascere prima di questo minuto (ET) */
  fine: number;
  stop: Stop;
  /** uscita a tempo se l'obiettivo non è arrivato; null = si aspetta fino alle 15:45 */
  minuti: number | null;
  /** null = Regola 1 (si esce a +1%); un numero = Regola 2: raggiunto +1% si resta dentro e si esce quando il prezzo
   *  torna indietro di tanto dal meglio raggiunto, e comunque mai sotto il +1% */
  trailing: number | null;
}

const ATR_MINUTI = 14;
const STOP_MINIMO = 0.002;
const STOP_MASSIMO = 0.02;

export function atr(s: Seduta, i: number): number {
  let somma = 0;
  let n = 0;
  for (let k = i; k >= 0 && n < ATR_MINUTI; k--, n++) {
    const prima = k > 0 ? s.c[k - 1]! : s.o[k]!;
    somma += Math.max(s.h[k]! - s.l[k]!, Math.abs(s.h[k]! - prima), Math.abs(s.l[k]! - prima));
  }
  return n ? somma / n : 0;
}

export function quotaStop(s: Seduta, i: number, stop: Stop): number {
  if (stop.tipo === "fisso") return stop.quota;
  return Math.min(STOP_MASSIMO, Math.max(STOP_MINIMO, (stop.volte * atr(s, i)) / s.c[i]!));
}

/** Quanto capitale si usa perché uno stop costi al massimo lo 0,5%, costi compresi (mai più di tutto: niente leva). */
export const dimensione = (quota: number): number => Math.min(1, RISCHIO_OPERAZIONE / (quota + 2 * COSTO_LATO));

export type Come = "obiettivo" | "stop" | "tempo" | "15:45" | "dopo il +1%";

export interface Operazione {
  verso: 1 | -1;
  /** indice del minuto d'entrata (si entra alla sua apertura) e di quello d'uscita */
  e: number;
  k: number;
  prezzoEntrata: number;
  prezzoUscita: number;
  dimensione: number;
  /** in frazione del capitale, costi compresi (0,008 = +0,8%) */
  risultato: number;
  come: Come;
  /** il prezzo ha toccato +1% dall'entrata */
  raggiunto: boolean;
}

export function simula(s: Seduta, e: number, verso: 1 | -1, quota: number, r: Regola): Operazione {
  const P = s.o[e]!;
  const dim = dimensione(quota);
  const stop = P * (1 - verso * quota);
  const obiettivo = P * (1 + verso * OBIETTIVO);
  const contro = (x: number, livello: number) => (verso > 0 ? x <= livello : x >= livello);
  const aFavore = (x: number, livello: number) => (verso > 0 ? x >= livello : x <= livello);
  const peggio = verso > 0 ? s.l : s.h;
  const meglio = verso > 0 ? s.h : s.l;
  let attivo = false;
  let estremo = P;
  const livello = () => {
    const scia = estremo * (1 - verso * r.trailing!);
    return verso > 0 ? Math.max(obiettivo, scia) : Math.min(obiettivo, scia);
  };
  const fatta = (k: number, prezzo: number, come: Come): Operazione => ({
    verso,
    e,
    k,
    prezzoEntrata: P,
    prezzoUscita: prezzo,
    dimensione: dim,
    risultato: dim * (verso * (prezzo / P - 1) - 2 * COSTO_LATO),
    come,
    raggiunto: attivo || come === "obiettivo",
  });
  const n = s.c.length;
  for (let k = e; k < n; k++) {
    const ultimo = k === n - 1 || s.minuto[k + 1]! >= CHIUSURA_FORZATA;
    if (!attivo) {
      if (k > e && contro(s.o[k]!, stop)) return fatta(k, s.o[k]!, "stop");
      // Nello stesso minuto stop e obiettivo: non si sa chi è venuto prima, e si conta lo stop.
      if (contro(peggio[k]!, stop)) return fatta(k, stop, "stop");
      if (aFavore(meglio[k]!, obiettivo)) {
        if (r.trailing === null) return fatta(k, obiettivo, "obiettivo");
        attivo = true;
        estremo = meglio[k]!;
        // Dal meglio alla chiusura il prezzo è passato per forza dal livello, se la chiusura è sotto.
        if (contro(s.c[k]!, livello())) return fatta(k, livello(), "dopo il +1%");
      } else if (r.minuti !== null && s.minuto[k]! - s.minuto[e]! + 1 >= r.minuti) {
        return fatta(k, s.c[k]!, "tempo");
      }
    } else {
      // Prima col livello di prima (non si sa se il meglio di questo minuto è venuto prima del peggio), poi col nuovo.
      const prima = livello();
      if (contro(s.o[k]!, prima)) return fatta(k, s.o[k]!, "dopo il +1%");
      if (contro(peggio[k]!, prima)) return fatta(k, prima, "dopo il +1%");
      if (aFavore(meglio[k]!, estremo)) estremo = meglio[k]!;
      if (contro(s.c[k]!, livello())) return fatta(k, livello(), "dopo il +1%");
    }
    if (ultimo) return fatta(k, s.c[k]!, "15:45");
  }
  return fatta(n - 1, s.c[n - 1]!, "15:45");
}

export interface Giorno {
  /** in frazione del capitale */
  risultato: number;
  raggiunto: boolean;
  operazioni: Operazione[];
  /** il limite di perdita del giorno ha fermato un'operazione */
  fermato: boolean;
}

export function giocaGiorno(s: Seduta, lista: Segnale[], r: Regola): Giorno {
  let risultato = 0;
  const operazioni: Operazione[] = [];
  let libero = 0;
  for (const sg of lista) {
    if (sg.i < libero) continue;
    if (s.minuto[sg.i]! >= r.fine) break;
    const e = sg.i + 1;
    if (e >= s.c.length || s.minuto[e]! >= CHIUSURA_FORZATA || s.minuto[e]! - s.minuto[sg.i]! > MINUTI_BUCO) continue;
    const quota = quotaStop(s, sg.i, r.stop);
    if (risultato - dimensione(quota) * (quota + 2 * COSTO_LATO) < -RISCHIO_GIORNO - EPS) return { risultato, raggiunto: false, operazioni, fermato: true };
    const op = simula(s, e, sg.verso, quota, r);
    operazioni.push(op);
    risultato += op.risultato;
    libero = op.k;
    if (op.raggiunto) return { risultato, raggiunto: true, operazioni, fermato: false };
    if (risultato <= -RISCHIO_GIORNO + EPS) return { risultato, raggiunto: false, operazioni, fermato: true };
  }
  return { risultato, raggiunto: false, operazioni, fermato: false };
}

// ---------------------------------------------------------------------------------------------------------------
// Le combinazioni, fissate prima di guardare.

export const STOP: Stop[] = [
  { tipo: "fisso", quota: 0.003 },
  { tipo: "fisso", quota: 0.005 },
  { tipo: "fisso", quota: 0.008 },
  { tipo: "atr", volte: 3 },
];
export const FINESTRE = [11 * 60 + 30, 14 * 60 + 30];
export const MINUTI: (number | null)[] = [60, 120, null];
export const TRAILING = [0.0025, 0.005, 0.0075];

export function combinazioni(): Regola[] {
  const tutte: Regola[] = [];
  for (const ingresso of INGRESSI)
    for (const volume of [false, true])
      for (const fine of FINESTRE)
        for (const stop of STOP) for (const minuti of MINUTI) tutte.push({ ingresso, volume, fine, stop, minuti, trailing: null });
  return tutte;
}

// ---------------------------------------------------------------------------------------------------------------
// I conti e le misure.

export interface Conto {
  titolo: string;
  sedute: Seduta[];
  /** per ogni «ingresso|volume», i segnali di ogni seduta */
  segnali: Map<string, Segnale[][]>;
}

const chiave = (ingresso: Ingresso, volume: boolean) => `${ingresso}|${volume ? "v" : ""}`;

export function conto(titolo: string, barre: Barra[]): Conto {
  const ss = sedute(barre);
  const mappa = new Map<string, Segnale[][]>();
  for (const ingresso of INGRESSI) for (const volume of [false, true]) mappa.set(chiave(ingresso, volume), ss.map((s) => segnali(s, ingresso, volume)));
  return { titolo, sedute: ss, segnali: mappa };
}

export interface Misure {
  /** giornate giocate (un titolo in un giorno) */
  giornate: number;
  raggiunte: number;
  senzaOperazioni: number;
  /** somma e numero delle giornate con operazioni ma senza +1% */
  sommaSenza: number;
  nSenza: number;
  somma: number;
  peggiore: number;
  peggioreDove: string;
  operazioni: number;
  vinte: number;
  guadagni: number;
  perdite: number;
  stop: number;
  oltre: number;
  fermate: number;
  /** il conto che ha perso tutto il capitale: senza leva non succede, ma si conta */
  finiti: number;
  /** discesa massima dal punto più alto, per conto (in frazione del capitale) */
  drawdown: number[];
  /** per giorno di calendario: somma dei risultati e numero di conti */
  perGiorno: Map<string, [number, number]>;
  quote: number[];
}

export function valuta(conti: Conto[], r: Regola, da: string, a: string): Misure {
  const m: Misure = {
    giornate: 0,
    raggiunte: 0,
    senzaOperazioni: 0,
    sommaSenza: 0,
    nSenza: 0,
    somma: 0,
    peggiore: 0,
    peggioreDove: "",
    operazioni: 0,
    vinte: 0,
    guadagni: 0,
    perdite: 0,
    stop: 0,
    oltre: 0,
    fermate: 0,
    finiti: 0,
    drawdown: [],
    perGiorno: new Map(),
    quote: [],
  };
  for (const c of conti) {
    const lista = c.segnali.get(chiave(r.ingresso, r.volume))!;
    let capitale = 0;
    let cima = 0;
    let discesa = 0;
    let giocati = 0;
    c.sedute.forEach((s, n) => {
      if (!(s.giorno > da && s.giorno <= a)) return;
      const g = giocaGiorno(s, lista[n]!, r);
      giocati++;
      m.giornate++;
      m.somma += g.risultato;
      const pg = m.perGiorno.get(s.giorno) ?? [0, 0];
      pg[0] += g.risultato;
      pg[1]++;
      m.perGiorno.set(s.giorno, pg);
      if (g.risultato < m.peggiore) {
        m.peggiore = g.risultato;
        m.peggioreDove = `${c.titolo} il ${s.giorno}`;
      }
      if (g.raggiunto) m.raggiunte++;
      else if (g.operazioni.length) {
        m.sommaSenza += g.risultato;
        m.nSenza++;
      } else m.senzaOperazioni++;
      if (g.fermato) m.fermate++;
      for (const op of g.operazioni) {
        m.operazioni++;
        m.quote.push(op.dimensione);
        if (op.risultato > 0) {
          m.vinte++;
          m.guadagni += op.risultato;
        } else m.perdite -= op.risultato;
        if (op.come === "stop") m.stop++;
        if (op.risultato < -RISCHIO_OPERAZIONE - EPS) m.oltre++;
      }
      capitale += g.risultato;
      cima = Math.max(cima, capitale);
      discesa = Math.max(discesa, cima - capitale);
      if (capitale <= -1) m.finiti++;
    });
    if (giocati) m.drawdown.push(discesa);
  }
  return m;
}

export const media = (m: Misure): number => (m.giornate ? m.somma / m.giornate : 0);
export const operaAbbastanza = (m: Misure): boolean =>
  m.giornate > 0 && m.operazioni >= OPERAZIONI_MINIME && (m.giornate - m.senzaOperazioni) / m.giornate >= QUOTA_GIORNI_ATTIVI;
export const fattoreProfitto = (m: Misure): number => (m.perdite > 0 ? m.guadagni / m.perdite : Number.POSITIVE_INFINITY);

/** Generatore di numeri a caso con seme fisso: lo stesso studio dà sempre gli stessi numeri. */
function aCaso(seme: number): () => number {
  let a = seme >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** La forbice al 95% della media giornaliera, rimescolando i giorni di calendario (tutti i titoli di un giorno insieme:
 *  quando il mercato va giù, va giù per tutti). */
export function forbice(perGiorno: Map<string, [number, number]>, volte = 2000, seme = 20261209): [number, number] {
  const giorni = [...perGiorno.values()];
  if (giorni.length < 2) return [Number.NaN, Number.NaN];
  const rnd = aCaso(seme);
  const medie: number[] = [];
  for (let v = 0; v < volte; v++) {
    let somma = 0;
    let n = 0;
    for (let k = 0; k < giorni.length; k++) {
      const [s, c] = giorni[Math.floor(rnd() * giorni.length)]!;
      somma += s;
      n += c;
    }
    medie.push(n ? somma / n : 0);
  }
  medie.sort((x, y) => x - y);
  return [medie[Math.floor(volte * 0.025)]!, medie[Math.ceil(volte * 0.975) - 1]!];
}

/** Lo stesso giorno di N mesi prima (il 31 diventa l'ultimo del mese, se serve). */
export function menoMesi(giorno: string, mesi: number): string {
  const [a, m, g] = giorno.split("-").map(Number) as [number, number, number];
  const totale = a * 12 + (m - 1) - mesi;
  const anno = Math.floor(totale / 12);
  const mese = (totale % 12) + 1;
  const ultimo = new Date(Date.UTC(anno, mese, 0)).getUTCDate();
  return `${anno}-${String(mese).padStart(2, "0")}-${String(Math.min(g, ultimo)).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Le parole.

export const pct = (x: number, cifre = 2): string => `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(cifre).replace(".", ",")}%`;
const nudo = (x: number, cifre = 2): string => `${(x * 100).toFixed(cifre).replace(".", ",")}%`;
const quante = (n: number, su: number): string => `${n} su ${su}${su ? ` (${Math.round((n / su) * 100)}%)` : ""}`;
const fp = (x: number): string => (Number.isFinite(x) ? x.toFixed(2).replace(".", ",") : "nessuna perdita");

const NOMI_INGRESSO: Record<Ingresso, string> = {
  "apertura-15": "rottura dei primi 15 minuti",
  "apertura-30": "rottura dei primi 30 minuti",
  "ieri-1,5": "±1,5% dalla chiusura di ieri",
  vwap: "VWAP nella direzione del giorno",
};

export function nomeBreve(r: Regola): string {
  const stop = r.stop.tipo === "fisso" ? `stop ${nudo(r.stop.quota, 1)}` : `stop ${r.stop.volte}×ATR`;
  const tempo = r.minuti === null ? "fino alle 15:45" : `a tempo ${r.minuti} min`;
  const scia = r.trailing === null ? "" : `, trailing ${nudo(r.trailing)}`;
  return `${NOMI_INGRESSO[r.ingresso]}${r.volume ? " + volume" : ""}, segnali fino alle ${hhmm(r.fine)}, ${stop}, ${tempo}${scia}`;
}

export function descrivi(r: Regola): string[] {
  const entrata: Record<Ingresso, string> = {
    "apertura-15":
      "long quando un minuto chiude sopra il massimo dei primi 15 minuti (9:30–9:45 ET), short quando chiude sotto il minimo; dalle 9:45",
    "apertura-30":
      "long quando un minuto chiude sopra il massimo dei primi 30 minuti (9:30–10:00 ET), short quando chiude sotto il minimo; dalle 10:00",
    "ieri-1,5": "long quando un minuto chiude sopra la chiusura di ieri +1,5%, short quando chiude sotto la chiusura di ieri −1,5%; dalle 10:00",
    vwap: "long quando un minuto torna a chiudere sopra il VWAP del giorno ed è sopra l'apertura delle 9:30, short al contrario; dalle 10:00",
  };
  const righe = [
    `Entrata: ${entrata[r.ingresso]}${r.volume ? `, e solo se in quel minuto il volume è almeno ${VOLUME_VOLTE} volte la media dei ${VOLUME_MINUTI} minuti prima` : ""}.`,
    `   Il segnale deve nascere entro le ${hhmm(r.fine)} ET; si entra all'apertura del minuto dopo. Un segnale nuovo vuole un attraversamento nuovo.`,
  ];
  if (r.stop.tipo === "fisso")
    righe.push(
      `Stop: −${nudo(r.stop.quota, 1)} dal prezzo d'entrata. Si usa il ${Math.round(dimensione(r.stop.quota) * 100)}% del capitale: così uno stop costa al massimo lo 0,5%, costi compresi.`,
    );
  else
    righe.push(
      `Stop: ${r.stop.volte} volte il movimento medio di un minuto (ATR dei ${ATR_MINUTI} minuti prima), tra ${nudo(STOP_MINIMO, 1)} e ${nudo(STOP_MASSIMO, 0)}; la parte di capitale usata si adatta perché uno stop costi al massimo lo 0,5%, costi compresi.`,
    );
  if (r.trailing === null) righe.push("Obiettivo: +1% dal prezzo d'entrata, uscita subito. Raggiunto quello, la giornata è chiusa.");
  else
    righe.push(
      `Dopo il +1%: si resta dentro. Si esce quando il prezzo torna indietro dello ${nudo(r.trailing)} dal meglio raggiunto, e comunque appena torna al +1% (il +1% non si restituisce). Poi la giornata è chiusa.`,
    );
  righe.push(
    r.minuti === null
      ? `Uscita a tempo: nessuna, si aspetta${r.trailing === null ? "" : " il +1%"} fino alle 15:45 ET.`
      : `Uscita a tempo: se dopo ${r.minuti} minuti il +1% non è arrivato, si esce.`,
  );
  righe.push("Alle 15:45 ET si chiude comunque tutto. Perdite del giorno al massimo 1%: un'operazione che potrebbe superarlo non si apre.");
  return righe;
}

function tabella(m1: Misure, m2: Misure): string[] {
  const dd = (m: Misure) => {
    if (!m.drawdown.length) return "—";
    const ordinati = [...m.drawdown].sort((x, y) => x - y);
    const mediana = ordinati[Math.floor(ordinati.length / 2)]!;
    return ordinati.length === 1 ? nudo(mediana) : `${nudo(mediana)} / ${nudo(ordinati.at(-1)!)}`;
  };
  const righe: [string, (m: Misure) => string][] = [
    ["giornate giocate (titolo × giorno)", (m) => `${m.giornate}`],
    ["giornate con +1% raggiunto", (m) => quante(m.raggiunte, m.giornate)],
    ["giornate senza operazioni", (m) => quante(m.senzaOperazioni, m.giornate)],
    ["media delle giornate senza +1% (con operazioni)", (m) => (m.nSenza ? pct(m.sommaSenza / m.nSenza, 3) : "—")],
    ["rendimento medio giornaliero, netto dei costi", (m) => pct(media(m), 3)],
    ["peggiore giornata", (m) => (m.giornate ? pct(m.peggiore) : "—")],
    ["drawdown massimo (mediana / peggiore dei conti)", dd],
    ["operazioni", (m) => `${m.operazioni}`],
    ["win rate (operazioni in guadagno)", (m) => (m.operazioni ? `${Math.round((m.vinte / m.operazioni) * 100)}%` : "—")],
    ["profit factor (guadagni / perdite)", (m) => (m.operazioni ? fp(fattoreProfitto(m)) : "—")],
    ["limite per operazione: stop scattati", (m) => `${m.stop}`],
    ["   perdite oltre lo 0,5% (prezzo saltato)", (m) => `${m.oltre}`],
    ["limite del giorno (−1%) scattato", (m) => `${m.fermate} giornate`],
    ["limite sul capitale scattato", (m) => `${m.finiti}`],
  ];
  const larga = Math.max(...righe.map(([t]) => t.length));
  return [
    `   ${"".padEnd(larga)}   ${"primi due mesi".padStart(20)}   ${"ultimo mese".padStart(20)}`,
    ...righe.map(([t, f]) => `   ${t.padEnd(larga)}   ${f(m1).padStart(20)}   ${f(m2).padStart(20)}`),
  ];
}

function mediana(xs: number[]): number {
  if (!xs.length) return Number.NaN;
  const o = [...xs].sort((x, y) => x - y);
  return o[Math.floor(o.length / 2)]!;
}

// ---------------------------------------------------------------------------------------------------------------

function uso(): never {
  console.error("Uso: bun ricerca/uno-per-cento.ts [--cartella CARTELLA] [TITOLO]");
  process.exit(1);
}

if (import.meta.main) {
  const argomenti = process.argv.slice(2);
  let cartella: string | undefined;
  let scelto: string | undefined;
  for (let k = 0; k < argomenti.length; k++) {
    const a = argomenti[k]!;
    if (a === "--cartella") cartella = argomenti[++k] ?? uso();
    else if (a.startsWith("-") || scelto) uso();
    else scelto = a.toUpperCase();
  }
  Object.assign(process.env, ambienteNasdaq(process.env));
  cartella ??= dirBarre();
  const fonte = new FonteSalvata(cartella);
  const settimane = fonte.settimane();
  const nomi = [...new Set(settimane.flatMap((w) => readdirSync(join(cartella!, w)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5))))].sort();
  if (!nomi.length) {
    console.error(`In ${cartella} non ci sono barre salvate (cartelle per settimana con un file .json per titolo). Prima «bun run nasdaq scarica».`);
    process.exit(1);
  }
  let titoli = nomi;
  if (scelto) {
    const trovato = nomi.find((n) => n.toUpperCase() === scelto || n.toUpperCase() === `${scelto}.US`);
    if (!trovato) {
      console.error(`Non trovo ${scelto} in ${cartella}. Titoli che ci sono: ${nomi.join(", ")}`);
      process.exit(1);
    }
    titoli = [trovato];
  }

  process.stderr.write(`Leggo i prezzi di ${titoli.length} ${titoli.length === 1 ? "titolo" : "titoli"} in ${cartella}…\n`);
  const conti: Conto[] = [];
  titoli.forEach((t, n) => {
    const c = conto(t, fonte.tutte(t));
    if (c.sedute.length) conti.push(c);
    if ((n + 1) % 20 === 0 || n + 1 === titoli.length) process.stderr.write(`  ${n + 1} su ${titoli.length}\n`);
  });
  const tuttiIGiorni = [...new Set(conti.flatMap((c) => c.sedute.map((s) => s.giorno)))].sort();
  if (!tuttiIGiorni.length) {
    console.error("Nelle barre non c'è nessuna seduta completa (9:30–15:45 di New York).");
    process.exit(1);
  }
  const fine = tuttiIGiorni.at(-1)!;
  const taglio = menoMesi(fine, MESI_VERIFICA);
  const inizio = menoMesi(fine, MESI_TOTALI);
  const giorniPrima = tuttiIGiorni.filter((g) => g > inizio && g <= taglio);
  const giorniDopo = tuttiIGiorni.filter((g) => g > taglio);
  if (giorniPrima.length < 15 || giorniDopo.length < 5) {
    console.error(
      `Ci sono ${giorniPrima.length} giornate nei primi due mesi e ${giorniDopo.length} nell'ultimo (dal ${tuttiIGiorni[0]} al ${fine}): troppo poche per scegliere e verificare. Prima «bun run nasdaq scarica».`,
    );
    process.exit(1);
  }

  const righe: string[] = [];
  const di = (riga = "") => {
    console.log(riga);
    righe.push(riga);
  };
  const tutte = combinazioni();
  di(`OBIETTIVO +1% AL GIORNO — Nasdaq, ${conti.length === 1 ? conti[0]!.titolo : `${conti.length} titoli`} — SIMULAZIONE sul passato, coi soli prezzi al minuto salvati`);
  di(`Primi due mesi (qui si sceglie): dal ${giorniPrima[0]} al ${giorniPrima.at(-1)}, ${giorniPrima.length} giornate.`);
  di(`Ultimo mese (solo per verificare): dal ${giorniDopo[0]} al ${giorniDopo.at(-1)}, ${giorniDopo.length} giornate.`);
  if (tuttiIGiorni[0]! > menoMesi(fine, MESI_TOTALI - 1) || giorniPrima.length < 30)
    di(`ATTENZIONE: i prezzi salvati partono dal ${tuttiIGiorni[0]}: i primi due mesi non sono completi.`);
  if (conti.length > 1) di("Ogni titolo è un conto di prova a sé, con le stesse regole: i numeri sono per titolo e per giorno, in % del capitale del conto.");
  di("Costi: 0,1% per lato (0,05% slittamento + 0,05% spread), 0,2% il giro. Rischio: 0,5% a operazione costi compresi, 1% al giorno. Niente leva.");
  di(`Combinazioni provate, decise prima: ${tutte.length} per la Regola 1 (4 entrate × volume sì/no × 2 finestre × 4 stop × 3 uscite a tempo), ${TRAILING.length} soglie per la Regola 2.`);
  di(`Si sceglie la combinazione col rendimento medio giornaliero più alto nei primi due mesi, solo tra quelle che operano almeno in una giornata su ${Math.round(1 / QUOTA_GIORNI_ATTIVI)} (con almeno ${OPERAZIONI_MINIME} operazioni).`);
  di();

  // Quanto si muovono i titoli: serve a giustificare gli stop e a capire quanto è lontano il +1%.
  const minuti: number[] = [];
  const escursioni: number[] = [];
  for (const c of conti)
    for (const s of c.sedute) {
      if (!(s.giorno > inizio && s.giorno <= taglio)) continue;
      const i10 = s.minuto.findIndex((m) => m >= 10 * 60);
      if (i10 > 0) minuti.push(atr(s, i10) / s.c[i10]!);
      let alto = Number.NEGATIVE_INFINITY;
      let basso = Number.POSITIVE_INFINITY;
      for (let k = 0; k < s.c.length && s.minuto[k]! < CHIUSURA_FORZATA; k++) {
        alto = Math.max(alto, s.h[k]!);
        basso = Math.min(basso, s.l[k]!);
      }
      escursioni.push(alto / basso - 1);
    }
  di("QUANTO SI MUOVONO (primi due mesi)");
  di(`   Un minuto, alle 10:00: in mediana ${nudo(mediana(minuti), 3)} (ATR di 14 minuti). Uno stop dello 0,3% è circa ${(0.003 / mediana(minuti)).toFixed(1).replace(".", ",")} volte il movimento di un minuto.`);
  di(`   Dal minimo al massimo della giornata (9:30–15:45): in mediana ${nudo(mediana(escursioni))}; sopra l'1% in ${Math.round((escursioni.filter((x) => x >= 0.01).length / Math.max(1, escursioni.length)) * 100)} giornate su 100.`);
  di("   Per fare +1% dall'entrata, la giornata deve muoversi più dell'1% e bisogna entrare dalla parte giusta, presto.");
  di();

  // REGOLA 1: si sceglie sui primi due mesi.
  process.stderr.write(`Provo ${tutte.length} combinazioni sui primi due mesi…\n`);
  const prove = tutte.map((r) => ({ r, m: valuta(conti, r, inizio, taglio) }));
  const ordinate = [...prove].sort((x, y) => media(y.m) - media(x.m) || fattoreProfitto(y.m) - fattoreProfitto(x.m));
  const attive = ordinate.filter((p) => operaAbbastanza(p.m));
  const tra = attive.length ? attive : ordinate;
  const r1 = tra[0]!.r;
  const r1prima = tra[0]!.m;
  const r1dopo = valuta(conti, r1, taglio, fine);

  // REGOLA 2: stessa entrata, stesso stop, stessa uscita a tempo prima del +1%; la soglia si sceglie sui primi due mesi.
  const prove2 = TRAILING.map((t) => {
    const r = { ...r1, trailing: t };
    return { r, m: valuta(conti, r, inizio, taglio) };
  }).sort((x, y) => media(y.m) - media(x.m));
  const r2 = prove2[0]!.r;
  const r2prima = prove2[0]!.m;
  const r2dopo = valuta(conti, r2, taglio, fine);

  const scheda = (titolo: string, r: Regola, prima: Misure, dopo: Misure) => {
    di(titolo);
    for (const riga of descrivi(r)) di(`   ${riga}`);
    if (r.stop.tipo === "atr" && prima.quote.length) di(`   (capitale usato in mediana: ${Math.round(mediana(prima.quote) * 100)}%)`);
    di();
    for (const riga of tabella(prima, dopo)) di(riga);
    const [b, a] = forbice(dopo.perGiorno);
    di(`   Ultimo mese: media giornaliera ${pct(media(dopo), 3)}, forbice al 95% da ${pct(b, 3)} a ${pct(a, 3)}${conti.length > 1 ? " (contando insieme i titoli dello stesso giorno)" : ""}.`);
    di(`   Peggiore giornata: ${prima.peggioreDove || "—"} (primi due mesi); ${dopo.peggioreDove || "—"} (ultimo mese).`);
    di();
  };
  if (!attive.length) {
    di(`ATTENZIONE: nessuna combinazione opera almeno in una giornata su ${Math.round(1 / QUOTA_GIORNI_ATTIVI)}: la scelta è tra tutte, e conta poco.`);
    di();
  }
  scheda("REGOLA 1 — USCITA A +1% FISSO (la migliore dei primi due mesi)", r1, r1prima, r1dopo);
  di(`   Le soglie provate per la Regola 2, sui primi due mesi: ${prove2.map((p) => `${nudo(p.r.trailing!)} → ${pct(media(p.m), 3)}`).join("; ")}.`);
  di();
  scheda(`REGOLA 2 — DOPO IL +1% SI RESTA DENTRO (soglia scelta: ${nudo(r2.trailing!)})`, r2, r2prima, r2dopo);

  // La prima parte insegna qualcosa?
  const positive = tra.filter((p) => media(p.m) > 0).length;
  const dieci = tra.slice(0, 10).map((p) => valuta(conti, p.r, taglio, fine));
  const dieciSu = dieci.filter((m) => media(m) > 0).length;
  di("I PRIMI DUE MESI INSEGNANO QUALCOSA?");
  di(`   Combinazioni sopra zero nei primi due mesi: ${positive} su ${tra.length}${attive.length ? " (tra quelle che operano abbastanza)" : ""}.`);
  di(`   Le ${dieci.length} migliori dei primi due mesi, nell'ultimo mese: sopra zero ${dieciSu} su ${dieci.length} (media ${pct(dieci.reduce((t, m) => t + media(m), 0) / Math.max(1, dieci.length), 3)}).`);
  di("   Se le migliori di prima nell'ultimo mese vanno come le altre o peggio, la scelta è stata fortuna.");
  di();

  // Il verdetto, con una regola fissata prima di guardare.
  const robusta = (prima: Misure, dopo: Misure) => {
    const [b] = forbice(dopo.perGiorno);
    return media(prima) > 0 && media(dopo) > 0 && b > 0;
  };
  di("VERDETTO");
  di("   (deciso prima di guardare: una regola è «robusta» se guadagna nei primi due mesi, guadagna nell'ultimo mese");
  di("    e anche il basso della forbice al 95% dell'ultimo mese è sopra zero)");
  if (giorniDopo.length < GIORNI_MINIMI_VERIFICA) {
    di(`   L'ultimo mese ha solo ${giorniDopo.length} giornate: troppo poche, il verdetto non si dà.`);
  } else {
    for (const [nome, prima, dopo] of [
      ["Regola 1", r1prima, r1dopo],
      ["Regola 2", r2prima, r2dopo],
    ] as const) {
      di(
        robusta(prima, dopo)
          ? `   ${nome}: ROBUSTA in questi dati. Guadagna anche nell'ultimo mese, che non è servito a sceglierla.`
          : `   ${nome}: NON ROBUSTA. ${media(dopo) <= 0 ? "Nell'ultimo mese non guadagna" : "Nell'ultimo mese guadagna, ma non abbastanza da escludere la fortuna"}: non va usata così.`,
      );
    }
  }
  const quota = r1dopo.giornate ? r1dopo.raggiunte / r1dopo.giornate : 0;
  di(`   L'obiettivo +1% al giorno, nell'ultimo mese: raggiunto in ${Math.round(quota * 100)} giornate su 100.`);
  if (quota < 0.5)
    di("   Non è un obiettivo che si raggiunge di solito: la maggior parte delle giornate finisce senza +1%. Forzare la regola per raggiungerlo vorrebbe dire sceglierla col senno di poi.");
  di();

  di("IPOTESI, LIMITI E RISCHI");
  for (const riga of [
    "Prezzi: solo le barre al minuto salvate sul computer, seduta regolare 9:30–16:00 di New York. I minuti sospetti (oltre il 3% dalla mediana dei dieci prima) sono tolti come fa il desk; le giornate incomplete e le mezze giornate sono escluse.",
    "Dentro un minuto si conoscono solo apertura, massimo, minimo e chiusura: se stop e obiettivo cadono nello stesso minuto si conta lo stop, e il trailing usa il livello del minuto prima. È prudente, ma non è il percorso vero.",
    "Stop e obiettivo come ordini al prezzo esatto, più i costi fissi dello 0,1% per lato. Su titoli poco scambiati, a importi grandi o in giornate agitate il costo vero può essere più alto.",
    "Short come se si potesse sempre vendere allo scoperto, senza costo del prestito e senza divieti.",
    "Tre mesi sono pochi: l'ultimo mese ha circa venti giornate. Può dire se una regola si rompe, non può dimostrare che funziona.",
    "I titoli sono quelli che il desk segue oggi: quelli usciti dall'elenco non ci sono (un piccolo vantaggio di «sopravvivenza»).",
    `Sono state provate ${tutte.length + TRAILING.length} combinazioni: anche senza nessun vantaggio vero, la migliore dei primi due mesi sembra buona per forza. Per questo conta solo l'ultimo mese.`,
    "È una SIMULAZIONE sul passato: non dice come andrà domani. Un mercato che cambia carattere può rompere qualunque regola.",
  ])
    di(`   - ${riga}`);

  const file = join(casaDesk(), "uno-per-cento.txt");
  mkdirSync(casaDesk(), { recursive: true });
  const elenco = ordinate.map(
    (p, n) =>
      `${String(n + 1).padStart(3)}. ${pct(media(p.m), 3).padStart(8)}  +1% in ${String(p.m.raggiunte).padStart(5)} su ${String(p.m.giornate).padStart(5)}  op ${String(p.m.operazioni).padStart(5)}  pf ${fp(fattoreProfitto(p.m)).padStart(5)}  ${operaAbbastanza(p.m) ? " " : "*"} ${nomeBreve(p.r)}`,
  );
  writeFileSync(file, `${righe.join("\n")}\n\nTUTTE LE COMBINAZIONI DELLA REGOLA 1, SOLO SUI PRIMI DUE MESI (media giornaliera netta; * = opera troppo poco per essere scelta):\n${elenco.join("\n")}\n`);
  console.log(`\nIl testo, con tutte le ${tutte.length} combinazioni dei primi due mesi, è anche in ${file}`);
}
