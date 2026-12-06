// «bun run scarica»: prende dalla fonte indicata le barre da un minuto delle settimane passate e le mette in dati/barre.
// Servono a replay e addestramento. Una settimana già salvata non si riscarica, tranne con --forza.
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fonteDalVivo, salvaCodaDiIeri } from "./fonte.ts";
import { aggiungiGiorni, giornoLocale, istante, lunediDi } from "./orologio.ts";
import { dirBarre } from "./percorsi.ts";
import { ErroreFonte, type FonteConStorico, salvaBarre } from "./prezzi.ts";
import type { Regole } from "./regole.ts";
import { argomento, regoleOppureEsci } from "./replay.ts";

export interface OpzioniScarica {
  fonte: FonteConStorico;
  regole: Regole;
  cartella: string;
  adesso: Date;
  /** un lunedì: solo quella settimana. Senza: tutte quelle che la fonte rende disponibili. */
  settimana?: string;
  forza?: boolean;
  di?: (riga: string) => void;
}

export interface EsitoScarica {
  /** file di settimana scritti */
  scritte: number;
  /** settimane lasciate stare perché c'erano già */
  saltate: number;
  /** titoli per cui la fonte non ha dato niente, o ha dato errore */
  vuoti: string[];
  /** tra quelli, i titoli di cui si sono salvati almeno gli ultimi minuti dell'ultima seduta, presi dal vivo */
  code?: string[];
}

/** I lunedì delle settimane da guardare, dal più vecchio. */
function settimaneDa(o: OpzioniScarica): string[] {
  const { fuso } = o.regole.orari;
  if (o.settimana) return [lunediDi(o.settimana)];
  const ultimo = lunediDi(giornoLocale(o.adesso, fuso));
  const primo = lunediDi(giornoLocale(+o.adesso - o.fonte.giorniDiStorico * 86_400_000, fuso));
  const lista: string[] = [];
  for (let l = primo; l <= ultimo; l = aggiungiGiorni(l, 7)) lista.push(l);
  return lista;
}

/** Quanti titoli si scaricano insieme: lo storico al minuto di un titolo americano pesa qualche megabyte a richiesta. */
const TITOLI_INSIEME = 3;

export async function scarica(o: OpzioniScarica): Promise<EsitoScarica> {
  const di = o.di ?? (() => {});
  const { fuso } = o.regole.orari;
  const questa = lunediDi(giornoLocale(o.adesso, fuso));
  const esito: EsitoScarica = { scritte: 0, saltate: 0, vuoti: [] };
  // Dove lo storico manca si prova ancora a prendere gli ultimi minuti dal vivo: la riga del «non c'è» si dice solo se va male anche lì.
  const nonCe = new Map<string, string>();

  /** Un titolo: la riga da dire, e se è rimasto senza niente. */
  const uno = async (titolo: string): Promise<{ riga: string; vuoto: boolean }> => {
    const file = (lunedi: string) => join(o.cartella, lunedi, `${titolo}.json`);
    // La settimana in corso non è mai finita: si aggiorna sempre, senza perdere quello che c'è.
    const mancano = settimaneDa(o).filter((l) => o.forza || l === questa || !existsSync(file(l)));
    esito.saltate += settimaneDa(o).length - mancano.length;
    if (!mancano.length) return { riga: `${titolo}: c'è già tutto.`, vuoto: false };
    try {
      const da = istante(mancano[0]!, 0, fuso);
      const a = new Date(Math.min(+istante(aggiungiGiorni(mancano.at(-1)!, 7), 0, fuso), +o.adesso));
      const barre = (await o.fonte.storico(titolo, da, a)).filter((b) => mancano.includes(lunediDi(giornoLocale(b.t, fuso))));
      if (!barre.length) {
        return { riga: `${titolo}: la fonte non ha dato nessuna barra da un minuto per ${mancano.length === 1 ? `la settimana del ${mancano[0]}` : `le settimane dal ${mancano[0]} al ${mancano.at(-1)}`}.`, vuoto: true };
      }
      const trovate = [...new Set(barre.map((b) => lunediDi(giornoLocale(b.t, fuso))))].sort();
      // Con --forza la settimana si rifà da capo; altrimenti le barre nuove si aggiungono a quelle salvate.
      if (o.forza) for (const l of trovate) rmSync(file(l), { force: true });
      salvaBarre(o.cartella, titolo, barre, fuso);
      esito.scritte += trovate.length;
      const giornate = new Set(barre.map((b) => giornoLocale(b.t, fuso))).size;
      return { riga: `${titolo}: ${barre.length} barre, ${giornate} ${giornate === 1 ? "giornata" : "giornate"}, dal ${giornoLocale(barre[0]!.t, fuso)} al ${giornoLocale(barre.at(-1)!.t, fuso)}.`, vuoto: false };
    } catch (e) {
      const perche = e instanceof ErroreFonte ? e.message : "errore imprevisto";
      // Certi errori della fonte portano già il titolo davanti: non si ripete.
      return { riga: `${perche.startsWith(`${titolo}:`) ? "" : `${titolo}: `}${perche}.`, vuoto: true };
    }
  };

  const { titoli } = o.regole;
  for (let i = 0; i < titoli.length; i += TITOLI_INSIEME) {
    const gruppo = titoli.slice(i, i + TITOLI_INSIEME);
    const fatti = await Promise.all(gruppo.map(uno));
    fatti.forEach(({ riga, vuoto }, n) => {
      const titolo = gruppo[n]!;
      if (!vuoto) return di(riga);
      esito.vuoti.push(titolo);
      if (o.settimana) di(riga);
      else nonCe.set(titolo, riga);
    });
  }
  // Dove lo storico non c'è: almeno gli ultimi minuti dell'ultima seduta finita, se la fonte dal vivo li ha ancora.
  if (!o.settimana) {
    for (const titolo of esito.vuoti) {
      const riga = await salvaCodaDiIeri(o.fonte, titolo, { cartella: o.cartella, fuso, borsa: o.regole.orari.borsa }, o.adesso);
      di(riga ?? nonCe.get(titolo)!);
      if (riga) (esito.code ??= []).push(titolo);
    }
  }
  return esito;
}

if (import.meta.main) {
  const settimana = argomento("settimana");
  if (settimana !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(settimana)) {
    console.error("Uso: bun run scarica [--settimana AAAA-MM-GG] [--forza]");
    process.exit(1);
  }
  const regole = regoleOppureEsci();
  try {
    const fonte = fonteDalVivo();
    console.log(`Scarico da ${fonte.nome} le barre da un minuto dei titoli di REGOLE.md in ${dirBarre()}…\n`);
    const esito = await scarica({ fonte, regole, cartella: dirBarre(), adesso: new Date(), settimana, forza: process.argv.includes("--forza"), di: (riga) => console.log(riga) });
    console.log(`\nFatto: ${esito.scritte} file di settimana scritti, ${esito.saltate} già presenti e lasciati stare.`);
    if (esito.vuoti.length) {
      const quali = esito.vuoti.length === regole.titoli.length && esito.vuoti.length > 5 ? `tutti e ${esito.vuoti.length} i titoli` : esito.vuoti.join(", ");
      console.log(`Le settimane passate la fonte non le ha per ${quali}: lì replay e addestramento non possono girare finché le giornate non le salva il desk dal vivo, una al giorno.`);
      const tutteLeCode = esito.vuoti.every((t) => esito.code?.includes(t));
      if (tutteLeCode) console.log("Per partire dal vivo però basta così: di ogni titolo ho salvato gli ultimi minuti dell'ultima seduta, quindi la «chiusura di ieri» c'è.");
      else {
        const senzaNiente = esito.vuoti.filter((t) => !esito.code?.includes(t));
        if (esito.code?.length) console.log(`Per partire dal vivo: degli altri ho salvato gli ultimi minuti dell'ultima seduta, ma di ${senzaNiente.join(", ")} la fonte non ha dato niente. Lì le regole che partono dalla chiusura di ieri restano mute; se «bun run fonte» dice che la sigla non c'è, toglila da REGOLE.md.`);
        process.exit(1);
      }
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : "errore imprevisto");
    process.exit(1);
  }
}
