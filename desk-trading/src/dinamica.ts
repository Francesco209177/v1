// La strategia dinamica di Milano e della Germania, come l'ha dettata l'utente il 28/12/2026. SIMULAZIONE SPERIMENTALE.
//
//   entra    tutto il giorno, dalle 09:05 alle 17:00, long e short nel verso del movimento: almeno 0,75% da ieri, almeno 0,5% tra massimo
//            e minimo degli ultimi 5 minuti (e nello stesso verso), volume di quei 5 minuti almeno 1,5 volte il solito a quell'ora
//   sceglie  con più azioni che del posto, quella che si è mossa di più negli ultimi 5 minuti; si può rientrare subito
//   esce     a +0,2%, a −0,4%, dopo 20 minuti, o se il mercato va contro dello 0,1% in 3 minuti; alle 17:15 il desk chiude tutto
//   quanto   4 posizioni, il 10% del capitale l'una
//
// «Il mercato» qui è la media delle azioni che il desk segue (paniere): la fonte dà il DAX e il FTSE MIB con un quarto d'ora di ritardo, e per
// un'uscita sui 3 minuti non servirebbero.
import type { Uscita } from "../ricerca/candidate.ts";
import type { Regole } from "./regole.ts";
import type { Barra } from "./tipi.ts";

export const DINAMICA = "dinamica";
export const DINAMICA_POSTI = 4;
export const DINAMICA_PESO = "10%";
/** Largo apposta: a fermarla devono essere i posti e i limiti di perdita, non il numero di operazioni. */
export const DINAMICA_OPERAZIONI = 200;
/** Andata e ritorno, come d'accordo con l'utente: serve a mostrare il netto accanto al lordo. */
export const COSTO_EUROPA = 0.001;
/** I numeri della regola, uguali nel desk e nella prova sul passato (ricerca/dinamica-europa.ts). */
export const NUMERI = { ieri: 0.0075, minuti: 5, ampiezza: 0.005, volume: 1.5, ultima: 480, guadagno: 0.002, perdita: 0.004, tempo: 20, mercato: 0.001, mercatoMinuti: 3 };

export const DINAMICA_SCELTA = { ingresso: DINAMICA, uscita: "D20", modo: "insieme" } as const;
export const DINAMICA_IDEA =
  "Dinamica: tutto il giorno segue le azioni oltre lo 0,75% da ieri che negli ultimi 5 minuti si sono mosse almeno dello 0,5%, con volume almeno 1,5 volte il solito; prende la più mossa. 4 posizioni, 10% del capitale l'una.";
export const DINAMICA_USCITA_IDEA = "obiettivo 0,2%, stop 0,4%, fuori dopo 20 minuti o se il mercato va contro dello 0,1% in 3 minuti";

const quando = `minuti_da_apertura >= ${NUMERI.minuti} e minuti_da_apertura < ${NUMERI.ultima}`;
const vivace = `ampiezza(${NUMERI.minuti}) >= ${NUMERI.ampiezza} e volume_relativo(${NUMERI.minuti}) >= ${NUMERI.volume}`;
export const DINAMICA_INGRESSO = {
  nome: DINAMICA,
  idea: DINAMICA_IDEA,
  long: `${quando} e chiusura >= chiusura_ieri * ${1 + NUMERI.ieri} e variazione(${NUMERI.minuti}) > 0 e ${vivace}`,
  short: `${quando} e chiusura <= chiusura_ieri * ${1 - NUMERI.ieri} e variazione(${NUMERI.minuti}) < 0 e ${vivace}`,
};
export const DINAMICA_USCITA: Uscita = {
  codice: DINAMICA_SCELTA.uscita,
  nome: DINAMICA_USCITA_IDEA,
  obiettivoLong: String(1 + NUMERI.guadagno),
  obiettivoShort: String(1 - NUMERI.guadagno),
  stopLong: String(1 - NUMERI.perdita),
  stopShort: String(1 + NUMERI.perdita),
  minuti: null,
  seLong: `minuti_in_posizione >= ${NUMERI.tempo} o paniere(${NUMERI.mercatoMinuti}) <= -${NUMERI.mercato}`,
  seShort: `minuti_in_posizione >= ${NUMERI.tempo} o paniere(${NUMERI.mercatoMinuti}) >= ${NUMERI.mercato}`,
};

export const regolaDinamica = (nome: string): boolean => nome === `${DINAMICA}-long` || nome === `${DINAMICA}-short`;
export const usaDinamica = (r: Regole): boolean => r.regole.length === 2 && r.regole.every((x) => regolaDinamica(x.nome));

const MINUTO = 60_000;
/**
 * Quanto si è mosso in media il mercato negli ultimi minuti, fino al minuto «t» compreso: la media delle azioni del desk, contando ferma
 * chi non ha scambiato. null se di più di metà non si sa il prezzo di adesso e quello di prima, tutti e due di oggi.
 */
export function paniere(barre: Iterable<Barra[]>, inizioGiorno: number): (t: number, minuti: number) => number | null {
  const oggi = [...barre].map((b) => b.filter((x) => x.t >= inizioGiorno));
  const fino = (b: Barra[], t: number): number | null => {
    for (let k = b.length - 1; k >= 0; k--) if (b[k]!.t <= t) return b[k]!.c;
    return null;
  };
  return (t, minuti) => {
    let [somma, n] = [0, 0];
    for (const b of oggi) {
      const [ora, prima] = [fino(b, t), fino(b, t - minuti * MINUTO)];
      if (ora === null || prima === null) continue;
      somma += ora / prima - 1;
      n++;
    }
    return n && n * 2 >= oggi.length ? somma / n : null;
  };
}
