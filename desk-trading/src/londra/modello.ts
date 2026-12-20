// Londra · D — Falsa rottura: il modello datato e la replica isolata del 2023.
//
// Come il sorgente di ricerca, solo per Londra: le ultime 97 sedute del secondo semestre 2023 (dal 14 agosto al 29
// dicembre), FTSE 100 della seduta, minuti dalla cache di ricerca del PC (~/.desk-ricerca-londra). Le prime 30 sedute
// addestrano il modello; le altre 67 servono solo alla replica. I dati 2024–2026 restano chiusi: non si leggono date
// dopo il 2023.
//
// Il modello si congela UNA volta («bun run desk-londra modello») e non si riaddestra mai da solo: se il file c'è già,
// il comando si ferma. È un modello datato: lo si dice sempre, col periodo e la versione.
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { barreA, indicizza, leggiSimboli, mezzanotteLondra } from "../../ricerca/londra/audit.ts";
import { corta, minutiAttesi, sedute } from "../../ricerca/londra/calendario.ts";
import { leggiComposizione, membriIl, seduteVerificate } from "../../ricerca/londra/composizione.ts";
import { cartellaRicerca, leggiPezzo, pezziInCache } from "../../ricerca/londra/scarico.ts";
import { fileModello, type ModelloD, scriviJson } from "./archivio.ts";
import { addestra, type BarraM, barreBuone, type Candidato, conti, etichetta, FINE, idoneita, ordine, quantita, STRATEGIA, segnaleD, vettore, punteggio } from "./d.ts";

/** Il periodo della ricerca: le ultime 97 sedute del secondo semestre 2023. */
export const PERIODO = { semestre: ["2023-07-01", "2023-12-31"] as const, sedute: 97, addestramento: 30 };
/** Il risultato di riferimento della ricerca per D (margine 0,20%, obiettivo 7%, stop mobile spento), sulle 67 sedute di prova. */
export { RIFERIMENTO } from "./nomi.ts";
import { RIFERIMENTO } from "./nomi.ts";

interface GiornoRicerca {
  date: string;
  map: Map<string, Candidato>;
  ids: string[];
  base: number;
  minutes: number[];
  short: boolean;
}

/** uk(dates) del sorgente: per ogni seduta i titoli idonei (con il codice che ha più minuti nella finestra). */
export function giornateDiRicerca(cartella: string, date: string[]): GiornoRicerca[] {
  const lo = date[0]!;
  const hi = date.at(-1)!;
  if (hi > "2023-12-31") throw new Error("La replica usa solo il 2023: i dati 2024–2026 restano chiusi.");
  const comp = leggiComposizione(join(cartella, "composizione"), leggiSimboli(cartella), hi);
  const ok = seduteVerificate(comp, "FTSE100", lo, hi).verificate;
  const days: GiornoRicerca[] = date.map((date) => ({
    date,
    map: new Map(),
    base: mezzanotteLondra(date),
    minutes: minutiAttesi(date, "FTSE100").filter((m) => m >= 511 && m <= 975),
    short: corta(date) || !ok.has(date),
    ids: membriIl(comp, "FTSE100", date),
  }));
  for (const id of new Set(days.flatMap((s) => s.ids))) {
    const ds = days.filter((s) => s.ids.includes(id));
    for (const code of [...(comp.codici.get(id) ?? [])].sort())
      for (const part of pezziInCache(cartella, code).riusciti) {
        const group = ds.filter((s) => s.date >= part.dal && s.date < part.al);
        if (!group.length) continue;
        const ix = indicizza([leggiPezzo(part.file).barre]);
        for (const s of group) {
          if (s.short) continue;
          const r = idoneita(barreBuone(s.minutes, (m) => barreA(ix, s.base + m)));
          if (!("ok" in r)) continue;
          // con più codici per lo stesso titolo resta quello con più minuti nella finestra (a parità, il primo)
          if ((s.map.get(id)?.n ?? 0) >= r.ok.n) continue;
          s.map.set(id, { ...r.ok, codice: code });
        }
      }
  }
  return days;
}

/** Le righe di addestramento delle prime 30 sedute e il modello (fit con soglia 3%). */
export function addestraDaGiornate(days: GiornoRicerca[], quante = PERIODO.addestramento): { pesi: Float64Array; campioni: number; eventi: number } {
  const righe: { a: number[]; y: number }[] = [];
  for (const s of days.slice(0, quante)) {
    const a = [...s.map.values()];
    if (a.length < STRATEGIA.minimoIdonei) continue;
    const m = a.reduce((n, x) => n + x.r, 0) / a.length;
    for (const x of a) {
      const y = etichetta(x.b);
      if (y !== null) righe.push({ a: vettore(x, m), y });
    }
  }
  const pesi = addestra(righe, STRATEGIA.sogliaEvento);
  if (!pesi) throw new Error("Eventi insufficienti per addestrare il modello (ne servono almeno 10).");
  return { pesi, campioni: righe.length, eventi: righe.filter((r) => r.y >= STRATEGIA.sogliaEvento).length };
}

export const versioneDi = (pesi: ArrayLike<number>): string => `D-2023H2-${createHash("sha256").update(new Uint8Array(Float64Array.from(pesi as number[]).buffer)).digest("hex").slice(0, 10)}`;

export interface Replica {
  sedute: number;
  idonee: number;
  attive: number;
  operazioni: number;
  long: number;
  short: number;
  saltate: number;
  stime: number;
  vinte: number;
  /** in percentuale */
  totale: number;
  annuo220: number;
  calo: number;
}

/** prepare + simulate del sorgente, solo D (margine 0,20%, obiettivo 7%, stop 1,50%, mobile spento), scala 100. */
export function replicaD(days: GiornoRicerca[], pesi: ArrayLike<number>, quante = PERIODO.addestramento): Replica {
  let cap = 10000;
  let picco = cap;
  let calo = 0;
  let n = 0;
  let w = 0;
  let stime = 0;
  let saltate = 0;
  let attive = 0;
  let idonee = 0;
  let long = 0;
  const prova = days.slice(quante);
  for (const s of prova) {
    const a = [...s.map.values()];
    const inizio = cap;
    const prima = n;
    if (a.length >= STRATEGIA.minimoIdonei) {
      idonee++;
      const m = a.reduce((k, x) => k + x.r, 0) / a.length;
      const scelti = a.map((x) => ({ ...x, punteggio: punteggio(pesi, vettore(x, m)) })).sort((x, y) => y.punteggio - x.punteggio || x.codice.localeCompare(y.codice)).slice(0, 3);
      for (const x of scelti) {
        const sig = segnaleD(x);
        if (!sig) continue;
        const z = ordine(x.b, sig[0], sig[1], FINE);
        if (!z) {
          saltate++;
          continue;
        }
        const q = quantita(inizio, z.p, 100);
        if (!q) continue;
        cap += conti(q, z.p, z.u, sig[1], 100).netto;
        n++;
        w += +(conti(q, z.p, z.u, sig[1], 100).netto > 0);
        long += +(sig[1] === 1);
        stime += +(z.motivo === "stima");
      }
    }
    picco = Math.max(picco, cap);
    calo = Math.max(calo, 1 - cap / picco);
    attive += +(n > prima);
  }
  const totale = cap / 10000;
  return {
    sedute: prova.length,
    idonee,
    attive,
    operazioni: n,
    long,
    short: n - long,
    saltate,
    stime,
    vinte: n ? (w / n) * 100 : 0,
    totale: (totale - 1) * 100,
    annuo220: (totale ** (220 / prova.length) - 1) * 100,
    calo: calo * 100,
  };
}

/** Le 97 sedute della ricerca. */
export const dateDiRicerca = (): string[] => sedute(PERIODO.semestre[0], PERIODO.semestre[1]).slice(-PERIODO.sedute);

/** Congela il modello datato, una volta sola. */
export function congela(casa: string, cartella = cartellaRicerca(), adesso = new Date()): { modello: ModelloD; righe: string[] } {
  if (existsSync(fileModello(casa))) throw new Error("Il modello datato c'è già: non lo riaddestro (né da solo né a comando). Per rivederlo: «bun run desk-londra replica».");
  if (!existsSync(join(cartella, "composizione"))) throw new Error(`Non trovo i dati di ricerca di Londra in ${cartella}: senza, il modello non si congela e Londra resta in osservazione.`);
  const date = dateDiRicerca();
  if (date.length !== PERIODO.sedute) throw new Error(`Il calendario dà ${date.length} sedute invece di ${PERIODO.sedute}.`);
  const days = giornateDiRicerca(cartella, date);
  const { pesi, campioni, eventi } = addestraDaGiornate(days);
  const modello: ModelloD = {
    versione: versioneDi(pesi),
    strategia: "D — Falsa rottura",
    addestramento: { dal: date[0]!, al: date[PERIODO.addestramento - 1]!, sedute: PERIODO.addestramento },
    periodo: { dal: date[0]!, al: date.at(-1)!, sedute: PERIODO.sedute },
    campioni,
    eventi,
    soglia: STRATEGIA.sogliaEvento,
    pesi: Array.from(pesi),
    creato: adesso.toISOString(),
    nota: "Modello DATATO: coefficienti appresi sulle prime 30 sedute del secondo semestre 2023 e congelati. Non si riaddestra né si ottimizza da solo.",
  };
  scriviJson(fileModello(casa), modello);
  return {
    modello,
    righe: [
      `Modello datato congelato: versione ${modello.versione}.`,
      `Addestramento: ${modello.addestramento.dal} → ${modello.addestramento.al} (${PERIODO.addestramento} sedute), ${campioni} campioni, ${eventi} eventi oltre il 3%.`,
      "Non si riaddestra da solo. Per la replica isolata del 2023: «bun run desk-londra replica».",
    ],
  };
}

/** La replica isolata sul 2023 col modello appena ristimato: deve essere uguale a quello congelato. */
export function replica(modello: ModelloD | null, cartella = cartellaRicerca()): { r: Replica; righe: string[]; uguale: boolean | null } {
  const date = dateDiRicerca();
  const days = giornateDiRicerca(cartella, date);
  const { pesi } = addestraDaGiornate(days);
  const uguale = modello ? modello.pesi.every((x, i) => Math.abs(x - pesi[i]!) <= 1e-12 * Math.max(1, Math.abs(x))) : null;
  const r = replicaD(days, modello ? modello.pesi : pesi);
  const p = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(5)}%`;
  const righe = [
    `Replica isolata D su Londra, ${date[PERIODO.addestramento]} → ${date.at(-1)} (addestramento sulle prime ${PERIODO.addestramento} sedute).`,
    `Sedute ${r.sedute}, idonee ${r.idonee}, attive ${r.attive}, operazioni ${r.operazioni} (long ${r.long}, short ${r.short}), saltate ${r.saltate}, uscite stimate ${r.stime}.`,
    `Vinte ${r.vinte.toFixed(1)}%, totale ${p(r.totale)}, equivalente su 220 sedute ${p(r.annuo220)}, calo massimo ${r.calo.toFixed(3)}%.`,
    `Riferimento della ricerca: sedute ${RIFERIMENTO.sedute}, idonee ${RIFERIMENTO.idonee}, attive ${RIFERIMENTO.attive}, operazioni ${RIFERIMENTO.operazioni}, stimate ${RIFERIMENTO.stime}, totale ${p(RIFERIMENTO.totale)}, su 220 sedute ${p(RIFERIMENTO.annuo220)}.`,
    confronto(r),
    modello === null ? "Il modello datato non è ancora congelato." : uguale ? `Il modello ristimato è uguale a quello congelato (${modello.versione}).` : "ATTENZIONE: il modello ristimato è diverso da quello congelato.",
    "Non è una prova di validità: è la ricostruzione del test di ricerca, su dati già visti.",
  ];
  return { r, righe, uguale };
}

export function confronto(r: Replica): string {
  const stessi = r.sedute === RIFERIMENTO.sedute && r.idonee === RIFERIMENTO.idonee && r.attive === RIFERIMENTO.attive && r.operazioni === RIFERIMENTO.operazioni && r.stime === RIFERIMENTO.stime && Math.abs(r.totale - RIFERIMENTO.totale) < 5e-6;
  return stessi ? "Replica uguale al riferimento." : "Replica DIVERSA dal riferimento: la causa più probabile è la regola dei salti di scala (il file di ricerca di allora non c'è) o una cache diversa. Londra resta utilizzabile, ma va detto.";
}

/** Per le prove: il primo minuto è BarraM. */
export type { BarraM };
