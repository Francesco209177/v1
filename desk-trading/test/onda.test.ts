// La sinusoide: si compra sul minimo degli ultimi minuti e si vende sul massimo. Prezzi inventati.
import { expect, test } from "bun:test";
import { giri, onde, type Prova, PROVE, segno, studio } from "../ricerca/onda.ts";
import * as CONTO from "../ricerca/onda-conto.ts";
import * as GIORNI from "../ricerca/onda-giorni.ts";
import * as STUDIO from "../ricerca/onda-studio.ts";
import { PROVE as ALTE, studio as studioAlte } from "../ricerca/onda-alta.ts";
import type { Anno } from "../ricerca/tua.ts";
import { type Azione, completa, M, vuota } from "../ricerca/venti.ts";

/** Ogni minuto apre dove ha chiuso quello prima; i minuti non scritti restano fermi. */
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
const prova = (x: Partial<Prova>): Prova => ({ finestra: 5, altezza: 0.005, riparte: false, mobile: false, ...x });
const fa = (a: Azione, x: Partial<Prova> = {}) => giri(a, 0, M, onde(a, 0, M, x.finestra ?? 5), prova(x));

test("massimo e minimo degli ultimi cinque minuti, compreso questo; con troppi buchi niente", () => {
  const a = azione({ 0: 100, 10: 102, 13: 99 });
  const o = onde(a, 0, M, 5);
  expect([o.alto[14], o.basso[14]]).toEqual([102, 99]);
  expect([o.alto[17], o.basso[17]]).toEqual([102, 99]);
  expect([o.alto[18], o.basso[18]]).toEqual([99, 99]);
  expect(o.alto[3]).toBeNaN();
  for (const m of [100, 102]) a.h[m] = a.l[m] = Number.NaN;
  expect([o.alto[103], onde(a, 0, M, 5).alto[103]]).toEqual([99, Number.NaN]);
});
test("sul minimo si compra al minuto dopo e si vende in cima all'onda; lo short a specchio", () => {
  const su = azione({ 0: 100, 60: 99.2, 61: 99.4, 62: 99.8, 63: 100.3 });
  const [x] = fa(su);
  expect(x).toMatchObject({ verso: 1, entra: 61, esce: 63 });
  expect(x!.lordo).toBeCloseTo(100 / 99.2 - 1, 6);
  const [y] = fa(azione({ 0: 100, 60: 100.8, 61: 100.5, 62: 99.9 }));
  expect(y).toMatchObject({ verso: -1, entra: 61, esce: 62 });
  expect(y!.lordo).toBeCloseTo(1 - 100 / 100.8, 6);
  // un'onda più bassa della soglia non si gioca
  expect(fa(su, { altezza: 0.012 })).toEqual([]);
});
test("se invece continua a scendere, lo stop a 0,5%; se sta ferma, fuori dopo 30 minuti; dopo si può rientrare", () => {
  const giu = fa(azione({ 0: 100, 60: 99.2, 61: 98.5 }));
  expect(giu[0]).toMatchObject({ entra: 61, esce: 61 });
  expect(giu[0]!.lordo).toBeCloseTo(-0.005, 6);
  expect(giu.length).toBeGreaterThan(1);
  expect(fa(azione({ 0: 100, 60: 99.2 }))[0]).toMatchObject({ entra: 61, esce: 91, lordo: 0 });
});
test("quando riparte: si aspetta che risalga di un quarto dell'onda", () => {
  const a = azione({ 0: 100, 60: 99, 62: 99.3, 64: 100.1 });
  const o = onde(a, 0, M, 5);
  const p = prova({ riparte: true });
  expect([60, 61, 62, 63].map((m) => segno(a, 0, m, o, p))).toEqual([0, 0, 1, 0]);
  const [x] = fa(a, { riparte: true });
  expect(x).toMatchObject({ verso: 1, entra: 63, esce: 64 });
  expect(x!.lordo).toBeCloseTo(100 / 99.3 - 1, 6);
});
test("la cima mobile scende col prezzo, e fa uscire prima", () => {
  const a = azione({ 0: 100, 60: 99.2, 67: 99.3, 70: 100.2 });
  expect(fa(a, { mobile: true })[0]).toMatchObject({ entra: 61, esce: 67 });
  expect(fa(a, { mobile: true })[0]!.lordo).toBeCloseTo(0, 6);
  expect(fa(a)[0]).toMatchObject({ entra: 61, esce: 70 });
});
test("come il desk: stop e cima si vedono a minuto finito, e si esce all'apertura di quello dopo; lo stop a metà onda", () => {
  const a = azione({ 0: 100, 60: 98.4, 61: 98.8, 62: 100.4, 63: 100.1 });
  expect(fa(a)[0]!.lordo).toBeCloseTo(100 / 98.4 - 1, 6);
  // la cima è superata nel minuto 62: si esce a 100,4, l'apertura del 63
  expect(fa(a, { comeIlDesk: true })[0]).toMatchObject({ entra: 61, esce: 63 });
  expect(fa(a, { comeIlDesk: true })[0]!.lordo).toBeCloseTo(100.4 / 98.4 - 1, 6);
  const giu = azione({ 0: 100, 60: 98.4, 61: 97.8, 62: 97.2 });
  expect(fa(giu)[0]!.lordo).toBeCloseTo(-0.005, 6);
  expect(fa(giu, { comeIlDesk: true })[0]!.lordo).toBeCloseTo(97.8 / 98.4 - 1, 6);
  // metà di un'onda dell'1,6%: circa 0,8%, toccato solo dal minuto 62
  expect(fa(giu, { mezza: true })[0]).toMatchObject({ entra: 61, esce: 62 });
  expect(fa(giu, { mezza: true })[0]!.lordo).toBeCloseTo(-0.8 / 98.4, 5);
});
test("onde alte: passa solo chi paga in tutti e due i periodi, e allora si apre la verifica", () => {
  const anni = (prima: number, dopo: number): Anno[] =>
    Array.from({ length: 20 }, (_, y) => {
      const giorni = Array.from({ length: 40 }, (_, i) => `${2004 + y}-03-${String(1 + (i % 28)).padStart(2, "0")}`);
      const conti = new Float64Array(40 * ALTE.length * 5);
      giorni.forEach((_, g) => ALTE.forEach((p, n) => { const x = (n === 3 ? (y < 7 ? prima : dopo) : -0.0007) + (g % 2 ? 0.0002 : -0.0002); [10, 10 * x, 10 * (x + 0.0005), 5, 5 * 0.003].forEach((v, k) => (conti[(g * ALTE.length + n) * 5 + k] = v)); }));
      return { giorni, conti };
    });
  expect(ALTE.filter((p) => p.comeIlDesk)).toHaveLength(8);
  const si = studioAlte(anni(0.001, 0.0008));
  expect(si.buone).toEqual([3]);
  expect(si.testo).toContain("LA VERIFICA");
  expect(si.testo).toContain("REGGE");
  expect(studioAlte(anni(0.003, -0.0001)).buone).toEqual([]);
  expect(studioAlte(anni(0.003, -0.0001)).testo).toContain("il 2019–2023 non si apre");
});
test("la verifica si apre solo se paga negli anni vecchi, dopo i costi", () => {
  const anni = (prima: number): Anno[] =>
    Array.from({ length: 20 }, (_, y) => {
      const giorni = Array.from({ length: 40 }, (_, i) => `${2004 + y}-03-${String(1 + (i % 28)).padStart(2, "0")}`);
      const conti = new Float64Array(40 * PROVE.length * 5);
      giorni.forEach((_, g) => PROVE.forEach((_, n) => { const x = (n === 3 ? prima : -0.0007) + (g % 2 ? 0.0002 : -0.0002); [10, 10 * x, 10 * (x + 0.0005), 5, 5 * 0.003].forEach((v, k) => (conti[(g * PROVE.length + n) * 5 + k] = v)); }));
      return { giorni, conti };
    });
  expect(PROVE).toHaveLength(24);
  const si = studio(anni(0.0005));
  expect(si.buone).toEqual([3]);
  expect(si.testo).toContain("LA VERIFICA");
  const no = studio(anni(-0.0003));
  expect(no.testo).toContain("−0,030% dopo: su 1.000 € impiegati, −0,30 € ogni volta");
  expect(no.testo).toContain("il 2019–2023 non si apre");
});

test("il conto vero: tre posti, prima le onde più alte, un'azione una volta sola, e il minuto di ritardo", () => {
  const p = CONTO.REGOLE[1]!.p;
  // cadono tutte al minuto 60, di quanto si dice, e risalgono al 65
  const cade = (x: number, da = 60) => azione({ 0: 100, [da]: 100 - x, [da + 5]: 100.5 });
  const azioni = [cade(2.5), cade(4), cade(3), cade(3.5), cade(2.6, 62), cade(1.5)];
  const oo = azioni.map((a) => onde(a, 0, M, 5));
  const gg = CONTO.giornata(azioni, 0, M, oo, p, [1, -1], 0);
  expect(gg.slice(0, 3).map((g) => [g.verso, g.entra, g.esce])).toEqual([[1, 61, 66], [1, 61, 66], [1, 61, 66]]);
  expect(gg.slice(0, 3).map((g) => +g.lordo.toFixed(4))).toEqual([+(100.5 / 96 - 1).toFixed(4), +(100.5 / 96.5 - 1).toFixed(4), +(100.5 / 97 - 1).toFixed(4)]);
  for (let m = 0; m < M; m++) expect(gg.filter((g) => g.entra <= m && g.esce > m).length).toBeLessThanOrEqual(3);
  // con tre azioni sole: la caduta è long, la risalita al 65 fa anche uno short
  expect(CONTO.giornata([azioni[1]!], 0, M, [oo[1]!], p, [-1], 0).every((g) => g.verso === -1)).toBe(true);
  expect(CONTO.giornata([azioni[1]!], 0, M, [oo[1]!], p, [1], 1)[0]).toMatchObject({ entra: 62 });
});
test("il verdetto del conto: serve reggere coi costi a 0,10%, in tutti e due i periodi e col ritardo", () => {
  const anni = (prima: number, dopo: number, tardi: number): CONTO.Anno[] =>
    Array.from({ length: 20 }, (_, y) => {
      const giorni = Array.from({ length: 100 }, (_, i) => `${2004 + y}-${String(1 + Math.floor(i / 25)).padStart(2, "0")}-${String(1 + (i % 25)).padStart(2, "0")}`);
      const conti = new Float64Array(100 * 8 * 4);
      giorni.forEach((_, g) => { for (let n = 0; n < 8; n++) { const x = n === 4 ? (y < 15 ? prima : dopo) : n === 7 ? tardi : 0; [2, 1, 2 * (x + (g % 2 ? 0.001 : -0.001)), 1].forEach((v, j) => (conti[(g * 8 + n) * 4 + j] = v)); } });
      return { giorni, conti };
    });
  expect(CONTO.studio(anni(0.002, 0.002, 0.002)).buone).toEqual([1]);
  expect(CONTO.studio(anni(0.002, 0.002, 0.002)).testo).toContain("SI PUÒ METTERE IN PROVA");
  expect(CONTO.studio(anni(0.002, 0.001, 0.002)).buone).toEqual([]);
  expect(CONTO.studio(anni(0.002, 0.002, 0.0005)).buone).toEqual([]);
  expect(CONTO.studio(anni(0.0008, 0.0008, 0.0008)).testo).toContain("RESTA UN INDIZIO");
});

test("sui giorni veri: le barre dei desk, anche con più minuti di quelli americani, danno le stesse onde", () => {
  const apre = Date.parse("2026-12-28T08:00:00Z");
  // 495 minuti di Milano; al minuto 400 cade dell'1,5%, al 405 torna su
  const barre = (cade: number) => Array.from({ length: 495 }, (_, m) => { const p = m < cade || m >= cade + 5 ? 100 : 98.5; const prima = m === cade ? 100 : m === cade + 5 ? 98.5 : p; return { t: apre + m * 60_000, o: prima, h: Math.max(prima, p), l: Math.min(prima, p), c: p, v: 100 }; });
  const gg = GIORNI.giornate([barre(400), barre(200)], "Europe/Rome", 540, 1035);
  expect(gg.map((g) => g.giorno)).toEqual(["2026-12-28"]);
  const uno = gg[0]!.giri[1]!.filter((g) => g.verso === 1);
  expect(uno.map((g) => g.entra).sort((a, b) => a - b)).toEqual([201, 401]);
  expect(uno[0]!.lordo).toBeCloseTo(100 / 98.5 - 1, 4);
  // un'onda di almeno il 2% non c'è
  expect(gg[0]!.giri[3]).toEqual([]);
  expect(GIORNI.testo("Milano", "milano", gg)).toContain("nessuna onda");
  expect(GIORNI.testo("Germania", "germania", [])).toContain("non ci sono ancora giornate");
});

test("la regola dello studio: dal punto più alto dell'ultima ora, un'ora tra un caso e l'altro, si esce dopo 30 o 60 minuti", () => {
  // sale piano fino a 103, poi scende del 4,4% in mezz'ora e recupera
  const a = azione({ 0: 100, 50: 103, 60: 101, 80: 98.5, 100: 100, 130: 101 });
  expect(STUDIO.casi(a, 0, M, 1, 60, 0.04)).toEqual([80]);
  expect(STUDIO.casi(a, 0, M, 1, 60, 0.05)).toEqual([]);
  // un'altra ora dopo il primo caso, se è ancora sotto; con la finestra corta il massimo è già uscito
  const giu = azione({ 0: 100, 50: 95 });
  expect(STUDIO.casi(giu, 0, M, 1, 60, 0.04)).toEqual([50, 110].filter((m) => m - 49 <= 60));
  expect(STUDIO.casi(azione({ 0: 100, 70: 104.5 }), 0, M, -1, 60, 0.04)).toEqual([70]);
  // si entra al minuto 81 (98,5) e si esce all'apertura del 111 (100) o del 141 (101)
  expect(STUDIO.rende(a, 0, M, 80, 1, 30)).toBeCloseTo(100 / 98.5 - 1, 6);
  expect(STUDIO.rende(a, 0, M, 80, 1, 60)).toBeCloseTo(101 / 98.5 - 1, 6);
  expect(STUDIO.rende(a, 0, M, 80, -1, 60)).toBeCloseTo(-(101 / 98.5 - 1), 6);
  expect(STUDIO.PROVE).toHaveLength(16);
});
