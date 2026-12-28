// Una strategia per la Germania: sette idee, ognuna nei due versi, sulle grandi azioni di Xetra. Solo ricerca: nessun desk toccato.
//
//   bun ricerca/germania.ts      un minuto; usa le barre da 5 minuti già scaricate da «slancio-germania.ts»
//
// Come si evita di scegliere a posteriori: idee, orari, soglie e costi sono scritti qui sotto prima di vedere i numeri; la
// scelta si fa sul 2020–2022; la verifica, dal 2023 in poi, si apre SOLO per l'idea scelta. Le altre non si guardano nemmeno.
//
// Tutte: una volta al giorno, fino a 6 azioni insieme con un sesto del capitale a testa, sempre fuori alle 17:15, mai di notte.
//   BANDA      fuori dalla banda di 28 sedute × 1,5 e dalla parte giusta del VWAP, ogni mezz'ora (la regola dei desk QQQ)
//   SALTO      apre almeno il 2% lontano dalla chiusura di ieri; si entra alle 09:05
//   NOTTE      le 3 che hanno aperto meglio e le 3 peggio, rispetto a ieri; si entra alle 09:05
//   IERI       le 3 migliori e le 3 peggiori della seduta di ieri; si entra alle 09:05
//   MATTINA    le 3 migliori e le 3 peggiori alle 11:00; si entra alle 11:00
//   AMERICA    alle 15:35, con New York appena aperta, chi si è mosso almeno dell'1% dall'apertura
//   MEZZORA    chi si è mosso almeno dello 0,5% nella prima mezz'ora; si entra alle 16:45
// «Segue» compra chi sale e vende chi scende; «contro» fa il contrario.
//
// Scelta: la più forte tra quelle che sul 2020–2022, tolti i costi dello 0,10% a operazione, sono sopra zero con forza almeno 2.
// Regge: la scelta è sopra zero, coi costi, sia nel 2023–2024 sia nel 2025–2026, e con forza almeno 2 su tutti e due insieme.
// Quattordici prove: per caso una passa la scelta circa una volta su quattro, quindi conta la verifica.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { scaricaVero } from "../src/eodhd.ts";
import { chiaveEodhd } from "../src/londra/fonte.ts";
import { giornoLocale, minutiLocali } from "../src/orologio.ts";
import { forza, media, perc, num } from "./estremi.ts";
import { DAX, leggi, USCITE } from "./slancio-germania.ts";
import { conto } from "./zona.ts";

const FUSO = "Europe/Berlin";
const APERTURA = 9 * 60;
/** Da qui (17:15) si è fuori: dopo, in certi periodi, la fonte non ha i prezzi. */
export const FUORI = 99;
const BARRE = 102;
export const COSTI = [0.001, 0.002, 0.0004];
export const SCELTA: [string, string] = ["2020", "2023"];
export const VERIFICA: [string, string, string][] = [["2023–2024", "2023", "2025"], ["2025–2026", "2025", "2027"]];
const POSTI = 6;
const BANDA = 28;

/** Una seduta: apertura, massimo, minimo, chiusura e volume di ogni barra da 5 minuti; NaN dove non ci sono scambi. */
export interface Seduta {
  o: Float32Array;
  h: Float32Array;
  l: Float32Array;
  c: Float32Array;
  v: Float32Array;
}
export type Storia = Map<string, Seduta>;
export interface Stacchi {
  dividendi: { data: string; euro: number }[];
  split: { data: string; rapporto: number }[];
}

export function intere(csv: string, out: Storia = new Map()): Storia {
  const giorni = new Map<number, [string, number]>();
  const vuota = () => new Float32Array(BARRE).fill(Number.NaN);
  for (const r of csv.split("\n")) {
    const x = r.split(",");
    const t = Number(x[0]);
    const [o, h, l, c, v] = [x[3], x[4], x[5], x[6], x[7]].map(Number) as [number, number, number, number, number];
    if (!t || !(o > 0 && h > 0 && l > 0 && c > 0)) continue;
    const g = Math.floor(t / 86_400);
    if (!giorni.has(g)) giorni.set(g, [giornoLocale((g * 86_400 + 36_000) * 1000, FUSO), minutiLocali((g * 86_400 + 36_000) * 1000, FUSO) - 600]);
    const [giorno, spostamento] = giorni.get(g)!;
    const k = (Math.floor((t % 86_400) / 60) + spostamento - APERTURA) / 5;
    if (!Number.isInteger(k) || k < 0 || k >= BARRE) continue;
    let s = out.get(giorno);
    if (!s) out.set(giorno, (s = { o: vuota(), h: vuota(), l: vuota(), c: vuota(), v: vuota() }));
    [s.o[k], s.h[k], s.l[k], s.c[k], s.v[k]] = [o, h, l, c, v || 0];
  }
  return out;
}

/** L'ultimo prezzo noto all'ora k (la fine della barra prima); al massimo un quarto d'ora vecchio. */
export function noto(s: Seduta, k: number): number | null {
  for (let i = k - 1; i >= Math.max(0, k - 3); i--) if (s.c[i]! > 0) return s.c[i]!;
  return null;
}
const ultimo = (s: Seduta): number | null => {
  for (let i = BARRE - 1; i >= 0; i--) if (s.c[i]! > 0) return s.c[i]!;
  return null;
};

/** Un titolo in un giorno, con quello che si sa di ieri (già corretto per dividendi e frazionamenti). */
export interface Vista {
  titolo: string;
  s: Seduta;
  /** la chiusura di ieri e quella di due sedute fa, nei prezzi di oggi */
  ieri: number | null;
  prima: number | null;
  /** le 28 sedute prima, la più vecchia per prima, col divisore dei frazionamenti; meno se non ci sono */
  passate: { s: Seduta; f: number }[];
  /** la chiusura di 21 sedute fa, per la crescita */
  allora: number | null;
}
export interface Segnale {
  titolo: string;
  /** il verso di «segue» */
  verso: 1 | -1;
  /** la barra alla cui apertura si entra */
  da: number;
  quanto: number;
}

const conSoglia = (vv: Vista[], da: number, soglia: number, mossa: (v: Vista) => number | null): Segnale[] =>
  vv.flatMap((v) => {
    const x = mossa(v);
    return x !== null && Math.abs(x) >= soglia ? [{ titolo: v.titolo, verso: x > 0 ? (1 as const) : (-1 as const), da, quanto: Math.abs(x) }] : [];
  });
/** Le tre in testa e le tre in coda. Con meno di 20 titoli non è una classifica. */
export function classifica(vv: Vista[], da: number, mossa: (v: Vista) => number | null, minimo = 20): Segnale[] {
  const x = vv.flatMap((v) => { const m = mossa(v); return m === null ? [] : [{ v, m }]; }).sort((a, b) => b.m - a.m || (a.v.titolo < b.v.titolo ? -1 : 1));
  if (x.length < minimo) return [];
  return [...x.slice(0, 3).map((q) => ({ titolo: q.v.titolo, verso: 1 as const, da, quanto: 1 })), ...x.slice(-3).map((q) => ({ titolo: q.v.titolo, verso: -1 as const, da, quanto: 1 }))];
}
const resa = (a: number | null, b: number | null) => (a === null || b === null || !(a > 0) ? null : b / a - 1);
const apre = (v: Vista) => (v.s.o[0]! > 0 ? v.s.o[0]! : null);

export function banda(v: Vista): Segnale[] {
  const a = apre(v);
  if (a === null || v.ieri === null || v.passate.length < BANDA) return [];
  let [peso, volume] = [0, 0];
  for (let k = 1; k <= 84; k++) {
    const i = k - 1;
    if (v.s.c[i]! > 0) {
      peso += ((v.s.h[i]! + v.s.l[i]! + v.s.c[i]!) / 3) * v.s.v[i]!;
      volume += v.s.v[i]!;
    }
    if (k % 6 || !(v.s.c[i]! > 0) || !volume) continue;
    let somma = 0;
    for (const p of v.passate) somma += Math.abs(p.s.c[i]! - p.s.o[0]!) / p.f;
    if (!Number.isFinite(somma)) continue;
    const [c, larga, vw] = [v.s.c[i]!, (somma / BANDA) * 1.5, peso / volume];
    if (c > Math.max(a, v.ieri) + larga && c > vw) return [{ titolo: v.titolo, verso: 1, da: k, quanto: (c - Math.max(a, v.ieri)) / larga }];
    const cresce = resa(v.allora, v.ieri);
    if (c < Math.min(a, v.ieri) - larga && c < vw && cresce !== null && cresce <= 0.02) return [{ titolo: v.titolo, verso: -1, da: k, quanto: (Math.min(a, v.ieri) - c) / larga }];
  }
  return [];
}

export const IDEE: Record<string, (vv: Vista[]) => Segnale[]> = {
  BANDA: (vv) => vv.flatMap(banda),
  SALTO: (vv) => conSoglia(vv, 1, 0.02, (v) => resa(v.ieri, apre(v))),
  NOTTE: (vv) => classifica(vv, 1, (v) => resa(v.ieri, apre(v))),
  IERI: (vv) => classifica(vv, 1, (v) => resa(v.prima, v.ieri)),
  MATTINA: (vv) => classifica(vv, 24, (v) => resa(v.ieri, noto(v.s, 24))),
  AMERICA: (vv) => conSoglia(vv, 79, 0.01, (v) => resa(apre(v), noto(v.s, 79))),
  MEZZORA: (vv) => conSoglia(vv, 93, 0.005, (v) => resa(apre(v), noto(v.s, 6))),
};

export interface Giornata {
  giorno: string;
  /** per ogni operazione, quanto rende «segue» prima dei costi */
  lordi: number[];
}
/** Entra all'apertura della barra; esce alle 17:15. null se manca uno dei due prezzi. */
export function rende(s: Seduta, x: Segnale): number | null {
  const p = s.o[x.da]!;
  const q = s.o[FUORI]! > 0 ? s.o[FUORI]! : noto(s, FUORI);
  return p > 0 && q !== null ? x.verso * (q / p - 1) : null;
}

/** Ogni giornata, coi titoli che hanno scambiato. I giorni con meno di metà dei titoli sono feste o buchi: non contano. */
export function* viste(titoli: Map<string, Storia>, stacchi: Record<string, Stacchi>): Generator<{ giorno: string; vv: Vista[] }> {
  const giorni = [...new Set([...titoli.values()].flatMap((s) => [...s.keys()]))].sort().filter((g) => [...titoli.values()].filter((s) => s.has(g)).length >= titoli.size / 2);
  const suoi = new Map([...titoli].map(([t, s]) => [t, giorni.filter((g) => s.has(g))]));
  const posto = new Map([...titoli.keys()].map((t) => [t, 0]));
  for (const giorno of giorni) {
    const vv: Vista[] = [];
    for (const [titolo, storia] of titoli) {
      const s = storia.get(giorno);
      if (!s) continue;
      const i = posto.get(titolo)!;
      posto.set(titolo, i + 1);
      const [mie, st] = [suoi.get(titolo)!, stacchi[titolo]];
      const f = (g: string) => (st?.split ?? []).reduce((x, q) => (q.data > g && q.data <= giorno ? x * q.rapporto : x), 1);
      const div = (da: string) => (st?.dividendi ?? []).reduce((x, q) => (q.data > da && q.data <= giorno ? x + q.euro : x), 0);
      const chiusa = (n: number) => {
        const g = mie[i - n];
        const c = g === undefined ? null : ultimo(storia.get(g)!);
        return c === null ? null : c / f(g!) - div(g!);
      };
      const passate = i >= BANDA ? mie.slice(i - BANDA, i).map((g) => ({ s: storia.get(g)!, f: f(g) })) : [];
      vv.push({ titolo, s, ieri: chiusa(1), prima: chiusa(2), allora: chiusa(21), passate });
    }
    yield { giorno, vv };
  }
}
/** Tutte le giornate di tutte le idee. */
export function giornate(titoli: Map<string, Storia>, stacchi: Record<string, Stacchi>, idee = IDEE): Record<string, Giornata[]> {
  const out: Record<string, Giornata[]> = Object.fromEntries(Object.keys(idee).map((k) => [k, []]));
  for (const { giorno, vv } of viste(titoli, stacchi)) {
    const di = new Map(vv.map((v) => [v.titolo, v.s]));
    for (const [nome, idea] of Object.entries(idee)) {
      const scelti = idea(vv).sort((a, b) => a.da - b.da || b.quanto - a.quanto || (a.titolo < b.titolo ? -1 : 1)).slice(0, POSTI);
      out[nome]!.push({ giorno, lordi: scelti.flatMap((x) => rende(di.get(x.titolo)!, x) ?? []) });
    }
  }
  return out;
}

const tra = (gg: Giornata[], da: string, a: string) => gg.filter((g) => g.giorno >= da && g.giorno < a);
/** Il capitale giorno per giorno: un sesto a operazione, tolti i costi. */
export const netti = (gg: Giornata[], verso: 1 | -1, costo: number): number[] => gg.map((g) => g.lordi.reduce((s, x) => s + (verso * x - costo) / POSTI, 0));

export interface Esame {
  nome: string;
  verso: 1 | -1;
  x: number[];
  forza: number;
}
/** Il verso lo decidono gli anni della scelta. */
export function esamina(gg: Record<string, Giornata[]>): Esame[] {
  return Object.entries(gg).map(([nome, tutte]) => {
    const g = tra(tutte, ...SCELTA);
    const verso = media(g.flatMap((q) => q.lordi)) >= 0 ? 1 : -1;
    const x = netti(g, verso, COSTI[0]!);
    return { nome, verso, x, forza: forza(x) };
  });
}
export const scegli = (e: Esame[]): Esame | null => e.filter((q) => media(q.x) > 0 && q.forza >= 2).sort((a, b) => b.forza - a.forza)[0] ?? null;

export function regge(tutte: Giornata[], verso: 1 | -1): boolean {
  const pezzi = VERIFICA.map(([, da, a]) => netti(tra(tutte, da, a), verso, COSTI[0]!));
  return pezzi.every((x) => x.length > 0 && media(x) > 0) && forza(pezzi.flat()) >= 2;
}

export function testo(gg: Record<string, Giornata[]>): string {
  const nomeVerso = (v: number) => (v > 0 ? "segue" : "contro");
  const riga = (nome: string, g: Giornata[], verso: 1 | -1, costo: number) => {
    const op = g.flatMap((q) => q.lordi).map((x) => verso * x);
    const x = netti(g, verso, costo);
    const c = conto(x);
    return `   ${nome.padEnd(22)}${String(op.length).padStart(10)}${perc(media(op)).padStart(11)}${perc(media(op.map((q) => q - costo))).padStart(11)}${perc(c.annuo, 0).padStart(12)}${perc(c.calo, 0).padStart(8)}${num(c.forza).padStart(8)}`;
  };
  const testa = `   ${"".padEnd(22)}${"operazioni".padStart(10)}${"lordo/op".padStart(11)}${"netto/op".padStart(11)}${"220 sedute".padStart(12)}${"calo".padStart(8)}${"forza".padStart(8)}`;
  const esami = esamina(gg);
  const s = scegli(esami);
  const out = ["1) LA SCELTA — anni 2020–2022, costi 0,10% a operazione", testa, ...[...esami].sort((a, b) => b.forza - a.forza).map((e) => riga(`${e.nome} ${nomeVerso(e.verso)}`, tra(gg[e.nome]!, ...SCELTA), e.verso, COSTI[0]!)), ""];
  if (!s) return [...out, "Nessuna idea è sopra zero coi costi, con forza almeno 2: la verifica non si apre.", "VERDETTO: nessuna strategia. Le azioni tedesche, di giorno e con questi costi, non danno un vantaggio a nessuna delle sette idee."].join("\n");
  const g = gg[s.nome]!;
  const ok = regge(g, s.verso);
  return [
    ...out,
    `Scelta: ${s.nome}, ${nomeVerso(s.verso)}.`,
    "",
    `2) LA VERIFICA — solo per ${s.nome} ${nomeVerso(s.verso)}`,
    testa,
    ...VERIFICA.map(([nome, da, a]) => riga(nome, tra(g, da, a), s.verso, COSTI[0]!)),
    ...COSTI.slice(1).map((c) => riga(`tutti e due, costi ${num(c * 100, 2)}%`, tra(g, VERIFICA[0]![1], VERIFICA[1]![2]), s.verso, c)),
    "",
    ok ? `VERDETTO: regge. ${s.nome} ${nomeVerso(s.verso)} è sopra zero anche negli anni mai guardati. Prima di fidarsi va seguita dal vivo in simulazione.` : `VERDETTO: non regge. ${s.nome} ${nomeVerso(s.verso)} andava bene negli anni della scelta, non in quelli della verifica.`,
  ].join("\n");
}

/** Dividendi e frazionamenti: chiesti una volta, poi letti dal PC. */
async function leggiStacchi(file: string, titoli: string[], chiave: string): Promise<Record<string, Stacchi>> {
  const avuti = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, Stacchi>) : {};
  const chiedi = async (cosa: "div" | "splits", t: string): Promise<Record<string, unknown>[]> => {
    for (let volta = 0; volta < 4; volta++) {
      const r = await scaricaVero(`https://eodhd.com/api/${cosa}/${t}.XETRA?from=2020-09-01&fmt=json&api_token=${encodeURIComponent(chiave)}`, 30_000).catch(() => null);
      if (r?.stato === 200) return JSON.parse(r.corpo) as Record<string, unknown>[];
      await Bun.sleep(3000 * (volta + 1));
    }
    throw new Error(`${t}: la fonte non dà dividendi e frazionamenti. Rilancia tra qualche minuto.`);
  };
  for (const t of titoli) {
    if (avuti[t]) continue;
    const [d, s] = [await chiedi("div", t), await chiedi("splits", t)];
    avuti[t] = {
      dividendi: d.map((x) => ({ data: String(x.date), euro: Number(x.unadjustedValue ?? x.value) })).filter((x) => x.euro > 0),
      split: s.map((x) => ({ data: String(x.date), rapporto: String(x.split).split("/").map(Number).reduce((a, b) => a / b) })).filter((x) => x.rapporto > 0 && Number.isFinite(x.rapporto)),
    };
  }
  writeFileSync(file, JSON.stringify(avuti));
  return avuti;
}

/** Le barre di tutte le azioni, con dividendi e frazionamenti: scarica solo quello che sul PC non c'è ancora. */
export async function leggiTutte(): Promise<{ titoli: string[]; storie: Map<string, Storia>; stacchi: Record<string, Stacchi> }> {
  const chiave = chiaveEodhd();
  if (!chiave) throw new Error("Non trovo la chiave di EODHD dei desk: si salva con «bun run fonte eodhd --ho-letto» (mai in chat).");
  const cartella = process.env.DESK_RICERCA_GERMANIA ?? join(homedir(), ".desk-ricerca-germania");
  // anche le sei uscite dal DAX: tenere solo chi è rimasto abbellisce
  const titoli = [...DAX, ...USCITE];
  console.log(`Leggo ${titoli.length} azioni tedesche…`);
  const storie = new Map<string, Storia>();
  for (const t of titoli) {
    await leggi(t, cartella, chiave);
    const s: Storia = new Map();
    for (const f of readdirSync(join(cartella, t)).filter((x) => x.endsWith(".csv.gz")).sort()) intere(gunzipSync(readFileSync(join(cartella, t, f))).toString(), s);
    // la seduta di oggi può essere a metà: non conta
    s.delete(giornoLocale(new Date(), FUSO));
    storie.set(t, s);
    if (storie.size % 10 === 0) console.log(`  ${storie.size} fatte`);
  }
  return { titoli, storie, stacchi: await leggiStacchi(join(cartella, "stacchi.json"), titoli, chiave) };
}

if (import.meta.main) {
  try {
    const { titoli, storie, stacchi } = await leggiTutte();
    const gg = giornate(storie, stacchi);
    const n = gg.IERI!;
    console.log(`\nUNA STRATEGIA PER LA GERMANIA — ${titoli.length} azioni, dal ${n[0]!.giorno} al ${n.at(-1)!.giorno} — SIMULAZIONE sul passato, nessun desk toccato\n`);
    console.log(testo(gg));
    process.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
