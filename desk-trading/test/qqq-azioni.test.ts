// La regola dei due desk QQQ sulle singole azioni: stesse operazioni della macchina dei desk, frazionamenti, short, scelta del giorno.
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { annuo, calendario, desk, deskEtf, FILTRI, FINE, giornata, lordo, netto, notizie, type Op, operazioni, SCOPERTO, sedute, studio, volumi } from "../ricerca/qqq-azioni.ts";
import { aperturaDi, minutiDi, sedutePrima } from "../src/qqq/motore.ts";
import { BANDA, contoNuovo, esito, indicatori, patrimonio, pezzi, type Riga, riga, rigioca, SGUARDI, VARIANTI } from "../src/qqq/regole.ts";
import type { Barra } from "../src/tipi.ts";
import { csvFinto, mercatoFinto, perSeduta } from "./qqq-finto.ts";

const cartella = mkdtempSync(join(tmpdir(), "qqq-azioni-"));
afterAll(() => rmSync(cartella, { recursive: true, force: true }));
const scrivi = (titolo: string, dal: string, barre: Barra[]) => {
  mkdirSync(join(cartella, titolo), { recursive: true });
  writeFileSync(join(cartella, titolo, `${dal}.csv.gz`), gzipSync(csvFinto(barre).split("\n").slice(1).join("\n")));
};
const giorni = sedutePrima("2023-12-12", 82);
const finto = mercatoFinto(giorni, 11);
const cal = calendario("2023-08-01", "2024-01-01");
const B = perSeduta(finto, giorni);
for (const t of ["QQQ", "TQQQ", "SQQQ"] as const) scrivi(t, "2023-08-01", finto[t]);
/** Un'azione vivace e senza buchi: tre volte i movimenti di QQQ dall'apertura. */
const vivace = giorni.flatMap((g) => {
  const [x, a] = [B.QQQ.get(g)!, B.QQQ.get(g)![0]!.o];
  const f = (p: number) => +(60 * (1 + 3 * (p / a - 1))).toFixed(4);
  return x.map((b) => ({ ...b, o: f(b.o), h: f(b.h), l: f(b.l), c: f(b.c) }));
});
scrivi("VIVACE", "2023-08-01", vivace);
const righe = (t: keyof typeof B) => giorni.map((g): Riga => riga(B[t].get(g)!, aperturaDi(g), minutiDi(g)));

test("i long sono gli stessi della macchina dei desk, stop compresi", () => {
  const viste = { giornate: 0, guardabili: 0 };
  const mie = operazioni(cartella, "VIVACE", cal, [], viste);
  expect(viste).toEqual({ giornate: giorni.length - BANDA, guardabili: giorni.length - BANDA });
  const V = Map.groupBy(vivace, (b) => Math.floor(b.t / 86_400_000));
  const T = giorni.map((g): Riga => riga(V.get(Math.floor(aperturaDi(g) / 86_400_000))!, aperturaDi(g), minutiDi(g)));
  const c = contoNuovo(VARIANTI[0]!);
  for (let i = BANDA; i < giorni.length; i++) rigioca(c, VARIANTI[0]!, giorni[i]!, minutiDi(giorni[i]!), { QQQ: T[i]!, TQQQ: T[i]!, SQQQ: T[i]! }, indicatori(T.slice(i - BANDA, i).map((r) => ({ riga: r }))));
  // la macchina, per gli short, comprerebbe un fondo inverso: giorno, verso e ingresso sono uguali, l'uscita no
  expect(mie.map((o) => [cal[o.i]!.giorno, o.verso, o.m, o.p])).toEqual(c.operazioni.map((o) => [o.giorno, o.verso, o.m, o.prezzo]));
  const long = mie.filter((o) => o.verso > 0);
  expect(long.length).toBeGreaterThan(5);
  expect(long.some((o) => o.stop)).toBe(true);
  expect(long.map((o) => [o.uscitaM, o.x, o.stop])).toEqual(c.operazioni.filter((o) => o.verso > 0).map((o) => [o.uscitaM, o.uscita, o.perche === "stop"]));
});

test("un frazionamento 4 a 1 a metà periodo non cambia niente", () => {
  const dal = giorni[45]!;
  scrivi("DIVISA", "2023-08-01", vivace.map((b) => (b.t < aperturaDi(dal) ? { ...b, o: b.o * 4, h: b.h * 4, l: b.l * 4, c: b.c * 4, v: b.v / 4 } : b)));
  const [intera, divisa] = [operazioni(cartella, "VIVACE", cal, []), operazioni(cartella, "DIVISA", cal, [{ data: dal, rapporto: 4 }])];
  expect(divisa.map((o) => [o.i, o.verso, o.m, o.uscitaM])).toEqual(intera.map((o) => [o.i, o.verso, o.m, o.uscitaM]));
  divisa.forEach((o, k) => expect(lordo(o)).toBeCloseTo(lordo(intera[k]!), 5));
  // senza saperlo, il crollo finto cambierebbe i segnali
  expect(operazioni(cartella, "DIVISA", cal, []).map((o) => o.i)).not.toEqual(intera.map((o) => o.i));
});

test("lo short: guadagna se scende, lo stop sta sopra, e costa un po' di più", () => {
  const ind = { ieri: 400, media: SGUARDI.map(() => 1), crescita: 0 };
  const barra = (o: number, c: number, h = Math.max(o, c), l = Math.min(o, c)): Barra => ({ t: 0, o, h, l, c, v: 10 });
  const giu: Riga = Array.from({ length: 390 }, (_, m) => (m < 30 ? barra(400 - m * 0.1, 400 - (m + 1) * 0.1) : barra(397, 397)));
  giu[389] = barra(397, 390);
  const o = giornata(giu, ind)!;
  expect(o).toMatchObject({ verso: -1, m: 30, uscitaM: 390, p: 397, x: 390, stop: false });
  expect(lordo(o)).toBeCloseTo(7 / 397, 9);
  expect(netto(o)).toBeCloseTo(7 / 397 - 0.0005 * (1 + 390 / 397) - SCOPERTO, 9);
  // +2% dal prezzo d'ingresso: si esce all'apertura del minuto dopo, saltando quelli che mancano
  const fermata = giornata(giu.with(100, barra(397, 398, 397 * 1.021)).with(101, undefined).with(102, barra(406, 406)), ind)!;
  expect(fermata).toMatchObject({ uscitaM: 102, x: 406, stop: true });
  expect(lordo(fermata)).toBeLessThan(-0.02);
  expect(giornata(giu, { ...ind, crescita: 0.03 })).toBeNull();
  expect(giornata(giu.with(30, undefined), ind)).toMatchObject({ m: 60 });
});

test("il desk prende il primo segnale del giorno; nello stesso minuto, quello più lontano dalla banda", () => {
  const op = (x: Partial<Op>): Op => ({ i: 0, titolo: "AAA", verso: 1, m: 30, uscitaM: 390, p: 50, x: 51, lontano: 1, stop: false, volume: 1, salto: 0, ...x });
  const v = VARIANTI[0]!;
  const da = (o: Op) => desk([o], 1, v).fine;
  const scelta = (...o: Op[]) => desk(o, 1, v).fine;
  const [presto, tardi, forte] = [op({}), op({ titolo: "BBB", m: 60, x: 55, lontano: 9 }), op({ titolo: "CCC", x: 48, lontano: 2 })];
  expect(scelta(tardi, presto)).toBe(da(presto));
  expect(scelta(presto, tardi, forte)).toBe(da(forte));
  expect(scelta(op({ titolo: "ZZZ", x: 40 }), presto)).toBe(da(presto));
  const q = pezzi(10_000, 50, v);
  expect(da(presto)).toBeCloseTo(10_000 + esito(q, 50, 51).netto, 9);
  expect(da(op({ verso: -1, x: 49 }))).toBeCloseTo(10_000 + (q * 1) / 1.1 - esito(q, 50, 49).costi - (q * 50 * SCOPERTO) / 1.1, 9);
  // la riserva: dopo un guadagno si rischia meno di tutto il capitale
  const due = desk([presto, op({ i: 1 })], 2, v);
  expect(due.operazioni).toBe(2);
  expect(due.fine - da(presto)).toBeLessThan(1.02 * (da(presto) - 10_000));
  expect(annuo({ sedute: 220, operazioni: 1, fine: 11_000, calo: 0 })).toBeCloseTo(0.1, 9);
});

test("gli ETF per il confronto danno il conto dei desk; una seduta vuota conta come nei backtest; dal 2026 niente", () => {
  const etf = deskEtf(cartella, cal);
  const [Q, T, S] = [righe("QQQ"), righe("TQQQ"), righe("SQQQ")];
  for (const v of VARIANTI) {
    const c = contoNuovo(v);
    for (let i = BANDA; i < giorni.length; i++) rigioca(c, v, giorni[i]!, minutiDi(giorni[i]!), { QQQ: Q[i]!, TQQQ: T[i]!, SQQQ: S[i]! }, indicatori(Q.slice(i - BANDA, i).map((r) => ({ riga: r }))));
    expect(etf.get(`2019–2023 ${v.id}`)!.fine).toBeCloseTo(patrimonio(c), 9);
  }
  scrivi("BUCO", "2023-08-01", finto.QQQ.filter((b) => b.t < aperturaDi(giorni[40]!) || b.t >= aperturaDi(giorni[41]!)));
  const buco = [...sedute(cartella, "BUCO", cal)];
  expect(buco.length).toBe(giorni.length);
  expect(buco[40]!.riga.some(Boolean)).toBe(false);
  const primo = cal.findIndex((g) => g.giorno === giorni[0]);
  expect(operazioni(cartella, "BUCO", cal, []).some((o) => o.i >= primo + 40 && o.i <= primo + 40 + BANDA)).toBe(false);
  const fine = sedutePrima("2026-01-10", 12);
  scrivi("FINE", "2025-12-15", mercatoFinto(fine, 3).QQQ);
  const lette = [...sedute(cartella, "FINE", calendario("2025-12-01", "2026-02-01"))];
  expect(lette.length).toBe(fine.filter((g) => g < FINE).length);
  expect(calendario("2025-01-01", FINE).length).toBe(250);
});

test("il verdetto vuole tutti i periodi sopra zero, non solo la media", () => {
  const c = calendario("2004-01-01", FINE);
  const ops = (resa: (i: number) => number): Op[] => c.flatMap((_, i) => (i % 3 ? [] : [{ i, titolo: "AAA", verso: 1 as const, m: 30, uscitaM: 390, p: 50, x: 50 * (1 + resa(i)), lontano: 1, stop: false, volume: 1, salto: 0 }]));
  const buona = studio(ops((i) => 0.004 + (i % 2) * 0.004), c, new Map());
  expect(buona.regge).toBe(true);
  expect(buona.testo).toContain("VERDETTO: regge");
  const cattiva2025 = studio(ops((i) => (c[i]!.giorno >= "2025" ? -0.004 : 0.004 + (i % 2) * 0.004)), c, new Map());
  expect(cattiva2025.regge).toBe(false);
  expect(cattiva2025.testo).toContain("VERDETTO: non regge");
});

test("il volume è quello saputo in quel momento, confrontato con le 14 sedute prima e corretto per i frazionamenti", () => {
  const mie = operazioni(cartella, "VIVACE", cal, []);
  expect(mie.every((o) => o.volume! > 0.5 && o.volume! < 2)).toBe(true);
  // la mattina dell'ingresso si scambia il quadruplo: si vede; se succede DOPO il segnale, no
  const o = mie.at(-1)!;
  const [da, entra] = [cal[o.i]!.da, cal[o.i]!.da + o.m * 60_000];
  const gonfia = (nome: string, si: (t: number) => boolean) => {
    scrivi(nome, "2023-08-01", vivace.map((b) => (b.t >= da && b.t < da + 390 * 60_000 && si(b.t) ? { ...b, v: b.v * 4 } : b)));
    return operazioni(cartella, nome, cal, []).find((q) => q.i === o.i)!;
  };
  expect(gonfia("PRIMA", (t) => t < entra).volume!).toBeCloseTo(o.volume! * 4, 6);
  expect(gonfia("DOPO", (t) => t >= entra).volume!).toBeCloseTo(o.volume!, 9);
  const divisa = operazioni(cartella, "DIVISA", cal, [{ data: giorni[45]!, rapporto: 4 }]);
  divisa.forEach((d, k) => expect(d.volume!).toBeCloseTo(mie[k]!.volume!, 4));
  expect(volumi([undefined, ...Array.from({ length: 59 }, () => ({ t: 0, o: 1, h: 1, l: 1, c: 1, v: 2 }))])).toEqual([58, 118]);
});

test("notizie: si sceglie sugli anni vecchi, e la verifica si apre solo se un filtro passa", () => {
  const c = calendario("2004-01-01", FINE);
  const ops = (resa: (g: string, forte: boolean) => number): Op[] => c.flatMap(({ giorno }, i) => [false, true].map((forte) => ({ i, titolo: forte ? "NOTIZIA" : "CALMA", verso: 1 as const, m: 30, uscitaM: 390, p: 50, x: 50 * (1 + resa(giorno, forte) + (i % 2 ? 0.002 : -0.002)), lontano: 1, stop: false, volume: forte ? 4 : 1, salto: 0.001 })));
  const niente = notizie(ops(() => 0.0002), c);
  expect(niente).toMatchObject({ scelta: null, regge: false });
  expect(niente.testo).not.toContain("LA VERIFICA");
  const vera = notizie(ops((_, forte) => (forte ? 0.004 : 0)), c);
  expect(vera).toMatchObject({ regge: true });
  expect(vera.scelta).toMatch(/^volume almeno [23]/);
  expect(notizie(ops((g, forte) => (forte && g < "2025" ? 0.004 : 0)), c)).toMatchObject({ regge: false });
  expect(FILTRI).toHaveLength(6);
});
