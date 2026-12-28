// La sinusoide con un conto vero: il controllo prima di crederci.
//
//   bun ricerca/onda-conto.ts        qualche minuto
//
// Il 28/12/2026 due versioni delle onde alte (onda-alta.ts) hanno passato l'esame, anche sul 2019–2023: onda di almeno 3% con stop 0,5%, e onda
// di almeno 2% con stop a metà. Ma lì ogni segnale era un'operazione, senza limite di posti, e coi costi doppi andavano sotto zero. Qui:
//   - 10.000 $, 3 posti da un terzo; con più segnali che posti vince l'onda più alta;
//   - costi 0,05%, 0,10%, 0,15% e 0,20% andata e ritorno (più 0,02% per lo short): nei momenti agitati, dove nascono queste onde, chi compra e
//     chi vende sono più lontani, e 0,05% è ottimista;
//   - solo long e solo short: l'elenco è quello delle azioni di oggi, chi è fallito non c'è, e questo regala qualcosa a chi compra i crolli;
//   - un minuto di ritardo nell'entrata: il desk non è istantaneo;
//   - quanto resta togliendo le 20 giornate migliori: se il guadagno sta tutto lì, non è una strategia.
// L'esecuzione è quella del desk: stop e cima si vedono a minuto finito, si esce all'apertura di quello dopo.
//
// Verdetto, fissato prima dei numeri, coi costi a 0,10%: SI PUÒ METTERE IN PROVA (soldi finti) se una versione è sopra zero sia nel
// 2004–2018 sia nel 2019–2023, con forza almeno 2 su tutto, e resta sopra zero anche col minuto di ritardo. Il 2019–2023 però è già stato
// aperto: l'esame nuovo sono i giorni che devono ancora venire (e il 2024–2026, che resta chiuso).
import { forza, media, num, perc } from "./estremi.ts";
import { giro, type Giro, onde, type Prova, SCOPERTO, segno } from "./onda.ts";
import { avvia, type Azione, carica, M, perAnni, rispondi } from "./venti.ts";

export const [CAPITALE, POSTI] = [10_000, 3];
const IMPORTO = CAPITALE / POSTI;
const COSTI = [0.0005, 0.001, 0.0015, 0.002];
const onda = (altezza: number, mezza: boolean): Prova => ({ finestra: 5, altezza, riparte: false, mobile: false, mezza, comeIlDesk: true });
export const REGOLE = [
  { nome: "onda 3%, stop 0,5%", p: onda(0.03, false) },
  { nome: "onda 2%, stop a metà onda", p: onda(0.02, true) },
];
export const MODI: { nome: string; versi: number[]; ritardo: number }[] = [
  { nome: "long e short", versi: [1, -1], ritardo: 0 },
  { nome: "solo long", versi: [1], ritardo: 0 },
  { nome: "solo short", versi: [-1], ritardo: 0 },
  { nome: "un minuto di ritardo", versi: [1, -1], ritardo: 1 },
];
const [TUTTI, TARDI] = [0, 3];
const PROVE = REGOLE.length * MODI.length;
const [VERIFICA, META] = ["2019", "2011"];

/** Una giornata del conto: i posti vanno alle onde più alte. */
export function giornata(azioni: Azione[], d: number, minuti: number, oo: ReturnType<typeof onde>[], p: Prova, versi: number[], ritardo: number): Giro[] {
  const out: Giro[] = [];
  let aperte: (Giro & { t: number })[] = [];
  for (let m = 30; m <= Math.min(300, minuti - 32); m++) {
    aperte = aperte.filter((g) => g.esce > m);
    if (aperte.length >= POSTI) continue;
    const pronti: { t: number; v: 1 | -1; alta: number }[] = [];
    azioni.forEach((a, t) => {
      const [H, L] = [oo[t]!.alto[m]!, oo[t]!.basso[m]!];
      // il conto veloce prima di quello esatto
      if (!((H - L) / L >= p.altezza) || aperte.some((g) => g.t === t)) return;
      const v = segno(a, d, m, oo[t]!, p);
      if (v && versi.includes(v)) pronti.push({ t, v, alta: (H - L) / a.f[d * M + m]! });
    });
    for (const x of pronti.sort((a, b) => b.alta - a.alta || a.t - b.t)) {
      if (aperte.length >= POSTI) break;
      const g = giro(azioni[x.t]!, d, minuti, oo[x.t]!, m, x.v, p, ritardo);
      if (!g) continue;
      aperte.push({ ...g, t: x.t });
      out.push(g);
    }
  }
  return out;
}
export interface Anno {
  giorni: string[];
  /** per ogni giorno e prova: [operazioni, quante short, somma dei rendimenti senza costi, vinte coi costi a 0,10%] */
  conti: Float64Array;
}
const N = 4;
export function anno(cartella: string, titoli: string[], quale: number): Anno {
  const { cal, azioni, miei } = carica(cartella, titoli, quale);
  const e: Anno = { giorni: miei.map((d) => cal[d]!.giorno), conti: new Float64Array(miei.length * PROVE * N) };
  miei.forEach((d, g) => {
    const minuti = cal[d]!.minuti;
    const oo = azioni.map((a) => onde(a, d, minuti, 5));
    REGOLE.forEach(({ p }, r) =>
      MODI.forEach(({ versi, ritardo }, i) => {
        const gg = giornata(azioni, d, minuti, oo, p, versi, ritardo);
        const k = ((g * REGOLE.length + r) * MODI.length + i) * N;
        [gg.length, gg.filter((x) => x.verso < 0).length, gg.reduce((s, x) => s + x.lordo, 0), gg.filter((x) => x.lordo > COSTI[1]! + (x.verso < 0 ? SCOPERTO : 0)).length].forEach((y, j) => (e.conti[k + j] = y));
      }),
    );
  });
  return e;
}
export function studio(anni: Anno[]): { testo: string; buone: number[] } {
  const euro = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(2).replace(".", ",")}`;
  /** il conto giorno per giorno in dollari, coi costi dati */
  const conto = (r: number, i: number, costo: number, dal = "", al = "9999") => {
    const giorni: number[] = [];
    let [q, lordo, vinte] = [0, 0, 0];
    for (const a of anni)
      a.giorni.forEach((g, d) => {
        if (g < dal || g >= al) return;
        const k = ((d * REGOLE.length + r) * MODI.length + i) * N;
        giorni.push(IMPORTO * (a.conti[k + 2]! - costo * a.conti[k]! - SCOPERTO * a.conti[k + 1]!));
        q += a.conti[k]!;
        lordo += a.conti[k + 2]!;
        vinte += a.conti[k + 3]!;
      });
    return { giorni, q, medio: giorni.length ? media(giorni) : 0, forza: giorni.length > 1 && q ? forza(giorni) : 0, lordo: q ? lordo / q : 0, vinte: q ? vinte / q : 0 };
  };
  const out: string[] = [`Conto da ${CAPITALE.toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions)} $, ${POSTI} posti. Il numero che conta è quello coi costi a 0,10%.`];
  const buone: number[] = [];
  REGOLE.forEach(({ nome }, r) => {
    out.push("", `${r + 1}) ${nome.toUpperCase()} — $ al giorno in media`, `   ${"".padEnd(24)}${"operaz./giorno".padStart(15)}${"vinte".padStart(7)}${"senza costi/op".padStart(16)}${COSTI.map((c) => `costi ${num(c * 100, 2)}%`.padStart(13)).join("")}${"forza a 0,10%".padStart(15)}`);
    MODI.forEach((m, i) => {
      const c = COSTI.map((x) => conto(r, i, x));
      const x = c[1]!;
      out.push(`   ${m.nome.padEnd(24)}${num(x.giorni.length ? x.q / x.giorni.length : 0).padStart(15)}${`${Math.round(x.vinte * 100)}%`.padStart(7)}${perc(x.lordo).padStart(16)}${c.map((y) => euro(y.medio).padStart(13)).join("")}${num(x.forza).replace("-", "−").padStart(15)}`);
    });
    const periodi: [string, string, string][] = [["2004–2010", "", META], ["2011–2018", META, VERIFICA], ["2019–2023", VERIFICA, "9999"]];
    out.push("   Periodo per periodo, long e short:", ...periodi.map(([n, da, a]) => `   ${n.padEnd(24)}${"".padStart(38)}${COSTI.map((c) => euro(conto(r, TUTTI, c, da, a).medio).padStart(13)).join("")}${num(conto(r, TUTTI, COSTI[1]!, da, a).forza).replace("-", "−").padStart(15)}`));
    const x = conto(r, TUTTI, COSTI[1]!);
    const ordinati = [...x.giorni].sort((a, b) => b - a);
    let [tot, picco, calo] = [0, 0, 0];
    for (const g of x.giorni) {
      tot += g;
      picco = Math.max(picco, tot);
      calo = Math.max(calo, picco - tot);
    }
    const anniPiu = [...new Set(anni.flatMap((a) => a.giorni.map((g) => g.slice(0, 4))))].map((y) => conto(r, TUTTI, COSTI[1]!, y, String(+y + 1)).giorni.reduce((s, g) => s + g, 0));
    out.push(
      `   Coi costi a 0,10%: in tutto ${euro(tot)} $ in ${anniPiu.length} anni; anni in guadagno ${anniPiu.filter((y) => y > 0).length} su ${anniPiu.length}; giornate a +20 $ ${x.giorni.length ? num((x.giorni.filter((g) => g >= 20).length / x.giorni.length) * 100) : "0"} su 100; giornata peggiore ${euro(ordinati.at(-1) ?? 0)} $; calo più lungo dal massimo −${num(calo, 0)} $.`,
      `   Senza le 20 giornate migliori: ${euro(ordinati.slice(20).reduce((s, g) => s + g, 0))} $ in tutto.`,
    );
    if (conto(r, TUTTI, COSTI[1]!, "", VERIFICA).medio > 0 && conto(r, TUTTI, COSTI[1]!, VERIFICA).medio > 0 && x.forza >= 2 && conto(r, TARDI, COSTI[1]!).medio > 0) buone.push(r);
  });
  out.push("", buone.length ? `VERDETTO: SI PUÒ METTERE IN PROVA, con soldi finti: ${buone.map((r) => REGOLE[r]!.nome).join(" · ")}.` : "VERDETTO: RESTA UN INDIZIO. Con un conto vero e costi realistici non passa: non si accende.");
  return { testo: out.join("\n"), buone };
}

if (import.meta.main) await avvia(async () => `\nLA SINUSOIDE CON UN CONTO VERO — SIMULAZIONE sul passato, nessun desk toccato\n\n${studio(await perAnni<Anno>(import.meta.url)).testo}`);
rispondi(import.meta.path, (l, a) => anno(l.cartella, l.titoli, a));
