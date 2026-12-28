// La strategia dinamica (src/dinamica.ts) sui minuti veri che il desk ha salvato da quando è acceso: la regola esatta, minuto per minuto.
//
//   bun ricerca/dinamica-minuti.ts              Milano
//   bun ricerca/dinamica-minuti.ts germania     la Germania (dal 28/12/2026)
//
// Sono poche giornate: serve a vedere come si comporta e quante operazioni fa, non a dire se guadagna. Per quello c'è dinamica-europa.ts, sei
// anni della Germania. Come il desk: il segnale si guarda a minuto finito e si entra a quel prezzo; stop, obiettivo, 20 minuti e mercato
// si guardano a minuto finito e si esce a quel prezzo; il posto si libera dal minuto dopo. Un test controlla che sia uguale al desk vero.
// Legge solo le barre già sul PC; a schermo solo conteggi, percentuali e soldi finti. Nessun desk toccato.
import { COSTO_EUROPA, DINAMICA_POSTI, NUMERI } from "../src/dinamica.ts";
import { ambienteGermania } from "../src/germania.ts";
import { giornoLocale, minutiLocali } from "../src/orologio.ts";
import { dirBarre } from "../src/percorsi.ts";
import { FonteSalvata, segnaSospette } from "../src/prezzi.ts";
import { caricaRegole } from "../src/regole.ts";
import type { Barra } from "../src/tipi.ts";
import { media, num, perc } from "./estremi.ts";
import { type Momenti, momenti, TRAGUARDO } from "./momenti.ts";

const POSTO = 300;
/** Quante sedute prima servono al volume solito: il desk se ne porta dietro da quattro a sei. */
const SEDUTE = 6;
export interface Seduta {
  titolo: string;
  /** l'ultimo prezzo della seduta prima; null se non c'è */
  ieri: number | null;
  /** le barre di oggi, in ordine, col minuto dall'apertura della borsa */
  oggi: (Barra & { m: number })[];
  /** per ogni minuto della giornata, il volume medio delle sedute prima */
  solito: Float64Array;
}
export type Motivo = "stop" | "obiettivo" | "tempo" | "mercato" | "sera";
export interface Giro {
  titolo: string;
  verso: 1 | -1;
  /** il minuto del segnale e quello dell'uscita, dall'apertura della borsa */
  entra: number;
  esce: number;
  prezzo: number;
  lordo: number;
  motivo: Motivo;
}

/** Le barre di un titolo divise in sedute, senza i minuti sospetti. */
export function sedute(titolo: string, tutte: Barra[], fuso: string, apertura: number, chiusura: number): Map<string, Seduta> {
  const giorni = tutte.map((b) => giornoLocale(b.t, fuso));
  const male = segnaSospette(tutte, giorni);
  const per = new Map<string, (Barra & { m: number })[]>();
  tutte.forEach((b, i) => {
    if (male[i]) return;
    if (!per.has(giorni[i]!)) per.set(giorni[i]!, []);
    per.get(giorni[i]!)!.push({ ...b, m: minutiLocali(b.t, fuso) - apertura });
  });
  const elenco = [...per.entries()];
  return new Map(
    elenco.map(([giorno, bb], i) => {
      const prima = elenco.slice(Math.max(0, i - SEDUTE), i);
      const solito = new Float64Array(1440);
      for (const [, xx] of prima) for (const x of xx) if (x.m >= 0) solito[x.m]! += x.v / prima.length;
      return [giorno, { titolo, ieri: prima.at(-1)?.[1].at(-1)?.c ?? null, oggi: bb.filter((x) => x.m < chiusura - apertura), solito }];
    }),
  );
}
/** L'ultima barra finita al minuto m: la sua posizione, o −1. */
function fino(b: { m: number }[], m: number): number {
  let [da, a] = [0, b.length];
  while (da < a) {
    const k = (da + a) >> 1;
    if (b[k]!.m <= m) da = k + 1;
    else a = k;
  }
  return da - 1;
}
/** Il segnale alla fine del minuto m: il verso e quanto si è mossa. */
export function segnale(s: Seduta, m: number): { verso: 1 | -1; mossa: number; prezzo: number } | null {
  const b = s.oggi;
  const i = fino(b, m);
  const N = NUMERI.minuti;
  // mai su un prezzo vecchio: al massimo due minuti senza scambi
  if (i < 0 || m - b[i]!.m >= 2 || s.ieri === null) return null;
  const x = b[i]!;
  const daApertura = x.m - b[0]!.m;
  if (daApertura < N || daApertura >= NUMERI.ultima) return null;
  const rif = fino(b, x.m - N);
  if (rif < 0) return null;
  const verso = x.c >= s.ieri * (1 + NUMERI.ieri) && x.c > b[rif]!.c ? 1 : x.c <= s.ieri * (1 - NUMERI.ieri) && x.c < b[rif]!.c ? -1 : 0;
  if (!verso) return null;
  let [alto, basso, volume, solito] = [x.h, x.l, 0, 0];
  for (let k = i; k >= 0 && b[k]!.m > x.m - N; k--) [alto, basso, volume] = [Math.max(alto, b[k]!.h), Math.min(basso, b[k]!.l), volume + b[k]!.v];
  for (let q = Math.max(0, x.m - N + 1); q <= x.m; q++) solito += s.solito[q]!;
  const mossa = (alto - basso) / x.c;
  return mossa >= NUMERI.ampiezza && solito > 0 && volume / solito >= NUMERI.volume ? { verso, mossa, prezzo: x.c } : null;
}
/** Quanto si è mossa in media la borsa negli ultimi minuti: come «paniere» del desk. */
export function mercato(ss: Seduta[], m: number): number | null {
  let [somma, n] = [0, 0];
  for (const { oggi } of ss) {
    const [ora, prima] = [fino(oggi, m), fino(oggi, m - NUMERI.mercatoMinuti)];
    if (prima < 0) continue;
    somma += oggi[ora]!.c / oggi[prima]!.c - 1;
    n++;
  }
  return n && n * 2 >= ss.length ? somma / n : null;
}
export function giornata(ss: Seduta[], minuti: number, scambia: (v: 1 | -1) => 1 | -1 = (v) => v): Giro[] {
  const out: Giro[] = [];
  let aperte: (Giro & { s: Seduta })[] = [];
  const chiudi = (g: Giro & { s: Seduta }, m: number, prezzo: number, motivo: Motivo) => {
    const { s: _, ...giro } = g;
    out.push({ ...giro, esce: m, lordo: g.verso * (prezzo / g.prezzo - 1), motivo });
  };
  for (let m = 0; m < minuti; m++) {
    const occupati = aperte.length;
    const dentro = new Set(aperte.map((g) => g.titolo));
    const mm = occupati ? mercato(ss, m) : null;
    aperte = aperte.filter((g) => {
      const i = fino(g.s.oggi, m);
      const x = g.s.oggi[i]!;
      if (x.m <= g.entra) return true;
      const [su, giu] = [g.prezzo * (1 + g.verso * NUMERI.guadagno), g.prezzo * (1 - g.verso * NUMERI.perdita)];
      const motivo: Motivo | null = (g.verso > 0 ? x.l <= giu : x.h >= giu) ? "stop" : (g.verso > 0 ? x.h >= su : x.l <= su) ? "obiettivo" : x.m - g.entra >= NUMERI.tempo ? "tempo" : mm !== null && g.verso * mm <= -NUMERI.mercato ? "mercato" : null;
      if (!motivo) return true;
      chiudi(g, m, x.c, motivo);
      return false;
    });
    // il posto di chi esce adesso si libera dal minuto dopo
    if (occupati >= DINAMICA_POSTI) continue;
    const pronti = ss.flatMap((s) => { const x = dentro.has(s.titolo) ? null : segnale(s, m); return x && x.prezzo <= POSTO ? [{ s, ...x }] : []; }).sort((a, b) => b.mossa - a.mossa || a.s.titolo.localeCompare(b.s.titolo));
    for (const x of pronti.slice(0, DINAMICA_POSTI - occupati)) aperte.push({ titolo: x.s.titolo, verso: scambia(x.verso), entra: fino(x.s.oggi, m) < 0 ? m : x.s.oggi[fino(x.s.oggi, m)]!.m, esce: m, prezzo: x.prezzo, lordo: 0, motivo: "sera", s: x.s });
  }
  for (const g of aperte) chiudi(g, minuti, g.s.oggi.at(-1)!.c, "sera");
  return out;
}
/** Il conto della giornata minuto per minuto. */
export function attimi(ss: Seduta[], giri: Giro[], minuti: number): Momenti {
  const di = new Map(ss.map((s) => [s.titolo, s.oggi]));
  return momenti(giri.map((g) => ({ da: g.entra, a: g.esce, lordo: g.lordo, vale: (m) => { const b = di.get(g.titolo)!; return g.verso * (b[Math.max(0, fino(b, m))]!.c / g.prezzo - 1); } })), minuti);
}
/** Durante la giornata: il momento migliore, e come sarebbe finita andando a casa lì. */
export function testoMomenti(gg: { giorno: string; momenti: Momenti }[], apertura: number): string {
  const euro = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(2).replace(".", ",")} €`;
  const ora = (t: number | null) => (t === null ? "" : ` alle ${String(Math.floor((apertura + t + 1) / 60)).padStart(2, "0")}:${String((apertura + t + 1) % 60).padStart(2, "0")}`);
  const punto = (x: { euro: number; t: number | null }) => (x.t === null ? "mai sopra zero" : euro(x.euro) + ora(x.t));
  const tocca = (quale: "lordo" | "netto") => gg.filter((g) => g.momenti[quale].euro >= TRAGUARDO).length;
  const somma = (quale: "fine" | "casa" | "casaDue") => euro(gg.reduce((s, g) => s + g.momenti[quale], 0));
  return [
    "DURANTE LA GIORNATA — il momento migliore, contando anche le posizioni aperte",
    `   ${"".padEnd(8)}${"prima dei costi".padStart(22)}${"dopo i costi".padStart(22)}${"finita a (netto)".padStart(19)}${"a casa a +0,2%".padStart(17)}`,
    ...gg.map(({ giorno, momenti: x }) => `   ${`${giorno.slice(8)}/${giorno.slice(5, 7)}`.padEnd(8)}${punto(x.lordo).padStart(22)}${punto(x.netto).padStart(22)}${euro(x.fine).padStart(19)}${euro(x.casa).padStart(17)}`),
    "",
    `Giornate con almeno un momento a +0,2% (+${TRAGUARDO} €): ${tocca("lordo")} su ${gg.length} prima dei costi, ${tocca("netto")} su ${gg.length} dopo.`,
    `Giornate con almeno un momento sopra zero, dopo i costi: ${gg.filter((g) => g.momenti.netto.t !== null).length} su ${gg.length}.`,
    `In tutto, al netto: arrivando a sera ${somma("fine")}; andando a casa appena tocca +0,2% ${somma("casa")}; a casa a +0,2% o a −0,2% ${somma("casaDue")}.`,
  ].join("\n");
}
export function testo(nome: string, gg: { giorno: string; giri: Giro[] }[]): string {
  if (!gg.length) return "Non ci sono ancora giornate salvate con una seduta prima: si riprova domani.";
  const tutti = gg.flatMap((g) => g.giri);
  const euro = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(2).replace(".", ",")} €`;
  const riga = (n: string, giri: Giro[]) => {
    const lordo = POSTO * giri.reduce((s, x) => s + x.lordo, 0);
    return `   ${n.padEnd(12)}${String(giri.length).padStart(11)}${(giri.length ? `${Math.round((giri.filter((x) => x.lordo > COSTO_EUROPA).length / giri.length) * 100)}%` : "").padStart(8)}${euro(lordo).padStart(12)}${euro(lordo - POSTO * COSTO_EUROPA * giri.length).padStart(12)}`;
  };
  const nomi: Record<Motivo, string> = { obiettivo: "a +0,2%", stop: "a −0,4%", mercato: "mercato contro", tempo: "20 minuti", sera: "17:15" };
  const lordo = tutti.length ? media(tutti.map((x) => x.lordo)) : 0;
  return [
    `LA DINAMICA SU ${nome.toUpperCase()} — minuti veri salvati dal desk, ${gg.length} giornate, 3.000 € finti, ${POSTO} € a posto`,
    "",
    `   ${"".padEnd(12)}${"operazioni".padStart(11)}${"vinte".padStart(8)}${"lordo".padStart(12)}${"netto".padStart(12)}`,
    ...gg.map((g) => riga(`${g.giorno.slice(8)}/${g.giorno.slice(5, 7)}`, g.giri)),
    riga("IN TUTTO", tutti),
    "",
    "Come esce: quante volte, e quanto fa in media prima dei costi",
    ...(Object.keys(nomi) as Motivo[]).map((k) => { const x = tutti.filter((g) => g.motivo === k); return `   ${nomi[k].padEnd(16)}${`${tutti.length ? Math.round((x.length / tutti.length) * 100) : 0}%`.padStart(5)}${(x.length ? perc(media(x.map((g) => g.lordo))) : "").padStart(11)}`; }),
    "",
    `In media un'operazione fa ${perc(lordo)} prima dei costi e ${perc(tutti.length ? lordo - COSTO_EUROPA : 0)} dopo; ${num(tutti.length / gg.length)} operazioni al giorno.`,
    "Sono poche giornate, tutte vicine: dicono come si comporta, non se guadagna.",
  ].join("\n");
}

if (import.meta.main) {
  try {
    const germania = process.argv[2] === "germania";
    if (germania) Object.assign(process.env, ambienteGermania(process.env));
    const { titoli, orari } = caricaRegole();
    const salvate = new FonteSalvata(dirBarre());
    const per = titoli.map((t) => sedute(t, salvate.tutte(t), orari.fuso, orari.apertura, orari.chiusura));
    const giorni = [...new Set(per.flatMap((x) => [...x.keys()]))].sort();
    const gg = giorni.flatMap((giorno) => {
      const ss = per.flatMap((x) => x.get(giorno) ?? []);
      // servono almeno metà dei titoli, e la seduta prima
      if (ss.filter((s) => s.ieri !== null && s.oggi.length).length * 2 < titoli.length) return [];
      const minuti = orari.chiusura - orari.apertura;
      const giri = giornata(ss, minuti);
      return [{ giorno, giri, momenti: attimi(ss, giri, minuti) }];
    });
    console.log(testo(germania ? "Germania" : "Milano", gg));
    if (gg.length) console.log(`\n${testoMomenti(gg, orari.apertura)}`);
    process.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
