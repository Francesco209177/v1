// Londra · il muro dei costi: i conti fissi, la misura su prezzi finti e la lettura della cache finta. Nomi inventati,
// nessuna rete, nessun dato vero.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mezzanotteLondra } from "../ricerca/londra/audit.ts";
import { corta, type Indice, sedute } from "../ricerca/londra/calendario.ts";
import { COLONNE, COSTI, csv, ENTRATE, fabbisogno, leggiPrezzi, misura, ORIZZONTI, precisioneNecessaria, type Prezzi, testo, USCITA } from "../ricerca/londra/muro.ts";
import { type Grezze, salvaPezzo } from "../ricerca/londra/scarico.ts";

describe("i conti che non dipendono dai dati", () => {
  test("il lordo che serve a giro: il 25% composto più il costo del giro", () => {
    expect(fabbisogno(252, 0)).toBeCloseTo(1.25 ** (1 / 252) - 1, 12);
    expect(fabbisogno(252, COSTI["con bollo"])).toBeCloseTo(0.000886 + 0.007, 5);
    // tenendo 20 sedute i giri sono 12,6 l'anno: ogni giro deve fare di più, ma il costo si paga 12,6 volte invece di 252
    expect(fabbisogno(252 / 20, 0)).toBeCloseTo(1.25 ** (20 / 252) - 1, 12);
    expect((1 + fabbisogno(252 / 20, 0)) ** (252 / 20)).toBeCloseTo(1.25, 10);
  });

  test("quante volte indovinare: (2p − 1) × movimento = serve; impossibile se serve più del movimento", () => {
    expect(precisioneNecessaria(0, 0.01)).toBe(0.5);
    expect(precisioneNecessaria(0.008, 0.01)).toBeCloseTo(0.9, 12);
    expect(precisioneNecessaria(0.01, 0.01)).toBe(1);
    expect(precisioneNecessaria(0.0101, 0.01)).toBeNull();
    expect(precisioneNecessaria(0.001, 0)).toBeNull();
    expect(precisioneNecessaria(0.001, Number.NaN)).toBeNull();
  });
});

// ───────────────────────────── la misura su prezzi finti

const GIORNI = sedute("2020-12-01", "2021-06-30").filter((g) => !corta(g));
const VALUTATI = GIORNI.filter((g) => g >= "2021-01-01");
const ORE = [...ENTRATE, USCITA];

/** Un titolo finto: per ogni giorno i prezzi alle ore fisse, e se si vuole massimo e minimo dopo ogni entrata. */
function titolo(f: (g: string, i: number) => number[], estremi?: (g: string, i: number) => number[]): Float64Array {
  const a = new Float64Array(GIORNI.length * COLONNE).fill(Number.NaN);
  GIORNI.forEach((g, i) => {
    f(g, i).forEach((x, j) => (a[i * COLONNE + j] = x));
    estremi?.(g, i).forEach((x, j) => (a[i * COLONNE + ORE.length + j] = x));
  });
  return a;
}

// A: ogni giorno +1% dalle 08:31 alle 16:15 (100 → 101), chiusure sempre uguali: volatilità zero.
// B: ogni giorno −2% dalle 08:31 (100 → 98, 102 → 99,96), chiusure che saltano tra 98 e 99,96: il più mosso.
// C: come A, ma dal 2021-02-01 un raggruppamento 10 a 1 (tutti i prezzi ×10): i movimenti a cavallo si scartano.
// A sale fino a 103 prima di chiudere a 101: il meglio possibile dalle 08:31 è +3%.
const A = titolo(() => [100, 100, 100, 100, 100, 101], () => [103, 99.5, 103, 99.5, 103, 99.5, 103, 99.5, 103, 99.5]);
const B = titolo((_g, i) => (i % 2 ? [102, 102, 102, 102, 102, 99.96] : [100, 100, 100, 100, 100, 98]));
const C = titolo((g) => [100, 100, 100, 100, 100, 101].map((x) => (g >= "2021-02-01" ? x * 10 : x)));
const prezzi: Prezzi = { giorni: GIORNI, per: new Map([["A", A], ["B", B], ["C", C]]) };
const membri = (i: Indice) => (i === "FTSE100" ? ["A", "B", "C", "senza-barre"] : []);
const tutte = new Set(GIORNI);
const righe = misura(prezzi, membri, { FTSE100: tutte, FTSE250: tutte }, 252);
const riga = (o: string, g: "tutti" | "più mossi", i: Indice = "FTSE100") => righe.find((r) => r.indice === i && r.orizzonte === o && r.gruppo === g)!;

describe("la misura", () => {
  test("una riga per indice, tenuta e gruppo; si conta solo dal 2021, solo chi ha i prezzi", () => {
    expect(righe).toHaveLength(2 * ORIZZONTI.length * 2);
    expect(ORIZZONTI.map((o) => o.nome)).toEqual(["08:31→16:15", "09:31→16:15", "11:15→16:15", "13:30→16:15", "14:30→16:15", "1 seduta", "5 sedute", "20 sedute"]);
    expect(riga("08:31→16:15", "tutti").casi).toBe(VALUTATI.length * 3);
    expect(riga("08:31→16:15", "tutti", "FTSE250").casi).toBe(0);
  });

  test("in giornata: movimento medio e deriva", () => {
    const r = riga("08:31→16:15", "tutti");
    expect(r.movimento).toBeCloseTo((0.01 * 2 + 0.02) / 3, 10);
    expect(r.deriva).toBeCloseTo((0.01 * 2 - 0.02) / 3, 10);
    expect(r.scartati).toBe(0);
    expect(r.meglio).toBeCloseTo(0.03, 10); // solo A ha massimo e minimo
    expect(riga("1 seduta", "tutti").meglio).toBeNaN();
    expect(r.giriAnno).toBe(252);
    expect(r.serve["con bollo"]).toBeCloseTo(fabbisogno(252, 0.007), 12);
    // servono 0,79% a giro su un movimento medio di 1,33%: indovinare circa 80 volte su 100
    expect(r.precisione["con bollo"]).toBeCloseTo(0.5 + fabbisogno(252, 0.007) / (2 * r.movimento), 12);
    expect(r.precisione["con bollo"]!).toBeGreaterThan(0.79);
  });

  test("i più mossi si scelgono con le 20 sedute prima: qui è sempre B", () => {
    const m = riga("08:31→16:15", "più mossi");
    // con tre titoli il quinto più mosso è uno solo: B (A e C hanno chiusure piatte; il salto ×10 di C non conta)
    expect(m.casi).toBe(VALUTATI.length);
    expect(m.movimento).toBeCloseTo(0.02, 10);
    expect(m.precisione["con bollo"]).toBeCloseTo(0.5 + fabbisogno(252, 0.007) / 0.04, 10);
  });

  test("più sedute: niente uscite oltre l'ultimo giorno, e il raggruppamento si scarta", () => {
    const r = riga("20 sedute", "tutti");
    // le entrate degli ultimi 20 giorni non hanno uscita; C a cavallo del 1° febbraio fa +900%: scartato
    const conUscita = VALUTATI.filter((g) => GIORNI.indexOf(g) + 20 < GIORNI.length).length;
    const aCavallo = VALUTATI.filter((g) => g < "2021-02-01" && GIORNI[GIORNI.indexOf(g) + 20]! >= "2021-02-01" && GIORNI.indexOf(g) + 20 < GIORNI.length).length;
    expect(r.scartati).toBe(aCavallo);
    expect(r.casi).toBe(conUscita * 3 - aCavallo);
    expect(r.giriAnno).toBeCloseTo(252 / 20, 10);
  });

  test("le date del 2024 non si leggono", () => {
    expect(() => misura({ giorni: [...GIORNI, "2024-01-02"], per: new Map() }, membri, { FTSE100: tutte, FTSE250: tutte }, 252)).toThrow("restano chiusi");
  });

  test("a schermo e nel CSV solo etichette, conteggi e percentuali", () => {
    const t = testo(righe);
    expect(t).toContain("Il punto più vicino al 25% con bollo");
    expect(t).toContain("Per confronto: il miglior lordo trovato da Codex");
    expect(t).not.toContain("senza-barre");
    const c = csv(righe);
    expect(c.split("\n")[0]).toContain("indovinare_con bollo");
    expect(c).not.toContain("senza-barre");
  });
});

// ───────────────────────────── la lettura della cache finta

let cartella = "";
beforeEach(() => (cartella = mkdtempSync(join(tmpdir(), "londra-muro-"))));
afterEach(() => rmSync(cartella, { recursive: true, force: true }));

function barre(giorni: string[], minuti: number[], prezzo: (m: number) => number): Grezze {
  const x: Grezze = { t: [], o: [], h: [], l: [], c: [], v: [] };
  for (const g of giorni)
    for (const m of minuti) {
      const p = prezzo(m);
      x.t.push((mezzanotteLondra(g) + m) * 60);
      x.o.push(p);
      x.h.push(p);
      x.l.push(p);
      x.c.push(p);
      x.v.push(10);
    }
  return x;
}

describe("i prezzi dalla cache", () => {
  test("l'ultimo prezzo nei 10 minuti prima dell'ora, mai quello del minuto stesso; NaN se manca", () => {
    const giorni = ["2021-01-04", "2021-01-05"];
    // barre dalle 08:25 alle 08:31 e dalle 16:10 alle 16:14; nessuna intorno alle 09:31
    const b = barre(["2021-01-04"], [505, 506, 507, 508, 509, 510, 511, 970, 971, 972, 973, 974], (m) => 1000 + m);
    salvaPezzo(cartella, { codice: "XYZ", dal: "2021-01-01", al: "2021-01-05", esito: "barre", illeggibili: 0, barre: b });
    const p = leggiPrezzi(cartella, { codici: new Map([["ID1", new Set(["XYZ"])]]) }, giorni, ["ID1"]);
    const a = p.per.get("ID1")!;
    expect(a[0]).toBe(1510); // 08:31 → la barra delle 08:30
    expect(a[1]).toBeNaN(); // 09:31 → niente dalle 09:21 alle 09:30
    expect(a[5]).toBe(1974); // 16:15 → la barra delle 16:14
    // massimo e minimo dall'entrata alle 16:14: dalle 08:31 le barre 08:31 e 16:10–16:14; dalle 09:31 solo le ultime
    expect([a[6], a[7], a[8], a[9]]).toEqual([1974, 1511, 1974, 1970]);
    expect([...a.slice(COLONNE)].every(Number.isNaN)).toBe(true); // il 5 gennaio è fuori dal pezzo
  });

  test("le date del 2024 non si leggono", () => {
    expect(() => leggiPrezzi(cartella, { codici: new Map() }, ["2023-12-29", "2024-01-02"], [])).toThrow("restano chiusi");
  });
});
