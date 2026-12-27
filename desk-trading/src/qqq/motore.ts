// I due desk QQQ dal vivo, in SIMULAZIONE: nessun broker, nessun conto, nessun ordine vero.
//
// Una fonte sola di prezzi, due conti che non si parlano: ognuno ha il suo file, e un guasto in uno non ferma l'altro. Ogni
// minuto finito passa da «avanza» (regole.ts), la stessa funzione provata uguale ai backtest. Un minuto elaborato non si
// rivede più, nemmeno se dopo arrivano dati diversi: quello che non si sapeva in tempo non si finge di averlo saputo.
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { frazionamenti, righe } from "../../ricerca/tutto-nasdaq.ts";
import { borsaChiusa } from "../calendario.ts";
import { FonteEodhd, scaricaVero } from "../eodhd.ts";
import { leggiJson, scriviJson } from "../londra/archivio.ts";
import { aggiungiGiorni, giornoLocale, istante, oraLocale } from "../orologio.ts";
import { ErroreFonte } from "../prezzi.ts";
import type { Barra } from "../tipi.ts";
import {
  apri,
  avanza,
  BANDA,
  type Conto,
  chiudiStimata,
  contoNuovo,
  esito,
  finisci,
  fondoDi,
  type Indicatori,
  indicatori,
  type Mercato,
  type Operazione,
  patrimonio,
  type Riga,
  riga,
  rigioca,
  serve,
  SGUARDI,
  type Variante,
  VARIANTI,
  type Verso,
} from "./regole.ts";

const MINUTO = 60_000;
export const FUSO = "America/New_York";
const APERTURA = 570;
export const TITOLI = ["QQQ", "TQQQ", "SQQQ"] as const;
type Titolo = (typeof TITOLI)[number];
/** Quanto si aspetta un minuto che serve, prima di trattarlo come mancante. */
export const ATTESA = 2 * MINUTO;
/** Un segnale saputo più tardi di così è perso: quel giorno non si entra, invece di fare un'operazione diversa. */
export const PERSO = 3 * MINUTO;
/** Con una posizione aperta, tanti minuti di fila senza prezzo vogliono dire che lo stop non si può giudicare. */
const BUCO = 10;
/** Dopo tanto dalla chiusura lo storico della giornata di solito c'è. */
const STORICO_PRONTO = 3 * 60 * MINUTO;
/** Chiusure decise all'ultimo, che nessuna regola prevede: lutti nazionali e l'uragano Sandy. */
const STRAORDINARIE = new Set(["2004-06-11", "2007-01-02", "2012-10-29", "2012-10-30", "2018-12-05", "2025-01-09"]);

/** I minuti di quella seduta: 390, 210 se è corta, 0 se la borsa è chiusa. */
export function minutiDi(giorno: string): number {
  const perche = STRAORDINARIE.has(giorno) ? "chiusura straordinaria" : borsaChiusa(giorno, "NASDAQ");
  return perche === null ? 390 : perche.startsWith("seduta corta") ? 210 : 0;
}
export const aperturaDi = (giorno: string): number => +istante(giorno, APERTURA, FUSO);
/** Le ultime n sedute prima di quel giorno, la più vecchia per prima. */
export function sedutePrima(giorno: string, n: number): string[] {
  const out: string[] = [];
  for (let g = aggiungiGiorni(giorno, -1); out.length < n; g = aggiungiGiorni(g, -1)) if (minutiDi(g)) out.unshift(g);
  return out;
}
export function prossimaSeduta(giorno: string): string {
  let g = giorno;
  while (!minutiDi(g)) g = aggiungiGiorni(g, 1);
  return g;
}
export const oraItalia = (t: number) => oraLocale(t, "Europe/Rome");

export interface FonteQqq {
  /** gli ultimi minuti chiusi, circa due ore */
  vive(titolo: Titolo): Promise<Barra[]>;
  /** i minuti di quei giorni, estremi compresi */
  storia(titolo: Titolo, dal: string, al: string): Promise<Barra[]>;
  frazionamenti(): Promise<{ data: string; rapporto: number }[]>;
}

/** La fonte dei desk, con la loro chiave. Lo storico passa dalla stessa lettura che ha fatto gli archivi dei backtest. */
export function fonteVera(chiave: string, scarica = scaricaVero): FonteQqq {
  const eodhd = new FonteEodhd(chiave, scarica);
  return {
    vive: async (t) => (await eodhd.barre(`${t}.US`, new Date())).map((b) => ({ t: b.t, o: +b.o.toFixed(4), h: +b.h.toFixed(4), l: +b.l.toFixed(4), c: +b.c.toFixed(4), v: Math.round(b.v) })),
    storia: async (t, dal, al) => {
      const [da, a] = [+istante(dal, 0, FUSO) / 1000, +istante(aggiungiGiorni(al, 1), 0, FUSO) / 1000 - 60];
      const r = await scarica(`https://eodhd.com/api/intraday/${t}.US?interval=1m&fmt=csv&from=${da}&to=${a}&api_token=${encodeURIComponent(chiave)}`, 120_000).catch(() => null);
      const testo = r?.stato === 200 ? righe(r.corpo) : null;
      if (testo === null) throw new ErroreFonte(`lo storico di ${t} non arriva${r ? ` (risposta ${r.stato})` : ""}`, "rete");
      return testo.split("\n").flatMap((x) => {
        const [s, o, h, l, c, v] = x.split(",").map(Number) as [number, number, number, number, number, number];
        return s ? [{ t: s * 1000, o, h, l, c, v }] : [];
      });
    },
    frazionamenti: async () => {
      const { csv, mancano } = await frazionamenti({ chiave, titoli: ["QQQ"], scarica });
      if (mancano.length) throw new ErroreFonte("non so se QQQ si è frazionato", "rete");
      return csv.trim().split("\n").slice(1).map((x) => ({ data: x.split(",")[1]!, rapporto: Number(x.split(",")[2]) }));
    },
  };
}

export interface Manuale {
  id: Variante["id"];
  giorno: string;
  chiesta: number;
  stato: "attesa" | "fatta" | "annullata";
  verso: Verso;
  pezzi: number;
  prezzo: number;
  /** all'apertura di quale minuto si sarebbe usciti */
  uscitaM: number | null;
  uscita: number | null;
  netto: number | null;
  /** com'è finita la stessa operazione nel conto automatico */
  automatica: number | null;
}
export interface Riconciliazione {
  giorno: string;
  id: Variante["id"];
  uguale: boolean;
  vivo: { verso: Verso | 0; m: number | null; uscitaM: number | null; netto: number };
  storico: { verso: Verso | 0; m: number | null; uscitaM: number | null; netto: number };
}
/** Quello che serve a rifare una giornata: gli indicatori di quella mattina, i conti com'erano, i minuti visti. */
interface FileGiorno {
  giorno: string;
  indicatori: Indicatori | null;
  prima: Record<string, Conto>;
  minuti: Record<Titolo, Barra[]>;
  latenze: number[];
}
export interface Preparazione {
  dal: string;
  al: string;
  /** gli sguardi che oggi possono dare un segnale: gli altri non hanno 28 sedute con quel minuto */
  buoni: number[];
  note: string[];
}

export const casaQqq = (): string => process.env.DESK_QQQ_CASA || join(homedir(), ".desk-trading-qqq");
const VUOTE = (): Record<Titolo, Map<number, Barra>> => ({ QQQ: new Map(), TQQQ: new Map(), SQQQ: new Map() });
export const mediana = (x: number[]): number | null => (x.length ? [...x].sort((a, b) => a - b)[x.length >> 1]! : null);

export class Motore {
  conti: Record<string, Conto> = {};
  manuali: Manuale[];
  riconciliazioni: Riconciliazione[];
  errori: Record<string, string | null> = {};
  testo = "Avvio.";
  battito = 0;
  giorno = "";
  minuti = 0;
  ind: Indicatori | null = null;
  preparazione: Preparazione | null = null;
  latenze: number[] = [];
  private barre = VUOTE();
  private prima: Record<string, Conto> = {};
  private riprova = 0;
  /** sono arrivati minuti non ancora salvati */
  private nuovi = false;

  constructor(private d: { casa: string; adesso: () => number; fonte: FonteQqq; di?: (riga: string) => void }) {
    for (const v of VARIANTI) this.conti[v.id] = leggiJson<Conto>(this.file(`conto-${v.id}.json`)) ?? contoNuovo(v);
    this.manuali = leggiJson<Manuale[]>(this.file("chiusure-a-mano.json")) ?? [];
    this.riconciliazioni = leggiJson<Riconciliazione[]>(this.file("riconciliazioni.json")) ?? [];
    const st = leggiJson<{ battito: number; testo: string }>(this.file("stato.json"));
    if (st) [this.battito, this.testo] = [st.battito, st.testo];
    const giorno = this.conti[15]?.oggi?.giorno ?? this.conti[16]?.oggi?.giorno ?? this.conti[15]?.giornate.at(-1)?.giorno;
    if (giorno) this.carica(giorno);
  }

  private file = (nome: string) => join(this.d.casa, nome);
  private fileGiorno = (g: string) => this.file(join("giorni", `${g}.json`));
  /** Il registro locale: una riga per ogni cosa successa, con l'ora italiana. */
  private scrivi(testo: string): void {
    const t = this.d.adesso();
    const riga = `${giornoLocale(t, "Europe/Rome")} ${oraItalia(t)} ${testo}`;
    mkdirSync(dirname(this.file("registro.log")), { recursive: true, mode: 0o700 });
    appendFileSync(this.file("registro.log"), `${riga}\n`, { mode: 0o600 });
    this.d.di?.(testo);
  }
  private salvaConto = (id: string | number) => scriviJson(this.file(`conto-${id}.json`), this.conti[id]);
  private carica(giorno: string): void {
    const f = leggiJson<FileGiorno>(this.fileGiorno(giorno));
    [this.giorno, this.minuti, this.preparazione] = [giorno, minutiDi(giorno), null];
    this.ind = f?.indicatori ?? null;
    this.prima = f?.prima ?? {};
    this.latenze = f?.latenze ?? [];
    this.barre = VUOTE();
    const da = aperturaDi(giorno);
    for (const t of TITOLI) for (const b of f?.minuti[t] ?? []) this.barre[t].set((b.t - da) / MINUTO, b);
  }
  private salvaGiorno(): void {
    this.nuovi = false;
    const minuti = Object.fromEntries(TITOLI.map((t) => [t, [...this.barre[t].values()].sort((a, b) => a.t - b.t)])) as FileGiorno["minuti"];
    scriviJson(this.fileGiorno(this.giorno), { giorno: this.giorno, indicatori: this.ind, prima: this.prima, minuti, latenze: this.latenze } satisfies FileGiorno);
  }
  /** Il mercato di oggi come lo vedono le regole. */
  private mercato(): Mercato {
    const da = aperturaDi(this.giorno);
    return Object.fromEntries(TITOLI.map((t) => [t, riga(this.barre[t].values(), da, this.minuti)])) as unknown as Mercato;
  }

  /** Un giro. Restituisce tra quanti millisecondi rifarlo. Un guasto della fonte non ferma niente: si riprova. */
  async giro(): Promise<number> {
    let fra: number;
    try {
      fra = await this.passo();
    } catch (e) {
      if (!(e instanceof ErroreFonte)) throw e;
      this.testo = `La fonte dei prezzi non va: ${e.message}. Riprovo.`;
      fra = Math.max(5000, Math.min(2 * MINUTO, e.riprovaTraMs));
    }
    this.battito = this.d.adesso();
    scriviJson(this.file("stato.json"), { battito: this.battito, testo: this.testo });
    return fra;
  }

  private async passo(): Promise<number> {
    const adesso = this.d.adesso();
    const giorno = giornoLocale(adesso, FUSO);
    await this.recupera(giorno, adesso);
    const n = minutiDi(giorno);
    const da = aperturaDi(giorno);
    const finita = VARIANTI.every((v) => this.conti[v.id]!.giornate.at(-1)?.giorno === giorno);
    if (!n || finita || adesso > da + n * MINUTO + STORICO_PRONTO) {
      const g = prossimaSeduta(n ? aggiungiGiorni(giorno, 1) : giorno);
      this.testo = `${n ? "Seduta finita, nessuna posizione aperta" : `Borsa chiusa (${borsaChiusa(giorno, "NASDAQ") ?? "chiusura straordinaria"})`}. Prossima apertura ${dataItalia(g)} alle ${oraItalia(aperturaDi(g))}${minutiDi(g) < 390 ? ", seduta corta" : ""}.`;
      return Math.max(1000, Math.min(5 * MINUTO, aperturaDi(g) - 40 * MINUTO - adesso));
    }
    if (adesso < da - 40 * MINUTO) {
      this.testo = `Aspetto l'apertura: oggi alle ${oraItalia(da)}.`;
      return Math.min(5 * MINUTO, da - 40 * MINUTO - adesso + 1000);
    }
    if (this.giorno !== giorno) this.carica(giorno);
    if (!this.preparazione && adesso >= this.riprova) await this.prepara(adesso);
    if (adesso < da + MINUTO) {
      this.testo = this.preparazione ? `Pronti. Apertura alle ${oraItalia(da)}, primo sguardo alle ${oraItalia(da + 30 * MINUTO)}.` : this.testo;
      return Math.max(1000, Math.min(MINUTO, da + MINUTO + 2000 - adesso));
    }
    if (!this.preparazione) return 15_000;

    const ora = Math.min(n - 1, Math.floor((adesso - da) / MINUTO) - 1);
    const attesi = await this.prendi(ora, da);
    const mercato = this.mercato();
    for (const v of VARIANTI) {
      try {
        this.elabora(v, giorno, n, ora, da, mercato);
        this.errori[v.id] = null;
      } catch (e) {
        // un desk che si rompe non tocca l'altro, e il suo file resta com'era
        this.errori[v.id] = e instanceof Error ? e.message : "errore imprevisto";
        this.conti[v.id] = leggiJson<Conto>(this.file(`conto-${v.id}.json`)) ?? contoNuovo(v);
        this.scrivi(`${v.nome}: errore, resta fermo a prima: ${this.errori[v.id]}`);
      }
    }
    this.aMano(giorno, da, mercato);
    if (this.nuovi) this.salvaGiorno();
    this.testo = this.racconta(da, n);
    const indietro = VARIANTI.some((v) => (this.conti[v.id]!.oggi?.fatto ?? n) < ora);
    if (attesi || indietro) return 3000;
    return Math.max(1000, da + (ora + 2) * MINUTO + 2000 - this.d.adesso());
  }

  /** Le 28 sedute prima, solo per gli indicatori. Restano in memoria: su disco va solo quello che se ne ricava. */
  private async prepara(adesso: number): Promise<void> {
    this.riprova = adesso + MINUTO;
    const giorni = sedutePrima(this.giorno, BANDA);
    const [barre, split] = await Promise.all([this.d.fonte.storia("QQQ", giorni[0]!, giorni.at(-1)!), this.d.fonte.frazionamenti()]);
    const perGiorno = new Map<string, Barra[]>();
    for (const b of barre) {
      const g = giornoLocale(b.t, FUSO);
      if (!perGiorno.has(g)) perGiorno.set(g, []);
      perGiorno.get(g)!.push(b);
    }
    const sedute = giorni.map((g) => ({
      giorno: g,
      riga: riga(perGiorno.get(g) ?? [], aperturaDi(g), minutiDi(g)),
      divisore: split.filter((s) => s.data > g && s.data <= this.giorno).reduce((x, s) => x * s.rapporto, 1),
    }));
    const piena = (r: Riga) => r.filter(Boolean).length / r.length;
    const vuote = sedute.filter((s) => !s.riga.some(Boolean));
    if (vuote.length) {
      this.testo = `La fonte non dà la seduta del ${dataItalia(vuote.at(-1)!.giorno)}: senza le 28 sedute non opero. Riprovo.`;
      return;
    }
    const ieri = sedute.at(-1)!;
    // lo storico di ieri può completarsi in mattinata: si aspetta fino a poco prima del primo sguardo
    if ((!ieri.riga.at(-1) || piena(ieri.riga) < 0.98) && adesso < aperturaDi(this.giorno) + 25 * MINUTO) {
      this.testo = "Lo storico di ieri non è ancora completo: riprovo.";
      return;
    }
    this.ind = indicatori(sedute);
    const buoni = SGUARDI.filter((m, k) => m < this.minuti && this.minuti - (m + 1) >= 60 && this.ind!.media[k] !== null);
    const note: string[] = [];
    if (this.ind.ieri === null) note.push("Manca la chiusura di ieri: oggi nessun segnale, come nei backtest.");
    const corte = sedute.filter((s) => s.riga.length < 390);
    if (corte.length) note.push(`Tra le 28 sedute ${corte.length === 1 ? "ce n'è una corta" : `ce ne sono ${corte.length} corte`}: dopo le ${oraItalia(aperturaDi(this.giorno) + 210 * MINUTO)} oggi non ci sono segnali, come nei backtest.`);
    if (split.some((s) => s.data > giorni[0]! && s.data <= this.giorno)) note.push("QQQ si è frazionato in questo periodo: i prezzi di prima sono corretti.");
    if (this.ind.crescita !== null && this.ind.crescita > 0.02) note.push("QQQ è cresciuto oltre il 2% in 20 sedute: oggi gli short sono vietati.");
    this.preparazione = { dal: giorni[0]!, al: giorni.at(-1)!, buoni, note };
    if (!Object.keys(this.prima).length) this.prima = structuredClone(this.conti);
    this.salvaGiorno();
    this.scrivi(`Indicatori pronti dalle 28 sedute ${giorni[0]} – ${giorni.at(-1)}. Sguardi utili: ${buoni.length}. ${note.join(" ")}`.trim());
    await this.riconcilia(ieri.giorno, ieri.riga);
  }

  /** I minuti appena chiusi. true se quello più recente di un titolo che serve non è ancora arrivato. */
  private async prendi(ora: number, da: number): Promise<boolean> {
    const servono = new Set<Titolo>(["QQQ"]);
    for (const v of VARIANTI) {
      const o = this.conti[v.id]!.oggi;
      if (o?.posizione) servono.add(fondoDi(o.posizione.verso));
      if (o?.ingresso) servono.add(fondoDi(o.ingresso.verso));
    }
    for (const x of this.manuali) if (x.stato === "attesa" && x.giorno === this.giorno) servono.add(fondoDi(x.verso));
    const mancano = [...servono].filter((t) => !this.barre[t].has(ora));
    await Promise.all(
      mancano.map(async (t) => {
        const nuove = await this.d.fonte.vive(t);
        const saputo = this.d.adesso();
        for (const b of nuove) {
          const m = (b.t - da) / MINUTO;
          // il primo valore visto resta: un minuto già usato non cambia dopo
          if (Number.isInteger(m) && m >= 0 && m < this.minuti && b.t + MINUTO <= saputo && !this.barre[t].has(m)) {
            this.barre[t].set(m, b);
            this.nuovi = true;
            // si misura solo se si stava già guardando: dopo una ripartenza il ritardo sarebbe il nostro
            if (t === "QQQ" && m === ora && saputo - this.battito < 1.5 * MINUTO) this.latenze.push(Math.round((saputo - b.t - MINUTO) / 100) / 10);
          }
        }
      }),
    );
    return [...servono].some((t) => !this.barre[t].has(ora)) && this.d.adesso() - (da + (ora + 1) * MINUTO) < ATTESA;
  }

  private elabora(v: Variante, giorno: string, n: number, ora: number, da: number, mercato: Mercato): void {
    const c = this.conti[v.id]!;
    if (c.giornate.at(-1)?.giorno === giorno) return;
    if (!c.oggi) apri(c, giorno, n);
    const o = c.oggi!;
    let mosso = false;
    while (o.fatto < ora) {
      const m = o.fatto + 1;
      const passato = this.d.adesso() - (da + (m + 1) * MINUTO);
      const manca = serve(o, m).filter((t) => !mercato[t][m]);
      if (manca.length && passato < ATTESA) break;
      // un buco lungo con una posizione aperta: lo stop si giudica stasera, con lo storico
      if (manca.length && o.posizione && Array.from({ length: BUCO }, (_, i) => mercato[fondoDi(o.posizione!.verso)][m + i]).every((b) => !b) && ora - m >= BUCO) break;
      this.minuto(v, c, mercato, Math.round(passato / 1000), passato > PERSO);
      mosso = true;
    }
    if (o.fatto === n - 1 && (!o.posizione || this.d.adesso() > da + n * MINUTO + 10 * MINUTO)) {
      if (!chiudiStimata(c, mercato)) return;
      this.fine(v, c);
      mosso = true;
    }
    if (mosso) this.salvaConto(v.id);
  }

  /** Un minuto, e nel registro quello che è successo (senza prezzi). */
  private minuto(v: Variante, c: Conto, mercato: Mercato, ritardo: number | null, perso: boolean): void {
    const o = c.oggi!;
    const [prima, chiuse, basta] = [o.posizione, c.operazioni.length, o.basta];
    avanza(c, v, mercato, this.ind ?? indicatori([]), ritardo, perso);
    const ore = (m: number) => oraItalia(aperturaDi(o.giorno) + m * MINUTO);
    const s = o.sguardi.at(-1);
    if (s?.m === o.fatto) this.scrivi(`${v.nome}: sguardo delle ${ore(s.m + 1)}: ${s.verso ? `segnale ${nome(s.verso)}${s.usato ? ", entro al minuto dopo" : ""}` : s.vietato ? "short vietato, QQQ è cresciuto oltre il 2%" : s.manca ? `non si può (${s.manca})` : "niente"}. Saputo dopo ${ritardo} s.`);
    if (!basta && o.basta === "persa") this.scrivi(`${v.nome}: segnale saputo troppo tardi, oggi non si entra.`);
    if (!prima && o.posizione) this.scrivi(`${v.nome}: entrato ${nome(o.posizione.verso)} con ${o.posizione.pezzi} ${fondoDi(o.posizione.verso)} alle ${ore(o.posizione.m)}.`);
    if (c.operazioni.length > chiuse) this.scrivi(`${v.nome}: uscito alle ${ore(c.operazioni.at(-1)!.uscitaM)}, ${c.operazioni.at(-1)!.perche}: ${euro(c.operazioni.at(-1)!.netto)} netti.`);
  }

  private fine(v: Variante, c: Conto): void {
    const g = finisci(c);
    this.scrivi(`${v.nome}: giornata ${g.giorno} chiusa, ${euro(g.netto)}. Patrimonio ${euro(g.patrimonio)}.`);
    this.legaManuali(v.id, g.giorno);
  }

  /** Una giornata rimasta a metà (PC spento, fonte muta): si finisce coi minuti dello storico di quel giorno. */
  private async recupera(oggi: string, adesso: number): Promise<void> {
    for (const v of VARIANTI) {
      const c = this.conti[v.id]!;
      const o = c.oggi;
      if (!o) continue;
      const chiusura = aperturaDi(o.giorno) + o.minuti * MINUTO;
      if (o.giorno === oggi && adesso < chiusura + STORICO_PRONTO) continue;
      if (this.giorno !== o.giorno) this.carica(o.giorno);
      if (o.posizione || o.ingresso) {
        const t = fondoDi((o.posizione ?? o.ingresso)!.verso);
        const r = riga(await this.d.fonte.storia(t, o.giorno, o.giorno), aperturaDi(o.giorno), o.minuti);
        // finché manca la fine si aspetta, al massimo due giorni
        if (!r.at(-1) && adesso < chiusura + 48 * 60 * MINUTO) {
          this.testo = `C'è una posizione simulata del ${dataItalia(o.giorno)} da chiudere: aspetto i prezzi di allora.`;
          throw new ErroreFonte("lo storico di quella giornata non è ancora completo", "dati", 5 * MINUTO);
        }
        const mercato = { ...this.mercato(), [t]: r };
        while (o.fatto < o.minuti - 1) this.minuto(v, c, mercato, null, true);
        if (!chiudiStimata(c, mercato)) throw new ErroreFonte("nessun prezzo per chiudere quella giornata", "dati", 10 * MINUTO);
        this.scrivi(`${v.nome}: la giornata ${o.giorno} era rimasta a metà, finita coi prezzi dello storico.`);
      }
      this.fine(v, c);
      this.salvaConto(v.id);
    }
  }

  /** La giornata di ieri rifatta coi minuti definitivi della fonte: è la stessa che si è vista dal vivo? Non cambia i conti. */
  private async riconcilia(giorno: string, qqq: Riga): Promise<void> {
    const f = leggiJson<FileGiorno>(this.fileGiorno(giorno));
    if (!f?.indicatori || this.riconciliazioni.some((r) => r.giorno === giorno)) return;
    try {
      const [n, da] = [minutiDi(giorno), aperturaDi(giorno)];
      const mercato: Mercato = { QQQ: qqq, TQQQ: riga(await this.d.fonte.storia("TQQQ", giorno, giorno), da, n), SQQQ: riga(await this.d.fonte.storia("SQQQ", giorno, giorno), da, n) };
      const corto = (x: Operazione | undefined) => ({ verso: x?.verso ?? (0 as const), m: x?.m ?? null, uscitaM: x?.uscitaM ?? null, netto: Math.round((x?.netto ?? 0) * 100) / 100 });
      for (const v of VARIANTI) {
        const c = f.prima[v.id];
        if (!c || !this.conti[v.id]!.giornate.some((g) => g.giorno === giorno)) continue;
        rigioca(c, v, giorno, n, mercato, f.indicatori);
        const [vivo, storico] = [this.conti[v.id]!, c].map((x) => corto(x.operazioni.findLast((q) => q.giorno === giorno))) as [Riconciliazione["vivo"], Riconciliazione["vivo"]];
        const uguale = vivo.verso === storico.verso && vivo.m === storico.m && vivo.uscitaM === storico.uscitaM && Math.abs(vivo.netto - storico.netto) < 1;
        this.riconciliazioni.push({ giorno, id: v.id, uguale, vivo, storico });
        this.scrivi(`${v.nome}: ${giorno} rifatta coi dati definitivi: ${uguale ? "uguale" : `diversa, dal vivo ${euro(vivo.netto)}, coi definitivi ${euro(storico.netto)}`}.`);
      }
      scriviJson(this.file("riconciliazioni.json"), this.riconciliazioni);
    } catch (e) {
      // è un controllo in più: se i dati non bastano, il desk va avanti lo stesso
      this.scrivi(`Il confronto di ${giorno} coi dati definitivi non è riuscito: ${e instanceof Error ? e.message : "errore"}.`);
    }
  }

  // ───────────────────────────── le chiusure a mano: un registro a parte, i conti automatici non lo guardano mai

  /** Segna «avrei chiuso adesso». Il risultato si calcola all'apertura del primo minuto che comincia dopo. */
  chiudiAMano(id: Variante["id"]): { ok: boolean; testo: string } {
    const o = this.conti[id]?.oggi;
    if (!o?.posizione || o.giorno !== this.giorno) return { ok: false, testo: "Non c'è nessuna posizione aperta." };
    if (this.manuali.some((x) => x.id === id && x.giorno === o.giorno && x.stato !== "annullata")) return { ok: false, testo: "Per questa posizione l'hai già segnata." };
    const { verso, pezzi, prezzo } = o.posizione;
    this.manuali.push({ id, giorno: o.giorno, chiesta: this.d.adesso(), stato: "attesa", verso, pezzi, prezzo, uscitaM: null, uscita: null, netto: null, automatica: null });
    scriviJson(this.file("chiusure-a-mano.json"), this.manuali);
    return { ok: true, testo: "Segnata nel registro a parte: il conto automatico va avanti da solo. Il risultato arriva col prossimo minuto." };
  }

  private aMano(giorno: string, da: number, mercato: Mercato): void {
    let mosso = false;
    for (const x of this.manuali.filter((q) => q.stato === "attesa" && q.giorno === giorno)) {
      const dal = Math.max(0, Math.ceil((x.chiesta - da) / MINUTO));
      const auto = this.conti[x.id]!.operazioni.findLast((q) => q.giorno === giorno);
      const m = mercato[fondoDi(x.verso)].findIndex((b, i) => i >= dal && b !== undefined);
      if (auto && (m < 0 || auto.uscitaM <= m)) x.stato = "annullata";
      else if (m >= 0) Object.assign(x, { stato: "fatta", uscitaM: m, uscita: mercato[fondoDi(x.verso)][m]!.o, netto: esito(x.pezzi, x.prezzo, mercato[fondoDi(x.verso)][m]!.o).netto });
      else continue;
      if (auto) x.automatica = auto.netto;
      mosso = true;
    }
    if (mosso) scriviJson(this.file("chiusure-a-mano.json"), this.manuali);
  }
  private legaManuali(id: number, giorno: string): void {
    const auto = this.conti[id]!.operazioni.findLast((q) => q.giorno === giorno);
    let mosso = false;
    for (const x of this.manuali.filter((q) => q.id === id && q.giorno === giorno)) {
      if (x.stato === "attesa") x.stato = "annullata";
      x.automatica = auto?.netto ?? null;
      mosso = true;
    }
    if (mosso) scriviJson(this.file("chiusure-a-mano.json"), this.manuali);
  }

  // ───────────────────────────── quello che si vede

  /** L'ultimo prezzo visto di quel fondo, dal minuto dell'ingresso in poi. */
  private ultimo(t: Titolo, dal: number): { m: number; c: number } | null {
    let u: { m: number; c: number } | null = null;
    for (const [m, b] of this.barre[t]) if (m >= dal && (!u || m > u.m)) u = { m, c: b.c };
    return u;
  }

  private racconta(da: number, n: number): string {
    const dentro = VARIANTI.filter((v) => this.conti[v.id]!.oggi?.posizione).map((v) => v.nome);
    const fatto = Math.min(...VARIANTI.map((v) => this.conti[v.id]!.oggi?.fatto ?? n));
    const prossimo = this.preparazione?.buoni.find((m) => m > fatto);
    const attesa = dentro.length ? `Dentro: ${dentro.join(" e ")}. ` : "";
    return `${attesa}${prossimo === undefined ? `Niente altri ingressi oggi: si chiude alle ${oraItalia(da + n * MINUTO)}` : `Prossimo sguardo alle ${oraItalia(da + (prossimo + 1) * MINUTO)}`}.`;
  }

  quadro() {
    const adesso = this.d.adesso();
    const da = this.giorno ? aperturaDi(this.giorno) : 0;
    const quando = (giorno: string, m: number) => aperturaDi(giorno) + m * MINUTO;
    return {
      adesso,
      battito: this.battito,
      testo: this.testo,
      vivo: adesso - this.battito < 11 * MINUTO,
      giorno: this.giorno,
      seduta: this.giorno ? { da, a: da + this.minuti * MINUTO, aperta: adesso >= da && adesso < da + this.minuti * MINUTO } : null,
      preparazione: this.preparazione && { ...this.preparazione, buoni: this.preparazione.buoni.map((m) => da + (m + 1) * MINUTO) },
      latenza: { mediana: mediana(this.latenze), massima: this.latenze.length ? Math.max(...this.latenze) : null, minuti: this.latenze.length },
      desk: VARIANTI.map((v) => {
        const c = this.conti[v.id]!;
        const o = c.oggi;
        const p = o?.posizione ?? null;
        const u = p && this.ultimo(fondoDi(p.verso), p.m);
        const aperto = p && u ? esito(p.pezzi, p.prezzo, u.c).netto : 0;
        const mesi = new Map<string, { prima: number; dopo: number }>();
        for (const g of c.giornate) mesi.set(g.giorno.slice(0, 7), { prima: mesi.get(g.giorno.slice(0, 7))?.prima ?? g.prima, dopo: g.patrimonio });
        return {
          id: v.id,
          nome: v.nome,
          stop: v.stop,
          rischio: v.rischio,
          errore: this.errori[v.id] ?? null,
          patrimonio: patrimonio(c) + aperto,
          operativo: c.operativo + aperto,
          riserva: c.riserva,
          oggi: aperto + (c.operazioni.findLast((x) => x.giorno === this.giorno)?.netto ?? 0),
          posizione: p && { fondo: fondoDi(p.verso), verso: p.verso, pezzi: p.pezzi, entrata: quando(o!.giorno, p.m), prezzo: p.prezzo, stop: p.stop, obiettivo: p.obiettivo, ultimo: u?.c ?? null, alle: u ? quando(o!.giorno, u.m + 1) : null, netto: u ? aperto : null, inUscita: o!.uscita !== null },
          basta: o?.basta ?? null,
          sguardi: (o?.sguardi ?? []).map((s) => ({ alle: quando(o!.giorno, s.m + 1), verso: s.verso, vietato: s.vietato, manca: s.manca, usato: s.usato, ritardo: s.ritardo })),
          operazioni: c.operazioni.map((x) => ({ giorno: x.giorno, fondo: fondoDi(x.verso), verso: x.verso, pezzi: x.pezzi, entrata: quando(x.giorno, x.m), uscita: quando(x.giorno, x.uscitaM), prezzo: x.prezzo, prezzoUscita: x.uscita, perche: x.perche, netto: x.netto, costi: x.costi, obiettivo: x.obiettivo, stimata: x.stimata ?? false })),
          vinte: c.operazioni.filter((x) => x.netto > 0).length,
          perse: c.operazioni.filter((x) => x.netto <= 0).length,
          calo: { giornate: c.caloGiornate, minuto: c.caloMinuto },
          giornate: c.giornate.map((g) => ({ giorno: g.giorno, patrimonio: g.patrimonio, resa: g.patrimonio / g.prima - 1, verso: g.verso })),
          mesi: [...mesi].map(([mese, x]) => ({ mese, resa: x.dopo / x.prima - 1 })),
          manuali: this.manuali.filter((x) => x.id === v.id).map((x) => ({ giorno: x.giorno, chiesta: x.chiesta, stato: x.stato, uscita: x.uscitaM === null ? null : quando(x.giorno, x.uscitaM), netto: x.netto, automatica: x.automatica })),
          riconciliazioni: this.riconciliazioni.filter((r) => r.id === v.id).slice(-20),
        };
      }),
    };
  }
}
export type Quadro = ReturnType<Motore["quadro"]>;

export const nome = (v: Verso | 0) => (v > 0 ? "LONG" : v < 0 ? "SHORT" : "–");
const GIORNI = ["dom", "lun", "mar", "mer", "gio", "ven", "sab"];
export const dataItalia = (g: string) => `${GIORNI[new Date(`${g}T12:00:00Z`).getUTCDay()]} ${g.slice(8)}/${g.slice(5, 7)}`;
export const euro = (x: number) => `${x < 0 ? "−" : ""}${Math.abs(x).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: "always" } as Intl.NumberFormatOptions)} €`;
export const esisteCasa = (casa: string) => existsSync(join(casa, "conto-15.json"));
