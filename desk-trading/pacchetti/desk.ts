// Il desk da un altro PC, anche Windows: solo analisi. Un nome corto per ogni programma, così non si scrivono i percorsi.
//
//   desk                    l'elenco
//   desk motori             per esempio
//   Get-Clipboard | desk chiave      la chiave dei prezzi, presa dagli appunti (Windows)
//   desk dati CARTELLA      rimette la copia fatta con pacchetti/copia.sh sul PC dei desk
//
// Non accende i mercati: quelli girano su un PC solo, quello dei desk.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const PROGETTO = resolve(import.meta.dir, "..");
/** nome, programma, che cosa fa, e se gli servono i dati copiati dal PC dei desk */
export const VOCI: [string, string[], string, boolean][] = [
  ["motori", ["ricerca/motori.ts"], "Tre motori contro il titolo di Stato, e che cosa dicono oggi", false],
  ["crolli-germania", ["ricerca/crollo-germania.ts"], "comprare dopo un crollo, sulle azioni tedesche", false],
  ["crolli", ["ricerca/crollo-conto.ts"], "comprare dopo un crollo sul Nasdaq, col conto da 10.000 $", true],
  ["candele", ["ricerca/candele.ts"], "che cosa dicono le candele da 5 minuti, e la strategia che le legge", true],
  ["crolli-uscite", ["ricerca/crollo-usciti.ts"], "i crolli con le aziende uscite dall'indice", true],
  ["onda-giorni", ["ricerca/onda-giorni.ts"], "la sinusoide sui giorni veri dei tre mercati", true],
  ["a-mano", ["ricerca/a-mano.ts"], "tu contro la regola", true],
  ["settimana", ["ricerca/settimana.ts"], "com'è andata la settimana", true],
  ["piattaforma", ["src/piattaforma.ts"], "la piattaforma, da aprire nel browser: http://localhost:4180", true],
];
export function elenco(): string {
  const riga = ([nome, , che]: (typeof VOCI)[number]) => `  desk ${nome.padEnd(18)}${che}`;
  return [
    "IL DESK DA QUESTO PC — solo analisi, soldi finti\n",
    "Funzionano subito, basta la chiave dei prezzi:",
    ...VOCI.filter((v) => !v[3]).map(riga),
    "\nVogliono i dati copiati dal PC dei desk:",
    ...VOCI.filter((v) => v[3]).map(riga),
    "\nPer preparare questo PC:",
    "  Get-Clipboard | desk chiave     la chiave dei prezzi, dopo averla copiata dalla pagina di EODHD",
    "  desk dati CARTELLA              rimette i dati copiati con la chiavetta",
    "\nOgni altra analisi della cartella «ricerca» parte col suo nome, per esempio: desk onda-studio",
    "I mercati si accendono solo sul PC dei desk.",
  ].join("\n");
}
/** Il programma di un nome, oppure null. */
export function programma(nome: string): string[] | null {
  const voce = VOCI.find(([n]) => n === nome);
  if (voce) return voce[1];
  if (nome === "chiave") return ["src/fonte.ts", "eodhd", "--ho-letto"];
  return /^[a-z0-9-]+$/.test(nome) && existsSync(join(PROGETTO, "ricerca", `${nome}.ts`)) ? [`ricerca/${nome}.ts`] : null;
}

/** Rimette la copia. Torna la frase da dire, o alza un errore che si capisce. */
export async function rimetti(cartella: string, casa = homedir()): Promise<string> {
  const pezzi = existsSync(cartella) ? readdirSync(cartella).filter((f) => /^desk-copia\.tar\.gz\.[a-z]+$/.test(f)).sort() : [];
  if (!pezzi.length) throw new Error("In quella cartella non ci sono i file «desk-copia.tar.gz…».");
  // sul PC dei desk si perderebbero i conti di oggi
  const segreti = join(casa, ".desk-trading", "secrets.json");
  if (existsSync(segreti) && /"telegram_token": *"[^"]+"/.test(readFileSync(segreti, "utf8"))) throw new Error("Mi fermo: questo sembra il PC dove girano i desk (c'è il token di Telegram). Qui rimettere una copia cancellerebbe i dati di oggi.");
  const tar = process.platform === "win32" ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  const p = Bun.spawn([tar, "-xzf", "-", "-C", casa], { stdin: "pipe", stdout: "ignore", stderr: "pipe" });
  try {
    for (const f of pezzi)
      for await (const x of Bun.file(join(cartella, f)).stream()) {
        p.stdin.write(x);
        await p.stdin.flush();
      }
    await p.stdin.end();
  } catch {
    // tar si è fermato prima: lo dice il suo codice d'uscita
  }
  if (await p.exited) throw new Error(`La copia non si legge fino in fondo: rifalla. (${(await new Response(p.stderr).text()).trim().split("\n")[0]?.slice(0, 160) ?? ""})`);
  const mb = pezzi.reduce((s, f) => s + statSync(join(cartella, f)).size, 0) / 1e6;
  return `Fatto: rimessi ${mb.toFixed(0)} MB di dati. Adesso funzionano tutte le analisi.`;
}

if (import.meta.main) {
  const [nome, ...resto] = process.argv.slice(2);
  if (!nome) {
    console.log(elenco());
  } else if (nome === "dati") {
    try {
      console.log(await rimetti(resolve(resto[0] ?? ".")));
    } catch (e) {
      console.error(e instanceof Error ? e.message : "Errore imprevisto.");
      process.exitCode = 1;
    }
  } else {
    const comando = programma(nome);
    if (!comando) {
      console.error(`Non conosco «${nome}».\n\n${elenco()}`);
      process.exitCode = 1;
    } else process.exitCode = await Bun.spawn([process.execPath, ...comando, ...resto], { cwd: PROGETTO, stdin: "inherit", stdout: "inherit", stderr: "inherit" }).exited;
  }
}
