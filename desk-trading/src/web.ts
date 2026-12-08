// La sala operativa: una pagina che legge registro, stato e barre. Non scrive niente e non può dare ordini. bun run web
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Ambiente, ambienteDi, casaDesk, dirBarre, dirBarreOggi, dirEventi, dirProgetto, fileStato } from "./percorsi.ts";
import { giornoLocale, lunediDi } from "./orologio.ts";
import { validaBarre } from "./prezzi.ts";
import { type Evento, giorniRegistrati, leggiEventi } from "./registro.ts";
import type { Barra } from "./tipi.ts";

/**
 * Le giornate che la sala sa mostrare: quelle del vivo, quelle della prova automatica e quelle rigiocate.
 * «dalVivo»: chi lavora mentre la borsa è aperta tiene le barre di oggi accanto allo stato, e la pagina lo può seguire minuto per minuto.
 */
const AMBITI = [
  { id: "vivo", nome: "Dal vivo (simulato)", dalVivo: true, ambiente: (casa: string) => ambienteDi("vivo", "", casa) },
  { id: "automatica", nome: "Prova automatica (prezzi veri di oggi)", dalVivo: true, ambiente: (casa: string) => ambienteDi("replay", "automatica", casa) },
  { id: "replay", nome: "Replay", dalVivo: false, ambiente: (casa: string) => ambienteDi("replay", "", casa) },
  { id: "storico", nome: "Prova storica", dalVivo: false, ambiente: (casa: string) => ambienteDi("replay", "storico", casa) },
  { id: "sera", nome: "Prova della sera", dalVivo: false, ambiente: (casa: string) => ambienteDi("replay", "sera", casa) },
  { id: "addestramento-gestore", nome: "Addestramento · col gestore", dalVivo: false, ambiente: (casa: string) => ambienteDi("addestramento", "gestore", casa) },
  { id: "addestramento-regole", nome: "Addestramento · regole da sole", dalVivo: false, ambiente: (casa: string) => ambienteDi("addestramento", "regole-da-sole", casa) },
] as const;

export interface Indice {
  ambiti: { id: string; nome: string; dalVivo: boolean; giorni: string[] }[];
}

export interface GiornataSala {
  ambito: string;
  giorno: string;
  /** quanti eventi ha in tutto la giornata: la pagina lo rimanda indietro per chiedere solo quelli nuovi */
  totale: number;
  eventi: Evento[];
  /** per titolo, una riga per minuto: [inizio, apertura, massimo, minimo, chiusura, volume] */
  barre: Record<string, number[][]>;
  fuso: string;
  apertura: string | null;
  chiusura: string | null;
  titoli: string[];
  /** com'è il desk adesso (dal vivo e prova automatica): se è spento resta l'ultima fotografia */
  stato: { fermo: boolean; inPausa: boolean; bloccati: string[] } | null;
}

export class Sala {
  constructor(
    private casa = casaDesk(),
    private cartellaBarre = dirBarre(),
  ) {}

  indice(): Indice {
    return { ambiti: AMBITI.map((a) => ({ id: a.id, nome: a.nome, dalVivo: a.dalVivo, giorni: giorniRegistrati(dirEventi(a.ambiente(this.casa))) })) };
  }

  giornata(ambito: string, giorno: string, da = 0): GiornataSala | null {
    const voce = AMBITI.find((a) => a.id === ambito);
    if (!voce || !/^\d{4}-\d{2}-\d{2}$/.test(giorno)) return null;
    const ambiente = voce.ambiente(this.casa);
    const eventi = leggiEventi(dirEventi(ambiente), giorno);
    const inizio = eventi.find((e) => e.ruolo === "sistema" && e.tipo === "giornata")?.dati ?? {};
    const fuso = typeof inizio.fuso === "string" ? inizio.fuso : "UTC";
    const citati = eventi.map((e) => e.titolo).filter((t): t is string => typeof t === "string");
    const titoli = [...new Set([...(Array.isArray(inizio.titoli) ? (inizio.titoli as unknown[]).map(String) : []), ...citati])];
    return {
      ambito,
      giorno,
      totale: eventi.length,
      eventi: eventi.slice(Math.max(0, da)),
      barre: Object.fromEntries(titoli.map((t) => [t, this.barre(ambiente, voce.dalVivo, t, giorno, fuso).map((b) => [b.t, b.o, b.h, b.l, b.c, b.v])])),
      fuso,
      apertura: typeof inizio.apertura === "string" ? inizio.apertura : null,
      chiusura: typeof inizio.chiusura === "string" ? inizio.chiusura : null,
      titoli,
      stato: voce.dalVivo ? this.stato(ambiente) : null,
    };
  }

  /** Dal vivo le barre di oggi stanno accanto allo stato; quelle delle giornate chiuse in dati/barre, una cartella per settimana. */
  private barre(ambiente: Ambiente, dalVivo: boolean, titolo: string, giorno: string, fuso: string): Barra[] {
    if (!/^[A-Z0-9][A-Z0-9.\-]*$/.test(titolo)) return [];
    if (dalVivo) {
      try {
        const file = JSON.parse(readFileSync(join(dirBarreOggi(ambiente), `${titolo}.json`), "utf8")) as { giorno?: string };
        if (file.giorno === giorno) return validaBarre(file, titolo);
      } catch {
        // non c'è, o il desk la stava scrivendo proprio adesso: valgono quelle salvate
      }
    }
    try {
      const salvate = validaBarre(JSON.parse(readFileSync(join(this.cartellaBarre, lunediDi(giorno), `${titolo}.json`), "utf8")), titolo);
      return salvate.filter((b) => giornoLocale(b.t, fuso) === giorno);
    } catch {
      return [];
    }
  }

  private stato(ambiente: Ambiente): GiornataSala["stato"] {
    try {
      const s = JSON.parse(readFileSync(fileStato(ambiente), "utf8")) as { fermo?: boolean; inPausa?: boolean; bloccati?: Record<string, string> };
      return { fermo: Boolean(s.fermo), inPausa: Boolean(s.inPausa), bloccati: Object.keys(s.bloccati ?? {}) };
    } catch {
      return null;
    }
  }
}

const TESTATE = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  // La pagina basta a se stessa: niente script, immagini o chiamate verso l'esterno.
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

/** Solo nomi e indirizzi di casa: un sito esterno non può far leggere la sala al browser passando da un nome suo. */
export function ospiteLocale(host: string | null): boolean {
  const nome = (host ?? "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "").toLowerCase();
  return nome === "localhost" || nome === "::1" || nome.endsWith(".local") || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)\d{1,3}(\.\d{1,3}){1,2}$/.test(nome);
}

export function servitore(sala = new Sala(), pagina = () => readFileSync(join(dirProgetto(), "src", "sala.html"), "utf8")) {
  const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { ...TESTATE, "content-type": "application/json; charset=utf-8" } });
  return (richiesta: Request): Response => {
    const url = new URL(richiesta.url);
    if (!ospiteLocale(richiesta.headers.get("host"))) return json({ errore: "la sala operativa risponde solo sulla rete locale" }, 403);
    if (richiesta.method !== "GET" && richiesta.method !== "HEAD") return json({ errore: "la sala operativa si può solo guardare" }, 405);
    if (url.pathname === "/") return new Response(pagina(), { headers: { ...TESTATE, "content-type": "text/html; charset=utf-8" } });
    if (url.pathname === "/api/indice") return json(sala.indice());
    if (url.pathname === "/api/giornata") {
      const da = Number(url.searchParams.get("da") ?? 0);
      const g = Number.isInteger(da) && da >= 0 ? sala.giornata(url.searchParams.get("ambito") ?? "", url.searchParams.get("giorno") ?? "", da) : null;
      return g ? json(g) : json({ errore: "ambito o giorno non validi" }, 400);
    }
    return json({ errore: "non c'è niente a questo indirizzo" }, 404);
  };
}

/** La porta di ogni desk: quello di sempre resta sulla 4173. */
export const PORTE: Record<string, number> = { nasdaq: 4174, tokyo: 4175 };

if (import.meta.main) {
  // Di suo ascolta solo su questo computer. Per guardarla dal telefono sulla rete di casa: DESK_WEB_HOST=0.0.0.0 bun run web
  const hostname = process.env.DESK_WEB_HOST ?? "127.0.0.1";
  // Ogni desk ha la sua porta, così le sale di Milano e del Nasdaq possono restare aperte insieme.
  const port = Number(process.env.DESK_WEB_PORT) || PORTE[process.env.DESK_NOME ?? ""] || 4173;
  Bun.serve({ hostname, port, fetch: servitore() });
  console.log(`Sala operativa su http://${hostname === "0.0.0.0" ? "localhost" : hostname}:${port} — si guarda e basta: non scrive niente e non dà ordini.`);
  if (hostname !== "127.0.0.1" && hostname !== "localhost") console.log("Attenzione: così la pagina è visibile a chiunque sia sulla stessa rete.");
}
