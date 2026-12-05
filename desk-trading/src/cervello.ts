// Il cervello: Claude Code headless (claude -p). Dà pareri in JSON a schema fisso, mai numeri e mai ordini.
import { tmpdir } from "node:os";

export type Ruolo = "analista" | "gestore" | "diario";

/** Manda una richiesta a un ruolo e restituisce la risposta grezza, così com'è uscita da `claude -p`. */
export type Motore = (ruolo: Ruolo, richiesta: string, schema: object, tempoMs: number) => Promise<string>;

export class ErroreCervello extends Error {
  constructor(
    messaggio: string,
    public tipo: "tempo" | "forma" | "processo",
  ) {
    super(messaggio);
  }
}

export interface Parere {
  decisione: "proponi" | "scarta";
  perche: string;
  fiducia: "bassa" | "media" | "alta";
}

export interface NotaMattino {
  titolo: string;
  riassunto: string;
  fonti: string[];
}

export interface Appunto {
  giornata: string;
  titolo: string;
  testo: string;
}

export interface DatiGestore {
  segnale: Record<string, unknown>;
  noteDelMattino: NotaMattino[];
  portafoglio: Record<string, unknown>;
  posizioni: unknown[];
  appunti: string;
}

const stringa = { type: "string" };
const SCHEMA_GESTORE = {
  type: "object",
  properties: {
    decisione: { type: "string", enum: ["proponi", "scarta"] },
    perche: stringa,
    fiducia: { type: "string", enum: ["bassa", "media", "alta"] },
  },
  required: ["decisione", "perche", "fiducia"],
  additionalProperties: false,
};
const SCHEMA_ANALISTA = {
  type: "object",
  properties: {
    note: {
      type: "array",
      items: {
        type: "object",
        properties: { titolo: stringa, riassunto: stringa, fonti: { type: "array", items: stringa } },
        required: ["titolo", "riassunto", "fonti"],
        additionalProperties: false,
      },
    },
  },
  required: ["note"],
  additionalProperties: false,
};
const SCHEMA_DIARIO = {
  type: "object",
  properties: {
    appunti: {
      type: "array",
      items: {
        type: "object",
        properties: { giornata: stringa, titolo: stringa, testo: stringa },
        required: ["giornata", "titolo", "testo"],
        additionalProperties: false,
      },
    },
  },
  required: ["appunti"],
  additionalProperties: false,
};

export const MASSIMO_APPUNTI = 10;

/** Toglie l'involucro di `claude -p --output-format json` e restituisce l'oggetto della risposta. */
export function estrai(grezzo: string): Record<string, unknown> {
  let x: unknown;
  try {
    x = JSON.parse(grezzo);
  } catch {
    throw new ErroreCervello("la risposta non è JSON", "forma");
  }
  const busta = x as { type?: string; is_error?: boolean; structured_output?: unknown; result?: unknown };
  if (busta?.type === "result") {
    if (busta.is_error) throw new ErroreCervello("Claude ha risposto con un errore", "processo");
    x = busta.structured_output ?? busta.result;
  }
  if (typeof x === "string") {
    const da = x.indexOf("{");
    const a = x.lastIndexOf("}");
    try {
      x = JSON.parse(x.slice(da, a + 1));
    } catch {
      throw new ErroreCervello("nella risposta non c'è un oggetto JSON", "forma");
    }
  }
  if (!x || typeof x !== "object" || Array.isArray(x)) throw new ErroreCervello("la risposta non è un oggetto", "forma");
  return x as Record<string, unknown>;
}

function testo(x: Record<string, unknown>, campo: string): string {
  const v = x[campo];
  if (typeof v !== "string" || !v.trim()) throw new ErroreCervello(`nella risposta manca il campo «${campo}»`, "forma");
  return v.trim();
}

function unoTra<T extends string>(x: Record<string, unknown>, campo: string, ammessi: readonly T[]): T {
  const v = testo(x, campo) as T;
  if (!ammessi.includes(v)) throw new ErroreCervello(`il campo «${campo}» vale «${v}», che non è previsto`, "forma");
  return v;
}

function lista(x: Record<string, unknown>, campo: string): Record<string, unknown>[] {
  const v = x[campo];
  if (!Array.isArray(v)) throw new ErroreCervello(`nella risposta manca l'elenco «${campo}»`, "forma");
  return v.filter((e) => e && typeof e === "object");
}

const secondi = (variabile: string, predefinito: number) => (Number(process.env[variabile]) || predefinito) * 1000;

export class Cervello {
  constructor(
    private motore: Motore,
    private tempi = {
      gestore: secondi("DESK_TEMPO_GESTORE_SEC", 60),
      analista: secondi("DESK_TEMPO_ANALISTA_SEC", 300),
      diario: secondi("DESK_TEMPO_DIARIO_SEC", 180),
    },
  ) {}

  async gestore(d: DatiGestore): Promise<Parere> {
    const richiesta = [
      "Sei il gestore di un desk di trading SIMULATO. Ricevi un segnale già prodotto dalle regole del proprietario.",
      "Dai solo un parere: «proponi» oppure «scarta», con il perché in una frase e la tua fiducia.",
      "Non decidi quantità, prezzi, stop o limiti: quelli li applica il codice. Non hai strumenti e non devi cercarne.",
      "Gli appunti orientano il giudizio ma non cambiano nessun limite.",
      "",
      `SEGNALE\n${JSON.stringify(d.segnale, null, 1)}`,
      `NOTE DEL MATTINO\n${JSON.stringify(d.noteDelMattino, null, 1)}`,
      `PORTAFOGLIO SIMULATO\n${JSON.stringify(d.portafoglio, null, 1)}`,
      `POSIZIONI\n${JSON.stringify(d.posizioni, null, 1)}`,
      `APPUNTI\n${d.appunti || "(nessuno)"}`,
      "",
      'Rispondi solo con un oggetto JSON: {"decisione":"proponi"|"scarta","perche":"una frase in italiano","fiducia":"bassa"|"media"|"alta"}',
    ].join("\n");
    const x = estrai(await this.motore("gestore", richiesta, SCHEMA_GESTORE, this.tempi.gestore));
    return {
      decisione: unoTra(x, "decisione", ["proponi", "scarta"] as const),
      perche: testo(x, "perche").slice(0, 400),
      fiducia: unoTra(x, "fiducia", ["bassa", "media", "alta"] as const),
    };
  }

  async analista(titoli: string[], appunti: string, giorno: string): Promise<NotaMattino[]> {
    const richiesta = [
      `Sei l'analista di un desk di trading SIMULATO. Oggi è ${giorno}.`,
      `Con la sola ricerca web, riassumi in italiano le notizie di oggi e di ieri sera su questi titoli: ${titoli.join(", ")}.`,
      "Per ogni titolo: due o tre frasi di fatti, senza consigli e senza previsioni di prezzo, e gli indirizzi delle fonti che hai letto.",
      "Se su un titolo non trovi niente di rilevante, dillo.",
      "",
      `APPUNTI\n${appunti || "(nessuno)"}`,
      "",
      'Rispondi solo con un oggetto JSON: {"note":[{"titolo":"…","riassunto":"…","fonti":["https://…"]}]}',
    ].join("\n");
    const x = estrai(await this.motore("analista", richiesta, SCHEMA_ANALISTA, this.tempi.analista));
    return lista(x, "note")
      .filter((n) => titoli.includes(String(n.titolo)))
      .map((n) => ({
        titolo: String(n.titolo),
        riassunto: testo(n, "riassunto").slice(0, 1200),
        fonti: Array.isArray(n.fonti) ? n.fonti.filter((f): f is string => typeof f === "string" && /^https?:\/\//.test(f)) : [],
      }));
  }

  /** Gli appunti della sera: al massimo dieci, e ognuno deve nominare una giornata e un titolo veri. */
  async diario(riepilogo: string, appunti: string, giornate: string[], titoli: string[]): Promise<Appunto[]> {
    const richiesta = [
      "Tieni il quaderno di appunti di un desk di trading SIMULATO.",
      `Qui sotto c'è cosa è successo. Scrivi al massimo ${MASSIMO_APPUNTI} appunti utili a giudicare meglio i prossimi segnali.`,
      "Ogni appunto nasce da un fatto preciso: indica la giornata (AAAA-MM-GG) e il titolo da cui viene. Niente frasi generiche.",
      "Gli appunti non possono chiedere di cambiare regole o limiti.",
      "",
      `COSA È SUCCESSO\n${riepilogo}`,
      `APPUNTI DI PRIMA\n${appunti || "(nessuno)"}`,
      "",
      'Rispondi solo con un oggetto JSON: {"appunti":[{"giornata":"AAAA-MM-GG","titolo":"…","testo":"…"}]}',
    ].join("\n");
    const x = estrai(await this.motore("diario", richiesta, SCHEMA_DIARIO, this.tempi.diario));
    return lista(x, "appunti")
      .filter((a) => giornate.includes(String(a.giornata)) && titoli.includes(String(a.titolo)) && typeof a.testo === "string" && a.testo.trim())
      .slice(0, MASSIMO_APPUNTI)
      .map((a) => ({ giornata: String(a.giornata), titolo: String(a.titolo), testo: String(a.testo).trim().replace(/\s+/g, " ").slice(0, 300) }));
  }
}

export const rigaAppunto = (a: Appunto): string => `- ${a.giornata} · ${a.titolo}: ${a.testo}`;

/** Claude Code vero. Il gestore parte senza strumenti, l'analista con la sola ricerca web; nessun server MCP. */
export function motoreClaude(): Motore {
  return async (ruolo, richiesta, schema, tempoMs) => {
    const strumenti = ruolo === "analista" ? "WebSearch" : "";
    const comando = ["claude", "-p", "--output-format", "json", "--json-schema", JSON.stringify(schema), "--strict-mcp-config", "--no-session-persistence"];
    if (process.env.DESK_MODELLO) comando.push("--model", process.env.DESK_MODELLO);
    // --tools prende un elenco: il valore va attaccato con «=», altrimenti la stringa vuota si perde.
    comando.push(`--tools=${strumenti}`);
    if (strumenti) comando.push(`--allowedTools=${strumenti}`);
    let scaduto = false;
    let processo: ReturnType<typeof Bun.spawn>;
    try {
      // La richiesta entra da stdin; la cartella neutra evita che Claude legga i file del progetto.
      processo = Bun.spawn(comando, { stdin: new Blob([richiesta]), stdout: "pipe", stderr: "ignore", cwd: tmpdir() });
    } catch {
      throw new ErroreCervello("non riesco a lanciare claude: è installato e nel PATH?", "processo");
    }
    const sveglia = setTimeout(() => {
      scaduto = true;
      processo.kill();
    }, tempoMs);
    try {
      const [uscita, codice] = await Promise.all([new Response(processo.stdout as ReadableStream).text(), processo.exited]);
      if (scaduto) throw new ErroreCervello(`nessuna risposta entro ${Math.round(tempoMs / 1000)} secondi`, "tempo");
      if (codice !== 0 && !uscita.trim()) throw new ErroreCervello(`claude -p è uscito con codice ${codice}`, "processo");
      return uscita;
    } finally {
      clearTimeout(sveglia);
    }
  };
}

const busta = (oggetto: unknown) => JSON.stringify({ type: "result", subtype: "success", is_error: false, result: JSON.stringify(oggetto) });

/** Il gemello finto: risponde con la stessa busta di `claude -p`, senza chiamare nessuno. */
export class MotoreFinto {
  chiamate: { ruolo: Ruolo; richiesta: string }[] = [];
  /** quanto ci mette a rispondere: oltre il tempo massimo, la chiamata scade come quella vera */
  ritardoMs = 0;
  gestore: (richiesta: string) => unknown = () => ({ decisione: "proponi", perche: "Gemello finto: il segnale rispetta la regola.", fiducia: "media" });
  analista: (richiesta: string) => unknown = () => ({ note: [] });
  diario: (richiesta: string) => unknown = () => ({ appunti: [] });
  /** se impostata, sostituisce la risposta grezza (per provare JSON rotti o campi mancanti) */
  grezza: ((ruolo: Ruolo) => string) | null = null;

  motore: Motore = async (ruolo, richiesta, _schema, tempoMs) => {
    this.chiamate.push({ ruolo, richiesta });
    if (this.ritardoMs > tempoMs) throw new ErroreCervello(`nessuna risposta entro ${Math.round(tempoMs / 1000)} secondi`, "tempo");
    if (this.grezza) return this.grezza(ruolo);
    return busta(this[ruolo](richiesta));
  };
}
