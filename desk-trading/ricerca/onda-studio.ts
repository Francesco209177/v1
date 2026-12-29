// La sinusoide come la racconta uno studio pubblicato, provata sui nostri dati.
//
//   bun ricerca/onda-studio.ts        qualche minuto
//
// Zawadowski, Andor e Kertész, «Short-term market reaction after extreme price changes of liquid stocks», Quantitative Finance 2006
// (arXiv cond-mat/0406696): azioni liquide, 2000–2002. Dopo un movimento di oltre il 4% in al massimo un'ora il prezzo torna indietro nei 30–60 minuti
// dopo. Sul Nasdaq chi comprava dopo un crollo, pagando il prezzo di chi vende, guadagnava in media 1,3% in mezz'ora e 1,6% in un'ora; a New York
// quasi niente, perché in quei momenti chi compra e chi vende si allontanano. Lo studio chiede anche che il movimento sia 8 volte il solito: qui
// no, si usa solo la soglia fissa (che lo studio stesso prova, tra il 2% e il 6%).
//
// Qui: crollo o salita di almeno 4% o 6% dal punto più alto (o più basso) degli ultimi 60 o 120 minuti; si entra al contrario all'apertura del minuto
// dopo, si esce dopo 30 o 60 minuti, senza stop. Non nei primi 5 minuti né nell'ultima ora; per ogni azione almeno un'ora tra un caso e l'altro.
//
// Fissato prima dei numeri: 16 prove, costo 0,10% andata e ritorno più 0,02% per lo short. Passa chi nel 2004–2018 è sopra zero con forza almeno 3, e sopra
// zero in tutte e due le metà. Solo per chi passa si apre il 2019–2023: REGGE se è sopra zero con forza almeno 2. Accanto, coi costi a 0,20%.
// L'elenco è quello delle azioni di oggi: chi è fallito non c'è, e questo aiuta chi compra i crolli.
import { num, perc } from "./estremi.ts";
import { SCOPERTO } from "./onda.ts";
import { type Anno, misura } from "./tua.ts";
import { avvia, type Azione, carica, M, perAnni, rispondi } from "./venti.ts";

const COSTO = 0.001;
export const PROVE = ([1, -1] as const).flatMap((verso) => [60, 120].flatMap((finestra) => [0.04, 0.06].flatMap((soglia) => [30, 60].map((tieni) => ({ verso, finestra, soglia, tieni })))));
const [META, VERIFICA] = ["2011", "2019"];
const [PRIMI, STACCO] = [5, 60];

/** I minuti in cui il prezzo è a «soglia» sotto il massimo (verso 1) o sopra il minimo (verso −1) degli ultimi minuti, a un'ora l'uno dall'altro. */
export function casi(a: Azione, d: number, minuti: number, verso: 1 | -1, finestra: number, soglia: number): number[] {
  const out: number[] = [];
  const base = d * M;
  // una coda coi soli candidati a essere il punto più alto (o più basso) della finestra
  const coda: number[] = [];
  let [testa, libero] = [0, 0];
  for (let m = PRIMI; m <= minuti - 61; m++) {
    const p = a.f[base + m]!;
    if (p !== p) continue;
    while (coda.length > testa && verso * (a.f[base + coda.at(-1)!]! - p) <= 0) coda.pop();
    coda.push(m);
    while (coda[testa]! < m - finestra) testa++;
    const estremo = a.f[base + coda[testa]!]!;
    if (m >= libero && verso * (1 - p / estremo) >= soglia && a.c[base + m] === a.c[base + m]) {
      out.push(m);
      libero = m + STACCO;
    }
  }
  return out;
}
/** Entra all'apertura del minuto dopo ed esce dopo «tieni» minuti; senza costi. null se lì non si scambia. */
export function rende(a: Azione, d: number, minuti: number, m: number, verso: 1 | -1, tieni: number): number | null {
  const base = d * M;
  const p = a.o[base + m + 1]!;
  if (p !== p) return null;
  for (let k = m + 1 + tieni; k < minuti; k++) if (a.o[base + k] === a.o[base + k]) return verso * (a.o[base + k]! / p - 1);
  return verso * (a.f[base + minuti - 1]! / p - 1);
}
export function anno(cartella: string, titoli: string[], quale: number): Anno {
  const { cal, azioni, miei } = carica(cartella, titoli, quale);
  const e: Anno = { giorni: miei.map((d) => cal[d]!.giorno), conti: new Float64Array(miei.length * PROVE.length * 5) };
  miei.forEach((d, g) => {
    const minuti = cal[d]!.minuti;
    for (const a of azioni)
      for (let n = 0; n < PROVE.length; n += 2) {
        const { verso, finestra, soglia } = PROVE[n]!;
        for (const m of casi(a, d, minuti, verso, finestra, soglia))
          for (const q of [n, n + 1]) {
            const x = rende(a, d, minuti, m, verso, PROVE[q]!.tieni);
            if (x === null) continue;
            const netto = x - COSTO - (verso < 0 ? SCOPERTO : 0);
            const vinta = netto > 0 ? 1 : 0;
            const k = (g * PROVE.length + q) * 5;
            [1, netto, x, vinta, vinta * netto].forEach((y, j) => (e.conti[k + j]! += y));
          }
      }
  });
  return e;
}
export function studio(anni: Anno[]): { testo: string; buone: number[] } {
  const m = (n: number, dal = "", al = VERIFICA) => misura(anni, n, (g) => g >= dal && g < al, PROVE.length);
  const nome = (n: number) => { const p = PROVE[n]!; return `${num(p.soglia * 100, 0)}% in ${p.finestra} min, esce dopo ${p.tieni}`; };
  const testa = `   ${"".padEnd(32)}${"casi".padStart(8)}${"vinte".padStart(8)}${"prima dei costi".padStart(17)}${"dopo 0,10%".padStart(12)}${"dopo 0,20%".padStart(12)}${"forza".padStart(8)}${"2004–2010".padStart(12)}${"2011–2018".padStart(12)}`;
  const riga = (n: number) => {
    const x = m(n);
    return `   ${nome(n).padEnd(32)}${x.q.toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions).padStart(8)}${`${Math.round(x.vinte * 100)}%`.padStart(8)}${perc(x.senza).padStart(17)}${perc(x.media).padStart(12)}${perc(x.q ? x.media - COSTO : 0).padStart(12)}${num(x.forza).replace("-", "−").padStart(8)}${perc(m(n, "", META).media).padStart(12)}${perc(m(n, META).media).padStart(12)}`;
  };
  const meta = PROVE.length / 2;
  const tutte = PROVE.map((_, n) => n);
  const out = ["1) DOPO UN CROLLO SI COMPRA — 2004–2018", testa, ...tutte.slice(0, meta).map(riga), "", "2) DOPO UNA SALITA SI VENDE ALLO SCOPERTO — 2004–2018", testa, ...tutte.slice(meta).map(riga), ""];
  const buone = tutte.filter((n) => m(n).media > 0 && m(n).forza >= 3 && m(n, "", META).media > 0 && m(n, META).media > 0);
  if (!buone.length) out.push("VERDETTO: sui nostri dati la regola dello studio non passa: il 2019–2023 non si apre.");
  else {
    out.push("3) LA VERIFICA — 2019–2023, mai guardata per questa regola");
    const esiti = buone.map((n) => {
      const x = m(n, VERIFICA, "9999");
      const regge = x.media > 0 && x.forza >= 2;
      out.push(`   ${PROVE[n]!.verso > 0 ? "crollo" : "salita"} ${nome(n).padEnd(32)}${String(x.q).padStart(6)} casi, ${Math.round(x.vinte * 100)}% vinte, ${perc(x.media)} dopo i costi (${perc(x.media - COSTO)} coi costi a 0,20%), forza ${num(x.forza)}: ${regge ? "REGGE" : "NON REGGE"}`);
      return regge;
    });
    out.push("", esiti.some(Boolean) ? "VERDETTO: qualcosa REGGE. Prima di fidarsi serve il conto vero, coi posti e i costi, come per onda-conto.ts." : "VERDETTO: passava negli anni vecchi, ma NON REGGE in quelli mai guardati.");
  }
  return { testo: out.join("\n"), buone };
}

if (import.meta.main) await avvia(async () => `\nLA SINUSOIDE DELLO STUDIO — SIMULAZIONE sul passato, nessun desk toccato\n\n${studio(await perAnni<Anno>(import.meta.url)).testo}`);
rispondi(import.meta.path, (l, a) => anno(l.cartella, l.titoli, a));
