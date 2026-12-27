// Il desk della Germania: Slancio, la strategia di Milano, sulle grandi azioni di Xetra. È lo stesso programma della prova
// automatica, con file suoi: regole, portafoglio simulato, registro e barre non si mescolano con quelli degli altri desk.
//
//   bun run germania accendi | spegni | stato | riavvia     il servizio, che riparte da solo quando entri nel computer
//   bun run germania regole | automatico                    controlla le regole · la prova in questo terminale
//
// SIMULAZIONE SPERIMENTALE: 3.000 € finti, nessun conto e nessun ordine vero. Non usa Telegram: un bot non può essere
// ascoltato da due programmi insieme, e uno nuovo non serve. Si guarda sul sito e sulla piattaforma. La chiave dei prezzi
// è quella che c'è già per Milano o per il Nasdaq: la si legge da lì, non si copia.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { testoRegole, USCITE } from "../ricerca/candidate.ts";
import { fileFonte } from "./fonte.ts";
import { ambienteNasdaq } from "./nasdaq.ts";
import { dirProgetto, fileLucchetto, fileSegreti } from "./percorsi.ts";
import * as prove from "./prove.ts";
import { leggiChiaveFonte } from "./segreti.ts";
import { type Sistema, sistemaVero } from "./servizio.ts";
import { SLANCIO_IMPORTO, SLANCIO_INGRESSO, SLANCIO_POSTI } from "./slancio.ts";

/**
 * Le 40 del DAX della prova storica (ricerca/slancio-germania.ts), meno Allianz, Munich Re e Rheinmetall: a dicembre 2026
 * una loro azione costa più dei 427,71 € di un posto, e Slancio non rimpiazza un titolo rifiutato.
 */
export const TITOLI_GERMANIA = "ADS AIR BAS BAYN BEI BMW BNR CBK CON DTG DBK DB1 DHL DTE EOAN FRE FME G1A HNR1 HEI HEN3 IFX MBG MRK MTX PAH3 QIA RWE SAP G24 SIE ENR SHL SY1 VOW3 VNA ZAL"
  .split(" ")
  .map((t) => `${t}.XETRA`);

export const casaGermania = (casa = homedir()): string => join(casa, ".desk-trading-germania");
/** C'è quando il desk è stato spento apposta: allora sparisce anche da sito, piattaforma e avvisi. Conto e giornate restano. */
const fileSpenta = (casa: string) => join(casaGermania(casa), "spenta");
/** Il desk della Germania va mostrato e controllato? Sì se è stato acceso almeno una volta e non è stato spento apposta. */
export const germaniaInUso = (casa = homedir()): boolean => existsSync(casaGermania(casa)) && !existsSync(fileSpenta(casa));

/** Dove vivono i file di questo desk. Chi ha già indicato un posto a mano con le variabili d'ambiente ha ragione lui. */
export function ambienteGermania(prima: Record<string, string | undefined>, casa = homedir(), progetto = dirProgetto()): Record<string, string> {
  return {
    DESK_NOME: "germania",
    DESK_HOME: prima.DESK_HOME ?? casaGermania(casa),
    DESK_REGOLE: prima.DESK_REGOLE ?? join(progetto, "REGOLE.germania.md"),
    DESK_DATI: prima.DESK_DATI ?? join(progetto, "dati", "barre-germania"),
  };
}

/** Il desk che ha già la fonte dei prezzi e la sua chiave: Milano, poi il Nasdaq. null se non ce l'ha nessuno. */
export function casaDellaFonte(casa = homedir()): string | null {
  const pronta = (c: string) => {
    try {
      return existsSync(fileFonte(c)) && leggiChiaveFonte(fileSegreti(c)) !== "";
    } catch {
      return false;
    }
  };
  return [join(casa, ".desk-trading"), ambienteNasdaq({}, casa).DESK_HOME!].find(pronta) ?? null;
}

export function regoleGermania(): string {
  return [
    "# Le regole del desk della Germania",
    "",
    "Slancio, la strategia di Milano, sulle grandi azioni di Xetra. SIMULAZIONE SPERIMENTALE.",
    "",
    "## Titoli",
    ...TITOLI_GERMANIA.map((t) => `- ${t}`),
    "",
    "## Regole d'ingresso e d'uscita",
    "",
    testoRegole(SLANCIO_INGRESSO, USCITE.find((u) => u.codice === "S")!, "insieme"),
    "",
    "## Limiti",
    "- capitale simulato: 3000",
    "- costo massimo operazione: 1%",
    `- peso massimo posizione: ${String(SLANCIO_IMPORTO).replace(".", ",")}`,
    `- posizioni aperte: ${SLANCIO_POSTI}`,
    `- operazioni al giorno: ${SLANCIO_POSTI}`,
    "- perdita massima giorno: 3%",
    "- perdita massima settimana: 6%",
    "- silenzio massimo: 30 minuti",
    "",
    "## Orari",
    "- borsa: XETRA",
    "- mio fuso: Europe/Rome",
    "- apertura: 09:00",
    "- chiusura: 17:15",
    "",
  ].join("\n");
}

/** La cartella del desk e le sue regole: si scrivono solo se non ci sono. true se le ha scritte adesso. */
export function prepara(casa = homedir(), progetto = dirProgetto()): boolean {
  const a = ambienteGermania({}, casa, progetto);
  mkdirSync(a.DESK_HOME!, { recursive: true });
  if (existsSync(a.DESK_REGOLE!)) return false;
  writeFileSync(a.DESK_REGOLE!, regoleGermania());
  return true;
}

export function accendi(s: Sistema = sistemaVero(), attesaMs = 8000): boolean {
  const casa = s.ambiente.HOME || homedir();
  if (!casaDellaFonte(casa)) {
    s.di("Non trovo la fonte dei prezzi di Milano o del Nasdaq: il desk della Germania usa la loro. Si indica con «bun run fonte».");
    return false;
  }
  if (prepara(casa, s.progetto)) s.di(`Regole scritte: Slancio su ${TITOLI_GERMANIA.length} grandi azioni tedesche, 3.000 € finti.`);
  rmSync(fileSpenta(casa), { force: true });
  return prove.accendi(s, attesaMs, [prove.provaGermania(casa)]);
}

/** Spegne il servizio e toglie il desk da sito e piattaforma. Il conto resta: riaccendendolo riparte da lì. */
export function spegni(s: Sistema = sistemaVero()): boolean {
  const casa = s.ambiente.HOME || homedir();
  if (!prove.spegni(s, [prove.provaGermania(casa)])) return false;
  if (existsSync(casaGermania(casa))) writeFileSync(fileSpenta(casa), "Spenta apposta: si riaccende con «bun run germania accendi».\n");
  s.di("La Germania sparisce dal sito e dalla piattaforma quando li riavvii: «bun run sito riavvia», poi riapri «Desk · piattaforma».");
  return true;
}

if (import.meta.main) {
  const [comando, ...resto] = process.argv.slice(2);
  const sola = () => [prove.provaGermania()];
  const servizio: Record<string, () => boolean> = {
    accendi: () => accendi(),
    spegni: () => spegni(),
    stato: () => prove.stato(sistemaVero(), sola()),
    riavvia: () => prove.riavvia(sistemaVero(), sola()),
  };
  if (servizio[comando ?? ""]) process.exit(servizio[comando!]!() ? 0 : 1);
  const file = ({ regole: ["controlla.ts"], automatico: ["automatico.ts", "--senza-telegram"] } as Record<string, string[]>)[comando ?? ""];
  if (!file) {
    console.error("Uso: bun run germania accendi | spegni | stato | riavvia | regole | automatico");
    process.exit(1);
  }
  prepara();
  const sorgenti = join(dirProgetto(), "src");
  const fonte = casaDellaFonte();
  const figlio = Bun.spawn([process.execPath, "run", "--preload", join(sorgenti, "comandi-desk.ts"), join(sorgenti, file[0]!), ...file.slice(1), ...resto], {
    env: { ...process.env, ...ambienteGermania(process.env), ...(fonte ? { DESK_FONTE: fonte } : {}) },
    stdin: "inherit",
    stdout: "inherit",
    stderr: "inherit",
  });
  // Ctrl-C e lo spegnimento del servizio arrivano anche al comando vero: è lui che chiude in ordine, qui si aspetta soltanto.
  process.on("SIGINT", () => {});
  process.on("SIGTERM", () => figlio.kill("SIGTERM"));
  process.exit(await figlio.exited);
}
