// Dal vivo, sul portafoglio simulato: prezzi di oggi, Claude e Telegram veri. bun run desk
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Cervello, motoreClaude } from "./cervello.ts";
import { Desk } from "./desk.ts";
import { PortafoglioSimulato } from "./esecutore.ts";
import { fonteDalVivo } from "./fonte.ts";
import { OrologioVero } from "./orologio.ts";
import { ambienteDi, dirBarre, fileLucchetto, fileSimulato } from "./percorsi.ts";
import { regoleOppureEsci } from "./replay.ts";
import { leggiSegreti } from "./segreti.ts";
import { Telegram, trasportoVero } from "./telegram.ts";

const MINUTO = 60_000;
/** Il giro del minuto parte qualche secondo dopo lo scoccare: la fonte deve avere il tempo di pubblicare la barra appena chiusa. */
const RITARDO_DOPO_IL_MINUTO_MS = 5000;

/** Un solo desk alla volta sullo stesso portafoglio. Restituisce false se un altro processo è già vivo. */
export function prendiLucchetto(file = fileLucchetto()): boolean {
  if (existsSync(file)) {
    const pid = Number(readFileSync(file, "utf8"));
    try {
      if (pid && pid !== process.pid) {
        process.kill(pid, 0);
        return false;
      }
    } catch (e) {
      // EPERM: il processo esiste ma è di un altro utente. Ogni altro errore: non esiste più, il lucchetto è vecchio.
      if ((e as NodeJS.ErrnoException).code === "EPERM") return false;
    }
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, String(process.pid));
  return true;
}

if (import.meta.main) {
  const regole = regoleOppureEsci();
  try {
    const segreti = leggiSegreti();
    const fonte = fonteDalVivo();
    if (!prendiLucchetto()) throw new Error("Il desk è già in esecuzione: non ne parte un secondo sullo stesso portafoglio.");
    const ambiente = ambienteDi("vivo");
    const orologio = new OrologioVero();
    const desk = new Desk({
      regole,
      orologio,
      fonte,
      esecutore: new PortafoglioSimulato(fileSimulato(ambiente), regole.limiti.capitale),
      cervello: new Cervello(motoreClaude()),
      telegram: new Telegram(trasportoVero(segreti.token), segreti.chat, orologio),
      ambiente,
      segreti: [segreti.token, segreti.chat],
      salvaBarreIn: dirBarre(),
    });

    let acceso = true;
    const spegni = () => {
      acceso = false;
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
      await desk.minuto().catch((e) => console.error("Errore nel giro del minuto:", e instanceof Error ? e.message : "imprevisto"));
      await Bun.sleep(MINUTO - (Date.now() % MINUTO) + RITARDO_DOPO_IL_MINUTO_MS);
    }
  } catch (e) {
    console.error(e instanceof Error ? e.message : "errore imprevisto");
    process.exit(1);
  }
}
