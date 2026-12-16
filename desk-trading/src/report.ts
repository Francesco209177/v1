// Il report di fine giornata. Finita la giornata di un desk, rigioca i prezzi di quel giorno con la strategia del desk e
// con tutte le voci del menu (gli ingressi e le uscite dello studio e di «bun ricerca/metti.ts», solo long, solo short e
// insieme), e mette in fila i numeri: com'è andata la prova, che cosa ha fatto il mercato, come sarebbero andate le
// altre. Sono numeri col senno di poi, non consigli: il report non cambia niente e non sceglie niente. Il bot del sito
// lo manda su Telegram e il sito lo mostra giorno per giorno.
//
//   bun run report milano                     l'ultima seduta finita del desk di Milano
//   bun run report nasdaq                     lo stesso per il Nasdaq
//   bun run report nasdaq 2026-12-11 …        quei giorni
//
// I report restano sul PC, in ~/.desk-trading/report/ (~/.desk-trading-nasdaq/report/): dentro ci sono solo risultati,
// nessun prezzo. Il motore è quello dello studio (ricerca/studio.ts): stesse mosse del desk, stessi limiti di REGOLE.md,
// e a ogni operazione si toglie la stessa stima minima dei costi.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { INGRESSI, USCITE } from "../ricerca/candidate.ts";
import { COSTO_PER_OPERAZIONE, conta, type Gruppo, gruppoDi, inOrdine, minutiDellUscita, type Quadro, studiaTitolo, vuoti } from "../ricerca/studio.ts";
import { borsaChiusa } from "./calendario.ts";
import { valoreDi } from "./controllore.ts";
import { usaPosizione } from "./espressioni.ts";
import { sedutaPrima } from "./fonte.ts";
import { aggiungiGiorni, giornoLocale, istante, lunediDi, minutiLocali } from "./orologio.ts";
import { ambienteDi, dirBarreOggi } from "./percorsi.ts";
import { validaBarre } from "./prezzi.ts";
import { leggiRegole, type Regole } from "./regole.ts";
import { MODI, type Scelta, type StrategiaGiorno, sceltaDi } from "./strategia.ts";
import type { Barra } from "./tipi.ts";

/** Il report si fa un po' dopo la chiusura del desk: intanto il desk chiude tutto e scrive la pagella. */
export const DOPO_CHIUSURA_MIN = 10;
/** Quante giornate della prova si recuperano all'indietro, se il report non c'è. */
export const GIORNI_INDIETRO = 10;
/** Nelle classifiche contano solo le prove con almeno tante operazioni: una prova con un'operazione sola è un caso. */
export const OPERAZIONI_MINIME = 3;

/** Tutte le voci del menu, sempre nello stesso ordine: ingresso, poi uscita, poi solo long, solo short, insieme. */
export const PROVE: Scelta[] = INGRESSI.flatMap((i) => USCITE.flatMap((u) => MODI.map((modo) => ({ ingresso: i.nome, uscita: u.codice, modo }))));
const indiceDi = (s: Scelta) => PROVE.findIndex((p) => p.ingresso === s.ingresso && p.uscita === s.uscita && p.modo === s.modo);

/** [operazioni, vinte, netto, minuti dentro in media] */
export type Numeri = [number, number, number, number];

export interface ReportPieno {
  v: 1;
  desk: string;
  giorno: string;
  /** quando è stato fatto */
  fatto: number;
  vuoto?: undefined;
  /** i titoli con i prezzi di quel giorno, su quanti ne segue il desk */
  titoli: number;
  tutti: number;
  capitale: number;
  posizioni: number;
  /** la stima minima dei costi tolta a ogni operazione */
  costo: number;
  /** di quanto si sono mossi i titoli dall'apertura alla chiusura, in percento */
  mercato: { media: number; saliti: number; scesi: number } | null;
  /**
   * Le regole che c'erano nel file quando è stato fatto il report, rifatte allo stesso modo delle altre. «delGiorno»:
   * il report è stato fatto quel giorno, prima che le regole si potessero cambiare, quindi sono proprio quelle del giorno.
   */
  regole: { scelta: Scelta | null; nomi: string[]; rifatte: boolean; delGiorno: boolean; numeri: Numeri };
  /** una riga per ogni voce di PROVE, nello stesso ordine */
  prove: Numeri[];
}

export interface ReportVuoto {
  v: 1;
  desk: string;
  giorno: string;
  fatto: number;
  /** perché non c'è niente da contare */
  vuoto: string;
}

export type ReportGiorno = ReportPieno | ReportVuoto;

/** Quello che serve del desk: dove stanno le sue cose. */
export interface DeskReport {
  id: string;
  nome: string;
  valuta: string;
  casa: string;
  barre: string;
  regole: string;
}

// ───────────────────────────── i file

export const cartellaReport = (casa: string) => join(casa, "report");
const fileReport = (casa: string, giorno: string) => join(cartellaReport(casa), `${giorno}.json`);
const GIORNO = /^\d{4}-\d{2}-\d{2}$/;

export function giorniConReport(casa: string): string[] {
  const dir = cartellaReport(casa);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => GIORNO.test(f.replace(/\.json$/, "")) && f.endsWith(".json"))
    .map((f) => f.replace(/\.json$/, ""))
    .sort();
}

export function leggiReport(casa: string, giorno: string): ReportGiorno | null {
  try {
    const r = JSON.parse(readFileSync(fileReport(casa, giorno), "utf8")) as ReportGiorno;
    if (r?.v !== 1 || r.giorno !== giorno) return null;
    if (!r.vuoto && (!Array.isArray((r as ReportPieno).prove) || (r as ReportPieno).prove.length !== PROVE.length)) return null;
    return r;
  } catch {
    return null;
  }
}

export function salvaReport(casa: string, r: ReportGiorno): void {
  mkdirSync(cartellaReport(casa), { recursive: true });
  const file = fileReport(casa, r.giorno);
  writeFileSync(`${file}.tmp`, JSON.stringify(r));
  renameSync(`${file}.tmp`, file);
}

// ───────────────────────────── il calcolo

/**
 * Le barre di un titolo per quei giorni, più due sedute prima (servono alle medie e alla «chiusura di ieri»): quelle
 * salvate, settimana per settimana, e quelle di oggi che la prova o il desk tengono da parte.
 */
export function barreDi(d: Pick<DeskReport, "casa" | "barre">, titolo: string, giorni: string[], fuso: string): Barra[] {
  const primo = giorni[0]!;
  const ultimo = giorni.at(-1)!;
  const tutte: Barra[] = [];
  for (let lunedi = lunediDi(aggiungiGiorni(primo, -14)); lunedi <= ultimo; lunedi = aggiungiGiorni(lunedi, 7)) {
    const file = join(d.barre, lunedi, `${titolo}.json`);
    if (!existsSync(file)) continue;
    try {
      tutte.push(...validaBarre(JSON.parse(readFileSync(file, "utf8")), titolo));
    } catch {
      // un file rovinato: quella settimana manca
    }
  }
  for (const a of [ambienteDi("replay", "automatica", d.casa), ambienteDi("vivo", "", d.casa)]) {
    const file = join(dirBarreOggi(a), `${titolo}.json`);
    if (!existsSync(file)) continue;
    try {
      const letto = JSON.parse(readFileSync(file, "utf8")) as { giorno?: string; barre?: unknown };
      if (letto.giorno && giorni.includes(letto.giorno)) tutte.push(...validaBarre(letto.barre, titolo));
    } catch {
      // scritto a metà proprio adesso
    }
  }
  return validaBarre(tutte, titolo).filter((b) => giornoLocale(b.t, fuso) <= ultimo);
}

const cent = (x: number) => Math.round(x * 100) / 100;

/** Rigioca quei giorni con le regole del file e con tutte le voci del menu. Un report per giorno, anche vuoto. */
export function calcolaReport(d: DeskReport, giorni: string[], adesso = Date.now()): ReportGiorno[] {
  const ordinati = [...new Set(giorni)].filter((g) => GIORNO.test(g)).sort();
  if (!ordinati.length) return [];
  const testo = readFileSync(d.regole, "utf8");
  const regole: Regole = leggiRegole(testo);
  const { fuso } = regole.orari;
  const base = regole.limiti.capitale;
  const q: Quadro = {
    regole,
    giorni: ordinati,
    indiceGiorno: new Map(ordinati.map((g, i) => [g, i])),
    costo: valoreDi(regole.limiti.costoOperazione, base),
    peso: valoreDi(regole.limiti.pesoPosizione, base),
    mossaPrima: [],
    mossaSeconda: [],
  };
  const attuali: Gruppo[] = regole.regole.map((r) => ({
    nome: r.nome,
    verso: r.verso,
    ingresso: r.ingresso,
    uscite: [{ stop: r.stop, obiettivo: r.obiettivo, minuti: minutiDellUscita(r.uscita), se: r.uscita !== null && !usaPosizione(r.uscita) ? r.uscita : null }],
    segnali: vuoti(1, true),
  }));
  const rifatte = !regole.regole.some((r) => r.uscita !== null && usaPosizione(r.uscita) && minutiDellUscita(r.uscita) === null);
  const coppie = INGRESSI.map((i) => [gruppoDi(i.nome, "long", i.long, USCITE), gruppoDi(i.nome, "short", i.short, USCITE)]);
  const tutti = [...attuali, ...coppie.flat()];

  const conPrezzi = ordinati.map(() => 0);
  const mosse: number[][] = ordinati.map(() => []);
  regole.titoli.forEach((titolo, n) => {
    const barre = barreDi(d, titolo, ordinati, fuso);
    const perGiorno = new Map<string, Barra[]>();
    for (const b of barre) {
      const g = giornoLocale(b.t, fuso);
      if (!q.indiceGiorno.has(g)) continue;
      if (!perGiorno.has(g)) perGiorno.set(g, []);
      perGiorno.get(g)!.push(b);
    }
    for (const [g, dentro] of perGiorno) {
      const i = q.indiceGiorno.get(g)!;
      conPrezzi[i]!++;
      const mossa = dentro.at(-1)!.c / dentro[0]!.o - 1;
      if (Number.isFinite(mossa)) mosse[i]!.push(mossa * 100);
    }
    studiaTitolo(q, n, barre, tutti);
  });

  const numeri = (c: ReturnType<typeof conta>, g: number): Numeri => {
    const o = c.operazioniPerGiorno[g]!;
    return [o, c.vintePerGiorno[g]!, cent(c.nettoPerGiorno[g]!), o ? Math.round(c.minutiPerGiorno[g]! / o) : 0];
  };
  const adessoConto = conta(attuali, inOrdine(attuali), attuali.map((_, p) => p), 0, q);
  const conti = coppie.flatMap((coppia) => {
    const ordine = inOrdine(coppia);
    return USCITE.flatMap((_, k) => MODI.map((modo) => conta(coppia, ordine, modo === "long" ? [0] : modo === "short" ? [1] : [0, 1], k, q)));
  });
  const scelta = sceltaDi(testo);
  const nomi = regole.regole.map((r) => r.nome);
  return ordinati.map((giorno, g): ReportGiorno => {
    if (!conPrezzi[g]) return { v: 1, desk: d.id, giorno, fatto: adesso, vuoto: "non ci sono i prezzi di quel giorno" };
    const m = mosse[g]!;
    return {
      v: 1,
      desk: d.id,
      giorno,
      fatto: adesso,
      titoli: conPrezzi[g]!,
      tutti: regole.titoli.length,
      capitale: base,
      posizioni: regole.limiti.posizioniAperte,
      costo: cent(q.peso * COSTO_PER_OPERAZIONE),
      mercato: m.length ? { media: Math.round((m.reduce((s, x) => s + x, 0) / m.length) * 100) / 100, saliti: m.filter((x) => x > 0).length, scesi: m.filter((x) => x < 0).length } : null,
      // Le regole si cambiano solo fuori dall'orario del desk, cioè da un'ora dopo la chiusura.
      regole: { scelta, nomi, rifatte, delGiorno: adesso >= +istante(giorno, (regole.orari.note ?? regole.orari.apertura) - 5, fuso) && adesso < +istante(giorno, regole.orari.chiusura + 60, fuso), numeri: numeri(adessoConto, g) },
      prove: conti.map((c) => numeri(c, g)),
    };
  });
}

/**
 * L'ultima seduta finita del desk, guardando il suo orario: oggi se oggi la borsa è aperta e il desk ha finito da
 * qualche minuto; altrimenti la seduta prima.
 */
export function ultimaSeduta(regole: Pick<Regole, "orari">, adesso: number): string {
  const { fuso, borsa, chiusura } = regole.orari;
  const oggi = giornoLocale(adesso, fuso);
  if (!borsaChiusa(oggi, borsa) && minutiLocali(adesso, fuso) >= chiusura + DOPO_CHIUSURA_MIN) return oggi;
  return sedutaPrima(oggi, borsa);
}

// ───────────────────────────── la sintesi: quello che va sul sito e su Telegram

export interface ProvaSintesi extends Scelta {
  o: number;
  v: number;
  n: number;
  m: number;
}

export interface SintesiReport {
  giorno: string;
  fatto: number;
  vuoto: string | null;
  titoli: number;
  tutti: number;
  costo: number;
  mercato: ReportPieno["mercato"];
  /** quante prove in tutto, quante hanno fatto almeno un'operazione, quante hanno chiuso sopra zero al netto */
  prove: number;
  operano: number;
  sopra: number;
  /**
   * La strategia del desk quel giorno, rifatta come le altre. «menu»: una voce del menu, presa dalla sua riga;
   * «regole»: le regole del file, rifatte quel giorno stesso; «adesso»: le regole del file, ma il report è stato fatto
   * dopo, e quel giorno potevano essere altre.
   */
  tua: { scelta: Scelta | null; nomi: string[]; come: "menu" | "regole" | "adesso"; rifatte: boolean; o: number; v: number; n: number; m: number } & Confronto | null;
  migliori: ProvaSintesi[];
  peggiori: ProvaSintesi[];
  /** ogni uscita in media su tutti gli ingressi e i versi: quante sopra zero su quante hanno operato, netto medio, minuti */
  uscite: { codice: string; sopra: number; su: number; n: number; m: number }[];
  /** tutti i giorni dei report fino a questo compreso; null se è il primo */
  storia: {
    giorni: number;
    dal: string;
    /** la strategia di ogni giorno, rifatta e sommata */
    tua: ({ n: number } & Confronto) | null;
    /** la strategia di questo giorno, se fosse stata la stessa in tutti i giorni */
    stessa: ({ scelta: Scelta; n: number; o: number } & Confronto) | null;
    migliori: (Scelta & { n: number; o: number })[];
  } | null;
}

const sintesiProva = (i: number, x: Numeri): ProvaSintesi => ({ ...PROVE[i]!, o: x[0], v: x[1], n: x[2], m: x[3] });

/**
 * Il confronto con le voci del menu: tra quelle che hanno fatto almeno un'operazione («su»), quante hanno chiuso meglio
 * di quel netto, con un centesimo di margine. Chi non ha operato non conta: stare fermi non è una strategia da confrontare.
 */
export interface Confronto {
  meglio: number;
  su: number;
}
const confronto = (righe: { n: number; o: number }[], n: number): Confronto => {
  const operano = righe.filter((x) => x.o > 0);
  return { meglio: operano.filter((x) => x.n > n + 0.005).length, su: operano.length };
};

function tuaDi(r: ReportPieno, quel?: StrategiaGiorno): NonNullable<SintesiReport["tua"]> | null {
  const stessoGiorno = r.regole.delGiorno;
  const scelta = quel ? quel.scelta : stessoGiorno ? r.regole.scelta : null;
  const righe = r.prove.map((x) => ({ n: x[2], o: x[0] }));
  if (scelta && indiceDi(scelta) >= 0) {
    const x = r.prove[indiceDi(scelta)]!;
    return { scelta, nomi: quel?.nomi ?? r.regole.nomi, come: "menu", rifatte: true, o: x[0], v: x[1], n: x[2], m: x[3], ...confronto(righe, x[2]) };
  }
  if (quel && !stessoGiorno) return null;
  const x = r.regole.numeri;
  return { scelta: r.regole.scelta, nomi: r.regole.nomi, come: stessoGiorno ? "regole" : "adesso", rifatte: r.regole.rifatte, o: x[0], v: x[1], n: x[2], m: x[3], ...confronto(righe, x[2]) };
}

/** I numeri di un giorno messi in fila, con accanto quelli di tutti i giorni dei report fino a quello. */
export function sintesiReport(r: ReportGiorno, prima: ReportGiorno[] = [], strategiaDi: (giorno: string) => StrategiaGiorno | undefined = () => undefined): SintesiReport {
  const vuota = { titoli: 0, tutti: 0, costo: 0, mercato: null, prove: PROVE.length, operano: 0, sopra: 0, tua: null, migliori: [], peggiori: [], uscite: [], storia: null };
  if (r.vuoto !== undefined) return { giorno: r.giorno, fatto: r.fatto, vuoto: r.vuoto, ...vuota };
  const operano = r.prove.map((x, i) => ({ i, x })).filter((p) => p.x[0] > 0);
  const adatte = operano.filter((p) => p.x[0] >= OPERAZIONI_MINIME);
  const migliori = [...adatte].sort((a, b) => b.x[2] - a.x[2] || a.i - b.i).slice(0, 5);
  const peggiori = [...adatte].sort((a, b) => a.x[2] - b.x[2] || a.i - b.i).slice(0, 3);
  const uscite = USCITE.map((u) => {
    const sue = operano.filter((p) => PROVE[p.i]!.uscita === u.codice);
    const ops = sue.reduce((s, p) => s + p.x[0], 0);
    return {
      codice: u.codice,
      sopra: sue.filter((p) => p.x[2] > 0).length,
      su: sue.length,
      n: sue.length ? cent(sue.reduce((s, p) => s + p.x[2], 0) / sue.length) : 0,
      m: ops ? Math.round(sue.reduce((s, p) => s + p.x[3] * p.x[0], 0) / ops) : 0,
    };
  }).sort((a, b) => b.n - a.n);
  const tua = tuaDi(r, strategiaDi(r.giorno));

  // Tutti i giorni dei report fino a questo: le stesse prove, sommate.
  const giorni = [...prima.filter((p): p is ReportPieno => !p.vuoto && p.giorno < r.giorno && p.desk === r.desk), r].sort((a, b) => a.giorno.localeCompare(b.giorno));
  let storia: SintesiReport["storia"] = null;
  if (giorni.length > 1) {
    const somme = PROVE.map((_, i) => giorni.reduce((s, g) => s + g.prove[i]![2], 0));
    const operazioni = PROVE.map((_, i) => giorni.reduce((s, g) => s + g.prove[i]![0], 0));
    const tue = giorni.map((g) => tuaDi(g, strategiaDi(g.giorno)));
    const tuaTutta = tue.every((t) => t !== null) ? cent(tue.reduce((s, t) => s + t!.n, 0)) : null;
    const quale = tua?.scelta ? indiceDi(tua.scelta) : -1;
    const tutte = somme.map((n, i) => ({ n, o: operazioni[i]! }));
    storia = {
      giorni: giorni.length,
      dal: giorni[0]!.giorno,
      tua: tuaTutta === null ? null : { n: tuaTutta, ...confronto(tutte, tuaTutta) },
      stessa: quale >= 0 ? { scelta: PROVE[quale]!, n: cent(somme[quale]!), o: operazioni[quale]!, ...confronto(tutte, somme[quale]!) } : null,
      migliori: somme
        .map((n, i) => ({ i, n, o: operazioni[i]! }))
        .filter((p) => p.o >= OPERAZIONI_MINIME)
        .sort((a, b) => b.n - a.n || a.i - b.i)
        .slice(0, 5)
        .map((p) => ({ ...PROVE[p.i]!, n: cent(p.n), o: p.o })),
    };
  }
  return {
    giorno: r.giorno,
    fatto: r.fatto,
    vuoto: null,
    titoli: r.titoli,
    tutti: r.tutti,
    costo: r.costo,
    mercato: r.mercato,
    prove: PROVE.length,
    operano: operano.length,
    sopra: operano.filter((p) => p.x[2] > 0).length,
    tua,
    migliori: migliori.map((p) => sintesiProva(p.i, p.x)),
    peggiori: peggiori.map((p) => sintesiProva(p.i, p.x)),
    uscite,
    storia,
  };
}

// ───────────────────────────── il testo per Telegram

const n2 = new Intl.NumberFormat("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const soldi = (x: number, v: string) => `${x > 0.004 ? "+" : x < -0.004 ? "−" : ""}${n2.format(Math.abs(x))} ${v}`;
const pct = (x: number) => `${x > 0.004 ? "+" : x < -0.004 ? "−" : ""}${n2.format(Math.abs(x))}%`;
const giornoInParole = (g: string) => new Intl.DateTimeFormat("it-IT", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${g}T12:00:00Z`));
const giornoCorto = (g: string) => new Intl.DateTimeFormat("it-IT", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${g}T12:00:00Z`));
const MODO_CORTO: Record<string, string> = { long: "solo long", short: "solo short", insieme: "long e short" };
/** «segue-1.5 · D · long e short» */
export const sceltaCorta = (s: Scelta) => `${s.ingresso} · ${s.uscita} · ${MODO_CORTO[s.modo]}`;
const operazioni = (n: number) => `${n} ${n === 1 ? "operazione" : "operazioni"}`;
/** «hanno fatto meglio 12 delle 340 voci che hanno operato» */
const meglio = (c: Confronto) => `hanno fatto meglio ${c.meglio} ${c.su === 1 ? "dell'unica voce" : `delle ${c.su} voci`} che hanno operato`;

/** I conti veri della prova quel giorno, se ci sono. */
export interface ProvaDelGiorno {
  risultato: number;
  chiuse: number;
  vinte: number;
  patrimonio: number | null;
}

export function testoReport(nome: string, valuta: string, s: SintesiReport, prova: ProvaDelGiorno | null): string {
  const righe = [`📊 ${nome} · ${giornoInParole(s.giorno)} — report di fine giornata (SIMULAZIONE)`, ""];
  if (prova) {
    righe.push(`La prova: ${soldi(prova.risultato, valuta)} · ${prova.chiuse ? `${prova.vinte} vinte su ${prova.chiuse} chiuse` : "nessuna operazione chiusa"}${prova.patrimonio !== null ? ` · patrimonio ${n2.format(prova.patrimonio)} ${valuta}` : ""}`);
  } else righe.push("La prova: quel giorno non ha registrato niente.");
  if (s.vuoto) {
    righe.push("", `Le altre strategie non le posso rifare: ${s.vuoto}.`);
    return righe.join("\n");
  }
  if (s.tua) righe.push(`Strategia: ${s.tua.scelta ? sceltaCorta(s.tua.scelta) : `regole scritte a mano (${s.tua.nomi.join(", ")})`}${s.tua.come === "adesso" ? " (le regole di quando ho fatto il report)" : ""}`);
  if (s.mercato) righe.push(`Il mercato: in media ${pct(s.mercato.media)} dall'apertura alla chiusura (${s.mercato.saliti} titoli saliti, ${s.mercato.scesi} scesi${s.titoli < s.tutti ? `; prezzi per ${s.titoli} titoli su ${s.tutti}` : ""}).`);
  righe.push("", `Le voci del menu sugli stessi prezzi (${s.prove} prove, tolti ${n2.format(s.costo)} ${valuta} a operazione):`);
  righe.push(`• hanno operato ${s.operano}, sopra zero ${s.sopra}`);
  if (s.tua) {
    const t = s.tua;
    righe.push(`• la tua, rifatta allo stesso modo: ${soldi(t.n, valuta)} (${operazioni(t.o)}${t.o ? `, ${t.v} vinte` : ""}): ${meglio(t)}${t.rifatte ? "" : " (la sua uscita legata alla posizione qui non si rifà)"}`);
  }
  const riga = (p: ProvaSintesi) => `   ${sceltaCorta(p)}: ${soldi(p.n, valuta)} (${operazioni(p.o)})`;
  if (s.migliori.length) righe.push(`• le ${s.migliori.length === 1 ? "migliore" : `${Math.min(3, s.migliori.length)} migliori`} (almeno ${OPERAZIONI_MINIME} operazioni):`, ...s.migliori.slice(0, 3).map(riga));
  if (s.peggiori.length) righe.push(`• le ${s.peggiori.length === 1 ? "peggiore" : `${s.peggiori.length} peggiori`}:`, ...s.peggiori.map(riga));
  const uscite = s.uscite.filter((u) => u.su > 0);
  if (uscite.length) righe.push(`• le uscite che in media hanno reso di più: ${uscite.slice(0, 3).map((u) => `${u.codice} ${soldi(u.n, valuta)}`).join(", ")}`);
  if (s.storia) {
    const st = s.storia;
    righe.push("", `Dall'inizio dei report (${st.giorni} giornate, dal ${giornoCorto(st.dal)}):`);
    const uguali = st.tua && st.stessa && Math.abs(st.tua.n - st.stessa.n) < 0.005;
    if (st.tua) righe.push(`• ${uguali ? `la tua (${sceltaCorta(st.stessa!.scelta)}), rifatta` : "la strategia di ogni giorno, rifatta"}: ${soldi(st.tua.n, valuta)}: ${meglio(st.tua)}`);
    if (st.stessa && !uguali) righe.push(`• ${sceltaCorta(st.stessa.scelta)} in tutte le giornate: ${soldi(st.stessa.n, valuta)} (${operazioni(st.stessa.o)}): ${meglio(st.stessa)}`);
    if (st.migliori.length) righe.push("• le 3 migliori:", ...st.migliori.slice(0, 3).map((p) => `   ${sceltaCorta(p)}: ${soldi(p.n, valuta)} (${operazioni(p.o)})`));
  }
  righe.push(
    "",
    `Sono numeri col senno di poi: tra ${s.prove} prove qualcuna va bene per caso, e la prova vera può differire da quella rifatta (lì il gestore dice sì o no). Non è un consiglio: le regole le cambi solo tu.`,
    "Tutti i dettagli sul sito: /codice",
  );
  return righe.join("\n");
}

// ───────────────────────────── il report nel sito

export interface OpzioniReport {
  desk: DeskReport[];
  adesso: () => number;
  /** fa e salva i report di quei giorni. Nel programma vero è un processo a parte: il sito intanto va avanti. */
  calcola: (d: DeskReport, giorni: string[]) => Promise<void>;
  /** i giorni in cui la prova (o il desk) ha lavorato */
  giorniProva: (desk: string) => string[];
  /** i conti veri della prova quel giorno */
  prova: (desk: string, giorno: string) => ProvaDelGiorno | null;
  /** la strategia di quel giorno, dal registro del sito */
  strategiaDi: (desk: string, giorno: string) => StrategiaGiorno | undefined;
  /** dove si segna l'ultimo report mandato su Telegram, desk per desk */
  fileMandati: string;
  di?: (riga: string) => void;
}

/** Se un calcolo non riesce, si riprova dopo tanto. */
const RIPROVA_MS = 30 * 60_000;

/**
 * Il report di ogni desk, giorno per giorno: a ogni giro del sito guarda se manca quello dell'ultima seduta finita
 * (o di una delle giornate di prova prima), lo fa fare, e quando c'è dà il testo da mandare su Telegram, una volta sola.
 */
/** Un calcolo partito: di quale desk, quali giorni, se ha finito e com'è andato. */
interface Lavoro {
  desk: string;
  giorni: string[];
  finito: boolean;
  errore: string | null;
}

export class Reports {
  private lavoro: Lavoro | null = null;
  private riprova = new Map<string, number>();
  private sintesiFatte = new Map<string, { firma: string; s: SintesiReport }>();
  /** i report già letti: un file si rilegge solo se è cambiato */
  private letti = new Map<string, { firma: string; r: ReportGiorno | null }>();

  constructor(private o: OpzioniReport) {}

  private regole(d: DeskReport): Regole | null {
    try {
      return leggiRegole(readFileSync(d.regole, "utf8"));
    } catch {
      return null;
    }
  }

  /** true mentre un calcolo è in corso */
  get occupato(): boolean {
    return this.lavoro !== null && !this.lavoro.finito;
  }

  /** Le giornate di prova senza report, fino all'ultima seduta finita (al massimo le ultime GIORNI_INDIETRO). */
  mancanti(d: DeskReport, adesso = this.o.adesso()): string[] {
    const regole = this.regole(d);
    if (!regole) return [];
    const ultima = ultimaSeduta(regole, adesso);
    const fatti = new Set(giorniConReport(d.casa));
    return this.o
      .giorniProva(d.id)
      .filter((g) => g <= ultima)
      .slice(-GIORNI_INDIETRO)
      .filter((g) => !fatti.has(g) && (this.riprova.get(`${d.id}:${g}`) ?? 0) <= adesso);
  }

  /** Un giro: fa partire i report che mancano (uno alla volta) e restituisce i testi nuovi da mandare. */
  giro(): string[] {
    const adesso = this.o.adesso();
    if (this.occupato) return [];
    if (this.lavoro?.errore) {
      this.o.di?.(`Il report di ${this.lavoro.desk} non è riuscito (${this.lavoro.errore}): riprovo tra mezz'ora.`);
      for (const g of this.lavoro.giorni) this.riprova.set(`${this.lavoro.desk}:${g}`, adesso + RIPROVA_MS);
    }
    this.lavoro = null;
    for (const d of this.o.desk) {
      const giorni = this.mancanti(d, adesso);
      if (!giorni.length) continue;
      const lavoro: Lavoro = { desk: d.id, giorni, finito: false, errore: null };
      this.lavoro = lavoro;
      this.o.di?.(`Preparo il report di ${d.nome}: ${giorni.join(", ")}.`);
      this.o
        .calcola(d, giorni)
        .then(() => {
          // Un giorno che non ha prodotto il suo file non va rifatto a ogni giro.
          const fatti = new Set(giorniConReport(d.casa));
          const persi = giorni.filter((g) => !fatti.has(g));
          if (persi.length) lavoro.errore = `mancano ${persi.join(", ")}`;
        })
        .catch((e) => {
          lavoro.errore = e instanceof Error ? e.message : "errore imprevisto";
        })
        .finally(() => {
          lavoro.finito = true;
        });
      return [];
    }
    return this.daMandare(adesso);
  }

  /** Il report dell'ultima seduta finita di ogni desk, se c'è e se non è ancora partito. */
  private daMandare(adesso: number): string[] {
    let mandati: Record<string, string> = {};
    try {
      mandati = JSON.parse(readFileSync(this.o.fileMandati, "utf8")) as Record<string, string>;
    } catch {
      mandati = {};
    }
    const testi: string[] = [];
    for (const d of this.o.desk) {
      const regole = this.regole(d);
      if (!regole) continue;
      const ultima = ultimaSeduta(regole, adesso);
      if ((mandati[d.id] ?? "") >= ultima) continue;
      const s = this.sintesi(d.id, ultima);
      if (!s) continue;
      testi.push(testoReport(d.nome, d.valuta, s, this.o.prova(d.id, ultima)));
      mandati[d.id] = ultima;
      mkdirSync(dirname(this.o.fileMandati), { recursive: true });
      writeFileSync(`${this.o.fileMandati}.tmp`, JSON.stringify(mandati));
      renameSync(`${this.o.fileMandati}.tmp`, this.o.fileMandati);
    }
    return testi;
  }

  private leggi(casa: string, giorno: string): ReportGiorno | null {
    let firma = "";
    try {
      const st = statSync(join(cartellaReport(casa), `${giorno}.json`));
      firma = `${st.mtimeMs}:${st.size}`;
    } catch {
      return null;
    }
    const chiave = `${casa}/${giorno}`;
    const visto = this.letti.get(chiave);
    if (visto?.firma === firma) return visto.r;
    const r = leggiReport(casa, giorno);
    this.letti.set(chiave, { firma, r });
    return r;
  }

  /** I giorni con un report, per desk: se cambiano, il sito ripubblica i giorni passati. */
  firma(): string {
    return this.o.desk.map((d) => `${d.id}:${giorniConReport(d.casa).join(",")}`).join(";");
  }

  /** La sintesi di quel giorno, coi giorni prima; null se il report non c'è. */
  sintesi(desk: string, giorno: string): SintesiReport | null {
    const d = this.o.desk.find((x) => x.id === desk);
    if (!d) return null;
    const giorni = giorniConReport(d.casa).filter((g) => g <= giorno);
    if (giorni.at(-1) !== giorno) return null;
    const strategie = giorni.map((g) => this.o.strategiaDi(desk, g));
    const firma = `${giorni.join(",")}|${JSON.stringify(strategie)}`;
    const chiave = `${desk}:${giorno}`;
    const vista = this.sintesiFatte.get(chiave);
    if (vista?.firma === firma) return vista.s;
    const letti = giorni.map((g) => this.leggi(d.casa, g)).filter((x): x is ReportGiorno => x !== null);
    const questo = letti.find((r) => r.giorno === giorno);
    if (!questo) return null;
    const s = sintesiReport(questo, letti, (g) => this.o.strategiaDi(desk, g));
    this.sintesiFatte.set(chiave, { firma, s });
    return s;
  }
}

// ───────────────────────────── da riga di comando

if (import.meta.main) {
  const { deskDiCasa } = await import("./piattaforma.ts");
  const [id, ...giorni] = process.argv.slice(2);
  const d = deskDiCasa().find((x) => x.id === (id ?? "milano"));
  if (!d || giorni.some((g) => !GIORNO.test(g))) {
    console.error("Uso: bun run report [milano|nasdaq] [AAAA-MM-GG …]");
    process.exit(1);
  }
  try {
    const regole = leggiRegole(readFileSync(d.regole, "utf8"));
    const chiesti = giorni.length ? giorni : [ultimaSeduta(regole, Date.now())];
    const inizio = Date.now();
    const fatti = calcolaReport(d, chiesti);
    for (const r of fatti) salvaReport(d.casa, r);
    const ultimo = fatti.at(-1)!;
    const prima = giorniConReport(d.casa).map((g) => leggiReport(d.casa, g)).filter((x): x is ReportGiorno => x !== null);
    console.log(testoReport(d.nome, d.valuta, sintesiReport(ultimo, prima), null));
    console.error(`\n(${fatti.length} ${fatti.length === 1 ? "giornata" : "giornate"} in ${Math.round((Date.now() - inizio) / 100) / 10} secondi; i report sono in ${cartellaReport(d.casa)})`);
  } catch (e) {
    console.error(e instanceof Error ? e.message.split("\n")[0] : "errore imprevisto");
    process.exit(1);
  }
}
