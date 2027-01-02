// «Crolli» · comprare un'azione del Nasdaq dopo un crollo del 6% in un'ora, e rivenderla dopo un'ora · SIMULAZIONE: un conto finto da 10.000 $.
//
//   bun run crolli accendi     segna da quando si parte
//   bun run crolli             com'è andata, e che cosa c'è di aperto adesso. Niente prezzi
//   bun run crolli spegni      chiude questo conto finto e lo mette da parte
//
// La regola è quella di uno studio pubblicato, provata su vent'anni (ricerca/onda-studio.ts e ricerca/crollo-conto.ts). Qui, nella versione più severa:
//   si guarda     ogni azione del desk Nasdaq: è a −6% dal punto più alto dell'ultima ora?
//   si compra     due minuti dopo, solo se è ancora giù: così un prezzo sbagliato non conta, e c'è il tempo di fare l'ordine
//   si vende      dopo un'ora esatta. Niente stop: nelle prove peggiorava
//   quanto        3 posti da un terzo del conto; se i crolli sono tanti, prima i più grandi. Solo azioni da almeno 10 $. Mai nell'ultima ora
//
// Non è un servizio e non chiede niente alla fonte: a ogni comando rifà il conto coi minuti che il desk Nasdaq raccoglie già (li legge e basta). Il desk deve
// essere acceso. Le giornate finite si salvano qui: non cambiano più. Costi 0,20% andata e ritorno: circa 7 $ a operazione, commissioni comprese. Nessun broker, nessun ordine vero.
import { existsSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { CAPITALE, crolli, giornata, MODI, POSTI } from "../ricerca/crollo-conto.ts";
import { leggi, seduta } from "../ricerca/onda-giorni.ts";
import { calendario } from "../ricerca/qqq-azioni.ts";
import { completa, M } from "../ricerca/venti.ts";
import { leggiJson, scriviJson } from "./londra/archivio.ts";
import { prossimaSeduta } from "./motori.ts";
import { aggiungiGiorni, giornoLocale, giornoSettimana, minutiLocali, oraLocale } from "./orologio.ts";
import { deskDiCasa } from "./piattaforma.ts";
import type { Barra } from "./tipi.ts";

export const TITOLO = "CROLLI · Nasdaq, −6% in un'ora, si tiene un'ora · SIMULAZIONE, nessun ordine vero";
export const [SOGLIA, FINESTRA, COSTO] = [0.06, 60, 0.002];
const FUSO = "America/New_York";
const MODO = MODI.find((m) => m.ancora)!;

export interface Operazione {
  titolo: string;
  giorno: string;
  /** istanti */
  dal: number;
  al: number;
  aperta: boolean;
  /** quanto era sceso, e quanto ha reso senza i costi */
  crollo: number;
  lordo: number;
}
export interface Giorno {
  giorno: string;
  /** i crolli visti, anche quelli che non si sono comprati */
  visti: number;
  operazioni: Operazione[];
}
/** Le sedute che ci sono nei minuti del desk, con le operazioni di ognuna. «adesso» decide che cosa è ancora aperto. */
export function sedute(nomi: string[], titoli: Barra[][], adesso: number, fatte = new Set<string>()): Giorno[] {
  const perGiorno = new Map<string, Map<string, (Barra & { m: number })[]>>();
  titoli.forEach((tutte, t) => {
    // il filtro dei prezzi sospetti del desk qui non si usa: scarterebbe proprio i primi minuti di un crollo vero. Dai prezzi sbagliati difende «se è ancora giù»
    tutte.forEach((b) => {
      const g = giornoLocale(b.t, FUSO);
      if (fatte.has(g)) return;
      if (!perGiorno.has(g)) perGiorno.set(g, new Map());
      const suoi = perGiorno.get(g)!;
      if (!suoi.has(nomi[t]!)) suoi.set(nomi[t]!, []);
      suoi.get(nomi[t]!)!.push({ ...b, m: minutiLocali(b.t, FUSO) - 570 });
    });
  });
  const date = [...perGiorno.keys()].sort();
  if (!date.length) return [];
  const cal = new Map(calendario(date[0]!, aggiungiGiorni(date.at(-1)!, 1)).map((x) => [x.giorno, x]));
  return date.flatMap((giorno) => {
    const c = cal.get(giorno);
    const suoi = [...perGiorno.get(giorno)!];
    // una giornata con meno di metà delle azioni è un pezzo di giornata, non una seduta
    if (!c || suoi.length * 2 < nomi.length) return [];
    const azioni = suoi.map(([, bb]) => completa(seduta(bb, M)));
    const ultimo = Math.max(...suoi.map(([, bb]) => bb.filter((b) => b.m < c.minuti).at(-1)?.m ?? 0));
    const visti = crolli(azioni, 0, c.minuti, FINESTRA, SOGLIA).filter((x) => x.m <= ultimo);
    const operazioni = giornata(azioni, 0, c.minuti, visti, SOGLIA, MODO).map((g): Operazione => {
      // l'ora di vendere, se non c'è ancora un prezzo di quel minuto; cinque minuti dopo si chiude comunque all'ultimo prezzo
      const fine = Math.min(g.entra + 60, c.minuti - 1);
      const aperta = g.esce > ultimo && adesso < c.da + (fine + 5) * 60_000;
      const caso = visti.findLast((x) => x.t === g.t && x.m < g.entra)!;
      return { titolo: suoi[g.t]![0], giorno, dal: c.da + g.entra * 60_000, al: c.da + (g.esce > ultimo ? fine : g.esce) * 60_000, aperta, crollo: caso.quanto, lordo: g.lordo };
    });
    return [{ giorno, visti: visti.length, operazioni }];
  });
}
export interface Conto {
  vale: number;
  calo: number;
  chiuse: number;
  vinte: number;
  resa: number;
}
/** Il conto: ogni operazione vale un terzo di quello che c'era la mattina. */
export function conta(gg: Giorno[], capitale = CAPITALE): Conto {
  let [vale, picco, calo] = [capitale, capitale, 0];
  const chiuse = gg.flatMap((g) => g.operazioni.filter((o) => !o.aperta));
  for (const g of gg) {
    vale += (vale / POSTI) * g.operazioni.filter((o) => !o.aperta).reduce((s, o) => s + o.lordo - COSTO, 0);
    picco = Math.max(picco, vale);
    calo = Math.min(calo, vale / picco - 1);
  }
  return { vale, calo, chiuse: chiuse.length, vinte: chiuse.filter((o) => o.lordo > COSTO).length, resa: chiuse.length ? chiuse.reduce((s, o) => s + o.lordo - COSTO, 0) / chiuse.length : 0 };
}

export const casaCrolli = (): string => process.env.DESK_CROLLI_CASA || join(homedir(), ".desk-trading-crolli");
const fileConto = (casa: string) => join(casa, "conto.json");
const fileGiornate = (casa: string) => join(casa, "giornate.json");
export const leggiAvvio = (casa: string) => leggiJson<{ dal: string; capitale: number }>(fileConto(casa));

const soldi = (x: number) => `${x < 0 ? "−" : ""}${Math.abs(x).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: "always" } as Intl.NumberFormatOptions)} $`;
const conSegno = (x: number) => `${x >= 0 ? "+" : ""}${soldi(x)}`;
const pct = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x * 100).toFixed(2).replace(".", ",")}%`;
const GIORNI = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"];
const data = (g: string) => `${GIORNI[giornoSettimana(g) - 1]} ${g.slice(8)}/${g.slice(5, 7)}`;
const ora = (t: number) => oraLocale(t, "Europe/Rome").slice(0, 5);

export type Minuti = (giorni: number) => { nomi: string[]; titoli: Barra[][] };
/** Le giornate già salvate in «casa» più quelle nuove; quelle finite si salvano, così restano anche quando il desk non ha più i loro minuti. */
export function tutteLeGiornate(casa: string, adesso: number, minuti: Minuti): Giorno[] {
  const oggi = giornoLocale(adesso, FUSO);
  const salvate = leggiJson<Giorno[]>(fileGiornate(casa)) ?? [];
  // bastano i minuti dall'ultima giornata salvata in poi
  const indietro = salvate.length ? Math.ceil((adesso - Date.parse(salvate.at(-1)!.giorno)) / 86_400_000) + 2 : 45;
  const { nomi, titoli } = minuti(indietro);
  const nuove = sedute(nomi, titoli, adesso, new Set(salvate.map((g) => g.giorno))).filter((g) => !salvate.length || g.giorno > salvate.at(-1)!.giorno);
  const tutte = [...salvate, ...nuove];
  if (nuove.some((g) => g.giorno < oggi)) scriviJson(fileGiornate(casa), tutte.filter((g) => g.giorno < oggi));
  return tutte;
}
/** I minuti che il desk Nasdaq raccoglie: si leggono e basta. */
export const minutiDelDesk: Minuti = (giorni) => {
  const d = deskDiCasa().find((x) => x.id === "nasdaq");
  if (!d) throw new Error("Non trovo il desk Nasdaq: i Crolli usano i suoi minuti.");
  return leggi(d, giorni);
};

export function accendi(casa: string, adesso: number): string[] {
  const c = leggiAvvio(casa);
  if (c) return [`Era già acceso: ${soldi(c.capitale)} finti, da ${data(c.dal)}. Non ho cambiato niente.`];
  const dal = prossimaSeduta(adesso);
  scriviJson(fileConto(casa), { dal, capitale: CAPITALE });
  return [`Conto finto «Crolli» ACCESO: ${soldi(CAPITALE)}, dalla seduta di ${data(dal)}. Nessun ordine vero, i desk non sono toccati.`, "Usa i minuti che raccoglie il desk Nasdaq: quello deve restare acceso. Per vedere come va: «bun run crolli»."];
}
export function spegni(casa: string, adesso: number): string[] {
  if (!existsSync(fileConto(casa))) return ["Era già spento."];
  const file = `conto-chiuso-${adesso}.json`;
  renameSync(fileConto(casa), join(casa, file));
  if (existsSync(fileGiornate(casa))) renameSync(fileGiornate(casa), join(casa, `giornate-chiuse-${adesso}.json`));
  return [`Conto finto «Crolli» spento e messo da parte in ${file}. I desk non sono toccati.`];
}
export const riga = (o: Operazione) =>
  `  ${data(o.giorno)}  ${o.titolo.replace(/\.US$/, "").padEnd(6)} crollata del ${(o.crollo * 100).toFixed(1).replace(".", ",")}%, comprata alle ${ora(o.dal)}, ${o.aperta ? `ANCORA APERTA: si vende alle ${ora(o.al)}` : `venduta alle ${ora(o.al)}: ${pct(o.lordo - COSTO)}`}`;

export function stato(casa: string, adesso: number, minuti: Minuti): string[] {
  const c = leggiAvvio(casa);
  if (!c) return [TITOLO, "SPENTO. Si accende con «bun run crolli accendi»."];
  const oggi = giornoLocale(adesso, FUSO);
  const tutte = tutteLeGiornate(casa, adesso, minuti);
  const [prima, mie] = [tutte.filter((g) => g.giorno < c.dal), tutte.filter((g) => g.giorno >= c.dal)];
  const [x, y] = [conta(mie, c.capitale), conta(prima)];
  const aperte = mie.flatMap((g) => g.operazioni.filter((o) => o.aperta));
  const inSeduta = prossimaSeduta(adesso) !== oggi && minutiLocali(adesso, FUSO) < 16 * 60 && calendario(oggi, aggiungiGiorni(oggi, 1)).length > 0;
  return [
    TITOLO,
    mie.length
      ? `Conto finto: ${soldi(x.vale)}, partito da ${soldi(c.capitale)} ${data(c.dal)}: ${conSegno(x.vale - c.capitale)}. Giornate: ${mie.length}, l'ultima ${data(mie.at(-1)!.giorno)}. Calo più grande ${pct(x.calo)}.`
      : `Conto finto: ${soldi(c.capitale)}. Parte ${data(c.dal)}: ancora nessuna giornata.`,
    ...(mie.length ? [`Crolli visti: ${mie.reduce((s, g) => s + g.visti, 0)}. Operazioni chiuse: ${x.chiuse}${x.chiuse ? `, vinte ${x.vinte}, in media ${pct(x.resa)} dopo i costi` : ""}.`] : []),
    aperte.length ? "ADESSO:" : `ADESSO: niente di aperto.${inSeduta && mie.at(-1)?.giorno !== oggi ? " I minuti di oggi non ci sono ancora: il desk Nasdaq è acceso?" : ""}`,
    ...aperte.map(riga),
    ...(x.chiuse ? ["Le ultime:", ...mie.flatMap((g) => g.operazioni.filter((o) => !o.aperta)).slice(-6).map(riga)] : []),
    ...(prima.length
      ? [`Prima di accendere, sui ${prima.length} giorni già raccolti (dal ${data(prima[0]!.giorno)}), non contati: ${prima.reduce((s, g) => s + g.visti, 0)} crolli, ${y.chiuse} operazioni${y.chiuse ? `, vinte ${y.vinte}, in media ${pct(y.resa)}, in tutto ${conSegno(y.vale - CAPITALE)}` : ""}.`, ...(mie.length ? [] : prima.flatMap((g) => g.operazioni).slice(-8).map(riga))]
      : []),
    "Nelle prove i giorni con almeno un crollo erano circa 1 su 7: molte giornate vuote sono normali.",
  ];
}

if (import.meta.main) {
  const [azione, casa] = [process.argv[2] ?? "stato", casaCrolli()];
  try {
    const righe = azione === "accendi" ? accendi(casa, Date.now()) : azione === "spegni" ? spegni(casa, Date.now()) : azione === "stato" ? stato(casa, Date.now(), minutiDelDesk) : null;
    if (!righe) throw new Error("Uso: bun run crolli | bun run crolli accendi | bun run crolli spegni");
    for (const r of righe) console.log(r);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
