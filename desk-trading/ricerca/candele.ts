// Che cosa dicono le candele da 5 minuti, e una strategia che le legge: entrata, uscita quando si assottigliano, stop, e cambio verso l'azione più forte.
//
//   bun ricerca/candele.ts        da 5 a 15 minuti
//
// Chiesto dall'utente il 02/01/2027: «di solito le candele tendono ad assottigliarsi quando cambiano il verso», «rimanere dentro in maniera profittevole», e lo stop
// «potrebbe essere anche il fatto che abbiamo un'azione che ha dei segnali positivi rispetto a quelle impegnate, che sarebbero da abbandonare». «Tieni da parte il 2025».
//
// 1) LA MAPPA. Dodici figure, riconosciute a candela finita. Le misure sono in «passi»: un passo è quanto è alta di solito una candela di quell'azione (media delle 78
//    candele prima). Si entra un minuto dopo la fine della candela, perché il desk non è istantaneo, e si guarda dopo 5, 15, 30 e 60 minuti. Due gruppi: tutte le
//    azioni, e solo quelle mosse (un passo di almeno 0,5% del prezzo). Il verso è quello che dice la figura; se il numero è negativo, vale il contrario.
//    Un segnale è VERO se nel 2004–2018 ha forza almeno 4 (le prove sono 96, e il caso fa 3), lo stesso segno nelle due metà, e almeno 0,05% prima dei costi.
// 2) LA STRATEGIA, solo coi segnali veri (i cinque più forti), 10.000 $, 3 posti, tutto chiuso la sera, costi 0,10% andata e ritorno più 0,02% per lo short. Tre modi:
//    a tempo; fuori quando le candele si assottigliano, ma solo in guadagno, con uno stop all'1%; lo stesso più il CAMBIO: posti pieni, un'azione tenuta da almeno 15 minuti
//    che non guadagna, e un'altra col segnale almeno altrettanto forte: si lascia la prima e si prende la seconda.
// 3) L'ESAME. Si sceglie il modo sul 2004–2018: sopra zero con forza almeno 2. Deve restare sopra zero, con forza almeno 2, anche nel 2019–2024. Solo allora si apre il 2025,
//    una volta sola. Il 2026 non si legge mai.
//
// «Assottigliarsi»: le ultime due candele sono entrambe alte meno della metà della più alta fatta nel nostro verso da quando si è dentro; oppure una candela contraria più
// grande di quella prima. L'elenco è quello delle azioni di oggi: chi è fallito non c'è. Nessun desk toccato.
import { forza, media, num, perc } from "./estremi.ts";
import { SCOPERTO } from "./onda.ts";
import { avvia, type Azione, carica, M, perAnni, rispondi } from "./venti.ts";

const PASSO = 5;
/** Le candele di una seduta intera. */
export const N = M / PASSO;
export const FIGURE = [
  ["si assottiglia", "tre candele uguali sempre più piccole dopo una corsa: gira"],
  ["cresce", "tre candele uguali sempre più grandi: continua"],
  ["tre decise", "tre candele uguali, piene, quasi senza ombre: continua"],
  ["ombra lunga", "dopo una corsa, un'ombra lunga contro: gira"],
  ["ingloba", "dopo una corsa, una candela contraria che copre quella prima: gira"],
  ["doji", "dopo una corsa, una candela senza corpo: gira"],
  ["stella", "grande, piccola, grande al contrario: gira"],
  ["enorme", "una candela di tre passi: continua"],
  ["enorme e pausa", "una candela enorme, poi una piccola: continua"],
  ["molla", "candele strette, poi una grande: continua"],
  ["trend", "cinque candele su sei dalla stessa parte: continua"],
  ["trend che si spegne", "un trend, poi una candela piccola: gira"],
] as const;
export const ORIZZONTI = [1, 3, 6, 12];
export const RITARDI = [0, 1, 2];
const RITARDO = 1;
const [MOSSA, CORSA] = [0.005, 2];
export const GRUPPI = ["tutte", "mosse"] as const;
const COSTO = 0.001;
const [CAPITALE, POSTI, STOP] = [10_000, 3, 0.01];
const [META, CONTROLLO, CHIUSO] = ["2011", "2019", "2025"];

export interface Candele {
  o: Float32Array;
  h: Float32Array;
  l: Float32Array;
  c: Float32Array;
  /** quanto è alta di solito una candela, con quelle prima di questa */
  s: Float32Array;
}
/** Le candele da 5 minuti di un'azione, [giorno × 78 + candela]; NaN dove non si è scambiato. */
export function candele(a: Azione, giorni: number): Candele {
  const v = () => new Float32Array(giorni * N).fill(Number.NaN);
  const x: Candele = { o: v(), h: v(), l: v(), c: v(), s: v() };
  const alte: number[] = [];
  let somma = 0;
  for (let k = 0; k < giorni * N; k++) {
    for (let m = k * PASSO; m < (k + 1) * PASSO; m++) {
      if (a.c[m] !== a.c[m]) continue;
      if (x.o[k] !== x.o[k]) [x.o[k], x.h[k], x.l[k]] = [a.o[m]!, a.h[m]!, a.l[m]!];
      else [x.h[k], x.l[k]] = [Math.max(x.h[k]!, a.h[m]!), Math.min(x.l[k]!, a.l[m]!)];
      x.c[k] = a.c[m]!;
    }
    if (alte.length >= 40) x.s[k] = somma / alte.length;
    if (x.c[k] === x.c[k]) {
      const r = x.h[k]! - x.l[k]!;
      alte.push(r);
      somma += r;
      if (alte.length > N) somma -= alte.shift()!;
    }
  }
  return x;
}
/**
 * Le figure che finiscono con la candela «k» (almeno la sesta della giornata): per ognuna il verso in cui dice di andare, 0 se non c'è. «inizio» è la prima candela
 * della giornata. Guarda solo le candele fino a k.
 */
export function figure({ o, h, l, c, s }: Candele, inizio: number, k: number, out: Int8Array): boolean {
  out.fill(0);
  const S = s[k]!;
  if (k - inizio < 5 || !(S > 0)) return false;
  for (let j = k - 5; j <= k; j++) if (o[j] !== o[j]) return false;
  const b = (j: number) => c[j]! - o[j]!;
  const B = (j: number) => Math.abs(b(j));
  const R = (j: number) => h[j]! - l[j]!;
  const [b0, b1, b2, b3] = [b(k), b(k - 1), b(k - 2), b(k - 3)];
  const [B0, B1, B2] = [Math.abs(b0), Math.abs(b1), Math.abs(b2)];
  const verso = Math.sign(b0);
  const tre = verso !== 0 && Math.sign(b1) === verso && Math.sign(b2) === verso && Math.abs(c[k]! - o[k - 2]!) >= CORSA * S;
  if (tre && B0 < B1 && B1 < B2 && B0 <= 0.5 * B2) out[0] = -verso;
  if (tre && B0 > B1 && B1 > B2) out[1] = verso;
  if (tre && B0 >= 0.6 * R(k) && B1 >= 0.6 * R(k - 1) && B2 >= 0.6 * R(k - 2)) out[2] = verso;
  // la corsa prima di questa candela
  const corsa = c[k - 1]! - o[k - 5]!;
  if (Math.abs(corsa) >= CORSA * S) {
    const giu = corsa < 0;
    const ombra = giu ? Math.min(o[k]!, c[k]!) - l[k]! : h[k]! - Math.max(o[k]!, c[k]!);
    if (ombra >= 2 * B0 && ombra >= 0.6 * R(k) && R(k) >= 0.7 * S) out[3] = giu ? 1 : -1;
    if (verso === -Math.sign(corsa) && Math.sign(b1) === Math.sign(corsa) && B0 >= 0.7 * S && Math.max(o[k]!, c[k]!) >= Math.max(o[k - 1]!, c[k - 1]!) && Math.min(o[k]!, c[k]!) <= Math.min(o[k - 1]!, c[k - 1]!)) out[4] = verso;
  }
  const v1 = Math.sign(b1);
  if (v1 && Math.sign(b2) === v1 && Math.sign(b3) === v1 && Math.abs(c[k - 1]! - o[k - 3]!) >= CORSA * S && B0 <= 0.1 * R(k)) out[5] = -v1;
  const v2 = Math.sign(b2);
  if (v2 && verso === -v2 && B2 >= S && B1 <= 0.3 * B2 && B0 >= 0.5 * B2 && (c[k]! - (o[k - 2]! + c[k - 2]!) / 2) * verso > 0) out[6] = verso;
  if (B0 >= 3 * S) out[7] = verso;
  if (B1 >= 3 * S && B0 <= B1 / 3) out[8] = v1;
  if ((R(k - 1) + R(k - 2) + R(k - 3)) / 3 <= 0.5 * S && B0 >= 1.5 * S) out[9] = verso;
  // il trend: cinque su sei dalla stessa parte, e almeno tre passi
  const trend = (fine: number): number => {
    if (fine - 5 < inizio) return 0;
    let [su, giu] = [0, 0];
    for (let j = fine - 5; j <= fine; j++) {
      if (o[j] !== o[j]) return 0;
      if (b(j) > 0) su++;
      else if (b(j) < 0) giu++;
    }
    const d = c[fine]! - o[fine - 5]!;
    return Math.abs(d) < 3 * S ? 0 : su >= 5 && d > 0 ? 1 : giu >= 5 && d < 0 ? -1 : 0;
  };
  out[10] = trend(k);
  const prima = trend(k - 1);
  if (prima) {
    let m = 0;
    for (let j = k - 6; j < k; j++) m += B(j) / 6;
    if (B0 <= 0.5 * m) out[11] = -prima;
  }
  return true;
}
/** Il prezzo a cui si compra o si vende al minuto «m»: il primo scambio, entro tre minuti. */
const aprendo = (a: Azione, base: number, m: number, minuti: number): number => {
  for (let j = m; j < Math.min(m + 3, minuti); j++) if (a.o[base + j] === a.o[base + j]) return a.o[base + j]!;
  return Number.NaN;
};

// ───────────────────────────── 1) la mappa, anno per anno

export const CELLE = FIGURE.length * GRUPPI.length * ORIZZONTI.length * RITARDI.length;
export const cella = (figura: number, gruppo: number, orizzonte: number, ritardo: number) => ((figura * GRUPPI.length + gruppo) * ORIZZONTI.length + orizzonte) * RITARDI.length + ritardo;
export interface AnnoMappa {
  giorni: string[];
  /** per giorno e cella: quanti casi, e la somma delle rese nel verso della figura */
  casi: Float32Array;
  rese: Float32Array;
}
export function mappa(azioni: Azione[], cal: { giorno: string; minuti: number }[], miei: number[]): AnnoMappa {
  const out: AnnoMappa = { giorni: miei.map((d) => cal[d]!.giorno), casi: new Float32Array(miei.length * CELLE), rese: new Float32Array(miei.length * CELLE) };
  const f = new Int8Array(FIGURE.length);
  for (const a of azioni) {
    const x = candele(a, cal.length);
    miei.forEach((d, g) => {
      const { minuti } = cal[d]!;
      const [base, inizio] = [d * M, d * N];
      // l'ultima candela guardata lascia un'ora piena davanti
      for (let k = inizio + 5; k < inizio + (minuti - 65) / PASSO; k++) {
        if (!figure(x, inizio, k, f)) continue;
        const fine = (k - inizio + 1) * PASSO;
        let prezzi: number[] | null = null;
        for (let i = 0; i < f.length; i++) {
          const verso = f[i]!;
          if (!verso) continue;
          prezzi ??= RITARDI.flatMap((r) => [0, ...ORIZZONTI].map((q) => aprendo(a, base, Math.min(fine + r + q * PASSO, minuti - 3), minuti)));
          const mossa = x.s[k]! / x.c[k]! >= MOSSA;
          for (let r = 0; r < RITARDI.length; r++) {
            const p = prezzi[r * (ORIZZONTI.length + 1)]!;
            if (p !== p) continue;
            for (let q = 0; q < ORIZZONTI.length; q++) {
              const z = prezzi[r * (ORIZZONTI.length + 1) + q + 1]!;
              if (z !== z) continue;
              const resa = verso * (z / p - 1);
              for (let u = 0; u < (mossa ? 2 : 1); u++) {
                const n = g * CELLE + cella(i, u, q, r);
                out.casi[n]!++;
                out.rese[n]! += resa;
              }
            }
          }
        }
      }
    });
  }
  return out;
}
export interface Segnale {
  figura: number;
  gruppo: number;
  orizzonte: number;
  /** 1: come dice la figura; −1: al contrario */
  verso: 1 | -1;
  /** quanto ha reso in media nel 2004–2018, prima dei costi */
  vale: number;
}
/** Una cella in un periodo: casi, resa media, forza (giorno per giorno, perché le azioni nello stesso momento si muovono insieme). */
export function misura(anni: AnnoMappa[], n: number, dal = "", al = "9999") {
  let [casi, resa] = [0, 0];
  const giorni: number[] = [];
  for (const a of anni)
    a.giorni.forEach((g, i) => {
      if (g < dal || g >= al) return;
      const q = a.casi[i * CELLE + n]!;
      if (!q) return;
      casi += q;
      resa += a.rese[i * CELLE + n]!;
      giorni.push(a.rese[i * CELLE + n]!);
    });
  return { casi, resa: casi ? resa / casi : 0, forza: forza(giorni) };
}
/** I segnali veri, scelti solo sul 2004–2018: al massimo cinque, uno per figura. */
export function scegli(anni: AnnoMappa[]): Segnale[] {
  const veri: (Segnale & { forza: number })[] = [];
  FIGURE.forEach((_, figura) => {
    let migliore: (Segnale & { forza: number }) | null = null;
    GRUPPI.forEach((_, gruppo) =>
      ORIZZONTI.forEach((_, orizzonte) => {
        const n = cella(figura, gruppo, orizzonte, RITARDO);
        const [x, a, b] = [misura(anni, n, "", CONTROLLO), misura(anni, n, "", META), misura(anni, n, META, CONTROLLO)];
        if (Math.abs(x.forza) < 4 || Math.abs(x.resa) < 0.0005 || a.resa * x.resa <= 0 || b.resa * x.resa <= 0 || x.casi < 300) return;
        const s = { figura, gruppo, orizzonte, verso: (x.resa > 0 ? 1 : -1) as 1 | -1, vale: Math.abs(x.resa), forza: Math.abs(x.forza) };
        if (!migliore || s.vale > migliore.vale) migliore = s;
      }),
    );
    if (migliore) veri.push(migliore);
  });
  return veri.sort((a, b) => b.vale - a.vale).slice(0, 5).map(({ forza: _, ...s }) => s);
}

// ───────────────────────────── 2) la strategia, giorno per giorno

export const MODI = ["a tempo", "fuori quando si assottigliano, stop 1%", "lo stesso, più il cambio"] as const;
interface Posto {
  t: number;
  verso: 1 | -1;
  p: number;
  dal: number;
  vale: number;
  scade: number;
  /** la candela più alta fatta nel nostro verso da quando si è dentro */
  alta: number;
  /** il minuto in cui si esce, quando è deciso */
  esce: number;
  perche: Motivo;
}
export type Motivo = "tempo" | "assottiglia" | "stop" | "cambio" | "sera";
export interface Giro {
  t: number;
  verso: 1 | -1;
  entra: number;
  esce: number;
  lordo: number;
  perche: Motivo;
}
export function giornata(azioni: Azione[], xx: Candele[], d: number, minuti: number, segnali: Segnale[], modo: number): Giro[] {
  const [base, inizio] = [d * M, d * N];
  const out: Giro[] = [];
  let posti: Posto[] = [];
  const f = new Int8Array(FIGURE.length);
  const chiudi = (q: Posto, m: number) => {
    const z = aprendo(azioni[q.t]!, base, m, minuti);
    out.push({ t: q.t, verso: q.verso, entra: q.dal, esce: m, lordo: q.verso * ((z === z ? z : azioni[q.t]!.f[base + Math.min(m, minuti - 1)]!) / q.p - 1), perche: q.perche });
  };
  for (let m = 6 * PASSO; m < minuti - 1; m++) {
    // prima si esce, poi si entra
    for (const q of posti) if (q.esce === m) chiudi(q, m);
    posti = posti.filter((q) => q.esce !== m);
    // lo stop si vede a minuto finito, e si esce a quello dopo
    if (modo > 0)
      for (const q of posti) {
        const a = azioni[q.t]!;
        if (q.esce > m + 1 && q.dal <= m && q.verso * ((q.verso > 0 ? a.l : a.h)[base + m]! / q.p - 1) <= -STOP) [q.esce, q.perche] = [m + 1, "stop"];
      }
    if (m % PASSO) continue;
    // qui è appena finita una candela: si decide adesso, si agisce un minuto dopo
    const k = inizio + m / PASSO - 1;
    const agisce = m + RITARDO;
    for (const q of posti) {
      if (q.dal >= m || q.esce <= agisce) continue;
      const x = xx[q.t]!;
      const [b0, b1] = [x.c[k]! - x.o[k]!, x.c[k - 1]! - x.o[k - 1]!];
      if (b0 !== b0 || b1 !== b1) continue;
      const guadagno = q.verso * (x.c[k]! / q.p - 1);
      if (b0 * q.verso > q.alta) q.alta = b0 * q.verso;
      if (modo === 0) continue;
      const sottile = m - q.dal >= 2 * PASSO && Math.abs(b0) < q.alta / 2 && Math.abs(b1) < q.alta / 2;
      const contraria = b0 * q.verso < 0 && Math.abs(b0) > Math.abs(b1);
      if ((sottile || contraria) && guadagno > COSTO) [q.esce, q.perche] = [agisce, "assottiglia"];
    }
    if (m > minuti - 65) continue;
    const nuovi: { t: number; verso: 1 | -1; vale: number; tempo: number }[] = [];
    for (let t = 0; t < azioni.length; t++) {
      if (posti.some((q) => q.t === t)) continue;
      const x = xx[t]!;
      if (!figure(x, inizio, k, f)) continue;
      const mossa = x.s[k]! / x.c[k]! >= MOSSA;
      let migliore: Segnale | null = null;
      for (const s of segnali) if (f[s.figura] && (!s.gruppo || mossa) && (!migliore || s.vale > migliore.vale)) migliore = s;
      if (migliore) nuovi.push({ t, verso: (f[migliore.figura]! * migliore.verso) as 1 | -1, vale: migliore.vale, tempo: ORIZZONTI[migliore.orizzonte]! * PASSO });
    }
    // a parità di segnale, prima l'azione che si muove di più
    nuovi.sort((a, b) => b.vale - a.vale || xx[b.t]!.s[k]! / xx[b.t]!.c[k]! - xx[a.t]!.s[k]! / xx[a.t]!.c[k]! || a.t - b.t);
    for (const n of nuovi) {
      const resta = posti.filter((q) => q.esce > agisce);
      if (resta.length >= POSTI) {
        if (modo < 2) break;
        const debole = resta
          .map((q) => ({ q, ora: q.verso * (azioni[q.t]!.f[base + m - 1]! / q.p - 1) }))
          .filter(({ q, ora }) => m - q.dal >= 15 && ora <= 0 && n.vale >= q.vale)
          .sort((a, b) => a.ora - b.ora)[0];
        if (!debole) break;
        [debole.q.esce, debole.q.perche] = [agisce, "cambio"];
      }
      const p = aprendo(azioni[n.t]!, base, agisce, minuti);
      if (p === p) posti.push({ t: n.t, verso: n.verso, p, dal: agisce, vale: n.vale, scade: 0, alta: 0, esce: modo === 0 ? agisce + n.tempo : minuti - 1, perche: modo === 0 ? "tempo" : "sera" });
    }
  }
  for (const q of posti) chiudi(q, minuti - 1);
  return out;
}
const MOTIVI: Motivo[] = ["tempo", "assottiglia", "stop", "cambio", "sera"];
const V = 5 + MOTIVI.length * 2;
export interface AnnoGiri {
  giorni: string[];
  /** per giorno e modo: operazioni, somma delle rese, costi, vinte, short; poi per motivo quante e quanto */
  conti: Float32Array;
}
export function giriAnno(azioni: Azione[], cal: { giorno: string; minuti: number }[], miei: number[], segnali: Segnale[]): AnnoGiri {
  const xx = azioni.map((a) => candele(a, cal.length));
  const out: AnnoGiri = { giorni: miei.map((d) => cal[d]!.giorno), conti: new Float32Array(miei.length * MODI.length * V) };
  miei.forEach((d, g) =>
    MODI.forEach((_, modo) => {
      const n = (g * MODI.length + modo) * V;
      for (const q of giornata(azioni, xx, d, cal[d]!.minuti, segnali, modo)) {
        const costo = COSTO + (q.verso < 0 ? SCOPERTO : 0);
        [1, q.lordo, costo, q.lordo > costo ? 1 : 0, q.verso < 0 ? 1 : 0].forEach((v, j) => (out.conti[n + j]! += v));
        const u = n + 5 + MOTIVI.indexOf(q.perche) * 2;
        out.conti[u]!++;
        out.conti[u + 1]! += q.lordo - costo;
      }
    }),
  );
  return out;
}
export function conto(anni: AnnoGiri[], modo: number, dal = "", al = "9999") {
  const x = new Array<number>(V).fill(0);
  const soldi: number[] = [];
  for (const a of anni)
    a.giorni.forEach((g, i) => {
      if (g < dal || g >= al) return;
      const n = (i * MODI.length + modo) * V;
      for (let j = 0; j < V; j++) x[j]! += a.conti[n + j]!;
      soldi.push((CAPITALE / POSTI) * (a.conti[n + 1]! - a.conti[n + 2]!));
    });
  const q = x[0]!;
  return { giorni: soldi.length, q, alGiorno: soldi.length ? q / soldi.length : 0, vinte: q ? x[3]! / q : 0, short: q ? x[4]! / q : 0, lordo: q ? x[1]! / q : 0, netto: q ? (x[1]! - x[2]!) / q : 0, medio: media(soldi), forza: q ? forza(soldi) : 0, peggiore: soldi.reduce((s, y) => Math.min(s, y), 0), motivi: MOTIVI.map((nome, j) => ({ nome, q: x[5 + j * 2]!, resa: x[5 + j * 2] ? x[6 + j * 2]! / x[5 + j * 2]! : 0 })) };
}

// ───────────────────────────── 3) che cosa si scrive

const meno = (x: string) => x.replace("-", "−");
export function testoMappa(anni: AnnoMappa[]): string {
  const casi = (x: number) => x.toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions);
  const out: string[] = [];
  GRUPPI.forEach((gruppo, u) => {
    out.push(`${u ? "   SOLO LE AZIONI MOSSE" : "   TUTTE LE AZIONI"} — quanto rende in media nel verso della figura, prima dei costi, 2004–2018`, `   ${"".padEnd(22)}${"casi".padStart(11)}${["5 min", "15 min", "30 min", "60 min"].map((t) => t.padStart(10)).join("")}${"forza".padStart(8)}${"2004–2010".padStart(11)}${"2011–2018".padStart(11)}${"2019–2024".padStart(11)}${"2 min tardi".padStart(13)}`);
    FIGURE.forEach(([nome], i) => {
      const xx = ORIZZONTI.map((_, q) => misura(anni, cella(i, u, q, RITARDO), "", CONTROLLO));
      const q = xx.reduce((s, x, j) => (Math.abs(x.resa) > Math.abs(xx[s]!.resa) ? j : s), 0);
      const per = (dal: string, al: string, r = RITARDO) => perc(misura(anni, cella(i, u, q, r), dal, al).resa);
      out.push(`   ${nome.padEnd(22)}${casi(xx[0]!.casi).padStart(11)}${xx.map((x) => perc(x.resa).padStart(10)).join("")}${meno(num(xx[q]!.forza)).padStart(8)}${per("", META).padStart(11)}${per(META, CONTROLLO).padStart(11)}${per(CONTROLLO, "9999").padStart(11)}${per("", CONTROLLO, 2).padStart(13)}`);
    });
    out.push("");
  });
  out.push("   Forza, metà e ritardo sono quelli del tempo che rende di più. Negativo: conviene andare al contrario.");
  return out.join("\n");
}
export const nomeSegnale = (s: Segnale) => `${FIGURE[s.figura]![0]}${s.verso < 0 ? ", AL CONTRARIO" : ""}, ${s.gruppo ? "solo azioni mosse" : "tutte le azioni"}, ${ORIZZONTI[s.orizzonte]! * PASSO} minuti (${perc(s.vale)} prima dei costi)`;
export function testoConto(anni: AnnoGiri[]): { testo: string; scelto: number | null; passa: boolean } {
  const soldi = (x: number, cifre = 2) => `${x < 0 ? "−" : "+"}${num(Math.abs(x), cifre)}`;
  const out: string[] = [];
  const riga = (nome: string, x: ReturnType<typeof conto>) => `   ${nome.padEnd(42)}${num(x.alGiorno).padStart(9)}${`${Math.round(x.vinte * 100)}%`.padStart(7)}${perc(x.lordo).padStart(12)}${perc(x.netto).padStart(10)}${soldi(x.medio).padStart(11)}${meno(num(x.forza)).padStart(8)}${soldi(x.peggiore, 0).padStart(10)}`;
  const testa = `   ${"".padEnd(42)}${"op./giorno".padStart(9)}${"vinte".padStart(6)}${"senza costi".padStart(12)}${"dopo".padStart(10)}${"$ al giorno".padStart(11)}${"forza".padStart(8)}${"peggiore".padStart(10)}`;
  const prima = MODI.map((_, i) => conto(anni, i, "", CONTROLLO));
  const dopo = MODI.map((_, i) => conto(anni, i, CONTROLLO, CHIUSO));
  out.push("   2004–2018, dove si sceglie", testa, ...MODI.map((n, i) => riga(n, prima[i]!)), "", "   2019–2024, il controllo", testa, ...MODI.map((n, i) => riga(n, dopo[i]!)), "", "   Come si esce col cambio, 2004–2024:");
  for (const m of conto(anni, 2, "", CHIUSO).motivi) if (m.q) out.push(`      ${{ tempo: "a tempo", assottiglia: "si assottigliano, in guadagno", stop: "stop 1%", cambio: "cambio con una più forte", sera: "chiusura della sera" }[m.nome].padEnd(32)}${num(m.q, 0).padStart(9)} volte, in media ${perc(m.resa)} dopo i costi`);
  const buoni = prima.flatMap((x, i) => (x.medio > 0 && x.forza >= 2 ? [i] : [])).sort((a, b) => prima[b]!.forza - prima[a]!.forza);
  const scelto = buoni[0] ?? null;
  const passa = scelto !== null && dopo[scelto]!.medio > 0 && dopo[scelto]!.forza >= 2;
  out.push("", scelto === null ? "   Nessuno dei tre modi è sopra zero dopo i costi con forza almeno 2 nel 2004–2018: il 2025 resta chiuso." : passa ? `   «${MODI[scelto]}» è sopra zero in tutti e due i periodi: si apre il 2025.` : `   «${MODI[scelto]}» va bene nel 2004–2018 ma non tiene nel 2019–2024: il 2025 resta chiuso.`);
  return { testo: out.join("\n"), scelto, passa };
}

if (import.meta.main)
  await avvia(async () => {
    console.log("LE CANDELE DA 5 MINUTI — SIMULAZIONE sul passato, nessun desk toccato. Il 2025 resta chiuso finché qualcosa non regge.\n");
    const m = await perAnni<AnnoMappa>(import.meta.url, "mappa", [2004, 2024]);
    console.log(`\n1) LA MAPPA: CHE COSA SUCCEDE DOPO OGNI FIGURA\n\n${testoMappa(m)}\n`);
    const segnali = scegli(m);
    if (!segnali.length) return "VERDETTO: nessuna figura ha un effetto vero (forza 4, stesso segno nelle due metà, almeno 0,05%). Le candele da sole non dicono abbastanza: la strategia non si prova.";
    console.log(`2) LA STRATEGIA, COI SEGNALI VERI\n${segnali.map((s) => `   · ${nomeSegnale(s)}`).join("\n")}\n`);
    const g = await perAnni<AnnoGiri>(import.meta.url, JSON.stringify(segnali), [2004, 2024]);
    const t = testoConto(g);
    console.log(`\n${t.testo}\n`);
    if (!t.passa) return `VERDETTO: ${t.scelto === null ? "le figure hanno un effetto, ma dopo i costi la strategia non guadagna" : "la strategia non tiene negli anni di controllo"}. Non si accende.`;
    const x = conto(await perAnni<AnnoGiri>(import.meta.url, JSON.stringify(segnali), [2025, 2025]), t.scelto!);
    const regge = x.medio > 0;
    return `\n3) IL 2025, APERTO UNA VOLTA SOLA\n   ${x.giorni} giornate, ${num(x.alGiorno)} operazioni al giorno, ${Math.round(x.vinte * 100)}% vinte, ${perc(x.netto)} a operazione dopo i costi, ${num(x.medio, 2).replace("-", "−")} $ al giorno, forza ${meno(num(x.forza))}\n\nVERDETTO: ${regge ? "REGGE anche nel 2025. Si può mettere in prova coi soldi finti." : "nel 2025 NON regge: non si accende."}`;
  });
rispondi(import.meta.path, (l, quale) => {
  const { cal, azioni, miei } = carica(l.cartella, l.titoli, quale);
  return l.modo === "mappa" ? mappa(azioni, cal, miei) : giriAnno(azioni, cal, miei, JSON.parse(l.modo) as Segnale[]);
});
