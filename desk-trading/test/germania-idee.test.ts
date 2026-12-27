// Lo studio della strategia per la Germania: niente futuro nei segnali, dividendi e frazionamenti, e la verifica chiusa finché non serve.
import { expect, test } from "bun:test";
import { banda, classifica, COSTI, esamina, FUORI, type Giornata, giornate, IDEE, intere, netti, noto, regge, rende, scegli, type Seduta, type Storia, testo, type Vista } from "../ricerca/germania.ts";

const seduta = (prezzo: (k: number) => number): Seduta => {
  const v = (f: (k: number) => number) => Float32Array.from({ length: 102 }, (_, k) => f(k));
  return { o: v(prezzo), c: v((k) => prezzo(k + 1)), h: v((k) => Math.max(prezzo(k), prezzo(k + 1))), l: v((k) => Math.min(prezzo(k), prezzo(k + 1))), v: v(() => 100) };
};
const G = (n: number) => new Date(Date.UTC(2020, 9, 12) + n * 86_400_000).toISOString().slice(0, 10);
const vista = (x: Partial<Vista>): Vista => ({ titolo: "AAA", s: seduta(() => 100), ieri: 100, prima: 100, allora: 100, passate: [], ...x });

test("legge le barre della fonte alla loro ora di Francoforte, estate e inverno", () => {
  const s = intere('Timestamp,Gmtoffset,Datetime,Open,High,Low,Close,Volume\n1602486000,0,"x",54,56,53,55,10\n1602516600,0,"x",54,56,53,57,10\n1609747200,0,"x",60,62,59,61,5\n1609743600,0,"x",1,1,1,1,1\n1602486300,0,"x",,,,,0\n');
  expect([...s.keys()]).toEqual(["2020-10-12", "2021-01-04"]);
  expect([s.get("2020-10-12")!.o[0], s.get("2020-10-12")!.c[FUORI + 3], s.get("2020-10-12")!.c[1], s.get("2021-01-04")!.o[0]]).toEqual([54, undefined, Number.NaN, 60] as never);
});

test("nessuna idea guarda il futuro: cambiare i prezzi dopo l'ingresso non cambia i segnali", () => {
  const vv = Array.from({ length: 24 }, (_, i) => vista({ titolo: `T${String(i).padStart(2, "0")}`, ieri: 97 + i / 4, prima: 98 + (i % 7) / 3, s: seduta((k) => 100 + ((i % 5) - 2) * Math.min(k, 90) * 0.05), passate: Array.from({ length: 28 }, (_, j) => ({ s: seduta((k) => 100 + (j % 2 ? 1 : -1) * k * 0.002), f: 1 })) }));
  let quanti = 0;
  for (const [nome, idea] of Object.entries(IDEE)) {
    const segnali = idea(vv);
    expect([nome, segnali.length > 0]).toEqual([nome, true]);
    for (const x of segnali) {
      const guasti = vv.map((v) => (v.titolo !== x.titolo ? v : { ...v, s: Object.fromEntries(Object.entries(v.s).map(([c, a]) => [c, (a as Float32Array).map((p, k) => (k >= x.da ? p * (c === "o" && k === x.da ? 1 : 1.7) : p))])) as unknown as Seduta }));
      expect(idea(guasti).find((y) => y.titolo === x.titolo)).toEqual(x);
      quanti++;
    }
  }
  expect(quanti).toBeGreaterThan(30);
});

test("banda, classifica, prezzo noto e rendimento", () => {
  const passate = Array.from({ length: 28 }, () => ({ s: seduta((k) => 100 + k * 0.01), f: 1 }));
  expect(banda(vista({ s: seduta((k) => 100 + k * 0.05), passate }))).toMatchObject([{ verso: 1, da: 6 }]);
  expect(banda(vista({ s: seduta((k) => 100 - k * 0.05), passate }))).toMatchObject([{ verso: -1, da: 6 }]);
  expect(banda(vista({ s: seduta((k) => 100 - k * 0.05), passate, allora: 95 }))).toEqual([]);
  expect(banda(vista({ s: seduta((k) => 100 + k * 0.05), passate: passate.slice(1) }))).toEqual([]);
  const vv = Array.from({ length: 20 }, (_, i) => vista({ titolo: `T${i + 10}`, ieri: 100 + i }));
  expect(classifica(vv, 1, (v) => v.ieri).map((x) => [x.titolo, x.verso])).toEqual([["T29", 1], ["T28", 1], ["T27", 1], ["T12", -1], ["T11", -1], ["T10", -1]]);
  expect(classifica(vv.slice(1), 1, (v) => v.ieri)).toEqual([]);
  const s = seduta((k) => 100 + k);
  expect(noto(s, 6)).toBe(106);
  s.c.fill(Number.NaN, 2, 6);
  expect(noto(s, 6)).toBeNull();
  expect(noto(s, 4)).toBe(102);
  const x = { titolo: "A", verso: -1 as const, da: 1, quanto: 1 };
  expect(rende(seduta((k) => 100 + k), x)).toBeCloseTo(-(199 / 101 - 1), 6);
  const senza = seduta((k) => 100 + k);
  senza.o[FUORI] = Number.NaN;
  expect(rende(senza, x)).toBeCloseTo(-(199 / 101 - 1), 6);
  senza.o[1] = Number.NaN;
  expect(rende(senza, x)).toBeNull();
});

test("uno stacco di dividendo o un frazionamento non sembrano un crollo", () => {
  const titoli = new Map<string, Storia>(["A", "B", "C"].map((t) => [t, new Map(Array.from({ length: 6 }, (_, i) => [G(i), seduta(() => (t === "A" && i >= 3 ? 95 : t === "B" && i >= 3 ? 25 : 100))]))]));
  const stacchi = { A: { dividendi: [{ data: G(3), euro: 5 }], split: [] }, B: { dividendi: [], split: [{ data: G(3), rapporto: 4 }] } };
  const conta = (s: Parameters<typeof giornate>[1]) => giornate(titoli, s, { SALTO: IDEE.SALTO! }).SALTO!.map((g) => g.lordi.length);
  expect(conta(stacchi)).toEqual([0, 0, 0, 0, 0, 0]);
  expect(conta({})).toEqual([0, 0, 0, 2, 0, 0]);
});

/** Sei operazioni al giorno dal 2020 al 2026: rendono «quanto» più un rumore. */
const finta = (quanto: (g: string) => number, seme: number): Giornata[] => {
  let s = seme;
  const caso = () => (s = (s * 48271) % 2147483647) / 2147483647 - 0.5;
  return Array.from({ length: 1500 }, (_, i) => G(Math.floor(i * 1.5))).map((giorno) => ({ giorno, lordi: Array.from({ length: 6 }, () => quanto(giorno) + caso() * 0.03) }));
};
test("la scelta si fa sul 2020–2022 e la verifica si apre solo per lei", () => {
  const niente = { UNO: finta(() => 0, 5), DUE: finta(() => 0.0003, 9) };
  expect(scegli(esamina(niente))).toBeNull();
  expect(testo(niente)).not.toContain("LA VERIFICA");
  expect(testo(niente)).toContain("VERDETTO: nessuna strategia");
  // un vantaggio vero, ma al contrario: lo trova, sceglie il verso e lo conferma
  const vera = { ...niente, TRE: finta(() => -0.003, 13) };
  expect(scegli(esamina(vera))).toMatchObject({ nome: "TRE", verso: -1 });
  expect(regge(vera.TRE, -1)).toBe(true);
  expect(testo(vera)).toContain("VERDETTO: regge. TRE contro");
  // c'era solo negli anni della scelta
  const finita = { ...niente, TRE: finta((g) => (g < "2023" ? 0.003 : 0), 13) };
  expect(testo(finita)).toContain("VERDETTO: non regge. TRE segue");
  // cambiare gli anni della verifica non cambia la scelta
  expect(scegli(esamina(finita))!.nome).toBe("TRE");
  expect(netti([{ giorno: G(0), lordi: [0.01, -0.02] }], -1, COSTI[0]!)[0]).toBeCloseTo((0.01 - 0.002) / 6, 9);
});
