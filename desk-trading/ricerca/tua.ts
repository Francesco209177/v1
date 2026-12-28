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
// Poi l'utente ha corretto: non guardava i minuti, guardava IL PASSO, cioè la percentuale divisa per i minuti che si è dentro. Quel giorno
// CRWV andava a +0,29% al minuto; tutte le altre stavano sotto lo 0,01% al minuto, in su o in giù. Tradotto:
//   «il passo»         se fa almeno +1% andando almeno a 0,1% al minuto, si incassa; se dopo 10 (o 20, o 40) minuti il passo è sotto lo
//                      0,01% al minuto, in guadagno o in perdita, si libera il posto; chi va più forte resta dentro
// Tutte, tranne «e scappi», tengono lo stop del desk al 2%. Accanto, le stesse uscite con azione e verso tirati a sorte.
//
// Fissato prima dei numeri: costo 0,05% andata e ritorno più 0,02% per lo short; si guarda il 2004–2018. Un'uscita ha una logica che
// paga se in media è sopra zero con forza almeno 2; in quel caso, e solo allora, si apre il 2019–2023.
import { forza, num, perc } from "./estremi.ts";
import { avvia, type Azione, BASE, carica, COSTI, INGRESSI, M, operazione, perAnni, rispondi, type Segnale, segnali, type Stop } from "./venti.ts";

/** Sotto questo passo (guadagno diviso minuti) l'azione non sta andando da nessuna parte. */
export const LENTO = 0.0001;
const [SCATTO, VELOCE, STOP, SCOPERTO] = [0.01, 0.001, 0.02, 0.0002];
export interface Passo {
  /** i minuti che si lasciano prima di giudicare il passo */
  grazia: number;
}
/** Si guarda alla fine di ogni minuto, e si esce all'apertura di quello dopo. */
export function colPasso(a: Azione, d: number, minuti: number, s: Segnale, { grazia }: Passo, costo: number): { netto: number } | null {
  const [base, v] = [d * M, s.verso];
  const entra = base + s.m + 1;
  const p = a.o[entra]!;
  if (p !== p) return null;
  const netto = (prezzo: number) => ({ netto: v * (prezzo / p - 1) - costo - (v < 0 && costo ? SCOPERTO : 0) });
  const stop = p * (1 - v * STOP);
  let esce = false;
  for (let k = entra; k < base + minuti; k++) {
    const o = a.o[k]!;
    if (o === o) {
      if (esce) return netto(o);
      if (v > 0 ? a.l[k]! <= stop : a.h[k]! >= stop) return netto(v > 0 ? Math.min(o, stop) : Math.max(o, stop));
    }
    const dentro = k - entra + 1;
    const guadagno = v * (a.f[k]! / p - 1);
    const passo = guadagno / dentro;
    if ((guadagno >= SCATTO && passo >= VELOCE) || (dentro >= grazia && passo < LENTO)) esce = true;
  }
  return netto(a.f[base + minuti - 1]!);
}

export const USCITE: { nome: string; stop?: Stop; passo?: Passo }[] = [
  { nome: "la tua: +1,5% subito, o 45 minuti", stop: { r: 0.02, insegue: false, traguardo: 0.015, tempo: 45 } },
  { nome: "la tua, stretta: +0,3%, o 45 minuti", stop: { r: 0.02, insegue: false, traguardo: 0.003, tempo: 45 } },
  { nome: "la tua, e scappi: +0,3%, −0,4%, o 45 min", stop: { r: 0.004, insegue: false, traguardo: 0.003, tempo: 45 } },
  { nome: "il desk: stop 2%, se no la sera", stop: { r: 0.02, insegue: false, traguardo: Number.POSITIVE_INFINITY } },
  ...[10, 20, 40].map((grazia) => ({ nome: `il passo: lento dopo ${grazia} min, esce`, passo: { grazia } })),
];
// L'utente trova alto l'1,5%: accanto, la stessa entrata allo 0,75%
const ENTRATE = [INGRESSI.indexOf("segue 1,5%"), INGRESSI.indexOf("segue 0,75%"), INGRESSI.indexOf("a caso")];
export const PROVE = ENTRATE.flatMap((i) => USCITE.map((u) => ({ i, ...u })));
const VERIFICA = "2019";
const DESK = USCITE.findIndex((u) => u.nome.startsWith("il desk"));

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
        const esce = (costo: number) => (p.passo ? colPasso(azioni[s.t]!, d, cal[d]!.minuti, s, p.passo, costo) : operazione(azioni[s.t]!, d, cal[d]!.minuti, s, p.stop!, costo));
        const [x, y] = [esce(COSTI[BASE]!), esce(0)];
        if (!x || !y) continue;
        const vinta = x.netto > 0 ? 1 : 0;
        [1, x.netto, y.netto, vinta, vinta * x.netto].forEach((v, i) => (e.conti[k + i]! += v));
      }
    });
  });
  return e;
}
/** «quante»: le prove dello studio (le usa anche onda.ts, coi conti fatti allo stesso modo). */
export function misura(anni: Anno[], n: number, si: (g: string) => boolean, quante = PROVE.length) {
  const t = [0, 0, 0, 0, 0];
  const giorni: number[] = [];
  for (const a of anni)
    a.giorni.forEach((g, i) => {
      const k = (i * quante + n) * N;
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
  const testa = `   ${"".padEnd(46)}${"entrate".padStart(10)}${"vinte".padStart(8)}${"vincendo".padStart(11)}${"perdendo".padStart(11)}${"in media".padStart(10)}${"forza".padStart(8)}${"senza costi".padStart(13)}`;
  const riga = (n: number, si: (g: string) => boolean) => {
    const m = misura(anni, n, si);
    return `   ${PROVE[n]!.nome.padEnd(46)}${m.q.toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions).padStart(10)}${`${Math.round(m.vinte * 100)}%`.padStart(8)}${perc(m.bene, 2).padStart(11)}${perc(m.male, 2).padStart(11)}${perc(m.media).padStart(10)}${num(m.forza).padStart(8)}${perc(m.senza).padStart(13)}`;
  };
  const [prima, dopo] = [(g: string) => g < VERIFICA, (g: string) => g >= VERIFICA];
  const buone = PROVE.flatMap((p, n) => {
    if (p.i === ENTRATE[2]) return [];
    const m = misura(anni, n, prima);
    return m.media > 0 && m.forza >= 2 ? [n] : [];
  });
  const out = ["1) STESSA ENTRATA DEL DESK, SETTE MODI DI USCIRE — 2004–2018, costo 0,05% andata e ritorno", testa, ...USCITE.map((_, n) => riga(n, prima)), "", "   Entrando prima, allo 0,75%:", ...USCITE.map((_, n) => riga(n + USCITE.length, prima)), "", "   Le stesse uscite, con azione e verso tirati a sorte:", ...USCITE.map((_, n) => riga(n + 2 * USCITE.length, prima)), ""];
  const desk = misura(anni, DESK, prima);
  const passi = USCITE.flatMap((u, n) => (u.passo ? [{ n, m: misura(anni, n, prima) }] : []));
  const tua = passi.reduce((a, b) => (b.m.media > a.m.media ? b : a));
  out.push(`La tua uscita contro quella del desk — «${USCITE[tua.n]!.nome}»: ${perc(tua.m.media)} contro ${perc(desk.media)} a operazione. ${tua.m.media > desk.media ? "Meglio la tua" : "Meglio il desk"}, di ${perc(Math.abs(tua.m.media - desk.media))}.`);
  const presto = misura(anni, tua.n + USCITE.length, prima);
  out.push(`La stessa uscita entrando allo 0,75% invece che all'1,5%: ${perc(presto.media)} a operazione. ${presto.media > tua.m.media ? "Meglio entrare prima" : "Meglio aspettare l'1,5%"}.`);
  if (buone.length) out.push("", "2) LA VERIFICA — 2019–2023, mai guardata per queste uscite", testa, ...buone.flatMap((n) => [`   entrando ${INGRESSI[PROVE[n]!.i]!.replace("segue", "a")}:`, riga(n, dopo)]));
  else out.push("Nessuna delle quattordici, tolti i costi, è sopra zero con forza almeno 2: il 2019–2023 non si apre.");
  return { testo: out.join("\n"), buone };
}

if (import.meta.main) await avvia(async () => `\nLA TUA USCITA — SIMULAZIONE sul passato, nessun desk toccato\n\n${studio(await perAnni<Anno>(import.meta.url)).testo}`);
rispondi(import.meta.path, (l, a) => anno(l.cartella, l.titoli, a));
