// I segreti: token del bot e chat id stanno in ~/.desk-trading/secrets.json, leggibile solo da me. Non si stampano mai.
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileSegreti } from "./percorsi.ts";
import { ErroreTelegram, TOKEN_RIFIUTATO, type Trasporto, trasportoVero } from "./telegram.ts";

export interface Segreti {
  token: string;
  chat: string;
}

interface FileSegreti {
  telegram_token: string;
  telegram_chat_id: string;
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
  if (!existsSync(file)) throw new Error(`Manca ${file}: crealo con «bun run src/segreti.ts prepara».`);
  if (statSync(file).mode & 0o077) throw new Error(`${file} è leggibile da altri: sistemalo con «chmod 600 ${file}».`);
  try {
    return JSON.parse(readFileSync(file, "utf8")) as FileSegreti;
  } catch {
    throw new Error(`${file} non è un JSON valido.`);
  }
}

/** Il token com'è nel file, senza gli spazi rimasti ai lati. Se non ha la forma di un token lo dice, senza mostrarlo. */
function tokenDi(s: FileSegreti, file: string): string {
  const token = String(s.telegram_token ?? "").trim();
  if (!token) throw new Error(`In ${file} manca il token del bot: incollalo tu nel file, mai in chat.`);
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(token)) {
    const difetto = /\s/.test(token) ? "ha in mezzo uno spazio o un a capo" : "non ha la forma di un token (un numero, i due punti, poi lettere e cifre tutte attaccate)";
    throw new Error(`In ${file} il token del bot ${difetto}: tra le virgolette deve esserci solo il token. Incollalo di nuovo nel file, mai in chat.`);
  }
  return token;
}

export function leggiSegreti(file = fileSegreti()): Segreti {
  const s = leggi(file);
  const token = tokenDi(s, file);
  if (!s.telegram_chat_id) throw new Error(`In ${file} manca il chat id: «bun run src/segreti.ts chat» lo salva da solo.`);
  return { token, chat: String(s.telegram_chat_id) };
}

/** Salva il chat id dell'ultimo messaggio ricevuto dal bot, senza mostrare né il token né l'id. */
export async function trovaChat(file = fileSegreti(), trasporto?: Trasporto): Promise<boolean> {
  const s = leggi(file);
  const token = tokenDi(s, file);
  const chiama = trasporto ?? trasportoVero(token);
  let aggiornamenti: { message?: { chat?: { id?: number } } }[];
  try {
    aggiornamenti = (await chiama("getUpdates", { timeout: 0, allowed_updates: ["message"] })) as typeof aggiornamenti;
  } catch (e) {
    if (e instanceof ErroreTelegram && e.stato === TOKEN_RIFIUTATO) {
      throw new Error(`${e.message}. Chiedi a BotFather quello valido (/token, poi scegli il bot) e incollalo di nuovo in ${file}, mai in chat.`);
    }
    throw e;
  }
  const chat = [...aggiornamenti].reverse().find((u) => u.message?.chat?.id !== undefined)?.message?.chat?.id;
  if (chat === undefined) return false;
  writeFileSync(file, `${JSON.stringify({ ...s, telegram_chat_id: String(chat) }, null, 2)}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  return true;
}

if (import.meta.main) {
  const azione = process.argv[2];
  try {
    if (azione === "prepara") {
      console.log(preparaSegreti() === "creato" ? `Creato ${fileSegreti()} coi campi vuoti (permessi 600). Incolla tu il token nel file.` : `${fileSegreti()} esisteva già: permessi riportati a 600, contenuto non toccato.`);
    } else if (azione === "chat") {
      console.log((await trovaChat()) ? "Chat id salvato nel file dei segreti (non lo mostro)." : "Il bot non ha ancora ricevuto messaggi: scrivigli qualcosa da Telegram e rilancia.");
    } else {
      console.error("Uso: bun run src/segreti.ts prepara | chat");
      process.exit(1);
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : "errore imprevisto");
    process.exit(1);
  }
}
