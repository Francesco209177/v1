// «L'entrata ha il verso sbagliato» (l'utente, 29/12/2026): le stesse entrate del desk Nasdaq, girate al contrario.
//
//   bun ricerca/contro.ts        qualche minuto
//
// Dove il desk compra perché l'azione passa +1,5% da ieri, qui si vende allo scoperto; dove vende, si compra. Divise per quanto l'azione si
// stava muovendo negli ultimi 15 minuti, perché il 28/12 seguire le più mosse perdeva di più anche senza costi (oltre il 2%: −0,251%), e una
// perdita prima dei costi è l'unica che, girata, può diventare un guadagno. Due uscite: come il desk (stop 2%, se no la sera), o dopo un'ora.
//
// Poi, sempre dell'utente: «se guardavi anche l'andamento del Nasdaq generale saresti entrato short su quelle due azioni». Il Nasdaq generale è la
// media delle azioni dell'elenco, dall'apertura oppure negli ultimi 30 minuti. «Solo d'accordo»: si prendono i segnali del desk solo se vanno nel
// verso del mercato. «Nel verso del mercato»: si prendono tutti, long se il Nasdaq sale e short se scende.
//
// Fissato prima dei numeri: 16 prove (8 al contrario, 4 gruppi × 2 uscite, e 8 col mercato), costo 0,10% andata e ritorno più 0,02% per lo short: ieri 0,05% si è visto troppo
// ottimista proprio nei momenti agitati. Passa chi nel 2004–2018 è sopra zero con forza almeno 3, e sopra zero sia nel 2004–2010 sia nel
// 2011–2018. Solo per chi passa si apre il 2019–2023: REGGE se è ancora sopra zero con forza almeno 2. Accanto, le stesse entrate nel verso
// del desk. Attenzione: l'elenco è quello delle azioni di oggi, e questo aiuta chi compra i crolli.
import { MOSSA } from "./candidate.ts";
import { num, perc } from "./estremi.ts";
import { onde, SCOPERTO } from "./onda.ts";
import { type Anno, misura } from "./tua.ts";
import { avvia, type Azione, carica, INGRESSI, M, operazione, perAnni, rispondi, segnali, type Stop } from "./venti.ts";

const COSTO = 0.001;
export const GRUPPI = [0, 0.005, 0.01, 0.02];
const MAI = Number.POSITIVE_INFINITY;
export const USCITE: { nome: string; stop: Stop }[] = [
  { nome: "stop 2%, se no la sera", stop: { r: 0.02, insegue: false, traguardo: MAI } },
  { nome: "stop 2%, o dopo un'ora", stop: { r: 0.02, insegue: false, traguardo: MAI, tempo: 60 } },
];
/** Come si sceglie il verso: v è quello del desk, m il mercato (dall'apertura e negli ultimi 30 minuti). 0: non si entra. */
type Verso = (v: 1 | -1, m: { giorno: number; mezzora: number }, mossa: number) => number;
const gruppo = (giro: 1 | -1, almeno: number): { nome: string; verso: Verso } => ({ nome: almeno ? `mossa di almeno ${num(almeno * 100)}%` : "tutte le entrate", verso: (v, _, mossa) => (mossa >= almeno ? giro * v : 0) });
const COL_MERCATO: { nome: string; verso: Verso }[] = (["giorno", "mezzora"] as const).flatMap((quale) => {
  const dove = quale === "giorno" ? "dall'apertura" : "ultimi 30 min";
  return [
    { nome: `solo d'accordo, ${dove}`, verso: (v, m) => (v * m[quale] > 0 ? v : 0) },
    { nome: `verso del mercato, ${dove}`, verso: (_, m) => Math.sign(m[quale]) },
  ] as { nome: string; verso: Verso }[];
});
/** Prima le otto al contrario, poi le otto col mercato, e per confronto le otto nel verso del desk. */
export const PROVE = [GRUPPI.map((x) => gruppo(-1, x)), COL_MERCATO, GRUPPI.map((x) => gruppo(1, x))].flatMap((qq) => USCITE.flatMap((u) => qq.map((q) => ({ ...q, uscita: u.nome, stop: u.stop }))));
export const [OTTO, SEDICI] = [8, 16];
/** Quanto fa in media un'azione dell'elenco tra due minuti (da −1: l'apertura). */
export function andamento(azioni: Azione[], d: number, da: number, a: number): number {
  let [somma, n] = [0, 0];
  for (const x of azioni) {
    const y = x.f[d * M + a]! / (da < 0 ? x.o[d * M]! : x.f[d * M + da]!) - 1;
    if (y === y) [somma, n] = [somma + y, n + 1];
  }
  return n ? somma / n : 0;
}
const [META, VERIFICA] = ["2011", "2019"];

export function anno(cartella: string, titoli: string[], quale: number): Anno {
  const { cal, azioni, miei } = carica(cartella, titoli, quale);
  const e: Anno = { giorni: miei.map((d) => cal[d]!.giorno), conti: new Float64Array(miei.length * PROVE.length * 5) };
  const entra = INGRESSI.indexOf("segue 1,5%");
  miei.forEach((d, g) => {
    const minuti = cal[d]!.minuti;
    const viste = new Map<number, ReturnType<typeof onde>>();
    const mercati = new Map<number, { giorno: number; mezzora: number }>();
    for (const s of segnali(azioni, d, minuti, quale * 1000 + g)[entra]!) {
      const a = azioni[s.t]!;
      let o = viste.get(s.t);
      if (!o) viste.set(s.t, (o = onde(a, d, minuti, MOSSA.minuti)));
      const mossa = (o.alto[s.m]! - o.basso[s.m]!) / a.f[d * M + s.m]!;
      if (mossa !== mossa) continue;
      let mm = mercati.get(s.m);
      if (!mm) mercati.set(s.m, (mm = { giorno: andamento(azioni, d, -1, s.m), mezzora: andamento(azioni, d, s.m - 30, s.m) }));
      // long e short con le due uscite: le prove scelgono solo quale prendere
      const esiti = new Map<string, ReturnType<typeof operazione>>();
      PROVE.forEach((p, n) => {
        const verso = p.verso(s.verso, mm, mossa);
        if (!verso) return;
        const chiave = `${verso}${p.uscita}`;
        if (!esiti.has(chiave)) esiti.set(chiave, operazione(a, d, minuti, { ...s, verso: verso as 1 | -1 }, p.stop, 0));
        const x = esiti.get(chiave);
        if (!x) return;
        const netto = x.netto - COSTO - (verso < 0 ? SCOPERTO : 0);
        const vinta = netto > 0 ? 1 : 0;
        const k = (g * PROVE.length + n) * 5;
        [1, netto, x.netto, vinta, vinta * netto].forEach((y, j) => (e.conti[k + j]! += y));
      });
    }
  });
  return e;
}
export function studio(anni: Anno[]): { testo: string; buone: number[] } {
  const m = (n: number, dal = "", al = VERIFICA) => misura(anni, n, (g) => g >= dal && g < al, PROVE.length);
  const nome = (n: number) => PROVE[n]!.nome;
  const testa = `   ${"".padEnd(36)}${"entrate".padStart(10)}${"vinte".padStart(8)}${"prima dei costi".padStart(17)}${"dopo".padStart(10)}${"forza".padStart(8)}${"2004–2010".padStart(12)}${"2011–2018".padStart(12)}`;
  const riga = (n: number) => {
    const x = m(n);
    return `   ${nome(n).padEnd(36)}${x.q.toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions).padStart(10)}${`${Math.round(x.vinte * 100)}%`.padStart(8)}${perc(x.senza).padStart(17)}${perc(x.media).padStart(10)}${num(x.forza).replace("-", "−").padStart(8)}${perc(m(n, "", META).media).padStart(12)}${perc(m(n, META).media).padStart(12)}`;
  };
  const blocco = (titolo: string, da: number) => [titolo, ...USCITE.flatMap((u, i) => [`   Uscita: ${u.nome}`, testa, ...GRUPPI.map((_, n) => riga(da + i * GRUPPI.length + n))]), ""];
  const out = [...blocco("1) AL CONTRARIO — 2004–2018, costi 0,10% andata e ritorno", 0), ...blocco("2) GUARDANDO IL NASDAQ GENERALE", OTTO), ...blocco("3) COME FA ADESSO IL DESK, per confronto", SEDICI)];
  const buone = Array.from({ length: SEDICI }, (_, n) => n).filter((n) => m(n).media > 0 && m(n).forza >= 3 && m(n, "", META).media > 0 && m(n, META).media > 0);
  if (!buone.length) out.push("VERDETTO: cambiare il verso non basta. Nessuna delle sedici è sopra zero dopo i costi come chiede l'esame: il 2019–2023 non si apre.");
  else {
    out.push("4) LA VERIFICA — 2019–2023, mai guardata per questa idea");
    for (const n of buone) {
      const x = m(n, VERIFICA, "9999");
      out.push(`   ${n < OTTO ? "al contrario, " : ""}${nome(n)}, ${PROVE[n]!.uscita}: ${x.q} entrate, ${Math.round(x.vinte * 100)}% vinte, ${perc(x.media)} dopo i costi, forza ${num(x.forza)}: ${x.media > 0 && x.forza >= 2 ? "REGGE" : "NON REGGE"}`);
    }
    out.push("", "VERDETTO: hai visto giusto almeno in parte: guarda qui sopra chi REGGE.");
  }
  return { testo: out.join("\n"), buone };
}

if (import.meta.main) await avvia(async () => `\nIL VERSO SBAGLIATO? NASDAQ — SIMULAZIONE sul passato, nessun desk toccato\n\n${studio(await perAnni<Anno>(import.meta.url)).testo}`);
rispondi(import.meta.path, (l, a) => anno(l.cartella, l.titoli, a));
