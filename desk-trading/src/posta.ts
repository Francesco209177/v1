// Il secondo canale: la posta. Quello che il desk mi scrive arriva anche per mail, e a una proposta posso rispondere da lì.
// Qui si compongono le mail e si leggono le risposte; chi parla davvero con Gmail sta in gmail.ts.
import type { Orologio } from "./orologio.ts";

export class ErrorePosta extends Error {
  constructor(
    messaggio: string,
    /** rete: Gmail non si raggiunge. accesso: non accetta indirizzo o password. risposta: ha risposto, ma di no o in modo strano. */
    public tipo: "rete" | "accesso" | "risposta" = "risposta",
  ) {
    super(messaggio);
  }
}

/** Da dove riprendere a leggere la casella: il numero dell'ultimo messaggio visto, e la «validità» che gli dà senso. */
export interface Cursore {
  validita: number;
  ultimo: number;
}

/** Un messaggio arrivato in casella, com'è: solo le intestazioni. Il corpo si chiede a parte, e solo se serve. */
export interface Grezza {
  uid: number;
  /** quando la casella l'ha ricevuto, in millisecondi */
  ricevuta: number;
  intestazioni: string;
}

/** Chi porta la posta: spedisce un messaggio già composto e dice cosa è arrivato dopo il cursore. Non cambia mai niente nella casella. */
export interface TrasportoPosta {
  spedisci(da: string, a: string, messaggio: string): Promise<void>;
  /** Con cursore null non legge niente: dice solo da dove partire. */
  arrivi(dopo: Cursore | null): Promise<{ cursore: Cursore; lettere: Grezza[] }>;
  /** L'inizio del corpo di un messaggio, così com'è stato spedito. */
  corpo(uid: number): Promise<Uint8Array>;
  chiudi(): void;
}

export interface ContoPosta {
  /** la casella da cui il desk spedisce e in cui legge le risposte */
  indirizzo: string;
  /** dove voglio ricevere le mail, e l'unico indirizzo da cui una risposta vale */
  destinatario: string;
}

export interface Lettera {
  oggetto: string;
  testo: string;
  /** solo per le proposte: il riferimento a cui si risponde e il numero della proposta */
  proposta?: { rif: string; id: string };
}

export type ArrivoPosta =
  | { uid: number; tipo: "risposta"; scelta: "si" | "no"; rif: string; ricevutoAlle: number }
  /** incerta: è mia e parla di una proposta, ma la prima riga non è né SI né NO */
  | { uid: number; tipo: "incerta"; rif: string; ricevutoAlle: number }
  /** estranea: parla di una proposta ma non viene dal mio indirizzo */
  | { uid: number; tipo: "estranea"; ricevutoAlle: number };

const A_CAPO = "\r\n";
const MINUTO = 60_000;
/** Una risposta più vecchia di così non può riguardare una proposta ancora viva (durano dieci minuti): non si guarda nemmeno. */
export const FINESTRA_RISPOSTE_MS = 20 * MINUTO;
/** Dopo un guasto non si riprova subito: la posta non deve mai rallentare il desk. */
const PAUSA_DOPO_GUASTO_MS = 2 * MINUTO;
/** Gmail blocca per un giorno chi spedisce troppo: il desk si ferma molto prima. */
export const LIMITE_MAIL_AL_GIORNO = 300;
const INTESTAZIONE_DESK = "X-Desk-Trading";
const ALFABETO_RIF = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** Un riferimento nuovo, impossibile da indovinare: sta solo nella mail della proposta, e chi risponde lo riporta. */
export function nuovoRif(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map((b) => ALFABETO_RIF[b % 32]).join("");
}

/** Un indirizzo che si può dare a un server di posta senza sorprese: niente spazi, a capo o parentesi angolari. */
export const indirizzoValido = (x: string): boolean => /^[^\s<>@"',;:\\]+@[^\s<>@"',;:\\]+\.[^\s<>@"',;:\\]+$/.test(x);

/** Gmail non guarda maiuscole, punti e «+qualcosa» prima della chiocciola: due modi di scrivere la stessa casella sono la stessa casella. */
export function stessoIndirizzo(a: string, b: string): boolean {
  const piano = (x: string): string => {
    const [nome = "", dominio = ""] = x.trim().toLowerCase().split("@");
    const casa = dominio === "googlemail.com" ? "gmail.com" : dominio;
    return casa === "gmail.com" ? `${nome.replace(/\+.*$/, "").replaceAll(".", "")}@${casa}` : `${nome}@${casa}`;
  };
  return a.includes("@") && piano(a) === piano(b);
}

// ───────────────────────────── comporre

const perRighe = (testo: string, lunghezza: number): string => testo.match(new RegExp(`.{1,${lunghezza}}`, "g"))?.join(A_CAPO) ?? "";
const base64 = (testo: string): string => perRighe(Buffer.from(testo, "utf8").toString("base64"), 76);
const fuga = (testo: string): string => testo.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

/** Un'intestazione con accenti o faccine va scritta in codice (RFC 2047), a pezzi che non spezzano mai un carattere. */
function intestazioneCodificata(testo: string): string {
  if (/^[\x20-\x7e]*$/.test(testo) && testo.length <= 60) return testo;
  const pezzi: string[] = [];
  let pezzo = "";
  for (const carattere of testo) {
    if (Buffer.byteLength(pezzo + carattere, "utf8") > 42) {
      pezzi.push(pezzo);
      pezzo = "";
    }
    pezzo += carattere;
  }
  if (pezzo) pezzi.push(pezzo);
  return pezzi.map((p) => `=?UTF-8?B?${Buffer.from(p, "utf8").toString("base64")}?=`).join(`${A_CAPO} `);
}

/** L'indirizzo che un tasto apre: una mail già pronta per il desk, con la scelta e il riferimento nell'oggetto. */
export function collegamento(conto: ContoPosta, scelta: "si" | "no", proposta: { rif: string; id: string }): string {
  const parola = scelta === "si" ? "PROCEDI" : "LASCIA";
  const oggetto = `${parola} ${proposta.id} (SIMULAZIONE) [rif ${proposta.rif}]`;
  const corpo = `Premi Invia così com'è: ${scelta === "si" ? "«Procedi»" : "«Lascia stare»"} sulla proposta ${proposta.id} del desk simulato.`;
  return `mailto:${conto.indirizzo}?subject=${encodeURIComponent(oggetto)}&body=${encodeURIComponent(corpo)}`;
}

const ISTRUZIONI =
  "Per rispondere da qui: premi uno dei due tasti (si apre una mail già pronta: premi Invia e basta), oppure rispondi a questa mail scrivendo nella prima riga solo SI oppure NO. " +
  "Vale la prima risposta che arriva, da qui o da Telegram, entro l'ora indicata. È una SIMULAZIONE: nessun ordine vero.";

function paginaDi(conto: ContoPosta, l: Lettera): string {
  const tasto = (scelta: "si" | "no", scritta: string, colore: string) =>
    `<td style="padding:0 12px 12px 0"><a href="${fuga(collegamento(conto, scelta, l.proposta!))}" style="display:inline-block;padding:14px 24px;background:${colore};color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;font-size:16px">${scritta}</a></td>`;
  const tasti = l.proposta
    ? `<table role="presentation" cellspacing="0" cellpadding="0" border="0"><tr>${tasto("si", "✅ Procedi", "#1a7f37")}${tasto("no", "❌ Lascia stare", "#b42318")}</tr></table>` +
      `<p style="margin:6px 0 0;font-size:13px;color:#52606d">${fuga(ISTRUZIONI)}</p>`
    : "";
  return (
    `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#1f2933">` +
    `<div style="white-space:pre-wrap;margin:0 0 18px">${fuga(l.testo)}</div>${tasti}</div>`
  );
}

/** Il messaggio pronto da spedire. Solo caratteri semplici e righe corte: il testo vero viaggia in base64. */
export function componi(conto: ContoPosta, l: Lettera, adesso: Date): string {
  const confine = `desk-${nuovoRif().toLowerCase()}`;
  const oggetto = l.proposta ? `${l.oggetto} [rif ${l.proposta.rif}]` : l.oggetto;
  const testo = l.proposta ? `${l.testo}\n\n${ISTRUZIONI}` : l.testo;
  const parte = (tipo: string, contenuto: string) => [`--${confine}`, `Content-Type: ${tipo}; charset=UTF-8`, "Content-Transfer-Encoding: base64", "", base64(contenuto)];
  return [
    `From: "Desk di trading (SIMULAZIONE)" <${conto.indirizzo}>`,
    `To: <${conto.destinatario}>`,
    `Subject: ${intestazioneCodificata(oggetto)}`,
    `Date: ${adesso.toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${nuovoRif().toLowerCase()}.${+adesso}@${conto.indirizzo.split("@")[1]}>`,
    "MIME-Version: 1.0",
    // Dice ai risponditori automatici di non rispondere, e al desk che questa mail è sua: non la prende mai per una risposta.
    "Auto-Submitted: auto-generated",
    `${INTESTAZIONE_DESK}: simulazione`,
    `Content-Type: multipart/alternative; boundary="${confine}"`,
    "",
    ...parte("text/plain", testo.replaceAll("\n", A_CAPO)),
    ...parte("text/html", paginaDi(conto, l)),
    `--${confine}--`,
    "",
  ].join(A_CAPO);
}

// ───────────────────────────── leggere

/** Il valore di un'intestazione (le righe che continuano a capo tornano una riga sola). null se non c'è. */
export function campo(intestazioni: string, nome: string): string | null {
  const righe = intestazioni.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/);
  const cercata = `${nome.toLowerCase()}:`;
  const riga = righe.find((r) => r.toLowerCase().startsWith(cercata));
  return riga === undefined ? null : riga.slice(cercata.length).trim();
}

function daStampabile(testo: string): Buffer {
  const pulito = testo.replace(/=\r?\n/g, "");
  const byte: number[] = [];
  for (let i = 0; i < pulito.length; i++) {
    const esadecimale = pulito[i] === "=" ? /^[0-9A-Fa-f]{2}/.exec(pulito.slice(i + 1, i + 3)) : null;
    if (esadecimale) {
      byte.push(Number.parseInt(esadecimale[0], 16));
      i += 2;
    } else byte.push(pulito.charCodeAt(i) & 0xff);
  }
  return Buffer.from(byte);
}

function inChiaro(byte: Uint8Array, alfabeto: string): string {
  try {
    return new TextDecoder(alfabeto.trim().toLowerCase() || "utf-8").decode(byte);
  } catch {
    return new TextDecoder("utf-8").decode(byte);
  }
}

/** Un'intestazione scritta in codice (=?UTF-8?B?…?= oppure ?Q?) torna testo normale. */
export function decodificaIntestazione(valore: string): string {
  return valore
    .replace(/\r?\n[ \t]+/g, " ")
    .replace(/(\?=)\s+(?==\?)/g, "$1")
    .replace(/=\?([^?\s]+)\?([bBqQ])\?([^?\s]*)\?=/g, (_tutto, alfabeto: string, codice: string, testo: string) =>
      inChiaro(codice.toLowerCase() === "b" ? Buffer.from(testo, "base64") : daStampabile(testo.replaceAll("_", " ")), alfabeto),
    );
}

/** L'indirizzo di chi scrive, se è uno solo e si legge senza dubbi. */
export function mittenteDi(intestazioni: string): string | null {
  const da = campo(intestazioni, "from");
  if (da === null) return null;
  const trovati = da.match(/[^\s<>"',;:()]+@[^\s<>"',;:()]+/g) ?? [];
  return trovati.length === 1 ? trovati[0]! : null;
}

function senzaTag(pagina: string): string {
  return pagina
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(div|p|tr|li|h\d|blockquote)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replaceAll("&nbsp;", " ")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");
}

/** Il testo di un messaggio (o di una sua parte): se è fatto di più parti si prende quella di testo semplice, altrimenti la pagina senza i tag. */
function testoDi(tipo: string, codifica: string, grezzo: string, livello = 0): string {
  const qualita = tipo.toLowerCase();
  if (qualita.startsWith("multipart/")) {
    const confine = /boundary\s*=\s*(?:"([^"]+)"|([^\s;]+))/i.exec(tipo);
    if (!confine || livello > 3) return "";
    let pagina = "";
    for (const parte of grezzo.split(`--${confine[1] ?? confine[2]}`).slice(1)) {
      if (parte.startsWith("--")) break;
      const taglio = /\r?\n\r?\n/.exec(parte);
      const testa = taglio ? parte.slice(0, taglio.index) : parte;
      const resto = taglio ? parte.slice(taglio.index + taglio[0].length) : "";
      const tipoParte = campo(testa.trimStart(), "content-type") ?? "text/plain";
      const letto = testoDi(tipoParte, campo(testa.trimStart(), "content-transfer-encoding") ?? "7bit", resto, livello + 1);
      if (!letto.trim()) continue;
      if (!tipoParte.toLowerCase().startsWith("text/html")) return letto;
      pagina ||= letto;
    }
    return pagina;
  }
  if (!qualita.startsWith("text/")) return "";
  const comeArriva = codifica.trim().toLowerCase();
  let byte: Buffer;
  if (comeArriva === "base64") {
    // Del corpo si legge solo l'inizio: un base64 tagliato a metà si accorcia al multiplo di quattro.
    const solo = grezzo.replace(/[^A-Za-z0-9+/]/g, "");
    byte = Buffer.from(solo.slice(0, solo.length - (solo.length % 4)), "base64");
  } else byte = comeArriva === "quoted-printable" ? daStampabile(grezzo) : Buffer.from(grezzo, "latin1");
  const testo = inChiaro(byte, /charset\s*=\s*"?([^\s;"]+)/i.exec(tipo)?.[1] ?? "utf-8");
  return qualita.startsWith("text/html") ? senzaTag(testo) : testo;
}

/** La prima riga scritta in una mail: è lì che si legge la risposta. */
export function primaRigaDi(intestazioni: string, corpo: Uint8Array): string {
  const testo = testoDi(campo(intestazioni, "content-type") ?? "text/plain", campo(intestazioni, "content-transfer-encoding") ?? "7bit", Buffer.from(corpo).toString("latin1"));
  return (
    testo
      .split(/\r?\n/)
      .map((r) => r.trim())
      .find(Boolean) ?? ""
  );
}

/**
 * La scelta scritta in una riga. Vale solo se la riga è tutta lì: «si», «sì», «procedi», «no», «lascia stare».
 * «Si potrebbe aspettare?» comincia per «si» ma non è un sì: nel dubbio non si registra niente.
 */
export function sceltaDi(riga: string): "si" | "no" | null {
  const parole = riga
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z]+/g, " ")
    .trim();
  if (parole === "si" || parole === "procedi") return "si";
  if (parole === "no" || parole === "lascia" || parole === "lascia stare") return "no";
  return null;
}

// ───────────────────────────── il canale

export class Posta {
  /** perché l'ultima mail non è partita; null se la posta parte */
  private erroreSpedizione: string | null = null;
  /** perché non si riesce a leggere la casella; null se si legge */
  private erroreLettura: string | null = null;
  private rispedisciDopo = 0;
  private rileggiDopo = 0;
  private giorno = "";
  private oggi = 0;
  private nonPartite = 0;
  private fila: Promise<void> = Promise.resolve();

  constructor(
    private trasporto: TrasportoPosta,
    readonly conto: ContoPosta,
    private orologio: Orologio,
  ) {}

  /** Mette una mail in partenza e torna subito: il desk non aspetta mai la posta. Se non parte lo si viene a sapere da guasti(). */
  manda(l: Lettera): void {
    this.fila = this.fila.then(() => this.spedisci(l)).catch(() => {});
  }

  /** Si risolve quando tutto quello che era in partenza è partito, oppure è stato lasciato perdere. */
  finita(): Promise<void> {
    return this.fila;
  }

  private async spedisci(l: Lettera): Promise<void> {
    const adesso = this.orologio.adesso();
    const giorno = adesso.toISOString().slice(0, 10);
    if (giorno !== this.giorno) {
      this.giorno = giorno;
      this.oggi = 0;
    }
    if (this.oggi >= LIMITE_MAIL_AL_GIORNO) {
      this.nonPartite++;
      this.erroreSpedizione = `oggi sono già partite ${LIMITE_MAIL_AL_GIORNO} mail: per non farsi bloccare da Gmail il desk non ne spedisce altre fino a domani`;
      return;
    }
    if (this.erroreSpedizione !== null && +adesso < this.rispedisciDopo) {
      this.nonPartite++;
      return;
    }
    try {
      await this.trasporto.spedisci(this.conto.indirizzo, this.conto.destinatario, componi(this.conto, l, adesso));
      this.oggi++;
      this.erroreSpedizione = null;
    } catch (e) {
      this.nonPartite++;
      this.erroreSpedizione = e instanceof ErrorePosta ? e.message : "errore imprevisto";
      this.rispedisciDopo = +adesso + PAUSA_DOPO_GUASTO_MS;
    }
  }

  /** Cosa non va adesso, in parole; null dove tutto funziona. */
  guasti(): { spedizione: string | null; lettura: string | null } {
    return { spedizione: this.erroreSpedizione, lettura: this.erroreLettura };
  }

  /** Quante mail non sono partite dall'ultima volta che l'ho chiesto. */
  perse(): number {
    const quante = this.nonPartite;
    this.nonPartite = 0;
    return quante;
  }

  /** Le risposte arrivate dopo il cursore, già capite. null se la casella non si riesce a leggere. */
  async arrivi(dopo: Cursore | null): Promise<{ cursore: Cursore; arrivi: ArrivoPosta[] } | null> {
    const adesso = +this.orologio.adesso();
    if (this.erroreLettura !== null && adesso < this.rileggiDopo) return null;
    try {
      const { cursore, lettere } = await this.trasporto.arrivi(dopo);
      const arrivi: ArrivoPosta[] = [];
      for (const lettera of lettere) {
        const capita = await this.capisci(lettera, adesso);
        if (capita) arrivi.push(capita);
      }
      this.erroreLettura = null;
      return { cursore, arrivi };
    } catch (e) {
      this.erroreLettura = e instanceof ErrorePosta ? e.message : "errore imprevisto";
      this.rileggiDopo = adesso + PAUSA_DOPO_GUASTO_MS;
      return null;
    }
  }

  /** Di tutto quello che arriva in casella interessa solo ciò che porta il riferimento di una proposta: il resto non si guarda e non si scrive da nessuna parte. */
  private async capisci(l: Grezza, adesso: number): Promise<ArrivoPosta | null> {
    if (l.ricevuta < adesso - FINESTRA_RISPOSTE_MS) return null;
    // Le mail del desk stesso (se spedisce e riceve nella stessa casella) e quelle dei risponditori automatici non sono risposte.
    if (campo(l.intestazioni, INTESTAZIONE_DESK) !== null) return null;
    if (/^auto-/i.test(campo(l.intestazioni, "auto-submitted") ?? "")) return null;
    const oggetto = decodificaIntestazione(campo(l.intestazioni, "subject") ?? "");
    const rif = /\[rif ([A-Z2-7]{16})\]/i.exec(oggetto)?.[1]?.toUpperCase();
    if (!rif) return null;
    const mittente = mittenteDi(l.intestazioni);
    if (mittente === null || !stessoIndirizzo(mittente, this.conto.destinatario)) return { uid: l.uid, tipo: "estranea", ricevutoAlle: adesso };
    // Dal tasto: la scelta è la prima parola dell'oggetto. Da una risposta scritta: è la prima riga del testo.
    const tasto = /^\s*(procedi|lascia)\b/i.exec(oggetto)?.[1]?.toLowerCase();
    const scelta = tasto ? (tasto === "procedi" ? "si" : "no") : sceltaDi(primaRigaDi(l.intestazioni, await this.trasporto.corpo(l.uid)));
    return scelta ? { uid: l.uid, tipo: "risposta", scelta, rif, ricevutoAlle: adesso } : { uid: l.uid, tipo: "incerta", rif, ricevutoAlle: adesso };
  }

  chiudi(): void {
    this.trasporto.chiudi();
  }
}

// ───────────────────────────── il gemello finto

export interface MailLetta {
  a: string;
  oggetto: string;
  testo: string;
  pagina: string;
  /** il messaggio com'è partito, byte per byte */
  grezzo: string;
}

/** Legge una mail composta dal desk: serve ai test e alla casella finta. */
export function leggiMail(a: string, grezzo: string): MailLetta {
  const taglio = grezzo.indexOf(`${A_CAPO}${A_CAPO}`);
  const intestazioni = grezzo.slice(0, taglio);
  const corpo = grezzo.slice(taglio + 4);
  const confine = /boundary="([^"]+)"/.exec(campo(intestazioni, "content-type") ?? "")?.[1] ?? "";
  const parte = (tipo: string): string => {
    const trovata = corpo.split(`--${confine}`).find((p) => (campo(p.trimStart(), "content-type") ?? "").startsWith(tipo)) ?? "";
    return Buffer.from(trovata.slice(trovata.indexOf(`${A_CAPO}${A_CAPO}`) + 4).replace(/\s/g, ""), "base64").toString("utf8");
  };
  return { a, oggetto: decodificaIntestazione(campo(intestazioni, "subject") ?? ""), testo: parte("text/plain").replaceAll(A_CAPO, "\n"), pagina: parte("text/html"), grezzo };
}

interface InCasella extends Grezza {
  corpo: Buffer;
}

/** Il gemello finto di Gmail: quello che il desk spedisce resta qui, e qui si fanno arrivare le risposte. Tutto in memoria. */
export class PostaFinta implements TrasportoPosta {
  spedite: MailLetta[] = [];
  /** true: spedire fallisce come quando Gmail non si raggiunge */
  nonParte = false;
  /** true: leggere la casella fallisce */
  nonSiLegge = false;
  validita = 1;
  private casella: InCasella[] = [];
  private prossimo = 1;

  constructor(
    private conto: ContoPosta,
    private orologio: Orologio,
  ) {}

  async spedisci(_da: string, a: string, messaggio: string): Promise<void> {
    if (this.nonParte) throw new ErrorePosta("Gmail non è raggiungibile", "rete");
    this.spedite.push(leggiMail(a, messaggio));
    // Come su Gmail: quello che spedisco a me stesso me lo ritrovo anche tra la posta in arrivo.
    if (stessoIndirizzo(a, this.conto.indirizzo)) {
      const taglio = messaggio.indexOf(`${A_CAPO}${A_CAPO}`);
      this.metti(messaggio.slice(0, taglio), Buffer.from(messaggio.slice(taglio + 4), "latin1"));
    }
  }

  async arrivi(dopo: Cursore | null): Promise<{ cursore: Cursore; lettere: Grezza[] }> {
    if (this.nonSiLegge) throw new ErrorePosta("Gmail non è raggiungibile", "rete");
    const ultimo = this.prossimo - 1;
    if (!dopo || dopo.validita !== this.validita) return { cursore: { validita: this.validita, ultimo }, lettere: [] };
    const lettere = this.casella.filter((m) => m.uid > dopo.ultimo).map(({ uid, ricevuta, intestazioni }) => ({ uid, ricevuta, intestazioni }));
    return { cursore: { validita: this.validita, ultimo: Math.max(ultimo, dopo.ultimo) }, lettere };
  }

  async corpo(uid: number): Promise<Uint8Array> {
    if (this.nonSiLegge) throw new ErrorePosta("Gmail non è raggiungibile", "rete");
    return this.casella.find((m) => m.uid === uid)?.corpo ?? new Uint8Array();
  }

  chiudi(): void {}

  private metti(intestazioni: string, corpo: Buffer): number {
    const uid = this.prossimo++;
    this.casella.push({ uid, ricevuta: +this.orologio.adesso(), intestazioni, corpo });
    return uid;
  }

  /** Qualcuno scrive alla casella del desk. Senza indicare il mittente, sono io. */
  arriva(oggetto: string, testo: string, da = this.conto.destinatario, altre: string[] = []): number {
    const intestazioni = [`From: Io <${da}>`, `To: <${this.conto.indirizzo}>`, `Subject: ${intestazioneCodificata(oggetto)}`, "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", ...altre].join(A_CAPO);
    return this.metti(intestazioni, Buffer.from(base64(testo), "latin1"));
  }

  /** Le proposte arrivate per posta, quelle coi due tasti. */
  proposte(): MailLetta[] {
    return this.spedite.filter((m) => m.pagina.includes("mailto:"));
  }

  /** Io che premo un tasto dell'ultima proposta (o di quella indicata) e poi Invia. */
  premi(scelta: "si" | "no", proposta = this.proposte().at(-1), da = this.conto.destinatario): number {
    const tasto = [...(proposta?.pagina ?? "").matchAll(/href="(mailto:[^"]+)"/g)].map((m) => m[1]!.replaceAll("&amp;", "&")).find((h) => decodeURIComponent(h).includes(scelta === "si" ? "PROCEDI" : "LASCIA"));
    if (!tasto) throw new Error("non c'è nessuna proposta con quel tasto");
    const parametri = new URLSearchParams(tasto.slice(tasto.indexOf("?") + 1));
    return this.arriva(parametri.get("subject") ?? "", parametri.get("body") ?? "", da);
  }

  /** Io che rispondo all'ultima proposta (o a quella indicata) scrivendo una riga sopra il testo citato, come fa Gmail. */
  rispondi(riga: string, proposta = this.proposte().at(-1), da = this.conto.destinatario): number {
    if (!proposta) throw new Error("non c'è nessuna proposta a cui rispondere");
    const citato = proposta.testo
      .split("\n")
      .map((r) => `> ${r}`)
      .join("\n");
    return this.arriva(`Re: ${proposta.oggetto}`, `${riga}\n\nIl giorno 3 mar 2026 Desk di trading ha scritto:\n${citato}\n`, da);
  }
}
