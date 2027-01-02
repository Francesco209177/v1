// «Intraday» · le due regole che chiudono ogni sera e che hanno retto le prove, insieme · SIMULAZIONE: un conto finto da 10.000 $, separato da tutti.
//
//   bun run intraday accendi     segna da quando si parte
//   bun run intraday             com'è andata, e che cosa c'è di aperto adesso. Niente prezzi
//   bun run intraday spegni      chiude questo conto finto e lo mette da parte
//
//   la zona      «Fuori dalla zona» sul Nasdaq 100 (src/zona.ts), ma SENZA leva: è la versione che ha retto anche nelle prove degli altri
//   i Crolli     un'azione del Nasdaq a −6% in un'ora, tenuta un'ora (src/crolli.ts)
//
// Due profili insieme, sullo stesso conto di partenza:
//   SENZA LEVA   metà conto alla zona e metà ai Crolli: non si muove mai più di quello che c'è
//   PIENO        tutto il conto a tutte e due: quando sono aperte insieme si muove il doppio, e serve un conto a margine
//
// Non è un servizio e non chiede niente alla fonte: rifà il conto con le operazioni che la zona ha scritto e coi minuti che il desk Nasdaq raccoglie. Li legge e
// basta: tutti e due devono restare accesi. Costi: zona 0,02% andata e ritorno più 1 $ a ordine (il minimo di Interactive Brokers a tariffa fissa); Crolli 0,20%
// tutto compreso. I soldi fermi non rendono niente: è il prezzo di tenerli pronti. Nessun broker, nessun ordine vero. Cambio euro-dollaro non contato.
import { existsSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { POSTI } from "../ricerca/crollo-conto.ts";
import { BOT, TASSA } from "../ricerca/motori.ts";
import { COSTO as COSTO_CROLLI, type Giorno, minutiDelDesk, type Minuti, riga, tutteLeGiornate } from "./crolli.ts";
import { borsaDa, COSTO_ZONA } from "./insieme.ts";
import { leggiJson, scriviJson } from "./londra/archivio.ts";
import { prossimaSeduta } from "./motori.ts";
import { aggiungiGiorni, giornoLocale, giornoSettimana, minutiLocali, oraLocale } from "./orologio.ts";
import { casaZona, type Conto as ContoZona, leggiConto } from "./zona.ts";

export const TITOLO = "INTRADAY · «Fuori dalla zona» senza leva + Crolli, tutto chiuso la sera · SIMULAZIONE, nessun ordine vero";
export const CAPITALE = 10_000;
/** Per ordine. */
export const COMMISSIONE = 1;
/** nome, quota della zona, quota dei Crolli */
export const PROFILI = [["SENZA LEVA, metà e metà", 0.5, 0.5], ["PIENO, fino a 2 volte", 1, 1]] as const;
/** i fondi che usa la zona si muovono 3 volte il Nasdaq */
const LEVA_ZONA = 3;
const FUSO = "America/New_York";

type OpZona = Pick<ContoZona["operazioni"][number], "giorno" | "prezzo" | "prezzoUscita">;
export interface Parte {
  operazioni: number;
  vinte: number;
  soldi: number;
}
export interface Profilo {
  nome: string;
  vale: number;
  dopoTasse: number;
  calo: number;
  giornataPeggiore: number;
  zona: Parte;
  crolli: Parte;
}
export interface Esito {
  giornate: string[];
  profili: Profilo[];
  /** gli stessi soldi lasciati nel BOT */
  bot: number;
  commissioni: number;
}
/** Il conto dal primo giorno fino a «al» compreso: ogni parte lavora su quello che c'era la mattina. */
export function simula(zona: OpZona[], crolli: Giorno[], dal: string, al: string, capitale = CAPITALE): Esito {
  const giornate: string[] = [];
  for (let g = borsaDa(dal); g <= al; g = borsaDa(aggiungiGiorni(g, 1))) giornate.push(g);
  const perZona = Map.groupBy(zona, (o) => o.giorno);
  const perCrolli = new Map(crolli.map((g) => [g.giorno, g.operazioni.filter((o) => !o.aperta)]));
  const nuova = (): Parte => ({ operazioni: 0, vinte: 0, soldi: 0 });
  const profili = PROFILI.map(([nome, qz, qc]) => {
    const p = { nome, vale: capitale, dopoTasse: 0, calo: 0, giornataPeggiore: 0, zona: nuova(), crolli: nuova() };
    let picco = capitale;
    for (const g of giornate) {
      const mattina = p.vale;
      const segna = (parte: Parte, soldi: number) => {
        parte.operazioni++;
        if (soldi > 0) parte.vinte++;
        parte.soldi += soldi;
        p.vale += soldi;
      };
      for (const o of perZona.get(g) ?? []) segna(p.zona, mattina * qz * ((o.prezzoUscita / o.prezzo - 1) / LEVA_ZONA - COSTO_ZONA) - 2 * COMMISSIONE);
      for (const o of perCrolli.get(g) ?? []) segna(p.crolli, ((mattina * qc) / POSTI) * (o.lordo - COSTO_CROLLI));
      picco = Math.max(picco, p.vale);
      p.calo = Math.min(p.calo, p.vale / picco - 1);
      p.giornataPeggiore = Math.min(p.giornataPeggiore, p.vale - mattina);
    }
    p.dopoTasse = p.vale - TASSA * Math.max(0, p.vale - capitale);
    return p;
  });
  const giorni = giornate.length ? (Date.parse(giornate.at(-1)!) - Date.parse(giornate[0]!)) / 86_400_000 : 0;
  return { giornate, profili, bot: capitale * (1 + BOT) ** (giorni / 365), commissioni: 2 * COMMISSIONE * profili[0]!.zona.operazioni };
}

export const casaIntraday = (): string => process.env.DESK_INTRADAY_CASA || join(homedir(), ".desk-trading-intraday");
const fileConto = (casa: string) => join(casa, "conto.json");
export const leggiAvvio = (casa: string) => leggiJson<{ dal: string; capitale: number }>(fileConto(casa));

const soldi = (x: number) => `${x < 0 ? "−" : ""}${Math.abs(x).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: "always" } as Intl.NumberFormatOptions)} $`;
const conSegno = (x: number) => `${x >= 0 ? "+" : ""}${soldi(x)}`;
const pct = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x * 100).toFixed(2).replace(".", ",")}%`;
const GIORNI = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"];
const data = (g: string) => `${GIORNI[giornoSettimana(g) - 1]} ${g.slice(8)}/${g.slice(5, 7)}`;

export function accendi(casa: string, adesso: number): string[] {
  const c = leggiAvvio(casa);
  if (c) return [`Era già acceso: ${soldi(c.capitale)} finti, da ${data(c.dal)}. Non ho cambiato niente.`];
  const dal = prossimaSeduta(adesso);
  scriviJson(fileConto(casa), { dal, capitale: CAPITALE });
  return [`Conto finto «Intraday» ACCESO: ${soldi(CAPITALE)}, dalla seduta di ${data(dal)}. Nessun ordine vero, gli altri desk non sono toccati.`, "Devono restare accesi il desk Nasdaq e «Fuori dalla zona». Per vedere come va: «bun run intraday»."];
}
export function spegni(casa: string, adesso: number): string[] {
  if (!existsSync(fileConto(casa))) return ["Era già spento."];
  const file = `conto-chiuso-${adesso}.json`;
  renameSync(fileConto(casa), join(casa, file));
  const giornate = join(casa, "giornate.json");
  if (existsSync(giornate)) renameSync(giornate, join(casa, `giornate-chiuse-${adesso}.json`));
  return [`Conto finto «Intraday» spento e messo da parte in ${file}. Gli altri desk non sono toccati.`];
}

export function stato(casa: string, zona: string, adesso: number, minuti: Minuti): string[] {
  const c = leggiAvvio(casa);
  if (!c) return [TITOLO, "SPENTO. Si accende con «bun run intraday accendi»."];
  const oggi = giornoLocale(adesso, FUSO);
  const z = leggiConto(zona);
  const crolli = tutteLeGiornate(casa, adesso, minuti);
  // la giornata di oggi entra nel conto appena è cominciata, con quello che è già chiuso
  const cominciata = borsaDa(oggi) === oggi && minutiLocali(adesso, FUSO) >= 9 * 60 + 30;
  const e = simula(z.operazioni, crolli, c.dal, cominciata ? oggi : aggiungiGiorni(oggi, -1), c.capitale);
  const battito = leggiJson<{ battito: number }>(join(zona, "stato.json"))?.battito ?? 0;
  const inSeduta = cominciata && minutiLocali(adesso, FUSO) < 16 * 60;
  const avvisi = [
    ...(adesso - battito > 12 * 60_000 ? ["ATTENZIONE: «Fuori dalla zona» è ferma, e qui manca la sua parte. «bun run zona accendi»."] : []),
    ...(inSeduta && minutiLocali(adesso, FUSO) > 9 * 60 + 40 && crolli.at(-1)?.giorno !== oggi ? ["ATTENZIONE: i minuti di oggi non ci sono: il desk Nasdaq è acceso? «bun run prove riavvia»."] : []),
  ];
  const aperte = [
    ...(z.posizione && z.posizione.giorno === oggi ? [`  Fuori dalla zona: ${z.posizione.verso < 0 ? "SHORT" : "LONG"} sul Nasdaq`] : []),
    ...crolli.filter((g) => g.giorno === oggi && g.giorno >= c.dal).flatMap((g) => g.operazioni.filter((o) => o.aperta)).map(riga),
  ];
  const prima = crolli.filter((g) => g.giorno < c.dal);
  const primaZona = z.operazioni.filter((o) => o.giorno < c.dal);
  const daPrima = [prima[0]?.giorno, primaZona[0]?.giorno].filter((g): g is string => Boolean(g)).sort()[0];
  const p = daPrima ? simula(primaZona, prima, daPrima, aggiungiGiorni(c.dal, -1), c.capitale) : null;
  const tavola = (x: Esito, bot: boolean) => [
    `  ${"".padEnd(25)}${"vale".padStart(13)}${"guadagno".padStart(13)}${"dopo le tasse".padStart(15)}${"zona".padStart(13)}${"Crolli".padStart(13)}${"calo massimo".padStart(14)}`,
    ...x.profili.map((q) => `  ${q.nome.padEnd(25)}${soldi(q.vale).padStart(13)}${conSegno(q.vale - c.capitale).padStart(13)}${conSegno(q.dopoTasse - c.capitale).padStart(15)}${conSegno(q.zona.soldi).padStart(13)}${conSegno(q.crolli.soldi).padStart(13)}${pct(q.calo).padStart(14)}`),
    ...(bot ? [`  ${"tutto nel BOT, netto".padEnd(25)}${soldi(x.bot).padStart(13)}${conSegno(x.bot - c.capitale).padStart(13)}${conSegno(x.bot - c.capitale).padStart(15)}`] : []),
  ];
  const conta = (x: Esito) => `zona ${x.profili[0]!.zona.operazioni} operazioni (${x.profili[0]!.zona.vinte} vinte), Crolli ${x.profili[0]!.crolli.operazioni} (${x.profili[0]!.crolli.vinte} vinte)`;
  return [
    TITOLO,
    ...avvisi,
    e.giornate.length ? `Partito da ${soldi(c.capitale)} ${data(c.dal)}. Giornate: ${e.giornate.length}. ${conta(e)}. Commissioni della zona già tolte: ${soldi(e.commissioni)}.` : `Conto finto: ${soldi(c.capitale)}. Parte ${data(c.dal)}: ancora nessuna giornata.`,
    ...(aperte.length ? [`APERTE ADESSO (${oraLocale(adesso, "Europe/Rome")}), fuori dal conto finché non si chiudono:`, ...aperte] : ["Adesso non c'è niente di aperto."]),
    ...(e.giornate.length ? tavola(e, true) : []),
    ...(p && p.profili[0]!.zona.operazioni + p.profili[0]!.crolli.operazioni ? [`Prima di accendere, dal ${data(daPrima!)}, non contato: ${conta(p)}.`, ...tavola(p, false)] : []),
    "Il giudizio, fissato prima: dopo 6 mesi si guarda se ordini e costi tornano. Per dire se guadagna davvero ci vogliono anni.",
  ];
}

if (import.meta.main) {
  const [azione, casa] = [process.argv[2] ?? "stato", casaIntraday()];
  try {
    const righe = azione === "accendi" ? accendi(casa, Date.now()) : azione === "spegni" ? spegni(casa, Date.now()) : azione === "stato" ? stato(casa, casaZona(), Date.now(), minutiDelDesk) : null;
    if (!righe) throw new Error("Uso: bun run intraday | bun run intraday accendi | bun run intraday spegni");
    for (const r of righe) console.log(r);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
