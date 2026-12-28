// Gli indici del mondo: un programma a parte li chiede alla fonte e scrive un file; la piattaforma lo legge e basta.
import { describe, expect, test } from "bun:test";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FonteEodhd, type Istantanea, leggiIstantanee } from "../src/eodhd.ts";
import { aggiungi, attivo, daChiedere, type FileIndici, giro, nuovo, partenza } from "../src/indici.ts";
import { INDICI } from "../src/mondo.ts";
import { Piattaforma, servitorePiattaforma, validaIndici } from "../src/piattaforma.ts";
import { ErroreFonte } from "../src/prezzi.ts";
import { cartellaNuova } from "./aiuti.ts";

const CHIAVE = "chiave-segreta-1234";
// martedì 8 dicembre 2026: 10:20 a Milano, 04:20 a New York, 18:20 a Tokyo
const MATTINA = Date.parse("2026-12-08T09:20:00Z");
const s = (iso: string) => Date.parse(iso) / 1000;

const riga = (code: string, iso: string, close: number, previousClose: number) => ({
  code, timestamp: s(iso), gmtoffset: 0, open: previousClose, high: Math.max(close, previousClose), low: Math.min(close, previousClose), close, volume: 0, previousClose, change: close - previousClose, change_p: 0,
});
const NA = (code: string) => ({ code, timestamp: "NA", gmtoffset: 0, open: "NA", high: "NA", low: "NA", close: "NA", volume: "NA", previousClose: "NA", change: "NA", change_p: "NA" });

describe("La risposta della fonte sugli indici", () => {
  test("un elenco se se ne chiedono tanti, un oggetto se uno solo; «NA» vuol dire che quello la fonte non lo dà", () => {
    const tanti = JSON.stringify([riga("GDAXI.INDX", "2026-12-08T10:04:00Z", 25846.78, 25799.36), NA("FTSEMIB.INDX")]);
    expect(leggiIstantanee(tanti)).toEqual([
      { codice: "GDAXI.INDX", t: Date.parse("2026-12-08T10:04:00Z"), valore: 25846.78, ieri: 25799.36, apertura: 25799.36, massimo: 25846.78, minimo: 25799.36 },
    ]);
    expect(leggiIstantanee(JSON.stringify(riga("N225.INDX", "2026-12-08T06:45:00Z", 60012.33, 59623.36)))).toHaveLength(1);
    expect(() => leggiIstantanee("<html>")).toThrow(ErroreFonte);
  });

  test("tutti gli indici con una richiesta sola, e la chiave non finisce mai in un messaggio", async () => {
    const chiesti: string[] = [];
    const fonte = new FonteEodhd(CHIAVE, async (indirizzo) => {
      chiesti.push(indirizzo);
      return { stato: 200, corpo: JSON.stringify([riga("GSPC.INDX", "2026-12-07T21:37:00Z", 7222.54, 7297.07), riga("N225.INDX", "2026-12-08T06:45:00Z", 60012.33, 59623.36)]) };
    });
    expect((await fonte.istantanee(["GSPC.INDX", "N225.INDX"])).map((i) => i.codice)).toEqual(["GSPC.INDX", "N225.INDX"]);
    expect(chiesti).toHaveLength(1);
    expect(chiesti[0]).toStartWith("https://eodhd.com/api/real-time/GSPC.INDX?fmt=json&s=N225.INDX&api_token=");
    expect(await fonte.istantanee([])).toEqual([]);
    const rifiutata = new FonteEodhd(CHIAVE, async () => ({ stato: 403, corpo: `{"message":"token ${CHIAVE} refused"}` }));
    const errore = (await rifiutata.istantanee(["GSPC.INDX"]).catch((e) => e)) as ErroreFonte;
    expect(errore).toBeInstanceOf(ErroreFonte);
    expect(errore.message).not.toContain(CHIAVE);
  });
});

describe("Quando chiedere gli indici", () => {
  test("ogni minuto quelli delle borse aperte o chiuse da poco, ogni mezz'ora gli altri, mai quelli che la fonte non dà", () => {
    expect(attivo("euronext", MATTINA)).toBe(true);
    expect(attivo("nyse", MATTINA)).toBe(false);
    // Tokyo ha chiuso alle 15:30 (06:30 a Greenwich): per 40 minuti si chiede ancora, poi no
    expect(attivo("tokyo", Date.parse("2026-12-08T07:05:00Z"))).toBe(true);
    expect(attivo("tokyo", Date.parse("2026-12-08T07:15:00Z"))).toBe(false);
    // la pausa di metà giornata a Hong Kong (12:00–13:00, cioè 04:00–05:00 a Greenwich)
    expect(attivo("hongkong", Date.parse("2026-12-08T04:30:00Z"))).toBe(true);
    expect(attivo("inventata", MATTINA)).toBe(false);

    const tutti = INDICI.map(nuovo);
    expect(daChiedere(tutti, MATTINA)).toEqual(INDICI.map((i) => i.codice));
    const chiesti = tutti.map((v) => ({ ...v, chiesto: MATTINA }));
    expect(daChiedere(chiesti, MATTINA + 60_000)).toEqual(["DBXI.XETRA", "STOXX50E.INDX", "GDAXI.INDX", "FCHI.INDX"]);
    expect(daChiedere(chiesti, MATTINA + 60_000, ["FTSE MIB"])).toEqual(["STOXX50E.INDX", "GDAXI.INDX", "FCHI.INDX"]);
    expect(daChiedere(chiesti, MATTINA + 30 * 60_000, ["FTSE MIB"])).toHaveLength(INDICI.length - 1);
  });

  test("la linea della giornata: un punto per valore nuovo, e una giornata nuova ricomincia da capo", () => {
    const dax = nuovo(INDICI.find((i) => i.codice === "GDAXI.INDX")!);
    const n = (iso: string, valore: number): Istantanea => ({ codice: "GDAXI.INDX", t: Date.parse(iso), valore, ieri: 25799.36, apertura: 25913.19, massimo: 25984.54, minimo: 25846.78 });
    let v = aggiungi(dax, n("2026-12-07T16:30:00Z", 25799.36), MATTINA);
    v = aggiungi(v, n("2026-12-08T08:15:00Z", 25900), MATTINA);
    expect(v.punti).toEqual([[Date.parse("2026-12-08T08:15:00Z"), 25900]]);
    v = aggiungi(v, n("2026-12-08T08:16:00Z", 25910), MATTINA + 60_000);
    v = aggiungi(v, n("2026-12-08T08:16:00Z", 25910), MATTINA + 120_000);
    expect(v.punti).toHaveLength(2);
    // un valore più vecchio di quello che c'è già non torna indietro
    const indietro = aggiungi(v, n("2026-12-08T08:10:00Z", 1), MATTINA + 180_000);
    expect(indietro.valore).toBe(25910);
    expect(indietro.chiesto).toBe(MATTINA + 180_000);
  });
});

describe("Un giro del programma degli indici", () => {
  const finta = (risposta: Istantanea[] | Error) => ({
    nome: "EODHD",
    chiesti: [] as string[][],
    async istantanee(codici: string[]) {
      this.chiesti.push(codici);
      if (risposta instanceof Error) throw risposta;
      return risposta.filter((r) => codici.includes(r.codice));
    },
  });

  test("scrive i valori, e un indice «forse» che la fonte non dà non si chiede più", async () => {
    const fonte = finta([{ codice: "GDAXI.INDX", t: Date.parse("2026-12-08T09:05:00Z"), valore: 25846.78, ieri: 25799.36, apertura: null, massimo: null, minimo: null }]);
    const prima = partenza(null, "EODHD", MATTINA);
    const { file } = await giro(fonte, prima, MATTINA);
    expect(fonte.chiesti[0]).toHaveLength(INDICI.length);
    expect(file.errore).toBeNull();
    expect(file.mancano).toEqual(["FTSE MIB"]);
    expect(file.indici.find((v) => v.codice === "GDAXI.INDX")).toMatchObject({ valore: 25846.78, ieri: 25799.36, chiesto: MATTINA });
    expect(file.indici.find((v) => v.codice === "GSPC.INDX")).toMatchObject({ valore: null, chiesto: MATTINA });
    const dopo = await giro(fonte, file, MATTINA + 60_000);
    expect(fonte.chiesti[1]).toEqual(["STOXX50E.INDX", "GDAXI.INDX", "FCHI.INDX"]);
    expect(dopo.file.aggiornato).toBe(MATTINA + 60_000);
  });

  test("se la fonte non risponde i valori di prima restano, l'errore si scrive, e su «troppe richieste» si aspetta", async () => {
    const prima: FileIndici = { ...partenza(null, "EODHD", MATTINA), indici: partenza(null, "EODHD", MATTINA).indici.map((v) => ({ ...v, valore: 100, ieri: 99 })) };
    const { file, pausaMs } = await giro(finta(new ErroreFonte("la fonte dei prezzi ha risposto «troppe richieste»", "limite", 120_000)), prima, MATTINA);
    expect(file.errore).toBe("Indici del mondo: la fonte dei prezzi ha risposto «troppe richieste»");
    expect(pausaMs).toBe(120_000);
    expect(file.indici.every((v) => v.valore === 100)).toBe(true);
    const rotta = await giro(finta(new Error("boh")), prima, MATTINA);
    expect(rotta.file.errore).toBe("Indici del mondo: la fonte dei prezzi non risponde");
    // la chiave sbagliata non si aggiusta da sola: si riprova tra dieci minuti, non ogni minuto
    const chiave = await giro(finta(new ErroreFonte("Indici del mondo: la fonte non riconosce la chiave", "configurazione")), prima, MATTINA);
    expect(chiave.file.errore).toBe("Indici del mondo: la fonte non riconosce la chiave");
    expect(chiave.pausaMs).toBe(10 * 60_000);
  });

  test("ripartendo tiene la linea di oggi, richiede tutto e prende gli indici di adesso", () => {
    const scritto = JSON.stringify({ indici: [{ codice: "GDAXI.INDX", valore: 25900, ieri: 25799.36, t: 1, punti: [[1, 25900], ["x", 2]], chiesto: 5 }, { codice: "VECCHIO.INDX" }] });
    const p = partenza(scritto, "EODHD", MATTINA);
    expect(p.indici.map((v) => v.codice)).toEqual(INDICI.map((i) => i.codice));
    expect(p.indici.find((v) => v.codice === "GDAXI.INDX")).toMatchObject({ valore: 25900, punti: [[1, 25900]], chiesto: null });
    expect(partenza("{rotto", "EODHD", MATTINA).indici).toHaveLength(INDICI.length);
  });
});

describe("La piattaforma legge gli indici dal file, e basta", () => {
  const conFile = (contenuto: unknown, ora = MATTINA) => {
    const cartella = cartellaNuova();
    const file = join(cartella, "indici.json");
    if (contenuto !== undefined) writeFileSync(file, typeof contenuto === "string" ? contenuto : JSON.stringify(contenuto));
    return new Piattaforma([], () => ora, "Europe/Rome", file);
  };

  test("vivo, fermo da più di tre minuti o spento; con la borsa aperta o no e la giornata del valore", async () => {
    const dax = { ...nuovo(INDICI.find((i) => i.codice === "GDAXI.INDX")!), valore: 25846.78, ieri: 25799.36, t: Date.parse("2026-12-08T09:05:00Z"), punti: [[Date.parse("2026-12-08T09:05:00Z"), 25846.78]] };
    const sp = { ...nuovo(INDICI[0]!), valore: 7222.54, ieri: 7297.07, t: Date.parse("2026-12-07T21:37:00Z") };
    const contenuto = { aggiornato: MATTINA - 60_000, fonte: "EODHD", errore: null, mancano: ["FTSE MIB"], indici: [dax, sp] };
    const vivo = conFile(contenuto).indici();
    expect(vivo.stato).toBe("vivo");
    expect(vivo.mancano).toEqual(["FTSE MIB"]);
    // solo il FTSE MIB viene da un fondo che lo copia, e la pagina lo sa
    const mib = { ...nuovo(INDICI.find((i) => i.nome === "FTSE MIB")!), valore: 50.81, ieri: 50.69, t: MATTINA };
    expect(conFile({ ...contenuto, indici: [mib, dax] }).indici().indici.map((v) => [v.nome, v.fondo])).toEqual([["FTSE MIB", true], ["DAX", undefined]]);
    expect(vivo.indici[0]).toMatchObject({ codice: "GDAXI.INDX", aperta: true, fuso: "Europe/Berlin", giornata: { da: Date.parse("2026-12-08T08:00:00Z"), a: Date.parse("2026-12-08T16:30:00Z") } });
    expect(vivo.indici[1]).toMatchObject({ codice: "GSPC.INDX", aperta: false, giornata: { da: Date.parse("2026-12-07T14:30:00Z") } });
    expect("chiesto" in vivo.indici[0]!).toBe(false);
    expect(conFile(contenuto, MATTINA + 3 * 60_000).indici().stato).toBe("fermo");
    expect(conFile(undefined).indici()).toMatchObject({ stato: "spento", indici: [] });

    const rispondi = servitorePiattaforma(conFile(contenuto), () => "<html></html>");
    const r = rispondi(new Request("http://localhost:4180/api/indici", { headers: { host: "localhost:4180" } }));
    expect(((await r.json()) as { indici: unknown[] }).indici).toHaveLength(2);
  });

  test("del file si prende solo quello che deve esserci: numeri veri, testi corti, sigle pulite", () => {
    const v = validaIndici({
      aggiornato: "ieri",
      errore: "x".repeat(500),
      mancano: ["FTSE MIB", 3],
      indici: [
        { codice: "GSPC.INDX", nome: "S&P 500", zona: "America", paese: "Stati Uniti", mercato: "nyse", valore: -1, ieri: Infinity, t: 5, punti: [[1, 2], [1, -2], "x"] },
        { codice: "../segreti", nome: "x", zona: "America", paese: "", mercato: "nyse" },
        { codice: "N225.INDX", nome: "Nikkei", zona: "Marte", paese: "", mercato: "tokyo" },
      ],
    });
    expect(v.aggiornato).toBeNull();
    expect(v.errore).toBeNull();
    expect(v.mancano).toEqual(["FTSE MIB"]);
    expect(v.indici).toHaveLength(1);
    expect(v.indici[0]).toMatchObject({ valore: null, ieri: null, t: 5, punti: [[1, 2]] });
    expect(conFile("{rotto").indici().stato).toBe("spento");
  });
});

describe("Dopo un aggiornamento la piattaforma accesa lo dice", () => {
  test("la pagina si legge una volta sola, e se il codice è più nuovo della piattaforma accesa la panoramica chiede di riaprirla", async () => {
    const sorgenti = cartellaNuova();
    writeFileSync(join(sorgenti, "piattaforma.ts"), "// vecchio");
    writeFileSync(join(sorgenti, "appunti.txt"), "non conta");
    utimesSync(join(sorgenti, "piattaforma.ts"), new Date(MATTINA - 3_600_000), new Date(MATTINA - 3_600_000));
    utimesSync(join(sorgenti, "appunti.txt"), new Date(MATTINA + 3_600_000), new Date(MATTINA + 3_600_000));
    let letture = 0;
    const rispondi = servitorePiattaforma(new Piattaforma([], () => MATTINA), () => `<html>${++letture}</html>`, sorgenti, MATTINA);
    const chiedi = (percorso: string) => rispondi(new Request(`http://localhost:4180${percorso}`, { headers: { host: "localhost:4180" } }));
    expect(await chiedi("/").text()).toBe("<html>1</html>");
    expect(await chiedi("/").text()).toBe("<html>1</html>");
    expect(((await chiedi("/api/panoramica").json()) as { daRiavviare: boolean }).daRiavviare).toBe(false);
    // «git pull»: il file del programma adesso è più nuovo della piattaforma accesa
    utimesSync(join(sorgenti, "piattaforma.ts"), new Date(MATTINA + 60_000), new Date(MATTINA + 60_000));
    expect(((await chiedi("/api/panoramica").json()) as { daRiavviare: boolean }).daRiavviare).toBe(true);
    expect(letture).toBe(1);
  });
});
