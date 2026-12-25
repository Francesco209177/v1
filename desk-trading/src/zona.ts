// «Fuori dalla zona» dal vivo · Nasdaq · leva 3 · SIMULAZIONE: un conto finto da 3.000 €, separato da tutti i desk.
//
//   bun run zona stato       come va: conto, operazioni, giornate. Niente prezzi
//   bun run zona accendi     scrive e accende il servizio utente «desk-zona» (parte da solo a ogni avvio)
//   bun run zona spegni      spegne SOLO questa simulazione e toglie il suo avvio automatico
//   bun run zona riavvia     dopo un «git pull»
//   bun run zona gira        il giro continuo (lo lancia il servizio; un processo solo alla volta)
//
// La regola è quella di ricerca/zona.ts, con la stessa funzione: si guarda QQQ ogni mezz'ora dalle 10:00 alle 15:30 di New York;
// per il long si compra TQQQ, per lo short SQQQ; alla chiusura si vende sempre. Nessun broker, nessun conto, nessun ordine vero.
//
// Quello che cambia dal vivo, tutto a sfavore: si decide quando il minuto è arrivato davvero (qualche secondo dopo), e si
// entra o si esce all'apertura del primo minuto che comincia DOPO la decisione. Se mancano i minuti lo sguardo si salta,
// non si indovina. I prezzi restano in ~/.desk-trading-zona. Il cambio euro-dollaro non è contato.
import { closeSync, mkdirSync, openSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { APERTURA, COSTO_BASE, FUSO, leggiSedute, perGiorno, saltoStrano, type Seduta, SEDUTE_MEDIA, senzaBuchi, SGUARDI, sguardo, type Verso } from "../ricerca/zona.ts";
import { borsaChiusa } from "./calendario.ts";
import { FonteEodhd } from "./eodhd.ts";
import { leggiJson, scriviJson } from "./londra/archivio.ts";
import { chiaveEodhd } from "./londra/fonte.ts";
import { chiTieneIlLucchetto, partitoAlle } from "./lucchetto.ts";
import { aggiungiGiorni, giornoLocale, giornoSettimana, istante, minutiLocali, oraLocale } from "./orologio.ts";
import { ErroreFonte, type FonteConStorico } from "./prezzi.ts";
import { percorsoServizio, type Sistema, sc, sistemaVero, testoServizio } from "./servizio.ts";
import type { Barra } from "./tipi.ts";

const MINUTO = 60_000;
const CHIUSURA = 16 * 60;
export const TITOLO = "FUORI DALLA ZONA · Nasdaq, leva 3 · SIMULAZIONE, nessun ordine vero";
export const UNITA = "desk-zona.service";
export const CAPITALE = 3000;
const INDICE = "QQQ.US";
export const fondo = (verso: 1 | -1) => (verso > 0 ? "TQQQ.US" : "SQQQ.US");
/** Quanto si aspetta il minuto che decide, prima di fare con quelli che ci sono. */
const ASPETTA_IL_MINUTO = 3 * MINUTO;
/** Uno sguardo più vecchio di così è perso (PC spento, fonte muta). */
const SGUARDO_PERSO = 10 * MINUTO;
/** Un ingresso senza prezzo dopo questo tempo si annulla. L'uscita invece non si annulla mai. */
const INGRESSO_PERSO = 5 * MINUTO;

export interface Posizione {
  giorno: string;
  verso: 1 | -1;
  entrata: number;
  prezzo: number;
  pezzi: number;
}
export interface Operazione extends Posizione {
  uscita: number;
  prezzoUscita: number;
  /** in euro, prima dei costi */
  lordo: number;
  costi: number;
  perche: "rientro" | "inversione" | "chiusura";
  /** chiusa il giorno dopo coi prezzi di allora: il PC o la fonte non c'erano */
  tardi?: true;
}
interface Ordine {
  esci: boolean;
  entra: Verso;
  dalle: number;
}
export interface Conto {
  iniziale: number;
  capitale: number;
  giorno: string;
  /** l'ultimo sguardo fatto o perso oggi (indice della barra da 5 minuti), -1 se nessuno */
  guardato: number;
  fatti: number;
  posizione: Posizione | null;
  ordine: Ordine | null;
  operazioni: Operazione[];
  giornate: { giorno: string; prima: number; dopo: number; sguardi: number }[];
  note: { t: number; testo: string }[];
}
export const contoNuovo = (): Conto => ({ iniziale: CAPITALE, capitale: CAPITALE, giorno: "", guardato: -1, fatti: 0, posizione: null, ordine: null, operazioni: [], giornate: [], note: [] });

export const casaZona = (): string => process.env.DESK_ZONA_CASA || join(homedir(), ".desk-trading-zona");
const fileConto = (casa: string) => join(casa, "conto.json");
const fileStato = (casa: string) => join(casa, "stato.json");
const fileMinuti = (casa: string, giorno: string) => join(casa, "minuti", `${giorno}.json`);
export const leggiConto = (casa: string): Conto => leggiJson<Conto>(fileConto(casa)) ?? contoNuovo();

/** Il giorno di borsa prima di questo; le sedute corte contano, le feste no. */
export function borsaPrima(giorno: string): string {
  for (let g = aggiungiGiorni(giorno, -1); ; g = aggiungiGiorni(g, -1)) {
    const perche = borsaChiusa(g, "NASDAQ");
    if (perche === null || perche.startsWith("seduta corta")) return g;
  }
}
export function prossimaSeduta(giorno: string): string {
  let g = giorno;
  while (borsaChiusa(g, "NASDAQ")) g = aggiungiGiorni(g, 1);
  return g;
}

export interface Dipendenze {
  casa: string;
  adesso: () => number;
  fonte: Pick<FonteConStorico, "barre" | "storico">;
}

const fineBarra = (k: number) => APERTURA + 5 * (k + 1);
const cent = (x: number) => Math.round(x * 100) / 100;

export class Zona {
  conto: Conto;
  testo = "Avvio.";
  private storia: { giorno: string; prima: Seduta[]; ieri: number } | null = null;
  private storiaDopo = 0;
  private minuti = new Map<number, Barra>();

  constructor(private d: Dipendenze) {
    this.conto = leggiConto(d.casa);
    if (this.conto.giorno) for (const b of leggiJson<Barra[]>(fileMinuti(d.casa, this.conto.giorno)) ?? []) this.minuti.set(b.t, b);
  }

  private salva() {
    scriviJson(fileConto(this.d.casa), this.conto);
  }
  private nota(testo: string) {
    this.conto.note = [...this.conto.note, { t: this.d.adesso(), testo }].slice(-200);
    this.salva();
  }

  /** Un giro. Restituisce tra quanti millisecondi rifarlo. Un guasto della fonte non ferma niente: si riprova. */
  async giro(): Promise<number> {
    let fra: number;
    try {
      fra = await this.passo();
    } catch (e) {
      if (!(e instanceof ErroreFonte)) throw e;
      this.testo = `La fonte dei prezzi non va: ${e.message}. Riprovo.`;
      fra = Math.max(15_000, e.riprovaTraMs);
    }
    scriviJson(fileStato(this.d.casa), { battito: this.d.adesso(), testo: this.testo });
    return fra;
  }

  private async passo(): Promise<number> {
    const c = this.conto;
    const adesso = this.d.adesso();
    const [giorno, m] = [giornoLocale(adesso, FUSO), minutiLocali(adesso, FUSO)];
    if (c.posizione && c.posizione.giorno < giorno && !(await this.chiudiTardi(c.posizione))) return 10 * MINUTO;
    if (c.giorno !== giorno) {
      this.finisci();
      Object.assign(c, { giorno, guardato: -1, fatti: 0, ordine: null });
      this.minuti.clear();
      this.salva();
    }
    const chiusa = borsaChiusa(giorno, "NASDAQ");
    if (chiusa || m >= CHIUSURA + 120) {
      if (!chiusa) this.finisci();
      this.testo = `Borsa chiusa${chiusa ? ` (${chiusa})` : ""}. Riparte ${quando(prossimaSeduta(chiusa ? giorno : aggiungiGiorni(giorno, 1)))}.`;
      return 5 * MINUTO;
    }
    if (m < APERTURA - 10) {
      this.testo = `Aspetto l'apertura: primo sguardo oggi alle ${oraItalia(+istante(giorno, fineBarra(SGUARDI[0]!), FUSO))}.`;
      return 5 * MINUTO;
    }
    if (m >= CHIUSURA) return this.chiusura(giorno, m);
    if (!(await this.preparaStoria(giorno))) return MINUTO;
    if (c.ordine) {
      await this.esegui(c.ordine, adesso);
      if (c.ordine) return 5000;
    }
    const k = SGUARDI.findLast((x) => m >= fineBarra(x));
    if (k !== undefined && k > c.guardato && !(await this.guarda(k, +istante(giorno, fineBarra(k), FUSO)))) return 5000;
    if (c.ordine) return 5000;
    const prossimo = SGUARDI.find((x) => x > c.guardato);
    const dentro = c.posizione ? `Dentro ${nomeVerso(c.posizione.verso)} dalle ${oraItalia(c.posizione.entrata)}` : "Fuori";
    this.testo = `${dentro}. ${prossimo === undefined ? `Niente altri sguardi: si vende alla chiusura, alle ${oraItalia(+istante(giorno, CHIUSURA, FUSO))}` : `Prossimo sguardo alle ${oraItalia(+istante(giorno, fineBarra(prossimo), FUSO))}`}.`;
    // fino al prossimo appuntamento non c'è niente da chiedere
    const manca = +istante(giorno, prossimo === undefined ? CHIUSURA : fineBarra(prossimo), FUSO) + 3000 - adesso;
    return Math.min(MINUTO, Math.max(1000, manca));
  }

  /** Le 14 sedute prima e l'ultimo prezzo di ieri. Senza ieri oggi non si opera: la zona sarebbe sbagliata. */
  private async preparaStoria(giorno: string): Promise<boolean> {
    if (this.storia?.giorno === giorno) return true;
    if (this.d.adesso() < this.storiaDopo) return false;
    this.storiaDopo = this.d.adesso() + 2 * MINUTO;
    const barre = new Map<number, Barra>();
    // i minuti salvati dal vivo riempiono le sedute che lo storico non ha ancora, se arrivano fino alla chiusura
    for (let g = aggiungiGiorni(giorno, -40); g < giorno; g = aggiungiGiorni(g, 1)) {
      const salvate = leggiJson<Barra[]>(fileMinuti(this.d.casa, g)) ?? [];
      if ((salvate.at(-1)?.t ?? 0) >= +istante(g, CHIUSURA - 5, FUSO)) for (const b of salvate) barre.set(b.t, b);
    }
    for (const b of await this.d.fonte.storico(INDICE, istante(aggiungiGiorni(giorno, -40), 0, FUSO), istante(giorno, 0, FUSO))) if (giornoLocale(b.t, FUSO) < giorno) barre.set(b.t, b);
    const { sedute, ultima, prezzo } = leggiSedute([...barre.values()].sort((a, b) => a.t - b.t));
    if (ultima !== borsaPrima(giorno) || sedute.length < SEDUTE_MEDIA) {
      this.testo = ultima === borsaPrima(giorno) ? "Mancano le 14 sedute prima: non opero finché la fonte non le dà." : "La fonte non ha ancora la seduta di ieri: non opero finché non arriva.";
      return false;
    }
    this.storia = { giorno, prima: sedute.slice(-SEDUTE_MEDIA), ieri: prezzo };
    return true;
  }

  /** Aggiunge gli ultimi minuti di QQQ a quelli di oggi e li salva: dopo un riavvio si riparte da lì. */
  private async prendiMinuti(giorno: string): Promise<Barra[]> {
    for (const b of await this.d.fonte.barre(INDICE, new Date(this.d.adesso()))) if (giornoLocale(b.t, FUSO) === giorno) this.minuti.set(b.t, b);
    const barre = [...this.minuti.values()].sort((a, b) => a.t - b.t);
    scriviJson(fileMinuti(this.d.casa, giorno), barre);
    return barre;
  }

  /** Lo sguardo alla fine della barra k. false: il minuto non è ancora arrivato, si riprova tra poco. */
  private async guarda(k: number, ora: number): Promise<boolean> {
    const c = this.conto;
    const fatto = (testo?: string) => {
      c.guardato = k;
      if (testo) this.nota(`Sguardo delle ${oraItalia(ora)}: ${testo}`);
      else c.fatti++;
      this.salva();
      return true;
    };
    if (this.d.adesso() - ora > SGUARDO_PERSO) return fatto("perso, il PC o la fonte non c'erano.");
    const { giorno } = c;
    const barre = await this.prendiMinuti(giorno);
    const adesso = this.d.adesso();
    if (!this.minuti.has(ora - MINUTO) && adesso - ora < ASPETTA_IL_MINUTO) {
      this.testo = `Aspetto il minuto delle ${oraItalia(ora - MINUTO)}.`;
      return false;
    }
    const s = perGiorno(barre.filter((b) => b.t < ora)).get(giorno)?.slice(0, k + 1) ?? [];
    if (!s[0] || !s[k] || s.filter(Boolean).length < 0.9 * (k + 1)) return fatto("mancano dei minuti di oggi, non decido.");
    const { prima, ieri } = this.storia!;
    if (saltoStrano(s[0].o, ieri)) return fatto("tra ieri e oggi c'è un salto da frazionamento, non decido.");
    const [ha, vuole] = [c.posizione?.verso ?? 0, sguardo(c.posizione?.verso ?? 0, prima, ieri, senzaBuchi(s), k)] as [Verso, Verso];
    if (ha !== vuole) c.ordine = { esci: ha !== 0, entra: vuole, dalle: adesso };
    return fatto();
  }

  /** Al prezzo d'apertura del primo minuto cominciato dopo la decisione. */
  private async esegui(o: Ordine, adesso: number): Promise<void> {
    const c = this.conto;
    const dal = Math.ceil(o.dalle / MINUTO) * MINUTO;
    if (adesso < dal + MINUTO) {
      this.testo = "Ho deciso: aspetto il primo prezzo dopo la decisione.";
      return;
    }
    const primo = async (f: string) => (await this.d.fonte.barre(f, new Date(adesso))).find((b) => b.t >= dal && giornoLocale(b.t, FUSO) === c.giorno);
    if (o.esci && c.posizione) {
      const b = await primo(fondo(c.posizione.verso));
      if (!b) return;
      this.chiudi(b.t, b.o, o.entra ? "inversione" : "rientro");
      o.esci = false;
      this.salva();
    }
    if (o.entra) {
      const b = await primo(fondo(o.entra));
      if (!b && adesso - dal < INGRESSO_PERSO + 2 * MINUTO) return;
      if (!b || b.t - dal > INGRESSO_PERSO) this.nota(`Ingresso ${nomeVerso(o.entra)} annullato: nessun prezzo entro 5 minuti dalla decisione.`);
      else {
        const pezzi = Math.floor(c.capitale / (b.o * (1 + COSTO_BASE)));
        if (pezzi > 0) c.posizione = { giorno: c.giorno, verso: o.entra, entrata: b.t, prezzo: b.o, pezzi };
      }
    }
    c.ordine = null;
    this.salva();
  }

  private chiudi(uscita: number, prezzoUscita: number, perche: Operazione["perche"], tardi = false) {
    const c = this.conto;
    const p = c.posizione!;
    // SQQQ sale quando il Nasdaq scende: si compra sempre, anche per lo short
    const lordo = p.pezzi * (prezzoUscita - p.prezzo);
    const costi = p.pezzi * (prezzoUscita + p.prezzo) * COSTO_BASE;
    c.operazioni.push({ ...p, uscita, prezzoUscita, lordo, costi, perche, ...(tardi ? { tardi: true as const } : {}) });
    c.capitale += lordo - costi;
    c.posizione = null;
    this.salva();
  }

  /** Alla fine si vende sempre, al prezzo dell'ultimo minuto della seduta. */
  private async chiusura(giorno: string, m: number): Promise<number> {
    const c = this.conto;
    c.ordine = null;
    const { posizione: p } = c;
    const fine = +istante(giorno, CHIUSURA, FUSO);
    if (p) {
      const ultima = (await this.d.fonte.barre(fondo(p.verso), new Date(this.d.adesso()))).findLast((b) => b.t < fine && b.t >= p.entrata);
      if (!ultima || (ultima.t < fine - MINUTO && m < CHIUSURA + 5) || ultima.t < fine - 15 * MINUTO) {
        this.testo = "Seduta finita: aspetto l'ultimo prezzo per vendere.";
        return m < CHIUSURA + 5 ? 5000 : MINUTO;
      }
      this.chiudi(ultima.t + MINUTO, ultima.c, "chiusura");
    }
    // l'ultima mezz'ora serve domani, se lo storico di oggi tardasse
    if (m < CHIUSURA + 5 && !this.minuti.has(fine - MINUTO)) {
      await this.prendiMinuti(giorno);
      if (!this.minuti.has(fine - MINUTO)) return 15_000;
    }
    this.finisci();
    this.testo = `Seduta finita, nessuna posizione aperta. Riparte ${quando(prossimaSeduta(aggiungiGiorni(giorno, 1)))}.`;
    return 5 * MINUTO;
  }

  /** Il PC era spento alla chiusura: si vende all'ultimo prezzo di quel giorno, preso dallo storico, e si segna. */
  private async chiudiTardi(p: Posizione): Promise<boolean> {
    const fine = +istante(p.giorno, CHIUSURA, FUSO);
    const ultima = (await this.d.fonte.storico(fondo(p.verso), new Date(p.entrata), new Date(fine))).findLast((b) => b.t < fine && b.t >= p.entrata);
    if (!ultima) {
      this.testo = "C'è una posizione di un altro giorno da chiudere: aspetto i prezzi di allora.";
      return false;
    }
    this.chiudi(ultima.t + MINUTO, ultima.c, "chiusura", true);
    this.nota("Una posizione è stata chiusa in ritardo, al prezzo di fine giornata di allora: il PC o la fonte non c'erano.");
    return true;
  }

  /** Mette la giornata nell'elenco, una volta sola. */
  private finisci() {
    const c = this.conto;
    if (!c.giorno || c.posizione || borsaChiusa(c.giorno, "NASDAQ") || c.giornate.some((g) => g.giorno === c.giorno) || (c.guardato < 0 && !c.operazioni.some((o) => o.giorno === c.giorno))) return;
    c.giornate.push({ giorno: c.giorno, prima: c.giornate.at(-1)?.dopo ?? c.iniziale, dopo: c.capitale, sguardi: c.fatti });
    this.salva();
  }
}

// ───────────────────────────── a parole, senza prezzi

const oraItalia = (t: number) => oraLocale(t, "Europe/Rome");
const nomeVerso = (v: Verso) => (v > 0 ? "LONG" : "SHORT");
const GIORNI = ["lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato", "domenica"];
const quando = (giorno: string) => `${GIORNI[giornoSettimana(giorno) - 1]} ${giorno.slice(8)}/${giorno.slice(5, 7)}, primo sguardo alle ${oraItalia(+istante(giorno, fineBarra(SGUARDI[0]!), FUSO))}`;
const euro = (x: number) => `${cent(x).toLocaleString("it-IT", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: "always" } as Intl.NumberFormatOptions)} €`;
const pct = (x: number) => `${x < 0 ? "−" : "+"}${Math.abs(x * 100).toFixed(2).replace(".", ",")}%`;

/** Il 26%. Sugli ETF le perdite non si scalano dai guadagni: si paga su ogni operazione vinta. Con altri strumenti si paga sul saldo. */
export const TASSE = 0.26;
export function tasse(operazioni: Pick<Operazione, "lordo" | "costi">[]): { etf: number; conCompensazione: number } {
  const netti = operazioni.map((o) => o.lordo - o.costi);
  return { etf: TASSE * netti.reduce((s, x) => s + Math.max(0, x), 0), conCompensazione: TASSE * Math.max(0, netti.reduce((s, x) => s + x, 0)) };
}

export function righeStato(casa: string, acceso: boolean | null, adesso: number): string[] {
  const c = leggiConto(casa);
  const st = leggiJson<{ battito: number; testo: string }>(fileStato(casa));
  const vivo = st !== null && adesso - st.battito < 12 * MINUTO;
  const righe = [TITOLO, `Servizio: ${acceso === null ? "systemd non disponibile" : acceso ? "ACCESO" : "SPENTO"}${st ? (vivo ? "" : " · non si muove da un po'") : " · mai partito"}`];
  if (st && vivo) righe.push(`Adesso: ${st.testo}`);
  let [massimo, calo] = [c.iniziale, 0];
  for (const g of c.giornate) {
    massimo = Math.max(massimo, g.dopo);
    calo = Math.min(calo, g.dopo / massimo - 1);
  }
  righe.push(`Conto finto: ${euro(c.capitale)}, partito da ${euro(c.iniziale)}: ${pct(c.capitale / c.iniziale - 1)}. Calo più grande ${pct(calo)}. Giornate: ${c.giornate.length}.`);
  if (c.operazioni.length) {
    const costi = c.operazioni.reduce((s, o) => s + o.costi, 0);
    const vinte = c.operazioni.filter((o) => o.lordo > o.costi).length;
    righe.push(`Operazioni chiuse: ${c.operazioni.length}, vinte ${vinte}. Costi già tolti: ${euro(costi)} (0,02% a ogni acquisto o vendita).`);
    righe.push(`Con in più 1 € di commissione a ordine il conto sarebbe ${euro(c.capitale - 2 * c.operazioni.length)}.`);
    const t = tasse(c.operazioni);
    righe.push(`Dopo le tasse italiane (stima, 26%): ${euro(c.capitale - t.etf)} con gli ETF, dove le perdite non si scalano; ${euro(c.capitale - t.conCompensazione)} con strumenti dove si scalano.`);
  } else righe.push("Ancora nessuna operazione chiusa.");
  for (const g of c.giornate.slice(-10)) {
    const sue = c.operazioni.filter((o) => o.giorno === g.giorno);
    righe.push(`  ${g.giorno.slice(8)}/${g.giorno.slice(5, 7)}  ${pct(g.dopo / g.prima - 1).padStart(7)}  ${sue.length ? sue.map((o) => `${nomeVerso(o.verso)} ${oraItalia(o.entrata)}–${oraItalia(o.uscita)} ${pct((o.lordo - o.costi) / (o.pezzi * o.prezzo))}${o.tardi ? " (chiusa in ritardo)" : ""}`).join("; ") : "nessuna operazione"}${g.sguardi < SGUARDI.length ? `  [sguardi ${g.sguardi} su ${SGUARDI.length}]` : ""}`);
  }
  const note = c.note.filter((n) => adesso - n.t < 3 * 24 * 60 * MINUTO).slice(-5);
  if (note.length) righe.push("Note:", ...note.map((n) => `  ${giornoLocale(n.t, "Europe/Rome").slice(8)}/${giornoLocale(n.t, "Europe/Rome").slice(5, 7)} ${n.testo}`));
  return righe;
}

// ───────────────────────────── il servizio utente di systemd (solo questa simulazione)

export const fileUnitaZona = (ambiente: Record<string, string | undefined>) => join(ambiente.XDG_CONFIG_HOME || join(ambiente.HOME || homedir(), ".config"), "systemd", "user", UNITA);
export const testoUnitaZona = (s: Pick<Sistema, "bun" | "progetto" | "dove" | "ambiente">) =>
  testoServizio(
    { bun: s.bun, progetto: s.progetto, percorso: percorsoServizio(s), variabili: s.ambiente.DESK_ZONA_CASA ? { DESK_ZONA_CASA: s.ambiente.DESK_ZONA_CASA } : {} },
    { nota: "Scritto da «bun run zona accendi». Solo questa simulazione: gli altri desk hanno i loro servizi.", descrizione: "Fuori dalla zona, Nasdaq leva 3: SIMULAZIONE (conto finto, nessun broker)", comando: "src/zona.ts gira", senzaLimite: true, attesaSec: 60 },
  );

function pronto(s: Sistema): boolean {
  if (s.piattaforma === "linux" && s.dove("systemctl") && s.esegui(sc("show-environment")).codice === 0) return true;
  s.di("Qui non c'è il systemd dell'utente: si accende a mano con «bun run zona gira» (Ctrl-C per fermarla).");
  return false;
}
const attiva = (s: Sistema) => s.esegui(sc("is-active", UNITA)).uscita.trim() === "active";

export function accendi(s: Sistema = sistemaVero(), attesaMs = 4000, adesso = Date.now()): boolean {
  if (!pronto(s)) return false;
  const file = fileUnitaZona(s.ambiente);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, testoUnitaZona(s));
  s.esegui(sc("daemon-reload"));
  const avvio = s.esegui(sc("enable", "--now", UNITA));
  if (attesaMs) Bun.sleepSync(attesaMs);
  if (avvio.codice !== 0 || !attiva(s)) {
    s.di(`La simulazione non resta accesa. ${avvio.codice ? avvio.uscita : s.esegui(["journalctl", "--user", "-u", UNITA, "-n", "5", "--no-pager", "-o", "cat"]).uscita}`.trim());
    return false;
  }
  const oggi = giornoLocale(adesso, FUSO);
  const seduta = prossimaSeduta(minutiLocali(adesso, FUSO) >= CHIUSURA ? aggiungiGiorni(oggi, 1) : oggi);
  s.di(`Simulazione ACCESA: ${euro(CAPITALE)} finti, leva 3. Riparte da sola a ogni avvio. Prossima seduta: ${quando(seduta)}.`);
  s.di("Milano, Nasdaq e Londra non sono toccati. Per vedere come va: «bun run zona stato».");
  return true;
}
export function comanda(s: Sistema, azione: "spegni" | "riavvia"): boolean {
  if (!pronto(s)) return false;
  const e = s.esegui(azione === "spegni" ? sc("disable", "--now", UNITA) : sc("restart", UNITA));
  s.di(e.codice !== 0 ? `Non ci riesco: ${e.uscita}` : azione === "spegni" ? "Simulazione spenta. Il conto resta com'è; gli altri desk non sono toccati." : "Simulazione riavviata.");
  return e.codice === 0;
}

async function gira(casa: string): Promise<never> {
  const chiave = chiaveEodhd();
  if (!chiave) throw new Error("Non trovo la chiave della fonte dei prezzi dei desk: si salva con «bun run fonte eodhd --ho-letto» (mai in chat).");
  const lucchetto = join(casa, "lucchetto");
  mkdirSync(casa, { recursive: true, mode: 0o700 });
  const chi = chiTieneIlLucchetto(lucchetto);
  if (chi !== null && chi !== process.pid) throw new Error(`La simulazione è già accesa (processo ${chi}): non ne parte una seconda.`);
  rmSync(lucchetto, { force: true });
  const fd = openSync(lucchetto, "wx", 0o600);
  writeSync(fd, JSON.stringify({ pid: process.pid, partito: partitoAlle(process.pid) ?? undefined }));
  closeSync(fd);
  for (const segnale of ["SIGTERM", "SIGINT"] as const)
    process.on(segnale, () => {
      rmSync(lucchetto, { force: true });
      process.exit(0);
    });
  const z = new Zona({ casa, adesso: () => Date.now(), fonte: new FonteEodhd(chiave) });
  console.log(`${TITOLO}: accesa.`);
  let detto = "";
  for (;;) {
    const fra = await z.giro();
    if (z.testo !== detto) console.log((detto = z.testo));
    await Bun.sleep(fra);
  }
}

if (import.meta.main) {
  const azione = process.argv[2] ?? "stato";
  const s = sistemaVero();
  try {
    if (azione === "gira") await gira(casaZona());
    else if (azione === "accendi") process.exit(accendi(s) ? 0 : 1);
    else if (azione === "spegni" || azione === "riavvia") process.exit(comanda(s, azione) ? 0 : 1);
    else if (azione === "stato") for (const r of righeStato(casaZona(), s.piattaforma === "linux" && s.dove("systemctl") ? attiva(s) : null, Date.now())) console.log(r);
    else {
      console.error("Uso: bun run zona stato | accendi | spegni | riavvia");
      process.exit(1);
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : "Errore imprevisto.");
    process.exit(1);
  }
}
