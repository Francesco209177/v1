// La sinusoide sui giorni veri: i minuti che i tre desk hanno raccolto dal vivo nelle ultime sedute, oggi compreso.
//
//   bun ricerca/onda-giorni.ts        Milano, Germania e Nasdaq, pochi secondi
//
// Chiesto dall'utente il 29/12/2026: «non sui dati storici, sui dati che hai elaborato in real in questi giorni, su tutte e tre». La regola è
// quella di onda-alta.ts: si compra dove il prezzo fa il minimo degli ultimi 5 minuti, si vende in cima all'onda; lo short al contrario; stop a
// metà onda (mai meno dello 0,5%), fuori dopo 30 minuti, uscita al minuto dopo come il desk. Da mezz'ora dopo l'apertura a mezz'ora prima della
// chiusura. Ogni segnale conta, senza limite di posti: con pochi giorni serve vedere tutte le onde.
//
// Sono poche giornate, tutte vicine e nelle feste: dicono come si comporta, non se guadagna. Per quello ci sono i vent'anni di onda-conto.ts.
// Legge solo le barre già sul PC; a schermo conteggi, percentuali e soldi finti. Nessun desk toccato.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { giornoLocale, minutiLocali } from "../src/orologio.ts";
import { ambienteDi, dirBarreOggi } from "../src/percorsi.ts";
import { type DeskPiattaforma, deskDiCasa } from "../src/piattaforma.ts";
import { FonteSalvata, segnaSospette, validaBarre } from "../src/prezzi.ts";
import { caricaRegole } from "../src/regole.ts";
import type { Barra } from "../src/tipi.ts";
import { num, perc } from "./estremi.ts";
import { giri, type Giro, onde, type Prova } from "./onda.ts";
import type { Azione } from "./venti.ts";

export const ONDE = [0.005, 0.01, 0.015, 0.02];
const [GIORNATE, IMPORTO] = [15, 1000];
/** Dalle e alle, nel fuso della borsa, e quanto costa un'operazione andata e ritorno; per lo short 0,02% in più in America. */
const BORSE: Record<string, { da: number; a: number; costo: number; short: number }> = {
  milano: { da: 540, a: 1035, costo: 0.001, short: 0 },
  germania: { da: 540, a: 1035, costo: 0.001, short: 0 },
  nasdaq: { da: 570, a: 960, costo: 0.0005, short: 0.0002 },
};
const prova = (altezza: number): Prova => ({ finestra: 5, altezza, riparte: false, mobile: false, mezza: true, comeIlDesk: true });

/** Una seduta come la vogliono le onde: un posto per ogni minuto, NaN dove non si scambia. */
export function seduta(barre: (Barra & { m: number })[], minuti: number): Azione {
  const v = () => new Float32Array(minuti).fill(Number.NaN);
  const a: Azione = { o: v(), h: v(), l: v(), c: v(), f: v(), ieri: new Float32Array(1).fill(Number.NaN) };
  for (const b of barre) if (b.m >= 0 && b.m < minuti) [a.o[b.m], a.h[b.m], a.l[b.m], a.c[b.m]] = [b.o, b.h, b.l, b.c];
  let p = Number.NaN;
  for (let m = 0; m < minuti; m++) {
    if (a.c[m] === a.c[m]) p = a.c[m]!;
    a.f[m] = p;
  }
  return a;
}
export interface Giornata {
  giorno: string;
  /** per ogni altezza dell'onda */
  giri: Giro[][];
}
/** Le giornate di un desk: per ogni titolo le barre di tutti i giorni, già ordinate. */
export function giornate(titoli: Barra[][], fuso: string, da: number, a: number): Giornata[] {
  const minuti = a - da;
  const per = new Map<string, Giornata & { quanti: number }>();
  for (const tutte of titoli) {
    const giorni = tutte.map((b) => giornoLocale(b.t, fuso));
    const male = segnaSospette(tutte, giorni);
    const sue = new Map<string, (Barra & { m: number })[]>();
    tutte.forEach((b, i) => {
      if (male[i]) return;
      if (!sue.has(giorni[i]!)) sue.set(giorni[i]!, []);
      sue.get(giorni[i]!)!.push({ ...b, m: minutiLocali(b.t, fuso) - da });
    });
    for (const [giorno, bb] of sue) {
      let g = per.get(giorno);
      if (!g) per.set(giorno, (g = { giorno, giri: ONDE.map(() => []), quanti: 0 }));
      g.quanti++;
      const x = seduta(bb, minuti);
      // oggi la seduta può essere a metà: si guarda fin dove ci sono prezzi
      const fino = Math.min(minuti, (bb.at(-1)?.m ?? -1) + 1);
      if (fino < 62) continue;
      const o = onde(x, 0, fino, 5);
      ONDE.forEach((altezza, i) => g.giri[i]!.push(...giri(x, 0, fino, o, prova(altezza), minuti)));
    }
  }
  return [...per.values()].filter((g) => g.quanti * 2 >= titoli.length).sort((x, y) => (x.giorno < y.giorno ? -1 : 1)).slice(-GIORNATE).map(({ giorno, giri }) => ({ giorno, giri }));
}
export function testo(nome: string, id: string, gg: Giornata[]): string {
  if (!gg.length) return `${nome.toUpperCase()}: non ci sono ancora giornate salvate.`;
  const { costo, short } = BORSE[id]!;
  const valuta = id === "nasdaq" ? "$" : "€";
  const conto = (g: Giro[]) => {
    const lordo = g.reduce((s, x) => s + x.lordo, 0);
    const spese = g.reduce((s, x) => s + costo + (x.verso < 0 ? short : 0), 0);
    return { q: g.length, lordo, netto: lordo - spese, vinte: g.filter((x) => x.lordo > costo + (x.verso < 0 ? short : 0)).length };
  };
  const soldi = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x * IMPORTO).toFixed(2).replace(".", ",")} ${valuta}`;
  const d = (a: number, b: number) => (b ? a / b : 0);
  const out = [
    `${nome.toUpperCase()} — ${gg.length} ${gg.length === 1 ? "giornata" : "giornate"}, dal ${gg[0]!.giorno.slice(8)}/${gg[0]!.giorno.slice(5, 7)} al ${gg.at(-1)!.giorno.slice(8)}/${gg.at(-1)!.giorno.slice(5, 7)}; costi ${num(costo * 100, 2)}%`,
    `   ${"onda di almeno".padEnd(16)}${"operazioni".padStart(11)}${"al giorno".padStart(11)}${"vinte".padStart(8)}${"prima dei costi".padStart(17)}${"dopo".padStart(10)}${`in tutto, ${IMPORTO} ${valuta} l'una`.padStart(26)}`,
    ...ONDE.map((x, i) => {
      const c = conto(gg.flatMap((g) => g.giri[i]!));
      return `   ${`${num(x * 100)}%`.padEnd(16)}${String(c.q).padStart(11)}${num(c.q / gg.length).padStart(11)}${(c.q ? `${Math.round(d(c.vinte, c.q) * 100)}%` : "").padStart(8)}${(c.q ? perc(d(c.lordo, c.q)) : "").padStart(17)}${(c.q ? perc(d(c.netto, c.q)) : "").padStart(10)}${(c.q ? soldi(c.netto) : "nessuna onda").padStart(26)}`;
    }),
    `   Giorno per giorno, onda di almeno ${num(ONDE[1]! * 100)}%, dopo i costi:`,
    ...gg.map((g) => { const c = conto(g.giri[1]!); return `      ${g.giorno.slice(8)}/${g.giorno.slice(5, 7)}${String(c.q).padStart(6)} operazioni${(c.q ? soldi(c.netto) : "").padStart(14)}`; }),
  ];
  return out.join("\n");
}
/** I titoli di un desk: le barre salvate, più quelle di oggi se la giornata non è ancora chiusa. */
export function leggi(d: DeskPiattaforma, giorni = 45): { titoli: Barra[][]; fuso: string; nomi: string[] } {
  const { titoli, orari } = caricaRegole(d.regole);
  const salvate = new FonteSalvata(d.barre);
  const oggi = giornoLocale(Date.now(), orari.fuso);
  const cartella = dirBarreOggi(ambienteDi("replay", "automatica", d.casa));
  return {
    fuso: orari.fuso,
    nomi: titoli,
    titoli: titoli.map((t) => {
      // bastano le ultime settimane: il Nasdaq sul PC può averne molte di più
      const vecchie = salvate.tutte(t).filter((b) => b.t > Date.now() - giorni * 86_400_000);
      const file = join(cartella, `${t}.json`);
      if (vecchie.some((b) => giornoLocale(b.t, orari.fuso) === oggi) || !existsSync(file)) return vecchie;
      const letto = JSON.parse(readFileSync(file, "utf8")) as { giorno?: string; barre?: unknown };
      return letto.giorno === oggi ? [...vecchie, ...validaBarre(letto.barre, t)] : vecchie;
    }),
  };
}

if (import.meta.main) {
  console.log("LA SINUSOIDE SUI GIORNI VERI — soldi finti, nessun desk toccato\n");
  for (const d of deskDiCasa()) {
    try {
      const { titoli, fuso } = leggi(d);
      console.log(`${testo(d.nome, d.id, giornate(titoli, fuso, BORSE[d.id]!.da, BORSE[d.id]!.a))}\n`);
    } catch (e) {
      console.log(`${d.nome.toUpperCase()}: ${e instanceof Error ? e.message : "errore imprevisto"}\n`);
    }
  }
  console.log("Sono poche giornate, tutte vicine e nelle feste: dicono come si comporta, non se guadagna.");
}
