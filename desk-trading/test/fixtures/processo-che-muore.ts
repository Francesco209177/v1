// Un desk vero in un processo vero, che muore nel momento peggiore: serve al test 4 del contratto.
// Uso: bun run processo-che-muore.ts <cartella> <prima|dopo>
import { banco, proposta } from "../aiuti.ts";

const [casa, quando] = process.argv.slice(2);
const b = banco({ casa });
await b.desk.avvia();
await proposta(b);
if (quando === "prima") {
  // muore dopo aver deciso di registrare, ma prima che il portafoglio scriva
  b.esecutore.registra = async () => process.exit(137);
} else {
  // muore dopo che il portafoglio ha scritto, ma prima che la risposta torni al desk
  b.esecutore.guasti.dopoScrittura = () => process.exit(137);
}
b.tg.tocca("si");
await b.desk.ricevi();
process.exit(0);
