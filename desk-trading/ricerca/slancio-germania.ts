// Slancio, la strategia di Milano, sulle grandi azioni tedesche. NON fa parte di nessun desk e non ne cambia nessuno.
//
//   bun ricerca/slancio-germania.ts      la prima volta scarica (qualche minuto), poi legge quello che ha
//
// Serve anche a giudicare Milano: lì ci sono poche settimane di prezzi, qui più di sei anni. La regola è quella del desk e i
// parametri non si toccano: movimento dei primi 30 minuti dall'apertura di almeno 0,5%, i 7 titoli più mossi, long se
// salgono e short se scendono, stop e obiettivo 1%, fuori dopo 60 minuti, un settimo del capitale a testa.
//
// Differenze dal desk: la fonte per la Germania ha barre da 5 minuti, non da uno. Si entra all'apertura della barra delle
// 09:30, o delle 09:35 per vedere quanto conta il ritardo. Se nella stessa barra ci sono stop e obiettivo vale lo stop; se la
// barra apre già oltre lo stop si esce lì. Si contano le frazioni di azione.
//
// Verdetto, fissato prima di vedere i numeri: «regge» se coi costi dello 0,2% a operazione, gli stessi contati per Milano, è
// sopra zero in tutti e tre i periodi e la forza su tutto è almeno 2.
// I prezzi restano in ~/.desk-ricerca-germania; a schermo solo conteggi e percentuali.
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { type Scarica, scaricaVero } from "../src/eodhd.ts";
import { chiaveEodhd } from "../src/londra/fonte.ts";
import { aggiungiGiorni, giornoLocale, istante, minutiLocali } from "../src/orologio.ts";
import { SLANCIO_IMPORTO, SLANCIO_POSTI } from "../src/slancio.ts";
import { forza, media, num, perc } from "./estremi.ts";
import { conto } from "./zona.ts";

const FUSO = "Europe/Berlin";
const APERTURA = 9 * 60;
/** Dove comincia lo storico a 5 minuti della Germania. */
export const INIZIO = "2020-10-01";
/** La fonte dà al massimo 600 giorni di barre da 5 minuti alla volta. */
const PASSO = 590;
const GIORNO = 86_400_000;
/** Le 40 del DAX (settembre 2025), e sei che ne sono uscite: chi esce spesso è andato male, e lasciarlo fuori abbellisce. */
export const DAX = "ADS AIR ALV BAS BAYN BEI BMW BNR CBK CON DTG DBK DB1 DHL DTE EOAN FRE FME G1A HNR1 HEI HEN3 IFX MBG MRK MTX MUV2 PAH3 QIA RHM RWE SAP G24 SIE ENR SHL SY1 VOW3 VNA ZAL".split(" ");
export const USCITE = "P911 SRT3 PUM DHER HFG LIN".split(" ");
/** I 5 minuti dalle 09:00 alle 10:40: la mezz'ora che decide, e l'ora dopo l'ingresso più tardo. */
const BARRE = 20;
export const PESO = SLANCIO_IMPORTO / 3000;
export const COSTI = [0.002, 0.001, 0.0004];
export const PERIODI: [string, string, string][] = [["2020–2022", "2020", "2023"], ["2023–2024", "2023", "2025"], ["2025–2026", "2025", "2027"]];

type Barra = { o: number; h: number; l: number; c: number };
/** Le prime barre di ogni giornata; undefined dove non ci sono scambi. */
export type Mattine = Map<string, (Barra | undefined)[]>;

export function mattine(csv: string): Mattine {
  const out: Mattine = new Map();
  const giorni = new Map<number, [string, number]>();
  for (const r of csv.split("\n")) {
    const x = r.split(",");
    const t = Number(x[0]);
    const [o, h, l, c] = [x[3], x[4], x[5], x[6]].map(Number) as [number, number, number, number];
    if (!t || !(o > 0 && h > 0 && l > 0 && c > 0)) continue;
    const g = Math.floor(t / 86_400);
    if (!giorni.has(g)) giorni.set(g, [giornoLocale((g * 86_400 + 36_000) * 1000, FUSO), minutiLocali((g * 86_400 + 36_000) * 1000, FUSO) - 600]);
    const [giorno, spostamento] = giorni.get(g)!;
    const k = (Math.floor((t % 86_400) / 60) + spostamento - APERTURA) / 5;
    if (!Number.isInteger(k) || k < 0 || k >= BARRE) continue;
    if (!out.has(giorno)) out.set(giorno, new Array(BARRE).fill(undefined));
    out.get(giorno)![k] = { o, h, l, c };
  }
  return out;
}

/** Il movimento della prima mezz'ora; null se manca l'inizio, la fine o più di una barra. */
export function movimento(b: (Barra | undefined)[]): number | null {
  const [prima, ultima] = [b[0], b[5]];
  if (!prima || !ultima || b.slice(0, 6).filter(Boolean).length < 5) return null;
  return ultima.c / prima.o - 1;
}

/** Quanto rende un'operazione prima dei costi, entrando all'apertura della barra «da»; null se lì non ci sono scambi. */
export function operazione(b: (Barra | undefined)[], verso: 1 | -1, da: number): number | null {
  const entrata = b[da]?.o;
  if (!entrata) return null;
  const [stop, obiettivo] = [entrata * (1 - verso * 0.01), entrata * (1 + verso * 0.01)];
  let uscita = entrata;
  for (const x of b.slice(da, da + 12)) {
    if (!x) continue;
    const [contro, favore] = verso > 0 ? [x.l, x.h] : [x.h, x.l];
    if (verso * (contro - stop) <= 0) return verso * ((verso * (x.o - stop) < 0 ? x.o : stop) / entrata - 1);
    if (verso * (favore - obiettivo) >= 0) return verso * (obiettivo / entrata - 1);
    uscita = x.c;
  }
  return verso * (uscita / entrata - 1);
}

export interface Giornata {
  giorno: string;
  /** prima dei costi, sull'importo di ogni operazione */
  lordi: number[];
}
export function giornate(titoli: Map<string, Mattine>, da: number, posti = SLANCIO_POSTI): Giornata[] {
  const giorni = [...new Set([...titoli.values()].flatMap((m) => [...m.keys()]))].sort();
  return giorni.flatMap((giorno) => {
    const mossi = [...titoli].flatMap(([titolo, m]) => {
      const b = m.get(giorno);
      const x = b ? movimento(b) : null;
      return x === null ? [] : [{ titolo, b: b!, x }];
    });
    // una festa o un buco della fonte: pochi titoli non sono una seduta
    if (mossi.length < titoli.size / 2) return [];
    const scelti = mossi.filter((m) => Math.abs(m.x) >= 0.005).sort((p, q) => Math.abs(q.x) - Math.abs(p.x) || (p.titolo < q.titolo ? -1 : 1));
    return [{ giorno, lordi: scelti.slice(0, posti).flatMap((s) => operazione(s.b, s.x > 0 ? 1 : -1, da) ?? []) }];
  });
}
export const netti = (gg: Giornata[], costo: number): number[] => gg.map((g) => g.lordi.reduce((s, x) => s + PESO * (x - costo), 0));

export function regge(gg: Giornata[]): boolean {
  const x = netti(gg, COSTI[0]!);
  return forza(x) >= 2 && PERIODI.every(([, da, a]) => media(x.filter((_, i) => gg[i]!.giorno >= da && gg[i]!.giorno < a)) > 0);
}

export function testo(gg: Giornata[], tardi: Giornata[], conUscite: Giornata[]): string {
  const riga = (nome: string, x: Giornata[], costo: number) => {
    const n = netti(x, costo);
    const c = conto(n);
    const op = x.flatMap((g) => g.lordi);
    return `   ${nome.padEnd(30)}${String(x.length).padStart(7)}${String(op.length).padStart(12)}${`${op.length ? Math.round((op.filter((r) => r > costo).length / op.length) * 100) : 0}%`.padStart(8)}${perc(media(netti(x, 0))).padStart(11)}${perc(media(n)).padStart(11)}${perc(c.annuo, 0).padStart(12)}${perc(c.calo, 0).padStart(8)}${num(c.forza).padStart(8)}`;
  };
  const testa = `   ${"".padEnd(30)}${"sedute".padStart(7)}${"operazioni".padStart(12)}${"vinte".padStart(8)}${"lordo/g".padStart(11)}${"netto/g".padStart(11)}${"220 sedute".padStart(12)}${"calo".padStart(8)}${"forza".padStart(8)}`;
  const tutte = gg.flatMap((g) => g.lordi);
  return [
    "1) COME A MILANO — costi 0,20% a operazione",
    testa,
    ...PERIODI.map(([nome, da, a]) => riga(nome, gg.filter((g) => g.giorno >= da && g.giorno < a), COSTI[0]!)),
    riga("tutto", gg, COSTI[0]!),
    "",
    "2) SE CAMBIA QUALCOSA — tutto il periodo",
    testa,
    ...COSTI.slice(1).map((c) => riga(`costi ${num(c * 100, 2)}%`, gg, c)),
    riga("si entra 5 minuti dopo", tardi, COSTI[0]!),
    riga("con le 6 uscite dal DAX", conUscite, COSTI[0]!),
    "",
    `Un'operazione rende in media ${perc(media(tutte))} prima dei costi${media(tutte) > 0 ? ": per guadagnare i costi devono stare sotto questa cifra" : ": perde anche senza costi, quindi abbassarli non basta"}.`,
    regge(gg) ? "VERDETTO: regge. Sopra zero in tutti i periodi, coi costi. Prima di fidarsi va seguita dal vivo in simulazione." : "VERDETTO: non regge. Coi costi di Milano non è sopra zero in tutti i periodi con forza almeno 2.",
  ].join("\n");
}

/** Le mattine di un titolo: dal PC se ci sono, se no dalla fonte. Un titolo non ancora quotato dà pezzi vuoti, e va bene. */
export async function leggi(titolo: string, cartella: string, chiave: string, scarica: Scarica = scaricaVero, adesso = new Date(), aspetta: (ms: number) => Promise<unknown> = (ms) => Bun.sleep(ms)): Promise<Mattine> {
  const dir = join(cartella, titolo);
  mkdirSync(dir, { recursive: true });
  const out: Mattine = new Map();
  for (let dal = INIZIO; dal <= giornoLocale(adesso, FUSO); dal = aggiungiGiorni(dal, PASSO)) {
    const file = join(dir, `${dal}.csv.gz`);
    const fine = +istante(aggiungiGiorni(dal, PASSO), 0, FUSO);
    // il pezzo in corso si riscarica solo se è di un altro giorno
    const buono = existsSync(file) && (statSync(file).mtimeMs > fine + 2 * GIORNO || +adesso - statSync(file).mtimeMs < GIORNO / 2);
    if (!buono) {
      const indirizzo = `https://eodhd.com/api/intraday/${titolo}.XETRA?interval=5m&fmt=csv&from=${Math.floor(+istante(dal, 0, FUSO) / 1000)}&to=${Math.floor(fine / 1000) - 60}&api_token=${encodeURIComponent(chiave)}`;
      let corpo: string | null = null;
      for (let volta = 0; volta < 5 && corpo === null; volta++) {
        const r = await scarica(indirizzo, 180_000).catch(() => null);
        if (r?.stato === 200 && r.corpo.startsWith("Timestamp,")) corpo = r.corpo;
        else if (r && [401, 402, 403, 404].includes(r.stato)) throw new Error(`${titolo}: la fonte ha risposto ${r.stato}${r.stato === 402 ? " (richieste di oggi finite: rilancia domani)" : ""}.`);
        else await aspetta(r?.stato === 429 ? 120_000 : 5000 * 2 ** volta);
      }
      if (corpo === null) throw new Error(`${titolo}: la fonte non risponde. Rilancia lo stesso comando: riprende da qui.`);
      writeFileSync(`${file}.tmp`, gzipSync(corpo));
      renameSync(`${file}.tmp`, file);
    }
    for (const [g, b] of mattine(gunzipSync(readFileSync(file)).toString())) out.set(g, b);
  }
  return out;
}

if (import.meta.main) {
  try {
    const chiave = chiaveEodhd();
    if (!chiave) throw new Error("Non trovo la chiave di EODHD dei desk: si salva con «bun run fonte eodhd --ho-letto» (mai in chat).");
    const cartella = process.env.DESK_RICERCA_GERMANIA ?? join(homedir(), ".desk-ricerca-germania");
    const coda = [...DAX, ...USCITE];
    const letti = new Map<string, Mattine>();
    console.log(`Leggo ${coda.length} azioni tedesche (la prima volta le scarico: qualche minuto)…`);
    await Promise.all(
      [1, 2, 3, 4].map(async () => {
        for (let t = coda.shift(); t; t = coda.shift()) {
          letti.set(t, await leggi(t, cartella, chiave));
          if (letti.size % 10 === 0) console.log(`  ${letti.size} fatte`);
        }
      }),
    );
    const solo = (quali: string[]) => new Map(quali.map((t) => [t, letti.get(t)!]));
    const gg = giornate(solo(DAX), 6);
    if (gg.length < 100) throw new Error(`Ci sono solo ${gg.length} sedute: troppo poche.`);
    console.log(`\nSLANCIO SULLA GERMANIA — ${DAX.length} azioni, dal ${gg[0]!.giorno} al ${gg.at(-1)!.giorno} — SIMULAZIONE sul passato, nessun desk toccato\n`);
    console.log(testo(gg, giornate(solo(DAX), 7), giornate(solo([...DAX, ...USCITE]), 6)));
    process.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
