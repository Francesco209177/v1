// L'esecutore: l'unico pezzo che può registrare un'operazione. Un'unica implementazione, il portafoglio simulato.
import { existsSync, mkdirSync, readFileSync, renameSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { apre, centesimi, eShort, type Movimento, type OperazioneProposta, type Posizione, type Preparazione, risultatoA, type Tocco } from "./tipi.ts";

/** Dal contratto: una preparazione vale 10 minuti. */
export const DURATA_PREPARAZIONE_MS = 10 * 60_000;

export type EsitoPrepara =
  | { ok: true; preparazione: Preparazione }
  | { ok: false; codice: "gia_registrata" | "gia_preparata" | "non_valida" | "fondi" | "scoperto"; motivo: string };

export type EsitoRegistra =
  | { esito: "registrata" | "gia_registrata"; movimento: Movimento }
  | { esito: "scaduta" | "annullata" | "sconosciuta" | "senza_tocco" | "errore" | "incerto"; motivo: string };

export interface Esecutore {
  prepara(op: OperazioneProposta, adesso: Date): Promise<EsitoPrepara>;
  /** Registra solo con la prova di un tocco arrivato dopo la preparazione ed entro la scadenza. */
  registra(idPreparazione: string, tocco: Tocco, adesso: Date): Promise<EsitoRegistra>;
  annulla(idPreparazione: string, perche?: "annullata" | "scaduta"): Promise<void>;
  posizioni(): Promise<Posizione[]>;
  movimenti(): Promise<Movimento[]>;
  saldo(): Promise<number>;
  /** Le preparazioni ancora in attesa di un tocco. */
  preparazioni(adesso: Date): Promise<Preparazione[]>;
}

/** I guasti che i test possono accendere: la risposta ha la stessa forma di quando va tutto bene. */
export interface Guasti {
  /** la registrazione fallisce in modo pulito: niente viene scritto */
  errore?: boolean;
  /** la registrazione non dà una risposta chiara: «scritta» se nel frattempo è avvenuta davvero */
  incerto?: "scritta" | "non_scritta";
  /** anche rileggere il portafoglio fallisce */
  letturaRotta?: boolean;
  /** chiamata subito dopo la scrittura su disco e prima della risposta */
  dopoScrittura?: () => void;
}

interface Libro {
  versione: 1;
  saldo: number;
  posizioni: Record<string, Posizione>;
  movimenti: Movimento[];
  preparazioni: Record<string, Preparazione>;
  contatore: number;
}

const somma = (xs: number[]) => xs.reduce((s, x) => s + x, 0);

export class PortafoglioSimulato implements Esecutore {
  guasti: Guasti = {};
  /** quante volte è stata chiesta una registrazione: i test ci contano i secondi tentativi */
  tentativi = 0;

  constructor(
    private file: string,
    private capitaleIniziale: number,
    /** da che numero partono le proposte di un portafoglio nuovo: la dimostrazione parte alta, così i suoi tasti non si confondono mai con quelli del desk */
    private primoNumero = 0,
  ) {}

  private leggi(): Libro {
    if (!existsSync(this.file)) {
      return { versione: 1, saldo: centesimi(this.capitaleIniziale), posizioni: {}, movimenti: [], preparazioni: {}, contatore: this.primoNumero };
    }
    return JSON.parse(readFileSync(this.file, "utf8")) as Libro;
  }

  /** Leggi, cambia e riscrivi come un passo solo, anche se due processi lavorano sullo stesso file. */
  private transazione<T>(cambia: (l: Libro) => T): T {
    mkdirSync(dirname(this.file), { recursive: true });
    const lucchetto = `${this.file}.lock`;
    for (let giro = 0; ; giro++) {
      try {
        mkdirSync(lucchetto);
        break;
      } catch {
        const vecchio = existsSync(lucchetto) && Date.now() - statSync(lucchetto).mtimeMs > 5000;
        if (vecchio) rmdirSync(lucchetto);
        else if (giro > 600) throw new Error("portafoglio simulato bloccato da un altro processo");
        else Bun.sleepSync(5);
      }
    }
    try {
      const libro = this.leggi();
      const esito = cambia(libro);
      writeFileSync(`${this.file}.tmp`, JSON.stringify(libro, null, 1));
      renameSync(`${this.file}.tmp`, this.file);
      return esito;
    } finally {
      rmdirSync(lucchetto);
    }
  }

  private scadi(l: Libro, adesso: Date): void {
    for (const p of Object.values(l.preparazioni)) {
      if (p.stato === "attiva" && +adesso > p.scadeAlle) p.stato = "scaduta";
    }
  }

  async prepara(op: OperazioneProposta, adesso: Date): Promise<EsitoPrepara> {
    return this.transazione((l): EsitoPrepara => {
      this.scadi(l, adesso);
      if (l.movimenti.some((m) => m.idOperazione === op.idOperazione)) {
        return { ok: false, codice: "gia_registrata", motivo: `${op.idOperazione} è già nel portafoglio` };
      }
      const attive = Object.values(l.preparazioni).filter((p) => p.stato === "attiva");
      if (attive.some((p) => p.idOperazione === op.idOperazione)) {
        return { ok: false, codice: "gia_preparata", motivo: `${op.idOperazione} è già in attesa di risposta` };
      }
      if (!Number.isInteger(op.quantita) || op.quantita <= 0 || !(op.prezzo > 0)) {
        return { ok: false, codice: "non_valida", motivo: "quantità o prezzo non validi" };
      }
      const pos = l.posizioni[op.titolo];
      if (apre(op)) {
        // Long o short, chi entra mette da parte tutto l'importo: lo short non libera soldi da spendere altrove.
        const impegnato = somma(attive.filter(apre).map((p) => p.quantita * p.prezzo));
        if (op.quantita * op.prezzo > l.saldo - impegnato + 1e-9) {
          return { ok: false, codice: "fondi", motivo: "il saldo non basta: niente leva" };
        }
        if (pos && eShort(pos) !== eShort(op)) {
          return { ok: false, codice: "non_valida", motivo: `su ${op.titolo} c'è già una posizione ${eShort(pos) ? "short" : "long"}: prima si chiude quella` };
        }
      } else {
        // Si chiude solo quello che c'è, e nel suo verso: una vendita senza posizione non diventa uno short per sbaglio.
        const inUscita = somma(attive.filter((p) => !apre(p) && p.titolo === op.titolo).map((p) => p.quantita));
        const tenuti = pos && eShort(pos) === eShort(op) ? pos.quantita : 0;
        if (op.quantita > tenuti - inUscita) {
          const motivo = eShort(op) ? "non si ricompra più di quello che è stato venduto allo scoperto" : "non si vende più di quello che c'è: allo scoperto si entra solo con una regola short";
          return { ok: false, codice: "scoperto", motivo };
        }
      }
      const id = `P-${String(++l.contatore).padStart(5, "0")}`;
      const preparazione: Preparazione = { ...op, id, creataAlle: +adesso, scadeAlle: +adesso + DURATA_PREPARAZIONE_MS, stato: "attiva" };
      l.preparazioni[id] = preparazione;
      return { ok: true, preparazione };
    });
  }

  async registra(idPreparazione: string, tocco: Tocco, adesso: Date): Promise<EsitoRegistra> {
    this.tentativi++;
    if (this.guasti.errore) return { esito: "errore", motivo: "il portafoglio ha rifiutato la scrittura: niente è stato registrato" };
    if (this.guasti.incerto === "non_scritta") return { esito: "incerto", motivo: "il portafoglio non ha risposto" };
    const esito = this.transazione((l): EsitoRegistra => {
      const p = l.preparazioni[idPreparazione];
      if (!p) return { esito: "sconosciuta", motivo: `la preparazione ${idPreparazione} non esiste` };
      const gia = l.movimenti.find((m) => m.idOperazione === p.idOperazione);
      if (gia) return { esito: "gia_registrata", movimento: gia };
      if (p.stato !== "attiva") {
        return { esito: p.stato === "scaduta" ? "scaduta" : "annullata", motivo: `la preparazione ${idPreparazione} non è più valida` };
      }
      if (!tocco || tocco.idPreparazione !== idPreparazione || !(tocco.ricevutoAlle >= p.creataAlle)) {
        return { esito: "senza_tocco", motivo: "manca un tocco arrivato dopo la preparazione" };
      }
      if (tocco.ricevutoAlle > p.scadeAlle) {
        p.stato = "scaduta";
        return { esito: "scaduta", motivo: "il tocco è arrivato dopo la scadenza" };
      }
      const importo = centesimi(p.quantita * p.prezzo);
      const short = eShort(p);
      let risultato: number | null = null;
      if (apre(p)) {
        if (importo > l.saldo + 1e-9) return { esito: "errore", motivo: "il saldo non basta più" };
        const prima = l.posizioni[p.titolo];
        if (prima && eShort(prima) !== short) return { esito: "errore", motivo: "sul titolo c'è una posizione nel verso opposto" };
        const quantita = (prima?.quantita ?? 0) + p.quantita;
        const prezzoCarico = prima ? (prima.prezzoCarico * prima.quantita + p.prezzo * p.quantita) / quantita : p.prezzo;
        l.posizioni[p.titolo] = {
          titolo: p.titolo,
          quantita,
          prezzoCarico,
          ...(short ? { verso: "short" as const } : {}),
          stop: p.stop,
          obiettivo: p.obiettivo,
          regola: p.regola,
          apertaAlle: prima?.apertaAlle ?? +adesso,
          idOperazione: prima?.idOperazione ?? p.idOperazione,
        };
        l.saldo = centesimi(l.saldo - importo);
      } else {
        const pos = l.posizioni[p.titolo];
        if (!pos || pos.quantita < p.quantita || eShort(pos) !== short) return { esito: "errore", motivo: "la posizione non c'è più" };
        risultato = centesimi(risultatoA({ ...pos, quantita: p.quantita }, p.prezzo));
        // Il long incassa quello che vende. Lo short riprende l'importo messo da parte all'ingresso, più il guadagno o meno la perdita.
        l.saldo = centesimi(l.saldo + (short ? centesimi(pos.prezzoCarico * p.quantita) + risultato : importo));
        pos.quantita -= p.quantita;
        if (pos.quantita === 0) delete l.posizioni[p.titolo];
      }
      const movimento: Movimento = {
        idOperazione: p.idOperazione,
        idPreparazione,
        ts: +adesso,
        titolo: p.titolo,
        lato: p.lato,
        ...(short ? { verso: "short" as const } : {}),
        quantita: p.quantita,
        prezzo: p.prezzo,
        importo,
        risultato,
        regola: p.regola,
        motivo: p.motivo,
        tocco: { ricevutoAlle: tocco.ricevutoAlle, idAggiornamento: tocco.idAggiornamento },
      };
      l.movimenti.push(movimento);
      p.stato = "registrata";
      return { esito: "registrata", movimento };
    });
    if (esito.esito === "registrata") {
      this.guasti.dopoScrittura?.();
      if (this.guasti.incerto === "scritta") return { esito: "incerto", motivo: "la risposta del portafoglio si è persa" };
    }
    return esito;
  }

  async annulla(idPreparazione: string, perche: "annullata" | "scaduta" = "annullata"): Promise<void> {
    this.transazione((l) => {
      const p = l.preparazioni[idPreparazione];
      if (p?.stato === "attiva") p.stato = perche;
    });
  }

  private rileggi(): Libro {
    if (this.guasti.letturaRotta) throw new Error("il portafoglio simulato non si riesce a leggere");
    return this.leggi();
  }

  async posizioni(): Promise<Posizione[]> {
    return Object.values(this.rileggi().posizioni);
  }

  async movimenti(): Promise<Movimento[]> {
    return this.rileggi().movimenti;
  }

  async saldo(): Promise<number> {
    return this.rileggi().saldo;
  }

  async preparazioni(adesso: Date): Promise<Preparazione[]> {
    return Object.values(this.rileggi().preparazioni).filter((p) => p.stato === "attiva" && +adesso <= p.scadeAlle);
  }
}
