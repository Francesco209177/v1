// Lo studio delle regole. NON fa parte del desk e non lo cambia: legge i prezzi salvati e REGOLE.md, e basta.
//
//   bun ricerca/studio.ts                     (desk di Milano)
//   bun ricerca/studio.ts nasdaq              (desk del Nasdaq)
//   bun ricerca/studio.ts [nasdaq] AAAA-MM-GG [ingresso]
//                                             (una giornata sola, col senno di poi: vedi «fotografia» qui sotto;
//                                              con un ingresso di candidate.ts, anche quello con tutte le uscite)
//
// Prende tante regole d'ingresso e d'uscita diverse e conta, sugli stessi prezzi della prova storica, come sarebbero
// andate. Le formule le calcola il valutatore del desk (src/espressioni.ts), quindi una regola che esce da qui si può
// copiare in REGOLE.md così com'è. Ingressi, uscite e limiti seguono le stesse mosse del desk:
//   - un segnale nasce nel minuto in cui la condizione diventa vera, e si entra al prezzo di quel minuto;
//   - stop e obiettivo si guardano su massimo e minimo di ogni minuto dopo, e si esce al prezzo di chiusura di quel minuto;
//   - all'ora di chiusura di REGOLE.md si chiude tutto;
//   - i limiti (posizioni aperte, peso massimo, costo massimo) sono quelli scritti in REGOLE.md.
// Prima di tutto rifà i conti con le regole che ci sono adesso e li confronta con l'ultima prova storica del desk:
// se i due numeri coincidono, ci si può fidare anche degli altri.
// Anche i casi rari sono rifatti come nel desk: chi entra all'ultimo minuto esce un giro dopo la chiusura; se a un
// titolo mancano dei minuti (nessuno scambio) lo stesso segnale si rivede ai giri dopo, finché il prezzo non è vecchio.
//
// È uno studio sul passato: più regole si provano, più è facile che una sembri buona per caso. Per questo ogni riga
// è divisa in «prima parte» (dove si sceglie) e «seconda parte» (dove si controlla).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { valoreDi } from "../src/controllore.ts";
import { movimentoSlancio, regolaSlancio, SLANCIO_POSTI } from "../src/slancio.ts";
import { leggiEspressione, type Nodo, usaPosizione, Valutatore } from "../src/espressioni.ts";
import { ambienteNasdaq } from "../src/nasdaq.ts";
import { giornoLocale, minutiLocali } from "../src/orologio.ts";
import { ambienteDi, casaDesk, dirBarre, dirBarreOggi, dirEventi, fileSimulato } from "../src/percorsi.ts";
import { FERMA_DOPO_MS, FonteSalvata, segnaSospette, validaBarre } from "../src/prezzi.ts";
import { caricaRegole, type Regole } from "../src/regole.ts";
import { giornateComplete } from "../src/storico.ts";
import type { Barra, Verso } from "../src/tipi.ts";
import { INGRESSI, type Ingresso, type Uscita, USCITE } from "./candidate.ts";

const MINUTO = 60_000;
/** Nel replay il «sì» arriva un minuto e mezzo dopo il segnale: da lì la posizione esiste. */
const RITARDO_TOCCO = 90_000;
/** Dopo un'uscita il posto torna libero due minuti dopo (il «sì» all'uscita arriva anche lui dopo un minuto e mezzo). */
const POSTO_LIBERO_DOPO = 2 * MINUTO;
const QUOTA_PRIMA_PARTE = 0.7;
/** Con meno giornate di così nella seconda parte il controllo non dice niente, e il verdetto non si dà. */
const GIORNI_MINIMI_DI_CONTROLLO = 15;
/** Una stima MINIMA di quanto costa dal vero un'operazione (entrata più uscita): lo 0,1% dell'importo, cioè la sola
 *  differenza tra prezzo di acquisto e di vendita sui titoli più scambiati. Le commissioni della banca sono in più. */
export const COSTO_PER_OPERAZIONE = 0.001;
/** «Stare dentro poco»: in media non più di tanti minuti a operazione. */
const MINUTI_POCHI = 30;

const cent = (x: number) => Math.round(x * 100) / 100;
const segno = (x: number, cifre = 2) => `${x >= 0 ? "+" : ""}${x.toFixed(cifre)}`;

// ---------------------------------------------------------------------------------------------------------------
// Che cosa si prova: una «prova» è un insieme di regole (una long, una short, o tutte e due) con le sue uscite.

/** Una colonna di numeri che cresce da sola e occupa poco: con tanti segnali per ventisei uscite serve. */
class Colonna {
  n = 0;
  constructor(private dati: Float32Array | Uint16Array) {}
  push(x: number): void {
    if (this.n === this.dati.length) {
      const piu = new (this.dati.constructor as Float32ArrayConstructor)(Math.ceil(this.dati.length * 1.5));
      piu.set(this.dati);
      this.dati = piu;
    }
    this.dati[this.n++] = x;
  }
  at(i: number): number {
    return this.dati[i]!;
  }
}

export interface Segnali {
  /** una riga per segnale: quando (il minuto in cui il desk lo vede), su che titolo, in che giornata */
  tick: number[];
  titolo: number[];
  giorno: number[];
  minutiDaApertura: number[];
  priorita?: number[];
  sigla?: string[];
  /** La riga del segnale «madre». Di solito è la riga stessa; quando dopo quel minuto mancano dei prezzi, il desk
   *  rivede lo stesso segnale ai giri dopo, e qui ci sono righe in più (una per giro) che puntano alla prima. */
  madre: number[];
  /** per ogni uscita provata: risultato in soldi (NaN se non ci sta nemmeno un pezzo), dopo quanti minuti si esce,
   *  e il motivo (tenuto solo per le regole di adesso). Solo a chi li chiede: quanto si compra e quanto si perde allo stop */
  esito: { risultato: Colonna; dopo: Colonna; motivo: string[] | null; importo: Colonna | null; rischio: Colonna | null }[];
}

export const vuoti = (quanteUscite: number, conMotivi = false, conImporti = false): Segnali => ({
  tick: [],
  titolo: [],
  giorno: [],
  minutiDaApertura: [],
  madre: [],
  esito: Array.from({ length: quanteUscite }, () => ({ risultato: new Colonna(new Float32Array(256)), dopo: new Colonna(new Uint16Array(256)), motivo: conMotivi ? [] : null, importo: conImporti ? new Colonna(new Float32Array(256)) : null, rischio: conImporti ? new Colonna(new Float32Array(256)) : null })),
});

/** Una regola d'ingresso con tutte le uscite che le si provano accanto. */
export interface Gruppo {
  nome: string;
  verso: Verso;
  ingresso: Nodo;
  /** `se`: esci quando questa condizione è vera (la riga «uscita» di REGOLE.md, quando non parla della posizione) */
  uscite: { stop: Nodo | number; obiettivo: Nodo | number | null; minuti: number | null; se: Nodo | null }[];
  segnali: Segnali;
}

/** La stessa formula letta una volta sola: così il valutatore la calcola una volta per tutte le regole che la usano. */
const lette = new Map<string, Nodo>();
function letta(formula: string): Nodo {
  let nodo = lette.get(formula);
  if (!nodo) lette.set(formula, (nodo = leggiEspressione(formula)));
  return nodo;
}

/** «minuti_in_posizione >= N», la riga che metti.ts scrive per le uscite a tempo: parla della posizione, ma lo studio
 *  la sa rifare esatta (il desk conta i minuti come qui: dalla fine del minuto all'arrivo del «sì»). Altrimenti null. */
export function minutiDellUscita(n: Nodo | null): number | null {
  return n?.k === "bin" && n.op === ">=" && n.a.k === "nome" && n.a.nome === "minuti_in_posizione" && n.b.k === "num" ? n.b.v : null;
}

export function gruppoDi(nome: string, verso: Verso, formula: string, uscite: Uscita[]): Gruppo {
  return {
    nome,
    verso,
    ingresso: leggiEspressione(formula),
    uscite: uscite.map((u) => ({
      stop: Number(verso === "short" ? u.stopShort : u.stopLong),
      obiettivo: u.obiettivoLong === null ? null : Number(verso === "short" ? u.obiettivoShort : u.obiettivoLong),
      minuti: u.minuti,
      se: u.seLong === null ? null : letta(verso === "short" ? u.seShort! : u.seLong),
    })),
    segnali: vuoti(uscite.length),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Un titolo alla volta: segnali e, per ogni segnale, come sarebbe finita con ogni uscita.

export interface Quadro {
  regole: Regole;
  giorni: string[];
  indiceGiorno: Map<string, number>;
  costo: number;
  peso: number;
  /** di quanto si è mosso ogni titolo nelle due parti del periodo (0,02 = +2%): serve a capire se ha aiutato il mercato */
  mossaPrima: number[];
  mossaSeconda: number[];
}

export function studiaTitolo(q: Quadro, nTitolo: number, grezze: Barra[], gruppi: Gruppo[]): void {
  const { fuso, apertura, chiusura } = q.regole.orari;
  const giorniGrezzi = grezze.map((b) => giornoLocale(b.t, fuso));
  const sospette = segnaSospette(grezze, giorniGrezzi);
  // Come fa il tecnico: i minuti sospetti escono dalla storia, e in quei minuti non si decide niente.
  // `poi` è l'inizio del minuto che viene dopo tra quelli arrivati (sospetti compresi): fino a lì il desk vede questo.
  const barre: Barra[] = [];
  const giorno: string[] = [];
  const poi: number[] = [];
  for (let r = 0; r < grezze.length; r++) {
    if (sospette[r]) continue;
    barre.push(grezze[r]!);
    giorno.push(giorniGrezzi[r]!);
    poi.push(grezze[r + 1]?.t ?? Number.POSITIVE_INFINITY);
  }
  const inizi: number[] = [];
  for (let i = 0; i < barre.length; i++) if (i === 0 || giorno[i] !== giorno[i - 1]) inizi.push(i);
  const taglio = Math.round(q.giorni.length * QUOTA_PRIMA_PARTE);
  const apre = new Array<number>(q.giorni.length).fill(Number.NaN);
  const chiude = new Array<number>(q.giorni.length).fill(Number.NaN);

  for (let g = 0; g < inizi.length; g++) {
    const nGiorno = q.indiceGiorno.get(giorno[inizi[g]!]!);
    if (nGiorno === undefined) continue;
    // Due giornate di storia prima di quella che si guarda: bastano a tutte le medie e alla «chiusura di ieri».
    const da = inizi[Math.max(0, g - 2)]!;
    const a = inizi[g]!;
    const z = (inizi[g + 1] ?? barre.length) - 1;
    const finestra = barre.slice(da, z + 1);
    apre[nGiorno] = barre[a]!.o;
    chiude[nGiorno] = barre[z]!.c;
    const v = new Valutatore({ barre: finestra, giorni: giorno.slice(da, z + 1) });
    const primo = a - da;
    const ultimo = z - da;
    const ora = finestra.map((b, i) => (i >= primo ? minutiLocali(b.t, fuso) : -1));
    const tickChiusura = finestra[primo]!.t + (chiusura - ora[primo]!) * MINUTO;
    // L'ultimo minuto che il desk vede prima di chiudere tutto, e l'ultimo in cui può ancora nascere un segnale.
    let fine = primo;
    for (let i = primo; i <= ultimo && ora[i]! + 1 <= chiusura; i++) fine = i;
    const numero = (x: Nodo | number | null, i: number, prezzo: number): number | null => (x === null ? null : typeof x === "number" ? prezzo * x : v.numero(x, i));

    for (const gr of gruppi) {
      const short = gr.verso === "short";
      for (let i = primo; i <= ultimo; i++) {
        const tickOra = ora[i]! + 1;
        if (tickOra < apertura || tickOra >= chiusura) continue;
        const slancio = regolaSlancio(gr.nome);
        const variazione = slancio ? movimentoSlancio(finestra, i, q.regole.orari) : null;
        if (slancio) {
          if (variazione === null || (short ? variazione > -0.005 + 1e-12 : variazione < 0.005 - 1e-12)) continue;
        } else if (!(v.vero(gr.ingresso, i) && !v.vero(gr.ingresso, i - 1))) continue;
        const b = finestra[i]!;
        const prezzo = b.c;
        const s = gr.segnali;
        const madre = s.tick.length;
        // Se dopo questo minuto ne mancano, il desk rivede lo stesso segnale ai giri dopo, finché il prezzo non è
        // troppo vecchio: lo prende al primo giro in cui il titolo non è più in posizione.
        const giriInPiu = slancio ? 0 : Math.min((poi[da + i]! - b.t) / MINUTO - 1, FERMA_DOPO_MS / MINUTO);
        for (let ritardo = 0; ritardo <= giriInPiu && tickOra + ritardo < chiusura; ritardo++) {
          const tick = b.t + MINUTO + ritardo * MINUTO;
          const dalle = tick + RITARDO_TOCCO;
          s.tick.push(tick);
          s.titolo.push(nTitolo);
          s.giorno.push(nGiorno);
          s.minutiDaApertura.push(tickOra + ritardo - apertura);
          s.madre.push(madre);
          if (slancio) {
            (s.priorita ??= []).push(Math.abs(variazione!));
            (s.sigla ??= []).push(q.regole.titoli[nTitolo]!);
          }

          const livelli = gr.uscite.map((u) => {
            const stop = numero(u.stop, i, prezzo);
            const obiettivo = numero(u.obiettivo, i, prezzo);
            // Lo stop dalla parte sbagliata il controllore lo rifiuta: niente operazione.
            const valido = stop !== null && (short ? stop > prezzo : stop < prezzo);
            const pezzi = valido ? Math.min(Math.floor(q.costo / Math.abs(prezzo - stop!) + 1e-9), Math.floor(q.peso / prezzo + 1e-9)) : 0;
            return { stop: stop ?? 0, obiettivo, minuti: u.minuti, se: u.se, pezzi, fatto: pezzi < 1 };
          });
          livelli.forEach((l, k) => {
            s.esito[k]!.importo?.push(l.pezzi * prezzo);
            s.esito[k]!.rischio?.push(l.pezzi * Math.abs(prezzo - l.stop));
            if (l.fatto) {
              s.esito[k]!.risultato.push(Number.NaN);
              s.esito[k]!.dopo.push(0);
              s.esito[k]!.motivo?.push("niente");
            }
          });
          const chiudi = (k: number, prezzoUscita: number, quando: number, motivo: string) => {
            const l = livelli[k]!;
            l.fatto = true;
            s.esito[k]!.risultato.push(cent((short ? prezzo - prezzoUscita : prezzoUscita - prezzo) * l.pezzi));
            s.esito[k]!.dopo.push((quando - tick) / MINUTO);
            s.esito[k]!.motivo?.push(motivo);
          };
          let aperte = livelli.filter((l) => !l.fatto).length;
          for (let j = i + 1; j <= fine && aperte > 0; j++) {
            const x = finestra[j]!;
            // Una barra finita prima dell'ingresso non può far uscire; all'ora di chiusura si chiude e basta.
            if (x.t + MINUTO <= dalle) continue;
            if (ora[j]! + 1 >= chiusura) break;
            for (let k = 0; k < livelli.length; k++) {
              const l = livelli[k]!;
              if (l.fatto) continue;
              const motivo =
                (short ? x.h >= l.stop : x.l <= l.stop)
                  ? "stop"
                  : l.obiettivo !== null && (short ? x.l <= l.obiettivo : x.h >= l.obiettivo)
                    ? "obiettivo"
                    : (l.minuti !== null && (x.t + MINUTO - dalle) / MINUTO >= l.minuti) || (l.se !== null && v.vero(l.se, j))
                      ? "regola"
                      : null;
              if (motivo) {
                chiudi(k, x.c, x.t + MINUTO, motivo);
                aperte--;
              }
            }
          }
          // Chi entra all'ultimo minuto: il «sì» arriva dopo l'ora di chiusura, quindi il desk se ne accorge al giro
          // dopo e chiude col prezzo di un minuto più tardi.
          const tardi = dalle > tickChiusura;
          let visto = Math.max(fine, i);
          if (tardi && visto < ultimo && finestra[visto + 1]!.t <= tickChiusura) visto++;
          for (let k = 0; k < livelli.length; k++) if (!livelli[k]!.fatto) chiudi(k, finestra[visto]!.c, tardi ? tickChiusura + MINUTO : tickChiusura, "chiusura");
        }
      }
    }
  }
  const mossa = (da: number, a: number) => chiude[a]! / apre[da]! - 1;
  if (Number.isFinite(mossa(0, taglio - 1))) q.mossaPrima.push(mossa(0, taglio - 1));
  if (Number.isFinite(mossa(taglio, q.giorni.length - 1))) q.mossaSeconda.push(mossa(taglio, q.giorni.length - 1));
}

// ---------------------------------------------------------------------------------------------------------------
// I conti: senza limite di posizioni (tutti i segnali) e col limite del desk (chi arriva prima prende il posto).

export interface Conto {
  /** Tutti i segnali, senza limite di posizioni, tolti i costi minimi, nelle due parti del periodo: [media per segnale,
   *  forza]. La forza dice quanto è solido il risultato: media dei risultati giornalieri divisa per il suo errore. */
  segnali: number;
  tuttiPrima: [number, number];
  tuttiSeconda: [number, number];
  operazioni: number;
  operazioniPrima: number;
  vinte: number;
  totale: number;
  prima: number;
  seconda: number;
  peggiore: number;
  discesa: number;
  perGiorno: number[];
  /** giorno per giorno: quante operazioni prese col limite, quante vinte, e i minuti dentro in tutto */
  operazioniPerGiorno: number[];
  vintePerGiorno: number[];
  minutiPerGiorno: number[];
  /** quanto si è comprato in tutto, giorno per giorno (zero se i segnali non tengono gli importi) */
  importoPerGiorno: number[];
  /** lo stesso, tolta la stima minima dei costi */
  nettoPerGiorno: number[];
  netto: number;
  /** quanti minuti si resta dentro, in media, nelle operazioni prese col limite */
  minutiMedi: number;
  motivi: Record<string, number>;
  visti: number;
  presi: { tick: number; titolo: number; verso: Verso; risultato: number; motivo: string; minutiDaApertura: number }[];
}

function tStudent(xs: number[]): number {
  if (xs.length < 3) return 0;
  const m = xs.reduce((s, x) => s + x, 0) / xs.length;
  const varianza = xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1);
  return varianza > 0 ? m / Math.sqrt(varianza / xs.length) : 0;
}

type Ordine = { p: number; i: number }[];

/** I segnali di più regole nell'ordine in cui li vede il desk: minuto, poi ordine dei titoli in REGOLE.md, poi ordine delle regole. */
export function inOrdine(gruppi: Gruppo[]): Ordine {
  const ordine: Ordine = [];
  gruppi.forEach((g, p) => {
    for (let i = 0; i < g.segnali.tick.length; i++) ordine.push({ p, i });
  });
  return ordine.sort((x, y) => {
    const sx = gruppi[x.p]!.segnali;
    const sy = gruppi[y.p]!.segnali;
    return sx.tick[x.i]! - sy.tick[y.i]! ||
      (sx.priorita && sy.priorita ? sy.priorita[y.i]! - sx.priorita[x.i]! || sx.sigla![x.i]!.localeCompare(sy.sigla![y.i]!) : 0) ||
      sx.titolo[x.i]! - sy.titolo[y.i]! || x.p - y.p;
  });
}

/** `gruppi` e `ordine` vanno insieme; `quali` dice quali regole contano stavolta (tutte, solo la long, solo la short). */
export function conta(gruppi: Gruppo[], ordine: Ordine, quali: number[], uscita: number, q: Quadro, tieniPresi = false): Conto {
  const nGiorni = q.giorni.length;
  const taglio = Math.round(nGiorni * QUOTA_PRIMA_PARTE);
  // Tutti i segnali, senza limite di posizioni.
  const sommaGiorno = new Array<number>(nGiorni).fill(0);
  const quantiGiorno = new Array<number>(nGiorni).fill(0);
  let segnali = 0;
  for (const p of quali) {
    const s = gruppi[p]!.segnali;
    const e = s.esito[uscita]!;
    for (let i = 0; i < s.tick.length; i++) {
      if (s.madre[i] !== i) continue;
      const r = cent(e.risultato.at(i));
      if (Number.isNaN(r)) continue;
      segnali++;
      sommaGiorno[s.giorno[i]!]! += r;
      quantiGiorno[s.giorno[i]!]!++;
    }
  }
  const costoOperazione = q.peso * COSTO_PER_OPERAZIONE;
  const parte = (da: number, a: number): [number, number] => {
    const quanti = quantiGiorno.slice(da, a).reduce((t, x) => t + x, 0);
    const netti = sommaGiorno.slice(da, a).map((x, g) => x - quantiGiorno[da + g]! * costoOperazione);
    return [quanti ? netti.reduce((t, x) => t + x, 0) / quanti : 0, tStudent(netti)];
  };

  // Col limite: chi arriva prima prende il posto.
  const massimo = q.regole.limiti.posizioniAperte;
  // Al massimo `massimo` posizioni: due file parallele (quando si libera il posto, su che titolo), riusate sul posto.
  const libera: number[] = [];
  const occupato: number[] = [];
  const conta0 = quali.includes(0);
  const conta1 = quali.includes(1);
  // Un segnale il desk lo guarda una volta sola: al primo giro in cui lo vede col titolo fuori dalle posizioni.
  const nato = gruppi.map((g) => new Uint8Array(g.segnali.tick.length));
  const perGiorno = new Array<number>(nGiorni).fill(0);
  const operazioniGiorno = new Array<number>(nGiorni).fill(0);
  const vinteGiorno = new Array<number>(nGiorni).fill(0);
  const minutiGiorno = new Array<number>(nGiorni).fill(0);
  const importoGiorno = new Array<number>(nGiorni).fill(0);
  const motivi: Record<string, number> = {};
  const presi: Conto["presi"] = [];
  let operazioni = 0;
  let vinte = 0;
  let visti = 0;
  let minutiDentro = 0;
  const sceltiSlancio = new Map<number, number>();
  for (const { p, i } of ordine) {
    if (p === 0 ? !conta0 : p === 1 ? !conta1 : !quali.includes(p)) continue;
    const gruppo = gruppi[p]!;
    const s = gruppo.segnali;
    const e = s.esito[uscita]!;
    const tick = s.tick[i]!;
    const titolo = s.titolo[i]!;
    if (regolaSlancio(gruppo.nome)) {
      const giorno = s.giorno[i]!;
      const scelti = sceltiSlancio.get(giorno) ?? 0;
      if (scelti >= Math.min(SLANCIO_POSTI, massimo)) continue;
      sceltiSlancio.set(giorno, scelti + 1);
    }
    let n = 0;
    let giaDentro = false;
    for (let k = 0; k < libera.length; k++) {
      if (libera[k]! <= tick) continue;
      libera[n] = libera[k]!;
      occupato[n] = occupato[k]!;
      if (occupato[n] === titolo) giaDentro = true;
      n++;
    }
    libera.length = n;
    occupato.length = n;
    // Su un titolo già in posizione il desk non cerca altri ingressi.
    const madre = s.madre[i]!;
    if (giaDentro || nato[p]![madre]) continue;
    nato[p]![madre] = 1;
    visti++;
    const r = cent(e.risultato.at(i));
    if (Number.isNaN(r) || n >= massimo) continue;
    libera.push(tick + e.dopo.at(i) * MINUTO + POSTO_LIBERO_DOPO);
    occupato.push(titolo);
    operazioni++;
    minutiDentro += e.dopo.at(i);
    if (r > 0) vinte++;
    perGiorno[s.giorno[i]!]! += r;
    operazioniGiorno[s.giorno[i]!]!++;
    if (r > 0) vinteGiorno[s.giorno[i]!]!++;
    minutiGiorno[s.giorno[i]!]! += e.dopo.at(i);
    importoGiorno[s.giorno[i]!]! += e.importo?.at(i) ?? 0;
    const motivo = e.motivo?.[i] ?? "";
    motivi[motivo] = (motivi[motivo] ?? 0) + 1;
    if (tieniPresi) presi.push({ tick, titolo, verso: gruppo.verso, risultato: r, motivo, minutiDaApertura: s.minutiDaApertura[i]! });
  }
  let picco = 0;
  let corrente = 0;
  let discesa = 0;
  for (const x of perGiorno) {
    corrente += x;
    picco = Math.max(picco, corrente);
    discesa = Math.max(discesa, picco - corrente);
  }
  const tot = (xs: number[]) => cent(xs.reduce((s2, x) => s2 + x, 0));
  const nettoPerGiorno = perGiorno.map((x, g) => x - operazioniGiorno[g]! * costoOperazione);
  return {
    segnali,
    tuttiPrima: parte(0, taglio),
    tuttiSeconda: parte(taglio, nGiorni),
    operazioni,
    operazioniPrima: operazioniGiorno.slice(0, taglio).reduce((t, x) => t + x, 0),
    vinte,
    totale: tot(perGiorno),
    prima: tot(perGiorno.slice(0, taglio)),
    seconda: tot(perGiorno.slice(taglio)),
    peggiore: Math.min(0, ...perGiorno),
    discesa: cent(discesa),
    perGiorno,
    operazioniPerGiorno: operazioniGiorno,
    vintePerGiorno: vinteGiorno,
    minutiPerGiorno: minutiGiorno,
    importoPerGiorno: importoGiorno,
    nettoPerGiorno,
    netto: tot(nettoPerGiorno),
    minutiMedi: operazioni ? minutiDentro / operazioni : 0,
    motivi,
    visti,
    presi,
  };
}

// ---------------------------------------------------------------------------------------------------------------

function ultimaProvaDelDesk(q: Quadro): { operazioni: number; totale: number; segnali: number; chiavi: Set<string> } | null {
  const ambiente = ambienteDi("replay", "storico");
  const file = fileSimulato(ambiente);
  if (!existsSync(file)) return null;
  const movimenti = (JSON.parse(readFileSync(file, "utf8")) as { movimenti: { ts: number; titolo: string; risultato: number | null; prezzo: number }[] }).movimenti;
  const ingressi = movimenti.filter((m) => m.risultato === null);
  const dentro = ingressi.filter((m) => q.indiceGiorno.has(giornoLocale(m.ts, q.regole.orari.fuso)));
  if (!dentro.length) return null;
  let segnali = 0;
  const cartella = dirEventi(ambiente);
  if (existsSync(cartella)) {
    for (const f of readdirSync(cartella)) {
      if (!q.indiceGiorno.has(f.replace(".jsonl", ""))) continue;
      segnali += readFileSync(join(cartella, f), "utf8").split("\n").filter((riga) => riga.includes('"tipo":"segnale"')).length;
    }
  }
  return {
    operazioni: ingressi.length,
    totale: cent(movimenti.reduce((s, m) => s + (m.risultato ?? 0), 0)),
    segnali,
    chiavi: new Set(dentro.map((m) => `${m.titolo} ${m.ts - RITARDO_TOCCO}`)),
  };
}

const FASCE: [string, number, number][] = [
  ["primi 5 minuti", 0, 5],
  ["da 5 a 30 minuti", 5, 30],
  ["da 30 minuti a 2 ore", 30, 120],
  ["da 2 a 4 ore", 120, 240],
  ["dopo 4 ore", 240, 9999],
];

// ---------------------------------------------------------------------------------------------------------------
// Una giornata sola. Non è uno studio: con una giornata non c'è niente da controllare, e tra tante prove qualcuna va
// bene per caso. Serve a guardare da vicino che tipo di uscita ha funzionato quel giorno, e quanto si restava dentro.

/** I prezzi di un titolo fino a quella giornata: quelli salvati, più quelli della prova automatica se è la giornata di oggi. */
function barreFinoA(fonte: FonteSalvata, titolo: string, giorno: string, fuso: string): Barra[] {
  const salvate = fonte.tutte(titolo).filter((b) => giornoLocale(b.t, fuso) <= giorno);
  const file = join(dirBarreOggi(ambienteDi("replay", "automatica")), `${titolo}.json`);
  if (!existsSync(file)) return salvate;
  try {
    const letto = JSON.parse(readFileSync(file, "utf8")) as { giorno?: string; barre?: unknown };
    return letto.giorno === giorno ? validaBarre([...salvate, ...validaBarre(letto.barre, titolo)], titolo) : salvate;
  } catch {
    // un file a metà scrittura: bastano quelli salvati
    return salvate;
  }
}

function fotografia(q: Quadro, attuali: Gruppo[], candidate: { ingresso: Ingresso; long: Gruppo; short: Gruppo }[], titoliDelGiorno: number, desk: string | undefined, scelto?: string): void {
  const giorno = q.giorni[0]!;
  const costo = q.peso * COSTO_PER_OPERAZIONE;
  const virgola = (x: number, cifre = 1) => segno(x, cifre).replace(".", ",");
  console.log(`LA GIORNATA DEL ${giorno} — ${desk === "nasdaq" ? "desk del Nasdaq" : "desk di Milano"} — tutte le regole dello studio, COL SENNO DI POI — SIMULAZIONE`);
  console.log(`Titoli con i prezzi di questa giornata: ${titoliDelGiorno} su ${q.regole.titoli.length}. Capitale ${q.regole.limiti.capitale.toFixed(0)}, ${q.regole.limiti.posizioniAperte} posizioni alla volta, ${q.peso.toFixed(0)} per posizione.`);
  console.log(`Costi: a ogni operazione tolgo ${costo.toFixed(2)} (lo 0,1% dell'importo): è una stima minima, le commissioni della banca sono in più.`);
  const mosse = q.mossaPrima;
  if (mosse.length) {
    const media = (mosse.reduce((t, x) => t + x, 0) / mosse.length) * 100;
    console.log(`Il mercato: dall'apertura alla chiusura i titoli hanno fatto in media ${virgola(media, 2)}%; ${mosse.filter((x) => x > 0).length} saliti, ${mosse.filter((x) => x < 0).length} scesi.`);
  }
  const { fuso, chiusura } = q.regole.orari;
  if (giornoLocale(Date.now(), fuso) === giorno && minutiLocali(Date.now(), fuso) < chiusura) {
    console.log("ATTENZIONE: la giornata non è finita. Le posizioni ancora aperte sono contate all'ultimo prezzo arrivato.");
  }
  console.log();

  const adesso = conta(attuali, inOrdine(attuali), attuali.map((_, p) => p), 0, q);
  console.log("1) LE REGOLE DI ADESSO, COL SÌ A TUTTO");
  console.log(`   operazioni ${adesso.operazioni}, vinte ${adesso.vinte}; lordo ${segno(adesso.totale)}, netto ${segno(adesso.netto)}; dentro in media ${Math.round(adesso.minutiMedi)} minuti.`);
  console.log("   (Può differire di poco da «bun ricerca/verifica.ts», che parte dai segnali scritti nel registro della prova.)");
  const nonRifatte = q.regole.regole.filter((r) => r.uscita !== null && usaPosizione(r.uscita) && minutiDellUscita(r.uscita) === null);
  if (nonRifatte.length) console.log(`   ATTENZIONE: ${nonRifatte.map((r) => r.nome).join(", ")} usa una riga «uscita» che parla della posizione, e qui non si rifà: per quella guarda «bun ricerca/verifica.ts».`);
  console.log();

  type Modo = "insieme" | "long" | "short";
  const righe: { nome: string; uscita: Uscita; modo: Modo; conto: Conto }[] = [];
  for (const c of candidate) {
    const coppia = [c.long, c.short];
    const ordine = inOrdine(coppia);
    USCITE.forEach((u, k) => {
      for (const [modo, quali] of [["insieme", [0, 1]], ["long", [0]], ["short", [1]]] as [Modo, number[]][]) righe.push({ nome: c.ingresso.nome, uscita: u, modo, conto: conta(coppia, ordine, quali, k, q) });
    });
  }
  const conOperazioni = righe.filter((r) => r.conto.operazioni > 0);
  console.log(`2) TUTTE LE PROVE: ${INGRESSI.length} modi di entrare per ${USCITE.length} modi di uscire, long e short insieme oppure da soli = ${righe.length}`);
  console.log(`   Fanno almeno un'operazione ${conOperazioni.length}. Chiudono sopra zero al netto ${conOperazioni.filter((r) => r.conto.netto > 0).length} (al lordo ${conOperazioni.filter((r) => r.conto.totale > 0).length}).`);
  console.log();

  // Le uscite messe insieme su tutti gli ingressi: un numero fatto di tante prove dipende meno dal caso di una prova sola.
  console.log("3) LE USCITE, IN MEDIA SU TUTTI I MODI DI ENTRARE (che tipo di uscita ha funzionato oggi)");
  console.log("   uscita  prove sopra zero   netto medio  minuti dentro   l'uscita");
  const perUscita = USCITE.map((u) => {
    const sue = conOperazioni.filter((r) => r.uscita === u);
    const operazioni = sue.reduce((t, r) => t + r.conto.operazioni, 0);
    return {
      u,
      sue,
      netto: sue.length ? sue.reduce((t, r) => t + r.conto.netto, 0) / sue.length : 0,
      minuti: operazioni ? sue.reduce((t, r) => t + r.conto.minutiMedi * r.conto.operazioni, 0) / operazioni : 0,
    };
  }).sort((x, y) => y.netto - x.netto);
  for (const x of perUscita) {
    console.log(`   ${x.u.codice.padEnd(6)} ${`${x.sue.filter((r) => r.conto.netto > 0).length} su ${x.sue.length}`.padStart(16)} ${segno(x.netto).padStart(13)} ${String(Math.round(x.minuti)).padStart(14)}   ${x.u.nome}`);
  }
  console.log();

  const MINIME = 3;
  const INTESTA = "   ingresso              usc  modo      oper. vinte     lordo     netto  minuti dentro   senza limiti";
  const riga = (r: (typeof righe)[number]) => {
    const c = r.conto;
    return `   ${r.nome.padEnd(21)} ${r.uscita.codice.padEnd(4)} ${r.modo.padEnd(8)} ${String(c.operazioni).padStart(6)} ${String(c.vinte).padStart(5)} ${segno(c.totale).padStart(9)} ${segno(c.netto).padStart(9)} ${String(Math.round(c.minutiMedi)).padStart(14)} ${segno(c.tuttiPrima[0] * c.segnali).padStart(14)}`;
  };
  const adatte = conOperazioni.filter((r) => r.conto.operazioni >= MINIME).sort((x, y) => y.conto.netto - x.conto.netto);
  console.log(`4) LE DIECI MIGLIORI DI OGGI (almeno ${MINIME} operazioni; «senza limiti»: ogni segnale col suo posto, tolti i costi)`);
  console.log("   Se «senza limiti» è molto più basso di «netto», il buon risultato l'ha fatto il caso: quali segnali hanno trovato il posto libero.");
  console.log(INTESTA);
  for (const r of adatte.slice(0, 10)) console.log(riga(r));
  console.log();
  const brevi = adatte.filter((r) => r.conto.minutiMedi <= MINUTI_POCHI);
  console.log(`5) LE DIECI MIGLIORI TRA QUELLE CHE STANNO DENTRO POCO (in media al massimo ${MINUTI_POCHI} minuti, almeno ${MINIME} operazioni)`);
  if (brevi.length) {
    console.log(INTESTA);
    for (const r of brevi.slice(0, 10)) console.log(riga(r));
    console.log(`   Di queste ${brevi.length} prove brevi, ${brevi.filter((r) => r.conto.netto > 0).length} chiudono sopra zero al netto (al lordo ${brevi.filter((r) => r.conto.totale > 0).length}).`);
  } else console.log("   Nessuna.");
  console.log();
  if (scelto) {
    const idea = INGRESSI.find((i) => i.nome === scelto)!.idea;
    console.log(`6) L'INGRESSO «${scelto}» CON TUTTE LE USCITE: ${idea}`);
    console.log("   uscita      long e short insieme          solo long              solo short");
    console.log("              oper.    netto  minuti    oper.    netto  minuti    oper.    netto  minuti");
    const cella = (c: Conto) => `${String(c.operazioni).padStart(5)} ${segno(c.netto).padStart(8)} ${String(Math.round(c.minutiMedi)).padStart(7)}`;
    for (const u of USCITE) {
      const del = (modo: Modo) => righe.find((r) => r.nome === scelto && r.uscita === u && r.modo === modo)!.conto;
      console.log(`   ${u.codice.padEnd(6)} ${cella(del("insieme"))}  ${cella(del("long"))}  ${cella(del("short"))}`);
    }
    console.log("   Le uscite sono quelle della parte 3. Long e short insieme si dividono gli stessi posti: per questo il totale non è la somma.");
    console.log();
  }
  console.log(`Come leggere: è UNA giornata sola, e tra ${righe.length} tentativi qualcuno va bene per forza, come chi indovina cinque teste di fila.`);
  console.log("Non serve a scegliere una regola da mettere in REGOLE.md: serve a vedere che tipo di uscita ha funzionato oggi e quanto si restava dentro.");
  console.log(`Per scegliere servono tante giornate: bun ricerca/studio.ts${desk ? ` ${desk}` : ""}`);
  console.log("È una SIMULAZIONE: prezzi veri, operazioni finte.");
}

if (import.meta.main) {
  const argomenti = process.argv.slice(2);
  const desk = argomenti.find((x) => x === "nasdaq");
  const giornata = argomenti.find((x) => /^\d{4}-\d{2}-\d{2}$/.test(x));
  const scelto = argomenti.find((x) => INGRESSI.some((i) => i.nome === x));
  if (argomenti.some((x) => x !== desk && x !== giornata && x !== scelto) || (scelto && !giornata)) {
    console.error(
      [
        "Uso: bun ricerca/studio.ts [nasdaq] [AAAA-MM-GG [ingresso]]",
        "  con una data guarda solo quella giornata (anche oggi, dai prezzi della prova automatica);",
        `  con la data e un ingresso mostra anche quell'ingresso con tutte le uscite. Ingressi: ${INGRESSI.map((i) => i.nome).join(", ")}`,
      ].join("\n"),
    );
    process.exit(1);
  }
  if (desk) Object.assign(process.env, ambienteNasdaq(process.env));
  const regole = caricaRegole();
  const cartella = dirBarre();
  const righe: string[] = [];
  const di = (riga = "") => {
    console.log(riga);
    righe.push(riga);
  };

  // Le giornate sono le stesse della prova storica del desk: sedute finite, con le barre di tutti i titoli.
  process.stderr.write(`Leggo i prezzi di ${regole.titoli.length} titoli in ${cartella}…\n`);
  const fonte = new FonteSalvata(cartella);
  const giorni = giornata ? [giornata] : giornateComplete(fonte, regole, new Date());
  if (giorni.length < 5 && !giornata) {
    console.error(
      [
        `In ${cartella} ci sono solo ${giorni.length} giornate complete: troppo poche per uno studio. Prima «bun run${desk ? ` ${desk}` : ""} scarica».`,
        "(Per Milano la fonte non ha lo storico al minuto: le giornate si aggiungono una al giorno, con la prova automatica accesa.)",
        `Intanto si può guardare una giornata sola: bun ricerca/studio.ts${desk ? ` ${desk}` : ""} AAAA-MM-GG`,
      ].join("\n"),
    );
    process.exit(1);
  }
  const base = regole.limiti.capitale;
  const q: Quadro = {
    regole,
    giorni,
    indiceGiorno: new Map(giorni.map((g, i) => [g, i])),
    costo: valoreDi(regole.limiti.costoOperazione, base),
    peso: valoreDi(regole.limiti.pesoPosizione, base),
    mossaPrima: [],
    mossaSeconda: [],
  };
  const taglio = Math.round(giorni.length * QUOTA_PRIMA_PARTE);

  // Le regole di adesso, con le loro formule di stop e obiettivo, più tutte le candidate.
  const conUscita = regole.regole.filter((r) => r.uscita !== null && usaPosizione(r.uscita) && minutiDellUscita(r.uscita) === null);
  const attuali: Gruppo[] = regole.regole.map((r) => ({
    nome: r.nome,
    verso: r.verso,
    ingresso: r.ingresso,
    uscite: [{ stop: r.stop, obiettivo: r.obiettivo, minuti: minutiDellUscita(r.uscita), se: r.uscita !== null && !usaPosizione(r.uscita) ? r.uscita : null }],
    segnali: vuoti(1, true),
  }));
  const candidate: { ingresso: Ingresso; long: Gruppo; short: Gruppo }[] = INGRESSI.map((ingresso) => ({
    ingresso,
    long: gruppoDi(ingresso.nome, "long", ingresso.long, USCITE),
    short: gruppoDi(ingresso.nome, "short", ingresso.short, USCITE),
  }));
  const tutti = [...attuali, ...candidate.flatMap((c) => [c.long, c.short])];

  const inizio = Date.now();
  let titoliDelGiorno = 0;
  regole.titoli.forEach((titolo, n) => {
    const barre = giornata ? barreFinoA(fonte, titolo, giornata, regole.orari.fuso) : fonte.tutte(titolo);
    if (giornata && barre.some((b) => giornoLocale(b.t, regole.orari.fuso) === giornata)) titoliDelGiorno++;
    studiaTitolo(q, n, barre, tutti);
    if ((n + 1) % 10 === 0 || n + 1 === regole.titoli.length) process.stderr.write(`  ${n + 1} titoli su ${regole.titoli.length} (${Math.round((Date.now() - inizio) / 1000)} secondi)\n`);
  });
  if (giornata) {
    if (!titoliDelGiorno) {
      console.error(`Non trovo i prezzi del ${giornata}: né in ${cartella} né nella prova automatica di oggi.`);
      process.exit(1);
    }
    fotografia(q, attuali, candidate, titoliDelGiorno, desk, scelto);
    process.exit(0);
  }

  di(`STUDIO DELLE REGOLE — ${desk === "nasdaq" ? "desk del Nasdaq" : "desk di Milano"} — SIMULAZIONE sul passato`);
  di(`${giorni.length} giornate, dal ${giorni[0]} al ${giorni.at(-1)}; ${regole.titoli.length} titoli; capitale ${base.toFixed(0)}, ${regole.limiti.posizioniAperte} posizioni alla volta, ${q.peso.toFixed(0)} per posizione.`);
  di(`Prima parte (dove si sceglie): dal ${giorni[0]} al ${giorni[taglio - 1]}. Seconda parte (dove si controlla): dal ${giorni[taglio]} al ${giorni.at(-1)}.`);
  const mediaDi = (xs: number[]) => (xs.length ? (xs.reduce((t, x) => t + x, 0) / xs.length) * 100 : 0);
  const mercatoPrima = mediaDi(q.mossaPrima);
  const mercatoSeconda = mediaDi(q.mossaSeconda);
  di(`Intanto i titoli, in media: ${segno(mercatoPrima, 1)}% nella prima parte, ${segno(mercatoSeconda, 1)}% nella seconda.`);
  di();

  // 1. Le regole di adesso, e il confronto col desk.
  const adesso = conta(attuali, inOrdine(attuali), attuali.map((_, p) => p), 0, q, true);
  di("1) LE REGOLE DI ADESSO, RIFATTE DA QUESTO STUDIO");
  di(`   operazioni ${adesso.operazioni}, risultato ${segno(adesso.totale)} (prima parte ${segno(adesso.prima)}, seconda ${segno(adesso.seconda)}); segnali visti ${adesso.visti}.`);
  const delDesk = ultimaProvaDelDesk(q);
  if (conUscita.length) di(`   ATTENZIONE: ${conUscita.map((r) => r.nome).join(", ")} usa una riga «uscita» che parla della posizione, e questo studio non la rifà: qui il confronto col desk non vale.`);
  if (delDesk) {
    const uguali = adesso.presi.filter((p) => delDesk.chiavi.has(`${regole.titoli[p.titolo]} ${p.tick}`)).length;
    di(`   L'ultima prova storica del desk: operazioni ${delDesk.operazioni}, risultato ${segno(delDesk.totale)}, segnali ${delDesk.segnali}.`);
    di(`   Operazioni identiche (stesso titolo, stesso minuto): ${uguali} su ${delDesk.operazioni}.`);
  } else di("   (Non trovo l'ultima prova storica del desk su queste giornate: il confronto salta.)");
  di();
  di("   Dove nascono guadagni e perdite, con le regole di adesso (operazioni prese col limite di posizioni):");
  di("   quando si entra            long: quante  risultato     short: quante  risultato");
  for (const [nome, da, a] of FASCE) {
    const dentro = adesso.presi.filter((p) => p.minutiDaApertura >= da && p.minutiDaApertura < a);
    const l = dentro.filter((p) => p.verso === "long");
    const s = dentro.filter((p) => p.verso === "short");
    const tot = (xs: typeof dentro) => segno(cent(xs.reduce((x, p) => x + p.risultato, 0))).padStart(9);
    di(`   ${nome.padEnd(24)} ${String(l.length).padStart(12)}  ${tot(l)}  ${String(s.length).padStart(15)}  ${tot(s)}`);
  }
  di("   come si esce               quante  risultato  media");
  for (const motivo of ["obiettivo", "stop", "regola", "chiusura"]) {
    const dentro = adesso.presi.filter((p) => p.motivo === motivo);
    const tot = cent(dentro.reduce((x, p) => x + p.risultato, 0));
    di(`   ${motivo.padEnd(24)} ${String(dentro.length).padStart(8)}  ${segno(tot).padStart(9)}  ${dentro.length ? segno(tot / dentro.length).padStart(5) : ""}`);
  }
  di();

  // 2. Le candidate: ogni modo di entrare con ogni modo di uscire, long e short insieme, solo long, solo short.
  type Modo = "insieme" | "long" | "short";
  interface Riga { nome: string; uscita: string; modo: Modo; conto: Conto }
  const classifica: Riga[] = [];
  const perChiave = new Map<string, Conto>();
  const appendice: string[] = [];
  const somma = (xs: number[]) => cent(xs.reduce((t, x) => t + x, 0));
  const nettoPrima = (c: Conto) => somma(c.nettoPerGiorno.slice(0, taglio));
  const nettoSeconda = (c: Conto) => somma(c.nettoPerGiorno.slice(taglio));
  const forzaPrima = (c: Conto) => tStudent(c.nettoPerGiorno.slice(0, taglio));
  const forzaSeconda = (c: Conto) => tStudent(c.nettoPerGiorno.slice(taglio));
  const inizioConti = Date.now();
  for (const c of candidate) {
    const coppia = [c.long, c.short];
    const ordine = inOrdine(coppia);
    USCITE.forEach((u, k) => {
      const conti: [Modo, Conto][] = [
        ["insieme", conta(coppia, ordine, [0, 1], k, q)],
        ["long", conta(coppia, ordine, [0], k, q)],
        ["short", conta(coppia, ordine, [1], k, q)],
      ];
      for (const [modo, conto] of conti) {
        classifica.push({ nome: c.ingresso.nome, uscita: u.codice, modo, conto });
        perChiave.set(`${c.ingresso.nome} ${u.codice} ${modo}`, conto);
        appendice.push(
          `   ${c.ingresso.nome.padEnd(21)} ${u.codice.padEnd(3)} ${modo.padEnd(8)} ${String(conto.segnali).padStart(8)} ${segno(conto.tuttiPrima[0]).padStart(7)} (${segno(conto.tuttiPrima[1], 1).padStart(5)}) ${segno(conto.tuttiSeconda[0]).padStart(7)} (${segno(conto.tuttiSeconda[1], 1).padStart(5)}) | ${String(conto.operazioni).padStart(6)} ${(conto.operazioni ? `${Math.round((conto.vinte / conto.operazioni) * 100)}%` : "-").padStart(5)} ${segno(conto.totale).padStart(9)} ${segno(conto.netto).padStart(9)} ${segno(nettoPrima(conto)).padStart(9)} ${segno(nettoSeconda(conto)).padStart(9)} ${conto.discesa.toFixed(0).padStart(8)}`,
        );
      }
    });
  }
  process.stderr.write(`  conti fatti (${Math.round((Date.now() - inizioConti) / 1000)} secondi)\n`);

  const costo = q.peso * COSTO_PER_OPERAZIONE;
  di(`2) LE CANDIDATE: ${INGRESSI.length} modi di entrare per ${USCITE.length} modi di uscire, long e short insieme oppure da soli = ${classifica.length} prove`);
  di(`   I numeri sono il risultato NETTO di tutto il periodo, col limite di posizioni del desk: a ogni operazione tolgo ${costo.toFixed(2)},`);
  di("   una stima minima di quello che costa dal vero. L'asterisco vuol dire: sopra zero sia nella prima parte sia nella seconda.");
  di();
  di("   I modi di uscire:");
  for (const u of USCITE) di(`     ${u.codice}  ${u.nome}`);
  di();
  const META = Math.ceil(USCITE.length / 2);
  const cella = (c: Conto) => (c.operazioni ? `${segno(c.netto, 0).padStart(6)}${nettoPrima(c) > 0 && nettoSeconda(c) > 0 ? "*" : " "}` : "     - ");
  const tabella = (titolo: string, modo: Modo) => {
    di(`   ${titolo}`);
    for (const blocco of [USCITE.slice(0, META), USCITE.slice(META)]) {
      di(`   ${"".padEnd(21)}${blocco.map((u) => `${u.codice.padStart(6)} `).join("")}`);
      for (const c of candidate) di(`   ${c.ingresso.nome.padEnd(21)}${blocco.map((u) => cella(perChiave.get(`${c.ingresso.nome} ${u.codice} ${modo}`)!)).join("")}`);
      di();
    }
  };
  tabella("LONG E SHORT INSIEME", "insieme");
  tabella("SOLO LONG", "long");
  tabella("SOLO SHORT", "short");

  // 3. La scelta: si guarda SOLO la prima parte, tolti i costi minimi; la seconda dice se la scelta regge.
  di("3) LE MIGLIORI NELLA PRIMA PARTE, E COME SONO ANDATE NELLA SECONDA (che non è servita a sceglierle)");
  di("   Si tengono solo le prove con almeno 40 operazioni nella prima parte. Una regola buona resta positiva anche nella seconda.");
  di("   «Forza», tra parentesi: sopra 2 è difficile che sia un caso, sotto 1 è rumore. «Lordo» è il numero che mostra il desk.");
  const adatte = classifica.filter((r) => r.conto.operazioniPrima >= 40);
  const scelte = [...adatte].sort((x, y) => forzaPrima(y.conto) - forzaPrima(x.conto)).slice(0, 15);
  const rigaScelta = (nome: string, uscita: string, modo: string, c: Conto) =>
    `   ${nome.padEnd(21)} ${uscita.padEnd(3)}  ${modo.padEnd(8)} ${segno(nettoPrima(c)).padStart(8)} (${segno(forzaPrima(c), 1)})  ${segno(nettoSeconda(c)).padStart(8)} (${segno(forzaSeconda(c), 1)})  ${segno(c.netto).padStart(8)}  ${segno(c.totale).padStart(8)}  ${String(c.operazioni).padStart(5)}  ${(c.operazioni ? segno(c.totale / c.operazioni) : "").padStart(6)}  ${segno(c.peggiore).padStart(8)}  ${Math.round(c.minutiMedi).toString().padStart(6)}`;
  const INTESTAZIONE = "   ingresso              usc  modo      prima (forza)   seconda (forza)     netto     lordo  oper.  €/oper.  giorno peggiore  minuti dentro";
  di(INTESTAZIONE);
  for (const r of scelte) di(rigaScelta(r.nome, r.uscita, r.modo, r.conto));
  di(rigaScelta("LE REGOLE DI ADESSO", "", "", adesso));
  di();
  di(`   Delle ${scelte.length} migliori della prima parte, ${scelte.filter((r) => nettoSeconda(r.conto) > 0).length} restano positive nella seconda. In tutto il periodo ${classifica.filter((r) => r.conto.netto > 0).length} prove su ${classifica.length} chiudono sopra zero al netto (al lordo ${classifica.filter((r) => r.conto.totale > 0).length}).`);
  di();
  // La prova del nove: se una regola buona fosse buona davvero, chi va bene nella prima parte andrebbe bene anche
  // nella seconda più spesso di chi nella prima va male.
  di("   La prova del nove — chi guadagna nella prima parte guadagna anche nella seconda più spesso di chi nella prima perde?");
  for (const [nome, modo] of [["long e short insieme", "insieme"], ["solo long", "long"], ["solo short", "short"]] as [string, Modo][]) {
    const delModo = adatte.filter((r) => r.modo === modo);
    const su = delModo.filter((r) => nettoPrima(r.conto) > 0);
    const giu = delModo.filter((r) => nettoPrima(r.conto) <= 0);
    const quota = (xs: Riga[]) => {
      const bene = xs.filter((r) => nettoSeconda(r.conto) > 0).length;
      return xs.length ? `${bene} su ${xs.length} (${Math.round((bene / xs.length) * 100)}%)` : "nessuna";
    };
    di(`   ${nome.padEnd(21)} chi guadagna nella prima: nella seconda guadagna ${quota(su).padEnd(18)} | chi perde nella prima: nella seconda guadagna ${quota(giu)}`);
  }
  di("   Se le due percentuali si somigliano, andare bene nella prima parte non dice niente sulla seconda.");
  di();

  // 4. Tutti i segnali, senza limite di posizioni: molti più dati, quindi meno caso.
  di("4) TUTTI I SEGNALI, SENZA LIMITE DI POSIZIONI (molti più dati: se un vantaggio c'è, qui si vede meglio)");
  di("   Le dieci più solide nella prima parte, e la seconda. «€/segn.» è la media per segnale, tolti i costi minimi.");
  di("   ingresso              usc  modo      segnali   prima: €/segn. (forza)   seconda: €/segn. (forza)");
  const solide = classifica
    .filter((r) => r.conto.segnali >= 300)
    .sort((x, y) => y.conto.tuttiPrima[1] - x.conto.tuttiPrima[1])
    .slice(0, 10);
  for (const r of solide) {
    const c = r.conto;
    di(`   ${r.nome.padEnd(21)} ${r.uscita.padEnd(3)}  ${r.modo.padEnd(8)} ${String(c.segnali).padStart(8)}   ${segno(c.tuttiPrima[0]).padStart(13)} (${segno(c.tuttiPrima[1], 1)})   ${segno(c.tuttiSeconda[0]).padStart(15)} (${segno(c.tuttiSeconda[1], 1)})`);
  }
  di(`   Delle ${solide.length}, nella seconda parte restano sopra zero ${solide.filter((r) => r.conto.tuttiSeconda[0] > 0).length}; con forza almeno 2 ${solide.filter((r) => r.conto.tuttiSeconda[1] >= 2).length}.`);
  di();

  // 5. Col senno di poi: solo per curiosità.
  di(`5) COL SENNO DI POI: le cinque che hanno chiuso meglio in tutto il periodo`);
  di(`   NON è una prova: tra ${classifica.length} tentativi qualcuno va bene per forza, come chi indovina cinque teste di fila lanciando una moneta.`);
  di(INTESTAZIONE);
  for (const r of [...adatte].sort((x, y) => y.conto.netto - x.conto.netto).slice(0, 5)) di(rigaScelta(r.nome, r.uscita, r.modo, r.conto));
  di();

  // 6. Per chi vuole restare dentro poco: le stesse prove, tenendo solo quelle che in media escono presto.
  const giorniDiControllo = giorni.length - taglio;
  const brevi = adatte.filter((r) => r.conto.minutiMedi <= MINUTI_POCHI);
  di(`6) SE VUOI STARE DENTRO POCO: solo le prove che restano dentro in media al massimo ${MINUTI_POCHI} minuti`);
  di(`   Sono ${brevi.length} delle ${adatte.length} prove con almeno 40 operazioni nella prima parte. Uscire presto vuol dire fare più operazioni,`);
  di(`   e ognuna paga i suoi costi: per questo qui conta soprattutto il netto. Le regole di adesso restano dentro in media ${Math.round(adesso.minutiMedi)} minuti.`);
  const scelteBrevi = [...brevi].sort((x, y) => forzaPrima(y.conto) - forzaPrima(x.conto)).slice(0, 10);
  if (scelteBrevi.length) {
    di(INTESTAZIONE);
    for (const r of scelteBrevi) di(rigaScelta(r.nome, r.uscita, r.modo, r.conto));
    di(`   Delle ${scelteBrevi.length} migliori della prima parte, ${scelteBrevi.filter((r) => nettoSeconda(r.conto) > 0).length} restano positive nella seconda. In tutto il periodo ${brevi.filter((r) => r.conto.netto > 0).length} su ${brevi.length} chiudono sopra zero al netto (al lordo ${brevi.filter((r) => r.conto.totale > 0).length}).`);
    // Stessa regola del verdetto qui sotto, ma basta stare sopra zero: le regole di adesso non stanno dentro poco.
    const reggeBreve = scelteBrevi.slice(0, 5).find((r) => nettoSeconda(r.conto) > 0 && forzaSeconda(r.conto) >= 2 && r.conto.netto > 0);
    if (giorniDiControllo < GIORNI_MINIMI_DI_CONTROLLO) di("   Il controllo non si può fare: la seconda parte ha troppe poche giornate (vedi il verdetto).");
    else if (reggeBreve) {
      di(`   Regge il controllo «${reggeBreve.nome}» con l'uscita ${reggeBreve.uscita} (${reggeBreve.modo}): netto ${segno(reggeBreve.conto.netto)}, dentro in media ${Math.round(reggeBreve.conto.minutiMedi)} minuti.`);
      di(`   Per metterla nelle regole: bun ricerca/metti.ts ${desk ? `${desk} ` : ""}${reggeBreve.nome} ${reggeBreve.uscita} ${reggeBreve.modo}`);
    } else di("   Nessuna delle prime cinque regge il controllo (nella seconda parte positiva con forza almeno 2, e sopra zero in tutto il periodo).");
  } else di("   Nessuna: tra le prove provate, nessuna resta dentro così poco.");
  di();

  // Il verdetto segue una regola fissata prima di guardare i numeri: tra le prime cinque della prima parte, la prima che
  // nella seconda resta positiva con solidità e che in tutto il periodo batte le regole di adesso. Con tante prove la
  // solidità chiesta è alta (forza 2): più cose si provano, più è facile che una passi per caso.
  const regge = scelte.slice(0, 5).find((r) => nettoSeconda(r.conto) > 0 && forzaSeconda(r.conto) >= 2 && r.conto.netto > Math.max(0, adesso.netto));
  if (giorniDiControllo < GIORNI_MINIMI_DI_CONTROLLO) {
    di(`VERDETTO: non si può dare. La seconda parte ha solo ${giorniDiControllo} giornate, ne servono almeno ${GIORNI_MINIMI_DI_CONTROLLO} per distinguere una regola buona da un caso.`);
    di(`   Per avere più giornate: bun run${desk ? ` ${desk}` : ""} scarica`);
  } else if (regge) {
    di(`VERDETTO: regge il controllo «${regge.nome}» con l'uscita ${regge.uscita} (${regge.modo}): netto ${segno(regge.conto.netto)} in tutto il periodo, contro ${segno(adesso.netto)} delle regole di adesso.`);
    di(`   L'idea: ${INGRESSI.find((i) => i.nome === regge.nome)!.idea}. L'uscita: ${USCITE.find((u) => u.codice === regge.uscita)!.nome}.`);
    const mercato = regge.modo === "short" ? -mercatoSeconda : mercatoSeconda;
    if (regge.modo !== "insieme" && mercato > 1) di(`   ATTENZIONE: è una regola solo ${regge.modo}, e nella seconda parte i titoli sono ${regge.modo === "short" ? "scesi" : "saliti"} in media del ${Math.abs(mercatoSeconda).toFixed(1)}%: una parte del risultato è il mercato, non la regola.`);
    di(`   Per metterla nelle regole: bun ricerca/metti.ts ${desk ? `${desk} ` : ""}${regge.nome} ${regge.uscita} ${regge.modo}`);
    di("   «Regge il controllo» vuol dire che ha passato questa prova sul passato, non che guadagnerà domani.");
  } else {
    di("VERDETTO: nessuna delle prime cinque regge il controllo (nella seconda parte positiva con forza almeno 2, e meglio delle regole di adesso).");
    di("   Vuol dire che su questi prezzi non c'è una regola, tra quelle provate, di cui fidarsi più delle altre.");
  }
  di();
  di("Come leggere: il desk non conta commissioni né differenza tra prezzo di acquisto e di vendita; il «netto» qui sopra toglie solo una stima minima.");
  di("È una SIMULAZIONE sul passato: non dice come andrà domani.");

  righe.push(
    "",
    "APPENDICE: TUTTE LE PROVE, UNA PER RIGA",
    "   «tutti i segnali»: media per segnale e forza senza limite di posizioni, tolti i costi minimi, nella prima e nella seconda parte.",
    "   Il resto è col limite di posizioni del desk.",
    "   ingresso              usc modo      segnali  tutti i segnali: prima  seconda         |  oper. vinte     lordo     netto     prima   seconda  discesa",
    ...appendice,
  );
  const dove = join(casaDesk(), "studio.txt");
  mkdirSync(casaDesk(), { recursive: true });
  writeFileSync(dove, `${righe.join("\n")}\n`);
  writeFileSync(
    join(casaDesk(), "studio.json"),
    JSON.stringify(classifica.map((r) => ({ nome: r.nome, uscita: r.uscita, modo: r.modo, operazioni: r.conto.operazioni, totale: r.conto.totale, prima: r.conto.prima, seconda: r.conto.seconda, perGiorno: r.conto.perGiorno.map(cent) }))),
  );
  process.stderr.write(`\nLo stesso testo è in ${dove}\n`);
}
