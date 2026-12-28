// Legge REGOLE.md. Ogni scelta di trading arriva da lì: qui non c'è nessun valore di riserva.
import { readFileSync } from "node:fs";
import { type Borsa, FUSO_BORSA, type Intervallo, INTERVALLO_BORSA } from "./calendario.ts";
import { daSiNo, ErroreEspressione, leggiEspressione, type Nodo, usaPosizione } from "./espressioni.ts";
import { fusoValido, minutiDi } from "./orologio.ts";
import { fileRegole } from "./percorsi.ts";
import type { Verso } from "./tipi.ts";

/** Un importo fisso oppure una percentuale del patrimonio. */
export interface Quantita {
  valore: number;
  percento: boolean;
}

export interface Regola {
  nome: string;
  /** long: compra e poi vende. short: vende allo scoperto e poi ricompra. Senza la riga «verso» la regola è long. */
  verso: Verso;
  ingresso: Nodo;
  uscita: Nodo | null;
  stop: Nodo;
  obiettivo: Nodo | null;
  importo: Quantita | null;
  /** il testo originale di ogni riga, per i messaggi e per il gestore */
  testo: Record<string, string>;
}

export interface Limiti {
  capitale: number;
  costoOperazione: Quantita;
  pesoPosizione: Quantita;
  posizioniAperte: number;
  operazioniGiorno: number;
  perditaGiorno: Quantita;
  perditaSettimana: Quantita;
  silenzioMinuti: number;
  /** arrivati a questo guadagno, tolti i costi, si chiude tutto e per oggi basta; se manca, si lavora fino a sera */
  traguardoGiorno?: Quantita;
}

export interface Orari {
  borsa: Borsa;
  fuso: string;
  mioFuso: string;
  /** minuti dalla mezzanotte, nel fuso della borsa */
  note: number | null;
  apertura: number;
  chiusura: number;
  /** l'intervallo di metà seduta della borsa, se ne ha uno: lì dentro non si scambia e il desk aspetta */
  intervallo: Intervallo | null;
}

export interface Regole {
  titoli: string[];
  regole: Regola[];
  limiti: Limiti;
  orari: Orari;
}

export class ErroreRegole extends Error {
  constructor(public problemi: string[]) {
    super(`REGOLE.md non si può usare così:\n- ${problemi.join("\n- ")}`);
  }
}

const semplice = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/['’]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const CHIAVI_LIMITI: Record<string, keyof Limiti> = {
  "capitale simulato": "capitale",
  "costo massimo operazione": "costoOperazione",
  "peso massimo posizione": "pesoPosizione",
  "posizioni aperte": "posizioniAperte",
  "operazioni al giorno": "operazioniGiorno",
  "perdita massima giorno": "perditaGiorno",
  "perdita massima settimana": "perditaSettimana",
  "silenzio massimo": "silenzioMinuti",
  "traguardo giorno": "traguardoGiorno",
};
const FACOLTATIVI: (keyof Limiti)[] = ["traguardoGiorno"];
const CHIAVI_REGOLA = ["ingresso", "uscita", "stop", "obiettivo", "importo", "verso"];
const CHIAVI_ORARI = ["borsa", "fuso", "mio fuso", "note del mattino", "apertura", "chiusura"];

/** «1.500,50», «1500», «2,5%». Un punto seguito da tre cifre è ambiguo e si rifiuta. */
export function leggiQuantita(testo: string): Quantita | string {
  const m = /^([\d.,]+)\s*(%)?\s*(minuti|min|euro|eur|€|\$|usd|dollari)?$/i.exec(testo.trim());
  if (!m) return `«${testo}» non è un numero`;
  let cifre = m[1]!;
  if (cifre.includes(",")) cifre = cifre.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(cifre)) return `«${testo}» è ambiguo: scrivi le migliaia senza punto e i decimali con la virgola`;
  const valore = Number(cifre);
  if (!Number.isFinite(valore) || valore <= 0) return `«${testo}» deve essere un numero maggiore di zero`;
  if (m[2] && valore > 100) return `«${testo}» supera il 100%`;
  return { valore: m[2] ? valore / 100 : valore, percento: Boolean(m[2]) };
}

function sezioni(testo: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  let corrente: string[] | null = null;
  for (const grezza of testo.split(/\r?\n/)) {
    const riga = grezza.trim();
    const titolo = /^##\s+(.+)$/.exec(riga);
    if (titolo && !riga.startsWith("###")) {
      const nome = semplice(titolo[1]!).split(" ")[0]!;
      out.set(nome, (corrente = []));
      continue;
    }
    // Le righe tra parentesi sono i segnaposto dello schema, non contenuto.
    if (!riga || /^\(.*\)$/.test(riga) || /^<!--.*-->$/.test(riga)) continue;
    corrente?.push(riga);
  }
  return out;
}

const voce = (riga: string): string => riga.replace(/^[-*•]\s*/, "").trim();

function coppia(riga: string): [string, string] | null {
  const m = /^([^:]+):\s*(.+)$/.exec(voce(riga));
  return m ? [semplice(m[1]!), m[2]!.trim()] : null;
}

export function leggiRegole(testo: string): Regole {
  const problemi: string[] = [];
  const s = sezioni(testo);

  const titoli: string[] = [];
  for (const riga of s.get("titoli") ?? []) {
    for (const pezzo of voce(riga).split(/[,;]/)) {
      const t = pezzo.trim().split(/[\s(]/)[0]!.toUpperCase();
      if (!t) continue;
      if (!/^[A-Z0-9][A-Z0-9.\-]*$/.test(t)) problemi.push(`Titoli: «${pezzo.trim()}» non sembra il codice di un titolo`);
      else if (!titoli.includes(t)) titoli.push(t);
    }
  }
  if (!titoli.length) problemi.push("Titoli: l'elenco è vuoto");

  const regole: Regola[] = [];
  let grezza: { nome: string; righe: Record<string, string> } | null = null;
  const chiudi = () => {
    if (!grezza) return;
    const r = traduci(grezza.nome, grezza.righe, problemi);
    if (r) regole.push(r);
    grezza = null;
  };
  for (const riga of s.get("regole") ?? []) {
    const capo = /^###\s+(.+)$/.exec(riga);
    if (capo) {
      chiudi();
      const nome = semplice(capo[1]!).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
      if (!nome) problemi.push(`Regole: «${capo[1]}» non è un nome utilizzabile`);
      else if (regole.some((r) => r.nome === nome)) problemi.push(`Regole: c'è più di una regola «${nome}»`);
      else grezza = { nome, righe: {} };
      continue;
    }
    const c = coppia(riga);
    if (!grezza) problemi.push(`Regole: «${riga}» è fuori da una regola (ogni regola comincia con «### nome»)`);
    else if (!c || !CHIAVI_REGOLA.includes(c[0])) problemi.push(`Regola ${grezza.nome}: non so tradurre «${riga}» in un calcolo (righe ammesse: ${CHIAVI_REGOLA.join(", ")})`);
    else grezza.righe[c[0]] = c[1];
  }
  chiudi();
  if (!regole.length && !problemi.some((p) => p.startsWith("Regol"))) problemi.push("Regole d'ingresso e d'uscita: non ce n'è nessuna");

  const limiti: Partial<Record<keyof Limiti, Quantita>> = {};
  for (const riga of s.get("limiti") ?? []) {
    const c = coppia(riga);
    const chiave = c && CHIAVI_LIMITI[c[0]];
    if (!c || !chiave) {
      problemi.push(`Limiti: non riconosco «${riga}» (voci ammesse: ${Object.keys(CHIAVI_LIMITI).join(", ")})`);
      continue;
    }
    const q = leggiQuantita(c[1]);
    if (typeof q === "string") problemi.push(`Limiti, ${c[0]}: ${q}`);
    else limiti[chiave] = q;
  }
  for (const [nome, chiave] of Object.entries(CHIAVI_LIMITI)) {
    if (!limiti[chiave] && !FACOLTATIVI.includes(chiave)) problemi.push(`Limiti: manca «${nome}»`);
  }
  const intero = (chiave: keyof Limiti, nome: string): number => {
    const q = limiti[chiave];
    if (q && (q.percento || !Number.isInteger(q.valore))) problemi.push(`Limiti, ${nome}: deve essere un numero intero`);
    return q?.valore ?? 0;
  };
  const fisso = (chiave: keyof Limiti, nome: string): number => {
    const q = limiti[chiave];
    if (q?.percento) problemi.push(`Limiti, ${nome}: deve essere un importo, non una percentuale`);
    return q?.valore ?? 0;
  };

  const o: Record<string, string> = {};
  for (const riga of s.get("orari") ?? []) {
    const c = coppia(riga);
    if (!c || !CHIAVI_ORARI.includes(c[0])) problemi.push(`Orari: non riconosco «${riga}» (voci ammesse: ${CHIAVI_ORARI.join(", ")})`);
    else o[c[0]] = c[1];
  }
  const borsa = (o.borsa ?? "").toUpperCase() as Borsa;
  if (!o.borsa) problemi.push("Orari: manca «borsa»");
  else if (!(borsa in FUSO_BORSA)) problemi.push(`Orari: non conosco la borsa «${o.borsa}» (calendari disponibili: ${Object.keys(FUSO_BORSA).join(", ")})`);
  const fuso = o.fuso ?? FUSO_BORSA[borsa] ?? "";
  if (!fuso) {
    if (o.borsa && borsa in FUSO_BORSA) problemi.push("Orari: con questa borsa serve anche «fuso»");
  } else if (!fusoValido(fuso)) problemi.push(`Orari: «${fuso}» non è un fuso orario (esempio di forma: Europe/Rome)`);
  const mioFuso = o["mio fuso"] ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!fusoValido(mioFuso)) problemi.push(`Orari: «${mioFuso}» non è un fuso orario`);
  const ora = (chiave: string, obbligatoria: boolean): number | null => {
    if (!o[chiave]) {
      if (obbligatoria) problemi.push(`Orari: manca «${chiave}»`);
      return null;
    }
    const m = minutiDi(o[chiave]!);
    if (m === null) problemi.push(`Orari, ${chiave}: «${o[chiave]}» non è un'ora (HH:MM)`);
    return m;
  };
  const note = ora("note del mattino", false);
  const apertura = ora("apertura", true);
  const chiusura = ora("chiusura", true);
  if (apertura !== null && chiusura !== null && apertura >= chiusura) problemi.push("Orari: l'apertura deve venire prima della chiusura");
  if (note !== null && apertura !== null && note >= apertura) problemi.push("Orari: le note del mattino devono venire prima dell'apertura");

  const esito: Regole = {
    titoli,
    regole,
    limiti: {
      capitale: fisso("capitale", "capitale simulato"),
      costoOperazione: limiti.costoOperazione!,
      pesoPosizione: limiti.pesoPosizione!,
      posizioniAperte: intero("posizioniAperte", "posizioni aperte"),
      operazioniGiorno: intero("operazioniGiorno", "operazioni al giorno"),
      perditaGiorno: limiti.perditaGiorno!,
      perditaSettimana: limiti.perditaSettimana!,
      silenzioMinuti: intero("silenzioMinuti", "silenzio massimo"),
      ...(limiti.traguardoGiorno ? { traguardoGiorno: limiti.traguardoGiorno } : {}),
    },
    orari: { borsa, fuso, mioFuso, note, apertura: apertura ?? 0, chiusura: chiusura ?? 0, intervallo: INTERVALLO_BORSA[borsa] ?? null },
  };
  if (problemi.length) throw new ErroreRegole(problemi);
  return esito;
}

function traduci(nome: string, righe: Record<string, string>, problemi: string[]): Regola | null {
  const prima = problemi.length;
  const leggi = (chiave: string, siNo: boolean): Nodo | null => {
    const testo = righe[chiave];
    if (!testo) return null;
    try {
      const n = leggiEspressione(testo);
      if (daSiNo(n) !== siNo) {
        problemi.push(`Regola ${nome}, ${chiave}: «${testo}» deve dare ${siNo ? "un sì o un no (una condizione)" : "un prezzo, non una condizione"}`);
      } else if (chiave !== "uscita" && usaPosizione(n)) {
        problemi.push(`Regola ${nome}, ${chiave}: i valori della posizione (prezzo_ingresso e simili) esistono solo nell'uscita`);
      }
      return n;
    } catch (e) {
      if (!(e instanceof ErroreEspressione)) throw e;
      problemi.push(`Regola ${nome}, ${chiave}: non so tradurre «${testo}» in un calcolo preciso (${e.message})`);
      return null;
    }
  };
  const ingresso = leggi("ingresso", true);
  const uscita = leggi("uscita", true);
  const stop = leggi("stop", false);
  const obiettivo = leggi("obiettivo", false);
  if (!righe.ingresso) problemi.push(`Regola ${nome}: manca «ingresso»`);
  // Senza uno stop non si può calcolare quanto costa l'operazione se va male, e il controllore non può applicare i limiti.
  if (!righe.stop) problemi.push(`Regola ${nome}: manca «stop» (serve a calcolare quanto può costare l'operazione andata male)`);
  let verso: Verso = "long";
  if (righe.verso) {
    const scritto = righe.verso.trim().toLowerCase();
    if (scritto === "long" || scritto === "short") verso = scritto;
    else problemi.push(`Regola ${nome}, verso: «${righe.verso}» non lo conosco: scrivi long (compra e poi vende) oppure short (vende allo scoperto e poi ricompra)`);
  }
  let importo: Quantita | null = null;
  if (righe.importo) {
    const q = leggiQuantita(righe.importo);
    if (typeof q === "string") problemi.push(`Regola ${nome}, importo: ${q}`);
    else importo = q;
  }
  if (problemi.length > prima || !ingresso || !stop) return null;
  return { nome, verso, ingresso, uscita, stop, obiettivo, importo, testo: righe };
}

export function caricaRegole(percorso = fileRegole()): Regole {
  let testo: string;
  try {
    testo = readFileSync(percorso, "utf8");
  } catch {
    throw new ErroreRegole([`non trovo ${percorso}`]);
  }
  return leggiRegole(testo);
}
