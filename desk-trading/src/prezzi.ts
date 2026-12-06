// Le barre da un minuto: da dove arrivano, quando sono troppo vecchie, quando un minuto non è credibile.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { giornoLocale, lunediDi } from "./orologio.ts";
import type { Barra } from "./tipi.ts";

const MINUTO = 60_000;
/** Dal contratto: con l'ultima barra ferma da più di 3 minuti non si decide niente. */
export const FERMA_DOPO_MS = 3 * MINUTO;
/** Un minuto è sospetto se dista più di così dalla mediana dei minuti precedenti dello stesso giorno. */
export const SCARTO_SOSPETTO = 0.03;
const FINESTRA_MEDIANA = 10;
const MINIMO_PER_GIUDICARE = 3;
/** Quanta storia si passa al tecnico: basta alle medie più lunghe e tiene veloce il replay. */
const CODA = 2500;

export class ErroreFonte extends Error {
  constructor(
    messaggio: string,
    public tipo: "rete" | "limite" | "dati" | "configurazione",
    public riprovaTraMs = 0,
  ) {
    super(messaggio);
  }
}

export interface FontePrezzi {
  nome: string;
  /** Le barre note fino a quel momento, in ordine di tempo. */
  barre(titolo: string, adesso: Date): Promise<Barra[]>;
  /** Se le barre di oggi di quel titolo hanno un vuoto (desk acceso tardi, o spento a lungo), dice quale. Chi non lo sa dire non lo dichiara. */
  incompleto?(titolo: string, adesso: Date): string | null;
  /**
   * Se l'ultima risposta per quel titolo aveva solo minuti fuori dalla seduta regolare (in America si scambia anche
   * prima dell'apertura e dopo la chiusura), l'inizio dell'ultimo di quei minuti. Serve a non scambiare un titolo
   * che risponde per una sigla sbagliata.
   */
  fuoriSeduta?(titolo: string): number | null;
}

/** Una fonte che sa anche tornare indietro: serve a scaricare le giornate per replay e addestramento. */
export interface FonteConStorico extends FontePrezzi {
  /** fin dove arrivano, all'indietro, le sue barre da un minuto */
  giorniDiStorico: number;
  storico(titolo: string, da: Date, a: Date): Promise<Barra[]>;
  /** La chiusura ufficiale di una giornata passata, per chi la sa dare: null se quel giorno non c'è. */
  chiusuraDelGiorno?(titolo: string, giorno: string): Promise<number | null>;
}

const CAMPI = ["t", "o", "h", "l", "c", "v"] as const;

/** Controlla la risposta di una fonte: un campo mancante è un errore, non un buco da riempire. */
export function validaBarre(grezzo: unknown, titolo: string): Barra[] {
  const lista = Array.isArray(grezzo) ? grezzo : (grezzo as { barre?: unknown } | null)?.barre;
  if (!Array.isArray(lista)) throw new ErroreFonte(`${titolo}: la risposta non contiene un elenco di barre`, "dati");
  const viste = new Map<number, Barra>();
  lista.forEach((x, n) => {
    for (const campo of CAMPI) {
      if (typeof x?.[campo] !== "number" || !Number.isFinite(x[campo])) {
        throw new ErroreFonte(`${titolo}: nella barra ${n} manca il campo «${campo}»`, "dati");
      }
    }
    if (x.h < x.l || x.c <= 0) throw new ErroreFonte(`${titolo}: la barra ${n} ha prezzi impossibili`, "dati");
    viste.set(x.t, { t: x.t, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v });
  });
  return [...viste.values()].sort((a, b) => a.t - b.t);
}

/** Solo i minuti già finiti: quello in corso non è ancora un prezzo. */
export function chiuse(barre: Barra[], adesso: Date): Barra[] {
  let fine = barre.length;
  while (fine > 0 && barre[fine - 1]!.t + MINUTO > +adesso) fine--;
  return fine === barre.length ? barre : barre.slice(0, fine);
}

export function ferma(barre: Barra[], adesso: Date): boolean {
  const ultima = barre.at(-1);
  return !ultima || +adesso - (ultima.t + MINUTO) > FERMA_DOPO_MS;
}

/**
 * Per ogni barra: è lontanissima dai minuti che la precedono? Il confronto resta dentro la stessa giornata.
 * Si rifà a ogni minuto su tutta la coda di ogni titolo: per questo i pochi prezzi della finestra si tengono
 * in ordine man mano che si raccolgono, invece di ordinarli ogni volta.
 */
export function segnaSospette(barre: Barra[], giorni: string[]): boolean[] {
  const prima = new Array<number>(FINESTRA_MEDIANA);
  const esito = new Array<boolean>(barre.length);
  for (let i = 0; i < barre.length; i++) {
    let n = 0;
    for (let k = i - 1; k >= 0 && n < FINESTRA_MEDIANA && giorni[k] === giorni[i]; k--) {
      const c = barre[k]!.c;
      let j = n++;
      for (; j > 0 && prima[j - 1]! > c; j--) prima[j] = prima[j - 1]!;
      prima[j] = c;
    }
    if (n < MINIMO_PER_GIUDICARE) {
      esito[i] = false;
      continue;
    }
    const m = n % 2 ? prima[n >> 1]! : (prima[(n >> 1) - 1]! + prima[n >> 1]!) / 2;
    const b = barre[i]!;
    const lontano = (p: number) => Math.abs(p - m) / m > SCARTO_SOSPETTO;
    esito[i] = lontano(b.c) || lontano(b.h) || lontano(b.l);
  }
  return esito;
}

/** Tiene la promessa del contratto: al massimo una richiesta al minuto per titolo. */
export class Prezzi {
  private ultime = new Map<string, { minuto: number; barre: Barra[] }>();
  private pausaFino = 0;
  richieste = 0;

  constructor(private fonte: FontePrezzi) {}

  incompleto(titolo: string, adesso: Date): string | null {
    return this.fonte.incompleto?.(titolo, adesso) ?? null;
  }

  async barre(titolo: string, adesso: Date): Promise<{ barre: Barra[]; errore: string | null }> {
    const minuto = Math.floor(+adesso / MINUTO);
    const prima = this.ultime.get(titolo);
    if (prima?.minuto === minuto) return { barre: prima.barre, errore: null };
    if (+adesso < this.pausaFino) return { barre: prima?.barre ?? [], errore: "la fonte dei prezzi ha chiesto di rallentare" };
    this.richieste++;
    try {
      const barre = (await this.fonte.barre(titolo, adesso)).slice(-CODA);
      this.ultime.set(titolo, { minuto, barre });
      return { barre, errore: null };
    } catch (e) {
      const vecchie = prima?.barre ?? [];
      this.ultime.set(titolo, { minuto, barre: vecchie });
      if (e instanceof ErroreFonte && e.tipo === "limite") this.pausaFino = +adesso + Math.max(e.riprovaTraMs, MINUTO);
      return { barre: vecchie, errore: e instanceof ErroreFonte ? e.message : "la fonte dei prezzi non risponde" };
    }
  }
}

interface FileBarre {
  titolo: string;
  barre: Barra[];
}

/** Le giornate salvate in dati/barre/<lunedì>/<TITOLO>.json: servono a replay e addestramento. */
export class FonteSalvata implements FontePrezzi {
  nome = "barre salvate";
  private cache = new Map<string, Barra[]>();

  constructor(private dir: string) {}

  settimane(): string[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir)
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
  }

  tutte(titolo: string): Barra[] {
    let b = this.cache.get(titolo);
    if (!b) {
      b = [];
      for (const settimana of this.settimane()) {
        const file = join(this.dir, settimana, `${titolo}.json`);
        if (existsSync(file)) b.push(...validaBarre(JSON.parse(readFileSync(file, "utf8")), titolo));
      }
      b.sort((x, y) => x.t - y.t);
      this.cache.set(titolo, b);
    }
    return b;
  }

  delGiorno(titolo: string, giorno: string, fuso: string): Barra[] {
    return this.tutte(titolo).filter((b) => giornoLocale(b.t, fuso) === giorno);
  }

  giorni(titolo: string, fuso: string): string[] {
    return [...new Set(this.tutte(titolo).map((b) => giornoLocale(b.t, fuso)))];
  }

  async barre(titolo: string, adesso: Date): Promise<Barra[]> {
    const tutte = this.tutte(titolo);
    let lo = 0;
    let hi = tutte.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (tutte[m]!.t + MINUTO <= +adesso) lo = m + 1;
      else hi = m;
    }
    return tutte.slice(Math.max(0, lo - CODA), lo);
  }
}

/** Aggiunge barre ai file della loro settimana senza perdere quelle già salvate. */
export function salvaBarre(dir: string, titolo: string, barre: Barra[], fuso: string): void {
  const perSettimana = new Map<string, Barra[]>();
  for (const b of barre) {
    const lunedi = lunediDi(giornoLocale(b.t, fuso));
    if (!perSettimana.has(lunedi)) perSettimana.set(lunedi, []);
    perSettimana.get(lunedi)!.push(b);
  }
  for (const [lunedi, nuove] of perSettimana) {
    const cartella = join(dir, lunedi);
    const file = join(cartella, `${titolo}.json`);
    mkdirSync(cartella, { recursive: true });
    const vecchie = existsSync(file) ? validaBarre(JSON.parse(readFileSync(file, "utf8")), titolo) : [];
    const contenuto: FileBarre = { titolo, barre: validaBarre([...vecchie, ...nuove], titolo) };
    writeFileSync(`${file}.tmp`, JSON.stringify(contenuto));
    renameSync(`${file}.tmp`, file);
  }
}
