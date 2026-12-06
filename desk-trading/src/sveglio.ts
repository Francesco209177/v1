// Tenere sveglio il computer solo quando serve: negli orari di REGOLE.md, nei giorni di borsa aperta.
import { borsaChiusa } from "./calendario.ts";
import { giornoLocale, minutiLocali } from "./orologio.ts";
import type { Regole } from "./regole.ts";

/** Qualche minuto di margine prima del primo impegno della giornata. */
const ANTICIPO_MIN = 5;
/** Se la pagella non arriva, dopo la chiusura non si tiene sveglio il computer più di così. */
const CODA_MASSIMA_MIN = 60;

/** Dalle note del mattino (o dall'apertura) fino alla pagella della sera, e mai nei giorni di borsa chiusa. */
export function daTenereSveglio(adesso: Date, regole: Regole, pagellaFatta: boolean): boolean {
  const { orari } = regole;
  if (borsaChiusa(giornoLocale(adesso, orari.fuso), orari.borsa)) return false;
  const m = minutiLocali(adesso, orari.fuso);
  if (m < (orari.note ?? orari.apertura) - ANTICIPO_MIN) return false;
  if (m < orari.chiusura) return true;
  return !pagellaFatta && m < orari.chiusura + CODA_MASSIMA_MIN;
}

/** Il blocco della sospensione: un processo che lo tiene finché vive. */
export interface Blocco {
  /** lo rilascia */
  ferma(): void;
  /** si risolve quando il processo finisce, col suo codice d'uscita */
  finito: Promise<number>;
}

/** Restituisce null se su questo sistema non c'è modo di farlo. */
export type Lancia = () => Blocco | null;

/**
 * Su Linux `systemd-inhibit`, su macOS `caffeinate`. Il blocco avvolge un `cat` che legge da un tubo tenuto dal desk:
 * se il desk muore il tubo si chiude, `cat` finisce e il computer torna libero di sospendersi. Niente resta appeso.
 */
export const lanciaVero: Lancia = () => {
  const perche = "Il desk di trading simulato sta seguendo la borsa";
  const comando =
    process.platform === "linux"
      ? ["systemd-inhibit", "--what=idle:sleep", "--who=desk-trading", `--why=${perche}`, "--mode=block", "cat"]
      : process.platform === "darwin"
        ? ["caffeinate", "-is", "cat"]
        : null;
  if (!comando || !Bun.which(comando[0]!)) return null;
  try {
    const figlio = Bun.spawn(comando, { stdin: "pipe", stdout: "ignore", stderr: "ignore" });
    return {
      ferma: () => {
        figlio.stdin.end();
        setTimeout(() => figlio.kill(), 2000).unref();
      },
      finito: figlio.exited,
    };
  } catch {
    return null;
  }
};

export class Sveglio {
  private blocco: Blocco | null = null;
  /** dopo un rifiuto non si riprova a ogni minuto: si dice una volta e si va avanti */
  private rinuncia = false;

  constructor(
    private lancia: Lancia = lanciaVero,
    private di: (riga: string) => void = (riga) => console.error(riga),
  ) {}

  get attivo(): boolean {
    return this.blocco !== null;
  }

  /** Da chiamare a ogni giro: prende il blocco quando serve e lo lascia quando non serve più. */
  imposta(serve: boolean): void {
    if (!serve) {
      this.blocco?.ferma();
      this.blocco = null;
      return;
    }
    if (this.blocco || this.rinuncia) return;
    const blocco = this.lancia();
    if (!blocco) {
      this.rinuncia = true;
      this.di("Non so impedire la sospensione su questo computer: tienilo acceso tu negli orari di REGOLE.md.");
      return;
    }
    this.blocco = blocco;
    blocco.finito.then(() => {
      // Finito mentre doveva ancora tenere: il sistema l'ha rifiutato o interrotto.
      if (this.blocco !== blocco) return;
      this.blocco = null;
      this.rinuncia = true;
      this.di("Il sistema non mi lascia impedire la sospensione: tieni acceso tu il computer negli orari di REGOLE.md.");
    });
  }
}
