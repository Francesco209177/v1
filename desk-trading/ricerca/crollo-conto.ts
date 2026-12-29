// Comprare dopo un crollo (la regola dello studio, onda-studio.ts) con un conto vero: si prova a smontarla prima di crederci.
//
//   bun ricerca/crollo-conto.ts        qualche minuto
//
// Il 29/12/2026 la regola ha passato l'esame, verifica 2019–2023 compresa: dopo un crollo del 6% in un'ora, tenendo un'ora, +0,865% a operazione dopo i
// costi nel 2004–2018 e +0,676% nel 2019–2023. Che cosa potrebbe essere finto, e come lo si guarda qui:
//   - i crolli arrivano tutti insieme, nei giorni di panico: un conto ha pochi posti. 10.000 $, 3 posti da un terzo, prima i crolli più grandi;
//   - in quei minuti comprare costa molto di più: costi 0,10%, 0,20%, 0,30% e 0,50% andata e ritorno. Il numero che conta è 0,20%;
//   - un prezzo sbagliato sembra un crollo che si riprende: «ancora giù» compra solo se due minuti dopo il crollo c'è ancora;
//   - il desk non è istantaneo: entrando 2 o 5 minuti dopo;
//   - le azioni da pochi dollari hanno prezzi a scalini: solo da 10 $ in su, come nello studio;
//   - pochi giorni fortunati: senza le 20 giornate migliori, e quali sono le prime cinque;
//   - senza stop si può perdere molto: l'operazione e la giornata peggiore, e una versione con lo stop al 3%.
// Quello che qui non si può togliere: l'elenco è quello delle azioni di oggi, e chi dopo il crollo è fallito non c'è.
//
// Verdetto, fissato prima dei numeri, coi costi a 0,20%: SI PUÒ METTERE IN PROVA (soldi finti) se una regola è sopra zero nel 2004–2010, nel 2011–2018 e nel
// 2019–2023, con forza almeno 2 su tutto, e resta sopra zero entrando 2 minuti dopo, comprando solo se è ancora giù, e senza le 20 giornate migliori.
import { forza, media, num, perc } from "./estremi.ts";
import { casi } from "./onda-studio.ts";
import { avvia, type Azione, carica, M, perAnni, rispondi } from "./venti.ts";

export const [CAPITALE, POSTI, MINIMO] = [10_000, 3, 10];
const IMPORTO = CAPITALE / POSTI;
const COSTI = [0.001, 0.002, 0.003, 0.005];
const CONTA = 1;
const TIENI = 60;
export const REGOLE = [
  { nome: "crollo 4% in un'ora", soglia: 0.04, finestra: 60 },
  { nome: "crollo 6% in un'ora", soglia: 0.06, finestra: 60 },
  { nome: "crollo 6% in due ore", soglia: 0.06, finestra: 120 },
];
export interface Modo {
  nome: string;
  ritardo: number;
  /** si compra solo se al momento di entrare il crollo c'è ancora */
  ancora?: boolean;
  stop?: number;
}
export const MODI: Modo[] = [
  { nome: "entra al minuto dopo", ritardo: 0 },
  { nome: "2 minuti dopo", ritardo: 2 },
  { nome: "2 min dopo, se è ancora giù", ritardo: 2, ancora: true },
  { nome: "5 minuti dopo", ritardo: 5 },
  { nome: "al minuto dopo, stop 3%", ritardo: 0, stop: 0.03 },
];
const PROVE = REGOLE.length * MODI.length;
const PERIODI: [string, string, string][] = [["2004–2010", "", "2011"], ["2011–2018", "2011", "2019"], ["2019–2023", "2019", "9999"]];

export interface Caso {
  t: number;
  m: number;
  /** il prezzo da cui è crollata, e quanto */
  alto: number;
  quanto: number;
}
/** Tutti i crolli di una giornata, in ordine di tempo; nello stesso minuto, prima i più grandi. */
export function crolli(azioni: Azione[], d: number, minuti: number, finestra: number, soglia: number): Caso[] {
  const out: Caso[] = [];
  azioni.forEach((a, t) => {
    for (const m of casi(a, d, minuti, 1, finestra, soglia)) {
      let alto = 0;
      for (let k = Math.max(5, m - finestra); k <= m; k++) alto = Math.max(alto, a.f[d * M + k]! || 0);
      out.push({ t, m, alto, quanto: 1 - a.f[d * M + m]! / alto });
    }
  });
  return out.sort((x, y) => x.m - y.m || y.quanto - x.quanto);
}
export interface Giro {
  t: number;
  entra: number;
  esce: number;
  lordo: number;
}
export function giornata(azioni: Azione[], d: number, minuti: number, cc: Caso[], soglia: number, { ritardo, ancora, stop }: Modo): Giro[] {
  const base = d * M;
  const out: Giro[] = [];
  let aperte: Giro[] = [];
  for (const c of cc) {
    const da = c.m + 1 + ritardo;
    aperte = aperte.filter((g) => g.esce > da);
    if (aperte.length >= POSTI || aperte.some((g) => g.t === c.t)) continue;
    const a = azioni[c.t]!;
    const p = a.o[base + da]!;
    if (p !== p || p < MINIMO || (ancora && a.f[base + da - 1]! > c.alto * (1 - soglia))) continue;
    let [k, fuori, esci] = [da, Number.NaN, false];
    for (; k < minuti; k++) {
      const o = a.o[base + k]!;
      if (o !== o) continue;
      if (esci || k - da >= TIENI) {
        fuori = o;
        break;
      }
      // come il desk: lo stop si vede a minuto finito e si esce all'apertura di quello dopo
      if (stop && a.l[base + k]! <= p * (1 - stop)) esci = true;
    }
    if (fuori !== fuori) [k, fuori] = [minuti - 1, a.f[base + minuti - 1]!];
    const g = { t: c.t, entra: da, esce: k, lordo: fuori / p - 1 };
    aperte.push(g);
    out.push(g);
  }
  return out;
}
export interface Anno {
  giorni: string[];
  /** per ogni giorno e prova: [operazioni, somma dei rendimenti senza costi, vinte coi costi a 0,20%, la peggiore] */
  conti: Float64Array;
}
const N = 4;
export function anno(cartella: string, titoli: string[], quale: number): Anno {
  const { cal, azioni, miei } = carica(cartella, titoli, quale);
  const e: Anno = { giorni: miei.map((d) => cal[d]!.giorno), conti: new Float64Array(miei.length * PROVE * N) };
  miei.forEach((d, g) => {
    const minuti = cal[d]!.minuti;
    REGOLE.forEach(({ soglia, finestra }, r) => {
      const cc = crolli(azioni, d, minuti, finestra, soglia);
      if (!cc.length) return;
      MODI.forEach((modo, i) => {
        const gg = giornata(azioni, d, minuti, cc, soglia, modo);
        const k = ((g * REGOLE.length + r) * MODI.length + i) * N;
        [gg.length, gg.reduce((s, x) => s + x.lordo, 0), gg.filter((x) => x.lordo > COSTI[CONTA]!).length, Math.min(0, ...gg.map((x) => x.lordo))].forEach((y, j) => (e.conti[k + j] = y));
      });
    });
  });
  return e;
}
export function studio(anni: Anno[]): { testo: string; buone: number[] } {
  const euro = (x: number, cifre = 2) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(cifre).replace(".", ",")}`;
  const conto = (r: number, i: number, costo: number, dal = "", al = "9999") => {
    const giorni: { giorno: string; soldi: number }[] = [];
    let [q, lordo, vinte, peggiore, attive] = [0, 0, 0, 0, 0];
    for (const a of anni)
      a.giorni.forEach((giorno, d) => {
        if (giorno < dal || giorno >= al) return;
        const k = ((d * REGOLE.length + r) * MODI.length + i) * N;
        const n = a.conti[k]!;
        giorni.push({ giorno, soldi: IMPORTO * (a.conti[k + 1]! - costo * n) });
        q += n;
        lordo += a.conti[k + 1]!;
        vinte += a.conti[k + 2]!;
        peggiore = Math.min(peggiore, a.conti[k + 3]!);
        if (n) attive++;
      });
    const soldi = giorni.map((x) => x.soldi);
    return { giorni, attive, q, medio: soldi.length ? media(soldi) : 0, forza: soldi.length > 1 && q ? forza(soldi) : 0, lordo: q ? lordo / q : 0, vinte: q ? vinte / q : 0, peggiore };
  };
  const out: string[] = [`Conto da 10.000 $, ${POSTI} posti, azioni da almeno ${MINIMO} $, si tiene un'ora. Il numero che conta è quello coi costi a 0,20%.`];
  const buone: number[] = [];
  REGOLE.forEach(({ nome }, r) => {
    out.push("", `${r + 1}) ${nome.toUpperCase()} — $ all'anno in media`, `   ${"".padEnd(30)}${"operaz./anno".padStart(13)}${"vinte".padStart(7)}${"senza costi/op".padStart(16)}${COSTI.map((c) => `costi ${num(c * 100, 2)}%`.padStart(13)).join("")}${"forza a 0,20%".padStart(15)}${"op. peggiore".padStart(14)}`);
    const allAnno = (x: { medio: number }) => euro(x.medio * 252, 0);
    MODI.forEach((m, i) => {
      const cc = COSTI.map((c) => conto(r, i, c));
      const x = cc[CONTA]!;
      out.push(`   ${m.nome.padEnd(30)}${num(x.giorni.length ? (x.q / x.giorni.length) * 252 : 0, 0).padStart(13)}${`${Math.round(x.vinte * 100)}%`.padStart(7)}${perc(x.lordo).padStart(16)}${cc.map((y) => allAnno(y).padStart(13)).join("")}${num(x.forza).replace("-", "−").padStart(15)}${perc(x.peggiore, 1).padStart(14)}`);
    });
    out.push("   Periodo per periodo, entrando al minuto dopo:", ...PERIODI.map(([n, da, a]) => { const x = conto(r, 0, COSTI[CONTA]!, da, a); return `   ${n.padEnd(30)}${num(x.giorni.length ? (x.q / x.giorni.length) * 252 : 0, 0).padStart(13)}${"".padStart(23)}${COSTI.map((c) => allAnno(conto(r, 0, c, da, a)).padStart(13)).join("")}${num(x.forza).replace("-", "−").padStart(15)}`; }));
    const x = conto(r, 0, COSTI[CONTA]!);
    const ordinati = [...x.giorni].sort((a, b) => b.soldi - a.soldi);
    let [tot, picco, calo] = [0, 0, 0];
    for (const g of x.giorni) {
      tot += g.soldi;
      picco = Math.max(picco, tot);
      calo = Math.max(calo, picco - tot);
    }
    const senza = ordinati.slice(20).reduce((s, g) => s + g.soldi, 0);
    const annate = [...new Set(x.giorni.map((g) => g.giorno.slice(0, 4)))].map((y) => ({ y, soldi: x.giorni.filter((g) => g.giorno.startsWith(y)).reduce((s, g) => s + g.soldi, 0) }));
    const data = (g: string) => `${g.slice(8)}/${g.slice(5, 7)}/${g.slice(0, 4)}`;
    out.push(
      `   Coi costi a 0,20%: in tutto ${euro(tot, 0)} $ in ${annate.length} anni; giornate con almeno un'operazione ${x.attive} su ${x.giorni.length}; anni in guadagno ${annate.filter((q) => q.soldi > 0).length} su ${annate.length}; giornata peggiore ${euro(ordinati.at(-1)?.soldi ?? 0, 0)} $; calo più lungo dal massimo −${num(calo, 0)} $.`,
      `   Anno per anno: ${annate.map((q) => `${q.y} ${euro(q.soldi, 0)}`).join(" · ")}`,
      `   Le cinque giornate migliori: ${ordinati.slice(0, 5).filter((g) => g.soldi > 0).map((g) => `${data(g.giorno)} ${euro(g.soldi, 0)}`).join(" · ") || "nessuna"}. Senza le 20 migliori: ${euro(senza, 0)} $ in tutto.`,
    );
    const c = COSTI[CONTA]!;
    if (PERIODI.every(([, da, a]) => conto(r, 0, c, da, a).medio > 0) && x.forza >= 2 && conto(r, 1, c).medio > 0 && conto(r, 2, c).medio > 0 && senza > 0) buone.push(r);
  });
  out.push("", buone.length ? `VERDETTO: SI PUÒ METTERE IN PROVA, con soldi finti: ${buone.map((r) => REGOLE[r]!.nome).join(" · ")}. Resta il dubbio delle azioni fallite, che nell'elenco non ci sono.` : "VERDETTO: con un conto vero non passa: resta un indizio, non si accende.");
  return { testo: out.join("\n"), buone };
}

if (import.meta.main) await avvia(async () => `\nCOMPRARE DOPO UN CROLLO, CON UN CONTO VERO — SIMULAZIONE sul passato, nessun desk toccato\n\n${studio(await perAnni<Anno>(import.meta.url)).testo}`);
rispondi(import.meta.path, (l, a) => anno(l.cartella, l.titoli, a));
