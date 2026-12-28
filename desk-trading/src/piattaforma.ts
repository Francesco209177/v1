// La piattaforma: i due desk, Milano e Nasdaq, su una pagina sola. Legge in diretta registro, stato e barre che il desk o la
// prova automatica scrivono mentre lavorano. Non dà ordini: l'unica cosa che scrive è la richiesta del tasto «Chiudi posizioni
// aperte», che il desk acceso prende al suo minuto e porta avanti coi controlli di sempre. bun run piattaforma
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir, networkInterfaces } from "node:os";
import { join } from "node:path";
import { barreDellaSeduta, type EntrataAzione, giorniConQuesteRegole, giornoAzioni, type GiornoAzioni, type MossaMancata, operazioniDelGiorno, oraDelTraguardo, type OrariAzioni, regoleUsate, SOGLIA_MOSSA } from "./azioni.ts";
import { type Borsa, borsaChiusa } from "./calendario.ts";
import { type Chi, richiestaInAttesa, scriviRichiestaChiusura, titoloValido } from "./chiusura-a-mano.ts";
import { sedutaPrima } from "./fonte.ts";
import type { ValoreIndice } from "./indici.ts";
import { chiTieneIlLucchetto, lucchettoVivo } from "./lucchetto.ts";
import { daFondo, INDICE_DELLA_BORSA, LE_CINQUE, mercato, seduteDi } from "./mondo.ts";
import { ambienteGermania, germaniaInUso } from "./germania.ts";
import { ambienteNasdaq } from "./nasdaq.ts";
import { aggiungiGiorni, giornoLocale, hhmm, istante, lunediDi, minutiDi, minutiLocali } from "./orologio.ts";
import { type Ambiente, ambienteDi, dirBarreOggi, dirEventi, dirProgetto, fileChiusuraChiesta, fileChiusuraUna, fileLucchetto, fileStato } from "./percorsi.ts";
import { validaBarre } from "./prezzi.ts";
import { type Evento, giorniRegistrati, leggiEventi } from "./registro.ts";
import { leggiRegole } from "./regole.ts";
import { COSTO_EUROPA } from "./dinamica.ts";
import { SLANCIO_POSTI, usaSlancio } from "./slancio.ts";
import type { Barra, Movimento, Posizione, Verso } from "./tipi.ts";
import { ospiteLocale } from "./web.ts";

const MINUTO = 60_000;

export interface DeskPiattaforma {
  id: string;
  nome: string;
  valuta: string;
  /** ~/.desk-trading o ~/.desk-trading-nasdaq */
  casa: string;
  /** dove stanno le barre delle giornate chiuse */
  barre: string;
  /** il file delle regole */
  regole: string;
}

/** I desk come li conosce il resto del programma: Milano nei posti di sempre, il Nasdaq nei suoi, e la Germania se è in uso. */
export function deskDiCasa(env: Record<string, string | undefined> = process.env, casa = homedir(), progetto = dirProgetto()): DeskPiattaforma[] {
  const nasdaq = ambienteNasdaq({}, casa, progetto);
  const germania = ambienteGermania({}, casa, progetto);
  return [
    {
      id: "milano",
      nome: "Milano",
      valuta: "€",
      casa: env.DESK_HOME ?? join(casa, ".desk-trading"),
      barre: env.DESK_DATI ?? join(progetto, "dati", "barre"),
      regole: env.DESK_REGOLE ?? join(progetto, "REGOLE.md"),
    },
    { id: "nasdaq", nome: "Nasdaq", valuta: "$", casa: nasdaq.DESK_HOME!, barre: nasdaq.DESK_DATI!, regole: nasdaq.DESK_REGOLE! },
    ...(germaniaInUso(casa) ? [{ id: "germania", nome: "Germania", valuta: "€", casa: germania.DESK_HOME!, barre: germania.DESK_DATI!, regole: germania.DESK_REGOLE! }] : []),
  ];
}

/** Chi lavora mentre la borsa è aperta: il desk vero e la prova automatica. A parità di giorno vince chi ha scritto per ultimo. */
const AMBITI = [
  { id: "vivo", nome: "Desk dal vivo (simulato)", ambiente: (casa: string) => ambienteDi("vivo", "", casa) },
  { id: "automatica", nome: "Prova automatica", ambiente: (casa: string) => ambienteDi("replay", "automatica", casa) },
] as const;

/** L'orario vero della borsa, nel suo fuso: serve solo a dire «aperta» o «chiusa». */
const SEDUTA: Partial<Record<Borsa, { da: number; a: number }>> = {
  MILANO: { da: 9 * 60, a: 17 * 60 + 30 },
  NASDAQ: { da: 9 * 60 + 30, a: 16 * 60 },
  NYSE: { da: 9 * 60 + 30, a: 16 * 60 },
  XETRA: { da: 9 * 60, a: 17 * 60 + 30 },
  TOKYO: { da: 9 * 60, a: 15 * 60 + 30 },
};

export interface StatisticheGiorno {
  giorno: string;
  /** somma dei risultati delle operazioni chiuse quel giorno */
  risultato: number;
  aperture: number;
  chiuse: number;
  vinte: number;
  long: { chiuse: number; risultato: number };
  short: { chiuse: number; risultato: number };
  /** quanto è durata in media un'operazione chiusa quel giorno */
  minutiMedi: number | null;
  /**
   * Il patrimonio all'ultima fotografia del giorno: la cassa più quello che è fermo nelle posizioni aperte, al prezzo
   * di carico (per uno short è il deposito messo da parte). Sera per sera è il saldo vero.
   */
  patrimonio: number | null;
  segnali: number;
  rifiuti: number;
  allarmi: number;
}

const cent = (x: number) => Math.round(x * 100) / 100;
const versoDi = (x: { verso?: Verso }): Verso => (x.verso === "short" ? "short" : "long");

function movimenti(eventi: Evento[]): Movimento[] {
  const fuori: Movimento[] = [];
  for (const e of eventi) {
    if (e.ruolo !== "esecutore" || (e.tipo !== "registrata" && e.tipo !== "riconciliata")) continue;
    const m = e.dati?.movimento as Movimento | undefined;
    if (m && typeof m.ts === "number" && typeof m.prezzo === "number") fuori.push(m);
  }
  return fuori;
}

function posizioniIniziali(eventi: Evento[]): Posizione[] {
  const inizio = eventi.find((e) => e.ruolo === "sistema" && e.tipo === "giornata");
  return Array.isArray(inizio?.dati?.posizioni) ? (inizio!.dati.posizioni as Posizione[]) : [];
}

/** I numeri di una giornata, tutti presi dal registro. */
export function statisticheGiorno(giorno: string, eventi: Evento[]): StatisticheGiorno {
  const s: StatisticheGiorno = {
    giorno,
    risultato: 0,
    aperture: 0,
    chiuse: 0,
    vinte: 0,
    long: { chiuse: 0, risultato: 0 },
    short: { chiuse: 0, risultato: 0 },
    minutiMedi: null,
    patrimonio: null,
    segnali: 0,
    rifiuti: 0,
    allarmi: 0,
  };
  const entrate = new Map<string, number>(posizioniIniziali(eventi).map((p) => [p.titolo, p.apertaAlle]));
  let minuti = 0;
  let conDurata = 0;
  for (const e of eventi) {
    const k = `${e.ruolo}/${e.tipo}`;
    if (k === "tecnico/segnale") s.segnali++;
    else if (k === "controllore/rifiuto") s.rifiuti++;
    else if (k === "sistema/allarme" || k === "tecnico/prezzo_fermo") s.allarmi++;
    if ((k === "sistema/giornata" || k === "esecutore/registrata" || k === "esecutore/riconciliata") && typeof e.dati?.saldo === "number") {
      const fermi = Array.isArray(e.dati.posizioni) ? (e.dati.posizioni as Posizione[]) : [];
      s.patrimonio = cent(e.dati.saldo + fermi.reduce((t, p) => t + (p.prezzoCarico || 0) * (p.quantita || 0), 0));
    }
  }
  for (const m of movimenti(eventi)) {
    if (m.risultato === null || m.risultato === undefined) {
      s.aperture++;
      entrate.set(m.titolo, m.ts);
      continue;
    }
    s.chiuse++;
    s.risultato += m.risultato;
    if (m.risultato > 0) s.vinte++;
    const lato = s[versoDi(m)];
    lato.chiuse++;
    lato.risultato = cent(lato.risultato + m.risultato);
    const da = entrate.get(m.titolo);
    if (typeof da === "number" && m.ts >= da) {
      minuti += (m.ts - da) / MINUTO;
      conDurata++;
    }
    entrate.delete(m.titolo);
  }
  s.risultato = cent(s.risultato);
  s.minutiMedi = conDurata ? Math.round(minuti / conDurata) : null;
  return s;
}

/**
 * Il risultato della giornata minuto per minuto: quello già incassato più quello delle posizioni aperte ai prezzi di
 * quel minuto. Ogni punto è [inizio del minuto, risultato].
 */
export function curvaGiorno(eventi: Evento[], barreDi: (titolo: string) => Barra[]): [number, number][] {
  const mov = movimenti(eventi).sort((a, b) => a.ts - b.ts);
  const iniziali = posizioniIniziali(eventi);
  if (!mov.length && !iniziali.length) return [];
  const titoli = [...new Set([...iniziali.map((p) => p.titolo), ...mov.map((m) => m.titolo)])];
  const barre = new Map(titoli.map((t) => [t, barreDi(t)]));
  let da = Infinity;
  let a = -Infinity;
  for (const b of barre.values()) {
    if (b.length) {
      da = Math.min(da, b[0]!.t);
      a = Math.max(a, b.at(-1)!.t);
    }
  }
  for (const m of mov) {
    da = Math.min(da, Math.floor(m.ts / MINUTO) * MINUTO);
    a = Math.max(a, Math.floor(m.ts / MINUTO) * MINUTO);
  }
  if (!Number.isFinite(da) || !Number.isFinite(a) || a - da > 24 * 60 * MINUTO) return [];

  const aperte = new Map<string, { quantita: number; carico: number; verso: Verso }>(
    iniziali.map((p) => [p.titolo, { quantita: p.quantita, carico: p.prezzoCarico, verso: versoDi(p) }]),
  );
  const ultimo = new Map<string, number>();
  const indici = new Map<string, number>(titoli.map((t) => [t, 0]));
  let incassato = 0;
  let j = 0;
  const punti: [number, number][] = [];
  for (let t = da; t <= a; t += MINUTO) {
    // Il desk registra un'operazione appena dopo la chiusura del minuto che l'ha fatta scattare.
    while (j < mov.length && mov[j]!.ts < t + MINUTO) {
      const m = mov[j++]!;
      if (m.risultato === null || m.risultato === undefined) aperte.set(m.titolo, { quantita: m.quantita, carico: m.prezzo, verso: versoDi(m) });
      else {
        incassato += m.risultato;
        aperte.delete(m.titolo);
      }
    }
    for (const titolo of titoli) {
      const b = barre.get(titolo)!;
      let i = indici.get(titolo)!;
      while (i < b.length && b[i]!.t <= t) ultimo.set(titolo, b[i++]!.c);
      indici.set(titolo, i);
    }
    let inCorso = 0;
    for (const [titolo, p] of aperte) {
      const prezzo = ultimo.get(titolo) ?? p.carico;
      inCorso += p.quantita * (prezzo - p.carico) * (p.verso === "short" ? -1 : 1);
    }
    punti.push([t, cent(incassato + inCorso)]);
  }
  return punti;
}

/** Le righe che contano dell'ultimo studio salvato (bun ricerca/studio.ts): il periodo e il verdetto. */
export function riassuntoStudio(testo: string): string[] {
  const righe = testo.split("\n");
  const fuori: string[] = [];
  const intestazione = righe.find((r) => /^STUDIO DELLE REGOLE/.test(r.trim()) || /^FOTOGRAFIA/.test(r.trim()));
  if (intestazione) fuori.push(intestazione.trim());
  const periodo = righe.find((r) => /^\d+ giornat/.test(r.trim()));
  if (periodo) fuori.push(periodo.trim());
  const i = righe.findIndex((r) => r.trim().startsWith("1) LE REGOLE DI ADESSO"));
  if (i >= 0 && righe[i + 1]?.trim()) fuori.push(`Regole di adesso: ${righe[i + 1]!.trim()}`);
  const v = righe.findIndex((r) => r.trim().startsWith("VERDETTO"));
  if (v >= 0) {
    fuori.push(righe[v]!.trim());
    if (righe[v + 1]?.trim()) fuori.push(righe[v + 1]!.trim());
  }
  return fuori;
}

/**
 * La soglia d'ingresso di una regola, quando è del tipo «incrocia sopra/sotto la chiusura di ieri per un numero»,
 * da sola o con la finestra «minuti_da_apertura >= N e minuti_da_apertura <= M»: serve solo a mostrare quanto manca
 * al segnale e da che ora a che ora può arrivare. Ogni altra forma non ha soglia e la pagina non inventa niente.
 */
export interface Soglia {
  lato: "sopra" | "sotto";
  /** per quanto si moltiplica la chiusura di ieri, per esempio 1.015 */
  fattore: number;
  /** la regola entra solo da tanti minuti dopo l'apertura... */
  daMinuto: number | null;
  /** ...fino a tanti minuti dopo */
  aMinuto: number | null;
}

const SOGLIA = /^incrocia_(sopra|sotto)\(\s*chiusura\s*,\s*chiusura_ieri\s*\*\s*(\d+(?:\.\d+)?)\s*\)$/;
const FINESTRA = /^minuti_da_apertura\s*(>=|>|<=|<)\s*(\d+)$/;

export function sogliaDi(ingresso: string | undefined): Soglia | null {
  let incrocio: { lato: Soglia["lato"]; fattore: number } | null = null;
  let daMinuto: number | null = null;
  let aMinuto: number | null = null;
  // solo condizioni messe in fila con «e»: con un «o» o con qualunque altra condizione, niente soglia
  for (const parte of (ingresso ?? "").trim().split(/\s+e\s+/)) {
    const m = SOGLIA.exec(parte.trim());
    if (m) {
      const fattore = Number(m[2]);
      if (incrocio || !Number.isFinite(fattore) || fattore <= 0) return null;
      incrocio = { lato: m[1] as Soglia["lato"], fattore };
      continue;
    }
    const f = FINESTRA.exec(parte.trim());
    if (!f) return null;
    const n = Number(f[2]);
    if (f[1] === ">=") daMinuto = n;
    else if (f[1] === ">") daMinuto = n + 1;
    else if (f[1] === "<=") aMinuto = n;
    else aMinuto = n - 1;
  }
  return incrocio ? { ...incrocio, daMinuto, aMinuto } : null;
}

export interface Quotazione {
  titolo: string;
  /** l'inizio dell'ultimo minuto letto */
  t: number;
  prezzo: number;
  apertura: number;
  massimo: number;
  minimo: number;
  volume: number;
  /** l'ultimo prezzo della seduta prima, come la «chiusura_ieri» delle regole; null se non è salvato */
  ieri: number | null;
  /** la giornata in poche decine di punti, per la lineetta */
  linea: number[];
}

export interface QuotazioniPiattaforma {
  desk: string;
  ambito: string;
  giorno: string;
  /** la seduta prima di «giorno» */
  ieri: string | null;
  fuso: string;
  quotazioni: Quotazione[];
  /** i titoli seguiti che oggi non hanno ancora un prezzo */
  senzaPrezzo: string[];
}

export interface PanoramicaDesk {
  id: string;
  nome: string;
  valuta: string;
  borsa: string | null;
  fuso: string | null;
  /** la finestra in cui opera il desk, nel fuso della borsa */
  orari: { apertura: string; chiusura: string } | null;
  seduta: { da: string; a: string } | null;
  mercato: { aperto: boolean; perche: string };
  capitale: number | null;
  posizioniMassime: number | null;
  titoli: number;
  regole: { nome: string; verso: string; testo: Record<string, string>; soglia: Soglia | null }[];
  erroreRegole: string | null;
  /** oggi nel fuso della borsa */
  oggi: string | null;
  /** l'ultima volta che il desk ha scritto qualcosa (registro, barre, stato) per la giornata in diretta */
  scritto: number | null;
  ambiti: { id: string; nome: string; giorni: string[] }[];
  /** l'ambito e il giorno più recenti: quelli che la pagina segue dal vivo */
  diretta: { ambito: string; giorno: string } | null;
  giornate: StatisticheGiorno[];
  studio: { quando: number; righe: string[] } | null;
  stato: { fermo: boolean; inPausa: boolean; bloccati: string[] } | null;
  chiusura: TastoChiusura;
}

/** Per il tasto «Chiudi posizioni aperte»: se c'è un desk acceso che può prendere la richiesta, e se ce n'è già una in attesa. */
export interface TastoChiusura {
  /** un desk o una prova automatica tiene il lucchetto di questo desk */
  acceso: boolean;
  /** l'ora della richiesta che il desk non ha ancora preso */
  chiesta: number | null;
}

/** Le giornate salvate prima di un giorno, per scorrere il grafico all'indietro. */
export interface StoricoPiattaforma {
  desk: string;
  ambito: string;
  titolo: string;
  /** le giornate sono tutte prima di questo giorno */
  prima: string;
  /** dalla più vecchia alla più recente; le barre come in GiornataPiattaforma */
  giorni: { giorno: string; barre: number[][] }[];
  /** true se più indietro non c'è altro di salvato */
  finito: boolean;
}

/** Una delle cinque borse più grandi del mondo, solo da guardare nella scena: quando è aperta. */
export interface BorsaDelMondo {
  id: string;
  nome: string;
  citta: string;
  fuso: string;
  /** false se qui non sono segnate le sue feste: allora conta solo il fine settimana */
  feste: boolean;
  /** perché oggi, nel suo fuso, è chiusa; null se oggi apre */
  chiusaOggi: string | null;
  /** la seduta in corso, se c'è, e le prossime; la pausa di metà giornata divide la seduta in due pezzi */
  sedute: { da: number; a: number; giorno: string }[];
  /** la fine dell'ultima seduta prima di adesso: serve a riconoscere la pausa di metà giornata */
  ultima: { a: number; giorno: string } | null;
  /** la sigla dell'indice che la racconta, se c'è: il suo valore sta negli indici */
  indice: string | null;
}

/** Le cinque borse più grandi del mondo per valore delle aziende quotate, con la seduta in corso e le prossime. */
export function borseDelMondo(ora: number): BorsaDelMondo[] {
  return LE_CINQUE.map((id) => {
    const b = mercato(id)!;
    return { id: b.id, nome: b.nome, citta: b.citta, fuso: b.fuso, feste: b.calendario !== null, indice: INDICE_DELLA_BORSA[b.id] ?? null, ...seduteDi(b, ora) };
  });
}

/** Un indice come sta nel file: valore, chiusura di ieri e la linea della sua giornata. */
export type IndiceLetto = Omit<ValoreIndice, "chiesto">;
/** Come lo mostra la pagina: in più il fuso della sua borsa e se adesso è aperta. */
export type IndicePiattaforma = IndiceLetto & {
  fuso: string;
  aperta: boolean;
  /** la giornata del valore, dall'apertura alla chiusura della sua borsa: la linea si disegna lì dentro */
  giornata: { da: number; a: number } | null;
  /** il valore è il prezzo di un fondo che copia l'indice: si mostra solo la variazione */
  fondo?: boolean;
};

export interface IndiciPiattaforma {
  /** «vivo»: il programma degli indici gira; «fermo»: non scrive da più di tre minuti; «spento»: non ha mai scritto */
  stato: "vivo" | "fermo" | "spento";
  aggiornato: number | null;
  fonte: string;
  errore: string | null;
  mancano: string[];
  indici: IndicePiattaforma[];
}

const INDICI_FERMI_MS = 3 * MINUTO;
const ZONE = new Set(["America", "Europa", "Asia"]);
const CODICE_INDICE = /^[A-Z0-9][A-Z0-9.\-]{0,24}$/;

/** Il file degli indici, preso solo per quello che deve essere: numeri veri, testi corti, niente di più. */
export function validaIndici(x: unknown): Omit<IndiciPiattaforma, "stato" | "indici"> & { indici: IndiceLetto[] } {
  const o = (x ?? {}) as Record<string, unknown>;
  const testo = (v: unknown, max: number) => (typeof v === "string" && v.length <= max ? v : null);
  const numero = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const positivo = (v: unknown) => {
    const n = numero(v);
    return n !== null && n > 0 ? n : null;
  };
  const indici: IndiceLetto[] = [];
  for (const v of (Array.isArray(o.indici) ? o.indici : []).slice(0, 30) as Record<string, unknown>[]) {
    const codice = testo(v?.codice, 25), nome = testo(v?.nome, 40), zona = testo(v?.zona, 10), paese = testo(v?.paese, 40), borsa = testo(v?.mercato, 20);
    if (!codice || !CODICE_INDICE.test(codice) || !nome || !zona || !ZONE.has(zona) || paese === null || borsa === null) continue;
    const punti = (Array.isArray(v.punti) ? v.punti : [])
      .filter((p): p is [number, number] => Array.isArray(p) && p.length === 2 && numero(p[0]) !== null && positivo(p[1]) !== null)
      .slice(-2000);
    indici.push({
      codice, nome, zona: zona as IndiceLetto["zona"], paese, mercato: borsa,
      valore: positivo(v.valore), ieri: positivo(v.ieri), apertura: positivo(v.apertura), massimo: positivo(v.massimo), minimo: positivo(v.minimo),
      t: numero(v.t), punti,
    });
  }
  const mancano = (Array.isArray(o.mancano) ? o.mancano : []).map((m) => testo(m, 40)).filter((m): m is string => m !== null).slice(0, 20);
  return { aggiornato: numero(o.aggiornato), fonte: testo(o.fonte, 40) ?? "", errore: testo(o.errore, 400), mancano, indici };
}

export interface GiornataPiattaforma {
  desk: string;
  ambito: string;
  giorno: string;
  totale: number;
  eventi: Evento[];
  fuso: string;
  apertura: string | null;
  chiusura: string | null;
  titoli: string[];
  /** le barre al minuto del solo titolo chiesto: [inizio, apertura, massimo, minimo, chiusura, volume] */
  barre: Record<string, number[][]>;
  /** per ogni titolo con prezzi: [inizio dell'ultimo minuto, ultimo prezzo, primo prezzo del giorno] */
  ultimi: Record<string, [number, number, number]>;
  curva: [number, number][];
  stato: { fermo: boolean; inPausa: boolean; bloccati: string[] } | null;
}

/** Una posizione aperta come la legge chi guarda dal telefono: dentro a quanto, adesso a quanto, quanto fa. */
export interface PosizioneEssenziale {
  titolo: string;
  verso: Verso;
  quantita: number;
  carico: number;
  /** l'ultimo prezzo di oggi; null se oggi non ne è arrivato nessuno */
  prezzo: number | null;
  t: number | null;
  risultato: number;
  /** quanto si è mosso il prezzo a favore (+) o contro (−) rispetto al carico */
  percento: number;
  stop: number | null;
  obiettivo: number | null;
  dalle: number;
}

/** Un'operazione chiusa: entrata e uscita, e quanto ha fatto. */
export interface OperazioneEssenziale {
  titolo: string;
  verso: Verso;
  quantita: number;
  /** null se l'entrata non è nel registro di questo giorno */
  entrata: number | null;
  dalle: number | null;
  uscita: number;
  alle: number;
  risultato: number;
  motivo: string;
}

/** Un'operazione chiusa nello storico: come quella del telefono, più la regola che l'ha aperta. */
export interface OperazioneStorico extends OperazioneEssenziale {
  regola: string;
}

/** Le operazioni chiuse degli ultimi giorni registrati, per lo storico della pagina grande: solo letture dal registro. */
export interface OperazioniPiattaforma {
  desk: string;
  ambito: string;
  fuso: string;
  /** dal giorno più recente; in ogni giorno le operazioni dalla più recente */
  giorni: { giorno: string; operazioni: OperazioneStorico[] }[];
  /** true se prima di questi non ci sono altri giorni registrati */
  finito: boolean;
}

/** Quello che serve per vedere come va un desk, e niente di più: è la pagina del telefono. */
export interface EssenzialeDesk {
  id: string;
  nome: string;
  valuta: string;
  mercato: { aperto: boolean; perche: string };
  /** oggi nel fuso della borsa */
  oggi: string | null;
  /** la giornata mostrata: quella in diretta, o l'ultima registrata */
  giorno: string | null;
  ambito: string | null;
  /**
   * Una riga sola su come sta il desk: «vivo» lavora, «guasto» vuol dire che qualcosa non va, «quiete» è chiuso. Il
   * codice dice che guasto è: «spento» (oggi non ha scritto niente), «fermo» (ha smesso di scrivere), «regole» (il file
   * non si legge), «stop» e «pausa» (li hai chiesti tu).
   */
  avviso: { tipo: "vivo" | "guasto" | "quiete"; testo: string; codice?: "spento" | "fermo" | "regole" | "stop" | "pausa" };
  /** l'ora dell'ultimo prezzo arrivato oggi */
  ultimoPrezzo: number | null;
  capitale: number | null;
  /** cassa più posizioni aperte agli ultimi prezzi */
  patrimonio: number | null;
  /** il risultato della giornata: incassato con le chiuse più quello che fanno adesso le aperte */
  risultato: { totale: number; incassato: number; inCorso: number };
  chiuse: number;
  vinte: number;
  posizioni: PosizioneEssenziale[];
  /** le operazioni chiuse della giornata, dalla più recente */
  operazioni: OperazioneEssenziale[];
  /** il risultato minuto per minuto, ridotto a pochi punti: [ora, risultato] */
  curva: [number, number][];
  chiusura: TastoChiusura;
}

/** La curva di una giornata in al più «quanti» punti: l'ultimo resta sempre. */
export function riduciCurva(curva: [number, number][], quanti = 120): [number, number][] {
  if (curva.length <= quanti) return curva;
  const passo = Math.ceil(curva.length / quanti);
  return curva.filter((_, i) => i % passo === 0 || i === curva.length - 1);
}

/**
 * Dalla giornata letta dal registro, i conti di adesso: posizioni aperte agli ultimi prezzi, operazioni chiuse con
 * entrata e uscita, patrimonio. Gli stessi conti della pagina grande, fatti qui una volta sola.
 */
/**
 * Le operazioni chiuse di una giornata, dalla prima: entrata e uscita, quanto hanno fatto e la regola che le ha aperte.
 * Un'entrata di ieri ancora aperta viene dalla fotografia d'inizio giornata.
 */
export function operazioniChiuse(eventi: Evento[]): OperazioneStorico[] {
  const entrate = new Map<string, { prezzo: number; ts: number; regola: string }>();
  const operazioni: OperazioneStorico[] = [];
  for (const e of eventi) {
    const k = `${e.ruolo}/${e.tipo}`;
    if (k === "sistema/giornata") {
      if (Array.isArray(e.dati?.posizioni)) {
        for (const p of e.dati.posizioni as Posizione[]) entrate.set(p.titolo, { prezzo: p.prezzoCarico, ts: p.apertaAlle, regola: typeof p.regola === "string" ? p.regola : "" });
      }
      continue;
    }
    if (k !== "esecutore/registrata" && k !== "esecutore/riconciliata") continue;
    const m = e.dati?.movimento as Movimento | undefined;
    if (!m || typeof m.ts !== "number" || typeof m.prezzo !== "number") continue;
    if (m.risultato === null || m.risultato === undefined) {
      entrate.set(m.titolo, { prezzo: m.prezzo, ts: m.ts, regola: typeof m.regola === "string" ? m.regola : "" });
      continue;
    }
    const dentro = entrate.get(m.titolo);
    entrate.delete(m.titolo);
    operazioni.push({
      titolo: m.titolo,
      verso: versoDi(m),
      quantita: m.quantita,
      entrata: dentro?.prezzo ?? null,
      dalle: dentro?.ts ?? null,
      uscita: m.prezzo,
      alle: m.ts,
      risultato: cent(m.risultato),
      motivo: m.motivo || "",
      regola: dentro?.regola || (typeof m.regola === "string" ? m.regola : ""),
    });
  }
  return operazioni;
}

export function contiEssenziali(g: Pick<GiornataPiattaforma, "eventi" | "ultimi">): Pick<EssenzialeDesk, "patrimonio" | "risultato" | "chiuse" | "vinte" | "posizioni" | "operazioni" | "ultimoPrezzo"> {
  let saldo: number | null = null;
  let aperte: Posizione[] = [];
  for (const e of g.eventi) {
    const k = `${e.ruolo}/${e.tipo}`;
    if (k !== "sistema/giornata" && k !== "esecutore/registrata" && k !== "esecutore/riconciliata") continue;
    if (typeof e.dati?.saldo === "number") saldo = e.dati.saldo;
    if (Array.isArray(e.dati?.posizioni)) aperte = e.dati.posizioni as Posizione[];
  }
  // il telefono non mostra la regola: le operazioni restano quelle di sempre
  const operazioni: OperazioneEssenziale[] = operazioniChiuse(g.eventi).map(({ regola: _regola, ...o }) => o);
  let valore = 0;
  let inCorso = 0;
  const posizioni = aperte.map((p): PosizioneEssenziale => {
    const u = g.ultimi[p.titolo];
    const prezzo = u ? u[1] : null;
    const px = prezzo ?? p.prezzoCarico;
    const segno = versoDi(p) === "short" ? -1 : 1;
    const risultato = p.quantita * (px - p.prezzoCarico) * segno;
    inCorso += risultato;
    // uno short vale il deposito messo da parte più quello che fa: come nella pagina grande
    valore += segno < 0 ? p.quantita * p.prezzoCarico + risultato : p.quantita * px;
    return {
      titolo: p.titolo,
      verso: versoDi(p),
      quantita: p.quantita,
      carico: p.prezzoCarico,
      prezzo,
      t: u ? u[0] : null,
      risultato: cent(risultato),
      percento: p.prezzoCarico ? Math.round(((px / p.prezzoCarico - 1) * 100 * segno) * 100) / 100 : 0,
      stop: p.stop ?? null,
      obiettivo: p.obiettivo ?? null,
      dalle: p.apertaAlle,
    };
  });
  const incassato = operazioni.reduce((s, o) => s + o.risultato, 0);
  const tempi = Object.values(g.ultimi).map((u) => u[0]);
  return {
    patrimonio: saldo === null ? null : cent(saldo + valore),
    risultato: { totale: cent(incassato + inCorso), incassato: cent(incassato), inCorso: cent(inCorso) },
    chiuse: operazioni.length,
    vinte: operazioni.filter((o) => o.risultato > 0).length,
    posizioni,
    operazioni: operazioni.reverse(),
    ultimoPrezzo: tempi.length ? Math.max(...tempi) : null,
  };
}

/** I conti di un pezzo di periodo, per la striscia in alto della schermata «Azioni». */
export interface ContoPeriodo {
  risultato: number;
  /** il risultato sul capitale del desk, in percentuale; null se il capitale non si sa */
  percento: number | null;
  operazioni: number;
  vinte: number;
  giornate: number;
  dal: string | null;
  /** il risultato tolti i costi, dove l'utente ha detto quanto contarli (Milano e Germania: 0,10% a operazione) */
  netto?: number;
}

/**
 * La schermata «Azioni»: il risultato della strategia senza dettagli, le entrate del giorno coi loro passi e le mosse
 * grandi che il desk non ha preso. Solo letture dal registro e dalle barre già salvate.
 */
export interface AzioniPiattaforma {
  desk: string;
  nome: string;
  valuta: string;
  ambito: string;
  giorno: string;
  fuso: string;
  /** l'apertura e la chiusura di REGOLE.md */
  apertura: string;
  chiusura: string;
  /** la seduta di quel giorno, dal primo all'ultimo minuto della borsa (o degli orari del desk, se vanno oltre) */
  seduta: { da: number; a: number };
  /** Slancio: l'ora della scelta unica («09:31») e quanti titoli sceglie; null con le altre regole */
  scelta: { alle: string; posti: number } | null;
  /** le giornate registrate, dalla più vecchia, per andare avanti e indietro */
  giorni: string[];
  /** false se il giorno scelto è stato fatto con regole diverse da quelle di adesso: i conti sono di quelle regole */
  stesseRegole: boolean;
  /** «traguardo»: quando la giornata è arrivata al traguardo, se nelle regole c'è */
  conti: { giorno: ContoPeriodo & { aperte: number; traguardo?: number }; cinque: ContoPeriodo; regole: ContoPeriodo };
  entrate: EntrataAzione[];
  mancate: MossaMancata[];
  /** la soglia di una mossa grande, in percentuale */
  soglia: number;
  /** delle mosse non prese di oggi, quante sono partite dopo la prima ora */
  dopoPrimaOra: { ora: string; dopo: number; totale: number };
  /** le mosse grandi delle ultime giornate (al massimo 10): quante, partite prima o dopo la prima ora, e quante prese */
  storia: { giornate: number; mosse: number; dopo: number; prima: number; prese: number };
  /** le barre al minuto del titolo chiesto: [inizio, apertura, massimo, minimo, chiusura, volume] */
  titolo: string | null;
  barre: number[][];
}

/** Quanto costa un'operazione, andata e ritorno, dove si mostra anche il netto. */
const COSTI_DESK: Record<string, number> = { milano: COSTO_EUROPA, germania: COSTO_EUROPA };
const TITOLO_VALIDO = /^[A-Z0-9][A-Z0-9.\-]*$/;
const GIORNO_VALIDO = /^\d{4}-\d{2}-\d{2}$/;

export class Piattaforma {
  private cache = new Map<string, { firma: string; valore: unknown }>();
  /** le giornate già chiuse non cambiano più: le loro mosse si contano una volta sola */
  private giornateFatte = new Map<string, { firma: string; valore: GiornoAzioni }>();

  /** I desk di adesso. È sempre lo stesso elenco, aggiornato sul posto: lo tengono in mano anche report e cambi di regole. */
  readonly desk: DeskPiattaforma[];
  private fileIndici: string;

  constructor(
    /** un elenco fisso, oppure come trovarli: allora un desk acceso o spento dopo compare e sparisce senza riavviare niente */
    private quali: DeskPiattaforma[] | (() => DeskPiattaforma[]) = () => deskDiCasa(),
    private adesso: () => number = Date.now,
    /** il fuso di chi guarda: gli orari di una borsa lontana si scrivono anche nella sua ora */
    private fusoMio: string = Intl.DateTimeFormat().resolvedOptions().timeZone,
    /** il file che scrive «bun run indici»: la piattaforma lo legge e basta */
    fileIndici?: string,
  ) {
    this.desk = typeof quali === "function" ? quali() : quali;
    this.fileIndici = fileIndici ?? join(this.desk[0]?.casa ?? join(homedir(), ".desk-trading"), "indici.json");
  }

  private aggiornaDesk(): void {
    if (typeof this.quali !== "function") return;
    const adesso = this.quali();
    if (adesso.map((d) => d.id).join() !== this.desk.map((d) => d.id).join()) this.desk.splice(0, this.desk.length, ...adesso);
  }

  /** Rilegge un file solo se è cambiato: le prove riscrivono le barre ogni minuto, la pagina chiede ogni pochi secondi. */
  private letto<T>(file: string, leggi: (testo: string) => T): T | null {
    let firma: string;
    try {
      const s = statSync(file);
      firma = `${s.mtimeMs}:${s.size}`;
    } catch {
      this.cache.delete(file);
      return null;
    }
    const visto = this.cache.get(file);
    if (visto && visto.firma === firma) return visto.valore as T;
    try {
      const valore = leggi(readFileSync(file, "utf8"));
      this.cache.set(file, { firma, valore });
      return valore;
    } catch {
      // scritto a metà proprio adesso: al prossimo giro sarà intero
      return (visto?.valore as T | undefined) ?? null;
    }
  }

  private trova(id: string): DeskPiattaforma | null {
    return this.desk.find((d) => d.id === id) ?? null;
  }

  private ambiente(d: DeskPiattaforma, ambito: string): Ambiente | null {
    return AMBITI.find((a) => a.id === ambito)?.ambiente(d.casa) ?? null;
  }

  private eventi(ambiente: Ambiente, giorno: string): Evento[] {
    const file = join(dirEventi(ambiente), `${giorno}.jsonl`);
    if (!existsSync(file)) return [];
    return this.letto(file, () => leggiEventi(dirEventi(ambiente), giorno)) ?? [];
  }

  /** Le barre di oggi stanno accanto allo stato; quelle delle giornate chiuse nella cartella delle barre, una per settimana. */
  private barre(d: DeskPiattaforma, ambiente: Ambiente, titolo: string, giorno: string, fuso: string): Barra[] {
    if (!TITOLO_VALIDO.test(titolo)) return [];
    const oggi = this.letto(join(dirBarreOggi(ambiente), `${titolo}.json`), (testo) => {
      const file = JSON.parse(testo) as { giorno?: string };
      return { giorno: file.giorno, barre: validaBarre(file, titolo) };
    });
    if (oggi && oggi.giorno === giorno && oggi.barre.length) return oggi.barre;
    const settimana = this.letto(join(d.barre, lunediDi(giorno), `${titolo}.json`), (testo) => validaBarre(JSON.parse(testo), titolo));
    return settimana ? settimana.filter((b) => giornoLocale(b.t, fuso) === giorno) : [];
  }

  /** L'ultima volta che qualcuno ha scritto per quel giorno: il registro, le barre di oggi o lo stato. */
  private scrittoAlle(ambiente: Ambiente, giorno: string): number | null {
    let ultimo: number | null = null;
    for (const f of [join(dirEventi(ambiente), `${giorno}.jsonl`), dirBarreOggi(ambiente), fileStato(ambiente)]) {
      try {
        const m = statSync(f).mtimeMs;
        // le barre e lo stato contano solo se il registro di quel giorno c'è: altrimenti sono di un altro giorno
        if (ultimo !== null || f.endsWith(".jsonl")) ultimo = Math.max(ultimo ?? 0, m);
      } catch {
        // non c'è
      }
    }
    return ultimo;
  }

  private stato(ambiente: Ambiente): GiornataPiattaforma["stato"] {
    const s = this.letto(fileStato(ambiente), (testo) => JSON.parse(testo) as { fermo?: boolean; inPausa?: boolean; bloccati?: Record<string, string> });
    return s ? { fermo: Boolean(s.fermo), inPausa: Boolean(s.inPausa), bloccati: Object.keys(s.bloccati ?? {}) } : null;
  }

  private regoleDi(d: DeskPiattaforma) {
    try {
      return { regole: leggiRegole(readFileSync(d.regole, "utf8")), errore: null };
    } catch (e) {
      return { regole: null, errore: existsSync(d.regole) ? String((e as Error).message).split("\n")[0]! : "il file delle regole non c'è" };
    }
  }

  panoramica(): { ora: number; mondo: BorsaDelMondo[]; desk: PanoramicaDesk[] } {
    this.aggiornaDesk();
    const ora = this.adesso();
    return {
      ora,
      mondo: borseDelMondo(ora),
      desk: this.desk.map((d) => {
        const { regole, errore } = this.regoleDi(d);
        const ambiti = AMBITI.map((a) => ({ id: a.id, nome: a.nome, giorni: giorniRegistrati(dirEventi(a.ambiente(d.casa))) }));
        // Il giorno più recente; se il desk vero e la prova hanno tutti e due un file di oggi, quello scritto per ultimo:
        // basta una riga d'avviso del desk spento per creare il file, e non deve rubare la scena alla prova che lavora.
        let diretta: PanoramicaDesk["diretta"] = null;
        let scritto: number | null = null;
        for (const a of ambiti) {
          const ultimo = a.giorni.at(-1);
          if (!ultimo) continue;
          const quando = this.scrittoAlle(this.ambiente(d, a.id)!, ultimo);
          if (!diretta || ultimo > diretta.giorno || (ultimo === diretta.giorno && (quando ?? 0) > (scritto ?? 0))) {
            diretta = { ambito: a.id, giorno: ultimo };
            scritto = quando;
          }
        }
        const ambienteDiretta = diretta ? this.ambiente(d, diretta.ambito) : null;
        const giorni = diretta ? ambiti.find((a) => a.id === diretta!.ambito)!.giorni : [];
        const giornate = ambienteDiretta ? giorni.map((g) => statisticheGiorno(g, this.eventi(ambienteDiretta, g))) : [];
        const studio = this.letto(join(d.casa, "studio.txt"), riassuntoStudio);
        let quandoStudio = 0;
        try {
          quandoStudio = statSync(join(d.casa, "studio.txt")).mtimeMs;
        } catch {
          // nessuno studio salvato
        }
        const borsa = regole?.orari.borsa ?? null;
        const fuso = regole?.orari.fuso ?? null;
        const seduta = borsa ? (SEDUTA[borsa] ?? null) : null;
        let mercato = { aperto: false, perche: "orari sconosciuti" };
        if (borsa && fuso && seduta) {
          const giorno = giornoLocale(ora, fuso);
          const minuti = minutiLocali(ora, fuso);
          const chiusa = borsaChiusa(giorno, borsa);
          // 09:30 al Nasdaq sono le 15:30 in Italia: se l'ora di chi guarda è un'altra, si scrivono tutte e due
          const alle = (m: number) => {
            const mia = hhmm(minutiLocali(+istante(giorno, m, fuso), this.fusoMio));
            return mia === hhmm(m) ? hhmm(m) : `${hhmm(m)} (${mia} da te)`;
          };
          if (chiusa) mercato = { aperto: false, perche: chiusa };
          else if (minuti < seduta.da) mercato = { aperto: false, perche: `apre alle ${alle(seduta.da)}` };
          else if (minuti >= seduta.a) mercato = { aperto: false, perche: `ha chiuso alle ${alle(seduta.a)}` };
          else mercato = { aperto: true, perche: `chiude alle ${alle(seduta.a)}` };
        }
        return {
          id: d.id,
          nome: d.nome,
          valuta: d.valuta,
          borsa,
          fuso,
          orari: regole ? { apertura: hhmm(regole.orari.apertura), chiusura: hhmm(regole.orari.chiusura) } : null,
          seduta: seduta ? { da: hhmm(seduta.da), a: hhmm(seduta.a) } : null,
          mercato,
          capitale: regole?.limiti.capitale ?? null,
          posizioniMassime: regole?.limiti.posizioniAperte ?? null,
          titoli: regole?.titoli.length ?? 0,
          regole: (regole?.regole ?? []).map((r) => ({ nome: r.nome, verso: r.verso, testo: r.testo, soglia: sogliaDi(r.testo.ingresso) })),
          erroreRegole: errore,
          oggi: fuso ? giornoLocale(ora, fuso) : null,
          scritto,
          ambiti,
          diretta,
          giornate,
          studio: studio && studio.length ? { quando: quandoStudio, righe: studio } : null,
          stato: ambienteDiretta ? this.stato(ambienteDiretta) : null,
          // La pagina chiede ogni pochi secondi: qui basta sapere che il processo c'è. Il controllo intero si fa al tocco.
          chiusura: { acceso: lucchettoVivo(fileLucchetto(d.casa)), chiesta: richiestaInAttesa(fileChiusuraChiesta(d.casa), ora) },
        };
      }),
    };
  }

  /**
   * L'ultimo prezzo di ogni titolo seguito, dalle stesse barre che legge il desk: nessuna chiamata alla fonte, nessuna
   * chiave. Accanto, l'ultimo prezzo della seduta prima, che è la «chiusura_ieri» delle regole.
   */
  /**
   * Solo quello che serve per vedere come va, desk per desk: com'è il mercato, se il desk lavora, il risultato di oggi,
   * le posizioni aperte e le operazioni chiuse. È la pagina del telefono: niente scena, niente candele.
   */
  essenziale(): { ora: number; desk: EssenzialeDesk[] } {
    this.aggiornaDesk();
    const { ora, desk } = this.panoramica();
    return { ora, desk: desk.map((info) => this.essenzialeDi(info, ora)) };
  }

  private essenzialeDi(info: PanoramicaDesk, ora: number): EssenzialeDesk {
    const d = info.diretta;
    const g = d ? this.giornata(info.id, d.ambito, d.giorno, 0, "", true) : null;
    const conti = g
      ? contiEssenziali(g)
      : { patrimonio: null, risultato: { totale: 0, incassato: 0, inCorso: 0 }, chiuse: 0, vinte: 0, posizioni: [], operazioni: [], ultimoPrezzo: null };
    const aperto = info.mercato.aperto;
    const silenzio = info.scritto ? Math.floor((ora - info.scritto) / MINUTO) : null;
    const ultimo = conti.ultimoPrezzo !== null ? ` · prezzi delle ${hhmm(minutiLocali(conti.ultimoPrezzo, this.fusoMio))}` : "";
    let avviso: EssenzialeDesk["avviso"];
    if (info.erroreRegole) avviso = { tipo: "guasto", testo: `Le regole non si leggono: ${info.erroreRegole}`, codice: "regole" };
    else if (!d) avviso = aperto ? { tipo: "guasto", testo: "Borsa aperta ma nessuna giornata registrata: la prova è accesa?", codice: "spento" } : { tipo: "quiete", testo: `Borsa chiusa: ${info.mercato.perche}` };
    else if (aperto && d.giorno !== info.oggi) avviso = { tipo: "guasto", testo: "Borsa aperta ma oggi non ha scritto niente: la prova è accesa?", codice: "spento" };
    else if (aperto && silenzio !== null && silenzio >= 5) avviso = { tipo: "guasto", testo: `Fermo da ${silenzio} minuti: la prova si è chiusa?`, codice: "fermo" };
    else if (aperto && g?.stato?.fermo) avviso = { tipo: "guasto", testo: "/stop attivo: niente operazioni nuove", codice: "stop" };
    else if (aperto && g?.stato?.inPausa) avviso = { tipo: "guasto", testo: "In pausa", codice: "pausa" };
    else if (aperto) avviso = { tipo: "vivo", testo: `Al lavoro${ultimo}` };
    else avviso = { tipo: "quiete", testo: `Borsa chiusa: ${info.mercato.perche}` };
    return {
      id: info.id,
      nome: info.nome,
      valuta: info.valuta,
      mercato: info.mercato,
      oggi: info.oggi,
      giorno: d?.giorno ?? null,
      ambito: d?.ambito ?? null,
      avviso,
      capitale: info.capitale,
      ...conti,
      curva: g ? riduciCurva(g.curva) : [],
      chiusura: info.chiusura,
    };
  }

  /**
   * Il tasto «Chiudi posizioni aperte»: lascia la richiesta al desk acceso, che al suo prossimo minuto propone di chiudere
   * ogni posizione, long e short. La piattaforma non chiude niente da sé e non tocca il portafoglio.
   */
  chiediChiusura(id: string, chi: Partial<Chi> = {}): { status: number; testo: string } {
    const d = this.desk.find((x) => x.id === id);
    if (!d) return { status: 400, testo: "desk sconosciuto" };
    if (chi.titolo !== undefined && chi.titolo !== null && !titoloValido(chi.titolo)) return { status: 400, testo: "titolo non valido" };
    if (chiTieneIlLucchetto(fileLucchetto(d.casa)) === null) {
      return { status: 409, testo: `Il desk ${d.nome} è spento: nessuno può prendere la richiesta, quindi non si chiude niente. Accendi il desk o la prova automatica e riprova.` };
    }
    const info = this.panoramica().desk.find((x) => x.id === id)!;
    if (!info.mercato.aperto) return { status: 409, testo: `La borsa di ${d.nome} adesso è chiusa (${info.mercato.perche}): non si può chiudere niente.` };
    // una posizione sola va nel suo file: un desk col programma di prima non lo guarda, e non la scambia per «tutte»
    const file = chi.titolo ? fileChiusuraUna(d.casa) : fileChiusuraChiesta(d.casa);
    if (richiestaInAttesa(file, this.adesso()) !== null) return { status: 409, testo: `C'è già una richiesta per ${d.nome} che il desk non ha ancora preso: arriva al suo prossimo minuto.` };
    scriviRichiestaChiusura(file, this.adesso(), chi);
    return {
      status: 202,
      testo: chi.titolo
        ? `Richiesta mandata al desk ${d.nome}: entro un minuto propone di chiudere ${chi.titolo}.`
        : `Richiesta mandata al desk ${d.nome}: entro un minuto propone di chiudere tutte le posizioni aperte.`,
    };
  }

  /** La richiesta di chiusura è ancora nel file: il desk non l'ha presa. */
  chiusuraInAttesa(id: string, una: boolean): boolean {
    const d = this.desk.find((x) => x.id === id);
    return d ? existsSync(una ? fileChiusuraUna(d.casa) : fileChiusuraChiesta(d.casa)) : false;
  }

  /**
   * Gli indici del mondo, dal file che scrive «bun run indici» (lo accende il menu insieme alla piattaforma): la
   * piattaforma non chiama nessuna fonte e non ha chiavi. Se il file non si aggiorna da tre minuti, il programma è spento.
   */
  indici(): IndiciPiattaforma {
    const letto = this.letto(this.fileIndici, (testo) => validaIndici(JSON.parse(testo)));
    if (!letto) return { stato: "spento", aggiornato: null, fonte: "", errore: null, mancano: [], indici: [] };
    const ora = this.adesso();
    const fermo = letto.aggiornato === null || ora - letto.aggiornato > INDICI_FERMI_MS;
    const indici = letto.indici.map((letta) => {
      const v = daFondo(letta.codice) ? { ...letta, fondo: true } : letta;
      const m = mercato(v.mercato);
      if (!m) return { ...v, fuso: "UTC", aperta: false, giornata: null };
      const giorno = v.t !== null ? giornoLocale(v.t, m.fuso) : null;
      const giornata = giorno ? { da: +istante(giorno, m.orari[0]![0], m.fuso), a: +istante(giorno, m.orari.at(-1)![1], m.fuso) } : null;
      return { ...v, fuso: m.fuso, aperta: seduteDi(m, ora).sedute.some((s) => s.da <= ora && ora < s.a), giornata };
    });
    return { stato: fermo ? "fermo" : "vivo", ...letto, indici };
  }

  quotazioni(desk: string, ambito: string, giorno: string): QuotazioniPiattaforma | null {
    const d = this.trova(desk);
    const ambiente = d ? this.ambiente(d, ambito) : null;
    if (!d || !ambiente || !GIORNO_VALIDO.test(giorno)) return null;
    const { regole } = this.regoleDi(d);
    const eventi = this.eventi(ambiente, giorno);
    const inizio = eventi.find((e) => e.ruolo === "sistema" && e.tipo === "giornata")?.dati ?? {};
    const fuso = typeof inizio.fuso === "string" ? inizio.fuso : (regole?.orari.fuso ?? "UTC");
    let titoli: string[] = regole?.titoli ? [...regole.titoli] : Array.isArray(inizio.titoli) ? (inizio.titoli as unknown[]).map(String) : [];
    if (!titoli.length) {
      try {
        titoli = readdirSync(dirBarreOggi(ambiente)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
      } catch {
        // nessuna barra di oggi
      }
    }
    titoli = [...new Set(titoli)].filter((t) => TITOLO_VALIDO.test(t));
    let ieri: string | null = null;
    try {
      ieri = regole ? sedutaPrima(giorno, regole.orari.borsa) : null;
    } catch {
      ieri = null;
    }
    const quotazioni: Quotazione[] = [];
    const senzaPrezzo: string[] = [];
    for (const titolo of titoli) {
      const b = this.barre(d, ambiente, titolo, giorno, fuso);
      if (!b.length) {
        senzaPrezzo.push(titolo);
        continue;
      }
      const prima = ieri ? this.barre(d, ambiente, titolo, ieri, fuso) : [];
      const passo = Math.max(1, Math.ceil(b.length / 60));
      const linea: number[] = [];
      for (let i = 0; i < b.length; i += passo) linea.push(b[i]!.c);
      if ((b.length - 1) % passo) linea.push(b.at(-1)!.c);
      let massimo = -Infinity, minimo = Infinity, volume = 0;
      for (const x of b) {
        massimo = Math.max(massimo, x.h);
        minimo = Math.min(minimo, x.l);
        volume += x.v;
      }
      quotazioni.push({ titolo, t: b.at(-1)!.t, prezzo: b.at(-1)!.c, apertura: b[0]!.o, massimo, minimo, volume, ieri: prima.length ? prima.at(-1)!.c : null, linea });
    }
    return { desk, ambito, giorno, ieri, fuso, quotazioni, senzaPrezzo };
  }

  /**
   * Le giornate salvate subito prima di «prima», per scorrere il grafico nel passato: solo le barre già su questo computer,
   * nessuna chiamata alla fonte. Si salta un giorno senza barre; dopo dieci sedute vuote di fila lo storico è finito.
   */
  storico(desk: string, ambito: string, titolo: string, prima: string, quante = 3): StoricoPiattaforma | null {
    const d = this.trova(desk);
    const ambiente = d ? this.ambiente(d, ambito) : null;
    if (!d || !ambiente || !GIORNO_VALIDO.test(prima) || !TITOLO_VALIDO.test(titolo) || !Number.isInteger(quante) || quante < 1 || quante > 10) return null;
    const { regole } = this.regoleDi(d);
    const fuso = regole?.orari.fuso ?? "UTC";
    const indietro = (g: string) => {
      try {
        return regole ? sedutaPrima(g, regole.orari.borsa) : aggiungiGiorni(g, -1);
      } catch {
        return aggiungiGiorni(g, -1);
      }
    };
    const giorni: StoricoPiattaforma["giorni"] = [];
    let g = prima;
    let vuote = 0;
    while (giorni.length < quante && vuote < 10) {
      g = indietro(g);
      const b = this.barre(d, ambiente, titolo, g, fuso);
      if (b.length) {
        giorni.unshift({ giorno: g, barre: b.map((x) => [x.t, x.o, x.h, x.l, x.c, x.v]) });
        vuote = 0;
      } else vuote++;
    }
    return { desk, ambito, titolo, prima, giorni, finito: giorni.length < quante };
  }

  /**
   * Le operazioni chiuse degli ultimi «quanti» giorni registrati, per lo storico: dal registro e basta, nessun prezzo
   * nuovo e nessuna chiamata alla fonte.
   */
  operazioni(desk: string, ambito: string, quanti = 5): OperazioniPiattaforma | null {
    const d = this.trova(desk);
    const ambiente = d ? this.ambiente(d, ambito) : null;
    if (!d || !ambiente || !Number.isInteger(quanti) || quanti < 1 || quanti > 250) return null;
    const tutti = giorniRegistrati(dirEventi(ambiente));
    const scelti = tutti.slice(-quanti).reverse();
    const fuso = this.regoleDi(d).regole?.orari.fuso ?? "UTC";
    return {
      desk,
      ambito,
      fuso,
      giorni: scelti.map((giorno) => ({ giorno, operazioni: operazioniChiuse(this.eventi(ambiente, giorno)).reverse() })),
      finito: tutti.length <= quanti,
    };
  }

  /** Gli orari di una giornata per la schermata «Azioni»: la seduta vera e l'apertura e la chiusura di REGOLE.md. */
  private orariAzioni(d: DeskPiattaforma, ambiente: Ambiente, giorno: string): { orari: OrariAzioni; titoli: string[]; eventi: Evento[]; apertura: number; chiusura: number; fine: number } {
    const { regole } = this.regoleDi(d);
    const eventi = this.eventi(ambiente, giorno);
    const inizio = eventi.find((e) => e.ruolo === "sistema" && e.tipo === "giornata")?.dati ?? {};
    const fuso = typeof inizio.fuso === "string" ? inizio.fuso : (regole?.orari.fuso ?? "UTC");
    const apertura = regole?.orari.apertura ?? (typeof inizio.apertura === "string" ? minutiDi(inizio.apertura) : null) ?? 9 * 60;
    const chiusura = regole?.orari.chiusura ?? (typeof inizio.chiusura === "string" ? minutiDi(inizio.chiusura) : null) ?? 17 * 60;
    const seduta = regole ? SEDUTA[regole.orari.borsa] : undefined;
    const daSeduta = Math.min(seduta?.da ?? apertura, apertura);
    const citati = eventi.map((e) => e.titolo).filter((t): t is string => typeof t === "string");
    const elenco = Array.isArray(inizio.titoli) ? (inizio.titoli as unknown[]).map(String) : (regole?.titoli ?? []);
    const titoli = [...new Set([...elenco, ...citati])].filter((t) => TITOLO_VALIDO.test(t));
    const orari: OrariAzioni = { fuso, apertura, tInizio: +istante(giorno, daSeduta, fuso), tApertura: +istante(giorno, apertura, fuso), tChiusura: +istante(giorno, chiusura, fuso) };
    return { orari, titoli, eventi, apertura, chiusura, fine: +istante(giorno, Math.max(seduta?.a ?? chiusura, chiusura), fuso) };
  }

  /** Una giornata intera della schermata «Azioni»: entrate, mosse grandi e il loro perché. */
  private giornoAzioni(d: DeskPiattaforma, ambiente: Ambiente, giorno: string, slancio: { posti: number } | null) {
    const base = this.orariAzioni(d, ambiente, giorno);
    const memo = new Map<string, Barra[]>();
    const barreDi = (t: string) => {
      let b = memo.get(t);
      if (!b) memo.set(t, (b = barreDellaSeduta(this.barre(d, ambiente, t, giorno, base.orari.fuso), base.orari)));
      return b;
    };
    return { ...base, barreDi, g: giornoAzioni({ eventi: base.eventi, titoli: base.titoli, barreDi, orari: base.orari, slancio }) };
  }

  /**
   * La schermata «Azioni» di un desk per un giorno: il risultato della strategia (il giorno, le ultime cinque giornate e
   * da quando ci sono le regole di adesso), le entrate coi loro passi e le mosse grandi non prese col loro perché. Con
   * «titolo», anche le barre di quel titolo per il grafico. Nessun prezzo nuovo e nessuna chiamata alla fonte.
   */
  azioni(desk: string, ambito: string, giorno: string, titolo = ""): AzioniPiattaforma | null {
    const d = this.trova(desk);
    const ambiente = d ? this.ambiente(d, ambito) : null;
    if (!d || !ambiente || !GIORNO_VALIDO.test(giorno) || (titolo !== "" && !TITOLO_VALIDO.test(titolo))) return null;
    const { regole } = this.regoleDi(d);
    const tutti = giorniRegistrati(dirEventi(ambiente));
    const usate = (g: string) => regoleUsate(this.eventi(ambiente, g));
    // le giornate con le regole di adesso; se il giorno scelto è di prima, quelle con le sue
    const adesso = (regole?.regole ?? []).map((r) => r.nome);
    let finestra = giorniConQuesteRegole(tutti, giorno, usate, adesso);
    const stesseRegole = finestra.includes(giorno) || !tutti.includes(giorno);
    if (!stesseRegole) finestra = giorniConQuesteRegole(tutti, giorno, usate, usate(giorno));
    if (!finestra.length) finestra = [giorno];
    const slancio = regole && stesseRegole && usaSlancio(regole) ? { posti: Math.min(SLANCIO_POSTI, regole.limiti.posizioniAperte) } : null;
    const oggi = this.giornoAzioni(d, ambiente, giorno, slancio);
    const capitale = regole?.limiti.capitale ?? null;

    const costo = COSTI_DESK[desk] ?? 0;
    const traguardo = oraDelTraguardo(oggi.eventi);
    const conto = (giorni: string[]): ContoPeriodo => {
      let risultato = 0, operazioni = 0, vinte = 0, costi = 0;
      const spesa = (o: { quantita: number; entrata: number | null; uscita: number | null }) => (costi += costo * o.quantita * (o.entrata ?? o.uscita ?? 0));
      for (const g of giorni) {
        if (g === giorno) {
          risultato += oggi.g.conti.risultato;
          operazioni += oggi.g.conti.operazioni;
          vinte += oggi.g.conti.vinte;
          for (const o of operazioniDelGiorno(oggi.eventi)) if (o.risultato !== null) spesa(o);
          continue;
        }
        for (const o of operazioniDelGiorno(this.eventi(ambiente, g))) {
          if (o.risultato === null) continue;
          risultato += o.risultato;
          spesa(o);
          operazioni++;
          if (o.risultato > 0) vinte++;
        }
      }
      risultato = Math.round(risultato * 100) / 100;
      return { risultato, percento: capitale ? Math.round((risultato / capitale) * 10_000) / 100 : null, operazioni, vinte, giornate: giorni.length, dal: giorni[0] ?? null, ...(costo ? { netto: Math.round((risultato - costi) * 100) / 100 } : {}) };
    };

    // le mosse grandi delle ultime giornate: per i giorni già chiusi si contano una volta sola
    const unOra = 60 * MINUTO;
    const storia = { giornate: 0, mosse: 0, dopo: 0, prima: 0, prese: 0 };
    const oggiDelDesk = giornoLocale(this.adesso(), oggi.orari.fuso);
    for (const g of finestra.slice(-10)) {
      let fatto: GiornoAzioni;
      if (g === giorno) fatto = oggi.g;
      else {
        const chiave = `${desk}|${ambito}|${g}|${slancio ? slancio.posti : 0}`;
        let firma = "";
        try {
          const s = statSync(join(dirEventi(ambiente), `${g}.jsonl`));
          firma = `${s.mtimeMs}:${s.size}`;
        } catch {
          // senza registro
        }
        const visto = this.giornateFatte.get(chiave);
        if (visto && visto.firma === firma) fatto = visto.valore;
        else {
          fatto = this.giornoAzioni(d, ambiente, g, slancio).g;
          if (g < oggiDelDesk) {
            if (this.giornateFatte.size > 400) this.giornateFatte.clear();
            this.giornateFatte.set(chiave, { firma, valore: fatto });
          }
        }
      }
      const { tApertura } = g === giorno ? oggi.orari : this.orariAzioni(d, ambiente, g).orari;
      storia.giornate++;
      for (const m of fatto.mosse) {
        storia.mosse++;
        if (m.mossa.partenza >= tApertura + unOra) storia.dopo++;
        else storia.prima++;
        if (m.presa) storia.prese++;
      }
    }

    const dentro = titolo !== "" && oggi.titoli.includes(titolo);
    const barre = dentro ? this.barre(d, ambiente, titolo, giorno, oggi.orari.fuso).map((b) => [b.t, b.o, b.h, b.l, b.c, b.v]) : [];
    const finePrimaOra = oggi.orari.tApertura + unOra;
    return {
      desk,
      nome: d.nome,
      valuta: d.valuta,
      ambito,
      giorno,
      fuso: oggi.orari.fuso,
      apertura: hhmm(oggi.apertura),
      chiusura: hhmm(oggi.chiusura),
      seduta: { da: oggi.orari.tInizio, a: oggi.fine },
      scelta: slancio ? { alle: hhmm(oggi.apertura + 31), posti: slancio.posti } : null,
      giorni: tutti.slice(-60),
      stesseRegole,
      conti: { giorno: { ...conto([giorno]), aperte: oggi.g.conti.aperte, ...(traguardo === null ? {} : { traguardo }) }, cinque: conto(finestra.slice(-5)), regole: conto(finestra) },
      entrate: oggi.g.entrate,
      mancate: oggi.g.mancate,
      soglia: SOGLIA_MOSSA * 100,
      dopoPrimaOra: { ora: hhmm(oggi.apertura + 60), dopo: oggi.g.mancate.filter((m) => m.partenza >= finePrimaOra).length, totale: oggi.g.mancate.length },
      storia,
      titolo: dentro ? titolo : null,
      barre,
    };
  }

  giornata(desk: string, ambito: string, giorno: string, da = 0, titolo = "", ultimi = false): GiornataPiattaforma | null {
    const d = this.trova(desk);
    const ambiente = d ? this.ambiente(d, ambito) : null;
    if (!d || !ambiente || !GIORNO_VALIDO.test(giorno)) return null;
    const eventi = this.eventi(ambiente, giorno);
    const inizio = eventi.find((e) => e.ruolo === "sistema" && e.tipo === "giornata")?.dati ?? {};
    const fuso = typeof inizio.fuso === "string" ? inizio.fuso : (this.regoleDi(d).regole?.orari.fuso ?? "UTC");
    const citati = eventi.map((e) => e.titolo).filter((t): t is string => typeof t === "string");
    const titoli = [...new Set([...(Array.isArray(inizio.titoli) ? (inizio.titoli as unknown[]).map(String) : []), ...citati])].filter((t) => TITOLO_VALIDO.test(t));
    const barreDi = (t: string) => this.barre(d, ambiente, t, giorno, fuso);
    const barre: Record<string, number[][]> = {};
    if (titolo && titoli.includes(titolo)) barre[titolo] = barreDi(titolo).map((b) => [b.t, b.o, b.h, b.l, b.c, b.v]);
    const prezzi: GiornataPiattaforma["ultimi"] = {};
    if (ultimi) {
      for (const t of titoli) {
        const b = barreDi(t);
        if (b.length) prezzi[t] = [b.at(-1)!.t, b.at(-1)!.c, b[0]!.o];
      }
    }
    return {
      desk,
      ambito,
      giorno,
      totale: eventi.length,
      eventi: eventi.slice(Math.max(0, da)),
      fuso,
      apertura: typeof inizio.apertura === "string" ? inizio.apertura : null,
      chiusura: typeof inizio.chiusura === "string" ? inizio.chiusura : null,
      titoli,
      barre,
      ultimi: prezzi,
      curva: curvaGiorno(eventi, barreDi),
      stato: this.stato(ambiente),
    };
  }
}

const TESTATE = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  // La pagina basta a se stessa: niente script, immagini o chiamate verso l'esterno.
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

/** Il file più nuovo del programma: se è più nuovo della piattaforma accesa, c'è stato un aggiornamento («git pull»). */
export function codiceCambiato(cartella: string, dalle: number): boolean {
  try {
    return readdirSync(cartella).some((f) => /\.(ts|html)$/.test(f) && statSync(join(cartella, f)).mtimeMs > dalle);
  } catch {
    return false;
  }
}

/** Chi chiede la pagina da un telefono: l'app 08/18/28 (una WebView di Android, «; wv)») o il browser di un telefono. */
export function daTelefono(agente: string | null): boolean {
  return agente !== null && /; wv\)|Mobi|iPhone/.test(agente);
}

/**
 * La pagina si legge una volta, quando la piattaforma parte: così pagina e programma sono sempre della stessa versione.
 * Dopo un aggiornamento la panoramica lo dice («daRiavviare»), e la pagina chiede di chiudere e riaprire.
 */
export function servitorePiattaforma(
  p = new Piattaforma(),
  pagina = () => readFileSync(join(dirProgetto(), "src", "piattaforma.html"), "utf8"),
  sorgenti = join(dirProgetto(), "src"),
  partita = Date.now(),
  paginaTelefono = () => readFileSync(join(dirProgetto(), "src", "telefono.html"), "utf8"),
) {
  const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { ...TESTATE, "content-type": "application/json; charset=utf-8" } });
  const html = pagina();
  const htmlTelefono = paginaTelefono();
  const pagine = (testo: string) => new Response(testo, { headers: { ...TESTATE, vary: "user-agent", "content-type": "text/html; charset=utf-8" } });
  return (richiesta: Request): Response => {
    const url = new URL(richiesta.url);
    if (!ospiteLocale(richiesta.headers.get("host"))) return json({ errore: "la piattaforma risponde solo sulla rete locale" }, 403);
    // L'unica cosa che si può chiedere: il tasto «Chiudi posizioni aperte». Solo dalla pagina della piattaforma stessa:
    // stesso indirizzo, e una testata che una pagina di un altro sito non può mettere senza un permesso che qui non si dà.
    if (url.pathname === "/api/chiudi-posizioni") {
      if (richiesta.method !== "POST") return json({ errore: "si chiede col tasto della pagina" }, 405);
      const host = richiesta.headers.get("host");
      if (richiesta.headers.get("origin") !== `http://${host}` || richiesta.headers.get("x-desk-tasto") !== "chiudi-posizioni") return json({ errore: "si chiede solo dalla pagina della piattaforma" }, 403);
      // Una posizione sola: la chiede la pagina del sito sul PC, col tasto «Chiudi» accanto alla posizione.
      const titolo = url.searchParams.get("titolo");
      const esito = p.chiediChiusura(url.searchParams.get("desk") ?? "", titolo === null ? {} : { da: "piattaforma", titolo });
      return json(esito.status === 202 ? { ok: true, testo: esito.testo } : { errore: esito.testo }, esito.status);
    }
    if (richiesta.method !== "GET" && richiesta.method !== "HEAD") return json({ errore: "la piattaforma si può solo guardare: non dà ordini" }, 405);
    // Sul telefono (l'app 08/18/28 o il browser del telefono) si apre la pagina semplice; quella completa resta a un tocco.
    if (url.pathname === "/") return pagine(daTelefono(richiesta.headers.get("user-agent")) && !url.searchParams.has("completa") ? htmlTelefono : html);
    if (url.pathname === "/telefono") return pagine(htmlTelefono);
    if (url.pathname === "/api/panoramica") return json({ ...p.panoramica(), daRiavviare: codiceCambiato(sorgenti, partita) });
    if (url.pathname === "/api/essenziale") return json({ ...p.essenziale(), daRiavviare: codiceCambiato(sorgenti, partita) });
    if (url.pathname === "/api/indici") return json(p.indici());
    if (url.pathname === "/api/giornata") {
      const q = url.searchParams;
      const da = Number(q.get("da") ?? 0);
      const g = Number.isInteger(da) && da >= 0 ? p.giornata(q.get("desk") ?? "", q.get("ambito") ?? "", q.get("giorno") ?? "", da, q.get("titolo") ?? "", q.get("ultimi") === "1") : null;
      return g ? json(g) : json({ errore: "desk, ambito o giorno non validi" }, 400);
    }
    if (url.pathname === "/api/storico") {
      const q = url.searchParams;
      const v = p.storico(q.get("desk") ?? "", q.get("ambito") ?? "", q.get("titolo") ?? "", q.get("prima") ?? "", Number(q.get("giorni") ?? 3));
      return v ? json(v) : json({ errore: "desk, ambito, titolo o giorno non validi" }, 400);
    }
    if (url.pathname === "/api/operazioni") {
      const q = url.searchParams;
      const v = p.operazioni(q.get("desk") ?? "", q.get("ambito") ?? "", Number(q.get("giorni") ?? 5));
      return v ? json(v) : json({ errore: "desk, ambito o numero di giorni non validi" }, 400);
    }
    if (url.pathname === "/api/azioni") {
      const q = url.searchParams;
      const v = p.azioni(q.get("desk") ?? "", q.get("ambito") ?? "", q.get("giorno") ?? "", q.get("titolo") ?? "");
      return v ? json(v) : json({ errore: "desk, ambito, giorno o titolo non validi" }, 400);
    }
    if (url.pathname === "/api/quotazioni") {
      const q = url.searchParams;
      const v = p.quotazioni(q.get("desk") ?? "", q.get("ambito") ?? "", q.get("giorno") ?? "");
      return v ? json(v) : json({ errore: "desk, ambito o giorno non validi" }, 400);
    }
    return json({ errore: "non c'è niente a questo indirizzo" }, 404);
  };
}

export const PORTA_PIATTAFORMA = 4180;

/** Gli indirizzi di questo computer nella rete di casa: quelli da scrivere nell'app 08/18/28 sul telefono. */
export function indirizziDiCasa(reti: ReturnType<typeof networkInterfaces> = networkInterfaces()): string[] {
  const fuori: string[] = [];
  for (const lista of Object.values(reti)) {
    for (const r of lista ?? []) {
      const ipv4 = r.family === "IPv4" || (r.family as unknown) === 4;
      if (ipv4 && !r.internal && !r.address.startsWith("169.254.") && ospiteLocale(r.address)) fuori.push(r.address);
    }
  }
  return [...new Set(fuori)];
}

if (import.meta.main) {
  // Di suo ascolta solo su questo computer. Per guardarla dal telefono sulla rete di casa: DESK_WEB_HOST=0.0.0.0 bun run piattaforma
  const hostname = process.env.DESK_WEB_HOST ?? "127.0.0.1";
  const port = Number(process.env.DESK_PIATTAFORMA_PORT) || PORTA_PIATTAFORMA;
  // Sul computer la stessa pagina del sito (src/sito-pc.ts); la piattaforma di prima resta a /piattaforma.
  const { servitoreConSito } = await import("./sito-pc.ts");
  Bun.serve({ hostname, port, fetch: servitoreConSito() });
  console.log(`Piattaforma su http://${hostname === "0.0.0.0" ? "localhost" : hostname}:${port} — la stessa pagina del sito, coi dati di questo computer (quella di prima: /piattaforma). Non dà ordini: «Chiudi» manda solo una richiesta al desk acceso.`);
  if (hostname !== "127.0.0.1" && hostname !== "localhost") {
    console.log("Attenzione: così la pagina è visibile a chiunque sia sulla stessa rete.");
    const casa = indirizziDiCasa().map((a) => (port === PORTA_PIATTAFORMA ? a : `${a}:${port}`));
    if (casa.length) console.log(`Nell'app 08/18/28 sul telefono (sulla stessa Wi-Fi) scrivi: ${casa.join(" oppure ")}`);
  }
}
