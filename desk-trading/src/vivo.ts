// Dal vivo, sul portafoglio simulato: prezzi di oggi, Claude e Telegram veri. bun run desk
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Cervello, motoreClaude } from "./cervello.ts";
import { Desk } from "./desk.ts";
import { PortafoglioSimulato } from "./esecutore.ts";
import { type DoveViva, fonteDalVivo, FonteViva, recuperaStoria, senzaFonte } from "./fonte.ts";
import { OrologioVero } from "./orologio.ts";
import { ambienteDi, dirBarre, dirBarreOggi, fileLucchetto, fileSimulato } from "./percorsi.ts";
import { regoleOppureEsci } from "./replay.ts";
import { leggiChiaveFonte, leggiSegreti } from "./segreti.ts";
import { daTenereSveglio, Sveglio } from "./sveglio.ts";
import { Telegram, trasportoVero } from "./telegram.ts";

const MINUTO = 60_000;
/** Il giro del minuto parte qualche secondo dopo lo scoccare: la fonte deve avere il tempo di pubblicare la barra appena chiusa. */
const RITARDO_DOPO_IL_MINUTO_MS = 5000;

/** Quando è partito quel processo, come lo dice il sistema. Vuoto se il processo non c'è; null se non si riesce a chiederlo. */
function partitoAlle(pid: number): string | null {
  try {
    const ps = Bun.spawnSync(["ps", "-p", String(pid), "-o", "lstart="], { stdout: "pipe", stderr: "ignore" });
    return ps.stdout.toString().trim().replace(/\s+/g, " ");
  } catch {
    return null;
  }
}

/**
 * Un solo desk alla volta sullo stesso portafoglio. Restituisce false se un altro desk è già vivo.
 * Nel lucchetto ci sono il numero del processo e l'ora in cui è partito: dopo un riavvio del computer lo stesso numero
 * può toccare a un programma qualunque, e senza l'ora il desk crederebbe di essere già acceso.
 */
export function prendiLucchetto(file = fileLucchetto()): boolean {
  if (existsSync(file)) {
    let vecchio: { pid?: number; partito?: string } = {};
    try {
      const letto: unknown = JSON.parse(readFileSync(file, "utf8"));
      vecchio = typeof letto === "number" ? { pid: letto } : ((letto ?? {}) as typeof vecchio);
    } catch {
      // lucchetto illeggibile: è vecchio
    }
    const pid = Number(vecchio.pid);
    if (pid && pid !== process.pid) {
      let vivo = true;
      try {
        process.kill(pid, 0);
      } catch (e) {
        // EPERM: il processo esiste ma è di un altro utente. Ogni altro errore: non esiste più.
        vivo = (e as NodeJS.ErrnoException).code === "EPERM";
      }
      const adesso = vivo && vecchio.partito ? partitoAlle(pid) : null;
      // Se so quando era partito il desk del lucchetto e quel numero ora è di un processo partito in un altro momento, non è lui.
      if (vivo && (adesso === null || adesso === vecchio.partito)) return false;
    }
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ pid: process.pid, partito: partitoAlle(process.pid) || undefined }));
  return true;
}

if (import.meta.main) {
  const regole = regoleOppureEsci();
  try {
    const scoperta = senzaFonte(regole.orari.borsa);
    if (scoperta) throw new Error(scoperta);
    const segreti = leggiSegreti();
    const indicata = fonteDalVivo(undefined, regole.orari.borsa);
    if (!prendiLucchetto()) throw new Error("Il desk è già in esecuzione: non ne parte un secondo sullo stesso portafoglio.");
    const ambiente = ambienteDi("vivo");
    const orologio = new OrologioVero();
    // La fonte dà solo gli ultimi minuti: le giornate passate e i minuti di oggi già visti li tiene il desk.
    const dove: DoveViva = { cartella: dirBarre(), cartellaOggi: dirBarreOggi(ambiente), fuso: regole.orari.fuso, borsa: regole.orari.borsa, apertura: regole.orari.apertura, intervallo: regole.orari.intervallo };
    for (const riga of await recuperaStoria(indicata, regole.titoli, dove, orologio.adesso())) console.log(riga);
    const fonte = new FonteViva(indicata, dove);
    const desk = new Desk({
      regole,
      orologio,
      fonte,
      esecutore: new PortafoglioSimulato(fileSimulato(ambiente), regole.limiti.capitale),
      cervello: new Cervello(motoreClaude()),
      telegram: new Telegram(trasportoVero(segreti.token), segreti.chat, orologio),
      ambiente,
      segreti: [segreti.token, segreti.chat, leggiChiaveFonte()].filter(Boolean),
      salvaBarreIn: dirBarre(),
    });

    let acceso = true;
    const sveglio = new Sveglio();
    const spegni = () => {
      acceso = false;
      sveglio.imposta(false);
      rmSync(fileLucchetto(), { force: true });
      process.exit(0);
    };
    process.on("SIGINT", spegni);
    process.on("SIGTERM", spegni);

    await desk.avvia();
    await desk.apri();
    console.log("Desk acceso sul portafoglio SIMULATO. Parla solo su Telegram; per spegnerlo: Ctrl-C.");
    // Telegram in long polling: i tocchi arrivano subito, senza aspettare il giro del minuto.
    (async () => {
      while (acceso) {
        const arrivati = await desk.ricevi(25).catch(() => 0);
        if (!arrivati) await Bun.sleep(1000);
      }
    })();
    while (acceso) {
      // Il computer resta sveglio solo negli orari di REGOLE.md: dalle note del mattino alla pagella della sera.
      sveglio.imposta(daTenereSveglio(orologio.adesso(), regole, desk.stato.giornata.pagellaFatta));
      await desk.minuto().catch((e) => console.error("Errore nel giro del minuto:", e instanceof Error ? e.message : "imprevisto"));
      await Bun.sleep(MINUTO - (Date.now() % MINUTO) + RITARDO_DOPO_IL_MINUTO_MS);
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : "errore imprevisto");
    process.exit(1);
  }
}
