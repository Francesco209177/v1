// «Non prendermi azioni ferme» (l'utente, 28/12/2026): l'entrata del desk Nasdaq, divisa per quanto l'azione si stava muovendo.
//
//   bun ricerca/mosse.ts        qualche minuto
//
// Quel giorno il desk ha comprato un'azione che da un quarto d'ora quasi non si muoveva, e poi è scesa. Qui si prendono tutti i segnali del
// desk (passa ±1,5% da ieri, da mezz'ora a cinque ore dopo l'apertura) e si guarda la distanza tra massimo e minimo degli ultimi 15
// minuti, compreso quello del segnale: è quello che nel desk fa l'ingresso «segue-1.5-mosse». Due uscite: quella del desk (stop 2%, se
// no la sera) e quella dell'utente (il passo, 40 minuti).
//
// Fissato prima dei numeri: costo 0,05% andata e ritorno più 0,02% per lo short; si guarda il 2004–2018.
//   IL FILTRO AIUTA    se con l'uscita del desk le mosse (almeno 0,5%) rendono più di tutte insieme, sia nel 2004–2010 sia nel 2011–2018
//   È UN GUADAGNO      solo se in media sono sopra zero dopo i costi con forza almeno 2: solo allora si apre il 2019–2023
import { MOSSA } from "./candidate.ts";
import { num, perc } from "./estremi.ts";
import { onde, SCOPERTO } from "./onda.ts";
import { type Anno, colPasso, misura, USCITE as TUTTE } from "./tua.ts";
import { avvia, BASE, carica, COSTI, INGRESSI, M, operazione, perAnni, rispondi, segnali } from "./venti.ts";

const OLTRE = Number.POSITIVE_INFINITY;
export const GRUPPI: { nome: string; da: number; a: number }[] = [
  { nome: "fino a 0,25%", da: 0, a: 0.0025 },
  { nome: "da 0,25% a 0,5%", da: 0.0025, a: 0.005 },
  { nome: "da 0,5% a 1%", da: 0.005, a: 0.01 },
  { nome: "da 1% a 2%", da: 0.01, a: 0.02 },
  { nome: "oltre 2%", da: 0.02, a: OLTRE },
  { nome: "FERME: meno di 0,5%", da: 0, a: MOSSA.almeno },
  { nome: "MOSSE: almeno 0,5%", da: MOSSA.almeno, a: OLTRE },
  { nome: "MOLTO MOSSE: almeno 1%", da: 0.01, a: OLTRE },
  { nome: "tutte, come adesso", da: 0, a: OLTRE },
];
const [MOSSE, MOLTO, INSIEME] = [6, 7, 8];
export const USCITE = [TUTTE.find((u) => u.nome.startsWith("il desk"))!, TUTTE.find((u) => u.passo?.grazia === 40)!];
export const PROVE = USCITE.flatMap((_, u) => GRUPPI.map((g) => ({ u, ...g })));
const [META, VERIFICA] = ["2011", "2019"];

export function anno(cartella: string, titoli: string[], quale: number): Anno {
  const { cal, azioni, miei } = carica(cartella, titoli, quale);
  const e: Anno = { giorni: miei.map((d) => cal[d]!.giorno), conti: new Float64Array(miei.length * PROVE.length * 5) };
  const entra = INGRESSI.indexOf("segue 1,5%");
  miei.forEach((d, g) => {
    const minuti = cal[d]!.minuti;
    const viste = new Map<number, ReturnType<typeof onde>>();
    for (const s of segnali(azioni, d, minuti, quale * 1000 + g)[entra]!) {
      const a = azioni[s.t]!;
      let o = viste.get(s.t);
      if (!o) viste.set(s.t, (o = onde(a, d, minuti, MOSSA.minuti)));
      const mossa = (o.alto[s.m]! - o.basso[s.m]!) / a.f[d * M + s.m]!;
      if (mossa !== mossa) continue;
      USCITE.forEach((u, i) => {
        const x = u.passo ? colPasso(a, d, minuti, s, u.passo, 0) : operazione(a, d, minuti, s, u.stop!, 0);
        if (!x) return;
        const netto = x.netto - COSTI[BASE]! - (s.verso < 0 ? SCOPERTO : 0);
        const vinta = netto > 0 ? 1 : 0;
        GRUPPI.forEach((q, n) => {
          if (mossa < q.da || mossa >= q.a) return;
          const k = (g * PROVE.length + i * GRUPPI.length + n) * 5;
          [1, netto, x.netto, vinta, vinta * netto].forEach((y, j) => (e.conti[k + j]! += y));
        });
      });
    }
  });
  return e;
}
export function studio(anni: Anno[]): { testo: string; aiuta: boolean; buone: number[] } {
  const m = (n: number, dal = "", al = VERIFICA) => misura(anni, n, (g) => g >= dal && g < al, PROVE.length);
  const testa = `   ${"mosse negli ultimi 15 minuti".padEnd(30)}${"entrate".padStart(10)}${"vinte".padStart(8)}${"in media".padStart(10)}${"forza".padStart(8)}${"senza costi".padStart(13)}${"2004–2010".padStart(12)}${"2011–2018".padStart(12)}`;
  const riga = (n: number) => {
    const x = m(n);
    return `   ${PROVE[n]!.nome.padEnd(30)}${x.q.toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions).padStart(10)}${`${Math.round(x.vinte * 100)}%`.padStart(8)}${perc(x.media).padStart(10)}${num(x.forza).padStart(8)}${perc(x.senza).padStart(13)}${perc(m(n, "", META).media).padStart(12)}${perc(m(n, META).media).padStart(12)}`;
  };
  const titoli = ["1) USCITA DEL DESK: stop 2%, se no la sera — 2004–2018, costo 0,05% andata e ritorno", "2) LA TUA USCITA: il passo, 40 minuti"];
  const out = titoli.flatMap((t, u) => [t, testa, ...GRUPPI.flatMap((_, n) => [...(n === 5 ? [""] : []), riga(u * GRUPPI.length + n)]), ""]);
  const aiuta = m(MOSSE, "", META).media > m(INSIEME, "", META).media && m(MOSSE, META).media > m(INSIEME, META).media;
  const diverso = m(MOSSE).media - m(INSIEME).media;
  out.push(`IL FILTRO ${aiuta ? "AIUTA" : "NON AIUTA"}: prendendo solo le mosse, un'operazione rende ${perc(m(MOSSE).media)} invece di ${perc(m(INSIEME).media)} (${perc(diverso)})${aiuta ? ", ed è meglio in tutti e due i periodi." : ": non è meglio in tutti e due i periodi."}`);
  const buone = [MOSSE, MOLTO].flatMap((n) => USCITE.map((_, u) => u * GRUPPI.length + n)).filter((n) => m(n).media > 0 && m(n).forza >= 2);
  if (!buone.length) out.push("Dopo i costi nessuna versione è sopra zero con forza almeno 2: non è un guadagno, e il 2019–2023 non si apre.");
  else {
    out.push("", "3) LA VERIFICA — 2019–2023, mai guardata per questo filtro");
    for (const n of buone) {
      const x = m(n, VERIFICA, "9999");
      out.push(`   ${PROVE[n]!.u ? "la tua uscita" : "uscita del desk"}, ${PROVE[n]!.nome}: ${perc(x.media)} a operazione, forza ${num(x.forza)}: ${x.media > 0 && x.forza >= 2 ? "REGGE" : "NON REGGE"}`);
    }
  }
  return { testo: out.join("\n"), aiuta, buone };
}

if (import.meta.main) await avvia(async () => `\nFERME O MOSSE — SIMULAZIONE sul passato, nessun desk toccato\n\n${studio(await perAnni<Anno>(import.meta.url)).testo}`);
rispondi(import.meta.path, (l, a) => anno(l.cartella, l.titoli, a));
