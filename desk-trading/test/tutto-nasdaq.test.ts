// Lo storico intero del Nasdaq in due file, con una fonte finta. Nessuna rete.
import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { CONTROLLO, finestre, frazionamenti, impacchetta, INIZIO, LEGGIMI, righe, scaricaTutto, unAnno } from "../ricerca/tutto-nasdaq.ts";
import type { Scarica } from "../src/eodhd.ts";
import { alle, cartellaNuova } from "./aiuti.ts";

const TESTA = "Timestamp,Gmtoffset,Datetime,Open,High,Low,Close,Volume";
const riga = (giorno: string, ora: string, p: string | number, v: string | number = 7) => `${alle(giorno, ora) / 1000},0,"x",${p},${p},${p},${p},${v}`;
const ADESSO = new Date("2026-12-27T12:00:00Z");
const quale = (u: string) => ({ titolo: /intraday\/([^.]+)/.exec(u)?.[1], dal: new Date(Number(/from=(\d+)/.exec(u)?.[1]) * 1000).toISOString().slice(0, 10) });

/** Una fonte finta: ogni titolo ha minuti da un certo giorno in poi. */
function fonte(nati: Record<string, string>, guasti: (u: string) => number | null = () => null) {
  const chieste: string[] = [];
  const scarica: Scarica = async (u) => {
    if (u.includes("/api/user")) return { stato: 200, corpo: JSON.stringify({ apiRequests: 100, dailyRateLimit: 100_000 }) };
    chieste.push(u);
    const g = guasti(u);
    if (g) return { stato: g, corpo: "" };
    const { titolo, dal } = quale(u);
    if (!nati[titolo!]) return { stato: 404, corpo: "" };
    return { stato: 200, corpo: dal >= nati[titolo!]! ? `${TESTA}\n${riga(dal, "09:30", 10)}\n${riga(dal, "15:59", 11)}\n` : `${TESTA}\n` };
  };
  return { scarica, chieste };
}
const base = { chiave: "finta-finta", desk: [], adesso: () => ADESSO, aspetta: async () => {} };

describe("i pezzi", () => {
  test("al massimo 118 giorni, attaccati, e nessuno a cavallo del 2024", () => {
    const f = finestre("2026-12-27");
    for (let i = 1; i < f.length; i++) expect(f[i]!.al).toBe(f[i - 1]!.dal);
    expect(f[0]!.al > "2026-12-27").toBe(true);
    expect(f.at(-1)!.dal <= INIZIO).toBe(true);
    expect(f.some((x) => x.dal === CONTROLLO)).toBe(true);
  });

  test("tiene solo la seduta regolare, d'estate e d'inverno, e salta i minuti vuoti", () => {
    const t = righe(`${TESTA}\n${[riga("2026-01-05", "09:29", 1), riga("2026-01-05", "09:30", "190.350006"), riga("2026-07-06", "15:59", 3, ""), riga("2026-07-06", "16:00", 4), riga("2026-07-06", "10:00", "")].join("\n")}`)!;
    expect(t).toBe(`${alle("2026-01-05", "09:30") / 1000},190.35,190.35,190.35,190.35,7\n${alle("2026-07-06", "15:59") / 1000},3,3,3,3,0\n`);
    expect(righe(`${TESTA}\n`)).toBe("");
    expect(righe('{"errore":"x"}')).toBeNull();
  });
});

describe("lo scarico", () => {
  test("va indietro fino a quando il titolo c'era, e la seconda volta chiede solo il pezzo in corso", async () => {
    const cartella = cartellaNuova();
    const f = fonte({ AAA: "2022-01-01", BBB: "2004-01-01" });
    const e = await scaricaTutto({ ...base, titoli: ["AAA", "BBB", "ZZZ"], cartella, scarica: f.scarica });
    expect(e).toMatchObject({ mancano: 0, sconosciuti: ["ZZZ"], fermo: null });
    const di = (t: string) => f.chieste.filter((u) => u.includes(`/${t}.US`)).length;
    expect(di("BBB")).toBe(finestre("2026-12-27").length);
    // 4 pezzi vuoti di fila e si ferma
    const conMinuti = readdirSync(join(cartella, "AAA")).filter((x) => statSync(join(cartella, "AAA", x)).size);
    expect(di("AAA")).toBe(conMinuti.length + 4);
    // i file veri hanno l'ora di adesso: il pezzo in corso non è completo, gli altri sì
    for (const t of ["AAA", "BBB"]) for (const x of readdirSync(join(cartella, t))) utimesSync(join(cartella, t, x), ADESSO, ADESSO);
    f.chieste.length = 0;
    await scaricaTutto({ ...base, titoli: ["AAA", "BBB"], cartella, scarica: f.scarica });
    expect(f.chieste.map((u) => quale(u).titolo).sort()).toEqual(["AAA", "BBB"]);
  });

  test("un guasto si riprova; se resta, il pezzo manca e si dice; un errore non diventa mai un buco", async () => {
    const cartella = cartellaNuova();
    let volte = 0;
    const f = fonte({ AAA: "2004-01-01" }, (u) => (quale(u).dal.startsWith("2015") ? 500 : quale(u).dal.startsWith("2010") && volte++ < 2 ? 429 : null));
    const e = await scaricaTutto({ ...base, titoli: ["AAA"], cartella, scarica: f.scarica });
    const rotti = finestre("2026-12-27").filter((x) => x.dal.startsWith("2015")).length;
    expect(e.mancano).toBe(rotti);
    expect(readdirSync(join(cartella, "AAA")).some((x) => x.startsWith("2015"))).toBe(false);
    expect(readdirSync(join(cartella, "AAA")).some((x) => x.startsWith("2010"))).toBe(true);
  });

  test("lascia ai desk le loro richieste, e si ferma se la fonte dice basta", async () => {
    const nasdaq = { titoli: 101, fuso: "America/New_York", apertura: 570, chiusura: 960 };
    const poche: Scarica = async () => ({ stato: 200, corpo: JSON.stringify({ apiRequests: 60_000, dailyRateLimit: 100_000 }) });
    // di lunedì mattina il desk del Nasdaq ne deve ancora usare circa 50.000
    const e = await scaricaTutto({ ...base, adesso: () => new Date("2026-12-28T08:00:00Z"), titoli: ["AAA"], cartella: cartellaNuova(), desk: [nasdaq], scarica: poche });
    expect(e.fermo).toContain("domani");
    expect(e.scaricati).toBe(0);
    const f = fonte({ AAA: "2004-01-01" }, () => 402);
    expect((await scaricaTutto({ ...base, titoli: ["AAA"], cartella: cartellaNuova(), scarica: f.scarica })).fermo).toContain("domani");
    expect(f.chieste).toHaveLength(1);
  });
});

describe("i due file", () => {
  test("ogni titolo è un file solo, in ordine; dal 2024 sta nell'altro", async () => {
    const [cartella, dove, fuori] = [cartellaNuova(), cartellaNuova(), cartellaNuova()];
    const f = fonte({ AAA: "2003-01-01", NUOVO: "2025-01-01" });
    await scaricaTutto({ ...base, titoli: ["AAA", "NUOVO"], cartella, scarica: f.scarica });
    const fatti = impacchetta(cartella, ["AAA", "NUOVO"], "titolo,data,rapporto\n", dove, "2026");
    expect(readdirSync(dove).sort()).toEqual(["nasdaq-minuti-2004-2023.zip", "nasdaq-minuti-controllo-2024-2026.zip"]);
    const leggi = (n: number) => {
      const d = join(fuori, String(n));
      mkdirSync(d);
      expect(Bun.spawnSync(["unzip", "-q", fatti[n]!, "-d", d]).exitCode).toBe(0);
      return d;
    };
    const [prima, dopo] = [leggi(0), leggi(1)];
    expect(readdirSync(prima).sort()).toEqual(["AAA.csv.gz", "LEGGIMI.txt", "splits.csv"]);
    expect(readdirSync(dopo).sort()).toEqual(["AAA.csv.gz", "LEGGIMI.txt", "NUOVO.csv.gz", "splits.csv"]);
    const tempi = (d: string) => {
      const [testa, ...r] = gunzipSync(readFileSync(join(d, "AAA.csv.gz"))).toString().trim().split("\n");
      expect(testa).toBe("t,o,h,l,c,v");
      return r.map((x) => Number(x.split(",")[0]));
    };
    const [a, b] = [tempi(prima), tempi(dopo)];
    expect(a).toEqual([...a].sort((x, y) => x - y));
    expect(a.at(-1)! * 1000).toBeLessThan(alle(CONTROLLO, "00:00"));
    expect(b[0]! * 1000).toBeGreaterThanOrEqual(alle(CONTROLLO, "00:00"));
    expect(a.length + b.length).toBe(2 * finestre("2026-12-27").length);
    expect(readFileSync(join(prima, "LEGGIMI.txt"), "utf8")).toBe(LEGGIMI);
    // rifarli li sostituisce, e i pezzi restano
    impacchetta(cartella, ["AAA", "NUOVO"], "titolo,data,rapporto\n", dove, "2026");
    expect(readdirSync(dove)).toHaveLength(2);
    expect(readdirSync(cartella).sort()).toEqual(["AAA", "NUOVO"]);
  });

  test("se lo zip non riesce lo dice, e non lascia un file a metà col nome giusto", () => {
    const [cartella, dove] = [cartellaNuova(), cartellaNuova()];
    mkdirSync(join(cartella, "AAA"));
    writeFileSync(join(cartella, "AAA", "2020-01-01.csv.gz"), "x");
    expect(() => impacchetta(cartella, ["AAA"], "", dove, "2026", () => false)).toThrow("zip");
    expect(readdirSync(dove)).toEqual([]);
  });

  test("un anno solo: dal 1° gennaio al 31 dicembre di New York, coi conti per titolo, senza toccare i pezzi", async () => {
    const [cartella, dove] = [cartellaNuova(), cartellaNuova()];
    const giorni = ["2024-12-31", "2025-01-02", "2025-07-01", "2025-12-31", "2026-01-02"];
    const scarica: Scarica = async (u) => {
      if (u.includes("/api/user")) return { stato: 200, corpo: JSON.stringify({ apiRequests: 100, dailyRateLimit: 100_000 }) };
      const [da, a] = [/from=(\d+)/, /to=(\d+)/].map((x) => Number(x.exec(u)![1]) * 1000) as [number, number];
      const suoi = quale(u).titolo === "VECCHIO" ? giorni.slice(0, 1) : giorni;
      return { stato: 200, corpo: [TESTA, ...suoi.flatMap((g) => [riga(g, "09:30", 10), riga(g, "15:59", 11)]).filter((r) => Number(r.split(",")[0]) * 1000 >= da && Number(r.split(",")[0]) * 1000 <= a), ""].join("\n") };
    };
    await scaricaTutto({ ...base, titoli: ["AAA", "VECCHIO"], cartella, scarica });
    const prima = readdirSync(join(cartella, "AAA"));
    expect(unAnno(cartella, "titolo,data,rapporto\n", dove, 2025)).toEqual({ file: join(dove, "nasdaq-minuti-2025.zip"), titoli: 1, sedute: 3, minuti: 6 });
    const fuori = cartellaNuova();
    expect(Bun.spawnSync(["unzip", "-q", join(dove, "nasdaq-minuti-2025.zip"), "-d", fuori]).exitCode).toBe(0);
    expect(readdirSync(fuori).sort()).toEqual(["AAA.csv.gz", "LEGGIMI.txt", "conti.csv", "splits.csv"]);
    const [testa, ...r] = gunzipSync(readFileSync(join(fuori, "AAA.csv.gz"))).toString().trim().split("\n");
    expect(testa).toBe("t,o,h,l,c,v");
    expect(r.map((x) => Number(x.split(",")[0]) * 1000)).toEqual(giorni.slice(1, 4).flatMap((g) => [alle(g, "09:30"), alle(g, "15:59")]));
    expect(readFileSync(join(fuori, "conti.csv"), "utf8")).toBe("titolo,sedute,minuti\nAAA,3,6\n");
    expect(readdirSync(join(cartella, "AAA"))).toEqual(prima);
    expect(readdirSync(cartella).sort()).toEqual(["AAA", "VECCHIO"]);
    expect(unAnno(cartella, "", dove, 2010).titoli).toBe(0);
    expect(readdirSync(dove)).toEqual(["nasdaq-minuti-2025.zip"]);
  });

  test("i frazionamenti diventano un numero", async () => {
    const scarica: Scarica = async (u) => (u.includes("AAA") ? { stato: 200, corpo: '[{"date":"2014-06-09","split":"7.000000/1.000000"},{"date":"2020-01-02","split":"1.000000/10.000000"}]' } : { stato: 500, corpo: "" });
    expect(await frazionamenti({ chiave: "x", titoli: ["AAA", "BBB"], scarica })).toEqual({ csv: "titolo,data,rapporto\nAAA,2014-06-09,7\nAAA,2020-01-02,0.1\n", mancano: ["BBB"] });
  });
});
