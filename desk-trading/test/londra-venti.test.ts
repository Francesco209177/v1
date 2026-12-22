// Londra · regole da 20 sedute, su mercati finti: nomi e prezzi inventati, nessuna rete, nessun dato vero.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { corta, sedute } from "../ricerca/londra/calendario.ts";
import { type Grezze, salvaPezzo } from "../ricerca/londra/scarico.ts";
import { mezzanotteLondra } from "../ricerca/londra/audit.ts";
import { annuo, caso, chiusure, type Codice, DA, fattore, fortuna, leggiCodice, mercato, partenza, pesi, prezziSalvati, prova, pulisci, punteggio, SENZA_COSTI, scegliibili, simula, testo, unisci } from "../ricerca/londra/venti.ts";

const GIORNI = sedute(DA, "2023-12-31").filter((g) => !corta(g));
const I0 = GIORNI.findIndex((g) => g >= "2021-01-01");
const TUTTE = new Set(GIORNI);
const nome = (k: number) => `FINTO${String(k).padStart(3, "0")}`;

/** Un codice finto: per ogni seduta la chiusura; il primo prezzo del giorno è la chiusura di ieri; ultima barra 16:14. */
function codice(prezzo: (i: number) => number, nomeCodice = "X", barre = 1000): Codice {
  const quando = <T>(f: (i: number) => T) => Float64Array.from({ length: GIORNI.length }, (_, i) => f(i) as number);
  return { codice: nomeCodice, barre, primo: quando((i) => prezzo(Math.max(0, i - 1))), ultimo: quando(prezzo), minuto: quando(() => 974) };
}
type Finto = Map<string, Codice[]>;
const finto = (titoli: number, prezzo: (k: number, i: number) => number): Finto => new Map(Array.from({ length: titoli }, (_, k) => [nome(k), [codice((i) => prezzo(k, i), nome(k))]]));
const fai = (p: Finto) => mercato(pulisci(GIORNI, p), "FTSE100", () => [...p.keys()], TUTTE);

/** Prezzi a caso; con «spinta» ogni titolo ha una tendenza che dura circa un anno. */
function aCaso(titoli: number, spinta: number, seme: number): Finto {
  const rnd = caso(seme);
  const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
  const x = Array.from({ length: titoli }, () => {
    const y = [100];
    let d = spinta * gauss();
    for (let i = 1; i < GIORNI.length; i++) {
      if (rnd() < 1 / 250) d = spinta * gauss();
      y.push(y[i - 1]! * Math.exp(d + 0.015 * gauss()));
    }
    return y;
  });
  return finto(titoli, (k, i) => x[k]![i]!);
}

describe("i prezzi confrontabili", () => {
  const X = Number.NaN;
  const serie = (primo: number[], ultimo: number[]) => ({ primo: Float64Array.from(primo), ultimo: Float64Array.from(ultimo) });
  const conti = () => ({ scala: 0, frazionamenti: 0, dubbi: 0, ignoti: 0, picchi: 0, giunte: 0 });
  const vicini = (a: Float64Array, b: number[]) => b.forEach((x, i) => (Number.isNaN(x) ? expect(a[i]).toBeNaN() : expect(a[i]!).toBeCloseTo(x, 9)));

  test("cambi di unità sì, movimenti veri no", () => {
    const f = (x: number) => fattore(x).f;
    expect([f(10.05), f(0.501), f(0.00995), f(108), f(1 / 93)]).toEqual([10, 1 / 2, 1 / 100, 100, 1 / 100]);
    expect([f(1.35), f(0.6), f(0.42), f(X)]).toEqual([1, 1, 1, 1]);
    expect(fattore(2.4)).toEqual({ f: 2.4, ignoto: true });
    expect(fattore(0.42).ignoto).toBe(false); // un crollo può essere vero: resta
  });

  test("raggruppamento 10 a 1: stessa scala, il movimento vero resta", () => {
    const c = conti();
    vicini(chiusure(serie([100, 101, 1020, X], [101, 102, 1030, 1040]), c), [101, 102, 103, 104]);
    expect(c.frazionamenti).toBe(1);
  });

  test("da penny a sterline e ritorno, anche a metà giornata e con un movimento del 5%", () => {
    const c = conti();
    vicini(chiusure(serie([100, 100, 1.02, 1.05, 110], [100, 1.0, 1.05, 1.1, 112]), c), [100, 100, 105, 110, 112]);
    expect(c).toMatchObject({ scala: 2, ignoti: 0 });
  });

  test("un picco di un giorno si toglie, e non diventa un frazionamento", () => {
    const c = conti();
    vicini(chiusure(serie([100, 101, 200, 101], [100, 200, 101, 102]), c), [100, X, 101, 102]);
    expect(c).toMatchObject({ picchi: 1, frazionamenti: 0 });
    vicini(chiusure(serie([100, 101, 60, 61], [100, 60, 61, 62])), [100, 60, 61, 62]); // un crollo che resta è vero
  });

  test("più codici: comanda quello con più barre, gli altri solo prima e dopo, sulla sua scala", () => {
    const di = (codiceX: string, barre: number, ultimo: number[]): Codice => ({ codice: codiceX, barre, ...serie(ultimo, ultimo), minuto: Float64Array.from(ultimo, () => 900) });
    const c = conti();
    const euro = di("0ABC", 50, [1.1, 1.2, 1.3, 1.4, 1.5, 1.6]);
    const x = unisci([euro, di("ABC", 500, [X, 120, X, 140, X, X])], c);
    vicini(x.c, [110, 120, X, 140, 150, 160]);
    expect(c.giunte).toBe(2);
    expect([...x.fresco]).toEqual([0, 0, 0, 0, 0, 0]); // ultima barra alle 15:00
    vicini(unisci([di("B", 10, [X, X, 103, 104]), di("A", 20, [100, 101, X, X])]).c, [100, 101, 103, 104]); // cambio di ticker
  });
});

describe("il conto", () => {
  test("prezzi fermi: si pagano solo l'acquisto iniziale e la vendita finale, chi resta non si ricompra", () => {
    const m = fai(finto(60, () => 100));
    const e = simula(m, "massimi", "long");
    const finale = e.r.reduce((s, x) => s * (1 + x), 1);
    expect(finale).toBeCloseTo((1 - 0.006) * (1 - 0.001), 4);
    expect(e.scambiato).toBeCloseTo(2, 1);
    expect(e.giuste).toBe(0);
    expect(annuo(simula(m, "massimi", "long", SENZA_COSTI).r)).toBeCloseTo(0, 12);
  });

  test("tutti i titoli salgono dell'1% a seduta: il long li segue, long e short si annullano meno i costi", () => {
    const m = fai(finto(60, (_k, i) => 100 * 1.01 ** i));
    const l = simula(m, "massimi", "long", SENZA_COSTI);
    expect(l.r[40]).toBeCloseTo(0.01, 10); // tutte e quattro le quote investite
    expect(l.r[1]!).toBeLessThan(0.0026); // il primo giorno solo una quota su quattro
    const z = simula(m, "massimi", "long e short", SENZA_COSTI);
    expect(z.r[19]).toBeCloseTo(0, 10);
    expect(z.giuste / z.giri).toBeCloseTo(0.5, 2);
    expect(annuo(simula(m, "massimi", "long e short").r)).toBeLessThan(0);
  });

  test("il freno: con l'indice sotto la sua media non si compra", () => {
    const giu = fai(finto(60, (_k, i) => 100 * 0.999 ** i));
    expect(simula(giu, "forza", "long col freno").r.every((x) => x === 0)).toBe(true);
    expect(annuo(simula(giu, "forza", "long").r)).toBeLessThan(-0.2);
  });

  test("si decide solo con le chiusure fino a ieri: cambiare il futuro non cambia il passato", () => {
    const p = aCaso(60, 0.001, 11);
    const taglio = I0 + 200;
    const q: Finto = new Map([...p].map(([id, [x]], k) => [id, [codice((i) => x!.ultimo[i]! * (i > taglio ? 1 + (k % 7) / 50 : 1), id)]]));
    const [a, b] = [fai(p), fai(q)];
    for (const modo of ["long", "long col freno", "long e short"] as const) {
      const [x, y] = [simula(a, "forza", modo).r, simula(b, "forza", modo).r];
      expect([...x.slice(0, 201)]).toEqual([...y.slice(0, 201)]);
      expect([...x.slice(201)]).not.toEqual([...y.slice(201)]);
    }
    // la seduta dello scambio non entra nel punteggio
    expect(pesi(a, taglio + 1, "rimbalzo", "long")).toEqual(pesi(b, taglio + 1, "rimbalzo", "long"));
  });

  test("solo i membri della seduta, solo se la composizione è verificata; le chiusure mancanti non inventano storia", () => {
    const p = aCaso(80, 0, 5);
    const m = mercato(pulisci(GIORNI, p), "FTSE100", (g) => [...p.keys()].slice(0, g < "2022-01-01" ? 60 : 80), new Set(GIORNI.filter((g) => g !== GIORNI[I0])));
    expect(pesi(m, I0, "forza", "long")).toBeNull();
    expect([...pesi(m, I0 + 1, "forza", "long")!.keys()].every((k) => k < 60)).toBe(true);
    expect(pesi(m, I0 + 1, "tutto", "long")!.size).toBe(60);
    // poche chiusure, o il prezzo di confronto troppo vecchio: niente punteggio; qualche buco va bene
    const buchi = (dove: (i: number) => boolean) => punteggio(fai(new Map([...p].map(([id, [x]]) => [id, [codice((i) => (dove(i) ? Number.NaN : x!.ultimo[i]!), id)]]))), "forza", 0, I0);
    expect(buchi((i) => i % 5 === 0 && i !== I0)).toBeFinite();
    expect(buchi((i) => i % 2 === 0 && i !== I0)).toBeNaN();
    expect(buchi((i) => i > I0 - 30 && i < I0 - 10)).toBeNaN();
  });
});

const conti0 = pulisci(GIORNI, new Map()).pulizia;

describe("la prova intera", () => {
  test("se i titoli forti restano forti lo trova; se tutto è a caso non promette niente", () => {
    const vero = prova([fai(aCaso(100, 0.002, 21))]);
    expect(vero.righe).toHaveLength(12);
    const f = vero.righe.find((r) => r.segnale === "forza" && r.modo === "long e short")!;
    expect(f.verdetto).toBe("promettente");
    expect(f.lordo).toBeGreaterThan(f.annuo);
    expect(vero.scelta).not.toBeNull();
    const promettenti = [31, 32, 33, 34].map((seme) => prova([fai(aCaso(100, 0, seme))]).righe.filter((r) => r.verdetto === "promettente").length);
    expect(promettenti).toEqual([0, 0, 0, 0]);
    const t = testo(vero, conti0);
    expect(t).toContain("12 prove decise prima");
    expect(t).not.toContain("FINTO");
  }, 60_000);

  test("la fortuna conta quante prove si fanno: la stessa serie vale meno tra tante", () => {
    const rnd = caso(9);
    const serie = Array.from({ length: 24 }, (_, k) => Float64Array.from({ length: 750 }, () => (rnd() - 0.5) * 0.02 + (k === 0 ? 0.0004 : 0)));
    const sola = fortuna([serie[0]!]);
    const tante = fortuna(serie);
    expect(tante.t[0]).toBeCloseTo(sola.t[0]!, 12);
    expect(tante.p[0]!).toBeGreaterThan(sola.p[0]!);
    expect(tante.soglia).toBeGreaterThan(sola.soglia);
  });

  test("dati sporchi come quelli veri: stesso risultato dei dati puliti", () => {
    const pulito = aCaso(100, 0.002, 21);
    const rnd = caso(4);
    const sporco: Finto = new Map(
      [...pulito].map(([id, [x]], k) => {
        const u = Float64Array.from(x!.ultimo);
        const o = Float64Array.from(x!.primo);
        if (k % 4 === 0) for (let i = I0 + 100 + k; i < I0 + 140 + k; i++) [o[i], u[i]] = [o[i]! / (i === I0 + 100 + k ? 1 : 100), u[i]! / 100]; // sterline per 40 sedute, da metà giornata
        if (k % 4 === 1) for (let i = I0 + 300 + k; i < u.length; i++) [o[i], u[i]] = [o[i]! / 5, u[i]! / 5]; // frazionamento 1 a 5
        if (k % 4 === 2) u[I0 + 250 + k] = u[I0 + 250 + k]! * 1.9; // una chiusura sbagliata
        for (let i = 0; i < u.length; i++) if (rnd() < (i < I0 ? 0.15 : 0.04)) o[i] = u[i] = Number.NaN;
        const euro = codice((i) => x!.ultimo[i]! / 86, `0${id}`, 100);
        return [id, [euro, { ...x!, primo: o, ultimo: u }]];
      }),
    );
    const [a, b] = [prova([fai(pulito)]), prova([fai(sporco)])];
    expect(b.nonCredibile).toBeNull();
    expect(Math.abs(b.confronto.FTSE100.annuo - a.confronto.FTSE100.annuo)).toBeLessThan(0.02);
    expect(b.grandi).toEqual([]);
    b.righe.forEach((r, i) => expect(Math.abs(r.annuo - a.righe[i]!.annuo)).toBeLessThan(0.08));
    expect(b.righe.find((r) => r.segnale === "forza" && r.modo === "long e short")!.verdetto).toBe("promettente");
  }, 60_000);

  test("si comincia quando ci sono abbastanza titoli; numeri impossibili: nessun verdetto", () => {
    const tardi = I0 + 60;
    const m = fai(new Map([...aCaso(60, 0, 8)].map(([id, [x]]) => [id, [codice((i) => (i < tardi ? Number.NaN : x!.ultimo[i]!), id)]])));
    expect(partenza(m)).toBe(tardi + 121);
    expect(scegliibili(m, tardi + 120)).toHaveLength(0);
    expect(prova([m]).dal).toBe(GIORNI[tardi + 121]!);
    const razzo = prova([fai(finto(60, (_k, i) => 100 * 1.004 ** i))]);
    expect(razzo.nonCredibile).toContain("il confronto fa");
    expect(razzo.scelta).toBeNull();
    expect(razzo.righe.every((r) => r.verdetto === "nessuno")).toBe(true);
    expect(testo(razzo, conti0)).toContain("NESSUN VERDETTO");
  });

  test("il 2024 non si legge", () => {
    expect(() => mercato({ giorni: ["2023-12-29", "2024-01-02"], per: new Map() }, "FTSE100", () => [], new Set())).toThrow("restano chiusi");
  });
});

describe("i prezzi salvati sul PC", () => {
  let d = "";
  beforeEach(() => (d = mkdtempSync(join(tmpdir(), "londra-venti-"))));
  afterEach(() => rmSync(d, { recursive: true, force: true }));
  test("la seconda volta si leggono dal file; se cambiano i titoli, o si chiede, si rifà", () => {
    const p = finto(3, (k, i) => (i % 9 ? 100 + k + i / 10 : Number.NaN));
    let letture = 0;
    const leggi = (x: string) => (letture++, p.get(x)![0]!);
    const file = join(d, "x.gz");
    const quali = [...p.keys()].map((id) => [id, [id]] as [string, string[]]);
    prezziSalvati(file, GIORNI, quali, false, leggi);
    const q = prezziSalvati(file, GIORNI, quali, false, leggi);
    expect(letture).toBe(3);
    const byte = (x: Finto) => [...x].map(([id, [y]]) => [id, y!.codice, y!.barre, ...[y!.primo, y!.ultimo, y!.minuto].map((z) => Buffer.from(Float64Array.from(z).buffer).toString("base64"))]); // i NaN non sono mai uguali tra loro
    expect(byte(q)).toEqual(byte(p));
    prezziSalvati(file, GIORNI, quali.slice(0, 2), false, leggi);
    prezziSalvati(file, GIORNI, quali.slice(0, 2), true, leggi);
    expect(letture).toBe(7);
  });

  test("dalle barre: mediana delle prime e ultime 5 prima delle 16:15, ora di Londra anche d'estate", () => {
    const g = ["2022-07-05", "2022-07-06"];
    const barre: Grezze = { t: [], o: [], h: [], l: [], c: [], v: [] };
    const metti = (giorno: string, m: number, c: number | null) => {
      barre.t.push((mezzanotteLondra(giorno) + m) * 60);
      for (const x of [barre.o, barre.h, barre.l, barre.c]) x.push(c);
      barre.v.push(1);
    };
    [[470, 9], [480, 100], [481, 101], [482, 9999], [483, 102], [484, 103], [600, 110], [900, 120], [901, 121], [902, 1], [903, 122], [904, 123], [905, null], [975, 500]].forEach(([m, c]) => metti(g[0]!, m!, c!));
    salvaPezzo(d, { codice: "FINTO", dal: "2022-07-01", al: "2022-08-01", esito: "barre", illeggibili: 0, barre });
    const x = leggiCodice(d, "FINTO", g);
    expect([x.primo[0], x.ultimo[0], x.minuto[0], x.barre]).toEqual([102, 121, 904, 11]);
    expect(x.ultimo[1]).toBeNaN();
  });
});
