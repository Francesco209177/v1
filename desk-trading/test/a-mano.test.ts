// Chi esce meglio: il segnapunti dal vivo delle chiusure a mano, e l'uscita dell'utente provata sul passato. Prezzi inventati.
import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Chiusa, punto, regola, segnapunti, testo } from "../ricerca/a-mano.ts";
import { type Anno, colPasso, LENTO, misura, PROVE, studio, USCITE } from "../ricerca/tua.ts";
import { INGRESSI as ENTRATE_STUDIO, testoRegole, USCITE_DINAMICHE } from "../ricerca/candidate.ts";
import { type Azione, completa, M, operazione, vuota } from "../ricerca/venti.ts";
import { ambienteDi, dirBarreOggi, dirEventi } from "../src/percorsi.ts";
import { type DeskPiattaforma, Piattaforma } from "../src/piattaforma.ts";
import { leggiRegole } from "../src/regole.ts";
import { conRegole } from "../src/strategia.ts";
import { esamina } from "../src/tecnico.ts";
import { alle, cartellaNuova, GIORNO, REGOLE_PROVA } from "./aiuti.ts";

const MIN = 60_000;
const barra = (t: number, o: number, h: number, l: number, c: number) => [t * MIN, o, h, l, c, 100];
const long: Chiusa = { verso: "long", quantita: 10, entrata: 100, uscita: 100.5, alle: 5 * MIN, stop: 98, obiettivo: null };

test("dopo la tua chiusura la regola va avanti: stop, salto peggiore, obiettivo, ora di chiusura", () => {
  const ferme = [barra(4, 100, 100, 90, 100), barra(5, 100.5, 101, 100, 101), barra(6, 101, 103, 101, 102)];
  // la barra di prima della chiusura non conta, anche se toccava lo stop
  expect(regola(long, ferme, 60 * MIN)).toBe(102);
  expect(regola(long, [...ferme, barra(7, 102, 102, 97, 97)], 60 * MIN)).toBe(98);
  expect(regola(long, [...ferme, barra(7, 96, 97, 95, 96)], 60 * MIN)).toBe(96);
  expect(regola({ ...long, obiettivo: 102.5 }, ferme, 60 * MIN)).toBe(102.5);
  expect(regola(long, [...ferme, barra(8, 101.7, 109, 90, 109)], 8 * MIN)).toBe(101.7);
  expect(regola({ ...long, verso: "short", stop: 102 }, ferme, 60 * MIN)).toBe(102);
  expect(regola(long, ferme.slice(0, 1), 60 * MIN)).toBeNull();
});
test("il punto: stessi costi per tutti e due, e il verso dello short", () => {
  const x = punto("2026-12-28", "AAA", long, 102);
  expect([x.tuo, x.suo]).toEqual([expect.closeTo(5 - 0.5, 9), expect.closeTo(20 - 0.5, 9)]);
  expect(x.scarto).toBeCloseTo(-0.015, 9);
  expect(punto("2026-12-28", "AAA", { ...long, verso: "short" }, 98).suo).toBeCloseTo(20 - 0.7, 9);
});
test("sotto le cento operazioni non si dà ragione a nessuno; sopra, solo con forza 2", () => {
  const tanti = (n: number, scarto: number) => Array.from({ length: n }, (_, i) => ({ giorno: "2026-12-28", titolo: "AAA", tuo: 1, suo: 0, scarto: scarto + (i % 2 ? 0.001 : -0.001) }));
  expect(testo(tanti(7, 0.01), [])).toContain("Troppo presto per dire chi è più bravo: servono almeno 100 operazioni, ne mancano 93");
  expect(testo(tanti(120, 0.01), [])).toContain("La tua uscita è meglio");
  expect(testo(tanti(120, -0.01), [])).toContain("La regola esce meglio di te");
  expect(testo(tanti(120, 0), [])).toContain("vi equivalete");
});
test("dal registro vero del desk: prima della chiusura aspetta, dopo conta; le uscite dello stop non c'entrano", () => {
  const radice = cartellaNuova();
  const d: DeskPiattaforma = { id: "nasdaq", nome: "Nasdaq", valuta: "$", casa: join(radice, "n"), barre: join(radice, "b"), regole: join(radice, "R.md") };
  mkdirSync(d.casa, { recursive: true });
  writeFileSync(d.regole, REGOLE_PROVA);
  const prova = ambienteDi("replay", "automatica", d.casa);
  mkdirSync(dirEventi(prova), { recursive: true });
  mkdirSync(dirBarreOggi(prova), { recursive: true });
  const ev = (ora: string, tipo: string, titolo: string | null, dati: object) => JSON.stringify({ ts: new Date(alle(GIORNO, ora)).toISOString(), ruolo: titolo ? "esecutore" : "sistema", tipo, titolo, testo: "", dati });
  const mov = (ora: string, titolo: string, prezzo: number, risultato: number | null, motivo: string) =>
    ev(ora, "registrata", titolo, { idGiro: `${titolo}-${ora}`, stop: 98, movimento: { idOperazione: `${titolo}-${ora}`, ts: alle(GIORNO, ora), titolo, lato: risultato === null ? "compra" : "vendi", quantita: 5, prezzo, importo: prezzo * 5, risultato, regola: "gradino", motivo } });
  writeFileSync(join(dirEventi(prova), `${GIORNO}.jsonl`), [ev("09:30", "giornata", null, { saldo: 10000, posizioni: [], titoli: ["ALFA", "BETA"], fuso: "America/New_York", apertura: "09:35", chiusura: "15:45" }), mov("10:00", "ALFA", 100, null, "ingresso"), mov("10:00", "BETA", 100, null, "ingresso"), mov("10:20", "ALFA", 101, 5, "a_mano"), mov("10:30", "BETA", 98, -10, "stop"), ""].join("\n"));
  const barre: object[] = [];
  for (let t = alle(GIORNO, "09:30"); t <= alle(GIORNO, "15:59"); t += MIN) { const p = t < alle(GIORNO, "10:15") ? 100 : t < alle(GIORNO, "11:00") ? 101 : 103; barre.push({ t, o: p, h: p, l: p, c: p, v: 100 }); }
  for (const titolo of ["ALFA", "BETA"]) writeFileSync(join(dirBarreOggi(prova), `${titolo}.json`), JSON.stringify({ titolo, giorno: GIORNO, barre }));
  const quando = (ora: string) => segnapunti(new Piattaforma([d], () => alle(GIORNO, ora), "America/New_York"), alle(GIORNO, ora));
  expect(quando("12:00")).toContain("Ancora da contare: ALFA");
  const dopo = quando("16:10");
  expect(dopo).toContain("Hai fatto meglio tu 0 volte su 1");
  expect(dopo).toMatch(/ALFA\s+\+4,75 \$\s+\+14,75 \$\s+meglio la regola/);
  expect(dopo).not.toContain("BETA");
});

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
test("la tua uscita: lo scatto si incassa, se no dopo 45 minuti si chiude; il desk aspetta la sera", () => {
  const esce = (a: Azione, n: number) => operazione(a, 0, M, { m: 30, t: 0, verso: 1 }, USCITE[n]!.stop!, 0)!;
  expect(esce(azione({ 0: 100, 35: 102 }), 0)).toEqual({ netto: 0.015, fine: "traguardo" });
  const lenta = azione({ 0: 100, 60: 100.2, 75: 100.25, 76: 101, 200: 104 });
  // si entra al 31: 45 minuti dopo è l'apertura del 76, prima che salga
  expect(esce(lenta, 0).netto).toBeCloseTo(0.0025, 6);
  expect(esce(lenta, 3).netto).toBeCloseTo(0.04, 6);
  expect(esce(azione({ 0: 100, 40: 99.5 }), 2)).toEqual({ netto: expect.closeTo(-0.004, 6), fine: "stop" });
  expect(esce(azione({ 0: 100, 40: 99.5 }), 0).netto).toBeCloseTo(-0.005, 6);
});
test("il passo: percentuale divisa per i minuti; lo scatto si incassa, chi è lento esce, chi va forte resta", () => {
  const esce = (a: Azione, grazia: number, verso: 1 | -1 = 1) => colPasso(a, 0, M, { m: 30, t: 0, verso }, { grazia }, 0)!.netto;
  // +1,2% in 5 minuti: 0,24% al minuto, si esce al minuto dopo
  expect(esce(azione({ 0: 100, 35: 101.2, 36: 101.5, 200: 90 }), 10)).toBeCloseTo(0.012, 6);
  // fermo: dopo 10 minuti il passo è zero
  expect(esce(azione({ 0: 100, 41: 100.05, 300: 103 }), 10)).toBeCloseTo(0, 6);
  // sotto di poco: esce lo stesso, senza aspettare lo stop
  expect(esce(azione({ 0: 100, 33: 99.7, 300: 97 }), 20)).toBeCloseTo(-0.003, 6);
  // sale piano ma abbastanza (0,03% al minuto): resta, finché il passo non scende sotto lo 0,01%
  const costante: Record<number, number> = { 0: 100 };
  for (let m = 31; m <= 60; m++) costante[m] = 100 + (m - 30) * 0.03;
  const x = esce(azione(costante), 10);
  expect(x).toBeCloseTo(0.009, 6);
  expect(0.009 / 89).toBeGreaterThan(LENTO);
  // short, e lo stop del desk al 2% resta
  expect(esce(azione({ 0: 100, 35: 98.8 }), 10, -1)).toBeCloseTo(0.012, 6);
  expect(esce(azione({ 0: 100, 32: 97 }), 40)).toBeCloseTo(-0.02, 6);
});
test("il desk dal vivo esce nello stesso minuto e allo stesso prezzo della prova sul passato, long e short", () => {
  let seme = 7;
  const caso = () => (seme = (seme * 48271) % 2147483647) / 2147483647;
  const inizio = alle(GIORNO, "09:30");
  const viste = new Set<string>();
  for (let giro = 0; giro < 24; giro++) {
    const [verso, forte] = [giro % 2 ? (-1 as const) : (1 as const), giro % 3 === 0 ? 0.004 : 0.0009];
    const a = vuota(1);
    let p = 100;
    for (let m = 0; m < M; m++) {
      const c = p * (1 + (caso() - 0.5) * forte + (giro % 4 === 0 ? verso * 0.0005 : 0));
      [a.o[m], a.c[m], a.h[m], a.l[m]] = [p, c, Math.max(p, c), Math.min(p, c)];
      p = c;
    }
    completa(a);
    const u = USCITE_DINAMICHE[giro % 3]!;
    const regole = leggiRegole(conRegole(REGOLE_PROVA, testoRegole(ENTRATE_STUDIO.find((i) => i.nome === "segue-1.5-dopo-30")!, u, "insieme")));
    const regola = regole.regole.find((r) => (r.verso === "short") === (verso < 0))!;
    const [entra, prezzo] = [31, a.o[31]!];
    const posizione = { titolo: "ALFA", quantita: 10, prezzoCarico: prezzo, verso: verso < 0 ? ("short" as const) : ("long" as const), stop: prezzo * (1 - verso * 0.02), obiettivo: null, regola: regola.nome, apertaAlle: inizio + entra * MIN, idOperazione: "x" };
    const barre = Array.from({ length: M }, (_, m) => ({ t: inizio + m * MIN, o: a.o[m]!, h: a.h[m]!, l: a.l[m]!, c: a.c[m]!, v: 1000 }));
    let esce = a.f[M - 1]!;
    let motivo = "sera";
    for (let m = entra; m < M - 1; m++) {
      const e = esamina("ALFA", barre.slice(0, m + 1), regole, new Date(inizio + (m + 1) * MIN + 1000), posizione).uscita;
      if (!e) continue;
      [esce, motivo] = [e.motivo === "stop" ? posizione.stop : a.o[m + 1]!, e.motivo];
      break;
    }
    viste.add(motivo);
    expect(colPasso(a, 0, M, { m: 30, t: 0, verso }, { grazia: Number(u.codice.slice(1)) }, 0)!.netto).toBeCloseTo(verso * (esce / prezzo - 1), 5);
  }
  expect(viste.has("regola")).toBe(true);
});
test("la tua uscita: la verifica si apre solo se paga negli anni vecchi", () => {
  const anni = (prima: number): Anno[] =>
    Array.from({ length: 20 }, (_, y) => {
      const giorni = Array.from({ length: 40 }, (_, i) => `${2004 + y}-03-${String(1 + (i % 28)).padStart(2, "0")}`);
      const conti = new Float64Array(40 * PROVE.length * 5);
      giorni.forEach((_, g) => PROVE.forEach((_, n) => { const x = (n === 4 ? prima : -0.0007) + (g % 2 ? 0.0002 : -0.0002); [10, 10 * x, 10 * (x + 0.0005), 5, 5 * 0.003].forEach((v, k) => (conti[(g * PROVE.length + n) * 5 + k] = v)); }));
      return { giorni, conti };
    });
  expect(studio(anni(0.0005)).buone).toEqual([4]);
  const male = studio(anni(-0.0006));
  expect(male.buone).toEqual([]);
  expect(male.testo).toContain("Meglio la tua, di +0,010%");
  expect(male.testo).not.toContain("LA VERIFICA");
  expect(misura(anni(0.0005), 4, () => true)).toMatchObject({ q: 8000, vinte: 0.5, bene: expect.closeTo(0.003, 9) });
});
