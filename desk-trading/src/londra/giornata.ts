// Londra · D — Falsa rottura: la giornata dal vivo, simulata. Qui c'è solo la macchina della giornata, senza rete né
// file: riceve le barre già arrivate e l'ora in cui sono arrivate, e decide con le funzioni pure di d.ts.
//
// Le regole dei tempi:
//   - alle 09:01 la scelta dei tre titoli, sulle barre 08:31–09:00 (servono 50 idonei);
//   - dalle 09:01 alle 11:00 la falsa rottura, solo su barre chiuse e una volta sola per titolo;
//   - la decisione è alla fine della barra di rientro; l'approvazione simulata arriva 90 secondi dopo che il segnale si è
//     saputo davvero (se le barre arrivano tardi, dopo); l'entrata è la prima apertura valida dopo l'approvazione, mai
//     oltre 3 minuti dalla decisione: se non si può, si salta e si scrive perché. Mai retrodatare;
//   - stop 1,50% e obiettivo 7%, simmetrici; nella stessa barra vince lo stop; alle 16:15 fuori. Se la barra delle 16:15
//     non arriva, la chiusura è solo contabile e stimata, segnata a parte;
//   - dopo un riavvio, un ingresso deciso e non ancora fatto non si recupera.
// I prezzi restano qui e nei file del PC: la pagina del sito riceve solo risultati e percentuali (sito.ts di Londra).
import type { Barra } from "../tipi.ts";
import { istante } from "../orologio.ts";
import { minutiAttesi } from "../../ricerca/londra/calendario.ts";
import {
  type Aperta,
  APPROVAZIONE_MS,
  apri,
  type BarraGrezza,
  type BarraM,
  barreBuone,
  type Candidato,
  conti,
  FINE,
  FINE_SEGNALI,
  idoneita,
  type MotivoUscita,
  type NonIdoneo,
  passoSegnale,
  passoUscita,
  quantita,
  RIENTRO_MINUTI,
  SCADENZA_MINUTI,
  STRATEGIA,
  type StatoSegnale,
  scegli,
  statoSegnaleIniziale,
  T,
} from "./d.ts";

export const FUSO_LONDRA = "Europe/London";
const MINUTO = 60_000;
/** Dati vecchi di almeno tre minuti: niente ingressi. */
export const VECCHI_MS = 3 * MINUTO;
/** Fino a quando si aspetta la barra delle 16:15 prima della chiusura stimata. */
export const ATTESA_FINE_MS = 6 * MINUTO;

export type Modalita = "osservazione" | "simulazione";
export type Fase = "verifiche" | "scelta" | "segnali" | "chiusa";
export type EsitoGiornata = "operativa" | "zero segnali" | "dati insufficienti" | "osservazione" | "servizio avviato tardi" | "seduta corta";

export type StatoTitolo =
  | "attende la rottura"
  | "rottura: attende il rientro"
  | "deciso: attende l'approvazione"
  | "in posizione"
  | "chiuso"
  | "rientro non arrivato"
  | "nessuna rottura"
  | "saltato"
  | "in osservazione";

export interface Decisione {
  /** il minuto (dalle 08:00) di fine della barra di rientro */
  quando: number;
  verso: 1 | -1;
  /** la rottura: +1 in alto, -1 in basso, al minuto «rottaM» */
  rottura: 1 | -1;
  rottaM: number;
  decisaT: number;
  /** quando il programma l'ha saputo davvero */
  sapputaT: number;
  approvazioneT: number;
  /** la prima barra possibile per l'entrata */
  daMinuto: number;
}

export interface Scelto {
  codice: string;
  rango: number;
  punteggio: number;
  /** 100 per i prezzi in pence (GBX), 1 in sterline */
  scala: number;
  hi: number;
  lo: number;
  segnale: StatoSegnale;
  /** l'ultima barra già guardata (minuto dalle 08:00) */
  ultimaM: number;
  stato: StatoTitolo;
  decisione: Decisione | null;
  nota: string;
  /** l'inizio dell'ultima barra arrivata e quando è arrivata */
  ultimaBarraT: number | null;
  ricevutaT: number | null;
}

export interface Posizione {
  codice: string;
  rango: number;
  verso: 1 | -1;
  q: number;
  scala: number;
  p: number;
  stopA: number;
  obiettivoA: number;
  entrataM: number;
  entrataT: number;
  decisione: Decisione;
  ultimaC: number;
  ultimaM: number;
  motivoIngresso: string;
}

export interface Operazione {
  codice: string;
  rango: number;
  verso: 1 | -1;
  q: number;
  scala: number;
  p: number;
  u: number;
  entrataT: number;
  uscitaT: number;
  motivo: MotivoUscita;
  /** chiusura solo contabile, stimata sull'ultima barra: non verificata */
  stimata: boolean;
  lordo: number;
  costi: number;
  netto: number;
  /** quanto si è mosso il prezzo a favore, in percentuale (senza costi) */
  percento: number;
  motivoIngresso: string;
  motivoUscita: string;
  decisione: Decisione;
}

export interface Saltato {
  codice: string;
  rango: number;
  alle: number;
  perche: string;
}

export interface Giornata {
  versione: 1;
  giorno: string;
  /** il capitale d'inizio giornata, in sterline virtuali */
  inizio: number;
  fase: Fase;
  /** decisa alla scelta: simulazione solo se tutte le verifiche sono passate */
  modalita: Modalita | null;
  /** perché si resta in osservazione */
  motivi: string[];
  esito: EsitoGiornata | null;
  scelta: {
    alle: number;
    candidati: number;
    idonei: number;
    esclusi: Partial<Record<NonIdoneo | "valuta non verificata" | "nessuna barra", number>>;
    m: number | null;
  } | null;
  titoli: Scelto[];
  posizioni: Posizione[];
  operazioni: Operazione[];
  saltati: Saltato[];
  avvisi: string[];
  /** le verifiche del mattino, come erano alla scelta (nessun prezzo) */
  verifiche?: Record<string, { ok: boolean | null; perche: string; alle: number | null }>;
  aggiornata: number;
}

/** Un fatto da scrivere nel registro della giornata (sul PC). */
export interface Fatto {
  t: number;
  tipo: string;
  testo: string;
  codice?: string;
}

export const nuovaGiornata = (giorno: string, inizio: number, adesso: number): Giornata => ({
  versione: 1,
  giorno,
  inizio,
  fase: "verifiche",
  modalita: null,
  motivi: [],
  esito: null,
  scelta: null,
  titoli: [],
  posizioni: [],
  operazioni: [],
  saltati: [],
  avvisi: [],
  aggiornata: adesso,
});

/** L'inizio della barra «m» (minuti dalle 08:00 di Londra), in millisecondi. */
export const inizioBarra = (giorno: string, m: number): number => +istante(giorno, 8 * 60, FUSO_LONDRA) + m * MINUTO;

/** I minuti attesi del FTSE 100 dalle 08:31 alle 16:15 (aste escluse), in minuti dalla mezzanotte di Londra. */
export const minutiDellaGiornata = (giorno: string): number[] => minutiAttesi(giorno, "FTSE100").filter((m) => m >= 511 && m <= 975);

/**
 * Le barre di un titolo arrivate dalla fonte (t in millisecondi UTC, inizio del minuto), divise per minuto della
 * giornata: solo quelle già chiuse a «adesso», allineate al minuto e di questa giornata. I doppioni diversi restano tutti:
 * classe() li dichiara invalidi. Poi le barre buone (valide, senza salti di scala, mai riempite).
 */
export function barreDelGiorno(giorno: string, barre: Barra[], adesso: number): BarraM[] {
  const mezzanotte = +istante(giorno, 0, FUSO_LONDRA);
  const perMinuto = new Map<number, BarraGrezza[]>();
  for (const b of barre) {
    if (!Number.isFinite(b.t) || b.t % MINUTO !== 0 || b.t + MINUTO > adesso) continue;
    const m = (b.t - mezzanotte) / MINUTO;
    if (m < 0 || m >= 24 * 60) continue;
    const lista = perMinuto.get(m) ?? [];
    lista.push({ o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
    perMinuto.set(m, lista);
  }
  return barreBuone(minutiDellaGiornata(giorno), (m) => perMinuto.get(m) ?? []);
}

/** I dati di un membro dell'indice alla scelta delle 09:01. */
export interface DatiMembro {
  codice: string;
  /** 100 (GBX), 1 (GBP), null se la valuta non è verificata */
  scala: number | null;
  barre: BarraM[];
}

/**
 * La scelta delle 09:01: idoneità, punteggio col modello datato, i tre più alti. Con meno di 50 idonei la giornata è
 * «dati insufficienti». «modalita» viene dalle verifiche: in osservazione i segnali si guardano ma non si opera.
 */
export function faiScelta(g: Giornata, membri: DatiMembro[], modello: ArrayLike<number>, adesso: number, modalita: Modalita, motivi: string[]): Fatto[] {
  const esclusi: NonNullable<Giornata["scelta"]>["esclusi"] = {};
  const conta = (k: keyof typeof esclusi) => {
    esclusi[k] = (esclusi[k] ?? 0) + 1;
  };
  const idonei: (Candidato & { scala: number })[] = [];
  for (const x of membri) {
    if (!x.barre.length) {
      conta("nessuna barra");
      continue;
    }
    if (x.scala === null) {
      conta("valuta non verificata");
      continue;
    }
    const r = idoneita(x.barre);
    if ("no" in r) conta(r.no);
    else idonei.push({ ...r.ok, codice: x.codice, scala: x.scala });
  }
  g.modalita = modalita;
  g.motivi = modalita === "osservazione" ? motivi : [];
  g.fase = "segnali";
  const s = scegli(idonei, modello);
  g.scelta = { alle: adesso, candidati: membri.length, idonei: idonei.length, esclusi, m: s ? s.m : null };
  g.aggiornata = adesso;
  const fatti: Fatto[] = [];
  if (!s) {
    g.esito = "dati insufficienti";
    g.fase = "chiusa";
    fatti.push({ t: adesso, tipo: "scelta", testo: `Idonei ${idonei.length} su ${membri.length}: ne servono almeno ${STRATEGIA.minimoIdonei}. Oggi niente operazioni (dati insufficienti).` });
    return fatti;
  }
  g.titoli = s.titoli.map((x, i) => ({
    codice: x.codice,
    rango: i + 1,
    punteggio: x.punteggio,
    scala: x.scala,
    hi: x.hi,
    lo: x.lo,
    segnale: statoSegnaleIniziale(),
    ultimaM: T - 1,
    stato: "attende la rottura",
    decisione: null,
    nota: "",
    ultimaBarraT: null,
    ricevutaT: null,
  }));
  fatti.push({
    t: adesso,
    tipo: "scelta",
    testo: `Scelta delle 09:01: ${idonei.length} idonei su ${membri.length}; i tre punteggi più alti: ${g.titoli.map((x) => `${x.codice} (${(x.punteggio * 100).toFixed(1)})`).join(", ")}. ${modalita === "simulazione" ? "Simulazione attiva." : `In osservazione: ${motivi.join("; ")}.`}`,
  });
  return fatti;
}

const salta = (g: Giornata, x: Scelto, adesso: number, perche: string, fatti: Fatto[]) => {
  x.stato = "saltato";
  x.nota = perche;
  g.saltati.push({ codice: x.codice, rango: x.rango, alle: adesso, perche });
  fatti.push({ t: adesso, tipo: "saltato", codice: x.codice, testo: `${x.codice}: ${perche}` });
};

const versoTesto = (v: 1 | -1) => (v === 1 ? "LONG" : "SHORT");

function chiudi(g: Giornata, pos: Posizione, u: number, uscitaM: number, motivo: MotivoUscita, adesso: number, fatti: Fatto[]): void {
  const c = conti(pos.q, pos.p, u, pos.verso, pos.scala);
  const stimata = motivo === "stima";
  const motivoUscita =
    motivo === "target"
      ? `obiettivo del ${STRATEGIA.obiettivo * 100}% toccato`
      : motivo === "stop"
        ? `stop dell'${(STRATEGIA.stop * 100).toFixed(2).replace(".", ",")}% toccato`
        : motivo === "tempo"
          ? "16:15: fine della giornata, mai overnight"
          : "chiusura contabile stimata sull'ultima barra (la barra delle 16:15 non è arrivata): non verificata";
  g.operazioni.push({
    codice: pos.codice,
    rango: pos.rango,
    verso: pos.verso,
    q: pos.q,
    scala: pos.scala,
    p: pos.p,
    u,
    entrataT: pos.entrataT,
    uscitaT: inizioBarra(g.giorno, uscitaM) + (motivo === "tempo" ? 0 : MINUTO),
    motivo,
    stimata,
    ...c,
    percento: (pos.verso * (u / pos.p - 1)) * 100,
    motivoIngresso: pos.motivoIngresso,
    motivoUscita,
    decisione: pos.decisione,
  });
  g.posizioni = g.posizioni.filter((x) => x !== pos);
  const x = g.titoli.find((t) => t.codice === pos.codice);
  if (x) {
    x.stato = "chiuso";
    x.nota = motivoUscita;
  }
  fatti.push({ t: adesso, tipo: "uscita", codice: pos.codice, testo: `${pos.codice} ${versoTesto(pos.verso)}: ${motivoUscita}; netto ${c.netto.toFixed(2)} GBP (costi ${c.costi.toFixed(2)}).` });
}

/**
 * Le barre nuove di un titolo scelto, in ordine: segnale, decisione, entrata, uscite. «barre» sono tutte le barre buone
 * della giornata arrivate fin qui; «adesso» è quando sono arrivate (la conoscenza vera del segnale).
 */
export function aggiornaTitolo(g: Giornata, codice: string, barre: BarraM[], adesso: number): Fatto[] {
  const fatti: Fatto[] = [];
  const x = g.titoli.find((t) => t.codice === codice);
  if (!x || g.fase === "chiusa") return fatti;
  const ultima = barre.at(-1);
  if (ultima) {
    x.ultimaBarraT = inizioBarra(g.giorno, ultima.m);
    x.ricevutaT = adesso;
  }
  for (const b of barre) {
    if (b.m <= x.ultimaM) continue;
    if (b.m > FINE) break;
    x.ultimaM = b.m;
    const pos = g.posizioni.find((p) => p.codice === codice);
    if (pos) {
      const u = passoUscita(pos as unknown as Aperta, b);
      if (u) chiudi(g, pos, u.u, u.m, u.motivo, adesso, fatti);
      else {
        pos.ultimaC = b.c;
        pos.ultimaM = b.m;
      }
      continue;
    }
    const d = x.decisione;
    if (d && x.stato === "deciso: attende l'approvazione") {
      if (b.m < d.daMinuto) continue;
      if (b.m > d.quando + SCADENZA_MINUTI) {
        salta(g, x, adesso, "nessuna apertura valida entro tre minuti dalla decisione", fatti);
        continue;
      }
      if (adesso - (inizioBarra(g.giorno, b.m) + MINUTO) >= VECCHI_MS) {
        salta(g, x, adesso, "la barra d'entrata è arrivata con tre minuti di ritardo o più: ingresso bloccato", fatti);
        continue;
      }
      const q = quantita(g.inizio, b.o, x.scala);
      if (!q) {
        salta(g, x, adesso, "quantità zero con il 19% del capitale", fatti);
        continue;
      }
      const a = apri(b.o, d.verso, b.m);
      const nuova: Posizione = {
        codice,
        rango: x.rango,
        verso: d.verso,
        q,
        scala: x.scala,
        p: a.p,
        stopA: a.stopA,
        obiettivoA: a.p * (1 + d.verso * STRATEGIA.obiettivo),
        entrataM: b.m,
        entrataT: inizioBarra(g.giorno, b.m),
        decisione: d,
        ultimaC: b.c,
        ultimaM: b.m,
        motivoIngresso: `falsa rottura ${d.rottura === 1 ? "in alto" : "in basso"} alle ${orario(d.rottaM)}, rientro nella finestra: ${versoTesto(d.verso)}`,
      };
      g.posizioni.push(nuova);
      x.stato = "in posizione";
      x.nota = nuova.motivoIngresso;
      fatti.push({ t: adesso, tipo: "entrata", codice, testo: `${codice} ${versoTesto(d.verso)} ${q} azioni all'apertura delle ${orario(b.m)} (approvazione simulata alle ${new Date(d.approvazioneT).toISOString().slice(11, 19)} UTC).` });
      // la barra d'entrata conta già per stop e obiettivo, come nel sorgente
      const u = passoUscita(a, b);
      if (u) chiudi(g, nuova, u.u, u.m, u.motivo, adesso, fatti);
      continue;
    }
    if (x.segnale.finito) continue;
    const primaDi = x.segnale.primo;
    const s = passoSegnale(x.segnale, x, b);
    if (x.segnale.primo >= 0 && primaDi < 0) {
      x.stato = "rottura: attende il rientro";
      x.nota = `rottura ${x.segnale.verso === 1 ? "in alto" : "in basso"} alle ${orario(x.segnale.primo)}`;
      fatti.push({ t: adesso, tipo: "rottura", codice, testo: `${codice}: ${x.nota}` });
    }
    if (!s) {
      if (x.segnale.finito) {
        x.stato = x.segnale.esito === "scaduto" ? "rientro non arrivato" : "nessuna rottura";
        x.nota = x.segnale.esito === "scaduto" ? `nessun rientro entro ${RIENTRO_MINUTI} minuti: niente seconda possibilità` : "nessuna rottura entro le 11:00";
        fatti.push({ t: adesso, tipo: "segnale", codice, testo: `${codice}: ${x.nota}` });
      }
      continue;
    }
    const [quando, verso] = s;
    const decisaT = inizioBarra(g.giorno, quando);
    const approvazioneT = Math.max(decisaT, adesso) + APPROVAZIONE_MS;
    const daMinuto = Math.max(quando + 2, Math.floor((approvazioneT - inizioBarra(g.giorno, 0)) / MINUTO) + 1);
    x.decisione = { quando, verso, rottura: (x.segnale.verso as 1 | -1), rottaM: x.segnale.primo, decisaT, sapputaT: adesso, approvazioneT, daMinuto };
    fatti.push({ t: adesso, tipo: "decisione", codice, testo: `${codice}: rientro alle ${orario(quando - 1)}, decisione ${versoTesto(verso)} alle ${orario(quando)}; saputa ${Math.round((adesso - decisaT) / 1000)} s dopo.` });
    if (g.modalita !== "simulazione") {
      x.stato = "in osservazione";
      x.nota = `segnale ${versoTesto(verso)} visto in osservazione: non eseguito`;
      continue;
    }
    if (daMinuto > quando + SCADENZA_MINUTI) {
      salta(g, x, adesso, `segnale saputo ${Math.round((adesso - decisaT) / 1000)} s dopo la decisione: con 90 secondi di approvazione non c'è un'apertura entro tre minuti`, fatti);
      continue;
    }
    x.stato = "deciso: attende l'approvazione";
    x.nota = `${versoTesto(verso)}: approvazione simulata 90 secondi dopo, entrata alla prima apertura valida`;
  }
  g.aggiornata = adesso;
  return fatti;
}

/**
 * Quello che scade col tempo anche se non arrivano barre: un ingresso che non ha trovato apertura, la finestra dei
 * segnali, la chiusura stimata dopo le 16:15. Da chiamare a ogni giro.
 */
export function scadenze(g: Giornata, adesso: number): Fatto[] {
  const fatti: Fatto[] = [];
  if (g.fase !== "segnali") return fatti;
  for (const x of g.titoli) {
    if (x.stato === "deciso: attende l'approvazione" && x.decisione && adesso >= inizioBarra(g.giorno, x.decisione.quando + SCADENZA_MINUTI + 1) + VECCHI_MS)
      salta(g, x, adesso, "nessuna barra valida entro tre minuti dalla decisione (dati mancanti o in ritardo)", fatti);
    if (!x.segnale.finito && adesso >= inizioBarra(g.giorno, FINE_SEGNALI) + VECCHI_MS) {
      x.segnale.finito = true;
      x.segnale.esito = x.segnale.primo < 0 ? "finestra chiusa" : "scaduto";
      x.stato = x.segnale.primo < 0 ? "nessuna rottura" : "rientro non arrivato";
      x.nota = x.segnale.primo < 0 ? "nessuna rottura entro le 11:00" : `nessun rientro entro ${RIENTRO_MINUTI} minuti`;
      fatti.push({ t: adesso, tipo: "segnale", codice: x.codice, testo: `${x.codice}: ${x.nota}` });
    }
  }
  if (adesso >= inizioBarra(g.giorno, FINE + 1) + ATTESA_FINE_MS)
    for (const pos of [...g.posizioni]) chiudi(g, pos, pos.ultimaC, pos.ultimaM, "stima", adesso, fatti);
  g.aggiornata = adesso;
  return fatti;
}

/** Dopo un riavvio: un ingresso deciso e non ancora fatto non si recupera. Le posizioni aperte si seguono ancora. */
export function dopoRiavvio(g: Giornata, adesso: number): Fatto[] {
  const fatti: Fatto[] = [];
  for (const x of g.titoli) if (x.stato === "deciso: attende l'approvazione") salta(g, x, adesso, "riavvio del servizio: l'ingresso deciso prima non si recupera", fatti);
  if (fatti.length) g.avvisi.push(`Riavvio alle ${new Date(adesso).toISOString().slice(11, 16)} UTC: ${fatti.length} ingressi non recuperati.`);
  return fatti;
}

/** La giornata è finita: niente più titoli da guardare né posizioni aperte. */
export const finita = (g: Giornata): boolean =>
  g.fase === "chiusa" || (g.fase === "segnali" && !g.posizioni.length && g.titoli.every((x) => ["chiuso", "rientro non arrivato", "nessuna rottura", "saltato", "in osservazione"].includes(x.stato)));

/** Chiude la giornata: l'esito che la distingue (zero segnali, dati insufficienti, osservazione, operativa…). */
export function chiudiGiornata(g: Giornata, adesso: number): void {
  if (g.posizioni.length) scadenze(g, Math.max(adesso, inizioBarra(g.giorno, FINE + 1) + ATTESA_FINE_MS));
  g.fase = "chiusa";
  if (!g.esito) g.esito = g.operazioni.length ? "operativa" : g.modalita === "osservazione" ? "osservazione" : "zero segnali";
  g.aggiornata = adesso;
}

/** Il risultato della giornata in sterline: incassato con le chiuse e, per le aperte, quanto farebbero chiudendo adesso (costi compresi). */
export function risultato(g: Giornata): { incassato: number; inCorso: number; totale: number; costi: number } {
  const incassato = g.operazioni.reduce((s, o) => s + o.netto, 0);
  const costi = g.operazioni.reduce((s, o) => s + o.costi, 0);
  const inCorso = g.posizioni.reduce((s, p) => s + conti(p.q, p.p, p.ultimaC, p.verso, p.scala).netto, 0);
  return { incassato, inCorso, totale: incassato + inCorso, costi };
}

export const orario = (m: number): string => {
  const t = 8 * 60 + m;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};
