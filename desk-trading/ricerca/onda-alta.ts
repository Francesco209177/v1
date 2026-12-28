// Le onde alte: il seguito di onda.ts. Il 28/12/2026 la sinusoide sui 5 minuti ha reso di più quanto più l'onda era alta (senza costi
// +0,006% con lo 0,3%, +0,018% con lo 0,5%, +0,053% con l'1%, che coi costi arriva quasi in pari). Qui si va più in alto.
//
//   bun ricerca/onda-alta.ts        qualche minuto
//
// Stessa regola: si compra dove il prezzo fa il minimo degli ultimi 5 minuti e si vende in cima all'onda; lo short al contrario; fuori
// dopo 30 minuti. Onda di almeno 1%, 1,5%, 2% o 3%; stop allo 0,5%, oppure a metà dell'onda (mai meno dello 0,5%).
//
// Un'onda alta è un momento agitato, e lì è facile illudersi: lo stop non prende il prezzo esatto, e chi compra sul minimo può vedere uno
// scambio che non avrebbe avuto. Per questo conta l'esecuzione «come il desk»: stop e cima si vedono a minuto finito e si esce
// all'apertura del minuto dopo. Quella «perfetta» di onda.ts sta accanto solo per confronto.
//
// Fissato prima dei numeri (dell'1% con stop 0,5% si conosce già il risultato «perfetto»): 8 prove, costo 0,05% andata e ritorno più
// 0,02% per lo short. Passa chi, nel 2004–2018, è sopra zero con forza almeno 3 (più del solito: è la seconda volta che si guarda) ed è
// sopra zero sia nel 2004–2010 sia nel 2011–2018. Solo per chi passa si apre il 2019–2023: regge se è ancora sopra zero con forza almeno 2.
// Accanto, quanto resterebbe col doppio dei costi, 0,10%: nei momenti agitati è più vicino al vero.
import { num, perc } from "./estremi.ts";
import { giri, onde, type Prova, SCOPERTO } from "./onda.ts";
import { type Anno, misura } from "./tua.ts";
import { avvia, BASE, carica, COSTI, perAnni, rispondi } from "./venti.ts";

export const ALTEZZE = [0.01, 0.015, 0.02, 0.03];
const SI_NO = [true, false];
/** Prima le otto che contano, poi le stesse con l'esecuzione perfetta. */
export const PROVE: Prova[] = SI_NO.flatMap((comeIlDesk) => [false, true].flatMap((mezza) => ALTEZZE.map((altezza) => ({ finestra: 5, altezza, riparte: false, mobile: false, mezza, comeIlDesk }))));
const [META, VERIFICA] = ["2011", "2019"];

export function anno(cartella: string, titoli: string[], quale: number): Anno {
  const { cal, azioni, miei } = carica(cartella, titoli, quale);
  const e: Anno = { giorni: miei.map((d) => cal[d]!.giorno), conti: new Float64Array(miei.length * PROVE.length * 5) };
  miei.forEach((d, g) => {
    for (const a of azioni) {
      const o = onde(a, d, cal[d]!.minuti, 5);
      PROVE.forEach((p, n) => {
        const k = (g * PROVE.length + n) * 5;
        for (const x of giri(a, d, cal[d]!.minuti, o, p)) {
          const netto = x.lordo - COSTI[BASE]! - (x.verso < 0 ? SCOPERTO : 0);
          const vinta = netto > 0 ? 1 : 0;
          [1, netto, x.lordo, vinta, vinta * netto].forEach((y, i) => (e.conti[k + i]! += y));
        }
      });
    }
  });
  return e;
}
const corto = (p: Prova) => `onda ${num(p.altezza * 100)}%, stop ${p.mezza ? "a metà onda" : "0,5%"}`;
const quante = (q: number) => q.toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions);
export function studio(anni: Anno[]): { testo: string; buone: number[] } {
  const m = (n: number, dal: string, al: string) => misura(anni, n, (g) => g >= dal && g < al, PROVE.length);
  const testa = `   ${"".padEnd(30)}${"entrate".padStart(10)}${"vinte".padStart(8)}${"in media".padStart(10)}${"forza".padStart(8)}${"senza costi".padStart(13)}${"costi doppi".padStart(13)}${"2004–2010".padStart(12)}${"2011–2018".padStart(12)}`;
  const riga = (n: number) => {
    const x = m(n, "", VERIFICA);
    return `   ${corto(PROVE[n]!).padEnd(30)}${quante(x.q).padStart(10)}${`${Math.round(x.vinte * 100)}%`.padStart(8)}${perc(x.media).padStart(10)}${num(x.forza).padStart(8)}${perc(x.senza).padStart(13)}${perc(x.q ? x.media - COSTI[BASE]! : 0).padStart(13)}${perc(m(n, "", META).media).padStart(12)}${perc(m(n, META, VERIFICA).media).padStart(12)}`;
  };
  const otto = PROVE.flatMap((p, n) => (p.comeIlDesk ? [n] : []));
  const buone = otto.filter((n) => m(n, "", VERIFICA).media > 0 && m(n, "", VERIFICA).forza >= 3 && m(n, "", META).media > 0 && m(n, META, VERIFICA).media > 0);
  const out = ["1) COME IL DESK, uscendo al minuto dopo — 2004–2018, costo 0,05% andata e ritorno. Queste contano", testa, ...otto.map(riga), "", "2) ESECUZIONE PERFETTA, solo per confronto", testa, ...PROVE.flatMap((p, n) => (p.comeIlDesk ? [] : [riga(n)])), ""];
  const conto = otto.filter((n) => m(n, "", VERIFICA).q);
  const top = (buone.length ? buone : conto.length ? conto : otto).reduce((a, b) => (m(b, "", VERIFICA).media > m(a, "", VERIFICA).media ? b : a));
  out.push(`3) ANNO PER ANNO, la migliore: ${corto(PROVE[top]!)}`);
  for (let y = 2004; y < +VERIFICA; y++) {
    const x = m(top, String(y), String(y + 1));
    out.push(`   ${y}${quante(x.q).padStart(10)} entrate${perc(x.media).padStart(12)} a operazione`);
  }
  out.push("");
  if (!buone.length) out.push("Nessuna delle otto passa l'esame (sopra zero dopo i costi, forza almeno 3, e in tutti e due i periodi): il 2019–2023 non si apre.");
  else {
    out.push("4) LA VERIFICA — 2019–2023, mai guardata per questa idea");
    for (const n of buone) {
      const x = m(n, VERIFICA, "9999");
      out.push(`   ${corto(PROVE[n]!).padEnd(30)}${quante(x.q).padStart(10)} entrate, ${Math.round(x.vinte * 100)}% vinte, ${perc(x.media)} a operazione, forza ${num(x.forza)}; coi costi doppi ${perc(x.media - COSTI[BASE]!)}: ${x.media > 0 && x.forza >= 2 ? "REGGE" : "NON REGGE"}`);
    }
  }
  return { testo: out.join("\n"), buone };
}

if (import.meta.main) await avvia(async () => `\nLE ONDE ALTE — SIMULAZIONE sul passato, nessun desk toccato\n\n${studio(await perAnni<Anno>(import.meta.url)).testo}`);
rispondi(import.meta.path, (l, a) => anno(l.cartella, l.titoli, a));
