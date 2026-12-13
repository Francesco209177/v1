// Il report di fine giornata: rigioca i prezzi di un giorno con la strategia del desk e con tutte le voci del menu.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { INGRESSI, testoRegole, USCITE } from "../ricerca/candidate.ts";
import { istante, lunediDi } from "../src/orologio.ts";
import { ambienteDi, dirBarreOggi } from "../src/percorsi.ts";
import {
  calcolaReport,
  cartellaReport,
  type DeskReport,
  giorniConReport,
  leggiReport,
  type Numeri,
  OPERAZIONI_MINIME,
  PROVE,
  type ReportGiorno,
  type ReportPieno,
  Reports,
  salvaReport,
  sintesiReport,
  testoReport,
  ultimaSeduta,
} from "../src/report.ts";
import { leggiRegole } from "../src/regole.ts";
import { conRegole, MODI, type Scelta, type StrategiaGiorno } from "../src/strategia.ts";
import type { Barra } from "../src/tipi.ts";
import { cartellaNuova, REGOLE_PROVA } from "./aiuti.ts";

const FUSO = "America/New_York";
const TITOLI = ["ALFA", "BETA", "GAMMA", "DELTA", "EPSI", "ZETA", "ETA", "TETA"];
/** Le regole di prova con più titoli e un costo massimo che lascia comprare tutti i titoli inventati. */
const REGOLE_REPORT = REGOLE_PROVA.replace("## Titoli\n- ALFA\n- BETA", `## Titoli\n${TITOLI.map((t) => `- ${t}`).join("\n")}`).replace("costo massimo operazione: 100", "costo massimo operazione: 300");

/** Prezzi inventati ma sempre uguali: un minuto alla volta, dalle 9:30 alle 16 di New York. */
function barreInventate(giorni: string[]): Map<string, Barra[]> {
  let seme = 7;
  const caso = () => (seme = (seme * 1103515245 + 12345) % 2147483648) / 2147483648;
  const tutte = new Map<string, Barra[]>();
  for (const titolo of TITOLI) {
    let p = 20 + caso() * 60;
    const barre: Barra[] = [];
    for (const g of giorni) {
      p *= 1 + (caso() - 0.5) * 0.04;
      for (let m = 9 * 60 + 30; m < 16 * 60; m++) {
        const o = p;
        p *= 1 + (caso() - 0.5) * 0.008;
        const h = Math.max(o, p) * (1 + caso() * 0.001);
        const l = Math.min(o, p) * (1 - caso() * 0.001);
        barre.push({ t: +istante(g, m, FUSO), o: +o.toFixed(3), h: +h.toFixed(3), l: +l.toFixed(3), c: +p.toFixed(3), v: 1000 + Math.round(caso() * 5000) });
      }
    }
    tutte.set(titolo, barre);
  }
  return tutte;
}

/** Un desk finto: le barre salvate settimana per settimana, e quelle di «oggi» tenute da parte dalla prova. */
function deskConPrezzi(salvati: string[], oggi: string | null, testo = REGOLE_REPORT): DeskReport {
  const casa = cartellaNuova();
  const barre = join(casa, "barre");
  const regole = join(casa, "REGOLE.md");
  writeFileSync(regole, testo);
  const giorni = [...salvati, ...(oggi ? [oggi] : [])];
  for (const [titolo, tutte] of barreInventate(giorni)) {
    const lunedi = lunediDi(salvati[0]!);
    mkdirSync(join(barre, lunedi), { recursive: true });
    const g = (b: Barra) => new Intl.DateTimeFormat("en-CA", { timeZone: FUSO }).format(b.t);
    writeFileSync(join(barre, lunedi, `${titolo}.json`), JSON.stringify({ titolo, barre: tutte.filter((b) => salvati.includes(g(b))) }));
    if (oggi) {
      const dir = dirBarreOggi(ambienteDi("replay", "automatica", casa));
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, `${titolo}.json`), JSON.stringify({ titolo, giorno: oggi, barre: tutte.filter((b) => g(b) === oggi) }));
    }
  }
  return { id: "nasdaq", nome: "Nasdaq", valuta: "$", casa, barre, regole };
}

const indiceDi = (s: Scelta) => PROVE.findIndex((p) => p.ingresso === s.ingresso && p.uscita === s.uscita && p.modo === s.modo);

describe("Il report: il calcolo", () => {
  test("ogni voce del menu c'è una volta sola, nello stesso ordine di sempre", () => {
    expect(PROVE.length).toBe(INGRESSI.length * USCITE.length * MODI.length);
    expect(new Set(PROVE.map((p) => `${p.ingresso}|${p.uscita}|${p.modo}`)).size).toBe(PROVE.length);
    expect(PROVE.slice(0, 3)).toEqual(MODI.map((modo) => ({ ingresso: INGRESSI[0]!.nome, uscita: USCITE[0]!.codice, modo })));
  });

  test("rigioca ogni giorno con le regole e con tutte le voci: i giorni senza prezzi restano vuoti, e dentro non ci sono prezzi", () => {
    // lunedì e martedì salvati, mercoledì tenuto da parte dalla prova, giovedì senza prezzi
    const d = deskConPrezzi(["2026-03-02", "2026-03-03"], "2026-03-04");
    // fatto giovedì sera: fuori dall'orario di quei giorni
    const adesso = Date.parse("2026-03-05T23:00:00Z");
    const fatti = calcolaReport(d, ["2026-03-05", "2026-03-03", "2026-03-02", "2026-03-04", "2026-03-03"], adesso);
    expect(fatti.map((r) => r.giorno)).toEqual(["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05"]);
    expect(fatti[3]).toEqual({ v: 1, desk: "nasdaq", giorno: "2026-03-05", fatto: adesso, vuoto: "non ci sono i prezzi di quel giorno" });
    const pieni = fatti.slice(0, 3) as ReportPieno[];
    for (const r of pieni) {
      expect(r.vuoto).toBeUndefined();
      expect([r.titoli, r.tutti, r.capitale, r.posizioni]).toEqual([TITOLI.length, TITOLI.length, 10000, 2]);
      expect(r.costo).toBeGreaterThan(0);
      expect(r.prove.length).toBe(PROVE.length);
      expect(r.mercato!.saliti + r.mercato!.scesi).toBeLessThanOrEqual(TITOLI.length);
      for (const [o, v, , m] of r.prove) {
        expect(v).toBeLessThanOrEqual(o);
        expect(m).toBeGreaterThanOrEqual(0);
        if (!o) expect(m).toBe(0);
      }
      // le prove lavorano davvero: qualcuna opera, e non tutte fanno lo stesso
      expect(r.prove.filter((x) => x[0] > 0).length).toBeGreaterThan(PROVE.length / 10);
      expect(new Set(r.prove.map((x) => x[2])).size).toBeGreaterThan(10);
      // la regola di prova esce guardando il prezzo d'ingresso: qui non si rifà uguale, e lo dice
      expect(r.regole).toMatchObject({ scelta: null, nomi: ["gradino"], rifatte: false, delGiorno: false });
    }
    // il mercoledì viene dalle barre tenute da parte dalla prova
    expect(pieni[2]!.titoli).toBe(TITOLI.length);
    // nel file solo numeri di risultato: nessun titolo e nessun prezzo
    const json = JSON.stringify(fatti);
    for (const t of TITOLI) expect(json).not.toContain(t);
    // sempre lo stesso risultato sugli stessi prezzi
    expect(calcolaReport(d, ["2026-03-03"], adesso)[0]).toEqual({ ...pieni[1]!, regole: { ...pieni[1]!.regole } });
  });

  test("se le regole sono una voce del menu, rifatte da sole danno la stessa riga di quella voce", () => {
    const scelta: Scelta = { ingresso: "rottura-60", uscita: "D", modo: "insieme" };
    const ingresso = INGRESSI.find((i) => i.nome === scelta.ingresso)!;
    const uscita = USCITE.find((u) => u.codice === scelta.uscita)!;
    const testo = conRegole(REGOLE_REPORT, testoRegole(ingresso, uscita, scelta.modo));
    const d = deskConPrezzi(["2026-03-02", "2026-03-03"], null, testo);
    // fatto martedì alle 17 di New York: è ancora l'orario del desk di martedì (fino alle 16:45 più l'ora della pagella)
    const adesso = Date.parse("2026-03-03T21:00:00Z");
    const [lun, mar] = calcolaReport(d, ["2026-03-02", "2026-03-03"], adesso) as ReportPieno[];
    expect(mar!.regole).toMatchObject({ scelta, rifatte: true, delGiorno: true });
    expect(lun!.regole.delGiorno).toBe(false);
    for (const r of [lun!, mar!]) expect(r.regole.numeri).toEqual(r.prove[indiceDi(scelta)]!);
  });

  test("i report si salvano, si rileggono e si elencano; un file rovinato non si legge", () => {
    const casa = cartellaNuova();
    expect(giorniConReport(casa)).toEqual([]);
    const pieno = reportFinto("2026-03-03", () => [0, 0, 0, 0]);
    salvaReport(casa, pieno);
    salvaReport(casa, { v: 1, desk: "milano", giorno: "2026-03-02", fatto: 1, vuoto: "non ci sono i prezzi di quel giorno" });
    expect(giorniConReport(casa)).toEqual(["2026-03-02", "2026-03-03"]);
    expect(leggiReport(casa, "2026-03-03")).toEqual(pieno);
    expect(leggiReport(casa, "2026-03-04")).toBeNull();
    writeFileSync(join(cartellaReport(casa), "2026-03-04.json"), JSON.stringify({ ...pieno, giorno: "2026-03-04", prove: pieno.prove.slice(1) }));
    expect(leggiReport(casa, "2026-03-04")).toBeNull();
    writeFileSync(join(cartellaReport(casa), "2026-03-05.json"), "{ a metà");
    expect(leggiReport(casa, "2026-03-05")).toBeNull();
  });

  test("l'ultima seduta finita: oggi solo dopo la chiusura del desk, altrimenti quella prima", () => {
    const regole = leggiRegole(REGOLE_PROVA);
    // martedì 3 marzo 2026, chiusura del desk alle 15:45 di New York (20:45 UTC)
    expect(ultimaSeduta(regole, Date.parse("2026-03-03T18:00:00Z"))).toBe("2026-03-02");
    expect(ultimaSeduta(regole, Date.parse("2026-03-03T20:50:00Z"))).toBe("2026-03-02");
    expect(ultimaSeduta(regole, Date.parse("2026-03-03T20:55:00Z"))).toBe("2026-03-03");
    // domenica: il venerdì
    expect(ultimaSeduta(regole, Date.parse("2026-03-08T15:00:00Z"))).toBe("2026-03-06");
  });
});

/** Un report con le righe decise a mano: la riga i è quella di PROVE[i]. */
function reportFinto(giorno: string, riga: (i: number) => Numeri, regole: Partial<ReportPieno["regole"]> = {}): ReportPieno {
  return {
    v: 1,
    desk: "milano",
    giorno,
    fatto: Date.parse(`${giorno}T20:00:00Z`),
    titoli: 40,
    tutti: 40,
    capitale: 10000,
    posizioni: 4,
    costo: 0.4,
    mercato: { media: 0.37, saliti: 25, scesi: 15 },
    regole: { scelta: null, nomi: ["gradino"], rifatte: true, delGiorno: true, numeri: [2, 1, 3.5, 40], ...regole },
    prove: PROVE.map((_, i) => riga(i)),
  };
}

describe("Il report: la sintesi e il testo", () => {
  const A = indiceDi({ ingresso: "rottura-60", uscita: "D", modo: "insieme" });
  const B = indiceDi({ ingresso: "rottura-60", uscita: "D", modo: "long" });
  const C = indiceDi({ ingresso: INGRESSI[0]!.nome, uscita: USCITE[0]!.codice, modo: "short" });
  // tre prove che operano abbastanza, una che opera poco (non entra in classifica), le altre ferme
  const righe = (a: number, b: number, c: number) => (i: number): Numeri => (i === A ? [5, 3, a, 50] : i === B ? [3, 2, b, 30] : i === C ? [4, 1, c, 20] : i === 0 ? [1, 1, 99, 10] : [0, 0, 0, 0]);

  test("le migliori e le peggiori contano solo le prove con abbastanza operazioni; le uscite in media", () => {
    const s = sintesiReport(reportFinto("2026-03-03", righe(12, -4, -8)));
    expect([s.prove, s.operano, s.sopra]).toEqual([PROVE.length, 4, 2]);
    expect(s.migliori.map((p) => [p.ingresso, p.uscita, p.modo, p.n])).toEqual([
      ["rottura-60", "D", "insieme", 12],
      ["rottura-60", "D", "long", -4],
      [INGRESSI[0]!.nome, USCITE[0]!.codice, "short", -8],
    ]);
    expect(s.peggiori.map((p) => p.n)).toEqual([-8, -4, 12]);
    expect(s.migliori.every((p) => p.o >= OPERAZIONI_MINIME)).toBe(true);
    // l'uscita D: due prove, una sopra zero, netto medio 4, minuti pesati sulle operazioni
    expect(s.uscite.find((u) => u.codice === "D")).toEqual({ codice: "D", sopra: 1, su: 2, n: 4, m: 43 });
    expect(s.uscite).toHaveLength(USCITE.length);
    // le regole del file, rifatte quel giorno stesso
    expect(s.tua).toMatchObject({ scelta: null, come: "regole", n: 3.5, meglio: 2, su: 4 });
    expect(s.storia).toBeNull();
  });

  test("la strategia del giorno si prende dal registro: una voce del menu usa la sua riga", () => {
    const voce: StrategiaGiorno = { scelta: PROVE[B]!, nomi: ["rottura-60-long"] };
    const s = sintesiReport(reportFinto("2026-03-03", righe(12, -4, -8), { delGiorno: false }), [], () => voce);
    // confrontata solo con le voci che hanno operato: chi è stato fermo non conta
    expect(s.tua).toMatchObject({ scelta: PROVE[B], come: "menu", o: 3, n: -4, meglio: 2, su: 4 });
    // nel registro c'erano regole a mano e il report è stato fatto dopo: quelle del giorno non si possono rifare
    expect(sintesiReport(reportFinto("2026-03-03", righe(1, 2, 3), { delGiorno: false }), [], () => ({ scelta: null, nomi: ["a-mano"] })).tua).toBeNull();
    // niente registro e report fatto dopo: le regole di adesso, dette per quello che sono
    expect(sintesiReport(reportFinto("2026-03-03", righe(1, 2, 3), { delGiorno: false })).tua?.come).toBe("adesso");
  });

  test("dall'inizio dei report: le stesse prove sommate giorno per giorno", () => {
    const voce: StrategiaGiorno = { scelta: PROVE[A]!, nomi: ["x"] };
    const lun = reportFinto("2026-03-02", righe(-20, 6, 1));
    const mar = reportFinto("2026-03-03", righe(12, -4, -8));
    const altroDesk = { ...reportFinto("2026-03-01", righe(500, 0, 0)), desk: "nasdaq" };
    const dopo = reportFinto("2026-03-04", righe(500, 0, 0));
    const s = sintesiReport(mar, [dopo, altroDesk, lun, { v: 1, desk: "milano", giorno: "2026-02-27", fatto: 0, vuoto: "x" }], () => voce);
    expect(s.storia).toEqual({
      giorni: 2,
      dal: "2026-03-02",
      tua: { n: -8, meglio: 3, su: 4 },
      stessa: { scelta: PROVE[A]!, n: -8, o: 10, meglio: 3, su: 4 },
      migliori: [
        { ...PROVE[B]!, n: 2, o: 6 },
        { ...PROVE[C]!, n: -7, o: 8 },
        { ...PROVE[A]!, n: -8, o: 10 },
      ],
    });
    // il testo: la tua e la stessa strategia in tutti i giorni sono la stessa cosa, una riga sola
    const testo = testoReport("Milano", "€", s, { risultato: -3.25, chiuse: 4, vinte: 1, patrimonio: 9996.75 });
    expect(testo).toContain("Dall'inizio dei report (2 giornate, dal 2 mar):");
    expect(testo).toContain("• la tua (rottura-60 · D · long e short), rifatta: −8,00 €: hanno fatto meglio 3 delle 4 voci che hanno operato");
    expect(testo).not.toContain("in tutte le giornate");
  });

  test("il testo per Telegram: la prova, la strategia, il mercato, le altre voci, e che non è un consiglio", () => {
    const s = sintesiReport(reportFinto("2026-03-03", righe(12, -4, -8)));
    const testo = testoReport("Milano", "€", s, { risultato: 12.5, chiuse: 3, vinte: 2, patrimonio: 10012.5 });
    expect(testo.split("\n")[0]).toBe("📊 Milano · martedì 3 marzo — report di fine giornata (SIMULAZIONE)");
    expect(testo).toContain("La prova: +12,50 € · 2 vinte su 3 chiuse · patrimonio 10.012,50 €");
    expect(testo).toContain("Strategia: regole scritte a mano (gradino)");
    expect(testo).toContain("Il mercato: in media +0,37% dall'apertura alla chiusura (25 titoli saliti, 15 scesi).");
    expect(testo).toContain(`Le voci del menu sugli stessi prezzi (${PROVE.length} prove, tolti 0,40 € a operazione):`);
    expect(testo).toContain("• hanno operato 4, sopra zero 2");
    expect(testo).toContain("• la tua, rifatta allo stesso modo: +3,50 € (2 operazioni, 1 vinte): hanno fatto meglio 2 delle 4 voci che hanno operato");
    expect(testo).toContain("   rottura-60 · D · long e short: +12,00 € (5 operazioni)");
    expect(testo).toContain("Non è un consiglio: le regole le cambi solo tu.");
    expect(testo.trim().split("\n").at(-1)).toBe("Tutti i dettagli sul sito: /codice");
    // un giorno senza prezzi e senza prova
    const vuoto = testoReport("Nasdaq", "$", sintesiReport({ v: 1, desk: "nasdaq", giorno: "2026-03-03", fatto: 0, vuoto: "non ci sono i prezzi di quel giorno" }), null);
    expect(vuoto).toContain("La prova: quel giorno non ha registrato niente.");
    expect(vuoto).toContain("Le altre strategie non le posso rifare: non ci sono i prezzi di quel giorno.");
  });
});

describe("Il report nel sito: quando farlo e quando mandarlo", () => {
  function banco() {
    const casa = cartellaNuova();
    writeFileSync(join(casa, "REGOLE.md"), REGOLE_PROVA);
    const d: DeskReport = { id: "milano", nome: "Milano", valuta: "€", casa, barre: join(casa, "barre"), regole: join(casa, "REGOLE.md") };
    let adesso = Date.parse("2026-03-03T18:00:00Z");
    const chiesti: string[][] = [];
    let fallisce = false;
    let finisci: () => void = () => {};
    const righe: string[] = [];
    const r = new Reports({
      desk: [d],
      adesso: () => adesso,
      calcola: (desk, giorni) => {
        chiesti.push(giorni);
        return new Promise<void>((ok, ko) => {
          finisci = () => {
            if (fallisce) return ko(new Error("il calcolo si è fermato"));
            for (const g of giorni) salvaReport(desk.casa, reportFinto(g, (i) => (i === 0 ? [3, 2, 5, 10] : [0, 0, 0, 0])));
            ok();
          };
        });
      },
      giorniProva: () => ["2026-02-27", "2026-03-02", "2026-03-03"],
      prova: (_, giorno) => (giorno === "2026-03-03" ? { risultato: 7, chiuse: 2, vinte: 1, patrimonio: 10007 } : null),
      strategiaDi: () => undefined,
      fileMandati: join(casa, "sito", "report-mandati.json"),
      di: (riga) => righe.push(riga),
    });
    return { d, r, chiesti, righe, sposta: (t: string) => (adesso = Date.parse(t)), finisci: () => finisci(), rompi: (x: boolean) => (fallisce = x) };
  }
  const aspetta = () => new Promise((ok) => setTimeout(ok, 5));

  test("fa i report che mancano, uno alla volta, e manda su Telegram solo l'ultima seduta, una volta sola", async () => {
    const b = banco();
    // martedì pomeriggio: martedì non è ancora finito, mancano venerdì e lunedì
    expect(b.r.mancanti(b.d)).toEqual(["2026-02-27", "2026-03-02"]);
    expect(b.r.giro()).toEqual([]);
    expect(b.chiesti).toEqual([["2026-02-27", "2026-03-02"]]);
    // mentre il calcolo va, il sito non ne fa partire un altro
    expect(b.r.occupato).toBe(true);
    expect(b.r.giro()).toEqual([]);
    b.finisci();
    await aspetta();
    const [testo, ...altri] = b.r.giro();
    expect(altri).toEqual([]);
    expect(testo!.split("\n")[0]).toBe("📊 Milano · lunedì 2 marzo — report di fine giornata (SIMULAZIONE)");
    expect(testo).toContain("La prova: quel giorno non ha registrato niente.");
    expect(b.r.giro()).toEqual([]);
    expect(JSON.parse(readFileSync(join(b.d.casa, "sito", "report-mandati.json"), "utf8"))).toEqual({ milano: "2026-03-02" });
    // la sintesi per il sito, coi giorni prima
    expect(b.r.sintesi("milano", "2026-03-02")?.storia?.giorni).toBe(2);
    expect(b.r.sintesi("milano", "2026-03-03")).toBeNull();
    expect(b.r.firma()).toBe("milano:2026-02-27,2026-03-02");

    // martedì sera, dieci minuti dopo la chiusura del desk: tocca a martedì
    b.sposta("2026-03-03T20:56:00Z");
    expect(b.r.giro()).toEqual([]);
    expect(b.chiesti.at(-1)).toEqual(["2026-03-03"]);
    b.finisci();
    await aspetta();
    const [sera] = b.r.giro();
    expect(sera).toContain("📊 Milano · martedì 3 marzo");
    expect(sera).toContain("La prova: +7,00 € · 1 vinte su 2 chiuse · patrimonio 10.007,00 €");
    expect(sera).toContain("Dall'inizio dei report (3 giornate, dal 27 feb):");
    // anche dopo un riavvio del sito non lo rimanda
    expect(b.r.giro()).toEqual([]);
  });

  test("se il calcolo non riesce lo dice, e riprova dopo mezz'ora", async () => {
    const b = banco();
    b.rompi(true);
    b.r.giro();
    b.finisci();
    await aspetta();
    expect(b.r.giro()).toEqual([]);
    expect(b.righe.at(-1)).toBe("Il report di milano non è riuscito (il calcolo si è fermato): riprovo tra mezz'ora.");
    expect(b.chiesti).toHaveLength(1);
    b.sposta("2026-03-03T18:29:00Z");
    b.r.giro();
    expect(b.chiesti).toHaveLength(1);
    b.sposta("2026-03-03T18:31:00Z");
    b.rompi(false);
    b.r.giro();
    expect(b.chiesti).toHaveLength(2);
    b.finisci();
    await aspetta();
    expect(b.r.giro()).toHaveLength(1);
    expect(existsSync(join(cartellaReport(b.d.casa), "2026-03-02.json"))).toBe(true);
  });
});

/** Il tipo serve anche qui: un report vuoto ha solo il motivo. */
const _vuoto: ReportGiorno = { v: 1, desk: "x", giorno: "2026-01-01", fatto: 0, vuoto: "x" };
void _vuoto;
