// Comprare dopo un crollo vale anche in Germania? La stessa regola del Nasdaq (crollo-conto.ts) sulle azioni del DAX, sei anni.
//
//   bun ricerca/crollo-germania.ts      un minuto o due; usa le barre da 5 minuti già scaricate
//
// Crollo di almeno il 3%, 4% o 6% dal punto più alto dell'ultima ora. Qui le barre sono da 5 minuti: si lascia passare una barra intera dopo il crollo e si compra
// all'apertura di quella dopo solo se è ancora giù (la versione severa), oppure subito alla barra dopo. Si vende dopo un'ora, mai di notte, e non si compra nell'ultima
// ora. 10.000 €, 3 posti, azioni da almeno 10 €. Ci sono anche le sei uscite dal DAX, Wirecard compresa: qui l'elenco non è quello dei soli sopravvissuti.
//
// Fissato prima dei numeri: costi 0,20% andata e ritorno. PASSA la soglia che è sopra zero nel 2020–2022 e nel 2023–2026, con forza almeno 2 su tutto, in tutti e due i
// modi, e anche senza l'azione che ha pesato di più. Milano non si può provare così: la fonte non ha i minuti passati di Milano.
import { CAPITALE, MINIMO, POSTI } from "./crollo-conto.ts";
import { forza, media, num, perc } from "./estremi.ts";
import { leggiTutte, type Vista, viste } from "./germania.ts";

export const SOGLIE = [0.03, 0.04, 0.06];
const [ORA, BARRE, COSTO] = [12, 102, 0.002];
export const MODI = ["entra alla barra dopo", "5 min dopo, se è ancora giù"];
export interface Giro {
  titolo: string;
  da: number;
  a: number;
  lordo: number;
}
/** I giri di una giornata. «dopo»: 0 compra alla barra dopo il crollo, 1 lascia passare una barra e controlla. */
export function giornata(vv: Pick<Vista, "titolo" | "s">[], soglia: number, dopo: 0 | 1): Giro[] {
  const casi: { v: (typeof vv)[number]; k: number; alto: number; quanto: number }[] = [];
  for (const v of vv) {
    let libero = 0;
    for (let k = 1; k < BARRE - 1 - ORA; k++) {
      const c = v.s.c[k]!;
      if (!(c > 0) || k < libero) continue;
      let alto = c;
      for (let j = Math.max(0, k - ORA); j < k; j++) if (v.s.c[j]! > alto) alto = v.s.c[j]!;
      if (1 - c / alto < soglia) continue;
      casi.push({ v, k, alto, quanto: 1 - c / alto });
      libero = k + ORA;
    }
  }
  const out: Giro[] = [];
  for (const { v, k, alto } of casi.sort((x, y) => x.k - y.k || y.quanto - x.quanto)) {
    const da = k + 1 + dopo;
    const p = v.s.o[da]!;
    const aperte = out.filter((g) => g.a > da);
    if (aperte.length >= POSTI || aperte.some((g) => g.titolo === v.titolo) || !(p >= MINIMO)) continue;
    if (dopo && !(v.s.c[da - 1]! <= alto * (1 - soglia))) continue;
    let a = da + ORA;
    while (a < BARRE && !(v.s.o[a]! > 0)) a++;
    // senza più prezzi si esce all'ultimo visto
    let q = v.s.o[a] ?? Number.NaN;
    if (a >= BARRE) for (let j = BARRE - 1; j >= da && !(q > 0); j--) q = v.s.c[j]!;
    if (q > 0) out.push({ titolo: v.titolo, da, a: Math.min(a, BARRE - 1), lordo: q / p - 1 });
  }
  return out;
}
export interface Giorno {
  giorno: string;
  /** per soglia e modo */
  giri: Giro[][];
}
const META = "2023";
export function testo(gg: Giorno[]): { testo: string; buone: number[] } {
  const conto = (n: number, tieni: (g: string) => boolean = () => true, senza = "") => {
    const giorni = gg.filter((g) => tieni(g.giorno)).map((g) => g.giri[n]!.filter((x) => x.titolo !== senza));
    const op = giorni.flat();
    const euro = giorni.map((x) => (CAPITALE / POSTI) * x.reduce((s, y) => s + y.lordo - COSTO, 0));
    return { q: op.length, anno: op.length / (giorni.length / 252), vinte: op.length ? op.filter((x) => x.lordo > COSTO).length / op.length : 0, lordo: op.length ? media(op.map((x) => x.lordo)) : 0, euro: euro.length ? media(euro) * 252 : 0, forza: op.length ? forza(euro) : 0, peggiore: Math.min(0, ...op.map((x) => x.lordo)) };
  };
  const euro = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(0)} €`;
  const out = [`   ${"".padEnd(44)}${"operaz./anno".padStart(13)}${"vinte".padStart(7)}${"senza costi".padStart(13)}${"all'anno, dopo".padStart(16)}${"2020–2022".padStart(11)}${"2023–2026".padStart(11)}${"forza".padStart(8)}${"senza la prima".padStart(16)}${"peggiore".padStart(10)}`];
  const buone: number[] = [];
  SOGLIE.forEach((soglia, i) => {
    const prove = MODI.map((modo, j) => {
      const n = i * 2 + j;
      const per = new Map<string, number>();
      for (const g of gg) for (const x of g.giri[n]!) per.set(x.titolo, (per.get(x.titolo) ?? 0) + x.lordo - COSTO);
      const prima = [...per].sort((x, y) => y[1] - x[1])[0]?.[0] ?? "";
      const [x, a, b, c] = [conto(n), conto(n, (g) => g < META), conto(n, (g) => g >= META), conto(n, undefined, prima)];
      out.push(`   ${`${j ? "    " : `crollo ${num(soglia * 100, 0)}% in un'ora, `}${modo}`.padEnd(44)}${num(x.anno, 0).padStart(13)}${(x.q ? `${Math.round(x.vinte * 100)}%` : "").padStart(7)}${perc(x.lordo).padStart(13)}${euro(x.euro).padStart(16)}${euro(a.euro).padStart(11)}${euro(b.euro).padStart(11)}${num(x.forza).replace("-", "−").padStart(8)}${`${euro(c.euro)}`.padStart(16)}${perc(x.peggiore, 1).padStart(10)}`);
      return a.euro > 0 && b.euro > 0 && x.forza >= 2 && c.euro > 0;
    });
    if (prove.every(Boolean)) buone.push(i);
  });
  out.push("", buone.length ? `VERDETTO: in Germania PASSA: crollo del ${buone.map((i) => `${num(SOGLIE[i]! * 100, 0)}%`).join(" e del ")}. Si può seguire coi soldi finti.` : "VERDETTO: in Germania NON passa: i Crolli restano solo sul Nasdaq.");
  return { testo: out.join("\n"), buone };
}

if (import.meta.main) {
  try {
    const { titoli, storie, stacchi } = await leggiTutte();
    const gg: Giorno[] = [];
    for (const { giorno, vv } of viste(storie, stacchi)) gg.push({ giorno, giri: SOGLIE.flatMap((s) => ([0, 1] as const).map((d) => giornata(vv, s, d))) });
    console.log(`\nCOMPRARE DOPO UN CROLLO, IN GERMANIA — SIMULAZIONE sul passato, nessun desk toccato — ${titoli.length} azioni, ${gg.length} giornate\n\n${testo(gg).testo}`);
    process.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
