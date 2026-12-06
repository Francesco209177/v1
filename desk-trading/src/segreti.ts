// I segreti: token del bot, chat id e password della posta stanno in ~/.desk-trading/secrets.json, leggibile solo da me. Non si stampano mai.
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileSegreti } from "./percorsi.ts";
import { ErroreTelegram, TOKEN_RIFIUTATO, type Trasporto, trasportoVero } from "./telegram.ts";

export interface Segreti {
  token: string;
  chat: string;
}

const COMANDO_TOKEN = "bun run src/segreti.ts token";

interface FileSegreti {
  telegram_token: string;
  telegram_chat_id: string;
  /** la chiave della fonte dei prezzi, se la fonte ne vuole una */
  chiave_fonte?: string;
  /** la casella Gmail del desk, la sua «password per le app» e l'indirizzo a cui voglio ricevere: ci sono solo se uso anche la posta */
  posta_indirizzo?: string;
  posta_password?: string;
  posta_destinatario?: string;
}

export interface SegretiPosta {
  indirizzo: string;
  password: string;
  destinatario: string;
}

/** Crea il file coi campi vuoti e i permessi 600. Se esiste già non lo tocca. */
export function preparaSegreti(file = fileSegreti()): "creato" | "esisteva" {
  if (existsSync(file)) {
    chmodSync(file, 0o600);
    return "esisteva";
  }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const vuoto: FileSegreti = { telegram_token: "", telegram_chat_id: "" };
  writeFileSync(file, `${JSON.stringify(vuoto, null, 2)}\n`, { mode: 0o600 });
  return "creato";
}

function leggi(file: string): FileSegreti {
  if (!existsSync(file)) throw new Error(`Manca ${file}: lo crea «${COMANDO_TOKEN}», che ci salva il token del bot.`);
  if (statSync(file).mode & 0o077) throw new Error(`${file} è leggibile da altri: sistemalo con «chmod 600 ${file}».`);
  try {
    return JSON.parse(readFileSync(file, "utf8")) as FileSegreti;
  } catch {
    throw new Error(`${file} si è rovinato: non è più un JSON valido. Rifallo con «${COMANDO_TOKEN}»: lo riscrive da capo.`);
  }
}

/** Cosa non va nella forma di un token, detto senza mostrarlo. null se la forma è giusta. */
function difettoDi(token: string): string | null {
  if (/^\d+:[A-Za-z0-9_-]+$/.test(token)) return null;
  return /\s/.test(token) ? "ha in mezzo uno spazio o un a capo" : "non ha la forma di un token (un numero, i due punti, poi lettere e cifre tutte attaccate)";
}

/** Il token com'è nel file, senza gli spazi rimasti ai lati. Se non ha la forma di un token lo dice, senza mostrarlo. */
function tokenDi(s: FileSegreti, file: string): string {
  const token = String(s.telegram_token ?? "").trim();
  if (!token) throw new Error(`In ${file} manca il token del bot: salvalo con «${COMANDO_TOKEN}», mai in chat.`);
  const difetto = difettoDi(token);
  if (difetto) throw new Error(`In ${file} il token del bot ${difetto}. Salvalo di nuovo con «${COMANDO_TOKEN}», mai in chat.`);
  return token;
}

export function leggiSegreti(file = fileSegreti()): Segreti {
  const s = leggi(file);
  const token = tokenDi(s, file);
  if (!s.telegram_chat_id) throw new Error(`In ${file} manca il chat id: «bun run src/segreti.ts chat» lo salva da solo.`);
  return { token, chat: String(s.telegram_chat_id) };
}

export type EsitoToken = { salvato: true; bot: string | null } | { salvato: false; motivo: string };

/**
 * Scrive nel file dei segreti il token appena incollato, senza mostrarlo. Prima chiede a Telegram se lo riconosce:
 * uno rifiutato non viene salvato. Se il file mancava o era rovinato lo rifà; il chat id già salvato resta.
 */
export async function salvaToken(incollato: string, file = fileSegreti(), trasporto?: Trasporto): Promise<EsitoToken> {
  // Via gli spazi, gli a capo e i segni che certi terminali mettono intorno a ciò che si incolla.
  const token = incollato.replace(/\x1b\[20[01]~/g, "").trim();
  if (!token) return { salvato: false, motivo: "non è arrivato niente" };
  const difetto = difettoDi(token);
  if (difetto) return { salvato: false, motivo: `quello che hai incollato ${difetto}` };

  let bot: string | null = null;
  try {
    const io = (await (trasporto ?? trasportoVero(token))("getMe", {})) as { username?: unknown } | null;
    bot = typeof io?.username === "string" ? io.username : null;
  } catch (e) {
    // 401 e 404 vogliono dire che il token non esiste. Ogni altro guasto è di rete: lo salvo, ma non l'ho verificato.
    if (e instanceof ErroreTelegram && (e.stato === TOKEN_RIFIUTATO || e.stato === 404)) {
      return { salvato: false, motivo: "Telegram non lo riconosce: è uno vecchio, non più valido, oppure è copiato a metà" };
    }
  }

  const prima = seSiLegge(file);
  const chat = typeof prima.telegram_chat_id === "string" ? prima.telegram_chat_id : "";
  scrivi(file, { ...altriSegreti(prima), telegram_token: token, telegram_chat_id: chat });
  return { salvato: true, bot };
}

function scrivi(file: string, segreti: FileSegreti): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  writeFileSync(file, `${JSON.stringify(segreti, null, 2)}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
}

/** Quello che nel file non è né token né chat id e va conservato quando lo si riscrive: la chiave della fonte e la posta. */
function altriSegreti(prima: Partial<FileSegreti>): Partial<FileSegreti> {
  const altri: Partial<FileSegreti> = {};
  for (const campo of ["chiave_fonte", "posta_indirizzo", "posta_password", "posta_destinatario"] as const) {
    const valore = prima[campo];
    if (typeof valore === "string" && valore) altri[campo] = valore;
  }
  return altri;
}

/** Quello che c'è nel file, se c'è e si legge; altrimenti niente. Serve a riscriverlo senza perdere gli altri segreti. */
function seSiLegge(file: string): Partial<FileSegreti> {
  try {
    const letto: unknown = JSON.parse(readFileSync(file, "utf8"));
    return letto && typeof letto === "object" ? (letto as Partial<FileSegreti>) : {};
  } catch {
    return {};
  }
}

/** La chiave della fonte dei prezzi sta nello stesso file del token, e come il token non si stampa mai. Vuota se non c'è. */
export function leggiChiaveFonte(file = fileSegreti()): string {
  if (!existsSync(file)) return "";
  return String(leggi(file).chiave_fonte ?? "").trim();
}

/** Salva la chiave della fonte senza toccare token e chat id. Con una chiave vuota la toglie. */
export function salvaChiaveFonte(chiave: string, file = fileSegreti()): void {
  const prima = seSiLegge(file);
  const nuovo: FileSegreti = { ...altriSegreti(prima), telegram_token: String(prima.telegram_token ?? ""), telegram_chat_id: String(prima.telegram_chat_id ?? "") };
  delete nuovo.chiave_fonte;
  if (chiave) nuovo.chiave_fonte = chiave;
  else if (!existsSync(file)) return;
  scrivi(file, nuovo);
}

/** La casella del desk, se l'ho configurata; null se il desk parla solo su Telegram. La password, come il token, non si stampa mai. */
export function leggiPosta(file = fileSegreti()): SegretiPosta | null {
  if (!existsSync(file)) return null;
  const s = leggi(file);
  const indirizzo = String(s.posta_indirizzo ?? "").trim();
  const password = String(s.posta_password ?? "").trim();
  if (!indirizzo || !password) return null;
  return { indirizzo, password, destinatario: String(s.posta_destinatario ?? "").trim() || indirizzo };
}

/** Salva la casella del desk senza toccare gli altri segreti. */
export function salvaPosta(posta: SegretiPosta, file = fileSegreti()): void {
  const prima = seSiLegge(file);
  scrivi(file, {
    ...altriSegreti(prima),
    telegram_token: String(prima.telegram_token ?? ""),
    telegram_chat_id: String(prima.telegram_chat_id ?? ""),
    posta_indirizzo: posta.indirizzo,
    posta_password: posta.password,
    posta_destinatario: posta.destinatario,
  });
}

/** Toglie la casella dal file dei segreti: il desk torna a parlare solo su Telegram. false se non c'era. */
export function togliPosta(file = fileSegreti()): boolean {
  const prima = seSiLegge(file);
  if (!prima.posta_indirizzo && !prima.posta_password) return false;
  const nuovo: FileSegreti = { ...altriSegreti(prima), telegram_token: String(prima.telegram_token ?? ""), telegram_chat_id: String(prima.telegram_chat_id ?? "") };
  delete nuovo.posta_indirizzo;
  delete nuovo.posta_password;
  delete nuovo.posta_destinatario;
  scrivi(file, nuovo);
  return true;
}

/**
 * Fa una domanda e legge la risposta senza farla comparire sul terminale. null se il terminale non si lascia zittire:
 * piuttosto che mostrare un segreto non si chiede.
 */
export async function chiediNascosto(domanda: string): Promise<string | null> {
  const terminale = process.stdin.isTTY === true;
  const eco = (acceso: boolean) => Bun.spawnSync(["stty", acceso ? "echo" : "-echo"], { stdin: "inherit", stdout: "ignore", stderr: "ignore" }).exitCode === 0;
  if (terminale && !eco(false)) return null;
  const interrotto = () => {
    if (terminale) eco(true);
    process.stdout.write("\n");
    process.exit(130);
  };
  process.once("SIGINT", interrotto);
  process.stdout.write(domanda);
  try {
    for await (const riga of console) return riga;
    return "";
  } finally {
    process.off("SIGINT", interrotto);
    if (terminale) eco(true);
    process.stdout.write("\n");
  }
}

/**
 * Salva il chat id dell'ultimo messaggio ricevuto dal bot, senza mostrare né il token né l'id.
 * Con attesaSec aspetta fino a quel tempo che ne arrivi uno, se in attesa non ce n'è nessuno.
 */
export async function trovaChat(file = fileSegreti(), trasporto?: Trasporto, attesaSec = 0): Promise<boolean> {
  const s = leggi(file);
  const token = tokenDi(s, file);
  const chiama = trasporto ?? trasportoVero(token);
  let aggiornamenti: { message?: { chat?: { id?: number } } }[];
  try {
    aggiornamenti = (await chiama("getUpdates", { timeout: attesaSec, allowed_updates: ["message"] })) as typeof aggiornamenti;
  } catch (e) {
    if (e instanceof ErroreTelegram && e.stato === TOKEN_RIFIUTATO) {
      throw new Error(`${e.message}. Chiedi a BotFather quello valido (/token, poi scegli il bot) e salvalo con «${COMANDO_TOKEN}», mai in chat.`);
    }
    throw e;
  }
  const chat = [...aggiornamenti].reverse().find((u) => u.message?.chat?.id !== undefined)?.message?.chat?.id;
  if (chat === undefined) return false;
  writeFileSync(file, `${JSON.stringify({ ...s, telegram_chat_id: String(chat) }, null, 2)}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  return true;
}

/** Cerca la mia chat; se il bot non ha messaggi in attesa lo dice e aspetta un minuto che gliene scriva uno. */
async function cercaChat(): Promise<boolean> {
  if (await trovaChat()) return true;
  console.log("Il bot non ha messaggi in attesa. Scrivigli adesso una parola da Telegram, nella chat privata col bot: aspetto un minuto…");
  return trovaChat(fileSegreti(), undefined, 50);
}

if (import.meta.main) {
  const azione = process.argv[2];
  try {
    if (azione === "prepara") {
      console.log(preparaSegreti() === "creato" ? `Creato ${fileSegreti()} coi campi vuoti (permessi 600). Ora salva il token con «${COMANDO_TOKEN}».` : `${fileSegreti()} esisteva già: permessi riportati a 600, contenuto non toccato.`);
    } else if (azione === "token") {
      const incollato = await chiediNascosto("Incolla qui il token di BotFather e premi Invio (mentre incolli non compare niente): ");
      if (incollato === null) throw new Error(`Questo terminale non mi lascia nascondere quello che scrivi: incolla il token a mano in ${fileSegreti()}, tra le virgolette di telegram_token.`);
      const esito = await salvaToken(incollato);
      if (!esito.salvato) throw new Error(`Non ho salvato niente: ${esito.motivo}. Copialo di nuovo da BotFather (/token) e rilancia.`);
      if (esito.bot === null) {
        console.log("Token salvato, ma Telegram non è raggiungibile: non ho potuto verificarlo. Quando la rete torna lancia «bun run src/segreti.ts chat».");
      } else {
        console.log(`Token salvato: Telegram lo riconosce, è quello di @${esito.bot}.`);
        const trovata = await cercaChat().catch(() => false);
        console.log(trovata ? "Chat id salvato (non lo mostro). Ora puoi lanciare «bun run prova»." : "Non è arrivato niente: manca ancora la tua chat. Lancia «bun run src/segreti.ts chat» e scrivi al bot mentre aspetta.");
      }
    } else if (azione === "chat") {
      if (await cercaChat()) {
        console.log("Chat id salvato nel file dei segreti (non lo mostro). Ora puoi lanciare «bun run prova».");
      } else {
        console.log("Non è arrivato niente. Controlla di scrivere proprio al tuo bot (in chat privata, non a BotFather) e rilancia.");
        process.exit(1);
      }
    } else {
      console.error("Uso: bun run src/segreti.ts prepara | token | chat");
      process.exit(1);
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : "errore imprevisto");
    process.exit(1);
  }
}
