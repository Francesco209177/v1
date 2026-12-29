// La strategia dinamica di Milano e della Germania: le parole nuove delle regole, il desk che la esegue, e le due prove sul passato.
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as europa from "../ricerca/dinamica-europa.ts";
import * as minuti from "../ricerca/dinamica-minuti.ts";
import { momenti } from "../ricerca/momenti.ts";
import * as perche from "../ricerca/dinamica-perche.ts";
import type { Seduta, Vista } from "../ricerca/germania.ts";
import { DINAMICA_SCELTA, NUMERI, paniere, usaDinamica } from "../src/dinamica.ts";
import { leggiEspressione, Valutatore } from "../src/espressioni.ts";
import { metti, rimettiPrima, sceltaDi } from "../src/strategia.ts";
import { esamina } from "../src/tecnico.ts";
import type { Barra } from "../src/tipi.ts";
import { banco, cartellaNuova, procedi, REGOLE_PROVA } from "./aiuti.ts";

const MIN = 60_000;
const [IERI, OGGI] = [Date.parse("2026-03-02T08:00:00Z"), Date.parse("2026-03-03T08:00:00Z")]; // le 09:00 di Milano
const titoli = ["ALFA", "BETA", "GAMMA", "DELTA", "EPSILON", "ZETA"];
const base = REGOLE_PROVA.replace("- ALFA\n- BETA", titoli.map((t) => `- ${t}`).join("\n"))
  .replace("capitale simulato: 10000", "capitale simulato: 3000")
  .replace("borsa: NYSE", "borsa: MILANO").replace("note del mattino: 09:00", "note del mattino: 08:30")
  .replace("apertura: 09:35", "apertura: 09:00").replace("chiusura: 15:45", "chiusura: 17:15");
const sabato = new Date("2026-12-19T10:00:00Z");
function profilo() {
  const casa = cartellaNuova(), file = join(casa, "REGOLE.md");
  writeFileSync(file, base);
  const { lette } = metti(file, casa, DINAMICA_SCELTA, sabato);
  return { casa, file, lette, testo: readFileSync(file, "utf8") };
}
/** Una giornata: il prezzo di chiusura di ogni minuto e il volume; undefined dove nessuno scambia. */
function barre(da: number, quante: number, p: (m: number) => number | undefined, v: (m: number) => number = () => 100): Barra[] {
  const out: Barra[] = [];
  let prima = p(0) ?? 100;
  for (let m = 0; m < quante; m++) {
    const c = p(m);
    if (c === undefined) continue;
    out.push({ t: da + m * MIN, o: prima, h: Math.max(prima, c), l: Math.min(prima, c), c, v: v(m) });
    prima = c;
  }
  return out;
}
const ieri = (p = 100) => barre(IERI, 495, () => p);

test("ampiezza, variazione e volume_relativo guardano i minuti veri di oggi, mai quelli di ieri", () => {
  const bb = [...ieri(90), ...barre(OGGI, 10, (m) => (m > 6 ? 101 : [100, 100.2, undefined, undefined, 100.5, 100.4, 100.9][m]), (m) => (m === 6 ? 300 : 100))];
  const v = new Valutatore({ barre: bb, giorni: bb.map((b) => (b.t < OGGI ? "ieri" : "oggi")) });
  const vale = (x: string, m: number) => v.numero(leggiEspressione(x), bb.findIndex((b) => b.t === OGGI + m * MIN));
  // al minuto 4 la giornata ha cinque minuti: dal minimo di 100 al massimo di 100,5
  expect(vale("ampiezza(5)", 4)).toBeCloseTo(0.5 / 100.5, 9);
  expect(vale("ampiezza(5)", 1)).toBeNull();
  expect(vale("ampiezza(3)", 6)).toBeCloseTo((100.9 - 100.2) / 100.9, 9);
  expect(vale("variazione(5)", 4)).toBeNull();
  expect(vale("variazione(5)", 6)).toBeCloseTo(100.9 / 100.2 - 1, 9);
  // il prezzo di cinque minuti prima manca: vale l'ultimo conosciuto
  expect(vale("variazione(3)", 6)).toBeCloseTo(100.9 / 100.2 - 1, 9);
  // tre scambi negli ultimi cinque minuti (100 + 100 + 300) contro i 500 di ieri alla stessa ora
  expect(vale("volume_relativo(5)", 6)).toBeCloseTo(1, 9);
  expect(vale("paniere(3)", 6)).toBeNull();
  expect(new Valutatore({ barre: bb.slice(495), giorni: bb.slice(495).map(() => "oggi") }).numero(leggiEspressione("volume_relativo(5)"), 6)).toBeNull();
});
test("la giornata più vecchia, se arriva tagliata, non abbassa il volume solito", () => {
  const due = [...barre(IERI - 86_400_000, 495, () => 90), ...ieri(90), ...barre(OGGI, 10, () => 100)];
  const vale = (bb: Barra[]) => new Valutatore({ barre: bb, giorni: bb.map((b) => new Date(b.t).toISOString().slice(0, 10)) }).numero(leggiEspressione("volume_relativo(5)"), bb.length - 1);
  expect(vale(due)).toBeCloseTo(1, 9);
  // della prima restano solo gli ultimi minuti
  expect(vale(due.slice(480))).toBeCloseTo(1, 9);
});
test("il paniere è la media delle azioni, e tace se di troppe non si sa il prezzo", () => {
  const su = barre(OGGI, 10, (m) => 100 + m * 0.1);
  const ferma = barre(OGGI, 10, (m) => (m < 3 ? 50 : undefined));
  const p = paniere([su, ferma], OGGI);
  expect(p(OGGI + 9 * MIN, 3)).toBeCloseTo((100.9 / 100.6 - 1) / 2, 9);
  expect(p(OGGI + MIN, 3)).toBeNull();
  expect(paniere([su, [], []], OGGI)(OGGI + 9 * MIN, 3)).toBeNull();
  // le barre di ieri non contano
  expect(paniere([[...ieri(), ...su.slice(0, 2)]], OGGI)(OGGI + MIN, 3)).toBeNull();
});
test("si mette solo su Milano e Germania, a desk fermo, coi suoi limiti; e si torna indietro", () => {
  const { casa, file, lette, testo } = profilo();
  expect(usaDinamica(lette)).toBe(true);
  expect(lette.limiti).toMatchObject({ capitale: 3000, posizioniAperte: 4, operazioniGiorno: 200, pesoPosizione: { valore: 0.1, percento: true } });
  expect(lette.regole.map((r) => [r.verso, r.testo.stop, r.testo.obiettivo])).toEqual([["long", "chiusura * 0.996", "chiusura * 1.002"], ["short", "chiusura * 1.004", "chiusura * 0.998"]]);
  expect(lette.regole[0]!.testo.ingresso).toContain("chiusura_ieri * 1.0075");
  expect(lette.regole[1]!.testo.ingresso).toContain("chiusura_ieri * 0.9925");
  expect(sceltaDi(testo)).toEqual({ ...DINAMICA_SCELTA });
  rimettiPrima(file, casa);
  expect(readFileSync(file, "utf8")).toBe(base);
  expect(() => metti(file, casa, DINAMICA_SCELTA, new Date("2026-12-14T10:00:00Z"))).toThrow("fuori orario");
  writeFileSync(file, base.replace("borsa: MILANO", "borsa: NASDAQ"));
  expect(() => metti(file, casa, DINAMICA_SCELTA, sabato)).toThrow("solo per Milano e la Germania");
});

/** Sale dell'1% entro il minuto 20, poi ogni azione scatta di quanto si dice; il volume triplica allo scatto. */
const scatta = (quanto: number, dal = 30) => barre(OGGI, 60, (m) => (m < 20 ? 100 + m * 0.05 : m < dal ? 101 : 101 * (1 + (quanto * Math.min(5, m - dal + 1)) / 5)), (m) => (m >= dal ? 400 : 100));
test("il segnale: oltre lo 0,75% da ieri, 0,5% in 5 minuti nello stesso verso, e il volume", () => {
  const { lette } = profilo();
  const a = (bb: Barra[], m: number) => esamina("ALFA", [...ieri(), ...bb].filter((b) => b.t <= OGGI + m * MIN), lette, new Date(OGGI + (m + 1) * MIN + 1000), null).ingressi;
  const [s] = a(scatta(0.01), 34);
  expect(s).toMatchObject({ regola: "dinamica-long", minuto: OGGI + 34 * MIN });
  expect([s!.stop, s!.obiettivo]).toEqual([expect.closeTo(s!.prezzo * 0.996, 9), expect.closeTo(s!.prezzo * 1.002, 9)]);
  expect(s!.priorita).toBeCloseTo(1.01 / 102.01, 6);
  // resta vero anche il minuto dopo: chi è appena uscito può rientrare
  expect(a(scatta(0.01), 35)).toHaveLength(1);
  expect(a(scatta(0.003), 34)).toEqual([]);
  expect(a(scatta(0.01).map((b) => ({ ...b, v: 100 })), 34)).toEqual([]);
  // va giù, ma da ieri è ancora sopra: né long né short
  expect(a(scatta(-0.008), 34)).toEqual([]);
  expect(a(scatta(-0.02), 34)[0]).toMatchObject({ regola: "dinamica-short", verso: "short" });
  // dalle 17:00 non si entra più
  const tardi = (dal: number) => barre(OGGI, 490, (m) => (m < 20 ? 100 + m * 0.05 : m < dal ? 101 : 101 * (1 + 0.002 * Math.min(5, m - dal + 1))), (m) => (m >= dal ? 400 : 100));
  expect(a(tardi(475), 479)).toHaveLength(1);
  expect(a(tardi(476), 480)).toEqual([]);
});
test("il desk: i posti vanno a chi si è mosso di più, chi costa troppo si salta, e un mercato contro fa uscire", async () => {
  const b = banco({ regole: profilo().testo });
  const quanto: Record<string, number> = { ALFA: 0.006, BETA: 0.012, GAMMA: 0.009, DELTA: 0.02, EPSILON: 0.007, ZETA: 0.011 };
  // ZETA costa 400 e rotti: più dei 300 € di un posto
  const giornate = Object.fromEntries(titoli.map((t) => [t, [...ieri(), ...scatta(quanto[t]!)].map((x) => (t === "ZETA" ? { ...x, o: x.o * 4, h: x.h * 4, l: x.l * 4, c: x.c * 4 } : x))]));
  b.fonte.barre = async (titolo, adesso) => giornate[titolo]!.filter((x) => x.t + MIN <= +adesso);
  b.orologio.imposta(OGGI + 35 * MIN);
  await b.giro();
  expect(b.eventi("tecnico", "segnale").map((e) => e.titolo)).toEqual(["DELTA", "BETA", "GAMMA", "EPSILON"]);
  expect(b.eventi("controllore", "troppo_caro").map((e) => e.titolo)).toEqual(["ZETA"]);
  // i posti sono pieni: ALFA non è un rifiuto, semplicemente non si guarda
  await b.giro();
  expect(b.eventi("controllore", "rifiuto")).toEqual([]);
  await procedi(b);
  expect((await b.movimenti()).length).toBeGreaterThan(0);
  const [aperta] = await b.esecutore.posizioni();
  expect(aperta!.quantita * aperta!.prezzoCarico).toBeLessThanOrEqual(300);
  // la borsa scende dello 0,13% in tre minuti, l'azione aperta quasi niente: si esce per il mercato
  for (const t of titoli) {
    const ultimo = giornate[t]!.find((x) => x.t === OGGI + 34 * MIN)!.c;
    giornate[t] = giornate[t]!.filter((x) => x.t <= OGGI + 34 * MIN);
    for (let k = 1; k <= 3; k++) {
      const c = ultimo * (1 - (t === aperta!.titolo ? 0.0002 : 0.0005) * k);
      giornate[t]!.push({ t: OGGI + (34 + k) * MIN, o: c, h: c, l: c, c, v: 100 });
    }
  }
  b.orologio.imposta(OGGI + 38 * MIN);
  await b.giro();
  expect(b.eventi("tecnico", "segnale_uscita").map((e) => [e.titolo, e.dati?.motivo])).toEqual([[aperta!.titolo, "regola"]]);
});

test("una proposta ancora in attesa non si ripete, e non toglie il posto alle altre", async () => {
  const b = banco({ regole: profilo().testo });
  const quanto: Record<string, number> = { ALFA: 0.02, BETA: 0.012 };
  const giornate = Object.fromEntries(titoli.map((t) => [t, [...ieri(), ...(t === "ALFA" ? scatta(0.02) : t === "BETA" ? scatta(quanto.BETA!, 32) : barre(OGGI, 60, () => 100))]]));
  b.fonte.barre = async (titolo, adesso) => giornate[titolo]!.filter((x) => x.t + MIN <= +adesso);
  for (const m of [33, 34, 35, 36, 37]) {
    b.orologio.imposta(OGGI + m * MIN);
    await b.desk.minuto();
  }
  expect(b.eventi("tecnico", "segnale").map((e) => e.titolo)).toEqual(["ALFA", "BETA"]);
  expect(b.eventi("controllore", "rifiuto")).toEqual([]);
});

test("la prova sui minuti salvati dà gli stessi segnali e le stesse uscite del desk", () => {
  const { lette } = profilo();
  let seme = 11;
  const caso = () => (seme = (seme * 48271) % 2147483647) / 2147483647;
  const nomi = Array.from({ length: 12 }, (_, i) => `T${i}`);
  const tutte = new Map(nomi.map((t) => {
    let p = 40 + caso() * 100;
    const giorno = (da: number) => {
      p *= 1 + (caso() - 0.5) * 0.03;
      return barre(da, 495, () => { p *= 1 + (caso() - 0.5) * 0.007; return caso() < 0.08 ? undefined : p; }, () => Math.round(50 + caso() * 400));
    };
    return [t, [...giorno(IERI - 86_400_000 * 3), ...giorno(IERI), ...giorno(OGGI)]] as const;
  }));
  const ss = nomi.map((t) => minuti.sedute(t, tutte.get(t)!, "Europe/Rome", 540, 1035).get("2026-03-03")!);
  const mio = paniere([...tutte.values()], OGGI - 60 * MIN);
  let trovati = 0;
  for (let m = 6; m < 495; m += 3) {
    const v = mio(OGGI + m * MIN, 3);
    if (v === null) expect(minuti.mercato(ss, m)).toBeNull();
    else expect(minuti.mercato(ss, m)).toBeCloseTo(v, 12);
    nomi.forEach((t, i) => {
      const suo = esamina(t, tutte.get(t)!.filter((b) => b.t <= OGGI + m * MIN), lette, new Date(OGGI + (m + 1) * MIN + 1000), null).ingressi[0];
      const x = minuti.segnale(ss[i]!, m);
      expect(x ? [x.verso, x.prezzo] : null).toEqual(suo ? [suo.verso === "short" ? -1 : 1, suo.prezzo] : null);
      if (x) expect(x.mossa).toBeCloseTo(suo!.priorita!, 12);
      trovati += x ? 1 : 0;
    });
  }
  expect(trovati).toBeGreaterThan(20);
  const giri = minuti.giornata(ss, 495);
  expect(new Set(giri.map((g) => g.motivo)).size).toBeGreaterThan(2);
  for (const g of giri.slice(0, 40)) {
    const regola = lette.regole.find((r) => (r.verso === "short") === g.verso < 0)!;
    const pos = { titolo: g.titolo, quantita: 1, prezzoCarico: g.prezzo, verso: g.verso < 0 ? ("short" as const) : ("long" as const), stop: g.prezzo * (1 - g.verso * NUMERI.perdita), obiettivo: g.prezzo * (1 + g.verso * NUMERI.guadagno), regola: regola.nome, apertaAlle: OGGI + (g.entra + 1) * MIN, idOperazione: "x" };
    let uscita: [number, string, number] | null = null;
    for (let m = g.entra + 1; m < 495 && !uscita; m++) {
      const e = esamina(g.titolo, tutte.get(g.titolo)!.filter((b) => b.t <= OGGI + m * MIN), lette, new Date(OGGI + (m + 1) * MIN + 1000), pos, mio).uscita;
      if (e) uscita = [m, e.motivo, e.prezzo];
    }
    if (g.motivo === "sera") expect(uscita).toBeNull();
    else expect([g.esce, g.motivo === "tempo" || g.motivo === "mercato" ? "regola" : g.motivo, g.lordo]).toEqual([uscita![0], uscita![1], expect.closeTo(g.verso * (uscita![2] / g.prezzo - 1), 9)]);
  }
  // mai più di quattro insieme
  for (let m = 0; m < 495; m++) expect(giri.filter((g) => g.entra <= m && g.esce > m).length).toBeLessThanOrEqual(4);
  expect(minuti.testo("Milano", [{ giorno: "2026-03-03", giri }])).toContain("03/03");
  const mm = minuti.attimi(ss, giri, 495);
  expect(mm.fine).toBeCloseTo(300 * giri.reduce((s, g) => s + g.lordo - 0.001, 0), 6);
  expect(mm.lordo.euro).toBeGreaterThanOrEqual(mm.netto.euro);
  expect(mm.netto.euro).toBeGreaterThanOrEqual(Math.max(0, mm.fine) - 1e-9);
});

test("i momenti della giornata: il punto più alto, quando, e andare a casa lì", () => {
  // la prima sale fino al 3% all'istante 5 e poi torna a zero; la seconda perde il 4% dall'istante 8
  const prima = { da: 1, a: 7, lordo: 0, vale: (t: number) => [0, 0, 0.01, 0.015, 0.02, 0.03, 0.01][t]! };
  const seconda = { da: 8, a: 10, lordo: -0.04, vale: () => -0.02 };
  const m = momenti([prima, seconda], 12);
  expect(m.lordo).toEqual({ euro: expect.closeTo(9, 9), t: 5 });
  expect(m.netto).toEqual({ euro: expect.closeTo(8.7, 9), t: 5 });
  expect(m.fine).toBeCloseTo(-0.3 - 12.3, 9);
  // il traguardo di 6 € netti si tocca all'istante 5: 9 − 0,30
  expect(m.casa).toBeCloseTo(8.7, 9);
  const giu = momenti([seconda], 12);
  expect(giu).toMatchObject({ lordo: { euro: 0, t: null }, netto: { euro: 0, t: null }, casa: expect.closeTo(-12.3, 9), casaDue: expect.closeTo(-6.3, 9) });
  expect(minuti.testoMomenti([{ giorno: "2026-12-16", momenti: m }], 540)).toContain("+8,70 € alle 09:06");
});

/** Una seduta da 102 barre di 5 minuti: ferma a 100, tranne dove si dice. */
function cinque(diverse: Record<number, [number, number, number, number, number?]> = {}): Seduta {
  const s = { o: new Float32Array(102), h: new Float32Array(102), l: new Float32Array(102), c: new Float32Array(102), v: new Float32Array(102) };
  let p = 100;
  for (let k = 0; k < 102; k++) {
    const x = diverse[k];
    [s.o[k], s.h[k], s.l[k], s.c[k], s.v[k]] = x ? [x[0], x[1], x[2], x[3], x[4] ?? 100] : [p, p, p, p, 100];
    p = s.c[k]!;
  }
  return s as Seduta;
}
const vista = (titolo: string, s: Seduta, ieriSera = 100): Vista => ({ titolo, s, ieri: ieriSera, prima: null, allora: null, passate: Array.from({ length: 28 }, () => ({ s: cinque(), f: 1 })) });
test("sei anni di Germania: segnale, uscite prudenti e generose, e il verdetto", () => {
  const sale = { 10: [100, 101, 100, 101, 200] as [number, number, number, number, number] };
  expect(europa.segnale(vista("A", cinque(sale)), 10)).toMatchObject({ verso: 1, mossa: expect.closeTo(1 / 101, 6) });
  expect(europa.segnale(vista("A", cinque({ 10: [100, 101, 100, 101, 120] })), 10)).toBeNull();
  expect(europa.segnale(vista("A", cinque(sale), 100.5), 10)).toBeNull();
  const niente = new Array(99).fill(0);
  // la barra dopo tocca tutti e due: 101,202 e 100,596
  const s = cinque({ ...sale, 11: [101, 101.5, 100.5, 101, 100] });
  expect(europa.esito(s, 1, 11, niente, false)).toMatchObject({ a: 11, fine: "stop", lordo: expect.closeTo(-0.004, 6) });
  expect(europa.esito(s, 1, 11, niente, true)).toMatchObject({ a: 11, fine: "obiettivo", lordo: expect.closeTo(0.002, 6) });
  expect(europa.esito(cinque(sale), 1, 11, niente, false)).toMatchObject({ a: 15, fine: "tempo", lordo: 0 });
  const contro = niente.map((_, k) => (k === 12 ? -0.0011 : 0));
  expect(europa.esito(cinque(sale), 1, 11, contro, false)).toMatchObject({ a: 13, fine: "mercato" });
  expect(europa.esito(cinque(sale), -1, 11, contro, false)).toMatchObject({ a: 15, fine: "tempo" });
  // sei azioni pronte, quattro posti: le più mosse
  const vv = [0.8, 1.2, 0.9, 2, 1.1, 1.5].map((x, i) => vista(`T${i}`, cinque({ 10: [100, 100 + x, 100, 100 + x, 300] })));
  const g = europa.giornata([...vv, ...Array.from({ length: 10 }, (_, i) => vista(`F${i}`, cinque()))], false);
  expect(g.slice(0, 4).map((x) => x.titolo)).toEqual(["T3", "T5", "T1", "T4"]);
  const gg = (lordo: number) => Array.from({ length: 600 }, (_, i) => { const giro = [{ titolo: "A", verso: 1 as const, da: 1, a: 2, lordo: lordo + (i % 2 ? 0.0002 : -0.0002), fine: "obiettivo" as const }]; return { giorno: `${2020 + Math.floor(i / 100)}-03-${String(1 + (i % 28)).padStart(2, "0")}`, prudente: giro, generoso: giro, caso: giro }; });
  expect(europa.testo(gg(0.0015)).verdetto).toBe("REGGE");
  expect(europa.testo(gg(0.0005)).verdetto).toBe("NON REGGE");
  expect(europa.testo(gg(0.0005)).testo).toContain("bisogna vincerne 83 su 100");
});

test("perché poche operazioni: ogni condizione conta le volte, una dopo l'altra", () => {
  const seduta = (t: string, bb: Barra[]) => minuti.sedute(t, [...ieri(), ...bb], "Europe/Rome", 540, 1035).get("2026-03-03")!;
  const caro = scatta(0.01).map((x) => ({ ...x, o: x.o * 4, h: x.h * 4, l: x.l * 4, c: x.c * 4 }));
  const cara = minuti.sedute("CARA", [...ieri(400), ...caro], "Europe/Rome", 540, 1035).get("2026-03-03")!;
  // scatta e ha volume; scatta senza volume; non scatta; costa troppo
  const ss = [seduta("A", scatta(0.01)), seduta("B", scatta(0.01).map((x) => ({ ...x, v: 100 }))), seduta("C", scatta(0.001)), cara];
  const { volte, quali } = perche.conta(ss, 60);
  expect(volte).toEqual({ ieri: 4, mossa: 3, volume: 2, costa: 1 });
  expect([...quali.costa]).toEqual(["A"]);
  expect(perche.testo("Germania", ss, 60, 540, 1)).toContain("una seduta sola".slice(4));
});
