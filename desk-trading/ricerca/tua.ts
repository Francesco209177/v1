// L'uscita dell'utente, provata sul passato: entra il desk Nasdaq con la sua regola, esce lui come ha fatto a mano il 28/12/2026.
//
//   bun ricerca/tua.ts        qualche minuto
//
// Quel giorno: 7 operazioni, tutte entrate col segnale del desk (passa ±1,5% da ieri, da mezz'ora dopo l'apertura) e chiuse a mano. Una
// dopo 5 minuti a +1,47%; le altre dopo circa 42 minuti, tra −0,41% e +0,38%, chi vinceva e chi perdeva, quasi insieme. Tradotto:
//   «la tua»           se scatta subito e fa +1,5% si incassa; se no dopo 45 minuti si chiude comunque
//   «la tua, stretta»  uguale, ma si incassa già a +0,3%
//   «la tua, e scappi» +0,3%, oppure fuori a −0,4%, oppure 45 minuti
//   «il desk»          la regola di adesso: stop al 2%, se no la sera
// Le prime due tengono lo stop del desk al 2%. Accanto, le stesse uscite con azione e verso tirati a sorte.
//
// Fissato prima dei numeri: costo 0,05% andata e ritorno più 0,02% per lo short; si guarda il 2004–2018. Un'uscita ha una logica che
// paga se in media è sopra zero con forza almeno 2; in quel caso, e solo allora, si apre il 2019–2023.
import { forza, num, perc } from "./estremi.ts";
import { avvia, BASE, carica, COSTI, INGRESSI, operazione, perAnni, rispondi, segnali, type Stop } from "./venti.ts";

export const USCITE: { nome: string; stop: Stop }[] = [
  { nome: "la tua: +1,5% subito, o 45 minuti", stop: { r: 0.02, insegue: false, traguardo: 0.015, tempo: 45 } },
  { nome: "la tua, stretta: +0,3%, o 45 minuti", stop: { r: 0.02, insegue: false, traguardo: 0.003, tempo: 45 } },
  { nome: "la tua, e scappi: +0,3%, −0,4%, o 45 min", stop: { r: 0.004, insegue: false, traguardo: 0.003, tempo: 45 } },
  { nome: "il desk: stop 2%, se no la sera", stop: { r: 0.02, insegue: false, traguardo: Number.POSITIVE_INFINITY } },
];
const ENTRATE = [INGRESSI.indexOf("segue 1,5%"), INGRESSI.indexOf("a caso")];
export const PROVE = ENTRATE.flatMap((i) => USCITE.map((u) => ({ i, ...u })));
const VERIFICA = "2019";

export interface Anno {
  giorni: string[];
  /** per ogni giorno e prova: [quante, somma netta, somma senza costi, vinte, somma delle vinte] */
  conti: Float64Array;
}
const N = 5;
export function anno(cartella: string, titoli: string[], quale: number): Anno {
  const { cal, azioni, miei } = carica(cartella, titoli, quale);
  const e: Anno = { giorni: miei.map((d) => cal[d]!.giorno), conti: new Float64Array(miei.length * PROVE.length * N) };
  miei.forEach((d, g) => {
    const ss = segnali(azioni, d, cal[d]!.minuti, quale * 1000 + g);
    PROVE.forEach((p, n) => {
      const k = (g * PROVE.length + n) * N;
      for (const s of ss[p.i]!) {
        const [x, y] = [operazione(azioni[s.t]!, d, cal[d]!.minuti, s, p.stop, COSTI[BASE]!), operazione(azioni[s.t]!, d, cal[d]!.minuti, s, p.stop, 0)];
        if (!x || !y) continue;
        const vinta = x.netto > 0 ? 1 : 0;
        [1, x.netto, y.netto, vinta, vinta * x.netto].forEach((v, i) => (e.conti[k + i]! += v));
      }
    });
  });
  return e;
}
export function misura(anni: Anno[], n: number, si: (g: string) => boolean) {
  const t = [0, 0, 0, 0, 0];
  const giorni: number[] = [];
  for (const a of anni)
    a.giorni.forEach((g, i) => {
      const k = (i * PROVE.length + n) * N;
      const q = a.conti[k]!;
      if (!q || !si(g)) return;
      for (let j = 0; j < N; j++) t[j]! += a.conti[k + j]!;
      giorni.push(a.conti[k + 1]! / q);
    });
  const [q, netto, senza, vinte, bene] = t as [number, number, number, number, number];
  const d = (a: number, b: number) => (b ? a / b : 0);
  return { q, media: d(netto, q), senza: d(senza, q), vinte: d(vinte, q), bene: d(bene, vinte), male: d(netto - bene, q - vinte), forza: forza(giorni) };
}
export function studio(anni: Anno[]): { testo: string; buone: number[] } {
  const testa = `   ${"".padEnd(44)}${"entrate".padStart(10)}${"vinte".padStart(8)}${"vincendo".padStart(11)}${"perdendo".padStart(11)}${"in media".padStart(10)}${"forza".padStart(8)}${"senza costi".padStart(13)}`;
  const riga = (n: number, si: (g: string) => boolean) => {
    const m = misura(anni, n, si);
    return `   ${PROVE[n]!.nome.padEnd(44)}${m.q.toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions).padStart(10)}${`${Math.round(m.vinte * 100)}%`.padStart(8)}${perc(m.bene, 2).padStart(11)}${perc(m.male, 2).padStart(11)}${perc(m.media).padStart(10)}${num(m.forza).padStart(8)}${perc(m.senza).padStart(13)}`;
  };
  const [prima, dopo] = [(g: string) => g < VERIFICA, (g: string) => g >= VERIFICA];
  const buone = USCITE.flatMap((_, n) => {
    const m = misura(anni, n, prima);
    return m.media > 0 && m.forza >= 2 ? [n] : [];
  });
  const out = ["1) STESSA ENTRATA DEL DESK, QUATTRO MODI DI USCIRE — 2004–2018, costo 0,05% andata e ritorno", testa, ...USCITE.map((_, n) => riga(n, prima)), "", "   Le stesse uscite, con azione e verso tirati a sorte:", ...USCITE.map((_, n) => riga(n + USCITE.length, prima)), ""];
  const [tua, desk] = [misura(anni, 0, prima), misura(anni, 3, prima)];
  out.push(`La tua uscita contro quella del desk: ${perc(tua.media)} contro ${perc(desk.media)} a operazione. ${tua.media > desk.media ? "Meglio la tua" : "Meglio il desk"}, di ${perc(Math.abs(tua.media - desk.media))}.`);
  if (buone.length) out.push("", "2) LA VERIFICA — 2019–2023, mai guardata per queste uscite", testa, ...buone.map((n) => riga(n, dopo)));
  else out.push("Nessuna delle quattro, tolti i costi, è sopra zero con forza almeno 2: il 2019–2023 non si apre.");
  return { testo: out.join("\n"), buone };
}

if (import.meta.main) await avvia(async () => `\nLA TUA USCITA — SIMULAZIONE sul passato, nessun desk toccato\n\n${studio(await perAnni<Anno>(import.meta.url)).testo}`);
rispondi(import.meta.path, (l, a) => anno(l.cartella, l.titoli, a));
