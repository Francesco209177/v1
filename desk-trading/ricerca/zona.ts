// «Fuori dalla zona»: seguire il Nasdaq 100 quando esce dal suo movimento normale. NON fa parte del desk e non lo cambia.
//
//   bun ricerca/zona.ts          (la prima volta scarica i minuti: qualche minuto; poi solo quelli nuovi)
//
// La regola NON è stata cercata sui dati: è quella pubblicata nel maggio 2024 da Zarattini, Aziz e Barbon («Beat the Market:
// An Effective Intraday Momentum Strategy for S&P500 ETF») coi suoi parametri, applicata a QQQ, il fondo sul Nasdaq 100.
//   la zona    a ogni ora, quanto si allontana di solito dall'apertura (media delle 14 sedute prima, alla stessa ora);
//              sopra parte dal più alto tra apertura e chiusura di ieri, sotto dal più basso
//   quando     si guarda ogni mezz'ora, dalle 10:00 alle 15:30 di New York
//   si entra   LONG sopra la zona e sopra il prezzo medio del giorno (VWAP), SHORT sotto tutti e due
//   si esce    appena, a una mezz'ora, il prezzo torna dentro la zona o passa il VWAP; comunque alla chiusura
// Mai posizioni di notte. Per avvicinarsi al 25% l'anno serve la leva: si compra TQQQ (3 volte il Nasdaq) per il long e SQQQ
// (3 volte al contrario) per lo short, con tutto il capitale. Tre volte i guadagni e tre volte le perdite.
//
// Com'è stata scelta (24/12/2026): cinque regole pubblicate, provate su cinque titoli americani e sul fondo del FTSE 100; questa
// era la migliore su QQQ dal 2020. Gli anni 2011–2020 di QQQ sono stati guardati solo dopo, come controllo; dal maggio 2024
// in poi lo studio era già uscito. «Regge» vuol dire: sopra zero, coi costi, in tutti e quattro i periodi, forza almeno 2.
// A schermo solo percentuali; i minuti restano sul PC in ~/.desk-ricerca-nasdaq.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { borsaChiusa } from "../src/calendario.ts";
import { fonteDalVivo } from "../src/fonte.ts";
import { ambienteNasdaq } from "../src/nasdaq.ts";
import { giornoLocale, istante, minutiLocali } from "../src/orologio.ts";
import type { FonteConStorico } from "../src/prezzi.ts";
import type { Barra } from "../src/tipi.ts";
import { annuo, forza, media, num, OBIETTIVO, perc, SEDUTE_ANNO } from "./estremi.ts";

export const FUSO = "America/New_York";
export const APERTURA = 9 * 60 + 30;
/** Barre da 5 minuti in una seduta intera. */
export const BARRE = 78;
export const SEDUTE_MEDIA = 14;
/** Le chiusure guardate: la barra che finisce alle 10:00, poi una ogni mezz'ora fino alle 15:30. */
export const SGUARDI = Array.from({ length: 12 }, (_, i) => 5 + 6 * i);
export const LEVA = 3;
/** Costo per lato, su quanto si compra. Lo scarto tra domanda e offerta dei due fondi è un centesimo: circa 0,01% per lato. */
export const COSTI = [0.0002, 0.0003, 0.0005, 0.001];
export const COSTO_BASE = COSTI[0]!;
export const PERIODI: [string, string, string][] = [
  ["2011–2015", "2011", "2016"],
  ["2016–2020", "2016", "2021"],
  ["2021–aprile 2024", "2021", "2024-05"],
  ["dopo lo studio", "2024-05", "9999"],
];

export interface Seduta {
  giorno: string;
  /** 78 barre da 5 minuti; dove non ci sono scambi resta l'ultimo prezzo */
  o: number[];
  h: number[];
  l: number[];
  c: number[];
  v: number[];
  /** l'ultimo prezzo della seduta prima, anche se era corta o bucata e quindi qui non c'è */
  ieri?: number;
}

/** Le barre da 5 minuti di ogni giorno, coi buchi. */
export function perGiorno(barre: Barra[]): Map<string, (Barra | undefined)[]> {
  const per = new Map<string, (Barra | undefined)[]>();
  for (const b of barre) {
    const k = Math.floor((minutiLocali(b.t, FUSO) - APERTURA) / 5);
    if (k < 0 || k >= BARRE) continue;
    const giorno = giornoLocale(b.t, FUSO);
    let s = per.get(giorno);
    if (!s) per.set(giorno, (s = new Array(BARRE).fill(undefined)));
    const x = s[k];
    s[k] = x ? { ...x, h: Math.max(x.h, b.h), l: Math.min(x.l, b.l), c: b.c, v: x.v + b.v } : { ...b };
  }
  return per;
}
const BARRE_CORTA = 42;
/** Da barre di un minuto (o di cinque) a sedute intere. Salta le sedute corte e quelle con più di un decimo di buchi. */
export const sedute = (barre: Barra[]): Seduta[] => leggiSedute(barre).sedute;
/** Le sedute intere, e l'ultimo prezzo dell'ultima giornata di borsa vista (anche corta). */
export function leggiSedute(barre: Barra[]): { sedute: Seduta[]; ultima: string | null; prezzo: number } {
  const per = perGiorno(barre);
  let ultima: string | null = null;
  const out: Seduta[] = [];
  let ieri: number | undefined;
  for (const [giorno, s] of [...per].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const corta = borsaChiusa(giorno, "NASDAQ") !== null;
    if (!corta && s.filter(Boolean).length >= BARRE * 0.9) out.push({ giorno, ...senzaBuchi(s), ...(ieri ? { ieri } : {}) });
    // le sedute corte finiscono alle 13: quello che c'è dopo è fuori seduta
    const fine = s.slice(0, corta ? BARRE_CORTA : BARRE).findLast(Boolean);
    if (fine) [ieri, ultima] = [fine.c, giorno];
  }
  return { sedute: out, ultima, prezzo: ieri ?? Number.NaN };
}
/** Dove non ci sono scambi resta l'ultimo prezzo. */
export function senzaBuchi(s: (Barra | undefined)[]): Omit<Seduta, "giorno" | "ieri"> {
  const g: Omit<Seduta, "giorno" | "ieri"> = { o: [], h: [], l: [], c: [], v: [] };
  let p = s.find(Boolean)!.o;
  for (const b of s) {
    g.o.push(b?.o ?? p);
    g.h.push(b?.h ?? p);
    g.l.push(b?.l ?? p);
    g.c.push(b?.c ?? p);
    g.v.push(b?.v ?? 0);
    p = g.c.at(-1)!;
  }
  return g;
}

export type Verso = 1 | -1 | 0;
/** La decisione a uno sguardo, solo con quello che si sa in quel momento. */
export function decidi(posizione: Verso, prezzo: number, sopra: number, sotto: number, vwap: number): Verso {
  if (posizione === 1 && prezzo >= Math.max(sopra, vwap)) return 1;
  if (posizione === -1 && prezzo <= Math.min(sotto, vwap)) return -1;
  return prezzo > sopra && prezzo > vwap ? 1 : prezzo < sotto && prezzo < vwap ? -1 : 0;
}

/** Di quanto si allontana di solito a quell'ora. «prima» sono le 14 sedute prima. */
export const larghezza = (prima: Seduta[], k: number) => media(prima.map((s) => Math.abs(s.c[k]! / s.o[0]! - 1)));
/** Il prezzo medio del giorno pesato sugli scambi, fino alla barra k compresa. */
export function prezzoMedio(s: Pick<Seduta, "h" | "l" | "c" | "v">, k: number): number {
  let [valore, volume] = [0, 0];
  for (let i = 0; i <= k; i++) {
    valore += ((s.h[i]! + s.l[i]! + s.c[i]!) / 3) * s.v[i]!;
    volume += s.v[i]!;
  }
  return volume ? valore / volume : s.c[k]!;
}
/** Lo sguardo alla fine della barra k: il desk dal vivo e lo studio usano questa, uguale. */
export function sguardo(posizione: Verso, prima: Seduta[], ieri: number, s: Pick<Seduta, "o" | "h" | "l" | "c" | "v">, k: number): Verso {
  const [largo, apre] = [larghezza(prima, k), s.o[0]!];
  return decidi(posizione, s.c[k]!, Math.max(apre, ieri) * (1 + largo), Math.min(apre, ieri) * (1 - largo), prezzoMedio(s, k));
}
/** Un salto così tra ieri e oggi è un frazionamento, non un movimento. */
export const saltoStrano = (apre: number, ieri: number) => !(apre / ieri > 0.8 && apre / ieri < 1.25);

export interface Operazione {
  giorno: string;
  verso: 1 | -1;
  /** barra all'apertura della quale si entra */
  da: number;
  /** barra all'apertura della quale si esce; BARRE vuol dire alla chiusura */
  a: number;
}

/** Le operazioni della regola. I giorni senza zona (i primi 14, o un salto da frazionamento) danno «null»: non si contano. */
export function operazioni(ss: Seduta[]): { giorno: string; operazioni: Operazione[] | null }[] {
  return ss.map((s, d) => {
    const { giorno } = s;
    const ieri = s.ieri ?? ss[d - 1]?.c.at(-1) ?? Number.NaN;
    if (d < SEDUTE_MEDIA || saltoStrano(s.o[0]!, ieri)) return { giorno, operazioni: null };
    const [prima, fatte] = [ss.slice(d - SEDUTE_MEDIA, d), [] as Operazione[]];
    let [posizione, da] = [0 as Verso, 0];
    for (const k of SGUARDI) {
      const nuova = sguardo(posizione, prima, ieri, s, k);
      if (nuova === posizione) continue;
      if (posizione) fatte.push({ giorno, verso: posizione, da, a: k + 1 });
      [posizione, da] = [nuova, k + 1];
    }
    if (posizione) fatte.push({ giorno, verso: posizione, da, a: BARRE });
    return { giorno, operazioni: fatte };
  });
}

const prezzo = (s: Seduta, k: number) => (k === BARRE ? s.c.at(-1)! : s.o[k]!);

export interface Giorno {
  giorno: string;
  /** il risultato di ogni operazione prima dei costi, sul capitale impiegato */
  lordi: number[];
}
/** Con QQQ e una leva tonda: serve per gli anni in cui i fondi non li abbiamo. */
export function conLeva(ss: Seduta[], leva = LEVA): Giorno[] {
  const per = new Map(ss.map((s) => [s.giorno, s]));
  return operazioni(ss).flatMap(({ giorno, operazioni: fatte }) => (fatte ? [{ giorno, lordi: fatte.map((x) => leva * x.verso * (prezzo(per.get(giorno)!, x.a) / prezzo(per.get(giorno)!, x.da) - 1)) }] : []));
}
/** Coi prezzi veri dei due fondi: si compra il primo per il long, il secondo per lo short. Il segnale resta quello di QQQ. */
export function coiFondi(ss: Seduta[], su: Seduta[], giu: Seduta[]): Giorno[] {
  const [a, b] = [new Map(su.map((s) => [s.giorno, s])), new Map(giu.map((s) => [s.giorno, s]))];
  return operazioni(ss).flatMap(({ giorno, operazioni: fatte }) => {
    const [x, y] = [a.get(giorno), b.get(giorno)];
    if (!fatte || !x || !y) return [];
    return [{ giorno, lordi: fatte.map((o) => prezzo(o.verso > 0 ? x : y, o.a) / prezzo(o.verso > 0 ? x : y, o.da) - 1) }];
  });
}
export const netti = (gg: Giorno[], costo: number): number[] => gg.map((g) => g.lordi.reduce((s, x) => s * (1 + x - 2 * costo), 1) - 1);

export interface Conto {
  sedute: number;
  /** rendimento composto in 220 sedute, al passo del periodo */
  annuo: number;
  forza: number;
  /** la discesa più grande dal punto più alto */
  calo: number;
}
export function conto(x: number[]): Conto {
  let [ora, massimo, calo] = [1, 1, 0];
  for (const r of x) {
    ora *= 1 + r;
    massimo = Math.max(massimo, ora);
    calo = Math.min(calo, ora / massimo - 1);
  }
  return { sedute: x.length, annuo: x.length ? annuo(ora ** (1 / x.length) - 1) : 0, forza: forza(x), calo };
}
/** Tutte le finestre di 220 sedute di fila: che anno sarebbe stato, cominciando in un giorno qualunque. */
export function finestre(x: number[]): { mediana: number; sopra: number; perdita: number; peggiore: number } | null {
  if (x.length < SEDUTE_ANNO) return null;
  const f = x.slice(SEDUTE_ANNO - 1).map((_, i) => x.slice(i, i + SEDUTE_ANNO).reduce((s, r) => s * (1 + r), 1) - 1).sort((a, b) => a - b);
  const quota = (si: (r: number) => boolean) => f.filter(si).length / f.length;
  return { mediana: f[f.length >> 1]!, sopra: quota((r) => r >= OBIETTIVO), perdita: quota((r) => r < 0), peggiore: f[0]! };
}

export function regge(gg: Giorno[]): boolean {
  const x = netti(gg, COSTO_BASE);
  return forza(x) >= 2 && PERIODI.every(([, da, a]) => media(x.filter((_, i) => gg[i]!.giorno >= da && gg[i]!.giorno < a)) > 0);
}

const p0 = (x: number) => perc(x, 0);
const rigaConto = (nome: string, c: Conto) => `   ${nome.padEnd(26)}${String(c.sedute).padStart(7)}${p0(c.annuo).padStart(12)}${p0(c.calo).padStart(13)}${num(c.forza).padStart(8)}`;
const TESTA = `   ${"".padEnd(26)}${"sedute".padStart(7)}${"all'anno".padStart(12)}${"calo massimo".padStart(13)}${"forza".padStart(8)}`;

export function testo(qqq: Giorno[], fondi: Giorno[]): string {
  const out: string[] = [];
  const x = netti(qqq, COSTO_BASE);
  out.push("1) IN QUATTRO PERIODI — segnali e prezzi di QQQ, 3 volte, costo 0,02% per lato", TESTA);
  for (const [nome, da, a] of PERIODI) out.push(rigaConto(nome, conto(x.filter((_, i) => qqq[i]!.giorno >= da && qqq[i]!.giorno < a))));
  out.push(rigaConto("tutto", conto(x)), "");
  if (fondi.length) {
    out.push(`2) COI PREZZI VERI DEI DUE FONDI (TQQQ e SQQQ) — dal ${fondi[0]!.giorno} al ${fondi.at(-1)!.giorno}`, TESTA);
    for (const c of COSTI) out.push(rigaConto(`costo ${num(c * 100, 2)}% per lato`, conto(netti(fondi, c))));
    const y = netti(fondi, COSTO_BASE);
    const anni = [...new Set(fondi.map((g) => g.giorno.slice(0, 4)))];
    out.push(`   anno per anno (0,02%): ${anni.map((a) => `${a} ${p0(y.reduce((s, r, i) => (fondi[i]!.giorno.startsWith(a) ? s * (1 + r) : s), 1) - 1)}`).join(", ")}`);
    const tutte = fondi.flatMap((g) => g.lordi.map((r) => r - 2 * COSTO_BASE));
    out.push(`   operazioni: ${num(tutte.length / fondi.length)} al giorno, vinte ${Math.round((tutte.filter((r) => r > 0).length / tutte.length) * 100)} su 100; giornata peggiore ${perc(Math.min(...y), 1)}`);
    const f = finestre(y);
    if (f) out.push(`   220 sedute cominciando in un giorno qualunque: a metà classifica ${p0(f.mediana)}; almeno +25% ${Math.round(f.sopra * 100)} volte su 100; in perdita ${Math.round(f.perdita * 100)} su 100; la peggiore ${p0(f.peggiore)}`);
    out.push("");
  }
  out.push(
    regge(qqq)
      ? "VERDETTO: regge. Sopra zero in tutti e quattro i periodi, coi costi. Resta una prova sul passato: prima di fidarsi va seguita dal vivo in simulazione."
      : "VERDETTO: non regge in tutti e quattro i periodi.",
  );
  return out.join("\n");
}

// ───────────────────────────── i minuti, sul PC

const cartellaRicerca = () => process.env.DESK_RICERCA_NASDAQ ?? join(homedir(), ".desk-ricerca-nasdaq");
/** Un file per titolo e per trimestre: quelli finiti non si riscaricano. */
export function trimestri(dal: string, adesso: Date): { nome: string; da: Date; a: Date; finito: boolean }[] {
  const out: { nome: string; da: Date; a: Date; finito: boolean }[] = [];
  for (let [y, q] = [Number(dal.slice(0, 4)), Math.floor((Number(dal.slice(5, 7)) - 1) / 3)]; ; [y, q] = q === 3 ? [y + 1, 0] : [y, q + 1]) {
    const inizio = (anno: number, t: number) => istante(`${anno}-${String(t * 3 + 1).padStart(2, "0")}-01`, 0, FUSO);
    const [da, a] = [inizio(y, q), q === 3 ? inizio(y + 1, 0) : inizio(y, q + 1)];
    if (da > adesso) return out;
    // la fonte chiude una giornata qualche ora dopo: un trimestre è finito due giorni dopo la sua fine
    out.push({ nome: `${y}-T${q + 1}`, da, a: a < adesso ? a : adesso, finito: +adesso > +a + 2 * 86_400_000 });
  }
}

export async function leggi(fonte: Pick<FonteConStorico, "storico">, cartella: string, titolo: string, dal: string, di: (r: string) => void, adesso = new Date()): Promise<Seduta[]> {
  const dir = join(cartella, titolo);
  mkdirSync(dir, { recursive: true });
  const tutti = trimestri(dal, adesso);
  const mancano = tutti.filter((t) => !existsSync(join(dir, `${t.nome}.json.gz`)));
  if (mancano.length) di(`${titolo}: scarico ${mancano.length} trimestri…`);
  const out: Seduta[] = [];
  for (const t of tutti) {
    const file = join(dir, `${t.nome}.json.gz`);
    if (existsSync(file)) out.push(...(JSON.parse(gunzipSync(readFileSync(file)).toString()) as Seduta[]));
    else {
      const nuove = sedute(await fonte.storico(titolo, t.da, t.a));
      if (t.finito && nuove.length) writeFileSync(file, gzipSync(JSON.stringify(nuove)));
      out.push(...nuove);
    }
  }
  return out;
}

if (import.meta.main) {
  Object.assign(process.env, ambienteNasdaq(process.env));
  try {
    const di = (r: string) => console.log(r);
    // i due fondi solo da quando ci servono come conferma: prima basta QQQ
    const [fonte, dove] = [fonteDalVivo(), cartellaRicerca()];
    const [qqq, su, giu] = await Promise.all([leggi(fonte, dove, "QQQ.US", "2011-04-01", di), leggi(fonte, dove, "TQQQ.US", "2020-10-01", di), leggi(fonte, dove, "SQQQ.US", "2020-10-01", di)]);
    if (qqq.length < 300) throw new Error("La fonte ha dato troppe poche sedute di QQQ: niente conti.");
    console.log(`\nFUORI DALLA ZONA — Nasdaq 100, dal ${qqq[0]!.giorno} al ${qqq.at(-1)!.giorno} — SIMULAZIONE sul passato, nessun desk toccato\n`);
    console.log(testo(conLeva(qqq), coiFondi(qqq, su, giu)));
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
