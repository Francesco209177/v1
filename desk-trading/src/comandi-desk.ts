// Caricato prima del comando vero da «bun run nasdaq …»: nei suggerimenti che compaiono a schermo i comandi
// prendono il nome del desk, così chi li copia lavora sul desk giusto e non su quello di sempre.
import { comandiDelDesk } from "./percorsi.ts";

if (process.env.DESK_NOME) {
  const sistema = (cosa: unknown): unknown => (typeof cosa === "string" ? comandiDelDesk(cosa) : cosa);
  for (const voce of ["log", "error", "warn", "info"] as const) {
    const prima = console[voce].bind(console);
    console[voce] = (...cose: unknown[]) => prima(...cose.map(sistema));
  }
  // Le domande senza a capo (il token, la chiave) passano da qui.
  const scrivi = process.stdout.write.bind(process.stdout) as (...cose: unknown[]) => boolean;
  process.stdout.write = ((pezzo: unknown, ...resto: unknown[]) => scrivi(sistema(pezzo), ...resto)) as typeof process.stdout.write;
}
