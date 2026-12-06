// Chi parla davvero con Gmail: spedisce (SMTP) e legge la casella (IMAP), su connessioni cifrate, con una «password per le app».
// La casella si apre in sola lettura: il desk non segna, non sposta e non cancella mai niente.
import type { Socket } from "node:net";
import { connect as connettiTls } from "node:tls";
import { type Cursore, ErrorePosta, type Grezza, indirizzoValido, type TrasportoPosta } from "./posta.ts";

export type Connetti = (host: string, porta: number) => Promise<Socket>;

export interface DoveGmail {
  smtp: { host: string; porta: number };
  imap: { host: string; porta: number };
  connetti: Connetti;
}

const ATTESA_MS = 15_000;
const RIGA_MASSIMA = 200_000;
const BLOCCO_MASSIMO = 4_000_000;
/** Del corpo di una risposta serve solo la prima riga: se ne legge l'inizio. */
const INIZIO_CORPO = 16_384;
/** Se la casella ha ricevuto moltissima posta mentre il desk era spento, si guardano solo gli ultimi messaggi. */
const MASSIMO_PER_GIRO = 50;
const CAMPI = "FROM SUBJECT CONTENT-TYPE CONTENT-TRANSFER-ENCODING AUTO-SUBMITTED X-DESK-TRADING";
const MESI = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Una connessione cifrata, col certificato del server controllato. */
export const connettiSicuro: Connetti = (host, porta) =>
  new Promise((riuscita, fallita) => {
    const presa = connettiTls({ host, port: porta, servername: host });
    const scadenza = setTimeout(() => {
      presa.destroy();
      fallita(new ErrorePosta("Gmail non è raggiungibile", "rete"));
    }, ATTESA_MS);
    presa.once("secureConnect", () => {
      clearTimeout(scadenza);
      riuscita(presa);
    });
    presa.once("error", () => {
      clearTimeout(scadenza);
      fallita(new ErrorePosta("Gmail non è raggiungibile", "rete"));
    });
  });

export const DOVE_GMAIL: DoveGmail = { smtp: { host: "smtp.gmail.com", porta: 465 }, imap: { host: "imap.gmail.com", porta: 993 }, connetti: connettiSicuro };

/** Legge da una connessione a righe oppure a blocchi di byte, con una scadenza: un server muto non blocca mai nessuno. */
class Filo {
  private arrivato: Buffer = Buffer.alloc(0);
  private sveglia: (() => void) | null = null;
  private finita = false;

  constructor(private presa: Socket) {
    presa.on("data", (dati: Buffer) => {
      this.arrivato = this.arrivato.length ? Buffer.concat([this.arrivato, dati]) : dati;
      this.sveglia?.();
    });
    const fine = () => {
      this.finita = true;
      this.sveglia?.();
    };
    presa.on("error", fine);
    presa.on("close", fine);
  }

  private async altro(): Promise<void> {
    if (this.finita) throw new ErrorePosta("Gmail ha chiuso la connessione", "rete");
    await new Promise<void>((arrivato, scaduto) => {
      const scadenza = setTimeout(() => {
        this.sveglia = null;
        scaduto(new ErrorePosta("Gmail non risponde", "rete"));
      }, ATTESA_MS);
      this.sveglia = () => {
        clearTimeout(scadenza);
        this.sveglia = null;
        arrivato();
      };
    });
  }

  async riga(): Promise<string> {
    for (;;) {
      const fine = this.arrivato.indexOf("\r\n");
      if (fine >= 0) {
        const riga = this.arrivato.subarray(0, fine).toString("latin1");
        this.arrivato = this.arrivato.subarray(fine + 2);
        return riga;
      }
      if (this.arrivato.length > RIGA_MASSIMA) throw new ErrorePosta("Gmail ha risposto in un modo che non capisco");
      await this.altro();
    }
  }

  async blocco(lunghezza: number): Promise<Buffer> {
    if (lunghezza > BLOCCO_MASSIMO) throw new ErrorePosta("Gmail ha risposto in un modo che non capisco");
    while (this.arrivato.length < lunghezza) await this.altro();
    const blocco = this.arrivato.subarray(0, lunghezza);
    this.arrivato = this.arrivato.subarray(lunghezza);
    return blocco;
  }

  scrivi(testo: string): void {
    this.presa.write(testo, "utf8");
  }

  chiudi(): void {
    this.presa.destroy();
  }
}

/** Qualunque cosa vada storta diventa un ErrorePosta con parole mie: quelle del server (o un comando con dentro la password) non escono mai. */
const comeErrore = (e: unknown): ErrorePosta => (e instanceof ErrorePosta ? e : new ErrorePosta("Gmail non è raggiungibile", "rete"));

// ───────────────────────────── spedire

async function rispostaSmtp(filo: Filo): Promise<number> {
  for (;;) {
    const riga = /^(\d{3})([ -])/.exec(await filo.riga());
    if (!riga) throw new ErrorePosta("Gmail ha risposto in un modo che non capisco");
    if (riga[2] === " ") return Number(riga[1]);
  }
}

function rifiutoSmtp(codice: number, passo: "accesso" | "destinatario" | "altro"): ErrorePosta {
  if (codice >= 400 && codice < 500) return new ErrorePosta(`Gmail chiede di riprovare più tardi (risposta ${codice})`);
  if (passo === "accesso" || codice === 530 || codice === 534 || codice === 535) return new ErrorePosta("Gmail non accetta l'indirizzo o la «password per le app» del desk", "accesso");
  if (passo === "destinatario") return new ErrorePosta(`Gmail rifiuta l'indirizzo a cui spedire (risposta ${codice})`);
  return new ErrorePosta(`Gmail ha rifiutato la mail (risposta ${codice})`);
}

async function passoSmtp(filo: Filo, comando: string | null, attesi: number[], passo: "accesso" | "destinatario" | "altro" = "altro"): Promise<void> {
  if (comando !== null) filo.scrivi(`${comando}\r\n`);
  const codice = await rispostaSmtp(filo);
  if (!attesi.includes(codice)) throw rifiutoSmtp(codice, passo);
}

/** Apre la connessione e si presenta. Con `messaggio` lo spedisce; senza, controlla solo che indirizzo e password siano accettati. */
async function smtp(dove: DoveGmail, utente: string, password: string, busta?: { da: string; a: string; messaggio: string }): Promise<void> {
  let filo: Filo | null = null;
  try {
    filo = new Filo(await dove.connetti(dove.smtp.host, dove.smtp.porta));
    await passoSmtp(filo, null, [220]);
    await passoSmtp(filo, "EHLO localhost", [250]);
    await passoSmtp(filo, `AUTH PLAIN ${Buffer.from(`\0${utente}\0${password}`, "utf8").toString("base64")}`, [235], "accesso");
    if (busta) {
      await passoSmtp(filo, `MAIL FROM:<${busta.da}>`, [250]);
      await passoSmtp(filo, `RCPT TO:<${busta.a}>`, [250, 251], "destinatario");
      await passoSmtp(filo, "DATA", [354]);
      // Una riga che comincia con un punto si raddoppia: da solo, il punto vuol dire «fine del messaggio».
      const corpo = busta.messaggio.replace(/\r?\n/g, "\r\n").replace(/^\./gm, "..");
      await passoSmtp(filo, `${corpo}${corpo.endsWith("\r\n") ? "" : "\r\n"}.`, [250]);
    }
    filo.scrivi("QUIT\r\n");
  } catch (e) {
    throw comeErrore(e);
  } finally {
    filo?.chiudi();
  }
}

// ───────────────────────────── leggere

/** Una risposta del server di lettura, tutta su una riga: al posto di ogni blocco di byte e di ogni testo tra virgolette c'è un segnaposto. */
interface RigaImap {
  testo: string;
  valori: Buffer[];
}

const SEGNAPOSTO = /\0(\d+)\0/;
const traVirgolette = (testo: string): string => `"${testo.replace(/[\\"]/g, "\\$&")}"`;

/** «06-Dec-2026 14:10:33 +0100» in millisecondi. NaN se non ha quella forma. */
export function dataImap(testo: string): number {
  const m = /^\s*(\d{1,2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})\s*$/.exec(testo);
  const mese = m ? MESI.indexOf(m[2]!.toLowerCase()) : -1;
  if (!m || mese < 0) return Number.NaN;
  const scarto = (m[7] === "-" ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9])) * 60_000;
  return Date.UTC(Number(m[3]), mese, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6])) - scarto;
}

class Imap {
  private filo: Filo | null = null;
  private contatore = 0;
  private aperta = false;
  private fila: Promise<unknown> = Promise.resolve();

  constructor(
    private dove: DoveGmail,
    private utente: string,
    private password: string,
  ) {}

  chiudi(): void {
    this.filo?.chiudi();
    this.filo = null;
    this.aperta = false;
  }

  private async riga(filo: Filo): Promise<RigaImap> {
    const valori: Buffer[] = [];
    let testo = "";
    for (;;) {
      const pezzo = await filo.riga();
      const blocco = /\{(\d+)\}$/.exec(pezzo);
      if (!blocco) {
        testo += pezzo;
        break;
      }
      valori.push(await filo.blocco(Number(blocco[1])));
      testo += `${pezzo.slice(0, blocco.index)}\0${valori.length - 1}\0`;
    }
    testo = testo.replace(/"((?:[^"\\]|\\.)*)"/g, (_tutto, dentro: string) => `\0${valori.push(Buffer.from(dentro.replace(/\\(.)/g, "$1"), "latin1")) - 1}\0`);
    return { testo, valori };
  }

  /** Manda un comando e raccoglie le risposte fino a quella che lo chiude. Se il server dice di no lancia `rifiuto`. */
  private async comando(testo: string, rifiuto: ErrorePosta = new ErrorePosta("Gmail ha rifiutato una richiesta di lettura della casella")): Promise<RigaImap[]> {
    const filo = this.filo!;
    const etichetta = `d${++this.contatore}`;
    filo.scrivi(`${etichetta} ${testo}\r\n`);
    const righe: RigaImap[] = [];
    for (;;) {
      const riga = await this.riga(filo);
      if (!riga.testo.startsWith(`${etichetta} `)) righe.push(riga);
      else if (/^OK\b/i.test(riga.testo.slice(etichetta.length + 1))) return righe;
      else throw rifiuto;
    }
  }

  private async entra(): Promise<void> {
    this.chiudi();
    const filo = new Filo(await this.dove.connetti(this.dove.imap.host, this.dove.imap.porta));
    this.filo = filo;
    if (!/^\* (OK|PREAUTH)\b/i.test(await filo.riga())) throw new ErrorePosta("Gmail ha risposto in un modo che non capisco");
    await this.comando(`LOGIN ${traVirgolette(this.utente)} ${traVirgolette(this.password)}`, new ErrorePosta("Gmail non accetta l'indirizzo o la «password per le app» del desk", "accesso"));
  }

  /** Apre la posta in arrivo in sola lettura e dice la sua validità e il numero che avrà il prossimo messaggio. */
  private async apri(): Promise<{ validita: number; prossimo: number }> {
    const righe = await this.comando("EXAMINE INBOX");
    const numero = (nome: string): number => Number(righe.map((r) => new RegExp(`\\[${nome} (\\d+)\\]`, "i").exec(r.testo)?.[1]).find(Boolean) ?? Number.NaN);
    const validita = numero("UIDVALIDITY");
    const prossimo = numero("UIDNEXT");
    if (!Number.isFinite(validita) || !Number.isFinite(prossimo)) throw new ErrorePosta("Gmail ha risposto in un modo che non capisco");
    this.aperta = true;
    return { validita, prossimo };
  }

  /** Un lavoro alla volta. Se la connessione tenuta aperta dall'ultima volta nel frattempo è caduta, si rifà da capo una volta sola. */
  private conSessione<T>(lavoro: () => Promise<T>): Promise<T> {
    const esito = this.fila.then(
      () => this.tenta(lavoro),
      () => this.tenta(lavoro),
    );
    this.fila = esito.catch(() => {});
    return esito;
  }

  private async tenta<T>(lavoro: () => Promise<T>): Promise<T> {
    const riusata = this.filo !== null;
    try {
      if (!this.filo) await this.entra();
      return await lavoro();
    } catch (primo) {
      this.chiudi();
      if (!riusata || comeErrore(primo).tipo !== "rete") throw comeErrore(primo);
      try {
        await this.entra();
        return await lavoro();
      } catch (secondo) {
        this.chiudi();
        throw comeErrore(secondo);
      }
    }
  }

  arrivi(dopo: Cursore | null): Promise<{ cursore: Cursore; lettere: Grezza[] }> {
    return this.conSessione(async () => {
      const { validita, prossimo } = await this.apri();
      const ultimo = prossimo - 1;
      if (!dopo || dopo.validita !== validita) return { cursore: { validita, ultimo }, lettere: [] };
      if (ultimo <= dopo.ultimo) return { cursore: dopo, lettere: [] };
      const da = Math.max(dopo.ultimo + 1, prossimo - MASSIMO_PER_GIRO);
      const righe = await this.comando(`UID FETCH ${da}:* (UID INTERNALDATE BODY.PEEK[HEADER.FIELDS (${CAMPI})])`);
      const lettere: Grezza[] = [];
      for (const riga of righe) {
        if (!/^\* \d+ FETCH \(/i.test(riga.testo)) continue;
        const uid = Number(/\bUID (\d+)/i.exec(riga.testo)?.[1]);
        const data = new RegExp(`INTERNALDATE ${SEGNAPOSTO.source}`, "i").exec(riga.testo);
        const testa = new RegExp(`BODY\\[HEADER\\.FIELDS \\([^)]*\\)\\] ${SEGNAPOSTO.source}`, "i").exec(riga.testo);
        const ricevuta = data ? dataImap(riga.valori[Number(data[1])]!.toString("latin1")) : Number.NaN;
        if (!(uid > dopo.ultimo) || !testa || !Number.isFinite(ricevuta)) continue;
        lettere.push({ uid, ricevuta, intestazioni: riga.valori[Number(testa[1])]!.toString("latin1") });
      }
      lettere.sort((a, b) => a.uid - b.uid);
      return { cursore: { validita, ultimo: Math.max(ultimo, ...lettere.map((l) => l.uid)) }, lettere };
    });
  }

  corpo(uid: number): Promise<Uint8Array> {
    return this.conSessione(async () => {
      if (!this.aperta) await this.apri();
      const righe = await this.comando(`UID FETCH ${uid} (BODY.PEEK[TEXT]<0.${INIZIO_CORPO}>)`);
      for (const riga of righe) {
        const testo = new RegExp(`BODY\\[TEXT\\](?:<\\d+>)? ${SEGNAPOSTO.source}`, "i").exec(riga.testo);
        if (/^\* \d+ FETCH \(/i.test(riga.testo) && testo) return riga.valori[Number(testo[1])]!;
      }
      return new Uint8Array();
    });
  }

  /** Entra, apre la posta in arrivo e saluta: serve solo a sapere se indirizzo e password vanno bene. */
  prova(): Promise<void> {
    return this.conSessione(async () => {
      await this.apri();
      this.filo?.scrivi("d0 LOGOUT\r\n");
      this.chiudi();
    });
  }
}

// ───────────────────────────── il trasporto

function controlla(utente: string, password: string): void {
  if (!indirizzoValido(utente)) throw new ErrorePosta("l'indirizzo della casella del desk non ha la forma di un indirizzo", "accesso");
  if (!password || /[\r\n\0]/.test(password)) throw new ErrorePosta("la «password per le app» del desk manca o contiene un a capo", "accesso");
}

/** Gmail vero, con l'indirizzo della casella del desk e la sua «password per le app». Gli errori non riportano mai né l'uno né l'altra. */
export function trasportoGmail(utente: string, password: string, dove: DoveGmail = DOVE_GMAIL): TrasportoPosta {
  const lettura = new Imap(dove, utente, password);
  return {
    async spedisci(da, a, messaggio) {
      controlla(utente, password);
      if (!indirizzoValido(da) || !indirizzoValido(a)) throw new ErrorePosta("l'indirizzo a cui spedire non ha la forma di un indirizzo");
      await smtp(dove, utente, password, { da, a, messaggio });
    },
    async arrivi(dopo) {
      controlla(utente, password);
      return lettura.arrivi(dopo);
    },
    async corpo(uid) {
      return lettura.corpo(uid);
    },
    chiudi() {
      lettura.chiudi();
    },
  };
}

/** Chiede a Gmail se indirizzo e password vanno bene, sia per spedire sia per leggere, senza spedire niente. */
export async function verificaGmail(utente: string, password: string, dove: DoveGmail = DOVE_GMAIL): Promise<"ok" | { tipo: ErrorePosta["tipo"]; motivo: string }> {
  const lettura = new Imap(dove, utente, password);
  try {
    controlla(utente, password);
    await smtp(dove, utente, password);
    await lettura.prova();
    return "ok";
  } catch (e) {
    const errore = comeErrore(e);
    return { tipo: errore.tipo, motivo: errore.message };
  } finally {
    lettura.chiudi();
  }
}
