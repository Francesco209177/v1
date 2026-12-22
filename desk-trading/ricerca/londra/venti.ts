// Londra · regole lente: tenere i titoli circa 20 sedute. Solo ricerca: non tocca nessun desk e non accende niente.
//
//   bun ricerca/londra/venti.ts              (la prima volta legge i minuti del PC: qualche minuto; poi pochi secondi)
//   bun ricerca/londra/venti.ts --rileggi    (rilegge i minuti da capo)
//
// Tutto è deciso qui, prima di guardare i numeri, e non si ritocca dopo averli visti:
//   - quattro regole note, una versione sola ciascuna (niente parametri da cercare):
//       forza       i titoli saliti di più negli ultimi 6 mesi (120 sedute), senza contare l'ultimo mese (20);
//       rimbalzo    i titoli scesi di più nell'ultimo mese;
//       calma       i titoli che si muovono di meno (volatilità delle ultime 60 sedute);
//       massimi     i titoli più vicini al loro massimo delle ultime 120 sedute;
//   - tre modi: solo long; long col freno (si compra solo se l'indice è sopra la sua media di 100 sedute, se no si sta
//     fermi); long e short (metà capitale sui 10 migliori, metà contro i 10 peggiori). Mai leva;
//   - due indici: FTSE 100 e FTSE 250 della seduta. In tutto 24 prove, e si contano tutte;
//   - 10 titoli in parti uguali; il capitale è diviso in 4 quote che si rinnovano ogni 20 sedute, sfasate di 5: così il
//     risultato non dipende dal giorno in cui si comincia. Chi resta tra i scelti non si vende e ricompra;
//   - si decide con le chiusure (ultimo prezzo prima delle 16:15) fino al giorno prima e si scambia alle 16:15 del giorno
//     dopo; si compra solo un titolo scambiato nell'ultima ora;
//   - costi del desk su ogni scambio: 0,10% per lato più 0,50% di bollo su ogni acquisto; 1% l'anno di prestito sugli short;
//   - confronto: comprare tutto l'indice in parti uguali, con le stesse quote e gli stessi costi (per long e short: zero);
//   - si guarda solo il 2021–2023. Il 2024, il 2025 e il 2026 restano chiusi: servono a verificare UNA regola, una volta.
//
// Chi prova 24 regole ne trova sempre una che sembra buona: la colonna «Fortuna» ne tiene conto, e dice quante volte su
// 100 un risultato così verrebbe per caso alla migliore delle 24 (ricampionamento a blocchi di circa 20 sedute).
//
// 22/12/2026, dopo il primo giro: i numeri erano sbagliati (un indice a +212% in un anno, il 2021 vuoto). Corretta SOLO la
// lettura dei prezzi, non le regole: un codice alla volta per titolo (lo stesso ISIN può avere linee in altre valute),
// passaggi tra penny e sterline anche a metà giornata, picchi di un giorno, e storia chiesta in modo adatto a minuti
// radi. Se i numeri non sono credibili il programma lo dice e non dà verdetti.
// A schermo solo etichette, conteggi e percentuali; i prezzi restano in ~/.desk-ricerca-londra/.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { leggiSimboli, mezzanotteLondra } from "./audit.ts";
import { corta, type Indice, INDICI, NOME_INDICE, sedute } from "./calendario.ts";
import { type Composizione, leggiComposizione, membriIl, seduteVerificate } from "./composizione.ts";
import { PERIODO, USCITA } from "./muro.ts";
import { cartellaRicerca, leggiPezzo, pezziInCache } from "./scarico.ts";

/** i minuti di EODHD per Londra partono da giugno 2020 */
export const DA = "2020-06-01";
export const TITOLI = 10;
export const TENUTA = 20;
export const QUOTE = 4;
const STORIA = 120;
const SALTO = 20;
const VOL = 60;
const MEDIA_FRENO = 100;
/** quante delle 121 chiusure servono, e quanto può essere vecchio un prezzo di confronto */
const PRESENTI = 80;
const VECCHIO = 5;
/** si compra solo se l'ultimo prezzo è dell'ultima ora */
const FRESCO_DA = USCITA - 60;
/** un anno conta nel confronto anno per anno solo se ha almeno queste sedute */
const ANNO_MINIMO = 60;
/** un anno dell'indice in parti uguali oltre questo non è credibile: sono i dati, non il mercato */
const CREDIBILE = 0.45;
const MINIMI: Record<Indice, number> = { FTSE100: 50, FTSE250: 100 };
const SEDUTE_ANNO = 252;
export interface Costi {
  acquisto: number;
  vendita: number;
  /** all'anno, sul valore degli short */
  prestito: number;
}
export const COSTI: Costi = { acquisto: 0.006, vendita: 0.001, prestito: 0.01 };
export const SENZA_COSTI: Costi = { acquisto: 0, vendita: 0, prestito: 0 };

export type Segnale = "forza" | "rimbalzo" | "calma" | "massimi";
export type Modo = "long" | "long col freno" | "long e short";
export const SEGNALI: Segnale[] = ["forza", "rimbalzo", "calma", "massimi"];
export const MODI: Modo[] = ["long", "long col freno", "long e short"];

// ───────────────────────────── i prezzi: dalle barre alle chiusure confrontabili

/** Le barre di un codice, ridotte a tre numeri per seduta (NaN dove mancano). */
export interface Codice {
  codice: string;
  /** quante barre in tutto: dice qual è la linea principale */
  barre: number;
  /** mediana delle prime e delle ultime 5 chiusure al minuto tra le 08:00 e le 16:15: una barra sbagliata non conta */
  primo: Float64Array;
  ultimo: Float64Array;
  /** il minuto di Londra dell'ultima barra */
  minuto: Float64Array;
}

/** I rapporti di frazionamenti e raggruppamenti che si vedono davvero; 100 è anche il passaggio tra penny e sterline. */
const RAPPORTI = [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30, 40, 50, 100, 1000];

/**
 * Di quante volte è cambiata l'unità del prezzo tra una chiusura e il primo prezzo dopo. Fino a 4 volte e mezzo serve un
 * rapporto quasi esatto (3%): se no è movimento vero. Oltre, nessun titolo dell'indice si muove così in una notte: è
 * l'unità, e il rapporto noto più vicino lascia fuori il movimento vero. Se nessun rapporto torna, o il prezzo è più che
 * raddoppiato senza un motivo noto, il salto si annulla per intero («ignoto»).
 */
export function fattore(rapporto: number): { f: number; ignoto: boolean } {
  if (!(rapporto > 0)) return { f: 1, ignoto: false };
  const grande = Math.max(rapporto, 1 / rapporto);
  const n = RAPPORTI.reduce((a, b) => (Math.abs(Math.log(grande / b)) < Math.abs(Math.log(grande / a)) ? b : a));
  if (Math.abs(grande / n - 1) <= (grande < 4.5 ? 0.03 : 0.15)) return { f: rapporto >= 1 ? n : 1 / n, ignoto: false };
  return grande >= 4.5 || rapporto > 2 ? { f: rapporto, ignoto: true } : { f: 1, ignoto: false };
}

export interface Pulizia {
  /** passaggi tra penny e sterline o simili (20 volte o più) */
  scala: number;
  frazionamenti: number;
  /** frazionamenti 2 o 3 a 1, che potrebbero essere movimenti veri */
  dubbi: number;
  ignoti: number;
  picchi: number;
  /** cambi di codice dello stesso titolo */
  giunte: number;
}
const PULITO = (): Pulizia => ({ scala: 0, frazionamenti: 0, dubbi: 0, ignoti: 0, picchi: 0, giunte: 0 });

/** Toglie le chiusure lontane più del 25% da quella prima quando il giorno dopo si torna dov'era: errori di un giorno. */
function senzaPicchi(x: Float64Array, conti: Pulizia): Float64Array {
  const c = Float64Array.from(x);
  let a = -1;
  let b = -1;
  for (let i = 0; i < c.length; i++) {
    if (!(c[i]! > 0)) continue;
    if (a >= 0 && Math.abs(c[b]! / c[a]! - 1) > 0.25 && Math.abs(c[i]! / c[a]! - 1) < 0.1) {
      c[b] = Number.NaN;
      conti.picchi++;
    } else a = b;
    b = i;
  }
  return c;
}

/** Le chiusure di un codice sulla stessa scala, senza i picchi di un giorno solo. */
export function chiusure(x: Pick<Codice, "primo" | "ultimo">, conti: Pulizia = PULITO()): Float64Array {
  const n = x.ultimo.length;
  const ultimo = senzaPicchi(x.ultimo, conti);
  const c = new Float64Array(n).fill(Number.NaN);
  let unita = 1;
  let prima = Number.NaN;
  const segna = (rapporto: number) => {
    const { f, ignoto } = fattore(rapporto);
    if (f === 1) return;
    unita *= f;
    const g = Math.max(f, 1 / f);
    if (ignoto) conti.ignoti++;
    else if (g >= 20) conti.scala++;
    else {
      conti.frazionamenti++;
      if (g < 3.5) conti.dubbi++;
    }
  };
  for (let i = 0; i < n; i++) {
    const u = ultimo[i]!;
    if (!(u > 0)) continue;
    const giorno = u / prima;
    // Se la chiusura è vicina a quella di prima l'unità non è cambiata, anche se la prima barra era sbagliata.
    if (prima > 0 && !(giorno > 0.65 && giorno < 1.5)) {
      const p = x.primo[i]!;
      segna(p / prima);
      if (Math.max(u / p, p / u) >= 20) segna(u / p);
    }
    c[i] = u / unita;
    prima = u;
  }
  return c;
}

/**
 * Le chiusure di un titolo da tutti i suoi codici: vale quello con più barre; gli altri servono solo prima che cominci e
 * dopo che finisce (un cambio di ticker), riportati alla sua scala. Mai due codici mescolati nello stesso periodo.
 */
export function unisci(codici: Codice[], conti: Pulizia = PULITO()): { c: Float64Array; fresco: Uint8Array } {
  const ordine = codici.filter((x) => x.barre > 0).sort((a, b) => b.barre - a.barre || (a.codice < b.codice ? -1 : 1));
  const n = codici[0]?.ultimo.length ?? 0;
  const c = new Float64Array(n).fill(Number.NaN);
  const fresco = new Uint8Array(n);
  let dal = -1;
  let al = -1;
  for (const x of ordine) {
    const y = chiusure(x, conti);
    const pieni = [...y.keys()].filter((i) => y[i]! > 0);
    if (!pieni.length) continue;
    const metti = (quali: number[], scala: number) => {
      for (const i of quali) {
        c[i] = y[i]! * scala;
        fresco[i] = x.minuto[i]! >= FRESCO_DA ? 1 : 0;
      }
    };
    if (dal < 0) {
      metti(pieni, 1);
      [dal, al] = [pieni[0]!, pieni.at(-1)!];
      continue;
    }
    for (const [bordo, quali, vicino] of [
      [dal, pieni.filter((i) => i < dal), pieni.filter((i) => i < dal).at(-1)],
      [al, pieni.filter((i) => i > al), pieni.find((i) => i > al)],
    ] as [number, number[], number | undefined][]) {
      if (vicino === undefined) continue;
      // Un giorno in comune dà la scala giusta; se no il prezzo continua, a meno di un salto che dice un'altra unità.
      const r = y[bordo]! > 0 ? c[bordo]! / y[bordo]! : c[bordo]! / y[vicino]!;
      metti(quali, y[bordo]! > 0 || r < 0.75 || r > 1.33 ? r : 1);
      conti.giunte++;
    }
    [dal, al] = [Math.min(dal, pieni[0]!), Math.max(al, pieni.at(-1)!)];
  }
  return { c, fresco };
}

export interface Chiusure {
  giorni: string[];
  per: Map<string, { c: Float64Array; fresco: Uint8Array }>;
  pulizia: Pulizia;
}
export function pulisci(giorni: string[], per: Map<string, Codice[]>): Chiusure {
  const pulizia = PULITO();
  return { giorni, per: new Map([...per].map(([id, x]) => [id, unisci(x, pulizia)])), pulizia };
}

export interface Mercato {
  indice: Indice;
  giorni: string[];
  ids: string[];
  /** chiusure, NaN dove mancano */
  c: Float64Array[];
  /** l'ultima chiusura nota */
  f: Float64Array[];
  /** da quante sedute è ferma l'ultima chiusura nota */
  eta: Int32Array[];
  fresco: Uint8Array[];
  /** i membri della seduta; null se la composizione non è verificata */
  membri: (number[] | null)[];
  /** l'indice in parti uguali, da 1 */
  livello: Float64Array;
}

export function mercato(p: Pick<Chiusure, "giorni" | "per">, indice: Indice, membriDi: (giorno: string) => string[], verificate: Set<string>): Mercato {
  if (p.giorni.some((g) => g > PERIODO.al)) throw new Error("Il 2024, il 2025 e il 2026 restano chiusi: niente date dopo il 2023.");
  const n = p.giorni.length;
  const perGiorno = p.giorni.map((g) => (verificate.has(g) ? membriDi(g).filter((id) => p.per.has(id)) : null));
  const ids = [...new Set(perGiorno.flatMap((x) => x ?? []))].sort();
  const posto = new Map(ids.map((id, k) => [id, k]));
  const c = ids.map((id) => p.per.get(id)!.c);
  const fresco = ids.map((id) => p.per.get(id)!.fresco);
  const eta = c.map(() => new Int32Array(n));
  const f = c.map((x, k) => {
    const y = Float64Array.from(x);
    for (let i = 1; i < n; i++)
      if (Number.isNaN(y[i]!)) {
        y[i] = y[i - 1]!;
        eta[k]![i] = eta[k]![i - 1]! + 1;
      }
    return y;
  });
  const membri = perGiorno.map((x) => x?.map((id) => posto.get(id)!) ?? null);
  const livello = new Float64Array(n).fill(1);
  let ultimi: number[] = [];
  for (let i = 1; i < n; i++) {
    ultimi = membri[i - 1] ?? ultimi;
    let s = 0;
    let q = 0;
    for (const k of ultimi) {
      const r = c[k]![i]! / f[k]![i - 1]! - 1;
      if (Math.abs(r) <= 0.25) {
        s += r;
        q++;
      }
    }
    livello[i] = livello[i - 1]! * (1 + (q ? s / q : 0));
  }
  return { indice, giorni: p.giorni, ids, c, f, eta, fresco, membri, livello };
}

/** I titoli che si possono scegliere alla seduta «i»: nell'indice, scambiati nell'ultima ora e con abbastanza storia. */
export function scegliibili(m: Mercato, i: number): number[] {
  return i < 1 ? [] : (m.membri[i] ?? []).filter((k) => m.c[k]![i]! > 0 && m.fresco[k]![i] === 1 && Number.isFinite(punteggio(m, "massimi", k, i - 1)));
}

/** La prima seduta del periodo in cui si può scegliere tra abbastanza titoli; -1 se non c'è. */
export function partenza(m: Mercato): number {
  for (let i = 0; i < m.giorni.length; i++) if (m.giorni[i]! >= PERIODO.dal && scegliibili(m, i).length >= MINIMI[m.indice]) return i;
  return -1;
}

// ───────────────────────────── i segnali, solo con le chiusure fino a ieri

/** Il punteggio del titolo «k» deciso con le chiusure fino alla seduta «ieri»: più alto, più si compra. NaN se manca storia. */
export function punteggio(m: Mercato, s: Segnale, k: number, ieri: number): number {
  const c = m.c[k]!;
  const f = m.f[k]!;
  const da = ieri - STORIA;
  const eta = m.eta[k]!;
  if (da < 0 || !(c[ieri]! > 0) || !(f[da]! > 0) || eta[da]! > VECCHIO || eta[ieri - SALTO]! > VECCHIO) return Number.NaN;
  let presenti = 0;
  let alto = 0;
  for (let i = da; i <= ieri; i++)
    if (c[i]! > 0) {
      presenti++;
      if (c[i]! > alto) alto = c[i]!;
    }
  if (presenti < PRESENTI) return Number.NaN;
  if (s === "forza") return f[ieri - SALTO]! / f[da]! - 1;
  if (s === "rimbalzo") return 1 - f[ieri]! / f[ieri - SALTO]!;
  if (s === "massimi") return f[ieri]! / alto;
  let somma = 0;
  let quadri = 0;
  for (let i = ieri - VOL + 1; i <= ieri; i++) {
    const r = f[i]! / f[i - 1]! - 1;
    somma += r;
    quadri += r * r;
  }
  return -Math.sqrt(Math.max(0, quadri / VOL - (somma / VOL) ** 2));
}

/** I pesi voluti alla seduta «i» (positivi long, negativi short); null se non si può decidere e si resta come si è. */
export function pesi(m: Mercato, i: number, segnale: Segnale | "tutto", modo: Modo): Map<number, number> | null {
  if (!m.membri[i] || i < 1) return null;
  const x = scegliibili(m, i).map((k) => ({ k, p: punteggio(m, segnale === "tutto" ? "massimi" : segnale, k, i - 1) }));
  if (x.length < MINIMI[m.indice]) return null;
  if (segnale === "tutto") return new Map(x.map((y) => [y.k, 1 / x.length]));
  if (modo === "long col freno") {
    let s = 0;
    for (let j = i - MEDIA_FRENO; j < i; j++) s += m.livello[Math.max(0, j)]!;
    if (m.livello[i - 1]! < s / MEDIA_FRENO) return new Map();
  }
  x.sort((a, b) => b.p - a.p || a.k - b.k);
  const peso = (modo === "long e short" ? 0.5 : 1) / TITOLI;
  const w = new Map(x.slice(0, TITOLI).map((y) => [y.k, peso]));
  if (modo === "long e short") for (const y of x.slice(-TITOLI)) w.set(y.k, -peso);
  return w;
}

// ───────────────────────────── il conto

export interface Esito {
  /** rendimenti di ogni seduta, dalla partenza */
  r: Float64Array;
  /** posizioni tenute per un giro (fino al rinnovo) e quante sono andate nel verso giusto */
  giri: number;
  giuste: number;
  /** quanto si è scambiato in tutto, in volte il capitale */
  scambiato: number;
  /** una quota ha perso tutto: con long e short e prezzi sbagliati può succedere */
  bruciata: boolean;
}

export function simula(m: Mercato, segnale: Segnale | "tutto", modo: Modo, costi: Costi = COSTI, i0 = partenza(m)): Esito {
  const n = m.giorni.length;
  const quote = Array.from({ length: QUOTE }, (_, k) => ({ cassa: 1 / QUOTE, q: new Map<number, number>(), entrata: new Map<number, number>(), rinnovo: i0 + (k * TENUTA) / QUOTE }));
  const r = new Float64Array(Math.max(0, n - i0));
  let prima = 1;
  let giri = 0;
  let giuste = 0;
  let scambiato = 0;
  let bruciata = false;
  for (let i = i0; i < n; i++) {
    let totale = 0;
    for (const x of quote) {
      let v = x.cassa;
      let corti = 0;
      for (const [k, q] of x.q) {
        v += q * m.f[k]![i]!;
        if (q < 0) corti -= q * m.f[k]![i]!;
      }
      const prestito = (corti * costi.prestito) / SEDUTE_ANNO;
      v -= prestito;
      x.cassa -= prestito;
      if (v <= 0) {
        bruciata ||= x.q.size > 0;
        x.cassa = 0;
        x.q = new Map();
        continue;
      }
      const ultima = i === n - 1;
      const w = ultima ? new Map<number, number>() : i >= x.rinnovo ? pesi(m, i, segnale, modo) : null;
      if (w) {
        for (const [k, q] of x.q) {
          giri++;
          if (q * (m.f[k]![i]! - x.entrata.get(k)!) > 0) giuste++;
        }
        const nuove = new Map<number, number>();
        const tocca = [...new Set([...x.q.keys(), ...w.keys()])];
        const scambi = (capitale: number) => tocca.map((k) => (w.get(k) ?? 0) * capitale - (x.q.get(k) ?? 0) * m.f[k]![i]!);
        const costoDi = (s: number[]) => s.reduce((c, y) => c + (y > 0 ? y * costi.acquisto : -y * costi.vendita), 0);
        // i costi si pagano dal capitale, mai a debito: si investe quello che resta dopo averli tolti
        const veri = scambi(v - costoDi(scambi(v)));
        const costo = costoDi(veri);
        tocca.forEach((k, j) => {
          scambiato += prima > 0 ? Math.abs(veri[j]!) / prima : 0;
          x.cassa -= veri[j]!;
          const q = w.get(k) ? (x.q.get(k) ?? 0) + veri[j]! / m.f[k]![i]! : 0;
          if (q) nuove.set(k, q);
        });
        x.cassa -= costo;
        v -= costo;
        x.q = nuove;
        x.entrata = new Map([...nuove.keys()].map((k) => [k, m.f[k]![i]!]));
        x.rinnovo = i + TENUTA;
      }
      totale += v;
    }
    r[i - i0] = prima > 0 ? totale / prima - 1 : 0;
    prima = totale;
  }
  return { r, giri, giuste, scambiato, bruciata };
}

export const annuo = (r: Float64Array) => r.reduce((s, x) => s * (1 + x), 1) ** (SEDUTE_ANNO / Math.max(1, r.length)) - 1;

function calo(r: Float64Array): number {
  let v = 1;
  let alto = 1;
  let peggio = 0;
  for (const x of r) {
    v *= 1 + x;
    alto = Math.max(alto, v);
    peggio = Math.max(peggio, 1 - v / alto);
  }
  return peggio;
}

/** Numeri a caso sempre uguali da una volta all'altra. */
export function caso(seme: number): () => number {
  let s = seme % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/**
 * Per ogni serie di vantaggi giornalieri: la probabilità che, senza nessun vantaggio vero, la migliore di TUTTE le serie
 * faccia almeno così bene. «soglia»: quante volte l'errore serve superare per stare sotto 5 su 100.
 */
export function fortuna(serie: Float64Array[], prove = 1000, blocco = 20, seme = 20261222): { t: number[]; p: number[]; soglia: number; errore: number[] } {
  const T = serie[0]!.length;
  const medie = serie.map((x) => x.reduce((s, y) => s + y, 0) / T);
  const errore = serie.map((x, k) => Math.sqrt(x.reduce((s, y) => s + (y - medie[k]!) ** 2, 0) / Math.max(1, T - 1) / T));
  const t = medie.map((m, k) => (errore[k]! > 0 ? m / errore[k]! : 0));
  const rnd = caso(seme);
  const massimi: number[] = [];
  const quali = new Int32Array(T);
  for (let b = 0; b < prove; b++) {
    for (let i = 0; i < T; i++) quali[i] = i === 0 || rnd() < 1 / blocco ? Math.floor(rnd() * T) % T : (quali[i - 1]! + 1) % T;
    let alto = Number.NEGATIVE_INFINITY;
    serie.forEach((x, k) => {
      if (!(errore[k]! > 0)) return;
      let s = 0;
      for (let i = 0; i < T; i++) s += x[quali[i]!]!;
      alto = Math.max(alto, (s / T - medie[k]!) / errore[k]!);
    });
    massimi.push(alto);
  }
  massimi.sort((a, b) => a - b);
  return { t, errore, soglia: massimi[Math.floor(0.95 * prove)]!, p: t.map((x) => (1 + massimi.filter((y) => y >= x).length) / (prove + 1)) };
}

// ───────────────────────────── la prova intera

export type Verdetto = "promettente" | "da verificare" | "scartata" | "nessuno";
export interface Riga {
  indice: Indice;
  segnale: Segnale;
  modo: Modo;
  annuo: number;
  lordo: number;
  anni: number[];
  calo: number;
  /** punti l'anno in più (o in meno) del confronto */
  vantaggio: number;
  anniMeglio: number;
  indovinate: number;
  giri: number;
  scambiatoAnno: number;
  p: number;
  t: number;
  /** il vantaggio annuo che servirebbe per escludere la fortuna */
  servirebbe: number;
  verdetto: Verdetto;
}
export interface Prova {
  righe: Riga[];
  confronto: Record<Indice, { annuo: number; anni: number[]; calo: number }>;
  scelta: Riga | null;
  anni: string[];
  /** la prima seduta in cui si investe, uguale per tutte le prove */
  dal: string;
  /** per indice, i titoli che si potevano scegliere in media in ogni anno */
  titoli: Record<Indice, number[]>;
  /** i movimenti di un giorno oltre il 50% rimasti dopo la pulizia, i più grandi prima */
  grandi: { anno: string; r: number }[];
  /** perché non si dà nessun verdetto; null se i numeri sono credibili */
  nonCredibile: string | null;
}

export function prova(mercati: Mercato[]): Prova {
  const partenze = mercati.map(partenza);
  if (!mercati.length || partenze.some((i) => i < 0)) throw new Error("Nelle barre salvate non ci sono abbastanza titoli con sei mesi di storia.");
  const i0 = Math.max(...partenze);
  const giorni = mercati[0]!.giorni.slice(i0);
  const anniCi = [...new Set(giorni.map((g) => g.slice(0, 4)))];
  const righe: Riga[] = [];
  const serie: Float64Array[] = [];
  const confronto = {} as Prova["confronto"];
  const titoli = {} as Prova["titoli"];
  const visti = new Set<string>();
  const grandi: Prova["grandi"] = [];
  let bruciate = 0;
  const contano = anniCi.map((a) => giorni.filter((g) => g.startsWith(a)).length >= ANNO_MINIMO);
  const perAnno = (r: Float64Array) => anniCi.map((a) => r.reduce((s, x, i) => (giorni[i]!.startsWith(a) ? s * (1 + x) : s), 1) - 1);
  for (const m of mercati) {
    const quanti = giorni.map((_, i) => scegliibili(m, i0 + i).length);
    titoli[m.indice] = anniCi.map((a) => {
      const x = quanti.filter((_, i) => giorni[i]!.startsWith(a));
      return Math.round(x.reduce((s, y) => s + y, 0) / x.length);
    });
    m.ids.forEach((id, k) => {
      if (visti.has(id)) return;
      visti.add(id);
      for (let i = i0; i < m.giorni.length; i++) {
        const r = m.c[k]![i]! / m.f[k]![i - 1]! - 1;
        if (Math.abs(r) > 0.5) grandi.push({ anno: m.giorni[i]!.slice(0, 4), r });
      }
    });
    const base = simula(m, "tutto", "long", COSTI, i0);
    confronto[m.indice] = { annuo: annuo(base.r), anni: perAnno(base.r), calo: calo(base.r) };
    for (const segnale of SEGNALI)
      for (const modo of MODI) {
        const e = simula(m, segnale, modo, COSTI, i0);
        const zero = modo === "long e short";
        const anni = perAnno(e.r);
        const a = annuo(e.r);
        if (e.bruciata) bruciate++;
        serie.push(e.r.map((x, i) => x - (zero ? 0 : base.r[i]!)));
        righe.push({
          indice: m.indice,
          segnale,
          modo,
          annuo: a,
          lordo: annuo(simula(m, segnale, modo, SENZA_COSTI, i0).r),
          anni,
          calo: calo(e.r),
          vantaggio: a - (zero ? 0 : confronto[m.indice].annuo),
          anniMeglio: anni.filter((x, j) => contano[j] && x > (zero ? 0 : confronto[m.indice].anni[j]!)).length,
          indovinate: e.giri ? e.giuste / e.giri : Number.NaN,
          giri: e.giri,
          scambiatoAnno: (e.scambiato * SEDUTE_ANNO) / Math.max(1, e.r.length),
          p: 1,
          t: 0,
          servirebbe: Number.NaN,
          verdetto: "scartata",
        });
      }
  }
  const fuori = mercati.flatMap((m) => confronto[m.indice].anni.map((x, j) => ({ x, dove: `${NOME_INDICE[m.indice]} nel ${anniCi[j]}` }))).filter((y) => Math.abs(y.x) > CREDIBILE);
  const nonCredibile = fuori.length ? `il confronto fa ${fuori.map((y) => `${pc(y.x)} (${y.dove})`).join(", ")}` : bruciate ? `${bruciate} prove perdono più di tutto il capitale` : null;
  const f = fortuna(serie);
  righe.forEach((r, k) => {
    r.p = f.p[k]!;
    r.t = f.t[k]!;
    r.servirebbe = f.soglia * f.errore[k]! * SEDUTE_ANNO;
    const regge = !nonCredibile && r.annuo > 0 && r.vantaggio > 0 && r.anniMeglio >= Math.ceil((2 * contano.filter(Boolean).length) / 3);
    r.verdetto = nonCredibile ? "nessuno" : !regge ? "scartata" : r.p <= 0.05 ? "promettente" : "da verificare";
  });
  const scelta = righe.filter((r) => r.verdetto === "promettente" || r.verdetto === "da verificare").sort((a, b) => b.t - a.t)[0] ?? null;
  grandi.sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
  return { righe, confronto, scelta, anni: anniCi, dal: giorni[0]!, titoli, grandi, nonCredibile };
}

const pc = (x: number, d = 1) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${(x * 100).toFixed(d).replace(".", ",")}%`.replace("-0,0%", "+0,0%") : "ND");
const su100 = (p: number) => (p < 0.01 ? "meno di 1" : String(Math.round(p * 100)));
const nomeDi = (r: Riga) => `${NOME_INDICE[r.indice]}, ${r.segnale}, ${r.modo}`;

export function testo(x: Prova, pulizia: Pulizia): string {
  const { anni } = x;
  const t = [
    ["Indice", "Regola", "Modo", "Netto l'anno", ...anni, "Prima dei costi", "Calo massimo", "Contro il confronto", "Indovinate", "Scambi l'anno", "Fortuna", "Verdetto"],
    ...x.righe.map((r) => [
      NOME_INDICE[r.indice],
      r.segnale,
      r.modo,
      pc(r.annuo),
      ...r.anni.map((a) => pc(a)),
      pc(r.lordo),
      pc(-r.calo),
      pc(r.vantaggio),
      r.giri ? `${Math.round(r.indovinate * 100)} su 100` : "ND",
      `${r.scambiatoAnno.toFixed(1).replace(".", ",")} volte`,
      `${su100(r.p)} su 100`,
      r.verdetto,
    ]),
  ];
  const w = t[0]!.map((_, i) => Math.max(...t.map((r) => r[i]!.length)));
  const out = [
    `Londra, regole da ${TENUTA} sedute, ${anni[0]}–${anni.at(-1)}: ${x.righe.length} prove decise prima. Costi compresi (bollo anche), dividendi no.`,
    `Si comincia il ${x.dal}, la prima seduta con abbastanza titoli con sei mesi di storia. Titoli tra cui scegliere, in media: ${INDICI.filter((i) => x.titoli[i]).map((i) => `${NOME_INDICE[i]} ${x.titoli[i].map((n, j) => `${n} nel ${anni[j]}`).join(", ")}`).join("; ")}.`,
    "",
    ...t.map((r) => r.map((y, i) => (i < 3 || i === r.length - 1 ? y.padEnd(w[i]!) : y.padStart(w[i]!))).join("  ").trimEnd()),
    "",
    ...INDICI.filter((i) => x.confronto[i]).map((i) => `Confronto, comprare tutto il ${NOME_INDICE[i]} in parti uguali: ${pc(x.confronto[i].annuo)} l'anno (${x.confronto[i].anni.map((a, j) => `${anni[j]} ${pc(a)}`).join(", ")}), calo massimo ${pc(-x.confronto[i].calo)}.`),
    "",
  ];
  const s = x.scelta;
  if (x.nonCredibile) out.push(`Risultato: NESSUN VERDETTO, i dati non sono credibili: ${x.nonCredibile}.`);
  else if (!s) out.push("Risultato: nessuna regola regge. Non ce n'è una da verificare sul 2024–2026, che resta chiuso.");
  else {
    out.push(`Risultato: la migliore che regge è «${nomeDi(s)}»: ${pc(s.annuo)} l'anno netto. L'obiettivo è +25%.`);
    out.push(
      s.verdetto === "promettente"
        ? `Contando tutte le ${x.righe.length} prove, un risultato così verrebbe per caso ${su100(s.p)} volte su 100. Merita la verifica sul 2024–2026, una volta sola.`
        : `Non è dimostrata: contando tutte le ${x.righe.length} prove, un risultato così viene per caso ${su100(s.p)} volte su 100. Per escluderla servirebbe un vantaggio di circa ${pc(s.servirebbe)} l'anno. È l'unica che ha senso verificare sul 2024–2026, una volta sola.`,
    );
  }
  out.push("");
  out.push("Come leggerla: «Contro il confronto» = punti l'anno in più o in meno di chi compra tutto l'indice (per long e short, di chi sta fermo). «Indovinate» = posizioni andate nel verso giusto fino al rinnovo. «Fortuna» = quante volte su 100 la migliore di tutte le prove farebbe almeno così bene per caso.");
  out.push(`«Promettente»: guadagna, batte il confronto in almeno 2 anni su 3 e la fortuna è al massimo 5 su 100. «Da verificare»: manca l'ultima, e su mercati finti fatti a caso succede quasi una volta su due. I dividendi mancano: chi è long ne avrebbe incassati, chi è short ne avrebbe pagati.`);
  const u = pulizia;
  out.push(`Prezzi sistemati: ${u.scala} passaggi tra penny e sterline, ${u.frazionamenti} frazionamenti (${u.dubbi} potrebbero essere movimenti veri), ${u.ignoti} salti senza spiegazione annullati, ${u.picchi} picchi di un giorno tolti, ${u.giunte} cambi di codice.`);
  out.push(`Movimenti di un giorno oltre il 50% rimasti: ${x.grandi.length}${x.grandi.length ? ` (${x.grandi.slice(0, 12).map((g) => `${g.anno} ${pc(g.r, 0)}`).join(", ")}${x.grandi.length > 12 ? "…" : ""})` : ""}.`);
  return out.join("\n");
}

// ───────────────────────────── i prezzi salvati (solo sul PC)

const mediana = (x: number[]) => {
  const y = [...x].sort((a, b) => a - b);
  return y.length % 2 ? y[(y.length - 1) / 2]! : (y[y.length / 2 - 1]! + y[y.length / 2]!) / 2;
};

/** Le barre al minuto di un codice, ridotte a primo e ultimo prezzo di ogni seduta. */
export function leggiCodice(cartella: string, codice: string, giorni: string[]): Codice {
  const n = giorni.length;
  const vuoto = () => new Float64Array(n).fill(Number.NaN);
  const x: Codice = { codice, barre: 0, primo: vuoto(), ultimo: vuoto(), minuto: vuoto() };
  const base = giorni.map(mezzanotteLondra);
  // tra le 08:00 e le 16:15 di Londra il giorno UTC è lo stesso
  const posto = new Map(base.map((b, i) => [Math.floor((b + 720) / 1440), i]));
  for (const p of pezziInCache(cartella, codice).riusciti) {
    if (p.al <= giorni[0]! || p.dal > giorni.at(-1)!) continue;
    const { t, c } = leggiPezzo(p.file).barre;
    const per = new Map<number, [number, number][]>();
    for (let j = 0; j < t.length; j++) {
      const minuto = Math.floor(t[j]! / 60);
      const i = posto.get(Math.floor(minuto / 1440));
      const v = c[j];
      if (i === undefined || giorni[i]! < p.dal || giorni[i]! >= p.al || typeof v !== "number" || !Number.isFinite(v) || v <= 0) continue;
      const m = minuto - base[i]!;
      if (m < 480 || m >= USCITA) continue;
      const lista = per.get(i);
      if (lista) lista.push([m, v]);
      else per.set(i, [[m, v]]);
    }
    for (const [i, lista] of per) {
      if (x.ultimo[i]! > 0) continue;
      lista.sort((a, b) => a[0] - b[0]);
      x.primo[i] = mediana(lista.slice(0, 5).map((y) => y[1]));
      x.ultimo[i] = mediana(lista.slice(-5).map((y) => y[1]));
      x.minuto[i] = lista.at(-1)![0];
      x.barre += lista.length;
    }
  }
  return x;
}

/** «quali»: per ogni titolo i suoi codici. La seconda volta si leggono dal file, se niente è cambiato. */
export function prezziSalvati(file: string, giorni: string[], quali: [string, string[]][], rileggi: boolean, leggi: (codice: string) => Codice): Map<string, Codice[]> {
  const chiave = createHash("sha256").update(JSON.stringify(["codici-2", giorni, quali])).digest("hex");
  const n = giorni.length;
  const lungo = 1 + 3 * n;
  const quanti = quali.reduce((s, [, x]) => s + x.length, 0);
  if (!rileggi && existsSync(file)) {
    try {
      const b = gunzipSync(readFileSync(file));
      if (b.subarray(0, 64).toString("latin1") === chiave && b.length === 64 + quanti * lungo * 8) {
        const tutti = new Float64Array(new Uint8Array(b.subarray(64)).buffer);
        let k = 0;
        return new Map(
          quali.map(([id, codici]) => [
            id,
            codici.map((codice) => {
              const a = tutti.subarray(k * lungo, ++k * lungo);
              return { codice, barre: a[0]!, primo: a.slice(1, 1 + n), ultimo: a.slice(1 + n, 1 + 2 * n), minuto: a.slice(1 + 2 * n) };
            }),
          ]),
        );
      }
    } catch {}
  }
  const per = new Map(quali.map(([id, codici]) => [id, codici.map(leggi)]));
  const byte = (x: Float64Array) => Buffer.from(x.buffer, x.byteOffset, x.byteLength);
  writeFileSync(file, gzipSync(Buffer.concat([Buffer.from(chiave, "latin1"), ...[...per.values()].flat().flatMap((x) => [byte(Float64Array.of(x.barre)), byte(x.primo), byte(x.ultimo), byte(x.minuto)])]), { level: 1 }), { mode: 0o600 });
  return per;
}

if (import.meta.main) {
  try {
    const cartella = cartellaRicerca();
    const comp: Composizione = leggiComposizione(join(cartella, "composizione"), leggiSimboli(cartella), PERIODO.al);
    const giorni = sedute(DA, PERIODO.al).filter((g) => !corta(g));
    const verificate = Object.fromEntries(INDICI.map((i) => [i, seduteVerificate(comp, i, DA, PERIODO.al).verificate])) as Record<Indice, Set<string>>;
    const ids = [...new Set(INDICI.flatMap((i) => giorni.filter((g) => verificate[i].has(g)).flatMap((g) => membriIl(comp, i, g))))].sort();
    if (!ids.length) throw new Error("Nella cartella di ricerca non ci sono titoli con la composizione verificata.");
    let letti = 0;
    const quali = ids.map((id) => [id, [...(comp.codici.get(id) ?? [])].sort()] as [string, string[]]);
    const tutti = quali.reduce((s, [, x]) => s + x.length, 0);
    const per = prezziSalvati(join(cartella, "prezzi-ore-fisse.gz"), giorni, quali, process.argv.includes("--rileggi"), (codice) => {
      if (!letti++) console.log(`Leggo i prezzi di ${ids.length} titoli, dal ${DA} al ${PERIODO.al} (qualche minuto, solo la prima volta)…`);
      if (letti % 100 === 0) console.log(`  letti ${letti} codici su ${tutti}`);
      return leggiCodice(cartella, codice, giorni);
    });
    const p = pulisci(giorni, per);
    const mercati = INDICI.map((i) => mercato(p, i, (g) => membriIl(comp, i, g), verificate[i])).filter((m) => m.ids.length);
    console.log(`\n${testo(prova(mercati), p.pulizia)}`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
