// La composizione storica di FTSE 100 e FTSE 250 ricostruita da fonti ufficiali e pubbliche (solo la logica, senza rete):
//   - lo storico delle entrate e uscite di FTSE Russell («Historic Additions and Deletions», un PDF per indice, letto
//     con `pdftotext -layout`): data effettiva, chi entra, chi esce, note. Solo nomi, niente codici;
//   - i comunicati FTSE Russell su RNS («… (UK, SEDOL) will be added to / deleted from the FTSE 250 Index … All changes
//     effective from …»), per le variazioni dopo l'ultima data dello storico;
//   - la lista dei componenti di oggi dal sito della Borsa di Londra (con ISIN, SEDOL e TIDM): il punto di partenza.
// Si parte dalla lista di oggi e si torna indietro variazione per variazione: chi è entrato in una data prima non c'era,
// chi è uscito prima c'era. Ogni cosa che non torna (un'entrata di chi dopo non risulta, un'uscita di chi risulta già)
// diventa un'anomalia, con la data: lì la composizione non è verificata.
import type { Indice } from "./calendario.ts";
import { codiceEodhd } from "./composizione.ts";

// ───────────────────────────── date

const MESI_BREVI: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const MESI_LUNGHI: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};
const due = (n: number) => String(n).padStart(2, "0");

function giornoValido(a: number, m: number, g: number): string | null {
  if (!m || g < 1 || g > 31) return null;
  const d = new Date(Date.UTC(a, m - 1, g));
  if (d.getUTCMonth() !== m - 1) return null;
  return `${a}-${due(m)}-${due(g)}`;
}

/** «23-Mar-20», «1-Oct-24», «24 Mar-25» → AAAA-MM-GG. Gli anni a due cifre da 80 in su sono del Novecento. */
export function dataStoria(g: string, m: string, a: string): string | null {
  const anno = Number(a);
  return giornoValido(anno >= 80 ? 1900 + anno : 2000 + anno, MESI_BREVI[m.toLowerCase()] ?? 0, Number(g));
}

/** «08 October 2026» → 2026-10-08. */
export function dataLunga(testo: string): string | null {
  const m = /(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})/.exec(testo);
  return m ? giornoValido(Number(m[3]), MESI_LUNGHI[m[2]!.toLowerCase()] ?? 0, Number(m[1])) : null;
}

// ───────────────────────────── lo storico FTSE Russell (testo di pdftotext -layout)

export interface RigaStoria {
  /** la data effettiva: la prima seduta con la nuova composizione */
  data: string;
  entra: string | null;
  esce: string | null;
  note: string;
}

// Anche con gli spazi sbagliati dello storico: «24 Mar-25», «01-Apr -26».
const DATA_RIGA = /^\s{0,6}(\d{1,2})\s*[-\s]\s*([A-Za-z]{3})\s*[-\s]\s*(\d{2})(?=\s|$)/;
const INTESTAZIONE = /^\s*Date\s{2,}Added\s{2,}Deleted\s{2,}Notes\b/;
const PIEDE = /^\s*(FTSE Russell\s{2,})?\d+\s+of\s+\d+\s*$/;

const nomePulito = (parti: string[]): string | null => {
  const s = parti
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*\*+$/, "")
    .trim();
  return !s || /^[-–—]+$/.test(s) ? null : s;
};

/**
 * Le righe della tabella «Date | Added | Deleted | Notes». Le colonne si prendono dall'intestazione di ogni pagina; una
 * riga comincia con una data e continua sulle righe sotto (nomi e note che vanno a capo) fino alla data dopo o al piede
 * della pagina.
 */
export function leggiStoria(testo: string): { righe: RigaStoria[]; edizione: string | null; problemi: string[] } {
  const righe: RigaStoria[] = [];
  const problemi: string[] = [];
  const edizione = /Historic Additions and Deletions,\s+([A-Za-z]+ \d{4})/i.exec(testo)?.[1] ?? null;
  let colonne: { entra: number; esce: number; note: number } | null = null;
  let corrente: { data: string; entra: string[]; esce: string[]; note: string[] } | null = null;
  const chiudi = () => {
    if (!corrente) return;
    const r = { data: corrente.data, entra: nomePulito(corrente.entra), esce: nomePulito(corrente.esce), note: corrente.note.join(" ").replace(/\s+/g, " ").trim() };
    if (r.entra || r.esce) righe.push(r);
    else problemi.push(`riga del ${r.data} senza nomi`);
    corrente = null;
  };
  for (const riga of testo.split(/\r?\n/)) {
    if (/^\s*Further information\b/i.test(riga)) break;
    if (INTESTAZIONE.test(riga)) {
      chiudi();
      colonne = { entra: riga.indexOf("Added"), esce: riga.indexOf("Deleted"), note: riga.indexOf("Notes") };
      continue;
    }
    if (!colonne) continue;
    if (PIEDE.test(riga)) {
      chiudi();
      colonne = null;
      continue;
    }
    if (!riga.trim()) continue;
    let resto = riga;
    const d = DATA_RIGA.exec(riga);
    if (d) {
      chiudi();
      const data = dataStoria(d[1]!, d[2]!, d[3]!);
      if (!data) {
        problemi.push(`data non valida: «${d[0].trim()}»`);
        continue;
      }
      corrente = { data, entra: [], esce: [], note: [] };
      resto = " ".repeat(d[0].length) + riga.slice(d[0].length);
    }
    if (!corrente) continue;
    for (const m of resto.matchAll(/\S+(?: \S+)*/g)) {
      const i = m.index!;
      const dove = i >= colonne.note - 3 ? "note" : i >= colonne.esce - 3 ? "esce" : i >= colonne.entra - 3 ? "entra" : "note";
      corrente[dove].push(m[0]);
    }
  }
  chiudi();
  return { righe, edizione, problemi };
}

// ───────────────────────────── i comunicati FTSE Russell su RNS

export interface EventoAvviso {
  data: string;
  indice: Indice;
  azione: "entra" | "esce";
  nome: string;
  sedol: string;
}

/** Il testo di un comunicato RNS dalla pagina del sito della Borsa (il corpo sta in una stringa JavaScript). */
export function testoComunicato(pagina: string): string {
  let h = pagina
    .replace(/\\x([0-9a-fA-F]{2})/g, (_, x) => String.fromCharCode(parseInt(x, 16)))
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, x) => String.fromCharCode(parseInt(x, 16)))
    .replace(/\\\//g, "/")
    .replace(/\\r/g, "")
    .replace(/\\n/g, "\n")
    .replace(/\\t/g, " ")
    .replace(/\\"/g, '"');
  const i = h.search(/RNS Number\s*:/);
  if (i >= 0) h = h.slice(i);
  h = h
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/p>|<\/tr>|<\/h\d>|<\/li>/gi, "\n")
    .replace(/<\/td>|<\/th>/gi, " | ")
    .replace(/<[^>]+>/g, "");
  h = h
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
  return h
    .split("\n")
    .map((r) => r.replace(/[ \t\u00a0]+/g, " ").trim())
    .filter(Boolean)
    .join("\n");
}

const FRASE_AVVISO = /^(.*?)\s*\(([^,()]{2,40}),\s*([0-9A-Z]{7})\)\s+will be\s+(.*)$/;

/**
 * Le entrate e uscite da FTSE 100 e FTSE 250 di un comunicato: le frasi «Nome (UK, SEDOL) will be added to the FTSE 100
 * Index and deleted from the FTSE 250 Index» con la data di «All changes effective from …». Un comunicato con più date
 * effettive diverse non si legge (si segnala).
 */
export function leggiAvviso(testo: string): { eventi: EventoAvviso[]; problema: string | null } {
  const date = [...testo.matchAll(/effective from\s+(\d{1,2}\s+[A-Za-z]+,?\s+\d{4})/gi)].map((m) => dataLunga(m[1]!));
  const distinte = [...new Set(date.filter((d): d is string => !!d))];
  const eventi: EventoAvviso[] = [];
  const frasi: { nome: string; sedol: string; resto: string }[] = [];
  for (const riga of testo.split("\n")) {
    const m = FRASE_AVVISO.exec(riga.trim());
    if (!m) continue;
    const nome = m[1]!.replace(/^.*[:.]\s+/, "").trim();
    if (nome) frasi.push({ nome, sedol: m[3]!, resto: m[4]! });
  }
  const toccaIndici = frasi.some((f) => /FTSE (100|250) Index/i.test(f.resto));
  if (!toccaIndici) return { eventi, problema: null };
  if (distinte.length !== 1) return { eventi, problema: distinte.length ? "più date effettive nello stesso comunicato" : "nessuna data effettiva" };
  for (const f of frasi)
    for (const a of f.resto.matchAll(/(added to|deleted from) the FTSE (100|250) Index/gi))
      eventi.push({ data: distinte[0]!, indice: a[2] === "100" ? "FTSE100" : "FTSE250", azione: a[1]!.toLowerCase().startsWith("added") ? "entra" : "esce", nome: f.nome, sedol: f.sedol });
  return { eventi, problema: null };
}

// ───────────────────────────── nomi

const PAROLE_VUOTE = new Set(["plc", "co", "company", "the", "and", "of", "limited", "ltd", "inc", "corporation", "corp", "sa", "ag", "nv", "se", "ord", "shs", "npv"]);
const SINONIMI: Record<string, string> = {
  inv: "investment",
  invest: "investment",
  invs: "investment",
  tst: "trust",
  tr: "trust",
  trusts: "trust",
  infra: "infrastructure",
  intl: "international",
  int: "international",
  hldgs: "holdings",
  hldg: "holdings",
  holding: "holdings",
  grp: "group",
  small: "smaller",
  cos: "companies",
  euro: "european",
};

/** Le parole che contano di un nome: minuscole, senza accenti e punteggiatura, con «(John)» davanti, senza «plc», «ltd»… */
export function paroleNome(nome: string): string[] {
  let s = nome
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  s = s.replace(/\(\s*rank[^)]*\)?/g, " ");
  const davanti: string[] = [];
  s = s.replace(/\(([^)]*)\)?/g, (_, x: string) => {
    davanti.push(x);
    return " ";
  });
  s = `${davanti.join(" ")} ${s}`
    .replace(/&/g, " and ")
    .replace(/\bp\s*\.\s*l\s*\.\s*c\b\.?/g, " plc ")
    .replace(/\bpublic limited company\b/g, " plc ")
    .replace(/\bn\s*\.\s*v\b\.?/g, " nv ")
    .replace(/\bs\s*\.\s*a\b\.?/g, " sa ")
    .replace(/['’`]/g, "")
    .replace(/\bj\.?\s*p\.?\s*morgan\b/g, "jpmorgan")
    .replace(/\bsmallercos\b/g, "smaller companies")
    .replace(/[^a-z0-9]+/g, " ");
  return s
    .split(" ")
    .filter((p) => p && !PAROLE_VUOTE.has(p))
    .map((p) => SINONIMI[p] ?? p);
}

/**
 * Quante volte compare ogni parola nei nomi conosciuti: le parole comuni («group», «trust», «income») pesano poco,
 * quelle rare (il nome vero della società) pesano molto.
 */
export class Vocabolario {
  private df = new Map<string, number>();
  private n = 0;
  aggiungi(parole: string[]): void {
    this.n++;
    for (const p of new Set(parole)) this.df.set(p, (this.df.get(p) ?? 0) + 1);
  }
  frequenza(p: string): number {
    return this.df.get(p) ?? 0;
  }
  peso(p: string): number {
    return Math.log(1 + (this.n + 1) / (this.frequenza(p) + 1));
  }
}

const lineaC = (parole: string[]): boolean => parole.at(-1) === "c" || parole.includes("conv");

/** Distanza di modifica (con lo scambio di due lettere vicine) al massimo 1. */
function vicine(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true;
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
  }
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

/**
 * Due parole diverse valgono come la stessa se differiscono di una lettera e sono lunghe (almeno 7 lettere), oppure se
 * una è rarissima e l'altra comune: è un errore di battitura («Grup» per «Group»). Così due nomi corti che differiscono
 * di una lettera («Alfa» e «Alba») restano due società.
 */
function stessaParola(a: string, b: string, v?: Vocabolario): boolean {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4 || !vicine(a, b)) return false;
  if (Math.min(a.length, b.length) >= 7) return true;
  if (!v) return false;
  const [fa, fb] = [v.frequenza(a), v.frequenza(b)];
  return (fa <= 1 && fb >= 3) || (fb <= 1 && fa >= 3);
}

/**
 * Quanto si somigliano due nomi (già in parole), da 0 a 1, con le parole pesate dal vocabolario. Un nome tutto dentro
 * l'altro, parola per parola («Alfa» e «Alfa (Bx) Markets»), conta almeno 0,8: basta per riconoscere un
 * membro dell'indice, non per dare un ISIN (lì ci vuole 0,85).
 */
export function somiglianza(a: string[], b: string[], v?: Vocabolario): number {
  if (!a.length || !b.length) return 0;
  if (a.join("") === b.join("")) return 1;
  // «… C» (azioni C, convertibili) è un'altra linea della stessa società: non è la linea ordinaria.
  if (lineaC(a) !== lineaC(b)) return 0;
  const peso = (p: string) => (v ? v.peso(p) : 1);
  const usate = new Set<number>();
  let comune = 0;
  let esatte = 0;
  for (const x of a) {
    let j = b.findIndex((y, k) => !usate.has(k) && x === y);
    const esatta = j >= 0;
    if (j < 0) j = b.findIndex((y, k) => !usate.has(k) && stessaParola(x, y, v));
    if (j < 0) continue;
    usate.add(j);
    comune += (peso(x) + peso(b[j]!)) / 2;
    if (esatta) esatte++;
  }
  const somma = (l: string[]) => l.reduce((s, p) => s + peso(p), 0);
  const dice = (2 * comune) / (somma(a) + somma(b));
  const corta = a.length <= b.length ? a : b;
  return esatte === corta.length && corta.join("").length >= 5 ? Math.max(dice, 0.8) : dice;
}

/** Il candidato che somiglia di più, se è abbastanza sopra la soglia e abbastanza staccato dal secondo. */
export function piuSimile<T>(parole: string[], candidati: Iterable<{ voce: T; nomi: string[][] }>, soglia = 0.6, stacco = 0.1, v?: Vocabolario): { voce: T; punti: number } | null {
  let primo: { voce: T; punti: number } | null = null;
  let secondo = 0;
  for (const c of candidati) {
    const punti = Math.max(0, ...c.nomi.map((n) => somiglianza(parole, n, v)));
    if (!primo || punti > primo.punti) {
      secondo = primo?.punti ?? 0;
      primo = { voce: c.voce, punti };
    } else if (punti > secondo) secondo = punti;
  }
  if (!primo || primo.punti < soglia || primo.punti - secondo < stacco) return null;
  return primo;
}

// ───────────────────────────── i simboli di EODHD: nomi di oggi e di ieri con lo stesso ISIN

export interface SimboloNominato {
  codice: string;
  isin: string | null;
  nome: string;
  tipo: string;
}

const ISIN_VALIDO = /^[A-Z]{2}[A-Z0-9]{9}[0-9]$/;
/** Azioni, azioni privilegiate e fondi quotati; niente ETF, ETC, obbligazioni né fondi aperti («0P…»). */
const tipoUtile = (s: SimboloNominato) => /^(common stock|preferred stock|fund)$/i.test(s.tipo) && !s.codice.startsWith("0P");

export class NomiEodhd {
  readonly perIsin = new Map<string, { nomi: string[]; parole: string[][]; codici: string[] }>();
  /** gli ISIN di ogni codice (un codice può averne avuti più d'uno tra attivi e delistati) */
  readonly perCodice = new Map<string, Set<string>>();
  /** i nomi di ogni codice, anche senza ISIN */
  readonly nomiCodice = new Map<string, string[]>();
  private perParola = new Map<string, Set<string>>();
  private giaCercati = new Map<string, string | null>();
  private simili = new Map<string, string[]>();
  constructor(
    simboli: SimboloNominato[],
    private v: Vocabolario,
  ) {
    for (const s of simboli) {
      if (tipoUtile(s) && s.nome) this.nomiCodice.set(s.codice, [...new Set([...(this.nomiCodice.get(s.codice) ?? []), s.nome])]);
      if (!s.isin || !ISIN_VALIDO.test(s.isin) || !tipoUtile(s) || !s.nome) continue;
      const x = this.perIsin.get(s.isin) ?? { nomi: [], parole: [], codici: [] };
      if (!x.nomi.includes(s.nome)) {
        x.nomi.push(s.nome);
        x.parole.push(paroleNome(s.nome));
      }
      if (!x.codici.includes(s.codice)) x.codici.push(s.codice);
      this.perIsin.set(s.isin, x);
      if (!this.perCodice.has(s.codice)) this.perCodice.set(s.codice, new Set());
      this.perCodice.get(s.codice)!.add(s.isin);
    }
    for (const [isin, x] of this.perIsin)
      for (const parole of x.parole)
        for (const p of parole) {
          if (!this.perParola.has(p)) this.perParola.set(p, new Set());
          this.perParola.get(p)!.add(isin);
        }
  }
  nomiDi(isin: string): string[] {
    return this.perIsin.get(isin)?.nomi ?? [];
  }
  /** L'ISIN di un nome, se tra i simboli di EODHD ce n'è uno solo che gli somiglia molto (una società, anche con più codici). */
  isinDi(nome: string): string | null {
    if (this.giaCercati.has(nome)) return this.giaCercati.get(nome)!;
    const parole = paroleNome(nome);
    const candidati = new Set<string>();
    for (const p of parole) {
      // una parola lunga scritta male nello storico (una lettera in meno) cerca anche le parole quasi uguali
      if (!this.simili.has(p)) this.simili.set(p, this.perParola.has(p) ? [p] : p.length >= 7 ? [...this.perParola.keys()].filter((q) => vicine(p, q)) : []);
      for (const q of this.simili.get(p)!) for (const isin of this.perParola.get(q) ?? []) candidati.add(isin);
    }
    // 0,85: un nome contenuto in un altro più lungo («Alfa» in «Alfa Beta Gamma», un'altra società) non basta per l'ISIN
    const scelto = piuSimile(
      parole,
      [...candidati].map((isin) => ({ voce: isin, nomi: this.perIsin.get(isin)!.parole })),
      0.85,
      0.1,
      this.v,
    );
    let isin = scelto?.voce ?? null;
    if (!isin) {
      // Pari merito: vince l'unico con lo stesso nome identico; tra più identici, l'unico del Regno Unito, di Jersey,
      // Guernsey o dell'Isola di Man (i FTSE UK sono fatti di società di lì, non della consorella estera con lo stesso nome).
      // «Alfa» e «Alfa Holdings» sono lo stesso nome: «holdings» e «group» qui non contano.
      const nudo = (l: string[]) => l.filter((p) => p !== "holdings" && p !== "group").join(" ");
      const identici = [...candidati].filter((i) => this.perIsin.get(i)!.parole.some((q) => nudo(q) === nudo(parole) && nudo(q) !== ""));
      const inglesi = identici.filter((i) => /^(GB|JE|GG|IM)/.test(i));
      if (identici.length === 1) isin = identici[0]!;
      else if (inglesi.length === 1) isin = inglesi[0]!;
    }
    this.giaCercati.set(nome, isin);
    return isin;
  }
  /** Il codice di un nome tra i simboli di EODHD che non hanno un ISIN (molti delistati vecchi), se ce n'è uno solo. */
  codiceDi(nome: string): string | null {
    const parole = paroleNome(nome);
    const senzaIsin = [...this.nomiCodice].filter(([c]) => !this.perCodice.has(c));
    const scelto = piuSimile(
      parole,
      senzaIsin.map(([c, nomi]) => ({ voce: c, nomi: nomi.map(paroleNome) })),
      0.85,
      0.1,
      this.v,
    );
    return scelto?.voce ?? null;
  }
}

// ───────────────────────────── la ricostruzione

export interface Componente {
  nome: string;
  isin: string | null;
  sedol: string | null;
  tidm: string | null;
}

export interface EventoIndice {
  data: string;
  indice: Indice;
  azione: "entra" | "esce";
  nome: string;
  sedol: string | null;
  /** da dove viene: «storia» (il PDF) o «comunicato» */
  fonte: "storia" | "comunicato";
  /** l'indirizzo della fonte */
  url: string;
  /** la riga dello storico: l'entrata e l'uscita della stessa riga hanno lo stesso numero */
  riga?: number;
  /** dedotto dall'altro indice, non scritto nello storico */
  dedotto?: boolean;
}

export interface Titolo {
  id: number;
  nomi: string[];
  parole: string[][];
  /** l'ISIN principale (quello della lista della Borsa, se c'è) */
  isin: string | null;
  /** tutti gli ISIN conosciuti dello stesso titolo (anche di prima di un cambio di società capogruppo o di domicilio) */
  tuttiIsin: Set<string>;
  sedol: string | null;
  tidm: string | null;
  /** gli indirizzi delle fonti che lo nominano */
  fonti: Set<string>;
}

export interface Tratto {
  /** primo giorno da membro; null = già membro prima del primo evento letto */
  dal: string | null;
  /** primo giorno non più membro; null = ancora membro alla data della lista di partenza */
  al: string | null;
  /** le fonti dell'entrata e dell'uscita */
  fonteDal?: string;
  fonteAl?: string;
}

export interface Anomalia {
  data: string;
  indice: Indice;
  tipo: "entrata di chi dopo non risulta" | "uscita di chi risulta già";
  nome: string;
}

export interface Correzione {
  data: string;
  indice: Indice;
  tipo: "colonne scambiate" | "nome nella colonna sbagliata" | "uscita dedotta dall'altro indice" | "riga ripetuta" | "entrata di chi era già dentro" | "nome di prima";
  nome: string;
}

export interface Ricostruzione {
  titoli: Titolo[];
  tratti: Record<Indice, Map<number, Tratto[]>>;
  /** quello che non torna e resta così: lì la composizione può essere sbagliata */
  anomalie: Anomalia[];
  /** gli errori evidenti dello storico corretti, con il motivo */
  correzioni: Correzione[];
  /** le date di tutti gli eventi applicati, per indice (in ordine) */
  dateEventi: Record<Indice, string[]>;
}

/** Le righe temporanee (dummy line, distribution line) non sono titoli che si scambiano: non entrano nella composizione. */
export const rigaTemporanea = (nome: string): boolean => /\b(dummy|distribution)\s+line\b|\bdummy\b/i.test(nome);

export interface OpzioniRicostruzione {
  /** i simboli di Londra di EODHD con nome e ISIN (attivi e delistati): collegano i nomi vecchi a quelli di oggi */
  simboli?: SimboloNominato[];
  /** per capire, riga per riga, che cosa non torna */
  traccia?: (riga: string) => void;
  /**
   * I nomi di oggi di una società che prima si chiamava così (dal registro delle imprese): servono quando un nome
   * vecchio non si ritrova tra i membri.
   */
  nomiDiOggi?: (nomeVecchio: string) => string[];
}

/**
 * Torna indietro dalla lista di partenza (valida dal giorno `dataAncora`) applicando al contrario gli eventi con data
 * fino a `dataAncora`, dal più recente. Nello stesso giorno prima si tolgono quelli entrati, poi si rimettono quelli usciti.
 * Un nome si riconosce prima dal SEDOL (comunicati), poi dall'ISIN che EODHD dà a quel nome (anche a un nome di prima di
 * un cambio), infine dalla somiglianza del nome.
 */
export function ricostruisci(ancora: Record<Indice, Componente[]>, dataAncora: string, eventi: EventoIndice[], o: OpzioniRicostruzione = {}): Ricostruzione {
  const v = new Vocabolario();
  for (const s of o.simboli ?? []) if (tipoUtile(s)) v.aggiungi(paroleNome(s.nome));
  for (const indice of ["FTSE100", "FTSE250"] as Indice[]) for (const c of ancora[indice]) v.aggiungi(paroleNome(c.nome));
  for (const e of eventi) v.aggiungi(paroleNome(e.nome));
  const eod = o.simboli ? new NomiEodhd(o.simboli, v) : null;

  const titoli: Titolo[] = [];
  const perIsin = new Map<string, Titolo>();
  const ricordaNome = (t: Titolo, nome: string, url?: string) => {
    if (url) t.fonti.add(url);
    if (t.nomi.includes(nome)) return;
    // la linea C (o convertibile) e quella ordinaria restano due titoli
    if (lineaC(paroleNome(nome)) !== lineaC(t.parole[0] ?? [])) return;
    t.nomi.push(nome);
    t.parole.push(paroleNome(nome));
  };
  const daiIsin = (t: Titolo, isin: string | null) => {
    if (!isin || perIsin.has(isin)) return;
    t.isin ??= isin;
    t.tuttiIsin.add(isin);
    perIsin.set(isin, t);
    for (const n of eod?.nomiDi(isin) ?? []) ricordaNome(t, n);
  };
  const nuovo = (nome: string, x: Partial<Componente> = {}, url?: string): Titolo => {
    const t: Titolo = { id: titoli.length, nomi: [nome], parole: [paroleNome(nome)], isin: null, tuttiIsin: new Set(), sedol: x.sedol ?? null, tidm: x.tidm ?? null, fonti: new Set(url ? [url] : []) };
    titoli.push(t);
    daiIsin(t, x.isin ?? null);
    // Il codice di Borsa di oggi porta con sé gli ISIN e i nomi che EODHD gli ha dato, anche prima di un cambio.
    if (x.tidm) {
      for (const i of eod?.perCodice.get(codiceEodhd(x.tidm)) ?? []) daiIsin(t, i);
      for (const n of eod?.nomiCodice.get(codiceEodhd(x.tidm)) ?? []) ricordaNome(t, n);
    }
    return t;
  };
  const dentro: Record<Indice, Set<number>> = { FTSE100: new Set(), FTSE250: new Set() };
  const tratti: Ricostruzione["tratti"] = { FTSE100: new Map(), FTSE250: new Map() };
  const anomalie: Anomalia[] = [];
  const correzioni: Correzione[] = [];
  const dateEventi: Ricostruzione["dateEventi"] = { FTSE100: [], FTSE250: [] };

  for (const indice of ["FTSE100", "FTSE250"] as Indice[]) {
    for (const c of ancora[indice]) {
      const t = (c.isin && perIsin.get(c.isin)) || nuovo(c.nome, c, "lista");
      dentro[indice].add(t.id);
      tratti[indice].set(t.id, [{ dal: null, al: null }]);
    }
  }

  /** L'ISIN di un evento: dal SEDOL (se EODHD conosce uno degli ISIN possibili) o dal nome. */
  const isinEvento = (e: EventoIndice): string | null => {
    if (e.sedol) {
      const tra = isinDaSedol(e.sedol).find((i) => perIsin.has(i) || eod?.perIsin.has(i));
      if (tra) return tra;
    }
    return eod?.isinDi(e.nome) ?? null;
  };
  /**
   * Il titolo dell'evento tra quelli dati: prima per SEDOL, poi per ISIN, poi per nome. Se il nome ha un ISIN e il
   * candidato un altro, ci vuole un nome quasi identico (un cambio di ISIN della stessa società).
   */
  const trova = (e: EventoIndice, ids: Iterable<number>, soglia: number): Titolo | null => {
    const lista = [...ids].map((id) => titoli[id]!);
    if (e.sedol) {
      const s = lista.find((t) => t.sedol === e.sedol);
      if (s) return s;
    }
    const isin = isinEvento(e);
    if (isin) {
      const t = lista.find((x) => x.tuttiIsin.has(isin));
      if (t) return t;
    }
    const scelto = piuSimile(paroleNome(e.nome), lista.map((t) => ({ voce: t, nomi: t.parole })), soglia, 0.1, v);
    if (scelto && !(isin && scelto.voce.tuttiIsin.size && scelto.punti < 0.95)) return scelto.voce;
    return conAltriNomi(e, lista, soglia);
  };
  /**
   * Un nome che non si ritrova: si prova con i nomi di oggi della stessa società (registro delle imprese) e con il codice
   * di Borsa scritto all'inizio del nome («ABC Holdings»), se EODHD dà a quel codice l'ISIN di uno dei candidati e il
   * nome che EODHD dà oggi a quel codice non lo contiene più (è il codice rimasto da un nome vecchio).
   */
  const conAltriNomi = (e: EventoIndice, lista: Titolo[], soglia: number): Titolo | null => {
    for (const altro of o.nomiDiOggi?.(e.nome) ?? []) {
      const isin = eod?.isinDi(altro);
      const t = (isin && lista.find((x) => x.tuttiIsin.has(isin))) || piuSimile(paroleNome(altro), lista.map((x) => ({ voce: x, nomi: x.parole })), Math.max(soglia, 0.75), 0.1, v)?.voce;
      if (t) {
        correzioni.push({ data: e.data, indice: e.indice, tipo: "nome di prima", nome: `${e.nome} → ${altro} (= ${t.nomi[0]})` });
        return t;
      }
    }
    const codice = /^([A-Z][A-Z0-9]{1,4})\s/.exec(e.nome)?.[1];
    const codiceRimasto = !!codice && !!eod && !(eod.nomiCodice.get(codice) ?? []).some((n) => paroleNome(n).includes(codice.toLowerCase()));
    if (codice && eod && codiceRimasto) {
      const isin = [...(eod.perCodice.get(codice) ?? [])];
      const t = isin.length === 1 ? lista.find((x) => x.tuttiIsin.has(isin[0]!)) : undefined;
      if (t) {
        correzioni.push({ data: e.data, indice: e.indice, tipo: "nome di prima", nome: `${e.nome} → ${t.nomi[0]}` });
        return t;
      }
    }
    return null;
  };
  const conosciuto = (e: EventoIndice): Titolo => {
    const isin = isinEvento(e);
    const t =
      (isin && perIsin.get(isin)) ||
      trova(
        e,
        titoli.map((x) => x.id),
        0.9,
      ) ||
      nuovo(e.nome, { sedol: e.sedol, isin }, e.url);
    ricordaNome(t, e.nome, e.url);
    if (e.sedol && !t.sedol) t.sedol = e.sedol;
    daiIsin(t, isin);
    return t;
  };
  const spiega = (e: EventoIndice, dove: Set<number>) => {
    if (!o.traccia) return;
    const p = paroleNome(e.nome);
    const vicini = titoli
      .map((x) => ({ x, s: Math.max(0, ...x.parole.map((q) => somiglianza(p, q, v))) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, 3);
    o.traccia(
      `${e.data} ${e.indice} ${e.azione} «${e.nome}» (isin ${isinEvento(e) ?? "-"}); i più simili: ${vicini
        .map((x) => `${x.x.nomi[0]} [${x.x.isin ?? "-"}] ${x.s.toFixed(2)} ${dove.has(x.x.id) ? "[dentro]" : "[fuori]"}`)
        .join("; ")}`,
    );
  };

  const visti = new Set<string>();
  const validi = eventi.filter((e) => {
    if (e.data > dataAncora || rigaTemporanea(e.nome)) return false;
    // la stessa riga scritta due volte nello storico
    const chiave = `${e.data} ${e.indice} ${e.azione} ${paroleNome(e.nome).join(" ")}`;
    if (visti.has(chiave)) {
      correzioni.push({ data: e.data, indice: e.indice, tipo: "riga ripetuta", nome: e.nome });
      return false;
    }
    visti.add(chiave);
    return true;
  });
  const perIndice: Record<Indice, EventoIndice[]> = { FTSE100: [], FTSE250: [] };
  for (const e of validi) perIndice[e.indice].push(e);
  /** Lo stesso titolo nominato in due eventi (stesso SEDOL, stesso ISIN da EODHD o nome quasi uguale). */
  const stesso = (a: EventoIndice, b: EventoIndice): boolean => {
    if (a.sedol && a.sedol === b.sedol) return true;
    const [ia, ib] = [isinEvento(a), isinEvento(b)];
    if (ia && ib) return ia === ib;
    return somiglianza(paroleNome(a.nome), paroleNome(b.nome), v) >= 0.9;
  };
  /** Prima del giorno, l'ultimo evento di quel titolo nell'indice è un'entrata: allora quel giorno era nell'indice. */
  const ultimoPrima = (e: EventoIndice, indice: Indice, giorno: string): EventoIndice | undefined =>
    perIndice[indice]
      .filter((x) => x.data < giorno && stesso(x, e))
      .sort((a, b) => (a.data < b.data ? -1 : 1))
      .at(-1);
  const eraDentro = (e: EventoIndice, giorno: string, indice: Indice = e.indice): boolean => ultimoPrima(e, indice, giorno)?.azione === "entra";
  /** Lo stesso nome (o lo stesso SEDOL), senza passare dall'ISIN: per le righe ripetute di una conversione. */
  const stessoNome = (a: EventoIndice, b: EventoIndice): boolean =>
    (!!a.sedol && a.sedol === b.sedol) || Math.min(somiglianza(paroleNome(a.nome), paroleNome(b.nome), v), somiglianza(paroleNome(b.nome), paroleNome(a.nome), v)) >= 0.9;
  const giaEntrato = (e: EventoIndice, giorno: string): boolean =>
    perIndice[e.indice]
      .filter((x) => x.data < giorno && stessoNome(x, e))
      .sort((a, b) => (a.data < b.data ? -1 : 1))
      .at(-1)?.azione === "entra";

  // Chi entra in un indice lascia l'altro, se ci stava: lo storico a volte scrive solo l'entrata. L'uscita si deduce.
  for (const [da, a] of [
    ["FTSE100", "FTSE250"],
    ["FTSE250", "FTSE100"],
  ] as [Indice, Indice][]) {
    for (const e of perIndice[da].filter((x) => x.azione === "entra")) {
      // se l'altro indice nomina già quel titolo in quei giorni (anche nella colonna sbagliata), non si deduce niente
      if (perIndice[a].some((x) => Math.abs(Date.parse(x.data) - Date.parse(e.data)) <= 10 * 86400000 && stesso(x, e))) continue;
      if (!eraDentro(e, e.data, a)) continue;
      const dedotto: EventoIndice = { ...e, indice: a, azione: "esce", riga: undefined, dedotto: true };
      validi.push(dedotto);
      perIndice[a].push(dedotto);
      correzioni.push({ data: e.data, indice: a, tipo: "uscita dedotta dall'altro indice", nome: e.nome });
    }
  }
  const giorni = [...new Set(validi.map((e) => e.data))].sort().reverse();
  for (const giorno of giorni) {
    for (const indice of ["FTSE100", "FTSE250"] as Indice[]) {
      let oggi = validi.filter((e) => e.data === giorno && e.indice === indice);
      if (!oggi.length) continue;
      dateEventi[indice].push(giorno);
      // Una riga dello storico con le colonne scambiate: chi «entra» non risulta dopo e chi «esce» risulta già dopo.
      // Allora si legge al contrario.
      const righe = new Map<number, EventoIndice[]>();
      for (const e of oggi) if (e.riga !== undefined) righe.set(e.riga, [...(righe.get(e.riga) ?? []), e]);
      const scambiati = new Set<EventoIndice>();
      for (const coppia of righe.values()) {
        const entra = coppia.find((x) => x.azione === "entra");
        const esce = coppia.find((x) => x.azione === "esce");
        if (!entra || !esce) continue;
        if (trova(entra, dentro[indice], 0.6) || !trova(esce, dentro[indice], 0.75)) continue;
        scambiati.add(entra).add(esce);
        correzioni.push({ data: giorno, indice, tipo: "colonne scambiate", nome: `${entra.nome} / ${esce.nome}` });
        o.traccia?.(`${giorno} ${indice} colonne scambiate: «${entra.nome}» esce, «${esce.nome}» entra`);
      }
      // Una riga con un nome solo, nella colonna sbagliata: «entra» chi era già dentro e dopo non risulta (è uscito),
      // «esce» chi risulta dopo ma prima non era mai entrato (è entrato).
      for (const coppia of righe.values()) {
        if (coppia.length !== 1 || coppia[0]!.fonte !== "storia") continue;
        const e = coppia[0]!;
        const sbagliata = e.azione === "entra" ? !trova(e, dentro[indice], 0.6) && eraDentro(e, giorno) : !!trova(e, dentro[indice], 0.75) && !eraDentro(e, giorno);
        if (!sbagliata) continue;
        scambiati.add(e);
        correzioni.push({ data: giorno, indice, tipo: "nome nella colonna sbagliata", nome: e.nome });
        o.traccia?.(`${giorno} ${indice} nome nella colonna sbagliata: «${e.nome}» ${e.azione === "entra" ? "esce" : "entra"}`);
      }
      if (scambiati.size) oggi = oggi.map((e) => (scambiati.has(e) ? { ...e, azione: e.azione === "entra" ? "esce" : "entra" } : e));
      // Prima si tolgono quelli entrati quel giorno…
      for (const e of oggi.filter((x) => x.azione === "entra")) {
        // Entra chi era già entrato prima e non è mai uscito (una conversione, una riga di servizio): resta dentro.
        if (e.fonte === "storia" && giaEntrato(e, giorno)) {
          correzioni.push({ data: giorno, indice, tipo: "entrata di chi era già dentro", nome: e.nome });
          o.traccia?.(`${giorno} ${indice} entrata di chi era già dentro: «${e.nome}»`);
          continue;
        }
        const t = trova(e, dentro[indice], 0.6);
        if (!t) {
          anomalie.push({ data: giorno, indice, tipo: "entrata di chi dopo non risulta", nome: e.nome });
          spiega(e, dentro[indice]);
          conosciuto(e);
          continue;
        }
        ricordaNome(t, e.nome, e.url);
        if (e.sedol && !t.sedol) t.sedol = e.sedol;
        dentro[indice].delete(t.id);
        const tratto = tratti[indice].get(t.id)!.at(-1)!;
        tratto.dal = giorno;
        tratto.fonteDal = e.url;
      }
      // …poi si rimettono quelli usciti.
      for (const e of oggi.filter((x) => x.azione === "esce")) {
        if (trova(e, dentro[indice], 0.75)) {
          anomalie.push({ data: giorno, indice, tipo: "uscita di chi risulta già", nome: e.nome });
          spiega(e, dentro[indice]);
          continue;
        }
        const fuori = titoli.filter((t) => !dentro[indice].has(t.id)).map((t) => t.id);
        const t = trova(e, fuori, 0.6) ?? conosciuto(e);
        ricordaNome(t, e.nome, e.url);
        if (e.sedol && !t.sedol) t.sedol = e.sedol;
        daiIsin(t, isinEvento(e));
        dentro[indice].add(t.id);
        const lista = tratti[indice].get(t.id) ?? [];
        lista.push({ dal: null, al: giorno, fonteAl: e.dedotto ? `${e.url} (uscita dedotta dall'entrata nell'altro indice)` : e.url });
        tratti[indice].set(t.id, lista);
      }
    }
  }
  for (const indice of ["FTSE100", "FTSE250"] as Indice[]) dateEventi[indice].reverse();
  const unici = new Map(correzioni.map((c) => [`${c.data} ${c.indice} ${c.tipo} ${c.nome}`, c]));
  return { titoli, tratti, anomalie, correzioni: [...unici.values()], dateEventi };
}

/** I membri di un indice in un giorno, secondo la ricostruzione. */
export function membriRicostruiti(r: Ricostruzione, indice: Indice, giorno: string): number[] {
  const fuori: number[] = [];
  for (const [id, lista] of r.tratti[indice]) if (lista.some((t) => (t.dal === null || t.dal <= giorno) && (t.al === null || giorno < t.al))) fuori.push(id);
  return fuori;
}

// ───────────────────────────── i file per l'audit

export interface FileComposizione {
  iniziale: string[][];
  variazioni: string[][];
  collegamenti: string[][];
  periodi: string[][];
}

/**
 * Le righe di iniziale.csv, variazioni.csv, collegamenti.csv e periodi.csv (senza intestazione) dalla ricostruzione:
 * i membri al giorno `dal`, poi ogni entrata e uscita fino a `al` compreso. L'identificativo è l'ISIN; il ticker è il
 * codice di Borsa della lista di oggi o quello di EODHD trovato per nome; senza l'uno e l'altro resta il nome.
 */
export function righeComposizione(r: Ricostruzione, dal: string, al: string, fonti: { periodi: string; codiceDi?: (nome: string) => string | null }): FileComposizione {
  const fuori: FileComposizione = { iniziale: [], variazioni: [], collegamenti: [], periodi: [] };
  const identita = new Map<number, { isin: string; ticker: string; nome: string }>();
  const di = (id: number) => {
    if (!identita.has(id)) {
      const t = r.titoli[id]!;
      const isin = t.isin ?? [...t.tuttiIsin][0] ?? "";
      const ticker = t.tidm ?? (isin ? "" : (fonti.codiceDi?.(t.nomi[0]!) ?? ""));
      identita.set(id, { isin, ticker, nome: t.nomi[0]! });
      for (const altro of t.tuttiIsin) if (altro !== isin) fuori.collegamenti.push(["", isin, ticker, altro, "", "stesso titolo: lista della Borsa e simboli di EODHD"]);
    }
    return identita.get(id)!;
  };
  for (const indice of ["FTSE100", "FTSE250"] as Indice[]) {
    for (const [id, lista] of r.tratti[indice]) {
      for (const t of lista) {
        const prima = t.dal === null || t.dal <= dal;
        const dopo = t.al === null || t.al > dal;
        if (prima && dopo) {
          const x = di(id);
          fuori.iniziale.push([indice, dal, x.isin, x.ticker, x.nome, t.fonteDal ?? fonti.periodi]);
        }
        if (t.dal !== null && t.dal > dal && t.dal <= al) {
          const x = di(id);
          fuori.variazioni.push([t.dal, indice, "entra", x.isin, x.ticker, x.nome, t.fonteDal ?? ""]);
        }
        if (t.al !== null && t.al > dal && t.al <= al) {
          const x = di(id);
          fuori.variazioni.push([t.al, indice, "esce", x.isin, x.ticker, x.nome, t.fonteAl ?? ""]);
        }
      }
    }
    fuori.periodi.push([indice, dal, al, fonti.periodi]);
  }
  fuori.variazioni.sort((a, b) => (a[0]! < b[0]! ? -1 : a[0]! > b[0]! ? 1 : 0));
  return fuori;
}

/** Una riga CSV: i campi con virgole, virgolette o a capo vanno tra virgolette. */
export const rigaCsv = (campi: string[]): string => campi.map((c) => (/[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(",");

// ───────────────────────────── registro delle imprese (Companies House): i nomi di prima

export interface SocietaRegistro {
  nome: string;
  /** i nomi di prima che corrispondono alla ricerca */
  precedenti: string[];
  cessata: boolean;
}

const testoHtml = (h: string) =>
  h
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();

/** I risultati di una ricerca per nome nel registro delle imprese del Regno Unito (la pagina pubblica). */
export function leggiRegistro(pagina: string): SocietaRegistro[] {
  const fuori: SocietaRegistro[] = [];
  for (const blocco of pagina.split(/<li class="type-company">/).slice(1)) {
    if (blocco.includes("{{")) continue; // il modello della pagina, non un risultato
    const nome = /<a [^>]*href="\/company\/[^"]+"[^>]*>([\s\S]*?)<\/a>/.exec(blocco)?.[1];
    if (!nome) continue;
    const prima = /Matching previous names:\s*<br\s*\/?>\s*<span>([\s\S]*?)<\/span>/.exec(blocco)?.[1];
    fuori.push({
      nome: testoHtml(nome),
      precedenti: prima ? testoHtml(prima).split(/\s*·\s*/).filter(Boolean) : [],
      cessata: /Dissolved on|Converted \/ closed|Removed on/i.test(blocco),
    });
  }
  return fuori;
}

const PLC = /\b(PLC|P\.\s*L\.\s*C\.?|PUBLIC LIMITED COMPANY)\s*(\(THE\))?$/i;

/**
 * Gli altri nomi (quello di oggi e quelli intermedi) di una società che da quotata (PLC) si chiamava come `vecchio`: uno
 * dei suoi nomi di prima, da PLC, deve somigliare molto (0,85) al nome cercato.
 */
export function nomiDiOggiDaRegistro(vecchio: string, risultati: SocietaRegistro[]): string[] {
  const p = paroleNome(vecchio);
  const simile = (x: string) => somiglianza(p, paroleNome(x)) >= 0.85;
  const fuori: string[] = [];
  for (const r of risultati) {
    if (!r.precedenti.some((x) => PLC.test(x.trim()) && simile(x))) continue;
    for (const n of [r.nome, ...r.precedenti]) if (!simile(n) && !fuori.includes(n)) fuori.push(n);
  }
  return fuori;
}

// ───────────────────────────── ISIN

/** La cifra di controllo di un ISIN (le prime 11 posizioni). */
export function cifraIsin(base: string): number {
  const cifre = base
    .toUpperCase()
    .split("")
    .map((c) => (/[0-9]/.test(c) ? c : String(c.charCodeAt(0) - 55)))
    .join("");
  let somma = 0;
  for (let i = 0; i < cifre.length; i++) {
    let n = Number(cifre[cifre.length - 1 - i]);
    if (i % 2 === 0) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    somma += n;
  }
  return (10 - (somma % 10)) % 10;
}

/** Gli ISIN possibili di un SEDOL (Regno Unito, Jersey, Guernsey, Irlanda, Isola di Man). */
export function isinDaSedol(sedol: string): string[] {
  return ["GB00", "JE00", "GG00", "IE00", "IM00"].map((p) => `${p}${sedol}`).map((b) => `${b}${cifraIsin(b)}`);
}
