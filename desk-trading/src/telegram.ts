// Il canale: un bot Telegram in long polling. Ascolta e risponde solo alla mia chat.
import type { Orologio } from "./orologio.ts";
import { comandiDelDesk } from "./percorsi.ts";
import type { Tocco } from "./tipi.ts";

export class ErroreTelegram extends Error {
  constructor(
    messaggio: string,
    public riprovaTraSec = 0,
    /** La risposta HTTP di Telegram, 0 se non è nemmeno arrivata. */
    public stato = 0,
  ) {
    super(messaggio);
  }
}

/** 401: Telegram non conosce il token. Non è un guasto che passa da solo: va detto in parole chiare. */
export const TOKEN_RIFIUTATO = 401;

/** Una chiamata alla Bot API: restituisce il campo `result` oppure lancia ErroreTelegram. */
export type Trasporto = (metodo: string, parametri: Record<string, unknown>) => Promise<unknown>;

export interface Tasto {
  testo: string;
  dati: string;
}

export type Aggiornamento =
  | { id: number; tipo: "messaggio"; testo: string; ricevutoAlle: number }
  | { id: number; tipo: "tocco"; scelta: "si" | "no"; idPreparazione: string; idRichiamo: string; ricevutoAlle: number }
  /** estraneo: viene da una chat che non è la mia. ignoto: è mio ma non è né testo né un tasto del desk. */
  | { id: number; tipo: "estraneo" | "ignoto"; ricevutoAlle: number };

const LUNGHEZZA_MASSIMA = 4000;

export const TASTI_PROPOSTA = (idPreparazione: string): Tasto[] => [
  { testo: "✅ Procedi", dati: `si:${idPreparazione}` },
  { testo: "❌ Lascia stare", dati: `no:${idPreparazione}` },
];

export interface Segno {
  type: "code";
  offset: number;
  length: number;
}

/**
 * Telegram prende «REGOLE.md» per l'indirizzo di un sito (.md è un dominio vero) e ne fa un link verso l'esterno.
 * Segnato come codice resta un nome di file: non si apre niente, e toccandolo si copia. Gli indirizzi veri non si toccano.
 */
export function nomiDiFile(testo: string): Segno[] {
  return [...testo.matchAll(/(?<![\w/.:@-])[A-Za-z0-9_-]+\.md(?![\w/-]|\.\w)/g)].map((m) => ({ type: "code", offset: m.index, length: m[0].length }));
}

/** L'unico posto in cui nasce la prova di un tocco: da un «Procedi» arrivato dalla mia chat. */
export function toccoDa(a: Aggiornamento): Tocco | null {
  return a.tipo === "tocco" && a.scelta === "si" ? { idPreparazione: a.idPreparazione, ricevutoAlle: a.ricevutoAlle, idAggiornamento: a.id } : null;
}

export class Telegram {
  /** true quando l'ultima chiamata è fallita: senza Telegram non si approvano operazioni nuove */
  giu = false;
  ultimoErrore = "";

  constructor(
    private trasporto: Trasporto,
    private chat: string,
    private orologio: Orologio,
  ) {}

  private async chiama(metodo: string, parametri: Record<string, unknown>): Promise<unknown | null> {
    try {
      const esito = await this.trasporto(metodo, parametri);
      this.giu = false;
      return esito ?? true;
    } catch (e) {
      this.giu = true;
      this.ultimoErrore = e instanceof ErroreTelegram ? e.message : "errore imprevisto";
      return null;
    }
  }

  /** Manda un messaggio alla mia chat. Restituisce il suo numero, oppure null se Telegram non risponde. */
  async manda(testo: string, tasti?: Tasto[]): Promise<number | null> {
    const corto = testo.length > LUNGHEZZA_MASSIMA ? `${testo.slice(0, LUNGHEZZA_MASSIMA)}…` : testo;
    const parametri: Record<string, unknown> = { chat_id: this.chat, text: corto, disable_web_page_preview: true };
    if (tasti) parametri.reply_markup = { inline_keyboard: [tasti.map((t) => ({ text: t.testo, callback_data: t.dati }))] };
    const segni = nomiDiFile(corto);
    if (segni.length > 0) parametri.entities = segni;
    const m = (await this.chiama("sendMessage", parametri)) as { message_id?: number } | null;
    return typeof m?.message_id === "number" ? m.message_id : null;
  }

  /** Gli aggiornamenti dopo quello indicato, oppure null se Telegram non risponde. */
  async aggiornamenti(dopo: number, attesaSec: number): Promise<Aggiornamento[] | null> {
    const lista = await this.chiama("getUpdates", { offset: dopo + 1, timeout: attesaSec, allowed_updates: ["message", "callback_query"] });
    if (!Array.isArray(lista)) return lista === null ? null : [];
    const adesso = +this.orologio.adesso();
    return lista.map((u) => this.leggi(u, adesso));
  }

  /** Spegne la rotellina sul tasto toccato. */
  async conferma(idRichiamo: string, testo: string): Promise<void> {
    await this.chiama("answerCallbackQuery", { callback_query_id: idRichiamo, text: testo.slice(0, 190) });
  }

  private leggi(u: any, ricevutoAlle: number): Aggiornamento {
    const id = Number(u?.update_id);
    if (u?.message) {
      if (String(u.message.chat?.id) !== this.chat) return { id, tipo: "estraneo", ricevutoAlle };
      if (typeof u.message.text !== "string") return { id, tipo: "ignoto", ricevutoAlle };
      return { id, tipo: "messaggio", testo: u.message.text, ricevutoAlle };
    }
    const q = u?.callback_query;
    if (q) {
      if (String(q.message?.chat?.id) !== this.chat || String(q.from?.id) !== this.chat) return { id, tipo: "estraneo", ricevutoAlle };
      const m = /^(si|no):(P-\d+)$/.exec(String(q.data ?? ""));
      if (!m) return { id, tipo: "ignoto", ricevutoAlle };
      return { id, tipo: "tocco", scelta: m[1] as "si" | "no", idPreparazione: m[2]!, idRichiamo: String(q.id), ricevutoAlle };
    }
    return { id, tipo: "ignoto", ricevutoAlle };
  }
}

/** La Bot API vera. Gli errori non riportano mai l'indirizzo chiamato: dentro c'è il token. */
export function trasportoVero(token: string): Trasporto {
  return async (metodo, parametri) => {
    let risposta: Response;
    try {
      risposta = await fetch(`https://api.telegram.org/bot${token}/${metodo}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        // Su un secondo desk i comandi suggeriti nei messaggi portano il suo nome («bun run nasdaq automatico»).
        body: JSON.stringify(typeof parametri.text === "string" ? { ...parametri, text: comandiDelDesk(parametri.text) } : parametri),
        signal: AbortSignal.timeout((Number(parametri.timeout ?? 0) + 15) * 1000),
      });
    } catch {
      throw new ErroreTelegram("Telegram non è raggiungibile");
    }
    const corpo = (await risposta.json().catch(() => null)) as { ok?: boolean; result?: unknown; description?: string; parameters?: { retry_after?: number } } | null;
    if (!corpo?.ok) {
      if (risposta.status === TOKEN_RIFIUTATO) {
        throw new ErroreTelegram("Telegram non riconosce il token del bot: è uno vecchio, non più valido, oppure è incollato a metà", 0, TOKEN_RIFIUTATO);
      }
      const dettaglio = String(corpo?.description ?? "risposta illeggibile").split(token).join("[segreto]");
      throw new ErroreTelegram(`Telegram ha risposto ${risposta.status}: ${dettaglio}`, corpo?.parameters?.retry_after ?? 0, risposta.status);
    }
    return corpo.result;
  };
}

export interface FileDaMandare {
  nome: string;
  contenuto: Uint8Array;
  /** quello che si legge sotto il file */
  didascalia: string;
}

const DIDASCALIA_MASSIMA = 1000;
const TIPO_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

/**
 * Manda un file alla mia chat (sendDocument): serve al foglio Excel delle operazioni.
 * Se Telegram non lo prende dice perché, e come sempre il perché non contiene mai il token.
 */
export async function mandaFile(token: string, chat: string, file: FileDaMandare, chiama: typeof fetch = fetch): Promise<{ partito: true } | { partito: false; perche: string }> {
  const corpo = new FormData();
  corpo.set("chat_id", chat);
  const didascalia = comandiDelDesk(file.didascalia);
  corpo.set("caption", didascalia.length > DIDASCALIA_MASSIMA ? `${didascalia.slice(0, DIDASCALIA_MASSIMA)}…` : didascalia);
  corpo.set("document", new Blob([file.contenuto as Uint8Array<ArrayBuffer>], { type: file.nome.endsWith(".xlsx") ? TIPO_XLSX : "application/octet-stream" }), file.nome);
  let risposta: Response;
  try {
    risposta = await chiama(`https://api.telegram.org/bot${token}/sendDocument`, { method: "POST", body: corpo, signal: AbortSignal.timeout(60_000) });
  } catch {
    return { partito: false, perche: "Telegram non è raggiungibile" };
  }
  const esito = (await risposta.json().catch(() => null)) as { ok?: boolean; description?: string } | null;
  if (esito?.ok) return { partito: true };
  if (risposta.status === TOKEN_RIFIUTATO) return { partito: false, perche: "Telegram non riconosce il token del bot" };
  return { partito: false, perche: `Telegram ha risposto ${risposta.status}: ${String(esito?.description ?? "risposta illeggibile").split(token).join("[segreto]")}` };
}

interface MessaggioFinto {
  message_id: number;
  chat_id: string;
  text: string;
  date: number;
  reply_markup?: { inline_keyboard: { text: string; callback_data: string }[][] };
  entities?: Segno[];
}

/** Il gemello finto della Bot API: stesse forme di richiesta e risposta, tutto in memoria. */
export class TelegramFinto {
  messaggi: MessaggioFinto[] = [];
  /** true: ogni chiamata fallisce come quando Telegram non risponde */
  giu = false;
  /** quante delle prossime chiamate vanno rifiutate con «429 Too Many Requests» */
  troppeRichieste = 0;
  prossimoAggiornamento = 1;
  private coda: Record<string, unknown>[] = [];
  private prossimoMessaggio = 1;

  constructor(
    private chat: string,
    private orologio: Orologio,
  ) {}

  trasporto: Trasporto = async (metodo, p) => {
    if (this.giu) throw new ErroreTelegram("Telegram non è raggiungibile");
    if (this.troppeRichieste > 0) {
      this.troppeRichieste--;
      throw new ErroreTelegram("Telegram ha risposto 429: Too Many Requests: retry after 5", 5);
    }
    const adesso = Math.floor(+this.orologio.adesso() / 1000);
    if (metodo === "sendMessage") {
      const m: MessaggioFinto = { message_id: this.prossimoMessaggio++, chat_id: String(p.chat_id), text: String(p.text), date: adesso };
      if (p.reply_markup) m.reply_markup = p.reply_markup as MessaggioFinto["reply_markup"];
      if (p.entities !== undefined) {
        // Come la Bot API vera: un segno che esce dal testo fa rifiutare tutto il messaggio.
        const segni = p.entities as Segno[];
        const valido = Array.isArray(segni) && segni.every((e) => e.type === "code" && Number.isInteger(e.offset) && Number.isInteger(e.length) && e.offset >= 0 && e.length > 0 && e.offset + e.length <= m.text.length);
        if (!valido) throw new ErroreTelegram("Telegram ha risposto 400: Bad Request: can't parse entities", 0, 400);
        m.entities = segni;
      }
      this.messaggi.push(m);
      return { message_id: m.message_id, date: m.date, chat: { id: Number(m.chat_id) }, text: m.text };
    }
    if (metodo === "getUpdates") {
      const da = Number(p.offset ?? 0);
      this.coda = this.coda.filter((u) => (u.update_id as number) >= da);
      return [...this.coda];
    }
    if (metodo === "answerCallbackQuery") return true;
    throw new ErroreTelegram(`Telegram ha risposto 404: metodo ${metodo} sconosciuto`);
  };

  /** Qualcuno scrive al bot. Senza indicare la chat, sono io. */
  scrivi(testo: string, daChat = this.chat): void {
    const persona = { id: Number(daChat) };
    this.coda.push({
      update_id: this.prossimoAggiornamento++,
      message: { message_id: this.prossimoMessaggio++, date: Math.floor(+this.orologio.adesso() / 1000), chat: persona, from: persona, text: testo },
    });
  }

  domande(): MessaggioFinto[] {
    return this.messaggi.filter((m) => m.reply_markup);
  }

  /** Qualcuno tocca un tasto di una domanda (l'ultima, se non indicata). */
  tocca(scelta: "si" | "no", idMessaggio?: number, daChat = this.chat): void {
    const m = idMessaggio === undefined ? this.domande().at(-1) : this.messaggi.find((x) => x.message_id === idMessaggio);
    const tasto = m?.reply_markup?.inline_keyboard[0]?.find((t) => t.callback_data.startsWith(`${scelta}:`));
    if (!m || !tasto) throw new Error("non c'è nessuna domanda con quel tasto");
    const persona = { id: Number(daChat) };
    this.coda.push({
      update_id: this.prossimoAggiornamento++,
      callback_query: {
        id: `q${this.prossimoAggiornamento}`,
        from: persona,
        message: { message_id: m.message_id, date: m.date, chat: persona },
        data: tasto.callback_data,
      },
    });
  }

  testi(): string[] {
    return this.messaggi.map((m) => m.text);
  }
}
