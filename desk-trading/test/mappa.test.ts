// La mappa degli scatti: si parte dal minuto dopo, il segno dice se continua o torna indietro. Prezzi inventati.
import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { type Anno, casella, CASELLE, DOPO, giornata, misura, studio } from "../ricerca/mappa.ts";
import { calendario } from "../ricerca/qqq-azioni.ts";
import { type Azione, completa, M, vuota } from "../ricerca/venti.ts";
import { cartellaNuova } from "./aiuti.ts";

function azione(g: Record<number, number>): Azione {
  const a = vuota(1);
  let p = g[0]!;
  for (let m = 0; m < M; m++) {
    const [o, c] = [p, g[m] ?? p];
    [a.o[m], a.c[m], a.h[m], a.l[m]] = [o, c, Math.max(o, c), Math.min(o, c)];
    p = c;
  }
  return completa(a);
}

test("uno scatto all'insù del 2,5% che poi torna: meno; all'ingiù che continua: più", () => {
  const su = giornata([azione({ 0: 100, 60: 102.5, 63: 101.5, 80: 101 })], 0, M);
  const c = (k: number) => su.somme[casella(0, 2, k)]!;
  expect(su.quanti[casella(0, 2, 0)]).toBe(1);
  expect(c(0)).toBeCloseTo(101.5 / 102.5 - 1, 6);
  expect(c(2)).toBeCloseTo(101 / 102.5 - 1, 6);
  expect(c(4)).toBeCloseTo(101 / 102.5 - 1, 6);
  const giu = giornata([azione({ 0: 100, 60: 97.5, 70: 96 })], 0, M);
  expect(giu.somme[casella(0, 2, 1)]!).toBeCloseTo(-(96 / 97.5 - 1), 6);
});
test("si parte dall'apertura del minuto dopo, non dal prezzo dello scatto; la stessa azione conta una volta ogni mezz'ora", () => {
  const a = azione({ 0: 100, 60: 102.5 });
  a.o[61] = 101;
  expect(giornata([a], 0, M).somme[casella(0, 2, 0)]!).toBeCloseTo(102.5 / 101 - 1, 5);
  const due = giornata([azione({ 0: 100, 60: 102.5, 75: 105.1, 120: 107.8 })], 0, M);
  expect(due.quanti[casella(0, 2, 0)]).toBe(2);
  // a fine giornata le finestre che non ci stanno non si contano
  const tardi = giornata([azione({ 0: 100, 370: 102.5 })], 0, M);
  expect(DOPO.map((_, k) => tardi.quanti[casella(0, 2, k)])).toEqual([1, 1, 0, 0, 1]);
});
test("un indizio deve valere in tutti e due i periodi", () => {
  const anni = (prima: number, dopo: number): Anno[] =>
    Array.from({ length: 15 }, (_, y) => {
      const giorni = Array.from({ length: 40 }, (_, i) => `${2004 + y}-03-${String(1 + (i % 28)).padStart(2, "0")}`);
      const [somme, quanti] = [new Float64Array(40 * CASELLE.length), new Uint32Array(40 * CASELLE.length).fill(5)];
      giorni.forEach((_, g) => CASELLE.forEach((_, c) => (somme[g * CASELLE.length + c] = 5 * ((c === 11 ? (y < 7 ? prima : dopo) : 0) + (g % 2 ? 0.001 : -0.001)))));
      return { giorni, somme, quanti };
    });
  expect(studio(anni(-0.002, -0.003)).indizi).toEqual([11]);
  expect(studio(anni(-0.005, 0.0005)).indizi).toEqual([]);
  expect(studio(anni(-0.001, -0.001)).indizi).toEqual([]);
  expect(misura(anni(-0.002, -0.003), 11, "2004", "2011")).toMatchObject({ casi: 1400, media: expect.closeTo(-0.002, 9) });
});

test("i quattordici programmi partono davvero, coi loro processi, e arrivano in fondo", async () => {
  const casa = cartellaNuova();
  const cal = calendario("2018-01-02", "2018-01-12");
  for (const [k, nome] of ["AAA", "BBB"].entries()) {
    mkdirSync(join(casa, "minuti", nome), { recursive: true });
    const righe = cal.flatMap((g, d) => Array.from({ length: g.minuti }, (_, m) => {
      const p = (x: number) => (100 + k + 2 * Math.sin((x + 37 * d) / (9 + k))).toFixed(4);
      const [o, c] = [p(m), p(m + 1)];
      return `${g.da / 1000 + m * 60},${o},${Math.max(+o, +c)},${Math.min(+o, +c)},${c},100`;
    }));
    writeFileSync(join(casa, "minuti", nome, "2018-01-01.csv.gz"), gzipSync(righe.join("\n") + "\n"));
  }
  const lancia = async (...comando: string[]) => {
    const p = Bun.spawn([process.execPath, join(import.meta.dir, "..", "ricerca", comando[0]!), ...comando.slice(1)], { env: { ...process.env, DESK_RICERCA_NASDAQ: casa }, stdout: "pipe", stderr: "pipe" });
    const [fuori, errori] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    return { codice: await p.exited, fuori, errori };
  };
  const [a, b, c, d, e, f, g, h, i, l, m, n, q, r] = await Promise.all([lancia("venti.ts"), lancia("venti.ts", "operazione"), lancia("dinamico.ts"), lancia("mappa.ts"), lancia("tua.ts"), lancia("onda.ts"), lancia("onda-alta.ts"), lancia("mosse.ts"), lancia("traguardo.ts"), lancia("onda-conto.ts"), lancia("contro.ts"), lancia("onda-studio.ts"), lancia("crollo-conto.ts"), lancia("candele.ts")]);
  for (const x of [a, b, c, d, e, f, g, h, i, l, m, n, q, r]) expect([x.codice, x.errori]).toEqual([0, ""]);
  expect(a.fuori).toContain("LA TUA VERSIONE");
  expect(b.fuori).toContain("+0,2% netto e si chiude");
  expect(c.fuori).toContain("8 giornate dal 2004 al 2018");
  expect(d.fuori).toContain("LA MAPPA DEGLI SCATTI");
  expect(e.fuori).toContain("La tua uscita contro quella del desk");
  expect(f.fuori).toContain("La migliore, sui 5 minuti");
  expect(g.fuori).toContain("ANNO PER ANNO");
  expect(h.fuori).toContain("IL FILTRO");
  expect(i.fuori).toContain("Col traguardo il desk di adesso fa");
  expect(l.fuori).toContain("VERDETTO");
  expect(m.fuori).toContain("VERDETTO");
  expect(n.fuori).toContain("VERDETTO");
  expect(q.fuori).toContain("VERDETTO");
  expect(r.fuori).toContain("VERDETTO");
}, 60_000);
