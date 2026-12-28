// «A +0,2% basta per oggi» (l'utente, 28/12/2026): quando la giornata, tolti i costi, arriva al traguardo di REGOLE.md («traguardo giorno»), il
// desk chiude tutto e non apre più niente fino a domani. Conta le operazioni chiuse oggi e quelle aperte al prezzo di adesso.
import type { Borsa } from "./calendario.ts";
import { valoreDi } from "./controllore.ts";
import { giornoLocale } from "./orologio.ts";
import type { Regole } from "./regole.ts";
import { apre, eShort, type Movimento, type Posizione } from "./tipi.ts";

/** Quanto costa un'operazione, andata e ritorno, in parti dell'importo; per lo short in più il prestito. Gli stessi conti degli studi. */
export const COSTI: Partial<Record<Borsa, { giro: number; short: number }>> = {
  NASDAQ: { giro: 0.0005, short: 0.0002 },
  NYSE: { giro: 0.0005, short: 0.0002 },
  MILANO: { giro: 0.001, short: 0 },
  XETRA: { giro: 0.001, short: 0 },
};
const PRUDENTE = { giro: 0.001, short: 0.0002 };

/** Il traguardo in soldi, sul capitale simulato; null se nelle regole non c'è. */
export const sogliaTraguardo = (r: Regole): number | null => (r.limiti.traguardoGiorno ? valoreDi(r.limiti.traguardoGiorno, r.limiti.capitale) : null);

/** Quanto fa la giornata adesso, tolti i costi. */
export function nettoDiOggi(movimenti: Movimento[], aperte: { pos: Posizione; prezzo: number }[], r: Regole, adesso: Date): number {
  const { fuso, borsa } = r.orari;
  const c = COSTI[borsa] ?? PRUDENTE;
  const costo = (importo: number, short: boolean) => importo * (c.giro + (short ? c.short : 0));
  const oggi = giornoLocale(adesso, fuso);
  let netto = 0;
  for (const m of movimenti) if (!apre(m) && m.risultato !== null && giornoLocale(m.ts, fuso) === oggi) netto += m.risultato - costo(m.quantita * m.prezzo, eShort(m));
  for (const { pos, prezzo } of aperte) netto += pos.quantita * (prezzo - pos.prezzoCarico) * (eShort(pos) ? -1 : 1) - costo(pos.quantita * pos.prezzoCarico, eShort(pos));
  return netto;
}
