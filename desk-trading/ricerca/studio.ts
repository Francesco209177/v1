// Lo studio delle regole. NON fa parte del desk e non lo cambia: legge i prezzi salvati e REGOLE.md, e basta.
//
//   bun ricerca/studio.ts            (desk di Milano)
//   bun ricerca/studio.ts nasdaq     (desk del Nasdaq)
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
//
// È uno studio sul passato: più regole si provano, più è facile che una sembri buona per caso. Per questo ogni riga
// è divisa in «prima parte» (dove si sceglie) e «seconda parte» (dove si controlla).
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { valoreDi } from "../src/controllore.ts";
import { leggiEspressione, type Nodo, usaPosizione, Valutatore } from "../src/espressioni.ts";
import { ambienteNasdaq } from "../src/nasdaq.ts";
import { giornoLocale, minutiLocali } from "../src/orologio.ts";
import { ambienteDi, casaDesk, dirBarre, dirEventi, fileSimulato } from "../src/percorsi.ts";
import { FonteSalvata, segnaSospette } from "../src/prezzi.ts";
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
/** Una stima MINIMA di quanto costa dal vero un'operazione (entrata più uscita): lo 0,1% dell'importo, cioè la sola
 *  differenza tra prezzo di acquisto e di vendita sui titoli più scambiati. Le commissioni della banca sono in più. */
const COSTO_PER_OPERAZIONE = 0.001;

const cent = (x: number) => Math.round(x * 100) / 100;
const segno = (x: number, cifre = 2) => `${x >= 0 ? "+" : ""}${x.toFixed(cifre)}`;

// ---------------------------------------------------------------------------------------------------------------
// Che cosa si prova: una «prova» è un insieme di regole (una long, una short, o tutte e due) con le sue uscite.

interface Segnali {
  /** una riga per segnale: quando (il minuto in cui il desk lo vede), su che titolo, in che giornata */
  tick: number[];
  titolo: number[];
  giorno: number[];
  minutiDaApertura: number[];
  /** per ogni uscita provata: risultato in soldi (NaN se non ci sta nemmeno un pezzo), minuto d'uscita, motivo */
  esito: { risultato: number[]; esce: number[]; motivo: string[] }[];
}

const vuoti = (quanteUscite: number): Segnali => ({
  tick: [],
  titolo: [],
  giorno: [],
  minutiDaApertura: [],
  esito: Array.from({ length: quanteUscite }, () => ({ risultato: [], esce: [], motivo: [] })),
});

/** Una regola d'ingresso con tutte le uscite che le si provano accanto. */
interface Gruppo {
  nome: string;
  verso: Verso;
  ingresso: Nodo;
  uscite: { stop: Nodo | number; obiettivo: Nodo | number | null; minuti: number | null }[];
  segnali: Segnali;
}

function gruppoDi(nome: string, verso: Verso, formula: string, uscite: Uscita[]): Gruppo {
  return {
    nome,
    verso,
    ingresso: leggiEspressione(formula),
    uscite: uscite.map((u) => ({
      stop: Number(verso === "short" ? u.stopShort : u.stopLong),
      obiettivo: u.obiettivoLong === null ? null : Number(verso === "short" ? u.obiettivoShort : u.obiettivoLong),
      minuti: u.minuti,
    })),
    segnali: vuoti(uscite.length),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Un titolo alla volta: segnali e, per ogni segnale, come sarebbe finita con ogni uscita.

interface Quadro {
  regole: Regole;
  giorni: string[];
  indiceGiorno: Map<string, number>;
  costo: number;
  peso: number;
}

function studiaTitolo(q: Quadro, nTitolo: number, grezze: Barra[], gruppi: Gruppo[]): void {
  const { fuso, apertura, chiusura } = q.regole.orari;
  const giorniGrezzi = grezze.map((b) => giornoLocale(b.t, fuso));
  const sospette = segnaSospette(grezze, giorniGrezzi);
  // Come fa il tecnico: i minuti sospetti escono dalla storia, e in quei minuti non si decide niente.
  const barre = grezze.filter((_, i) => !sospette[i]);
  const giorno = giorniGrezzi.filter((_, i) => !sospette[i]);
  const inizi: number[] = [];
  for (let i = 0; i < barre.length; i++) if (i === 0 || giorno[i] !== giorno[i - 1]) inizi.push(i);

  for (let g = 0; g < inizi.length; g++) {
    const nGiorno = q.indiceGiorno.get(giorno[inizi[g]!]!);
    if (nGiorno === undefined) continue;
    // Due giornate di storia prima di quella che si guarda: bastano a tutte le medie e alla «chiusura di ieri».
    const da = inizi[Math.max(0, g - 2)]!;
    const a = inizi[g]!;
    const z = (inizi[g + 1] ?? barre.length) - 1;
    const finestra = barre.slice(da, z + 1);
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
        if (!(v.vero(gr.ingresso, i) && !v.vero(gr.ingresso, i - 1))) continue;
        const b = finestra[i]!;
        const prezzo = b.c;
        const dalle = b.t + MINUTO + RITARDO_TOCCO;
        const s = gr.segnali;
        s.tick.push(b.t + MINUTO);
        s.titolo.push(nTitolo);
        s.giorno.push(nGiorno);
        s.minutiDaApertura.push(ora[i]! + 1 - apertura);

        const livelli = gr.uscite.map((u) => {
          const stop = numero(u.stop, i, prezzo);
          const obiettivo = numero(u.obiettivo, i, prezzo);
          // Lo stop dalla parte sbagliata il controllore lo rifiuta: niente operazione.
          const valido = stop !== null && (short ? stop > prezzo : stop < prezzo);
          const pezzi = valido ? Math.min(Math.floor(q.costo / Math.abs(prezzo - stop!) + 1e-9), Math.floor(q.peso / prezzo + 1e-9)) : 0;
          return { stop: stop ?? 0, obiettivo, minuti: u.minuti, pezzi, fatto: pezzi < 1 };
        });
        livelli.forEach((l, k) => {
          if (l.fatto) {
            s.esito[k]!.risultato.push(Number.NaN);
            s.esito[k]!.esce.push(b.t + MINUTO);
            s.esito[k]!.motivo.push("niente");
          }
        });
        const chiudi = (k: number, prezzoUscita: number, quando: number, motivo: string) => {
          const l = livelli[k]!;
          l.fatto = true;
          s.esito[k]!.risultato.push(cent((short ? prezzo - prezzoUscita : prezzoUscita - prezzo) * l.pezzi));
          s.esito[k]!.esce.push(quando);
          s.esito[k]!.motivo.push(motivo);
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
                  : l.minuti !== null && (x.t + MINUTO - dalle) / MINUTO >= l.minuti
                    ? "tempo"
                    : null;
            if (motivo) {
              chiudi(k, x.c, x.t + MINUTO, motivo);
              aperte--;
            }
          }
        }
        for (let k = 0; k < livelli.length; k++) if (!livelli[k]!.fatto) chiudi(k, finestra[Math.max(fine, i)]!.c, tickChiusura, "chiusura");
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// I conti: senza limite di posizioni (tutti i segnali) e col limite del desk (chi arriva prima prende il posto).

interface Conto {
  segnali: number;
  mediaPerSegnale: number;
  /** quanto è solida la media: media delle medie giornaliere divisa per il suo errore (sopra 2 comincia a contare) */
  forza: number;
  operazioni: number;
  vinte: number;
  totale: number;
  prima: number;
  seconda: number;
  peggiore: number;
  discesa: number;
  perGiorno: number[];
  /** lo stesso, tolta la stima minima dei costi */
  nettoPerGiorno: number[];
  netto: number;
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
function inOrdine(gruppi: Gruppo[]): Ordine {
  const ordine: Ordine = [];
  gruppi.forEach((g, p) => {
    for (let i = 0; i < g.segnali.tick.length; i++) ordine.push({ p, i });
  });
  return ordine.sort((x, y) => {
    const sx = gruppi[x.p]!.segnali;
    const sy = gruppi[y.p]!.segnali;
    return sx.tick[x.i]! - sy.tick[y.i]! || sx.titolo[x.i]! - sy.titolo[y.i]! || x.p - y.p;
  });
}

/** `gruppi` e `ordine` vanno insieme; `quali` dice quali regole contano stavolta (tutte, solo la long, solo la short). */
function conta(gruppi: Gruppo[], ordine: Ordine, quali: number[], uscita: number, q: Quadro, tieniPresi = false): Conto {
  const nGiorni = q.giorni.length;
  const taglio = Math.round(nGiorni * QUOTA_PRIMA_PARTE);
  // Tutti i segnali, senza limite: la media del giorno pesa uguale ogni giorno.
  const sommaGiorno = new Array<number>(nGiorni).fill(0);
  const quantiGiorno = new Array<number>(nGiorni).fill(0);
  let segnali = 0;
  let somma = 0;
  for (const p of quali) {
    const s = gruppi[p]!.segnali;
    const e = s.esito[uscita]!;
    for (let i = 0; i < s.tick.length; i++) {
      const r = e.risultato[i]!;
      if (Number.isNaN(r)) continue;
      segnali++;
      somma += r;
      sommaGiorno[s.giorno[i]!]! += r;
      quantiGiorno[s.giorno[i]!]!++;
    }
  }
  const medieGiorno = sommaGiorno.map((x, g) => (quantiGiorno[g]! ? x / quantiGiorno[g]! : null)).filter((x): x is number => x !== null);

  // Col limite: chi arriva prima prende il posto.
  const massimo = q.regole.limiti.posizioniAperte;
  let aperte: { libera: number; titolo: number }[] = [];
  const perGiorno = new Array<number>(nGiorni).fill(0);
  const operazioniGiorno = new Array<number>(nGiorni).fill(0);
  const motivi: Record<string, number> = {};
  const presi: Conto["presi"] = [];
  let operazioni = 0;
  let vinte = 0;
  let visti = 0;
  for (const { p, i } of ordine) {
    if (!quali.includes(p)) continue;
    const gruppo = gruppi[p]!;
    const s = gruppo.segnali;
    const e = s.esito[uscita]!;
    const tick = s.tick[i]!;
    aperte = aperte.filter((x) => x.libera > tick);
    // Su un titolo già in posizione il desk non cerca altri ingressi.
    if (aperte.some((x) => x.titolo === s.titolo[i])) continue;
    visti++;
    const r = e.risultato[i]!;
    if (Number.isNaN(r) || aperte.length >= massimo) continue;
    aperte.push({ libera: e.esce[i]! + POSTO_LIBERO_DOPO, titolo: s.titolo[i]! });
    operazioni++;
    if (r > 0) vinte++;
    perGiorno[s.giorno[i]!]! += r;
    operazioniGiorno[s.giorno[i]!]!++;
    motivi[e.motivo[i]!] = (motivi[e.motivo[i]!] ?? 0) + 1;
    if (tieniPresi) presi.push({ tick, titolo: s.titolo[i]!, verso: gruppo.verso, risultato: r, motivo: e.motivo[i]!, minutiDaApertura: s.minutiDaApertura[i]! });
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
  const nettoPerGiorno = perGiorno.map((x, g) => x - operazioniGiorno[g]! * q.peso * COSTO_PER_OPERAZIONE);
  return {
    segnali,
    mediaPerSegnale: segnali ? somma / segnali : 0,
    forza: tStudent(medieGiorno),
    operazioni,
    vinte,
    totale: tot(perGiorno),
    prima: tot(perGiorno.slice(0, taglio)),
    seconda: tot(perGiorno.slice(taglio)),
    peggiore: Math.min(0, ...perGiorno),
    discesa: cent(discesa),
    perGiorno,
    nettoPerGiorno,
    netto: tot(nettoPerGiorno),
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

if (import.meta.main) {
  const desk = process.argv[2];
  if (desk === "nasdaq") Object.assign(process.env, ambienteNasdaq(process.env));
  else if (desk) {
    console.error("Uso: bun ricerca/studio.ts [nasdaq]");
    process.exit(1);
  }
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
  const giorni = giornateComplete(fonte, regole, new Date());
  if (giorni.length < 5) {
    console.error(`In ${cartella} ci sono solo ${giorni.length} giornate complete: troppo poche per uno studio. Prima «bun run${desk ? ` ${desk}` : ""} scarica».`);
    process.exit(1);
  }
  const base = regole.limiti.capitale;
  const q: Quadro = {
    regole,
    giorni,
    indiceGiorno: new Map(giorni.map((g, i) => [g, i])),
    costo: valoreDi(regole.limiti.costoOperazione, base),
    peso: valoreDi(regole.limiti.pesoPosizione, base),
  };
  const taglio = Math.round(giorni.length * QUOTA_PRIMA_PARTE);

  // Le regole di adesso, con le loro formule di stop e obiettivo, più tutte le candidate.
  const conUscita = regole.regole.filter((r) => r.uscita !== null || usaPosizione(r.ingresso));
  const attuali: Gruppo[] = regole.regole.map((r) => ({
    nome: r.nome,
    verso: r.verso,
    ingresso: r.ingresso,
    uscite: [{ stop: r.stop, obiettivo: r.obiettivo, minuti: null }],
    segnali: vuoti(1),
  }));
  const candidate: { ingresso: Ingresso; long: Gruppo; short: Gruppo }[] = INGRESSI.map((ingresso) => ({
    ingresso,
    long: gruppoDi(ingresso.nome, "long", ingresso.long, USCITE),
    short: gruppoDi(ingresso.nome, "short", ingresso.short, USCITE),
  }));
  const tutti = [...attuali, ...candidate.flatMap((c) => [c.long, c.short])];

  const inizio = Date.now();
  regole.titoli.forEach((titolo, n) => {
    studiaTitolo(q, n, fonte.tutte(titolo), tutti);
    if ((n + 1) % 10 === 0 || n + 1 === regole.titoli.length) process.stderr.write(`  ${n + 1} titoli su ${regole.titoli.length} (${Math.round((Date.now() - inizio) / 1000)} secondi)\n`);
  });

  di(`STUDIO DELLE REGOLE — ${desk === "nasdaq" ? "desk del Nasdaq" : "desk di Milano"} — SIMULAZIONE sul passato`);
  di(`${giorni.length} giornate, dal ${giorni[0]} al ${giorni.at(-1)}; ${regole.titoli.length} titoli; capitale ${base.toFixed(0)}, ${regole.limiti.posizioniAperte} posizioni alla volta, ${q.peso.toFixed(0)} per posizione.`);
  di(`Prima parte (dove si sceglie): dal ${giorni[0]} al ${giorni[taglio - 1]}. Seconda parte (dove si controlla): dal ${giorni[taglio]} al ${giorni.at(-1)}.`);
  di();

  // 1. Le regole di adesso, e il confronto col desk.
  const adesso = conta(attuali, inOrdine(attuali), attuali.map((_, p) => p), 0, q, true);
  di("1) LE REGOLE DI ADESSO, RIFATTE DA QUESTO STUDIO");
  di(`   operazioni ${adesso.operazioni}, risultato ${segno(adesso.totale)} (prima parte ${segno(adesso.prima)}, seconda ${segno(adesso.seconda)}); segnali visti ${adesso.visti}.`);
  const delDesk = ultimaProvaDelDesk(q);
  if (conUscita.length) di(`   ATTENZIONE: ${conUscita.map((r) => r.nome).join(", ")} usa una riga «uscita» che questo studio non rifà: qui il confronto col desk non vale.`);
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
  for (const motivo of ["obiettivo", "stop", "chiusura"]) {
    const dentro = adesso.presi.filter((p) => p.motivo === motivo);
    const tot = cent(dentro.reduce((x, p) => x + p.risultato, 0));
    di(`   ${motivo.padEnd(24)} ${String(dentro.length).padStart(8)}  ${segno(tot).padStart(9)}  ${dentro.length ? segno(tot / dentro.length).padStart(5) : ""}`);
  }
  di();

  // 2. Le candidate.
  di("2) LE CANDIDATE");
  di("   Ogni riga è un modo di entrare con un modo di uscire. «€/segn.» e «forza»: su TUTTI i segnali, senza limite di posizioni");
  di("   (forza sopra 2 = difficile che sia un caso; sotto 1 = rumore). Il resto è col limite di posizioni del desk.");
  di("   Uscite: " + USCITE.map((u) => `${u.codice}=${u.nome}`).join("; "));
  di();
  di("   ingresso              usc  segnali €/segn. forza |  oper. vinte   totale    prima  seconda  discesa | solo long (prima/seconda) | solo short (prima/seconda)");
  interface Riga { nome: string; uscita: string; modo: string; conto: Conto }
  const classifica: Riga[] = [];
  for (const c of candidate) {
    const coppia = [c.long, c.short];
    const ordine = inOrdine(coppia);
    USCITE.forEach((u, k) => {
      const insieme = conta(coppia, ordine, [0, 1], k, q);
      const long = conta(coppia, ordine, [0], k, q);
      const short = conta(coppia, ordine, [1], k, q);
      classifica.push({ nome: c.ingresso.nome, uscita: u.codice, modo: "insieme", conto: insieme }, { nome: c.ingresso.nome, uscita: u.codice, modo: "long", conto: long }, { nome: c.ingresso.nome, uscita: u.codice, modo: "short", conto: short });
      const n = (x: number, larghezza: number) => segno(x).padStart(larghezza);
      di(
        `   ${c.ingresso.nome.padEnd(21)} ${u.codice.padEnd(3)} ${String(insieme.segnali).padStart(8)} ${segno(insieme.mediaPerSegnale).padStart(7)} ${segno(insieme.forza, 1).padStart(5)} | ${String(insieme.operazioni).padStart(6)} ${(insieme.operazioni ? `${Math.round((insieme.vinte / insieme.operazioni) * 100)}%` : "-").padStart(5)} ${n(insieme.totale, 8)} ${n(insieme.prima, 8)} ${n(insieme.seconda, 8)} ${insieme.discesa.toFixed(0).padStart(8)} | ${n(long.totale, 8)} (${n(long.prima, 8)}/${n(long.seconda, 8)}) | ${n(short.totale, 8)} (${n(short.prima, 8)}/${n(short.seconda, 8)})`,
      );
    });
  }
  di();

  // 3. La scelta: si guarda SOLO la prima parte, tolti i costi minimi; la seconda dice se la scelta regge.
  const costo = q.peso * COSTO_PER_OPERAZIONE;
  di("3) LE MIGLIORI NELLA PRIMA PARTE, E COME SONO ANDATE NELLA SECONDA (che non è servita a sceglierle)");
  di(`   Qui i conti sono NETTI: a ogni operazione tolgo ${costo.toFixed(2)}, una stima minima di quello che costa dal vero. «Lordo» è il numero che mostra il desk.`);
  di("   Si tengono solo le righe con almeno 40 operazioni nella prima parte. Una regola buona resta positiva anche nella seconda.");
  const forzaPrima = (c: Conto) => tStudent(c.nettoPerGiorno.slice(0, taglio));
  const forzaSeconda = (c: Conto) => tStudent(c.nettoPerGiorno.slice(taglio));
  const somma = (xs: number[]) => cent(xs.reduce((t, x) => t + x, 0));
  const nettoPrima = (c: Conto) => somma(c.nettoPerGiorno.slice(0, taglio));
  const nettoSeconda = (c: Conto) => somma(c.nettoPerGiorno.slice(taglio));
  const scelte = classifica
    .filter((r) => r.conto.operazioni * QUOTA_PRIMA_PARTE >= 40)
    .sort((x, y) => forzaPrima(y.conto) - forzaPrima(x.conto))
    .slice(0, 15);
  const rigaScelta = (nome: string, uscita: string, modo: string, c: Conto) =>
    `   ${nome.padEnd(21)} ${uscita.padEnd(3)}  ${modo.padEnd(8)} ${segno(nettoPrima(c)).padStart(8)} (${segno(forzaPrima(c), 1)})  ${segno(nettoSeconda(c)).padStart(8)} (${segno(forzaSeconda(c), 1)})  ${segno(c.netto).padStart(8)}  ${segno(c.totale).padStart(8)}  ${String(c.operazioni).padStart(5)}  ${(c.operazioni ? segno(c.totale / c.operazioni) : "").padStart(6)}  ${segno(c.peggiore).padStart(8)}`;
  di("   ingresso              usc  modo      prima (forza)   seconda (forza)     netto     lordo  oper.  €/oper.  giorno peggiore");
  for (const r of scelte) di(rigaScelta(r.nome, r.uscita, r.modo, r.conto));
  di(rigaScelta("LE REGOLE DI ADESSO", "", "", adesso));
  di();
  di(`   Delle ${scelte.length} migliori della prima parte, ${scelte.filter((r) => nettoSeconda(r.conto) > 0).length} restano positive nella seconda. In tutto il periodo ${classifica.filter((r) => r.conto.netto > 0).length} righe su ${classifica.length} chiudono sopra zero al netto (al lordo ${classifica.filter((r) => r.conto.totale > 0).length}).`);
  di();
  // Il verdetto segue una regola fissata prima di guardare i numeri: tra le prime cinque della prima parte, la prima che
  // nella seconda resta positiva con una certa solidità e che in tutto il periodo batte le regole di adesso.
  const regge = scelte.slice(0, 5).find((r) => nettoSeconda(r.conto) > 0 && forzaSeconda(r.conto) >= 1 && r.conto.netto > Math.max(0, adesso.netto));
  if (regge) {
    di(`VERDETTO: regge il controllo «${regge.nome}» con l'uscita ${regge.uscita} (${regge.modo}): netto ${segno(regge.conto.netto)} in tutto il periodo, contro ${segno(adesso.netto)} delle regole di adesso.`);
    di(`   L'idea: ${INGRESSI.find((i) => i.nome === regge.nome)!.idea}.`);
    di(`   Per metterla nelle regole: bun ricerca/metti.ts ${desk ? `${desk} ` : ""}${regge.nome} ${regge.uscita} ${regge.modo}`);
    di("   «Regge il controllo» vuol dire che ha passato questa prova sul passato, non che guadagnerà domani.");
  } else {
    di("VERDETTO: nessuna delle prime cinque regge il controllo (positiva e solida anche nella seconda parte, e meglio delle regole di adesso).");
    di("   Vuol dire che su questi prezzi non c'è una regola, tra quelle provate, di cui fidarsi più delle altre.");
  }
  di();
  di("Come leggere: il desk non conta commissioni né differenza tra prezzo di acquisto e di vendita; il «netto» qui sopra toglie solo una stima minima.");
  di("È una SIMULAZIONE sul passato: non dice come andrà domani.");

  const dove = join(casaDesk(), "studio.txt");
  mkdirSync(casaDesk(), { recursive: true });
  writeFileSync(dove, `${righe.join("\n")}\n`);
  writeFileSync(
    join(casaDesk(), "studio.json"),
    JSON.stringify(classifica.map((r) => ({ nome: r.nome, uscita: r.uscita, modo: r.modo, operazioni: r.conto.operazioni, totale: r.conto.totale, prima: r.conto.prima, seconda: r.conto.seconda, perGiorno: r.conto.perGiorno.map(cent) }))),
  );
  process.stderr.write(`\nLo stesso testo è in ${dove}\n`);
}
