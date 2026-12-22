// Londra · regole da 20 sedute, su mercati finti: nomi e prezzi inventati, nessuna rete, nessun dato vero.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { corta, sedute } from "../ricerca/londra/calendario.ts";
import { COLONNE, ENTRATE, type Prezzi } from "../ricerca/londra/muro.ts";
import { annuo, caso, chiusure, DA, fattore, fortuna, mercato, pesi, prezziSalvati, prova, punteggio, SENZA_COSTI, simula, testo } from "../ricerca/londra/venti.ts";

const GIORNI = sedute(DA, "2023-12-31").filter((g) => !corta(g));
const I0 = GIORNI.findIndex((g) => g >= "2021-01-01");
const TUTTE = new Set(GIORNI);
const nome = (k: number) => `FINTO${String(k).padStart(3, "0")}`;

/** Un mercato finto: per ogni titolo e seduta la chiusura; il primo prezzo del giorno è la chiusura di ieri. */
function finto(titoli: number, prezzo: (k: number, i: number) => number): Prezzi {
  const per = new Map<string, Float64Array>();
  for (let k = 0; k < titoli; k++) {
    const a = new Float64Array(GIORNI.length * COLONNE).fill(Number.NaN);
    for (let i = 0; i < GIORNI.length; i++) {
      a[i * COLONNE] = prezzo(k, Math.max(0, i - 1));
      a[i * COLONNE + ENTRATE.length] = prezzo(k, i);
    }
    per.set(nome(k), a);
  }
  return { giorni: GIORNI, per };
}
const fai = (p: Prezzi) => mercato(p, "FTSE100", () => [...p.per.keys()], TUTTE);

/** Prezzi a caso; con «spinta» ogni titolo ha una tendenza che dura circa un anno. */
function aCaso(titoli: number, spinta: number, seme: number): Prezzi {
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
  test("frazionamenti e raggruppamenti sì, movimenti veri no", () => {
    expect(fattore(10.05)).toBe(10);
    expect(fattore(0.501)).toBe(1 / 2);
    expect(fattore(0.00995)).toBeCloseTo(0.01, 10);
    expect(fattore(70)).toBe(1);
    expect(fattore(1.35)).toBe(1);
    expect(fattore(0.6)).toBe(1);
    expect(fattore(Number.NaN)).toBe(1);
  });

  test("dopo un raggruppamento 10 a 1 le chiusure restano sulla stessa scala", () => {
    const a = new Float64Array(4 * COLONNE).fill(Number.NaN);
    [[100, 101], [101, 102], [1020, 1030], [Number.NaN, 1040]].forEach(([o, c], i) => {
      a[i * COLONNE] = o!;
      a[i * COLONNE + ENTRATE.length] = c!;
    });
    const x = chiusure(a, 4);
    expect([...x.c]).toEqual([101, 102, 103, 104]);
    expect([x.sistemati, x.dubbi]).toEqual([1, 0]);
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
    const q: Prezzi = { giorni: GIORNI, per: new Map([...p.per].map(([id, a], k) => [id, a.map((x, j) => (Math.floor(j / COLONNE) > taglio ? x * (1 + (k % 7) / 50) : x))])) };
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
    const m = mercato(p, "FTSE100", (g) => [...p.per.keys()].slice(0, g < "2022-01-01" ? 60 : 80), new Set(GIORNI.filter((g) => g !== GIORNI[I0])));
    expect(pesi(m, I0, "forza", "long")).toBeNull();
    expect([...pesi(m, I0 + 1, "forza", "long")!.keys()].every((k) => k < 60)).toBe(true);
    expect(pesi(m, I0 + 1, "tutto", "long")!.size).toBe(60);
    m.c[0]!.fill(Number.NaN, I0 - 40, I0 - 10);
    expect(punteggio(m, "forza", 0, I0)).toBeNaN();
  });
});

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
    const t = testo(vero, ["2021", "2022", "2023"]);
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

  test("il 2024 non si legge", () => {
    const p: Prezzi = { giorni: ["2023-12-29", "2024-01-02"], per: new Map() };
    expect(() => mercato(p, "FTSE100", () => [], new Set())).toThrow("restano chiusi");
  });
});

describe("i prezzi salvati sul PC", () => {
  let d = "";
  beforeEach(() => (d = mkdtempSync(join(tmpdir(), "londra-venti-"))));
  afterEach(() => rmSync(d, { recursive: true, force: true }));
  test("la seconda volta si leggono dal file; se cambiano i titoli, o si chiede, si rifà", () => {
    const p = finto(3, (k, i) => 100 + k + i / 10);
    let letture = 0;
    const leggi = () => (letture++, p);
    const file = join(d, "x.gz");
    const ids = [...p.per.keys()];
    prezziSalvati(file, GIORNI, ids, false, leggi);
    const q = prezziSalvati(file, GIORNI, ids, false, leggi);
    expect(letture).toBe(1);
    const byte = (x: Prezzi) => Buffer.from(x.per.get(nome(2))!.buffer).toString("base64"); // i NaN non sono mai uguali tra loro
    expect(byte(q)).toBe(byte(p));
    prezziSalvati(file, GIORNI, ids.slice(0, 2), false, leggi);
    prezziSalvati(file, GIORNI, ids.slice(0, 2), true, leggi);
    expect(letture).toBe(3);
  });
});
