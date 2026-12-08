// Il tasto «Chiudi posizioni aperte» della piattaforma. La piattaforma non chiude niente da sé: lascia una richiesta in un
// file, il desk acceso la prende al suo minuto e propone di chiudere ogni posizione, coi controlli di sempre.
// Dal vivo ogni chiusura aspetta il tuo tocco su Telegram; nella prova automatica l'utente finto approva da solo.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Una richiesta più vecchia di così non vale più: chi ha toccato il tasto non se la aspetta più. */
export const RICHIESTA_VALIDA_MS = 5 * 60_000;

export type RichiestaPresa = { stato: "nessuna" } | { stato: "valida"; chiesta: number } | { stato: "scaduta"; chiesta: number | null };

function chiestaAlle(file: string): number | null {
  try {
    const r = JSON.parse(readFileSync(file, "utf8")) as { chiesta?: unknown };
    return typeof r.chiesta === "number" && Number.isFinite(r.chiesta) ? r.chiesta : null;
  } catch {
    return null;
  }
}

/** Vale se è di adesso: non più vecchia di cinque minuti, e non dal futuro (un minuto di tolleranza tra gli orologi). */
const valida = (chiesta: number | null, adesso: number): chiesta is number => chiesta !== null && chiesta <= adesso + 60_000 && adesso - chiesta < RICHIESTA_VALIDA_MS;

/** La piattaforma lascia la richiesta. Si scrive accanto e poi si sposta: il desk non legge mai un file a metà. */
export function scriviRichiestaChiusura(file: string, adesso = Date.now()): void {
  mkdirSync(dirname(file), { recursive: true });
  const accanto = `${file}.${process.pid}.tmp`;
  writeFileSync(accanto, JSON.stringify({ chiesta: adesso, da: "piattaforma" }));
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
  const chiesta = chiestaAlle(file);
  rmSync(file, { force: true });
  return valida(chiesta, adesso) ? { stato: "valida", chiesta } : { stato: "scaduta", chiesta };
}
