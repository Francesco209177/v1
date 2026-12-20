// Lo scaricamento per l'audit di Londra: le barre da un minuto così come le dà EODHD, senza toccarle (duplicati e valori
// vuoti compresi: servono a contarli), in una cache sul PC. Si chiedono solo i pezzi che mancano, al massimo 118 giorni
// alla volta (la fonte ne accetta 120), lasciando le richieste del giorno che servono ai desk accesi.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Scarica } from "../../src/eodhd.ts";
import { aggiungiGiorni, giornoLocale, giornoSettimana, istante, minutiLocali } from "../../src/orologio.ts";
import { FUSO } from "./calendario.ts";

export const cartellaRicerca = (): string => process.env.DESK_RICERCA_LONDRA ?? join(homedir(), ".desk-ricerca-londra");

/** I pezzi stanno su una griglia fissa, così una cache fatta una volta serve anche se cambiano i periodi da guardare. */
export const ANCORA = "2020-01-01";
export const GIORNI_PER_PEZZO = 118;
/** Una richiesta di minuti costa 5 richieste della fonte; l'elenco dei simboli 1. */
export const COSTO_MINUTI = 5;

// ───────────────────────────── la cache

/** Le barre come le ha date la fonte, colonna per colonna: null dove la fonte non ha messo un numero. */
export interface Grezze {
  /** secondi UTC */
  t: number[];
  o: (number | null)[];
  h: (number | null)[];
  l: (number | null)[];
  c: (number | null)[];
  v: (number | null)[];
}

export interface Pezzo {
  codice: string;
  /** primo giorno (compreso), ora di Londra */
  dal: string;
  /** ultimo giorno escluso */
  al: string;
}

export interface PezzoSalvato extends Pezzo {
  esito: "barre" | "vuoto";
  /** righe della risposta senza un tempo leggibile */
  illeggibili: number;
  barre: Grezze;
}

export interface PezzoFallito extends Pezzo {
  motivo: string;
  stato: number | null;
  quando: string;
}

const dirCodice = (cartella: string, codice: string) => join(cartella, "cache", codice);
const nomeFile = (p: Pezzo) => `${p.dal}_${p.al}`;

export function salvaPezzo(cartella: string, p: PezzoSalvato): void {
  const dir = dirCodice(cartella, p.codice);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${nomeFile(p)}.json.gz`);
  writeFileSync(`${file}.tmp`, gzipSync(JSON.stringify(p), { level: 9 }));
  renameSync(`${file}.tmp`, file);
  rmSync(join(dir, `${nomeFile(p)}.errore.json`), { force: true });
}

export function salvaFallito(cartella: string, p: PezzoFallito): void {
  const dir = dirCodice(cartella, p.codice);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${nomeFile(p)}.errore.json`), JSON.stringify(p));
}

/** I pezzi già nella cache di un codice: quelli riusciti (con o senza barre: si legge il file solo quando serve) e quelli falliti. */
export function pezziInCache(cartella: string, codice: string): { riusciti: (Pezzo & { file: string })[]; falliti: PezzoFallito[] } {
  const dir = dirCodice(cartella, codice);
  const riusciti: (Pezzo & { file: string })[] = [];
  const falliti: PezzoFallito[] = [];
  if (!existsSync(dir)) return { riusciti, falliti };
  for (const f of readdirSync(dir).sort()) {
    const m = /^(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})\.(json\.gz|errore\.json)$/.exec(f);
    if (!m) continue;
    if (m[3] === "json.gz") riusciti.push({ codice, dal: m[1]!, al: m[2]!, file: join(dir, f) });
    else falliti.push(JSON.parse(readFileSync(join(dir, f), "utf8")) as PezzoFallito);
  }
  return { riusciti, falliti };
}

export const leggiPezzo = (file: string): PezzoSalvato => JSON.parse(gunzipSync(readFileSync(file)).toString("utf8")) as PezzoSalvato;

/** I codici con qualcosa nella cache. */
export function codiciInCache(cartella: string): string[] {
  const dir = join(cartella, "cache");
  return existsSync(dir) ? readdirSync(dir).sort() : [];
}

// ───────────────────────────── cosa manca

/** I giorni [dal, al) coperti dai pezzi riusciti, come elenco di intervalli uniti. */
function unisci(pezzi: { dal: string; al: string }[]): { dal: string; al: string }[] {
  const s = [...pezzi].sort((a, b) => (a.dal < b.dal ? -1 : 1));
  const fuori: { dal: string; al: string }[] = [];
  for (const p of s) {
    const u = fuori.at(-1);
    if (u && p.dal <= u.al) u.al = p.al > u.al ? p.al : u.al;
    else fuori.push({ ...p });
  }
  return fuori;
}

/** I pezzi da chiedere per coprire i periodi voluti, sulla griglia fissa, togliendo quello che c'è già. */
export function pezziMancanti(codice: string, voluti: { dal: string; al: string }[], giaFatti: { dal: string; al: string }[]): Pezzo[] {
  const coperti = unisci(giaFatti);
  const fuori: Pezzo[] = [];
  for (const v of unisci(voluti)) {
    // il pezzo della griglia dove cade l'inizio
    const passi = Math.floor((Date.parse(`${v.dal}T00:00:00Z`) - Date.parse(`${ANCORA}T00:00:00Z`)) / 86_400_000 / GIORNI_PER_PEZZO);
    for (let g = aggiungiGiorni(ANCORA, passi * GIORNI_PER_PEZZO); g < v.al; g = aggiungiGiorni(g, GIORNI_PER_PEZZO)) {
      const fineGriglia = aggiungiGiorni(g, GIORNI_PER_PEZZO);
      let da = g < v.dal ? v.dal : g;
      const a = fineGriglia < v.al ? fineGriglia : v.al;
      // dentro il pezzo, le parti non ancora coperte
      for (const c of coperti) {
        if (c.al <= da || c.dal >= a) continue;
        if (c.dal > da) fuori.push({ codice, dal: da, al: c.dal });
        da = c.al > da ? c.al : da;
      }
      if (da < a) fuori.push({ codice, dal: da, al: a });
    }
  }
  return fuori.filter((p) => p.dal < p.al);
}

// ───────────────────────────── la fonte

/** Legge la risposta delle barre senza scartare niente: i duplicati e i valori vuoti restano. */
export function leggiGrezze(corpo: string): { barre: Grezze; illeggibili: number } | null {
  let dati: unknown;
  try {
    dati = JSON.parse(corpo);
  } catch {
    return null;
  }
  if (!Array.isArray(dati)) return null;
  const barre: Grezze = { t: [], o: [], h: [], l: [], c: [], v: [] };
  let illeggibili = 0;
  const num = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
  for (const r of dati as Record<string, unknown>[]) {
    const t = num(r?.timestamp);
    if (t === null) {
      illeggibili++;
      continue;
    }
    barre.t.push(t);
    barre.o.push(num(r.open));
    barre.h.push(num(r.high));
    barre.l.push(num(r.low));
    barre.c.push(num(r.close));
    barre.v.push(num(r.volume));
  }
  return { barre, illeggibili };
}

export type EsitoRichiesta = { tipo: "riuscita"; pezzo: PezzoSalvato } | { tipo: "fallita"; pezzo: PezzoFallito } | { tipo: "quota-finita" };

/** Una richiesta di minuti. L'indirizzo porta la chiave: non finisce mai nei messaggi. */
export async function chiediPezzo(chiave: string, scarica: Scarica, p: Pezzo, adesso: () => Date): Promise<EsitoRichiesta> {
  const da = Math.floor(+istante(p.dal, 0, FUSO) / 1000);
  const a = Math.floor(+istante(p.al, 0, FUSO) / 1000) - 1;
  const indirizzo = `https://eodhd.com/api/intraday/${encodeURIComponent(`${p.codice}.LSE`)}?interval=1m&fmt=json&from=${da}&to=${a}&api_token=${encodeURIComponent(chiave)}`;
  const fallita = (motivo: string, stato: number | null): EsitoRichiesta => ({ tipo: "fallita", pezzo: { ...p, motivo, stato, quando: adesso().toISOString() } });
  let r: { stato: number; corpo: string };
  try {
    r = await scarica(indirizzo, 3 * 60_000);
  } catch {
    return fallita("la fonte non risponde", null);
  }
  if (r.stato === 402) return { tipo: "quota-finita" };
  if (r.stato === 404) return fallita("la fonte non conosce il codice", 404);
  if (r.stato === 401 || r.stato === 403) return fallita("chiave non riconosciuta o dati non compresi nell'abbonamento", r.stato);
  if (r.stato !== 200) return fallita(`risposta ${r.stato}`, r.stato);
  const letto = leggiGrezze(r.corpo);
  if (!letto) return fallita("risposta che non si legge", 200);
  return { tipo: "riuscita", pezzo: { ...p, esito: letto.barre.t.length ? "barre" : "vuoto", illeggibili: letto.illeggibili, barre: letto.barre } };
}

/** Le richieste usate oggi e il limite, da «user» (che non consuma richieste). */
export async function quota(chiave: string, scarica: Scarica): Promise<{ usate: number; limite: number } | null> {
  try {
    const r = await scarica(`https://eodhd.com/api/user?fmt=json&api_token=${encodeURIComponent(chiave)}`, 30_000);
    if (r.stato !== 200) return null;
    const u = JSON.parse(r.corpo) as Record<string, unknown>;
    const usate = Number(u.apiRequests);
    const limite = Number(u.dailyRateLimit) + (Number(u.extraLimit) || 0);
    return Number.isFinite(usate) && Number.isFinite(limite) ? { usate, limite } : null;
  } catch {
    return null;
  }
}

// ───────────────────────────── i desk accesi hanno la precedenza

export interface DeskAcceso {
  /** i titoli che il desk chiede alla fonte ogni minuto */
  titoli: number;
  fuso: string;
  /** minuti dalla mezzanotte locale */
  apertura: number;
  chiusura: number;
}

/** Se uno dei desk è in seduta adesso (giorni feriali): allora si scarica piano, una richiesta alla volta. */
export function deskInSeduta(desk: DeskAcceso[], adesso: Date): boolean {
  return desk.some((d) => {
    const g = giornoSettimana(giornoLocale(adesso, d.fuso));
    const m = minutiLocali(adesso, d.fuso);
    return g <= 5 && m >= d.apertura - 15 && m < d.chiusura + 15;
  });
}

/**
 * Le richieste da lasciare ai desk fino alla mezzanotte UTC, quando la fonte azzera il conto: una per titolo per ogni
 * minuto di seduta che resta oggi, con un quarto in più, più un margine fisso.
 */
export function riservaPerIDesk(desk: DeskAcceso[], adesso: Date, margine = 3000): number {
  const fineGiorno = Date.UTC(adesso.getUTCFullYear(), adesso.getUTCMonth(), adesso.getUTCDate() + 1);
  let serve = 0;
  for (const d of desk) {
    for (let t = Math.ceil(+adesso / 60_000) * 60_000; t < fineGiorno; t += 60_000) {
      const g = giornoSettimana(giornoLocale(t, d.fuso));
      const m = minutiLocali(t, d.fuso);
      if (g <= 5 && m >= d.apertura && m < d.chiusura) serve += d.titoli;
    }
  }
  return Math.ceil(serve * 1.25) + margine;
}

// ───────────────────────────── lo scaricamento

export interface OpzioniScaricamento {
  chiave: string;
  scarica: Scarica;
  cartella: string;
  pezzi: Pezzo[];
  desk: DeskAcceso[];
  adesso?: () => Date;
  aspetta?: (ms: number) => Promise<void>;
  di?: (riga: string) => void;
}

export interface EsitoScaricamento {
  riusciti: number;
  conBarre: number;
  falliti: number;
  /** pezzi lasciati per un'altra volta: quota da lasciare ai desk, o richieste del giorno finite */
  rimandati: number;
  motivoStop: string | null;
}

export async function scaricaPezzi(o: OpzioniScaricamento): Promise<EsitoScaricamento> {
  const adesso = o.adesso ?? (() => new Date());
  const aspetta = o.aspetta ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const di = o.di ?? (() => {});
  const esito: EsitoScaricamento = { riusciti: 0, conBarre: 0, falliti: 0, rimandati: 0, motivoStop: null };
  let disponibili = 0;
  const controllaQuota = async (): Promise<boolean> => {
    const q = await quota(o.chiave, o.scarica);
    const riserva = riservaPerIDesk(o.desk, adesso());
    if (!q) {
      // Senza sapere la quota: mai mentre un desk è in seduta; fuori seduta al massimo 100 pezzi fino al prossimo controllo.
      if (deskInSeduta(o.desk, adesso())) {
        esito.motivoStop = "non riesco a leggere la quota della fonte e un desk è in seduta: riprova a desk chiusi";
        return false;
      }
      disponibili = 100 * COSTO_MINUTI;
      return true;
    }
    disponibili = q.limite - q.usate - riserva;
    if (disponibili < COSTO_MINUTI) {
      esito.motivoStop = `quota: restano ${Math.max(0, q.limite - q.usate)} richieste di oggi e ne servono circa ${riserva} ai desk accesi fino a mezzanotte UTC`;
      return false;
    }
    return true;
  };
  let i = 0;
  let dalControllo = Number.POSITIVE_INFINITY;
  let rimandatiPerQuota = 0;
  while (i < o.pezzi.length) {
    if (dalControllo >= 20 || disponibili < COSTO_MINUTI) {
      if (!(await controllaQuota())) break;
      dalControllo = 0;
    }
    const piano = deskInSeduta(o.desk, adesso());
    const quanti = Math.min(piano ? 1 : 3, Math.floor(disponibili / COSTO_MINUTI), o.pezzi.length - i);
    const gruppo = o.pezzi.slice(i, i + quanti);
    const risposte = await Promise.all(gruppo.map((p) => chiediPezzo(o.chiave, o.scarica, p, adesso)));
    risposte.forEach((r) => {
      if (r.tipo === "quota-finita") {
        rimandatiPerQuota++;
        return;
      }
      if (r.tipo === "riuscita") {
        salvaPezzo(o.cartella, r.pezzo);
        esito.riusciti++;
        if (r.pezzo.esito === "barre") esito.conBarre++;
      } else {
        salvaFallito(o.cartella, r.pezzo);
        esito.falliti++;
      }
    });
    i += quanti;
    dalControllo += quanti;
    disponibili -= quanti * COSTO_MINUTI;
    if (rimandatiPerQuota) {
      esito.motivoStop = "la fonte dice che le richieste di oggi sono finite";
      break;
    }
    const fatti = esito.riusciti + esito.falliti;
    if (fatti % 50 < quanti) di(`  …${fatti} di ${o.pezzi.length} pezzi`);
    if (piano) await aspetta(3000);
  }
  esito.rimandati = o.pezzi.length - i + rimandatiPerQuota;
  return esito;
}
