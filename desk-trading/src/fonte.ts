// La fonte dei prezzi dal vivo. Il contratto dice «dalla fonte che indico»: finché non è indicata, qui non c'è niente da chiamare.
import { ErroreFonte, type FontePrezzi } from "./prezzi.ts";

export function fonteDalVivo(): FontePrezzi {
  throw new ErroreFonte(
    "La fonte dei prezzi al minuto non è ancora stata indicata. Va scelta da te, dopo averne letto le condizioni d'uso, e deve dare barre con meno di 3 minuti di ritardo.",
    "configurazione",
  );
}
