// Il desk di Tokyo: lo stesso programma, con file suoi. «bun run tokyo regole», «bun run tokyo replay 2026-12-07»…
// Regole, portafoglio simulato, registro e barre stanno in posti diversi da quelli del desk di sempre: yen ed euro non si mescolano mai.
import { homedir } from "node:os";
import { join } from "node:path";
import { dirProgetto } from "./percorsi.ts";

/** I comandi che hanno senso su un secondo desk, e il file che li esegue. */
export const COMANDI_TOKYO: Record<string, string> = {
  regole: "controlla.ts",
  fonte: "fonte.ts",
  scarica: "scarica.ts",
  replay: "replay.ts",
  addestramento: "addestramento.ts",
  web: "web.ts",
  desk: "vivo.ts",
};

/** Dove vivono i file del desk di Tokyo. Chi ha già indicato un posto a mano con le variabili d'ambiente ha ragione lui. */
export function ambienteTokyo(prima: Record<string, string | undefined>, casa = homedir(), progetto = dirProgetto()): Record<string, string> {
  return {
    DESK_HOME: prima.DESK_HOME ?? join(casa, ".desk-trading-tokyo"),
    DESK_REGOLE: prima.DESK_REGOLE ?? join(progetto, "REGOLE.tokyo.md"),
    DESK_DATI: prima.DESK_DATI ?? join(progetto, "dati", "barre-tokyo"),
  };
}

export function usoTokyo(): string {
  return [
    "Uso: bun run tokyo <comando>, dove il comando è uno di questi:",
    `  ${Object.keys(COMANDI_TOKYO).join(", ")}`,
    "Fanno quello che fanno senza «tokyo» davanti, ma sui file del desk di Tokyo: REGOLE.tokyo.md, dati/barre-tokyo e ~/.desk-trading-tokyo.",
    "Accendere il desk in sottofondo (accendi, spegni, stato) vale solo per il desk di sempre: di servizio ce n'è uno.",
  ].join("\n");
}

if (import.meta.main) {
  const [comando, ...resto] = process.argv.slice(2);
  const file = comando ? COMANDI_TOKYO[comando] : undefined;
  if (!file) {
    console.error(comando ? `Non conosco «${comando}» per il desk di Tokyo.\n${usoTokyo()}` : usoTokyo());
    process.exit(1);
  }
  const figlio = Bun.spawn([process.execPath, "run", join(dirProgetto(), "src", file), ...resto], {
    env: { ...process.env, ...ambienteTokyo(process.env) },
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  process.exit(await figlio.exited);
}
