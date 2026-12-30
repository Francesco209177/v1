// «Tre motori» dal vivo · SIMULAZIONE: un conto finto da 10.000 €, separato da tutti i desk. Nessun broker, nessun ordine vero.
//
//   bun run motori accendi     segna da quando si parte
//   bun run motori             che cosa fare alla prossima seduta e come va il conto. Niente prezzi
//   bun run motori spegni      chiude questo conto finto e lo mette da parte
//
// Le regole e le prove sul passato: ricerca/motori.ts e ricerca/README.md. Un terzo dei soldi ciascuno:
//   A  azioni col freno   S&P 500 sopra la media di 200 giorni, se no titoli di Stato: si cambia alla chiusura del giorno dopo
//   B  rimbalzo           S&P 500 e Nasdaq 100, metà per uno, long e short: si agisce all'apertura dopo
//   C  tendenza           un fondo vero che la segue (DBMF), comprato e tenuto: è quello che si comprerebbe
//
// Non è un servizio: a ogni comando si rifà il conto dall'inizio, coi prezzi ufficiali di fine giornata. Tre profili insieme, così si vede che cosa cambia:
// PRUDENTE (motori al 20%), NORMALE (100%), SPINTO (200%). Il resto rende come il BOT. Contati: costi in percentuale, 3 € a ordine, tasse al 26% come se
// perdite e guadagni si compensassero. Non contato il cambio euro-dollaro.
import { existsSync, renameSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { BOT, CORTO, mediaMobile, MERCATI, prepara, rimbalzo, TASSA, tassiStato } from "../ricerca/motori.ts";
import { FonteEodhd } from "./eodhd.ts";
import { borsaDa } from "./insieme.ts";
import { leggiJson, scriviJson } from "./londra/archivio.ts";
import { chiaveEodhd } from "./londra/fonte.ts";
import { aggiungiGiorni, giornoLocale, giornoSettimana, minutiLocali } from "./orologio.ts";

export const TITOLO = "TRE MOTORI · azioni col freno, rimbalzo, tendenza · SIMULAZIONE, nessun ordine vero";
export const CAPITALE = 10_000;
/** Commissione fissa di ogni ordine: è un'ipotesi, dipende dal broker. */
export const COMMISSIONE = 3;
export const PROFILI = [["PRUDENTE", 0.2], ["NORMALE", 1], ["SPINTO", 2]] as const;
const FUSO = "America/New_York";
const FONDO = "DBMF";
const INDICI = ["SPY", "QQQ"] as const;

export type Giornata = { giorno: string; o: number; c: number };
export interface Operazione {
  indice: string;
  verso: number;
  dal: string;
  al: string | null;
  resa: number;
}
export interface Profilo {
  nome: string;
  vale: number;
  dopoTasse: number;
  calo: number;
}
export interface Esito {
  giornate: string[];
  profili: Profilo[];
  /** gli stessi soldi lasciati tutti nel BOT */
  bot: number;
  /** quanto ha reso ogni motore oltre il titolo di Stato, sul suo terzo */
  motori: { a: number; b: number; c: number };
  ordini: number;
  rimbalzi: Operazione[];
  /** che cosa fare alla prossima seduta */
  daFare: string[];
}

/** Le posizioni del rimbalzo da quando si parte: un'operazione cominciata prima non si prende in corsa, si aspetta la prossima. */
export function daQui(w: ArrayLike<number>, primo: number): Float64Array {
  const out = new Float64Array(w.length);
  let vecchia = primo > 0 ? w[primo - 1]! : 0;
  for (let i = primo; i < w.length; i++) {
    if (w[i] !== vecchia) vecchia = 0;
    out[i] = vecchia ? 0 : w[i]!;
  }
  return out;
}

/** «dal»: la prima seduta in cui si compra. Rifà tutto da capo. */
export function simula(fondi: Record<string, Giornata[]>, tassi: Map<string, number>, dal: string, capitale = CAPITALE): Esito {
  const d = prepara(fondi, tassi);
  const [n, i0] = [d.giorni.length, d.giorni.findIndex((g) => g >= dal)];
  const primo = i0 < 0 ? n : i0;
  const spy = d.c.SPY!;
  const lunga = mediaMobile(spy, 200);
  const sopra = Float64Array.from(spy, (x, i) => (x > lunga[i]! ? 1 : 0));
  // le chiusure del fondo, sul calendario della borsa
  const perGiorno = new Map((fondi[FONDO] ?? []).map((g) => [g.giorno, g.c]));
  const fondo = d.giorni.map((g) => perGiorno.get(g) ?? Number.NaN);
  const segnali = INDICI.map((k) => {
    const c = d.c[k]!;
    const inizio = c.findIndex((x) => x === x);
    const w = new Float64Array(n);
    w.set(rimbalzo(c.slice(inizio)), inizio);
    // il segnale della chiusura prima di «dal» si fa in tempo a eseguirlo
    return daQui(w, Math.max(0, primo - 1));
  });
  const e: Esito = { giornate: d.giorni.slice(primo), profili: [], bot: capitale, motori: { a: 0, b: 0, c: 0 }, ordini: 0, rimbalzi: [], daFare: [] };
  const conti = PROFILI.map(([nome, volte]) => ({ nome, volte, vale: capitale, motori: 0, picco: capitale, calo: 0 }));
  const somma = { a: 1, b: 1, c: 1 };
  const aperte: (Operazione | null)[] = [null, null];
  const tiene = (i: number) => (i >= primo ? sopra[i - 1]! : 0);
  for (let i = primo; i < n; i++) {
    const rf = d.cassa[i]!;
    const [ieriA, oggiA] = [tiene(i - 1), tiene(i)];
    const a = ieriA * (spy[i]! / spy[i - 1]! - 1 - rf) - Math.abs(oggiA - ieriA) * 0.001;
    const rc = fondo[i]! / fondo[i - 1]! - 1;
    const c = i === primo ? -0.001 : Number.isFinite(rc) ? rc - rf : 0;
    let [b, ordini] = [0, Math.abs(oggiA - ieriA) + (i === primo ? 1 : 0)];
    INDICI.forEach((k, j) => {
      const [apre, chiude, prima] = [d.o[k]![i]!, d.c[k]![i]!, d.c[k]![i - 1]!];
      const [vecchia, nuova] = [i > primo ? segnali[j]![i - 2]! : 0, segnali[j]![i - 1]!];
      const mossa = vecchia * (apre / prima - 1) + nuova * (chiude / apre - 1) - nuova * rf - Math.abs(nuova - vecchia) * 0.0005 - (nuova < 0 ? CORTO : 0);
      b += (Number.isFinite(mossa) ? mossa : 0) / 2;
      ordini += Math.abs(nuova - vecchia);
      const op = aperte[j];
      if (op && nuova !== vecchia) {
        op.al = d.giorni[i]!;
        op.resa = (1 + op.resa) * (1 + vecchia * (apre / prima - 1)) - 1;
        aperte[j] = null;
      } else if (op) op.resa = (1 + op.resa) * (1 + vecchia * (chiude / prima - 1)) - 1;
      if (nuova && nuova !== vecchia) e.rimbalzi.push((aperte[j] = { indice: MERCATI[k]!, verso: nuova, dal: d.giorni[i]!, al: null, resa: nuova * (chiude / apre - 1) }));
    });
    const passati = i > primo ? (Date.parse(d.giorni[i]!) - Date.parse(d.giorni[i - 1]!)) / 86_400_000 : 0;
    const interessi = (1 + BOT) ** (passati / 365) - 1;
    e.bot *= 1 + interessi;
    e.ordini += ordini;
    [somma.a, somma.b, somma.c] = [somma.a * (1 + a), somma.b * (1 + b), somma.c * (1 + c)];
    for (const x of conti) {
      const m = (x.vale * x.volte * (a + b + c)) / 3 - ordini * COMMISSIONE;
      x.vale += x.vale * interessi + m;
      x.motori += m;
      x.picco = Math.max(x.picco, x.vale);
      x.calo = Math.min(x.calo, x.vale / x.picco - 1);
    }
  }
  e.profili = conti.map(({ nome, vale, motori, calo }) => ({ nome, vale, dopoTasse: vale - TASSA * Math.max(0, motori), calo }));
  e.motori = { a: somma.a - 1, b: somma.b - 1, c: somma.c - 1 };
  // la prossima seduta: quello che è stato deciso all'ultima chiusura
  const u = n - 1;
  const parte = primo > u;
  const soldi = (quota: number) => `circa ${Math.round(capitale * quota).toLocaleString("it-IT", { useGrouping: "always" } as Intl.NumberFormatOptions)} €`;
  INDICI.forEach((k, j) => {
    const [ha, vuole] = [parte ? 0 : segnali[j]![u - 1]!, segnali[j]![u]!];
    if (ha === vuole) return;
    if (ha) e.daFare.push(`Rimbalzo, ${MERCATI[k]}: CHIUDI ${ha > 0 ? "il long" : "lo short"} all'apertura`);
    if (vuole) e.daFare.push(`Rimbalzo, ${MERCATI[k]}: ${vuole > 0 ? "COMPRA (long)" : "VENDI ALLO SCOPERTO (short)"} all'apertura, ${soldi(1 / 6)}`);
  });
  const [ha, vuole] = [parte ? 0 : tiene(u), sopra[u]!];
  if (ha !== vuole) e.daFare.push(vuole ? `Azioni col freno: COMPRA S&P 500 in chiusura, ${soldi(1 / 3)}` : "Azioni col freno: VENDI tutto l'S&P 500 in chiusura e torna nei titoli di Stato");
  if (parte) e.daFare.push(`Tendenza: COMPRA il fondo in chiusura, ${soldi(1 / 3)}, e poi si tiene`);
  return e;
}

export const casaMotori = (): string => process.env.DESK_MOTORI_CASA || join(homedir(), ".desk-trading-motori");
const fileConto = (casa: string) => join(casa, "conto.json");
export const leggiAvvio = (casa: string) => leggiJson<{ dal: string; capitale: number }>(fileConto(casa));

const euro = (x: number) => `${x.toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: "always" } as Intl.NumberFormatOptions)} €`.replace("-", "−");
const conSegno = (x: number) => `${x >= 0 ? "+" : ""}${euro(x)}`;
const pct = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x * 100).toFixed(2).replace(".", ",")}%`;
const GIORNI = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"];
const data = (g: string) => `${GIORNI[giornoSettimana(g) - 1]} ${g.slice(8)}/${g.slice(5, 7)}`;
/** La prima seduta in cui si può ancora agire all'apertura. */
export const prossimaSeduta = (adesso: number) => {
  const oggi = giornoLocale(adesso, FUSO);
  return borsaDa(minutiLocali(adesso, FUSO) < 9 * 60 + 30 ? oggi : aggiungiGiorni(oggi, 1));
};

export function accendi(casa: string, adesso: number): string[] {
  const c = leggiAvvio(casa);
  if (c) return [`Era già acceso: ${euro(c.capitale)} finti, da ${data(c.dal)}. Non ho cambiato niente.`];
  const dal = prossimaSeduta(adesso);
  scriviJson(fileConto(casa), { dal, capitale: CAPITALE });
  return [`Conto finto «Tre motori» ACCESO: ${euro(CAPITALE)}, dalla seduta di ${data(dal)}. Nessun ordine vero, gli altri desk non sono toccati.`, "Per vedere che cosa fare e come va: «bun run motori»."];
}
export function spegni(casa: string, adesso: number): string[] {
  if (!existsSync(fileConto(casa))) return ["Era già spento."];
  const file = `conto-chiuso-${adesso}.json`;
  renameSync(fileConto(casa), join(casa, file));
  return [`Conto finto «Tre motori» spento e messo da parte in ${file}. Gli altri desk non sono toccati.`];
}

export interface Prende {
  giornate: (titolo: string, da: string, a: string) => Promise<Giornata[]>;
  tassi: () => Promise<[string, number][]>;
}
export async function stato(casa: string, adesso: number, prende: () => Prende): Promise<string[]> {
  const c = leggiAvvio(casa);
  if (!c) return [TITOLO, "SPENTO. Si accende con «bun run motori accendi»."];
  const oggi = giornoLocale(adesso, FUSO);
  const p = prende();
  const da = aggiungiGiorni(c.dal, -430);
  // la giornata in corso non si conta: la fonte dà quella ufficiale qualche ora dopo la chiusura
  const chiuse = (gg: Giornata[]) => gg.filter((g) => g.giorno < oggi || minutiLocali(adesso, FUSO) > 16 * 60 + 30);
  const [spy, qqq, fondo, tassi] = await Promise.all([...[...INDICI, FONDO].map(async (t) => chiuse(await p.giornate(`${t}.US`, da, oggi))), p.tassi()] as [Promise<Giornata[]>, Promise<Giornata[]>, Promise<Giornata[]>, Promise<[string, number][]>]);
  const e = simula({ SPY: spy, QQQ: qqq, [FONDO]: fondo }, new Map(tassi), c.dal, c.capitale);
  const seduta = prossimaSeduta(adesso);
  const ultima = spy.at(-1)?.giorno;
  const manca = ultima ? borsaDa(aggiungiGiorni(ultima, 1)) : seduta;
  // la seduta di oggi non è finita, o la fonte non l'ha ancora: è normale. Se manca una giornata prima, la fonte è rimasta indietro
  const attesa = manca >= seduta ? [] : manca === oggi ? ["La giornata di oggi non è ancora chiusa: gli ordini definitivi si leggono domattina, prima delle 15:30."] : [`ATTENZIONE: la fonte è ferma a ${data(ultima!)}. Riprova più tardi: gli ordini qui sotto non sono aggiornati.`];
  const fare = [`DA FARE nella seduta di ${data(seduta)} (importi del profilo NORMALE):`, ...(e.daFare.length ? e.daFare.map((x) => `  • ${x}`) : ["  • niente"])];
  if (!e.giornate.length) return [TITOLO, `Conto finto: ${euro(c.capitale)}. Parte ${data(c.dal)}: ancora nessuna giornata chiusa.`, ...attesa, ...fare];
  const riga = (nome: string, vale: number, tasse: number, calo: string) => `  ${nome.padEnd(22)}${euro(vale).padStart(13)}${conSegno(tasse - c.capitale).padStart(17)}${conSegno(tasse - e.bot).padStart(17)}${calo.padStart(14)}`;
  return [
    TITOLO,
    `Partito da ${euro(c.capitale)} ${data(c.dal)}. Giornate: ${e.giornate.length}, l'ultima ${data(e.giornate.at(-1)!)}. Ordini: ${e.ordini} (${euro(e.ordini * COMMISSIONE)} di commissioni, già tolte).`,
    ...attesa,
    ...fare,
    `  ${"".padEnd(22)}${"vale".padStart(13)}${"dopo le tasse".padStart(17)}${"contro il BOT".padStart(17)}${"calo massimo".padStart(14)}`,
    ...e.profili.map((x) => riga(x.nome, x.vale, x.dopoTasse, pct(x.calo))),
    riga("tutto nel BOT", e.bot, e.bot, ""),
    `Ogni motore, oltre il titolo di Stato: azioni ${pct(e.motori.a)}, rimbalzo ${pct(e.motori.b)}, tendenza ${pct(e.motori.c)}.`,
    `Rimbalzi: ${e.rimbalzi.length || "nessuno ancora"}${e.rimbalzi.length ? `, vinti ${e.rimbalzi.filter((r) => r.al && r.resa > 0).length} su ${e.rimbalzi.filter((r) => r.al).length} chiusi` : ""}.`,
    ...e.rimbalzi.slice(-5).map((r) => `  ${r.indice} ${r.verso > 0 ? "long" : "short"} da ${data(r.dal)}${r.al ? ` a ${data(r.al)}` : ", ancora aperto"}: ${pct(r.resa)}`),
  ];
}

if (import.meta.main) {
  const [azione, casa] = [process.argv[2] ?? "stato", casaMotori()];
  try {
    const prende = (): Prende => {
      const chiave = chiaveEodhd();
      if (!chiave) throw new Error("Non trovo la chiave della fonte dei prezzi dei desk: si salva con «bun run fonte eodhd --ho-letto» (mai in chat).");
      const f = new FonteEodhd(chiave);
      return { giornate: (t, da, a) => f.rettificate(t, da, a), tassi: tassiStato };
    };
    const righe = azione === "accendi" ? accendi(casa, Date.now()) : azione === "spegni" ? spegni(casa, Date.now()) : azione === "stato" ? await stato(casa, Date.now(), prende) : null;
    if (!righe) throw new Error("Uso: bun run motori | bun run motori accendi | bun run motori spegni");
    for (const r of righe) console.log(r);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
