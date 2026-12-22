// I titoli che Slancio perde perché alle 09:31 i prezzi non sono ancora arrivati. Tutto finto: il desk è quello vero.
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { conSlancio, persi, testo } from "../ricerca/slancio-persi.ts";
import { SLANCIO_SCELTA } from "../src/slancio.ts";
import { metti } from "../src/strategia.ts";
import { banco, cartellaNuova, REGOLE_PROVA } from "./aiuti.ts";

const titoli = ["ALFA", "BETA", "GAMMA", "DELTA", "EPSILON", "ZETA", "ETA", "THETA", "IOTA"];
const movimenti = [0.6, -0.8, 1.4, -1.6, 1.8, -2, 0.9, 0.2, 0.1];
const GIORNO = "2026-03-03";
const MIN = 60_000;
const apertura = Date.parse(`${GIORNO}T08:00:00Z`);
const barre = (titolo: string) => {
  const m = movimenti[titoli.indexOf(titolo)]!;
  return Array.from({ length: 40 }, (_, i) => {
    const p = i >= 29 ? 100 + m : 100 + (m * i) / 29;
    return { t: apertura + i * MIN, o: p, c: p, h: p, l: p, v: 1000 };
  });
};
function regole(): string {
  const casa = cartellaNuova();
  const file = join(casa, "REGOLE.md");
  writeFileSync(
    file,
    REGOLE_PROVA.replace("- ALFA\n- BETA", titoli.map((t) => `- ${t}`).join("\n"))
      .replace("capitale simulato: 10000", "capitale simulato: 3000")
      .replace("borsa: NYSE", "borsa: MILANO")
      .replace("note del mattino: 09:00", "note del mattino: 08:30")
      .replace("apertura: 09:35", "apertura: 09:00")
      .replace("chiusura: 15:45", "chiusura: 17:15"),
  );
  metti(file, casa, SLANCIO_SCELTA, new Date("2026-12-19T10:00:00Z"));
  return readFileSync(file, "utf8");
}

/** Il desk vero fino alle 09:33; di alcuni titoli il minuto delle 09:30 arriva dopo tanti secondi. */
async function mattina(inRitardo: string[], secondi: number) {
  const b = banco({ regole: regole() });
  b.fonte.barre = async (titolo, adesso) => barre(titolo).filter((x) => x.t + MIN + (inRitardo.includes(titolo) ? secondi * 1000 : 0) <= +adesso);
  for (const m of [29, 30, 31, 32, 33]) {
    b.orologio.imposta(apertura + m * MIN + 5000); // il desk chiede 5 secondi dopo la fine del minuto
    await b.giro();
  }
  return { b, scelti: persi(b.eventi(), barre, titoli, b.regole.orari, GIORNO) };
}

test("se il minuto delle 09:30 arriva 20 secondi dopo, il titolo è perso per tutto il giorno, e il controllo lo dice", async () => {
  const tardi = ["BETA", "GAMMA", "DELTA", "EPSILON", "ETA"];
  const { b, scelti } = await mattina(tardi, 20);
  expect(b.eventi("tecnico", "segnale").map((e) => e.titolo)).toEqual(["ZETA", "ALFA"]);
  expect(conSlancio(b.eventi())).toBe(true);
  expect(scelti.map((x) => x.titolo)).toEqual(["ZETA", "EPSILON", "DELTA", "GAMMA", "ETA", "BETA", "ALFA"]);
  expect(scelti.filter((x) => x.motivo === "in ritardo").map((x) => x.titolo).sort()).toEqual([...tardi].sort());
  const t = testo([{ giorno: GIORNO, scelti }], true);
  expect(t).toContain("5  alle 09:31 i suoi prezzi non erano ancora tutti arrivati");
  expect(t).not.toMatch(/\b10[0-2]([.,]\d+)?\b/); // nessun prezzo
});

test("coi prezzi in tempo non si perde niente", async () => {
  const { b, scelti } = await mattina([], 0);
  expect(b.eventi("tecnico", "segnale")).toHaveLength(7);
  expect(scelti.some((x) => x.motivo === "in ritardo")).toBe(false);
});
