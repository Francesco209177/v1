// Slancio che aspetta e gli estremi contro il 25% l'anno. Prezzi finti fatti a caso; nessuna rete.
import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { annuo, ATTESE, estremi, forza, giornateBuone, pezzo, type Prova, scegli, SERVE, slancioCon, testoEstremi, testoSlancio } from "../ricerca/estremi.ts";
import { conta, type Gruppo, inOrdine, type Quadro, studiaTitolo, vuoti } from "../ricerca/studio.ts";
import { valoreDi } from "../src/controllore.ts";
import { leggiRegole, type Regole } from "../src/regole.ts";
import { SLANCIO_SCELTA } from "../src/slancio.ts";
import { metti } from "../src/strategia.ts";
import type { Barra } from "../src/tipi.ts";
import { cartellaNuova, REGOLE_PROVA } from "./aiuti.ts";

const titoli = Array.from({ length: 12 }, (_, i) => `T${String.fromCharCode(65 + i)}`);
const giorni = ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-09"];
const MIN = 60_000;
const barre = new Map<string, Barra[]>();
let regole: Regole;

beforeAll(() => {
  let seme = 11;
  const caso = () => (seme = (seme * 16807) % 2147483647) / 2147483647;
  for (const t of titoli) {
    let p = 5 + caso() * 40;
    const sue: Barra[] = [];
    for (const g of giorni)
      for (let m = 0; m < 505; m++) {
        const o = p;
        p *= 1 + (caso() - 0.5) * 0.003;
        if (caso() < 0.04) continue; // ogni tanto un minuto senza scambi
        sue.push({ t: Date.parse(`${g}T08:00:00Z`) + m * MIN, o, h: Math.max(o, p) * 1.0002, l: Math.min(o, p) * 0.9998, c: p, v: 100 });
      }
    barre.set(t, sue);
  }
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
  regole = leggiRegole(readFileSync(file, "utf8"));
});
const barreDi = (t: string) => barre.get(t)!;

describe("Slancio che aspetta", () => {
  test("alle 09:31 fa gli stessi conti dello studio e del report, giorno per giorno", () => {
    const base = regole.limiti.capitale;
    const q: Quadro = { regole, giorni, indiceGiorno: new Map(giorni.map((g, i) => [g, i])), costo: valoreDi(regole.limiti.costoOperazione, base), peso: valoreDi(regole.limiti.pesoPosizione, base), mossaPrima: [], mossaSeconda: [] };
    const gruppi: Gruppo[] = regole.regole.map((r) => ({ nome: r.nome, verso: r.verso, ingresso: r.ingresso, uscite: [{ stop: r.stop, obiettivo: r.obiettivo, minuti: 60, se: null }], segnali: vuoti(1, true, true) }));
    titoli.forEach((t, n) => studiaTitolo(q, n, barreDi(t), gruppi));
    const c = conta(gruppi, inOrdine(gruppi), [0, 1], 0, q);
    const mio = giorni.map((g) => slancioCon(0, regole, g, barreDi));
    expect(c.operazioni).toBeGreaterThan(10);
    expect(mio.map((g) => g.operazioni)).toEqual(c.operazioniPerGiorno);
    mio.forEach((g, i) => expect(g.lordo).toBeCloseTo(c.perGiorno[i]!, 6));
    mio.forEach((g, i) => expect(g.importo).toBeCloseTo(c.importoPerGiorno[i]!, 2));
  });

  test("aspettando si entra al prezzo di allora, non a quello delle 09:30", () => {
    // un solo titolo: sale dell'1% nella prima mezz'ora, poi di colpo un altro 0,5% e resta fermo
    const uno: Barra[] = Array.from({ length: 300 }, (_, m) => {
      const c = m < 29 ? 10 + (0.1 * m) / 29 : m <= 30 ? 10.1 : 10.15;
      return { t: Date.parse(`${giorni[0]}T08:00:00Z`) + m * MIN, o: c, h: c, l: c, c, v: 1 };
    });
    const solo = (t: string) => (t === titoli[0] ? uno : []);
    expect(slancioCon(0, regole, giorni[0]!, solo).lordo).toBeGreaterThan(0);
    const dopo = slancioCon(3, regole, giorni[0]!, solo);
    expect(dopo).toMatchObject({ operazioni: 1, vinte: 0, lordo: 0 });
    // i costi si contano su quanto si compra davvero: pezzi interi, al prezzo d'ingresso
    expect(dopo.importo).toBeGreaterThan(0);
    expect(dopo.importo / 10.15).toBeCloseTo(Math.round(dopo.importo / 10.15), 9);
  });
});

test("una giornata vale coi prezzi di almeno quattro titoli su cinque, a seduta finita", () => {
  const manca = (n: number) => (t: string) => (titoli.indexOf(t) < n ? giorni.slice(1) : giorni);
  const dopo = Date.parse("2026-03-10T00:00:00Z");
  expect(giornateBuone(regole, manca(2), dopo)).toEqual(giorni);
  expect(giornateBuone(regole, manca(3), dopo)).toEqual(giorni.slice(1));
  expect(giornateBuone(regole, manca(0), Date.parse("2026-03-09T12:00:00Z"))).toEqual(giorni.slice(0, -1));
});

describe("gli estremi e il 25%", () => {
  test("lo 0,101% al giorno per 220 sedute fa il 25%", () => {
    expect(SERVE).toBeCloseTo(0.0010148, 7);
    expect(annuo(SERVE)).toBeCloseTo(0.25, 10);
  });

  test("84 prove; coi prezzi a caso i costi le portano sotto zero e nessuna regge", () => {
    const prove = estremi(regole, giorni, [pezzo(regole, giorni, barreDi, titoli.map((_, n) => n))]);
    // divisi tra più processi, stessi conti
    const divisi = [0, 1, 2].map((k) => pezzo(regole, giorni, barreDi, titoli.map((_, n) => n).filter((n) => n % 3 === k)));
    expect(estremi(regole, giorni, divisi)).toEqual(prove);
    expect(prove).toHaveLength(84);
    expect(prove.filter((p) => p.giorni.reduce((s, x) => s + x, 0) < 0).length).toBeGreaterThan(60);
    const t = `${testoSlancio(regole, ATTESE.map((attesa) => ({ attesa, giorni: giorni.map((g) => slancioCon(attesa, regole, g, barreDi)) })))}\n${testoEstremi(prove, giorni.length, 7)}`;
    expect(t).toContain("09:34");
    expect(t).toContain("VERDETTO: non si può dare");
    expect(t).not.toContain("in un anno");
    expect(t).not.toMatch(/\bT[A-L]\b/); // nessun titolo
  });

  test("si sceglie sulla prima parte e il verdetto guarda solo la seconda", () => {
    const onda = (alto: number) => Array.from({ length: 100 }, (_, i) => (i % 2 ? alto : -0.0005));
    const p = (uscita: string, prima: number, dopo: number): Prova => ({ modo: "long", uscita, operazioni: 10, vinte: 5, giorni: [...onda(prima).slice(0, 70), ...onda(dopo).slice(70)] });
    const s = scegli([p("A", 0.01, -0.01), p("B", 0.002, 0.01)], "long")!;
    expect(s.prova.uscita).toBe("A");
    expect(s.regge).toBe(false);
    expect(scegli([p("B", 0.002, 0.01)], "long")!.regge).toBe(true);
    expect(scegli([], "short")).toBeNull();
    expect(forza([1, 1])).toBe(0);
  });
});
