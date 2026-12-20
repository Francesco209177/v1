// Londra · D — Falsa rottura: la cartella privata sul PC e il conto virtuale.
//
// Tutto sta in ~/.desk-trading-londra (o DESK_LONDRA_CASA), separato da Milano, dal Nasdaq e dalla ricerca:
//   conto-D.json            il conto: 10.000 GBP virtuali, creato una volta sola e mai azzerato
//   modello-D.json          il modello datato, congelato (scritto una volta da «bun run desk-londra modello»)
//   giornate/AAAA-MM-GG.json la giornata: stati intermedi, posizioni, operazioni e i motivi (coi prezzi: restano qui)
//   registro/AAAA-MM-GG.log  il registro della giornata, riga per riga
//   stato.json              come sta il servizio adesso (lo legge il sito)
//   servizio.lock           il lucchetto: un solo servizio di Londra alla volta
// Niente di questa cartella va in git né sul sito: il sito riceve solo risultati e percentuali (sito.ts di Londra).
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { EsitoGiornata, Giornata, Modalita } from "./giornata.ts";

export const casaLondra = (): string => process.env.DESK_LONDRA_CASA ?? join(homedir(), ".desk-trading-londra");

export const fileConto = (casa = casaLondra()) => join(casa, "conto-D.json");
export const fileModello = (casa = casaLondra()) => join(casa, "modello-D.json");
export const fileStatoLondra = (casa = casaLondra()) => join(casa, "stato.json");
export const fileLucchettoLondra = (casa = casaLondra()) => join(casa, "servizio.lock");
export const dirGiornate = (casa = casaLondra()) => join(casa, "giornate");
export const fileGiornata = (giorno: string, casa = casaLondra()) => join(dirGiornate(casa), `${giorno}.json`);
export const fileRegistro = (giorno: string, casa = casaLondra()) => join(casa, "registro", `${giorno}.log`);

/** Scrive un file JSON tutto o niente: prima una copia accanto, poi lo scambio. Solo per il proprietario. */
export function scriviJson(file: string, dati: unknown): void {
  mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(dati, null, 1)}\n`, { mode: 0o600 });
  renameSync(tmp, file);
}

export function leggiJson<X>(file: string): X | null {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, "utf8")) as X;
  } catch {
    return null;
  }
}

export function scriviRegistro(giorno: string, righe: { t: number; tipo: string; testo: string }[], casa = casaLondra()): void {
  if (!righe.length) return;
  const file = fileRegistro(giorno, casa);
  mkdirSync(join(file, ".."), { recursive: true, mode: 0o700 });
  appendFileSync(file, righe.map((r) => `${new Date(r.t).toISOString()} [${r.tipo}] ${r.testo}\n`).join(""), { mode: 0o600 });
}

// ───────────────────────────── il conto

export const CAPITALE_INIZIALE = 10_000;

export interface GiornoConto {
  giorno: string;
  modalita: Modalita | null;
  esito: EsitoGiornata | null;
  inizio: number;
  risultato: number;
  fine: number;
  costi: number;
  operazioni: number;
  vinte: number;
  long: number;
  short: number;
  /** operazioni chiuse solo contabilmente, stimate */
  stimate: number;
}

export interface Conto {
  versione: 1;
  strategia: "D — Falsa rottura";
  valuta: "GBP";
  creato: string;
  capitaleIniziale: number;
  giornate: GiornoConto[];
  nota: string;
}

/** Il conto di sempre; se non c'è, lo crea con 10.000 GBP virtuali. Un conto che c'è non si azzera mai. */
export function apriConto(casa = casaLondra(), adesso = new Date()): Conto {
  const file = fileConto(casa);
  if (existsSync(file)) {
    const c = leggiJson<Conto>(file);
    if (!c || c.versione !== 1 || !Array.isArray(c.giornate) || !Number.isFinite(c.capitaleIniziale))
      throw new Error(`Il conto di Londra (${file}) non si legge: non lo tocco e non ne creo un altro. Va guardato a mano.`);
    return c;
  }
  const c: Conto = {
    versione: 1,
    strategia: "D — Falsa rottura",
    valuta: "GBP",
    creato: adesso.toISOString(),
    capitaleIniziale: CAPITALE_INIZIALE,
    giornate: [],
    nota: "Conto virtuale di SIMULAZIONE SPERIMENTALE: nessun denaro, nessun broker. I risultati del backtest non entrano qui.",
  };
  scriviJson(file, c);
  return c;
}

/** Il capitale prima di quel giorno: quello iniziale più i risultati delle giornate precedenti. */
export const capitalePrima = (c: Conto, giorno: string): number => c.capitaleIniziale + c.giornate.filter((x) => x.giorno < giorno).reduce((s, x) => s + x.risultato, 0);
export const capitaleAdesso = (c: Conto): number => c.capitaleIniziale + c.giornate.reduce((s, x) => s + x.risultato, 0);

/** Scrive la giornata chiusa nel conto: due volte la stessa giornata la sostituisce, non la somma. */
export function registraGiornata(c: Conto, g: Giornata, casa = casaLondra()): GiornoConto {
  const risultato = g.operazioni.reduce((s, o) => s + o.netto, 0);
  const inizio = capitalePrima(c, g.giorno);
  const voce: GiornoConto = {
    giorno: g.giorno,
    modalita: g.modalita,
    esito: g.esito,
    inizio,
    risultato,
    fine: inizio + risultato,
    costi: g.operazioni.reduce((s, o) => s + o.costi, 0),
    operazioni: g.operazioni.length,
    vinte: g.operazioni.filter((o) => o.netto > 0).length,
    long: g.operazioni.filter((o) => o.verso === 1).length,
    short: g.operazioni.filter((o) => o.verso === -1).length,
    stimate: g.operazioni.filter((o) => o.stimata).length,
  };
  c.giornate = [...c.giornate.filter((x) => x.giorno !== g.giorno), voce].sort((a, b) => (a.giorno < b.giorno ? -1 : 1));
  // le giornate dopo questa (se si riscrive una giornata vecchia) ripartono dal capitale giusto
  let cap = c.capitaleIniziale;
  for (const x of c.giornate) {
    x.inizio = cap;
    x.fine = cap + x.risultato;
    cap = x.fine;
  }
  scriviJson(fileConto(casa), c);
  return voce;
}

/** Rendimento cumulato e calo massimo (sui capitali di fine giornata), in percentuale. */
export function andamento(c: Conto, inCorso = 0): { capitale: number; cumulato: number; drawdown: number; drawdownAdesso: number; costi: number } {
  let picco = c.capitaleIniziale;
  let calo = 0;
  for (const x of c.giornate) {
    picco = Math.max(picco, x.fine);
    calo = Math.max(calo, 1 - x.fine / picco);
  }
  const capitale = capitaleAdesso(c) + inCorso;
  picco = Math.max(picco, capitale);
  const adesso = 1 - capitale / picco;
  return {
    capitale,
    cumulato: (capitale / c.capitaleIniziale - 1) * 100,
    drawdown: Math.max(calo, adesso) * 100,
    drawdownAdesso: adesso * 100,
    costi: c.giornate.reduce((s, x) => s + x.costi, 0),
  };
}

export function giornateSalvate(casa = casaLondra()): string[] {
  const dir = dirGiornate(casa);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .map((f) => /^(\d{4}-\d{2}-\d{2})\.json$/.exec(f)?.[1])
    .filter((x): x is string => !!x)
    .sort();
}

export const leggiGiornata = (giorno: string, casa = casaLondra()): Giornata | null => leggiJson<Giornata>(fileGiornata(giorno, casa));
export const salvaGiornata = (g: Giornata, casa = casaLondra()): void => scriviJson(fileGiornata(g.giorno, casa), g);

// ───────────────────────────── il modello datato

export interface ModelloD {
  versione: string;
  strategia: "D — Falsa rottura";
  /** le sedute di addestramento (le prime 30 delle 97 del secondo semestre 2023) */
  addestramento: { dal: string; al: string; sedute: number };
  /** tutto il periodo di ricerca, prove comprese */
  periodo: { dal: string; al: string; sedute: number };
  campioni: number;
  eventi: number;
  soglia: number;
  pesi: number[];
  creato: string;
  nota: string;
}

/** Il modello datato, se c'è ed è sano; altrimenti il perché (e si resta in osservazione). */
export function leggiModello(casa = casaLondra()): { modello: ModelloD } | { perche: string } {
  const file = fileModello(casa);
  if (!existsSync(file)) return { perche: "manca il modello datato: va congelato una volta con «bun run desk-londra modello» (servono i dati di ricerca del 2023 sul PC)" };
  const m = leggiJson<ModelloD>(file);
  if (!m || !Array.isArray(m.pesi) || m.pesi.length !== 18 || !m.pesi.every((x) => Number.isFinite(x)) || typeof m.versione !== "string")
    return { perche: "il file del modello datato non si legge o non ha 18 coefficienti: resto in osservazione" };
  return { modello: m };
}
