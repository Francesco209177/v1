// Il servizio su Linux: il desk parte da solo all'accensione del computer (systemd dell'utente). bun run accendi | spegni | stato
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { dirProgetto } from "./percorsi.ts";

const NOME = "desk-trading.service";
/** Le variabili che, se impostate quando si accende, valgono anche per il servizio. Mai segreti: quelli stanno nel loro file. */
const VARIABILI = ["DESK_HOME", "DESK_REGOLE", "DESK_DATI", "DESK_MODELLO", "DESK_TEMPO_GESTORE_SEC"];

export interface Eseguito {
  codice: number;
  uscita: string;
}
/** Lancia un comando di sistema e ne restituisce codice e testo. Nei test è finto. */
export type Esegui = (comando: string[]) => Eseguito;

export const eseguiVero: Esegui = (comando) => {
  try {
    const p = Bun.spawnSync(comando, { stdout: "pipe", stderr: "pipe" });
    return { codice: p.exitCode, uscita: `${p.stdout.toString()}${p.stderr.toString()}`.trim() };
  } catch {
    return { codice: 127, uscita: `non trovo il comando ${comando[0]}` };
  }
};

export const fileUnita = (ambiente: Record<string, string | undefined> = process.env): string =>
  join(ambiente.XDG_CONFIG_HOME || join(homedir(), ".config"), "systemd", "user", NOME);

/** Nei file di systemd «%» introduce una variabile sua e le virgolette chiudono il valore. */
export const pulito = (testo: string) => testo.replaceAll("%", "%%").replaceAll('"', '\\"');

export interface DatiUnita {
  /** il percorso completo di bun */
  bun: string;
  progetto: string;
  /** dove il servizio cerca `claude` e gli altri comandi */
  percorso: string;
  variabili?: Record<string, string>;
}

/** Quello che cambia da un servizio all'altro: cosa lancia e come si presenta. */
export interface Unita {
  /** la riga di commento in cima: chi l'ha scritto e come si cambia */
  nota: string;
  descrizione: string;
  /** quello che viene dopo «bun run» */
  comando: string;
  /**
   * Senza limite systemd riprova per sempre, ogni «attesaSec» secondi: serve a chi all'accensione del computer può
   * trovare la rete non ancora pronta. Col limite, cinque partenze fallite in dieci minuti e si ferma.
   */
  senzaLimite?: boolean;
  attesaSec?: number;
}

export function testoServizio(d: DatiUnita, u: Unita): string {
  return [
    `# ${u.nota}`,
    "[Unit]",
    `Description=${u.descrizione}`,
    ...(u.senzaLimite
      ? ["StartLimitIntervalSec=0"]
      : [
          // Cinque partenze fallite in dieci minuti e systemd si ferma: di solito manca qualcosa in REGOLE.md o nei segreti.
          "StartLimitIntervalSec=600",
          "StartLimitBurst=5",
        ]),
    "",
    "[Service]",
    "Type=simple",
    `WorkingDirectory=${d.progetto.replaceAll("%", "%%")}`,
    `ExecStart="${pulito(d.bun)}" run ${u.comando}`,
    `Environment="PATH=${pulito(d.percorso)}"`,
    ...Object.entries(d.variabili ?? {}).map(([nome, valore]) => `Environment="${nome}=${pulito(valore)}"`),
    "Restart=on-failure",
    `RestartSec=${u.attesaSec ?? 60}`,
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

export function testoUnita(d: DatiUnita): string {
  return testoServizio(d, {
    nota: "Scritto da «bun run accendi». Per cambiarlo: «bun run spegni», poi di nuovo «bun run accendi».",
    descrizione: "Desk di trading simulato (solo portafoglio simulato, nessun conto)",
    comando: "src/vivo.ts",
  });
}

/** Le cartelle dove un servizio cerca bun, claude e i comandi di sistema. */
export function percorsoServizio(s: Pick<Sistema, "bun" | "dove">): string {
  const claude = s.dove("claude");
  const cartelle = [dirname(s.bun), claude ? dirname(claude) : null, "/usr/local/bin", "/usr/bin", "/bin"].filter((c): c is string => Boolean(c));
  return [...new Set(cartelle)].join(delimiter);
}

/** Le variabili del desk impostate adesso, da portare nel servizio. Mai segreti. */
export const variabiliServizio = (ambiente: Record<string, string | undefined>): Record<string, string> =>
  Object.fromEntries(VARIABILI.filter((v) => ambiente[v]).map((v) => [v, ambiente[v]!]));

export interface Sistema {
  piattaforma: string;
  ambiente: Record<string, string | undefined>;
  /** dov'è un comando, o null se non c'è */
  dove: (comando: string) => string | null;
  esegui: Esegui;
  bun: string;
  progetto: string;
  di: (riga: string) => void;
}

export const sistemaVero = (): Sistema => ({
  piattaforma: process.platform,
  ambiente: process.env,
  dove: (comando) => Bun.which(comando),
  esegui: eseguiVero,
  bun: process.execPath,
  progetto: dirProgetto(),
  di: (riga) => console.log(riga),
});

export const sc = (...argomenti: string[]) => ["systemctl", "--user", ...argomenti];

/** Senza systemd dell'utente non c'è servizio: lo dice e spiega come accendere a mano. */
function pronto(s: Sistema): boolean {
  if (s.piattaforma === "linux" && s.dove("systemctl") && s.esegui(sc("show-environment")).codice === 0) return true;
  s.di("Qui non c'è il systemd dell'utente (serve un Linux con systemd e la sessione del tuo utente aperta).");
  s.di("Il desk si accende comunque a mano con «bun run desk», e si spegne con Ctrl-C.");
  return false;
}

function ultimeRighe(s: Sistema, quante: number): string {
  return s.esegui(["journalctl", "--user", "-u", NOME, "-n", String(quante), "--no-pager", "-o", "cat"]).uscita;
}

/** Scrive il servizio e lo accende adesso e a ogni avvio. Restituisce true se il desk risulta acceso. */
export function accendi(s: Sistema = sistemaVero(), attesaMs = 4000): boolean {
  if (!pronto(s)) return false;
  const claude = s.dove("claude");
  if (!claude) s.di("Attenzione: non trovo «claude» nel PATH. Senza, analista e gestore non rispondono e ogni segnale viene scartato.");
  const file = fileUnita(s.ambiente);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, testoUnita({ bun: s.bun, progetto: s.progetto, percorso: percorsoServizio(s), variabili: variabiliServizio(s.ambiente) }));
  s.esegui(sc("daemon-reload"));
  s.esegui(sc("reset-failed", NOME));
  const avvio = s.esegui(sc("enable", "--now", NOME));
  if (avvio.codice !== 0) {
    s.di(`Non riesco ad accendere il servizio: ${avvio.uscita || "systemctl ha risposto con un errore"}`);
    return false;
  }
  // Se manca qualcosa (regole, segreti, fonte dei prezzi) il desk esce subito: meglio dirlo adesso che scoprirlo domattina.
  if (attesaMs) Bun.sleepSync(attesaMs);
  if (s.esegui(sc("is-active", NOME)).uscita !== "active") {
    s.di("Il servizio è scritto, ma il desk non resta acceso. Ecco cosa dice:");
    s.di(ultimeRighe(s, 15) || "(nessuna riga nel registro di sistema)");
    return false;
  }
  s.di("Desk acceso sul portafoglio SIMULATO: parte da solo a ogni avvio del computer. Ti ha scritto su Telegram.");
  const utente = s.ambiente.USER ?? "";
  if (utente && s.esegui(["loginctl", "show-user", utente, "-p", "Linger"]).uscita.trim() === "Linger=no") {
    s.di("Così parte quando entri col tuo utente. Per farlo partire all'accensione anche senza entrare: «loginctl enable-linger».");
  }
  return true;
}

/** Lo spegne adesso e toglie l'avvio automatico. */
export function spegni(s: Sistema = sistemaVero()): boolean {
  if (!pronto(s)) return false;
  const esito = s.esegui(sc("disable", "--now", NOME));
  s.di(esito.codice === 0 ? "Desk spento: non riparte da solo finché non scrivi «bun run accendi»." : `Non riesco a spegnere il servizio: ${esito.uscita}`);
  return esito.codice === 0;
}

/** Dice se è acceso, se parte da solo e le ultime righe che ha scritto. */
export function stato(s: Sistema = sistemaVero()): boolean {
  if (!pronto(s)) return false;
  const acceso = s.esegui(sc("is-active", NOME)).uscita === "active";
  const daSolo = s.esegui(sc("is-enabled", NOME)).uscita === "enabled";
  s.di(`Desk ${acceso ? "ACCESO" : "SPENTO"} · avvio automatico ${daSolo ? "sì" : "no"}`);
  const righe = ultimeRighe(s, 12);
  if (righe) s.di(`Ultime righe:\n${righe}`);
  s.di("Per lo stato del portafoglio scrivi /stato su Telegram, oppure apri la sala operativa («bun run web»).");
  return acceso;
}

if (import.meta.main) {
  const azioni: Record<string, () => boolean> = { accendi, spegni, stato };
  const azione = azioni[process.argv[2] ?? ""];
  if (!azione) {
    console.error("Uso: bun run accendi | bun run spegni | bun run stato");
    process.exit(1);
  }
  process.exit(azione() ? 0 : 1);
}
