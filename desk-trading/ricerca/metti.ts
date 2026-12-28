// Mette in REGOLE.md una delle regole provate dallo studio. NON fa parte del desk: cambia solo il file delle regole,
// e prima ne salva una copia.
//
//   bun ricerca/metti.ts [nasdaq] <ingresso> <uscita> <modo>      es.: bun ricerca/metti.ts nasdaq rottura-60 D insieme
//   bun ricerca/metti.ts [germania] dinamica                      la strategia dinamica di Milano e della Germania, coi suoi limiti
//   bun ricerca/metti.ts [nasdaq|germania] indietro               rimette le regole di prima
//
// Titoli, limiti e orari restano quelli che ci sono: cambia solo la parte «Regole d'ingresso e d'uscita».
import { DINAMICA, DINAMICA_SCELTA } from "../src/dinamica.ts";
import { ambienteGermania } from "../src/germania.ts";
import { ambienteNasdaq } from "../src/nasdaq.ts";
import { casaDesk, fileRegole } from "../src/percorsi.ts";
import { inParole, metti, rimettiPrima } from "../src/strategia.ts";
import { SLANCIO_SCELTA, SLANCIO_IDEA } from "../src/slancio.ts";
import { INGRESSI_MENU, testoRegole, USCITE_MENU } from "./candidate.ts";

// Il sito («Cambia strategia») usa le stesse funzioni: src/strategia.ts.
export { conRegole } from "../src/strategia.ts";

if (import.meta.main) {
  const argomenti = process.argv.slice(2);
  const desk = argomenti[0] === "nasdaq" || argomenti[0] === "germania" ? argomenti.shift() : undefined;
  if (desk) Object.assign(process.env, desk === "nasdaq" ? ambienteNasdaq(process.env) : ambienteGermania(process.env));
  const file = fileRegole();
  const comando = `bun run${desk ? ` ${desk}` : ""}`;
  try {
    if (argomenti[0] === "indietro") {
      const copia = rimettiPrima(file, casaDesk());
      console.log(`Ho rimesso in ${file} le regole di prima (la copia ${copia}). Controlla con «${comando} regole».`);
      process.exit(0);
    }
    const [nome, codice, modo] = argomenti;
    if (nome === DINAMICA) {
      if (desk === "nasdaq") throw new Error("La Dinamica è solo per Milano e la Germania.");
      const { copia } = metti(file, casaDesk(), DINAMICA_SCELTA);
      console.log(`Fatto, su ${desk === "germania" ? "Germania" : "Milano"}. ${inParole(DINAMICA_SCELTA)}.\n\nRegole e limiti di prima sono salvati in ${copia}\nPer accenderla: bun run prove riavvia\nPer tornare indietro: bun ricerca/metti.ts ${desk ? `${desk} ` : ""}indietro, e di nuovo bun run prove riavvia`);
      process.exit(0);
    }
    if (desk !== "nasdaq" && nome === SLANCIO_SCELTA.ingresso && codice === "S" && modo === "insieme") {
      const { copia } = metti(file, casaDesk(), SLANCIO_SCELTA);
      console.log(SLANCIO_IDEA + " Stop e obiettivo 1%, uscita a tempo 60 minuti. Regole e limiti precedenti salvati in " + copia);
      process.exit(0);
    }
    const ingresso = INGRESSI_MENU.find((i) => i.nome === nome);
    const uscita = USCITE_MENU.find((u) => u.codice === codice);
    if (!ingresso || !uscita || (modo !== "long" && modo !== "short" && modo !== "insieme")) {
      throw new Error(
        [
          "Uso: bun ricerca/metti.ts [nasdaq|germania] <ingresso> <uscita> <modo>",
          "     bun ricerca/metti.ts [germania] dinamica",
          `  ingresso: ${INGRESSI_MENU.map((i) => i.nome).join(", ")}`,
          "  modo:     long, short, insieme",
          "  uscita:   una delle sigle qui sotto",
          ...USCITE_MENU.map((u) => `            ${u.codice}  ${u.nome}`),
        ].join("\n"),
      );
    }
    // Se il desk non le capisce, non si scrive niente.
    const { copia, lette } = metti(file, casaDesk(), { ingresso: ingresso.nome, uscita: uscita.codice, modo });
    console.log(`Fatto: in ${file} adesso ${lette.regole.length === 1 ? "c'è questa regola" : "ci sono queste regole"} (${ingresso.idea}; uscita: ${uscita.nome}).\n`);
    console.log(testoRegole(ingresso, uscita, modo));
    console.log(`\nTitoli, limiti e orari non sono cambiati. Le regole di prima sono salvate in ${copia}`);
    console.log(`Per tornare indietro: bun ricerca/metti.ts ${desk ? `${desk} ` : ""}indietro`);
    console.log(`Per vedere come le legge il desk: ${comando} regole`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "errore imprevisto");
    process.exit(1);
  }
}
