// Portare i dati del desk su un altro PC: i segreti restano fuori, e sul PC dei desk non si rimette niente. Cartelle finte.
import { expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { cartellaNuova } from "./aiuti.ts";

const NEL_PROGETTO = join(import.meta.dir, "..", "pacchetti", "copia.sh");
function pc(file: Record<string, string>): string {
  const casa = cartellaNuova();
  for (const [f, testo] of Object.entries(file)) {
    mkdirSync(dirname(join(casa, f)), { recursive: true });
    writeFileSync(join(casa, f), testo);
  }
  mkdirSync(join(casa, "v1/desk-trading/pacchetti"), { recursive: true });
  cpSync(NEL_PROGETTO, join(casa, "v1/desk-trading/pacchetti/copia.sh"));
  return casa;
}
const lancia = (casa: string, ...a: string[]) => {
  const p = Bun.spawnSync(["bash", join(casa, "v1/desk-trading/pacchetti/copia.sh"), ...a], { env: { ...process.env, HOME: casa }, stdout: "pipe", stderr: "pipe" });
  return { codice: p.exitCode, testo: `${p.stdout}${p.stderr}` };
};
const DESK = {
  ".desk-trading/secrets.json": '{ "telegram_token": "12:SEGRETO", "chiave_fonte": "SEGRETO" }',
  ".desk-trading/android-firma.jks": "SEGRETO",
  ".desk-trading/android-firma.jks.parola": "SEGRETO",
  ".desk-trading/eventi/2026-12-30.jsonl": "{}\n",
  ".desk-trading-nasdaq/secrets.json": '{ "telegram_token": "12:SEGRETO" }',
  ".desk-trading-nasdaq/desk.lock": "123",
  ".desk-trading-nasdaq/barre-oggi/AAPL.US.json": "{}",
  ".desk-trading-sito/segreti.json": "SEGRETO",
  ".desk-trading-sito/altro.json": "SEGRETO",
  ".desk-ricerca-nasdaq/minuti/AAPL/2020-01-01.csv.gz": "minuti",
  "v1/desk-trading/REGOLE.md": "mie",
  "v1/desk-trading/REGOLE.nasdaq.md": "mie nasdaq",
  "v1/desk-trading/dati/barre/x.json": "[]",
  "v1/desk-trading/src/codice.ts": "codice",
  "Documenti/privato.txt": "SEGRETO",
};

test("la copia porta dati e regole ma nessun segreto, e di là torna tutto al suo posto", () => {
  const [desk, altro, chiavetta] = [pc(DESK), pc({ "v1/desk-trading/REGOLE.md": "vuote", ".desk-trading/secrets.json": '{ "telegram_token": "", "chiave_fonte": "sua" }' }), cartellaNuova()];
  const fatta = lancia(desk, "fai", chiavetta);
  expect(fatta.codice).toBe(0);
  expect(fatta.testo).toContain("Chiavi e token non ci sono");
  expect(readdirSync(chiavetta)).toEqual(["desk-copia.tar.gz.aa"]);
  const dentro = String(Bun.spawnSync(["tar", "-xzOf", join(chiavetta, "desk-copia.tar.gz.aa")]).stdout);
  expect(dentro).toContain("mie nasdaq");
  expect(dentro).not.toContain("SEGRETO");
  expect(lancia(altro, "rimetti", chiavetta)).toMatchObject({ codice: 0 });
  const letto = (f: string) => readFileSync(join(altro, f), "utf8");
  expect([letto("v1/desk-trading/REGOLE.md"), letto("v1/desk-trading/REGOLE.nasdaq.md"), letto(".desk-ricerca-nasdaq/minuti/AAPL/2020-01-01.csv.gz")]).toEqual(["mie", "mie nasdaq", "minuti"]);
  expect(letto(".desk-trading/secrets.json")).toContain("sua");
  for (const f of ["Documenti", ".desk-trading-sito", ".desk-trading/android-firma.jks", ".desk-trading-nasdaq/secrets.json", ".desk-trading-nasdaq/desk.lock", "v1/desk-trading/src"]) expect(existsSync(join(altro, f))).toBe(false);
});
test("sul PC dei desk non si rimette niente, e gli errori si capiscono", () => {
  const [desk, vuoto, chiavetta] = [pc(DESK), pc({}), cartellaNuova()];
  lancia(desk, "fai", chiavetta);
  writeFileSync(join(desk, "v1/desk-trading/REGOLE.md"), "nuove");
  const no = lancia(desk, "rimetti", chiavetta);
  expect(no.codice).toBe(1);
  expect(no.testo).toContain("PC dove girano i desk");
  expect(no.testo).not.toContain("SEGRETO");
  expect(readFileSync(join(desk, "v1/desk-trading/REGOLE.md"), "utf8")).toBe("nuove");
  expect(lancia(vuoto, "fai", chiavetta).testo).toContain("non ci sono dati del desk");
  expect(lancia(desk, "fai", "/non/esiste").testo).toContain("chiavetta");
  expect(lancia(vuoto, "rimetti", cartellaNuova()).testo).toContain("Uso:");
  // una copia rovinata si dice, e quella di prima non resta a metà senza avviso
  chmodSync(chiavetta, 0o700);
  writeFileSync(join(chiavetta, "desk-copia.tar.gz.aa"), "rotta");
  expect(lancia(vuoto, "rimetti", chiavetta)).toMatchObject({ codice: 1 });
});
