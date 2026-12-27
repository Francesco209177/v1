// Tutto lo storico al minuto del Nasdaq che la fonte ha (dal 2004), in due file da dare a un'altra AI. Solo ricerca: nessun desk toccato.
//
//   bun ricerca/tutto-nasdaq.ts              i titoli di REGOLE.nasdaq.md più QQQ, TQQQ, SQQQ e SPY
//   bun ricerca/tutto-nasdaq.ts AAPL TSLA    solo questi
//   bun ricerca/tutto-nasdaq.ts --anno 2025  un anno solo, da quello già scaricato: non scarica minuti
//
// La prima volta sono circa 15 GB da scaricare: da mezz'ora a qualche ora. Se si ferma (PC spento, rete, richieste del giorno finite) si
// rilancia lo stesso comando e riprende: quello che c'è non si riscarica. Lascia sempre ai desk le richieste che servono a loro.
//
// Due file, perché una strategia si giudica su anni che chi l'ha trovata non ha visto:
//   nasdaq-minuti-2004-2023.zip       per cercare
//   nasdaq-minuti-controllo-2024.zip  dal 2024 in poi: da dare solo alla fine, a strategia decisa
// I pezzi stanno in ~/.desk-ricerca-nasdaq/minuti, i due file in Scaricati. Mai in git.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { type Scarica, scaricaVero } from "../src/eodhd.ts";
import { chiaveEodhd } from "../src/londra/fonte.ts";
import { ambienteNasdaq } from "../src/nasdaq.ts";
import { aggiungiGiorni, giornoLocale, istante, minutiLocali } from "../src/orologio.ts";
import { caricaRegole } from "../src/regole.ts";
import { deskAccesi } from "./londra/audit.ts";
import { COSTO_MINUTI, type DeskAcceso, deskInSeduta, quota, riservaPerIDesk } from "./londra/scarico.ts";

const FUSO = "America/New_York";
export const INIZIO = "2004-01-01";
export const CONTROLLO = "2024-01-01";
/** La fonte dà al massimo 120 giorni di minuti alla volta. */
const PASSO = 118;
/** Dopo tanti pezzi vuoti di fila, andando indietro, il titolo non era ancora in borsa. Uno o due possono essere buchi della fonte. */
const VUOTI_E_BASTA = 4;
export const EXTRA = ["QQQ", "TQQQ", "SQQQ", "SPY"];
const GIORNO = 86_400_000;
const TESTA = "t,o,h,l,c,v\n";

/** I pezzi, dal più recente. La griglia passa dal giorno del controllo, così nessun pezzo sta a cavallo dei due file. */
export function finestre(oggi: string): { dal: string; al: string }[] {
  const out: { dal: string; al: string }[] = [];
  let dal = CONTROLLO;
  while (aggiungiGiorni(dal, PASSO) <= oggi) dal = aggiungiGiorni(dal, PASSO);
  for (; aggiungiGiorni(dal, PASSO) > INIZIO; dal = aggiungiGiorni(dal, -PASSO)) out.push({ dal, al: aggiungiGiorni(dal, PASSO) });
  return out;
}

/** Dal CSV della fonte a righe corte: secondi UTC dell'inizio del minuto e prezzi. Solo la seduta regolare; null se non è un CSV di barre. */
export function righe(corpo: string): string | null {
  if (!corpo.startsWith("Timestamp,")) return null;
  const spostamento = new Map<number, number>();
  const out: string[] = [];
  let i = corpo.indexOf("\n") + 1;
  while (i > 0 && i < corpo.length) {
    let fine = corpo.indexOf("\n", i);
    if (fine < 0) fine = corpo.length;
    const x = corpo.slice(i, fine).split(",");
    i = fine + 1;
    const t = Number(x[0]);
    const prezzi = [x[3], x[4], x[5], x[6]].map(Number);
    if (!t || prezzi.length !== 4 || !prezzi.every((p) => p > 0)) continue;
    const g = Math.floor(t / 86_400);
    // l'ora legale cambia di domenica: in un giorno di borsa lo spostamento è uno solo
    if (!spostamento.has(g)) spostamento.set(g, minutiLocali((g * 86_400 + 15 * 3600) * 1000, FUSO) - 15 * 60);
    const m = Math.floor((t % 86_400) / 60) + spostamento.get(g)!;
    if (m < 570 || m >= 960) continue;
    out.push(`${t},${prezzi.map((p) => +p.toFixed(4)).join(",")},${Math.round(Number(x[7]) || 0)}`);
  }
  return out.length ? `${out.join("\n")}\n` : "";
}

export interface Opzioni {
  chiave: string;
  titoli: string[];
  cartella: string;
  desk: DeskAcceso[];
  scarica?: Scarica;
  adesso?: () => Date;
  aspetta?: (ms: number) => Promise<unknown>;
  di?: (r: string) => void;
}
export interface Esito {
  scaricati: number;
  mancano: number;
  sconosciuti: string[];
  /** perché ci si è fermati prima della fine */
  fermo: string | null;
}

export async function scaricaTutto(o: Opzioni): Promise<Esito> {
  const { scarica = scaricaVero, adesso = () => new Date(), aspetta = (ms: number) => Bun.sleep(ms), di = () => {} } = o;
  const e: Esito = { scaricati: 0, mancano: 0, sconosciuti: [], fermo: null };
  const pezzi = finestre(giornoLocale(adesso(), FUSO));
  let richieste = 0;
  let controllo: Promise<void> | null = null;

  const controllaQuota = async () => {
    const q = await quota(o.chiave, scarica);
    if (q && q.limite - q.usate - riservaPerIDesk(o.desk, adesso()) < 100 * COSTO_MINUTI) e.fermo = "le richieste di oggi alla fonte stanno per finire, e un po' vanno lasciate ai desk. Rilancia lo stesso comando domani";
  };
  /** Il corpo della risposta; "" se quel titolo la fonte non lo conosce; null se non c'è stato verso. */
  const chiedi = async (indirizzo: string): Promise<string | null> => {
    for (let volta = 0; volta < 6 && !e.fermo; volta++) {
      if (richieste++ % 40 === 0) await (controllo ??= controllaQuota().finally(() => (controllo = null)));
      if (e.fermo) return null;
      const r = await scarica(indirizzo, 180_000).catch(() => null);
      if (r?.stato === 200) return r.corpo;
      if (r?.stato === 404) return "";
      if (r?.stato === 402) e.fermo = "la fonte dice che le richieste di oggi sono finite. Rilancia lo stesso comando domani";
      else if (r?.stato === 401 || r?.stato === 403) e.fermo = "la fonte non accetta la chiave, o l'abbonamento non comprende questi prezzi";
      else await aspetta(r?.stato === 429 ? 120_000 : 5000 * 2 ** volta);
    }
    return null;
  };

  const unTitolo = async (titolo: string, n: number) => {
    const dir = join(o.cartella, titolo);
    mkdirSync(dir, { recursive: true });
    let vuoti = 0;
    let presi = 0;
    for (const p of pezzi) {
      const file = join(dir, `${p.dal}.csv.gz`);
      const fine = +istante(p.al, 0, FUSO);
      // salvato quando il pezzo era già finito da due giorni: è completo
      const completo = existsSync(file) && statSync(file).mtimeMs > fine + 2 * GIORNO;
      if (!completo) {
        const da = Math.floor(+istante(p.dal, 0, FUSO) / 1000);
        const corpo = await chiedi(`https://eodhd.com/api/intraday/${encodeURIComponent(titolo)}.US?interval=1m&fmt=csv&from=${da}&to=${Math.floor(fine / 1000) - 60}&api_token=${encodeURIComponent(o.chiave)}`);
        if (corpo === "") {
          e.sconosciuti.push(titolo);
          return di(`${titolo}: la fonte non lo conosce, lo salto.`);
        }
        const testo = corpo === null ? null : righe(corpo);
        if (testo === null) {
          e.mancano++;
          if (e.fermo) return;
          continue;
        }
        writeFileSync(`${file}.tmp`, testo ? gzipSync(testo) : "");
        renameSync(`${file}.tmp`, file);
        e.scaricati++;
        presi++;
      }
      vuoti = statSync(file).size ? 0 : vuoti + 1;
      if (vuoti >= VUOTI_E_BASTA) break;
    }
    const primo = readdirSync(dir).filter((f) => f.endsWith(".csv.gz") && statSync(join(dir, f)).size).sort()[0];
    di(`${String(n + 1).padStart(3)} su ${o.titoli.length}  ${titolo}: ${primo ? `dal ${primo.slice(0, 4)}` : "nessun minuto"}${presi ? "" : " (c'era già)"}`);
  };

  const coda = o.titoli.map((t, n) => [t, n] as const);
  const operaio = async (quale: number) => {
    while (coda.length && !e.fermo) {
      // a borsa aperta si scarica un titolo alla volta: i desk hanno la precedenza
      if (quale > 0 && deskInSeduta(o.desk, adesso())) return;
      const [t, n] = coda.shift()!;
      await unTitolo(t, n);
    }
  };
  await Promise.all([0, 1, 2, 3].map(operaio));
  return e;
}

/** I frazionamenti: nei minuti i prezzi sono quelli di allora, non corretti. */
export async function frazionamenti(o: Pick<Opzioni, "chiave" | "titoli" | "scarica">): Promise<{ csv: string; mancano: string[] }> {
  const out = ["titolo,data,rapporto"];
  const mancano: string[] = [];
  for (const t of o.titoli) {
    const r = await (o.scarica ?? scaricaVero)(`https://eodhd.com/api/splits/${encodeURIComponent(t)}.US?from=2000-01-01&fmt=json&api_token=${encodeURIComponent(o.chiave)}`, 60_000).catch(() => null);
    try {
      if (r?.stato !== 200) throw new Error();
      for (const x of JSON.parse(r.corpo) as { date: string; split: string }[]) {
        const [a, b] = x.split.split("/").map(Number) as [number, number];
        if (/^\d{4}-\d\d-\d\d$/.test(x.date) && a > 0 && b > 0) out.push(`${t},${x.date},${+(a / b).toFixed(6)}`);
      }
    } catch {
      mancano.push(t);
    }
  }
  return { csv: `${out.join("\n")}\n`, mancano };
}

export const LEGGIMI = `NASDAQ, BARRE DA UN MINUTO

Un file TITOLO.csv.gz per titolo. Colonne: t,o,h,l,c,v
  t   inizio del minuto, secondi UTC (Unix)
  o h l c   apertura, massimo, minimo, chiusura in dollari
  v   volume
Solo la seduta regolare, 09:30-16:00 di New York. Un minuto senza scambi non ha riga.
Nelle sedute corte (chiusura alle 13:00) le righe dopo le 13:00 sono scambi fuori seduta: vanno tolte.

ATTENZIONE
1. I prezzi NON sono corretti per i frazionamenti. In splits.csv: titolo,data,rapporto. Prima di quella data i prezzi vanno
   divisi per il rapporto e i volumi moltiplicati; se no a cavallo della data si vede un crollo finto.
2. I titoli sono quelli del Nasdaq 100 di OGGI. Chi negli anni è fallito o è uscito dall'indice non c'è, quindi comprare
   azioni in questo elenco sembra andare meglio di com'è andata davvero. QQQ, TQQQ, SQQQ e SPY non hanno questo difetto.
3. La fonte ha dei buchi: controllare quante sedute ci sono per titolo e per anno prima di fidarsi.
4. Il file «controllo» (dal 2024) si apre UNA volta sola, a strategia decisa e senza cambiarla più.
5. Sono prezzi con licenza a uso personale: non pubblicarli e non metterli in un repository.
`;

const zip = (argomenti: string[]) => Bun.spawnSync(["zip", ...argomenti], { stdout: "ignore", stderr: "pipe" }).exitCode === 0;

/** Un file con un anno solo (l'anno di New York), dai pezzi già scaricati. Una riga di conti per titolo: sedute e minuti. */
export function unAnno(cartella: string, splits: string, dove: string, anno: number, comprimi = zip): { file: string; titoli: number; sedute: number; minuti: number } {
  const [da, a] = [anno, anno + 1].map((x) => +istante(`${x}-01-01`, 0, FUSO) / 1000) as [number, number];
  const prova = join(cartella, ".prepara-anno");
  rmSync(prova, { recursive: true, force: true });
  mkdirSync(prova, { recursive: true });
  const giorni = new Set<number>();
  const conti = ["titolo,sedute,minuti"];
  let minuti = 0;
  for (const t of readdirSync(cartella).filter((x) => !x.startsWith(".")).sort()) {
    const tenute: string[] = [];
    const suoi = new Set<number>();
    for (const f of readdirSync(join(cartella, t)).filter((x) => /^\d{4}-\d\d-\d\d\.csv\.gz$/.test(x)).sort()) {
      const dal = f.slice(0, 10);
      if (dal > `${anno}-12-31` || aggiungiGiorni(dal, PASSO) <= `${anno}-01-01` || !statSync(join(cartella, t, f)).size) continue;
      for (const riga of gunzipSync(readFileSync(join(cartella, t, f))).toString().split("\n")) {
        const s = Number(riga.slice(0, riga.indexOf(",")));
        if (!(s >= da && s < a)) continue;
        tenute.push(riga);
        // la seduta di New York sta tutta in un giorno UTC
        suoi.add(Math.floor(s / 86_400));
      }
    }
    if (!tenute.length) continue;
    writeFileSync(join(prova, `${t}.csv.gz`), gzipSync(`${TESTA}${tenute.join("\n")}\n`));
    conti.push(`${t},${suoi.size},${tenute.length}`);
    for (const g of suoi) giorni.add(g);
    minuti += tenute.length;
  }
  const esito = { file: join(dove, `nasdaq-minuti-${anno}.zip`), titoli: conti.length - 1, sedute: giorni.size, minuti };
  if (esito.titoli) {
    writeFileSync(join(prova, "LEGGIMI.txt"), LEGGIMI);
    writeFileSync(join(prova, "splits.csv"), splits);
    writeFileSync(join(prova, "conti.csv"), `${conti.join("\n")}\n`);
    const provvisorio = join(dove, `.nasdaq-minuti-${anno}.provvisorio.zip`);
    rmSync(provvisorio, { force: true });
    if (!comprimi(["-0", "-q", "-j", "-r", provvisorio, prova])) throw new Error("Non riesco a fare il file .zip (manca il comando «zip», o il disco è pieno).");
    renameSync(provvisorio, esito.file);
  }
  rmSync(prova, { recursive: true, force: true });
  return esito;
}

/** I due file. Dentro ogni titolo i pezzi si attaccano così come sono: più gzip di fila sono un gzip valido. */
export function impacchetta(cartella: string, titoli: string[], splits: string, dove: string, anno: string, comprimi = zip): string[] {
  const fatti: string[] = [];
  const prova = join(cartella, ".prepara");
  for (const [nome, qui] of [
    [`nasdaq-minuti-2004-2023.zip`, (dal: string) => dal < CONTROLLO],
    [`nasdaq-minuti-controllo-2024-${anno}.zip`, (dal: string) => dal >= CONTROLLO],
  ] as const) {
    rmSync(prova, { recursive: true, force: true });
    mkdirSync(prova, { recursive: true });
    const provvisorio = join(dove, `.${nome}.provvisorio.zip`);
    rmSync(provvisorio, { force: true });
    writeFileSync(join(prova, "LEGGIMI.txt"), LEGGIMI);
    writeFileSync(join(prova, "splits.csv"), splits);
    const metti = (file: string[]) => {
      // -m toglie l'originale appena è dentro: sul disco c'è un titolo alla volta in più
      if (!comprimi(["-0", "-q", "-j", "-m", ...(existsSync(provvisorio) ? ["-g"] : []), provvisorio, ...file.map((f) => join(prova, f))])) throw new Error("Non riesco a fare il file .zip (manca il comando «zip», o il disco è pieno).");
    };
    metti(["LEGGIMI.txt", "splits.csv"]);
    for (const t of titoli) {
      const dir = join(cartella, t);
      if (!existsSync(dir)) continue;
      const parti = readdirSync(dir).filter((f) => f.endsWith(".csv.gz") && qui(f.slice(0, 10)) && statSync(join(dir, f)).size).sort();
      if (!parti.length) continue;
      const file = `${t}.csv.gz`;
      writeFileSync(join(prova, file), gzipSync(TESTA));
      for (const p of parti) appendFileSync(join(prova, file), readFileSync(join(dir, p)));
      metti([file]);
    }
    renameSync(provvisorio, join(dove, nome));
    fatti.push(join(dove, nome));
  }
  rmSync(prova, { recursive: true, force: true });
  return fatti;
}

if (import.meta.main) {
  Object.assign(process.env, ambienteNasdaq(process.env));
  const esci = (perche: string): never => {
    console.error(perche);
    process.exit(1);
  };
  const chiave = chiaveEodhd();
  if (!chiave) esci("Non trovo la chiave di EODHD dei desk: si salva con «bun run fonte eodhd --ho-letto» (mai in chat).");
  const cartella = join(process.env.DESK_RICERCA_NASDAQ ?? join(homedir(), ".desk-ricerca-nasdaq"), "minuti");
  const dove = ["Scaricati", "Downloads"].map((d) => join(homedir(), d)).find((d) => existsSync(d)) ?? homedir();
  if (process.argv[2] === "--anno") {
    const anno = Number(process.argv[3]);
    if (!(anno >= 2004 && anno <= 2100)) esci("Uso: bun ricerca/tutto-nasdaq.ts --anno 2025");
    if (!existsSync(cartella)) esci("Qui non c'è ancora niente di scaricato: prima «bun ricerca/tutto-nasdaq.ts».");
    try {
      const s = await frazionamenti({ chiave, titoli: readdirSync(cartella).filter((x) => !x.startsWith(".")) });
      if (s.mancano.length) esci(`Non ho i frazionamenti di ${s.mancano.length} titoli: senza, i prezzi si leggono male. Rilancia tra qualche minuto.`);
      const e = unAnno(cartella, s.csv, dove, anno);
      if (!e.titoli) esci(`Tra i minuti scaricati non c'è niente del ${anno}.`);
      console.log(`${e.file.replace(homedir(), "~")}  ${(statSync(e.file).size / 1e6).toFixed(0)} MB · ${e.titoli} titoli, ${e.sedute} sedute, ${(e.minuti / 1e6).toFixed(1)} milioni di minuti`);
      if (anno >= Number(CONTROLLO.slice(0, 4))) console.log("Attenzione: è un anno di controllo. Chi lo usa per cercare una strategia non può più usarlo per verificarla.");
      process.exit(0);
    } catch (e) {
      esci(e instanceof Error ? e.message : "Errore imprevisto.");
    }
  }
  const chiesti = process.argv.slice(2).map((t) => t.toUpperCase().replace(/\.US$/, ""));
  if (chiesti.some((t) => !/^[A-Z][A-Z0-9-]{0,6}$/.test(t))) esci("Uso: bun ricerca/tutto-nasdaq.ts [TITOLO …]");
  const titoli = chiesti.length ? chiesti : [...new Set([...EXTRA, ...caricaRegole().titoli.map((t) => t.replace(/\.US$/, ""))])];
  mkdirSync(cartella, { recursive: true });
  const disco = statfsSync(cartella);
  const liberi = (disco.bavail * disco.bsize) / 1e9;
  if (!chiesti.length && liberi < 10) esci(`Sul disco ci sono ${liberi.toFixed(1)} GB liberi: ne servono almeno 10. Libera un po' di spazio e rilancia.`);
  console.log(`Scarico i minuti di ${titoli.length} titoli, dal 2004. La prima volta può volerci da mezz'ora a qualche ora, dipende dalla connessione: puoi lasciarlo andare.`);
  console.log("Se si ferma, rilancia lo stesso comando: riprende da dov'era.\n");
  try {
    const e = await scaricaTutto({ chiave, titoli, cartella, desk: deskAccesi().desk, di: (r) => console.log(r) });
    if (e.fermo) esci(`\nMi fermo: ${e.fermo}. Quello che ho scaricato resta.`);
    if (e.mancano) esci(`\nMancano ${e.mancano} pezzi (rete o fonte). Rilancia lo stesso comando: scarica solo quelli.`);
    const s = await frazionamenti({ chiave, titoli });
    if (s.mancano.length) esci(`\nNon ho i frazionamenti di ${s.mancano.length} titoli: senza, i prezzi si leggono male. Rilancia tra qualche minuto.`);
    console.log("\nFaccio i due file…");
    for (const f of impacchetta(cartella, titoli, s.csv, dove, giornoLocale(new Date(), FUSO).slice(0, 4))) console.log(`${f.replace(homedir(), "~")}  ${(statSync(f).size / 1e6).toFixed(0)} MB`);
    console.log("\nFatto. Il primo serve a cercare la strategia; quello «controllo» va dato solo alla fine.");
  } catch (e) {
    esci(e instanceof Error ? e.message : "Errore imprevisto.");
  }
}
