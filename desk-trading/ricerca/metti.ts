// Mette in REGOLE.md una delle regole provate dallo studio. NON fa parte del desk: cambia solo il file delle regole,
// e prima ne salva una copia.
//
//   bun ricerca/metti.ts [nasdaq] <ingresso> <uscita> <modo>      es.: bun ricerca/metti.ts nasdaq rottura-60 D insieme
//   bun ricerca/metti.ts [nasdaq] indietro                        rimette le regole di prima
//
// Titoli, limiti e orari restano quelli che ci sono: cambia solo la parte «Regole d'ingresso e d'uscita».
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ambienteNasdaq } from "../src/nasdaq.ts";
import { casaDesk, fileRegole } from "../src/percorsi.ts";
import { leggiRegole } from "../src/regole.ts";
import { INGRESSI, testoRegole, USCITE } from "./candidate.ts";

/** Il file delle regole con la sola parte delle regole d'ingresso e d'uscita cambiata. */
export function conRegole(testo: string, blocchi: string): string {
  const righe = testo.split("\n");
  const da = righe.findIndex((r) => /^##\s+Regole/i.test(r));
  if (da < 0) throw new Error("Nel file delle regole non trovo il titolo «## Regole d'ingresso e d'uscita».");
  let a = righe.findIndex((r, i) => i > da && /^##\s/.test(r));
  if (a < 0) a = righe.length;
  return [...righe.slice(0, da + 1), "", blocchi, "", ...righe.slice(a)].join("\n");
}

const cartellaCopie = () => join(casaDesk(), "regole-di-prima");

if (import.meta.main) {
  const argomenti = process.argv.slice(2);
  const desk = argomenti[0] === "nasdaq" ? argomenti.shift() : undefined;
  if (desk) Object.assign(process.env, ambienteNasdaq(process.env));
  const file = fileRegole();
  const comando = `bun run${desk ? ` ${desk}` : ""}`;
  try {
    if (argomenti[0] === "indietro") {
      const copie = existsSync(cartellaCopie()) ? readdirSync(cartellaCopie()).sort() : [];
      if (!copie.length) throw new Error("Non c'è nessuna copia delle regole di prima: non ho niente da rimettere.");
      copyFileSync(join(cartellaCopie(), copie.at(-1)!), file);
      console.log(`Ho rimesso in ${file} le regole di prima (la copia ${copie.at(-1)}). Controlla con «${comando} regole».`);
      process.exit(0);
    }
    const [nome, codice, modo] = argomenti;
    const ingresso = INGRESSI.find((i) => i.nome === nome);
    const uscita = USCITE.find((u) => u.codice === codice);
    if (!ingresso || !uscita || (modo !== "long" && modo !== "short" && modo !== "insieme")) {
      throw new Error(
        [
          "Uso: bun ricerca/metti.ts [nasdaq] <ingresso> <uscita> <modo>",
          `  ingresso: ${INGRESSI.map((i) => i.nome).join(", ")}`,
          "  modo:     long, short, insieme",
          "  uscita:   una delle sigle qui sotto",
          ...USCITE.map((u) => `            ${u.codice}  ${u.nome}`),
        ].join("\n"),
      );
    }
    const prima = readFileSync(file, "utf8");
    const dopo = conRegole(prima, testoRegole(ingresso, uscita, modo));
    // Se il desk non le capisce, non si scrive niente.
    const lette = leggiRegole(dopo);
    mkdirSync(cartellaCopie(), { recursive: true });
    const copia = join(cartellaCopie(), `${new Date().toISOString().replace(/[:.]/g, "-")}.md`);
    writeFileSync(copia, prima);
    writeFileSync(file, dopo);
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
