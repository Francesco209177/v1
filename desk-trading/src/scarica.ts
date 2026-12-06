// «bun run scarica»: prende dalla fonte indicata le barre da un minuto delle settimane passate e le mette in dati/barre.
// Servono a replay e addestramento. Una settimana già salvata non si riscarica, tranne con --forza.
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fonteDalVivo } from "./fonte.ts";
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

export async function scarica(o: OpzioniScarica): Promise<EsitoScarica> {
  const di = o.di ?? (() => {});
  const { fuso } = o.regole.orari;
  const questa = lunediDi(giornoLocale(o.adesso, fuso));
  const esito: EsitoScarica = { scritte: 0, saltate: 0, vuoti: [] };
  for (const titolo of o.regole.titoli) {
    const file = (lunedi: string) => join(o.cartella, lunedi, `${titolo}.json`);
    // La settimana in corso non è mai finita: si aggiorna sempre, senza perdere quello che c'è.
    const mancano = settimaneDa(o).filter((l) => o.forza || l === questa || !existsSync(file(l)));
    esito.saltate += settimaneDa(o).length - mancano.length;
    if (!mancano.length) {
      di(`${titolo}: c'è già tutto.`);
      continue;
    }
    try {
      const da = istante(mancano[0]!, 0, fuso);
      const a = new Date(Math.min(+istante(aggiungiGiorni(mancano.at(-1)!, 7), 0, fuso), +o.adesso));
      const barre = (await o.fonte.storico(titolo, da, a)).filter((b) => mancano.includes(lunediDi(giornoLocale(b.t, fuso))));
      if (!barre.length) {
        esito.vuoti.push(titolo);
        di(`${titolo}: la fonte non ha dato nessuna barra da un minuto per ${mancano.length === 1 ? `la settimana del ${mancano[0]}` : `le settimane dal ${mancano[0]} al ${mancano.at(-1)}`}.`);
        continue;
      }
      const trovate = [...new Set(barre.map((b) => lunediDi(giornoLocale(b.t, fuso))))].sort();
      // Con --forza la settimana si rifà da capo; altrimenti le barre nuove si aggiungono a quelle salvate.
      if (o.forza) for (const l of trovate) rmSync(file(l), { force: true });
      salvaBarre(o.cartella, titolo, barre, fuso);
      esito.scritte += trovate.length;
      const giornate = new Set(barre.map((b) => giornoLocale(b.t, fuso))).size;
      di(`${titolo}: ${barre.length} barre, ${giornate} ${giornate === 1 ? "giornata" : "giornate"}, dal ${giornoLocale(barre[0]!.t, fuso)} al ${giornoLocale(barre.at(-1)!.t, fuso)}.`);
    } catch (e) {
      esito.vuoti.push(titolo);
      di(`${titolo}: ${e instanceof ErroreFonte ? e.message : "errore imprevisto"}.`);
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
      console.log(`Senza barre: ${esito.vuoti.join(", ")}. Su questi titoli replay e addestramento non possono girare finché le giornate non le salva il desk dal vivo, una al giorno.`);
      process.exit(1);
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : "errore imprevisto");
    process.exit(1);
  }
}
