// Londra · il muro dei costi. Solo ricerca: non tocca nessun desk, nessun servizio, nessuna regola.
//
// Non è una strategia e non sceglie parametri. Misura, sui minuti già salvati sul PC (FTSE 100 e FTSE 250, dal 2021 al
// 2023), quanto si muovono i titoli tra l'entrata e l'uscita, e quindi quante volte su 100 bisognerebbe indovinare la
// direzione (long o short) per fare il 25% l'anno al netto dei costi:
//   - con i costi del desk di Londra: 0,10% per lato più 0,50% di bollo sull'acquisto, cioè 0,70% il giro;
//   - senza bollo (strumenti esenti): 0,20% il giro.
// Le tenute: dalle 08:31, 09:31, 11:15, 13:30 o 14:30 alle 16:15 della stessa seduta, oppure dalle 16:15 alle 16:15 dopo
// 1, 5 o 20 sedute.
//
// È il conto più favorevole che si possa fare: capitale sempre tutto investito, un giro dopo l'altro, nessuna perdita
// oltre il movimento medio. «Più mossi» sono il quinto dei titoli con la volatilità più alta nelle 20 sedute prima
// (lo si sa prima di entrare). Se anche così serve indovinare quasi sempre, il 25% con quei costi e quella tenuta non
// è alla portata di nessuna regola, e cercarla con altre combinazioni porta solo a regole che funzionano sul passato.
//
// Il 2024, il 2025 e il 2026 restano chiusi: nessuna data dopo il 2023-12-31, nemmeno per le uscite.
// A schermo e in ~/.desk-ricerca-londra/muro.csv solo etichette, conteggi e percentuali: niente prezzi, niente codici.
//
//   bun ricerca/londra/muro.ts
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { barreA, type Indicizzate, indicizza, leggiSimboli, mezzanotteLondra } from "./audit.ts";
import { corta, type Indice, INDICI, NOME_INDICE, sedute } from "./calendario.ts";
import { type Composizione, leggiComposizione, membriIl, seduteVerificate } from "./composizione.ts";
import { cartellaRicerca, leggiPezzo, pezziInCache } from "./scarico.ts";

export const PERIODO = { riscaldamento: "2020-11-02", dal: "2021-01-01", al: "2023-12-31" } as const;
export const OBIETTIVO = 0.25;
export const COSTI = { "con bollo": 0.007, "senza bollo": 0.002 } as const;
export type Costo = keyof typeof COSTI;
/** minuti di Londra dall'inizio del giorno: 08:31, 09:31, 11:15, 13:30, 14:30 */
export const ENTRATE = [511, 571, 675, 810, 870];
/** 16:15 */
export const USCITA = 975;
export const SEDUTE_AVANTI = [1, 5, 20] as const;
/** l'ultimo prezzo prima dell'ora si cerca in questi minuti */
const FINESTRA = 10;
/** oltre questi movimenti è quasi sempre un frazionamento, un raggruppamento o un errore della fonte: si scartano e si contano */
export const TETTO = { giornata: 0.2, 1: 0.25, 5: 0.4, 20: 0.6 } as const;
export const QUOTA_PIU_MOSSI = 0.2;
const VOL_SEDUTE = 20;
const ORE = [...ENTRATE, USCITA];
const J_USCITA = ORE.length - 1;
/** per giorno: i prezzi alle ORE, poi massimo e minimo dall'entrata alle 16:14 per ogni entrata */
export const COLONNE = ORE.length + 2 * ENTRATE.length;

const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

export interface Orizzonte {
  nome: string;
  giornata: boolean;
  /** colonna dell'entrata in ORE */
  j: number;
  /** sedute dopo l'entrata (0 = stessa seduta) */
  avanti: number;
  tetto: number;
}

export const ORIZZONTI: Orizzonte[] = [
  ...ENTRATE.map((m, j) => ({ nome: `${hhmm(m)}→16:15`, giornata: true, j, avanti: 0, tetto: TETTO.giornata })),
  ...SEDUTE_AVANTI.map((h) => ({ nome: h === 1 ? "1 seduta" : `${h} sedute`, giornata: false, j: J_USCITA, avanti: h, tetto: TETTO[h] })),
];

// ───────────────────────────── i conti che non dipendono dai dati

/** Il lordo che serve in media a ogni giro per fare l'obiettivo in un anno, coi costi del giro. */
export function fabbisogno(giriAnno: number, costo: number, obiettivo = OBIETTIVO): number {
  return (1 + obiettivo) ** (1 / giriAnno) - 1 + costo;
}

/**
 * Quante volte su 1 bisognerebbe indovinare la direzione, a parità di movimento, per avere in media «serve» lordo a
 * giro quando il movimento medio è «movimento»: (2p − 1) × movimento = serve. Null se non basta nemmeno indovinare sempre.
 */
export function precisioneNecessaria(serve: number, movimento: number): number | null {
  if (!(movimento > 0) || serve > movimento) return null;
  return 0.5 + serve / (2 * movimento);
}

// ───────────────────────────── i prezzi alle ore fisse, dalla cache del PC

export interface Prezzi {
  giorni: string[];
  /** per identificativo: giorni × COLONNE, NaN dove manca */
  per: Map<string, Float64Array>;
}

const px = (a: Float64Array, i: number, j: number) => a[i * COLONNE + j]!;
const estremo = (a: Float64Array, i: number, j: number, minimo: boolean) => a[i * COLONNE + ORE.length + 2 * j + (minimo ? 1 : 0)]!;

/** L'ultimo prezzo valido nei minuti prima di «m» (al massimo FINESTRA minuti prima). */
function prezzoPrima(ix: Indicizzate, base: number, m: number): number {
  for (let k = m - 1; k >= m - FINESTRA; k--)
    for (const b of barreA(ix, base + k)) if (typeof b.c === "number" && Number.isFinite(b.c) && b.c > 0) return b.c;
  return Number.NaN;
}

/** Per ogni entrata, il massimo e il minimo delle barre dal minuto dell'entrata a quello delle 16:14. */
function estremi(ix: Indicizzate, base: number): number[] {
  const out = new Array<number>(2 * ENTRATE.length).fill(Number.NaN);
  let hi = Number.NEGATIVE_INFINITY;
  let lo = Number.POSITIVE_INFINITY;
  let e = ENTRATE.length - 1;
  for (let m = USCITA - 1; m >= ENTRATE[0]!; m--) {
    const k = ix.primo.get(base + m);
    if (k !== undefined) {
      const h = ix.barre.h[k];
      const l = ix.barre.l[k];
      if (typeof h === "number" && typeof l === "number" && Number.isFinite(h) && l > 0 && h >= l) {
        if (h > hi) hi = h;
        if (l < lo) lo = l;
      }
    }
    while (e >= 0 && m === ENTRATE[e]) {
      if (hi > 0) {
        out[2 * e] = hi;
        out[2 * e + 1] = lo;
      }
      e--;
    }
  }
  return out;
}

export function leggiPrezzi(cartella: string, comp: Pick<Composizione, "codici">, giorni: string[], ids: Iterable<string>, di?: (r: string) => void): Prezzi {
  if (giorni.some((g) => g > PERIODO.al)) throw new Error("Il 2024, il 2025 e il 2026 restano chiusi per la verifica indipendente: niente date dopo il 2023.");
  const posto = new Map(giorni.map((g, i) => [g, i]));
  const per = new Map<string, Float64Array>();
  const elenco = [...ids];
  for (const [n, id] of elenco.entries()) {
    const a = new Float64Array(giorni.length * COLONNE).fill(Number.NaN);
    for (const codice of [...(comp.codici.get(id) ?? [])].sort())
      for (const p of pezziInCache(cartella, codice).riusciti) {
        const dentro = giorni.filter((g) => g >= p.dal && g < p.al);
        if (!dentro.length) continue;
        const ix = indicizza([leggiPezzo(p.file).barre]);
        for (const g of dentro) {
          const i = posto.get(g)!;
          const base = mezzanotteLondra(g);
          ORE.forEach((m, j) => {
            const k = i * COLONNE + j;
            if (Number.isNaN(a[k]!)) a[k] = prezzoPrima(ix, base, m);
          });
          const k0 = i * COLONNE + ORE.length;
          if (Number.isNaN(a[k0]!)) estremi(ix, base).forEach((x, t) => (a[k0 + t] = x));
        }
      }
    per.set(id, a);
    if (di && (n + 1) % 50 === 0) di(`  letti ${n + 1} titoli su ${elenco.length}`);
  }
  return { giorni, per };
}

// ───────────────────────────── la misura

export type Gruppo = "tutti" | "più mossi";

export interface Riga {
  indice: Indice;
  orizzonte: string;
  gruppo: Gruppo;
  casi: number;
  scartati: number;
  /** media del movimento in valore assoluto */
  movimento: number;
  /** in giornata: la media del meglio possibile (direzione giusta e uscita nel minuto migliore); NaN per più sedute */
  meglio: number;
  mediana: number;
  /** media col segno: quanto dà comprare sempre */
  deriva: number;
  giriAnno: number;
  serve: Record<Costo, number>;
  precisione: Record<Costo, number | null>;
  /** quota dei casi in cui il movimento supera il costo del giro */
  oltreCosto: Record<Costo, number>;
  /** comprare tutti e tenere, un giro dopo l'altro: rendimento annuo netto */
  tenere: Record<Costo, number>;
}

/** Volatilità delle chiusure delle 20 sedute prima di «i» (serve almeno 15 rendimenti; i salti da frazionamento no). */
function volatilita(a: Float64Array, i: number): number {
  const r: number[] = [];
  for (let t = Math.max(1, i - VOL_SEDUTE + 1); t < i; t++) {
    const x = px(a, t - 1, J_USCITA);
    const y = px(a, t, J_USCITA);
    if (x > 0 && y > 0 && Math.abs(y / x - 1) <= TETTO[1]) r.push(y / x - 1);
  }
  if (r.length < 15) return Number.NaN;
  const m = r.reduce((s, x) => s + x, 0) / r.length;
  return Math.sqrt(r.reduce((s, x) => s + (x - m) ** 2, 0) / (r.length - 1));
}

const mediana = (x: number[]) => {
  if (!x.length) return Number.NaN;
  const s = [...x].sort((a, b) => a - b);
  const k = Math.floor(s.length / 2);
  return s.length % 2 ? s[k]! : (s[k - 1]! + s[k]!) / 2;
};

export function misura(p: Prezzi, membri: (indice: Indice, giorno: string) => string[], verificate: Record<Indice, Set<string>>, seduteAnno: number): Riga[] {
  if (p.giorni.some((g) => g > PERIODO.al)) throw new Error("Il 2024, il 2025 e il 2026 restano chiusi: niente date dopo il 2023.");
  type Acc = { ass: number[]; somma: number; scartati: number; meglio: number; nMeglio: number };
  const vuoto = (): Acc => ({ ass: [], somma: 0, scartati: 0, meglio: 0, nMeglio: 0 });
  const acc = new Map<string, Acc>();
  const prendi = (k: string) => acc.get(k) ?? (acc.set(k, vuoto()), acc.get(k)!);
  for (const indice of INDICI)
    for (const [i, g] of p.giorni.entries()) {
      if (g < PERIODO.dal || !verificate[indice].has(g)) continue;
      const qui = membri(indice, g)
        .map((id) => ({ id, a: p.per.get(id) }))
        .filter((x): x is { id: string; a: Float64Array } => !!x.a);
      const conVol = qui.map((x) => ({ ...x, v: volatilita(x.a, i) })).filter((x) => Number.isFinite(x.v));
      conVol.sort((x, y) => y.v - x.v || (x.id < y.id ? -1 : 1));
      const mossi = new Set(conVol.slice(0, Math.ceil(conVol.length * QUOTA_PIU_MOSSI)).map((x) => x.id));
      for (const o of ORIZZONTI)
        for (const { id, a } of qui) {
          const entrata = px(a, i, o.j);
          const uscita = o.giornata ? px(a, i, J_USCITA) : i + o.avanti < p.giorni.length ? px(a, i + o.avanti, J_USCITA) : Number.NaN;
          if (!(entrata > 0 && uscita > 0)) continue;
          const r = uscita / entrata - 1;
          const hi = o.giornata ? estremo(a, i, o.j, false) : Number.NaN;
          const lo = o.giornata ? estremo(a, i, o.j, true) : Number.NaN;
          const meglio = hi > 0 && lo > 0 ? Math.max(hi / entrata - 1, 1 - lo / entrata, Math.abs(r)) : Number.NaN;
          for (const gruppo of ["tutti", ...(mossi.has(id) ? ["più mossi"] : [])] as Gruppo[]) {
            const x = prendi(`${indice}|${o.nome}|${gruppo}`);
            if (Math.abs(r) > o.tetto) {
              x.scartati++;
              continue;
            }
            x.ass.push(Math.abs(r));
            x.somma += r;
            if (meglio <= o.tetto) {
              x.meglio += meglio;
              x.nMeglio++;
            }
          }
        }
    }
  const righe: Riga[] = [];
  for (const indice of INDICI)
    for (const o of ORIZZONTI)
      for (const gruppo of ["tutti", "più mossi"] as Gruppo[]) {
        const x = acc.get(`${indice}|${o.nome}|${gruppo}`) ?? vuoto();
        const casi = x.ass.length;
        const movimento = casi ? x.ass.reduce((s, y) => s + y, 0) / casi : Number.NaN;
        const deriva = casi ? x.somma / casi : Number.NaN;
        const giriAnno = o.giornata ? seduteAnno : seduteAnno / o.avanti;
        const perCosto = <T>(f: (c: number) => T) => Object.fromEntries(Object.entries(COSTI).map(([k, c]) => [k, f(c)])) as Record<Costo, T>;
        const serve = perCosto((c) => fabbisogno(giriAnno, c));
        righe.push({
          indice,
          orizzonte: o.nome,
          gruppo,
          casi,
          scartati: x.scartati,
          movimento,
          meglio: x.nMeglio ? x.meglio / x.nMeglio : Number.NaN,
          mediana: mediana(x.ass),
          deriva,
          giriAnno,
          serve,
          precisione: perCosto((c) => precisioneNecessaria(fabbisogno(giriAnno, c), movimento)),
          oltreCosto: perCosto((c) => (casi ? x.ass.filter((y) => y > c).length / casi : Number.NaN)),
          tenere: perCosto((c) => (casi ? Math.max(0, 1 + deriva - c) ** giriAnno - 1 : Number.NaN)),
        });
      }
  return righe;
}

// ───────────────────────────── a schermo e nel CSV

const pc = (x: number, d = 2) => (Number.isFinite(x) ? `${(x * 100).toFixed(d).replace(".", ",")}%` : "ND");
const su100 = (p: number | null) => (p === null ? "impossibile" : `${Math.ceil(p * 100)} su 100`);
const indovinare = (r: Riga, k: Costo) => (r.casi ? su100(r.precisione[k]) : "ND");

export function csv(righe: Riga[]): string {
  const c = Object.keys(COSTI) as Costo[];
  const testa = ["indice", "tenuta", "gruppo", "casi", "scartati", "movimento_medio", "meglio_possibile", "movimento_mediano", "deriva", "giri_anno", ...c.flatMap((k) => [`serve_${k}`, `indovinare_${k}`, `oltre_costo_${k}`, `tenere_annuo_${k}`])];
  const n = (x: number | null) => (x === null || !Number.isFinite(x) ? "ND" : x.toFixed(6));
  const righeCsv = righe.map((r) =>
    [r.indice, r.orizzonte, r.gruppo, r.casi, r.scartati, n(r.movimento), n(r.meglio), n(r.mediana), n(r.deriva), r.giriAnno.toFixed(2), ...c.flatMap((k) => [n(r.serve[k]), n(r.precisione[k]), n(r.oltreCosto[k]), n(r.tenere[k])])].join(","),
  );
  return `${testa.join(",")}\n${righeCsv.join("\n")}\n`;
}

/** Il miglior lordo per operazione trovato nella ricerca di Codex (FTSE 100, entrata alle 11:15): +0,0662%. */
export const LORDO_CODEX = 0.000662;

export function testo(righe: Riga[]): string {
  const out: string[] = [];
  const larghe = (cols: string[][]) => {
    const w = cols[0]!.map((_, i) => Math.max(...cols.map((r) => r[i]!.length)));
    return cols.map((r) => r.map((x, i) => (i < 3 ? x.padEnd(w[i]!) : x.padStart(w[i]!))).join("  ")).join("\n");
  };
  out.push(`Il 25% l'anno netto: quante volte su 100 bisognerebbe indovinare la direzione (${PERIODO.dal.slice(0, 4)}–${PERIODO.al.slice(0, 4)}).`);
  out.push("Conto più favorevole: capitale sempre tutto investito, un giro dopo l'altro. Una moneta indovina 50 su 100.\n");
  out.push(
    larghe([
      ["Indice", "Tenuta", "Titoli", "Casi", "Movimento medio", "Meglio possibile", "Serve (0,70%)", "Indovinare (0,70%)", "Serve (0,20%)", "Indovinare (0,20%)", "Comprare e tenere (0,70%)"],
      ...righe.map((r) => [
        NOME_INDICE[r.indice],
        r.orizzonte,
        r.gruppo,
        String(r.casi),
        pc(r.movimento),
        r.orizzonte.includes("→") ? pc(r.meglio) : "–",
        pc(r.serve["con bollo"]),
        indovinare(r, "con bollo"),
        pc(r.serve["senza bollo"]),
        indovinare(r, "senza bollo"),
        r.orizzonte.includes("→") ? "–" : `${pc(r.tenere["con bollo"], 1)} l'anno`,
      ]),
    ]),
  );
  const vicino = (k: Costo) =>
    righe
      .filter((r) => r.casi >= 200)
      .sort((a, b) => (a.precisione[k] ?? 9) - (b.precisione[k] ?? 9))[0];
  out.push("");
  for (const k of Object.keys(COSTI) as Costo[]) {
    const r = vicino(k);
    if (r) out.push(`Il punto più vicino al 25% ${k} (${pc(COSTI[k])} il giro): ${NOME_INDICE[r.indice]}, ${r.orizzonte}, ${r.gruppo}: bisognerebbe indovinare ${su100(r.precisione[k])}.`);
  }
  const ref = righe.find((r) => r.indice === "FTSE100" && r.orizzonte === "11:15→16:15" && r.gruppo === "tutti");
  if (ref && Number.isFinite(ref.movimento)) {
    const p = precisioneNecessaria(LORDO_CODEX, ref.movimento);
    const serve = ref.precisione["con bollo"];
    out.push(
      `Per confronto: il miglior lordo trovato da Codex (+0,0662% a operazione, FTSE 100 alle 11:15) vale come indovinare ${su100(p)}; lì, per il 25% con 0,70% di costi, ${serve === null ? "non basterebbe nemmeno indovinare sempre" : `bisognerebbe indovinare ${su100(serve)}`}.`,
    );
  }
  const scartati = righe.filter((r) => r.gruppo === "tutti").reduce((s, r) => s + r.scartati, 0);
  out.push("");
  out.push("Come leggerla:");
  out.push("- «Movimento medio»: di quanto si muove in media un titolo tra entrata e uscita, in su o in giù. È quanto guadagnerebbe chi indovina sempre la direzione, prima dei costi.");
  out.push("- «Meglio possibile» (solo in giornata): chi indovinasse la direzione e uscisse anche nel minuto migliore prima delle 16:15. Nessuna regola, con stop o obiettivi, può fare di più in media.");
  out.push("- «Serve»: il lordo medio a giro per fare il 25% l'anno dopo i costi. «Indovinare»: quante volte su 100 bisognerebbe azzeccare la direzione, a parità di movimento, per averlo. «Impossibile»: non basta nemmeno indovinare sempre.");
  out.push("- «Comprare e tenere»: comprare tutti i titoli dell'indice e tenerli, un giro dopo l'altro, pagando i costi a ogni giro. I dividendi non sono compresi.");
  out.push(`- «Più mossi»: il ${pc(QUOTA_PIU_MOSSI, 0)} dei titoli con la volatilità più alta nelle 20 sedute prima, scelta che si può fare prima di entrare.`);
  out.push(`- Scartati ${scartati} movimenti troppo grandi per essere veri (frazionamenti, raggruppamenti, errori della fonte). Il 2024–2026 resta chiuso.`);
  return out.join("\n");
}

if (import.meta.main) {
  try {
    const cartella = cartellaRicerca();
    const comp = leggiComposizione(join(cartella, "composizione"), leggiSimboli(cartella), PERIODO.al);
    const giorni = sedute(PERIODO.riscaldamento, PERIODO.al).filter((g) => !corta(g));
    const valutati = giorni.filter((g) => g >= PERIODO.dal);
    const verificate = Object.fromEntries(INDICI.map((i) => [i, seduteVerificate(comp, i, PERIODO.dal, PERIODO.al).verificate])) as Record<Indice, Set<string>>;
    const ids = new Set<string>();
    for (const i of INDICI) for (const g of valutati) if (verificate[i].has(g)) for (const id of membriIl(comp, i, g)) ids.add(id);
    console.log(`Leggo i prezzi alle ore fisse di ${ids.size} titoli, dal ${PERIODO.riscaldamento} al ${PERIODO.al} (qualche minuto)…`);
    const prezzi = leggiPrezzi(cartella, comp, giorni, ids, (r) => console.log(r));
    const righe = misura(prezzi, (i, g) => membriIl(comp, i, g), verificate, sedute(PERIODO.dal, PERIODO.al).length / 3);
    writeFileSync(join(cartella, "muro.csv"), csv(righe));
    console.log(`\n${testo(righe)}\n\nScritto anche in ${join(cartella, "muro.csv")}: solo etichette, conteggi e percentuali.`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
