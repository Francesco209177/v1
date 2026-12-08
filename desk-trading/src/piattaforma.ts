// La piattaforma: i due desk, Milano e Nasdaq, su una pagina sola. Legge in diretta registro, stato e barre che il desk o la
// prova automatica scrivono mentre lavorano. Non scrive niente e non può dare ordini. bun run piattaforma
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type Borsa, borsaChiusa } from "./calendario.ts";
import { ambienteNasdaq } from "./nasdaq.ts";
import { giornoLocale, hhmm, lunediDi, minutiLocali } from "./orologio.ts";
import { type Ambiente, ambienteDi, dirBarreOggi, dirEventi, dirProgetto, fileStato } from "./percorsi.ts";
import { validaBarre } from "./prezzi.ts";
import { type Evento, giorniRegistrati, leggiEventi } from "./registro.ts";
import { leggiRegole } from "./regole.ts";
import type { Barra, Movimento, Posizione, Verso } from "./tipi.ts";
import { ospiteLocale } from "./web.ts";

const MINUTO = 60_000;

export interface DeskPiattaforma {
  id: string;
  nome: string;
  valuta: string;
  /** ~/.desk-trading o ~/.desk-trading-nasdaq */
  casa: string;
  /** dove stanno le barre delle giornate chiuse */
  barre: string;
  /** il file delle regole */
  regole: string;
}

/** I due desk come li conosce il resto del programma: Milano nei posti di sempre, il Nasdaq nei suoi. */
export function deskDiCasa(env: Record<string, string | undefined> = process.env, casa = homedir(), progetto = dirProgetto()): DeskPiattaforma[] {
  const nasdaq = ambienteNasdaq({}, casa, progetto);
  return [
    {
      id: "milano",
      nome: "Milano",
      valuta: "€",
      casa: env.DESK_HOME ?? join(casa, ".desk-trading"),
      barre: env.DESK_DATI ?? join(progetto, "dati", "barre"),
      regole: env.DESK_REGOLE ?? join(progetto, "REGOLE.md"),
    },
    { id: "nasdaq", nome: "Nasdaq", valuta: "$", casa: nasdaq.DESK_HOME!, barre: nasdaq.DESK_DATI!, regole: nasdaq.DESK_REGOLE! },
  ];
}

/** Chi lavora mentre la borsa è aperta: il desk vero e la prova automatica. A parità di giorno vince il desk vero. */
const AMBITI = [
  { id: "vivo", nome: "Desk dal vivo (simulato)", ambiente: (casa: string) => ambienteDi("vivo", "", casa) },
  { id: "automatica", nome: "Prova automatica", ambiente: (casa: string) => ambienteDi("replay", "automatica", casa) },
] as const;

/** L'orario vero della borsa, nel suo fuso: serve solo a dire «aperta» o «chiusa». */
const SEDUTA: Partial<Record<Borsa, { da: number; a: number }>> = {
  MILANO: { da: 9 * 60, a: 17 * 60 + 30 },
  NASDAQ: { da: 9 * 60 + 30, a: 16 * 60 },
  NYSE: { da: 9 * 60 + 30, a: 16 * 60 },
  XETRA: { da: 9 * 60, a: 17 * 60 + 30 },
  TOKYO: { da: 9 * 60, a: 15 * 60 + 30 },
};

export interface StatisticheGiorno {
  giorno: string;
  /** somma dei risultati delle operazioni chiuse quel giorno */
  risultato: number;
  aperture: number;
  chiuse: number;
  vinte: number;
  long: { chiuse: number; risultato: number };
  short: { chiuse: number; risultato: number };
  /** quanto è durata in media un'operazione chiusa quel giorno */
  minutiMedi: number | null;
  /**
   * Il patrimonio all'ultima fotografia del giorno: la cassa più quello che è fermo nelle posizioni aperte, al prezzo
   * di carico (per uno short è il deposito messo da parte). Sera per sera è il saldo vero.
   */
  patrimonio: number | null;
  segnali: number;
  rifiuti: number;
  allarmi: number;
}

const cent = (x: number) => Math.round(x * 100) / 100;
const versoDi = (x: { verso?: Verso }): Verso => (x.verso === "short" ? "short" : "long");

function movimenti(eventi: Evento[]): Movimento[] {
  const fuori: Movimento[] = [];
  for (const e of eventi) {
    if (e.ruolo !== "esecutore" || (e.tipo !== "registrata" && e.tipo !== "riconciliata")) continue;
    const m = e.dati?.movimento as Movimento | undefined;
    if (m && typeof m.ts === "number" && typeof m.prezzo === "number") fuori.push(m);
  }
  return fuori;
}

function posizioniIniziali(eventi: Evento[]): Posizione[] {
  const inizio = eventi.find((e) => e.ruolo === "sistema" && e.tipo === "giornata");
  return Array.isArray(inizio?.dati?.posizioni) ? (inizio!.dati.posizioni as Posizione[]) : [];
}

/** I numeri di una giornata, tutti presi dal registro. */
export function statisticheGiorno(giorno: string, eventi: Evento[]): StatisticheGiorno {
  const s: StatisticheGiorno = {
    giorno,
    risultato: 0,
    aperture: 0,
    chiuse: 0,
    vinte: 0,
    long: { chiuse: 0, risultato: 0 },
    short: { chiuse: 0, risultato: 0 },
    minutiMedi: null,
    patrimonio: null,
    segnali: 0,
    rifiuti: 0,
    allarmi: 0,
  };
  const entrate = new Map<string, number>(posizioniIniziali(eventi).map((p) => [p.titolo, p.apertaAlle]));
  let minuti = 0;
  let conDurata = 0;
  for (const e of eventi) {
    const k = `${e.ruolo}/${e.tipo}`;
    if (k === "tecnico/segnale") s.segnali++;
    else if (k === "controllore/rifiuto") s.rifiuti++;
    else if (k === "sistema/allarme" || k === "tecnico/prezzo_fermo") s.allarmi++;
    if ((k === "sistema/giornata" || k === "esecutore/registrata" || k === "esecutore/riconciliata") && typeof e.dati?.saldo === "number") {
      const fermi = Array.isArray(e.dati.posizioni) ? (e.dati.posizioni as Posizione[]) : [];
      s.patrimonio = cent(e.dati.saldo + fermi.reduce((t, p) => t + (p.prezzoCarico || 0) * (p.quantita || 0), 0));
    }
  }
  for (const m of movimenti(eventi)) {
    if (m.risultato === null || m.risultato === undefined) {
      s.aperture++;
      entrate.set(m.titolo, m.ts);
      continue;
    }
    s.chiuse++;
    s.risultato += m.risultato;
    if (m.risultato > 0) s.vinte++;
    const lato = s[versoDi(m)];
    lato.chiuse++;
    lato.risultato = cent(lato.risultato + m.risultato);
    const da = entrate.get(m.titolo);
    if (typeof da === "number" && m.ts >= da) {
      minuti += (m.ts - da) / MINUTO;
      conDurata++;
    }
    entrate.delete(m.titolo);
  }
  s.risultato = cent(s.risultato);
  s.minutiMedi = conDurata ? Math.round(minuti / conDurata) : null;
  return s;
}

/**
 * Il risultato della giornata minuto per minuto: quello già incassato più quello delle posizioni aperte ai prezzi di
 * quel minuto. Ogni punto è [inizio del minuto, risultato].
 */
export function curvaGiorno(eventi: Evento[], barreDi: (titolo: string) => Barra[]): [number, number][] {
  const mov = movimenti(eventi).sort((a, b) => a.ts - b.ts);
  const iniziali = posizioniIniziali(eventi);
  if (!mov.length && !iniziali.length) return [];
  const titoli = [...new Set([...iniziali.map((p) => p.titolo), ...mov.map((m) => m.titolo)])];
  const barre = new Map(titoli.map((t) => [t, barreDi(t)]));
  let da = Infinity;
  let a = -Infinity;
  for (const b of barre.values()) {
    if (b.length) {
      da = Math.min(da, b[0]!.t);
      a = Math.max(a, b.at(-1)!.t);
    }
  }
  for (const m of mov) {
    da = Math.min(da, Math.floor(m.ts / MINUTO) * MINUTO);
    a = Math.max(a, Math.floor(m.ts / MINUTO) * MINUTO);
  }
  if (!Number.isFinite(da) || !Number.isFinite(a) || a - da > 24 * 60 * MINUTO) return [];

  const aperte = new Map<string, { quantita: number; carico: number; verso: Verso }>(
    iniziali.map((p) => [p.titolo, { quantita: p.quantita, carico: p.prezzoCarico, verso: versoDi(p) }]),
  );
  const ultimo = new Map<string, number>();
  const indici = new Map<string, number>(titoli.map((t) => [t, 0]));
  let incassato = 0;
  let j = 0;
  const punti: [number, number][] = [];
  for (let t = da; t <= a; t += MINUTO) {
    // Il desk registra un'operazione appena dopo la chiusura del minuto che l'ha fatta scattare.
    while (j < mov.length && mov[j]!.ts < t + MINUTO) {
      const m = mov[j++]!;
      if (m.risultato === null || m.risultato === undefined) aperte.set(m.titolo, { quantita: m.quantita, carico: m.prezzo, verso: versoDi(m) });
      else {
        incassato += m.risultato;
        aperte.delete(m.titolo);
      }
    }
    for (const titolo of titoli) {
      const b = barre.get(titolo)!;
      let i = indici.get(titolo)!;
      while (i < b.length && b[i]!.t <= t) ultimo.set(titolo, b[i++]!.c);
      indici.set(titolo, i);
    }
    let inCorso = 0;
    for (const [titolo, p] of aperte) {
      const prezzo = ultimo.get(titolo) ?? p.carico;
      inCorso += p.quantita * (prezzo - p.carico) * (p.verso === "short" ? -1 : 1);
    }
    punti.push([t, cent(incassato + inCorso)]);
  }
  return punti;
}

/** Le righe che contano dell'ultimo studio salvato (bun ricerca/studio.ts): il periodo e il verdetto. */
export function riassuntoStudio(testo: string): string[] {
  const righe = testo.split("\n");
  const fuori: string[] = [];
  const intestazione = righe.find((r) => /^STUDIO DELLE REGOLE/.test(r.trim()) || /^FOTOGRAFIA/.test(r.trim()));
  if (intestazione) fuori.push(intestazione.trim());
  const periodo = righe.find((r) => /^\d+ giornat/.test(r.trim()));
  if (periodo) fuori.push(periodo.trim());
  const i = righe.findIndex((r) => r.trim().startsWith("1) LE REGOLE DI ADESSO"));
  if (i >= 0 && righe[i + 1]?.trim()) fuori.push(`Regole di adesso: ${righe[i + 1]!.trim()}`);
  const v = righe.findIndex((r) => r.trim().startsWith("VERDETTO"));
  if (v >= 0) {
    fuori.push(righe[v]!.trim());
    if (righe[v + 1]?.trim()) fuori.push(righe[v + 1]!.trim());
  }
  return fuori;
}

export interface PanoramicaDesk {
  id: string;
  nome: string;
  valuta: string;
  borsa: string | null;
  fuso: string | null;
  /** la finestra in cui opera il desk, nel fuso della borsa */
  orari: { apertura: string; chiusura: string } | null;
  seduta: { da: string; a: string } | null;
  mercato: { aperto: boolean; perche: string };
  capitale: number | null;
  posizioniMassime: number | null;
  titoli: number;
  regole: { nome: string; verso: string; testo: Record<string, string> }[];
  erroreRegole: string | null;
  ambiti: { id: string; nome: string; giorni: string[] }[];
  /** l'ambito e il giorno più recenti: quelli che la pagina segue dal vivo */
  diretta: { ambito: string; giorno: string } | null;
  giornate: StatisticheGiorno[];
  studio: { quando: number; righe: string[] } | null;
  stato: { fermo: boolean; inPausa: boolean; bloccati: string[] } | null;
}

export interface GiornataPiattaforma {
  desk: string;
  ambito: string;
  giorno: string;
  totale: number;
  eventi: Evento[];
  fuso: string;
  apertura: string | null;
  chiusura: string | null;
  titoli: string[];
  /** le barre al minuto del solo titolo chiesto: [inizio, apertura, massimo, minimo, chiusura, volume] */
  barre: Record<string, number[][]>;
  /** per ogni titolo con prezzi: [inizio dell'ultimo minuto, ultimo prezzo, primo prezzo del giorno] */
  ultimi: Record<string, [number, number, number]>;
  curva: [number, number][];
  stato: { fermo: boolean; inPausa: boolean; bloccati: string[] } | null;
}

const TITOLO_VALIDO = /^[A-Z0-9][A-Z0-9.\-]*$/;
const GIORNO_VALIDO = /^\d{4}-\d{2}-\d{2}$/;

export class Piattaforma {
  private cache = new Map<string, { firma: string; valore: unknown }>();

  constructor(
    readonly desk: DeskPiattaforma[] = deskDiCasa(),
    private adesso: () => number = Date.now,
  ) {}

  /** Rilegge un file solo se è cambiato: le prove riscrivono le barre ogni minuto, la pagina chiede ogni pochi secondi. */
  private letto<T>(file: string, leggi: (testo: string) => T): T | null {
    let firma: string;
    try {
      const s = statSync(file);
      firma = `${s.mtimeMs}:${s.size}`;
    } catch {
      this.cache.delete(file);
      return null;
    }
    const visto = this.cache.get(file);
    if (visto && visto.firma === firma) return visto.valore as T;
    try {
      const valore = leggi(readFileSync(file, "utf8"));
      this.cache.set(file, { firma, valore });
      return valore;
    } catch {
      // scritto a metà proprio adesso: al prossimo giro sarà intero
      return (visto?.valore as T | undefined) ?? null;
    }
  }

  private trova(id: string): DeskPiattaforma | null {
    return this.desk.find((d) => d.id === id) ?? null;
  }

  private ambiente(d: DeskPiattaforma, ambito: string): Ambiente | null {
    return AMBITI.find((a) => a.id === ambito)?.ambiente(d.casa) ?? null;
  }

  private eventi(ambiente: Ambiente, giorno: string): Evento[] {
    const file = join(dirEventi(ambiente), `${giorno}.jsonl`);
    if (!existsSync(file)) return [];
    return this.letto(file, () => leggiEventi(dirEventi(ambiente), giorno)) ?? [];
  }

  /** Le barre di oggi stanno accanto allo stato; quelle delle giornate chiuse nella cartella delle barre, una per settimana. */
  private barre(d: DeskPiattaforma, ambiente: Ambiente, titolo: string, giorno: string, fuso: string): Barra[] {
    if (!TITOLO_VALIDO.test(titolo)) return [];
    const oggi = this.letto(join(dirBarreOggi(ambiente), `${titolo}.json`), (testo) => {
      const file = JSON.parse(testo) as { giorno?: string };
      return { giorno: file.giorno, barre: validaBarre(file, titolo) };
    });
    if (oggi && oggi.giorno === giorno && oggi.barre.length) return oggi.barre;
    const settimana = this.letto(join(d.barre, lunediDi(giorno), `${titolo}.json`), (testo) => validaBarre(JSON.parse(testo), titolo));
    return settimana ? settimana.filter((b) => giornoLocale(b.t, fuso) === giorno) : [];
  }

  private stato(ambiente: Ambiente): GiornataPiattaforma["stato"] {
    const s = this.letto(fileStato(ambiente), (testo) => JSON.parse(testo) as { fermo?: boolean; inPausa?: boolean; bloccati?: Record<string, string> });
    return s ? { fermo: Boolean(s.fermo), inPausa: Boolean(s.inPausa), bloccati: Object.keys(s.bloccati ?? {}) } : null;
  }

  private regoleDi(d: DeskPiattaforma) {
    try {
      return { regole: leggiRegole(readFileSync(d.regole, "utf8")), errore: null };
    } catch (e) {
      return { regole: null, errore: existsSync(d.regole) ? String((e as Error).message).split("\n")[0]! : "il file delle regole non c'è" };
    }
  }

  panoramica(): { ora: number; desk: PanoramicaDesk[] } {
    const ora = this.adesso();
    return {
      ora,
      desk: this.desk.map((d) => {
        const { regole, errore } = this.regoleDi(d);
        const ambiti = AMBITI.map((a) => ({ id: a.id, nome: a.nome, giorni: giorniRegistrati(dirEventi(a.ambiente(d.casa))) }));
        let diretta: PanoramicaDesk["diretta"] = null;
        for (const a of ambiti) {
          const ultimo = a.giorni.at(-1);
          if (ultimo && (!diretta || ultimo > diretta.giorno)) diretta = { ambito: a.id, giorno: ultimo };
        }
        const ambienteDiretta = diretta ? this.ambiente(d, diretta.ambito) : null;
        const giorni = diretta ? ambiti.find((a) => a.id === diretta!.ambito)!.giorni : [];
        const giornate = ambienteDiretta ? giorni.map((g) => statisticheGiorno(g, this.eventi(ambienteDiretta, g))) : [];
        const studio = this.letto(join(d.casa, "studio.txt"), riassuntoStudio);
        let quandoStudio = 0;
        try {
          quandoStudio = statSync(join(d.casa, "studio.txt")).mtimeMs;
        } catch {
          // nessuno studio salvato
        }
        const borsa = regole?.orari.borsa ?? null;
        const fuso = regole?.orari.fuso ?? null;
        const seduta = borsa ? (SEDUTA[borsa] ?? null) : null;
        let mercato = { aperto: false, perche: "orari sconosciuti" };
        if (borsa && fuso && seduta) {
          const giorno = giornoLocale(ora, fuso);
          const minuti = minutiLocali(ora, fuso);
          const chiusa = borsaChiusa(giorno, borsa);
          if (chiusa) mercato = { aperto: false, perche: chiusa };
          else if (minuti < seduta.da) mercato = { aperto: false, perche: `apre alle ${hhmm(seduta.da)}` };
          else if (minuti >= seduta.a) mercato = { aperto: false, perche: `ha chiuso alle ${hhmm(seduta.a)}` };
          else mercato = { aperto: true, perche: `chiude alle ${hhmm(seduta.a)}` };
        }
        return {
          id: d.id,
          nome: d.nome,
          valuta: d.valuta,
          borsa,
          fuso,
          orari: regole ? { apertura: hhmm(regole.orari.apertura), chiusura: hhmm(regole.orari.chiusura) } : null,
          seduta: seduta ? { da: hhmm(seduta.da), a: hhmm(seduta.a) } : null,
          mercato,
          capitale: regole?.limiti.capitale ?? null,
          posizioniMassime: regole?.limiti.posizioniAperte ?? null,
          titoli: regole?.titoli.length ?? 0,
          regole: (regole?.regole ?? []).map((r) => ({ nome: r.nome, verso: r.verso, testo: r.testo })),
          erroreRegole: errore,
          ambiti,
          diretta,
          giornate,
          studio: studio && studio.length ? { quando: quandoStudio, righe: studio } : null,
          stato: ambienteDiretta ? this.stato(ambienteDiretta) : null,
        };
      }),
    };
  }

  giornata(desk: string, ambito: string, giorno: string, da = 0, titolo = "", ultimi = false): GiornataPiattaforma | null {
    const d = this.trova(desk);
    const ambiente = d ? this.ambiente(d, ambito) : null;
    if (!d || !ambiente || !GIORNO_VALIDO.test(giorno)) return null;
    const eventi = this.eventi(ambiente, giorno);
    const inizio = eventi.find((e) => e.ruolo === "sistema" && e.tipo === "giornata")?.dati ?? {};
    const fuso = typeof inizio.fuso === "string" ? inizio.fuso : (this.regoleDi(d).regole?.orari.fuso ?? "UTC");
    const citati = eventi.map((e) => e.titolo).filter((t): t is string => typeof t === "string");
    const titoli = [...new Set([...(Array.isArray(inizio.titoli) ? (inizio.titoli as unknown[]).map(String) : []), ...citati])].filter((t) => TITOLO_VALIDO.test(t));
    const barreDi = (t: string) => this.barre(d, ambiente, t, giorno, fuso);
    const barre: Record<string, number[][]> = {};
    if (titolo && titoli.includes(titolo)) barre[titolo] = barreDi(titolo).map((b) => [b.t, b.o, b.h, b.l, b.c, b.v]);
    const prezzi: GiornataPiattaforma["ultimi"] = {};
    if (ultimi) {
      for (const t of titoli) {
        const b = barreDi(t);
        if (b.length) prezzi[t] = [b.at(-1)!.t, b.at(-1)!.c, b[0]!.o];
      }
    }
    return {
      desk,
      ambito,
      giorno,
      totale: eventi.length,
      eventi: eventi.slice(Math.max(0, da)),
      fuso,
      apertura: typeof inizio.apertura === "string" ? inizio.apertura : null,
      chiusura: typeof inizio.chiusura === "string" ? inizio.chiusura : null,
      titoli,
      barre,
      ultimi: prezzi,
      curva: curvaGiorno(eventi, barreDi),
      stato: this.stato(ambiente),
    };
  }
}

const TESTATE = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  // La pagina basta a se stessa: niente script, immagini o chiamate verso l'esterno.
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

export function servitorePiattaforma(p = new Piattaforma(), pagina = () => readFileSync(join(dirProgetto(), "src", "piattaforma.html"), "utf8")) {
  const json = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { ...TESTATE, "content-type": "application/json; charset=utf-8" } });
  return (richiesta: Request): Response => {
    const url = new URL(richiesta.url);
    if (!ospiteLocale(richiesta.headers.get("host"))) return json({ errore: "la piattaforma risponde solo sulla rete locale" }, 403);
    if (richiesta.method !== "GET" && richiesta.method !== "HEAD") return json({ errore: "la piattaforma si può solo guardare: non dà ordini" }, 405);
    if (url.pathname === "/") return new Response(pagina(), { headers: { ...TESTATE, "content-type": "text/html; charset=utf-8" } });
    if (url.pathname === "/api/panoramica") return json(p.panoramica());
    if (url.pathname === "/api/giornata") {
      const q = url.searchParams;
      const da = Number(q.get("da") ?? 0);
      const g = Number.isInteger(da) && da >= 0 ? p.giornata(q.get("desk") ?? "", q.get("ambito") ?? "", q.get("giorno") ?? "", da, q.get("titolo") ?? "", q.get("ultimi") === "1") : null;
      return g ? json(g) : json({ errore: "desk, ambito o giorno non validi" }, 400);
    }
    return json({ errore: "non c'è niente a questo indirizzo" }, 404);
  };
}

export const PORTA_PIATTAFORMA = 4180;

if (import.meta.main) {
  // Di suo ascolta solo su questo computer. Per guardarla dal telefono sulla rete di casa: DESK_WEB_HOST=0.0.0.0 bun run piattaforma
  const hostname = process.env.DESK_WEB_HOST ?? "127.0.0.1";
  const port = Number(process.env.DESK_PIATTAFORMA_PORT) || PORTA_PIATTAFORMA;
  Bun.serve({ hostname, port, fetch: servitorePiattaforma() });
  console.log(`Piattaforma su http://${hostname === "0.0.0.0" ? "localhost" : hostname}:${port} — Milano e Nasdaq insieme. Si guarda e basta: non scrive niente e non dà ordini.`);
  if (hostname !== "127.0.0.1" && hostname !== "localhost") console.log("Attenzione: così la pagina è visibile a chiunque sia sulla stessa rete.");
}
