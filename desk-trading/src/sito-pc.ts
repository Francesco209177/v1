// Il sito, sul PC. La piattaforma che si apre dal menu («Desk · piattaforma») mostra la stessa pagina del sito, con gli
// stessi dati e le stesse schermate: Oggi, Giornate, Strategia e Azioni. Qui però i dati non passano da GitHub e non sono
// cifrati: la pagina li chiede alla piattaforma, sullo stesso computer, e non servono link né codici. Non escono dal PC.
//
// I tasti della pagina, sul PC:
//   «Chiudi» e «Chiudi tutte»  lasciano la richiesta al desk acceso, come il tasto di sempre della piattaforma;
//   «Excel»                    scarica il foglio delle operazioni;
//   «Cambia strategia»         apre Telegram sul bot del sito, come sul sito: le regole cambiano solo da lì.
//
// La piattaforma di prima, con le sue sei schermate, resta a /piattaforma. Il telefono (l'app 08/18/28) vede ancora la
// sua pagina semplice.
import { fileDellApp } from "./icona.ts";
import { codiceCambiato, daTelefono, Piattaforma, servitorePiattaforma } from "./piattaforma.ts";
import { dirProgetto } from "./percorsi.ts";
import { foglioDelDesk, GIORNI_STORICO, giorniPassati, leggiBot, partiDelSito, testoPaginaPc } from "./sito.ts";
import { ospiteLocale } from "./web.ts";
import { conStoricoLondra, londraSito } from "./londra/sito.ts";
import { join } from "node:path";

/** Le stesse testate della piattaforma; in più la pagina può caricare le sue icone e il suo manifesto, da qui. */
const TESTATE = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

export interface OpzioniSitoPc {
  /** la pagina del sito già pronta per il PC */
  pagina?: () => string;
  /** il servitore della piattaforma di prima: tutto quello che non è del sito va a lui */
  piattaforma?: (r: Request) => Response;
  /** il nome del bot del sito, se il sito l'ha scritto */
  bot?: () => string | null;
  /** la cartella del sito (~/.desk-trading-sito) */
  casa?: string;
  sorgenti?: string;
  partita?: number;
  /** la cartella privata di Londra: se c'è, la pagina mostra anche Londra (solo dati derivati) */
  londra?: string;
}

export function servitoreConSito(p = new Piattaforma(), o: OpzioniSitoPc = {}) {
  const sorgenti = o.sorgenti ?? join(dirProgetto(), "src");
  const partita = o.partita ?? Date.now();
  const piattaforma = o.piattaforma ?? servitorePiattaforma(p, undefined, sorgenti, partita);
  const bot = o.bot ?? (() => leggiBot());
  // Qui si legge e basta: i report li fa il sito, le regole le cambia solo lui.
  const casaL = o.londra;
  const parti = partiDelSito(p, { bot: () => bot() ?? "", riavvia: () => "", calcola: async () => {}, casa: o.casa, ...(casaL ? { londra: () => londraSito(casaL) } : {}) });
  const storico = () => {
    const g = giorniPassati(p, GIORNI_STORICO, parti.delGiorno);
    return casaL ? conStoricoLondra(g, casaL) : g;
  };
  const html = (o.pagina ?? (() => testoPaginaPc()))();
  const app = new Map(fileDellApp().map((f) => [`/${f.percorso}`, f.contenuto]));
  const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { ...TESTATE, "content-type": "application/json; charset=utf-8" } });
  const pagina = () => new Response(html, { headers: { ...TESTATE, vary: "user-agent", "content-type": "text/html; charset=utf-8" } });
  return (richiesta: Request): Response => {
    const url = new URL(richiesta.url);
    const leggere = richiesta.method === "GET" || richiesta.method === "HEAD";
    if (!leggere || !ospiteLocale(richiesta.headers.get("host"))) return piattaforma(richiesta);
    // Sul computer la pagina del sito; sul telefono resta la sua, e «?completa» apre la piattaforma di prima.
    if (url.pathname === "/" && !daTelefono(richiesta.headers.get("user-agent")) && !url.searchParams.has("completa")) return pagina();
    if (url.pathname === "/sito") return pagina();
    if (url.pathname === "/piattaforma") return piattaforma(new Request(new URL("/?completa=1", url), { headers: richiesta.headers }));
    if (url.pathname === "/api/sito") {
      const g = storico();
      // «storico.k» dice alla pagina quando ci sono giorni passati nuovi da chiedere: qui è solo la loro firma.
      return json({ ...parti.riassunto(true), storico: { k: g.firma }, daRiavviare: codiceCambiato(sorgenti, partita) });
    }
    if (url.pathname === "/api/sito/storico") return json(storico().leggi());
    if (url.pathname === "/api/sito/excel") {
      const foglio = foglioDelDesk(p, url.searchParams.get("desk") ?? "");
      if (!foglio) return json({ errore: "nessuna operazione da mettere nel foglio" }, 404);
      return new Response(foglio.contenuto, {
        headers: {
          ...TESTATE,
          "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "content-disposition": `attachment; filename="${foglio.nome.replace(/[^A-Za-z0-9._-]/g, "_")}"`,
        },
      });
    }
    const file = app.get(url.pathname);
    if (file !== undefined) {
      const tipo = url.pathname.endsWith(".png") ? "image/png" : "application/manifest+json";
      return new Response(file, { headers: { ...TESTATE, "content-type": tipo } });
    }
    return piattaforma(richiesta);
  };
}
