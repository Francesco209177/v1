// Il registro degli eventi: una riga per ogni cosa che succede. Deve bastare da solo a ricostruire la giornata.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { giornoLocale } from "./orologio.ts";

export type RuoloEvento = "analista" | "tecnico" | "gestore" | "controllore" | "esecutore" | "io" | "sistema";

export interface Evento {
  ts: string;
  ruolo: RuoloEvento;
  tipo: string;
  titolo: string | null;
  testo: string;
  dati: Record<string, unknown>;
}

export class Registro {
  /** I segreti vengono cancellati da ogni riga prima di scriverla, qualunque cosa ci sia finita dentro. */
  constructor(
    private dir: string,
    private fuso: string,
    private segreti: string[] = [],
  ) {
    this.segreti = segreti.filter((s) => s.length >= 4);
  }

  /** Toglie i segreti da ogni testo dell'evento. Si lavora sui valori, non sulla riga già scritta, così la riga resta sempre JSON valido. */
  private pulisci<T>(x: T): T {
    if (typeof x === "string") {
      let testo: string = x;
      for (const s of this.segreti) testo = testo.split(s).join("[segreto]");
      return testo as T;
    }
    if (typeof x === "number") return (this.segreti.includes(String(x)) ? "[segreto]" : x) as T;
    if (Array.isArray(x)) return x.map((e) => this.pulisci(e)) as T;
    if (x && typeof x === "object") return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, this.pulisci(v)])) as T;
    return x;
  }

  scrivi(quando: Date, ruolo: RuoloEvento, tipo: string, titolo: string | null, testo: string, dati: Record<string, unknown> = {}): Evento {
    const evento: Evento = this.pulisci({ ts: quando.toISOString(), ruolo, tipo, titolo, testo, dati });
    mkdirSync(this.dir, { recursive: true });
    appendFileSync(join(this.dir, `${giornoLocale(quando, this.fuso)}.jsonl`), `${JSON.stringify(evento)}\n`);
    return evento;
  }

  leggi(giorno: string): Evento[] {
    return leggiEventi(this.dir, giorno);
  }
}

export function leggiEventi(dir: string, giorno: string): Evento[] {
  const file = join(dir, `${giorno}.jsonl`);
  if (!existsSync(file)) return [];
  const eventi: Evento[] = [];
  for (const riga of readFileSync(file, "utf8").split("\n")) {
    if (!riga) continue;
    try {
      eventi.push(JSON.parse(riga) as Evento);
    } catch {
      // una riga scritta a metà (il processo è morto mentre scriveva) non deve rendere illeggibile tutta la giornata
    }
  }
  return eventi;
}

export function giorniRegistrati(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.jsonl$/.test(f))
    .map((f) => f.slice(0, 10))
    .sort();
}
