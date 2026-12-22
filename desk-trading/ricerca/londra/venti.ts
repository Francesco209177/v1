// Londra · regole lente: tenere i titoli circa 20 sedute. Solo ricerca: non tocca nessun desk e non accende niente.
//
//   bun ricerca/londra/venti.ts              (la prima volta legge i minuti del PC: qualche minuto; poi pochi secondi)
//   bun ricerca/londra/venti.ts --rileggi    (rilegge i minuti da capo)
//
// Tutto è deciso qui, prima di guardare i numeri, e non si ritocca dopo averli visti:
//   - quattro regole note, una versione sola ciascuna (niente parametri da cercare):
//       forza       i titoli saliti di più negli ultimi 6 mesi (120 sedute), senza contare l'ultimo mese (20);
//       rimbalzo    i titoli scesi di più nell'ultimo mese;
//       calma       i titoli che si muovono di meno (volatilità delle ultime 60 sedute);
//       massimi     i titoli più vicini al loro massimo delle ultime 120 sedute;
//   - tre modi: solo long; long col freno (si compra solo se l'indice è sopra la sua media di 100 sedute, se no si sta
//     fermi); long e short (metà capitale sui 10 migliori, metà contro i 10 peggiori). Mai leva;
//   - due indici: FTSE 100 e FTSE 250 della seduta. In tutto 24 prove, e si contano tutte;
//   - 10 titoli in parti uguali; il capitale è diviso in 4 quote che si rinnovano ogni 20 sedute, sfasate di 5: così il
//     risultato non dipende dal giorno in cui si comincia. Chi resta tra i scelti non si vende e ricompra;
//   - si decide con le chiusure (16:15) fino al giorno prima e si scambia alle 16:15 del giorno dopo;
//   - costi del desk su ogni scambio: 0,10% per lato più 0,50% di bollo su ogni acquisto; 1% l'anno di prestito sugli short;
//   - confronto: comprare tutto l'indice in parti uguali, con le stesse quote e gli stessi costi (per long e short: zero);
//   - si guarda solo il 2021–2023. Il 2024, il 2025 e il 2026 restano chiusi: servono a verificare UNA regola, una volta.
//
// Chi prova 24 regole ne trova sempre una che sembra buona: la colonna «Fortuna» ne tiene conto, e dice quante volte su
// 100 un risultato così verrebbe per caso alla migliore delle 24 (ricampionamento a blocchi di circa 20 sedute).
// A schermo solo etichette, conteggi e percentuali; i prezzi alle ore fisse restano in ~/.desk-ricerca-londra/.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { leggiSimboli } from "./audit.ts";
import { corta, type Indice, INDICI, NOME_INDICE, sedute } from "./calendario.ts";
import { leggiComposizione, membriIl, seduteVerificate } from "./composizione.ts";
import { COLONNE, ENTRATE, leggiPrezzi, PERIODO, type Prezzi } from "./muro.ts";
import { cartellaRicerca } from "./scarico.ts";

/** i minuti di EODHD per Londra partono da giugno 2020 */
export const DA = "2020-06-01";
export const TITOLI = 10;
export const TENUTA = 20;
export const QUOTE = 4;
const STORIA = 120;
const SALTO = 20;
const VOL = 60;
const MEDIA_FRENO = 100;
const MINIMI: Record<Indice, number> = { FTSE100: 50, FTSE250: 100 };
const SEDUTE_ANNO = 252;
export interface Costi {
  acquisto: number;
  vendita: number;
  /** all'anno, sul valore degli short */
  prestito: number;
}
export const COSTI: Costi = { acquisto: 0.006, vendita: 0.001, prestito: 0.01 };
export const SENZA_COSTI: Costi = { acquisto: 0, vendita: 0, prestito: 0 };

export type Segnale = "forza" | "rimbalzo" | "calma" | "massimi";
export type Modo = "long" | "long col freno" | "long e short";
export const SEGNALI: Segnale[] = ["forza", "rimbalzo", "calma", "massimi"];
export const MODI: Modo[] = ["long", "long col freno", "long e short"];

// ───────────────────────────── i prezzi: chiusure delle 16:15, coi frazionamenti sistemati

/** I rapporti di frazionamenti e raggruppamenti che si vedono davvero; 100 è anche il passaggio tra penny e sterline. */
const RAPPORTI = [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30, 40, 50, 100, 1000];

/**
 * Di quante volte è cambiata l'unità del prezzo tra una chiusura e il primo prezzo dopo: n o 1/n se il rapporto è quasi
 * esatto (entro il 3%), se no 1, cioè movimento vero.
 */
export function fattore(rapporto: number): number {
  if (!(rapporto > 0)) return 1;
  const grande = Math.max(rapporto, 1 / rapporto);
  const n = RAPPORTI.find((x) => Math.abs(grande / x - 1) <= 0.03);
  return n === undefined ? 1 : rapporto >= 1 ? n : 1 / n;
}

/** Le chiusure confrontabili tra loro (NaN dove mancano) e quante volte si è sistemata l'unità. */
export function chiusure(a: Float64Array, giorni: number): { c: Float64Array; sistemati: number; dubbi: number } {
  const c = new Float64Array(giorni).fill(Number.NaN);
  let unita = 1;
  let ultimo = Number.NaN;
  let sistemati = 0;
  let dubbi = 0; // un prezzo dimezzato, a un terzo, doppio o triplo può anche essere un movimento vero
  for (let i = 0; i < giorni; i++) {
    const apre = a[i * COLONNE]!;
    const chiude = a[i * COLONNE + ENTRATE.length]!;
    const primo = apre > 0 ? apre : chiude;
    if (!(primo > 0)) continue;
    const f = ultimo > 0 ? fattore(primo / ultimo) : 1;
    if (f !== 1) {
      unita *= f;
      sistemati++;
      if (Math.max(f, 1 / f) < 3.5) dubbi++;
    }
    if (chiude > 0) c[i] = chiude / unita;
    ultimo = chiude > 0 ? chiude : primo;
  }
  return { c, sistemati, dubbi };
}

export interface Mercato {
  indice: Indice;
  giorni: string[];
  ids: string[];
  /** chiusure, NaN dove mancano */
  c: Float64Array[];
  /** l'ultima chiusura nota */
  f: Float64Array[];
  /** i membri della seduta; null se la composizione non è verificata */
  membri: (number[] | null)[];
  /** l'indice in parti uguali, da 1 */
  livello: Float64Array;
  sistemati: number;
  dubbi: number;
}

export function mercato(p: Prezzi, indice: Indice, membriDi: (giorno: string) => string[], verificate: Set<string>): Mercato {
  if (p.giorni.some((g) => g > PERIODO.al)) throw new Error("Il 2024, il 2025 e il 2026 restano chiusi: niente date dopo il 2023.");
  const n = p.giorni.length;
  const perGiorno = p.giorni.map((g) => (verificate.has(g) ? membriDi(g).filter((id) => p.per.has(id)) : null));
  const ids = [...new Set(perGiorno.flatMap((x) => x ?? []))].sort();
  const posto = new Map(ids.map((id, k) => [id, k]));
  let sistemati = 0;
  let dubbi = 0;
  const c = ids.map((id) => {
    const x = chiusure(p.per.get(id)!, n);
    sistemati += x.sistemati;
    dubbi += x.dubbi;
    return x.c;
  });
  const f = c.map((x) => {
    const y = Float64Array.from(x);
    for (let i = 1; i < n; i++) if (Number.isNaN(y[i]!)) y[i] = y[i - 1]!;
    return y;
  });
  const membri = perGiorno.map((x) => x?.map((id) => posto.get(id)!) ?? null);
  const livello = new Float64Array(n).fill(1);
  let ultimi: number[] = [];
  for (let i = 1; i < n; i++) {
    ultimi = membri[i - 1] ?? ultimi;
    let s = 0;
    let q = 0;
    for (const k of ultimi) {
      const r = c[k]![i]! / c[k]![i - 1]! - 1;
      if (Math.abs(r) <= 0.25) {
        s += r;
        q++;
      }
    }
    livello[i] = livello[i - 1]! * (1 + (q ? s / q : 0));
  }
  return { indice, giorni: p.giorni, ids, c, f, membri, livello, sistemati, dubbi };
}

// ───────────────────────────── i segnali, solo con le chiusure fino a ieri

/** Il punteggio del titolo «k» deciso con le chiusure fino alla seduta «ieri»: più alto, più si compra. NaN se manca storia. */
export function punteggio(m: Mercato, s: Segnale, k: number, ieri: number): number {
  const c = m.c[k]!;
  const f = m.f[k]!;
  const da = ieri - STORIA;
  if (da < 0 || !(c[ieri]! > 0) || !(f[da]! > 0)) return Number.NaN;
  let presenti = 0;
  let alto = 0;
  for (let i = da; i <= ieri; i++)
    if (c[i]! > 0) {
      presenti++;
      if (c[i]! > alto) alto = c[i]!;
    }
  if (presenti < 0.9 * (STORIA + 1)) return Number.NaN;
  if (s === "forza") return f[ieri - SALTO]! / f[da]! - 1;
  if (s === "rimbalzo") return 1 - f[ieri]! / f[ieri - SALTO]!;
  if (s === "massimi") return f[ieri]! / alto;
  let somma = 0;
  let quadri = 0;
  for (let i = ieri - VOL + 1; i <= ieri; i++) {
    const r = f[i]! / f[i - 1]! - 1;
    somma += r;
    quadri += r * r;
  }
  return -Math.sqrt(Math.max(0, quadri / VOL - (somma / VOL) ** 2));
}

/** I pesi voluti alla seduta «i» (positivi long, negativi short); null se non si può decidere e si resta come si è. */
export function pesi(m: Mercato, i: number, segnale: Segnale | "tutto", modo: Modo): Map<number, number> | null {
  const qui = m.membri[i];
  if (!qui || i < 1) return null;
  const x: { k: number; p: number }[] = [];
  for (const k of qui) {
    if (!(m.c[k]![i]! > 0)) continue;
    const p = punteggio(m, segnale === "tutto" ? "massimi" : segnale, k, i - 1);
    if (Number.isFinite(p)) x.push({ k, p });
  }
  if (x.length < MINIMI[m.indice]) return null;
  if (segnale === "tutto") return new Map(x.map((y) => [y.k, 1 / x.length]));
  if (modo === "long col freno") {
    let s = 0;
    for (let j = i - MEDIA_FRENO; j < i; j++) s += m.livello[Math.max(0, j)]!;
    if (m.livello[i - 1]! < s / MEDIA_FRENO) return new Map();
  }
  x.sort((a, b) => b.p - a.p || a.k - b.k);
  const peso = (modo === "long e short" ? 0.5 : 1) / TITOLI;
  const w = new Map(x.slice(0, TITOLI).map((y) => [y.k, peso]));
  if (modo === "long e short") for (const y of x.slice(-TITOLI)) w.set(y.k, -peso);
  return w;
}

// ───────────────────────────── il conto

export interface Esito {
  /** rendimenti di ogni seduta, dalla prima del 2021 */
  r: Float64Array;
  /** posizioni tenute per un giro (fino al rinnovo) e quante sono andate nel verso giusto */
  giri: number;
  giuste: number;
  /** quanto si è scambiato in tutto, in volte il capitale */
  scambiato: number;
}

export function simula(m: Mercato, segnale: Segnale | "tutto", modo: Modo, costi: Costi = COSTI): Esito {
  const n = m.giorni.length;
  const i0 = m.giorni.findIndex((g) => g >= PERIODO.dal);
  const quote = Array.from({ length: QUOTE }, (_, k) => ({ cassa: 1 / QUOTE, q: new Map<number, number>(), entrata: new Map<number, number>(), rinnovo: i0 + (k * TENUTA) / QUOTE }));
  const r = new Float64Array(Math.max(0, n - i0));
  let prima = 1;
  let giri = 0;
  let giuste = 0;
  let scambiato = 0;
  for (let i = i0; i < n; i++) {
    let totale = 0;
    for (const x of quote) {
      let v = x.cassa;
      let corti = 0;
      for (const [k, q] of x.q) {
        v += q * m.f[k]![i]!;
        if (q < 0) corti -= q * m.f[k]![i]!;
      }
      const prestito = (corti * costi.prestito) / SEDUTE_ANNO;
      v -= prestito;
      x.cassa -= prestito;
      const ultima = i === n - 1;
      const w = ultima ? new Map<number, number>() : i >= x.rinnovo ? pesi(m, i, segnale, modo) : null;
      if (w) {
        for (const [k, q] of x.q) {
          giri++;
          if (q * (m.f[k]![i]! - x.entrata.get(k)!) > 0) giuste++;
        }
        const nuove = new Map<number, number>();
        const tocca = [...new Set([...x.q.keys(), ...w.keys()])];
        const scambi = (capitale: number) => tocca.map((k) => (w.get(k) ?? 0) * capitale - (x.q.get(k) ?? 0) * m.f[k]![i]!);
        const costoDi = (s: number[]) => s.reduce((c, y) => c + (y > 0 ? y * costi.acquisto : -y * costi.vendita), 0);
        // i costi si pagano dal capitale, mai a debito: si investe quello che resta dopo averli tolti
        const veri = scambi(v - costoDi(scambi(v)));
        const costo = costoDi(veri);
        tocca.forEach((k, j) => {
          scambiato += Math.abs(veri[j]!) / prima;
          x.cassa -= veri[j]!;
          const q = w.get(k) ? (x.q.get(k) ?? 0) + veri[j]! / m.f[k]![i]! : 0;
          if (q) nuove.set(k, q);
        });
        x.cassa -= costo;
        v -= costo;
        x.q = nuove;
        x.entrata = new Map([...nuove.keys()].map((k) => [k, m.f[k]![i]!]));
        x.rinnovo = i + TENUTA;
      }
      totale += v;
    }
    r[i - i0] = totale / prima - 1;
    prima = totale;
  }
  return { r, giri, giuste, scambiato };
}

export const annuo = (r: Float64Array) => r.reduce((s, x) => s * (1 + x), 1) ** (SEDUTE_ANNO / Math.max(1, r.length)) - 1;

function calo(r: Float64Array): number {
  let v = 1;
  let alto = 1;
  let peggio = 0;
  for (const x of r) {
    v *= 1 + x;
    alto = Math.max(alto, v);
    peggio = Math.max(peggio, 1 - v / alto);
  }
  return peggio;
}

/** Numeri a caso sempre uguali da una volta all'altra. */
export function caso(seme: number): () => number {
  let s = seme % 2147483647 || 1;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/**
 * Per ogni serie di vantaggi giornalieri: la probabilità che, senza nessun vantaggio vero, la migliore di TUTTE le serie
 * faccia almeno così bene. «soglia»: quante volte l'errore serve superare per stare sotto 5 su 100.
 */
export function fortuna(serie: Float64Array[], prove = 1000, blocco = 20, seme = 20261222): { t: number[]; p: number[]; soglia: number; errore: number[] } {
  const T = serie[0]!.length;
  const medie = serie.map((x) => x.reduce((s, y) => s + y, 0) / T);
  const errore = serie.map((x, k) => Math.sqrt(x.reduce((s, y) => s + (y - medie[k]!) ** 2, 0) / Math.max(1, T - 1) / T));
  const t = medie.map((m, k) => (errore[k]! > 0 ? m / errore[k]! : 0));
  const rnd = caso(seme);
  const massimi: number[] = [];
  const quali = new Int32Array(T);
  for (let b = 0; b < prove; b++) {
    for (let i = 0; i < T; i++) quali[i] = i === 0 || rnd() < 1 / blocco ? Math.floor(rnd() * T) % T : (quali[i - 1]! + 1) % T;
    let alto = Number.NEGATIVE_INFINITY;
    serie.forEach((x, k) => {
      if (!(errore[k]! > 0)) return;
      let s = 0;
      for (let i = 0; i < T; i++) s += x[quali[i]!]!;
      alto = Math.max(alto, (s / T - medie[k]!) / errore[k]!);
    });
    massimi.push(alto);
  }
  massimi.sort((a, b) => a - b);
  return { t, errore, soglia: massimi[Math.floor(0.95 * prove)]!, p: t.map((x) => (1 + massimi.filter((y) => y >= x).length) / (prove + 1)) };
}

// ───────────────────────────── la prova intera

export type Verdetto = "promettente" | "da verificare" | "scartata";
export interface Riga {
  indice: Indice;
  segnale: Segnale;
  modo: Modo;
  annuo: number;
  lordo: number;
  anni: number[];
  calo: number;
  /** punti l'anno in più (o in meno) del confronto */
  vantaggio: number;
  anniMeglio: number;
  indovinate: number;
  giri: number;
  scambiatoAnno: number;
  p: number;
  t: number;
  /** il vantaggio annuo che servirebbe per escludere la fortuna */
  servirebbe: number;
  verdetto: Verdetto;
}
export interface Prova {
  righe: Riga[];
  confronto: Record<Indice, { annuo: number; anni: number[]; calo: number }>;
  scelta: Riga | null;
  sistemati: number;
  dubbi: number;
}

export function prova(mercati: Mercato[]): Prova {
  const righe: Riga[] = [];
  const serie: Float64Array[] = [];
  const confronto = {} as Prova["confronto"];
  for (const m of mercati) {
    const giorni = m.giorni.filter((g) => g >= PERIODO.dal);
    const anniCi = [...new Set(giorni.map((g) => g.slice(0, 4)))];
    const perAnno = (r: Float64Array) => anniCi.map((a) => r.reduce((s, x, i) => (giorni[i]!.startsWith(a) ? s * (1 + x) : s), 1) - 1);
    const base = simula(m, "tutto", "long");
    confronto[m.indice] = { annuo: annuo(base.r), anni: perAnno(base.r), calo: calo(base.r) };
    for (const segnale of SEGNALI)
      for (const modo of MODI) {
        const e = simula(m, segnale, modo);
        const zero = modo === "long e short";
        const anni = perAnno(e.r);
        const a = annuo(e.r);
        serie.push(e.r.map((x, i) => x - (zero ? 0 : base.r[i]!)));
        righe.push({
          indice: m.indice,
          segnale,
          modo,
          annuo: a,
          lordo: annuo(simula(m, segnale, modo, SENZA_COSTI).r),
          anni,
          calo: calo(e.r),
          vantaggio: a - (zero ? 0 : confronto[m.indice].annuo),
          anniMeglio: anni.filter((x, j) => x > (zero ? 0 : confronto[m.indice].anni[j]!)).length,
          indovinate: e.giri ? e.giuste / e.giri : Number.NaN,
          giri: e.giri,
          scambiatoAnno: (e.scambiato * SEDUTE_ANNO) / Math.max(1, e.r.length),
          p: 1,
          t: 0,
          servirebbe: Number.NaN,
          verdetto: "scartata",
        });
      }
  }
  const f = fortuna(serie);
  righe.forEach((r, k) => {
    r.p = f.p[k]!;
    r.t = f.t[k]!;
    r.servirebbe = f.soglia * f.errore[k]! * SEDUTE_ANNO;
    const regge = r.annuo > 0 && r.vantaggio > 0 && r.anniMeglio >= Math.ceil((2 * r.anni.length) / 3);
    r.verdetto = !regge ? "scartata" : r.p <= 0.05 ? "promettente" : "da verificare";
  });
  const scelta = righe.filter((r) => r.verdetto !== "scartata").sort((a, b) => b.t - a.t)[0] ?? null;
  return { righe, confronto, scelta, sistemati: mercati.reduce((s, m) => s + m.sistemati, 0), dubbi: mercati.reduce((s, m) => s + m.dubbi, 0) };
}

const pc = (x: number, d = 1) => (Number.isFinite(x) ? `${x >= 0 ? "+" : ""}${(x * 100).toFixed(d).replace(".", ",")}%`.replace("-0,0%", "+0,0%") : "ND");
const su100 = (p: number) => (p < 0.01 ? "meno di 1" : String(Math.round(p * 100)));
const nomeDi = (r: Riga) => `${NOME_INDICE[r.indice]}, ${r.segnale}, ${r.modo}`;

export function testo(x: Prova, anni: string[]): string {
  const t = [
    ["Indice", "Regola", "Modo", "Netto l'anno", ...anni, "Prima dei costi", "Calo massimo", "Contro il confronto", "Indovinate", "Scambi l'anno", "Fortuna", "Verdetto"],
    ...x.righe.map((r) => [
      NOME_INDICE[r.indice],
      r.segnale,
      r.modo,
      pc(r.annuo),
      ...r.anni.map((a) => pc(a)),
      pc(r.lordo),
      pc(-r.calo),
      pc(r.vantaggio),
      r.giri ? `${Math.round(r.indovinate * 100)} su 100` : "ND",
      `${r.scambiatoAnno.toFixed(1).replace(".", ",")} volte`,
      `${su100(r.p)} su 100`,
      r.verdetto,
    ]),
  ];
  const w = t[0]!.map((_, i) => Math.max(...t.map((r) => r[i]!.length)));
  const out = [
    `Londra, regole da ${TENUTA} sedute, ${anni[0]}–${anni.at(-1)}: ${x.righe.length} prove decise prima. Costi compresi (bollo anche), dividendi no.`,
    "",
    ...t.map((r) => r.map((y, i) => (i < 3 || i === r.length - 1 ? y.padEnd(w[i]!) : y.padStart(w[i]!))).join("  ").trimEnd()),
    "",
    ...INDICI.filter((i) => x.confronto[i]).map((i) => `Confronto, comprare tutto il ${NOME_INDICE[i]} in parti uguali: ${pc(x.confronto[i].annuo)} l'anno (${x.confronto[i].anni.map((a, j) => `${anni[j]} ${pc(a)}`).join(", ")}), calo massimo ${pc(-x.confronto[i].calo)}.`),
    "",
  ];
  const s = x.scelta;
  if (!s) out.push("Risultato: nessuna regola regge. Non ce n'è una da verificare sul 2024–2026, che resta chiuso.");
  else {
    out.push(`Risultato: la migliore che regge è «${nomeDi(s)}»: ${pc(s.annuo)} l'anno netto. L'obiettivo è +25%.`);
    out.push(
      s.verdetto === "promettente"
        ? `Contando tutte le ${x.righe.length} prove, un risultato così verrebbe per caso ${su100(s.p)} volte su 100. Merita la verifica sul 2024–2026, una volta sola.`
        : `Non è dimostrata: contando tutte le ${x.righe.length} prove, un risultato così viene per caso ${su100(s.p)} volte su 100. Per escluderla servirebbe un vantaggio di circa ${pc(s.servirebbe)} l'anno. È l'unica che ha senso verificare sul 2024–2026, una volta sola.`,
    );
  }
  out.push("");
  out.push("Come leggerla: «Contro il confronto» = punti l'anno in più o in meno di chi compra tutto l'indice (per long e short, di chi sta fermo). «Indovinate» = posizioni andate nel verso giusto fino al rinnovo. «Fortuna» = quante volte su 100 la migliore di tutte le prove farebbe almeno così bene per caso.");
  out.push(`«Promettente»: guadagna, batte il confronto in almeno 2 anni su 3 e la fortuna è al massimo 5 su 100. «Da verificare»: manca l'ultima, e su mercati finti fatti a caso succede quasi una volta su due. Unità del prezzo sistemata ${x.sistemati} volte (frazionamenti e raggruppamenti; ${x.dubbi} potrebbero essere movimenti veri). I dividendi mancano: chi è long ne avrebbe incassati, chi è short ne avrebbe pagati.`);
  return out.join("\n");
}

// ───────────────────────────── i prezzi salvati (solo sul PC)

export function prezziSalvati(file: string, giorni: string[], ids: string[], rileggi: boolean, leggi: () => Prezzi): Prezzi {
  const chiave = createHash("sha256").update(JSON.stringify([COLONNE, giorni, ids])).digest("hex");
  if (!rileggi && existsSync(file)) {
    try {
      const b = gunzipSync(readFileSync(file));
      const n = giorni.length * COLONNE;
      if (b.subarray(0, 64).toString("latin1") === chiave && b.length === 64 + ids.length * n * 8) {
        const tutti = new Float64Array(new Uint8Array(b.subarray(64)).buffer);
        return { giorni, per: new Map(ids.map((id, k) => [id, tutti.slice(k * n, (k + 1) * n)])) };
      }
    } catch {}
  }
  const p = leggi();
  writeFileSync(file, gzipSync(Buffer.concat([Buffer.from(chiave, "latin1"), ...ids.map((id) => Buffer.from(new Uint8Array(p.per.get(id)!.buffer)))]), { level: 1 }), { mode: 0o600 });
  return p;
}

if (import.meta.main) {
  try {
    const cartella = cartellaRicerca();
    const comp = leggiComposizione(join(cartella, "composizione"), leggiSimboli(cartella), PERIODO.al);
    const giorni = sedute(DA, PERIODO.al).filter((g) => !corta(g));
    const verificate = Object.fromEntries(INDICI.map((i) => [i, seduteVerificate(comp, i, DA, PERIODO.al).verificate])) as Record<Indice, Set<string>>;
    const ids = [...new Set(INDICI.flatMap((i) => giorni.filter((g) => verificate[i].has(g)).flatMap((g) => membriIl(comp, i, g))))].sort();
    if (!ids.length) throw new Error("Nella cartella di ricerca non ci sono titoli con la composizione verificata.");
    const p = prezziSalvati(join(cartella, "prezzi-ore-fisse.gz"), giorni, ids, process.argv.includes("--rileggi"), () => {
      console.log(`Leggo i prezzi di ${ids.length} titoli, dal ${DA} al ${PERIODO.al} (qualche minuto, solo la prima volta)…`);
      return leggiPrezzi(cartella, comp, giorni, ids, (r) => console.log(r));
    });
    const mercati = INDICI.map((i) => mercato(p, i, (g) => membriIl(comp, i, g), verificate[i])).filter((m) => m.ids.length);
    console.log(`\n${testo(prova(mercati), ["2021", "2022", "2023"])}`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
