// «A +0,2% basta per oggi» sul desk Nasdaq, dal 2004 al 2018: quante giornate ci arrivano, e che cosa cambia. Nessun desk toccato.
//
//   bun ricerca/traguardo.ts        qualche minuto
//
// La giornata del desk: 3.000 $, 3 posti da un settimo del capitale, entra chi passa ±1,5% da ieri (da mezz'ora a cinque ore dopo l'apertura),
// stop 2%, tutto chiuso la sera; costi 0,05% andata e ritorno più 0,02% per lo short. Il conto si guarda a ogni minuto, posizioni aperte
// comprese; quando fa +0,2% netto si chiude tutto al minuto dopo e per oggi basta. Accanto: anche a −0,2%; e la regola nuova «niente azioni
// ferme». Per confronto, le stesse giornate con azione e verso tirati a sorte.
// È una regola già decisa dall'utente: qui non si sceglie niente, si guarda quanto vale. Il 2019–2023 resta chiuso.
import { MOSSA } from "./candidate.ts";
import { forza, media, num } from "./estremi.ts";
import { onde, SCOPERTO } from "./onda.ts";
import { avvia, type Azione, BASE, carica, COSTI, INGRESSI, M, perAnni, rispondi, type Segnale, segnali } from "./venti.ts";

export const [CAPITALE, POSTI, IMPORTO, STOP, META] = [3000, 3, 3000 / 7, 0.02, 6];
export const ENTRATE = ["come adesso", "niente ferme", "a caso"];
export const FERMATE = [
  { nome: "fino a sera", su: Number.POSITIVE_INFINITY, giu: Number.POSITIVE_INFINITY },
  { nome: "basta a +0,2%", su: META, giu: Number.POSITIVE_INFINITY },
  { nome: "basta a +0,2% o −0,2%", su: META, giu: META },
];
const VERIFICA = "2019";
export interface Esito {
  netto: number;
  operazioni: number;
  /** la giornata ha toccato +0,2% netto almeno una volta (guardando fino a dove si è operato) */
  toccato: boolean;
}
export function giornata(azioni: Azione[], d: number, minuti: number, ss: Segnale[], su: number, giu: number): Esito {
  const base = d * M;
  const vale = (x: { t: number; verso: 1 | -1; p: number }, prezzo: number) => IMPORTO * (x.verso * (prezzo / x.p - 1) - COSTI[BASE]! - (x.verso < 0 ? SCOPERTO : 0));
  let [incassato, operazioni, s, toccato, basta] = [0, 0, 0, false, false];
  let aperte: { t: number; verso: 1 | -1; p: number }[] = [];
  for (let m = ss.length ? ss[0]!.m + 1 : minuti; m < minuti; m++) {
    if (basta) {
      // chi in quel minuto non scambia esce al primo prezzo dopo
      aperte = aperte.filter((x) => {
        const o = azioni[x.t]!.o[base + m]!;
        if (o !== o && m < minuti - 1) return true;
        incassato += vale(x, o === o ? o : azioni[x.t]!.f[base + m]!);
        return false;
      });
      if (!aperte.length) break;
      continue;
    }
    while (s < ss.length && ss[s]!.m < m - 1) s++;
    for (; s < ss.length && ss[s]!.m === m - 1; s++) {
      const { t, verso } = ss[s]!;
      const p = azioni[t]!.o[base + m]!;
      if (p !== p || aperte.length >= POSTI || aperte.some((x) => x.t === t)) continue;
      aperte.push({ t, verso, p });
      operazioni++;
    }
    let conto = 0;
    aperte = aperte.filter((x) => {
      const a = azioni[x.t]!;
      const [o, h, l] = [a.o[base + m]!, a.h[base + m]!, a.l[base + m]!];
      const stop = x.p * (1 - x.verso * STOP);
      if (o === o && (x.verso > 0 ? l <= stop : h >= stop)) {
        incassato += vale(x, x.verso > 0 ? Math.min(o, stop) : Math.max(o, stop));
        return false;
      }
      conto += vale(x, a.f[base + m]!);
      return true;
    });
    if (m === minuti - 1) incassato += conto;
    const ora = m === minuti - 1 ? incassato : incassato + conto;
    if (ora >= META) toccato = true;
    if (ora >= su || ora <= -giu) {
      if (!aperte.length) break;
      basta = true;
    }
  }
  return { netto: incassato, operazioni, toccato };
}
export interface Anno {
  giorni: string[];
  /** per ogni giorno, entrata e fermata: [netto, operazioni, toccato] */
  conti: Float32Array;
}
const PROVE = ENTRATE.length * FERMATE.length;
export function anno(cartella: string, titoli: string[], quale: number): Anno {
  const { cal, azioni, miei } = carica(cartella, titoli, quale);
  const e: Anno = { giorni: miei.map((d) => cal[d]!.giorno), conti: new Float32Array(miei.length * PROVE * 3) };
  miei.forEach((d, g) => {
    const minuti = cal[d]!.minuti;
    const ss = segnali(azioni, d, minuti, quale * 1000 + g);
    const segue = ss[INGRESSI.indexOf("segue 1,5%")]!;
    const viste = new Map<number, ReturnType<typeof onde>>();
    const mosse = segue.filter((x) => {
      let o = viste.get(x.t);
      if (!o) viste.set(x.t, (o = onde(azioni[x.t]!, d, minuti, MOSSA.minuti)));
      return (o.alto[x.m]! - o.basso[x.m]!) / azioni[x.t]!.f[d * M + x.m]! >= MOSSA.almeno;
    });
    [segue, mosse, ss[INGRESSI.indexOf("a caso")]!].forEach((x, i) =>
      FERMATE.forEach((f, k) => {
        const r = giornata(azioni, d, minuti, x, f.su, f.giu);
        [r.netto, r.operazioni, r.toccato ? 1 : 0].forEach((y, j) => (e.conti[((g * ENTRATE.length + i) * FERMATE.length + k) * 3 + j] = y));
      }),
    );
  });
  return e;
}
export function studio(anni: Anno[]): string {
  const euro = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x).toFixed(2).replace(".", ",")}`;
  const prendi = (i: number, k: number, j: number) => anni.flatMap((a) => a.giorni.flatMap((g, d) => (g < VERIFICA ? [a.conti[((d * ENTRATE.length + i) * FERMATE.length + k) * 3 + j]!] : [])));
  const giorni = prendi(0, 0, 0).length;
  const out = [`${giorni.toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions)} giornate dal 2004 al 2018, 3.000 $, il traguardo è +${META} $ tolti i costi`, ""];
  ENTRATE.forEach((nome, i) => {
    out.push(`${i + 1}) ENTRATA: ${nome}`, `   ${"".padEnd(24)}${"operazioni/giorno".padStart(18)}${"arrivano a +0,2%".padStart(18)}${"$ al giorno".padStart(13)}${"forza".padStart(8)}${"giornata peggiore".padStart(19)}`);
    FERMATE.forEach((f, k) => {
      const [netti, op, si] = [0, 1, 2].map((j) => prendi(i, k, j)) as [number[], number[], number[]];
      out.push(`   ${f.nome.padEnd(24)}${num(op.length ? media(op) : 0).padStart(18)}${`${si.length ? Math.round(media(si) * 100) : 0} su 100`.padStart(18)}${euro(netti.length ? media(netti) : 0).padStart(13)}${num(netti.length > 1 ? forza(netti) : 0).replace("-", "−").padStart(8)}${euro(netti.reduce((a, b) => Math.min(a, b), 0)).padStart(19)}`);
    });
    out.push("");
  });
  const [prima, dopo] = [media(prendi(0, 0, 0).concat(giorni ? [] : [0])), media(prendi(0, 1, 0).concat(giorni ? [] : [0]))];
  out.push(`Col traguardo il desk di adesso fa ${euro(dopo)} $ al giorno invece di ${euro(prima)}: ${dopo > prima ? "meglio" : "peggio"} di ${Math.abs(dopo - prima).toFixed(2).replace(".", ",")} $.`);
  return out.join("\n");
}

if (import.meta.main) await avvia(async () => `\n«A +0,2% BASTA PER OGGI» — SIMULAZIONE sul passato, nessun desk toccato\n\n${studio(await perAnni<Anno>(import.meta.url))}`);
rispondi(import.meta.path, (l, a) => anno(l.cartella, l.titoli, a));
