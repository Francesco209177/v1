// Quanto ritardano i prezzi: orologio e fonte finti, nessuna rete e nessuna attesa vera.
import { describe, expect, test } from "bun:test";
import { campione, CHIUSURE, ISTANTI, misura, orologio, testo } from "../ricerca/latenza.ts";
import { ErroreFonte } from "../src/prezzi.ts";
import type { Barra } from "../src/tipi.ts";

const MIN = 60_000;
const PRIMA = Date.parse("2026-12-23T08:30:00Z"); // le 09:30 a Milano
const FUSO = "Europe/Rome";

/** Una fonte finta: ogni minuto di un titolo compare «ritardo» secondi dopo la fine. null: quel minuto non c'è mai. */
function finta(ritardo: (titolo: string, chiusura: number) => number | null, cambia = false) {
  let ora = PRIMA - 20_000;
  const richieste: { titolo: string; quando: number }[] = [];
  return {
    richieste,
    adesso: () => ora,
    dormi: async (ms: number) => void (ora += ms),
    chiedi: async (titolo: string): Promise<Barra[]> => {
      richieste.push({ titolo, quando: ora });
      const fuori: Barra[] = [];
      for (let c = PRIMA - 100 * MIN; c <= ora; c += MIN) {
        const r = ritardo(titolo, c);
        if (r === null || c + r * 1000 > ora) continue;
        const p = cambia && ora > c + 40_000 ? 11 : 10;
        fuori.push({ t: c - MIN, o: p, h: p, l: p, c: p, v: 1 });
      }
      return fuori;
    },
  };
}

describe("la latenza dei prezzi", () => {
  test("misura quando arriva ogni minuto e dice quanti mancavano quando il desk ha chiesto", async () => {
    const tempi: Record<string, number> = { AAA: 1, BBB: 4, CCC: 10, DDD: 25 };
    const f = finta((t) => tempi[t]!);
    const m = await misura(Object.keys(tempi), PRIMA, f);
    expect(m.arrivi).toHaveLength(4 * CHIUSURE);
    for (const a of m.arrivi) {
      expect(a.visto!).toBeGreaterThanOrEqual(tempi[a.titolo]!);
      expect(a.senza).toBeLessThan(tempi[a.titolo]!);
    }
    expect(m.arrivi.filter((a) => a.titolo === "CCC").map((a) => [a.senza, a.visto])).toEqual(Array(CHIUSURE).fill([8, 12]));
    const t = testo(m, 4, { avanti: 0.1, margine: 0.4 }, PRIMA + MIN, FUSO);
    expect(t).toContain("Orologio del PC: giusto");
    expect(t).toMatch(/dopo {2}5 secondi {3}50% {3}← qui il desk chiede/);
    expect(t).toMatch(/dopo 12 secondi {3}75%/);
    expect(t).toMatch(/dopo 30 secondi {2}100%/);
    expect(t).toContain("(finito alle 09:31): 4 titoli arrivati, 2 dopo che il desk aveva già chiesto: a 12, 30 secondi.");
    expect(t).toContain("il più lento 30.");
  });

  test("un titolo già arrivato non si richiede più nello stesso minuto", async () => {
    const f = finta(() => 1);
    await misura(["AAA", "BBB"], PRIMA, f);
    // una richiesta a testa per ogni minuto, più quella finale
    expect(f.richieste).toHaveLength(2 * (CHIUSURE + 1));
    const g = finta(() => null);
    await misura(["AAA"], PRIMA, g);
    expect(g.richieste).toHaveLength(CHIUSURE * ISTANTI.length + 1);
  });

  test("un minuto in ritardo di più di un minuto si vede lo stesso; quello senza scambi resta «mai arrivato»", async () => {
    const f = finta((t, c) => (c !== PRIMA + MIN ? 1 : t === "AAA" ? 100 : null));
    const m = await misura(["AAA", "BBB"], PRIMA, f);
    const quello = m.arrivi.filter((a) => a.chiusura === PRIMA + MIN);
    expect(quello[0]!.visto).toBe(122); // la prima richiesta dopo: due secondi oltre la fine del terzo minuto
    expect(quello[1]!.visto).toBeNull();
    expect(testo(m, 2, null, PRIMA + MIN, FUSO)).toContain("Minuti mai arrivati finché ho guardato: 1");
  });

  test("conta i minuti vecchi riempiti dopo e i prezzi corretti", async () => {
    // il minuto di dieci minuti prima compare solo dodici minuti dopo la sua fine
    const m = await misura(["AAA"], PRIMA, finta((_, c) => (c === PRIMA - 10 * MIN ? 12 * 60 : 1)));
    expect(m.tardivi).toBe(1);
    expect(m.corretti).toBe(0);
    expect((await misura(["AAA"], PRIMA, finta(() => 1, true))).corretti).toBe(CHIUSURE);
  });

  test("se la fonte dice di rallentare si ferma; un errore di rete invece si conta e si va avanti", async () => {
    const f = finta(() => 1);
    let n = 0;
    const limite = { ...f, chiedi: async () => (n++, Promise.reject(new ErroreFonte("troppe richieste", "limite"))) };
    await expect(misura(["AAA"], PRIMA, limite)).rejects.toThrow("troppe richieste");
    expect(n).toBe(1);
    const g = finta(() => 1);
    let k = 0;
    const m = await misura(["AAA"], PRIMA, { ...g, chiedi: (t) => (k++ === 0 ? Promise.reject(new ErroreFonte("rete", "rete")) : g.chiedi(t)) });
    expect(m.errori).toBe(1);
    expect(m.arrivi.every((a) => a.visto !== null)).toBe(true);
    expect(testo({ ...m, arrivi: m.arrivi.map((a) => ({ ...a, visto: null })) }, 1, null, null, FUSO)).toContain("non si può misurare");
  });

  test("dice se l'orologio del PC è avanti o indietro", async () => {
    let ora = 1_000_000_123;
    const con = (sfasa: number) => orologio({ adesso: () => ora, dormi: async (ms) => void (ora += ms), oraServer: async () => ((ora += 40), Math.floor((ora - 20 - sfasa) / 1000) * 1000) });
    for (const sfasa of [7000, -7000, 0]) {
      const o = (await con(sfasa))!;
      expect(Math.abs(o.avanti - sfasa / 1000)).toBeLessThanOrEqual(o.margine + 0.05);
    }
    const m = await misura(["AAA"], PRIMA, finta(() => 1));
    expect(testo(m, 1, { avanti: 7, margine: 0.3 }, null, FUSO)).toContain("AVANTI di 7,0 secondi");
    expect(testo(m, 1, { avanti: -7, margine: 0.3 }, null, FUSO)).toContain("INDIETRO di 7,0 secondi");
    expect(await orologio({ adesso: () => ora, dormi: async () => {}, oraServer: () => Promise.reject(new Error("rete")) })).toBeNull();
  });

  test("di tanti titoli ne prende quaranta, sparsi", () => {
    const cento = Array.from({ length: 100 }, (_, i) => `T${i}`);
    expect(new Set(campione(cento)).size).toBe(40);
    expect(campione(cento).at(-1)).toBe("T97");
    expect(campione(["A", "B"])).toEqual(["A", "B"]);
  });
});
