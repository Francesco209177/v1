// Il controllore: applica i limiti di REGOLE.md. È codice: nessun parere può fargli cambiare idea.
import { borsaChiusa, inIntervallo } from "./calendario.ts";
import { giornoLocale, hhmm, lunediDi, minutiLocali } from "./orologio.ts";
import type { Quantita, Regole } from "./regole.ts";
import { apre, eShort, type Movimento, type Posizione, type Preparazione, rischioA, valoreA, type Verso } from "./tipi.ts";

export interface Quadro {
  regole: Regole;
  adesso: Date;
  saldo: number;
  posizioni: Posizione[];
  movimenti: Movimento[];
  /** le preparazioni in attesa di tocco: contano come già fatte, così due sì vicini non sfondano un limite */
  preparazioni: Preparazione[];
  /** ultimo prezzo valido dei titoli in portafoglio */
  prezzi: Record<string, number>;
  fermo: boolean;
  inPausa: boolean;
  bloccati: string[];
}

export interface RichiestaIngresso {
  titolo: string;
  /** long se manca */
  verso?: Verso;
  prezzo: number;
  stop: number | null;
  importo: Quantita | null;
}

export type Verdetto =
  | { ok: true; quantita: number; importo: number; costo: number; ridotta: string | null }
  | { ok: false; codice: string; motivo: string };

const somma = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
const no = (codice: string, motivo: string): Verdetto => ({ ok: false, codice, motivo });
const soldi = (x: number) => x.toFixed(2);

export function patrimonio(q: Pick<Quadro, "saldo" | "posizioni" | "prezzi">): number {
  return q.saldo + somma(q.posizioni.map((p) => valoreA(p, q.prezzi[p.titolo] ?? p.prezzoCarico)));
}

export const valoreDi = (x: Quantita, base: number): number => (x.percento ? x.valore * base : x.valore);

/** Le perdite già incassate tra due giorni di borsa (estremi compresi). I guadagni non allargano il budget. */
export function perditeRealizzate(movimenti: Movimento[], fuso: string, da: string, a: string): number {
  const netto = somma(
    movimenti
      .filter((m) => m.risultato !== null && giornoLocale(m.ts, fuso) >= da && giornoLocale(m.ts, fuso) <= a)
      .map((m) => m.risultato!),
  );
  return Math.max(0, -netto);
}

/** Quello che possono ancora costare le posizioni aperte e le proposte in attesa, se vanno tutte a stop. */
export function rischioAperto(posizioni: Posizione[], preparazioni: Preparazione[]): number {
  const aperte = posizioni.map((p) => rischioA(p, p.prezzoCarico, p.stop));
  const inAttesa = preparazioni.filter(apre).map((p) => rischioA(p, p.prezzo, p.stop));
  return somma(aperte) + somma(inAttesa);
}

export function ingressiDelGiorno(q: Quadro): number {
  const { fuso } = q.regole.orari;
  const oggi = giornoLocale(q.adesso, fuso);
  const fatti = q.movimenti.filter((m) => apre(m) && giornoLocale(m.ts, fuso) === oggi).length;
  return fatti + q.preparazioni.filter(apre).length;
}

export function verificaIngresso(r: RichiestaIngresso, q: Quadro): Verdetto {
  const { limiti, orari, titoli } = q.regole;
  const oggi = giornoLocale(q.adesso, orari.fuso);
  const ora = minutiLocali(q.adesso, orari.fuso);

  if (!titoli.includes(r.titolo)) return no("elenco", `${r.titolo} non è nell'elenco dei titoli di REGOLE.md`);
  if (q.bloccati.includes(r.titolo)) return no("bloccato", `${r.titolo} è bloccato dopo un esito incerto: decidi tu con /sblocca ${r.titolo}`);
  if (q.fermo) return no("stop", "/stop è attivo: niente operazioni nuove finché non scrivi /riprendi");
  if (q.inPausa) return no("silenzio", `non rispondi da più di ${limiti.silenzioMinuti} minuti: niente operazioni nuove finché non scrivi /riprendi`);
  const chiusa = borsaChiusa(oggi, orari.borsa);
  if (chiusa) return no("orari", `oggi la borsa è chiusa (${chiusa})`);
  if (ora < orari.apertura || ora >= orari.chiusura) {
    return no("orari", `fuori dagli orari di REGOLE.md (${hhmm(orari.apertura)}–${hhmm(orari.chiusura)})`);
  }
  if (inIntervallo(ora, orari.intervallo)) {
    return no("orari", `la borsa è nell'intervallo di metà seduta (${hhmm(orari.intervallo!.da)}–${hhmm(orari.intervallo!.a)}): non si scambia`);
  }
  if (q.posizioni.some((p) => p.titolo === r.titolo)) return no("doppia", `c'è già una posizione aperta su ${r.titolo}`);
  if (q.preparazioni.some((p) => p.titolo === r.titolo)) return no("doppia", `c'è già una proposta in attesa su ${r.titolo}`);
  if (!(r.prezzo > 0)) return no("prezzo", "il prezzo non è valido");
  // Lo stop sta dalla parte in cui si perde: sotto il prezzo per un long, sopra per uno short.
  const short = eShort(r);
  if (r.stop === null || !(r.stop > 0) || !(short ? r.stop > r.prezzo : r.stop < r.prezzo)) {
    return no("stop_regola", `lo stop della regola non si può calcolare o non sta ${short ? "sopra" : "sotto"} il prezzo: senza non so quanto può costare l'operazione`);
  }

  const aperte = q.posizioni.length + q.preparazioni.filter(apre).length;
  if (aperte >= limiti.posizioniAperte) return no("posizioni", `ci sono già ${aperte} posizioni aperte o in attesa (limite ${limiti.posizioniAperte})`);
  const oggiFatte = ingressiDelGiorno(q);
  if (oggiFatte >= limiti.operazioniGiorno) return no("operazioni", `oggi ci sono già ${oggiFatte} operazioni (limite ${limiti.operazioniGiorno})`);

  const base = patrimonio(q);
  const tettoGiorno = valoreDi(limiti.perditaGiorno, base);
  const tettoSettimana = valoreDi(limiti.perditaSettimana, base);
  const perseOggi = perditeRealizzate(q.movimenti, orari.fuso, oggi, oggi);
  const perseSettimana = perditeRealizzate(q.movimenti, orari.fuso, lunediDi(oggi), oggi);
  if (perseOggi >= tettoGiorno) {
    return no("tetto_giorno", `tetto del giorno raggiunto (perse ${soldi(perseOggi)} su ${soldi(tettoGiorno)}): nessuna operazione nuova fino a domani`);
  }
  if (perseSettimana >= tettoSettimana) {
    return no("tetto_settimana", `tetto della settimana raggiunto (perse ${soldi(perseSettimana)} su ${soldi(tettoSettimana)}): nessuna operazione nuova fino a lunedì`);
  }

  // La quantità è la più grande che sta dentro tutti i limiti: mai di più.
  const rischio = short ? r.stop - r.prezzo : r.prezzo - r.stop;
  const impegnato = somma(q.preparazioni.filter(apre).map((p) => p.quantita * p.prezzo));
  const tetti: [string, number][] = [
    ["costo massimo di un'operazione", Math.floor(valoreDi(limiti.costoOperazione, base) / rischio + 1e-9)],
    ["peso massimo di una posizione", Math.floor(valoreDi(limiti.pesoPosizione, base) / r.prezzo + 1e-9)],
    ["saldo disponibile", Math.floor((q.saldo - impegnato) / r.prezzo + 1e-9)],
  ];
  const chiesta = r.importo ? Math.floor(valoreDi(r.importo, base) / r.prezzo + 1e-9) : Infinity;
  const [stretto, massima] = tetti.reduce((a, b) => (b[1] < a[1] ? b : a));
  const quantita = Math.min(chiesta, massima);
  if (quantita < 1) {
    const colpa = massima < 1 ? stretto : "importo della regola";
    return no("dimensione", `nemmeno un pezzo di ${r.titolo} a ${soldi(r.prezzo)} sta dentro: ${colpa}`);
  }
  const costo = quantita * rischio;

  const inGioco = rischioAperto(q.posizioni, q.preparazioni);
  if (perseOggi + inGioco + costo > tettoGiorno + 1e-9) {
    return no(
      "budget_giorno",
      `budget del giorno: perdite ${soldi(perseOggi)} + posizioni aperte ${soldi(inGioco)} + questa ${soldi(costo)} supererebbero il tetto di ${soldi(tettoGiorno)}`,
    );
  }
  if (perseSettimana + inGioco + costo > tettoSettimana + 1e-9) {
    return no(
      "budget_settimana",
      `budget della settimana: perdite ${soldi(perseSettimana)} + posizioni aperte ${soldi(inGioco)} + questa ${soldi(costo)} supererebbero il tetto di ${soldi(tettoSettimana)}`,
    );
  }

  const ridotta = Number.isFinite(chiesta) && quantita < chiesta ? `ridotta da ${chiesta} a ${quantita} pezzi per il limite «${stretto}»` : null;
  return { ok: true, quantita, importo: quantita * r.prezzo, costo, ridotta };
}

/** Un'uscita riduce il rischio: passa sempre, purché chiuda solo quello che c'è e il titolo non sia bloccato. */
export function verificaUscita(r: { titolo: string; quantita: number; prezzo: number }, q: Quadro): Verdetto {
  if (q.bloccati.includes(r.titolo)) return no("bloccato", `${r.titolo} è bloccato dopo un esito incerto: decidi tu con /sblocca ${r.titolo}`);
  const pos = q.posizioni.find((p) => p.titolo === r.titolo);
  const inUscita = somma(q.preparazioni.filter((p) => !apre(p) && p.titolo === r.titolo).map((p) => p.quantita));
  const disponibile = (pos?.quantita ?? 0) - inUscita;
  if (r.quantita < 1 || r.quantita > disponibile) {
    return no("scoperto", `su ${r.titolo} si possono ${pos && eShort(pos) ? "ricomprare" : "vendere"} al massimo ${disponibile} pezzi: si chiude solo quello che c'è`);
  }
  if (!(r.prezzo > 0)) return no("prezzo", "il prezzo non è valido");
  return { ok: true, quantita: r.quantita, importo: r.quantita * r.prezzo, costo: 0, ridotta: null };
}
