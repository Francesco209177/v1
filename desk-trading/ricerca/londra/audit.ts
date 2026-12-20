// Audit di copertura delle barre da un minuto di EODHD per FTSE 100 e FTSE 250, dal 1° gennaio 2020 all'ultima seduta LSE
// finita. NON è un backtest e non tocca i desk: legge le loro regole solo per sapere quante richieste lasciargli, e
// scrive solo in ~/.desk-ricerca-londra/ (prezzi, ticker e identificativi restano lì, sul PC).
//
//   bun run londra prepara                      cartelle, modelli dei file di composizione, elenco dei simboli; dice cosa manca
//   bun run londra componi                      la composizione storica vera dalle fonti ufficiali (componi.ts, fonti.ts)
//   bun run londra scarica   [--fino GIORNO]    in più scarica le barre che mancano (pezzi di 118 giorni, quota ai desk)
//   bun run londra copertura [--fino GIORNO]    la tabella «copertura» (CSV) e le note: solo etichette, conteggi e %
//
// Come si conta (le regole sono qui sotto e in calendario.ts):
//   - i minuti attesi sono quelli del continuo della seduta (aste programmate escluse), per ogni titolo-seduta: una coppia
//     titolo e giorno in cui il titolo era nell'indice, nelle sole sedute con la composizione verificata;
//   - un minuto è valido se ha una sola barra coerente (i doppioni identici contano una volta) con volume positivo;
//     se no è assente, a volume zero, invalido o discordante (barre diverse nello stesso minuto), o sospeso (sospensione
//     confermata nei file). I buchi non si riempiono. Coperta = almeno l'80% (e il 90%) dei minuti attesi validi;
//   - se la richiesta di un pezzo è fallita, i suoi minuti restano tra gli attesi ma non in una classe, e la richiesta si
//     conta in «richieste_dati_fallite»: è diverso da una risposta valida senza barre, i cui minuti sono assenti.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { chiaveCredibile, type Scarica, scaricaVero } from "../../src/eodhd.ts";
import { chiaveDelDeskDiSempre, fonteIndicata } from "../../src/fonte.ts";
import { aggiungiGiorni, giornoLocale, hhmm, istante, minutiLocali } from "../../src/orologio.ts";
import { dirProgetto, fileSegreti } from "../../src/percorsi.ts";
import { caricaRegole } from "../../src/regole.ts";
import { leggiChiaveFonte } from "../../src/segreti.ts";
import { CHIUSURE, corta, FUSO, fasceContinuo, type Indice, INDICI, ipotesiCalendario, minutiAttesi, NOME_INDICE, sedute, type TipoSeduta, ultimaSedutaPrima } from "./calendario.ts";
import { type Composizione, FILE_COMPOSIZIONE, INTESTAZIONI, leggiComposizione, membriIl, membroIl, type SimboliLondra, seduteVerificate } from "./composizione.ts";
import { componi } from "./componi.ts";
import { reteVera } from "./fonti.ts";
import { cartellaRicerca, codiciInCache, type DeskAcceso, type Grezze, leggiPezzo, type Pezzo, type PezzoFallito, pezziInCache, pezziMancanti, scaricaPezzi } from "./scarico.ts";

export const INIZIO = "2020-01-01";

// ───────────────────────────── i simboli di Londra (attivi e delistati), con l'ISIN

const fileSimboli = (cartella: string) => join(cartella, "simboli.json.gz");

export function leggiSimboli(cartella: string): (SimboliLondra & { quando: string }) | null {
  if (!existsSync(fileSimboli(cartella))) return null;
  return JSON.parse(gunzipSync(readFileSync(fileSimboli(cartella))).toString("utf8"));
}

/**
 * Gli elenchi dei simboli di Londra, attivi e delistati (una richiesta ciascuno), con ISIN, nome e tipo, se quelli salvati
 * hanno più di 7 giorni o non hanno ancora i nomi.
 */
export async function aggiornaSimboli(cartella: string, chiave: string, scarica: Scarica, adesso: Date): Promise<string> {
  const prima = leggiSimboli(cartella);
  const conNomi = !!prima && [...prima.attivi.slice(0, 5)].every((s) => typeof s.nome === "string");
  if (prima && conNomi && +adesso - Date.parse(prima.quando) < 7 * 86_400_000) return "Elenco dei simboli di Londra: c'è già, di meno di una settimana.";
  const elenco = async (delistati: boolean) => {
    const r = await scarica(`https://eodhd.com/api/exchange-symbol-list/LSE?fmt=json${delistati ? "&delisted=1" : ""}&api_token=${encodeURIComponent(chiave)}`, 120_000);
    if (r.stato !== 200) throw new Error(`L'elenco dei simboli${delistati ? " delistati" : ""} di Londra ha risposto ${r.stato}.`);
    let dati: unknown;
    try {
      dati = JSON.parse(r.corpo);
    } catch {
      throw new Error("L'elenco dei simboli di Londra non si legge.");
    }
    if (!Array.isArray(dati)) throw new Error("L'elenco dei simboli di Londra non si legge.");
    return (dati as Record<string, unknown>[])
      .filter((x) => typeof x?.Code === "string" && x.Code)
      .map((x) => ({
        codice: String(x.Code).toUpperCase(),
        isin: typeof x.Isin === "string" && x.Isin ? x.Isin.toUpperCase() : null,
        nome: typeof x.Name === "string" ? x.Name : "",
        tipo: typeof x.Type === "string" ? x.Type : "",
      }));
  };
  const s = { quando: adesso.toISOString(), attivi: await elenco(false), delistati: await elenco(true) };
  mkdirSync(cartella, { recursive: true });
  writeFileSync(fileSimboli(cartella), gzipSync(JSON.stringify(s)));
  return `Elenco dei simboli di Londra aggiornato: ${s.attivi.length} attivi, ${s.delistati.length} delistati.`;
}

/** Delistato: nessuno dei suoi codici e nessuno dei suoi ISIN è tra i simboli attivi di Londra. null se l'elenco non c'è. */
export function delistati(c: Composizione, simboli: SimboliLondra | null): (id: string) => boolean | null {
  if (!simboli) return () => null;
  const codici = new Set(simboli.attivi.map((s) => s.codice));
  const isin = new Set(simboli.attivi.flatMap((s) => (s.isin ? [s.isin] : [])));
  return (id) => ![...(c.codici.get(id) ?? [])].some((x) => codici.has(x)) && ![...(c.isin.get(id) ?? [])].some((x) => isin.has(x));
}

// ───────────────────────────── un minuto

export type Classe = "valido" | "volume_zero" | "invalido" | "assente";

export interface Barra {
  o: number | null;
  h: number | null;
  l: number | null;
  c: number | null;
  v: number | null;
}

/** Coerente: i quattro prezzi ci sono, sono positivi e stanno tra il minimo e il massimo; il volume c'è e non è negativo. */
export function coerente(b: Barra): boolean {
  const { o, h, l, c, v } = b;
  if (o === null || h === null || l === null || c === null || v === null) return false;
  if (!(o > 0 && h > 0 && l > 0 && c > 0) || v < 0) return false;
  return h >= l && h >= o && h >= c && l <= o && l <= c;
}

/** Le barre di un minuto atteso: nessuna = assente; i doppioni identici si accorpano; barre diverse = invalido (discordanti). */
export function classifica(barre: Barra[]): Classe {
  if (!barre.length) return "assente";
  const prima = barre[0]!;
  const uguali = (b: Barra) => b.o === prima.o && b.h === prima.h && b.l === prima.l && b.c === prima.c && b.v === prima.v;
  if (!barre.every(uguali)) return "invalido";
  if (!coerente(prima)) return "invalido";
  return prima.v === 0 ? "volume_zero" : "valido";
}

// ───────────────────────────── le barre di un codice, per minuto UTC

/** Le barre di un codice: per ogni minuto UTC (minuti dall'epoca) le righe che ci cadono, e per ogni giorno di Londra quante sono. */
export interface Indicizzate {
  barre: Grezze;
  primo: Map<number, number>;
  altri: Map<number, number[]>;
  /** per giorno di Londra: quante righe e l'orario di Londra dell'ultima */
  giorni: Map<string, { n: number; ultimo: number }>;
  nonAllineate: number;
}

const scartiLondra = new Map<number, number>();
/** I minuti di Londra avanti a UTC in quel giorno UTC (0 o 60), presi a mezzogiorno: l'ora cambia la domenica notte. */
function scartoLondra(giornoUtc: number): number {
  let s = scartiLondra.get(giornoUtc);
  if (s === undefined) {
    s = minutiLocali(giornoUtc * 86_400_000 + 12 * 3_600_000, FUSO) - 12 * 60;
    scartiLondra.set(giornoUtc, s);
  }
  return s;
}

const nomiGiorni = new Map<number, string>();
function nomeGiorno(n: number): string {
  let s = nomiGiorni.get(n);
  if (s === undefined) {
    s = new Date(n * 86_400_000).toISOString().slice(0, 10);
    nomiGiorni.set(n, s);
  }
  return s;
}

const mezzanotti = new Map<string, number>();
/** Il minuto UTC (minuti dall'epoca) della mezzanotte di Londra di quel giorno. */
export function mezzanotteLondra(giorno: string): number {
  let m = mezzanotti.get(giorno);
  if (m === undefined) {
    m = Math.round(+istante(giorno, 0, FUSO) / 60_000);
    mezzanotti.set(giorno, m);
  }
  return m;
}

export function indicizza(pezzi: Grezze[]): Indicizzate {
  const barre: Grezze = { t: [], o: [], h: [], l: [], c: [], v: [] };
  for (const p of pezzi) {
    for (let i = 0; i < p.t.length; i++) {
      barre.t.push(p.t[i]!);
      barre.o.push(p.o[i] ?? null);
      barre.h.push(p.h[i] ?? null);
      barre.l.push(p.l[i] ?? null);
      barre.c.push(p.c[i] ?? null);
      barre.v.push(p.v[i] ?? null);
    }
  }
  const primo = new Map<number, number>();
  const altri = new Map<number, number[]>();
  const giorni = new Map<string, { n: number; ultimo: number }>();
  let nonAllineate = 0;
  for (let i = 0; i < barre.t.length; i++) {
    const t = barre.t[i]!;
    if (t % 60 !== 0) nonAllineate++;
    const minuto = Math.floor(t / 60);
    if (!primo.has(minuto)) primo.set(minuto, i);
    else {
      const lista = altri.get(minuto);
      if (lista) lista.push(i);
      else altri.set(minuto, [i]);
    }
    const locale = minuto + scartoLondra(Math.floor(t / 86_400));
    const giorno = nomeGiorno(Math.floor(locale / 1440));
    const g = giorni.get(giorno);
    const ora = locale - Math.floor(locale / 1440) * 1440;
    if (g) {
      g.n++;
      if (ora > g.ultimo) g.ultimo = ora;
    } else giorni.set(giorno, { n: 1, ultimo: ora });
  }
  return { barre, primo, altri, giorni, nonAllineate };
}

/** Le barre che cadono in quel minuto UTC. */
export function barreA(ix: Indicizzate, minuto: number): Barra[] {
  const i = ix.primo.get(minuto);
  if (i === undefined) return [];
  const riga = (j: number): Barra => ({ o: ix.barre.o[j]!, h: ix.barre.h[j]!, l: ix.barre.l[j]!, c: ix.barre.c[j]!, v: ix.barre.v[j]! });
  return [riga(i), ...(ix.altri.get(minuto) ?? []).map(riga)];
}

// ───────────────────────────── il conto

export type Convenzione = "inizio" | "fine";
export type Gruppo = "tutti" | "ancora_nell_indice" | "usciti";
export const GRUPPI: Gruppo[] = ["tutti", "ancora_nell_indice", "usciti"];
const TIPI: TipoSeduta[] = ["standard", "corta"];
const CONVENZIONI: Convenzione[] = ["inizio", "fine"];

export const COLONNE = [
  "anno",
  "indice",
  "tipo_seduta",
  "gruppo",
  "sedute_LSE_previste",
  "sedute_con_composizione_verificata",
  "sedute_con_almeno_una_barra_valida",
  "titoli_attesi",
  "titoli_con_almeno_una_barra_valida",
  "titoli_delistati_attesi",
  "titoli_delistati_con_almeno_una_barra_valida",
  "titolo_sedute_attese",
  "titolo_sedute_coperte_80",
  "copertura_titolo_sedute_80_pct",
  "titolo_sedute_coperte_90",
  "copertura_titolo_sedute_90_pct",
  "minuti_attesi",
  "minuti_validi",
  "copertura_minuti_pct",
  "minuti_assenti",
  "minuti_volume_zero",
  "minuti_invalidi_o_discordanti",
  "minuti_sospensione_confermata",
  "richieste_dati_fallite",
] as const;
export type Riga = Record<(typeof COLONNE)[number], string>;

interface Conto {
  sedute: Set<string>;
  titoli: Set<string>;
  titoliValidi: Set<string>;
  titoloSedute: number;
  coperte80: number;
  coperte90: number;
  attesi: number;
  validi: number;
  assenti: number;
  zero: number;
  invalidi: number;
  sospesi: number;
  fallite: Set<string>;
}

const contoNuovo = (): Conto => ({
  sedute: new Set(),
  titoli: new Set(),
  titoliValidi: new Set(),
  titoloSedute: 0,
  coperte80: 0,
  coperte90: 0,
  attesi: 0,
  validi: 0,
  assenti: 0,
  zero: 0,
  invalidi: 0,
  sospesi: 0,
  fallite: new Set(),
});

export interface OpzioniCopertura {
  cartella: string;
  composizione: Composizione;
  simboli: SimboliLondra | null;
  /** l'ultima seduta compresa */
  fine: string;
  /** per seguire l'avanzamento */
  di?: (riga: string) => void;
}

export interface Risultato {
  righe: Riga[];
  note: string[];
  convenzione: Convenzione;
}

type Minuti = { valido: number; volume_zero: number; invalido: number; assente: number; sospeso: number };

export function calcolaCopertura(o: OpzioniCopertura): Risultato {
  const { composizione: comp, fine } = o;
  const note: string[] = [];
  const tutteLeSedute = sedute(INIZIO, fine);
  const previste = new Map<string, number>();
  for (const g of tutteLeSedute) {
    const k = `${g.slice(0, 4)}|${fasceContinuo(g)!.tipo}`;
    previste.set(k, (previste.get(k) ?? 0) + 1);
  }

  // le sedute con la composizione verificata; le lacune vanno nelle note
  const verificate = {} as Record<Indice, Set<string>>;
  for (const indice of INDICI) {
    const v = seduteVerificate(comp, indice, INIZIO, fine);
    verificate[indice] = v.verificate;
    for (const l of v.lacune) note.push(`Lacuna di composizione, ${l.replace(indice, NOME_INDICE[indice])}: lì la copertura non si calcola.`);
    if (v.verificate.size && !v.verificate.has(fine)) note.push(`${NOME_INDICE[indice]}: la composizione del ${fine} non è verificata; i gruppi «ancora nell'indice» e «usciti» seguono comunque i file.`);
  }

  // le titolo-sedute di ogni identificativo
  const daFare = new Map<string, { indice: Indice; giorno: string }[]>();
  for (const indice of INDICI) {
    for (const giorno of [...verificate[indice]].sort()) {
      for (const id of membriIl(comp, indice, giorno)) {
        const lista = daFare.get(id);
        if (lista) lista.push({ indice, giorno });
        else daFare.set(id, [{ indice, giorno }]);
      }
    }
  }

  // il conto si fa per le due letture del timestamp (inizio o fine del minuto): alla fine vale quella che i dati mostrano
  const conti: Record<Convenzione, Map<string, Conto>> = { inizio: new Map(), fine: new Map() };
  const conto = (conv: Convenzione, anno: string, indice: Indice, tipo: TipoSeduta, gruppo: Gruppo) => {
    const k = `${anno}|${indice}|${tipo}|${gruppo}`;
    let c = conti[conv].get(k);
    if (!c) {
      c = contoNuovo();
      conti[conv].set(k, c);
    }
    return c;
  };
  /** nelle sedute standard con barre: in quante c'è una barra con l'orario delle 08:00, 08:01, 16:29 e 16:30 di Londra */
  const segni = { sedute: 0, s0800: 0, s0801: 0, s1629: 0, s1630: 0 };
  /** per il confronto col calendario: per ogni giorno, quanti titoli hanno barre e a che ora finiscono */
  const perGiorno = new Map<string, { conBarre: number; ultimi: number[] }>();
  /** per ogni giorno: le titolo-sedute con una risposta, e (per lettura) quelle con almeno un minuto valido */
  const risposte = new Map<string, number>();
  const conValide: Record<Convenzione, Map<string, number>> = { inizio: new Map(), fine: new Map() };
  const sommaA = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  const contatori = { nonScaricate: 0, perFallite: 0, senzaCodice: 0, seduteSenzaCodice: 0, illeggibili: 0, nonAllineate: 0 };
  const sospensioni = comp.sospensioni;
  const eDelistato = delistati(comp, o.simboli);
  let fatti = 0;

  for (const [id, lista] of daFare) {
    if (++fatti % 50 === 0) o.di?.(`  …${fatti} titoli di ${daFare.size}`);
    const codici = [...(comp.codici.get(id) ?? [])].sort();
    if (!codici.length) contatori.senzaCodice++;
    // per ogni codice: le barre, i pezzi riusciti e quelli falliti
    const dati = codici.map((codice) => {
      const { riusciti, falliti } = pezziInCache(o.cartella, codice);
      const ix = indicizza(
        riusciti.map((p) => {
          const letto = leggiPezzo(p.file);
          contatori.illeggibili += letto.illeggibili;
          return letto.barre;
        }),
      );
      contatori.nonAllineate += ix.nonAllineate;
      return { codice, riusciti, falliti, ix };
    });
    // il confronto col calendario: per ogni giorno, il codice con più barre
    const migliori = new Map<string, { n: number; ultimo: number }>();
    for (const d of dati) for (const [g, x] of d.ix.giorni) if (x.n > (migliori.get(g)?.n ?? 0)) migliori.set(g, x);
    for (const [g, x] of migliori) {
      if (g < INIZIO || g > fine || x.n < 10) continue;
      const pg = perGiorno.get(g) ?? { conBarre: 0, ultimi: [] };
      pg.conBarre++;
      pg.ultimi.push(x.ultimo);
      perGiorno.set(g, pg);
    }
    const sosp = (sospensioni ?? []).filter((s) => s.id === id);
    const gruppiDi = (indice: Indice): Gruppo[] => {
      const g: Gruppo[] = ["tutti"];
      if (membroIl(comp, indice, id, fine)) g.push("ancora_nell_indice");
      if ((comp.membri[indice].get(id) ?? []).some((i) => i.al !== null && i.al <= fine)) g.push("usciti");
      return g;
    };
    const gruppiPerIndice: Record<Indice, Gruppo[]> = { FTSE100: gruppiDi("FTSE100"), FTSE250: gruppiDi("FTSE250") };

    for (const { indice, giorno } of lista) {
      const attesi = minutiAttesi(giorno, indice);
      const tipo = fasceContinuo(giorno)!.tipo;
      const anno = giorno.slice(0, 4);
      const base = mezzanotteLondra(giorno);
      const dentro = (p: { dal: string; al: string }) => giorno >= p.dal && giorno < p.al;
      const conRisposta = dati.filter((d) => d.riusciti.some(dentro));
      // una richiesta fallita conta se per quel codice e quel giorno non c'è una risposta riuscita
      const fallite = dati.flatMap((d) => (d.riusciti.some(dentro) ? [] : d.falliti.filter(dentro).map((p: PezzoFallito) => `${p.codice}|${p.dal}|${p.al}`)));
      const sospeso = (m: number) => {
        const t = (base + m) * 60_000;
        return sosp.some((s) => t >= s.dal && t < s.al);
      };
      if (conRisposta.length) sommaA(risposte, giorno);
      else if (fallite.length) contatori.perFallite++;
      else if (!codici.length) contatori.seduteSenzaCodice++;
      else contatori.nonScaricate++;

      for (const conv of CONVENZIONI) {
        // fra i codici con una risposta per quel giorno, quello con più minuti validi
        let n: Minuti | null = null;
        for (const d of conRisposta) {
          const x: Minuti = { valido: 0, volume_zero: 0, invalido: 0, assente: 0, sospeso: 0 };
          for (const m of attesi) {
            if (sospeso(m)) x.sospeso++;
            else x[classifica(barreA(d.ix, base + m + (conv === "fine" ? 1 : 0)))]++;
          }
          if (!n || x.valido > n.valido) n = x;
        }
        if (n && n.valido > 0) sommaA(conValide[conv], giorno);
        for (const gruppo of gruppiPerIndice[indice]) {
          const k = conto(conv, anno, indice, tipo, gruppo);
          k.titoli.add(id);
          k.titoloSedute++;
          k.attesi += attesi.length;
          for (const f of fallite) k.fallite.add(f);
          if (!n) continue;
          k.validi += n.valido;
          k.zero += n.volume_zero;
          k.invalidi += n.invalido;
          k.assenti += n.assente;
          k.sospesi += n.sospeso;
          if (n.valido > 0) {
            k.titoliValidi.add(id);
            k.sedute.add(giorno);
          }
          if (attesi.length && n.valido * 10 >= attesi.length * 8) k.coperte80++;
          if (attesi.length && n.valido * 10 >= attesi.length * 9) k.coperte90++;
        }
      }

      // i segni della lettura del timestamp: barre con l'orario 08:00, 08:01, 16:29 e 16:30 (sedute standard)
      if (tipo === "standard" && conRisposta.some((d) => (d.ix.giorni.get(giorno)?.n ?? 0) > 0)) {
        const c = (m: number) => conRisposta.some((d) => d.ix.primo.has(base + m));
        segni.sedute++;
        if (c(480)) segni.s0800++;
        if (c(481)) segni.s0801++;
        if (c(989)) segni.s1629++;
        if (c(990)) segni.s1630++;
      }
    }
  }

  // quale lettura del timestamp
  const r = (x: number) => (segni.sedute ? x / segni.sedute : 0);
  let convenzione: Convenzione = "inizio";
  let comeDeciso = "non si può decidere (nessuna seduta standard con barre): si legge come inizio del minuto";
  if (segni.sedute) {
    const inizioSi = r(segni.s0800) >= 0.5 * r(segni.s0801) && r(segni.s1630) < 0.5 * r(segni.s1629);
    const fineSi = r(segni.s0800) < 0.5 * r(segni.s0801) && r(segni.s1630) >= 0.5 * r(segni.s1629);
    convenzione = fineSi && !inizioSi ? "fine" : "inizio";
    comeDeciso = inizioSi ? "indica l'inizio del minuto" : fineSi ? "indica la fine del minuto" : "i dati non lo dicono chiaramente: si legge come inizio del minuto";
  }
  const pc = (x: number) => `${(100 * r(x)).toFixed(1)}%`;
  const prove = segni.sedute
    ? ` Su ${segni.sedute} titolo-sedute standard con barre, una barra con l'orario 08:00 c'è nel ${pc(segni.s0800)}, 08:01 nel ${pc(segni.s0801)}, 16:29 nel ${pc(segni.s1629)}, 16:30 nel ${pc(segni.s1630)}. Il continuo va dalle 08:00 alle 16:30: se l'orario è l'inizio del minuto manca la barra delle 16:30, se è la fine manca quella delle 08:00.`
    : "";
  note.push(`Timestamp (salvato in UTC, convertito in ora di Londra): ${comeDeciso}.${prove}`);

  // il confronto col calendario
  const vuote = tutteLeSedute.filter((g) => (risposte.get(g) ?? 0) > 0 && (conValide[convenzione].get(g) ?? 0) === 0);
  if (vuote.length) {
    const elenco = vuote.length <= 40 ? vuote.join(", ") : `le prime 40: ${vuote.slice(0, 40).join(", ")}`;
    note.push(`Calendario: ${vuote.length} sedute previste con risposte della fonte ma nessun titolo con un minuto valido (${elenco}). Restano nel denominatore, come gennaio–maggio 2020.`);
  }
  const massimo = Math.max(0, ...[...perGiorno.values()].map((d) => d.conBarre));
  const chiuseConBarre = [...perGiorno.keys()].filter((g) => !fasceContinuo(g) && perGiorno.get(g)!.conBarre >= Math.max(5, massimo / 4)).sort();
  note.push(
    chiuseConBarre.length
      ? `Calendario: ${chiuseConBarre.length} giorni chiusi nel calendario ma con barre per molti titoli: ${chiuseConBarre.map((g) => `${g}${CHIUSURE[g] ? ` (${CHIUSURE[g]})` : ""}`).join(", ")}.`
      : "Calendario: nessun giorno chiuso nel calendario ha barre per molti titoli.",
  );
  const mediana = (x: number[]) => [...x].sort((a, b) => a - b)[Math.floor(x.length / 2)]!;
  const scarti: string[] = [];
  for (const g of tutteLeSedute) {
    const d = perGiorno.get(g);
    if (!d || d.ultimi.length < 5) continue;
    const ultimo = mediana(d.ultimi);
    if (corta(g) && ultimo > 12 * 60 + 45) scarti.push(`${g} è corta nel calendario, ma di solito le barre arrivano alle ${hhmm(ultimo)}`);
    if (!corta(g) && ultimo < 13 * 60) scarti.push(`${g} è standard nel calendario, ma di solito le barre finiscono alle ${hhmm(ultimo)}`);
  }
  note.push(scarti.length ? `Calendario, sedute corte o standard che i dati non confermano: ${scarti.join("; ")}.` : "Calendario: dove ci sono barre, l'ora dell'ultima conferma le sedute corte e standard.");
  for (const i of ipotesiCalendario(INIZIO, fine)) note.push(`Ipotesi del calendario: ${i}`);
  if (contatori.nonScaricate) note.push(`Titolo-sedute non ancora scaricate: ${contatori.nonScaricate}. I loro minuti restano tra gli attesi ma non sono in nessuna classe: rilancia «bun run londra scarica».`);
  if (contatori.perFallite) note.push(`Titolo-sedute senza risposta per richieste fallite: ${contatori.perFallite}. I loro minuti restano tra gli attesi ma non sono in nessuna classe.`);
  if (contatori.senzaCodice) note.push(`Titoli senza un codice di Borsa nei file né un ISIN trovato tra i simboli di EODHD: ${contatori.senzaCodice} (${contatori.seduteSenzaCodice} titolo-sedute: non si possono scaricare; i loro minuti restano tra gli attesi ma non sono in nessuna classe).`);
  if (contatori.illeggibili) note.push(`Righe della fonte senza un orario leggibile, lasciate fuori: ${contatori.illeggibili}.`);
  if (contatori.nonAllineate) note.push(`Barre con un orario che non cade all'inizio esatto di un minuto: ${contatori.nonAllineate} (contate nel minuto in cui cadono).`);
  note.push(sospensioni ? "Sospensioni: quelle di sospensioni.csv, contate a parte tra i minuti attesi." : "Sospensioni: non c'è sospensioni.csv, quindi nessuna sospensione è confermata e la colonna è ND.");
  note.push(
    o.simboli
      ? "Delistati: titoli con nessun codice né ISIN tra i simboli attivi di Londra di EODHD oggi (acquisiti, delistati o spariti dopo un cambio)."
      : "Delistati: manca l'elenco dei simboli di Londra (bun run londra prepara), quindi le colonne dei delistati sono ND.",
  );
  note.push("I gruppi si sovrappongono e non vanno sommati: «usciti» comprende chi è poi rientrato, e ogni titolo conta solo nei giorni in cui era nell'indice.");
  for (const p of comp.problemi) note.push(`File di composizione: ${p}.`);

  // le righe della tabella
  const righe: Riga[] = [];
  const ND = "ND";
  const pct = (x: number, su: number) => (su > 0 ? ((100 * x) / su).toFixed(2) : ND);
  for (let a = Number(INIZIO.slice(0, 4)); a <= Number(fine.slice(0, 4)); a++) {
    const anno = String(a);
    for (const indice of INDICI) {
      for (const tipo of TIPI) {
        const sedutePreviste = previste.get(`${anno}|${tipo}`) ?? 0;
        const conComposizione = [...verificate[indice]].filter((g) => g.startsWith(anno) && fasceContinuo(g)!.tipo === tipo).length;
        for (const gruppo of GRUPPI) {
          const k = conti[convenzione].get(`${anno}|${indice}|${tipo}|${gruppo}`) ?? contoNuovo();
          const noto = conComposizione > 0;
          const n = (x: number) => (noto ? String(x) : ND);
          const delist = noto && o.simboli ? [...k.titoli].filter((id) => eDelistato(id)) : null;
          righe.push({
            anno,
            indice: NOME_INDICE[indice],
            tipo_seduta: tipo,
            gruppo,
            sedute_LSE_previste: String(sedutePreviste),
            sedute_con_composizione_verificata: String(conComposizione),
            sedute_con_almeno_una_barra_valida: n(k.sedute.size),
            titoli_attesi: n(k.titoli.size),
            titoli_con_almeno_una_barra_valida: n(k.titoliValidi.size),
            titoli_delistati_attesi: delist ? String(delist.length) : ND,
            titoli_delistati_con_almeno_una_barra_valida: delist ? String(delist.filter((id) => k.titoliValidi.has(id)).length) : ND,
            titolo_sedute_attese: n(k.titoloSedute),
            titolo_sedute_coperte_80: n(k.coperte80),
            copertura_titolo_sedute_80_pct: pct(k.coperte80, k.titoloSedute),
            titolo_sedute_coperte_90: n(k.coperte90),
            copertura_titolo_sedute_90_pct: pct(k.coperte90, k.titoloSedute),
            minuti_attesi: n(k.attesi),
            minuti_validi: n(k.validi),
            copertura_minuti_pct: pct(k.validi, k.attesi),
            minuti_assenti: n(k.assenti),
            minuti_volume_zero: n(k.zero),
            minuti_invalidi_o_discordanti: n(k.invalidi),
            minuti_sospensione_confermata: sospensioni && noto ? String(k.sospesi) : ND,
            richieste_dati_fallite: n(k.fallite.size),
          });
        }
      }
    }
  }
  return { righe, note, convenzione };
}

export const csv = (righe: Riga[]): string => `${[COLONNE.join(","), ...righe.map((r) => COLONNE.map((c) => r[c]).join(","))].join("\n")}\n`;

export const tabella = (righe: Riga[]): string => [COLONNE.join(" | "), ...righe.map((r) => COLONNE.map((c) => r[c]).join(" | "))].join("\n");

// ───────────────────────────── i pezzi da scaricare

/** Per ogni codice, i periodi da membro che contengono sedute verificate, fino al giorno dopo la data finale. */
export function periodiDaScaricare(comp: Composizione, fine: string): Map<string, { dal: string; al: string }[]> {
  const fuori = new Map<string, { dal: string; al: string }[]>();
  const oltre = aggiungiGiorni(fine, 1);
  for (const indice of INDICI) {
    const ver = seduteVerificate(comp, indice, INIZIO, fine).verificate;
    for (const [id, lista] of comp.membri[indice]) {
      for (const i of lista) {
        const dal = i.dal < INIZIO ? INIZIO : i.dal;
        const al = i.al === null || i.al > oltre ? oltre : i.al;
        if (dal >= al || !sedute(dal, aggiungiGiorni(al, -1)).some((g) => ver.has(g))) continue;
        for (const codice of comp.codici.get(id) ?? []) {
          const periodi = fuori.get(codice);
          if (periodi) periodi.push({ dal, al });
          else fuori.set(codice, [{ dal, al }]);
        }
      }
    }
  }
  return fuori;
}

export function tuttiIPezziMancanti(cartella: string, comp: Composizione, fine: string): Pezzo[] {
  const fuori: Pezzo[] = [];
  for (const [codice, voluti] of [...periodiDaScaricare(comp, fine)].sort(([a], [b]) => (a < b ? -1 : 1))) {
    fuori.push(...pezziMancanti(codice, voluti, pezziInCache(cartella, codice).riusciti));
  }
  return fuori;
}

// ───────────────────────────── i desk accesi

/**
 * I desk da rispettare, dai file REGOLE*.md del progetto (si leggono e basta). Se un file non si legge: per Milano e il
 * Nasdaq si suppone un desk largo; per un altro desk una giornata intera, così non si scarica finché non si legge.
 */
export function deskAccesi(progetto = dirProgetto()): { desk: DeskAcceso[]; avvisi: string[] } {
  const desk: DeskAcceso[] = [];
  const avvisi: string[] = [];
  const riserve: Record<string, DeskAcceso> = {
    "REGOLE.md": { titoli: 60, fuso: "Europe/Rome", apertura: 9 * 60, chiusura: 17 * 60 + 30 },
    "REGOLE.nasdaq.md": { titoli: 120, fuso: "America/New_York", apertura: 9 * 60 + 30, chiusura: 16 * 60 },
  };
  const file = existsSync(progetto) ? readdirSync(progetto).filter((f) => /^REGOLE(\.[a-z0-9-]+)?\.md$/i.test(f)).sort() : [];
  for (const f of file) {
    try {
      const r = caricaRegole(join(progetto, f));
      desk.push({ titoli: r.titoli.length, fuso: r.orari.fuso, apertura: r.orari.apertura, chiusura: r.orari.chiusura });
    } catch {
      desk.push(riserve[f] ?? { titoli: 200, fuso: "UTC", apertura: 0, chiusura: 24 * 60 });
      avvisi.push(`${f} non si legge: per la quota suppongo ${riserve[f] ? "un desk largo" : "un desk acceso tutto il giorno"}.`);
    }
  }
  return { desk, avvisi };
}

// ───────────────────────────── da riga di comando

const dirComposizione = (cartella: string) => join(cartella, "composizione");

const LEGGIMI = `Audit di copertura di Londra. Questa cartella resta sul PC: dentro ci sono prezzi, ticker e identificativi.

composizione/     i file della composizione storica di FTSE 100 e FTSE 250 (sotto), con la fonte di ogni riga: li scrive
                  «bun run londra componi» dalle fonti ufficiali (le versioni di prima vanno in composizione/copie/).
                  I modello-*.csv hanno solo l'intestazione.
fonti/            le fonti ufficiali scaricate: storico dei componenti FTSE Russell (PDF e testo), liste dei
                  componenti della Borsa di Londra (una per giorno, senza prezzi), avvisi FTSE Russell, ricerche nel
                  registro delle imprese. ricostruzione.txt: correzioni e variazioni che non tornano, con i nomi.
cache/            le barre da un minuto come le ha date EODHD, un file per codice e pezzo (.json.gz); i pezzi falliti
                  in .errore.json (si riprovano rilanciando «bun run londra scarica»).
simboli.json.gz   l'elenco dei simboli di Londra (attivi e delistati) con l'ISIN, preso da EODHD.
copertura.csv     la tabella; copertura-note.txt le note (lacune, ipotesi, lettura del timestamp).

I file di composizione: CSV con intestazione, separati da virgole, UTF-8; date AAAA-MM-GG; indice = FTSE100 o FTSE250.
${(Object.keys(FILE_COMPOSIZIONE) as (keyof typeof FILE_COMPOSIZIONE)[]).map((k) => `  ${FILE_COMPOSIZIONE[k].padEnd(18)}${INTESTAZIONI[k]}`).join("\n")}

- iniziale.csv: i membri di ogni indice in un giorno (la stessa data per tutte le righe di un indice), per esempio
  quelli in vigore il 2 gennaio 2020. Prima di quella data la copertura non si calcola.
- variazioni.csv: azione «entra» o «esce»; data_effettiva = la prima seduta in cui la variazione vale.
- collegamenti.csv (facoltativo): cambi di ticker o di ISIN della stessa società (nuove holding, linee unite).
- periodi.csv (facoltativo): i periodi in cui le variazioni sono complete. Senza, vale dalla data iniziale in poi.
  Le sedute fuori da questi periodi, o con un numero di membri fuori tolleranza (FTSE 100: 98–102, FTSE 250:
  245–255), sono lacune: si segnalano e lì la copertura non si calcola.
- sospensioni.csv (facoltativo): sospensioni confermate, inizio e fine in UTC (AAAA-MM-GGTHH:MM). Senza, la
  colonna delle sospensioni è ND.
Il ticker può essere quello di Borsa (ABC.A, XYZ.) o quello di EODHD (ABC-A); l'identificativo stabile è l'ISIN.
`;

function argomento(nome: string): string | undefined {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** La chiave di EODHD dei desk, col meccanismo di sempre (mai stampata): prima il desk di Milano, poi quello del Nasdaq. */
function chiaveFonte(): string {
  for (const casa of [join(homedir(), ".desk-trading"), join(homedir(), ".desk-trading-nasdaq")]) {
    try {
      if (fonteIndicata(casa)?.chiave !== "eodhd") continue;
    } catch {
      continue;
    }
    const chiave = leggiChiaveFonte(fileSegreti(casa)) || chiaveDelDeskDiSempre("eodhd", casa);
    if (chiaveCredibile(chiave)) return chiave;
  }
  throw new Error("Non trovo la chiave di EODHD dei desk: si salva con «bun run fonte eodhd --ho-letto» (mai in chat).");
}

function prepara(cartella: string): string {
  mkdirSync(dirComposizione(cartella), { recursive: true, mode: 0o700 });
  writeFileSync(join(cartella, "LEGGIMI.txt"), LEGGIMI);
  for (const k of Object.keys(FILE_COMPOSIZIONE) as (keyof typeof FILE_COMPOSIZIONE)[]) {
    writeFileSync(join(dirComposizione(cartella), `modello-${FILE_COMPOSIZIONE[k]}`), `${INTESTAZIONI[k]}\n`);
  }
  return `Cartella di ricerca: ${cartella} (istruzioni in LEGGIMI.txt, modelli in composizione/modello-*.csv).`;
}

/** Quanto pesa la cache, in MB. */
function pesoCache(cartella: string): number {
  let byte = 0;
  for (const c of codiciInCache(cartella)) {
    const dir = join(cartella, "cache", c);
    for (const f of readdirSync(dir)) byte += statSync(join(dir, f)).size;
  }
  return byte / 1e6;
}

function stato(cartella: string, comp: Composizione, fine: string): { righe: string[]; mancanti: Pezzo[] } {
  const righe = (Object.keys(FILE_COMPOSIZIONE) as (keyof typeof FILE_COMPOSIZIONE)[]).map((k) => `  ${FILE_COMPOSIZIONE[k].padEnd(18)}${comp.presenti[k] ? "c'è" : "manca"}`);
  const tutte = sedute(INIZIO, fine).length;
  for (const indice of INDICI) {
    const v = seduteVerificate(comp, indice, INIZIO, fine);
    righe.push(`  ${NOME_INDICE[indice]}: ${comp.membri[indice].size} titoli nei file, ${v.verificate.size} sedute verificate su ${tutte}, ${v.lacune.length} lacune.`);
  }
  for (const p of comp.problemi) righe.push(`  ! ${p}`);
  const mancanti = tuttiIPezziMancanti(cartella, comp, fine);
  righe.push(`  Pezzi di barre da scaricare: ${mancanti.length} (circa ${mancanti.length * 5} richieste della fonte). Cache: ${codiciInCache(cartella).length} codici, ${pesoCache(cartella).toFixed(0)} MB.`);
  return { righe, mancanti };
}

if (import.meta.main) {
  const [azione] = process.argv.slice(2);
  const cartella = cartellaRicerca();
  try {
    if (!["prepara", "componi", "scarica", "copertura"].includes(azione ?? "")) throw new Error("Uso: bun run londra prepara | componi | scarica [--fino AAAA-MM-GG] | copertura [--fino AAAA-MM-GG]");
    const fino = argomento("fino");
    if (fino !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(fino)) throw new Error("--fino vuole un giorno AAAA-MM-GG.");
    const ultima = ultimaSedutaPrima(giornoLocale(new Date(), FUSO));
    const fine = fino && fino < ultima ? ultimaSedutaPrima(aggiungiGiorni(fino, 1)) : ultima;
    console.log(prepara(cartella));
    if (azione !== "copertura") console.log(await aggiornaSimboli(cartella, chiaveFonte(), scaricaVero, new Date()));
    if (azione === "componi") {
      const s = leggiSimboli(cartella);
      const simboli = [...(s?.attivi ?? []), ...(s?.delistati ?? [])].map((x) => ({ codice: x.codice, isin: x.isin, nome: x.nome ?? "", tipo: x.tipo ?? "" }));
      console.log("\nComposizione dalle fonti ufficiali (storico FTSE Russell, lista della Borsa, avvisi, registro delle imprese)…");
      await componi({ cartella, rete: reteVera, simboli, adesso: new Date(), oggi: giornoLocale(new Date(), FUSO), inizio: INIZIO, di: (r) => console.log(`  ${r}`) });
    }
    const simboli = leggiSimboli(cartella);
    const comp = leggiComposizione(dirComposizione(cartella), simboli, fine);
    console.log(`\nDal ${INIZIO} al ${fine} (ultima seduta LSE finita).`);
    const s = stato(cartella, comp, fine);
    for (const r of s.righe) console.log(r);
    if (azione === "scarica") {
      const { desk, avvisi } = deskAccesi();
      for (const a of avvisi) console.log(`! ${a}`);
      console.log(`\nScarico ${s.mancanti.length} pezzi, lasciando ai desk (${desk.length}) le richieste che servono loro fino a mezzanotte UTC…`);
      const e = await scaricaPezzi({ chiave: chiaveFonte(), scarica: scaricaVero, cartella, pezzi: s.mancanti, desk, di: (r) => console.log(r) });
      console.log(`\nFatto: ${e.riusciti} pezzi riusciti (${e.conBarre} con barre, ${e.riusciti - e.conBarre} risposte valide senza barre), ${e.falliti} falliti, ${e.rimandati} rimandati.`);
      if (e.motivoStop) console.log(`Mi sono fermato: ${e.motivoStop}. Rilanciando riparte da dove è arrivato.`);
    }
    if (azione === "copertura") {
      if (s.mancanti.length) console.log(`\n! Mancano ancora ${s.mancanti.length} pezzi di barre: i loro minuti restano tra gli attesi ma senza classe. Per averli: bun run londra scarica`);
      const r = calcolaCopertura({ cartella, composizione: comp, simboli, fine, di: (x) => console.log(x) });
      writeFileSync(join(cartella, "copertura.csv"), csv(r.righe));
      writeFileSync(join(cartella, "copertura-note.txt"), `${r.note.map((n) => `- ${n}`).join("\n")}\n`);
      console.log(`\ncopertura\n${tabella(r.righe)}\n\nNote:\n${r.note.map((n) => `- ${n}`).join("\n")}`);
      console.log(`\nScritto in ${join(cartella, "copertura.csv")} e copertura-note.txt: solo etichette, conteggi e percentuali.`);
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
