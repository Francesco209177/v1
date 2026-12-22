// Il muro dei costi sul Nasdaq, su sedute finte: nomi e prezzi inventati, nessuna rete.
import { describe, expect, test } from "bun:test";
import { fabbisogno } from "../ricerca/londra/muro.ts";
import { annuo, COSTO_GIRO, misura, prezzoPrima, testo } from "../ricerca/muro-nasdaq.ts";
import type { Seduta } from "../ricerca/uno-per-cento.ts";

const giorno = (i: number) => new Date(Date.UTC(2026, 0, 5 + i)).toISOString().slice(0, 10);
/** Una seduta con una barra al minuto: prezzo fermo fino alle 12:30, poi un altro. */
function seduta(i: number, prima: number, dopo: number): Seduta {
  const minuto = Array.from({ length: 390 }, (_, k) => 570 + k);
  const c = minuto.map((m) => (m < 750 ? prima : dopo));
  return { giorno: giorno(i), minuto, o: c, h: c, l: c, c, v: c.map(() => 1), ieri: null };
}

describe("il muro dei costi sul Nasdaq", () => {
  // A chiude sempre a 101 dopo +1%; B alterna 98 e 100 dopo −2% e ±0: è il più mosso
  const A = Array.from({ length: 40 }, (_, i) => seduta(i, 100, 101));
  const B = Array.from({ length: 40 }, (_, i) => (i % 2 ? seduta(i, 100, 100) : seduta(i, 100, 98)));
  const righe = misura([A, B]);
  const riga = (t: string, g: "tutti" | "più mossi") => righe.find((r) => r.tenuta === t && r.gruppo === g)!;

  test("il prezzo è l'ultimo prima dell'ora, al massimo 10 minuti prima", () => {
    const s = { ...seduta(0, 1, 2), minuto: [570, 571, 580], c: [10, 11, 12] };
    expect(prezzoPrima(s, 571)).toBe(10);
    expect(prezzoPrima(s, 580)).toBe(11);
    expect(prezzoPrima(s, 591)).toBeNaN();
    expect(prezzoPrima(s, 570)).toBeNaN();
  });

  test("movimento medio, precisione necessaria, entrata dopo il movimento", () => {
    const r = riga("10:00→15:45", "tutti");
    expect(r.casi).toBe(80);
    expect(r.movimento).toBeCloseTo((0.01 + 0.02 / 2) / 2, 10);
    expect(r.precisione!).toBeCloseTo(0.5 + fabbisogno(252, COSTO_GIRO) / (2 * r.movimento), 10);
    expect(riga("14:00→15:45", "tutti").movimento).toBe(0);
    expect(riga("14:00→15:45", "tutti").precisione).toBeNull();
  });

  test("i più mossi si scelgono con le sedute prima; niente uscite oltre l'ultima seduta", () => {
    const m = riga("10:00→15:45", "più mossi");
    expect(m.casi).toBe(24); // servono 15 rendimenti prima: dalla diciassettesima seduta
    expect(m.movimento).toBeCloseTo(0.01, 10);
    expect(riga("20 sedute", "tutti").casi).toBe(40);
    expect(riga("20 sedute", "tutti").giriAnno).toBeCloseTo(12.6, 10);
  });

  test("indovinando quanto serve si fa proprio il 25%; il testo non ha prezzi", () => {
    const r = riga("10:00→15:45", "tutti");
    expect(annuo(r.movimento, r.precisione!, r.giriAnno)).toBeCloseTo(0.25, 8);
    const t = testo(righe, A.map((s) => s.giorno), 2);
    expect(t).toContain("40 sedute complete");
    expect(t).toContain("Non è una strategia");
  });
});
