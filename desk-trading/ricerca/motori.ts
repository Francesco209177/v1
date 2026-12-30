// «Tre motori»: la strategia proposta per il 2027, contro il titolo di Stato. SIMULAZIONE sul passato: nessun ordine, nessun desk toccato.
//
//   bun ricerca/motori.ts        la prima volta scarica le giornate di 15 fondi (circa 15 richieste), poi pochi secondi
//
// Un terzo del capitale a ogni motore; quello che non serve sta nel titolo di Stato a breve. Le regole NON sono state cercate sui dati: sono pubblicate, coi
// numeri degli autori.
//   A  azioni col freno      S&P 500 quando chiude sopra la sua media di 200 giorni, se no titolo di Stato
//   B  rimbalzo              S&P 500 e Nasdaq 100, metà per uno (Connors, 2008): sopra la media di 200 giorni si COMPRA dopo un calo forte (RSI a 2 giorni sotto 10);
//                            sotto la media si VENDE allo scoperto dopo un rialzo forte (sopra 90). Si esce quando ripassa la media di 5 giorni
//   C  tendenza              15 mercati (azioni, titoli di Stato, oro, petrolio…): LONG quelli saliti nell'ultimo anno, SHORT quelli scesi (Moskowitz, Ooi,
//                            Pedersen, 2012). Una volta al mese, rischio del 10% l'anno. Nella realtà si compra un fondo che lo fa già
//
// Le posizioni si tengono anche la notte e per giorni: è la differenza dai desk. Si decide alla chiusura e si esegue DOPO: A e C il giorno dopo in chiusura, B
// all'apertura dopo. Costi per lato: A e C 0,10%, B 0,05%; lo short paga 0,4% l'anno; il motore C paga anche 0,75% l'anno, come il fondo vero.
//
// Com'è stata scelta (30/12/2026): 22 prove di 10 regole pubblicate, guardando solo fino al 2023; il 2024–2026 aperto una volta sola, a scelta fatta.
// A schermo solo percentuali e soldi finti; i prezzi restano sul PC in ~/.desk-ricerca-fondi.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ambienteNasdaq } from "../src/nasdaq.ts";
import { giornoLocale } from "../src/orologio.ts";
import { num, perc } from "./estremi.ts";
import { fonteEodhd } from "./occasioni.ts";

export const MERCATI: Record<string, string> = { SPY: "S&P 500", QQQ: "Nasdaq 100", IWM: "piccole USA", EFA: "Europa e Asia", EEM: "Paesi emergenti", EWG: "Germania", EWI: "Italia", EWJ: "Giappone", TLT: "Stato USA 20 anni", IEF: "Stato USA 10 anni", LQD: "obbligazioni aziende", GLD: "oro", SLV: "argento", USO: "petrolio", DBC: "materie prime" };
const NOMI = Object.keys(MERCATI);
const ANNO = 252;
export const CORTO = 0.004 / ANNO;
const FONDO = 0.0075 / ANNO;
export const DAL = "2000-01-03";
/** BOT a 12 mesi, asta del 10/12/2026: 2,82% netto; meno il bollo dello 0,2%. */
export const BOT = 0.0282 - 0.002;
export const TASSA = 0.26;
const SOLDI = 10_000;

export interface Dati {
  giorni: string[];
  /** per ogni fondo, apertura e chiusura corrette per i dividendi, un numero per giorno del calendario (NaN se non c'era) */
  o: Record<string, Float64Array>;
  c: Record<string, Float64Array>;
  /** il rendimento di un giorno del titolo di Stato a breve */
  cassa: Float64Array;
}
type Riga = { giorno: string; o: number; c: number };
export function prepara(fondi: Record<string, Riga[]>, tassi: Map<string, number>): Dati {
  const giorni = fondi.SPY!.map((r) => r.giorno);
  const posto = new Map(giorni.map((g, i) => [g, i]));
  const [o, c]: Record<string, Float64Array>[] = [{}, {}];
  for (const n of NOMI) {
    [o![n], c![n]] = [new Float64Array(giorni.length).fill(Number.NaN), new Float64Array(giorni.length).fill(Number.NaN)];
    for (const r of fondi[n] ?? []) {
      const i = posto.get(r.giorno);
      if (i !== undefined) [o![n]![i], c![n]![i]] = [r.o, r.c];
    }
  }
  const date = [...tassi.keys()].sort();
  let [k, ultimo] = [0, tassi.get(date[0]!) ?? 0];
  const cassa = Float64Array.from(giorni, (g) => {
    for (; k < date.length && date[k]! <= g; k++) ultimo = tassi.get(date[k]!)!;
    return ultimo / 100 / ANNO;
  });
  return { giorni, o: o!, c: c!, cassa };
}

export const mediaMobile = (x: Float64Array, n: number) => {
  let s = 0;
  return Float64Array.from(x, (v, i) => ((s += v - (i >= n ? x[i - n]! : 0)), i >= n - 1 ? s / n : Number.NaN));
};
/** L'RSI a 2 giorni di Wilder: da 0 (solo cali) a 100 (solo rialzi). */
export function rsi2(c: Float64Array): Float64Array {
  let [su, giu] = [Number.NaN, Number.NaN];
  return Float64Array.from(c, (v, i) => {
    if (!i) return Number.NaN;
    const d = v - c[i - 1]!;
    [su, giu] = i === 1 ? [Math.max(d, 0), Math.max(-d, 0)] : [(su + Math.max(d, 0)) / 2, (giu + Math.max(-d, 0)) / 2];
    return giu === 0 ? (su === 0 ? Number.NaN : 100) : 100 - 100 / (1 + su / giu);
  });
}
/** Il motore B alla chiusura di ogni giorno: 1 comprato, −1 venduto allo scoperto, 0 fuori. */
export function rimbalzo(c: Float64Array): Float64Array {
  const [r, lunga, corta] = [rsi2(c), mediaMobile(c, 200), mediaMobile(c, 5)];
  let p = 0;
  return Float64Array.from(c, (v, i) => {
    if ((p > 0 && v > corta[i]!) || (p < 0 && v < corta[i]!)) p = 0;
    if (!p && v > lunga[i]! && r[i]! < 10) p = 1;
    else if (!p && v < lunga[i]! && r[i]! > 90) p = -1;
    return p;
  });
}
/** Quanto rende B oltre il titolo di Stato: decide in chiusura, esegue all'apertura dopo. */
function rendeB({ o, c, cassa }: Dati, nome: string): Float64Array {
  const [apre, chiude] = [o[nome]!, c[nome]!];
  const inizio = chiude.findIndex((x) => x === x);
  const w = new Float64Array(chiude.length);
  w.set(rimbalzo(chiude.slice(inizio)), inizio);
  return Float64Array.from(chiude, (v, i) => {
    if (i < inizio + 200) return Number.NaN;
    const [ieri, prima] = [w[i - 1]!, w[i - 2]!];
    return prima * (apre[i]! / chiude[i - 1]! - 1) + ieri * (v / apre[i]! - 1) - ieri * cassa[i]! - Math.abs(ieri - prima) * 0.0005 - (ieri < 0 ? CORTO : 0);
  });
}
const rendimenti = (x: Float64Array) => Float64Array.from(x, (v, i) => (i ? v / x[i - 1]! - 1 : Number.NaN));
/** Pesi decisi alla chiusura e comprati alla chiusura del giorno dopo: quanto rendono oltre il titolo di Stato, coi costi. */
function esegui(pesi: (Record<string, number> | null)[], r: Record<string, Float64Array>, cassa: Float64Array): Float64Array {
  let [vecchi, adesso, prossimi]: Record<string, number>[] = [{}, {}, {}];
  return Float64Array.from(cassa, (rf, i) => {
    // «adesso» è quello che si aveva in mano da ieri sera; stasera si passa a quello deciso ieri
    let x = 0;
    for (const n in adesso) if (adesso[n]) x += adesso[n]! * ((r[n]![i]! || (r[n]![i] === 0 ? 0 : rf)) - rf) + Math.min(0, adesso[n]!) * CORTO;
    vecchi = adesso!;
    adesso = prossimi!;
    for (const n of new Set([...Object.keys(vecchi), ...Object.keys(adesso)])) x -= Math.abs((adesso[n] ?? 0) - (vecchi[n] ?? 0)) * 0.001;
    if (pesi[i]) prossimi = pesi[i]!;
    return x;
  });
}
/** Quanto si muove di solito un mercato: media che pesa di più i giorni recenti (60 giorni). */
function volatilita(r: Float64Array): Float64Array {
  const q = 60 / 61;
  const scorri = () => {
    let [a, b, n] = [0, 0, 0];
    return (x: number) => ((a *= q), (b *= q), x === x && ((a += x), b++, n++), n >= 60 ? a / b : Number.NaN);
  };
  const [m, s] = [scorri(), scorri()];
  let ultima = Number.NaN;
  return r.map((x) => ((ultima = s((x - m(x)) ** 2)), Math.sqrt(ultima * ANNO)));
}
export const fineMese = (giorni: string[], i: number) => i + 1 < giorni.length && giorni[i]!.slice(0, 7) !== giorni[i + 1]!.slice(0, 7);
/** Il motore C: per ogni fine mese, quanto di ogni mercato (sotto zero = allo scoperto). */
export function tendenza({ giorni, c, cassa }: Dati, r: Record<string, Float64Array>): (Record<string, number> | null)[] {
  const vol = Object.fromEntries(NOMI.map((n) => [n, volatilita(r[n]!)]));
  let k = 1;
  const conto = cassa.map((x) => (k *= 1 + x));
  const mesi: number[] = [];
  return giorni.map((_, i) => {
    if (!fineMese(giorni, i)) return null;
    mesi.push(i);
    const da = mesi.at(-13);
    if (da === undefined) return null;
    const w = NOMI.map((n) => {
      const x = Math.sign(c[n]![i]! / c[n]![da]! - conto[i]! / conto[da]!) / vol[n]![i]!;
      return Number.isFinite(x) ? x : 0;
    });
    // il rischio di tutti insieme, sugli ultimi 250 giorni: si porta al 10% l'anno, mai oltre 3 volte il capitale
    const insieme = Array.from({ length: Math.min(250, i + 1) }, (_, j) => NOMI.reduce((s, n, q) => s + w[q]! * (r[n]![i - j]! || 0), 0));
    const m = insieme.reduce((s, x) => s + x, 0) / insieme.length;
    const rischio = Math.sqrt((insieme.reduce((s, x) => s + (x - m) ** 2, 0) / (insieme.length - 1)) * ANNO);
    if (!rischio) return {};
    const volte = Math.min(0.1 / rischio, 3 / w.reduce((s, x) => s + Math.abs(x), 0));
    return Object.fromEntries(NOMI.map((n, q) => [n, w[q]! * volte]));
  });
}

export interface Motori {
  giorni: string[];
  cassa: Float64Array;
  spy: Float64Array;
  /** quanto rende ogni motore OLTRE il titolo di Stato, giorno per giorno, dal 2000 */
  a: Float64Array;
  b: Float64Array;
  c: Float64Array;
}
export function motori(d: Dati): Motori {
  const r = Object.fromEntries(NOMI.map((n) => [n, rendimenti(d.c[n]!)]));
  const lunga = mediaMobile(d.c.SPY!, 200);
  const a = esegui(d.giorni.map((_, i) => ({ SPY: d.c.SPY![i]! > lunga[i]! ? 1 : 0 })), r, d.cassa);
  const [b1, b2] = [rendeB(d, "SPY"), rendeB(d, "QQQ")];
  const c = esegui(tendenza(d, r), r, d.cassa).map((x) => x - FONDO);
  const da = Math.max(0, d.giorni.findIndex((g) => g >= DAL));
  const b = b1.map((x, i) => (x + b2[i]!) / 2);
  return { giorni: d.giorni.slice(da), cassa: d.cassa.slice(da), spy: r.SPY!.slice(da), a: a.slice(da), b: b.slice(da), c: c.slice(da) };
}
export const misto = (m: Motori) => m.a.map((x, i) => (x + m.b[i]! + m.c[i]!) / 3);

/** I conti su un pezzo di storia: rendimento all'anno, calo massimo, forza, anno per anno. */
export function misura(giorni: string[], cassa: Float64Array, oltre: ArrayLike<number>, dal = "", al = "9999") {
  let [v, picco, calo, k] = [1, 1, 0, 1];
  const anni = new Map<string, number>();
  const x: number[] = [];
  giorni.forEach((g, i) => {
    if (g < dal || g >= al) return;
    const e = oltre[i]! || 0;
    x.push(e);
    v *= 1 + cassa[i]! + e;
    k *= 1 + cassa[i]!;
    picco = Math.max(picco, v);
    calo = Math.min(calo, v / picco - 1);
    anni.set(g.slice(0, 4), (anni.get(g.slice(0, 4)) ?? 1) * (1 + cassa[i]! + e));
  });
  const n = x.length / ANNO;
  const m = x.reduce((s, y) => s + y, 0) / x.length;
  const s = Math.sqrt(x.reduce((t, y) => t + (y - m) ** 2, 0) / (x.length - 1));
  return { anno: v ** (1 / n) - 1, stato: k ** (1 / n) - 1, calo, forza: s ? (m / s) * Math.sqrt(x.length) : 0, anni: [...anni].map(([a, y]) => ({ a, rende: y - 1 })) };
}
/** Che cosa sarebbe successo in dodici mesi qualunque col titolo di Stato di oggi e i motori a «volte», dopo le tasse. In soldi, su 10.000. */
export function dodiciMesi(oltre: ArrayLike<number>, volte: number): { medio: number; peggiore: number; perde: number; batte: number } {
  const somme = [0];
  for (let i = 0; i < oltre.length; i++) somme.push(somme[i]! + Math.log1p((oltre[i]! || 0) * volte));
  const x = somme.slice(ANNO).map((s, i) => Math.expm1(s - somme[i]!)).map((e) => BOT + (e > 0 ? e * (1 - TASSA) : e));
  const quota = (f: (y: number) => boolean) => x.filter(f).length / x.length;
  return { medio: (x.reduce((s, y) => s + y, 0) / x.length) * SOLDI, peggiore: x.reduce((s, y) => Math.min(s, y), 9) * SOLDI, perde: quota((y) => y < 0), batte: quota((y) => y > BOT) };
}

/** Che cosa dicono i tre motori all'ultima chiusura. Nessun prezzo. */
export function oggi(d: Dati): string[] {
  const u = d.giorni.length - 1;
  const data = (g: string) => `${g.slice(8)}/${g.slice(5, 7)}/${g.slice(0, 4)}`;
  const sopra = d.c.SPY![u]! / mediaMobile(d.c.SPY!, 200)[u]! - 1;
  const stato = (n: string) => {
    const x = d.c[n]!.slice(d.c[n]!.findIndex((v) => v === v));
    const p = rimbalzo(x).at(-1)!;
    return `${MERCATI[n]} ${p > 0 ? "COMPRATO, si aspetta il rimbalzo" : p < 0 ? "SHORT, si aspetta la discesa" : "fuori"} (RSI ${num(rsi2(x).at(-1)!, 0)})`;
  };
  const r = Object.fromEntries(NOMI.map((n) => [n, rendimenti(d.c[n]!)]));
  const t = tendenza(d, r);
  const k = t.findLastIndex((w) => w);
  const lista = (segno: number) => NOMI.filter((n) => Math.sign(t[k]?.[n] ?? 0) === segno).map((n) => MERCATI[n]).join(", ") || "nessuno";
  return [
    `ALL'ULTIMA CHIUSURA, ${data(d.giorni[u]!)}`,
    `   A  azioni: ${sopra > 0 ? "DENTRO" : "FUORI, tutto in titoli di Stato"} (S&P 500 a ${perc(sopra, 1)} dalla sua media)`,
    `   B  rimbalzo: ${stato("SPY")} · ${stato("QQQ")}`,
    k < 0 ? "   C  tendenza: servono almeno 13 mesi di prezzi" : `   C  tendenza, dalla fine del mese (${data(d.giorni[k]!)}): LONG ${lista(1)} · SHORT ${lista(-1)}`,
  ];
}

export function testo(m: Motori): string {
  const tutti = misto(m);
  const [doppio, spy] = [tutti.map((x) => x * 2), m.spy.map((x, i) => x - m.cassa[i]!)];
  const righe: [string, ArrayLike<number>][] = [["TRE MOTORI", tutti], ["  A azioni col freno", m.a], ["  B rimbalzo", m.b], ["  C tendenza", m.c], ["TRE MOTORI, leva 2", doppio], ["S&P 500 e fermi", spy]];
  const p = (x: number, largo = 12) => perc(x, 1).padStart(largo);
  const tavola = (titolo: string, dal: string, al: string) => [
    titolo,
    `   ${"".padEnd(24)}${"all'anno".padStart(12)}${"titolo Stato".padStart(14)}${"in più".padStart(12)}${"calo massimo".padStart(14)}${"forza".padStart(8)}${"anni in perdita".padStart(17)}${"anno peggiore".padStart(15)}`,
    ...righe.map(([n, x]) => {
      const q = misura(m.giorni, m.cassa, x, dal, al);
      return `   ${n.padEnd(24)}${p(q.anno)}${p(q.stato, 14)}${p(q.anno - q.stato)}${p(q.calo, 14)}${num(q.forza).replace("-", "−").padStart(8)}${`${q.anni.filter((y) => y.rende < 0).length} su ${q.anni.length}`.padStart(17)}${p(Math.min(...q.anni.map((y) => y.rende)), 15)}`;
    }),
    "",
  ];
  const soldi = (x: number) => `${x < 0 ? "−" : "+"}${num(Math.abs(x), 0)} €`;
  const anni = misura(m.giorni, m.cassa, tutti).anni;
  const borsa = misura(m.giorni, m.cassa, spy).anni;
  return [
    ...tavola("1) DOVE È STATA SCELTA — 2000–2023", "", "2024"),
    ...tavola("2) LA VERIFICA — dal 2024, aperta una volta sola a scelta fatta", "2024", "9999"),
    `3) GLI ANNI IN CUI LA BORSA È SCESA: ${borsa.flatMap((y, i) => (y.rende < 0 ? [`${y.a} borsa ${perc(y.rende, 0)}, tre motori ${perc(anni[i]!.rende, 0)}`] : [])).join(" · ") || "nessuno"}`,
    "",
    `4) QUANTO RISCHIARE — 10.000 € col BOT di oggi (${soldi(BOT * SOLDI)} l'anno, netto), dopo le tasse. Dodici mesi qualunque dal 2000`,
    `   ${"".padEnd(34)}${"in media".padStart(10)}${"i peggiori".padStart(12)}${"in perdita".padStart(13)}${"meglio del BOT".padStart(17)}`,
    ...([["PRUDENTE, motori al 20%", 0.2], ["NORMALE, motori al 100%", 1], ["SPINTO, motori al 200%", 2]] as const).map(([n, q]) => {
      const x = dodiciMesi(tutti, q);
      return `   ${n.padEnd(34)}${soldi(x.medio).padStart(10)}${soldi(x.peggiore).padStart(12)}${`${Math.round(x.perde * 100)} su 100`.padStart(13)}${`${Math.round(x.batte * 100)} su 100`.padStart(17)}`;
    }),
    "   Le tasse sono calcolate come se perdite e guadagni si compensassero: con gli ETF si paga di più. Il passato non è una promessa: conviene aspettarsi la metà.",
    "   Commissioni fisse NON contate: circa 50 ordini l'anno, a 3 € l'uno 150 € l'anno. Con 10.000 € il PRUDENTE così rende meno del BOT.",
  ].join("\n");
}

/** Il rendimento dei titoli di Stato americani a 3 mesi, giorno per giorno, dal sito pubblico della Federal Reserve di St. Louis. */
export async function tassiStato(): Promise<[string, number][]> {
  const r = await fetch("https://fred.stlouisfed.org/graph/fredgraph.csv?id=DTB3", { signal: AbortSignal.timeout(60_000) }).catch(() => null);
  if (!r?.ok) throw new Error("Il sito della Federal Reserve (tasso dei titoli di Stato) non risponde: riprova tra poco.");
  return (await r.text()).split("\n").slice(1).flatMap((x) => { const [g, v] = x.trim().split(","); return g && v && Number.isFinite(+v) ? [[g, +v] as [string, number]] : []; });
}

const cartella = () => process.env.DESK_RICERCA_FONDI ?? join(homedir(), ".desk-ricerca-fondi");
async function leggi(scrivi: (r: string) => void): Promise<Dati> {
  const casa = cartella();
  mkdirSync(casa, { recursive: true, mode: 0o700 });
  const adesso = giornoLocale(Date.now(), "America/New_York");
  const salvato = async <T>(nome: string, prendi: () => Promise<T>): Promise<T> => {
    const file = join(casa, `${nome}.json`);
    const vecchio = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { preso: string; righe: T }) : null;
    if (vecchio && (vecchio.preso === adesso || process.env.DESK_RICERCA_FONDI)) return vecchio.righe;
    const righe = await prendi();
    writeFileSync(file, JSON.stringify({ preso: adesso, righe }), { mode: 0o600 });
    return righe;
  };
  const fondi: Record<string, Riga[]> = {};
  let fonte: ReturnType<typeof fonteEodhd> = null;
  for (const n of NOMI)
    fondi[n] = await salvato(n, async () => {
      if (!fonte) scrivi("Scarico le giornate dei fondi…");
      fonte ??= fonteEodhd(ambienteNasdaq(process.env).DESK_HOME!);
      if (!fonte) throw new Error("La fonte dei prezzi (EODHD) non è indicata, oppure manca la chiave.");
      // la giornata di oggi non è finita: si tiene solo quello che è chiuso
      return (await fonte.rettificate(`${n}.US`, "1993-01-01", adesso)).filter((r) => r.giorno < adesso);
    });
  const tassi = await salvato("tasso", async () => {
    return tassiStato();
  });
  return prepara(fondi, new Map(tassi));
}

if (import.meta.main) {
  try {
    const d = await leggi(console.log);
    console.log(`\nTRE MOTORI CONTRO IL TITOLO DI STATO — SIMULAZIONE, soldi finti, nessun desk toccato\n\n${testo(motori(d))}\n\n${oggi(d).join("\n")}`);
  } catch (e) {
    console.log(e instanceof Error ? e.message : String(e));
    process.exitCode = 1;
  }
}
