// Il desk del Nasdaq: lo stesso programma, con file e bot suoi. «bun run nasdaq regole», «bun run nasdaq automatico»…
// Regole, segreti (un altro bot di Telegram), portafoglio simulato, registro e barre stanno in posti diversi da quelli
// del desk di sempre: dollari ed euro non si mescolano mai, e i due desk possono restare accesi insieme.
import { homedir } from "node:os";
import { join } from "node:path";
import { dirProgetto } from "./percorsi.ts";

/** I comandi che hanno senso su questo desk: il file che li esegue e, se servono, le sue prime parole. */
export const COMANDI_NASDAQ: Record<string, string[]> = {
  regole: ["controlla.ts"],
  token: ["segreti.ts", "token"],
  chat: ["segreti.ts", "chat"],
  prova: ["prova.ts"],
  fonte: ["fonte.ts"],
  scarica: ["scarica.ts"],
  replay: ["replay.ts"],
  sera: ["sera.ts"],
  storico: ["storico.ts"],
  addestramento: ["addestramento.ts"],
  web: ["web.ts"],
  automatico: ["automatico.ts"],
  desk: ["vivo.ts"],
};

/** Dove vivono i file del desk del Nasdaq. Chi ha già indicato un posto a mano con le variabili d'ambiente ha ragione lui. */
export function ambienteNasdaq(prima: Record<string, string | undefined>, casa = homedir(), progetto = dirProgetto()): Record<string, string> {
  return {
    DESK_NOME: "nasdaq",
    DESK_HOME: prima.DESK_HOME ?? join(casa, ".desk-trading-nasdaq"),
    DESK_REGOLE: prima.DESK_REGOLE ?? join(progetto, "REGOLE.nasdaq.md"),
    DESK_DATI: prima.DESK_DATI ?? join(progetto, "dati", "barre-nasdaq"),
  };
}

export function usoNasdaq(): string {
  return [
    "Uso: bun run nasdaq <comando>, dove il comando è uno di questi:",
    `  ${Object.keys(COMANDI_NASDAQ).join(", ")}`,
    "Fanno quello che fanno senza «nasdaq» davanti, ma sui file del desk del Nasdaq: REGOLE.nasdaq.md, dati/barre-nasdaq e ~/.desk-trading-nasdaq (lì stanno anche il token del suo bot e la sua chat).",
    "«token» salva il token del bot di questo desk (lo chiede senza mostrarlo), «chat» ritrova la tua chat con quel bot.",
    "Accendere il desk in sottofondo (accendi, spegni, stato) vale solo per il desk di sempre: di servizio ce n'è uno.",
  ].join("\n");
}

if (import.meta.main) {
  const [comando, ...resto] = process.argv.slice(2);
  const voce = comando ? COMANDI_NASDAQ[comando] : undefined;
  if (!voce) {
    console.error(comando ? `Non conosco «${comando}» per il desk del Nasdaq.\n${usoNasdaq()}` : usoNasdaq());
    process.exit(1);
  }
  const [file, ...prime] = voce as [string, ...string[]];
  const sorgenti = join(dirProgetto(), "src");
  const figlio = Bun.spawn([process.execPath, "run", "--preload", join(sorgenti, "comandi-desk.ts"), join(sorgenti, file), ...prime, ...resto], {
    env: { ...process.env, ...ambienteNasdaq(process.env) },
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  // Ctrl-C arriva anche al comando vero: è lui che chiude in ordine, qui si aspetta soltanto.
  process.on("SIGINT", () => {});
  process.exit(await figlio.exited);
}
