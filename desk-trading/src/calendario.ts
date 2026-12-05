// I giorni di borsa chiusa. Le festività della borsa non sono le nostre: stanno qui, con un test.
import { giornoSettimana } from "./orologio.ts";

export type Borsa = "NYSE" | "MILANO" | "XETRA" | "CONTINUA";

export const FUSO_BORSA: Record<Borsa, string | null> = {
  NYSE: "America/New_York",
  MILANO: "Europe/Rome",
  XETRA: "Europe/Berlin",
  CONTINUA: null,
};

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
      borsa === "NYSE"
        ? nyse(anno)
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
