// L'email del sito: manda il link nuovo anche nella tua casella, da un account Gmail con una «password per le app».
// Parla direttamente col server di Gmail (SMTP cifrato, porta 465), senza programmi in più. La password per le app
// sta solo nel file dei segreti del sito e non compare mai: né a schermo, né nei messaggi, né negli errori.
import { connect } from "node:tls";
import { giornoLocale } from "./orologio.ts";

export interface Posta {
  server: string;
  porta: number;
  /** l'indirizzo Gmail che manda: è anche il nome con cui si entra */
  da: string;
  /** dove arriva l'email: di solito lo stesso indirizzo */
  a: string;
  password: string;
}

export interface Email {
  oggetto: string;
  testo: string;
  html?: string;
  /** il Message-ID, con le parentesi angolate */
  id: string;
  /** il Message-ID della prima email della giornata: le altre si mettono nella stessa conversazione */
  radice?: string;
  data: number;
}

export class ErrorePosta extends Error {
  constructor(
    messaggio: string,
    readonly codice: number | null = null,
  ) {
    super(messaggio);
    this.name = "ErrorePosta";
  }
}

const INDIRIZZO = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

/** L'indirizzo email pulito (minuscolo, senza spazi intorno); null se non ha la forma di un indirizzo. */
export function indirizzoEmail(testo: string | undefined): string | null {
  const pulito = String(testo ?? "")
    .trim()
    .replace(/^mailto:/i, "")
    .toLowerCase();
  return INDIRIZZO.test(pulito) && pulito.length <= 254 ? pulito : null;
}

/** Il server da cui manda quell'indirizzo. Per ora solo Gmail: è l'unico provato. */
export function serverDi(indirizzo: string): { server: string; porta: number } | null {
  const dominio = indirizzo.split("@")[1];
  return dominio === "gmail.com" || dominio === "googlemail.com" ? { server: "smtp.gmail.com", porta: 465 } : null;
}

// ───────────────────────────── l'email com'è fatta

const a76 = (base64: string) => base64.match(/.{1,76}/g)?.join("\r\n") ?? "";
const b64 = (testo: string) => Buffer.from(testo, "utf8").toString("base64");

/** Un'intestazione con lettere non inglesi (o emoji) va scritta in pezzi codificati, ognuno corto. */
export function intestazione(testo: string): string {
  if (/^[\x20-\x7e]*$/.test(testo)) return testo;
  const pezzi: string[] = [];
  let pezzo = "";
  for (const lettera of testo) {
    if (Buffer.byteLength(pezzo + lettera, "utf8") > 45) {
      pezzi.push(pezzo);
      pezzo = "";
    }
    pezzo += lettera;
  }
  if (pezzo) pezzi.push(pezzo);
  return pezzi.map((p) => `=?UTF-8?B?${b64(p)}?=`).join("\r\n ");
}

/** L'email intera, pronta da mandare: testo semplice e, se c'è, la versione col pulsante. */
export function componiEmail(p: Pick<Posta, "da" | "a">, m: Email): string {
  const confine = `desk-${m.id.replace(/[^A-Za-z0-9]/g, "").slice(0, 24)}`;
  // il testo va a capo con CRLF anche dentro la parte codificata, come vuole la posta
  const parte = (tipo: string, testo: string) => [`Content-Type: ${tipo}; charset=utf-8`, "Content-Transfer-Encoding: base64", "", a76(b64(testo.replace(/\r?\n/g, "\r\n")))];
  const righe = [
    `From: ${intestazione("Sito dei risultati")} <${p.da}>`,
    `To: <${p.a}>`,
    `Subject: ${intestazione(m.oggetto)}`,
    `Date: ${new Date(m.data).toUTCString().replace(/GMT$/, "+0000")}`,
    `Message-ID: ${m.id}`,
    ...(m.radice ? [`In-Reply-To: ${m.radice}`, `References: ${m.radice}`] : []),
    "MIME-Version: 1.0",
    ...(m.html
      ? [`Content-Type: multipart/alternative; boundary="${confine}"`, "", `--${confine}`, ...parte("text/plain", m.testo), `--${confine}`, ...parte("text/html", m.html), `--${confine}--`]
      : [...parte("text/plain", m.testo)]),
  ];
  return righe.join("\r\n").replace(/\r?\n/g, "\r\n");
}

// ───────────────────────────── la conversazione col server

/** Una connessione che legge e scrive righe. */
export interface Linea {
  riga(): Promise<string>;
  scrivi(testo: string): void;
  chiudi(): void;
}

export type Apri = (server: string, porta: number) => Promise<Linea>;

/** La connessione cifrata vera. «ca» serve solo alle prove, con un server finto. */
export function apriTls(server: string, porta: number, opzioni: { ca?: string; attesaMs?: number } = {}): Promise<Linea> {
  return new Promise((pronta, fallita) => {
    const s = connect({ host: server, port: porta, servername: server, ca: opzioni.ca });
    const righe: string[] = [];
    let resto = "";
    let errore: Error | null = null;
    let sveglia: (() => void) | null = null;
    const svegliati = () => {
      const f = sveglia;
      sveglia = null;
      f?.();
    };
    s.setEncoding("utf8");
    s.setTimeout(opzioni.attesaMs ?? 30_000, () => s.destroy(new ErrorePosta(`il server della posta (${server}) non risponde`)));
    s.on("data", (pezzo: string) => {
      resto += pezzo;
      for (let i = resto.indexOf("\n"); i >= 0; i = resto.indexOf("\n")) {
        righe.push(resto.slice(0, i).replace(/\r$/, ""));
        resto = resto.slice(i + 1);
      }
      svegliati();
    });
    s.on("error", (e: Error & { code?: string }) => {
      errore =
        e instanceof ErrorePosta
          ? e
          : /CERT|SELF_SIGNED|UNABLE_TO_VERIFY/.test(e.code ?? "")
            ? new ErrorePosta(`il collegamento cifrato col server della posta (${server}) non è sicuro: un antivirus o la rete lo stanno intercettando?`)
            : new ErrorePosta(`il server della posta (${server}) non si raggiunge: c'è la rete?`);
      fallita(errore);
      svegliati();
    });
    s.on("close", () => {
      errore ??= new ErrorePosta("il server della posta ha chiuso la connessione");
      svegliati();
    });
    s.once("secureConnect", () =>
      pronta({
        async riga() {
          while (!righe.length) {
            if (errore) throw errore;
            await new Promise<void>((r) => (sveglia = r));
          }
          return righe.shift()!;
        },
        scrivi: (testo) => void s.write(testo),
        chiudi: () => void s.end(),
      }),
    );
  });
}

export interface Risposta {
  codice: number;
  testo: string;
}

/** Una risposta del server, anche quando è su più righe («250-…» e poi «250 …»). */
export async function risposta(l: Linea): Promise<Risposta> {
  const testo: string[] = [];
  for (;;) {
    const m = /^(\d{3})(?:([ -])(.*))?$/.exec(await l.riga());
    if (!m) throw new ErrorePosta("il server della posta ha risposto in modo strano");
    testo.push(m[3] ?? "");
    if (m[2] !== "-") return { codice: Number(m[1]), testo: testo.join("\n") };
  }
}

/** Cosa vuol dire un rifiuto del server, a ogni passo. Mai il testo del server: niente che non sia spiegato. */
function rifiuto(passo: "saluto" | "entra" | "mittente" | "destinatario" | "email", codice: number): ErrorePosta {
  const occupato = codice >= 400 && codice < 500;
  const perche =
    passo === "entra" && codice === 534
      ? "Google vuole una password per le app (16 lettere), non la password normale dell'account"
      : passo === "entra" && codice === 535
        ? "Google non accetta la password per le app: forse è stata revocata, o non è di questo indirizzo. Fanne una nuova e salvala con «bun run sito email …»"
        : occupato
          ? `il server della posta adesso è occupato (codice ${codice}): riprovo col prossimo link`
          : passo === "destinatario"
            ? `il server della posta non accetta l'indirizzo che riceve (codice ${codice})`
            : passo === "email"
              ? `il server della posta non ha accettato l'email (codice ${codice}): forse si è superato il limite di email del giorno`
              : `il server della posta ha detto di no (codice ${codice})`;
  return new ErrorePosta(perche, codice);
}

/** Manda un'email: entra, la consegna, esce. Se qualcosa va storto lo dice in italiano, senza mai la password. */
export async function mandaEmail(p: Posta, m: Email, apri: Apri = (server, porta) => apriTls(server, porta)): Promise<void> {
  const l = await apri(p.server, p.porta);
  try {
    const passo = async (comando: string | null, attesi: number[], nome: Parameters<typeof rifiuto>[0]) => {
      if (comando !== null) l.scrivi(`${comando}\r\n`);
      const r = await risposta(l);
      if (!attesi.includes(r.codice)) throw rifiuto(nome, r.codice);
    };
    await passo(null, [220], "saluto");
    await passo("EHLO desk-sito", [250], "saluto");
    await passo(`AUTH PLAIN ${b64(`\0${p.da}\0${p.password}`)}`, [235], "entra");
    await passo(`MAIL FROM:<${p.da}>`, [250], "mittente");
    await passo(`RCPT TO:<${p.a}>`, [250, 251], "destinatario");
    await passo("DATA", [354], "email");
    // una riga che comincia col punto va raddoppiata, altrimenti il server la prende per la fine
    await passo(`${componiEmail(p, m).replace(/^\./gm, "..")}\r\n.`, [250], "email");
    // l'email è già consegnata: il saluto finale è cortesia, se non arriva non importa
    l.scrivi("QUIT\r\n");
    await risposta(l).catch(() => undefined);
  } finally {
    l.chiudi();
  }
}

// ───────────────────────────── il postino

const esadecimale = (n: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(n))).toString("hex");

/**
 * Manda le email del sito. Quelle dello stesso giorno finiscono in una conversazione sola, così in casella c'è una riga
 * al giorno e non novanta. «posta» si rilegge a ogni email: se la togli o la cambi, vale subito.
 */
export class Postino {
  private radice: { id: string; giorno: string } | null = null;

  constructor(
    private posta: () => Posta | null,
    private fuso: string,
    private adesso: () => number = Date.now,
    private apri?: Apri,
  ) {}

  /** false se l'email non è preparata; un errore se non parte. */
  async manda(oggetto: string, testo: string, html?: string): Promise<boolean> {
    const p = this.posta();
    if (!p) return false;
    const data = this.adesso();
    const giorno = giornoLocale(data, this.fuso);
    const id = `<${esadecimale(12)}.desk-sito@${p.da.split("@")[1]}>`;
    const radice = this.radice?.giorno === giorno ? this.radice.id : undefined;
    await mandaEmail(p, { oggetto, testo, html, id, radice, data }, this.apri);
    if (!radice) this.radice = { id, giorno };
    return true;
  }
}

/**
 * Cosa non va in quello che è arrivato come password per le app, detto senza mostrarlo. null se va bene.
 * Contano solo le lettere: spazi, trattini, virgolette e segni invisibili che a volte arrivano con la copia si buttano.
 */
export function difettoPasswordApp(incollato: string, comeIncollare: string): string | null {
  const grezza = incollato.replace(/\x1b\[20[01]~/g, "").trim();
  if (!grezza) return `Non è arrivato niente. ${comeIncollare} Poi premi Invio una volta.`;
  if (/[\x00-\x08\x0e-\x1f\x7f]/.test(grezza)) return `Non è arrivata la password ma un tasto: di solito è Ctrl+V. ${comeIncollare}`;
  if (/\d/.test(grezza)) return "Quella che è arrivata ha dei numeri, quindi non è la password per le app (sono solo lettere): forse è la password normale dell'account, che qui non va e non serve. Prendi le 16 lettere che Google mostra dopo «Crea».";
  const lettere = grezza.replace(/[^A-Za-z]/g, "").length;
  if (lettere === 16) return null;
  const quante = lettere === 0 ? "nessuna lettera" : lettere === 1 ? "una lettera sola" : `${lettere} lettere`;
  return `Sono arrivate ${quante} invece di 16. ${lettere < 16 ? "La copia ha preso solo un pezzo (col doppio clic se ne prende un gruppo solo): seleziona tutti e quattro i gruppi trascinando il mouse, oppure scrivile a mano, con o senza spazi: le vedi sulla pagina di Google." : "Insieme alla password è arrivato dell'altro testo: copia solo le 16 lettere del riquadro, oppure scrivile a mano."} ${comeIncollare}`;
}

/** La password per le app come la vuole Google: le 16 lettere attaccate, minuscole; il resto non conta. */
export function passwordApp(incollato: string): string {
  return incollato
    .replace(/\x1b\[20[01]~/g, "")
    .replace(/[^A-Za-z]/g, "")
    .toLowerCase();
}
