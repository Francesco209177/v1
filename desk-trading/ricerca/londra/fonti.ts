// Le fonti vere della composizione storica di FTSE 100 e FTSE 250, scaricate sul PC in ~/.desk-ricerca-londra/fonti/
// (restano lì: nomi, codici e identificativi non vanno in git):
//   - lo storico ufficiale dei componenti di FTSE Russell (un PDF per indice, con le date effettive), letto con pdftotext;
//   - la lista dei componenti di oggi della Borsa di Londra (codice di Borsa, ISIN, SEDOL e nome; niente prezzi);
//   - gli avvisi FTSE Russell sul notiziario della Borsa dopo l'ultima data dello storico (nome, SEDOL, data effettiva);
//   - il registro delle imprese del Regno Unito, per i nomi di prima delle società che hanno cambiato nome.
// Nessuna di queste richieste usa la chiave di EODHD.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { aggiungiGiorni } from "../../src/orologio.ts";
import type { Indice } from "./calendario.ts";
import { type Componente, type EventoIndice, leggiAvviso, leggiRegistro, leggiStoria, nomiDiOggiDaRegistro, paroleNome, type RigaStoria, testoComunicato } from "./ricostruzione.ts";

export const URL_STORIA: Record<Indice, string> = {
  FTSE100: "https://www.lseg.com/content/dam/ftse-russell/en_us/documents/policy-documents/ftse-100-constituent-history.pdf",
  FTSE250: "https://www.lseg.com/content/dam/ftse-russell/en_us/documents/policy-documents/ftse-250-constituent-history.pdf",
};
export const CODICE_INDICE_BORSA: Record<Indice, string> = { FTSE100: "UKX", FTSE250: "MCX" };
export const urlLista = (indice: Indice) => `https://apidata.londonstockexchange.com/instrument-summaries/v1?indexCode=${CODICE_INDICE_BORSA[indice]}`;
export const URL_RICERCA_NOTIZIE = "https://apidata.londonstockexchange.com/search/v1/query";
export const urlArticolo = (percorso: string) => `https://www.londonstockexchange.com${percorso}`;
export const urlRegistro = (nome: string) => `https://find-and-update.company-information.service.gov.uk/search/companies?q=${encodeURIComponent(nome)}`;

/** Una richiesta di rete: restituisce lo stato HTTP e il corpo (byte). Nei test si sostituisce con una finta. */
export type Rete = (indirizzo: string, o?: { metodo?: "GET" | "POST"; corpo?: string; tempoMs?: number }) => Promise<{ stato: number; corpo: Uint8Array }>;

export const reteVera: Rete = async (indirizzo, o = {}) => {
  const r = await fetch(indirizzo, {
    method: o.metodo ?? "GET",
    headers: { "user-agent": "Mozilla/5.0 (compatible; ricerca)", ...(o.corpo ? { "content-type": "application/json" } : {}) },
    body: o.corpo,
    signal: AbortSignal.timeout(o.tempoMs ?? 60_000),
  });
  return { stato: r.status, corpo: new Uint8Array(await r.arrayBuffer()) };
};

const testo = (b: Uint8Array) => new TextDecoder().decode(b);
export const dirFonti = (cartella: string) => join(cartella, "fonti");
const pausa = (ms: number) => (ms > 0 ? Bun.sleep(ms) : Promise.resolve());

// ───────────────────────────── revisioni trimestrali

/**
 * Le date effettive delle revisioni trimestrali dei FTSE UK (il lunedì dopo il terzo venerdì di marzo, giugno, settembre e
 * dicembre) comprese in (dal, al].
 */
export function revisioniTrimestrali(dal: string, al: string): string[] {
  const fuori: string[] = [];
  for (let anno = Number(dal.slice(0, 4)); anno <= Number(al.slice(0, 4)); anno++)
    for (const mese of [3, 6, 9, 12]) {
      const primo = new Date(Date.UTC(anno, mese - 1, 1));
      const terzoVenerdi = 1 + ((5 - primo.getUTCDay() + 7) % 7) + 14;
      const lunedi = new Date(Date.UTC(anno, mese - 1, terzoVenerdi + 3)).toISOString().slice(0, 10);
      if (lunedi > dal && lunedi <= al) fuori.push(lunedi);
    }
  return fuori;
}

// ───────────────────────────── lo storico FTSE Russell (PDF → testo)

export interface Storia {
  indice: Indice;
  url: string;
  righe: RigaStoria[];
  edizione: string | null;
  ultima: string;
  problemi: string[];
}

/** Il PDF in testo, con le colonne al loro posto (pdftotext -layout, del pacchetto poppler-utils). */
function pdfInTesto(pdf: string, txt: string): void {
  let r: ReturnType<typeof Bun.spawnSync>;
  try {
    r = Bun.spawnSync(["pdftotext", "-layout", pdf, txt]);
  } catch {
    throw new Error("Manca pdftotext, che legge i PDF di FTSE Russell: si installa con «sudo apt install poppler-utils».");
  }
  if (r.exitCode !== 0) throw new Error(`pdftotext non è riuscito a leggere ${pdf}.`);
}

/** Scarica (se manca o ha più di 7 giorni) e legge lo storico dei componenti di un indice. */
export async function storia(cartella: string, indice: Indice, rete: Rete, adesso: Date, leggiPdf: (pdf: string, txt: string) => void = pdfInTesto): Promise<Storia> {
  const dir = dirFonti(cartella);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const nome = URL_STORIA[indice].split("/").at(-1)!;
  const pdf = join(dir, nome);
  const txt = pdf.replace(/\.pdf$/, ".txt");
  if (!existsSync(pdf) || +adesso - statSync(pdf).mtimeMs > 7 * 86_400_000) {
    const r = await rete(URL_STORIA[indice], { tempoMs: 120_000 });
    if (r.stato !== 200 || testo(r.corpo.slice(0, 5)) !== "%PDF-") throw new Error(`Lo storico dei componenti del ${indice} non si scarica (risposta ${r.stato}).`);
    writeFileSync(pdf, r.corpo);
    leggiPdf(pdf, txt);
  } else if (!existsSync(txt)) leggiPdf(pdf, txt);
  const s = leggiStoria(readFileSync(txt, "utf8"));
  if (s.righe.length < 50) throw new Error(`Lo storico dei componenti del ${indice} non si legge (${s.righe.length} righe).`);
  const ultima = s.righe.map((r) => r.data).sort().at(-1)!;
  return { indice, url: URL_STORIA[indice], righe: s.righe, edizione: s.edizione, ultima, problemi: s.problemi };
}

/** Gli eventi di uno storico: l'entrata e l'uscita della stessa riga hanno lo stesso numero di riga. */
export function eventiDaStoria(s: Storia, primaRiga: number): EventoIndice[] {
  const eventi: EventoIndice[] = [];
  s.righe.forEach((r, n) => {
    if (r.entra) eventi.push({ data: r.data, indice: s.indice, azione: "entra", nome: r.entra, sedol: null, fonte: "storia", url: s.url, riga: primaRiga + n });
    if (r.esce) eventi.push({ data: r.data, indice: s.indice, azione: "esce", nome: r.esce, sedol: null, fonte: "storia", url: s.url, riga: primaRiga + n });
  });
  return eventi;
}

// ───────────────────────────── la lista dei componenti della Borsa (l'àncora)

export interface ListaBorsa {
  /** il giorno (Londra) in cui è stata presa: la composizione di quel giorno */
  data: string;
  componenti: Record<Indice, Componente[]>;
}

const fileLista = (cartella: string, data: string) => join(dirFonti(cartella), `lista-borsa-${data}.json`);
export const MINIMO_LISTA: Record<Indice, number> = { FTSE100: 95, FTSE250: 240 };

/**
 * I componenti della lista della Borsa, senza prezzi. Il nome è quello dell'emittente; due linee della stessa società
 * (azioni ordinarie e azioni C) si distinguono con «C» in fondo.
 */
export function componentiLista(dati: unknown): Componente[] {
  const righe = (dati as { Data?: Record<string, unknown>[] })?.Data;
  if (!Array.isArray(righe)) return [];
  const str = (x: unknown) => (typeof x === "string" && x.trim() ? x.trim() : null);
  const quanti = new Map<string, number>();
  for (const r of righe) {
    const n = str(r.issuerName);
    if (n) quanti.set(n, (quanti.get(n) ?? 0) + 1);
  }
  return righe
    .map((r) => {
      const emittente = str(r.issuerName) ?? str(r.name) ?? "";
      const linea = str(r.name) ?? "";
      const nome = (quanti.get(emittente) ?? 0) > 1 && /\bC\b|\bCONV\b/i.test(linea) ? `${emittente} C` : emittente;
      return { nome, isin: str(r.isinCode)?.toUpperCase() ?? null, sedol: str(r.sedol)?.toUpperCase() ?? null, tidm: str(r.tidm)?.toUpperCase() ?? null };
    })
    .filter((c) => c.nome);
}

/**
 * La lista di partenza: quella più recente salvata sul PC che non ha in mezzo una revisione trimestrale dopo l'ultima data
 * dello storico (una revisione si legge solo in un allegato riservato, quindi tornando indietro non si saprebbe disfare).
 * Se quella di oggi va bene e non c'è ancora, si scarica e si salva.
 */
export async function listaBorsa(cartella: string, rete: Rete, oggi: string, ultimaStoria: string, pausaMs = 500): Promise<ListaBorsa> {
  mkdirSync(dirFonti(cartella), { recursive: true, mode: 0o700 });
  const valida = (data: string) => data >= ultimaStoria && revisioniTrimestrali(ultimaStoria, data).length === 0;
  if (valida(oggi) && !existsSync(fileLista(cartella, oggi))) {
    const componenti = {} as Record<Indice, Componente[]>;
    for (const indice of ["FTSE100", "FTSE250"] as Indice[]) {
      const r = await rete(urlLista(indice));
      let dati: unknown = null;
      try {
        dati = JSON.parse(testo(r.corpo));
      } catch {}
      const c = r.stato === 200 ? componentiLista(dati) : [];
      if (c.length < MINIMO_LISTA[indice]) throw new Error(`La lista dei componenti del ${indice} della Borsa non è completa (risposta ${r.stato}, ${c.length} titoli).`);
      componenti[indice] = c;
      await pausa(pausaMs);
    }
    writeFileSync(fileLista(cartella, oggi), JSON.stringify({ data: oggi, fonte: "Borsa di Londra, componenti degli indici", componenti }), { mode: 0o600 });
  }
  const salvate = readdirSync(dirFonti(cartella))
    .map((f) => /^lista-borsa-(\d{4}-\d{2}-\d{2})\.json$/.exec(f)?.[1])
    .filter((d): d is string => !!d && valida(d))
    .sort();
  const data = salvate.at(-1);
  if (!data) {
    const rev = revisioniTrimestrali(ultimaStoria, oggi);
    throw new Error(
      `La lista dei componenti di oggi contiene già la revisione trimestrale del ${rev[0]}, che FTSE Russell pubblica solo in un allegato riservato: tornando indietro non si saprebbe disfarla. ` +
        "Serve una lista salvata prima di quel giorno (nella cartella fonti/), oppure la prossima edizione dello storico di FTSE Russell, che la comprende.",
    );
  }
  const j = JSON.parse(readFileSync(fileLista(cartella, data), "utf8"));
  return { data, componenti: j.componenti };
}

// ───────────────────────────── gli avvisi FTSE Russell sul notiziario della Borsa

interface Notizia {
  announcementId: string;
  releasedUTC: string;
  companyName?: string;
  headline?: string;
  indexCodes?: string[];
  path: string;
}

/**
 * Le entrate e uscite da FTSE 100 e FTSE 250 negli avvisi FTSE Russell pubblicati da `dal` in poi, con data effettiva
 * fino ad `al`. Se lo stesso titolo ha più avvisi per lo stesso indice e la stessa azione, vale il più recente (un
 * aggiornamento sposta la data).
 */
export async function avvisi(cartella: string, rete: Rete, dal: string, al: string, pausaMs = 500): Promise<{ eventi: EventoIndice[]; letti: number; problemi: string[] }> {
  const dir = join(dirFonti(cartella), "avvisi");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const notizie: Notizia[] = [];
  for (let inizio = 0; inizio < 20_000; inizio += 100) {
    const r = await rete(URL_RICERCA_NOTIZIE, { metodo: "POST", corpo: JSON.stringify({ quickFilterText: "FTSE Russell", startRow: inizio, endRow: inizio + 100 }) });
    if (r.stato !== 200) throw new Error(`La ricerca delle notizie della Borsa ha risposto ${r.stato}.`);
    const pagina = (JSON.parse(testo(r.corpo)) as { Data?: Notizia[] }).Data ?? [];
    notizie.push(...pagina);
    await pausa(pausaMs);
    if (!pagina.length || pagina.every((n) => n.releasedUTC.slice(0, 10) < dal)) break;
  }
  const utili = notizie.filter(
    (n) => n.companyName === "FTSE Russell" && n.releasedUTC.slice(0, 10) >= dal && ((n.indexCodes ?? []).some((c) => c === "UKX" || c === "MCX") || /FTSE UK Index/i.test(n.headline ?? "")),
  );
  const problemi: string[] = [];
  const ultimi = new Map<string, { e: EventoIndice; quando: string }>();
  for (const n of utili.sort((a, b) => (a.releasedUTC < b.releasedUTC ? -1 : 1))) {
    const file = join(dir, `${n.announcementId.replace(/[^A-Za-z0-9-]/g, "")}.txt`);
    if (!existsSync(file)) {
      const r = await rete(urlArticolo(n.path));
      if (r.stato !== 200) {
        problemi.push(`un avviso del ${n.releasedUTC.slice(0, 10)} non si scarica (risposta ${r.stato})`);
        continue;
      }
      writeFileSync(file, testoComunicato(testo(r.corpo)), { mode: 0o600 });
      await pausa(pausaMs);
    }
    const a = leggiAvviso(readFileSync(file, "utf8"));
    if (a.problema) problemi.push(`un avviso del ${n.releasedUTC.slice(0, 10)}: ${a.problema}`);
    for (const e of a.eventi) {
      if (e.data > al) continue;
      ultimi.set(`${e.sedol} ${e.indice} ${e.azione}`, { e: { ...e, fonte: "comunicato", url: urlArticolo(n.path) }, quando: n.releasedUTC });
    }
  }
  return { eventi: [...ultimi.values()].map((x) => x.e), letti: utili.length, problemi };
}

// ───────────────────────────── il registro delle imprese

export const chiaveNome = (nome: string) => paroleNome(nome).join(" ");

/**
 * Gli altri nomi (di oggi e intermedi) delle società che si chiamavano così, dal registro delle imprese del Regno Unito:
 * una ricerca per nome, salvata sul PC. Le società di Jersey, Guernsey e dell'Isola di Man non ci sono.
 */
export async function nomiDalRegistro(cartella: string, rete: Rete, nomi: string[], gia: Map<string, string[]>, pausaMs = 1000): Promise<{ nuovi: number; falliti: number }> {
  const dir = join(dirFonti(cartella), "registro");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let nuovi = 0;
  let falliti = 0;
  for (const nome of nomi) {
    const k = chiaveNome(nome);
    if (!k || gia.has(k)) continue;
    const file = join(dir, `${k.replace(/ /g, "-").slice(0, 80)}.html`);
    if (!existsSync(file)) {
      const r = await rete(urlRegistro(nome));
      await pausa(pausaMs);
      if (r.stato !== 200) {
        falliti++;
        continue;
      }
      writeFileSync(file, r.corpo, { mode: 0o600 });
    }
    gia.set(k, nomiDiOggiDaRegistro(nome, leggiRegistro(readFileSync(file, "utf8"))));
    nuovi++;
  }
  return { nuovi, falliti };
}

/** Il giorno prima, per cercare gli avvisi pubblicati un mese prima dell'ultima data dello storico. */
export const meseprima = (giorno: string) => aggiungiGiorni(giorno, -31);
