// Il tasto «Chiudi posizioni aperte» della piattaforma, e i tasti «Chiudi» del sito. Nessuno dei due chiude niente da sé:
// lasciano una richiesta in un file, il desk acceso la prende al suo minuto e propone di chiudere tutte le posizioni, o
// quella sola che hai chiesto, coi controlli di sempre.
// Dal vivo ogni chiusura aspetta il tuo tocco su Telegram; nella prova automatica l'utente finto approva da solo.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Una richiesta più vecchia di così non vale più: chi ha toccato il tasto non se la aspetta più. */
export const RICHIESTA_VALIDA_MS = 5 * 60_000;

/** Chi l'ha chiesta, e se è per un titolo solo: senza titolo vuol dire tutte. */
export interface Chi {
  da: "piattaforma" | "sito";
  titolo: string | null;
}

export type RichiestaPresa = { stato: "nessuna" } | ({ stato: "valida"; chiesta: number } & Chi) | ({ stato: "scaduta"; chiesta: number | null } & Chi);

const TITOLO = /^[A-Z0-9][A-Z0-9.^=_-]{0,19}$/;

/** Un titolo come li scrive il desk (ENI.MI, AAPL, BRK-B): niente spazi, niente percorsi, niente minuscole. */
export const titoloValido = (titolo: string): boolean => TITOLO.test(titolo);

function letta(file: string): { chiesta: number | null } & Chi {
  try {
    const r = JSON.parse(readFileSync(file, "utf8")) as { chiesta?: unknown; da?: unknown; titolo?: unknown };
    return {
      chiesta: typeof r.chiesta === "number" && Number.isFinite(r.chiesta) ? r.chiesta : null,
      da: r.da === "sito" ? "sito" : "piattaforma",
      titolo: typeof r.titolo === "string" && TITOLO.test(r.titolo) ? r.titolo : null,
    };
  } catch {
    return { chiesta: null, da: "piattaforma", titolo: null };
  }
}

const chiestaAlle = (file: string) => letta(file).chiesta;

/** Vale se è di adesso: non più vecchia di cinque minuti, e non dal futuro (un minuto di tolleranza tra gli orologi). */
const valida = (chiesta: number | null, adesso: number): chiesta is number => chiesta !== null && chiesta <= adesso + 60_000 && adesso - chiesta < RICHIESTA_VALIDA_MS;

/** La piattaforma lascia la richiesta. Si scrive accanto e poi si sposta: il desk non legge mai un file a metà. */
export function scriviRichiestaChiusura(file: string, adesso = Date.now(), chi: Partial<Chi> = {}): void {
  if (chi.titolo && !TITOLO.test(chi.titolo)) throw new Error("titolo non valido");
  mkdirSync(dirname(file), { recursive: true });
  const accanto = `${file}.${process.pid}.tmp`;
  writeFileSync(accanto, JSON.stringify({ chiesta: adesso, da: chi.da ?? "piattaforma", ...(chi.titolo ? { titolo: chi.titolo } : {}) }));
  renameSync(accanto, file);
}

/** L'ora della richiesta che il desk non ha ancora preso, se è ancora valida; null altrimenti. */
export function richiestaInAttesa(file: string, adesso = Date.now()): number | null {
  if (!existsSync(file)) return null;
  const chiesta = chiestaAlle(file);
  return valida(chiesta, adesso) ? chiesta : null;
}

/** Il desk prende la richiesta: il file si toglie subito, così ogni tocco del tasto vale una volta sola. */
export function prendiRichiestaChiusura(file: string, adesso = Date.now()): RichiestaPresa {
  if (!existsSync(file)) return { stato: "nessuna" };
  const { chiesta, da, titolo } = letta(file);
  rmSync(file, { force: true });
  return valida(chiesta, adesso) ? { stato: "valida", chiesta, da, titolo } : { stato: "scaduta", chiesta, da, titolo };
}
