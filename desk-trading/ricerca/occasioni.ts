// Le occasioni mancate dalle due prove automatiche, e gli indizi che le precedevano. NON fa parte del desk e non lo
// cambia: legge i registri delle prove e i prezzi salvati sul computer, e dalla fonte (EODHD, con la chiave già salvata)
// i prezzi di fine giornata di Milano e le notizie dei titoli americani. Scrive solo fatti: nessuna regola proposta,
// nessun prezzo. È sempre una SIMULAZIONE sul passato: dice cosa è successo, non cosa succederà.
//
//   bun run occasioni                  (Milano e Nasdaq; il testo arriva anche per email, se l'email del sito è pronta)
//   bun run occasioni --senza-email
//
// Le definizioni, fissate qui prima di guardare i numeri:
//   - occasione: un titolo della lista che dall'apertura arriva a +1% (long) o a −1% (short) prima dell'ora di
//     chiusura del desk. Coi minuti si sa anche quale delle due soglie arriva prima; coi soli prezzi di fine giornata no;
//   - presa: quel giorno la prova ha fatto un'operazione su quel titolo, nella stessa direzione;
//   - perché è mancata, in quest'ordine: il segnale c'era (rifiutato dai limiti, scartato dal gestore, rimasto a metà);
//     la prova quel giorno non era accesa o è partita più di 10 minuti dopo l'apertura; la soglia è arrivata nei primi
//     minuti, prima che la prova vedesse i primi prezzi del giorno; il prezzo del titolo era fermo proprio in quel
//     momento (fermo alla soglia, o lo è diventato entro 5 minuti); la strategia non ha dato nessun segnale;
//   - indizi: ieri su o giù di almeno il 2%; ieri chiuso nel quinto più alto o più basso della sua giornata; salto
//     all'apertura di almeno l'1%; prima mezz'ora su o giù di almeno lo 0,5% (e allora l'esito si guarda da lì in poi);
//     il mercato su o giù di almeno lo 0,5% (per Milano: Wall Street tra la chiusura di Milano e la sua; per il Nasdaq:
//     il salto medio dei titoli della lista all'apertura); almeno una notizia specifica sul titolo tra la chiusura di
//     ieri e l'apertura (specifica: la fonte la collega al massimo a 3 titoli della stessa borsa), e almeno una di tono
//     negativo secondo la fonte;
//   - «si ripete»: la differenza dal solito è di almeno 5 punti, nello stesso verso, in tutte e due le metà del periodo.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Borsa } from "../src/calendario.ts";
import { chiaveCredibile, FonteEodhd, type Giornaliera, type Notizia } from "../src/eodhd.ts";
import { chiaveDelDeskDiSempre, fonteIndicata, sedutaPrima } from "../src/fonte.ts";
import { aggiungiGiorni, giornoLocale, istante, minutiLocali, oraLocale } from "../src/orologio.ts";
import { ambienteDi, dirEventi, fileSegreti } from "../src/percorsi.ts";
import { deskDiCasa } from "../src/piattaforma.ts";
import { ErroreFonte, segnaSospette } from "../src/prezzi.ts";
import { type Evento, giorniRegistrati, leggiEventi } from "../src/registro.ts";
import { leggiRegole, type Orari } from "../src/regole.ts";
import { barreDi, ultimaSeduta } from "../src/report.ts";
import { leggiChiaveFonte } from "../src/segreti.ts";
import type { Barra } from "../src/tipi.ts";

const MINUTO = 60_000;
export const SOGLIA = 0.01;
const IERI_FORTE = 0.02;
const VICINO = 0.2;
const SALTO = 0.01;
const MEZZORA_MIN = 30;
const MEZZORA = 0.005;
const MERCATO = 0.005;
const SIMBOLI_SPECIFICA = 3;
/** Quanto indietro guarda lo storico: circa tre mesi. */
export const GIORNI_STORICO = 92;
const RIPETE = 0.05;
const POCHI_CASI = 30;
/** In ciascuna metà del periodo servono almeno tanti casi con l'indizio, per dire che «si ripete». */
const CASI_PER_META = 10;
/** Un salto medio del mercato si calcola solo con almeno tanti titoli. */
const TITOLI_PER_MERCATO = 10;
/** Una seduta coi minuti vale se comincia entro 5 minuti dall'apertura e arriva fino a mezz'ora prima della chiusura del desk. */
const MINUTI_INIZIO = 5;
const MINUTI_FINE = 30;
/** Dove finisce davvero la seduta, nel fuso della borsa: serve alla chiusura di «ieri». Il desk chiude prima. */
const FINE_SEDUTA: Partial<Record<Borsa, number>> = { MILANO: 17 * 60 + 30, XETRA: 17 * 60 + 30, NASDAQ: 16 * 60, NYSE: 16 * 60 };
const fineSeduta = (o: Pick<Orari, "borsa" | "chiusura">) => FINE_SEDUTA[o.borsa] ?? o.chiusura;
/** La chiusura vera di Milano, ora di Roma: da lì comincia «Wall Street dopo Milano». */
const CHIUSURA_MILANO = 17 * 60 + 30;

type OrariSeduta = Pick<Orari, "fuso" | "apertura" | "chiusura" | "borsa">;

// ───────────────────────────── le sedute coi minuti

/** Un giorno di un titolo, coi minuti della seduta vera (fino alla chiusura della borsa, non solo a quella del desk). */
export interface Seduta {
  giorno: string;
  t: number[];
  /** minuti dalla mezzanotte, nel fuso della borsa */
  m: number[];
  o: number[];
  h: number[];
  l: number[];
  c: number[];
}

/** Le sedute di un titolo che cominciano in tempo e arrivano quasi alla chiusura. I minuti sospetti escono, come nel desk. */
export function sedute(grezze: Barra[], orari: OrariSeduta): Seduta[] {
  const { fuso, apertura } = orari;
  const fine = fineSeduta(orari);
  const barre = [...grezze].sort((x, y) => x.t - y.t);
  const giorni = barre.map((b) => giornoLocale(b.t, fuso));
  const sospette = segnaSospette(barre, giorni);
  const fuori: Seduta[] = [];
  for (let i = 0; i < barre.length; ) {
    let j = i;
    while (j < barre.length && giorni[j] === giorni[i]) j++;
    // Dentro una giornata l'ora non cambia (il cambio è alle 2 o alle 3 di notte): un'ora locale basta per tutte.
    const t0 = barre[i]!.t;
    const m0 = minutiLocali(t0, fuso);
    const s: Seduta = { giorno: giorni[i]!, t: [], m: [], o: [], h: [], l: [], c: [] };
    for (let k = i; k < j; k++) {
      if (sospette[k]) continue;
      const b = barre[k]!;
      const m = m0 + Math.round((b.t - t0) / MINUTO);
      if (m < apertura || m >= fine) continue;
      s.t.push(b.t);
      s.m.push(m);
      s.o.push(b.o);
      s.h.push(b.h);
      s.l.push(b.l);
      s.c.push(b.c);
    }
    if (s.t.length && s.m[0]! <= apertura + MINUTI_INIZIO && s.m.at(-1)! >= orari.chiusura - MINUTI_FINE) fuori.push(s);
    i = j;
  }
  return fuori;
}

/** La giornata intera ricavata dai minuti, quando i prezzi ufficiali non ci sono. */
export function giornataDi(s: Seduta): Giornaliera {
  return { giorno: s.giorno, o: s.o[0]!, h: Math.max(...s.h), l: Math.min(...s.l), c: s.c.at(-1)! };
}

// ───────────────────────────── i casi: un titolo per un giorno

export type Primo = "su" | "giu" | null;
export type Verso = "long" | "short";

export interface Caso {
  titolo: string;
  giorno: string;
  conMinuti: boolean;
  /** ha toccato +1% / −1% dall'apertura, prima della chiusura del desk */
  su: boolean;
  giu: boolean;
  /** quale soglia ha toccato prima (solo coi minuti; null: nessuna, o tutte e due nello stesso minuto) */
  primo: Primo | undefined;
  quandoSu: number | null;
  quandoGiu: number | null;
  /** quanto è salito e sceso al massimo dall'apertura (frazioni: 0,024 = +2,4%) */
  massimo: number;
  minimo: number;
  ieri: number | null;
  /** dove ha chiuso ieri dentro la sua giornata: 0 al minimo, 1 al massimo */
  posizioneIeri: number | null;
  salto: number | null;
  mezzora: number | null;
  /** dalla fine della prima mezz'ora: quale soglia ±1% da lì arriva prima */
  dopoMezzora: Primo | undefined;
  mercato: number | null;
  /** null: per questo titolo la fonte non dà notizie */
  notizie: { n: number; negative: number } | null;
}

const chiPrima = (su: number | null, giu: number | null): Primo =>
  su === null && giu === null ? null : giu === null ? "su" : su === null ? "giu" : su < giu ? "su" : giu < su ? "giu" : null;

/** Gli indizi della giornata prima. «ieri» è la seduta prima: se nei dati manca, l'indizio non c'è (non si salta all'altro ieri). */
function daIeri(g: Map<string, Giornaliera>, giorno: string, borsa: Borsa) {
  const p = sedutaPrima(giorno, borsa);
  const ieri = g.get(p);
  const altroIeri = ieri ? g.get(sedutaPrima(p, borsa)) : undefined;
  return {
    chiusura: ieri?.c ?? null,
    ieri: ieri && altroIeri ? ieri.c / altroIeri.c - 1 : null,
    posizione: ieri && ieri.h > ieri.l ? (ieri.c - ieri.l) / (ieri.h - ieri.l) : null,
  };
}

export function casoDaMinuti(titolo: string, s: Seduta, g: Map<string, Giornaliera>, orari: OrariSeduta): Caso {
  const o0 = s.o[0]!;
  let quandoSu: number | null = null;
  let quandoGiu: number | null = null;
  let massimo = 0;
  let minimo = 0;
  let p30: number | null = null;
  let dopo = -1;
  for (let i = 0; i < s.t.length && s.m[i]! < orari.chiusura; i++) {
    if (s.m[i]! < orari.apertura + MEZZORA_MIN) p30 = s.c[i]!;
    else if (dopo < 0) dopo = i;
    massimo = Math.max(massimo, s.h[i]! / o0 - 1);
    minimo = Math.min(minimo, s.l[i]! / o0 - 1);
    if (quandoSu === null && s.h[i]! >= o0 * (1 + SOGLIA)) quandoSu = s.t[i]!;
    if (quandoGiu === null && s.l[i]! <= o0 * (1 - SOGLIA)) quandoGiu = s.t[i]!;
  }
  let mezzora: number | null = null;
  let dopoMezzora: Primo | undefined;
  if (p30 !== null && dopo >= 0) {
    mezzora = p30 / o0 - 1;
    let su: number | null = null;
    let giu: number | null = null;
    for (let i = dopo; i < s.t.length && s.m[i]! < orari.chiusura && (su === null || giu === null); i++) {
      if (su === null && s.h[i]! >= p30 * (1 + SOGLIA)) su = s.t[i]!;
      if (giu === null && s.l[i]! <= p30 * (1 - SOGLIA)) giu = s.t[i]!;
    }
    dopoMezzora = chiPrima(su, giu);
  }
  const ieri = daIeri(g, s.giorno, orari.borsa);
  return {
    titolo,
    giorno: s.giorno,
    conMinuti: true,
    su: quandoSu !== null,
    giu: quandoGiu !== null,
    primo: chiPrima(quandoSu, quandoGiu),
    quandoSu,
    quandoGiu,
    massimo,
    minimo,
    ieri: ieri.ieri,
    posizioneIeri: ieri.posizione,
    salto: ieri.chiusura ? o0 / ieri.chiusura - 1 : null,
    mezzora,
    dopoMezzora,
    mercato: null,
    notizie: null,
  };
}

/** Coi soli prezzi di fine giornata: si sa se ha toccato le soglie, non quale prima, e non c'è la prima mezz'ora. */
export function casoDaGiornata(titolo: string, d: Giornaliera, g: Map<string, Giornaliera>, borsa: Borsa): Caso {
  const ieri = daIeri(g, d.giorno, borsa);
  return {
    titolo,
    giorno: d.giorno,
    conMinuti: false,
    su: d.h >= d.o * (1 + SOGLIA),
    giu: d.l <= d.o * (1 - SOGLIA),
    primo: undefined,
    quandoSu: null,
    quandoGiu: null,
    massimo: d.h / d.o - 1,
    minimo: d.l / d.o - 1,
    ieri: ieri.ieri,
    posizioneIeri: ieri.posizione,
    salto: ieri.chiusura ? d.o / ieri.chiusura - 1 : null,
    mezzora: null,
    dopoMezzora: undefined,
    mercato: null,
    notizie: null,
  };
}

/** Le notizie specifiche sul titolo uscite in quella finestra (da escluso, a compreso), e quante di tono negativo. */
export function notizieTra(notizie: Notizia[], titolo: string, da: number, a: number): { n: number; negative: number } {
  const sigla = titolo.includes(".") ? titolo : `${titolo}.US`;
  const borsa = sigla.slice(sigla.lastIndexOf("."));
  let n = 0;
  let negative = 0;
  for (const x of notizie) {
    if (x.t <= da || x.t > a) continue;
    const stessa = new Set(x.simboli.filter((s) => s.endsWith(borsa)));
    if (!stessa.has(sigla) || stessa.size > SIMBOLI_SPECIFICA) continue;
    n++;
    if (x.polarita !== null && x.polarita < 0) negative++;
  }
  return { n, negative };
}

/**
 * Wall Street dopo la chiusura di Milano: per ogni giorno americano, la media dei titoli della lista del Nasdaq tra le
 * 17:30 di Roma e la loro chiusura. È quello che Milano non ha ancora visto quando chiude.
 */
export function wallStreetDopoMilano(nasdaq: Map<string, Seduta[]>): Map<string, number> {
  const somme = new Map<string, { s: number; n: number }>();
  for (const elenco of nasdaq.values()) {
    for (const s of elenco) {
      const quando = +istante(s.giorno, CHIUSURA_MILANO, "Europe/Rome");
      let k = -1;
      for (let i = 0; i < s.t.length && s.t[i]! + MINUTO <= quando; i++) k = i;
      if (k < 0 || k === s.t.length - 1) continue;
      const x = somme.get(s.giorno) ?? { s: 0, n: 0 };
      x.s += s.c.at(-1)! / s.c[k]! - 1;
      x.n++;
      somme.set(s.giorno, x);
    }
  }
  return new Map([...somme].filter(([, x]) => x.n >= TITOLI_PER_MERCATO).map(([g, x]) => [g, x.s / x.n]));
}

/** Il salto medio all'apertura dei titoli della lista, giorno per giorno. */
export function saltoMedio(casi: Caso[]): Map<string, number> {
  const somme = new Map<string, { s: number; n: number }>();
  for (const c of casi) {
    if (c.salto === null) continue;
    const x = somme.get(c.giorno) ?? { s: 0, n: 0 };
    x.s += c.salto;
    x.n++;
    somme.set(c.giorno, x);
  }
  return new Map([...somme].filter(([, x]) => x.n >= TITOLI_PER_MERCATO).map(([g, x]) => [g, x.s / x.n]));
}

export interface DatiDesk {
  id: string;
  nome: string;
  orari: OrariSeduta;
  titoli: string[];
  /** le sedute coi minuti, titolo per titolo (anche quelle prima del periodo: servono a «ieri») */
  minuti: Map<string, Seduta[]>;
  /** le giornate coi prezzi ufficiali, se la fonte le ha date: valgono più di quelle ricavate dai minuti */
  ufficiali: Map<string, Giornaliera[]>;
  /** le notizie per titolo; un titolo che manca non ha notizie dalla fonte */
  notizie: Map<string, Notizia[]>;
  da: string;
  a: string;
}

/** Tutti i casi del periodo: coi minuti dove ci sono, altrimenti coi prezzi di fine giornata. Il mercato si aggiunge dopo. */
export function casiDelDesk(d: DatiDesk): Caso[] {
  const casi: Caso[] = [];
  const { orari } = d;
  for (const titolo of d.titoli) {
    const minuti = d.minuti.get(titolo) ?? [];
    const ufficiali = d.ufficiali.get(titolo) ?? [];
    const g = new Map<string, Giornaliera>();
    for (const s of minuti) g.set(s.giorno, giornataDi(s));
    for (const u of ufficiali) g.set(u.giorno, u);
    const dentro = (giorno: string) => giorno >= d.da && giorno <= d.a;
    const fatti = new Set<string>();
    const delTitolo: Caso[] = [];
    for (const s of minuti) {
      if (!dentro(s.giorno)) continue;
      delTitolo.push(casoDaMinuti(titolo, s, g, orari));
      fatti.add(s.giorno);
    }
    for (const u of ufficiali) if (dentro(u.giorno) && !fatti.has(u.giorno)) delTitolo.push(casoDaGiornata(titolo, u, g, orari.borsa));
    const notizie = d.notizie.get(titolo);
    if (notizie) {
      for (const c of delTitolo) {
        const da = +istante(sedutaPrima(c.giorno, orari.borsa), fineSeduta(orari), orari.fuso);
        c.notizie = notizieTra(notizie, titolo, da, +istante(c.giorno, orari.apertura, orari.fuso));
      }
    }
    casi.push(...delTitolo);
  }
  return casi.sort((x, y) => (x.giorno < y.giorno ? -1 : x.giorno > y.giorno ? 1 : x.titolo < y.titolo ? -1 : 1));
}

/** Il mercato di ogni caso: per Milano Wall Street della sera prima, per gli altri il salto medio di quel giorno. */
export function conMercato(casi: Caso[], borsa: Borsa, wallStreet: Map<string, number> | null): void {
  const medio = borsa === "MILANO" ? null : saltoMedio(casi);
  for (const c of casi) c.mercato = (medio ? medio.get(c.giorno) : wallStreet?.get(sedutaPrima(c.giorno, borsa))) ?? null;
}

// ───────────────────────────── la prova: perché un'occasione è mancata

export type Perche = "presa" | "posizioni" | "limiti" | "gestore" | "altro" | "spenta" | "primi" | "fermo" | "nessuno";
export const PERCHE: Record<Exclude<Perche, "presa">, string> = {
  nessuno: "la strategia non ha dato nessun segnale su quel titolo in quella direzione",
  fermo: "prezzo del titolo fermo proprio in quel momento (e nessun segnale)",
  posizioni: "il segnale c'era: rifiutato perché le posizioni erano già al massimo",
  limiti: "il segnale c'era: rifiutato da un altro limite di REGOLE.md",
  gestore: "il segnale c'era: scartato dal gestore",
  altro: "il segnale c'era: non è diventato un'operazione (proposta rimasta a metà o gestore senza risposta)",
  spenta: "la prova quel giorno non era accesa, o è partita tardi",
  primi: "nei primi minuti: la soglia è arrivata prima che la prova vedesse i primi prezzi del giorno",
};
/** Lo stesso, corto: va accanto a ogni occasione dell'elenco. */
const PERCHE_CORTO: Record<Exclude<Perche, "presa">, string> = {
  nessuno: "nessun segnale",
  fermo: "prezzo fermo in quel momento",
  posizioni: "segnale rifiutato: posizioni piene",
  limiti: "segnale rifiutato da un limite",
  gestore: "segnale scartato dal gestore",
  altro: "segnale rimasto a metà",
  spenta: "prova spenta o partita tardi",
  primi: "primi minuti, prima dei primi prezzi",
};
const ORDINE: Perche[] = ["presa", "posizioni", "limiti", "gestore", "altro"];
/** Partita entro tanto dall'apertura, la prova conta come accesa in tempo. */
const IN_TEMPO = 10 * MINUTO;
/** Un prezzo che diventa fermo entro tanto dalla soglia conta come fermo in quel momento: il desk vede un minuto solo dopo. */
const FERMO_FINESTRA = 5 * MINUTO;

export interface GiornoProva {
  /** quando la prova ha cominciato a guardare i prezzi; null se quel giorno non l'ha fatto */
  apertura: number | null;
  /** quando cominciava la seduta (l'apertura di REGOLE.md): serve a dire se la prova è partita in tempo */
  inizio: number | null;
  /** per «titolo|verso»: com'è finito ogni segnale d'ingresso */
  segnali: Map<string, Perche[]>;
  /** per titolo: quando i prezzi si sono fermati (fermo: true) e quando sono ripartiti (false), in ordine */
  fermi: Map<string, { t: number; fermo: boolean }[]>;
}

export function giornoProva(eventi: Evento[], inizio: number | null = null): GiornoProva {
  const perGiro = new Map<string, Evento[]>();
  for (const e of eventi) {
    const id = e.dati?.idGiro;
    if (typeof id !== "string") continue;
    if (!perGiro.has(id)) perGiro.set(id, []);
    perGiro.get(id)!.push(e);
  }
  const segnali = new Map<string, Perche[]>();
  const fermi = new Map<string, { t: number; fermo: boolean }[]>();
  let apertura: number | null = null;
  for (const e of eventi) {
    if (e.ruolo === "sistema" && e.tipo === "apertura" && apertura === null) apertura = Date.parse(e.ts);
    if ((e.tipo === "prezzo_fermo" || e.tipo === "prezzo_ripartito") && e.titolo) {
      fermi.set(e.titolo, [...(fermi.get(e.titolo) ?? []), { t: Date.parse(e.ts), fermo: e.tipo === "prezzo_fermo" }]);
    }
    if (e.tipo !== "segnale" || !e.titolo) continue;
    const passi = perGiro.get(String(e.dati?.idGiro)) ?? [];
    const rifiuto = passi.find((p) => p.tipo === "rifiuto");
    const esito: Perche = passi.some((p) => p.tipo === "registrata")
      ? "presa"
      : rifiuto
        ? rifiuto.dati?.codice === "posizioni"
          ? "posizioni"
          : "limiti"
        : passi.some((p) => p.tipo === "parere" && p.dati?.decisione === "scarta")
          ? "gestore"
          : "altro";
    const chiave = `${e.titolo}|${e.dati?.verso === "short" ? "short" : "long"}`;
    segnali.set(chiave, [...(segnali.get(chiave) ?? []), esito]);
  }
  for (const passi of fermi.values()) passi.sort((x, y) => x.t - y.t);
  return { apertura, inizio, segnali, fermi };
}

export function percheMancata(c: Caso, verso: Verso, g: GiornoProva): Perche {
  const esiti = g.segnali.get(`${c.titolo}|${verso}`) ?? [];
  for (const p of ORDINE) if (esiti.includes(p)) return p;
  const quando = verso === "long" ? c.quandoSu : c.quandoGiu;
  if (g.apertura === null) return "spenta";
  if (quando !== null && quando < g.apertura) return g.inizio !== null && g.apertura - g.inizio > IN_TEMPO ? "spenta" : "primi";
  if (quando !== null && fermoIntorno(g.fermi.get(c.titolo) ?? [], quando)) return "fermo";
  return "nessuno";
}

/** Il prezzo era fermo alla soglia, o lo è diventato subito dopo (prima che il desk potesse vedere quel minuto). */
function fermoIntorno(passi: { t: number; fermo: boolean }[], quando: number): boolean {
  let fermo = false;
  for (const p of passi) {
    if (p.t <= quando) fermo = p.fermo;
    else if (p.t <= quando + FERMO_FINESTRA) {
      if (p.fermo) return true;
    } else break;
  }
  return fermo;
}

export interface Occasione {
  caso: Caso;
  verso: Verso;
  perche: Perche;
  /** quanto si è mosso nella sua direzione, in frazione positiva */
  quanto: number;
}

/** Le occasioni dei giorni della prova (solo coi minuti: servono a sapere quando), ognuna col suo perché. */
export function occasioniDellaProva(casi: Caso[], giorni: Map<string, GiornoProva>): Occasione[] {
  const fuori: Occasione[] = [];
  for (const c of casi) {
    const g = giorni.get(c.giorno);
    if (!g || !c.conMinuti) continue;
    if (c.su) fuori.push({ caso: c, verso: "long", perche: percheMancata(c, "long", g), quanto: c.massimo });
    if (c.giu) fuori.push({ caso: c, verso: "short", perche: percheMancata(c, "short", g), quanto: -c.minimo });
  }
  return fuori;
}

// ───────────────────────────── gli indizi: quanto spesso c'erano prima di un'occasione

/** L'esito di un caso: le due soglie. null se in quel caso non si può misurare. */
export type Esito = (c: Caso) => { su: boolean; giu: boolean } | null;
export const toccate: Esito = (c) => ({ su: c.su, giu: c.giu });
export const primaSoglia: Esito = (c) => (c.primo === undefined ? null : { su: c.primo === "su", giu: c.primo === "giu" });
export const dopoLaMezzora: Esito = (c) => (c.dopoMezzora === undefined ? null : { su: c.dopoMezzora === "su", giu: c.dopoMezzora === "giu" });

export interface Indizio {
  nome: string;
  vale: (c: Caso) => boolean | null;
  /** quando c'è, l'esito si misura così e non come gli altri (la prima mezz'ora: da lì in poi) */
  esito?: Esito;
}

const sopra = (x: number | null, soglia: number) => (x === null ? null : x >= soglia);
const sotto = (x: number | null, soglia: number) => (x === null ? null : x <= soglia);
const pc0 = (x: number) => `${new Intl.NumberFormat("it-IT", { maximumFractionDigits: 1 }).format(x * 100)}%`;

export function indiziDi(borsa: Borsa): Indizio[] {
  const mercato = borsa === "MILANO" ? "Wall Street ieri dopo la chiusura di Milano" : "il mercato all'apertura (salto medio dei titoli)";
  return [
    { nome: `ieri su di almeno il ${pc0(IERI_FORTE)}`, vale: (c) => sopra(c.ieri, IERI_FORTE) },
    { nome: `ieri giù di almeno il ${pc0(IERI_FORTE)}`, vale: (c) => sotto(c.ieri, -IERI_FORTE) },
    { nome: "ieri chiuso vicino al massimo della giornata", vale: (c) => sopra(c.posizioneIeri, 1 - VICINO) },
    { nome: "ieri chiuso vicino al minimo della giornata", vale: (c) => sotto(c.posizioneIeri, VICINO) },
    { nome: `salto all'apertura di almeno +${pc0(SALTO)}`, vale: (c) => sopra(c.salto, SALTO) },
    { nome: `salto all'apertura di almeno −${pc0(SALTO)}`, vale: (c) => sotto(c.salto, -SALTO) },
    { nome: `prima mezz'ora su di almeno lo ${pc0(MEZZORA)}`, vale: (c) => sopra(c.mezzora, MEZZORA), esito: dopoLaMezzora },
    { nome: `prima mezz'ora giù di almeno lo ${pc0(MEZZORA)}`, vale: (c) => sotto(c.mezzora, -MEZZORA), esito: dopoLaMezzora },
    { nome: `${mercato} su di almeno lo ${pc0(MERCATO)}`, vale: (c) => sopra(c.mercato, MERCATO) },
    { nome: `${mercato} giù di almeno lo ${pc0(MERCATO)}`, vale: (c) => sotto(c.mercato, -MERCATO) },
    { nome: "almeno una notizia specifica nella notte", vale: (c) => (c.notizie === null ? null : c.notizie.n > 0) },
    { nome: "almeno una notizia di tono negativo nella notte", vale: (c) => (c.notizie === null ? null : c.notizie.negative > 0) },
  ];
}

export interface Riga {
  nome: string;
  casi: number;
  su: number;
  giu: number;
  /** le stesse quote su tutti i casi in cui l'indizio si può guardare */
  solitoSu: number;
  solitoGiu: number;
  ripeteSu: boolean;
  ripeteGiu: boolean;
  /** true: l'esito è misurato dalla fine della prima mezz'ora */
  dallaMezzora: boolean;
}

const quota = (xs: Caso[], esito: Esito, k: "su" | "giu") => (xs.length ? xs.filter((c) => esito(c)![k]).length / xs.length : 0);

export function rigaIndizio(ind: Indizio, casi: Caso[], esitoDiSempre: Esito): Riga | null {
  const esito = ind.esito ?? esitoDiSempre;
  const misurabili = casi.filter((c) => ind.vale(c) !== null && esito(c) !== null);
  const con = misurabili.filter((c) => ind.vale(c) === true);
  if (!con.length) return null;
  const giorni = [...new Set(misurabili.map((c) => c.giorno))].sort();
  const meta = giorni[Math.floor(giorni.length / 2)]!;
  const meta1 = misurabili.filter((c) => c.giorno < meta);
  const meta2 = misurabili.filter((c) => c.giorno >= meta);
  const ripete = (k: "su" | "giu") => {
    const scarti = [meta1, meta2].map((parte) => {
      const conParte = parte.filter((c) => ind.vale(c) === true);
      return conParte.length < CASI_PER_META ? 0 : quota(conParte, esito, k) - quota(parte, esito, k);
    });
    return scarti.every((x) => x >= RIPETE) || scarti.every((x) => x <= -RIPETE);
  };
  return {
    nome: ind.nome,
    casi: con.length,
    su: quota(con, esito, "su"),
    giu: quota(con, esito, "giu"),
    solitoSu: quota(misurabili, esito, "su"),
    solitoGiu: quota(misurabili, esito, "giu"),
    ripeteSu: ripete("su"),
    ripeteGiu: ripete("giu"),
    dallaMezzora: ind.esito === dopoLaMezzora,
  };
}

// ───────────────────────────── il testo

const n1 = new Intl.NumberFormat("it-IT", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const mossa = (x: number) => `${x >= 0 ? "+" : "−"}${n1.format(Math.abs(x) * 100)}%`;
const pc = (x: number) => `${Math.round(x * 100)}%`;
const giornoCorto = (g: string) => `${Number(g.slice(8, 10))}/${Number(g.slice(5, 7))}`;
const migliaia = (n: number) => new Intl.NumberFormat("it-IT").format(n);

export interface ParteDesk {
  nome: string;
  borsa: Borsa;
  fuso: string;
  casi: Caso[];
  /** i giorni della prova guardati (quelli col registro e coi minuti) */
  giorniProva: string[];
  occasioni: Occasione[];
  /** come si misura l'esito negli indizi: quale soglia prima (coi minuti) o le soglie toccate (coi prezzi di fine giornata) */
  esito: Esito;
  /** note sui dati, già in parole */
  note: string[];
  /** l'apertura della seduta, in minuti nel fuso della borsa: serve a dire quante soglie arrivano nella prima mezz'ora */
  apertura?: number;
}

function rigaInParole(r: Riga): string {
  const poi = r.dallaMezzora ? "poi " : "";
  const pochi = r.casi < POCHI_CASI ? ", pochi" : "";
  const su = `${poi}+1% nel ${pc(r.su)}${r.ripeteSu ? " ✓" : ""} (di solito ${pc(r.solitoSu)})`;
  const giu = `${poi}−1% nel ${pc(r.giu)}${r.ripeteGiu ? " ✓" : ""} (di solito ${pc(r.solitoGiu)})`;
  return `  • ${r.nome} (${migliaia(r.casi)} ${r.casi === 1 ? "caso" : "casi"}${pochi}): ${su}, ${giu}`;
}

function testoDesk(p: ParteDesk): string[] {
  const righe: string[] = [`━━━ ${p.nome.toUpperCase()} ━━━`, ""];
  // la prova
  const [primo, ultimo] = [p.giorniProva[0], p.giorniProva.at(-1)];
  if (!primo || !ultimo) righe.push("LA PROVA: nel periodo non ci sono giornate della prova coi minuti salvati.");
  else {
    const long = p.occasioni.filter((o) => o.verso === "long").length;
    const prese = p.occasioni.filter((o) => o.perche === "presa").length;
    righe.push(`LA PROVA: ${p.giorniProva.length} ${p.giorniProva.length === 1 ? "giornata" : "giornate"} (${giornoCorto(primo)}–${giornoCorto(ultimo)}).`);
    righe.push(`Occasioni: ${migliaia(p.occasioni.length)} (${migliaia(long)} long, ${migliaia(p.occasioni.length - long)} short). Prese dalla prova: ${prese}.`);
    const mancate = p.occasioni.filter((o) => o.perche !== "presa");
    if (mancate.length) {
      righe.push("Le mancate, perché:");
      const conti = Object.keys(PERCHE)
        .map((k) => [k, mancate.filter((o) => o.perche === k).length] as const)
        .filter(([, n]) => n > 0)
        .sort((x, y) => y[1] - x[1]);
      for (const [k, n] of conti) righe.push(`  ${String(n).padStart(5)}  ${PERCHE[k as keyof typeof PERCHE]}`);
      if (p.apertura !== undefined) {
        const presto = mancate.filter((o) => {
          const quando = o.verso === "long" ? o.caso.quandoSu : o.caso.quandoGiu;
          return quando !== null && quando < +istante(o.caso.giorno, p.apertura! + MEZZORA_MIN, p.fuso);
        }).length;
        righe.push(`Quando è arrivata la soglia, tra le mancate: ${migliaia(presto)} nella prima mezz'ora, ${migliaia(mancate.length - presto)} dopo.`);
      }
      righe.push("Le 10 più grandi tra le mancate (ora della borsa):");
      const mercato = p.borsa === "MILANO" ? "Wall Street ieri sera" : "mercato";
      for (const o of [...mancate].sort((x, y) => y.quanto - x.quanto).slice(0, 10)) {
        const c = o.caso;
        const quando = o.verso === "long" ? c.quandoSu : c.quandoGiu;
        const indizi = [
          `ieri ${c.ieri === null ? "n.d." : mossa(c.ieri)}`,
          `salto ${c.salto === null ? "n.d." : mossa(c.salto)}`,
          `mezz'ora ${c.mezzora === null ? "n.d." : mossa(c.mezzora)}`,
          `${mercato} ${c.mercato === null ? "n.d." : mossa(c.mercato)}`,
          `notizie ${c.notizie === null ? "n.d." : c.notizie.n ? `${c.notizie.n}${c.notizie.negative ? ` (${c.notizie.negative} negative)` : ""}` : "nessuna"}`,
        ];
        const dove = `${giornoCorto(c.giorno)} ${c.titolo}`.padEnd(16);
        righe.push(`  ${dove} ${o.verso.padEnd(5)} ${mossa(o.verso === "long" ? c.massimo : c.minimo).padStart(6)}${quando ? ` (soglia alle ${oraLocale(quando, p.fuso)})` : ""}`);
        righe.push(`      ${indizi.join(" · ")} → ${PERCHE_CORTO[o.perche as keyof typeof PERCHE_CORTO]}`);
      }
    }
  }
  // gli indizi
  righe.push("");
  const giorni = [...new Set(p.casi.map((c) => c.giorno))].sort();
  if (!giorni.length) righe.push("GLI INDIZI: nel periodo non ci sono prezzi.");
  else {
    const conMinuti = p.esito === primaSoglia;
    righe.push(`GLI INDIZI: ${giorni.length} giornate (${giornoCorto(giorni[0]!)}–${giornoCorto(giorni.at(-1)!)}), ${migliaia(p.casi.length)} casi (un titolo in un giorno).`);
    righe.push(
      conMinuti
        ? "Esito: quale soglia arriva prima dall'apertura, +1% o −1%, entro la chiusura del desk."
        : "Esito: se dall'apertura tocca +1% e se tocca −1% (coi prezzi di fine giornata non si vede quale prima).",
    );
    for (const ind of indiziDi(p.borsa)) {
      const r = rigaIndizio(ind, p.casi, p.esito);
      if (r) righe.push(rigaInParole(r));
      else if (ind.nome.includes("notizia") && p.casi.every((c) => c.notizie === null)) {
        if (ind.nome.startsWith("almeno una notizia specifica")) {
          righe.push(
            p.borsa === "MILANO"
              ? "  • notizie: la fonte non le dà per i titoli di Milano (risponde «simbolo non trovato»)."
              : "  • notizie: questa volta non ci sono (vedi le note qui sotto).",
          );
        }
      } else righe.push(`  • ${ind.nome}: nessun caso.`);
    }
  }
  if (p.note.length) righe.push("", ...p.note.map((n) => `Nota: ${n}`));
  return righe;
}

export function testoOccasioni(parti: ParteDesk[], fino: string): string {
  return [
    `OCCASIONI MANCATE E INDIZI — fino al ${giornoCorto(fino)} — SIMULAZIONE, solo fatti`,
    "",
    `Occasione: un titolo della lista che dall'apertura arriva a +1% (long) o a −1% (short) prima della chiusura del desk.`,
    "Le regole e la strategia non sono state toccate.",
    "",
    ...parti.flatMap((p) => [...testoDesk(p), ""]),
    "✓ = la differenza dal solito (almeno 5 punti) c'è, nello stesso verso, in tutte e due le metà del periodo.",
    "«pochi» = meno di 30 casi: può essere un caso.",
    "Indizi: ieri e salto rispetto alla chiusura di ieri; vicino al massimo/minimo = nel quinto più alto/basso della giornata di ieri;",
    "prima mezz'ora = dai primi 30 minuti, e l'esito da lì in poi; notizia specifica = la fonte la collega al massimo a 3 titoli.",
    "È una simulazione sul passato: dice cosa è successo, non cosa succederà.",
  ].join("\n");
}

// ───────────────────────────── i dati dal computer e dalla fonte

/** La fonte EODHD con la chiave già salvata, oppure null (allora si fa senza prezzi di fine giornata e senza notizie). */
export function fonteEodhd(casa: string): FonteEodhd | null {
  for (const dove of [casa, join(homedir(), ".desk-trading")]) {
    try {
      if (fonteIndicata(dove)?.chiave !== "eodhd") continue;
    } catch {
      continue;
    }
    const chiave = leggiChiaveFonte(fileSegreti(dove)) || chiaveDelDeskDiSempre("eodhd", dove);
    if (chiaveCredibile(chiave)) return new FonteEodhd(chiave);
  }
  return null;
}

async function aGruppi<T, R>(xs: T[], quanti: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const fuori = new Array<R>(xs.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(quanti, xs.length) }, async () => {
      while (i < xs.length) {
        const k = i++;
        fuori[k] = await f(xs[k]!);
      }
    }),
  );
  return fuori;
}

/** Le notizie si tengono sul computer, ridotte: alla volta dopo si chiedono solo gli ultimi giorni. */
async function notizieDi(fonte: FonteEodhd, casa: string, titolo: string, da: string, a: string): Promise<Notizia[]> {
  const cartella = join(casa, "notizie");
  const file = join(cartella, `${titolo}.json`);
  let tenute: { fino: string; notizie: Notizia[] } | null = null;
  try {
    tenute = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { fino: string; notizie: Notizia[] }) : null;
  } catch {
    tenute = null;
  }
  const dal = tenute?.fino && tenute.fino > da ? aggiungiGiorni(tenute.fino, -1) : da;
  const nuove = await fonte.notizie(titolo, dal, a);
  const tutte = new Map<string, Notizia>();
  for (const x of [...(tenute?.notizie ?? []), ...nuove]) tutte.set(`${x.t}|${x.simboli.join(",")}`, x);
  const notizie = [...tutte.values()].filter((x) => giornoLocale(x.t, "UTC") >= aggiungiGiorni(da, -1)).sort((x, y) => x.t - y.t);
  mkdirSync(cartella, { recursive: true });
  writeFileSync(file, JSON.stringify({ fino: a, notizie }));
  return notizie;
}

if (import.meta.main) {
  const senzaEmail = process.argv.includes("--senza-email");
  const adesso = Date.now();
  const scrivi = (riga: string) => console.error(riga);

  const preparati: { d: ReturnType<typeof deskDiCasa>[number]; dati: DatiDesk; note: string[] }[] = [];
  for (const d of deskDiCasa()) {
    let regole: ReturnType<typeof leggiRegole>;
    try {
      regole = leggiRegole(readFileSync(d.regole, "utf8"));
    } catch {
      scrivi(`${d.nome}: le sue regole non si leggono (${d.regole}): questo desk lo salto.`);
      continue;
    }
    const orari = regole.orari;
    const a = ultimaSeduta(regole, adesso);
    const da = aggiungiGiorni(a, -GIORNI_STORICO);
    const note: string[] = [];
    scrivi(`${d.nome}: leggo i minuti salvati di ${regole.titoli.length} titoli…`);
    const minuti = new Map<string, Seduta[]>();
    for (const titolo of regole.titoli) minuti.set(titolo, sedute(barreDi(d, titolo, [aggiungiGiorni(da, -10), a], orari.fuso), orari));
    const ufficiali = new Map<string, Giornaliera[]>();
    const notizie = new Map<string, Notizia[]>();
    const fonte = fonteEodhd(d.casa);
    if (!fonte) note.push("la fonte dei prezzi (EODHD) non è indicata o manca la chiave: niente prezzi di fine giornata né notizie.");
    else if (orari.borsa === "MILANO") {
      scrivi(`${d.nome}: chiedo alla fonte i prezzi di fine giornata…`);
      let falliti = 0;
      await aGruppi(regole.titoli, 4, async (titolo) => {
        try {
          ufficiali.set(titolo, await fonte.giornaliere(titolo, aggiungiGiorni(da, -10), a));
        } catch {
          falliti++;
        }
      });
      note.push("i minuti di Milano vengono da Cboe Europe (solo una parte degli scambi): le soglie si misurano su quelli.");
      if (falliti === regole.titoli.length) {
        note.push(
          "la fonte non ha lo storico di Milano, né al minuto né di fine giornata (per i titoli .MI risponde «non trovato»): gli indizi di Milano si contano solo sulle giornate coi minuti salvati dalla prova, cioè pochi giorni.",
        );
      } else {
        if (falliti) note.push(`per ${falliti} titoli la fonte non ha dato i prezzi di fine giornata: lì valgono solo i giorni coi minuti.`);
        note.push("lo storico al minuto di Milano la fonte non ce l'ha: fuori dalla prova si usano i prezzi ufficiali di fine giornata.");
      }
    } else {
      scrivi(`${d.nome}: chiedo alla fonte le notizie (la prima volta ci vuole qualche minuto)…`);
      let falliti = 0;
      await aGruppi(regole.titoli, 4, async (titolo) => {
        try {
          notizie.set(titolo, await notizieDi(fonte, d.casa, titolo, da, a));
        } catch (e) {
          falliti++;
          if (!(e instanceof ErroreFonte)) throw e;
        }
      });
      if (falliti) note.push(`per ${falliti} titoli la fonte non ha dato le notizie: lì l'indizio non c'è.`);
    }
    const giorniConMinuti = new Set([...minuti.values()].flatMap((s) => s.map((x) => x.giorno)).filter((g) => g >= da && g <= a));
    if (orari.borsa !== "MILANO" && giorniConMinuti.size < 40) {
      note.push(`coi minuti salvati ci sono solo ${giorniConMinuti.size} giornate negli ultimi tre mesi: «bun run nasdaq scarica» prende lo storico al minuto dei titoli americani.`);
    }
    preparati.push({ d, dati: { id: d.id, nome: d.nome, orari, titoli: regole.titoli, minuti, ufficiali, notizie, da, a }, note });
  }

  const nasdaq = preparati.find((x) => x.dati.orari.borsa !== "MILANO");
  const wallStreet = nasdaq ? wallStreetDopoMilano(nasdaq.dati.minuti) : null;
  const parti: ParteDesk[] = [];
  for (const { d, dati, note } of preparati) {
    scrivi(`${d.nome}: conto…`);
    const casi = casiDelDesk(dati);
    conMercato(casi, dati.orari.borsa, wallStreet);
    const cartellaEventi = dirEventi(ambienteDi("replay", "automatica", d.casa));
    const giorniProva = new Map<string, GiornoProva>();
    const conMinuti = new Set(casi.filter((c) => c.conMinuti).map((c) => c.giorno));
    for (const g of giorniRegistrati(cartellaEventi)) {
      if (g < dati.da || g > dati.a || !conMinuti.has(g)) continue;
      const eventi = leggiEventi(cartellaEventi, g);
      if (eventi.length) giorniProva.set(g, giornoProva(eventi, +istante(g, dati.orari.apertura, dati.orari.fuso)));
    }
    parti.push({
      nome: d.nome,
      borsa: dati.orari.borsa,
      fuso: dati.orari.fuso,
      casi,
      giorniProva: [...giorniProva.keys()].sort(),
      occasioni: occasioniDellaProva(casi, giorniProva),
      // Coi soli minuti si sa quale soglia arriva prima; se ci sono giornate coi soli prezzi di fine giornata, no.
      esito: casi.every((c) => c.conMinuti) ? primaSoglia : toccate,
      apertura: dati.orari.apertura,
      note,
    });
  }

  const fino = preparati.map((x) => x.dati.a).sort().at(-1) ?? giornoLocale(adesso, "Europe/Rome");
  const testo = testoOccasioni(parti, fino);
  console.log(testo);
  const casa = preparati[0]?.d.casa ?? join(homedir(), ".desk-trading");
  const file = join(casa, "occasioni.txt");
  mkdirSync(casa, { recursive: true });
  writeFileSync(file, `${testo}\n`);
  console.error(`\nIl testo è anche in ${file}.`);
  if (!senzaEmail) {
    const { leggiPosta } = await import("../src/sito.ts");
    const { Postino, ErrorePosta } = await import("../src/posta.ts");
    try {
      const partita = await new Postino(() => leggiPosta(), "Europe/Rome").manda(`Occasioni mancate e indizi · Milano e Nasdaq · fino al ${giornoCorto(fino)}`, testo);
      console.error(partita ? "Email mandata, all'indirizzo dell'email del sito." : "L'email del sito non è preparata: «bun run sito email» la prepara. Il testo è qui sopra.");
    } catch (e) {
      console.error(`L'email non è partita: ${e instanceof ErrorePosta ? e.message : "errore imprevisto"}. Il testo è qui sopra.`);
    }
  }
}
