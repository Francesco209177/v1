// Il replay: una giornata salvata, rigiocata minuto per minuto coi gemelli finti. bun run replay --giorno AAAA-MM-GG
import { rmSync } from "node:fs";
import { join } from "node:path";
import { Cervello, MotoreFinto } from "./cervello.ts";
import { Desk } from "./desk.ts";
import { PortafoglioSimulato } from "./esecutore.ts";
import { istante, OrologioFinto } from "./orologio.ts";
import { calcolaPagella, type Pagella, testoPagella } from "./pagella.ts";
import { type Ambiente, ambienteDi, dirBarre, dirEventi, fileSimulato, fileStato } from "./percorsi.ts";
import { FonteSalvata } from "./prezzi.ts";
import { leggiEventi } from "./registro.ts";
import { caricaRegole, ErroreRegole, type Regole } from "./regole.ts";
import { Telegram, TelegramFinto } from "./telegram.ts";

const MINUTO = 60_000;
const CHAT_FINTA = "1";

/** Come risponde l'utente finto a una domanda del desk: cosa tocca e dopo quanti secondi. */
export type Utente = (domanda: string) => { scelta: "si" | "no" | "niente"; dopoSec: number };

export const UTENTI: Record<string, Utente> = {
  approva: () => ({ scelta: "si", dopoSec: 20 }),
  rifiuta: () => ({ scelta: "no", dopoSec: 20 }),
  ignora: () => ({ scelta: "niente", dopoSec: 0 }),
};

export interface OpzioniReplay {
  giorno: string;
  regole: Regole;
  cartellaBarre: string;
  ambiente: Ambiente;
  /** di norma il gemello finto; l'addestramento passa il gestore vero */
  cervello?: Cervello;
  utente?: Utente;
  /** true: riparte da un portafoglio nuovo. false: continua da quello che c'è (le giornate in fila dell'addestramento) */
  daCapo?: boolean;
  /** minuti di borsa al secondo: 0 = alla massima velocità */
  velocita?: number;
  /** le barre già lette da un replay precedente: con tante giornate in fila evita di rileggere ogni volta tutti i file */
  fonte?: FonteSalvata;
}

export interface EsitoReplay {
  giorno: string;
  fileEventi: string;
  eventi: number;
  pagella: Pagella;
  saldo: number;
  aperte: string[];
}

/** Le barre mancanti si dicono subito e con chiarezza: un replay con un buco darebbe numeri falsi. */
export function controllaBarre(fonte: FonteSalvata, regole: Regole, giorno: string, cartella: string): void {
  const mancanti = regole.titoli.filter((t) => fonte.delGiorno(t, giorno, regole.orari.fuso).length === 0);
  if (mancanti.length) throw new Error(`Mancano le barre del ${giorno} per ${mancanti.join(", ")} in ${cartella}. Il replay non parte con un buco.`);
}

export async function riproduci(o: OpzioniReplay): Promise<EsitoReplay> {
  const { regole, giorno, ambiente } = o;
  const { orari } = regole;
  const fonte = o.fonte ?? new FonteSalvata(o.cartellaBarre);
  controllaBarre(fonte, regole, giorno, o.cartellaBarre);
  const fileEventi = join(dirEventi(ambiente), `${giorno}.jsonl`);
  rmSync(fileEventi, { force: true });
  if (o.daCapo !== false) {
    rmSync(fileSimulato(ambiente), { force: true });
    rmSync(fileStato(ambiente), { force: true });
  }

  const ultimaBarra = Math.max(...regole.titoli.map((t) => fonte.delGiorno(t, giorno, orari.fuso).at(-1)!.t));
  const inizio = +istante(giorno, orari.apertura, orari.fuso) - MINUTO;
  const fine = Math.max(ultimaBarra, +istante(giorno, orari.chiusura, orari.fuso)) + 20 * MINUTO;

  const orologio = new OrologioFinto(inizio);
  const finto = new TelegramFinto(CHAT_FINTA, orologio);
  const esecutore = new PortafoglioSimulato(fileSimulato(ambiente), regole.limiti.capitale);
  const desk = new Desk({
    regole,
    orologio,
    fonte,
    esecutore,
    cervello: o.cervello ?? new Cervello(new MotoreFinto().motore),
    telegram: new Telegram(finto.trasporto, CHAT_FINTA, orologio),
    ambiente,
    analista: false,
    diario: false,
  });
  // Dopo un riavvio i numeri degli aggiornamenti devono continuare da dove era arrivato il desk.
  finto.prossimoAggiornamento = desk.stato.ultimoAggiornamento + 1;

  const utente = o.utente ?? UTENTI.approva!;
  const viste = new Set<number>();
  const inAgenda: { quando: number; scelta: "si" | "no"; idMessaggio: number }[] = [];
  const rispondi = (adesso: number) => {
    for (const d of finto.domande()) {
      if (viste.has(d.message_id)) continue;
      viste.add(d.message_id);
      const r = utente(d.text);
      if (r.scelta !== "niente") inAgenda.push({ quando: adesso + r.dopoSec * 1000, scelta: r.scelta, idMessaggio: d.message_id });
    }
    for (const r of inAgenda.filter((x) => x.quando <= adesso)) {
      finto.tocca(r.scelta, r.idMessaggio);
      inAgenda.splice(inAgenda.indexOf(r), 1);
    }
  };

  await desk.avvia();
  for (let t = inizio; t <= fine; t += MINUTO) {
    orologio.imposta(t);
    await desk.minuto();
    // A metà minuto arrivano i tocchi dell'utente finto.
    orologio.imposta(t + MINUTO / 2);
    rispondi(t + MINUTO / 2);
    await desk.ricevi();
    if (o.velocita) await Bun.sleep(1000 / o.velocita);
    if (desk.stato.giornata.pagellaFatta) break;
  }

  const eventi = leggiEventi(dirEventi(ambiente), giorno);
  return {
    giorno,
    fileEventi,
    eventi: eventi.length,
    pagella: calcolaPagella(giorno, eventi),
    saldo: await esecutore.saldo(),
    aperte: (await esecutore.posizioni()).map((p) => p.titolo),
  };
}

export function argomento(nome: string): string | undefined {
  const i = process.argv.indexOf(`--${nome}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** Carica REGOLE.md oppure spiega cosa manca ed esce: senza le mie regole il desk non fa niente. */
export function regoleOppureEsci(): Regole {
  try {
    return caricaRegole();
  } catch (e) {
    if (!(e instanceof ErroreRegole)) throw e;
    console.error(e.message);
    console.error("\nIl desk non inventa regole: completa REGOLE.md (il formato è nel README) e rilancia.");
    process.exit(1);
  }
}

if (import.meta.main) {
  const giorno = argomento("giorno");
  if (!giorno || !/^\d{4}-\d{2}-\d{2}$/.test(giorno)) {
    console.error("Uso: bun run replay --giorno AAAA-MM-GG [--utente approva|rifiuta|ignora] [--velocita minuti-al-secondo]");
    process.exit(1);
  }
  const regole = regoleOppureEsci();
  const utente = UTENTI[argomento("utente") ?? "approva"];
  if (!utente) {
    console.error(`--utente può essere: ${Object.keys(UTENTI).join(", ")}`);
    process.exit(1);
  }
  try {
    const esito = await riproduci({ giorno, regole, cartellaBarre: dirBarre(), ambiente: ambienteDi("replay"), utente, velocita: Number(argomento("velocita")) || 0 });
    console.log(`Replay del ${giorno} arrivato in fondo: ${esito.eventi} eventi in ${esito.fileEventi}\n`);
    console.log(testoPagella(esito.pagella));
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
