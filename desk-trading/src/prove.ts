// Le due prove automatiche come servizi di Linux: partono da sole quando entri nel computer e vanno avanti giorno dopo
// giorno, Milano e Nasdaq ognuna per conto suo (e la Germania, se è stata accesa con «bun run germania accendi»). bun run prove accendi | spegni | stato | riavvia
//
// È la stessa prova di «bun run automatico» e «bun run nasdaq automatico», col portafoglio di prova: niente conti veri.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { casaGermania } from "./germania.ts";
import { lucchettoVivo } from "./lucchetto.ts";
import { ambienteNasdaq } from "./nasdaq.ts";
import { fileLucchetto } from "./percorsi.ts";
import { fileUnita, percorsoServizio, type Sistema, sc, sistemaVero, testoServizio, variabiliServizio } from "./servizio.ts";

export interface Prova {
  nome: string;
  unita: string;
  /** dopo «bun run» */
  comando: string;
  /** il lucchetto del suo desk: se è preso, la prova (o il desk) gira già in un terminale */
  lucchetto: string;
  /** le variabili del desk che valgono per lei: al Nasdaq quelle dei file di Milano non vanno passate */
  variabili: (ambiente: Record<string, string | undefined>) => Record<string, string>;
  /** non scrive e non ascolta su Telegram */
  senzaTelegram?: boolean;
}

/** Il servizio del desk dal vivo: usa lo stesso bot e lo stesso portafoglio di Milano, quindi non può girare insieme. */
const VIVO = "desk-trading.service";

const soloComuni = (a: Record<string, string | undefined>) => {
  const { DESK_HOME: _h, DESK_REGOLE: _r, DESK_DATI: _d, ...resto } = variabiliServizio(a);
  return resto;
};

/** Il desk della Germania: non usa Telegram, si guarda sul sito e sulla piattaforma. */
export const provaGermania = (casa = homedir()): Prova => ({
  nome: "Germania",
  unita: "desk-prova-germania.service",
  comando: "src/germania.ts automatico",
  lucchetto: fileLucchetto(casaGermania(casa)),
  variabili: soloComuni,
  senzaTelegram: true,
});

export function proveDi(ambiente: Record<string, string | undefined>): Prova[] {
  const casa = ambiente.HOME || homedir();
  return [
    { nome: "Milano", unita: "desk-prova-milano.service", comando: "src/automatico.ts", lucchetto: fileLucchetto(ambiente.DESK_HOME || join(casa, ".desk-trading")), variabili: variabiliServizio },
    { nome: "Nasdaq", unita: "desk-prova-nasdaq.service", comando: "src/nasdaq.ts automatico", lucchetto: fileLucchetto(ambienteNasdaq({}, casa).DESK_HOME), variabili: soloComuni },
    ...(existsSync(casaGermania(casa)) ? [provaGermania(casa)] : []),
  ];
}

const fileDi = (s: Sistema, p: Prova) => join(dirname(fileUnita(s.ambiente)), p.unita);

export function testoProva(s: Pick<Sistema, "bun" | "progetto" | "dove" | "ambiente">, p: Prova): string {
  return testoServizio(
    { bun: s.bun, progetto: s.progetto, percorso: percorsoServizio(s), variabili: p.variabili(s.ambiente) },
    {
      nota: "Scritto da «bun run prove accendi». Per toglierlo: «bun run prove spegni».",
      descrizione: `Prova automatica del desk di trading, ${p.nome} (solo portafoglio di prova, nessun conto)`,
      comando: p.comando,
      // All'accensione la rete può non esserci ancora: si riprova ogni due minuti, senza arrendersi.
      senzaLimite: true,
      attesaSec: 120,
    },
  );
}

function pronto(s: Sistema): boolean {
  if (s.piattaforma === "linux" && s.dove("systemctl") && s.esegui(sc("show-environment")).codice === 0) return true;
  s.di("Qui non c'è il systemd dell'utente (serve un Linux con systemd e la sessione del tuo utente aperta).");
  s.di("Le prove si accendono comunque a mano: «bun run automatico» e «bun run nasdaq automatico».");
  return false;
}

const ultimeRighe = (s: Sistema, unita: string, quante: number) => s.esegui(["journalctl", "--user", "-u", unita, "-n", String(quante), "--no-pager", "-o", "cat"]).uscita;
/** Quando ha scritto l'ultima riga, dal registro di systemd; null se non si sa. */
function ultimaVolta(s: Sistema, unita: string): Date | null {
  const ultima = s.esegui(["journalctl", "--user", "-u", unita, "-n", "1", "--no-pager", "-o", "json"]).uscita.trim().split("\n").pop() ?? "";
  try {
    const ms = Number(JSON.parse(ultima).__REALTIME_TIMESTAMP) / 1000;
    return Number.isFinite(ms) && ms > 0 ? new Date(ms) : null;
  } catch {
    return null;
  }
}
const GIORNI = ["dom", "lun", "mar", "mer", "gio", "ven", "sab"];
const stessoGiorno = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
/** «oggi alle 09:05», «ieri alle 20:14», «sab 12/12 alle 20:14»: nell'ora del PC */
export function quandoScritto(t: Date, adesso: Date): string {
  const due = (x: number) => String(x).padStart(2, "0");
  const ieri = new Date(adesso);
  ieri.setDate(ieri.getDate() - 1);
  const giorno = stessoGiorno(t, adesso) ? "oggi" : stessoGiorno(t, ieri) ? "ieri" : `${GIORNI[t.getDay()]} ${due(t.getDate())}/${due(t.getMonth() + 1)}`;
  return `${giorno} alle ${due(t.getHours())}:${due(t.getMinutes())}`;
}
const attivo = (s: Sistema, unita: string) => s.esegui(sc("is-active", unita)).uscita.trim() === "active";
const abilitato = (s: Sistema, unita: string) => s.esegui(sc("is-enabled", unita)).uscita.trim() === "enabled";

/** Scrive i due servizi e li accende adesso e a ogni ingresso nel computer. true se entrambi sono a posto. */
export function accendi(s: Sistema = sistemaVero(), attesaMs = 8000, prove = proveDi(s.ambiente)): boolean {
  if (!pronto(s)) return false;
  if (!s.dove("claude")) s.di("Attenzione: non trovo «claude» nel PATH. Senza, il gestore non risponde e valgono le regole da sole.");
  const vivo = abilitato(s, VIVO) || attivo(s, VIVO);
  const daAccendere = prove.filter((p) => {
    if (p.nome !== "Milano" || !vivo) return true;
    s.di("Milano: è acceso il desk dal vivo come servizio, e la prova di Milano usa lo stesso bot e lo stesso portafoglio.");
    s.di("  Se vuoi la prova al suo posto: «bun run spegni», poi di nuovo «bun run prove accendi». Per ora accendo solo il Nasdaq.");
    return false;
  });
  // Il lucchetto lo tiene anche il servizio stesso, quando è già acceso: solo senza servizio attivo è un terminale.
  const giaAccese = new Set(daAccendere.filter((p) => attivo(s, p.unita)).map((p) => p.nome));
  const giaInTerminale = new Set(daAccendere.filter((p) => !giaAccese.has(p.nome) && lucchettoVivo(p.lucchetto)).map((p) => p.nome));
  for (const p of daAccendere) {
    const file = fileDi(s, p);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, testoProva(s, p));
  }
  s.esegui(sc("daemon-reload"));
  let tutto = daAccendere.length === prove.length;
  for (const p of daAccendere) {
    s.esegui(sc("reset-failed", p.unita));
    const avvio = s.esegui(sc("enable", "--now", p.unita));
    if (avvio.codice !== 0) {
      s.di(`${p.nome}: non riesco ad accendere il servizio: ${avvio.uscita || "systemctl ha risposto con un errore"}`);
      tutto = false;
    }
  }
  // Se manca qualcosa (regole, segreti, fonte) la prova esce subito: meglio dirlo adesso che scoprirlo domattina.
  if (attesaMs) Bun.sleepSync(attesaMs);
  for (const p of daAccendere) {
    if (giaInTerminale.has(p.nome)) {
      s.di(`${p.nome}: la prova è già accesa in un terminale. Il servizio la prende in mano da solo, entro un paio di minuti da quando la chiudi lì (Ctrl-C): il portafoglio di prova resta com'è.`);
      continue;
    }
    if (giaAccese.has(p.nome) && attivo(s, p.unita)) {
      s.di(`${p.nome}: prova automatica già ACCESA: la lascio com'è. Riparte da sola ogni volta che entri nel computer.`);
      continue;
    }
    if (attivo(s, p.unita)) {
      s.di(`${p.nome}: prova automatica ACCESA. Riparte da sola ogni volta che entri nel computer${p.senzaTelegram ? " e si guarda sul sito" : "; ti ha scritto su Telegram"}.`);
      continue;
    }
    tutto = false;
    s.di(`${p.nome}: il servizio è scritto, ma la prova non resta accesa. Ecco cosa dice:`);
    s.di(ultimeRighe(s, p.unita, 15) || "(nessuna riga nel registro di sistema)");
    s.di("  Il servizio riprova da solo ogni due minuti; «bun run prove stato» dice come va.");
  }
  const utente = s.ambiente.USER ?? "";
  if (utente && s.esegui(["loginctl", "show-user", utente, "-p", "Linger"]).uscita.trim() === "Linger=no") {
    s.di("Partono quando entri col tuo utente. Per farle partire all'accensione anche senza entrare: «loginctl enable-linger».");
  }
  s.di("Dopo un «git pull», per usare il programma nuovo: «bun run prove riavvia».");
  return tutto;
}

/** Le spegne adesso e toglie l'avvio automatico. */
export function spegni(s: Sistema = sistemaVero(), prove = proveDi(s.ambiente)): boolean {
  if (!pronto(s)) return false;
  let tutto = true;
  for (const p of prove) {
    const esito = s.esegui(sc("disable", "--now", p.unita));
    if (esito.codice !== 0 && !/not loaded|does not exist|No such file/i.test(esito.uscita)) {
      s.di(`${p.nome}: non riesco a spegnere il servizio: ${esito.uscita}`);
      tutto = false;
    } else s.di(`${p.nome}: prova spenta, non riparte da sola finché non scrivi «bun run prove accendi».`);
  }
  return tutto;
}

/**
 * Dice di ciascuna se è accesa, se parte da sola e le ultime righe che ha scritto, con quando. Una prova accesa scrive
 * solo quando ha qualcosa da dire: se le righe sono di un altro giorno lo dice, perché non sembrino di oggi.
 */
export function stato(s: Sistema = sistemaVero(), prove = proveDi(s.ambiente), adesso = new Date()): boolean {
  if (!pronto(s)) return false;
  let tutte = true;
  for (const p of prove) {
    const acceso = attivo(s, p.unita);
    tutte &&= acceso;
    s.di(`${p.nome}: prova ${acceso ? "ACCESA" : "SPENTA"} · avvio automatico ${abilitato(s, p.unita) ? "sì" : "no"}`);
    const righe = ultimeRighe(s, p.unita, 6);
    if (!righe) continue;
    const quando = ultimaVolta(s, p.unita);
    if (quando) s.di(`  Ultime righe che ha scritto (${quandoScritto(quando, adesso)}):`);
    s.di(righe.split("\n").map((r) => `  ${r}`).join("\n"));
    if (acceso && quando && !stessoGiorno(quando, adesso)) {
      s.di("  ↳ Oggi non ha ancora avuto niente da scrivere, ed è normale: scrive quando opera, ogni ora a borsa aperta e alla chiusura." + (p.senzaTelegram ? "" : " Per sapere cosa fa adesso scrivi /stato al bot su Telegram."));
    }
  }
  s.di("Come stanno andando: la piattaforma («bun run piattaforma») o «bun ricerca/settimana.ts».");
  return tutte;
}

/** Dopo un «git pull»: le riaccende col programma nuovo. Il portafoglio di prova resta com'è. */
export function riavvia(s: Sistema = sistemaVero(), prove = proveDi(s.ambiente)): boolean {
  if (!pronto(s)) return false;
  let tutto = true;
  for (const p of prove) {
    if (!abilitato(s, p.unita)) {
      s.di(`${p.nome}: non è un servizio acceso, non la tocco («bun run prove accendi» per accenderla).`);
      continue;
    }
    const esito = s.esegui(sc("restart", p.unita));
    if (esito.codice === 0) s.di(`${p.nome}: prova riaccesa col programma di adesso.`);
    else {
      s.di(`${p.nome}: non riesco a riaccenderla: ${esito.uscita}`);
      tutto = false;
    }
  }
  return tutto;
}

/**
 * Dopo un cambio di regole dal sito: il desk le legge quando parte, quindi la prova di quel desk si riaccende. Se gira
 * in un terminale, o se è acceso il desk dal vivo, non si tocca: il testo dice cosa fare. Il portafoglio resta com'è.
 */
export function riavviaPerRegole(nome: string, s: Sistema = sistemaVero(), prove = proveDi(s.ambiente)): string {
  const p = prove.find((x) => x.nome === nome);
  if (!p) return "";
  const servizio = s.piattaforma === "linux" && Boolean(s.dove("systemctl")) && attivo(s, p.unita);
  if (servizio) {
    const esito = s.esegui(sc("restart", p.unita));
    return esito.codice === 0
      ? `Ho riacceso la prova di ${nome}: usa già le regole nuove.`
      : `La prova di ${nome} non si riaccende (${esito.uscita.trim() || "systemctl ha risposto con un errore"}): le regole nuove le prende con «bun run prove riavvia».`;
  }
  if (lucchettoVivo(p.lucchetto)) return `Il desk di ${nome} è acceso in un terminale (o è il desk dal vivo): prende le regole nuove quando lo fermi e lo riaccendi.`;
  return `La prova di ${nome} adesso è spenta: le regole nuove valgono dalla prossima accensione.`;
}

if (import.meta.main) {
  const azioni: Record<string, () => boolean> = { accendi: () => accendi(), spegni: () => spegni(), stato: () => stato(), riavvia: () => riavvia() };
  const azione = azioni[process.argv[2] ?? ""];
  if (!azione) {
    console.error("Uso: bun run prove accendi | spegni | stato | riavvia");
    process.exit(1);
  }
  process.exit(azione() ? 0 : 1);
}
