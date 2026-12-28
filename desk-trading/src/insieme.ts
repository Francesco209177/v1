// «Insieme» · il Nasdaq tenuto col freno, più «Fuori dalla zona» · SIMULAZIONE: un conto finto da 10.000 €, separato da tutti.
//
//   bun run insieme accendi     segna da quando si parte
//   bun run insieme stato       come va: conto, le due parti, tasse. Niente prezzi
//   bun run insieme spegni      chiude questo conto finto e lo mette da parte
//
// Due regole pubblicate, coi parametri dei loro autori, provate sul passato prima di accendere (ricerca/README.md):
//   il freno   si tiene un fondo sul Nasdaq 100, GIORNO E NOTTE. A fine mese, se la chiusura è sotto la media delle ultime dieci
//              chiusure di fine mese, si vende all'apertura dopo; si ricompra quando torna sopra (Faber, 2007);
//   la zona    le operazioni di «Fuori dalla zona» (src/zona.ts), ma a leva 1 e non 3.
// Ogni parte muove una volta il capitale. È l'unico conto che tiene qualcosa di notte: gli altri desk chiudono sempre la sera.
//
// Non è un servizio: a ogni «stato» si rifà il conto dall'inizio, coi prezzi ufficiali di fine giornata e con le operazioni che
// «Fuori dalla zona» ha scritto (quel file si legge e basta). Nessun broker, nessun ordine vero. Cambio euro-dollaro e dividendi
// non sono contati.
import { existsSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { borsaChiusa } from "./calendario.ts";
import { FonteEodhd, type Giornaliera } from "./eodhd.ts";
import { leggiJson, scriviJson } from "./londra/archivio.ts";
import { chiaveEodhd } from "./londra/fonte.ts";
import { aggiungiGiorni, giornoLocale, giornoSettimana, minutiLocali } from "./orologio.ts";
import { casaZona, leggiConto, type Operazione, TASSE } from "./zona.ts";

export const TITOLO = "INSIEME · Nasdaq col freno + «Fuori dalla zona» · SIMULAZIONE, nessun ordine vero";
export const CAPITALE = 10_000;
const FUSO = "America/New_York";
const INDICE = "QQQ.US";
/** Le chiusure di fine mese della media. */
export const MESI = 10;
/** Il fondo: comprare o vendere, e le spese di un anno. */
const COSTO_FONDO = 0.0001;
const SPESE_FONDO = 0.002;
/** «Fuori dalla zona»: andata e ritorno, su quanto si muove. */
export const COSTO_ZONA = 0.0002;
const LEVA_ZONA = 3;

const aperta = (g: string) => {
  const perche = borsaChiusa(g, "NASDAQ");
  return perche === null || perche.startsWith("seduta corta");
};
/** Il primo giorno di borsa da questo in poi; le sedute corte contano. */
export function borsaDa(giorno: string): string {
  let g = giorno;
  while (!aperta(g)) g = aggiungiGiorni(g, 1);
  return g;
}
const fineMese = (g: string) => borsaDa(aggiungiGiorni(g, 1)).slice(0, 7) !== g.slice(0, 7);

/** Un salto così tra ieri e oggi è un frazionamento, non un movimento. */
const salto = (x: number) => (x > 0.8 && x < 1.25 ? x : 1);

export interface Passo {
  giorno: string;
  /** quanto fa il Nasdaq dalla chiusura prima all'apertura, e dall'apertura alla chiusura */
  notte: number;
  seduta: number;
  /** la decisione dopo questa chiusura: dentro o fuori, da agire all'apertura dopo */
  dentro: boolean;
}
export function passi(gg: Giornaliera[]): Passo[] {
  const mesi: number[] = [];
  let [indice, dentro] = [1, false];
  return gg.map((g, i) => {
    const [notte, seduta] = [i ? salto(g.o / gg[i - 1]!.c) : 1, g.c / g.o];
    indice *= notte * seduta;
    if (fineMese(g.giorno)) {
      mesi.push(indice);
      dentro = mesi.length >= MESI && indice > mesi.slice(-MESI).reduce((s, x) => s + x, 0) / MESI;
    }
    return { giorno: g.giorno, notte, seduta, dentro };
  });
}

export interface Giorno {
  giorno: string;
  capitale: number;
  fondo: number;
  zona: number;
  /** alla fine di questa giornata il fondo c'è */
  tiene: boolean;
}
export interface Esito {
  giorni: Giorno[];
  capitale: number;
  /** in euro, dopo i costi */
  fondo: number;
  zona: number;
  operazioni: number;
  /** quanto resterebbe chiudendo oggi: 26% sul fondo quando si vende in guadagno, e sul saldo dell'anno della zona */
  dopoTasse: number;
  calo: number;
  /** lo stesso capitale tenuto sempre sul Nasdaq, senza regole */
  sempre: number;
}
export type OpZona = Pick<Operazione, "giorno" | "prezzo" | "prezzoUscita">;

/** Il conto dal primo giorno, sempre rifatto da capo. «dal»: il primo giorno di borsa in cui si compra, all'apertura. */
export function simula(pp: Passo[], ops: OpZona[], dal: string, iniziale = CAPITALE): Esito {
  const e: Esito = { giorni: [], capitale: iniziale, fondo: 0, zona: 0, operazioni: 0, dopoTasse: 0, calo: 0, sempre: iniziale };
  let [massimo, tasse, sulFondo, sullaZona, perse] = [iniziale, 0, 0, 0, 0];
  const annoZona = () => {
    if (sullaZona < 0) perse -= sullaZona;
    else {
      const scalate = Math.min(perse, sullaZona);
      perse -= scalate;
      tasse += TASSE * (sullaZona - scalate);
    }
    sullaZona = 0;
  };
  const primo = pp.findIndex((p) => p.giorno >= dal);
  for (let i = primo; primo >= 0 && i < pp.length; i++) {
    const p = pp[i]!;
    const [diNotte, diGiorno] = [i > primo && Boolean(pp[i - 2]?.dentro), Boolean(pp[i - 1]?.dentro)];
    const f = (diNotte ? p.notte : 1) * (diGiorno ? p.seduta : 1) - 1 - (diNotte !== diGiorno ? COSTO_FONDO : 0) - (diGiorno ? SPESE_FONDO / 252 : 0);
    const sue = ops.filter((o) => o.giorno === p.giorno);
    const z = sue.reduce((s, o) => s + (o.prezzoUscita / o.prezzo - 1) / LEVA_ZONA - COSTO_ZONA, 0);
    const [df, dz] = [e.capitale * f, e.capitale * z];
    if (diNotte && !diGiorno) {
      // venduto all'apertura: qui si chiude il guadagno del fondo
      tasse += TASSE * Math.max(0, sulFondo + df);
      sulFondo = 0;
    } else sulFondo += df;
    if (i > primo && pp[i - 1]!.giorno.slice(0, 4) !== p.giorno.slice(0, 4)) annoZona();
    sullaZona += dz;
    e.capitale += df + dz;
    e.fondo += df;
    e.zona += dz;
    e.operazioni += sue.length;
    e.sempre *= (i > primo ? p.notte : 1) * p.seduta;
    massimo = Math.max(massimo, e.capitale);
    e.calo = Math.min(e.calo, e.capitale / massimo - 1);
    e.giorni.push({ giorno: p.giorno, capitale: e.capitale, fondo: df, zona: dz, tiene: diGiorno });
  }
  annoZona();
  e.dopoTasse = e.capitale - tasse - TASSE * Math.max(0, sulFondo);
  return e;
}

export const casaInsieme = (): string => process.env.DESK_INSIEME_CASA || join(homedir(), ".desk-trading-insieme");
const fileConto = (casa: string) => join(casa, "conto.json");
export const leggiAvvio = (casa: string) => leggiJson<{ dal: string; capitale: number }>(fileConto(casa));

const euro = (x: number) => `${x.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: "always" } as Intl.NumberFormatOptions)} €`.replace("-", "−");
const conSegno = (x: number) => `${x >= 0 ? "+" : ""}${euro(x)}`;
const pct = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x * 100).toFixed(2).replace(".", ",")}%`;
const GIORNI = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"];
const data = (g: string) => `${GIORNI[giornoSettimana(g) - 1]} ${g.slice(8)}/${g.slice(5, 7)}`;
/** La prossima chiusura di fine mese, da oggi compreso. */
export function prossimoControllo(oggi: string): string {
  let g = borsaDa(oggi);
  while (!fineMese(g)) g = borsaDa(aggiungiGiorni(g, 1));
  return g;
}

export function accendi(casa: string, adesso: number): string[] {
  const c = leggiAvvio(casa);
  if (c) return [`Era già acceso: ${euro(c.capitale)} finti, dal ${data(c.dal)}. Non ho cambiato niente.`];
  const oggi = giornoLocale(adesso, FUSO);
  // si compra all'apertura: se oggi ha già aperto, si parte dalla prossima seduta
  const dal = borsaDa(minutiLocali(adesso, FUSO) < 9 * 60 + 30 ? oggi : aggiungiGiorni(oggi, 1));
  scriviJson(fileConto(casa), { dal, capitale: CAPITALE });
  return [`Conto finto «Insieme» ACCESO: ${euro(CAPITALE)}, dalla seduta di ${data(dal)}. Nessun ordine vero, gli altri desk non sono toccati.`, "Attenzione: è l'unico che tiene il fondo anche la notte. Per vedere come va: «bun run insieme stato»."];
}
export function spegni(casa: string, adesso: number): string[] {
  if (!existsSync(fileConto(casa))) return ["Era già spento."];
  const file = `conto-chiuso-${adesso}.json`;
  renameSync(fileConto(casa), join(casa, file));
  return [`Conto finto «Insieme» spento e messo da parte in ${file}. «Fuori dalla zona» e i desk non sono toccati.`];
}

export async function stato(casa: string, zona: string, adesso: number, fonte: () => Pick<FonteEodhd, "giornaliere">): Promise<string[]> {
  const c = leggiAvvio(casa);
  if (!c) return [TITOLO, "SPENTO. Si accende con «bun run insieme accendi»."];
  const oggi = giornoLocale(adesso, FUSO);
  // la fonte dà la giornata ufficiale qualche ora dopo la chiusura; quella in corso non si conta
  const finite = (await fonte().giornaliere(INDICE, aggiungiGiorni(c.dal, -430), oggi)).filter((g) => g.giorno < oggi || minutiLocali(adesso, FUSO) > 16 * 60 + 30);
  const pp = passi(finite);
  const [dentro, e] = [Boolean(pp.at(-1)?.dentro), simula(pp, leggiConto(zona).operazioni, c.dal, c.capitale)];
  const controllo = prossimoControllo(pp.at(-1)?.giorno === oggi ? borsaDa(aggiungiGiorni(oggi, 1)) : oggi);
  const deciso = pp.findLast((p) => fineMese(p.giorno))?.giorno;
  const freno = `Il freno: ${deciso ? `alla chiusura di ${data(deciso)} ` : ""}il Nasdaq era ${dentro ? "sopra la sua media di 10 mesi, quindi il fondo si TIENE, giorno e notte" : "sotto la sua media di 10 mesi, quindi si sta FUORI dal fondo"}. Prossimo controllo: chiusura di ${data(controllo)}.`;
  const battito = leggiJson<{ battito: number }>(join(zona, "stato.json"))?.battito ?? 0;
  const ferma = adesso - battito > 12 * 60_000 ? ["Attenzione: «Fuori dalla zona» non si muove, e qui manca la sua parte. «bun run zona accendi»."] : [];
  if (!e.giorni.length) return [TITOLO, `Conto finto: ${euro(c.capitale)}. Parte ${c.dal > oggi ? "" : "con la chiusura "}${data(c.dal)}: ancora nessuna giornata chiusa.`, freno, ...ferma];
  const ultimo = e.giorni.at(-1)!;
  return [
    TITOLO,
    `Conto finto: ${euro(e.capitale)}, partito da ${euro(c.capitale)} ${data(c.dal)}: ${pct(e.capitale / c.capitale - 1)}. Giornate: ${e.giorni.length}, l'ultima ${data(ultimo.giorno)}. Calo più grande ${pct(e.calo)}.`,
    `  fondo sul Nasdaq col freno: ${conSegno(e.fondo)}`,
    `  «Fuori dalla zona», leva 1: ${conSegno(e.zona)} in ${e.operazioni} operazioni`,
    `Dopo le tasse italiane, chiudendo oggi (stima, 26%): ${euro(e.dopoTasse)}. Costi già tolti.`,
    `Per confronto, il Nasdaq tenuto e basta: ${pct(e.sempre / c.capitale - 1)}.`,
    freno,
    ...e.giorni.slice(-5).map((g) => `  ${g.giorno.slice(8)}/${g.giorno.slice(5, 7)}  ${pct((g.fondo + g.zona) / (g.capitale - g.fondo - g.zona)).padStart(7)}  fondo ${conSegno(g.fondo)}${g.tiene ? "" : " (fuori)"}, zona ${conSegno(g.zona)}`),
    ...ferma,
  ];
}

if (import.meta.main) {
  const [azione, casa] = [process.argv[2] ?? "stato", casaInsieme()];
  try {
    const fonte = () => {
      const chiave = chiaveEodhd();
      if (!chiave) throw new Error("Non trovo la chiave della fonte dei prezzi dei desk: si salva con «bun run fonte eodhd --ho-letto» (mai in chat).");
      return new FonteEodhd(chiave);
    };
    const righe = azione === "accendi" ? accendi(casa, Date.now()) : azione === "spegni" ? spegni(casa, Date.now()) : azione === "stato" ? await stato(casa, casaZona(), Date.now(), fonte) : null;
    if (!righe) throw new Error("Uso: bun run insieme stato | accendi | spegni");
    for (const r of righe) console.log(r);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
