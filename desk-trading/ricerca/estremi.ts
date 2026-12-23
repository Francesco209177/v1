// Due domande sui prezzi al minuto già salvati. NON fa parte del desk e non lo cambia: legge soltanto.
//
//   bun ricerca/estremi.ts            (Milano: Slancio che decide dopo, e gli estremi)
//   bun ricerca/estremi.ts nasdaq     (Nasdaq: solo gli estremi)
//
// 1. SLANCIO CHE ASPETTA (solo Milano). La scelta resta quella: i titoli più mossi nella prima mezz'ora. Ma si decide 3
//    o 5 minuti dopo, quando i prezzi delle 09:30 sono arrivati tutti, e si entra al prezzo di QUEL momento: entrare al
//    prezzo delle 09:30 sarebbe usare il senno di poi. Quanto costa aspettare, rispetto alle 09:31 coi prezzi completi?
// 2. GLI ESTREMI e il 25% L'ANNO. «nuovo-estremo-60» (compra sul massimo dell'ultima ora, vende allo scoperto sul minimo)
//    con le 28 uscite, solo long, solo short e insieme: 84 prove. Si sceglie sulla prima parte delle giornate (70%) e si
//    guarda la seconda. Serve lo 0,101% netto al giorno sul capitale: composto per 220 sedute fa il 25%.
//
// Costi: 0,2% di quanto si compra davvero, entrata più uscita. Regola del verdetto, fissata prima: una prova
// regge se, scelta sulla prima parte, nella seconda sta sopra lo 0,101% al giorno con forza almeno 2; e la seconda parte
// deve avere almeno 15 giornate. A schermo solo conteggi e percentuali: nessun prezzo.
import { borsaChiusa } from "../src/calendario.ts";
import { valoreDi } from "../src/controllore.ts";
import { ambienteNasdaq } from "../src/nasdaq.ts";
import { giornoLocale, istante } from "../src/orologio.ts";
import { dirBarre } from "../src/percorsi.ts";
import { FERMA_DOPO_MS, FonteSalvata, segnaSospette } from "../src/prezzi.ts";
import { caricaRegole, type Regole } from "../src/regole.ts";
import { movimentoSlancio, SLANCIO_POSTI, usaSlancio } from "../src/slancio.ts";
import type { Barra } from "../src/tipi.ts";
import { INGRESSI, USCITE } from "./candidate.ts";
import { type Conto, conta, type Gruppo, gruppoDi, inOrdine, type Quadro, studiaTitolo, vuoti } from "./studio.ts";

const MINUTO = 60_000;
/** il «sì» simulato arriva un minuto e mezzo dopo: stop e obiettivo si guardano da lì, come nello studio */
const RITARDO_TOCCO = 90_000;
export const SEDUTE_ANNO = 220;
export const OBIETTIVO = 0.25;
/** quanto serve al giorno, netto, perché composto faccia il 25% in 220 sedute */
export const SERVE = (1 + OBIETTIVO) ** (1 / SEDUTE_ANNO) - 1;
export const COSTO = 0.002;
export const PRIMA_PARTE = 0.7;
export const GIORNI_DI_CONTROLLO = 15;
export const ATTESE = [0, 3, 5];

export const media = (x: number[]) => (x.length ? x.reduce((s, y) => s + y, 0) / x.length : 0);
const cent = (x: number) => Math.round(x * 100) / 100;
const somma = (x: number[]) => x.reduce((s, y) => s + y, 0);
/** La media divisa per il suo errore: sotto 2 il risultato può essere un caso. */
export function forza(x: number[]): number {
  if (x.length < 3) return 0;
  const m = media(x);
  const v = somma(x.map((y) => (y - m) ** 2)) / (x.length - 1);
  return v > 0 ? m / Math.sqrt(v / x.length) : 0;
}
export const annuo = (alGiorno: number) => (1 + alGiorno) ** SEDUTE_ANNO - 1;

/** Le sedute finite coi prezzi di almeno quattro titoli su cinque: un titolo senza scambi non butta via la giornata. */
export function giornateBuone(regole: Regole, giorniDi: (titolo: string) => string[], adesso: number): string[] {
  const { fuso, borsa, chiusura } = regole.orari;
  const quanti = new Map<string, number>();
  for (const t of regole.titoli) for (const g of giorniDi(t)) quanti.set(g, (quanti.get(g) ?? 0) + 1);
  return [...quanti]
    .filter(([g, n]) => n >= 0.8 * regole.titoli.length && !borsaChiusa(g, borsa) && +istante(g, chiusura, fuso) <= adesso)
    .map(([g]) => g)
    .sort();
}

// ───────────────────────────── 1. Slancio che aspetta

export interface GiornoSlancio {
  operazioni: number;
  vinte: number;
  /** prima dei costi, nella valuta del conto */
  lordo: number;
  /** quanto si è comprato in tutto: i costi si contano su questo */
  importo: number;
}

/** Una seduta di Slancio: scelta sui prezzi fino alle 09:30, ingresso «attesa» minuti dopo le 09:31 al prezzo di allora. */
export function slancioCon(attesa: number, regole: Regole, giorno: string, barreDi: (titolo: string) => Barra[]): GiornoSlancio {
  const { fuso, apertura, chiusura } = regole.orari;
  const base = regole.limiti.capitale;
  const peso = valoreDi(regole.limiti.pesoPosizione, base);
  const rischio = valoreDi(regole.limiti.costoOperazione, base);
  const t0 = +istante(giorno, apertura, fuso);
  const fine = +istante(giorno, chiusura, fuso);
  const tick = t0 + (31 + attesa) * MINUTO;
  const candidati: { titolo: string; m: number; barre: Barra[]; prezzo: number }[] = [];
  for (const titolo of regole.titoli) {
    const tutte = barreDi(titolo).filter((b) => giornoLocale(b.t, fuso) === giorno);
    const s = segnaSospette(tutte, tutte.map(() => giorno));
    const barre = tutte.filter((_, i) => !s[i]);
    const i = barre.findIndex((b) => b.t === t0 + 30 * MINUTO);
    const m = i < 0 ? null : movimentoSlancio(barre, i, regole.orari);
    if (m === null || Math.abs(m) < 0.005 - 1e-12) continue;
    const ultima = barre.filter((b) => b.t + MINUTO <= tick).at(-1)!;
    // un prezzo più vecchio di 3 minuti per il desk è fermo: non entra
    if (tick - (ultima.t + MINUTO) > FERMA_DOPO_MS) continue;
    candidati.push({ titolo, m, barre, prezzo: ultima.c });
  }
  candidati.sort((a, b) => Math.abs(b.m) - Math.abs(a.m) || a.titolo.localeCompare(b.titolo));
  const g: GiornoSlancio = { operazioni: 0, vinte: 0, lordo: 0, importo: 0 };
  for (const x of candidati.slice(0, Math.min(SLANCIO_POSTI, regole.limiti.posizioniAperte))) {
    const verso = x.m > 0 ? 1 : -1;
    const stop = x.prezzo * (1 - verso * 0.01);
    const obiettivo = x.prezzo * (1 + verso * 0.01);
    const pezzi = Math.min(Math.floor(rischio / Math.abs(x.prezzo - stop) + 1e-9), Math.floor(peso / x.prezzo + 1e-9));
    if (pezzi < 1) continue;
    const dalle = tick + RITARDO_TOCCO;
    let uscita = x.prezzo;
    for (const b of x.barre) {
      if (b.t + MINUTO <= dalle) continue;
      if (b.t + MINUTO > fine) break;
      uscita = b.c;
      const tocca = verso > 0 ? b.l <= stop || b.h >= obiettivo : b.h >= stop || b.l <= obiettivo;
      if (tocca || b.t + MINUTO - dalle >= 60 * MINUTO) break;
    }
    const r = cent(verso * (uscita - x.prezzo) * pezzi);
    g.operazioni++;
    if (r > 0) g.vinte++;
    g.lordo += r;
    g.importo += pezzi * x.prezzo;
  }
  return g;
}

// ───────────────────────────── 2. gli estremi

export type Modo = "long" | "short" | "insieme";
export interface Prova {
  modo: Modo;
  uscita: string;
  operazioni: number;
  vinte: number;
  /** netto al giorno sul capitale, giornata per giornata */
  giorni: number[];
}

function quadroDi(regole: Regole, giorni: string[]): Quadro {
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
const ingresso = INGRESSI.find((x) => x.nome === "nuovo-estremo-60")!;
const gruppiNuovi = (): Gruppo[] => [gruppoDi(ingresso.nome, "long", ingresso.long, USCITE), gruppoDi(ingresso.nome, "short", ingresso.short, USCITE)].map((g) => ({ ...g, segnali: vuoti(USCITE.length, false, true) }));

/** I segnali di alcuni titoli in numeri semplici, per passarli da un processo all'altro: [tick, titolo, giorno, minuti, madre, poi risultato, minuti dentro e importo di ogni uscita]. */
export type Pezzo = number[][][];
export function pezzo(regole: Regole, giorni: string[], barreDi: (titolo: string) => Barra[], quali: number[]): Pezzo {
  const gruppi = gruppiNuovi();
  const q = quadroDi(regole, giorni);
  for (const n of quali) studiaTitolo(q, n, barreDi(regole.titoli[n]!), gruppi);
  return gruppi.map(({ segnali: s }) => s.tick.map((tick, i) => [tick, s.titolo[i]!, s.giorno[i]!, s.minutiDaApertura[i]!, s.madre[i]!, ...s.esito.flatMap((e) => [e.risultato.at(i), e.dopo.at(i), e.importo!.at(i)])]));
}

export function estremi(regole: Regole, giorni: string[], pezzi: Pezzo[]): Prova[] {
  const base = regole.limiti.capitale;
  const q = quadroDi(regole, giorni);
  const gruppi = gruppiNuovi();
  for (const x of pezzi)
    gruppi.forEach(({ segnali: s }, p) => {
      const da = s.tick.length;
      for (const [tick, titolo, giorno, minuti, madre, ...esiti] of x[p]!) {
        s.tick.push(tick!);
        s.titolo.push(titolo!);
        s.giorno.push(giorno!);
        s.minutiDaApertura.push(minuti!);
        s.madre.push(da + madre!);
        s.esito.forEach((e, k) => {
          e.risultato.push(esiti[3 * k]!);
          e.dopo.push(esiti[3 * k + 1]!);
          e.importo!.push(esiti[3 * k + 2]!);
        });
      }
    });
  const ordine = inOrdine(gruppi);
  const netti = (c: Conto) => c.perGiorno.map((x, g) => (x - c.importoPerGiorno[g]! * COSTO) / base);
  return USCITE.flatMap((u, k) =>
    ([["long", [0]], ["short", [1]], ["insieme", [0, 1]]] as const).map(([modo, quali]) => {
      const c = conta(gruppi, ordine, [...quali], k, q);
      return { modo, uscita: u.codice, operazioni: c.operazioni, vinte: c.vinte, giorni: netti(c) };
    }),
  );
}

export interface Scelta {
  prova: Prova;
  prima: number;
  seconda: number;
  forzaSeconda: number;
  regge: boolean;
}
/** La migliore sulla prima parte, e come va nella seconda: null se le giornate non bastano a controllare. */
export function scegli(prove: Prova[], modo: Modo): Scelta | null {
  const sue = prove.filter((p) => p.modo === modo && p.operazioni > 0);
  if (!sue.length) return null;
  const taglio = Math.round(sue[0]!.giorni.length * PRIMA_PARTE);
  const prova = sue.reduce((a, b) => (media(b.giorni.slice(0, taglio)) > media(a.giorni.slice(0, taglio)) ? b : a));
  const dopo = prova.giorni.slice(taglio);
  const [prima, seconda, forzaSeconda] = [media(prova.giorni.slice(0, taglio)), media(dopo), forza(dopo)];
  return { prova, prima, seconda, forzaSeconda, regge: dopo.length >= GIORNI_DI_CONTROLLO && seconda >= SERVE && forzaSeconda >= 2 };
}

// ───────────────────────────── a parole

export const perc = (x: number, cifre = 3) => `${x < 0 ? "−" : "+"}${(Math.abs(x) * 100).toFixed(cifre).replace(".", ",")}%`;
export const num = (x: number, cifre = 1) => x.toFixed(cifre).replace(".", ",");

export function testoSlancio(regole: Regole, righe: { attesa: number; giorni: GiornoSlancio[] }[]): string {
  const base = regole.limiti.capitale;
  const out = [`1) SLANCIO CHE ASPETTA — ${righe[0]!.giorni.length} giornate, coi prezzi completi`, "   si decide alle   operazioni  vinte   lordo al giorno   netto al giorno   forza"];
  for (const r of righe) {
    const ops = somma(r.giorni.map((g) => g.operazioni));
    const netti = r.giorni.map((g) => (g.lordo - g.importo * COSTO) / base);
    const ora = 31 + r.attesa;
    out.push(`   09:${ora}${String(ops).padStart(18)}  ${`${ops ? Math.round((somma(r.giorni.map((g) => g.vinte)) / ops) * 100) : 0}%`.padStart(5)}   ${perc(media(r.giorni.map((g) => g.lordo / base))).padStart(15)}   ${perc(media(netti)).padStart(15)}   ${num(forza(netti)).padStart(5)}`);
  }
  out.push("   Con poche giornate le differenze sotto forza 2 sono caso: qui si guarda solo se aspettare rovina tutto.");
  return out.join("\n");
}

export function testoEstremi(prove: Prova[], nGiorni: number, posti: number): string {
  const taglio = Math.round(nGiorni * PRIMA_PARTE);
  const attive = prove.filter((p) => p.operazioni > 0);
  const out = [
    `2) GLI ESTREMI E IL 25% L'ANNO — ${nGiorni} giornate, ${prove.length} prove, ${posti} posizioni insieme`,
    `   Serve ${perc(SERVE)} netto al giorno. Costi contati: 0,2% a operazione.`,
    `   In tutto il periodo: sopra zero ${attive.filter((p) => media(p.giorni) > 0).length} su ${attive.length}; al passo del 25% ${attive.filter((p) => media(p.giorni) >= SERVE).length}; al passo in tutte e due le parti ${attive.filter((p) => media(p.giorni.slice(0, taglio)) >= SERVE && media(p.giorni.slice(taglio)) >= SERVE).length}.`,
    `   Operazioni al giorno, in media: ${num(media(attive.map((p) => p.operazioni / nGiorni)))}.`,
    `   La migliore scelta sulla prima parte (${taglio} giornate) e poi controllata (${nGiorni - taglio}):`,
  ];
  // con poche giornate di controllo un numero «in un anno» direbbe il falso: non si scrive
  const corto = nGiorni - taglio < GIORNI_DI_CONTROLLO;
  let regge = false;
  for (const modo of ["long", "short", "insieme"] as const) {
    const s = scegli(prove, modo);
    if (!s) {
      out.push(`   ${modo.padEnd(8)} nessuna operazione`);
      continue;
    }
    regge ||= s.regge;
    out.push(`   ${modo.padEnd(8)} uscita ${s.prova.uscita.padEnd(3)}  prima parte ${perc(s.prima)} al giorno   controllo ${perc(s.seconda)} al giorno${corto ? "" : ` (forza ${num(s.forzaSeconda)}): in un anno ${perc(annuo(s.seconda), 0)}`}`);
  }
  out.push(
    corto
      ? `   VERDETTO: non si può dare. Per il controllo servono almeno ${GIORNI_DI_CONTROLLO} giornate, qui sono ${nGiorni - taglio}.`
      : regge
        ? "   VERDETTO: una regge il controllo. Vuol dire che va provata dal vivo in simulazione, non che il 25% è garantito."
        : "   VERDETTO: nessuna regge. Su questi prezzi gli estremi non arrivano al 25% l'anno.",
  );
  return out.join("\n");
}

/** I titoli divisi tra qualche processo (uno resta libero per il desk); in pochi titoli non serve. */
async function inParallelo(regole: Regole, giorni: string[], barreDi: (titolo: string) => Barra[]): Promise<Pezzo[]> {
  const quanti = Math.max(1, Math.min(6, navigator.hardwareConcurrency - 1, Math.ceil(regole.titoli.length / 10)));
  const gruppi = Array.from({ length: quanti }, (_, k) => regole.titoli.map((_, n) => n).filter((n) => n % quanti === k));
  if (quanti === 1) return [pezzo(regole, giorni, barreDi, gruppi[0]!)];
  return Promise.all(
    gruppi.map(
      (quali) =>
        new Promise<Pezzo>((ok, no) => {
          const w = new Worker(import.meta.url, { env: { ...process.env } as Record<string, string> });
          w.onmessage = (e) => {
            ok(e.data as Pezzo);
            w.terminate();
          };
          w.onerror = (e) => no(new Error(e.message));
          w.postMessage({ giorni, quali });
        }),
    ),
  );
}

if (!Bun.isMainThread) {
  self.onmessage = (e: MessageEvent) => {
    const { giorni, quali } = e.data as { giorni: string[]; quali: number[] };
    const fonte = new FonteSalvata(dirBarre());
    postMessage(pezzo(caricaRegole(), giorni, (t) => fonte.tutte(t), quali));
  };
} else if (import.meta.main) {
  const argomenti = process.argv.slice(2);
  const nasdaq = argomenti[0] === "nasdaq";
  if (argomenti.length > (nasdaq ? 1 : 0)) {
    console.error("Uso: bun ricerca/estremi.ts [nasdaq]");
    process.exit(1);
  }
  if (nasdaq) Object.assign(process.env, ambienteNasdaq(process.env));
  const regole = caricaRegole();
  const fonte = new FonteSalvata(dirBarre());
  const giorni = giornateBuone(regole, (t) => fonte.giorni(t, regole.orari.fuso), Date.now());
  if (giorni.length < 5) {
    console.error(`Ci sono solo ${giorni.length} giornate coi prezzi: troppo poche.`);
    process.exit(1);
  }
  const barreDi = (t: string) => fonte.tutte(t);
  console.log(`GLI ESTREMI E SLANCIO — desk ${nasdaq ? "del Nasdaq" : "di Milano"} — dal ${giorni[0]} al ${giorni.at(-1)} — SIMULAZIONE sul passato\n`);
  if (usaSlancio(regole)) console.log(`${testoSlancio(regole, ATTESE.map((attesa) => ({ attesa, giorni: giorni.map((g) => slancioCon(attesa, regole, g, barreDi)) })))}\n`);
  console.log(testoEstremi(estremi(regole, giorni, await inParallelo(regole, giorni, barreDi)), giorni.length, regole.limiti.posizioniAperte));
}
