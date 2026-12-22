// Londra: la misura dei minuti dal vivo contro quelli storici, con una fonte finta. Nessuna rete, nomi e prezzi inventati.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { misura } from "../ricerca/londra/vivo.ts";
import { scriviJson } from "../src/londra/archivio.ts";
import type { FonteLondra } from "../src/londra/fonte.ts";
import { inizioBarra } from "../src/londra/giornata.ts";
import type { Barra } from "../src/tipi.ts";

const IERI = "2026-12-21";
const OGGI = "2026-12-22";
const DOMANI = "2026-12-23";
const N = 100;
const tick = (k: number) => `F${String(k).padStart(3, "0")}`;
const isin = (k: number) => `GB${String(k).padStart(9, "0")}1`;
const barra = (g: string, m: number): Barra => ({ t: inizioBarra(g, m), o: 777, h: 777, l: 777, c: 777, v: 5 });
/** minuti dalle 08:00 alle 16:29, tenendo quelli che passano */
const giornata = (g: string, passa: (m: number) => boolean) => Array.from({ length: 510 }, (_, m) => m).filter(passa).map((m) => barra(g, m));

let d = "";
let adesso = 0;
let usate = 0;
let uscito: string[] = [];
let chieste: string[] = [];
let dalVivo: (k: number) => Barra[] = () => [];
const storico = (g: string) => giornata(g, (m) => m % 10 !== 5); // 9 minuti su 10
const fonte: FonteLondra = {
  richieste: 0,
  async utente() {
    return { stato: 200, usate, limite: 100_000, piano: "x", oraServer: adesso };
  },
  async simboli() {
    return Array.from({ length: N }, (_, k) => ({ codice: tick(k), isin: isin(k), valuta: k < 3 ? "EUR" : "GBX", tipo: "Common Stock" }));
  },
  async barre(c, modo, quando) {
    chieste.push(modo);
    if (modo === "vivo") return dalVivo(Number(c.slice(1))).filter((b) => b.t + 60_000 <= quando);
    return uscito.flatMap(storico).filter((b) => b.t >= quando - 3 * 3_600_000 && b.t <= quando);
  },
};
async function lancia(): Promise<string> {
  const righe: string[] = [];
  await misura({ cartella: d, casa: d, fonte, riserva: () => 75_000, adesso: () => adesso, di: (r) => righe.push(r) });
  return righe.join("\n");
}

describe("dal vivo contro storico", () => {
  beforeEach(() => {
    d = mkdtempSync(join(tmpdir(), "londra-vivo-"));
    scriviJson(join(d, "liste", `${OGGI}.json`), { componenti: Array.from({ length: N }, (_, k) => ({ isin: isin(k), sedol: null, tidm: tick(k), nome: `Finta ${k}` })) });
    usate = 1000;
    uscito = [IERI];
    chieste = [];
    // dal vivo: la fine di ieri e oggi; metà dei minuti per tutti, tutti i minuti per 26 titoli
    dalVivo = (k) => [...giornata(IERI, (m) => m >= 496 && m % 2 === 0), ...giornata(OGGI, (m) => k < 29 || m % 2 === 0)];
  });
  afterEach(() => rmSync(d, { recursive: true, force: true }));

  test("oggi: la mattina dal vivo e un assaggio sulla fine di ieri; domani il confronto completo", async () => {
    adesso = inizioBarra(OGGI, 5 * 60);
    const primo = await lancia();
    expect(primo).toContain(`${OGGI} — 97 titoli`);
    expect(primo).toContain("idonei alle 09:01 dal vivo: 26 (ne servono 50)");
    expect(primo).toContain("0–9: 0 titoli, 10–14: 0 titoli, 15–19: 71 titoli, 20–24: 0 titoli, 25–30: 26 titoli");
    expect(primo).toContain("Lo storico di questo giorno non è ancora uscito");
    // ieri dal vivo resta solo dalle 16:16: 13 minuti, 6 dal vivo e 12 nello storico
    expect(primo).toContain("Dal vivo la mattina c'è solo per 0 titoli");
    expect(primo).toContain("Fine seduta, dal primo minuto rimasto dal vivo: storico 12,0 minuti su 13,0, dal vivo 6,0 (il 50% dello storico; 97 titoli)");
    expect(chieste.filter((x) => x === "vivo")).toHaveLength(97);

    adesso = inizioBarra(DOMANI, -30);
    uscito = [IERI, OGGI];
    chieste = [];
    dalVivo = () => giornata(OGGI, (m) => m >= 400); // la fonte ha già perso la mattina: vale quella messa da parte
    const dopo = await lancia();
    expect(dopo).toContain("idonei alle 09:01 dal vivo: 26");
    expect(dopo).toContain("idonei alle 09:01 con lo storico: 97");
    expect(dopo).toContain("la causa è il canale dal vivo");
    expect(dopo).toMatch(/Segnali, 09:01–11:00: storico 108,0 minuti su 120,0, dal vivo/);
    expect(chieste.filter((x) => x === "intraday")).toHaveLength(98); // una spia e 97 titoli: ieri non si richiede
    for (const x of [primo, dopo]) expect(x).not.toMatch(/777|F0\d\d|GB0/);
    expect(readdirSync(join(d, "vivo")).sort()).toEqual([`${IERI}.json.gz`, `${OGGI}.json.gz`]);
  });

  test("i più scambiati hanno già perso la mattina: gli idonei dal vivo li dice il servizio, i minuti gli altri titoli", async () => {
    scriviJson(join(d, "giornate", `${OGGI}.json`), { giorno: OGGI, scelta: { idonei: 31 } });
    adesso = inizioBarra(DOMANI, -30);
    uscito = [IERI, OGGI];
    // una fonte che tiene le ultime 150 barre: di chi scambia ogni minuto resta solo il pomeriggio; un giorno vecchio per due titoli
    dalVivo = (k) => (k < 29 ? giornata(OGGI, () => true) : [...(k < 31 ? giornata("2026-12-18", (m) => m > 400 && m % 9 === 0) : []), ...giornata(OGGI, (m) => m % 4 === 0)]).slice(-150);
    const t = await lancia();
    expect(t).toContain("idonei alle 09:01 dal vivo: 31 (ne servono 50)");
    expect(t).toContain("idonei alle 09:01 con lo storico: 97");
    expect(t).toContain("la causa è il canale dal vivo");
    expect(t).toContain("Mancano 26 titoli");
    expect(t).toMatch(/Scelta, 08:31–09:00: storico 27,0 minuti su 30,0, dal vivo 8,0 .*71 titoli/);
    expect(t).not.toContain("2026-12-18 —"); // due titoli soli: niente confronto e niente richieste
    expect(chieste.filter((x) => x === "intraday")).toHaveLength(98);
  });

  test("se la fonte ha già perso la mattina non si conta come «pochi minuti»", async () => {
    adesso = inizioBarra(OGGI, 8 * 60);
    dalVivo = () => giornata(OGGI, (m) => m >= 200);
    const t = await lancia();
    expect(t).toContain("Dal vivo la mattina c'è solo per 0 titoli");
    expect(t).not.toContain("idonei alle 09:01 dal vivo");
  });

  test("senza richieste libere dopo la riserva dei desk non chiede niente", async () => {
    adesso = inizioBarra(OGGI, 300);
    usate = 24_950;
    await expect(lancia()).rejects.toThrow("non bastano");
    expect(chieste).toEqual([]);
  });

  test("solo una misura: niente rendimenti né scritture nella cartella del servizio", () => {
    const s = readFileSync(join(import.meta.dir, "..", "ricerca", "londra", "vivo.ts"), "utf8");
    expect(s).not.toMatch(/fileConto|salvaGiornata|scriviRegistro|fileStatoLondra|scriviJson/);
  });
});
