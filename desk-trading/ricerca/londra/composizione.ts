// La composizione storica di FTSE 100 e FTSE 250 per l'audit di copertura. EODHD, con l'abbonamento di adesso, non la
// dà (i componenti degli indici rispondono «non compreso nel piano»): arriva da file sul PC, con la fonte riga per riga.
//
// I file stanno in ~/.desk-ricerca-londra/composizione/ (CSV con intestazione, separati da virgole, UTF-8):
//   iniziale.csv     indice,data,isin,ticker,nome,fonte
//                    i membri di ogni indice al giorno «data» (una composizione verificabile, per esempio quella in
//                    vigore il 2 gennaio 2020, con la fonte FTSE Russell);
//   variazioni.csv   data_effettiva,indice,azione,isin,ticker,nome,fonte
//                    azione = entra | esce; la data è la prima seduta in cui la variazione vale;
//   collegamenti.csv data,da_isin,da_ticker,a_isin,a_ticker,fonte        (facoltativo)
//                    cambi di ticker o di ISIN della stessa società;
//   periodi.csv      indice,dal,al,fonte                                    (facoltativo)
//                    i periodi in cui le variazioni sono complete; senza, si prende dalla data iniziale alla data finale;
//   sospensioni.csv  isin,ticker,dal_utc,al_utc,fonte                       (facoltativo)
//                    sospensioni confermate, con inizio e fine in UTC (AAAA-MM-GGTHH:MM).
// indice = FTSE100 | FTSE250. Il ticker è quello di Borsa (TIDM, es. «ABC.A» o «XYZ.») o di EODHD («ABC-A»): si accettano
// tutti e due. L'identificativo stabile è l'ISIN; senza ISIN il ticker; senza l'uno e l'altro il nome (allora il titolo
// conta tra i membri ma non ha barre da scaricare). Questi file restano sul PC: non vanno in git.
// «bun run londra componi» li scrive dalle fonti ufficiali (componi.ts).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { aggiungiGiorni } from "../../src/orologio.ts";
import { type Indice, INDICI, sedute } from "./calendario.ts";

export const FILE_COMPOSIZIONE = {
  iniziale: "iniziale.csv",
  variazioni: "variazioni.csv",
  collegamenti: "collegamenti.csv",
  periodi: "periodi.csv",
  sospensioni: "sospensioni.csv",
} as const;

export const INTESTAZIONI: Record<keyof typeof FILE_COMPOSIZIONE, string> = {
  iniziale: "indice,data,isin,ticker,nome,fonte",
  variazioni: "data_effettiva,indice,azione,isin,ticker,nome,fonte",
  collegamenti: "data,da_isin,da_ticker,a_isin,a_ticker,fonte",
  periodi: "indice,dal,al,fonte",
  sospensioni: "isin,ticker,dal_utc,al_utc,fonte",
};

/** Quanti membri può avere un indice in una seduta perché la composizione si consideri verificata. */
export const TOLLERANZA: Record<Indice, [number, number]> = { FTSE100: [98, 102], FTSE250: [245, 255] };

// ───────────────────────────── CSV

/** Un CSV semplice: virgole, virgolette doppie per i campi che ne contengono, prima riga = nomi delle colonne. */
export function leggiCsv(testo: string): Record<string, string>[] {
  const righe: string[][] = [];
  let campo = "";
  let riga: string[] = [];
  let virgolette = false;
  const t = testo.replace(/^\uFEFF/, "");
  for (let i = 0; i < t.length; i++) {
    const ch = t[i]!;
    if (virgolette) {
      if (ch === '"' && t[i + 1] === '"') {
        campo += '"';
        i++;
      } else if (ch === '"') virgolette = false;
      else campo += ch;
    } else if (ch === '"') virgolette = true;
    else if (ch === ",") {
      riga.push(campo);
      campo = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && t[i + 1] === "\n") i++;
      riga.push(campo);
      righe.push(riga);
      riga = [];
      campo = "";
    } else campo += ch;
  }
  if (campo || riga.length) {
    riga.push(campo);
    righe.push(riga);
  }
  const piene = righe.filter((r) => r.some((c) => c.trim()));
  if (!piene.length) return [];
  const nomi = piene[0]!.map((n) => n.trim().toLowerCase());
  return piene.slice(1).map((r) => Object.fromEntries(nomi.map((n, i) => [n, (r[i] ?? "").trim()])));
}

/** Il ticker nella forma di EODHD: maiuscolo, senza «.L»/«.LSE», senza il punto finale, gli altri punti diventano trattini. */
export function codiceEodhd(ticker: string): string {
  let t = ticker.trim().toUpperCase();
  t = t.replace(/\.(LSE|L)$/, "");
  t = t.replace(/\.+$/, "");
  return t.replace(/\./g, "-");
}

const ISIN = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;
const GIORNO = /^\d{4}-\d{2}-\d{2}$/;

// ───────────────────────────── la composizione

export interface Intervallo {
  /** primo giorno da membro (compreso) */
  dal: string;
  /** primo giorno non più membro (escluso); null = ancora membro alla fine dei dati */
  al: string | null;
}

export interface Composizione {
  /** gli intervalli da membro di ogni identificativo stabile, per indice */
  membri: Record<Indice, Map<string, Intervallo[]>>;
  /** i codici EODHD (senza «.LSE») di ogni identificativo */
  codici: Map<string, Set<string>>;
  /** gli ISIN di ogni identificativo (più d'uno se è cambiato) */
  isin: Map<string, Set<string>>;
  /** i periodi documentati di ogni indice */
  documentato: Record<Indice, Intervallo[]>;
  /** le sospensioni confermate: null se il file non c'è */
  sospensioni: { id: string; dal: number; al: number }[] | null;
  /** problemi trovati nei file: solo etichette, date e conteggi, mai ticker */
  problemi: string[];
  /** quali file c'erano */
  presenti: Record<keyof typeof FILE_COMPOSIZIONE, boolean>;
}

/** Union-find sugli identificativi, per collegare i cambi di ticker e di ISIN. */
class Unioni {
  private padre = new Map<string, string>();
  trova(x: string): string {
    let p = this.padre.get(x) ?? x;
    if (p === x) return x;
    p = this.trova(p);
    this.padre.set(x, p);
    return p;
  }
  unisci(a: string, b: string): void {
    const [ra, rb] = [this.trova(a), this.trova(b)];
    if (ra === rb) return;
    // Resta come rappresentante il più piccolo: l'identificativo non dipende dall'ordine delle righe.
    if (ra < rb) this.padre.set(rb, ra);
    else this.padre.set(ra, rb);
  }
}

/** Gli ISIN che EODHD associa ai codici di Londra (attivi e delistati), per collegare chi non ha l'ISIN nei file. */
export interface SimboloLondra {
  codice: string;
  isin: string | null;
  /** nome e tipo (Common Stock, ETF…), negli elenchi scaricati da questa versione in poi */
  nome?: string;
  tipo?: string;
}
export interface SimboliLondra {
  attivi: SimboloLondra[];
  delistati: SimboloLondra[];
}

export function leggiComposizione(cartella: string, simboli: SimboliLondra | null, fine: string): Composizione {
  const presenti = Object.fromEntries(Object.entries(FILE_COMPOSIZIONE).map(([k, f]) => [k, existsSync(join(cartella, f))])) as Composizione["presenti"];
  const leggi = (k: keyof typeof FILE_COMPOSIZIONE) => (presenti[k] ? leggiCsv(readFileSync(join(cartella, FILE_COMPOSIZIONE[k]), "utf8")) : []);
  const problemi: string[] = [];
  const iniziale = leggi("iniziale");
  const variazioni = leggi("variazioni");
  const collegamenti = leggi("collegamenti");
  const periodi = leggi("periodi");

  // L'identificativo di una riga: l'ISIN se c'è, se no il ticker (nella forma di EODHD).
  const isinDi = new Map<string, string>();
  for (const s of [...(simboli?.attivi ?? []), ...(simboli?.delistati ?? [])]) if (s.isin && ISIN.test(s.isin) && !isinDi.has(s.codice)) isinDi.set(s.codice, s.isin);
  const chiave = (isin: string, ticker: string, nome = ""): string | null => {
    const i = isin.trim().toUpperCase();
    if (ISIN.test(i)) return `I:${i}`;
    const t = ticker.trim() ? codiceEodhd(ticker) : "";
    if (!t) {
      const n = nome.trim().toLowerCase().replace(/\s+/g, " ");
      return n ? `N:${n}` : null;
    }
    const daEodhd = isinDi.get(t);
    return daEodhd ? `I:${daEodhd}` : `T:${t}`;
  };

  const unioni = new Unioni();
  const chiaviCollegate = new Set<string>();
  const codiciGrezzi = new Map<string, Set<string>>();
  const ricorda = (k: string, ticker: string) => {
    if (!ticker.trim()) return;
    if (!codiciGrezzi.has(k)) codiciGrezzi.set(k, new Set());
    codiciGrezzi.get(k)!.add(codiceEodhd(ticker));
  };
  for (const c of collegamenti) {
    const da = chiave(c.da_isin ?? "", c.da_ticker ?? "");
    const a = chiave(c.a_isin ?? "", c.a_ticker ?? "");
    if (!da || !a) {
      problemi.push(`collegamenti.csv: una riga senza ISIN né ticker da una parte (data ${c.data || "?"})`);
      continue;
    }
    unioni.unisci(da, a);
    chiaviCollegate.add(da).add(a);
    ricorda(da, c.da_ticker ?? "");
    ricorda(a, c.a_ticker ?? "");
  }

  type Evento = { data: string; indice: Indice; azione: "entra" | "esce"; k: string };
  const eventi: Evento[] = [];
  const inizio: Partial<Record<Indice, string>> = {};
  let scartate = 0;
  for (const r of iniziale) {
    const indice = r.indice?.toUpperCase().replace(/\s/g, "") as Indice;
    const k = chiave(r.isin ?? "", r.ticker ?? "", r.nome ?? "");
    if (!INDICI.includes(indice) || !GIORNO.test(r.data ?? "") || !k) {
      scartate++;
      continue;
    }
    if (inizio[indice] && inizio[indice] !== r.data) problemi.push(`iniziale.csv: ${indice} ha più di una data (${inizio[indice]} e ${r.data}): vale la prima`);
    inizio[indice] ??= r.data!;
    if (r.data !== inizio[indice]) continue;
    ricorda(k, r.ticker ?? "");
    eventi.push({ data: r.data!, indice, azione: "entra", k });
  }
  if (scartate) problemi.push(`iniziale.csv: ${scartate} righe senza indice, data o identificativo validi, lasciate fuori`);
  scartate = 0;
  for (const r of variazioni) {
    const indice = r.indice?.toUpperCase().replace(/\s/g, "") as Indice;
    const azione = r.azione?.toLowerCase();
    const k = chiave(r.isin ?? "", r.ticker ?? "", r.nome ?? "");
    if (!INDICI.includes(indice) || !GIORNO.test(r.data_effettiva ?? "") || (azione !== "entra" && azione !== "esce") || !k) {
      scartate++;
      continue;
    }
    ricorda(k, r.ticker ?? "");
    eventi.push({ data: r.data_effettiva!, indice, azione, k });
  }
  if (scartate) problemi.push(`variazioni.csv: ${scartate} righe senza data, indice, azione o identificativo validi, lasciate fuori`);

  // I codici di ogni identificativo stabile, compresi quelli che EODHD dà con lo stesso ISIN.
  const codici = new Map<string, Set<string>>();
  const isin = new Map<string, Set<string>>();
  const aggiungi = (m: Map<string, Set<string>>, id: string, v: string) => {
    if (!m.has(id)) m.set(id, new Set());
    m.get(id)!.add(v);
  };
  for (const [k, cs] of codiciGrezzi) for (const c of cs) aggiungi(codici, unioni.trova(k), c);
  const tutteLeChiavi = new Set([...eventi.map((e) => e.k), ...codiciGrezzi.keys(), ...chiaviCollegate]);
  for (const k of tutteLeChiavi) {
    const id = unioni.trova(k);
    if (k.startsWith("I:")) aggiungi(isin, id, k.slice(2));
  }
  for (const s of [...(simboli?.attivi ?? []), ...(simboli?.delistati ?? [])]) {
    if (!s.isin || !ISIN.test(s.isin)) continue;
    const k = `I:${s.isin}`;
    if (tutteLeChiavi.has(k)) aggiungi(codici, unioni.trova(k), s.codice);
  }

  // Gli intervalli: gli eventi in ordine di data; nello stesso giorno prima le uscite, poi le entrate.
  const membri = { FTSE100: new Map(), FTSE250: new Map() } as Record<Indice, Map<string, Intervallo[]>>;
  eventi.sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : a.azione === b.azione ? 0 : a.azione === "esce" ? -1 : 1));
  const conteggi = { doppie: 0, senzaEntrata: 0 };
  for (const e of eventi) {
    const id = unioni.trova(e.k);
    const lista = membri[e.indice].get(id) ?? [];
    const aperto = lista.at(-1)?.al === null ? lista.at(-1)! : null;
    if (e.azione === "entra") {
      if (aperto) {
        conteggi.doppie++;
        continue;
      }
      // Un'uscita e un'entrata nello stesso giorno (un cambio di ticker) non spezzano l'appartenenza.
      const ultimo = lista.at(-1);
      if (ultimo && ultimo.al === e.data) ultimo.al = null;
      else lista.push({ dal: e.data, al: null });
    } else {
      if (!aperto) {
        conteggi.senzaEntrata++;
        continue;
      }
      aperto.al = e.data;
    }
    membri[e.indice].set(id, lista);
  }
  if (conteggi.doppie) problemi.push(`variazioni: ${conteggi.doppie} entrate di chi era già nell'indice, ignorate`);
  if (conteggi.senzaEntrata) problemi.push(`variazioni: ${conteggi.senzaEntrata} uscite di chi non era nell'indice, ignorate`);

  // I periodi documentati.
  const documentato = { FTSE100: [], FTSE250: [] } as Record<Indice, Intervallo[]>;
  if (periodi.length) {
    for (const p of periodi) {
      const indice = p.indice?.toUpperCase().replace(/\s/g, "") as Indice;
      if (!INDICI.includes(indice) || !GIORNO.test(p.dal ?? "") || !GIORNO.test(p.al ?? "") || p.al! < p.dal!) {
        problemi.push("periodi.csv: una riga senza indice o con date non valide, lasciata fuori");
        continue;
      }
      documentato[indice].push({ dal: p.dal!, al: aggiungiGiorni(p.al!, 1) });
    }
  } else {
    for (const indice of INDICI) if (inizio[indice]) documentato[indice].push({ dal: inizio[indice]!, al: aggiungiGiorni(fine, 1) });
  }
  for (const indice of INDICI) {
    if (!inizio[indice]) {
      documentato[indice] = [];
      problemi.push(`${indice}: manca la composizione iniziale, quindi nessun periodo è documentato`);
      continue;
    }
    // Prima della composizione iniziale non si sa niente.
    documentato[indice] = documentato[indice].map((p) => ({ dal: p.dal < inizio[indice]! ? inizio[indice]! : p.dal, al: p.al })).filter((p) => p.al === null || p.al > p.dal);
  }

  // Le sospensioni confermate.
  let sospensioni: Composizione["sospensioni"] = null;
  if (presenti.sospensioni) {
    sospensioni = [];
    let cattive = 0;
    for (const r of leggi("sospensioni")) {
      const k = chiave(r.isin ?? "", r.ticker ?? "");
      const [dal, al] = [Date.parse(`${r.dal_utc}Z`), Date.parse(`${r.al_utc}Z`)];
      if (!k || !Number.isFinite(dal) || !Number.isFinite(al) || al <= dal) {
        cattive++;
        continue;
      }
      sospensioni.push({ id: unioni.trova(k), dal, al });
    }
    if (cattive) problemi.push(`sospensioni.csv: ${cattive} righe non valide, lasciate fuori`);
  }
  return { membri, codici, isin, documentato, sospensioni, problemi, presenti };
}

const dentro = (giorno: string, i: Intervallo) => giorno >= i.dal && (i.al === null || giorno < i.al);

export function membroIl(c: Composizione, indice: Indice, id: string, giorno: string): boolean {
  return (c.membri[indice].get(id) ?? []).some((i) => dentro(giorno, i));
}

export function membriIl(c: Composizione, indice: Indice, giorno: string): string[] {
  const fuori: string[] = [];
  for (const [id, lista] of c.membri[indice]) if (lista.some((i) => dentro(giorno, i))) fuori.push(id);
  return fuori;
}

/**
 * Le sedute in cui la composizione è verificata: dentro un periodo documentato e con un numero di membri plausibile.
 * Per le altre: le lacune, come intervalli di date con il motivo (nessun ticker).
 */
export function seduteVerificate(c: Composizione, indice: Indice, dal: string, al: string): { verificate: Set<string>; lacune: string[] } {
  const verificate = new Set<string>();
  const lacune: { dal: string; al: string; motivo: string }[] = [];
  const [min, max] = TOLLERANZA[indice];
  for (const g of sedute(dal, al)) {
    let motivo: string | null = null;
    if (!c.documentato[indice].some((p) => dentro(g, p))) motivo = "composizione non documentata";
    else {
      const n = membriIl(c, indice, g).length;
      if (n < min || n > max) motivo = `membri fuori dalla tolleranza ${min}–${max}`;
    }
    if (!motivo) {
      verificate.add(g);
      continue;
    }
    const ultima = lacune.at(-1);
    if (ultima && ultima.motivo === motivo && sedute(aggiungiGiorni(ultima.al, 1), g).length === 1) ultima.al = g;
    else lacune.push({ dal: g, al: g, motivo });
  }
  return { verificate, lacune: lacune.map((l) => `${indice}: dal ${l.dal} al ${l.al} (${sedute(l.dal, l.al).length} sedute) — ${l.motivo}`) };
}
