// Profilo sperimentale di Milano, e del desk della Germania: un'unica selezione, dopo i primi trenta minuti.
import { minutiLocali } from "./orologio.ts";
import type { Orari, Regole } from "./regole.ts";
import type { Borsa } from "./calendario.ts";
import type { Barra } from "./tipi.ts";

export const SLANCIO = "slancio-30";
export const SLANCIO_POSTI = 7;
// 3000 / 7 / 1,002, arrotondato per difetto: tiene conto della riserva costi dello studio.
export const SLANCIO_IMPORTO = 427.71;
export const SLANCIO_SCELTA = { ingresso: SLANCIO, uscita: "S", modo: "insieme" } as const;
export const SLANCIO_IDEA = "Slancio prima mezz'ora: segue rialzi e ribassi di almeno 0,5% dall'apertura. Alle 09:31 sceglie fino a 7 titoli in ordine di movimento assoluto; 427,71 € per titolo, una sola selezione.";

export const SLANCIO_INGRESSO = {
  nome: SLANCIO,
  idea: SLANCIO_IDEA,
  long: "minuti_da_apertura == 30 e prec(chiusura, 1) >= apertura_giorno * 1.005",
  short: "minuti_da_apertura == 30 e prec(chiusura, 1) <= apertura_giorno * 0.995",
};
/** Le borse dove Slancio vale: stessi orari, stessa moneta. */
export const borsaSlancio = (b: Borsa): boolean => b === "MILANO" || b === "XETRA";

export const regolaSlancio = (nome: string): boolean => nome === SLANCIO + "-long" || nome === SLANCIO + "-short";
export const usaSlancio = (r: Regole): boolean => borsaSlancio(r.orari.borsa) && r.regole.length === 2 && r.regole.some(x => x.nome === SLANCIO + "-long" && x.verso !== "short") && r.regole.some(x => x.nome === SLANCIO + "-short" && x.verso === "short");

/** Solo barre chiuse e valide. Servono apertura, minuto 29, minuto 30 (prezzo noto alle 09:31)
 * e almeno 24 dei primi 30 minuti. Niente segnali in ritardo o su dati incompleti. */
export function movimentoSlancio(barre: Barra[], i: number, orari: Orari): number | null {
  const b = barre[i];
  if (!b || minutiLocali(b.t, orari.fuso) !== orari.apertura + 30) return null;
  const minuto = 60_000, apertura = b.t - 30 * minuto;
  let primo: Barra | undefined, ultimo: Barra | undefined, quanti = 0;
  for (let j = i - 1; j >= 0 && barre[j]!.t >= apertura; j--) {
    const x = barre[j]!;
    quanti++;
    if (x.t === apertura) primo = x;
    if (x.t === b.t - minuto) ultimo = x;
  }
  if (!primo || !ultimo || quanti < 24 || primo.o <= 0) return null;
  return ultimo.c / primo.o - 1;
}
