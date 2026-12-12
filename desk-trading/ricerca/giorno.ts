// Il giorno da guardare quando sulla riga di comando non c'è una data. NON fa parte del desk.
import { type Borsa, borsaChiusa } from "../src/calendario.ts";
import { sedutaPrima } from "../src/fonte.ts";
import { giornoLocale } from "../src/orologio.ts";

/**
 * Oggi; ma se oggi la borsa è chiusa (sabato, domenica, una festa) l'ultima seduta, così il riepilogo lanciato nel
 * fine settimana guarda venerdì e non un giorno vuoto. «nota» dice il perché, da stampare; null se è proprio oggi.
 */
export function giornoDaGuardare(fuso: string, borsa: Borsa, adesso: Date | number = Date.now()): { giorno: string; nota: string | null } {
  const oggi = giornoLocale(adesso, fuso);
  const chiusa = borsaChiusa(oggi, borsa);
  if (!chiusa) return { giorno: oggi, nota: null };
  const giorno = sedutaPrima(oggi, borsa);
  return { giorno, nota: `Oggi (${oggi}) la borsa è chiusa (${chiusa}): guardo l'ultima seduta, il ${giorno}.` };
}
