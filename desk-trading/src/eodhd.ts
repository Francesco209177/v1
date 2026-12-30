// Le barre da un minuto lette da EODHD, un fornitore a pagamento che le prende da Cboe Europe (Milano compresa) e dalle borse americane.
// Dal vivo dà solo le ultime due ore di minuti già chiusi: la storia più lunga la tiene il desk (vedi FonteViva in fonte.ts).
import { minutiLocali } from "./orologio.ts";
import { ErroreFonte, type FonteConStorico, validaBarre } from "./prezzi.ts";
import type { Barra } from "./tipi.ts";

const MINUTO = 60_000;
const GIORNO = 24 * 60 * MINUTO;
const VIVO = "https://ws.eodhistoricaldata.com/history";
const STORICO = "https://eodhd.com/api/intraday/";
const GIORNALIERO = "https://eodhd.com/api/eod/";
/** Il valore di adesso (con il ritardo che la fonte dichiara) di uno o più strumenti: qui serve solo per gli indici. */
const ISTANTANEA = "https://eodhd.com/api/real-time/";
/** Le notizie di un titolo, con data, titoli collegati e tono. Per i titoli di Milano la fonte risponde «simbolo non trovato». */
const NOTIZIE = "https://eodhd.com/api/news";
const NOTIZIE_PER_PAGINA = 1000;
/** La fonte non va oltre questo spostamento: per andare più indietro si stringe il periodo. */
const NOTIZIE_SPOSTAMENTO_MAX = 9000;
/** Lo storico al minuto si chiede al massimo per 120 giorni alla volta. */
const GIORNI_PER_RICHIESTA = 100;
const PAUSA_SE_TROPPE_MS = 2 * MINUTO;

/** Per l'America la fonte dà anche i minuti prima dell'apertura e dopo la chiusura: il desk guarda solo la seduta regolare (09:30–16:00 di New York). */
const SEDUTA_USA = { fuso: "America/New_York", da: 9 * 60 + 30, a: 16 * 60 };
const inSeduta = (mercato: "eu" | "us") => (b: Barra): boolean => {
  if (mercato === "eu") return true;
  const m = minutiLocali(b.t, SEDUTA_USA.fuso);
  return m >= SEDUTA_USA.da && m < SEDUTA_USA.a;
};

export type Scarica = (indirizzo: string, tempoMs?: number) => Promise<{ stato: number; corpo: string }>;

/** Dal vivo una risposta arriva in un attimo. Cento giorni di minuti di un titolo americano sono qualche megabyte: lì si aspetta di più. */
const TEMPO_VIVO_MS = 20_000;
const TEMPO_STORICO_MS = 3 * MINUTO;

export const scaricaVero: Scarica = async (indirizzo, tempoMs = TEMPO_VIVO_MS) => {
  const r = await fetch(indirizzo, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(tempoMs) });
  return { stato: r.status, corpo: await r.text() };
};

/** La forma di una chiave, senza mostrarla: lettere, cifre e punti, tutto attaccato. */
export const chiaveCredibile = (chiave: string): boolean => /^[A-Za-z0-9._-]{8,80}$/.test(chiave);

/** Le sigle sono quelle di EODHD: ENI.MI, SAP.XETRA; per l'America AAPL.US oppure AAPL. */
function mercatoDi(titolo: string): { mercato: "eu" | "us"; vivo: string; storico: string } {
  const [codice, borsa] = titolo.split(".");
  if (!borsa || borsa === "US") return { mercato: "us", vivo: codice!, storico: `${codice}.US` };
  return { mercato: "eu", vivo: titolo, storico: titolo };
}

function elenco(corpo: string, titolo: string): unknown[] {
  let dati: unknown;
  try {
    dati = JSON.parse(corpo);
  } catch {
    throw new ErroreFonte(`${titolo}: la risposta della fonte non si legge`, "dati");
  }
  if (!Array.isArray(dati)) throw new ErroreFonte(`${titolo}: la risposta della fonte non contiene un elenco di barre`, "dati");
  return dati;
}

/** Dal vivo le barre arrivano già nella forma del desk: t in millisecondi, poi o, h, l, c, v. */
export function leggiVive(corpo: string, titolo: string): Barra[] {
  return validaBarre(elenco(corpo, titolo), titolo);
}

/** Lo storico ha altri nomi e il tempo in secondi. Una riga coi prezzi vuoti è un minuto senza scambi: non è una barra e non lo diventa. */
export function leggiStoriche(corpo: string, titolo: string): Barra[] {
  const barre: Barra[] = [];
  for (const r of elenco(corpo, titolo) as Record<string, unknown>[]) {
    const [t, o, h, l, c, v] = [r?.timestamp, r?.open, r?.high, r?.low, r?.close, r?.volume];
    if (![t, o, h, l, c, v].every((x) => typeof x === "number" && Number.isFinite(x))) continue;
    barre.push({ t: (t as number) * 1000, o: o as number, h: h as number, l: l as number, c: c as number, v: v as number });
  }
  return validaBarre(barre, titolo);
}

/** Una giornata intera di un titolo, coi prezzi ufficiali di fine giornata: apertura, massimo, minimo, chiusura. */
export interface Giornaliera {
  giorno: string;
  o: number;
  h: number;
  l: number;
  c: number;
}

/** Le giornate come le dà «eod». Una riga senza i quattro prezzi, o coi prezzi che non stanno insieme, non c'è. */
export function leggiGiornaliere(corpo: string, titolo: string): Giornaliera[] {
  const fuori: Giornaliera[] = [];
  for (const r of elenco(corpo, titolo) as Record<string, unknown>[]) {
    const giorno = typeof r?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? r.date : null;
    const [o, h, l, c] = [r?.open, r?.high, r?.low, r?.close].map((x) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : null));
    if (!giorno || o == null || h == null || l == null || c == null) continue;
    if (h < Math.max(o, c, l) || l > Math.min(o, c, h)) continue;
    fuori.push({ giorno, o, h, l, c });
  }
  return fuori.sort((x, y) => (x.giorno < y.giorno ? -1 : x.giorno > y.giorno ? 1 : 0));
}

/** Una notizia, ridotta a quello che serve: quando è uscita, i titoli a cui la fonte la collega e il suo tono. */
export interface Notizia {
  /** in millisecondi */
  t: number;
  simboli: string[];
  /** il tono secondo la fonte, da -1 a 1; null se non lo dà */
  polarita: number | null;
}

/** Le notizie come le dà «news»: del testo non si tiene niente. */
export function leggiNotizie(corpo: string, titolo: string): Notizia[] {
  const fuori: Notizia[] = [];
  for (const r of elenco(corpo, titolo) as Record<string, unknown>[]) {
    const t = typeof r?.date === "string" ? Date.parse(r.date) : Number.NaN;
    if (!Number.isFinite(t)) continue;
    const simboli = Array.isArray(r.symbols) ? r.symbols.filter((s): s is string => typeof s === "string") : [];
    const p = (r.sentiment as Record<string, unknown> | undefined)?.polarity;
    fuori.push({ t, simboli, polarita: typeof p === "number" && Number.isFinite(p) ? p : null });
  }
  return fuori;
}

/** Il valore di un indice come lo dà la fonte: t in millisecondi, l'ora a cui si riferisce il valore. */
export interface Istantanea {
  codice: string;
  t: number;
  valore: number;
  /** la chiusura della seduta prima */
  ieri: number;
  apertura: number | null;
  massimo: number | null;
  minimo: number | null;
}

const numero = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

/**
 * La risposta di «real-time»: un oggetto se si chiede uno strumento solo, un elenco se se ne chiedono tanti. Gli strumenti
 * che la fonte non dà tornano con «NA» al posto dei numeri: qui non ci sono, e chi chiede se ne accorge.
 */
export function leggiIstantanee(corpo: string): Istantanea[] {
  let dati: unknown;
  try {
    dati = JSON.parse(corpo);
  } catch {
    throw new ErroreFonte("la risposta della fonte sugli indici non si legge", "dati");
  }
  const righe = (Array.isArray(dati) ? dati : [dati]) as Record<string, unknown>[];
  const fuori: Istantanea[] = [];
  for (const r of righe) {
    const codice = typeof r?.code === "string" ? r.code : null;
    const [t, valore, ieri] = [numero(r?.timestamp), numero(r?.close), numero(r?.previousClose)];
    if (!codice || t === null || valore === null || ieri === null || valore <= 0 || ieri <= 0) continue;
    const forse = (x: unknown) => {
      const n = numero(x);
      return n !== null && n > 0 ? n : null;
    };
    fuori.push({ codice, t: t * 1000, valore, ieri, apertura: forse(r.open), massimo: forse(r.high), minimo: forse(r.low) });
  }
  return fuori;
}

export class FonteEodhd implements FonteConStorico {
  nome = "EODHD";
  giorniDiStorico = 120;
  private soloFuori = new Map<string, number>();

  constructor(
    private chiave: string,
    private scarica: Scarica = scaricaVero,
  ) {}

  /** L'indirizzo porta la chiave: non finisce mai in un messaggio d'errore. */
  private async chiedi(indirizzo: string, titolo: string, tempoMs = TEMPO_VIVO_MS): Promise<string> {
    let risposta: { stato: number; corpo: string };
    try {
      risposta = await this.scarica(indirizzo, tempoMs);
    } catch {
      throw new ErroreFonte("la fonte dei prezzi non risponde", "rete");
    }
    const { stato } = risposta;
    if (stato === 200) return risposta.corpo;
    if (stato === 429) throw new ErroreFonte("la fonte dei prezzi ha risposto «troppe richieste»", "limite", PAUSA_SE_TROPPE_MS);
    if (stato === 401 || stato === 403) throw new ErroreFonte(`${titolo}: la fonte non riconosce la chiave, oppure l'abbonamento non comprende questi prezzi`, "configurazione");
    if (stato === 402) throw new ErroreFonte("la fonte dice che le richieste di oggi sono finite", "limite", 30 * MINUTO);
    if (stato === 404) throw new ErroreFonte(`${titolo}: la fonte non conosce questo titolo`, "dati");
    throw new ErroreFonte(`la fonte dei prezzi ha risposto ${stato}`, "rete");
  }

  /** Gli ultimi minuti chiusi: circa due ore. */
  async barre(titolo: string, _adesso: Date): Promise<Barra[]> {
    const { mercato, vivo } = mercatoDi(titolo);
    const corpo = await this.chiedi(`${VIVO}?market=${mercato}&symbol=${encodeURIComponent(vivo)}&api_token=${encodeURIComponent(this.chiave)}`, titolo);
    const tutte = leggiVive(corpo, titolo);
    const diSeduta = tutte.filter(inSeduta(mercato));
    if (!diSeduta.length && tutte.length) this.soloFuori.set(titolo, tutte.at(-1)!.t);
    else this.soloFuori.delete(titolo);
    return diSeduta;
  }

  fuoriSeduta(titolo: string): number | null {
    return this.soloFuori.get(titolo) ?? null;
  }

  /** Le giornate passate. La fonte le chiude due o tre ore dopo la fine della seduta, e fuori dall'America non le garantisce al minuto. */
  async storico(titolo: string, da: Date, a: Date): Promise<Barra[]> {
    const { mercato, storico } = mercatoDi(titolo);
    const tutte: Barra[] = [];
    for (let inizio = +da; inizio < +a; inizio += GIORNI_PER_RICHIESTA * GIORNO) {
      const fine = Math.min(inizio + GIORNI_PER_RICHIESTA * GIORNO, +a);
      const corpo = await this.chiedi(
        `${STORICO}${encodeURIComponent(storico)}?interval=1m&fmt=json&from=${Math.floor(inizio / 1000)}&to=${Math.ceil(fine / 1000)}&api_token=${encodeURIComponent(this.chiave)}`,
        titolo,
        TEMPO_STORICO_MS,
      );
      tutte.push(...leggiStoriche(corpo, titolo));
    }
    return validaBarre(tutte, titolo).filter(inSeduta(mercato));
  }

  /** Il valore di adesso di alcuni indici, con una richiesta sola. La fonte conta una richiesta per ogni sigla. */
  async istantanee(codici: string[]): Promise<Istantanea[]> {
    if (!codici.length) return [];
    const [primo, ...altri] = codici;
    const s = altri.length ? `&s=${altri.map(encodeURIComponent).join(",")}` : "";
    const corpo = await this.chiedi(`${ISTANTANEA}${encodeURIComponent(primo!)}?fmt=json${s}&api_token=${encodeURIComponent(this.chiave)}`, "Indici del mondo");
    return leggiIstantanee(corpo);
  }

  /** Le giornate intere tra due giorni (compresi), coi prezzi ufficiali. Per Milano ci sono, a differenza dei minuti. */
  async giornaliere(titolo: string, da: string, a: string): Promise<Giornaliera[]> {
    const { storico } = mercatoDi(titolo);
    const corpo = await this.chiedi(`${GIORNALIERO}${encodeURIComponent(storico)}?from=${da}&to=${a}&period=d&fmt=json&api_token=${encodeURIComponent(this.chiave)}`, titolo);
    return leggiGiornaliere(corpo, titolo).filter((g) => g.giorno >= da && g.giorno <= a);
  }

  /** Come le giornate intere, ma con apertura e chiusura corrette per dividendi e frazionamenti: servono a misurare quanto rende tenere un fondo. */
  async rettificate(titolo: string, da: string, a: string): Promise<{ giorno: string; o: number; c: number }[]> {
    const { storico } = mercatoDi(titolo);
    const corpo = await this.chiedi(`${GIORNALIERO}${encodeURIComponent(storico)}?from=${da}&to=${a}&period=d&fmt=json&api_token=${encodeURIComponent(this.chiave)}`, titolo, TEMPO_STORICO_MS);
    const buono = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x > 0;
    return (elenco(corpo, titolo) as Record<string, unknown>[])
      .flatMap((r) => (typeof r?.date === "string" && buono(r.open) && buono(r.close) && buono(r.adjusted_close) ? [{ giorno: r.date, o: (r.open * r.adjusted_close) / r.close, c: r.adjusted_close }] : []))
      .sort((x, y) => (x.giorno < y.giorno ? -1 : 1));
  }

  /** Le notizie tra due giorni (compresi), pagina per pagina. */
  async notizie(titolo: string, da: string, a: string): Promise<Notizia[]> {
    const { storico } = mercatoDi(titolo);
    const tutte: Notizia[] = [];
    for (let spostamento = 0; spostamento <= NOTIZIE_SPOSTAMENTO_MAX; spostamento += NOTIZIE_PER_PAGINA) {
      const corpo = await this.chiedi(
        `${NOTIZIE}?s=${encodeURIComponent(storico)}&from=${da}&to=${a}&limit=${NOTIZIE_PER_PAGINA}&offset=${spostamento}&fmt=json&api_token=${encodeURIComponent(this.chiave)}`,
        titolo,
        TEMPO_STORICO_MS,
      );
      const pagina = leggiNotizie(corpo, titolo);
      tutte.push(...pagina);
      if (pagina.length < NOTIZIE_PER_PAGINA) break;
    }
    return tutte;
  }

  /** La chiusura ufficiale di una giornata passata (un numero solo, non i minuti), oppure null se la fonte non ce l'ha. */
  async chiusuraDelGiorno(titolo: string, giorno: string): Promise<number | null> {
    const { storico } = mercatoDi(titolo);
    const corpo = await this.chiedi(`${GIORNALIERO}${encodeURIComponent(storico)}?from=${giorno}&to=${giorno}&period=d&fmt=json&api_token=${encodeURIComponent(this.chiave)}`, titolo);
    const riga = (elenco(corpo, titolo) as Record<string, unknown>[]).find((r) => r?.date === giorno);
    const chiusura = riga?.close;
    return typeof chiusura === "number" && Number.isFinite(chiusura) && chiusura > 0 ? chiusura : null;
  }
}
