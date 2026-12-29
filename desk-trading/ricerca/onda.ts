// La sinusoide (idea dell'utente, 28/12/2026): durante il giorno il prezzo fa delle onde. Si compra sul minimo degli ultimi 5 minuti e si
// vende sul massimo; lo short al contrario. Solo ricerca, sui minuti delle 101 azioni del Nasdaq: nessun desk toccato.
//
//   bun ricerca/onda.ts        qualche minuto
//
// L'onda è la distanza tra il massimo e il minimo degli ultimi 5 minuti (accanto, 15). Si gioca solo se è abbastanza alta: almeno 0,3%,
// 0,5% o 1%. Da mezz'ora a cinque ore dopo l'apertura; per ogni azione una posizione alla volta, poi si può rientrare.
//   entrata «sul minimo»       questo minuto ha fatto il minimo dell'onda e chiude nel suo quarto più basso
//   entrata «quando riparte»   il minimo è fatto, e il prezzo ne è risalito di un quarto dell'onda (il ritracciamento)
//   uscita «in cima»           al massimo dell'onda di quando si è entrati
//   uscita «cima mobile»       al massimo degli ultimi 5 minuti di adesso: se il prezzo scende, scende anche la cima, e si esce prima
// Per tutte: stop 0,5% (chiesto dall'utente), fuori comunque dopo 30 minuti. Si entra all'apertura del minuto dopo il segnale. Se nello
// stesso minuto si toccano stop e cima, vale lo stop. La cima vale solo se il prezzo la supera, non se la sfiora.
//
// Fissato prima dei numeri: 24 prove (2 finestre × 3 altezze × 2 entrate × 2 uscite), costo 0,05% andata e ritorno più 0,02% per lo short.
// Si guarda il 2004–2018; il 2019–2023 si apre solo per chi è sopra zero con forza almeno 2, e lì deve restarci.
// Un difetto che aiuta: chi compra sul minimo a volte vede l'ultimo scambio fatto al prezzo di chi vende di fretta, e nella realtà
// pagherebbe un filo di più.
import { num, perc } from "./estremi.ts";
import { type Anno, misura } from "./tua.ts";
import { avvia, type Azione, BASE, carica, COSTI, M, perAnni, rispondi } from "./venti.ts";

export const FINESTRE = [5, 15];
export const ALTEZZE = [0.003, 0.005, 0.01];
export const [STOP, TEMPO, SCOPERTO] = [0.005, 30, 0.0002];
export interface Prova {
  finestra: number;
  altezza: number;
  /** false: sul minimo; true: quando riparte */
  riparte: boolean;
  /** false: la cima di quando si è entrati; true: quella di adesso */
  mobile: boolean;
  /** lo stop è metà dell'onda, mai meno dello 0,5% (onda-alta.ts); se manca, 0,5% */
  mezza?: boolean;
  /** come il desk: stop e cima si vedono a minuto finito, e si esce all'apertura di quello dopo (onda-alta.ts) */
  comeIlDesk?: boolean;
}
const SI_NO = [false, true];
export const PROVE: Prova[] = FINESTRE.flatMap((finestra) => SI_NO.flatMap((riparte) => SI_NO.flatMap((mobile) => ALTEZZE.map((altezza) => ({ finestra, altezza, riparte, mobile })))));
const VERIFICA = "2019";

export interface Onde {
  alto: Float32Array;
  basso: Float32Array;
}
/** Per ogni minuto, massimo e minimo degli ultimi «w» minuti compreso questo; NaN se ne manca più di uno su cinque. */
export function onde(a: Azione, d: number, minuti: number, w: number): Onde {
  // le borse europee hanno più minuti di quella americana (onda-giorni.ts)
  const quanti = Math.max(M, minuti);
  const e: Onde = { alto: new Float32Array(quanti).fill(Number.NaN), basso: new Float32Array(quanti).fill(Number.NaN) };
  for (let m = w - 1; m < minuti; m++) {
    let [alto, basso, n] = [0, Number.POSITIVE_INFINITY, 0];
    for (let k = d * M + m - w + 1; k <= d * M + m; k++) {
      const [h, l] = [a.h[k]!, a.l[k]!];
      if (h !== h) continue;
      if (h > alto) alto = h;
      if (l < basso) basso = l;
      n++;
    }
    if (n >= 0.8 * w) [e.alto[m], e.basso[m]] = [alto, basso];
  }
  return e;
}
/** +1: è il momento di comprare; −1: di vendere allo scoperto; 0: niente. */
export function segno(a: Azione, d: number, m: number, { alto, basso }: Onde, p: Prova): 1 | -1 | 0 {
  const k = d * M + m;
  const [h, l, c, H, L] = [a.h[k]!, a.l[k]!, a.c[k]!, alto[m]!, basso[m]!];
  if (c !== c || H !== H || (H - L) / c < p.altezza) return 0;
  const dove = (c - L) / (H - L);
  if (!p.riparte) return l <= L && dove <= 0.25 ? 1 : h >= H && dove >= 0.75 ? -1 : 0;
  const prima = (a.f[k - 1]! - L) / (H - L);
  if (prima < 0.25 && dove >= 0.25 && dove < 0.5) return 1;
  return prima > 0.75 && dove <= 0.75 && dove > 0.5 ? -1 : 0;
}
export interface Giro {
  verso: 1 | -1;
  entra: number;
  esce: number;
  /** senza costi, in parti del capitale impiegato */
  lordo: number;
}
/** Un'operazione dal segnale del minuto m: si entra all'apertura del minuto dopo (o più tardi, con «ritardo»). null se lì non si può entrare. */
export function giro(a: Azione, d: number, minuti: number, o: Onde, m: number, v: 1 | -1, p: Prova, ritardo = 0): Giro | null {
  const base = d * M;
  const da = m + 1 + ritardo;
  const entrata = a.o[base + da]!;
  if (entrata !== entrata) return null;
  const cima = v > 0 ? o.alto[m]! : o.basso[m]!;
  // il minuto apre già oltre la cima: l'onda è passata
  if (v * (cima - entrata) <= 0) return null;
  const stop = entrata * (1 - v * (p.mezza ? Math.max(STOP, (o.alto[m]! - o.basso[m]!) / entrata / 2) : STOP));
  let [k, fuori, esci] = [da, Number.NaN, false];
  for (; k < minuti; k++) {
    const x = a.o[base + k]!;
    if (x !== x) continue;
    if (esci || k - da >= TEMPO) {
      fuori = x;
      break;
    }
    const [h, l] = [a.h[base + k]!, a.l[base + k]!];
    if (p.comeIlDesk) {
      esci = v > 0 ? l <= stop || h > cima : h >= stop || l < cima;
      continue;
    }
    if (v > 0 ? l <= stop : h >= stop) {
      fuori = v > 0 ? Math.min(x, stop) : Math.max(x, stop);
      break;
    }
    const adesso = p.mobile ? (v > 0 ? o.alto[k - 1]! : o.basso[k - 1]!) : cima;
    if (v > 0 ? h > adesso : l < adesso) {
      fuori = v > 0 ? Math.max(x, adesso) : Math.min(x, adesso);
      break;
    }
  }
  if (fuori !== fuori) [k, fuori] = [minuti - 1, a.f[base + minuti - 1]!];
  return { verso: v, entra: da, esce: k, lordo: v * (fuori / entrata - 1) };
}
/** Le operazioni di un'azione in un giorno, una alla volta; non si entra dopo il minuto «ultimo». */
export function giri(a: Azione, d: number, minuti: number, o: Onde, p: Prova, ultimo = 300): Giro[] {
  const out: Giro[] = [];
  for (let m = 30; m <= Math.min(ultimo, minuti - 31); m++) {
    const v = segno(a, d, m, o, p);
    const g = v ? giro(a, d, minuti, o, m, v, p) : null;
    if (!g) continue;
    out.push(g);
    m = g.esce - 1;
  }
  return out;
}

export function anno(cartella: string, titoli: string[], quale: number): Anno {
  const { cal, azioni, miei } = carica(cartella, titoli, quale);
  const e: Anno = { giorni: miei.map((d) => cal[d]!.giorno), conti: new Float64Array(miei.length * PROVE.length * 5) };
  miei.forEach((d, g) => {
    for (const a of azioni) {
      const oo = FINESTRE.map((w) => onde(a, d, cal[d]!.minuti, w));
      PROVE.forEach((p, n) => {
        const k = (g * PROVE.length + n) * 5;
        for (const x of giri(a, d, cal[d]!.minuti, oo[FINESTRE.indexOf(p.finestra)]!, p)) {
          const netto = x.lordo - COSTI[BASE]! - (x.verso < 0 ? SCOPERTO : 0);
          const vinta = netto > 0 ? 1 : 0;
          [1, netto, x.lordo, vinta, vinta * netto].forEach((y, i) => (e.conti[k + i]! += y));
        }
      });
    }
  });
  return e;
}
export const nome = (p: Prova) => `onda ${num(p.altezza * 100)}%, ${p.riparte ? "quando riparte" : "sul minimo"}, ${p.mobile ? "cima mobile" : "in cima"}`;
export function studio(anni: Anno[]): { testo: string; buone: number[] } {
  const [prima, dopo] = [(g: string) => g < VERIFICA, (g: string) => g >= VERIFICA];
  const testa = `   ${"".padEnd(42)}${"entrate".padStart(12)}${"vinte".padStart(8)}${"vincendo".padStart(11)}${"perdendo".padStart(11)}${"in media".padStart(10)}${"forza".padStart(8)}${"senza costi".padStart(13)}`;
  const m = (n: number, si = prima) => misura(anni, n, si, PROVE.length);
  const riga = (n: number, si = prima) => {
    const x = m(n, si);
    return `   ${nome(PROVE[n]!).padEnd(42)}${x.q.toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions).padStart(12)}${`${Math.round(x.vinte * 100)}%`.padStart(8)}${perc(x.bene, 2).padStart(11)}${perc(x.male, 2).padStart(11)}${perc(x.media).padStart(10)}${num(x.forza).padStart(8)}${perc(x.senza).padStart(13)}`;
  };
  const buone = PROVE.flatMap((_, n) => (m(n).media > 0 && m(n).forza >= 2 ? [n] : []));
  const out: string[] = [];
  FINESTRE.forEach((w, i) => out.push(`${i + 1}) MINIMO E MASSIMO DEGLI ULTIMI ${w} MINUTI — 2004–2018, costo 0,05% andata e ritorno`, testa, ...PROVE.flatMap((p, n) => (p.finestra === w ? [riga(n)] : [])), ""));
  for (const w of FINESTRE) {
    const mie = PROVE.flatMap((p, n) => (p.finestra === w && m(n).q ? [{ p, x: m(n) }] : []));
    if (!mie.length) {
      out.push(`La migliore, sui ${w} minuti: nessuna operazione.`);
      continue;
    }
    const { p, x } = mie.reduce((a, b) => (b.x.media > a.x.media ? b : a));
    out.push(`La migliore, sui ${w} minuti: ${nome(p)}. Rende ${perc(x.senza)} a operazione prima dei costi e ${perc(x.media)} dopo: su 1.000 € impiegati, ${num(x.media * 1000, 2).replace("-", "−")} € ogni volta.`);
  }
  if (buone.length) out.push("", "3) LA VERIFICA — 2019–2023, mai guardata per questa idea: regge chi è ancora sopra zero con forza almeno 2", testa, ...buone.flatMap((n) => [`   (${PROVE[n]!.finestra} minuti)`, riga(n, dopo)]));
  else out.push(`Nessuna delle ${PROVE.length}, tolti i costi, è sopra zero con forza almeno 2: il 2019–2023 non si apre.`);
  return { testo: out.join("\n"), buone };
}

if (import.meta.main) await avvia(async () => `\nLA SINUSOIDE — SIMULAZIONE sul passato, nessun desk toccato\n\n${studio(await perAnni<Anno>(import.meta.url)).testo}`);
rispondi(import.meta.path, (l, a) => anno(l.cartella, l.titoli, a));
