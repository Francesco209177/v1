// La modalità prova: Telegram vero e nient'altro. Serve a vedere che il bot mi scrive, sente solo me e che i tasti arrivano. bun run prova
import { rmSync } from "node:fs";
import { fonteDalVivo } from "./fonte.ts";
import { type Orologio, OrologioVero } from "./orologio.ts";
import { fileLucchetto } from "./percorsi.ts";
import { caricaRegole, ErroreRegole } from "./regole.ts";
import { argomento } from "./replay.ts";
import { leggiSegreti } from "./segreti.ts";
import { TASTI_PROPOSTA, Telegram, trasportoVero } from "./telegram.ts";
import { prendiLucchetto } from "./vivo.ts";

/** I comandi che in prova non si eseguono: li esegue solo il desk vero. */
const COMANDI_DEL_DESK = ["/stop", "/riprendi", "/diario", "/riproponi", "/sblocca"];
/** Un numero che nessuna preparazione vera avrà mai (partono da P-00001): se il tasto di prova viene toccato a desk acceso, il desk non trova niente da registrare. */
const PREPARAZIONE_DI_PROVA = "P-0";

export interface EsitoProva {
  /** false: il messaggio d'apertura non è partito */
  consegnato: boolean;
  errore: string;
  comandi: number;
  tocchi: number;
  /** messaggi o tocchi arrivati da chat che non sono la mia: contati e ignorati */
  estranei: number;
}

export interface OpzioniProva {
  orologio: Orologio;
  /** si richiama a ogni giro: quando dice false la prova finisce */
  continua: () => boolean;
  /** cosa risponde /stato: a che punto è la preparazione del desk vero */
  stato: () => string;
  /** quanto aspetta ogni richiesta a Telegram (long polling) */
  attesaSec?: number;
  /** dove finiscono le righe per chi guarda il terminale: mai un token, mai un chat id */
  di?: (riga: string) => void;
}

const due = (n: number) => String(n).padStart(2, "0");
const quanti = (n: number, uno: string, molti: string) => `${n} ${n === 1 ? uno : molti}`;

/** Cosa manca perché il desk vero possa partire. Lo dice /stato in prova. */
export function statoPreparazione(): string {
  let regole: string;
  try {
    const r = caricaRegole();
    regole = `✅ REGOLE.md è pronto (${quanti(r.titoli.length, "titolo", "titoli")}, ${quanti(r.regole.length, "regola", "regole")})`;
  } catch (e) {
    if (!(e instanceof ErroreRegole)) throw e;
    regole = `✋ REGOLE.md non è ancora completo (${e.problemi.length} cose da sistemare)`;
  }
  let fonte = "✅ La fonte dei prezzi è indicata";
  try {
    fonteDalVivo();
  } catch {
    fonte = "✋ La fonte dei prezzi non è ancora indicata";
  }
  return [regole, fonte].join("\n");
}

/** Manda il messaggio d'apertura, poi ascolta: risponde a /stato e ai tasti di prova, e solo alla mia chat. Non prepara e non registra niente. */
export async function provaCanale(telegram: Telegram, o: OpzioniProva): Promise<EsitoProva> {
  const di = o.di ?? (() => {});
  const testa = () => {
    const t = o.orologio.adesso();
    return `🧪 SIMULAZIONE · prova · ${due(t.getHours())}:${due(t.getMinutes())}`;
  };
  const esito: EsitoProva = { consegnato: false, errore: "", comandi: 0, tocchi: 0, estranei: 0 };

  const apertura = [
    testa(),
    "👋 Prova del canale: il desk riesce a scriverti.",
    "Non guardo prezzi e non preparo operazioni. Tre cose da provare:",
    "1. scrivi /stato: devo risponderti;",
    "2. tocca uno dei due tasti qui sotto: devo dirti quale ho ricevuto;",
    "3. fammi scrivere da un altro account: non devo rispondere.",
  ].join("\n");
  if ((await telegram.manda(apertura, TASTI_PROPOSTA(PREPARAZIONE_DI_PROVA))) === null) {
    esito.errore = telegram.ultimoErrore;
    return esito;
  }
  esito.consegnato = true;
  di("Messaggio d'apertura consegnato: guardalo su Telegram.");

  let dopo = 0;
  while (o.continua()) {
    const arrivati = await telegram.aggiornamenti(dopo, o.attesaSec ?? 25);
    if (arrivati === null) {
      di(`Telegram non risponde (${telegram.ultimoErrore}): riprovo.`);
      await Bun.sleep(o.attesaSec === 0 ? 0 : 3000);
      continue;
    }
    for (const a of arrivati) {
      dopo = Math.max(dopo, a.id);
      if (a.tipo === "estraneo") {
        esito.estranei++;
        di("Ignorato qualcosa arrivato da un'altra chat: nessuna risposta, nessun comando.");
      } else if (a.tipo === "tocco") {
        esito.tocchi++;
        const tasto = a.scelta === "si" ? "✅ Procedi" : "❌ Lascia stare";
        await telegram.conferma(a.idRichiamo, "Tocco ricevuto (prova)");
        await telegram.manda(`${testa()}\nTocco ricevuto: «${tasto}». È una prova: non c'era niente da registrare.`);
        di(`Ricevuto il tocco «${tasto}».`);
      } else if (a.tipo === "messaggio") {
        const comando = (a.testo.trim().split(/\s+/)[0] ?? "").toLowerCase().replace(/@.*$/, "");
        if (comando === "/stato") {
          esito.comandi++;
          await telegram.manda(`${testa()}\n📡 Il canale funziona: ti scrivo e sento solo questa chat.\n${o.stato()}\nIl desk vero si accende con «bun run desk».`);
          di("Ricevuto /stato: risposto.");
        } else if (COMANDI_DEL_DESK.includes(comando)) {
          // Detto chiaro: un /stop scritto qui non ferma niente, e non deve sembrare eseguito.
          await telegram.manda(`${testa()}\nIn prova non eseguo «${comando}»: riscrivilo quando il desk vero è acceso.`);
          di(`Ricevuto ${comando}: in prova non si esegue.`);
        } else {
          await telegram.manda(`${testa()}\nIn prova rispondo solo a /stato e ai due tasti.`);
          di("Ricevuto un messaggio che non è /stato.");
        }
      }
    }
  }
  return esito;
}

if (import.meta.main) {
  const minuti = Number(argomento("minuti")) || 10;
  try {
    const segreti = leggiSegreti();
    // Un bot ha un solo ascoltatore alla volta: a desk acceso la prova gli ruberebbe i messaggi.
    if (!prendiLucchetto()) throw new Error("Il desk è acceso: la prova del canale si fa a desk spento.");
    const orologio = new OrologioVero();
    const fine = Date.now() + minuti * 60_000;
    let acceso = true;
    const chiudi = () => rmSync(fileLucchetto(), { force: true });
    process.on("SIGINT", () => {
      acceso = false;
      chiudi();
      console.log("\nProva interrotta.");
      process.exit(0);
    });
    console.log(`Prova del canale Telegram: dura ${minuti} minuti, oppure Ctrl-C. Non tocca il portafoglio simulato.`);
    const esito = await provaCanale(new Telegram(trasportoVero(segreti.token), segreti.chat, orologio), {
      orologio,
      continua: () => acceso && Date.now() < fine,
      stato: statoPreparazione,
      di: (riga) => console.log(riga),
    });
    chiudi();
    if (!esito.consegnato) {
      console.error(`Il messaggio d'apertura non è partito: ${esito.errore || "Telegram non risponde"}.`);
      console.error("Controlla il token nel file dei segreti e di aver scritto almeno una volta al bot.");
      process.exit(1);
    }
    console.log(`Prova finita: /stato ricevuti ${esito.comandi} · tocchi ricevuti ${esito.tocchi} · arrivi da altre chat ignorati ${esito.estranei}.`);
    process.exit(0);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "errore imprevisto");
    process.exit(1);
  }
}
