// Il tasto «Chiudi posizioni aperte» della piattaforma: lascia una richiesta, e il desk acceso propone di chiudere tutto.
// Restano le regole di sempre: una proposta per posizione, e niente si registra senza un tocco arrivato dopo.
import { describe, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { prendiRichiestaChiusura, RICHIESTA_VALIDA_MS, richiestaInAttesa, scriviRichiestaChiusura } from "../src/chiusura-a-mano.ts";
import { fileChiusuraChiesta, fileChiusuraUna } from "../src/percorsi.ts";
import { banco, cartellaNuova, procedi, proposta, REGOLE_PROVA, ritocca } from "./aiuti.ts";

const MINUTO = 60_000;

/** Le regole di prova con uno scalino in giù: quando il prezzo scende di più di 1 in un minuto si vende allo scoperto. */
const CON_SHORT = ritocca(
  REGOLE_PROVA,
  "## Limiti",
  ["### scalino-giu", "- verso: short", "- ingresso: chiusura < prec(chiusura, 1) - 1", "- stop: chiusura + 2", "- obiettivo: chiusura - 2", "", "## Limiti"].join("\n"),
);

/** Un desk come dal vivo, che guarda il file del tasto e quello del sito per una posizione sola. */
function deskColTasto(regole = REGOLE_PROVA) {
  const casa = cartellaNuova();
  const file = fileChiusuraChiesta(casa);
  const una = fileChiusuraUna(casa);
  return { b: banco({ casa, regole, chiusuraAMano: file, chiusuraUna: una }), file, una };
}

describe("la richiesta nel file", () => {
  test("si prende una volta sola; vecchia o illeggibile non vale", () => {
    const file = fileChiusuraChiesta(cartellaNuova());
    const ora = 1_800_000_000_000;
    expect(prendiRichiestaChiusura(file, ora)).toEqual({ stato: "nessuna" });
    scriviRichiestaChiusura(file, ora);
    expect(richiestaInAttesa(file, ora + MINUTO)).toBe(ora);
    expect(richiestaInAttesa(file, ora + RICHIESTA_VALIDA_MS)).toBeNull();
    expect(prendiRichiestaChiusura(file, ora + MINUTO)).toEqual({ stato: "valida", chiesta: ora, da: "piattaforma", titolo: null });
    expect(existsSync(file)).toBe(false);
    expect(prendiRichiestaChiusura(file, ora + MINUTO)).toEqual({ stato: "nessuna" });

    scriviRichiestaChiusura(file, ora);
    expect(prendiRichiestaChiusura(file, ora + RICHIESTA_VALIDA_MS + 1)).toEqual({ stato: "scaduta", chiesta: ora, da: "piattaforma", titolo: null });
    // dal futuro non vale: gli orologi non tornano
    scriviRichiestaChiusura(file, ora + 10 * MINUTO);
    expect(prendiRichiestaChiusura(file, ora)).toEqual({ stato: "scaduta", chiesta: ora + 10 * MINUTO, da: "piattaforma", titolo: null });
    writeFileSync(file, "non è json");
    expect(prendiRichiestaChiusura(file, ora)).toEqual({ stato: "scaduta", chiesta: null, da: "piattaforma", titolo: null });
    expect(existsSync(file)).toBe(false);
  });

  test("dal sito, per un titolo solo: il titolo viaggia, e uno storto non passa", () => {
    const file = fileChiusuraUna(cartellaNuova());
    const ora = 1_800_000_000_000;
    scriviRichiestaChiusura(file, ora, { da: "sito", titolo: "ENI.MI" });
    expect(prendiRichiestaChiusura(file, ora)).toEqual({ stato: "valida", chiesta: ora, da: "sito", titolo: "ENI.MI" });
    expect(() => scriviRichiestaChiusura(file, ora, { titolo: "eni; rm -rf" })).toThrow("titolo non valido");
    writeFileSync(file, JSON.stringify({ chiesta: ora, da: "sito", titolo: "../../storto" }));
    expect(prendiRichiestaChiusura(file, ora)).toMatchObject({ stato: "valida", titolo: null });
  });
});

describe("il desk e il tasto della piattaforma", () => {
  test("propone di chiudere ogni posizione, long e short; si registra solo col mio tocco, e poi il desk continua", async () => {
    const { b, file } = deskColTasto(CON_SHORT);
    await proposta(b, "ALFA", "09:41");
    await procedi(b);
    b.fonte.scrivi("BETA", b.ts("09:42"), 98);
    b.alle("09:43");
    await b.giro();
    await procedi(b);
    expect((await b.esecutore.posizioni()).map((p) => `${p.titolo} ${p.verso ?? "long"}`)).toEqual(["ALFA long", "BETA short"]);

    scriviRichiestaChiusura(file);
    b.alle("09:44");
    await b.giro();
    expect(existsSync(file)).toBe(false);
    expect((await b.preparazioni()).map((p) => `${p.lato} ${p.titolo}`).sort()).toEqual(["compra BETA", "vendi ALFA"]);
    // Niente è ancora registrato: le chiusure aspettano il mio tocco.
    expect((await b.movimenti()).map((m) => `${m.lato} ${m.titolo}`)).toEqual(["compra ALFA", "vendi BETA"]);
    expect(b.tg.testi().some((t) => t.includes("✋ Dalla piattaforma mi hai chiesto di chiudere tutte le posizioni aperte: ti propongo di chiudere ALFA, BETA (short)"))).toBe(true);
    expect(b.tg.domande().at(-1)!.text).toContain("tasto della piattaforma");
    expect(b.eventi("io", "chiusura_a_mano").map((e) => e.dati.esito)).toEqual(["si"]);
    expect(b.eventi("sistema", "chiusura").map((e) => `${e.titolo} ${e.dati.motivo}`).sort()).toEqual(["ALFA a_mano", "BETA a_mano"]);

    // Il minuto dopo la richiesta non c'è più: nessuna proposta in più.
    b.alle("09:45");
    await b.giro();
    expect(await b.preparazioni()).toHaveLength(2);

    for (const d of b.tg.domande().slice(-2)) b.tg.tocca("si", d.message_id);
    await b.desk.ricevi();
    expect(await b.esecutore.posizioni()).toHaveLength(0);
    expect((await b.movimenti()).filter((m) => m.risultato !== null).map((m) => m.motivo)).toEqual(["a_mano", "a_mano"]);

    // Non è /stop: con un segnale nuovo il desk torna a proporre.
    expect(b.desk.stato.fermo).toBe(false);
    await proposta(b, "ALFA", "09:50", 105);
    expect((await b.preparazioni()).map((p) => `${p.lato} ${p.titolo}`)).toEqual(["compra ALFA"]);
  });

  test("se lascio stare una chiusura, la posizione resta; toccando di nuovo il tasto si ripropone", async () => {
    const { b, file } = deskColTasto();
    await proposta(b, "ALFA", "09:41");
    await procedi(b);
    scriviRichiestaChiusura(file);
    b.alle("09:44");
    await b.giro();
    b.tg.tocca("no");
    await b.desk.ricevi();
    expect(await b.esecutore.posizioni()).toHaveLength(1);
    b.alle("09:45");
    await b.giro();
    expect(await b.preparazioni()).toHaveLength(0);

    scriviRichiestaChiusura(file);
    b.alle("09:46");
    await b.giro();
    expect((await b.preparazioni()).map((p) => `${p.lato} ${p.titolo}`)).toEqual(["vendi ALFA"]);
  });

  test("una richiesta vecchia, o a borsa ferma, non chiude niente e lo dice", async () => {
    const { b, file } = deskColTasto();
    await proposta(b, "ALFA", "09:41");
    await procedi(b);
    writeFileSync(file, JSON.stringify({ chiesta: Date.now() - RICHIESTA_VALIDA_MS - MINUTO, da: "piattaforma" }));
    b.alle("09:44");
    await b.giro();
    expect(existsSync(file)).toBe(false);
    expect(await b.preparazioni()).toHaveLength(0);
    expect(b.tg.testi().at(-1)!).toContain("dopo più di 5 minuti");

    // Il giorno dopo, prima che il desk cominci a guardare i prezzi: la posizione resta.
    b.giorno = "2026-03-04";
    b.alle("09:20");
    scriviRichiestaChiusura(file);
    await b.giro();
    expect(existsSync(file)).toBe(false);
    expect(await b.preparazioni()).toHaveLength(0);
    expect(await b.esecutore.posizioni()).toHaveLength(1);
    expect(b.tg.testi().some((t) => t.includes("il desk comincia a guardare i prezzi alle 09:35: non chiudo niente"))).toBe(true);
    expect(b.eventi("io", "chiusura_a_mano").map((e) => e.dati.esito)).toEqual(["no"]);
  });

  test("dal sito, una posizione sola: propone di chiudere solo quella, le altre restano", async () => {
    const { b, una } = deskColTasto(CON_SHORT);
    await proposta(b, "ALFA", "09:41");
    await procedi(b);
    b.fonte.scrivi("BETA", b.ts("09:42"), 98);
    b.alle("09:43");
    await b.giro();
    await procedi(b);
    expect(await b.esecutore.posizioni()).toHaveLength(2);

    scriviRichiestaChiusura(una, Date.now(), { da: "sito", titolo: "BETA" });
    b.alle("09:44");
    await b.giro();
    expect(existsSync(una)).toBe(false);
    expect((await b.preparazioni()).map((p) => `${p.lato} ${p.titolo}`)).toEqual(["compra BETA"]);
    expect(b.tg.testi().some((t) => t.includes("✋ Dal sito mi hai chiesto di chiudere BETA (short): ti propongo di chiuderla. Le altre posizioni restano come sono"))).toBe(true);
    expect(b.eventi("io", "chiusura_a_mano").map((e) => [e.titolo, e.dati.esito, e.dati.da])).toEqual([["BETA", "si", "sito"]]);
    // registrata solo col mio tocco; ALFA resta aperta e sorvegliata
    b.tg.tocca("si", b.tg.domande().at(-1)!.message_id);
    await b.desk.ricevi();
    expect((await b.esecutore.posizioni()).map((p) => p.titolo)).toEqual(["ALFA"]);
    b.alle("09:45");
    await b.giro();
    expect(await b.preparazioni()).toHaveLength(0);
  });

  test("dal sito: un titolo che non è aperto, o una richiesta che non dice quale, non chiude niente", async () => {
    const { b, una } = deskColTasto();
    await proposta(b, "ALFA", "09:41");
    await procedi(b);
    scriviRichiestaChiusura(una, Date.now(), { da: "sito", titolo: "GAMMA" });
    b.alle("09:44");
    await b.giro();
    expect(b.tg.testi().at(-1)!).toEndWith("✋ Dal sito mi hai chiesto di chiudere GAMMA, ma non è tra le posizioni aperte: non chiudo niente.");
    // senza titolo, nel file di una posizione sola, non vuol dire «tutte»
    writeFileSync(una, JSON.stringify({ chiesta: Date.now(), da: "sito" }));
    b.alle("09:45");
    await b.giro();
    expect(b.tg.testi().at(-1)!).toContain("non si capisce quale: non chiudo niente");
    expect(await b.preparazioni()).toHaveLength(0);
    expect(await b.esecutore.posizioni()).toHaveLength(1);
  });

  test("senza posizioni lo dice e basta", async () => {
    const { b, file } = deskColTasto();
    scriviRichiestaChiusura(file);
    b.alle("09:44");
    await b.giro();
    expect(b.tg.testi().at(-1)!).toContain("ma non ce n'è nessuna");
    expect(await b.preparazioni()).toHaveLength(0);
  });

  test("un desk che non guarda il file (replay, addestramento) non lo tocca", async () => {
    const casa = cartellaNuova();
    const file = fileChiusuraChiesta(casa);
    const b = banco({ casa });
    await proposta(b, "ALFA", "09:41");
    await procedi(b);
    scriviRichiestaChiusura(file);
    b.alle("09:44");
    await b.giro();
    expect(existsSync(file)).toBe(true);
    expect(await b.preparazioni()).toHaveLength(0);
  });
});
