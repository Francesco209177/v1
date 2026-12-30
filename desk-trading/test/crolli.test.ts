// I Crolli: il conto finto coi minuti del desk, e la prova con le aziende uscite dall'indice. Prezzi inventati, nessuna rete.
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { type Anno, cera, presenze, scaricaUsciti, studio } from "../ricerca/crollo-usciti.ts";
import { calendario } from "../ricerca/qqq-azioni.ts";
import { accendi, conta, COSTO, leggiAvvio, sedute, spegni, stato } from "../src/crolli.ts";
import type { Barra } from "../src/tipi.ts";
import { cartellaNuova } from "./aiuti.ts";

/** i minuti di una seduta: il prezzo cambia ai minuti detti e poi resta lì */
function giornata(giorno: string, passi: Record<number, number>, fino = 390): Barra[] {
  const [c] = calendario(giorno, "2099-01-01".slice(0, 0) || new Date(Date.parse(giorno) + 86_400_000).toISOString().slice(0, 10));
  let p = passi[0]!;
  return Array.from({ length: Math.min(fino, c!.minuti) }, (_, m) => {
    const o = p;
    p = passi[m] ?? p;
    return { t: c!.da + m * 60_000, o, h: Math.max(o, p), l: Math.min(o, p), c: p, v: 100 };
  });
}
const ferma = { 0: 50 };
const crollata = { 0: 100, 100: 97, 101: 93, 140: 95 };
const alle = (giorno: string, minuto: number) => calendario(giorno, new Date(Date.parse(giorno) + 86_400_000).toISOString().slice(0, 10))[0]!.da + minuto * 60_000;

test("compra due minuti dopo il crollo e vende dopo un'ora; un prezzo sbagliato che rientra non si compra", () => {
  const nomi = ["GIU.US", "FERMA.US", "SBAGLIO.US"];
  const [g] = sedute(nomi, [giornata("2026-12-21", crollata), giornata("2026-12-21", ferma), giornata("2026-12-21", { 0: 100, 200: 93, 202: 100 })], alle("2026-12-22", 0));
  const x = conta([g!]);
  expect(g!.visti).toBe(2);
  expect(g!.operazioni).toHaveLength(1);
  expect(g!.operazioni[0]).toMatchObject({ titolo: "GIU.US", aperta: false, dal: alle("2026-12-21", 104), al: alle("2026-12-21", 164), crollo: expect.closeTo(0.07, 6), lordo: expect.closeTo(95 / 93 - 1, 5) });
  expect(x).toMatchObject({ chiuse: 1, vinte: 1 });
  expect(x.vale).toBeCloseTo(10_000 + (10_000 / 3) * (95 / 93 - 1 - COSTO), 2);
});
test("a metà seduta l'operazione è ancora aperta e non entra nel conto", () => {
  const nomi = ["GIU.US", "FERMA.US"];
  const [g] = sedute(nomi, [giornata("2026-12-21", crollata, 130), giornata("2026-12-21", ferma, 130)], alle("2026-12-21", 130));
  expect(g!.operazioni[0]).toMatchObject({ aperta: true, al: alle("2026-12-21", 164) });
  expect(conta([g!])).toMatchObject({ vale: 10_000, chiuse: 0 });
  // se il desk si è fermato e l'ora è passata, si chiude all'ultimo prezzo
  expect(sedute(nomi, [giornata("2026-12-21", crollata, 130), giornata("2026-12-21", ferma, 130)], alle("2026-12-21", 300))[0]!.operazioni[0]!.aperta).toBe(false);
});
test("accendi, stato, spegni: i giorni già raccolti si vedono a parte, e niente prezzi", () => {
  const casa = cartellaNuova();
  const nomi = ["GIU.US", "FERMA.US"];
  const minuti = () => ({ nomi, titoli: [[...giornata("2026-12-21", crollata), ...giornata("2026-12-31", crollata)], [...giornata("2026-12-21", ferma), ...giornata("2026-12-31", ferma)]] });
  expect(stato(casa, alle("2026-12-30", -60), () => { throw new Error("non deve leggere"); }).join()).toContain("SPENTO");
  expect(accendi(casa, alle("2026-12-30", 30))[0]).toContain("giovedì 31/12");
  expect(leggiAvvio(casa)).toEqual({ dal: "2026-12-31", capitale: 10_000 });
  const dopo = stato(casa, alle("2026-12-31", 400), minuti).join("\n");
  expect(dopo).toContain("Giornate: 1, l'ultima giovedì 31/12");
  expect(dopo).toContain("Operazioni chiuse: 1, vinte 1");
  expect(dopo).toContain("GIU    crollata del 7,0%, comprata alle 17:14, venduta alle 18:14: +1,95%");
  expect(dopo).toContain("Prima di accendere, sui 1 giorni già raccolti (dal lunedì 21/12), non contati: 1 crolli, 1 operazioni");
  expect(dopo).not.toMatch(/\b9[357][.,]\d/);
  const prima = stato(casa, alle("2026-12-31", 400), () => ({ nomi, titoli: minuti().titoli.map((b) => b.slice(0, 390)) })).join("\n");
  expect(prima).toContain("ancora nessuna giornata");
  // la giornata finita resta anche quando il desk non ha più quei minuti
  const [chieste, vuoto] = [[] as number[], { nomi, titoli: [[], []] as Barra[][] }];
  stato(casa, alle("2027-01-04", 10), minuti);
  const febbraio = stato(casa, alle("2027-02-16", 10), (g) => (chieste.push(g), vuoto)).join("\n");
  expect(febbraio).toContain("Operazioni chiuse: 1, vinte 1");
  expect(febbraio).toContain("Prima di accendere, sui 1 giorni");
  expect(chieste[0]).toBeGreaterThanOrEqual(47);
  expect(spegni(casa, 9)[0]).toContain("conto-chiuso-9.json");
  expect(leggiAvvio(casa)).toBeNull();
});

const CSV = `ticker,start_date,end_date,entity_id,ticker_source,notes
AAA,2007-02-01,,src:AAA,wikipedia_add,
OLD,2010-01-04,2012-01-03,src:NEW,ticker_change_chain,
NEW,2012-01-03,2013-01-02,src:NEW,wikipedia_add,
USC,2018-01-02,2019-01-02,src:USC,wikipedia_add,
DOPO,2025-01-02,,src:DOPO,wikipedia_add,
`;
test("chi c'era e quando: le sigle cambiate si uniscono, chi è entrato dopo il 2023 non c'è", () => {
  const chi = presenze(CSV);
  expect([...chi.keys()]).toEqual(["AAA", "NEW", "USC"]);
  expect(cera(chi.get("NEW"), "2011-05-05")).toBe(true);
  expect(cera(chi.get("NEW"), "2013-01-02")).toBe(false);
  expect(cera(chi.get("AAA"), "2023-12-29")).toBe(true);
  expect(cera(undefined, "2020-01-01")).toBe(false);
});
test("scarica solo i pezzi coi giorni di crollo e dentro l'indice, mai il 2024, e riprende", async () => {
  const casa = cartellaNuova();
  const chieste: string[] = [];
  let quota = 100_000;
  const o = {
    chiave: "finta", casa, nomi: ["USC", "SPARITA"], chi: new Map([...presenze(CSV), ["SPARITA", [["2010-01-04", "2011-01-03"]] as [string, string][]]]), desk: [], aspetta: async () => {},
    scarica: async (u: string) => {
      if (u.includes("/user?")) return { stato: 200, corpo: JSON.stringify({ apiRequests: 0, dailyRateLimit: quota }) };
      chieste.push(u.replace(/&api_token.*/, ""));
      if (u.includes("SPARITA")) return { stato: 404, corpo: "" };
      const g = (date: string, low: number) => ({ date, open: 100, high: 100, low, close: 97 });
      if (u.includes("/eod/")) return { stato: 200, corpo: JSON.stringify([g("2017-06-01", 80), g("2018-03-01", 93), g("2018-03-02", 90), g("2018-10-10", 95)]) };
      return { stato: 200, corpo: `Timestamp,Gmtoffset,Datetime,Open,High,Low,Close,Volume\n${alle("2018-03-01", 5) / 1000},0,"x",1,1,1,1,10\n` };
    },
  };
  quota = 10;
  expect(await scaricaUsciti(o)).toContain("Rilancia");
  quota = 100_000;
  expect(await scaricaUsciti(o)).toBeNull();
  const minuti = chieste.filter((u) => u.includes("/intraday/"));
  expect(minuti).toHaveLength(1);
  expect(Number(/to=(\d+)/.exec(minuti[0]!)![1])).toBeLessThan(Date.UTC(2024, 0, 1, 5) / 1000);
  const n = chieste.length;
  expect(await scaricaUsciti(o)).toBeNull();
  expect(chieste).toHaveLength(n);
  expect(existsSync(join(casa, "minuti", "SPARITA", "fatto"))).toBe(true);
});
test("il verdetto vuole il conto di chi c'era davvero e le uscite sopra zero", () => {
  const anni = (dentro: number, uscite: number): Anno[] =>
    Array.from({ length: 17 }, (_, y) => {
      const giorni = Array.from({ length: 100 }, (_, i) => `${2007 + y}-${String(2 + Math.floor(i / 25)).padStart(2, "0")}-${String(1 + (i % 25)).padStart(2, "0")}`);
      const w = (g: number) => (g % 2 ? 0.003 : -0.003);
      return { giorni, casi: giorni.flatMap((_, g) => [{ g, gruppo: 1, rese: [dentro + w(g), dentro + w(g)] }, { g, gruppo: 2, rese: [uscite + w(g), null] }]), conto: giorni.map((_, g) => [1, dentro + w(g), 1, dentro + w(g)]) };
    });
  const u = { con: 90, tutte: 170 };
  expect(studio(anni(0.006, 0.004), u).regge).toBe(true);
  expect(studio(anni(0.006, 0.001), u).regge).toBe(false);
  expect(studio(anni(0.001, 0.004), u).testo).toContain("NON regge");
});
test("il programma parte coi minuti già scaricati, senza rete", async () => {
  const [casa, usciti] = [cartellaNuova(), cartellaNuova()];
  const metti = (dove: string, nome: string, passi: Record<number, number>) => {
    mkdirSync(join(dove, "minuti", nome), { recursive: true });
    const righe = calendario("2018-03-01", "2018-03-10").flatMap((g) => giornata(g.giorno, passi).map((b) => `${b.t / 1000},${b.o},${b.h},${b.l},${b.c},100`));
    writeFileSync(join(dove, "minuti", nome, "2018-01-01.csv.gz"), gzipSync(`${righe.join("\n")}\n`));
  };
  metti(casa, "AAA", { 0: 50, 200: 46.5, 230: 47 });
  metti(usciti, "USC", crollata);
  writeFileSync(join(usciti, "elenco.csv"), CSV);
  for (const n of ["USC", "NEW"]) { mkdirSync(join(usciti, "minuti", n), { recursive: true }); writeFileSync(join(usciti, "minuti", n, "fatto"), "1\n"); }
  expect(gunzipSync(readFileSync(join(usciti, "minuti", "USC", "2018-01-01.csv.gz"))).length).toBeGreaterThan(1000);
  const p = Bun.spawn([process.execPath, join(import.meta.dir, "..", "ricerca", "crollo-usciti.ts")], { env: { ...process.env, DESK_RICERCA_NASDAQ: casa, DESK_RICERCA_USCITI: usciti }, stdout: "pipe", stderr: "pipe" });
  const [fuori, errori] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  expect([await p.exited, errori]).toEqual([0, ""]);
  expect(fuori).toMatch(/USCITE, quando erano nell'indice +7 +100% +\+2,151%/);
  expect(fuori).toMatch(/CHI C'ERA DAVVERO +14 /);
  expect(fuori).toContain("VERDETTO");
}, 30_000);
