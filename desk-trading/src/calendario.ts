// I giorni di borsa chiusa. Le festività della borsa non sono le nostre: stanno qui, con un test.
import { giornoSettimana } from "./orologio.ts";

export type Borsa = "NYSE" | "NASDAQ" | "MILANO" | "XETRA" | "TOKYO" | "CONTINUA";

export const FUSO_BORSA: Record<Borsa, string | null> = {
  NYSE: "America/New_York",
  // Il Nasdaq apre, chiude e fa festa negli stessi giorni e alle stesse ore del NYSE.
  NASDAQ: "America/New_York",
  MILANO: "Europe/Rome",
  XETRA: "Europe/Berlin",
  TOKYO: "Asia/Tokyo",
  CONTINUA: null,
};

/** Un intervallo dentro la giornata, in minuti dalla mezzanotte nel fuso della borsa: da «da» compreso ad «a» escluso. */
export interface Intervallo {
  da: number;
  a: number;
}

/** L'intervallo di metà seduta: a Tokyo dalle 11:30 alle 12:30 non si scambia. È un fatto della borsa, come le sue festività. */
export const INTERVALLO_BORSA: Partial<Record<Borsa, Intervallo>> = {
  TOKYO: { da: 11 * 60 + 30, a: 12 * 60 + 30 },
};

export const inIntervallo = (minuti: number, intervallo: Intervallo | null): boolean => intervallo !== null && minuti >= intervallo.da && minuti < intervallo.a;

/** Quanti millisecondi di quel tratto di tempo cadono dentro l'intervallo di metà seduta di quel giorno. */
export function dentroIntervallo(daMs: number, aMs: number, inizioIntervalloMs: number, fineIntervalloMs: number): number {
  return Math.max(0, Math.min(aMs, fineIntervalloMs) - Math.max(daMs, inizioIntervalloMs));
}

const due = (n: number) => String(n).padStart(2, "0");
const data = (anno: number, mese: number, giorno: number) =>
  new Date(Date.UTC(anno, mese - 1, giorno)).toISOString().slice(0, 10);

export function pasqua(anno: number): string {
  const a = anno % 19;
  const b = Math.floor(anno / 100);
  const c = anno % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mese = Math.floor((h + l - 7 * m + 114) / 31);
  const giorno = ((h + l - 7 * m + 114) % 31) + 1;
  return data(anno, mese, giorno);
}

function sposta(giorno: string, n: number): string {
  const [a, m, g] = giorno.split("-").map(Number) as [number, number, number];
  return data(a, m, g + n);
}

/** L'n-esimo giorno della settimana (1 = lunedì) del mese; n = -1 per l'ultimo. */
function ennesimo(anno: number, mese: number, settimana: number, n: number): string {
  if (n > 0) {
    const primo = giornoSettimana(data(anno, mese, 1));
    return data(anno, mese, 1 + ((settimana - primo + 7) % 7) + 7 * (n - 1));
  }
  const ultimo = data(anno, mese + 1, 0);
  return sposta(ultimo, -((giornoSettimana(ultimo) - settimana + 7) % 7));
}

/** Regola americana: una festa di sabato si osserva il venerdì, di domenica il lunedì. */
function osservata(giorno: string): string {
  const s = giornoSettimana(giorno);
  return s === 6 ? sposta(giorno, -1) : s === 7 ? sposta(giorno, 1) : giorno;
}

function nyse(anno: number): Map<string, string> {
  const f = new Map<string, string>();
  const capodanno = data(anno, 1, 1);
  // Capodanno di sabato non si recupera il venerdì prima.
  if (giornoSettimana(capodanno) !== 6) f.set(osservata(capodanno), "Capodanno");
  f.set(ennesimo(anno, 1, 1, 3), "Martin Luther King Day");
  f.set(ennesimo(anno, 2, 1, 3), "Presidents' Day");
  f.set(sposta(pasqua(anno), -2), "Venerdì santo");
  f.set(ennesimo(anno, 5, 1, -1), "Memorial Day");
  if (anno >= 2022) f.set(osservata(data(anno, 6, 19)), "Juneteenth");
  f.set(osservata(data(anno, 7, 4)), "Independence Day");
  f.set(ennesimo(anno, 9, 1, 1), "Labor Day");
  const ringraziamento = ennesimo(anno, 11, 4, 4);
  f.set(ringraziamento, "Thanksgiving");
  f.set(osservata(data(anno, 12, 25)), "Natale");
  // Le sedute corte (chiusura alle 13) il desk le salta: l'ora di chiusura di REGOLE.md cadrebbe a mercato già chiuso.
  f.set(sposta(ringraziamento, 1), "seduta corta dopo Thanksgiving");
  for (const vigilia of [data(anno, 7, 3), data(anno, 12, 24)]) {
    if (giornoSettimana(vigilia) <= 4 && !f.has(vigilia)) f.set(vigilia, "seduta corta");
  }
  return f;
}

function europea(anno: number, fisse: [number, number, string][]): Map<string, string> {
  const f = new Map<string, string>();
  for (const [mese, giorno, nome] of fisse) f.set(`${anno}-${due(mese)}-${due(giorno)}`, nome);
  f.set(sposta(pasqua(anno), -2), "Venerdì santo");
  f.set(sposta(pasqua(anno), 1), "Lunedì dell'Angelo");
  return f;
}

/** Gli equinozi secondo l'osservatorio giapponese: la formula vale dal 1980 al 2099. */
function equinozio(anno: number, base: number): number {
  return Math.floor(base + 0.242194 * (anno - 1980) - Math.floor((anno - 1980) / 4));
}

/** Le feste nazionali giapponesi con le regole in vigore dal 2022, più i giorni in cui la borsa chiude per conto suo. */
function tokyo(anno: number): Map<string, string> {
  const nazionali = new Map<string, string>([
    [data(anno, 1, 1), "Capodanno"],
    [ennesimo(anno, 1, 1, 2), "Giorno della maggiore età"],
    [data(anno, 2, 11), "Fondazione dello Stato"],
    [data(anno, 2, 23), "Compleanno dell'imperatore"],
    [data(anno, 3, equinozio(anno, 20.8431)), "Equinozio di primavera"],
    [data(anno, 4, 29), "Giorno di Showa"],
    [data(anno, 5, 3), "Festa della Costituzione"],
    [data(anno, 5, 4), "Giorno del verde"],
    [data(anno, 5, 5), "Festa dei bambini"],
    [ennesimo(anno, 7, 1, 3), "Giorno del mare"],
    [data(anno, 8, 11), "Giorno della montagna"],
    [ennesimo(anno, 9, 1, 3), "Rispetto per gli anziani"],
    [data(anno, 9, equinozio(anno, 23.2488)), "Equinozio d'autunno"],
    [ennesimo(anno, 10, 1, 2), "Giorno dello sport"],
    [data(anno, 11, 3), "Giorno della cultura"],
    [data(anno, 11, 23), "Ringraziamento per il lavoro"],
  ]);
  const f = new Map(nazionali);
  // Una festa di domenica si recupera il primo giorno dopo che non sia festa.
  for (const [giorno, nome] of nazionali) {
    if (giornoSettimana(giorno) !== 7) continue;
    let dopo = sposta(giorno, 1);
    while (nazionali.has(dopo)) dopo = sposta(dopo, 1);
    f.set(dopo, `${nome} (recupero)`);
  }
  // Un giorno feriale stretto tra due feste nazionali è festa anche lui.
  for (const giorno of nazionali.keys()) {
    const inMezzo = sposta(giorno, 1);
    if (!f.has(inMezzo) && nazionali.has(sposta(giorno, 2)) && giornoSettimana(inMezzo) !== 7) f.set(inMezzo, "festa tra due feste");
  }
  for (const [mese, giorno] of [[1, 2], [1, 3], [12, 31]] as const) f.set(data(anno, mese, giorno), "chiusura di fine anno della borsa");
  return f;
}

const COMUNI: [number, number, string][] = [
  [1, 1, "Capodanno"],
  [5, 1, "Festa del lavoro"],
  [12, 24, "Vigilia di Natale"],
  [12, 25, "Natale"],
  [12, 26, "Santo Stefano"],
  [12, 31, "San Silvestro"],
];

const memo = new Map<string, Map<string, string>>();

function feste(borsa: Borsa, anno: number): Map<string, string> {
  const chiave = `${borsa}-${anno}`;
  let f = memo.get(chiave);
  if (!f) {
    f =
      borsa === "NYSE" || borsa === "NASDAQ"
        ? nyse(anno)
        : borsa === "TOKYO"
          ? tokyo(anno)
          : borsa === "MILANO"
            ? europea(anno, [...COMUNI, [8, 15, "Ferragosto"]])
            : europea(anno, COMUNI);
    memo.set(chiave, f);
  }
  return f;
}

/** Il motivo per cui quel giorno la borsa è chiusa, oppure null se è aperta. */
export function borsaChiusa(giorno: string, borsa: Borsa): string | null {
  if (borsa === "CONTINUA") return null;
  if (giornoSettimana(giorno) >= 6) return "fine settimana";
  return feste(borsa, Number(giorno.slice(0, 4))).get(giorno) ?? null;
}
