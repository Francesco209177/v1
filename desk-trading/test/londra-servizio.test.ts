// Londra · D — Falsa rottura dal vivo, su dati finti: tempi, ritardi, segnali dal futuro, le due rotture, scadenze,
// stop, costi, conversioni, riavvio, conto persistente, isolamento, nessun prezzo verso il sito. Nessuna rete vera.
import { afterEach, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { istante } from "../src/orologio.ts";
import type { Barra } from "../src/tipi.ts";
import { urlLista } from "../ricerca/londra/fonti.ts";
import { andamento, apriConto, CAPITALE_INIZIALE, capitalePrima, fileConto, fileModello, leggiGiornata, registraGiornata, scriviJson } from "../src/londra/archivio.ts";
import { type BarraM, conti, quantita, STRATEGIA } from "../src/londra/d.ts";
import type { FonteLondra, SimboloValuta } from "../src/londra/fonte.ts";
import {
  aggiornaTitolo,
  barreDelGiorno,
  chiudiGiornata,
  type DatiMembro,
  dopoRiavvio,
  faiScelta,
  type Giornata,
  inizioBarra,
  type Modalita,
  nuovaGiornata,
  risultato,
  scadenze,
} from "../src/londra/giornata.ts";
import { type DipLondra, accendiLondra, ETICHETTA, prendiLucchetto, lasciaLucchetto, riavviaLondra, righeStato, ServizioLondra, spegniLondra, testoUnitaLondra, UNITA_LONDRA } from "../src/londra/servizio.ts";
import { conStoricoLondra, londraSito, testoLondraTelegram } from "../src/londra/sito.ts";
import type { Sistema } from "../src/servizio.ts";
import { partitoAlle } from "../src/lucchetto.ts";

// una giornata intera con l'orologio finto fa circa duemila giri: più dei 5 secondi di partenza
setDefaultTimeout(120_000);

const G = "2026-11-10"; // un martedì qualunque, senza revisione dell'indice
const MIN = 60_000;
const t = (m: number, giorno = G) => inizioBarra(giorno, m);
const b = (m: number, o: number, h: number, l: number, c: number, v = 500): BarraM => ({ m, o, h, l, c, v });
const ZERI = new Array(18).fill(0);

let radice = "";
let casa = "";
beforeEach(() => {
  radice = mkdtempSync(join(tmpdir(), "londra-"));
  casa = join(radice, "casa");
});
afterEach(() => rmSync(radice, { recursive: true, force: true }));

// ───────────────────────────── la giornata, a mano

/** La finestra 08:31–09:00 (massimo base+10, minimo base−10) e poi barre piatte fino a «fino», con le eccezioni. */
function serie(base: number, eccezioni: Record<number, [number, number, number, number]> = {}, fino = 495): BarraM[] {
  const x: BarraM[] = [];
  for (let m = 31; m <= fino; m++) {
    const e = eccezioni[m];
    if (e) x.push(b(m, ...e));
    else if (m <= 60) x.push(b(m, base, base + 10, base - 10, base));
    else x.push(b(m, base, base + 1, base - 1, base));
  }
  return x;
}

/** Una giornata dopo la scelta delle 09:01: 60 idonei, modello piatto, i tre scelti sono A00, A01, A02 (parità: codice). */
function pronta(modalita: Modalita = "simulazione", scala = 100, inizio = CAPITALE_INIZIALE): Giornata {
  const g = nuovaGiornata(G, inizio, t(61));
  const membri: DatiMembro[] = Array.from({ length: 60 }, (_, i) => ({ codice: `A${String(i).padStart(2, "0")}`, scala, barre: serie(1000 + i, {}, 60) }));
  faiScelta(g, membri, ZERI, t(61) + 5000, modalita, modalita === "osservazione" ? ["prova in osservazione"] : []);
  return g;
}

/** Dà al motore le barre di un titolo una alla volta, ciascuna «ritardo» ms dopo la sua chiusura. */
function scorri(g: Giornata, codice: string, barre: BarraM[], da: number, a: number, ritardo = 5000, ritardoDa?: (m: number) => number) {
  for (let m = da; m <= a; m++) {
    const r = ritardoDa ? ritardoDa(m) : ritardo;
    aggiornaTitolo(g, codice, barre.filter((x) => x.m <= m), t(m + 1) + r);
  }
}

// A00: massimo 1010, minimo 990. Rottura in alto alle 09:10 (chiude 1015 > 1010×1,002), ancora fuori alle 09:11,
// rientro alle 09:12 (1005): SHORT, decisione alla fine della barra di rientro (minuto 73).
const ROTTURA_ALTO: Record<number, [number, number, number, number]> = { 70: [1000, 1016, 999, 1015], 71: [1014, 1014, 1012, 1013], 72: [1012, 1012, 1004, 1005] };

describe("Londra · la giornata minuto per minuto", () => {
  test("la scelta: 60 idonei, i tre punteggi più alti (a pari punteggio, il codice), simulazione attiva", () => {
    const g = pronta();
    expect(g.scelta?.idonei).toBe(60);
    expect(g.titoli.map((x) => x.codice)).toEqual(["A00", "A01", "A02"]);
    expect(g.modalita).toBe("simulazione");
    expect(g.titoli[0]!.hi).toBe(1010);
    expect(g.titoli[0]!.lo).toBe(990);
  });

  test("meno di 50 idonei: dati insufficienti, niente titoli", () => {
    const g = nuovaGiornata(G, CAPITALE_INIZIALE, t(61));
    const membri: DatiMembro[] = Array.from({ length: 60 }, (_, i) => ({ codice: `A${i}`, scala: i < 49 ? 100 : null, barre: i < 55 ? serie(1000, {}, 60) : [] }));
    faiScelta(g, membri, ZERI, t(61), "simulazione", []);
    expect(g.esito).toBe("dati insufficienti");
    expect(g.fase).toBe("chiusa");
    expect(g.titoli).toEqual([]);
    expect(g.scelta?.esclusi).toEqual({ "valuta non verificata": 6, "nessuna barra": 5 });
  });

  test("rottura in alto e rientro: SHORT, approvazione 90 s dopo, entrata all'apertura di quando+2", () => {
    const g = pronta();
    scorri(g, "A00", serie(1000, ROTTURA_ALTO), 61, 80);
    const p = g.posizioni[0]!;
    expect(p.verso).toBe(-1);
    expect(p.decisione.quando).toBe(73);
    expect(p.decisione.approvazioneT).toBe(t(73) + 5000 + 90_000);
    expect(p.entrataM).toBe(75);
    expect(p.entrataT).toBe(t(75));
    expect(p.entrataT).toBeGreaterThan(p.decisione.approvazioneT); // mai retrodatare
    expect(p.p).toBe(1000);
    expect(p.q).toBe(quantita(CAPITALE_INIZIALE, 1000, 100));
    expect(p.q).toBe(190);
    expect(p.motivoIngresso).toContain("falsa rottura in alto");
  });

  test("rottura in basso e rientro: LONG", () => {
    const g = pronta();
    // A01: massimo 1011, minimo 991; chiude 985 < 991×0,998 alle 09:20, fuori fino alle 09:23, rientra alle 09:24
    const x = serie(1001, { 80: [1001, 1002, 984, 985], 81: [986, 987, 985, 986], 82: [986, 987, 985, 986], 83: [986, 987, 985, 986], 84: [990, 996, 989, 995] });
    scorri(g, "A01", x, 61, 90);
    const p = g.posizioni[0]!;
    expect(p.verso).toBe(1);
    expect(p.decisione.rottura).toBe(-1);
    expect(p.decisione.quando).toBe(85);
    expect(p.entrataM).toBe(87);
  });

  test("il margine dello 0,20% è stretto: chiudere a 1012,02 non è rottura, 1012,03 sì", () => {
    const sotto = pronta();
    scorri(sotto, "A00", serie(1000, { 70: [1000, 1013, 999, 1012.02], 71: [1005, 1006, 1004, 1005] }), 61, 80);
    expect(sotto.titoli[0]!.decisione).toBeNull();
    const sopra = pronta();
    scorri(sopra, "A00", serie(1000, { 70: [1000, 1013, 999, 1012.03], 71: [1005, 1006, 1004, 1005] }), 61, 80);
    expect(sopra.titoli[0]!.decisione?.verso).toBe(-1);
  });

  test("niente rientro entro 10 minuti: nessuna seconda possibilità", () => {
    const g = pronta();
    const fuori: Record<number, [number, number, number, number]> = {};
    for (let m = 70; m <= 81; m++) fuori[m] = [1015, 1016, 1014, 1015];
    fuori[82] = [1005, 1006, 1004, 1005]; // rientra al minuto 12: troppo tardi
    fuori[90] = [1015, 1016, 1014, 1015]; // una nuova rottura non conta
    fuori[91] = [1005, 1006, 1004, 1005];
    scorri(g, "A00", serie(1000, fuori), 61, 100);
    expect(g.titoli[0]!.stato).toBe("rientro non arrivato");
    expect(g.titoli[0]!.decisione).toBeNull();
    expect(g.posizioni).toEqual([]);
  });

  test("dopo le 11:00 niente rotture", () => {
    const g = pronta();
    scorri(g, "A00", serie(1000, { 181: [1000, 1016, 999, 1015], 182: [1005, 1006, 1004, 1005] }), 61, 190);
    expect(g.titoli[0]!.stato).toBe("nessuna rottura");
    expect(g.posizioni).toEqual([]);
  });

  test("segnale saputo 60 s tardi: l'entrata slitta a quando+3, sempre dopo l'approvazione", () => {
    const g = pronta();
    scorri(g, "A00", serie(1000, ROTTURA_ALTO), 61, 80, 60_000);
    const p = g.posizioni[0]!;
    expect(p.decisione.sapputaT).toBe(t(73) + 60_000);
    expect(p.decisione.approvazioneT).toBe(t(73) + 150_000);
    expect(p.entrataM).toBe(76);
    expect(p.entrataT).toBeGreaterThan(p.decisione.approvazioneT);
  });

  test("segnale saputo 100 s tardi: non c'è un'apertura entro 3 minuti, si salta e si scrive perché", () => {
    const g = pronta();
    scorri(g, "A00", serie(1000, ROTTURA_ALTO), 61, 80, 100_000);
    expect(g.posizioni).toEqual([]);
    expect(g.titoli[0]!.stato).toBe("saltato");
    expect(g.saltati[0]!.perche).toContain("100 s dopo la decisione");
  });

  test("la barra d'entrata arriva con 3 minuti di ritardo: ingresso bloccato", () => {
    const g = pronta();
    scorri(g, "A00", serie(1000, ROTTURA_ALTO), 61, 80, 5000, (m) => (m < 75 ? 5000 : 200_000));
    expect(g.posizioni).toEqual([]);
    expect(g.saltati[0]!.perche).toContain("ritardo");
  });

  test("le barre non arrivano più dopo la decisione: scaduto, niente ingresso a posteriori", () => {
    const g = pronta();
    scorri(g, "A00", serie(1000, ROTTURA_ALTO), 61, 72);
    expect(g.titoli[0]!.stato).toBe("deciso: attende l'approvazione");
    scadenze(g, t(77) + 3 * MIN);
    expect(g.titoli[0]!.stato).toBe("saltato");
    scorri(g, "A00", serie(1000, ROTTURA_ALTO), 73, 90);
    expect(g.posizioni).toEqual([]);
  });

  test("segnali dal futuro: una barra non ancora chiusa non si vede", () => {
    const grezze: Barra[] = serie(1000, ROTTURA_ALTO).map((x) => ({ t: t(x.m), o: x.o, h: x.h, l: x.l, c: x.c, v: x.v }));
    const viste = barreDelGiorno(G, grezze, t(72) + 30_000); // a metà della barra di rientro
    expect(viste.at(-1)!.m).toBe(71);
    const g = pronta();
    aggiornaTitolo(g, "A00", viste, t(72) + 30_000);
    expect(g.titoli[0]!.decisione).toBeNull();
    // fuori minuto o di un altro giorno: via
    expect(barreDelGiorno(G, [{ t: t(40) + 1000, o: 1, h: 1, l: 1, c: 1, v: 1 }, { t: t(40, "2026-11-09"), o: 1, h: 1, l: 1, c: 1, v: 1 }], t(100))).toEqual([]);
  });

  test("in osservazione il segnale si vede ma non si opera", () => {
    const g = pronta("osservazione");
    scorri(g, "A00", serie(1000, ROTTURA_ALTO), 61, 90);
    expect(g.titoli[0]!.stato).toBe("in osservazione");
    expect(g.posizioni).toEqual([]);
    expect(g.motivi).toEqual(["prova in osservazione"]);
  });

  test("dopo un riavvio l'ingresso deciso e non fatto non si recupera", () => {
    const g = pronta();
    scorri(g, "A00", serie(1000, ROTTURA_ALTO), 61, 72);
    dopoRiavvio(g, t(74));
    expect(g.titoli[0]!.stato).toBe("saltato");
    expect(g.saltati[0]!.perche).toContain("riavvio");
    scorri(g, "A00", serie(1000, ROTTURA_ALTO), 73, 80);
    expect(g.posizioni).toEqual([]);
  });

  test("stop e obiettivo nella stessa barra: vince lo stop, e col gap d'apertura", () => {
    const g = pronta();
    // SHORT a 1000: stop a 1015, obiettivo a 930. La barra 90 apre a 1020 (oltre lo stop) e scende fino a 900.
    scorri(g, "A00", serie(1000, { ...ROTTURA_ALTO, 90: [1020, 1021, 900, 950] }), 61, 95);
    const o = g.operazioni[0]!;
    expect(o.motivo).toBe("stop");
    expect(o.u).toBe(1020);
    expect(o.verso).toBe(-1);
    const c = conti(190, 1000, 1020, -1, 100);
    expect(o.netto).toBeCloseTo(c.netto, 10);
    // costi: 0,10% per lato e 0,50% sull'acquisto (qui la ricopertura a 1020)
    expect(o.costi).toBeCloseTo((190 * (0.001 * (1000 + 1020) + 0.005 * 1020)) / 100, 10);
    expect(o.netto).toBeCloseTo((190 * (1000 - 1020)) / 100 - o.costi, 10);
  });

  test("obiettivo del 7% (senza stop nella stessa barra)", () => {
    const g = pronta();
    scorri(g, "A00", serie(1000, { ...ROTTURA_ALTO, 90: [1000, 1001, 925, 940] }), 61, 95);
    const o = g.operazioni[0]!;
    expect(o.motivo).toBe("target");
    expect(o.u).toBeCloseTo(930, 9);
  });

  test("alle 16:15 si esce all'apertura: mai overnight", () => {
    const g = pronta();
    scorri(g, "A00", serie(1000, ROTTURA_ALTO), 61, 495);
    const o = g.operazioni[0]!;
    expect(o.motivo).toBe("tempo");
    expect(o.uscitaT).toBe(t(495));
    expect(o.stimata).toBe(false);
    expect(g.posizioni).toEqual([]);
  });

  test("la barra delle 16:15 non arriva: chiusura solo contabile, stimata e segnata a parte", () => {
    const g = pronta();
    scorri(g, "A00", serie(1000, ROTTURA_ALTO, 480), 61, 480);
    expect(g.posizioni.length).toBe(1);
    scadenze(g, t(496) + 5 * MIN); // non ancora: si aspetta fino a 6 minuti
    expect(g.posizioni.length).toBe(1);
    scadenze(g, t(496) + 6 * MIN);
    const o = g.operazioni[0]!;
    expect(o.motivo).toBe("stima");
    expect(o.stimata).toBe(true);
    expect(o.motivoUscita).toContain("stimata");
    chiudiGiornata(g, t(500));
    expect(g.esito).toBe("operativa");
  });

  test("prezzi in sterline (GBP) e in pence (GBX) danno gli stessi conti in sterline", () => {
    expect(quantita(10_000, 10, 1)).toBe(quantita(10_000, 1000, 100));
    const gbp = conti(190, 10, 10.2, -1, 1);
    const gbx = conti(190, 1000, 1020, -1, 100);
    expect(gbp.netto).toBeCloseTo(gbx.netto, 9);
    expect(gbp.costi).toBeCloseTo(gbx.costi, 9);
  });

  test("il 19% del capitale d'inizio giornata, per difetto, senza leva", () => {
    const g = pronta("simulazione", 100, 12_345.67);
    scorri(g, "A00", serie(1000, ROTTURA_ALTO), 61, 80);
    expect(g.posizioni[0]!.q).toBe(Math.floor((12_345.67 * 0.19 * 100) / 1000));
    expect((g.posizioni[0]!.q * 1000) / 100).toBeLessThanOrEqual(12_345.67 * STRATEGIA.quota);
  });
});

// ───────────────────────────── il conto

describe("Londra · il conto virtuale da 10.000 GBP", () => {
  const chiusa = (giorno: string, netto: number): Giornata => {
    const g = nuovaGiornata(giorno, 0, 0);
    g.fase = "chiusa";
    g.esito = "operativa";
    g.modalita = "simulazione";
    g.operazioni = [{ codice: "X", rango: 1, verso: 1, q: 1, scala: 100, p: 1, u: 1, entrataT: 0, uscitaT: 0, motivo: "tempo", stimata: false, lordo: netto + 1, costi: 1, netto, percento: 0, motivoIngresso: "", motivoUscita: "", decisione: null as never }];
    return g;
  };

  test("creato una volta sola con 10.000 GBP; riaperto non si azzera", () => {
    const c = apriConto(casa);
    expect(c.capitaleIniziale).toBe(10_000);
    registraGiornata(c, chiusa("2026-11-10", 50), casa);
    const di_nuovo = apriConto(casa);
    expect(di_nuovo.giornate.length).toBe(1);
    expect(capitalePrima(di_nuovo, "2026-11-11")).toBe(10_050);
  });

  test("un conto che non si legge non si ricrea e non si tocca", () => {
    apriConto(casa);
    writeFileSync(fileConto(casa), "{rotto");
    expect(() => apriConto(casa)).toThrow("non si legge");
    expect(readFileSync(fileConto(casa), "utf8")).toBe("{rotto");
  });

  test("la stessa giornata scritta due volte si sostituisce; cumulato, calo massimo e costi", () => {
    const c = apriConto(casa);
    registraGiornata(c, chiusa("2026-11-10", 100), casa);
    registraGiornata(c, chiusa("2026-11-10", 100), casa);
    registraGiornata(c, chiusa("2026-11-11", -300), casa);
    expect(c.giornate.length).toBe(2);
    const a = andamento(apriConto(casa));
    expect(a.capitale).toBe(9_800);
    expect(a.cumulato).toBeCloseTo(-2, 9);
    expect(a.drawdown).toBeCloseTo((300 / 10_100) * 100, 9);
    expect(a.costi).toBe(2);
  });
});

// ───────────────────────────── il servizio, una giornata intera con orologio finto

const CODICI = Array.from({ length: 100 }, (_, i) => `T${String(i).padStart(2, "0")}`);
const PREZZI_SPECIALI: Record<string, Record<number, [number, number, number, number]>> = {
  T00: { ...ROTTURA_ALTO, 200: [1020, 1021, 1019, 1020] }, // SHORT, poi stop col gap a 1020
  T01: { 80: [1001, 1002, 984, 985], 81: [986, 987, 985, 986], 82: [986, 987, 985, 986], 83: [986, 987, 985, 986], 84: [990, 996, 989, 995] }, // LONG fino alle 16:15
};

interface Finto {
  d: DipLondra;
  ora: () => number;
  vai: (ms: number) => void;
}

function finto(giorno: string, o: { da?: [number, number]; latenzaMs?: number; codici?: string[]; senzaFonte?: boolean; conModello?: boolean } = {}): Finto {
  let ora = +istante(giorno, (o.da?.[0] ?? 5) * 60 + (o.da?.[1] ?? 55), "Europe/London");
  const latenza = o.latenzaMs ?? 5000;
  const conBarre = new Set(o.codici ?? CODICI);
  const barre = (c: string, adesso: number): Barra[] => {
    if (!conBarre.has(c)) return [];
    const base = 1000 + Number(c.slice(1));
    const x = serie(base, PREZZI_SPECIALI[c] ?? {});
    return x.filter((y) => inizioBarra(giorno, y.m) + MIN + latenza <= adesso).map((y) => ({ t: inizioBarra(giorno, y.m), o: y.o, h: y.h, l: y.l, c: y.c, v: y.v }));
  };
  const fonte: FonteLondra = {
    richieste: 0,
    async barre(c, _modo, adesso) {
      fonte.richieste++;
      return barre(c, adesso);
    },
    async utente() {
      return { stato: 200, usate: 100, limite: 100_000, piano: "prova", oraServer: ora };
    },
    async simboli(): Promise<SimboloValuta[]> {
      return CODICI.map((c, i) => ({ codice: c, isin: `GB${String(i).padStart(10, "0")}`, valuta: "GBX", tipo: "Common Stock" }));
    },
  };
  const lista = { Data: CODICI.map((c, i) => ({ issuerName: `Societa ${c}`, name: `Societa ${c}`, isinCode: `GB${String(i).padStart(10, "0")}`, sedol: `S${String(i).padStart(6, "0")}`, tidm: c })) };
  if (o.conModello !== false) {
    scriviJson(fileModello(casa), {
      versione: "D-2023H2-prova",
      strategia: "D — Falsa rottura",
      addestramento: { dal: "2023-08-14", al: "2023-09-22", sedute: 30 },
      periodo: { dal: "2023-08-14", al: "2023-12-29", sedute: 97 },
      campioni: 1,
      eventi: 1,
      soglia: 0.03,
      pesi: ZERI,
      creato: "2026-12-20T00:00:00.000Z",
      nota: "finto, per le prove",
    });
  }
  const d: DipLondra = {
    casa,
    adesso: () => ora,
    dormi: async (ms) => {
      ora += ms;
    },
    fonte: o.senzaFonte ? null : fonte,
    rete: async (indirizzo) => (indirizzo === urlLista("FTSE100") ? { stato: 200, corpo: new TextEncoder().encode(JSON.stringify(lista)) } : { stato: 404, corpo: new Uint8Array() }),
    riserva: () => 0,
    di: () => {},
    pausaMs: 0,
  };
  return { d, ora: () => ora, vai: (ms) => (ora += ms) };
}

async function giornata(f: Finto, fino: [number, number] = [16, 40], passo = 20_000): Promise<ServizioLondra> {
  const s = new ServizioLondra(f.d);
  const giorno = new Date(f.ora()).toISOString().slice(0, 10);
  const fine = +istante(giorno, fino[0] * 60 + fino[1], "Europe/London");
  while (f.ora() < fine) {
    await s.giro();
    if (s.stato.fase === "giornata chiusa" || s.stato.fase === "mercato chiuso") break;
    f.vai(passo);
  }
  return s;
}

/** Tutte le chiavi e tutti i numeri di un oggetto, a qualunque profondità. */
function dentro(x: unknown, chiavi = new Set<string>(), numeri = new Set<number>()) {
  if (Array.isArray(x)) for (const y of x) dentro(y, chiavi, numeri);
  else if (x && typeof x === "object")
    for (const [k, v] of Object.entries(x)) {
      chiavi.add(k);
      dentro(v, chiavi, numeri);
    }
  else if (typeof x === "number") numeri.add(x);
  return { chiavi, numeri };
}

describe("Londra · il servizio, una giornata con orologio finto", () => {
  test("verifiche superate, simulazione automatica: SHORT fermato dallo stop, LONG chiuso alle 16:15; conto aggiornato una volta", async () => {
    const f = finto(G);
    const s = await giornata(f);
    expect(s.stato.fase).toBe("giornata chiusa");
    const g = leggiGiornata(G, casa)!;
    expect(g.modalita).toBe("simulazione");
    expect(g.esito).toBe("operativa");
    expect(Object.values(g.verifiche ?? {}).every((v) => v.ok === true)).toBe(true);
    expect(g.titoli.map((x) => x.codice)).toEqual(["T00", "T01", "T02"]);
    const [a, b2] = g.operazioni;
    expect(a!.codice).toBe("T00");
    expect(a!.verso).toBe(-1);
    expect(a!.motivo).toBe("stop");
    expect(a!.p).toBe(1000);
    expect(a!.u).toBe(1020);
    expect(a!.q).toBe(190);
    expect(b2!.codice).toBe("T01");
    expect(b2!.verso).toBe(1);
    expect(b2!.motivo).toBe("tempo");
    expect(b2!.q).toBe(189);
    expect(g.titoli[2]!.stato).toBe("nessuna rottura");
    // l'entrata vera: dopo l'approvazione, mai prima
    for (const o of g.operazioni) expect(o.entrataT).toBeGreaterThan(o.decisione.approvazioneT);
    // il conto: una giornata sola, col risultato netto
    const c = apriConto(casa);
    expect(c.giornate.length).toBe(1);
    const netto = conti(190, 1000, 1020, -1, 100).netto + conti(189, 1001, 1001, 1, 100).netto;
    expect(c.giornate[0]!.risultato).toBeCloseTo(netto, 9);
    expect(c.giornate[0]!.long).toBe(1);
    expect(c.giornate[0]!.short).toBe(1);
    // altri giri dopo la chiusura non la contano due volte
    await s.giro();
    f.vai(60_000);
    await s.giro();
    expect(apriConto(casa).giornate.length).toBe(1);
    // il registro e lo stato sul PC
    expect(readFileSync(join(casa, "registro", `${G}.log`), "utf8")).toContain("T00");
    // un solo posto: tutto dentro la cartella privata di Londra
    expect(readdirSync(radice)).toEqual(["casa"]);
  });

  test("il giorno dopo il capitale riparte da quello di ieri; un nuovo servizio non azzera il conto", async () => {
    await giornata(finto(G));
    const ieri = apriConto(casa);
    const f = finto("2026-11-11", { codici: [] });
    const s = await giornata(f);
    expect(s.stato.fase).toBe("giornata chiusa");
    const g = leggiGiornata("2026-11-11", casa)!;
    expect(g.inizio).toBeCloseTo(10_000 + ieri.giornate[0]!.risultato, 9);
    expect(g.esito).toBe("dati insufficienti");
    expect(apriConto(casa).giornate.length).toBe(2);
  });

  test("senza modello datato: osservazione, col perché", async () => {
    const s = await giornata(finto(G, { conModello: false }));
    const g = leggiGiornata(G, casa)!;
    expect(g.modalita).toBe("osservazione");
    expect(g.esito).toBe("osservazione");
    expect(g.motivi.join(" ")).toContain("modello");
    expect(g.operazioni).toEqual([]);
    expect(s.stato.simulazione.attiva).toBe(false);
    const l = londraSito(casa, f0(s));
    expect(l.quadro.titolo).toBe("Solo osservazione");
  });

  test("senza chiave della fonte: osservazione", async () => {
    await giornata(finto(G, { senzaFonte: true }));
    const g = leggiGiornata(G, casa)!;
    expect(g.esito).toBe("osservazione");
    expect(g.motivi.join(" ")).toContain("chiave");
  });

  test("tutti piatti: zero segnali, simulazione attiva ma nessuna operazione", async () => {
    const vecchi = { ...PREZZI_SPECIALI };
    delete PREZZI_SPECIALI.T00;
    delete PREZZI_SPECIALI.T01;
    let s: ServizioLondra;
    try {
      s = await giornata(finto(G));
    } finally {
      Object.assign(PREZZI_SPECIALI, vecchi);
    }
    const g = leggiGiornata(G, casa)!;
    expect(g.modalita).toBe("simulazione");
    expect(g.esito).toBe("zero segnali");
    expect(londraSito(casa, f0(s))).toMatchObject({ quadro: { tipo: "chiusa", titolo: "Zero segnali" } });
    // ore dopo, senza battito: il servizio è fermo, e lo si dice
    expect(londraSito(casa, +istante(G, 16 * 60 + 41, "Europe/London")).quadro.tipo).toBe("fermo");
  });

  test("acceso alle 10:00: servizio avviato tardi, niente ingressi", async () => {
    await giornata(finto(G, { da: [10, 0] }));
    const g = leggiGiornata(G, casa)!;
    expect(g.esito).toBe("servizio avviato tardi");
    expect(g.operazioni).toEqual([]);
  });

  test("giorno di revisione dell'indice senza avvisi FTSE Russell leggibili: composizione non verificata, osservazione", async () => {
    await giornata(finto("2026-12-21"));
    const g = leggiGiornata("2026-12-21", casa)!;
    expect(g.verifiche?.composizione?.ok).toBe(false);
    expect(g.verifiche?.composizione?.perche).toContain("revisione trimestrale");
    expect(g.modalita).toBe("osservazione");
    expect(g.operazioni).toEqual([]);
  });

  test("il giorno dopo la revisione: la lista della Borsa basta, verifiche superate e simulazione attiva", async () => {
    await giornata(finto("2026-12-21"));
    expect(leggiGiornata("2026-12-21", casa)!.modalita).toBe("osservazione");
    await giornata(finto("2026-12-22"));
    const g = leggiGiornata("2026-12-22", casa)!;
    expect(g.verifiche?.composizione?.ok).toBe(true);
    expect(g.verifiche?.composizione?.perche).toContain("FTSE 100 della seduta");
    expect(Object.values(g.verifiche ?? {}).every((v) => v.ok === true)).toBe(true);
    expect(g.modalita).toBe("simulazione");
    expect(g.titoli.length).toBe(3);
  });

  test("mercato chiuso: verifica in attesa, nessuna giornata, nessuna richiesta", async () => {
    const f = finto("2026-11-14");
    const s = await giornata(f);
    expect(s.stato.fase).toBe("mercato chiuso");
    expect(s.stato.testo).toContain("verifica in attesa");
    expect(existsSync(join(casa, "giornate"))).toBe(false);
    expect(f.d.fonte!.richieste).toBe(0);
    const l = londraSito(casa, f.ora());
    expect(l.quadro.tipo).toBe("chiuso");
    expect(l.servizio.acceso).toBe(true);
    expect(l.simulazione.attiva).toBe(false);
  });

  test("dopo un riavvio a metà giornata il conto e la giornata riprendono da disco", async () => {
    const f = finto(G);
    await giornata(f, [9, 14]); // la decisione su T00 (09:13) è presa, l'entrata (09:15) non ancora
    const prima = leggiGiornata(G, casa)!;
    expect(prima.titoli[0]!.stato).toBe("deciso: attende l'approvazione");
    const s2 = new ServizioLondra(f.d);
    await s2.giro();
    const dopo = leggiGiornata(G, casa)!;
    expect(dopo.titoli[0]!.stato).toBe("saltato");
    expect(dopo.saltati[0]!.perche).toContain("riavvio");
    expect(apriConto(casa).giornate.length).toBe(0);
  });
});

const f0 = (s: ServizioLondra) => s.stato.battito;

// ───────────────────────────── il sito: niente prezzi

describe("Londra · sul sito solo dati derivati", () => {
  test("nessuna quotazione, barra o livello nel riassunto e nello storico", async () => {
    const f = finto(G);
    // a metà giornata (posizione aperta) e a fine giornata
    await giornata(f, [9, 40]);
    const aMeta = londraSito(casa, f.ora());
    const s = await giornata(f);
    const allaFine = londraSito(casa, f0(s));
    const storico = conStoricoLondra({ firma: "x", leggi: () => ({ desk: [] }) }, casa).leggi();
    const prezzi = new Set<number>();
    for (const c of CODICI) for (const x of serie(1000 + Number(c.slice(1)), PREZZI_SPECIALI[c] ?? {})) [x.o, x.h, x.l, x.c].forEach((p) => prezzi.add(p));
    for (const p of [1015, 985.985, 930, 1070, 1071.07, 931.07]) prezzi.add(p);
    for (const dati of [aMeta, allaFine, storico]) {
      const { chiavi, numeri } = dentro(dati);
      for (const k of ["p", "u", "o", "h", "l", "c", "hi", "lo", "q", "stopA", "obiettivoA", "ultimaC", "prezzo", "carico", "quantita", "lordo"]) expect(chiavi.has(k)).toBe(false);
      for (const n of numeri) expect(prezzi.has(n)).toBe(false);
    }
    expect(aMeta.oggi?.posizioni.map((p) => [p.codice, p.verso, p.stop, p.obiettivo])).toEqual([
      ["T00", -1, -1.5, 7],
      ["T01", 1, -1.5, 7],
    ]);
    expect(aMeta.quadro.tipo).toBe("simulazione");
    expect(aMeta.simulazione.attiva).toBe(true);
    expect(allaFine.quadro.titolo).toBe("Giornata operativa");
    expect(allaFine.oggi?.operazioni.map((o) => o.motivo)).toEqual(["tempo", "stop"]);
    expect(allaFine.oggi?.operazioni[1]!.motivoUscita).toContain("stop");
    expect(allaFine.oggi?.operazioni[1]!.motivoIngresso).toContain("falsa rottura in alto");
    expect(allaFine.conto?.giornate).toBe(1);
    expect(allaFine.modello?.datato).toBe(true);
    expect(allaFine.modello?.versione).toBe("D-2023H2-prova");
    expect(allaFine.etichetta).toBe(ETICHETTA);
    expect(storico.londra.length).toBe(1);
    expect(storico.londra[0]!.giorno).toBe(G);
  });

  test("/londra sul bot del sito: stato, posizioni e conto in GBP e percentuali, nessun prezzo", async () => {
    expect(testoLondraTelegram(null)).toContain("non è collegata");
    expect(testoLondraTelegram(londraSito(casa))).toContain("mai acceso");
    const f = finto(G);
    await giornata(f, [9, 40]);
    const aMeta = testoLondraTelegram(londraSito(casa, f.ora()));
    expect(aMeta).toContain(ETICHETTA);
    expect(aMeta).toContain("Servizio: acceso");
    expect(aMeta).toContain("SHORT T00 dalle 09:");
    expect(aMeta).toContain("LONG T01 dalle 09:");
    expect(aMeta).toContain("stop −1,500%, obiettivo +7,000%");
    const s = await giornata(f);
    const allaFine = testoLondraTelegram(londraSito(casa, f0(s)));
    expect(allaFine).toContain("uscita stop");
    expect(allaFine).toContain("uscita 16:15");
    expect(allaFine).toContain("Conto virtuale:");
    expect(allaFine).toContain("Nessun ordine vero");
    // nessun prezzo delle serie finte (1000…1099, 1015, 1020, 985…) né quantità (190, 189)
    for (const testo of [aMeta, allaFine]) {
      const numeri = testo.replace(/\d{2}:\d{2}/g, "").replace(/\d{4}-\d{2}-\d{2}/g, "").replace(/T\d{2}/g, "").replace(/10\.000/g, "").match(/\d+(?:[.,]\d+)?/g) ?? [];
      for (const n of numeri) {
        const x = Number(n.replace(",", "."));
        expect(x >= 900 && x <= 1100 && Number.isInteger(x)).toBe(false);
        expect([190, 189]).not.toContain(x);
      }
    }
  });

  test("il modello congelato si vede subito, prima delle verifiche; a servizio fermo la simulazione non opera", async () => {
    finto(G); // scrive solo il modello: il servizio non è mai partito
    expect(londraSito(casa).modello).toEqual({ versione: "D-2023H2-prova", addestramento: { dal: "2023-08-14", al: "2023-09-22", sedute: 30 }, periodo: { dal: "2023-08-14", al: "2023-12-29", sedute: 97 }, datato: true });
    expect(righeStato(casa, null).join("\n")).toContain("Modello DATATO D-2023H2-prova");
    expect(existsSync(fileConto(casa))).toBe(false);
    const f = finto(G);
    await giornata(f, [9, 40]);
    expect(righeStato(casa, true, f.ora()).join("\n")).toContain("Simulazione: CAPACE DI OPERARE");
    expect(righeStato(casa, false, f.ora() + 10 * MIN).join("\n")).toContain("Simulazione: non opera (servizio fermo)");
  });

  test("servizio fermo e servizio mai acceso si distinguono; senza conto non se ne crea uno", async () => {
    expect(londraSito(casa).quadro.tipo).toBe("mai");
    expect(existsSync(fileConto(casa))).toBe(false);
    const f = finto("2026-11-14");
    await giornata(f);
    const l = londraSito(casa, f.ora() + 10 * MIN);
    expect(l.quadro.tipo).toBe("fermo");
    expect(l.servizio.acceso).toBe(false);
    expect(l.simulazione.attiva).toBe(false);
  });

  test("dati vecchi di 3 minuti mentre si seguono i titoli: segnalati", async () => {
    const f = finto(G);
    const s = await giornata(f, [9, 30]);
    s.stato.feed.ultimaOsservazione = f.ora() - 4 * MIN;
    s.salvaStato();
    expect(londraSito(casa, f.ora()).feed.vecchio).toBe(true);
  });
});

// ───────────────────────────── il servizio utente e il lucchetto

describe("Londra · avvio automatico, riavvio e un solo processo", () => {
  const sistema = (comandi: string[][]): Sistema => ({
    piattaforma: "linux",
    ambiente: { XDG_CONFIG_HOME: join(radice, "config"), HOME: radice },
    dove: (c) => `/usr/bin/${c}`,
    esegui: (c) => {
      comandi.push(c);
      return { codice: 0, uscita: c.includes("is-active") ? "active\n" : "" };
    },
    bun: "/home/x/.bun/bin/bun",
    progetto: "/home/x/v1/desk-trading",
    di: () => {},
  });

  test("l'unità parla solo di Londra e lancia «servizio.ts gira»", () => {
    const testo = testoUnitaLondra(sistema([]));
    expect(testo).toContain("src/londra/servizio.ts gira");
    expect(testo).toContain("SIMULAZIONE SPERIMENTALE");
    const esegue = testo.split("\n").find((r) => r.startsWith("ExecStart="))!;
    expect(esegue).toEndWith("run src/londra/servizio.ts gira");
    expect(testo).not.toMatch(/vivo\.ts|src\/sito\.ts|src\/servizio\.ts/);
  });

  test("accendi, spegni e riavvia toccano solo desk-londra.service", () => {
    const comandi: string[][] = [];
    const s = sistema(comandi);
    expect(accendiLondra(s, 0)).toBe(true);
    expect(spegniLondra(s)).toBe(true);
    expect(riavviaLondra(s)).toBe(true);
    expect(existsSync(join(radice, "config", "systemd", "user", UNITA_LONDRA))).toBe(true);
    for (const c of comandi) {
      expect(c.slice(0, 2)).toEqual(["systemctl", "--user"]);
      const unita = c.filter((x) => x.endsWith(".service"));
      expect(unita.every((x) => x === UNITA_LONDRA)).toBe(true);
    }
    expect(comandi.some((c) => c.includes("restart") && c.includes(UNITA_LONDRA))).toBe(true);
  });

  test("un secondo processo non parte se il primo è vivo", () => {
    const file = join(radice, "servizio.lock");
    const altro = Bun.spawn(["sleep", "30"]);
    try {
      writeFileSync(file, JSON.stringify({ pid: altro.pid, partito: partitoAlle(altro.pid) }));
      expect(() => prendiLucchetto(file)).toThrow("già accesa");
    } finally {
      altro.kill();
    }
    rmSync(file);
    prendiLucchetto(file);
    expect(JSON.parse(readFileSync(file, "utf8")).pid).toBe(process.pid);
    lasciaLucchetto(file);
    expect(existsSync(file)).toBe(false);
  });
});

// i conti della giornata, in breve
test("risultato della giornata: incassato con le chiuse, in corso con le aperte (costi compresi)", () => {
  const g = pronta();
  scorri(g, "A00", serie(1000, ROTTURA_ALTO), 61, 100);
  const r = risultato(g);
  expect(r.incassato).toBe(0);
  expect(r.inCorso).toBeCloseTo(conti(190, 1000, 1000, -1, 100).netto, 9);
});
