// «Alle dieci»: la specifica del desk Nasdaq simulato, rifatta in backtest sulle barre al minuto già salvate sul PC.
// NON fa parte del desk e non lo cambia: non tocca le regole, il portafoglio o Telegram, non chiede prezzi a nessuno.
// Legge le barre di dati/barre-nasdaq e scrive un testo con sole percentuali, simboli e capitale: nessun prezzo.
//
//   bun ricerca/alle-dieci.ts                         (tutti i titoli salvati dal desk del Nasdaq)
//   bun ricerca/alle-dieci.ts --capitale 10000        (il capitale di partenza dei conti di prova; 10.000 se non lo dici)
//   bun ricerca/alle-dieci.ts --cartella CARTELLA     (barre nello stesso formato del desk, in un'altra cartella)
//
// La specifica, fissata qui prima di guardare i numeri (ore di New York, solo dati che c'erano all'istante della scelta):
//
// Prima dell'apertura
//   - con le ultime 5 sedute complete si rifanno due portafogli virtuali, tutto long e tutto short: per questo confronto
//     basta una salita strettamente positiva tra le 9:56 e le 9:59, e l'uscita è sempre a tempo, alle 12:00; costi e
//     pesi come nella simulazione;
//   - si compongono i 5 rendimenti netti di ognuno: se il migliore è positivo, la direzione della seduta è LONG o SHORT
//     per tutta la seduta; se sono pari, se nessuno è positivo o se la storia non basta: FERMO;
//   - il capitale d'inizio seduta si segna: ogni posizione è il 20% di quel capitale, al massimo 5, senza riallocare.
// Alle 10:00
//   - per ogni titolo si confrontano le chiusure delle barre 9:56 e 9:59: le quattro barre 9:56–9:59 devono esserci,
//     valide e non sospette;
//   - si ordinano le salite e si prendono le prime 5 con salita almeno +0,40%; a parità, in ordine alfabetico;
//   - LONG compra, SHORT vende allo scoperto (simulato); si entra all'apertura della barra delle 10:00, se no di quella
//     delle 10:01, se no il titolo si salta: niente sostituti, niente altre posizioni in quella seduta.
// L'uscita e i costi
//   - a ogni minuto chiuso: il risultato netto del portafoglio sul capitale d'inizio seduta, con i costi di liquidazione
//     (0,10% per lato); se a un titolo manca il minuto si usa la sua ultima barra valida, e si segna il dato vecchio;
//   - Profilo A: la protezione si accende a +0,20% e segue il massimo; se il risultato torna indietro di almeno 0,10 punti
//     dal massimo, si chiude tutto alla prossima apertura valida di ogni titolo, e non si apre più niente;
//   - se no, dalle 12:00 si chiude ogni titolo alla prima apertura valida; mai oltre la fine della seduta. Un titolo che
//     non trova un'apertura valida prima della fine è un problema d'esecuzione: si segna a parte, e il suo valore è una
//     stima (l'ultima chiusura valida), mai presentata come un'esecuzione.
// I confronti
//   - Profilo A contro un controllo identico che esce solo a tempo (12:00);
//   - Profilo B: accensione 0,30% e ritorno 0,05 punti, tutti e due per 1,10 se la seduta prima (dello stesso profilo,
//     netta) è stata positiva, per 0,90 se negativa, per 1 se no; fissati prima dell'apertura.
// La verifica
//   - i profili sono fissati prima di guardare le sedute; i giorni senza operazioni (FERMO) contano, a zero;
//   - si confrontano il rendimento composto per seduta, il drawdown massimo, le operazioni e i giorni d'uscita anticipata;
//   - riferimento: +0,10148% composto a seduta fa +25% in 220 sedute.
// Solo simulazione: nessun broker, nessun ordine vero.
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ambienteNasdaq } from "../src/nasdaq.ts";
import { giornoLocale, minutiLocali } from "../src/orologio.ts";
import { casaDesk, dirBarre } from "../src/percorsi.ts";
import { FonteSalvata, segnaSospette } from "../src/prezzi.ts";
import type { Barra } from "../src/tipi.ts";

const MINUTO = 60_000;
const EPS = 1e-12;
export const FUSO = "America/New_York";
export const APERTURA = 9 * 60 + 30;
/** la seduta regolare finisce alle 16:00: l'ultima barra è quella delle 15:59 */
export const FINE_SEDUTA = 16 * 60;
export const COSTO_LATO = 0.001;
export const PESO = 0.2;
export const POSTI = 5;
export const SOGLIA_SALITA = 0.004;
export const SEDUTE_STORIA = 5;
/** le barre che si guardano per la salita: 9:56 (la chiusura di partenza) … 9:59 (la chiusura d'arrivo) */
const DA = 9 * 60 + 56;
const A = 9 * 60 + 59;
const ENTRATA = 10 * 60;
const ENTRATA_RISERVA = 10 * 60 + 1;
export const USCITA_A_TEMPO = 12 * 60;
export const PROFILO_A: Protezione = { attiva: 0.002, ritorno: 0.001 };
export const PROFILO_B_BASE: Protezione = { attiva: 0.003, ritorno: 0.0005 };
/** il riferimento: +25% in 220 sedute, composto */
export const RIFERIMENTO = Math.pow(1.25, 1 / 220) - 1;
/**
 * Una seduta è completa se almeno metà dei titoli ha barre dalle 9:35 (o prima) alle 15:40 (o dopo): come nello studio
 * «+1% al giorno». I giorni salvati dal desk acceso finiscono poco prima delle 15:45, l'ora in cui il desk chiude.
 */
const INIZIO_COMPLETO = 9 * 60 + 35;
const FINE_COMPLETA = 15 * 60 + 40;

/** Un giorno lasciato fuori, e perché: quanti titoli, quanti completi, e da che ora a che ora vanno di solito le barre. */
export interface GiornoIncompleto {
  giorno: string;
  titoli: number;
  completi: number;
  dalle: number;
  alle: number;
}

export interface BarraValida {
  o: number;
  h: number;
  l: number;
  c: number;
}

/** Una seduta: per ogni titolo le sue barre valide e non sospette, per minuto di New York (9:30 = 570). */
export interface Giornata {
  giorno: string;
  titoli: Map<string, Map<number, BarraValida>>;
}

/**
 * Le sedute complete nelle barre salvate, dalla più vecchia. Le barre sospette (oltre il 3% dalla mediana dei dieci
 * minuti prima, come nel desk) e quelle con un prezzo non positivo restano fuori; le mezze giornate e i giorni con pochi
 * titoli completi pure, e si elencano a parte.
 */
export function giornateDa(barre: Map<string, Barra[]>): { giornate: Giornata[]; incomplete: GiornoIncompleto[] } {
  const perGiorno = new Map<string, Map<string, Map<number, BarraValida>>>();
  for (const [titolo, tutte] of barre) {
    const b = [...tutte].sort((x, y) => x.t - y.t);
    const giorni = b.map((x) => giornoLocale(x.t, FUSO));
    const sospette = segnaSospette(b, giorni);
    for (let i = 0; i < b.length; ) {
      let j = i;
      while (j < b.length && giorni[j] === giorni[i]) j++;
      // dentro una giornata l'ora legale non cambia (cambia alle 2 di notte): basta un'ora locale per tutte
      const t0 = b[i]!.t;
      const m0 = minutiLocali(t0, FUSO);
      const minuti = new Map<number, BarraValida>();
      for (let k = i; k < j; k++) {
        const x = b[k]!;
        if (sospette[k] || !(x.o > 0 && x.h > 0 && x.l > 0 && x.c > 0)) continue;
        const m = m0 + Math.round((x.t - t0) / MINUTO);
        if (m < APERTURA || m >= FINE_SEDUTA) continue;
        minuti.set(m, { o: x.o, h: x.h, l: x.l, c: x.c });
      }
      if (minuti.size) {
        let g = perGiorno.get(giorni[i]!);
        if (!g) perGiorno.set(giorni[i]!, (g = new Map()));
        g.set(titolo, minuti);
      }
      i = j;
    }
  }
  const giornate: Giornata[] = [];
  const incomplete: GiornoIncompleto[] = [];
  const mediana = (x: number[]) => [...x].sort((a, b) => a - b)[Math.floor(x.length / 2)]!;
  for (const giorno of [...perGiorno.keys()].sort()) {
    const titoli = perGiorno.get(giorno)!;
    let complete = 0;
    const primi: number[] = [];
    const ultimi: number[] = [];
    for (const m of titoli.values()) {
      const chiavi = [...m.keys()];
      const primo = Math.min(...chiavi);
      const ultimo = Math.max(...chiavi);
      primi.push(primo);
      ultimi.push(ultimo);
      if (primo <= INIZIO_COMPLETO && ultimo >= FINE_COMPLETA) complete++;
    }
    if (complete > 0 && complete >= titoli.size / 2) giornate.push({ giorno, titoli });
    else incomplete.push({ giorno, titoli: titoli.size, completi: complete, dalle: mediana(primi), alle: mediana(ultimi) + 1 });
  }
  return { giornate, incomplete };
}

export interface Scelto {
  titolo: string;
  salita: number;
}

/**
 * I titoli scelti alle 10:00: la salita dalla chiusura della barra 9:56 a quella della 9:59, con le quattro barre
 * 9:56–9:59 valide. «positiva»: basta una salita sopra zero (i portafogli virtuali); se no, almeno la soglia. Le prime 5,
 * a parità in ordine alfabetico.
 */
export function classifica(g: Giornata, soglia: number | "positiva"): Scelto[] {
  const fuori: Scelto[] = [];
  for (const [titolo, m] of g.titoli) {
    let tutte = true;
    for (let k = DA; k <= A; k++) if (!m.has(k)) tutte = false;
    if (!tutte) continue;
    const salita = m.get(A)!.c / m.get(DA)!.c - 1;
    if (soglia === "positiva" ? salita > EPS : salita >= soglia - EPS) fuori.push({ titolo, salita });
  }
  fuori.sort((x, y) => (Math.abs(x.salita - y.salita) > EPS ? y.salita - x.salita : x.titolo < y.titolo ? -1 : x.titolo > y.titolo ? 1 : 0));
  return fuori.slice(0, POSTI);
}

export interface Protezione {
  /** il risultato del portafoglio, sul capitale, da cui la protezione si accende (0,002 = +0,20%) */
  attiva: number;
  /** quanto può tornare indietro dal massimo, in punti del capitale (0,001 = 0,10 punti) */
  ritorno: number;
}

export interface EsitoSeduta {
  /** il risultato netto sul capitale d'inizio seduta (0,0012 = +0,12%), costi compresi */
  netto: number;
  /** il massimo e il minimo del risultato, minuto per minuto, e il calo più grande da un massimo (in punti) */
  massimo: number;
  minimo: number;
  drawdown: number;
  motivo: "tempo" | "protezione" | "nessuna";
  /** il minuto chiuso in cui è scattata la protezione */
  scattata: number | null;
  entrati: string[];
  /** senza barra valida alle 10:00 né alle 10:01 */
  saltati: string[];
  /** quante volte un titolo dentro non aveva la barra del minuto (si è usata la sua ultima) */
  vecchi: number;
  /** i titoli senza un'apertura valida per uscire prima della fine della seduta: il loro valore è una stima */
  stimati: string[];
}

/** Il valore netto di una posizione, sul capitale: il 20%, con i costi d'entrata e d'uscita (0,10% per lato). */
function valore(verso: 1 | -1, entrata: number, prezzo: number): number {
  const r = prezzo / entrata;
  return PESO * (verso * (r - 1)) - COSTO_LATO * PESO - COSTO_LATO * PESO * r;
}

/**
 * Una seduta giocata: si entra alle 10:00 (o alle 10:01) sui titoli scelti, nel verso dato, e si esce alle 12:00 o
 * prima con la protezione. Con protezione null si esce solo a tempo (il controllo, e i portafogli virtuali).
 */
export function giocaSeduta(g: Giornata, scelti: string[], verso: 1 | -1, protezione: Protezione | null): EsitoSeduta {
  type Pos = { titolo: string; dal: number; entrata: number; ultimo: number; uscita: number | null; barre: Map<number, BarraValida> };
  const esito: EsitoSeduta = { netto: 0, massimo: 0, minimo: 0, drawdown: 0, motivo: "nessuna", scattata: null, entrati: [], saltati: [], vecchi: 0, stimati: [] };
  const attese: Pos[] = [];
  for (const titolo of scelti) {
    const barre = g.titoli.get(titolo);
    const dal = barre?.has(ENTRATA) ? ENTRATA : barre?.has(ENTRATA_RISERVA) ? ENTRATA_RISERVA : null;
    if (!barre || dal === null) esito.saltati.push(titolo);
    else attese.push({ titolo, dal, entrata: barre.get(dal)!.o, ultimo: barre.get(dal)!.o, uscita: null, barre });
  }
  if (!attese.length) return esito;
  const dentro: Pos[] = [];
  let obiettivo = USCITA_A_TEMPO;
  let accesa = false;
  let alto = Number.NEGATIVE_INFINITY;
  let picco = Number.NEGATIVE_INFINITY;
  let primo = true;
  let r = 0;
  for (let m = ENTRATA; m < FINE_SEDUTA; m++) {
    // 1. le entrate di questo minuto, alla sua apertura (la protezione non può scattare prima delle 10:01: serve un
    //    minuto per accendersi e uno per tornare indietro, quindi le entrate sono tutte fatte prima)
    for (const p of attese.filter((x) => x.dal === m)) {
      dentro.push(p);
      esito.entrati.push(p.titolo);
    }
    // 2. le uscite, all'apertura valida del minuto
    if (m >= obiettivo) {
      for (const p of dentro) {
        const b = p.barre.get(m);
        if (p.uscita === null && p.dal < m && b) p.uscita = b.o;
      }
    }
    // 3. il minuto chiuso: l'ultima barra valida di ogni titolo dentro, e il risultato del portafoglio
    r = 0;
    for (const p of dentro) {
      if (p.uscita !== null) {
        r += valore(verso, p.entrata, p.uscita);
        continue;
      }
      const b = p.barre.get(m);
      if (b) p.ultimo = b.c;
      else esito.vecchi++;
      r += valore(verso, p.entrata, p.ultimo);
    }
    if (dentro.length) {
      if (primo) {
        esito.massimo = esito.minimo = r;
        primo = false;
      }
      esito.massimo = Math.max(esito.massimo, r);
      esito.minimo = Math.min(esito.minimo, r);
      picco = Math.max(picco, r);
      esito.drawdown = Math.max(esito.drawdown, picco - r);
    }
    // 4. la protezione, solo prima dell'uscita a tempo
    if (protezione && esito.scattata === null && m < obiettivo && dentro.length) {
      if (r >= protezione.attiva - EPS) accesa = true;
      if (accesa) {
        alto = Math.max(alto, r);
        if (alto - r >= protezione.ritorno - EPS) {
          esito.scattata = m;
          obiettivo = m + 1;
        }
      }
    }
    const tutteFatte = attese.every((p) => p.dal <= m);
    if (tutteFatte && dentro.every((p) => p.uscita !== null)) break;
  }
  for (const p of dentro) if (p.uscita === null) esito.stimati.push(p.titolo);
  esito.netto = r;
  esito.motivo = esito.entrati.length ? (esito.scattata !== null ? "protezione" : "tempo") : "nessuna";
  return esito;
}

export type Direzione = "LONG" | "SHORT" | "FERMO";
export type NomeProfilo = "A" | "B" | "C";
export const PROFILI: NomeProfilo[] = ["A", "B", "C"];
export const NOME_PROFILO: Record<NomeProfilo, string> = { A: "Profilo A", B: "Profilo B", C: "Controllo (solo tempo)" };

export interface SedutaProfilo {
  /** il capitale d'inizio seduta di quel conto */
  capitale: number;
  protezione: Protezione | null;
  esito: EsitoSeduta | null;
  netto: number;
}

export interface GiornoBacktest {
  giorno: string;
  /** le prime sedute, senza 5 sedute di storia: FERMO per forza, e fuori dai conti della verifica */
  riscaldamento: boolean;
  direzione: Direzione;
  perche: string;
  /** i rendimenti composti delle ultime 5 sedute dei due portafogli virtuali */
  virtuali: { long: number; short: number } | null;
  /** i titoli scelti alle 10:00 (con la soglia +0,40%), anche quando la seduta è FERMO */
  scelti: Scelto[];
  profili: Record<NomeProfilo, SedutaProfilo>;
}

/** Il moltiplicatore del Profilo B: dalla seduta prima dello stesso profilo, netta. */
export function moltiplicatoreB(prima: number | null): number {
  if (prima === null) return 1;
  return prima > EPS ? 1.1 : prima < -EPS ? 0.9 : 1;
}

/** La direzione della seduta dai due portafogli virtuali delle 5 sedute prima. */
export function direzioneDa(virtuali: { long: number; short: number }[]): { direzione: Direzione; perche: string; long: number; short: number } | { direzione: "FERMO"; perche: string; long: null; short: null } {
  if (virtuali.length < SEDUTE_STORIA) return { direzione: "FERMO", perche: "meno di 5 sedute di storia", long: null, short: null };
  const ultime = virtuali.slice(-SEDUTE_STORIA);
  const long = ultime.reduce((x, v) => x * (1 + v.long), 1) - 1;
  const short = ultime.reduce((x, v) => x * (1 + v.short), 1) - 1;
  if (Math.abs(long - short) <= EPS) return { direzione: "FERMO", perche: "long e short pari", long, short };
  if (Math.max(long, short) <= EPS) return { direzione: "FERMO", perche: "nessuno dei due positivo", long, short };
  return long > short ? { direzione: "LONG", perche: "long migliore", long, short } : { direzione: "SHORT", perche: "short migliore", long, short };
}

/** Tutto il backtest: seduta per seduta, con tre conti di prova (A, B e il controllo) che partono dallo stesso capitale. */
export function backtest(giornate: Giornata[], capitale = 10_000): GiornoBacktest[] {
  const virtuali: { long: number; short: number }[] = [];
  const cap: Record<NomeProfilo, number> = { A: capitale, B: capitale, C: capitale };
  let primaB: number | null = null;
  const fuori: GiornoBacktest[] = [];
  for (const g of giornate) {
    const riscaldamento = virtuali.length < SEDUTE_STORIA;
    const d = direzioneDa(virtuali);
    const scelti = classifica(g, SOGLIA_SALITA);
    const k = moltiplicatoreB(riscaldamento ? null : primaB);
    const protezioni: Record<NomeProfilo, Protezione | null> = {
      A: PROFILO_A,
      B: { attiva: PROFILO_B_BASE.attiva * k, ritorno: PROFILO_B_BASE.ritorno * k },
      C: null,
    };
    const profili = {} as Record<NomeProfilo, SedutaProfilo>;
    for (const p of PROFILI) {
      const esito = d.direzione === "FERMO" ? null : giocaSeduta(g, scelti.map((s) => s.titolo), d.direzione === "LONG" ? 1 : -1, protezioni[p]);
      const netto = esito ? esito.netto : 0;
      profili[p] = { capitale: cap[p], protezione: protezioni[p], esito, netto };
      if (!riscaldamento) cap[p] *= 1 + netto;
    }
    if (!riscaldamento) primaB = profili.B.netto;
    fuori.push({ giorno: g.giorno, riscaldamento, direzione: d.direzione, perche: d.perche, virtuali: d.long === null ? null : { long: d.long, short: d.short! }, scelti, profili });
    // i portafogli virtuali di questa seduta servono alle sedute dopo: salita appena positiva, uscita alle 12:00
    const virt = classifica(g, "positiva").map((s) => s.titolo);
    virtuali.push({ long: giocaSeduta(g, virt, 1, null).netto, short: giocaSeduta(g, virt, -1, null).netto });
  }
  return fuori;
}

export interface Statistiche {
  sedute: number;
  conOperazioni: number;
  composto: number;
  /** il rendimento composto medio per seduta */
  perSeduta: number;
  /** il calo più grande del conto, da un massimo, sulle chiusure di seduta (0,05 = −5%) */
  drawdown: number;
  operazioni: number;
  anticipate: number;
  positive: number;
  negative: number;
  migliore: number;
  peggiore: number;
  vecchi: number;
  stimati: number;
}

export function statistiche(giorni: GiornoBacktest[], p: NomeProfilo): Statistiche {
  const s: Statistiche = { sedute: 0, conOperazioni: 0, composto: 0, perSeduta: 0, drawdown: 0, operazioni: 0, anticipate: 0, positive: 0, negative: 0, migliore: 0, peggiore: 0, vecchi: 0, stimati: 0 };
  let conto = 1;
  let picco = 1;
  for (const g of giorni) {
    if (g.riscaldamento) continue;
    const x = g.profili[p];
    s.sedute++;
    conto *= 1 + x.netto;
    picco = Math.max(picco, conto);
    s.drawdown = Math.max(s.drawdown, 1 - conto / picco);
    if (x.esito && x.esito.entrati.length) {
      s.conOperazioni++;
      s.operazioni += x.esito.entrati.length;
      if (x.esito.motivo === "protezione") s.anticipate++;
      s.vecchi += x.esito.vecchi;
      s.stimati += x.esito.stimati.length;
    }
    if (x.netto > EPS) s.positive++;
    if (x.netto < -EPS) s.negative++;
    s.migliore = s.sedute === 1 ? x.netto : Math.max(s.migliore, x.netto);
    s.peggiore = s.sedute === 1 ? x.netto : Math.min(s.peggiore, x.netto);
  }
  s.composto = conto - 1;
  s.perSeduta = s.sedute ? Math.pow(conto, 1 / s.sedute) - 1 : 0;
  return s;
}

// ---------------------------------------------------------------------------------------------------------------
// Il testo: solo percentuali, simboli e capitale. Nessun prezzo.

const n2 = new Intl.NumberFormat("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const n3 = new Intl.NumberFormat("it-IT", { minimumFractionDigits: 3, maximumFractionDigits: 3 });
const n5 = new Intl.NumberFormat("it-IT", { minimumFractionDigits: 5, maximumFractionDigits: 5 });
const segno = (x: number) => (x > EPS ? "+" : x < -EPS ? "−" : "");
export const pct = (x: number, cifre = 2) => segno(x) + (cifre === 5 ? n5 : cifre === 3 ? n3 : n2).format(Math.abs(x) * 100) + "%";
const punti = (x: number) => n2.format(x * 100) + " punti";
const soldi = (x: number) => n2.format(x) + " $";
const ora = (m: number) => String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
const valoriDi = (p: Protezione | null) => (p ? `accensione ${pct(p.attiva, 3)}, ritorno ${n3.format(p.ritorno * 100)} punti` : "solo uscita a tempo");

function motivoDi(e: EsitoSeduta | null): string {
  if (!e) return "fermo";
  if (!e.entrati.length) return "nessuna entrata";
  return e.motivo === "protezione" ? `protezione alle ${ora(e.scattata!)}, uscita dalle ${ora(e.scattata! + 1)}` : "a tempo, dalle 12:00";
}

/** Il racconto di una seduta, come lo chiede la specifica: prima dell'apertura, dopo l'entrata, a fine seduta. */
export function raccontoSeduta(g: GiornoBacktest): string[] {
  const righe: string[] = [];
  righe.push(`${g.giorno}${g.riscaldamento ? "  (riscaldamento: fuori dai conti)" : ""}`);
  const v = g.virtuali ? `virtuali ultime 5: long ${pct(g.virtuali.long)}, short ${pct(g.virtuali.short)}` : "virtuali: storia insufficiente";
  righe.push(`  prima dell'apertura: ${g.direzione} (${g.perche}) · ${v}`);
  righe.push(`    capitale A ${soldi(g.profili.A.capitale)} · B ${soldi(g.profili.B.capitale)} · controllo ${soldi(g.profili.C.capitale)}`);
  righe.push(`    valori del giorno: A ${valoriDi(g.profili.A.protezione)} · B ${valoriDi(g.profili.B.protezione)}`);
  const proposti = g.scelti.map((s) => s.titolo);
  righe.push(`  dopo l'entrata: ${g.direzione === "FERMO" ? "nessuna posizione" + (proposti.length ? ` (i titoli sopra +0,40% erano ${proposti.join(", ")})` : "") : proposti.length ? `${g.direzione === "LONG" ? "comprati" : "venduti allo scoperto"} ${proposti.join(", ")}` : "nessun titolo sopra +0,40%"}`);
  const e0 = g.profili.A.esito;
  if (e0 && e0.saltati.length) righe.push(`    saltati (nessuna barra valida alle 10:00 né alle 10:01): ${e0.saltati.join(", ")}`);
  for (const p of PROFILI) {
    const x = g.profili[p];
    const e = x.esito;
    if (!e || !e.entrati.length) {
      righe.push(`  fine seduta, ${NOME_PROFILO[p]}: ${pct(0)} · ${motivoDi(e)}`);
      continue;
    }
    righe.push(`  fine seduta, ${NOME_PROFILO[p]}: ${pct(e.netto)} · massimo ${pct(e.massimo)} · drawdown ${punti(e.drawdown)} · ${motivoDi(e)}${e.vecchi ? ` · ${e.vecchi} ${e.vecchi === 1 ? "minuto" : "minuti"} con un dato vecchio` : ""}`);
    if (e.stimati.length) righe.push(`    PROBLEMA D'ESECUZIONE: nessuna apertura valida per uscire prima della fine della seduta: ${e.stimati.join(", ")} (valore stimato all'ultima chiusura, non un'esecuzione)`);
  }
  return righe;
}

export function racconto(giorni: GiornoBacktest[], capitale: number, incomplete: GiornoIncompleto[]): string[] {
  const righe: string[] = [];
  const di = (x = "") => righe.push(x);
  const valutati = giorni.filter((g) => !g.riscaldamento);
  di("ALLE DIECI — la specifica del desk Nasdaq, rifatta sulle barre salvate (SIMULAZIONE, nessun broker)");
  di(`Sedute complete nei dati: ${giorni.length}${giorni.length ? `, dal ${giorni[0]!.giorno} al ${giorni.at(-1)!.giorno}` : ""}. Le prime ${Math.min(SEDUTE_STORIA, giorni.length)} servono di storia (riscaldamento): nei conti ne restano ${valutati.length}.`);
  if (incomplete.length) {
    di(`Giorni lasciati fuori perché incompleti nei dati (servono barre dalle 9:35 alle 15:40 per almeno metà dei titoli): ${incomplete.length}.`);
    for (const x of incomplete) di(`  ${x.giorno}: ${x.titoli} titoli, completi ${x.completi}; di solito barre dalle ${ora(x.dalle)} alle ${ora(x.alle)}`);
  }
  di(`Capitale di partenza di ogni conto di prova: ${soldi(capitale)}. Riferimento: ${pct(RIFERIMENTO, 5)} composto a seduta = +25% in 220 sedute.`);
  di();
  const dir = { LONG: 0, SHORT: 0, FERMO: 0 };
  for (const g of valutati) dir[g.direzione]++;
  di(`Direzione delle sedute: LONG ${dir.LONG} · SHORT ${dir.SHORT} · FERMO ${dir.FERMO} (contano a zero).`);
  di();
  di("LA VERIFICA, SEDUTA PER SEDUTA COMPOSTA");
  const st = PROFILI.map((p) => [p, statistiche(giorni, p)] as const);
  for (const [p, s] of st) {
    di(`  ${NOME_PROFILO[p]}`);
    di(`    rendimento composto: ${pct(s.composto)} in ${s.sedute} sedute · per seduta ${pct(s.perSeduta, 5)} (riferimento ${pct(RIFERIMENTO, 5)}: ${s.perSeduta >= RIFERIMENTO ? "sopra" : "sotto"})`);
    di(`    capitale finale: ${soldi(capitale * (1 + s.composto))} · drawdown massimo (chiusure di seduta): ${pct(-s.drawdown)}`);
    di(`    sedute con operazioni ${s.conOperazioni} · operazioni ${s.operazioni} · uscite anticipate ${s.anticipate} · sedute positive ${s.positive}, negative ${s.negative}`);
    if (s.sedute) di(`    migliore seduta ${pct(s.migliore)} · peggiore ${pct(s.peggiore)} · minuti con un dato vecchio ${s.vecchi} · problemi d'esecuzione ${s.stimati}`);
  }
  // A contro il controllo, seduta per seduta
  let meglio = 0;
  let peggio = 0;
  for (const g of valutati) {
    const d = g.profili.A.netto - g.profili.C.netto;
    if (d > EPS) meglio++;
    else if (d < -EPS) peggio++;
  }
  di(`  Profilo A contro il controllo: meglio in ${meglio} sedute, peggio in ${peggio}, uguale nelle altre.`);
  // le due metà: se una regola regge, regge in tutte e due
  if (valutati.length >= 20) {
    const meta = Math.floor(valutati.length / 2);
    for (const [nome, parte] of [["prima metà", valutati.slice(0, meta)], ["seconda metà", valutati.slice(meta)]] as const) {
      di(`  ${nome} (${parte[0]!.giorno} – ${parte.at(-1)!.giorno}): ` + PROFILI.map((p) => `${p === "C" ? "controllo" : p} ${pct(statistiche(parte as GiornoBacktest[], p).composto)}`).join(" · "));
    }
  }
  di();
  di("IPOTESI E LIMITI");
  for (const r of [
    "Prezzi: solo le barre al minuto salvate sul PC, seduta regolare 9:30–16:00 di New York. Le barre sospette (oltre il 3% dalla mediana dei dieci minuti prima, come nel desk) non sono valide.",
    "Entrate e uscite all'apertura di una barra al minuto, più lo 0,10% per lato: non è un'esecuzione vera. Su titoli poco scambiati o in minuti agitati il costo vero può essere più alto.",
    "Short come se si potesse sempre vendere allo scoperto, senza costo del prestito e senza divieti. Posizioni frazionarie: il 20% del capitale esatto.",
    "Le «ultime 5 sedute» sono le ultime 5 complete nei dati salvati: se nei dati mancano giorni, possono essere più lontane.",
    "Il moltiplicatore del Profilo B guarda solo la seduta prima (non si accumula); una seduta FERMO conta come zero: moltiplicatore 1.",
    "La protezione si guarda alle chiusure dei minuti fino alle 11:59; dopo le 12:00 vale l'uscita a tempo.",
    "I titoli sono quelli che il desk segue oggi: quelli usciti dall'elenco non ci sono.",
    "Nessun parametro è stato cercato sui dati: i valori sono quelli della specifica. È una SIMULAZIONE sul passato: non dice come andrà domani.",
  ])
    di(`  - ${r}`);
  di();
  di("SEDUTA PER SEDUTA");
  for (const g of giorni) for (const r of raccontoSeduta(g)) di(r);
  return righe;
}

function uso(): never {
  console.error("Uso: bun ricerca/alle-dieci.ts [--capitale 10000] [--cartella CARTELLA]");
  process.exit(1);
}

if (import.meta.main) {
  const argomenti = process.argv.slice(2);
  let cartella: string | undefined;
  let capitale = 10_000;
  for (let k = 0; k < argomenti.length; k++) {
    const a = argomenti[k]!;
    if (a === "--cartella") cartella = argomenti[++k] ?? uso();
    else if (a === "--capitale") {
      capitale = Number(argomenti[++k]);
      if (!(capitale > 0)) uso();
    } else uso();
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
  process.stderr.write(`Leggo i prezzi di ${nomi.length} titoli in ${cartella}…\n`);
  const barre = new Map<string, Barra[]>();
  for (const t of nomi) barre.set(t, fonte.tutte(t));
  const { giornate, incomplete } = giornateDa(barre);
  if (!giornate.length) {
    console.error("Nelle barre non c'è nessuna seduta completa (9:30–16:00 di New York).");
    process.exit(1);
  }
  const giorni = backtest(giornate, capitale);
  const righe = racconto(giorni, capitale, incomplete);
  const fine = righe.indexOf("SEDUTA PER SEDUTA");
  // a schermo la verifica e le ultime dieci sedute; tutto il resto nel file
  console.log(righe.slice(0, fine).join("\n"));
  console.log("LE ULTIME DIECI SEDUTE");
  for (const g of giorni.slice(-10)) console.log(raccontoSeduta(g).join("\n"));
  const file = join(casaDesk(), "alle-dieci.txt");
  mkdirSync(casaDesk(), { recursive: true });
  writeFileSync(file, righe.join("\n") + "\n");
  console.log(`\nTutte le sedute, una per una, sono in ${file}`);
}
