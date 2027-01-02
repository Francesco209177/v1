// «20 euro e a casa»: 10.000 €, le 100 azioni del Nasdaq, lo stop che insegue il prezzo, e appena la giornata è a +20 € netti si
// chiude tutto. Solo ricerca, sui minuti già scaricati da «tutto-nasdaq.ts» fino al 2023: nessun desk toccato, niente dal 2024.
//
//   bun ricerca/venti.ts              qualche minuto
//   bun ricerca/venti.ts operazione   lo 0,2% netto su ogni operazione, invece dei 20 € sulla giornata: vedi in fondo
//
// Com'è fatta la giornata, uguale per tutte le prove:
//   - 3 posti da un terzo del capitale; al massimo 10 operazioni; long e short; si entra all'apertura del minuto dopo il segnale;
//   - il ritracciamento, long e short: si esce quando il prezzo torna indietro di tanto dal punto migliore toccato (0,5%, 1% o 2%).
//     All'inizio il punto migliore è l'ingresso, quindi fa uscire anche chi perde. Se il minuto apre già oltre, si esce a quell'apertura;
//   - quando incassato più posizioni aperte, tolti i costi, fa +20 €, al minuto dopo si chiude tutto e per oggi è finita;
//   - il basta in perdita: a −20 € («esco e me ne vado», la versione chiesta dall'utente), a −40 €, oppure nessuno. Fine giornata:
//     tutto chiuso;
//   - ogni giorno si riparte da 10.000 €: i 20 € si portano a casa.
// Come si entra: «segue 1,5%» (la regola del desk Nasdaq: passa ±1,5% da ieri, da mezz'ora a cinque ore dopo l'apertura), «segue
// 0,75%» (uguale ma prima, chiesto dall'utente dopo il primo risultato dei 20 €), «i più mossi»
// (ogni mezz'ora, nel verso della mossa), «col mercato» (come i più mossi, ma solo long se la borsa oggi sale e solo short se
// scende: chiesto dall'utente), «contro» (i più mossi, al contrario). E «a caso»: titolo e verso tirati a sorte negli stessi momenti, per vedere quanto del risultato viene dalla regola e quanto dal modo di chiudere.
//
// Fissato prima dei numeri: 36 prove (4 ingressi × 3 ritracciamenti × 3 limiti; con lo 0,75% diventano 45), costo 0,05% andata e ritorno più 0,02% per lo
// short. Si sceglie sul 2004–2018 la più forte tra quelle sopra zero con forza almeno 2; il 2019–2023 si apre solo per lei, e
// deve essere ancora sopra zero con forza 2. Chi esce col ritracciamento esce al livello esatto: su prezzi inventati a caso, dove si
// dovrebbe fare zero, questo regala 1-2 € al giorno, quindi i risultati sono un filo generosi. L'elenco è quello delle azioni di oggi: chi è fallito non c'è, e questo aiuta i long.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { forza, media, num, perc } from "./estremi.ts";
import { type Calendario, calendario } from "./qqq-azioni.ts";
import { EXTRA } from "./tutto-nasdaq.ts";

const GIORNO = 86_400_000;
export const M = 390;
export const CAPITALE = 10_000;
export const POSTI = 3;
export const OBIETTIVO = 20;
const OPERAZIONI = 10;
/** Negli ultimi 30 minuti non si entra più. */
const ULTIMI = 30;
const SCOPERTO = 0.0002;
/** Andata e ritorno. */
export const COSTI = [0, 0.0005, 0.001];
export const BASE = 1;
export const INGRESSI = ["segue 1,5%", "segue 0,75%", "i più mossi", "col mercato", "contro", "a caso"] as const;
export const RITRACCIA = [0.005, 0.01, 0.02];
export const LIMITI = [Number.POSITIVE_INFINITY, 20, 40];
export const PROVE = INGRESSI.flatMap((ingresso, i) => RITRACCIA.flatMap((r) => LIMITI.map((limite) => ({ ingresso, i, r, limite }))));
const PRIMO = 2004;
const ULTIMO = 2023;
const VERIFICA = "2019";

/** Le barre di un'azione: [giorno × 390 + minuto]. NaN dove non ci sono scambi; «f» è l'ultimo prezzo conosciuto nella giornata. */
export interface Azione {
  o: Float32Array;
  h: Float32Array;
  l: Float32Array;
  c: Float32Array;
  f: Float32Array;
  /** l'ultimo prezzo della seduta prima, per ogni giorno; NaN se manca o se in mezzo c'è un frazionamento */
  ieri: Float32Array;
}
export const vuota = (giorni: number): Azione => {
  const x = () => new Float32Array(giorni * M).fill(Number.NaN);
  return { o: x(), h: x(), l: x(), c: x(), f: x(), ieri: new Float32Array(giorni).fill(Number.NaN) };
};
/** Riempie «f» e «ieri», e toglie le punte senza senso (un minuto che va e torna di oltre il 10%). */
export function completa(a: Azione): Azione {
  const giorni = a.ieri.length;
  let chiusa = Number.NaN;
  for (let d = 0; d < giorni; d++) {
    let [p, prima] = [Number.NaN, Number.NaN];
    for (let k = d * M; k < d * M + M; k++) {
      const [o, c] = [a.o[k]!, a.c[k]!];
      if (c === c) {
        if (a.h[k]! > 1.1 * Math.max(o, c)) a.h[k] = Math.max(o, c);
        if (a.l[k]! < 0.9 * Math.min(o, c)) a.l[k] = Math.min(o, c);
        if (prima !== prima) prima = o;
        p = c;
      }
      a.f[k] = p;
    }
    if (prima === prima && Math.abs(prima / chiusa - 1) < 0.25) a.ieri[d] = chiusa;
    if (p === p) chiusa = p;
  }
  return a;
}

export interface Segnale {
  /** il minuto che lo dà: si entra all'apertura del minuto dopo */
  m: number;
  t: number;
  verso: 1 | -1;
}
/** Numeri a sorte che escono sempre uguali: la prova si può rifare. */
function sorte(seme: number): () => number {
  let a = seme >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Quanto fa la borsa dall'apertura a quel minuto: la media delle azioni. */
export function mercato(azioni: Azione[], d: number, m: number): number {
  let [somma, n] = [0, 0];
  for (const a of azioni) {
    const x = a.f[d * M + m]! / a.o[d * M]! - 1;
    if (x === x) [somma, n] = [somma + x, n + 1];
  }
  return n ? somma / n : 0;
}
/** I passaggi oltre una soglia, sopra o sotto la chiusura di ieri: chi era già oltre alla mezz'ora non conta finché non ci ripassa. */
function passaggi(azioni: Azione[], d: number, fine: number, soglia: number): Segnale[] {
  const trovati: (Segnale & { quanto: number })[] = [];
  azioni.forEach((a, t) => {
    const ieri = a.ieri[d]!;
    if (ieri !== ieri) return;
    for (let m = 30; m <= Math.min(300, fine); m++) {
      const [ora, prima] = [a.f[d * M + m]! / ieri - 1, a.f[d * M + m - 1]! / ieri - 1];
      if (ora > soglia && prima <= soglia) trovati.push({ m, t, verso: 1, quanto: ora });
      else if (ora < -soglia && prima >= -soglia) trovati.push({ m, t, verso: -1, quanto: -ora });
    }
  });
  return trovati.sort((a, b) => a.m - b.m || b.quanto - a.quanto).map(({ m, t, verso }) => ({ m, t, verso }));
}
/** I segnali della giornata per i sei modi di entrare, già in ordine di tempo e, nello stesso minuto, di forza. */
export function segnali(azioni: Azione[], d: number, minuti: number, seme: number): Segnale[][] {
  const [mossi, col, contro, caso]: Segnale[][] = [[], [], [], []] as Segnale[][];
  const fine = minuti - ULTIMI;
  const caso_ = sorte(seme);
  for (let m = 29; m <= Math.min(299, fine); m += 30) {
    const ora = azioni.flatMap((a, t) => {
      const da = m === 29 ? a.o[d * M]! : a.f[d * M + m - 30]!;
      const x = a.f[d * M + m]! / da - 1;
      return x === x ? [{ t, x }] : [];
    });
    if (!ora.length) continue;
    const vivaci = ora.filter((y) => Math.abs(y.x) >= 0.005).sort((a, b) => Math.abs(b.x) - Math.abs(a.x));
    const verso = mercato(azioni, d, m) >= 0 ? 1 : -1;
    for (const { t } of vivaci.filter((y) => y.x * verso > 0).slice(0, POSTI)) col!.push({ m, t, verso });
    for (const { t, x } of vivaci.slice(0, POSTI)) {
      mossi!.push({ m, t, verso: x > 0 ? 1 : -1 });
      contro!.push({ m, t, verso: x > 0 ? -1 : 1 });
    }
    for (let k = 0; k < POSTI; k++) caso!.push({ m, t: ora[Math.floor(caso_() * ora.length)]!.t, verso: caso_() < 0.5 ? 1 : -1 });
  }
  return [passaggi(azioni, d, fine, 0.015), passaggi(azioni, d, fine, 0.0075), mossi!, col!, contro!, caso!];
}

export interface Giornata {
  /** in euro, tolti i costi */
  netto: number;
  operazioni: number;
}
interface Aperta {
  t: number;
  verso: 1 | -1;
  p: number;
  meglio: number;
}
/** Una giornata intera, minuto per minuto, con quello che si sa in quel momento. */
export function giornata(azioni: Azione[], d: number, minuti: number, ss: Segnale[], r: number, limite: number, costo: number): Giornata {
  const importo = CAPITALE / POSTI;
  const [base, ultimo] = [d * M, minuti - 1];
  let [incassato, operazioni, basta, s] = [0, 0, false, 0];
  let aperte: Aperta[] = [];
  const vale = (x: Aperta, prezzo: number) => importo * (x.verso * (prezzo / x.p - 1) - costo - (x.verso < 0 && costo ? SCOPERTO : 0));
  for (let m = ss.length ? ss[0]!.m + 1 : minuti; m < minuti; m++) {
    if (basta) {
      // chi in quel minuto non scambia esce al primo prezzo dopo
      aperte = aperte.filter((x) => {
        const o = azioni[x.t]!.o[base + m]!;
        if (o !== o && m < ultimo) return true;
        incassato += vale(x, o === o ? o : azioni[x.t]!.f[base + m]!);
        return false;
      });
      if (!aperte.length) return { netto: incassato, operazioni };
      continue;
    }
    while (s < ss.length && ss[s]!.m < m - 1) s++;
    for (; s < ss.length && ss[s]!.m === m - 1; s++) {
      const { t, verso } = ss[s]!;
      const p = azioni[t]!.o[base + m]!;
      if (p !== p || aperte.length >= POSTI || operazioni >= OPERAZIONI || aperte.some((x) => x.t === t)) continue;
      aperte.push({ t, verso, p, meglio: p });
      operazioni++;
    }
    if (!aperte.length) {
      if (s >= ss.length || operazioni >= OPERAZIONI) break;
      continue;
    }
    let conto = 0;
    aperte = aperte.filter((x) => {
      const a = azioni[x.t]!;
      const [o, h, l] = [a.o[base + m]!, a.h[base + m]!, a.l[base + m]!];
      if (o === o) {
        const stop = x.meglio * (1 - x.verso * r);
        if (x.verso > 0 ? l <= stop : h >= stop) {
          incassato += vale(x, x.verso > 0 ? Math.min(o, stop) : Math.max(o, stop));
          return false;
        }
        x.meglio = x.verso > 0 ? Math.max(x.meglio, h) : Math.min(x.meglio, l);
      }
      conto += vale(x, a.f[base + m]!);
      return true;
    });
    if (m === ultimo) {
      incassato += conto;
      break;
    }
    const ora = incassato + conto;
    if (ora >= OBIETTIVO || ora <= -limite) {
      if (!aperte.length) break;
      basta = true;
    }
  }
  return { netto: incassato, operazioni };
}

// ───────────────────────────── un anno per volta, in processi separati

export function leggiAnno(cartella: string, titoli: string[], cal: Calendario, dal: string, al: string): Azione[] {
  const quale = new Map(cal.map((x, i) => [Math.floor(x.da / GIORNO), i]));
  return titoli.flatMap((titolo) => {
    const dir = join(cartella, titolo);
    const file = readdirSync(dir).filter((f) => /^\d{4}-\d\d-\d\d\.csv\.gz$/.test(f) && f.slice(0, 10) < al).sort();
    const a = vuota(cal.length);
    let qualcosa = false;
    file.forEach((f, k) => {
      // ogni file arriva fino a dove comincia il prossimo
      if ((file[k + 1]?.slice(0, 10) ?? "9999") <= dal || !statSync(join(dir, f)).size) return;
      for (const x of gunzipSync(readFileSync(join(dir, f))).toString().split("\n")) {
        if (!x) continue;
        const [s, o, h, l, c] = x.split(",", 5).map(Number) as [number, number, number, number, number];
        const i = quale.get(Math.floor((s * 1000) / GIORNO));
        if (i === undefined) continue;
        const m = Math.round((s * 1000 - cal[i]!.da) / 60_000);
        if (m < 0 || m >= cal[i]!.minuti || !(o > 0 && h > 0 && l > 0 && c > 0)) continue;
        const n = i * M + m;
        [a.o[n], a.h[n], a.l[n], a.c[n]] = [o, h, l, c];
        qualcosa = true;
      }
    });
    return qualcosa ? [completa(a)] : [];
  });
}

export interface Anno {
  giorni: string[];
  /** per ogni giorno, le prove; per ogni prova, i tre costi */
  netti: Float32Array;
  operazioni: number[];
  /** quanto ha fatto la borsa quel giorno, dall'apertura alla chiusura */
  borsa: number[];
}
export const posto = (giorno: number, prova: number, costo: number) => (giorno * PROVE.length + prova) * COSTI.length + costo;
/** Le azioni di un anno, e i giorni dell'anno in cui c'è almeno un prezzo. */
export function carica(cartella: string, titoli: string[], quale: number): { cal: Calendario; azioni: Azione[]; miei: number[] } {
  const [dal, al] = [`${quale - 1}-12-20`, `${quale + 1}-01-01`];
  const cal = calendario(dal, al);
  const azioni = leggiAnno(cartella, titoli, cal, dal, al);
  const miei = cal.flatMap((x, d) => (x.giorno.startsWith(String(quale)) && azioni.some((a) => a.f[d * M + 29] === a.f[d * M + 29]) ? [d] : []));
  return { cal, azioni, miei };
}
export function anno(cartella: string, titoli: string[], quale: number): Anno {
  const { cal, azioni, miei } = carica(cartella, titoli, quale);
  const e: Anno = { giorni: miei.map((d) => cal[d]!.giorno), netti: new Float32Array(miei.length * PROVE.length * COSTI.length), operazioni: PROVE.map(() => 0), borsa: miei.map((d) => mercato(azioni, d, cal[d]!.minuti - 1)) };
  miei.forEach((d, g) => {
    const ss = segnali(azioni, d, cal[d]!.minuti, quale * 1000 + g);
    PROVE.forEach((p, n) =>
      COSTI.forEach((costo, k) => {
        const x = giornata(azioni, d, cal[d]!.minuti, ss[p.i]!, p.r, p.limite, costo);
        e.netti[posto(g, n, k)] = x.netto;
        if (k === BASE) e.operazioni[n]! += x.operazioni;
      }),
    );
  });
  return e;
}

// ───────────────────────────── lo 0,2% su ogni operazione

// Stessi ingressi e stesse azioni, ma si guarda ogni operazione da sola: si chiude appena fa +0,2% netto, oppure allo stop, oppure la
// sera. Lo stop, mai più stretto dello 0,5% (chiesto dall'utente), può stare fermo sotto l'ingresso (0,5%, 1%, 2%), inseguire il punto
// migliore (0,5%, 1%), o non esserci. Tutti i segnali, senza il limite dei posti: così le operazioni sono tante e la media dice la
// verità. Fissato prima dei numeri: 30 prove (5 ingressi × 6 uscite), stesso costo, stessa scelta (2004–2018, sopra zero con forza
// almeno 2) e stessa verifica. Se nello stesso minuto si toccano traguardo e stop, vale lo stop.
export const TRAGUARDO = 0.002;
export interface Stop {
  r: number;
  insegue: boolean;
  /** il guadagno netto a cui si chiude; se non c'è, lo 0,2% */
  traguardo?: number;
  /** dopo tanti minuti si esce comunque */
  tempo?: number;
}
export const STOP: Stop[] = [
  { r: 0.005, insegue: false },
  { r: 0.01, insegue: false },
  { r: 0.02, insegue: false },
  { r: 0.005, insegue: true },
  { r: 0.01, insegue: true },
  { r: Number.POSITIVE_INFINITY, insegue: false },
];
export const PROVE_OP = INGRESSI.flatMap((ingresso, i) => STOP.map((stop) => ({ ingresso, i, stop })));
export type Fine = "traguardo" | "stop" | "sera";
/** Un'operazione dall'apertura del minuto dopo il segnale. Il netto è in parti del capitale impiegato; null se lì non si scambia. */
export function operazione(a: Azione, d: number, minuti: number, s: Segnale, { r, insegue, traguardo = TRAGUARDO, tempo = Number.POSITIVE_INFINITY }: Stop, costo: number): { netto: number; fine: Fine } | null {
  const [base, v] = [d * M, s.verso];
  const p = a.o[base + s.m + 1]!;
  if (p !== p) return null;
  const spese = costo + (v < 0 && costo ? SCOPERTO : 0);
  const vince = p * (1 + v * (traguardo + spese));
  let meglio = p;
  for (let k = base + s.m + 1; k < base + minuti; k++) {
    const o = a.o[k]!;
    if (o !== o) continue;
    if (k - base - s.m - 1 >= tempo) return { netto: v * (o / p - 1) - spese, fine: "sera" };
    const [h, l] = [a.h[k]!, a.l[k]!];
    const stop = Number.isFinite(r) ? meglio * (1 - v * r) : v > 0 ? 0 : Number.POSITIVE_INFINITY;
    if (v > 0 ? l <= stop : h >= stop) return { netto: v * ((v > 0 ? Math.min(o, stop) : Math.max(o, stop)) / p - 1) - spese, fine: "stop" };
    if (v > 0 ? h >= vince : l <= vince) return { netto: traguardo, fine: "traguardo" };
    if (insegue) meglio = v > 0 ? Math.max(meglio, h) : Math.min(meglio, l);
  }
  return { netto: v * (a.f[base + minuti - 1]! / p - 1) - spese, fine: "sera" };
}
export interface AnnoOp {
  giorni: string[];
  /** per ogni giorno, prova e costo: la somma dei netti; e quante operazioni (uguali per tutti i costi) */
  somme: Float64Array;
  quante: Uint16Array;
  /** al costo di base, per ogni prova: [traguardo, stop, sera], prima e dopo il 2019 insieme */
  fini: number[][];
}
export const postoOp = (giorno: number, prova: number, costo: number) => (giorno * PROVE_OP.length + prova) * COSTI.length + costo;
export function annoOp(cartella: string, titoli: string[], quale: number): AnnoOp {
  const { cal, azioni, miei } = carica(cartella, titoli, quale);
  const e: AnnoOp = { giorni: miei.map((d) => cal[d]!.giorno), somme: new Float64Array(miei.length * PROVE_OP.length * COSTI.length), quante: new Uint16Array(miei.length * PROVE_OP.length), fini: PROVE_OP.map(() => [0, 0, 0]) };
  const quali: Fine[] = ["traguardo", "stop", "sera"];
  miei.forEach((d, g) => {
    const ss = segnali(azioni, d, cal[d]!.minuti, quale * 1000 + g);
    PROVE_OP.forEach((p, n) => {
      for (const s of ss[p.i]!)
        COSTI.forEach((costo, k) => {
          const x = operazione(azioni[s.t]!, d, cal[d]!.minuti, s, p.stop, costo);
          if (!x) return;
          e.somme[postoOp(g, n, k)]! += x.netto;
          if (k !== BASE) return;
          e.quante[g * PROVE_OP.length + n]!++;
          e.fini[n]![quali.indexOf(x.fine)]!++;
        });
    });
  });
  return e;
}

export function studioOp(anni: AnnoOp[]): { testo: string; scelta: number | null; regge: boolean } {
  const [prima, dopo] = [anni.filter((a) => a.giorni[0]! < VERIFICA), anni.filter((a) => a.giorni[0]! >= VERIFICA)];
  const conto = (aa: AnnoOp[], n: number) => {
    // la forza si misura sulle giornate: le operazioni dello stesso giorno si muovono insieme
    const giornate: number[] = [];
    let [q, somma, senza] = [0, 0, 0];
    const fini = [0, 0, 0];
    for (const a of aa) {
      a.fini[n]!.forEach((x, k) => (fini[k]! += x));
      a.giorni.forEach((_, g) => {
        const k = a.quante[g * PROVE_OP.length + n]!;
        if (!k) return;
        q += k;
        somma += a.somme[postoOp(g, n, BASE)]!;
        senza += a.somme[postoOp(g, n, 0)]!;
        giornate.push(a.somme[postoOp(g, n, BASE)]! / k);
      });
    }
    const vinte = fini[0]! / Math.max(1, q);
    const media_ = somma / Math.max(1, q);
    return { q, fini, vinte, media: media_, senza: senza / Math.max(1, q), altre: (somma - fini[0]! * TRAGUARDO) / Math.max(1, q - fini[0]!), forza: forza(giornate) };
  };
  const nome = (n: number) => `${PROVE_OP[n]!.ingresso}, ${Number.isFinite(PROVE_OP[n]!.stop.r) ? `stop ${num(PROVE_OP[n]!.stop.r * 100)}% ${PROVE_OP[n]!.stop.insegue ? "che insegue" : "fermo"}` : "senza stop, fino a sera"}`;
  const testa = `   ${"".padEnd(38)}${"entrate".padStart(10)}${"a +0,2%".padStart(9)}${"le altre".padStart(10)}${"in media".padStart(10)}${"forza".padStart(8)}${"senza costi".padStart(13)}`;
  const riga = (aa: AnnoOp[], n: number) => {
    const c = conto(aa, n);
    return `   ${nome(n).padEnd(38)}${c.q.toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions).padStart(10)}${`${Math.round(c.vinte * 100)}%`.padStart(9)}${perc(c.altre, 2).padStart(10)}${perc(c.media).padStart(10)}${num(c.forza).padStart(8)}${perc(c.senza).padStart(13)}`;
  };
  const vere = PROVE_OP.flatMap((p, n) => (p.ingresso === "a caso" ? [] : [n]));
  const out = [`1) LA SCELTA — ogni operazione da sola, dal 2004 al 2018, +0,2% netto e si chiude; costo 0,05% andata e ritorno`, testa, ...vere.map((n) => riga(prima, n)), "", "   Titolo e verso tirati a sorte:", ...PROVE_OP.flatMap((p, n) => (p.ingresso === "a caso" ? [riga(prima, n)] : [])), ""];
  const conti = vere.map((n) => ({ n, ...conto(prima, n) }));
  const spiega = (c: ReturnType<typeof conto>) => {
    const pari = -c.altre / (TRAGUARDO - c.altre);
    return `${c.q.toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions)} entrate e altrettante uscite: ${c.fini[0]} al traguardo, ${c.fini[1]} allo stop, ${c.fini[2]} la sera. Prende lo 0,2% ${num(c.vinte * 100)} volte su 100; con le altre che perdono in media ${perc(c.altre, 2)}, per pareggiare ne servono ${num(pari * 100)}. In media ${perc(c.media)} a operazione.`;
  };
  const migliore = conti.reduce((a, b) => (b.media > a.media ? b : a));
  const buone = conti.filter((c) => c.media > 0 && c.forza >= 2).sort((a, b) => b.forza - a.forza);
  if (!buone.length) return { scelta: null, regge: false, testo: [...out, `La migliore: «${nome(migliore.n)}». ${spiega(migliore)}`, "", "Nessuna prova, tolti i costi, è sopra zero con forza almeno 2: il 2019–2023 non si apre.", "VERDETTO: lo 0,2% a operazione così non regge."].join("\n") };
  const s = buone[0]!;
  const y = conto(dopo, s.n);
  const regge = y.media > 0 && y.forza >= 2;
  return { scelta: s.n, regge, testo: [...out, `Scelta: «${nome(s.n)}». ${spiega(s)}`, "", "2) LA VERIFICA — dal 2019 al 2023, mai guardata per questa regola", testa, riga(dopo, s.n), `   ${spiega(y)}`, "", regge ? "VERDETTO: regge. Prima dei soldi veri va seguita in simulazione." : "VERDETTO: non regge. Andava bene negli anni della scelta, non in quelli della verifica."].join("\n") };
}

// ───────────────────────────── i conti

const euro = (x: number, cifre = 2) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(cifre).replace(".", ",")} €`;
const nomeProva = (p: (typeof PROVE)[number]) => `${p.ingresso}, ritraccia ${num(p.r * 100)}%, ${Number.isFinite(p.limite) ? `basta a −${p.limite} €` : "senza limite"}`;
/** Una giornata «a +20» è una chiusa in guadagno di almeno 15 €: tra quando si arriva a 20 e quando si esce passa un minuto. */
const PRESO = 15;

export function studio(anni: Anno[]): { testo: string; scelta: number | null; regge: boolean } {
  const giorni = anni.flatMap((a) => a.giorni);
  const serie = (n: number, k: number, si: (g: string) => boolean) => anni.flatMap((a) => a.giorni.flatMap((g, i) => (si(g) ? [a.netti[posto(i, n, k)]!] : [])));
  const [prima, dopo] = [(g: string) => g < VERIFICA, (g: string) => g >= VERIFICA];
  const testa = `   ${"".padEnd(48)}${"a +20".padStart(7)}${"in rosso".padStart(10)}${"giorno rosso".padStart(14)}${"in media".padStart(11)}${"forza".padStart(7)}${"senza costi".padStart(13)}`;
  const riga = (n: number, si: (g: string) => boolean) => {
    const [x, y] = [serie(n, BASE, si), serie(n, 0, si)];
    const perse = x.filter((v) => v < 0);
    return `   ${nomeProva(PROVE[n]!).padEnd(48)}${`${Math.round((x.filter((v) => v >= PRESO).length / x.length) * 100)}%`.padStart(7)}${`${Math.round((perse.length / x.length) * 100)}%`.padStart(10)}${euro(media(perse), 0).padStart(14)}${euro(media(x)).padStart(11)}${num(forza(x)).padStart(7)}${euro(media(y)).padStart(13)}`;
  };
  const vere = PROVE.flatMap((p, n) => (p.ingresso === "a caso" ? [] : [n]));
  const out = [`1) LA SCELTA — ${giorni.filter(prima).length} giornate dal 2004 al 2018, costo 0,05% andata e ritorno`, testa, ...vere.map((n) => riga(n, prima)), "", "   Titolo e verso tirati a sorte, chiudendo allo stesso modo:", ...PROVE.flatMap((p, n) => (p.ingresso === "a caso" ? [riga(n, prima)] : [])), ""];
  const conti = vere.map((n) => ({ n, x: serie(n, BASE, prima) })).map(({ n, x }) => ({ n, media: media(x), forza: forza(x), x }));
  const migliore = conti.reduce((a, b) => (b.media > a.media ? b : a));
  const spiega = (x: number[]) => {
    const [bene, male] = [x.filter((v) => v >= PRESO), x.filter((v) => v < 0)];
    return `su 100 giornate ${Math.round((bene.length / x.length) * 100)} arrivano ai 20 € e ${Math.round((male.length / x.length) * 100)} finiscono in rosso, in media di ${euro(media(male), 0)}. Tutto insieme: ${euro(media(x))} al giorno, ${euro(media(x) * 220, 0)} in 220 sedute (${perc((media(x) * 220) / CAPITALE, 1)}). La giornata peggiore: ${euro(x.reduce((a, b) => Math.min(a, b), 0), 0)}.`;
  };
  // la versione chiesta: +20 o −20 e a casa
  const tue = conti.filter((c) => PROVE[c.n]!.limite === 20);
  const tua = tue.reduce((a, b) => (b.media > a.media ? b : a));
  out.push(`LA TUA VERSIONE (a +20 € o a −20 € si va a casa), la migliore delle ${tue.length}: «${nomeProva(PROVE[tua.n]!)}»: ${spiega(tua.x)}`);
  const borsa = anni.flatMap((a) => a.giorni.flatMap((g, i) => (prima(g) ? [a.borsa[i]!] : [])));
  for (const [quando, si] of [["sale", (b: number) => b >= 0], ["scende", (b: number) => b < 0]] as const) {
    const x = tua.x.filter((_, i) => si(borsa[i]!));
    if (x.length) out.push(`   quando la borsa ${quando} (${x.length} giornate): ${Math.round((x.filter((v) => v >= PRESO).length / x.length) * 100)} su 100 arrivano ai 20 €, in media ${euro(media(x))} al giorno`);
  }
  out.push("");
  const buone = conti.filter((c) => c.media > 0 && c.forza >= 2).sort((a, b) => b.forza - a.forza);
  if (!buone.length) return { scelta: null, regge: false, testo: [...out, `La meno peggio: «${nomeProva(PROVE[migliore.n]!)}»: ${spiega(migliore.x)}`, "", "Nessuna prova, tolti i costi, è sopra zero con forza almeno 2: il 2019–2023 non si apre.", "VERDETTO: i 20 € al giorno così non escono."].join("\n") };
  const s = buone[0]!;
  const y = serie(s.n, BASE, dopo);
  const regge = media(y) > 0 && forza(y) >= 2;
  return {
    scelta: s.n,
    regge,
    testo: [...out, `Scelta: «${nomeProva(PROVE[s.n]!)}»: ${spiega(s.x)}`, "", `2) LA VERIFICA — ${y.length} giornate dal 2019 al 2023, mai guardate per questa regola`, testa, riga(s.n, dopo), `   ${spiega(y)}`, "", regge ? `VERDETTO: regge. In media ${euro(media(y))} al giorno: ${media(y) >= OBIETTIVO ? "i 20 € ci sono" : "sopra zero, ma non sono 20 €"}. Prima dei soldi veri va seguita in simulazione.` : "VERDETTO: non regge. Andava bene negli anni della scelta, non in quelli della verifica."].join("\n"),
  };
}

/** Le azioni coi minuti sul PC (senza i fondi). */
export function azioniSulPc(): { cartella: string; titoli: string[] } {
  const cartella = join(process.env.DESK_RICERCA_NASDAQ ?? join(homedir(), ".desk-ricerca-nasdaq"), "minuti");
  const titoli = existsSync(cartella) ? readdirSync(cartella).filter((t) => !t.startsWith(".") && !EXTRA.includes(t)).sort() : [];
  if (!titoli.length) throw new Error("Qui non ci sono i minuti delle azioni: prima «bun ricerca/tutto-nasdaq.ts».");
  return { cartella, titoli };
}
interface Lavoro {
  cartella: string;
  titoli: string[];
  anni: number[];
  modo: string;
}
/** Dal 2004 al 2023 (o gli anni chiesti), un anno per volta, in al massimo 4 processi: ognuno tiene in memoria un anno di tutte le azioni. */
export async function perAnni<T extends { giorni: string[] }>(url: string, modo = "", [primo, ultimo]: [number, number] = [PRIMO, ULTIMO]): Promise<T[]> {
  const { cartella, titoli } = azioniSulPc();
  const anni = Array.from({ length: ultimo - primo + 1 }, (_, i) => primo + i);
  const quanti = Math.max(1, Math.min(4, navigator.hardwareConcurrency - 1));
  console.log(`${titoli.length} azioni, dal ${primo} al ${ultimo}. Leggo i minuti: ci vuole qualche minuto…`);
  const fatti = new Map<number, T>();
  await Promise.all(
    Array.from(
      { length: quanti },
      (_, k) =>
        new Promise<void>((ok, no) => {
          const w = new Worker(url, { env: { ...process.env } as Record<string, string> });
          w.onmessage = (e: MessageEvent) => {
            if (e.data.fine) {
              ok();
              return w.terminate();
            }
            fatti.set(e.data.quale, e.data.anno);
            if (fatti.size % 5 === 0) console.log(`  ${fatti.size} anni su ${anni.length}`);
          };
          w.onerror = (e) => no(new Error(e.message));
          w.postMessage({ cartella, titoli, anni: anni.filter((_, n) => n % quanti === k), modo } satisfies Lavoro);
        }),
    ),
  );
  return [...fatti].sort(([a], [b]) => a - b).map(([, a]) => a).filter((a) => a.giorni.length);
}
/** Dalla parte del processo: fa gli anni che gli toccano. Solo se il programma lanciato è «chi»: gli altri studi importano questo file. */
export function rispondi(chi: string, fai: (l: Lavoro, anno: number) => unknown): void {
  if (Bun.isMainThread || Bun.main !== chi) return;
  self.onmessage = (e: MessageEvent) => {
    const l = e.data as Lavoro;
    for (const a of l.anni) postMessage({ quale: a, anno: fai(l, a) });
    postMessage({ fine: true });
  };
}
export async function avvia(fai: () => Promise<string>): Promise<never> {
  try {
    console.log(await fai());
    process.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}

const QUI = import.meta.url;
if (import.meta.main)
  await avvia(async () => {
    console.log("20 EURO E A CASA");
    if (process.argv[2] === "operazione") return `\nSIMULAZIONE sul passato, nessun desk toccato\n\n${studioOp(await perAnni<AnnoOp>(QUI, "operazione")).testo}`;
    return `\nSIMULAZIONE sul passato, 10.000 € ogni mattina, nessun desk toccato\n\n${studio(await perAnni<Anno>(QUI)).testo}\nI conti sono un filo generosi: si esce al livello esatto del ritracciamento (vale 1-2 € al giorno) e chi è fallito non è nell'elenco.`;
  });
rispondi(import.meta.path, (l, a) => (l.modo === "operazione" ? annoOp : anno)(l.cartella, l.titoli, a));
