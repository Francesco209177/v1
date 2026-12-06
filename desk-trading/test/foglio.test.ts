// Il foglio Excel delle operazioni: il file si scrive a mano (uno zip di XML), quindi qui lo si riapre e lo si rilegge pezzo per pezzo.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { comeUscita, didascaliaFoglio, fileFoglio, foglioOperazioni, giorniDaiMovimenti, operazioni } from "../src/foglio.ts";
import { istante } from "../src/orologio.ts";
import { leggiRegole } from "../src/regole.ts";
import { giornateDelFoglio, quantoCiVuole, riepiloga, rigaStorico, type RigaStorico, testoRiepilogo } from "../src/storico.ts";
import { mandaFile } from "../src/telegram.ts";
import type { Movimento } from "../src/tipi.ts";
import { colonna, giornoExcel, nomeFoglio, xlsx, zip } from "../src/xlsx.ts";

const NEW_YORK = "America/New_York";
const TESTO_REGOLE = `# Regole finte

## Titoli
- AAA.US
- BBB.US
- CCC.US
- DDD.US

## Regole d'ingresso e d'uscita
### piu-uno-e-mezzo
- ingresso: incrocia_sopra(chiusura, chiusura_ieri * 1.015)
- stop: chiusura * 0.97
- obiettivo: chiusura * 1.005

## Limiti
- capitale simulato: 3000
- costo massimo operazione: 50
- peso massimo posizione: 500
- posizioni aperte: 3
- operazioni al giorno: 20
- perdita massima giorno: 300
- perdita massima settimana: 600
- silenzio massimo: 30 minuti

## Orari
- borsa: NASDAQ
- mio fuso: Europe/Rome
- note del mattino: 09:00
- apertura: 09:30
- chiusura: 15:45
`;
const REGOLE_USA = leggiRegole(TESTO_REGOLE);
/** Le stesse, con in più una regola short: entra vendendo allo scoperto quando il prezzo scende dell'1,5% sotto la chiusura di ieri. */
const REGOLA_SHORT = ["### meno-uno-e-mezzo", "- verso: short", "- ingresso: incrocia_sotto(chiusura, chiusura_ieri * 0.985)", "- stop: chiusura * 1.03", "- obiettivo: chiusura * 0.995"].join("\n");
const REGOLE_MISTE = leggiRegole(TESTO_REGOLE.replace("## Limiti", `${REGOLA_SHORT}\n\n## Limiti`));

const alle = (giorno: string, ora: string): number => {
  const [h, m] = ora.split(":").map(Number);
  return +istante(giorno, h! * 60 + m!, NEW_YORK);
};

let numero = 0;
function movimento(lato: "compra" | "vendi", titolo: string, giorno: string, ora: string, quantita: number, prezzo: number, extra: Partial<Movimento> = {}): Movimento {
  const ts = alle(giorno, ora);
  numero++;
  return {
    idOperazione: `g-${numero}`,
    idPreparazione: `P-${numero}`,
    ts,
    titolo,
    lato,
    quantita,
    prezzo,
    importo: Math.round(quantita * prezzo * 100) / 100,
    risultato: null,
    regola: "piu-uno-e-mezzo",
    motivo: lato === "compra" ? "segnale" : "obiettivo",
    tocco: { ricevutoAlle: ts, idAggiornamento: numero },
    ...extra,
  };
}

/** Una settimana finta: due operazioni chiuse in guadagno, una in perdita, una tenuta fino al giorno dopo, una rimasta aperta. */
const MOVIMENTI: Movimento[] = [
  movimento("compra", "AAA.US", "2026-11-30", "09:41", 4, 100),
  movimento("vendi", "AAA.US", "2026-11-30", "10:05", 4, 100.6, { risultato: 2.4, motivo: "obiettivo" }),
  movimento("compra", "BBB.US", "2026-11-30", "11:00", 2, 200.1234),
  movimento("vendi", "BBB.US", "2026-11-30", "13:30", 2, 194, { risultato: -12.25, motivo: "stop" }),
  movimento("compra", "AAA.US", "2026-12-01", "09:50", 4, 101),
  movimento("vendi", "AAA.US", "2026-12-01", "15:45", 4, 101.2, { risultato: 0.8, motivo: "chiusura" }),
  movimento("compra", "CCC.US", "2026-12-01", "15:40", 10, 40),
  movimento("vendi", "CCC.US", "2026-12-02", "09:31", 10, 40.3, { risultato: 3, motivo: "obiettivo" }),
  movimento("compra", "BBB.US", "2026-12-02", "14:00", 2, 190),
];

/** Riapre uno zip e restituisce il testo di ogni file, controllando lunghezze e somme di controllo. */
function apri(archivio: Uint8Array): Map<string, string> {
  const vista = new DataView(archivio.buffer, archivio.byteOffset, archivio.byteLength);
  const fine = archivio.length - 22;
  expect(vista.getUint32(fine, true)).toBe(0x06054b50);
  const quanti = vista.getUint16(fine + 10, true);
  let dove = vista.getUint32(fine + 16, true);
  const file = new Map<string, string>();
  for (let n = 0; n < quanti; n++) {
    expect(vista.getUint32(dove, true)).toBe(0x02014b50);
    const compresso = vista.getUint32(dove + 20, true);
    const intero = vista.getUint32(dove + 24, true);
    const lungoNome = vista.getUint16(dove + 28, true);
    const inizio = vista.getUint32(dove + 42, true);
    const nome = new TextDecoder().decode(archivio.subarray(dove + 46, dove + 46 + lungoNome));
    // La testata davanti al file ripete nome e lunghezze: chi apre lo zip le confronta.
    expect(vista.getUint32(inizio, true)).toBe(0x04034b50);
    expect(vista.getUint32(inizio + 14, true)).toBe(vista.getUint32(dove + 16, true));
    const dati = inizio + 30 + vista.getUint16(inizio + 26, true) + vista.getUint16(inizio + 28, true);
    const contenuto = inflateRawSync(archivio.subarray(dati, dati + compresso));
    expect(contenuto.length).toBe(intero);
    expect(Bun.hash.crc32(contenuto)).toBe(vista.getUint32(dove + 16, true));
    file.set(nome, contenuto.toString("utf8"));
    dove += 46 + lungoNome;
  }
  return file;
}

const chiaro = (xml: string): string => xml.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** Le celle di un foglio: «A1» → quello che c'è scritto (il testo, il numero, e la formula se c'è). */
function celle(foglio: string): Map<string, { v: string; f?: string }> {
  const trovate = new Map<string, { v: string; f?: string }>();
  for (const m of foglio.matchAll(/<c r="([A-Z]+\d+)"[^>]*?(?:\/>|>(.*?)<\/c>)/g)) {
    const dentro = m[2] ?? "";
    const f = /<f>(.*?)<\/f>/.exec(dentro)?.[1];
    const v = chiaro(/<t[^>]*>(.*?)<\/t>/.exec(dentro)?.[1] ?? /<v>(.*?)<\/v>/.exec(dentro)?.[1] ?? "");
    trovate.set(m[1]!, f === undefined ? { v } : { v, f: chiaro(f) });
  }
  return trovate;
}

describe("il file .xlsx scritto a mano", () => {
  test("lo zip si riapre: nomi, contenuti e somme di controllo tornano", () => {
    const file = apri(zip([{ nome: "a.txt", contenuto: "ciao ".repeat(500) }, { nome: "cartella/è.xml", contenuto: "<x>più</x>" }]));
    expect([...file.keys()]).toEqual(["a.txt", "cartella/è.xml"]);
    expect(file.get("a.txt")).toBe("ciao ".repeat(500));
    expect(file.get("cartella/è.xml")).toBe("<x>più</x>");
  });

  test("lo stesso contenuto dà sempre lo stesso file, byte per byte", () => {
    const fogli = [{ nome: "Uno", righe: [{ celle: ["a", 1] }] }];
    expect(Buffer.from(xlsx(fogli)).equals(Buffer.from(xlsx(fogli)))).toBe(true);
  });

  test("dentro ci sono i pezzi che Excel si aspetta, un foglio per ognuno", () => {
    const file = apri(
      xlsx([
        { nome: "Primo", righe: [{ celle: ["Titolo", { v: 12.5, stile: { formato: "soldi" } }, { v: 3, formula: "B1*2", stile: { carattere: "grassetto" } }] }], larghezze: [20, 10], ferme: 1, filtro: { riga: 1, colonne: 3, ultima: 5 }, diTraverso: true },
        { nome: "Secondo: con/segni [strani]", righe: [{ celle: ["R&D <uno> \"due\"", null, ""] }] },
      ]),
    );
    expect([...file.keys()]).toEqual(["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"]);
    expect(file.get("xl/workbook.xml")).toContain('<sheet name="Primo" sheetId="1" r:id="rId1"/>');
    // I segni che Excel non accetta nel nome di un foglio diventano spazi.
    expect(file.get("xl/workbook.xml")).toContain('<sheet name="Secondo  con segni  strani " sheetId="2" r:id="rId2"/>');
    const primo = file.get("xl/worksheets/sheet1.xml")!;
    expect(celle(primo).get("A1")).toEqual({ v: "Titolo" });
    expect(celle(primo).get("B1")).toEqual({ v: "12.5" });
    // Una formula porta con sé il valore già calcolato: si vede giusto anche dove nessuno la ricalcola.
    expect(celle(primo).get("C1")).toEqual({ v: "3", f: "B1*2" });
    expect(primo).toContain('<pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>');
    expect(primo).toContain('<autoFilter ref="A1:C5"/>');
    expect(primo).toContain('<pageSetup orientation="landscape" fitToWidth="1" fitToHeight="0"/>');
    expect(primo).toContain('<col min="1" max="1" width="20" customWidth="1"/>');
    // I segni speciali dell'XML non rompono il file.
    expect(file.get("xl/worksheets/sheet2.xml")).toContain("R&amp;D &lt;uno&gt; &quot;due&quot;");
    // Ogni stile compare una volta sola: quello vuoto, i soldi, il grassetto.
    expect(file.get("xl/styles.xml")).toContain('<cellXfs count="3">');
    expect(() => xlsx([])).toThrow("almeno un foglio");
  });

  test("le colonne dopo la Z e i giorni come li conta Excel", () => {
    expect([1, 26, 27, 52, 53, 702, 703].map(colonna)).toEqual(["A", "Z", "AA", "AZ", "BA", "ZZ", "AAA"]);
    expect(giornoExcel("1900-03-01")).toBe(61);
    expect(giornoExcel("2026-12-04")).toBe(46360);
    expect(nomeFoglio("x".repeat(40)).length).toBe(31);
  });
});

describe("dalle registrazioni alle operazioni", () => {
  test("ogni uscita trova la sua entrata; quello che non è stato chiuso resta in coda come posizione aperta", () => {
    const ops = operazioni(MOVIMENTI);
    expect(ops.map((o) => `${o.titolo} ${o.uscita ?? "aperta"} ${o.risultato}`)).toEqual(["AAA.US obiettivo 2.4", "BBB.US stop -12.25", "AAA.US chiusura 0.8", "CCC.US obiettivo 3", "BBB.US aperta null"]);
    expect(ops[0]).toMatchObject({ verso: "long", entrataAlle: alle("2026-11-30", "09:41"), prezzoIngresso: 100, uscitaAlle: alle("2026-11-30", "10:05"), prezzoUscita: 100.6, pezzi: 4 });
    expect(ops[4]).toMatchObject({ verso: "long", uscitaAlle: null, prezzoUscita: null, prezzoIngresso: 190, pezzi: 2 });
  });

  test("due acquisti sullo stesso titolo fanno una posizione sola, al prezzo medio, come nel portafoglio", () => {
    const ops = operazioni([
      movimento("compra", "AAA.US", "2026-12-01", "10:00", 2, 100),
      movimento("compra", "AAA.US", "2026-12-01", "10:30", 2, 110),
      movimento("vendi", "AAA.US", "2026-12-01", "11:00", 4, 108, { risultato: 12 }),
    ]);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ prezzoIngresso: 105, pezzi: 4, risultato: 12, entrataAlle: alle("2026-12-01", "10:00") });
  });

  test("una vendita rimasta senza il suo acquisto non si perde: il prezzo d'ingresso si ricava dal risultato", () => {
    const ops = operazioni([movimento("vendi", "AAA.US", "2026-12-01", "11:00", 4, 108, { risultato: 12 })]);
    expect(ops[0]).toMatchObject({ prezzoIngresso: 105, prezzoUscita: 108, risultato: 12 });
  });

  test("i motivi delle vendite si leggono in parole", () => {
    expect(["stop", "obiettivo", "regola", "chiusura", "emergenza", null, "altro"].map(comeUscita)).toEqual(["stop", "obiettivo", "uscita della regola", "chiusura della giornata", "/stop", "ancora aperta", "altro"]);
  });

  test("senza pagelle le giornate si ricavano dalle registrazioni, nel giorno della borsa", () => {
    expect(giorniDaiMovimenti(MOVIMENTI, NEW_YORK)).toEqual([
      { giorno: "2026-11-30", entrateLong: 2, entrateShort: 0, uscite: 2, incassato: -9.85 },
      { giorno: "2026-12-01", entrateLong: 2, entrateShort: 0, uscite: 1, incassato: 0.8 },
      { giorno: "2026-12-02", entrateLong: 1, entrateShort: 0, uscite: 1, incassato: 3 },
    ]);
  });
});

describe("long e short nello stesso foglio", () => {
  const short = { verso: "short" as const, regola: "meno-uno-e-mezzo" };
  /** Uno short entra con una vendita e esce con un acquisto: guadagna se ricompra più in basso. */
  const MISTI: Movimento[] = [
    movimento("compra", "AAA.US", "2026-12-01", "09:41", 4, 100),
    movimento("vendi", "BBB.US", "2026-12-01", "09:50", 2, 200, { ...short, motivo: "segnale" }),
    movimento("vendi", "AAA.US", "2026-12-01", "10:05", 4, 100.5, { risultato: 2, motivo: "obiettivo" }),
    movimento("compra", "BBB.US", "2026-12-01", "10:20", 2, 199, { ...short, risultato: 2, motivo: "obiettivo" }),
    movimento("vendi", "CCC.US", "2026-12-01", "11:00", 10, 40, { ...short, motivo: "segnale" }),
    movimento("compra", "CCC.US", "2026-12-01", "11:30", 10, 41.2, { ...short, risultato: -12, motivo: "stop" }),
    movimento("vendi", "DDD.US", "2026-12-01", "15:00", 5, 80, { ...short, motivo: "segnale" }),
  ];

  test("ogni short si accoppia per entrata e uscita, col risultato dalla sua parte", () => {
    const ops = operazioni(MISTI);
    expect(ops.map((o) => `${o.titolo} ${o.verso} ${o.prezzoIngresso}→${o.prezzoUscita ?? "aperta"} ${o.risultato}`)).toEqual(["AAA.US long 100→100.5 2", "BBB.US short 200→199 2", "CCC.US short 40→41.2 -12", "DDD.US short 80→aperta null"]);
    expect(ops[1]).toMatchObject({ regola: "meno-uno-e-mezzo", entrataAlle: alle("2026-12-01", "09:50"), uscitaAlle: alle("2026-12-01", "10:20"), uscita: "obiettivo" });
    // Un riacquisto rimasto senza la sua vendita allo scoperto: il prezzo d'ingresso sta sopra quello d'uscita se si è guadagnato.
    expect(operazioni([MISTI[3]!])[0]).toMatchObject({ verso: "short", prezzoIngresso: 200, prezzoUscita: 199, risultato: 2 });
    expect(giorniDaiMovimenti(MISTI, NEW_YORK)).toEqual([{ giorno: "2026-12-01", entrateLong: 1, entrateShort: 3, uscite: 3, incassato: -8 }]);
  });

  test("nel foglio il verso ha la sua colonna, e long e short si contano separati", () => {
    // 3000 − 8 incassati; lo short aperto su DDD (5 pezzi a 80) con il prezzo sceso a 79 vale 5 in più.
    const dati = { prova: "Prova storica", come: "Approvate in automatico.", regole: REGOLE_MISTE, movimenti: MISTI, giornate: giorniDaiMovimenti(MISTI, NEW_YORK), patrimonio: 2997, prezzi: { "DDD.US": 79 }, fileRegole: "REGOLE.nasdaq.md" };
    const file = apri(foglioOperazioni(dati));
    const op = celle(file.get("xl/worksheets/sheet2.xml")!);
    expect(["B5", "B6", "B7", "B8"].map((c) => op.get(c)!.v)).toEqual(["Long", "Short", "Short", "Short"]);
    expect(op.get("A2")!.v).toContain("Short: venduta allo scoperto e poi ricomprata.");
    // Lo short su BBB: entrato a 200, uscito a 199. Ha guadagnato lo 0,5%, non perso.
    expect(op.get("K6")!.v).toBe("2");
    expect(Number(op.get("L6")!.v)).toBeCloseTo(0.005, 10);
    expect(Number(op.get("L7")!.v)).toBeCloseTo(-0.03, 10);
    expect(op.get("M8")!.v).toBe("ancora aperta (ultimo prezzo 79)");
    const breve = celle(file.get("xl/worksheets/sheet1.xml")!);
    const voci = new Map([...breve].filter(([dove]) => dove.startsWith("A")).map(([dove, c]) => [c.v, breve.get(`B${dove.slice(1)}`)]));
    expect(voci.get("Operazioni chiuse")!.v).toBe("3");
    expect(voci.get("Operazioni long chiuse")!.v).toBe("1");
    expect(voci.get("  incassato dalle long")!.v).toBe("2");
    expect(voci.get("Operazioni short chiuse")).toEqual({ v: "2", f: 'COUNTIFS(Operazioni!B5:B8,"Short",Operazioni!K5:K8,"<>")' });
    expect(voci.get("  incassato dalle short")).toEqual({ v: "-10", f: 'SUMIF(Operazioni!B5:B8,"Short",Operazioni!K5:K8)' });
    expect([...breve.values()].some((c) => c.v === "DDD.US (short)")).toBe(true);
    expect([...breve.values()].some((c) => c.v.includes("non c'è nessuna regola"))).toBe(false);
    expect(file.get("xl/worksheets/sheet5.xml")).toContain("«Short»: si vende allo scoperto");
    expect(didascaliaFoglio(dati)).toBe("🧪 SIMULAZIONE · Prova storica: PERSO 3.00. Nel file Excel ci sono tutte le operazioni (3 chiuse: 1 long e 2 short), una per riga, e il riepilogo.");
  });

  test("il riepilogo della prova storica dice quanto hanno portato i long e quanto gli short", () => {
    const pagella = { giorno: "2026-12-01", segnali: 4, proponi: 4, scarta: 0, erroriCervello: 0, rifiuti: {}, proposte: 7, approvate: 7, lasciate: 0, scadute: 0, acquisti: 3, vendite: 4, short: 3, shortChiusi: 2, risultato: -8, saldo: 2592, aperte: ["DDD.US"], allarmi: 0 };
    const r = riepiloga([{ giorno: "2026-12-01", pagella, patrimonio: 2997 }], MISTI, 3000);
    expect(r).toMatchObject({ acquisti: 4, short: 3, incassatoLong: 2, incassatoShort: -10, inUtile: 2, inPerdita: 1, risultato: -3 });
    expect(testoRiepilogo(r)).toContain("Operazioni 4: 1 long (incassato +2.00) e 3 short (incassato -10.00). Chiuse in utile 2, in perdita 1.");
  });
});

describe("il foglio con tutte le operazioni", () => {
  const dati = {
    prova: "Prova storica",
    come: "Ogni proposta è stata approvata in automatico.",
    regole: REGOLE_USA,
    movimenti: MOVIMENTI,
    giornate: giorniDaiMovimenti(MOVIMENTI, NEW_YORK).map((g, n) => ({ ...g, segnali: 5 + n, proposte: 2, patrimonio: 3000 + n, note: n === 2 ? "restano aperte BBB.US" : "" })),
    // 3000 − 6.05 incassati, più la posizione aperta su BBB.US che vale 4 in più di quando è stata comprata.
    patrimonio: 2997.95,
    prezzi: { "BBB.US": 192 },
    fileRegole: "REGOLE.nasdaq.md",
  };
  const file = apri(foglioOperazioni(dati));
  const foglio = (n: number) => celle(file.get(`xl/worksheets/sheet${n}.xml`)!);

  test("cinque fogli, nell'ordine in cui si leggono", () => {
    expect([...file.get("xl/workbook.xml")!.matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1])).toEqual(["In breve", "Operazioni", "Giorno per giorno", "Per titolo", "Come leggere"]);
  });

  test("«In breve» dice subito se si è guadagnato o perso, e che è una simulazione", () => {
    const breve = foglio(1);
    expect(breve.get("A1")!.v).toBe("Prova storica — dal 30/11/2026 al 02/12/2026");
    expect(breve.get("A2")!.v).toContain("SIMULAZIONE: nessun ordine vero, nessun soldo vero.");
    expect(breve.get("A3")!.v).toBe("Com'è andata: le regole di REGOLE.nasdaq.md avrebbero PERSO 2.05 su 3000.00.");
    const voci = new Map([...breve].filter(([dove]) => dove.startsWith("A")).map(([dove, c]) => [c.v, breve.get(`B${dove.slice(1)}`)]));
    expect(voci.get("Capitale di partenza")).toEqual({ v: "3000" });
    expect(voci.get("Patrimonio alla fine")).toEqual({ v: "2997.95" });
    expect(voci.get("Risultato")).toEqual({ v: "-2.05", f: "B5-B4" });
    expect(voci.get("Operazioni chiuse")).toEqual({ v: "4", f: "COUNT(Operazioni!K5:K9)" });
    expect(voci.get("  chiuse in guadagno")!.v).toBe("3");
    expect(voci.get("  long chiuse in guadagno")!.v).toBe("3");
    expect(voci.get("  chiuse in perdita")!.v).toBe("1");
    expect(voci.get("Guadagno medio di una chiusa in guadagno")!.v).toBe("2.07");
    expect(voci.get("Perdita media di una chiusa in perdita")!.v).toBe("-12.25");
    expect(voci.get("Incassato dalle operazioni chiuse")).toEqual({ v: "-6.05", f: "SUM(Operazioni!K5:K9)" });
    // Long e short ognuno per conto suo. Qui la regola è una sola, long: di short non ce ne sono, e il foglio dice perché.
    expect(voci.get("Operazioni long chiuse")).toEqual({ v: "4", f: 'COUNTIFS(Operazioni!B5:B9,"Long",Operazioni!K5:K9,"<>")' });
    expect(voci.get("  incassato dalle long")).toEqual({ v: "-6.05", f: 'SUMIF(Operazioni!B5:B9,"Long",Operazioni!K5:K9)' });
    expect(voci.get("Operazioni short chiuse")!.v).toBe("0");
    expect([...breve.values()].some((c) => c.v.endsWith("In REGOLE.nasdaq.md non c'è nessuna regola short."))).toBe(true);
    expect(voci.get("Posizioni ancora aperte alla fine")!.v).toBe("1");
    expect(voci.get("  guadagno o perdita in sospeso su queste")!.v).toBe("4");
    expect(voci.get("Uscite per obiettivo raggiunto")!.v).toBe("2");
    expect(voci.get("Uscite per stop")!.v).toBe("1");
    expect(voci.get("Uscite alla chiusura della giornata")!.v).toBe("1");
    expect(voci.get("Giornate")!.v).toBe("3");
    expect(voci.get("Titoli seguiti")!.v).toBe("4");
  });

  test("«Operazioni»: una riga per operazione, con le ore della borsa e tra parentesi le mie", () => {
    const op = foglio(2);
    expect(["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N"].map((c) => op.get(`${c}4`)!.v)).toEqual([
      "Titolo",
      "Verso",
      "Giorno",
      "Settimana del",
      "Entrata alle",
      "Prezzo d'ingresso",
      "Uscita alle",
      "Prezzo d'uscita",
      "Pezzi",
      "Importo",
      "Risultato",
      "Risultato %",
      "Come è uscita",
      "Tenuta per (minuti)",
    ]);
    expect(op.get("A2")!.v).toContain("Le ore sono quelle della borsa (America/New_York); tra parentesi le tue.");
    // La prima operazione: AAA comprata alle 09:41 di New York, che a Roma sono le 15:41.
    expect(op.get("A5")!.v).toBe("AAA.US");
    expect(op.get("B5")!.v).toBe("Long");
    expect(op.get("C5")!.v).toBe(String(giornoExcel("2026-11-30")));
    expect(op.get("D5")!.v).toBe(String(giornoExcel("2026-11-30")));
    expect(op.get("E5")!.v).toBe("09:41 (15:41 da te)");
    expect(op.get("F5")!.v).toBe("100");
    expect(op.get("G5")!.v).toBe("10:05 (16:05 da te)");
    expect(op.get("H5")!.v).toBe("100.6");
    expect(op.get("I5")!.v).toBe("4");
    expect(op.get("J5")).toEqual({ v: "400", f: "ROUND(F5*I5,2)" });
    // Il risultato è quello registrato dal portafoglio simulato, non un conto rifatto.
    expect(op.get("K5")).toEqual({ v: "2.4" });
    expect(op.get("L5")!.f).toBe('IF(F5>0,IF(B5="Short",F5-H5,H5-F5)/F5,"")');
    expect(Number(op.get("L5")!.v)).toBeCloseTo(0.006, 10);
    expect(op.get("M5")!.v).toBe("obiettivo");
    expect(op.get("N5")!.v).toBe("24");
    expect(op.get("M6")!.v).toBe("stop");
    expect(op.get("M7")!.v).toBe("chiusura della giornata");
    // Chiusa il giorno dopo: davanti all'ora c'è la data. La settimana è quella del lunedì 30 novembre.
    expect(op.get("C8")!.v).toBe(String(giornoExcel("2026-12-01")));
    expect(op.get("D8")!.v).toBe(String(giornoExcel("2026-11-30")));
    expect(op.get("G8")!.v).toBe("02/12 09:31 (15:31 da te)");
    // La posizione rimasta aperta: niente uscita e niente risultato, e si dice a che prezzo è adesso.
    expect(op.get("A9")!.v).toBe("BBB.US");
    expect(op.get("G9")!.v).toBe("ancora aperta");
    expect(op.get("K9")!.v).toBe("");
    expect(op.get("M9")!.v).toBe("ancora aperta (ultimo prezzo 192)");
    expect(file.get("xl/worksheets/sheet2.xml")).toContain('<autoFilter ref="A4:N9"/>');
  });

  test("«Giorno per giorno» e «Per titolo» riportano gli stessi conti", () => {
    const giorni = foglio(3);
    expect(["A", "B", "C", "D", "E", "F", "G", "H", "I"].map((c) => giorni.get(`${c}4`)!.v)).toEqual(["Giorno", "Segnali d'ingresso", "Proposte", "Entrate long", "Entrate short", "Uscite", "Incassato nel giorno", "Patrimonio a fine giornata", "Note"]);
    expect(["A", "B", "C", "D", "E", "F", "G", "H", "I"].map((c) => giorni.get(`${c}7`)!.v)).toEqual([String(giornoExcel("2026-12-02")), "7", "2", "1", "0", "1", "3", "3002", "restano aperte BBB.US"]);
    const titoli = foglio(4);
    // Dal migliore al peggiore: AAA +3.20, CCC +3.00, BBB −12.25. Su DDD non si è mai entrati.
    expect(["A5", "A6", "A7"].map((c) => titoli.get(c)!.v)).toEqual(["AAA.US", "CCC.US", "BBB.US"]);
    expect(["B5", "C5", "D5", "E5", "F5"].map((c) => titoli.get(c)!.v)).toEqual(["2", "2", "0", "3.2", "1.6"]);
    expect(titoli.get("E7")!.v).toBe("-12.25");
    expect(titoli.get("E5")!.f).toBe("SUMIF(Operazioni!$A$5:$A$9,A5,Operazioni!$K$5:$K$9)");
    expect(titoli.get("A3")!.v).toBe("Su un altro titolo di REGOLE.nasdaq.md non si è mai entrati.");
  });

  test("dove la borsa ha il mio stesso fuso le ore si scrivono una volta sola", () => {
    const milano = { ...REGOLE_USA, orari: { ...REGOLE_USA.orari, fuso: "Europe/Rome", mioFuso: "Europe/Rome" } };
    const op = celle(apri(foglioOperazioni({ ...dati, regole: milano })).get("xl/worksheets/sheet2.xml")!);
    expect(op.get("E5")!.v).toBe("15:41");
    expect(op.get("A2")!.v).not.toContain("tra parentesi");
  });

  test("senza pagelle le colonne dei segnali non ci sono, e senza operazioni il foglio lo dice", () => {
    const senza = apri(foglioOperazioni({ ...dati, giornate: giorniDaiMovimenti(MOVIMENTI, NEW_YORK) }));
    const giorni = celle(senza.get("xl/worksheets/sheet3.xml")!);
    expect(["A", "B", "C", "D", "E", "F"].map((c) => giorni.get(`${c}4`)!.v)).toEqual(["Giorno", "Entrate long", "Entrate short", "Uscite", "Incassato nel giorno", "Note"]);
    expect(celle(senza.get("xl/worksheets/sheet1.xml")!).get("A9")!.v).toBe("Giornate con operazioni");
    const vuoto = apri(foglioOperazioni({ ...dati, movimenti: [], giornate: [], patrimonio: 3000, prezzi: {} }));
    expect(celle(vuoto.get("xl/worksheets/sheet2.xml")!).get("A5")!.v).toContain("Nessuna operazione");
    expect(celle(vuoto.get("xl/worksheets/sheet1.xml")!).get("A3")!.v).toContain("NÉ GUADAGNATO NÉ PERSO");
    expect(vuoto.get("xl/worksheets/sheet2.xml")).not.toContain("<autoFilter");
  });

  test("la didascalia per Telegram dice SIMULAZIONE e mette davanti il risultato", () => {
    expect(didascaliaFoglio(dati)).toBe("🧪 SIMULAZIONE · Prova storica: PERSO 2.05. Nel file Excel ci sono tutte le operazioni (4 chiuse), una per riga, e il riepilogo.");
    expect(didascaliaFoglio({ ...dati, patrimonio: 3010 })).toContain("GUADAGNATO 10.00");
  });

  test("il file finisce accanto alle barre, col nome del desk, e non entra mai in git", () => {
    expect(fileFoglio("storico", "/progetto/dati/barre")).toBe("/progetto/dati/storico.xlsx");
    expect(fileFoglio("storico", "/progetto/dati/barre-nasdaq")).toBe("/progetto/dati/storico-nasdaq.xlsx");
    expect(fileFoglio("prova-automatica", "/progetto/dati/barre-nasdaq")).toBe("/progetto/dati/prova-automatica-nasdaq.xlsx");
    expect(readFileSync(join(import.meta.dir, "..", ".gitignore"), "utf8").split("\n")).toContain("dati/*.xlsx");
  });
});

describe("la prova storica e il suo foglio", () => {
  test("le righe della tabella diventano le giornate del foglio", () => {
    const pagella = { giorno: "2026-12-01", segnali: 7, proponi: 3, scarta: 0, erroriCervello: 0, rifiuti: {}, proposte: 3, approvate: 3, lasciate: 0, scadute: 0, acquisti: 2, vendite: 1, short: 0, shortChiusi: 0, risultato: -4.5, saldo: 2500, aperte: ["AAA.US"], allarmi: 2 };
    const righe: RigaStorico[] = [{ giorno: "2026-12-01", pagella, patrimonio: 2995.5 }];
    expect(giornateDelFoglio(righe)).toEqual([{ giorno: "2026-12-01", segnali: 7, proposte: 3, entrateLong: 2, entrateShort: 0, uscite: 1, incassato: -4.5, patrimonio: 2995.5, note: "restano aperte AAA.US; allarmi 2" }]);
  });

  test("una giornata con gli short: nella pagella sono vendite che aprono e acquisti che chiudono, nel foglio entrate e uscite", () => {
    // 3 long aperti e 2 richiusi; 2 short aperti e 1 richiuso: 3 + 1 acquisti, 2 + 2 vendite.
    const pagella = { giorno: "2026-12-01", segnali: 9, proponi: 5, scarta: 0, erroriCervello: 0, rifiuti: {}, proposte: 8, approvate: 8, lasciate: 0, scadute: 0, acquisti: 4, vendite: 4, short: 2, shortChiusi: 1, risultato: 6, saldo: 2000, aperte: ["AAA.US", "BBB.US"], allarmi: 0 };
    const righe: RigaStorico[] = [{ giorno: "2026-12-01", pagella, patrimonio: 3006 }];
    expect(giornateDelFoglio(righe)[0]).toMatchObject({ entrateLong: 3, entrateShort: 2, uscite: 3, note: "restano aperte AAA.US, BBB.US" });
    // Anche nella tabella a schermo: 3 long, 2 short, 3 uscite, ognuno nella sua colonna.
    expect(rigaStorico(righe[0]!)).toBe("2026-12-01        9         8      3      2       3       +6.00     3006.00  restano aperte AAA.US, BBB.US");
  });

  test("prima di partire dice quanto ci vuole: con cento titoli non sono due minuti", () => {
    expect(quantoCiVuole(20, 6)).toBe("Ci vuole meno di un paio di minuti.");
    expect(quantoCiVuole(88, 101)).toContain("su per giù 30 minuti");
    expect(quantoCiVuole(88, 101)).toContain("Lascia aperto il terminale");
  });
});

describe("il file su Telegram", () => {
  const TOKEN = "123456:finto-token-di-prova";
  const FILE = { nome: "storico-nasdaq.xlsx", contenuto: new Uint8Array([80, 75, 3, 4]), didascalia: "🧪 SIMULAZIONE · Prova storica: PERSO 2.05." };

  test("parte come documento verso la mia chat, con nome e didascalia", async () => {
    const viste: { indirizzo: string; corpo: FormData }[] = [];
    const finta = (async (indirizzo: string, richiesta: RequestInit) => {
      viste.push({ indirizzo, corpo: richiesta.body as FormData });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 7 } }));
    }) as unknown as typeof fetch;
    expect(await mandaFile(TOKEN, "424242", FILE, finta)).toEqual({ partito: true });
    expect(viste[0]!.indirizzo).toBe(`https://api.telegram.org/bot${TOKEN}/sendDocument`);
    expect(viste[0]!.corpo.get("chat_id")).toBe("424242");
    expect(viste[0]!.corpo.get("caption")).toBe(FILE.didascalia);
    const documento = viste[0]!.corpo.get("document") as File;
    expect(documento.name).toBe("storico-nasdaq.xlsx");
    expect(documento.type).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(new Uint8Array(await documento.arrayBuffer())).toEqual(FILE.contenuto);
  });

  test("se Telegram non lo prende dice perché, senza mai mostrare il token", async () => {
    const rifiuta = (async () => new Response(JSON.stringify({ ok: false, description: `Bad Request: bot${TOKEN} troppo grande` }), { status: 400 })) as unknown as typeof fetch;
    const esito = await mandaFile(TOKEN, "424242", FILE, rifiuta);
    expect(esito).toEqual({ partito: false, perche: "Telegram ha risposto 400: Bad Request: bot[segreto] troppo grande" });
    const giu = (async () => {
      throw new Error(`connessione caduta verso bot${TOKEN}`);
    }) as unknown as typeof fetch;
    expect(await mandaFile(TOKEN, "424242", FILE, giu)).toEqual({ partito: false, perche: "Telegram non è raggiungibile" });
    const vecchio = (async () => new Response(JSON.stringify({ ok: false, description: "Unauthorized" }), { status: 401 })) as unknown as typeof fetch;
    expect(await mandaFile(TOKEN, "424242", FILE, vecchio)).toEqual({ partito: false, perche: "Telegram non riconosce il token del bot" });
  });
});
