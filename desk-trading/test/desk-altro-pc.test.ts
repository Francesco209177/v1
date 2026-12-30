// Il comando «desk» per lavorare da un altro PC, Windows compreso: nomi, dati rimessi, chiave. Cartelle finte.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { elenco, programma, rimetti, VOCI } from "../pacchetti/desk.ts";
import { leggibileDaAltri, leggiChiaveFonte, salvaChiaveFonte } from "../src/segreti.ts";
import { cartellaNuova } from "./aiuti.ts";

const PROGETTO = join(import.meta.dir, "..");
const WINDOWS = process.platform === "win32";
const TAR = WINDOWS ? join(process.env.SystemRoot!, "System32", "tar.exe") : "tar";

test("ogni nome ha il suo programma, e le altre analisi partono col nome del file", () => {
  for (const [nome, [file]] of VOCI) {
    expect(existsSync(join(PROGETTO, file!))).toBe(true);
    expect(elenco()).toContain(`desk ${nome}`);
  }
  expect(programma("onda-studio")).toEqual(["ricerca/onda-studio.ts"]);
  expect(programma("chiave")).toEqual(["src/fonte.ts", "eodhd", "--ho-letto"]);
  for (const x of ["non-esiste", "../src/vivo", "vivo"]) expect(programma(x)).toBeNull();
});
test("i dati copiati tornano al loro posto, anche a pezzi; sul PC dei desk si rifiuta", async () => {
  const [da, chiavetta, casa] = [cartellaNuova(), cartellaNuova(), cartellaNuova()];
  mkdirSync(join(da, ".desk-ricerca-nasdaq", "minuti"), { recursive: true });
  const contenuto = Array.from({ length: 40_000 }, (_, i) => Math.sin(i)).join("\n");
  writeFileSync(join(da, ".desk-ricerca-nasdaq", "minuti", "x.csv"), contenuto);
  expect(Bun.spawnSync([TAR, "-czf", "tutto.tar.gz", ".desk-ricerca-nasdaq"], { cwd: da }).exitCode).toBe(0);
  const tutto = readFileSync(join(da, "tutto.tar.gz"));
  await expect(rimetti(chiavetta, casa)).rejects.toThrow("non ci sono i file");
  [tutto.subarray(0, 100_000), tutto.subarray(100_000)].forEach((x, i) => writeFileSync(join(chiavetta, `desk-copia.tar.gz.a${"ab"[i]}`), x));
  expect(await rimetti(chiavetta, casa)).toContain("Fatto");
  expect(readFileSync(join(casa, ".desk-ricerca-nasdaq", "minuti", "x.csv"), "utf8")).toBe(contenuto);
  mkdirSync(join(casa, ".desk-trading"));
  writeFileSync(join(casa, ".desk-trading", "secrets.json"), '{ "telegram_token": "1:abc" }');
  await expect(rimetti(chiavetta, casa)).rejects.toThrow("PC dove girano i desk");
  writeFileSync(join(chiavetta, "desk-copia.tar.gz.ab"), "rotta");
  await expect(rimetti(chiavetta, cartellaNuova())).rejects.toThrow("non si legge fino in fondo");
});
test("la chiave si salva e si rilegge anche dove non ci sono i permessi di Linux", () => {
  const file = join(cartellaNuova(), "secrets.json");
  salvaChiaveFonte("chiavefinta12345", file);
  expect(leggiChiaveFonte(file)).toBe("chiavefinta12345");
  expect(leggibileDaAltri(file)).toBe(false);
  expect(leggibileDaAltri(import.meta.path, "win32")).toBe(false);
  if (!WINDOWS) expect(leggibileDaAltri("/etc/hostname", "linux")).toBe(true);
});
test("il comando parte: elenco, nome sbagliato, e una chiave che non ha la forma giusta non si salva", async () => {
  const casa = cartellaNuova();
  const lancia = async (dentro: string, ...a: string[]) => {
    const p = Bun.spawn([process.execPath, join(PROGETTO, "pacchetti", "desk.ts"), ...a], { env: { ...process.env, HOME: casa, USERPROFILE: casa, DESK_HOME: join(casa, ".desk-trading") }, stdin: new Blob([dentro]), stdout: "pipe", stderr: "pipe" });
    const [x, y] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    return { codice: await p.exited, testo: x + y };
  };
  expect(await lancia("")).toMatchObject({ codice: 0, testo: expect.stringContaining("desk motori") });
  expect(await lancia("", "boh")).toMatchObject({ codice: 1, testo: expect.stringContaining("Non conosco «boh»") });
  const no = await lancia("non è una chiave\r\n", "chiave");
  expect(no.codice).toBe(1);
  expect(no.testo).toContain("Non ho salvato niente");
  expect(existsSync(join(casa, ".desk-trading", "secrets.json"))).toBe(false);
});
