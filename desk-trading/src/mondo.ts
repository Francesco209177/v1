// Le borse del mondo e i loro indici: orari, feste e fusi. Servono alla piattaforma (il mappamondo) e a «bun run indici».
// Non c'entrano coi desk: i loro segnali non guardano né queste borse né questi indici.
import { type Borsa, borsaChiusa } from "./calendario.ts";
import { aggiungiGiorni, giornoLocale, giornoSettimana, istante } from "./orologio.ts";

export interface Mercato {
  id: string;
  nome: string;
  citta: string;
  fuso: string;
  /** le sedute di un giorno, in minuti dalla mezzanotte del posto; due pezzi se c'è la pausa di metà giornata */
  orari: [number, number][];
  /** null: le feste non sono segnate, conta solo il fine settimana */
  calendario: Borsa | null;
}

export const MERCATI: Mercato[] = [
  { id: "nyse", nome: "NYSE", citta: "New York", fuso: "America/New_York", orari: [[9 * 60 + 30, 16 * 60]], calendario: "NYSE" },
  { id: "nasdaq", nome: "Nasdaq", citta: "New York", fuso: "America/New_York", orari: [[9 * 60 + 30, 16 * 60]], calendario: "NASDAQ" },
  // Le feste della borsa di Shanghai non sono nel calendario: lì conta solo il fine settimana, e la pagina lo dice.
  { id: "shanghai", nome: "Shanghai", citta: "Shanghai", fuso: "Asia/Shanghai", orari: [[9 * 60 + 30, 11 * 60 + 30], [13 * 60, 15 * 60]], calendario: null },
  { id: "tokyo", nome: "Tokyo", citta: "Tokyo", fuso: "Asia/Tokyo", orari: [[9 * 60, 11 * 60 + 30], [12 * 60 + 30, 15 * 60 + 30]], calendario: "TOKYO" },
  // Borsa Italiana è Euronext Milano: orari di Euronext, feste di Milano.
  { id: "euronext", nome: "Euronext", citta: "Milano · Parigi · Amsterdam", fuso: "Europe/Rome", orari: [[9 * 60, 17 * 60 + 30]], calendario: "MILANO" },
  // Queste due non sono nel mappamondo: servono solo a sapere quando chiedere i loro indici.
  { id: "xetra", nome: "Xetra", citta: "Francoforte", fuso: "Europe/Berlin", orari: [[9 * 60, 17 * 60 + 30]], calendario: "XETRA" },
  { id: "hongkong", nome: "Hong Kong", citta: "Hong Kong", fuso: "Asia/Hong_Kong", orari: [[9 * 60 + 30, 12 * 60], [13 * 60, 16 * 60]], calendario: null },
];

/** Le cinque borse più grandi del mondo per valore delle aziende quotate: quelle del mappamondo. */
export const LE_CINQUE = ["nyse", "nasdaq", "shanghai", "tokyo", "euronext"];

export interface Sedute {
  /** perché oggi, nel suo fuso, è chiusa; null se oggi apre */
  chiusaOggi: string | null;
  /** la seduta in corso, se c'è, e le prossime; la pausa di metà giornata divide la seduta in due pezzi */
  sedute: { da: number; a: number; giorno: string }[];
  /** la fine dell'ultima seduta prima di adesso: serve a riconoscere la pausa di metà giornata */
  ultima: { a: number; giorno: string } | null;
}

export function seduteDi(m: Mercato, ora: number): Sedute {
  const chiusa = (g: string) => (m.calendario ? borsaChiusa(g, m.calendario) : giornoSettimana(g) >= 6 ? "fine settimana" : null);
  const oggi = giornoLocale(ora, m.fuso);
  const sedute: Sedute["sedute"] = [];
  let ultima: Sedute["ultima"] = null;
  for (let k = -8; k <= 12 && sedute.length < 4; k++) {
    const g = aggiungiGiorni(oggi, k);
    if (chiusa(g)) continue;
    for (const [da, a] of m.orari) {
      const s = { da: +istante(g, da, m.fuso), a: +istante(g, a, m.fuso), giorno: g };
      if (s.a <= ora) ultima = { a: s.a, giorno: g };
      else if (sedute.length < 4) sedute.push(s);
    }
  }
  return { chiusaOggi: chiusa(oggi), sedute, ultima };
}

export const mercato = (id: string): Mercato | undefined => MERCATI.find((m) => m.id === id);

/** Gli indici che dicono come va ogni parte del mondo. Le sigle sono quelle della fonte del desk (EODHD). */
export interface IndiceNoto {
  codice: string;
  nome: string;
  zona: "America" | "Europa" | "Asia";
  paese: string;
  /** la borsa dei suoi titoli: dà gli orari */
  mercato: string;
  /** se la fonte non lo dà, si prova una volta all'avvio e poi non si chiede più */
  forse?: boolean;
  /** la sigla è di un fondo che copia l'indice: vale la variazione, non il prezzo (non è il valore dell'indice) */
  fondo?: boolean;
}

export const INDICI: IndiceNoto[] = [
  { codice: "GSPC.INDX", nome: "S&P 500", zona: "America", paese: "Stati Uniti", mercato: "nyse" },
  { codice: "IXIC.INDX", nome: "Nasdaq Composite", zona: "America", paese: "Stati Uniti", mercato: "nasdaq" },
  { codice: "DJI.INDX", nome: "Dow Jones", zona: "America", paese: "Stati Uniti", mercato: "nyse" },
  // La fonte non dà il valore del FTSE MIB: si guarda il fondo Xtrackers che lo copia, a Francoforte. Lì le feste sono quasi
  // le stesse di Milano (24 e 31 dicembre chiusi), quindi «la chiusura di ieri» è dello stesso giorno; a Parigi no.
  { codice: "DBXI.XETRA", nome: "FTSE MIB", zona: "Europa", paese: "Italia", mercato: "euronext", forse: true, fondo: true },
  { codice: "STOXX50E.INDX", nome: "Euro Stoxx 50", zona: "Europa", paese: "Area euro", mercato: "euronext" },
  { codice: "GDAXI.INDX", nome: "DAX", zona: "Europa", paese: "Germania", mercato: "xetra" },
  { codice: "FCHI.INDX", nome: "CAC 40", zona: "Europa", paese: "Francia", mercato: "euronext" },
  { codice: "N225.INDX", nome: "Nikkei 225", zona: "Asia", paese: "Giappone", mercato: "tokyo" },
  { codice: "000001.SHG", nome: "Shanghai Composite", zona: "Asia", paese: "Cina", mercato: "shanghai" },
  { codice: "HSI.INDX", nome: "Hang Seng", zona: "Asia", paese: "Hong Kong", mercato: "hongkong" },
];

/** Questa sigla è di un fondo che copia l'indice? Allora il suo prezzo non si mostra come valore. */
export const daFondo = (codice: string) => INDICI.some((i) => i.fondo && i.codice === codice);

/** L'indice che racconta ognuna delle cinque borse del mappamondo. */
export const INDICE_DELLA_BORSA: Record<string, string> = {
  nyse: "GSPC.INDX",
  nasdaq: "IXIC.INDX",
  shanghai: "000001.SHG",
  tokyo: "N225.INDX",
  euronext: "STOXX50E.INDX",
};
