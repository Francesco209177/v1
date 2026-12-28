// Il desk «dinamico»: si entra dove si sta muovendo qualcosa, si incassa subito, si scappa subito, e si cerca un'altra azione. Tutto il
// giorno, sulle 100 azioni del Nasdaq. Solo ricerca, sui minuti già scaricati fino al 2023: nessun desk toccato, niente dal 2024.
//
//   bun ricerca/dinamico.ts        qualche minuto
//
// Le parole dell'utente (28/12/2026), tradotte in numeri:
//   «cerchi un'opportunità»          ogni minuto, se c'è un posto libero (sono 3, da un terzo di 10.000 €), si prende l'azione che si è
//                                    mossa di più negli ultimi 5 minuti; long se sale, short se scende. Per muoversi si intende
//                                    almeno lo 0,3%, oppure l'1%, oppure il 2%: più è alto, meno si entra e più il titolo «tira»
//   «+0,2% in pochi minuti, esci»    appena fa +0,2% netto si incassa e il posto è libero
//   «ritraccia subito, esci»         da 1 (o 3, o 5) minuti dopo l'ingresso, se a fine minuto è sotto l'ingresso si esce al minuto dopo
//   «stop almeno 0,5%»               se crolla prima, fuori a −0,5%
//   «non resto ad aspettare»         dopo 30 minuti si esce comunque; la stessa azione non si riprende per 15 minuti
// Si prova anche il contrario (short su chi sale, long su chi scende), e «a caso»: azione e verso a sorte negli stessi momenti.
//
// Fissato prima dei numeri: 18 prove (3 soglie × 2 versi × 3 pazienze), costo 0,05% andata e ritorno più 0,02% per lo short. Si
// sceglie sul 2004–2018 la più forte tra quelle sopra zero con forza almeno 2; il 2019–2023 si apre solo per lei.
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { forza, media, num, perc } from "./estremi.ts";
import { EXTRA } from "./tutto-nasdaq.ts";
import { type Azione, BASE, CAPITALE, carica, COSTI, M, POSTI, TRAGUARDO } from "./venti.ts";

const QUOTA = CAPITALE / POSTI;
const SCOPERTO = 0.0002;
export const FINESTRA = 5;
/** Quanto deve essersi mossa un'azione per entrare. */
export const MOSSE = [0.003, 0.01, 0.02];
const STOP = 0.005;
const MASSIMO = 30;
const PAUSA = 15;
const ULTIMI = 30;
/** Quante azioni si tengono in lista a ogni minuto: bastano per riempire i posti saltando quelle già prese. */
const LISTA = 12;
export const PAZIENZE = [1, 3, 5];
export const PROVE = [
  ...MOSSE.flatMap((mossa, w) => (["segue", "contro"] as const).flatMap((modo) => PAZIENZE.map((pazienza) => ({ mossa, w, modo: modo as "segue" | "contro" | "a caso", pazienza })))),
  ...PAZIENZE.map((pazienza) => ({ mossa: MOSSE[0]!, w: 0, modo: "a caso" as "segue" | "contro" | "a caso", pazienza })),
];
type Prova = (typeof PROVE)[number];
const PRIMO = 2004;
const ULTIMO = 2023;
const VERIFICA = "2019";

/** Per ogni minuto, le azioni che negli ultimi 5 si sono mosse almeno di «mossa», dalla più forte: [azione, verso della mossa]. */
export function occasioni(azioni: Azione[], d: number, minuti: number, mossa: number): [number, 1 | -1][][] {
  const out: [number, 1 | -1][][] = [];
  for (let m = 0; m < minuti; m++) {
    const x: { t: number; q: number }[] = [];
    if (m >= FINESTRA && m < minuti - ULTIMI)
      for (let t = 0; t < azioni.length; t++) {
        const f = azioni[t]!.f;
        const q = f[d * M + m]! / f[d * M + m - FINESTRA]! - 1;
        if (Math.abs(q) >= mossa && Math.abs(q) < 0.2) x.push({ t, q });
      }
    out.push(x.sort((a, b) => Math.abs(b.q) - Math.abs(a.q)).slice(0, LISTA).map(({ t, q }) => [t, q > 0 ? 1 : -1]));
  }
  return out;
}

export interface Giornata {
  netto: number;
  operazioni: number;
  /** [incassate a +0,2%, uscite perché in rosso, stop, tempo scaduto o sera] */
  fini: [number, number, number, number];
}
interface Aperta {
  t: number;
  v: 1 | -1;
  p: number;
  da: number;
  /** si esce all'apertura del minuto dopo: 1 perché in rosso, 3 perché è passato il tempo */
  esce: 0 | 1 | 3;
}
export function giornata(azioni: Azione[], d: number, minuti: number, liste: [number, 1 | -1][][], prova: Pick<Prova, "modo" | "pazienza">, costo: number, sorte: () => number): Giornata {
  const e: Giornata = { netto: 0, operazioni: 0, fini: [0, 0, 0, 0] };
  const base = d * M;
  const riposo = new Map<number, number>();
  let aperte: Aperta[] = [];
  const spese = (v: 1 | -1) => costo + (v < 0 && costo ? SCOPERTO : 0);
  const chiudi = (x: Aperta, prezzo: number, perche: 0 | 1 | 2 | 3, m: number) => {
    e.netto += QUOTA * (x.v * (prezzo / x.p - 1) - spese(x.v));
    e.fini[perche]++;
    riposo.set(x.t, m + PAUSA);
    return false;
  };
  for (let m = 1; m < minuti; m++) {
    // prima chi deve uscire a questa apertura, poi i posti liberi
    aperte = aperte.filter((x) => {
      const o = azioni[x.t]!.o[base + m]!;
      return x.esce && o === o ? chiudi(x, o, x.esce, m) : true;
    });
    for (const [t, mossa] of liste[m - 1]!) {
      if (aperte.length >= POSTI) break;
      const o = azioni[t]!.o[base + m]!;
      if (o !== o || aperte.some((x) => x.t === t) || (riposo.get(t) ?? 0) > m) continue;
      let [quale, v] = [t, prova.modo === "contro" ? (-mossa as 1 | -1) : mossa];
      if (prova.modo === "a caso") {
        quale = Math.floor(sorte() * azioni.length);
        v = sorte() < 0.5 ? 1 : -1;
        const p = azioni[quale]!.o[base + m]!;
        if (p !== p || aperte.some((x) => x.t === quale)) continue;
      }
      aperte.push({ t: quale, v, p: azioni[quale]!.o[base + m]!, da: m, esce: 0 });
      e.operazioni++;
    }
    aperte = aperte.filter((x) => {
      const a = azioni[x.t]!;
      const [o, h, l, c] = [a.o[base + m]!, a.h[base + m]!, a.l[base + m]!, a.f[base + m]!];
      if (o === o) {
        const [stop, vince] = [x.p * (1 - x.v * STOP), x.p * (1 + x.v * (TRAGUARDO + spese(x.v)))];
        // se nello stesso minuto si toccano tutti e due, vale lo stop
        if (x.v > 0 ? l <= stop : h >= stop) return chiudi(x, x.v > 0 ? Math.min(o, stop) : Math.max(o, stop), 2, m);
        if (x.v > 0 ? h >= vince : l <= vince) return chiudi(x, vince, 0, m);
      }
      if (m === minuti - 1) return chiudi(x, c, 3, m);
      const passati = m - x.da + 1;
      if (passati >= prova.pazienza && x.v * (c - x.p) < 0) x.esce = 1;
      else x.esce = passati >= MASSIMO ? 3 : 0;
      return true;
    });
  }
  return e;
}

export interface Anno {
  giorni: string[];
  netti: Float32Array;
  operazioni: Uint16Array;
  fini: number[][];
}
export const posto = (giorno: number, prova: number, costo: number) => (giorno * PROVE.length + prova) * COSTI.length + costo;
export function anno(cartella: string, titoli: string[], quale: number): Anno {
  const { cal, azioni, miei } = carica(cartella, titoli, quale);
  const e: Anno = { giorni: miei.map((d) => cal[d]!.giorno), netti: new Float32Array(miei.length * PROVE.length * COSTI.length), operazioni: new Uint16Array(miei.length * PROVE.length), fini: PROVE.map(() => [0, 0, 0, 0]) };
  miei.forEach((d, g) => {
    const liste = MOSSE.map((x) => occasioni(azioni, d, cal[d]!.minuti, x));
    PROVE.forEach((p, n) =>
      COSTI.forEach((costo, k) => {
        let a = (quale * 1000 + g) * 31 + n;
        const sorte = () => (a = (a * 48271 + 11) % 2147483647) / 2147483647;
        const x = giornata(azioni, d, cal[d]!.minuti, liste[p.w]!, p, costo, sorte);
        e.netti[posto(g, n, k)] = x.netto;
        if (k !== BASE) return;
        e.operazioni[g * PROVE.length + n] = x.operazioni;
        x.fini.forEach((y, i) => (e.fini[n]![i]! += y));
      }),
    );
  });
  return e;
}

const euro = (x: number, cifre = 2) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(cifre).replace(".", ",")} €`;
export function studio(anni: Anno[]): { testo: string; scelta: number | null; regge: boolean } {
  const [prima, dopo] = [anni.filter((a) => a.giorni[0]! < VERIFICA), anni.filter((a) => a.giorni[0]! >= VERIFICA)];
  const conto = (aa: Anno[], n: number) => {
    const serie = (k: number) => aa.flatMap((a) => a.giorni.map((_, g) => a.netti[posto(g, n, k)]!));
    const [x, senza] = [serie(BASE), serie(0)];
    const q = aa.reduce((s, a) => s + a.giorni.reduce((y, _, g) => y + a.operazioni[g * PROVE.length + n]!, 0), 0);
    const fini = [0, 1, 2, 3].map((i) => aa.reduce((s, a) => s + a.fini[n]![i]!, 0));
    return { n, x, q, fini, media: media(x), forza: forza(x), senza: media(senza), alGiorno: q / Math.max(1, x.length), sopra: x.filter((v) => v >= 20).length / Math.max(1, x.length) };
  };
  type C = ReturnType<typeof conto>;
  const nome = (p: Prova) => (p.modo === "a caso" ? `a caso, in rosso dopo ${p.pazienza} min esce` : `${p.modo} chi fa ${num(p.mossa * 100)}% in ${FINESTRA} min, in rosso dopo ${p.pazienza} esce`);
  const testa = `   ${"".padEnd(52)}${"entrate/giorno".padStart(15)}${"a +0,2%".padStart(9)}${"giorni a +20".padStart(14)}${"al giorno".padStart(12)}${"forza".padStart(8)}${"senza costi".padStart(13)}`;
  const riga = (c: C) => `   ${nome(PROVE[c.n]!).padEnd(52)}${num(c.alGiorno, 0).padStart(15)}${`${Math.round((c.fini[0]! / Math.max(1, c.q)) * 100)}%`.padStart(9)}${`${Math.round(c.sopra * 100)}%`.padStart(14)}${euro(c.media).padStart(12)}${num(c.forza).padStart(8)}${euro(c.senza).padStart(13)}`;
  const tutte = PROVE.map((_, n) => conto(prima, n));
  const [vere, caso] = [tutte.filter((c) => PROVE[c.n]!.modo !== "a caso"), tutte.filter((c) => PROVE[c.n]!.modo === "a caso")];
  const spiega = (c: C) => {
    const lordo = c.senza / Math.max(1, c.alGiorno);
    return `${num(c.alGiorno, 0)} entrate al giorno: ${Math.round((c.fini[0]! / Math.max(1, c.q)) * 100)} su 100 incassano lo 0,2%, ${Math.round((c.fini[1]! / Math.max(1, c.q)) * 100)} escono perché in rosso, ${Math.round((c.fini[2]! / Math.max(1, c.q)) * 100)} allo stop, ${Math.round((c.fini[3]! / Math.max(1, c.q)) * 100)} per tempo. Un'entrata rende in media ${euro(lordo)} (${perc(lordo / QUOTA)}) prima dei costi e ne costa circa ${euro(QUOTA * (COSTI[BASE]! + SCOPERTO / 2)).slice(1)}. In tutto ${euro(c.media)} al giorno.`;
  };
  const migliore = (vere.some((c) => c.q) ? vere.filter((c) => c.q) : vere).reduce((a, b) => (b.media > a.media ? b : a));
  const out = [`1) LA SCELTA — ${prima.reduce((s, a) => s + a.giorni.length, 0)} giornate dal 2004 al 2018, costo 0,05% andata e ritorno`, testa, ...vere.map(riga), "", ...caso.map(riga), ""];
  const buone = vere.filter((c) => c.media > 0 && c.forza >= 2).sort((a, b) => b.forza - a.forza);
  if (!buone.length) return { scelta: null, regge: false, testo: [...out, `La migliore: «${nome(PROVE[migliore.n]!)}». ${spiega(migliore)}`, "", "Nessuna prova, tolti i costi, è sopra zero con forza almeno 2: il 2019–2023 non si apre.", "VERDETTO: il desk dinamico così non regge."].join("\n") };
  const s = buone[0]!;
  const y = conto(dopo, s.n);
  const regge = y.media > 0 && y.forza >= 2;
  return { scelta: s.n, regge, testo: [...out, `Scelta: «${nome(PROVE[s.n]!)}». ${spiega(s)}`, "", `2) LA VERIFICA — ${y.x.length} giornate dal 2019 al 2023, mai guardate per questa regola`, testa, riga(y), `   ${spiega(y)}`, "", regge ? `VERDETTO: regge, in media ${euro(y.media)} al giorno. Prima dei soldi veri va seguita in simulazione.` : "VERDETTO: non regge. Andava bene negli anni della scelta, non in quelli della verifica."].join("\n") };
}

interface Lavoro {
  cartella: string;
  titoli: string[];
  anni: number[];
}
if (!Bun.isMainThread) {
  self.onmessage = (e: MessageEvent) => {
    const l = e.data as Lavoro;
    if (!l?.anni) return;
    for (const a of l.anni) postMessage({ quale: a, anno: anno(l.cartella, l.titoli, a) });
    postMessage({ fine: true });
  };
} else if (import.meta.main) {
  try {
    const cartella = join(process.env.DESK_RICERCA_NASDAQ ?? join(homedir(), ".desk-ricerca-nasdaq"), "minuti");
    const titoli = existsSync(cartella) ? readdirSync(cartella).filter((t) => !t.startsWith(".") && !EXTRA.includes(t)).sort() : [];
    if (!titoli.length) throw new Error("Qui non ci sono i minuti delle azioni: prima «bun ricerca/tutto-nasdaq.ts».");
    const anni = Array.from({ length: ULTIMO - PRIMO + 1 }, (_, i) => PRIMO + i);
    const quanti = Math.max(1, Math.min(4, navigator.hardwareConcurrency - 1));
    console.log(`IL DESK DINAMICO — ${titoli.length} azioni, dal ${PRIMO} al ${ULTIMO}. Leggo i minuti: ci vuole qualche minuto…`);
    const fatti = new Map<number, Anno>();
    await Promise.all(
      Array.from(
        { length: quanti },
        (_, k) =>
          new Promise<void>((ok, no) => {
            const w = new Worker(import.meta.url, { env: { ...process.env } as Record<string, string> });
            w.onmessage = (e: MessageEvent) => {
              if (e.data.fine) {
                ok();
                return w.terminate();
              }
              fatti.set(e.data.quale, e.data.anno);
              if (fatti.size % 5 === 0) console.log(`  ${fatti.size} anni su ${anni.length}`);
            };
            w.onerror = (e) => no(new Error(e.message));
            w.postMessage({ cartella, titoli, anni: anni.filter((_, n) => n % quanti === k) } satisfies Lavoro);
          }),
      ),
    );
    console.log(`\nSIMULAZIONE sul passato, 10.000 € ogni mattina, nessun desk toccato\n\n${studio([...fatti].sort(([a], [b]) => a - b).map(([, a]) => a).filter((a) => a.giorni.length)).testo}`);
    process.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
