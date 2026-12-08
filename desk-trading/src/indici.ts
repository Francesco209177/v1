// Gli indici delle borse del mondo, per la piattaforma: S&P 500, Nasdaq, Dow Jones, Euro Stoxx 50, DAX, CAC 40, Nikkei,
// Shanghai, Hang Seng. È un programma a parte, che il menu accende insieme alla piattaforma (oppure «bun run indici»):
// lui chiede i valori alla fonte dei prezzi del desk, con la sua chiave, e scrive soltanto un file su questo computer
// (~/.desk-trading/indici.json). La piattaforma legge quel file e basta: non chiama nessuna fonte e non ha chiavi.
// Non c'entra coi desk: i loro segnali non guardano gli indici, e qui non si scrive niente nelle loro cartelle.
// La fonte dà gli indici con un ritardo (di solito un quarto d'ora): la pagina scrive a che ora è ogni valore.
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FonteEodhd, type Istantanea } from "./eodhd.ts";
import { fonteDalVivo } from "./fonte.ts";
import { INDICI, type IndiceNoto, mercato, seduteDi } from "./mondo.ts";
import { ambienteNasdaq } from "./nasdaq.ts";
import { giornoLocale } from "./orologio.ts";
import { casaDesk } from "./percorsi.ts";
import { ErroreFonte } from "./prezzi.ts";

const MINUTO = 60_000;
/** Gli indici delle borse aperte si chiedono ogni minuto. */
export const OGNI_MS = MINUTO;
/** Quelli delle borse chiuse ogni mezz'ora: basta a tenere giusta la chiusura. */
export const CHIUSE_OGNI_MS = 30 * MINUTO;
/** Dopo la chiusura la fonte dà ancora gli ultimi valori in ritardo: per un po' si continua a chiedere ogni minuto. */
const CODA_MS = 40 * MINUTO;
/** Se la fonte non riconosce la chiave, inutile chiedere ogni minuto. */
const SE_CONFIGURAZIONE_MS = 10 * MINUTO;
/** Un valore al minuto per una giornata intera ci sta largo. */
const PUNTI_MASSIMI = 1500;

export interface ValoreIndice {
  codice: string;
  nome: string;
  zona: IndiceNoto["zona"];
  paese: string;
  mercato: string;
  valore: number | null;
  /** la chiusura della seduta prima */
  ieri: number | null;
  apertura: number | null;
  massimo: number | null;
  minimo: number | null;
  /** l'ora a cui si riferisce il valore: la fonte lo dà in ritardo */
  t: number | null;
  /** i valori della sua giornata, uno per volta che è cambiato: [ora, valore] */
  punti: [number, number][];
  /** l'ultima volta che è stato chiesto */
  chiesto: number | null;
}

export interface FileIndici {
  /** l'ultima volta che il programma ha girato: se è vecchio, il programma è spento */
  aggiornato: number;
  fonte: string;
  /** che cosa non va con la fonte, detto com'è; null se l'ultima richiesta è andata bene */
  errore: string | null;
  /** i nomi degli indici che la fonte non dà */
  mancano: string[];
  indici: ValoreIndice[];
}

export const fileIndici = (casa = casaDesk()) => join(casa, "indici.json");

export function nuovo(i: IndiceNoto): ValoreIndice {
  return { codice: i.codice, nome: i.nome, zona: i.zona, paese: i.paese, mercato: i.mercato, valore: null, ieri: null, apertura: null, massimo: null, minimo: null, t: null, punti: [], chiesto: null };
}

/** Una borsa aperta, oppure chiusa da meno di 40 minuti: i suoi indici si chiedono ogni minuto. */
export function attivo(idMercato: string, ora: number): boolean {
  const m = mercato(idMercato);
  if (!m) return false;
  const { sedute, ultima } = seduteDi(m, ora);
  return sedute.some((s) => s.da <= ora && ora < s.a) || (ultima !== null && ora - ultima.a < CODA_MS);
}

/** Quali indici chiedere adesso: mai quelli che la fonte non dà, ogni minuto quelli delle borse aperte, ogni mezz'ora gli altri. */
export function daChiedere(indici: ValoreIndice[], ora: number, mancano: string[] = []): string[] {
  return indici
    .filter((v) => !mancano.includes(v.nome) && (v.chiesto === null || attivo(v.mercato, ora) || ora - v.chiesto >= CHIUSE_OGNI_MS))
    .map((v) => v.codice);
}

/** Il valore nuovo, e un punto in più nella linea della giornata. Una giornata nuova ricomincia la linea. */
export function aggiungi(v: ValoreIndice, n: Istantanea, ora: number): ValoreIndice {
  if (v.t !== null && n.t < v.t) return { ...v, chiesto: ora };
  const fuso = mercato(v.mercato)?.fuso ?? "UTC";
  const giorno = giornoLocale(n.t, fuso);
  let punti = v.punti.filter(([t]) => giornoLocale(t, fuso) === giorno);
  if (!punti.length || n.t > punti.at(-1)![0]) punti.push([n.t, n.valore]);
  if (punti.length > PUNTI_MASSIMI) punti = punti.slice(-PUNTI_MASSIMI);
  return { ...v, valore: n.valore, ieri: n.ieri, apertura: n.apertura, massimo: n.massimo, minimo: n.minimo, t: n.t, punti, chiesto: ora };
}

export interface Chiede {
  nome: string;
  istantanee(codici: string[]): Promise<Istantanea[]>;
}

/** Un giro: chiede quelli che servono e rifà il file. Un errore della fonte resta scritto, i valori di prima restano. */
export async function giro(fonte: Chiede, prima: FileIndici, ora: number): Promise<{ file: FileIndici; pausaMs: number }> {
  const codici = daChiedere(prima.indici, ora, prima.mancano);
  if (!codici.length) return { file: { ...prima, aggiornato: ora }, pausaMs: 0 };
  try {
    const arrivate = new Map((await fonte.istantanee(codici)).map((a) => [a.codice, a]));
    const mancano = [...prima.mancano];
    const indici = prima.indici.map((v) => {
      if (!codici.includes(v.codice)) return v;
      const n = arrivate.get(v.codice);
      if (n) return aggiungi(v, n, ora);
      // un indice «forse» che la fonte non dà non si chiede più, fino al prossimo avvio
      if (INDICI.find((i) => i.codice === v.codice)?.forse && v.valore === null && !mancano.includes(v.nome)) mancano.push(v.nome);
      return { ...v, chiesto: ora };
    });
    return { file: { ...prima, aggiornato: ora, errore: null, mancano, indici }, pausaMs: 0 };
  } catch (e) {
    const testo = e instanceof ErroreFonte ? e.message : "la fonte dei prezzi non risponde";
    const errore = testo.startsWith("Indici del mondo") ? testo : `Indici del mondo: ${testo}`;
    const pausaMs = e instanceof ErroreFonte ? e.riprovaTraMs || (e.tipo === "configurazione" ? SE_CONFIGURAZIONE_MS : 0) : 0;
    return { file: { ...prima, aggiornato: ora, errore }, pausaMs };
  }
}

/** Il punto di partenza: i valori già scritti oggi (la linea della giornata non si perde), gli indici sempre quelli di adesso. */
export function partenza(testo: string | null, nomeFonte: string, ora: number): FileIndici {
  let prima: Partial<FileIndici> = {};
  try {
    if (testo) prima = JSON.parse(testo) as Partial<FileIndici>;
  } catch {
    prima = {};
  }
  const vecchi = new Map((Array.isArray(prima.indici) ? prima.indici : []).map((v) => [v?.codice, v]));
  const indici = INDICI.map((i) => {
    const v = vecchi.get(i.codice);
    const punti = Array.isArray(v?.punti) ? v.punti.filter((p) => Array.isArray(p) && p.length === 2 && p.every((x) => typeof x === "number" && Number.isFinite(x))) : [];
    const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? x : null);
    // si richiede tutto subito: chiesto torna a null
    return v ? { ...nuovo(i), valore: n(v.valore), ieri: n(v.ieri), apertura: n(v.apertura), massimo: n(v.massimo), minimo: n(v.minimo), t: n(v.t), punti } : nuovo(i);
  });
  return { aggiornato: ora, fonte: nomeFonte, errore: null, mancano: [], indici };
}

export function scrivi(file: string, contenuto: FileIndici): void {
  const provvisorio = `${file}.${process.pid}.tmp`;
  writeFileSync(provvisorio, `${JSON.stringify(contenuto)}\n`);
  renameSync(provvisorio, file);
}

/** La fonte del desk di Milano, o se lì non c'è quella del Nasdaq: la chiave non si legge mai a schermo. */
function fonteDelDesk(): FonteEodhd {
  const case_ = [casaDesk(), ambienteNasdaq({}).DESK_HOME!];
  let primo: unknown = null;
  for (const casa of case_) {
    try {
      const fonte = fonteDalVivo(casa);
      if (fonte instanceof FonteEodhd) return fonte;
    } catch (e) {
      primo ??= e;
    }
  }
  throw primo instanceof Error ? primo : new Error("la fonte dei prezzi del desk non è indicata: «bun run fonte» dice come");
}

/** Un programma solo alla volta: due farebbero il doppio delle richieste alla fonte. */
function prendiPosto(casa: string): boolean {
  const posto = join(casa, "indici.lock");
  try {
    const pid = Number(readFileSync(posto, "utf8").trim());
    if (Number.isInteger(pid) && pid > 0 && pid !== process.pid) {
      process.kill(pid, 0);
      return false;
    }
  } catch {
    // non c'è, o il programma che l'aveva preso non c'è più
  }
  writeFileSync(posto, `${process.pid}\n`);
  const lascia = () => {
    try {
      if (readFileSync(posto, "utf8").trim() === String(process.pid)) rmSync(posto);
    } catch {
      // già tolto
    }
  };
  process.on("exit", lascia);
  for (const segnale of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(segnale, () => process.exit(0));
  return true;
}

if (import.meta.main) {
  const casa = casaDesk();
  mkdirSync(casa, { recursive: true, mode: 0o700 });
  const file = fileIndici(casa);
  if (!prendiPosto(casa)) {
    console.log("Gli indici del mondo sono già accesi in un altro programma: non serve accenderli due volte.");
    process.exit(0);
  }
  let fonte: FonteEodhd;
  try {
    fonte = fonteDelDesk();
  } catch (e) {
    const perche = String((e as Error).message).split("\n")[0]!;
    scrivi(file, { ...partenza(existsSync(file) ? readFileSync(file, "utf8") : null, "", Date.now()), errore: `Indici del mondo: non partono. ${perche}` });
    console.log(`Indici del mondo: non partono. ${perche}`);
    process.exit(1);
  }
  let stato = partenza(existsSync(file) ? readFileSync(file, "utf8") : null, fonte.nome, Date.now());
  console.log(
    `Indici del mondo: li chiedo a ${fonte.nome} con la chiave del desk e li scrivo in ${file}, solo su questo computer. ` +
      "Ogni minuto quelli delle borse aperte, ogni mezz'ora gli altri; la fonte li dà con un ritardo, di solito un quarto d'ora. Per fermarlo: Ctrl-C.",
  );
  let detto: string | null = null;
  const ancora = async () => {
    const { file: dopo, pausaMs } = await giro(fonte, stato, Date.now());
    stato = dopo;
    try {
      scrivi(file, stato);
    } catch (e) {
      console.log(`Non riesco a scrivere ${file}: ${(e as Error).message}`);
    }
    if (stato.errore !== detto) {
      console.log(stato.errore ?? "Indici del mondo: la fonte risponde.");
      detto = stato.errore;
    }
    setTimeout(ancora, Math.max(OGNI_MS, pausaMs));
  };
  await ancora();
}
