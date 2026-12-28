// Le varianti 15 e 16 (i due desk QQQ) sulle singole azioni del Nasdaq 100, invece che sugli ETF. Solo ricerca: nessun desk toccato.
//
//   bun ricerca/qqq-azioni.ts            un paio di minuti; legge i minuti già scaricati da «tutto-nasdaq.ts», non scarica prezzi
//   bun ricerca/qqq-azioni.ts notizie    gli stessi segnali, ma solo sulle azioni «con una notizia»: vedi in fondo
//
// La regola è quella congelata, con le stesse funzioni dei desk (src/qqq/regole.ts), e non si ritocca:
//   - il segnale è dell'azione stessa: fuori dalla banda (28 sedute × 1,5) e dalla parte giusta del VWAP, ogni 30 minuti;
//   - niente short se quell'azione è cresciuta oltre il 2% in 20 sedute;
//   - si entra all'apertura del minuto dopo, una volta al giorno, stop 2%, fuori entro la chiusura.
// Cambia solo quello che per forza cambia: long = si compra l'azione, short = la si vende allo scoperto (0,02% in più).
//
// Due domande diverse:
//   1. ogni segnale di ogni azione, in media, rende più dei costi? (0,05% per lato, senza l'euro a ordine)
//   2. i due desk da 10.000 €, un'operazione al giorno: si prende il primo segnale della giornata; se ne arrivano tanti insieme,
//      quello più lontano dalla sua banda. Costi completi, riserva 33%.
//
// Verdetto, fissato prima di vedere i numeri: «regge» se i due desk sono sopra zero in tutti i periodi, e se fino al 2023 la
// media netta dei segnali è sopra zero con forza almeno 2. Il 2024 e il 2025 sono anni di controllo: si guardano una volta, con
// la regola già ferma. Il 2026 non si legge. L'elenco è quello di oggi: chi è fallito non c'è, e questo abbellisce i long.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { chiaveEodhd } from "../src/londra/fonte.ts";
import { aperturaDi, minutiDi } from "../src/qqq/motore.ts";
import { BANDA, CAMBIO, CAPITALE, type Conto, COSTO, contoNuovo, esito, guarda, type Indicatori, indicatori, MINIMO_ALLA_FINE, MOLTIPLICATORE, patrimonio, pezzi, RISERVA, type Riga, riga, rigioca, SGUARDI, VARIANTI, type Variante, type Verso } from "../src/qqq/regole.ts";
import type { Barra } from "../src/tipi.ts";
import { forza, media, num, perc } from "./estremi.ts";
import { EXTRA, frazionamenti } from "./tutto-nasdaq.ts";

const GIORNO = 86_400_000;
const STOP = 0.02;
/** Quanto costa in più vendere allo scoperto, sul valore venduto: la stessa ipotesi degli studi di Codex. */
export const SCOPERTO = 0.0002;
export const PERIODI: [string, string, string][] = [["2004–2010", "2004", "2011"], ["2011–2018", "2011", "2019"], ["2019–2023", "2019", "2024"], ["2024", "2024", "2025"], ["2025", "2025", "2026"]];
/** Da qui in poi non si legge niente. */
export const FINE = "2026-01-01";

export type Split = { data: string; rapporto: number };
/** Tutte le sedute di New York tra due giorni (il secondo escluso), con apertura e minuti. */
export function calendario(dal: string, al: string): { giorno: string; da: number; minuti: number }[] {
  const out = [];
  for (let t = Date.parse(`${dal}T12:00:00Z`); t < Date.parse(`${al}T00:00:00Z`); t += GIORNO) {
    const giorno = new Date(t).toISOString().slice(0, 10);
    const minuti = minutiDi(giorno);
    if (minuti) out.push({ giorno, da: aperturaDi(giorno), minuti });
  }
  return out;
}
export type Calendario = ReturnType<typeof calendario>;

/** Le sedute di un titolo, una per ogni giorno del calendario dal primo che ha: quelle senza prezzi sono righe vuote. */
export function* sedute(cartella: string, titolo: string, cal: Calendario): Generator<{ i: number; riga: Riga }> {
  const dir = join(cartella, titolo);
  const file = readdirSync(dir).filter((f) => /^\d{4}-\d\d-\d\d\.csv\.gz$/.test(f) && f.slice(0, 10) < FINE && statSync(join(dir, f)).size).sort();
  const quale = new Map(cal.map((x, i) => [Math.floor(x.da / GIORNO), i]));
  const fine = Date.parse(`${FINE}T00:00:00Z`);
  let prossimo = -1;
  let ora = -1;
  let barre: Barra[] = [];
  const chiudi = function* (): Generator<{ i: number; riga: Riga }> {
    if (ora < 0) return;
    if (prossimo < 0) prossimo = ora;
    for (; prossimo < ora; prossimo++) yield { i: prossimo, riga: new Array(cal[prossimo]!.minuti).fill(undefined) };
    yield { i: ora, riga: riga(barre, cal[ora]!.da, cal[ora]!.minuti) };
    prossimo = ora + 1;
    barre = [];
  };
  for (const f of file) {
    for (const x of gunzipSync(readFileSync(join(dir, f))).toString().split("\n")) {
      if (!x) continue;
      const [s, o, h, l, c, v] = x.split(",").map(Number) as [number, number, number, number, number, number];
      const t = s * 1000;
      if (t >= fine) break;
      const i = quale.get(Math.floor(t / GIORNO));
      if (i === undefined || i < ora) continue;
      if (i !== ora) {
        yield* chiudi();
        ora = i;
      }
      barre.push({ t, o, h, l, c, v });
    }
  }
  yield* chiudi();
}

/** Di una seduta passata servono solo l'apertura, i minuti degli sguardi e la chiusura. */
const ridotta = (r: Riga): Riga => {
  const x: Riga = new Array(r.length);
  for (const m of [0, ...SGUARDI, r.length - 1]) if (m < r.length) x[m] = r[m];
  return x;
};

/** Il volume dei backtest «in gioco» si confronta con quello delle 14 sedute prima, fino allo stesso minuto. */
const SEDUTE_VOLUME = 14;

export interface Op {
  i: number;
  titolo: string;
  verso: Verso;
  m: number;
  uscitaM: number;
  p: number;
  x: number;
  /** quante volte la larghezza della banda: serve solo a scegliere tra segnali dello stesso minuto */
  lontano: number;
  stop: boolean;
  /** quante volte il volume solito fino a quel minuto; null se non si sa */
  volume: number | null;
  /** di quanto ha aperto lontano dalla chiusura di ieri, senza segno */
  salto: number;
}

/** L'operazione di quella giornata, se c'è: il primo sguardo che dà un segnale e si può eseguire. */
export function giornata(r: Riga, ind: Indicatori): Omit<Op, "i" | "titolo" | "volume" | "salto"> | null {
  const n = r.length;
  for (const [k, m] of SGUARDI.entries()) {
    if (n - (m + 1) < MINIMO_ALLA_FINE) return null;
    const { verso } = guarda(r, m, ind);
    const b = r[m + 1];
    if (!verso || !b) continue;
    const p = b.o;
    const [a, ieri, larga] = [r[0]!.o, ind.ieri!, ind.media[k]! * MOLTIPLICATORE];
    const lontano = (verso > 0 ? r[m]!.c - Math.max(a, ieri) : Math.min(a, ieri) - r[m]!.c) / larga;
    const limite = Math.fround(p * (1 - verso * STOP));
    let ultimo = b;
    for (let j = m + 1; j < n; j++) {
      const q = r[j];
      if (!q) continue;
      ultimo = q;
      if (verso > 0 ? q.l > limite : q.h < limite) continue;
      const dopo = r.findIndex((y, z) => z > j && y !== undefined);
      return { verso, m: m + 1, uscitaM: dopo < 0 ? n : dopo, p, x: dopo < 0 ? q.c : r[dopo]!.o, lontano, stop: true };
    }
    return { verso, m: m + 1, uscitaM: n, p, x: ultimo.c, lontano, stop: false };
  }
  return null;
}

/** Quanto si è scambiato dall'apertura fino a ogni sguardo compreso. */
export function volumi(r: Riga): number[] {
  const out: number[] = [];
  let somma = 0;
  for (let m = 0, k = 0; m < r.length && k < SGUARDI.length; m++) {
    somma += r[m]?.v ?? 0;
    if (m === SGUARDI[k]) out[k++] = somma;
  }
  return out;
}

/** Quanto varrebbe oggi un prezzo di allora: il prodotto dei frazionamenti dopo quel giorno. */
const dopo = (split: Split[], giorno: string) => split.reduce((x, s) => (s.data > giorno ? x * s.rapporto : x), 1);

/** Le giornate con dei prezzi, e quelle in cui la regola poteva guardare: servono 28 sedute con quel minuto. */
export interface Viste {
  giornate: number;
  guardabili: number;
}
/** Tutte le operazioni di un'azione. */
export function operazioni(cartella: string, titolo: string, cal: Calendario, split: Split[], viste: Viste = { giornate: 0, guardabili: 0 }): Op[] {
  const out: Op[] = [];
  let prima: { riga: Riga; f: number; v: number[] }[] = [];
  for (const { i, riga: r } of sedute(cartella, titolo, cal)) {
    const v = volumi(r);
    const f = dopo(split, cal[i]!.giorno);
    if (prima.length === BANDA && r[0]) {
      const ind = indicatori(prima.map((s) => ({ riga: s.riga, divisore: s.f / f })));
      viste.giornate++;
      if (SGUARDI.some((m) => r.length - (m + 1) >= MINIMO_ALLA_FINE && guarda(r, m, ind).manca === null)) viste.guardabili++;
      const o = giornata(r, ind);
      if (o) {
        const k = SGUARDI.indexOf(o.m - 1);
        // dopo un frazionamento 4 a 1 si scambia il quadruplo dei pezzi: il volume di prima si riporta a oggi
        const soliti = prima.slice(-SEDUTE_VOLUME).map((s) => ((s.v[k] ?? 0) * s.f) / f);
        const solito = media(soliti.filter((x) => x > 0));
        out.push({ i, titolo, ...o, volume: solito > 0 && soliti.filter((x) => x > 0).length >= SEDUTE_VOLUME / 2 ? v[k]! / solito : null, salto: Math.abs(r[0].o / ind.ieri! - 1) });
      }
    }
    prima = [...prima.slice(-(BANDA - 1)), { riga: ridotta(r), f, v }];
  }
  return out;
}

// ───────────────────────────── i conti

export const lordo = (o: Pick<Op, "verso" | "p" | "x">): number => o.verso * (o.x / o.p - 1);
/** Quanto resta dopo i costi in percentuale, senza la commissione fissa. */
export const netto = (o: Pick<Op, "verso" | "p" | "x">): number => lordo(o) - COSTO * (1 + o.x / o.p) - (o.verso < 0 ? SCOPERTO : 0);

export interface EsitoConto {
  sedute: number;
  operazioni: number;
  /** il capitale finale partendo da 10.000 */
  fine: number;
  calo: number;
}
/** Un desk da 10.000 € su tutte le azioni, un'operazione al giorno. */
export function desk(ops: Op[], sedute: number, v: Variante): EsitoConto {
  const giorni = new Map<number, Op>();
  for (const o of ops) {
    const a = giorni.get(o.i);
    if (!a || o.m < a.m || (o.m === a.m && (o.lontano > a.lontano || (o.lontano === a.lontano && o.titolo < a.titolo)))) giorni.set(o.i, o);
  }
  let [operativo, riserva, massimo, calo, fatte] = [CAPITALE, 0, CAPITALE, 0, 0];
  for (const o of [...giorni.values()].sort((a, b) => a.i - b.i)) {
    const q = pezzi(operativo, o.p, v);
    if (q < 1) continue;
    fatte++;
    const e = esito(q, o.p, o.x);
    operativo += o.verso * e.lordo - e.costi - (o.verso < 0 ? (q * o.p * SCOPERTO) / CAMBIO : 0);
    const totale = operativo + riserva;
    const sposta = Math.max(0, totale - massimo) * RISERVA;
    riserva += sposta;
    operativo -= sposta;
    massimo = Math.max(massimo, totale);
    calo = Math.max(calo, 1 - totale / massimo);
  }
  return { sedute, operazioni: fatte, fine: operativo + riserva, calo };
}

/** Gli stessi due desk sugli ETF, come girano davvero: per il confronto, periodo per periodo. */
export function deskEtf(cartella: string, cal: Calendario): Map<string, EsitoConto> {
  const out = new Map<string, EsitoConto>();
  if (!EXTRA.slice(0, 3).every((t) => existsSync(join(cartella, t)))) return out;
  const flussi = { TQQQ: sedute(cartella, "TQQQ", cal), SQQQ: sedute(cartella, "SQQQ", cal) };
  const testa = { TQQQ: flussi.TQQQ.next().value, SQQQ: flussi.SQQQ.next().value };
  const del = (t: "TQQQ" | "SQQQ", i: number): Riga => {
    while (testa[t] && testa[t].i < i) testa[t] = flussi[t].next().value;
    return testa[t]?.i === i ? testa[t].riga : new Array(cal[i]!.minuti).fill(undefined);
  };
  let prima: { riga: Riga }[] = [];
  let conti = new Map<number, Conto>();
  let periodo = "";
  for (const { i, riga: QQQ } of sedute(cartella, "QQQ", cal)) {
    const { giorno, minuti } = cal[i]!;
    const nome = PERIODI.find(([, da, a]) => giorno >= da && giorno < a)![0];
    if (nome !== periodo) [periodo, conti] = [nome, new Map(VARIANTI.map((v) => [v.id, contoNuovo(v)]))];
    const ind = indicatori(prima);
    const mercato = { QQQ, TQQQ: del("TQQQ", i), SQQQ: del("SQQQ", i) };
    for (const v of VARIANTI) {
      const c = conti.get(v.id)!;
      rigioca(c, v, giorno, minuti, mercato, ind);
      out.set(`${nome} ${v.id}`, { sedute: c.giornate.length, operazioni: c.operazioni.length, fine: patrimonio(c), calo: c.caloGiornate });
    }
    prima = [...prima.slice(-(BANDA - 1)), { riga: ridotta(QQQ) }];
  }
  return out;
}

export const annuo = (e: EsitoConto): number => (Math.max(e.fine, 0) / CAPITALE) ** (220 / Math.max(1, e.sedute)) - 1;

export function studio(ops: Op[], cal: Calendario, etf: Map<string, EsitoConto>, viste: Viste = { giornate: 1, guardabili: 1 }): { testo: string; regge: boolean } {
  const anno = (o: Op) => cal[o.i]!.giorno;
  const tra = (da: string, a: string) => ops.filter((o) => anno(o) >= da && anno(o) < a);
  const perGiorno = (x: Op[]) => [...Map.groupBy(x, (o) => o.i).values()].map((g) => media(g.map(netto)));
  const riga1 = (nome: string, x: Op[]) => `   ${nome.padEnd(16)}${x.length.toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions).padStart(10)}${`${x.length ? Math.round((100 * x.filter((o) => o.verso > 0).length) / x.length) : 0}%`.padStart(8)}${`${x.length ? Math.round((100 * x.filter((o) => netto(o) > 0).length) / x.length) : 0}%`.padStart(8)}${perc(media(x.map(lordo))).padStart(11)}${perc(media(x.map(netto))).padStart(11)}${num(forza(perGiorno(x))).padStart(8)}`;
  const vecchie = tra("2004", "2024");
  const conti = PERIODI.map(([nome, da, a]) => {
    const n = cal.filter((g) => g.giorno >= da && g.giorno < a).length;
    return { nome, d: VARIANTI.map((v) => desk(tra(da, a), n, v)), e: VARIANTI.map((v) => etf.get(`${nome} ${v.id}`)) };
  });
  const cella = (e: EsitoConto | undefined) => (e ? perc(annuo(e), 1) : "–").padStart(10);
  const titoli = [...Map.groupBy(vecchie, (o) => o.titolo).values()].filter((x) => x.length >= 30);
  const sopra = titoli.filter((x) => media(x.map(netto)) > 0).length;
  const [f, m] = [forza(perGiorno(vecchie)), media(vecchie.map(netto))];
  const regge = conti.every((c) => c.d.every((e) => e.operazioni > 0 && e.fine > CAPITALE)) && m > 0 && f >= 2;
  return {
    regge,
    testo: [
      "1) OGNI SEGNALE DI OGNI AZIONE — quanto rende in media un'operazione",
      `   ${"".padEnd(16)}${"operazioni".padStart(10)}${"long".padStart(8)}${"vinte".padStart(8)}${"lordo".padStart(11)}${"netto".padStart(11)}${"forza".padStart(8)}`,
      ...PERIODI.map(([nome, da, a]) => riga1(nome, tra(da, a))),
      riga1("solo long", vecchie.filter((o) => o.verso > 0)),
      riga1("solo short", vecchie.filter((o) => o.verso < 0)),
      riga1("tutto fino 2023", vecchie),
      `   Azioni con una media netta sopra zero, fino al 2023: ${sopra} su ${titoli.length}. Per caso sarebbero circa la metà, se non ci fossero costi.`,
      `   Giornate in cui la regola poteva guardare: ${Math.round((100 * viste.guardabili) / Math.max(1, viste.giornate))}% di quelle coi prezzi. Nelle altre mancava qualche minuto, e la regola non indovina.`,
      "",
      "2) I DUE DESK DA 10.000 € — una sola operazione al giorno, tutti i costi; rendimento ogni 220 sedute",
      `   ${"".padEnd(12)}${"operazioni".padStart(10)}  |${"AZIONI".padStart(11)}${"".padStart(9)}  |${"ETF".padStart(8)}`,
      `   ${"".padEnd(12)}${"".padStart(10)}  |${"Desk 1".padStart(10)}${"Desk 2".padStart(10)}  |${"Desk 1".padStart(10)}${"Desk 2".padStart(10)}`,
      ...conti.map((c) => `   ${c.nome.padEnd(12)}${String(c.d[0]!.operazioni).padStart(10)}  |${c.d.map(cella).join("")}  |${c.e.map(cella).join("")}`),
      `   Calo più grande sulle azioni: ${conti.map((c) => `${c.nome} ${perc(-Math.max(...c.d.map((e) => e.calo)), 0)}`).join(", ")}.`,
      "",
      regge ? "VERDETTO: regge. I due desk sono sopra zero in tutti i periodi e la media dei segnali copre i costi." : "VERDETTO: non regge. Serviva: due desk sopra zero in tutti i periodi, e media netta dei segnali sopra zero con forza almeno 2.",
      "L'elenco è quello delle azioni di oggi: chi è fallito o uscito non c'è, quindi i long veri sarebbero andati peggio di così.",
    ].join("\n"),
  };
}

// ───────────────────────────── solo sulle azioni con una notizia

// Le notizie lasciano un'impronta: quella mattina il titolo scambia molto più del solito, o apre lontano da ieri. Così la domanda
// «i segnali vanno meglio sulle azioni con una notizia?» si prova su vent'anni coi soli minuti, senza scaricare le notizie.
// Sei filtri scritti prima di vedere i numeri; si sceglie sul 2004–2018 il più forte che, tolti i costi, è sopra zero con forza
// almeno 2; la verifica (2019–2023, 2024, 2025) si apre solo per quello, e deve essere sopra zero in tutti e tre, con forza 2.
export const FILTRI: [string, (o: Op) => boolean][] = [
  ["volume almeno 2 volte", (o) => (o.volume ?? 0) >= 2],
  ["volume almeno 3 volte", (o) => (o.volume ?? 0) >= 3],
  ["volume almeno 5 volte", (o) => (o.volume ?? 0) >= 5],
  ["salto almeno 2%", (o) => o.salto >= 0.02],
  ["salto almeno 4%", (o) => o.salto >= 0.04],
  ["volume 3 e salto 2%", (o) => (o.volume ?? 0) >= 3 && o.salto >= 0.02],
];
const PROVA: [string, string][] = [["2019–2023", "2019"], ["2024", "2024"], ["2025", "2025"]];

export function notizie(ops: Op[], cal: Calendario): { testo: string; scelta: string | null; regge: boolean } {
  const fino = (a: string) => ops.filter((o) => cal[o.i]!.giorno < a);
  const tra = (nome: string) => ops.filter((o) => { const [, da, a] = PERIODI.find(([n]) => n === nome)!; const g = cal[o.i]!.giorno; return g >= da && g < a; });
  const giorni = (x: Op[]) => [...Map.groupBy(x, (o) => o.i).values()].map((g) => media(g.map(netto)));
  const riga1 = (nome: string, x: Op[]) => `   ${nome.padEnd(24)}${x.length.toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions).padStart(10)}${perc(media(x.map(lordo))).padStart(11)}${perc(media(x.map(netto))).padStart(11)}${num(forza(giorni(x))).padStart(8)}`;
  const testa = `   ${"".padEnd(24)}${"operazioni".padStart(10)}${"lordo".padStart(11)}${"netto".padStart(11)}${"forza".padStart(8)}`;
  const vecchie = fino("2019");
  const provati = FILTRI.map(([nome, si]) => ({ nome, si, x: vecchie.filter(si) }));
  const buoni = provati.filter((p) => media(p.x.map(netto)) > 0 && forza(giorni(p.x)) >= 2).sort((a, b) => forza(giorni(b.x)) - forza(giorni(a.x)));
  const s = buoni[0] ?? null;
  const out = ["1) LA SCELTA — anni 2004–2018, costi compresi", testa, riga1("tutti i segnali", vecchie), riga1("senza niente di strano", vecchie.filter((o) => (o.volume ?? 0) < 2 && o.salto < 0.02)), ...provati.map((p) => riga1(p.nome, p.x)), ""];
  if (!s) return { scelta: null, regge: false, testo: [...out, "Nessun filtro, tolti i costi, è sopra zero con forza almeno 2: la verifica non si apre.", "VERDETTO: le notizie non salvano questa regola."].join("\n") };
  const pezzi = PROVA.map(([nome]) => ({ nome, x: tra(nome).filter(s.si) }));
  const regge = pezzi.every((p) => p.x.length > 0 && media(p.x.map(netto)) > 0) && forza(pezzi.flatMap((p) => giorni(p.x))) >= 2;
  return {
    scelta: s.nome,
    regge,
    testo: [...out, `Scelta: ${s.nome}.`, "", "2) LA VERIFICA — solo per quel filtro", testa, ...pezzi.map((p) => riga1(p.nome, p.x)), "", regge ? `VERDETTO: regge. Con «${s.nome}» i segnali coprono i costi anche negli anni mai guardati.` : `VERDETTO: non regge. «${s.nome}» andava bene negli anni della scelta, non in quelli della verifica.`, "L'elenco è quello delle azioni di oggi: i long veri sarebbero andati peggio di così."].join("\n"),
  };
}

// ───────────────────────────── i titoli divisi tra qualche processo

type Lavoro = { cartella: string; titoli: string[]; split: Record<string, Split[]>; etf: boolean };
function lavora(l: Lavoro, fatto: () => void): { ops: Op[]; etf: Map<string, EsitoConto>; viste: Viste } {
  const cal = calendario("2004-01-01", FINE);
  const ops: Op[] = [];
  const viste: Viste = { giornate: 0, guardabili: 0 };
  for (const t of l.titoli) {
    for (const o of operazioni(l.cartella, t, cal, l.split[t] ?? [], viste)) ops.push(o);
    fatto();
  }
  return { ops, viste, etf: l.etf ? deskEtf(l.cartella, cal) : new Map() };
}

/** I frazionamenti: chiesti una volta, poi letti dal PC. */
async function leggiSplit(file: string, titoli: string[]): Promise<Record<string, Split[]>> {
  const prova = () => (existsSync(file) ? readFileSync(file, "utf8").trim().split("\n") : []);
  let righe = prova();
  if (righe[0] !== `# ${titoli.length}`) {
    const chiave = chiaveEodhd();
    if (!chiave) throw new Error("Non trovo la chiave di EODHD dei desk: serve solo per i frazionamenti delle azioni.");
    const s = await frazionamenti({ chiave, titoli });
    if (s.mancano.length) throw new Error(`Non ho i frazionamenti di ${s.mancano.length} titoli: senza, i prezzi si leggono male. Rilancia tra qualche minuto.`);
    writeFileSync(file, `# ${titoli.length}\n${s.csv}`);
    righe = prova();
  }
  const out: Record<string, Split[]> = {};
  for (const x of righe.slice(2)) {
    const [t, data, r] = x.split(",") as [string, string, string];
    (out[t] ??= []).push({ data, rapporto: Number(r) });
  }
  return out;
}

if (!Bun.isMainThread) {
  self.onmessage = (e: MessageEvent) => postMessage({ fine: lavora(e.data as Lavoro, () => postMessage({ uno: true })) });
} else if (import.meta.main) {
  try {
    const casa = process.env.DESK_RICERCA_NASDAQ ?? join(homedir(), ".desk-ricerca-nasdaq");
    const cartella = join(casa, "minuti");
    const titoli = existsSync(cartella) ? readdirSync(cartella).filter((t) => !t.startsWith(".") && !EXTRA.includes(t)).sort() : [];
    if (!titoli.length) throw new Error("Qui non ci sono i minuti delle azioni: prima «bun ricerca/tutto-nasdaq.ts».");
    const split = await leggiSplit(join(casa, "frazionamenti.csv"), titoli);
    const quanti = Math.max(1, Math.min(6, navigator.hardwareConcurrency - 1, titoli.length));
    console.log(`Leggo i minuti di ${titoli.length} azioni dal 2004 al 2025. Ci vogliono un paio di minuti…`);
    let fatti = 0;
    const pezziFatti = await Promise.all(
      Array.from(
        { length: quanti },
        (_, k) =>
          new Promise<ReturnType<typeof lavora>>((ok, no) => {
            const w = new Worker(import.meta.url, { env: { ...process.env } as Record<string, string> });
            w.onmessage = (e: MessageEvent) => {
              if (e.data.uno) return void (++fatti % 20 === 0 && console.log(`  ${fatti} fatte`));
              ok(e.data.fine);
              w.terminate();
            };
            w.onerror = (e) => no(new Error(e.message));
            w.postMessage({ cartella, titoli: titoli.filter((_, n) => n % quanti === k), split, etf: k === 0 } satisfies Lavoro);
          }),
      ),
    );
    const ops = pezziFatti.flatMap((x) => x.ops);
    if (process.argv[2] === "notizie") {
      console.log(`\nI SEGNALI SULLE AZIONI CON UNA NOTIZIA — ${titoli.length} azioni — SIMULAZIONE sul passato, nessun desk toccato\n`);
      console.log(notizie(ops, calendario("2004-01-01", FINE)).testo);
      process.exit(0);
    }
    console.log(`\nLA REGOLA DEI DUE DESK SULLE SINGOLE AZIONI — ${titoli.length} azioni — SIMULAZIONE sul passato, nessun desk toccato\n`);
    const viste = { giornate: pezziFatti.reduce((s, x) => s + x.viste.giornate, 0), guardabili: pezziFatti.reduce((s, x) => s + x.viste.guardabili, 0) };
    console.log(studio(ops, calendario("2004-01-01", FINE), pezziFatti[0]!.etf, viste).testo);
    process.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
