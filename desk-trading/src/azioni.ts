// La schermata «Azioni» della piattaforma: dove è entrato il desk, quando ha deciso, come è uscito, e le mosse grandi
// della giornata che non ha preso, ognuna col suo perché. Solo letture: il registro e le barre già su questo computer,
// nessuna chiamata alla fonte. Scrive solo fatti sul passato: nessuna regola proposta, nessun consiglio. I prezzi restano
// qui, sul PC: questa schermata non va né sul sito né nei report.
//
// Le definizioni, fissate qui prima di guardare i numeri:
//   - mossa grande: un titolo che dall'apertura alla chiusura (o all'ultimo prezzo, a giornata in corso) fa almeno ±1,5%;
//   - presa: quel giorno il desk ci è entrato nella stessa direzione e ne è uscito in guadagno (o è ancora dentro);
//   - partenza: per una salita, il minimo prima del massimo del giorno; per una discesa, il massimo prima del minimo;
//   - soglia: il primo minuto in cui il prezzo tocca ±1,5% dall'apertura.
import { hhmm, minutiLocali } from "./orologio.ts";
import { segnaSospette } from "./prezzi.ts";
import type { Evento } from "./registro.ts";
import type { Orari } from "./regole.ts";
import { movimentoSlancio } from "./slancio.ts";
import type { Barra, Movimento, Posizione, Verso } from "./tipi.ts";

const MINUTO = 60_000;
/** Da quanto in su una mossa dall'apertura alla chiusura è «grande». */
export const SOGLIA_MOSSA = 0.015;
/** Slancio: il movimento minimo della prima mezz'ora per essere un candidato. */
const SLANCIO_MINIMO = 0.005;
/** Una giornata coi minuti vale se il primo prezzo arriva entro tanto dall'apertura. */
const MINUTI_INIZIO = 5;

const cent = (x: number) => Math.round(x * 100) / 100;
/** Percentuale con due decimali: 0,0123 → 1,23. */
const pct = (x: number) => Math.round(x * 10_000) / 100;
const versoDi = (x: { verso?: Verso }): Verso => (x.verso === "short" ? "short" : "long");
const segno = (v: Verso) => (v === "short" ? -1 : 1);

// ───────────────────────────── le operazioni di una giornata, con i loro passi

/** Un passo del registro che riguarda un'operazione: il segnale, il gestore, il controllore, l'entrata, l'uscita. */
export interface PassoAzione {
  t: number;
  ruolo: string;
  tipo: string;
  testo: string;
}

/** Cosa ha fatto il titolo dopo l'uscita: sempre nella direzione dell'operazione (+ a favore, − contro). */
export interface FattiDopo {
  /** quanto è andato ancora a favore, dal prezzo d'uscita, e quando (null: dopo l'uscita non è più andato a favore) */
  ancora: { percento: number; t: number } | null;
  /** l'ultimo prezzo della giornata: quanto dall'apertura (variazione del prezzo) e quanto dall'uscita (a favore) */
  chiusura: { t: number; dallApertura: number; dallUscita: number };
  /** se fosse rimasto dentro fino all'ora di chiusura del desk */
  seRimasto: { alle: number; risultato: number; percento: number };
}

export interface EntrataAzione {
  titolo: string;
  verso: Verso;
  regola: string;
  quantita: number;
  /** null se l'entrata non è nel registro di questo giorno (portata da ieri) */
  entrata: number | null;
  dalle: number | null;
  /** null finché la posizione è aperta */
  uscita: number | null;
  alle: number | null;
  motivo: string;
  /** chiusa: il risultato; aperta: quanto fa all'ultimo prezzo */
  risultato: number;
  /** quanto si è mosso il prezzo a favore (+) o contro (−) dall'entrata all'uscita (o all'ultimo prezzo) */
  percento: number | null;
  aperta: boolean;
  stop: number | null;
  obiettivo: number | null;
  /** quando il tecnico ha dato il segnale d'ingresso */
  deciso: number | null;
  passi: PassoAzione[];
  dopo: FattiDopo | null;
  /** Slancio: quanto si era mosso nella prima mezz'ora, e il posto tra i titoli più mossi */
  slancio: SlancioTitolo | null;
}

interface Dentro {
  prezzo: number;
  ts: number;
  regola: string;
  quantita: number;
  verso: Verso;
  idGiro: string | null;
  stop: number | null;
  obiettivo: number | null;
}

interface Operazione {
  titolo: string;
  verso: Verso;
  regola: string;
  quantita: number;
  entrata: number | null;
  dalle: number | null;
  uscita: number | null;
  alle: number | null;
  motivo: string;
  risultato: number | null;
  stop: number | null;
  obiettivo: number | null;
  idEntrata: string | null;
  idUscita: string | null;
}

const numero = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

/**
 * Le operazioni della giornata dal registro: le chiuse in ordine di uscita, poi quelle ancora aperte. Una posizione
 * di ieri ancora aperta viene dalla fotografia d'inizio giornata.
 */
export function operazioniDelGiorno(eventi: Evento[]): Operazione[] {
  const dentro = new Map<string, Dentro>();
  const fuori: Operazione[] = [];
  for (const e of eventi) {
    const k = `${e.ruolo}/${e.tipo}`;
    if (k === "sistema/giornata") {
      if (Array.isArray(e.dati?.posizioni)) {
        for (const p of e.dati.posizioni as Posizione[]) {
          dentro.set(p.titolo, { prezzo: p.prezzoCarico, ts: p.apertaAlle, regola: p.regola ?? "", quantita: p.quantita, verso: versoDi(p), idGiro: null, stop: p.stop ?? null, obiettivo: p.obiettivo ?? null });
        }
      }
      continue;
    }
    if (k !== "esecutore/registrata" && k !== "esecutore/riconciliata") continue;
    const m = e.dati?.movimento as Movimento | undefined;
    if (!m || typeof m.ts !== "number" || typeof m.prezzo !== "number" || typeof m.titolo !== "string") continue;
    const idGiro = typeof e.dati?.idGiro === "string" ? e.dati.idGiro : (m.idOperazione ?? null);
    if (m.risultato === null || m.risultato === undefined) {
      dentro.set(m.titolo, { prezzo: m.prezzo, ts: m.ts, regola: m.regola ?? "", quantita: m.quantita, verso: versoDi(m), idGiro, stop: numero(e.dati?.stop), obiettivo: numero(e.dati?.obiettivo) });
      continue;
    }
    const d = dentro.get(m.titolo);
    dentro.delete(m.titolo);
    fuori.push({
      titolo: m.titolo,
      verso: versoDi(m),
      regola: d?.regola || m.regola || "",
      quantita: m.quantita,
      entrata: d?.prezzo ?? null,
      dalle: d?.ts ?? null,
      uscita: m.prezzo,
      alle: m.ts,
      motivo: m.motivo || "",
      risultato: cent(m.risultato),
      stop: d?.stop ?? null,
      obiettivo: d?.obiettivo ?? null,
      idEntrata: d?.idGiro ?? null,
      idUscita: idGiro,
    });
  }
  for (const [titolo, d] of dentro) {
    fuori.push({ titolo, verso: d.verso, regola: d.regola, quantita: d.quantita, entrata: d.prezzo, dalle: d.ts, uscita: null, alle: null, motivo: "", risultato: null, stop: d.stop, obiettivo: d.obiettivo, idEntrata: d.idGiro, idUscita: null });
  }
  return fuori;
}

/** Gli eventi di ogni giro, per idGiro. */
function perGiro(eventi: Evento[]): Map<string, Evento[]> {
  const giri = new Map<string, Evento[]>();
  for (const e of eventi) {
    const id = e.dati?.idGiro;
    if (typeof id !== "string") continue;
    if (!giri.has(id)) giri.set(id, []);
    giri.get(id)!.push(e);
  }
  return giri;
}

const PASSI = new Set(["tecnico/segnale", "gestore/parere", "gestore/errore", "controllore/via_libera", "controllore/rifiuto", "esecutore/preparata", "io/tocco", "esecutore/registrata", "esecutore/riconciliata", "tecnico/segnale_uscita", "sistema/chiusura"]);

function passiDi(giri: Map<string, Evento[]>, ...id: (string | null)[]): PassoAzione[] {
  const passi: PassoAzione[] = [];
  for (const x of id) {
    if (!x) continue;
    for (const e of giri.get(x) ?? []) {
      if (PASSI.has(`${e.ruolo}/${e.tipo}`)) passi.push({ t: Date.parse(e.ts), ruolo: e.ruolo, tipo: e.tipo, testo: e.testo });
    }
  }
  return passi.sort((a, b) => a.t - b.t);
}

// ───────────────────────────── le barre di un titolo in una giornata

/** Gli orari di una giornata: le ore si scrivono coi minuti, i conti si fanno con gli istanti di quel giorno. */
export interface OrariAzioni {
  fuso: string;
  /** l'apertura di REGOLE.md, in minuti dalla mezzanotte nel fuso della borsa */
  apertura: number;
  /** dove comincia la seduta vera quel giorno */
  tInizio: number;
  /** l'apertura e la chiusura di REGOLE.md quel giorno: il desk guarda da lì, e alla chiusura chiude tutto */
  tApertura: number;
  tChiusura: number;
}

/** Le barre della seduta, in ordine, senza i minuti sospetti (come nel desk). Vuote se il primo prezzo arriva tardi. */
export function barreDellaSeduta(grezze: Barra[], o: Pick<OrariAzioni, "tInizio">): Barra[] {
  const barre = [...grezze].sort((x, y) => x.t - y.t);
  const sospette = segnaSospette(barre, barre.map(() => ""));
  const fuori = barre.filter((b, i) => !sospette[i] && b.t >= o.tInizio);
  if (!fuori.length || fuori[0]!.t > o.tInizio + MINUTI_INIZIO * MINUTO) return [];
  return fuori;
}

function fattiDopo(op: Operazione, barre: Barra[], o: OrariAzioni): FattiDopo | null {
  if (op.uscita === null || op.alle === null || !barre.length) return null;
  const s = segno(op.verso);
  const daUscita = Math.floor(op.alle / MINUTO) * MINUTO;
  let ancora: FattiDopo["ancora"] = null;
  for (const b of barre) {
    if (b.t < daUscita) continue;
    const meglio = s > 0 ? b.h / op.uscita - 1 : 1 - b.l / op.uscita;
    if (meglio > 0 && (ancora === null || meglio > ancora.percento)) ancora = { percento: meglio, t: b.t };
  }
  const ultima = barre.at(-1)!;
  // se fosse rimasto: fino all'ultimo minuto prima dell'ora di chiusura del desk
  const finoA = barre.filter((b) => b.t < o.tChiusura).at(-1) ?? ultima;
  const entrata = op.entrata ?? op.uscita;
  return {
    ancora: ancora ? { percento: pct(ancora.percento), t: ancora.t } : null,
    chiusura: { t: ultima.t, dallApertura: pct(ultima.c / barre[0]!.o - 1), dallUscita: pct(s * (ultima.c / op.uscita - 1)) },
    seRimasto: { alle: finoA.t + MINUTO, risultato: cent(op.quantita * (finoA.c - entrata) * s), percento: pct(s * (finoA.c / entrata - 1)) },
  };
}

// ───────────────────────────── Slancio: la scelta delle 09:31

export interface SlancioTitolo {
  /** quanto si era mosso dall'apertura nei primi 30 minuti (frazione); null se i prezzi non bastavano */
  movimento: number | null;
  /** il posto tra i titoli più mossi (1 = il più mosso); null senza movimento */
  posto: number | null;
}

/** Il movimento della prima mezz'ora di ogni titolo e il suo posto: lo stesso conto del desk alle 09:31. */
export function classificaSlancio(barreDi: (titolo: string) => Barra[], titoli: string[], o: OrariAzioni): Map<string, SlancioTitolo> {
  const mossi: { titolo: string; m: number }[] = [];
  const fuori = new Map<string, SlancioTitolo>();
  for (const titolo of titoli) {
    const barre = barreDi(titolo);
    const i = barre.findIndex((b) => b.t === o.tApertura + 30 * MINUTO);
    const m = i >= 0 ? movimentoSlancio(barre, i, { fuso: o.fuso, apertura: o.apertura } as Orari) : null;
    fuori.set(titolo, { movimento: m, posto: null });
    if (m !== null) mossi.push({ titolo, m });
  }
  mossi.sort((a, b) => Math.abs(b.m) - Math.abs(a.m) || a.titolo.localeCompare(b.titolo));
  mossi.forEach((x, i) => (fuori.get(x.titolo)!.posto = i + 1));
  return fuori;
}

// ───────────────────────────── le mosse grandi e il loro perché

export interface Mossa {
  verso: Verso;
  /** dall'apertura all'ultimo prezzo, in percentuale */
  percento: number;
  partenza: number;
  /** quando ha toccato ±1,5% la prima volta */
  soglia: number | null;
  /** dalla soglia all'ultimo prezzo, nella direzione della mossa */
  daSoglia: number | null;
}

/** La mossa della giornata di un titolo, se è grande: dalle barre della seduta. */
export function mossaDi(barre: Barra[]): Mossa | null {
  if (!barre.length) return null;
  const o0 = barre[0]!.o;
  const ultimo = barre.at(-1)!.c;
  if (!(o0 > 0)) return null;
  const variazione = ultimo / o0 - 1;
  if (Math.abs(variazione) < SOGLIA_MOSSA - 1e-12) return null;
  const verso: Verso = variazione > 0 ? "long" : "short";
  let estremo = 0;
  for (let i = 1; i < barre.length; i++) {
    if (verso === "long" ? barre[i]!.h > barre[estremo]!.h : barre[i]!.l < barre[estremo]!.l) estremo = i;
  }
  let partenza = 0;
  for (let i = 1; i <= estremo; i++) {
    if (verso === "long" ? barre[i]!.l < barre[partenza]!.l : barre[i]!.h > barre[partenza]!.h) partenza = i;
  }
  const livello = verso === "long" ? o0 * (1 + SOGLIA_MOSSA) : o0 * (1 - SOGLIA_MOSSA);
  const toccata = barre.find((b) => (verso === "long" ? b.h >= livello : b.l <= livello));
  return {
    verso,
    percento: pct(variazione),
    partenza: barre[partenza]!.t,
    soglia: toccata ? toccata.t : null,
    daSoglia: toccata ? pct(segno(verso) * (ultimo / livello - 1)) : null,
  };
}

export type CodicePerche = "uscita" | "contro" | "posizioni" | "limiti" | "gestore" | "altro" | "spento" | "dati" | "debole" | "scelta" | "verso" | "fermo" | "nessuno";

export interface MossaMancata extends Mossa {
  titolo: string;
  codice: CodicePerche;
  perche: string;
  slancio: SlancioTitolo | null;
}

const USCITA_CORTA: Record<string, string> = { stop: "stop", obiettivo: "obiettivo", regola: "uscita della regola", chiusura: "ora di chiusura", emergenza: "/stop", a_mano: "chiusa a mano", traguardo: "traguardo del giorno" };

/** Com'è finito ogni segnale d'ingresso della giornata, per «titolo|verso». */
function esitiSegnali(eventi: Evento[], giri: Map<string, Evento[]>): Map<string, string[]> {
  const esiti = new Map<string, string[]>();
  for (const e of eventi) {
    if (e.ruolo !== "tecnico" || e.tipo !== "segnale" || !e.titolo) continue;
    const passi = giri.get(String(e.dati?.idGiro)) ?? [];
    const rifiuto = passi.find((p) => p.tipo === "rifiuto");
    const esito = passi.some((p) => p.tipo === "registrata")
      ? "presa"
      : rifiuto
        ? rifiuto.dati?.codice === "posizioni" ? "posizioni" : "limiti"
        : passi.some((p) => (p.tipo === "parere" && p.dati?.decisione === "scarta") || (p.ruolo === "gestore" && p.tipo === "errore"))
          ? "gestore"
          : "altro";
    const chiave = `${e.titolo}|${e.dati?.verso === "short" ? "short" : "long"}`;
    esiti.set(chiave, [...(esiti.get(chiave) ?? []), esito]);
  }
  return esiti;
}

interface Contesto {
  operazioni: Operazione[];
  esiti: Map<string, string[]>;
  fermi: Set<string>;
  acceso: boolean;
  slancio: { titoli: Map<string, SlancioTitolo>; posti: number; alle: string } | null;
  /** quando la giornata è arrivata al traguardo: da lì il desk non apre più */
  traguardo: number | null;
}

/** Quando la giornata è arrivata al traguardo di REGOLE.md; null se non c'è arrivata. */
export function oraDelTraguardo(eventi: Evento[]): number | null {
  const e = eventi.find((x) => x.ruolo === "controllore" && x.tipo === "traguardo");
  return e ? Date.parse(e.ts) : null;
}

/** Perché il desk non ha preso una mossa: null se l'ha presa. */
function perche(titolo: string, m: Mossa, c: Contesto, fuso: string): { codice: CodicePerche; perche: string } | null {
  const sue = c.operazioni.filter((o) => o.titolo === titolo);
  const stesse = sue.filter((o) => o.verso === m.verso);
  if (stesse.some((o) => o.risultato === null || o.risultato > 0)) return null;
  const persa = stesse.at(-1);
  if (persa) return { codice: "uscita", perche: `uscita prima: ${USCITA_CORTA[persa.motivo] ?? persa.motivo} alle ${hhmm(minutiLocali(persa.alle!, fuso))}` };
  if (sue.length) return { codice: "contro", perche: `il desk era ${sue.at(-1)!.verso}, contro la mossa` };
  if (c.traguardo !== null && (m.soglia ?? m.partenza) >= c.traguardo) return { codice: "limiti", perche: `traguardo del giorno già raggiunto alle ${hhmm(minutiLocali(c.traguardo, fuso))}` };
  const esiti = c.esiti.get(`${titolo}|${m.verso}`) ?? [];
  if (esiti.includes("posizioni")) return { codice: "posizioni", perche: "segnale rifiutato: posizioni piene" };
  if (esiti.includes("limiti")) return { codice: "limiti", perche: "segnale rifiutato da un limite" };
  if (esiti.includes("gestore")) return { codice: "gestore", perche: "segnale scartato dal gestore" };
  if (esiti.includes("altro")) return { codice: "altro", perche: "segnale rimasto a metà" };
  if (!c.acceso) return { codice: "spento", perche: "il desk quel giorno non guardava" };
  if (c.slancio) {
    const s = c.slancio.titoli.get(titolo);
    if (!s || s.movimento === null) return { codice: "dati", perche: `alle ${c.slancio.alle} prezzi della prima mezz'ora incompleti` };
    if (Math.abs(s.movimento) < SLANCIO_MINIMO - 1e-12) return { codice: "debole", perche: `prima mezz'ora sotto ±0,5%` };
    if (s.posto !== null && s.posto > c.slancio.posti) return { codice: "scelta", perche: `non tra i ${c.slancio.posti} alle ${c.slancio.alle}` };
    if ((s.movimento > 0) !== (m.verso === "long")) return { codice: "verso", perche: `alle ${c.slancio.alle} andava al contrario` };
  }
  if (c.fermi.has(titolo)) return { codice: "fermo", perche: "prezzo fermo durante la giornata" };
  return { codice: "nessuno", perche: "nessun segnale della strategia" };
}

// ───────────────────────────── la giornata intera

export interface GiornoAzioni {
  entrate: EntrataAzione[];
  mancate: MossaMancata[];
  /** tutte le mosse grandi della giornata, prese e no: servono alla storia degli ultimi giorni */
  mosse: { titolo: string; mossa: Mossa; presa: boolean }[];
  /** il risultato della giornata: le chiuse più le aperte all'ultimo prezzo */
  conti: { risultato: number; operazioni: number; vinte: number; aperte: number };
}

export interface IngressoGiorno {
  eventi: Evento[];
  titoli: string[];
  /** le barre della seduta di un titolo, già pulite (barreDellaSeduta) */
  barreDi: (titolo: string) => Barra[];
  orari: OrariAzioni;
  /** Slancio: quanti titoli sceglie; null se la giornata non usa Slancio */
  slancio: { posti: number } | null;
}

export function giornoAzioni(g: IngressoGiorno): GiornoAzioni {
  const { eventi, orari } = g;
  const giri = perGiro(eventi);
  const operazioni = operazioniDelGiorno(eventi);
  const classifica = g.slancio ? classificaSlancio(g.barreDi, g.titoli, orari) : null;
  const entrate = operazioni.map((op): EntrataAzione => {
    const barre = g.barreDi(op.titolo);
    const s = segno(op.verso);
    let risultato = op.risultato;
    let percento: number | null = null;
    if (op.entrata !== null && op.uscita !== null) percento = pct(s * (op.uscita / op.entrata - 1));
    if (risultato === null) {
      const ultimo = barre.at(-1)?.c ?? op.entrata;
      risultato = ultimo !== null && op.entrata !== null ? cent(op.quantita * (ultimo - op.entrata) * s) : 0;
      if (ultimo !== null && op.entrata !== null) percento = pct(s * (ultimo / op.entrata - 1));
    }
    const segnale = (giri.get(op.idEntrata ?? "") ?? []).find((e) => e.ruolo === "tecnico" && e.tipo === "segnale");
    // stop e obiettivo: quelli della posizione registrata, altrimenti quelli del segnale
    const stop = op.stop ?? numero(segnale?.dati?.stop);
    const obiettivo = op.obiettivo ?? numero(segnale?.dati?.obiettivo);
    return {
      titolo: op.titolo,
      verso: op.verso,
      regola: op.regola,
      quantita: op.quantita,
      entrata: op.entrata,
      dalle: op.dalle,
      uscita: op.uscita,
      alle: op.alle,
      motivo: op.motivo,
      risultato,
      percento,
      aperta: op.uscita === null,
      stop,
      obiettivo,
      deciso: segnale ? Date.parse(segnale.ts) : null,
      passi: passiDi(giri, op.idEntrata, op.idUscita),
      dopo: fattiDopo(op, barre, orari),
      slancio: classifica?.get(op.titolo) ?? null,
    };
  });
  // le aperte prima, poi dalla migliore alla peggiore
  entrate.sort((a, b) => Number(b.aperta) - Number(a.aperta) || b.risultato - a.risultato || a.titolo.localeCompare(b.titolo));

  const contesto: Contesto = {
    operazioni,
    esiti: esitiSegnali(eventi, giri),
    fermi: new Set(eventi.filter((e) => e.tipo === "prezzo_fermo" && e.titolo).map((e) => e.titolo!)),
    acceso: eventi.some((e) => e.ruolo === "sistema" && e.tipo === "apertura"),
    slancio: classifica && g.slancio ? { titoli: classifica, posti: g.slancio.posti, alle: hhmm(orari.apertura + 31) } : null,
    traguardo: oraDelTraguardo(eventi),
  };
  const mosse: GiornoAzioni["mosse"] = [];
  const mancate: MossaMancata[] = [];
  for (const titolo of g.titoli) {
    const mossa = mossaDi(g.barreDi(titolo));
    if (!mossa) continue;
    const p = perche(titolo, mossa, contesto, orari.fuso);
    mosse.push({ titolo, mossa, presa: p === null });
    if (p) mancate.push({ titolo, ...mossa, ...p, slancio: classifica?.get(titolo) ?? null });
  }
  mancate.sort((a, b) => Math.abs(b.percento) - Math.abs(a.percento) || a.titolo.localeCompare(b.titolo));
  const chiuse = entrate.filter((e) => !e.aperta);
  return {
    entrate,
    mancate,
    mosse,
    conti: {
      risultato: cent(entrate.reduce((x, e) => x + e.risultato, 0)),
      operazioni: chiuse.length,
      vinte: chiuse.filter((e) => e.risultato > 0).length,
      aperte: entrate.length - chiuse.length,
    },
  };
}

// ───────────────────────────── i giorni con le stesse regole

/**
 * Le giornate da contare insieme a quella scelta: indietro finché le operazioni sono state aperte dalle regole di
 * adesso. Una giornata senza operazioni non interrompe il conto; la prima con un'altra regola sì.
 */
export function giorniConQuesteRegole(giorni: string[], fino: string, regoleDi: (giorno: string) => string[], nomi: string[]): string[] {
  const ammesse = new Set(nomi);
  const prima = giorni.filter((g) => g <= fino).sort();
  const fuori: string[] = [];
  for (let i = prima.length - 1; i >= 0; i--) {
    const usate = regoleDi(prima[i]!);
    if (usate.some((r) => !ammesse.has(r))) break;
    fuori.unshift(prima[i]!);
  }
  return fuori;
}

/** Le regole che hanno aperto le operazioni di una giornata. */
export function regoleUsate(eventi: Evento[]): string[] {
  // un'uscita senza la sua entrata nel registro ha solo l'etichetta dell'uscita: non dice quale regola l'ha aperta
  return [...new Set(operazioniDelGiorno(eventi).filter((o) => o.entrata !== null).map((o) => o.regola).filter((r) => r !== ""))];
}
