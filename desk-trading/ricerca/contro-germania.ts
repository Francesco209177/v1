// «L'entrata ha il verso sbagliato» (l'utente, 29/12/2026): la Dinamica della Germania girata al contrario, su sei anni.
//
//   bun ricerca/contro-germania.ts      un minuto o due; usa le barre da 5 minuti già scaricate
//
// Prima la domanda dell'utente, così com'è: le stesse entrate, compra dove vendeva e vende dove comprava, stesse uscite. È un'ipotesi sola e
// fissata, quindi si guarda su tutti gli anni. Poi, per cercare dove il contrario renda di più, sei versioni: solo mosse di almeno 0,5%, 1% o 2% in 5
// minuti, con le uscite della Dinamica (+0,2%, −0,4%) o a specchio (+0,4%, −0,2%). Si sceglie sul 2020–2022: sopra zero col conto prudente, costi
// 0,10%, forza almeno 2; il 2023–2026 si apre solo per la scelta, e lì deve restare sopra zero con forza almeno 2.
import { COSTO_EUROPA, NUMERI } from "../src/dinamica.ts";
import { type Giro, giornata, type Variante } from "./dinamica-europa.ts";
import { forza, media, num, perc } from "./estremi.ts";
import { leggiTutte, viste } from "./germania.ts";

const POSTO = 300;
export const SEI: Variante[] = [
  { guadagno: NUMERI.guadagno, perdita: NUMERI.perdita },
  { guadagno: NUMERI.perdita, perdita: NUMERI.guadagno },
].flatMap((u) => [0.005, 0.01, 0.02].map((soglia) => ({ contro: true, soglia, ...u })));
export interface Giorno {
  giorno: string;
  segue: Giro[];
  contro: Giro[];
  generoso: Giro[];
  sei: Giro[][];
}
const VERIFICA = "2023";
export function testo(gg: Giorno[]): { testo: string; scelta: number | null; regge: boolean } {
  const conto = (giri: Giro[][]) => {
    const op = giri.flat();
    const euro = giri.map((g) => POSTO * g.reduce((s, x) => s + x.lordo - COSTO_EUROPA, 0));
    const lordo = op.length ? media(op.map((x) => x.lordo)) : 0;
    return { q: op.length, lordo, netto: op.length ? lordo - COSTO_EUROPA : 0, euro: euro.length ? media(euro) : 0, forza: euro.length > 1 && op.length ? forza(euro) : 0, vinte: op.length ? op.filter((x) => x.lordo > COSTO_EUROPA).length / op.length : 0 };
  };
  const testa = `   ${"".padEnd(34)}${"operazioni".padStart(11)}${"vinte".padStart(7)}${"prima dei costi".padStart(17)}${"dopo".padStart(10)}${"€ al giorno".padStart(13)}${"forza".padStart(8)}`;
  const riga = (nome: string, giri: Giro[][]) => {
    const x = conto(giri);
    return `   ${nome.padEnd(34)}${x.q.toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions).padStart(11)}${`${Math.round(x.vinte * 100)}%`.padStart(7)}${perc(x.lordo).padStart(17)}${perc(x.netto).padStart(10)}${num(x.euro, 2).replace("-", "−").padStart(13)}${num(x.forza).replace("-", "−").padStart(8)}`;
  };
  const nome = (v: Variante) => `mossa ${num(v.soglia! * 100)}%, +${num(v.guadagno! * 100)}% / −${num(v.perdita! * 100)}%`;
  const prima = gg.filter((g) => g.giorno < VERIFICA);
  const esami = SEI.map((_, i) => conto(prima.map((g) => g.sei[i]!)));
  const buone = esami.flatMap((x, i) => (x.netto > 0 && x.forza >= 2 ? [i] : [])).sort((a, b) => esami[b]!.forza - esami[a]!.forza);
  const scelta = buone[0] ?? null;
  const [segue, contro, generoso] = [conto(gg.map((g) => g.segue)), conto(gg.map((g) => g.contro)), conto(gg.map((g) => g.generoso))];
  const out = [
    "1) LA TUA DOMANDA: le stesse entrate girate al contrario, tutti gli anni",
    testa,
    riga("nel verso di adesso", gg.map((g) => g.segue)),
    riga("al contrario", gg.map((g) => g.contro)),
    riga("al contrario, conto generoso", gg.map((g) => g.generoso)),
    `   ${contro.netto > 0 ? "Al contrario guadagna, dopo i costi." : generoso.netto > 0 ? "Al contrario dipende da che cosa arriva prima dentro i 5 minuti." : contro.netto > segue.netto ? "Al contrario perde meno, ma perde: il grosso sono i costi, che ci sono in tutti e due i versi." : "Al contrario non va meglio: il grosso della perdita sono i costi, che ci sono in tutti e due i versi."}`,
    "",
    "2) DOVE IL CONTRARIO RENDE DI PIÙ — scelta sul 2020–2022, conto prudente",
    testa,
    ...SEI.map((v, i) => riga(nome(v), prima.map((g) => g.sei[i]!))),
    "",
  ];
  let regge = false;
  if (scelta === null) out.push("VERDETTO: nessuna delle sei è sopra zero dopo i costi con forza almeno 2: il 2023–2026 non si apre.");
  else {
    const dopo = gg.filter((g) => g.giorno >= VERIFICA).map((g) => g.sei[scelta]!);
    const x = conto(dopo);
    regge = x.netto > 0 && x.forza >= 2;
    out.push(`3) LA VERIFICA, 2023–2026, solo per: ${nome(SEI[scelta]!)}`, testa, riga("al contrario", dopo), "", `VERDETTO: ${regge ? "REGGE. Prima di fidarsi va seguita dal vivo in simulazione." : "NON REGGE negli anni mai guardati."}`);
  }
  return { testo: out.join("\n"), scelta, regge };
}

if (import.meta.main) {
  try {
    const { titoli, storie, stacchi } = await leggiTutte();
    const gg: Giorno[] = [];
    for (const { giorno, vv } of viste(storie, stacchi)) {
      if (!vv.some((v) => v.passate.length)) continue;
      gg.push({ giorno, segue: giornata(vv, false), contro: giornata(vv, false, undefined, { contro: true }), generoso: giornata(vv, true, undefined, { contro: true }), sei: SEI.map((v) => giornata(vv, false, undefined, v)) });
    }
    console.log(`\nIL VERSO SBAGLIATO? GERMANIA — SIMULAZIONE sul passato, nessun desk toccato — ${titoli.length} azioni, ${gg.length} giornate\n\n${testo(gg).testo}`);
    process.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
