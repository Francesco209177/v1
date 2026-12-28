// «Ci sono stati momenti in cui la giornata era positiva?» (l'utente, 28/12/2026). Il conto della giornata istante per istante, non solo alla
// fine: le operazioni chiuse più quelle aperte al prezzo di quel momento, coi costi di andata e ritorno già tolti. Lo usano le due prove
// della Dinamica. «A casa»: la prima volta che la giornata tocca il traguardo si chiude tutto e per oggi basta; se no si arriva a sera.
import { COSTO_EUROPA } from "../src/dinamica.ts";

/** Lo 0,2% di 3.000 €, il traguardo dell'utente per la giornata. */
export const TRAGUARDO = 6;
const POSTO = 300;
export interface Aperta {
  /** da quale istante conta, e in quale è già chiusa */
  da: number;
  a: number;
  lordo: number;
  /** quanto fa a un certo istante, prima dei costi, in parti del posto */
  vale: (t: number) => number;
}
export interface Momenti {
  /** il punto più alto della giornata in euro, e quando; 0 e null se non è mai stata sopra zero */
  lordo: { euro: number; t: number | null };
  netto: { euro: number; t: number | null };
  /** com'è finita, al netto */
  fine: number;
  /** andando a casa a +0,2%, al netto */
  casa: number;
  /** a casa a +0,2%, oppure a −0,2% */
  casaDue: number;
}
export function momenti(giri: Aperta[], istanti: number): Momenti {
  const e: Momenti = { lordo: { euro: 0, t: null }, netto: { euro: 0, t: null }, fine: 0, casa: Number.NaN, casaDue: Number.NaN };
  for (let t = 0; t < istanti; t++) {
    let [lordo, n] = [0, 0];
    for (const g of giri) {
      if (g.da > t) continue;
      lordo += POSTO * (g.a <= t ? g.lordo : g.vale(t));
      n++;
    }
    const netto = lordo - POSTO * COSTO_EUROPA * n;
    if (lordo > e.lordo.euro) e.lordo = { euro: lordo, t };
    if (netto > e.netto.euro) e.netto = { euro: netto, t };
    if (e.casa !== e.casa && netto >= TRAGUARDO) e.casa = netto;
    if (e.casaDue !== e.casaDue && Math.abs(netto) >= TRAGUARDO) e.casaDue = netto;
  }
  e.fine = giri.reduce((s, g) => s + POSTO * (g.lordo - COSTO_EUROPA), 0);
  if (e.casa !== e.casa) e.casa = e.fine;
  if (e.casaDue !== e.casaDue) e.casaDue = e.fine;
  return e;
}
