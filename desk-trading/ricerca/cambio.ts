// Con le posizioni piene conviene chiuderne una per prenderne un'altra? NON fa parte del desk e non lo cambia: legge soltanto.
//
//   bun ricerca/cambio.ts     (desk del Nasdaq, con le regole che ha adesso)
//
// Oggi il desk, quando ha tutte le posizioni aperte, guarda ancora tutti i titoli ma rifiuta i segnali nuovi, e non esce
// prima dello stop o della fine. Qui si rifanno le giornate salvate in quattro modi, decisi prima di guardare i risultati:
//   come oggi          si tiene tutto fino allo stop o alla fine
//   cambia se perde    arriva un segnale e i posti sono pieni: si chiude la posizione che va peggio, se è sotto il prezzo
//                      d'ingresso. È il «segnale più forte»: chi entra ha appena passato la soglia, chi perde è tornato indietro
//   cambia se perde 1% uguale, ma solo se la peggiore perde almeno l'1%
//   cambia sempre      si chiude la peggiore anche se guadagna
// «Va peggio» si decide coi prezzi di quel minuto, mai con quelli dopo. Segnali, stop, importi e limiti (posizioni, operazioni
// al giorno, perdita massima del giorno e della settimana) sono quelli del desk. Se il segnale nuovo non passa gli altri
// limiti non si chiude niente. Si suppone che uscita ed entrata riescano nello stesso minuto.
//
// Costi: 0,2% di quanto si compra, entrata più uscita: ogni cambio è un'operazione in più.
// Verdetto, fissato prima: si sceglie il cambio migliore sul primo 70% delle giornate; «conviene» se nel resto rende più di
// «come oggi», giorno per giorno, con forza almeno 2. Servono almeno 15 giornate di controllo. A schermo nessun prezzo.
import { valoreDi } from "../src/controllore.ts";
import { usaPosizione } from "../src/espressioni.ts";
import { ambienteNasdaq } from "../src/nasdaq.ts";
import { giornoLocale, lunediDi } from "../src/orologio.ts";
import { dirBarre } from "../src/percorsi.ts";
import { FERMA_DOPO_MS, FonteSalvata, segnaSospette } from "../src/prezzi.ts";
import { caricaRegole, type Regole } from "../src/regole.ts";
import { usaSlancio } from "../src/slancio.ts";
import type { Barra } from "../src/tipi.ts";
import { COSTO, forza, giornateBuone, GIORNI_DI_CONTROLLO, media, num, perc, PRIMA_PARTE, SERVE } from "./estremi.ts";
import { type Gruppo, inOrdine, minutiDellUscita, type Quadro, studiaTitolo, vuoti } from "./studio.ts";

const MINUTO = 60_000;
/** Come nello studio: dopo un'uscita il posto torna libero due minuti dopo; e una posizione esiste solo dopo il «sì». */
const DUE_MINUTI = 2 * MINUTO;

export interface Politica {
  nome: string;
  /** si chiude la peggiore se il suo risultato di adesso è sotto questa soglia (null: mai) */
  soglia: number | null;
}
export const POLITICHE: Politica[] = [
  { nome: "come oggi", soglia: null },
  { nome: "cambia se perde", soglia: 0 },
  { nome: "cambia se perde 1%", soglia: -0.01 },
  { nome: "cambia sempre", soglia: Number.POSITIVE_INFINITY },
];

/** Le chiusure di un titolo, minuto per minuto, senza i minuti sospetti. */
export interface Serie {
  t: Float64Array;
  c: Float64Array;
}
export function serieDi(barre: Barra[], fuso: string): Serie {
  const s = segnaSospette(barre, barre.map((b) => giornoLocale(b.t, fuso)));
  const buone = barre.filter((_, i) => !s[i]);
  return { t: Float64Array.from(buone, (b) => b.t), c: Float64Array.from(buone, (b) => b.c) };
}
/** L'ultimo prezzo che il desk conosce in quel momento; null se è fermo da più di 3 minuti. */
export function prezzoA(s: Serie, quando: number): number | null {
  let [a, z] = [0, s.t.length];
  while (a < z) {
    const m = (a + z) >> 1;
    if (s.t[m]! + MINUTO <= quando) a = m + 1;
    else z = m;
  }
  return a === 0 || quando - (s.t[a - 1]! + MINUTO) > FERMA_DOPO_MS ? null : s.c[a - 1]!;
}

/** Le regole che il desk ha adesso, pronte per il motore dello studio; null se un'uscita parla della posizione e non si sa rifare. */
export function gruppiDi(regole: Regole): Gruppo[] | null {
  if (regole.regole.some((r) => r.uscita !== null && usaPosizione(r.uscita) && minutiDellUscita(r.uscita) === null)) return null;
  return regole.regole.map((r) => ({
    nome: r.nome,
    verso: r.verso,
    ingresso: r.ingresso,
    uscite: [{ stop: r.stop, obiettivo: r.obiettivo, minuti: minutiDellUscita(r.uscita), se: r.uscita !== null && !usaPosizione(r.uscita) ? r.uscita : null }],
    segnali: vuoti(1, false, true),
  }));
}
export function quadroDi(regole: Regole, giorni: string[]): Quadro {
  const base = regole.limiti.capitale;
  return {
    regole,
    giorni,
    indiceGiorno: new Map(giorni.map((g, i) => [g, i])),
    costo: valoreDi(regole.limiti.costoOperazione, base),
    peso: valoreDi(regole.limiti.pesoPosizione, base),
    mossaPrima: [],
    mossaSeconda: [],
  };
}

export interface Esito {
  nome: string;
  operazioni: number;
  vinte: number;
  cambi: number;
  /** segnali non presi perché i posti erano pieni */
  pieni: number;
  /** prima dei costi, nella valuta del conto, giorno per giorno */
  lordi: number[];
  /** dopo i costi, sul capitale, giorno per giorno */
  netti: number[];
  /** dopo i costi, su quanto si è comprato: le operazioni prese, e quelle rifiutate a posti pieni se si fossero tenute fino in fondo */
  prese: number[];
  rifiutate: number[];
}

interface Aperta {
  titolo: number;
  segno: 1 | -1;
  entrata: number;
  prezzo: number;
  importo: number;
  rischio: number;
  /** come finirebbe da sola: quando, e con che risultato */
  esce: number;
  risultato: number;
  giorno: number;
}

const cent = (x: number) => Math.round(x * 100) / 100;

export function simula(q: Quadro, gruppi: Gruppo[], ordine: { p: number; i: number }[], serie: Serie[], politica: Politica): Esito {
  const { limiti } = q.regole;
  const base = limiti.capitale;
  const [tettoGiorno, tettoSettimana] = [valoreDi(limiti.perditaGiorno, base), valoreDi(limiti.perditaSettimana, base)];
  const settimane = q.giorni.map(lunediDi);
  const zeri = () => new Array<number>(q.giorni.length).fill(0);
  const [lordi, costi, fatte] = [zeri(), zeri(), zeri()];
  const incassato = zeri();
  const e: Esito = { nome: politica.nome, operazioni: 0, vinte: 0, cambi: 0, pieni: 0, lordi, netti: [], prese: [], rifiutate: [] };
  const nato = gruppi.map((g) => new Uint8Array(g.segnali.tick.length));
  let aperte: Aperta[] = [];

  const chiudi = (a: Aperta, risultato: number) => {
    lordi[a.giorno]! += risultato;
    incassato[a.giorno]! += risultato;
    costi[a.giorno]! += a.importo * COSTO;
    if (risultato > 0) e.vinte++;
    e.prese.push(risultato / a.importo - COSTO);
  };
  /** I limiti del controllore che non riguardano i posti: operazioni del giorno, perdite del giorno e della settimana. */
  const permesso = (giorno: number, rischio: number, dentro: Aperta[], inPiu: number): boolean => {
    if (fatte[giorno]! >= limiti.operazioniGiorno) return false;
    const perse = (netto: number) => Math.max(0, -netto);
    const oggi = perse(incassato[giorno]! + inPiu);
    let settimana = inPiu;
    for (let g = giorno; g >= 0 && settimane[g] === settimane[giorno]; g--) settimana += incassato[g]!;
    const inGioco = dentro.reduce((s, a) => s + a.rischio, 0) + rischio;
    return oggi < tettoGiorno && perse(settimana) < tettoSettimana && oggi + inGioco <= tettoGiorno + 1e-9 && perse(settimana) + inGioco <= tettoSettimana + 1e-9;
  };

  for (const { p, i } of ordine) {
    const s = gruppi[p]!.segnali;
    const x = s.esito[0]!;
    const [tick, titolo, giorno, madre] = [s.tick[i]!, s.titolo[i]!, s.giorno[i]!, s.madre[i]!];
    aperte = aperte.filter((a) => {
      if (a.esce + DUE_MINUTI > tick) return true;
      chiudi(a, a.risultato);
      return false;
    });
    // su un titolo già in posizione il desk non cerca altri ingressi; e un segnale lo guarda una volta sola
    if (nato[p]![madre] || aperte.some((a) => a.titolo === titolo)) continue;
    nato[p]![madre] = 1;
    const risultato = cent(x.risultato.at(i));
    if (Number.isNaN(risultato)) continue;
    const segno = gruppi[p]!.verso === "short" ? -1 : 1;
    const [importo, rischio] = [x.importo!.at(i), x.rischio!.at(i)];
    const prezzo = prezzoA(serie[titolo]!, tick)!;
    const nuova: Aperta = { titolo, segno, entrata: tick, prezzo, importo, rischio, esce: tick + x.dopo.at(i) * MINUTO, risultato, giorno };

    if (aperte.length >= limiti.posizioniAperte) {
      let peggiore: { a: Aperta; quanto: number; prezzo: number } | null = null;
      if (politica.soglia !== null)
        for (const a of aperte) {
          // già in uscita, o entrata da troppo poco perché il «sì» sia arrivato: non si può cambiare
          if (a.esce <= tick || tick - a.entrata < DUE_MINUTI) continue;
          const adesso = prezzoA(serie[a.titolo]!, tick);
          if (adesso === null) continue;
          const quanto = a.segno * (adesso / a.prezzo - 1);
          if (quanto < politica.soglia && (!peggiore || quanto < peggiore.quanto)) peggiore = { a, quanto, prezzo: adesso };
        }
      const altre = aperte.filter((a) => a !== peggiore?.a);
      const suo = peggiore ? cent(peggiore.a.segno * (peggiore.prezzo - peggiore.a.prezzo) * Math.round(peggiore.a.importo / peggiore.a.prezzo)) : 0;
      if (!peggiore || !permesso(giorno, rischio, altre, suo)) {
        e.pieni++;
        e.rifiutate.push(risultato / importo - COSTO);
        continue;
      }
      chiudi(peggiore.a, suo);
      aperte = altre;
      e.cambi++;
    } else if (!permesso(giorno, rischio, aperte, 0)) continue;
    aperte.push(nuova);
    fatte[giorno]!++;
    e.operazioni++;
  }
  for (const a of aperte) chiudi(a, a.risultato);
  e.netti = lordi.map((x, g) => (x - costi[g]!) / base);
  return e;
}

// ───────────────────────────── il verdetto, a parole

export interface Verdetto {
  scelta: Esito;
  /** quanto rende in più di «come oggi», al giorno, nelle due parti */
  prima: number;
  dopo: number;
  forzaDopo: number;
  corto: boolean;
  conviene: boolean;
}
export function verdetto(esiti: Esito[]): Verdetto {
  const oggi = esiti[0]!;
  const taglio = Math.round(oggi.netti.length * PRIMA_PARTE);
  const inPiu = (e: Esito) => e.netti.map((x, g) => x - oggi.netti[g]!);
  const scelta = esiti.slice(1).reduce((a, b) => (media(inPiu(b).slice(0, taglio)) > media(inPiu(a).slice(0, taglio)) ? b : a));
  const d = inPiu(scelta);
  const [prima, dopo, forzaDopo] = [media(d.slice(0, taglio)), media(d.slice(taglio)), forza(d.slice(taglio))];
  const corto = oggi.netti.length - taglio < GIORNI_DI_CONTROLLO;
  return { scelta, prima, dopo, forzaDopo, corto, conviene: !corto && dopo > 0 && forzaDopo >= 2 };
}

export function testo(esiti: Esito[], giorni: number, posti: number): string {
  const [oggi, v] = [esiti[0]!, verdetto(esiti)];
  const taglio = Math.round(giorni * PRIMA_PARTE);
  const out = [
    `${giorni} giornate, ${posti} posizioni insieme. Costi contati: 0,2% di quanto si compra.`,
    "",
    `${"".padEnd(20)}${"operazioni".padStart(12)}${"cambi".padStart(8)}${"vinte".padStart(8)}${"netto al giorno".padStart(18)}`,
    ...esiti.map((e) => `${e.nome.padEnd(20)}${String(e.operazioni).padStart(12)}${String(e.cambi).padStart(8)}${`${e.operazioni ? Math.round((e.vinte / e.operazioni) * 100) : 0}%`.padStart(8)}${perc(media(e.netti)).padStart(18)}`),
    `${"serve per il 25%".padEnd(20)}${perc(SERVE).padStart(46)}`,
    "",
  ];
  if (!oggi.pieni) return [...out, "Le posizioni non sono mai state tutte piene all'arrivo di un segnale: non c'era niente da cambiare."].join("\n");
  out.push(
    `Segnali rifiutati a posti pieni, come oggi: ${oggi.pieni}. Tenuti fino in fondo avrebbero reso ${perc(media(oggi.rifiutate), 2)} l'uno; quelli presi ${perc(media(oggi.prese), 2)}.`,
    `Il cambio migliore sulle prime ${taglio} giornate: «${v.scelta.nome}», ${perc(v.prima)} al giorno rispetto a oggi. Nelle ${giorni - taglio} dopo: ${perc(v.dopo)}${v.corto ? "" : ` (forza ${num(v.forzaDopo)}, serve almeno 2)`}.`,
    "",
    v.corto
      ? `VERDETTO: non si può dare. Per il controllo servono almeno ${GIORNI_DI_CONTROLLO} giornate, qui sono ${giorni - taglio}.`
      : v.conviene
        ? `VERDETTO: cambiare rende più che tenere, e il controllo lo conferma. ${media(v.scelta.netti.slice(taglio)) > 0 ? "Nel controllo il risultato è anche sopra zero" : "Il risultato però resta sotto zero anche così"}: prima di toccare il desk va provato dal vivo in simulazione.`
        : "VERDETTO: non c'è prova che cambiare renda più che tenere. Il desk resta com'è.",
  );
  return out.join("\n");
}

// ───────────────────────────── il lavoro, diviso tra qualche processo (uno resta libero per il desk)

/** I segnali di alcuni titoli in numeri semplici, e le loro chiusure. */
export interface Pezzo {
  segnali: number[][][];
  serie: { titolo: number; serie: Serie }[];
}
export function pezzo(regole: Regole, giorni: string[], barreDi: (titolo: string) => Barra[], quali: number[]): Pezzo {
  const [q, gruppi] = [quadroDi(regole, giorni), gruppiDi(regole)!];
  const serie: Pezzo["serie"] = [];
  for (const n of quali) {
    const barre = barreDi(regole.titoli[n]!);
    studiaTitolo(q, n, barre, gruppi);
    serie.push({ titolo: n, serie: serieDi(barre, regole.orari.fuso) });
  }
  return { serie, segnali: gruppi.map(({ segnali: s }) => s.tick.map((tick, i) => [tick, s.titolo[i]!, s.giorno[i]!, s.minutiDaApertura[i]!, s.madre[i]!, s.esito[0]!.risultato.at(i), s.esito[0]!.dopo.at(i), s.esito[0]!.importo!.at(i), s.esito[0]!.rischio!.at(i)])) };
}
export function confronta(regole: Regole, giorni: string[], pezzi: Pezzo[]): Esito[] {
  const [q, gruppi] = [quadroDi(regole, giorni), gruppiDi(regole)!];
  const serie: Serie[] = [];
  for (const x of pezzi) {
    for (const y of x.serie) serie[y.titolo] = y.serie;
    gruppi.forEach(({ segnali: s }, p) => {
      const da = s.tick.length;
      const e = s.esito[0]!;
      for (const [tick, titolo, giorno, minuti, madre, risultato, dopo, importo, rischio] of x.segnali[p]!) {
        s.tick.push(tick!);
        s.titolo.push(titolo!);
        s.giorno.push(giorno!);
        s.minutiDaApertura.push(minuti!);
        s.madre.push(da + madre!);
        e.risultato.push(risultato!);
        e.dopo.push(dopo!);
        e.importo!.push(importo!);
        e.rischio!.push(rischio!);
      }
    });
  }
  const ordine = inOrdine(gruppi);
  return POLITICHE.map((p) => simula(q, gruppi, ordine, serie, p));
}

type Domanda = { fase: "giorni" } | { fase: "segnali"; giorni: string[] };
if (!Bun.isMainThread) {
  // ogni processo legge solo i suoi titoli, una volta sola: prima dice che giornate ci sono, poi fa i conti
  const regole = caricaRegole();
  const fonte = new FonteSalvata(dirBarre());
  const quali: number[] = JSON.parse(process.env.CAMBIO_TITOLI!);
  self.onmessage = (e: MessageEvent) => {
    const d = e.data as Domanda;
    postMessage(d.fase === "giorni" ? quali.map((n) => [regole.titoli[n]!, fonte.giorni(regole.titoli[n]!, regole.orari.fuso)]) : pezzo(regole, d.giorni, (t) => fonte.tutte(t), quali));
  };
} else if (import.meta.main) {
  const ferma = (perche: string): never => {
    console.error(perche);
    process.exit(1);
  };
  if (process.argv.length > 2) ferma("Uso: bun ricerca/cambio.ts");
  Object.assign(process.env, ambienteNasdaq(process.env));
  const regole = caricaRegole();
  if (usaSlancio(regole)) ferma("Slancio sceglie una volta sola al giorno: non arrivano altri segnali, quindi non c'è niente da cambiare.");
  if (!gruppiDi(regole)) ferma("Le regole di adesso hanno un'uscita che questo studio non sa rifare: mi fermo invece di dare numeri sbagliati.");
  const quanti = Math.max(1, Math.min(6, navigator.hardwareConcurrency - 1, regole.titoli.length));
  const operai = Array.from({ length: quanti }, (_, k) => new Worker(import.meta.url, { env: { ...process.env, CAMBIO_TITOLI: JSON.stringify(regole.titoli.map((_, n) => n).filter((n) => n % quanti === k)) } as Record<string, string> }));
  const chiedi = <T>(d: Domanda): Promise<T[]> =>
    Promise.all(
      operai.map(
        (w) =>
          new Promise<T>((ok, no) => {
            w.onmessage = (e) => ok(e.data as T);
            w.onerror = (e) => no(new Error(e.message));
            w.postMessage(d);
          }),
      ),
    );
  const trovati = new Map((await chiedi<[string, string[]][]>({ fase: "giorni" })).flat());
  const giorni = giornateBuone(regole, (t) => trovati.get(t) ?? [], Date.now());
  if (giorni.length < 5) ferma(`Ci sono solo ${giorni.length} giornate coi prezzi: troppo poche.`);
  console.log(`TENERE O CAMBIARE? — desk del Nasdaq — dal ${giorni[0]} al ${giorni.at(-1)} — SIMULAZIONE sul passato`);
  console.log(`Regole: ${regole.regole.map((r) => r.nome).join(", ")}\n`);
  const esiti = confronta(regole, giorni, await chiedi<Pezzo>({ fase: "segnali", giorni }));
  for (const w of operai) w.terminate();
  console.log(testo(esiti, giorni.length, regole.limiti.posizioniAperte));
}
