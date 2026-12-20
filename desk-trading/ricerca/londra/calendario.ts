// Il calendario della Borsa di Londra (LSE) per l'audit di copertura: sedute, sedute corte, minuti del continuo attesi.
// Tutto nell'ora di Londra (Europe/London); i timestamp delle barre restano in UTC e si convertono solo per contare.
//
// Fonti (informazioni pubbliche, nessun dato di prezzo):
//   - chiusure: le festività bancarie di Inghilterra e Galles (gov.uk/bank-holidays), comprese le straordinarie
//     (giubileo 2022, funerale della regina 2022, incoronazione 2023): la LSE è chiusa in quei giorni;
//   - orario del book SETS (dove trattano i titoli di FTSE 100 e FTSE 250): asta d'apertura 07:50–08:00, continuo
//     08:00–12:00, asta di metà giornata 12:00–12:02, continuo 12:02–16:30, asta di chiusura 16:30–16:35;
//   - asta EDSP del terzo venerdì (scadenza dei derivati sull'indice), 10:10–10:15: per i titoli del FTSE 100 ogni mese,
//     per quelli del FTSE 250 solo a marzo, giugno, settembre e dicembre (ICE, «Designated Settlement Periods»); se il
//     terzo venerdì la borsa è chiusa, il giorno di borsa prima;
//   - sedute corte: il 24 e il 31 dicembre la LSE chiude alle 12:30 (asta di chiusura 12:30–12:35). Quando cadono di
//     sabato o domenica si prende il venerdì prima: è un'ipotesi DA VERIFICARE, e l'audit la confronta con i dati.
//   - nelle sedute corte si suppone che l'asta delle 12:00–12:02 resti: anche questo è scritto tra le ipotesi.
import { aggiungiGiorni, giornoSettimana } from "../../src/orologio.ts";

export const FUSO = "Europe/London";

export type Indice = "FTSE100" | "FTSE250";
export const INDICI: Indice[] = ["FTSE100", "FTSE250"];
export const NOME_INDICE: Record<Indice, string> = { FTSE100: "FTSE 100", FTSE250: "FTSE 250" };

/** Le chiusure della LSE nei giorni feriali, con il motivo. */
export const CHIUSURE: Record<string, string> = {
  "2020-01-01": "Capodanno",
  "2020-04-10": "Venerdì santo",
  "2020-04-13": "Lunedì di Pasqua",
  "2020-05-08": "Inizio maggio (spostato, VE day)",
  "2020-05-25": "Fine maggio",
  "2020-08-31": "Fine agosto",
  "2020-12-25": "Natale",
  "2020-12-28": "Santo Stefano (sostituto)",
  "2021-01-01": "Capodanno",
  "2021-04-02": "Venerdì santo",
  "2021-04-05": "Lunedì di Pasqua",
  "2021-05-03": "Inizio maggio",
  "2021-05-31": "Fine maggio",
  "2021-08-30": "Fine agosto",
  "2021-12-27": "Natale (sostituto)",
  "2021-12-28": "Santo Stefano (sostituto)",
  "2022-01-03": "Capodanno (sostituto)",
  "2022-04-15": "Venerdì santo",
  "2022-04-18": "Lunedì di Pasqua",
  "2022-05-02": "Inizio maggio",
  "2022-06-02": "Fine maggio (spostato)",
  "2022-06-03": "Giubileo di platino",
  "2022-08-29": "Fine agosto",
  "2022-09-19": "Funerale della regina",
  "2022-12-26": "Santo Stefano",
  "2022-12-27": "Natale (sostituto)",
  "2023-01-02": "Capodanno (sostituto)",
  "2023-04-07": "Venerdì santo",
  "2023-04-10": "Lunedì di Pasqua",
  "2023-05-01": "Inizio maggio",
  "2023-05-08": "Incoronazione",
  "2023-05-29": "Fine maggio",
  "2023-08-28": "Fine agosto",
  "2023-12-25": "Natale",
  "2023-12-26": "Santo Stefano",
  "2024-01-01": "Capodanno",
  "2024-03-29": "Venerdì santo",
  "2024-04-01": "Lunedì di Pasqua",
  "2024-05-06": "Inizio maggio",
  "2024-05-27": "Fine maggio",
  "2024-08-26": "Fine agosto",
  "2024-12-25": "Natale",
  "2024-12-26": "Santo Stefano",
  "2025-01-01": "Capodanno",
  "2025-04-18": "Venerdì santo",
  "2025-04-21": "Lunedì di Pasqua",
  "2025-05-05": "Inizio maggio",
  "2025-05-26": "Fine maggio",
  "2025-08-25": "Fine agosto",
  "2025-12-25": "Natale",
  "2025-12-26": "Santo Stefano",
  "2026-01-01": "Capodanno",
  "2026-04-03": "Venerdì santo",
  "2026-04-06": "Lunedì di Pasqua",
  "2026-05-04": "Inizio maggio",
  "2026-05-25": "Fine maggio",
  "2026-08-31": "Fine agosto",
  "2026-12-25": "Natale",
  "2026-12-28": "Santo Stefano (sostituto)",
  "2027-01-01": "Capodanno",
  "2027-03-26": "Venerdì santo",
  "2027-03-29": "Lunedì di Pasqua",
  "2027-05-03": "Inizio maggio",
  "2027-05-31": "Fine maggio",
  "2027-08-30": "Fine agosto",
  "2027-12-27": "Natale (sostituto)",
  "2027-12-28": "Santo Stefano (sostituto)",
};

/** Fin dove arriva la lista delle chiusure: oltre, il calendario non è documentato. */
export const CALENDARIO_FINO = "2027-12-31";
export const CALENDARIO_DAL = "2020-01-01";

const feriale = (giorno: string) => {
  const g = giornoSettimana(giorno);
  return g >= 1 && g <= 5;
};

export const aperta = (giorno: string): boolean => giorno >= CALENDARIO_DAL && giorno <= CALENDARIO_FINO && feriale(giorno) && !(giorno in CHIUSURE);

/** Il giorno di borsa uguale o precedente. */
function borsaAlPiuTardi(giorno: string): string {
  let g = giorno;
  while (!aperta(g)) g = aggiungiGiorni(g, -1);
  return g;
}

/** Le sedute corte di un anno: 24 e 31 dicembre, o il venerdì prima se cadono nel fine settimana (ipotesi da verificare). */
export function sedutaCortaDi(anno: number): { giorno: string; ipotesi: boolean }[] {
  return [`${anno}-12-24`, `${anno}-12-31`].map((g) => {
    if (feriale(g)) return { giorno: g, ipotesi: false };
    return { giorno: borsaAlPiuTardi(g), ipotesi: true };
  });
}

export function corta(giorno: string): boolean {
  return sedutaCortaDi(Number(giorno.slice(0, 4))).some((x) => x.giorno === giorno);
}

/** Il terzo venerdì di un mese, o il giorno di borsa prima se quel venerdì è chiuso. */
export function scadenzaDelMese(anno: number, mese: number): string {
  const primo = `${anno}-${String(mese).padStart(2, "0")}-01`;
  const dow = giornoSettimana(primo);
  const primoVenerdi = aggiungiGiorni(primo, (5 - dow + 7) % 7);
  return borsaAlPiuTardi(aggiungiGiorni(primoVenerdi, 14));
}

/** Se in quel giorno c'è l'asta EDSP (10:10–10:15) per i titoli dell'indice. */
export function astaEdsp(giorno: string, indice: Indice): boolean {
  const [anno, mese] = [Number(giorno.slice(0, 4)), Number(giorno.slice(5, 7))];
  if (indice === "FTSE250" && mese % 3 !== 0) return false;
  return scadenzaDelMese(anno, mese) === giorno;
}

export type TipoSeduta = "standard" | "corta";

/** Le fasce del continuo [da, a) in minuti dalla mezzanotte di Londra; null se la borsa è chiusa. */
export function fasceContinuo(giorno: string): { tipo: TipoSeduta; fasce: [number, number][] } | null {
  if (!aperta(giorno)) return null;
  if (corta(giorno)) return { tipo: "corta", fasce: [[8 * 60, 12 * 60], [12 * 60 + 2, 12 * 60 + 30]] };
  return { tipo: "standard", fasce: [[8 * 60, 12 * 60], [12 * 60 + 2, 16 * 60 + 30]] };
}

const EDSP: [number, number] = [10 * 60 + 10, 10 * 60 + 15];

/** I minuti del continuo attesi per un titolo dell'indice, come minuto d'inizio (08:00 = 480), aste programmate escluse. */
export function minutiAttesi(giorno: string, indice: Indice): number[] {
  const s = fasceContinuo(giorno);
  if (!s) return [];
  const edsp = astaEdsp(giorno, indice);
  const fuori: number[] = [];
  for (const [da, a] of s.fasce) for (let m = da; m < a; m++) if (!(edsp && m >= EDSP[0] && m < EDSP[1])) fuori.push(m);
  return fuori;
}

/** Le sedute dal giorno «dal» al giorno «al» compresi. */
export function sedute(dal: string, al: string): string[] {
  const fuori: string[] = [];
  for (let g = dal; g <= al; g = aggiungiGiorni(g, 1)) if (aperta(g)) fuori.push(g);
  return fuori;
}

/** L'ultima seduta finita prima di oggi (di Londra). */
export const ultimaSedutaPrima = (oggi: string): string => borsaAlPiuTardi(aggiungiGiorni(oggi, -1));

/** Le ipotesi del calendario, da scrivere nelle note. */
export function ipotesiCalendario(dal: string, al: string): string[] {
  const fuori: string[] = [];
  for (let anno = Number(dal.slice(0, 4)); anno <= Number(al.slice(0, 4)); anno++) {
    for (const c of sedutaCortaDi(anno)) if (c.ipotesi && c.giorno >= dal && c.giorno <= al) fuori.push(`${c.giorno}: seduta corta per ipotesi (il 24 o il 31 dicembre cadono nel fine settimana)`);
  }
  fuori.push("Nelle sedute corte si suppone che l'asta delle 12:00–12:02 si tenga come negli altri giorni.");
  return fuori;
}
