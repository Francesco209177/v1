import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { INGRESSI, INGRESSI_MENU, testoRegole, USCITE, USCITE_DINAMICHE, USCITE_MENU } from "../ricerca/candidate.ts";
import { leggiRegole } from "../src/regole.ts";
import {
  alLavoro,
  CambiRegole,
  cartellaCopie,
  conRegole,
  COPIE_SUL_SITO,
  copieDi,
  type DeskRegole,
  etichettaStrategia,
  MENU,
  metti,
  quandoCopia,
  RegistroStrategie,
  rimettiCopia,
  rimettiPrima,
  sceltaDi,
} from "../src/strategia.ts";
import { cartellaNuova, REGOLE_PROVA } from "./aiuti.ts";

// Le regole di prova sono del NYSE: il desk lavora dalle 08:55 (note del mattino meno cinque minuti) alle 16:45 di New
// York (chiusura più l'ora per la pagella). Lunedì 14 dicembre 2026.
const NY_MEZZOGIORNO = Date.parse("2026-12-14T17:00:00Z");
const NY_SERA = Date.parse("2026-12-14T22:30:00Z");

function deskDiProva(testo = REGOLE_PROVA): DeskRegole {
  const casa = cartellaNuova();
  const regole = join(casa, "REGOLE.md");
  writeFileSync(regole, testo);
  return { id: "milano", nome: "Milano", casa, regole };
}

const fuoriRegole = (testo: string) => testo.replace(/## Regole[\s\S]*?(?=\n## )/, "");

describe("La strategia: le voci del menu dello studio", () => {
  test("il menu è quello di metti.ts, con le sue parole", () => {
    expect(MENU.ingressi.map((i) => i.nome)).toEqual([...INGRESSI.map((i) => i.nome), "segue-1.5-mosse"]);
    expect(INGRESSI).toHaveLength(17);
    expect(MENU.uscite.map((u) => u.codice)).toEqual([...USCITE.map((u) => u.codice), "P10", "P20", "P40"]);
    expect(new Set(USCITE_MENU.map((u) => u.codice)).size).toBe(USCITE_MENU.length);
    // i bottoni del telefono portano sigle di quattro caratteri al massimo
    expect(USCITE_MENU.every((u) => /^[A-Z0-9]{1,4}$/.test(u.codice))).toBe(true);
    expect(MENU.ingressi.every((i) => i.idea.length > 10)).toBe(true);
  });

  test("metti: cambia solo le regole d'ingresso e d'uscita, salva prima una copia, e riconosce la voce messa", () => {
    const d = deskDiProva();
    expect(sceltaDi(REGOLE_PROVA)).toBeNull();
    const { copia, lette } = metti(d.regole, d.casa, { ingresso: "segue-1.5-dopo-30", uscita: "A", modo: "short" }, new Date(NY_SERA));
    expect(readFileSync(copia, "utf8")).toBe(REGOLE_PROVA);
    const dopo = readFileSync(d.regole, "utf8");
    expect(fuoriRegole(dopo).replace(/\n+/g, "\n")).toBe(fuoriRegole(REGOLE_PROVA).replace(/\n+/g, "\n"));
    expect(lette.regole.map((r) => r.verso)).toEqual(["short"]);
    // il desk ripulisce «1.5» in «1-5» nei nomi: la voce si riconosce lo stesso
    expect(sceltaDi(dopo)).toEqual({ ingresso: "segue-1.5-dopo-30", uscita: "A", modo: "short" });
    // la seconda nello stesso millesimo: due copie, in ordine
    metti(d.regole, d.casa, { ingresso: "rottura-60", uscita: "D", modo: "insieme" }, new Date(NY_SERA));
    expect(sceltaDi(readFileSync(d.regole, "utf8"))).toEqual({ ingresso: "rottura-60", uscita: "D", modo: "insieme" });
    expect(readdirSync(cartellaCopie(d.casa)).sort()).toEqual(["2026-12-14T22-30-00-000Z.md", "2026-12-14T22-30-00-001Z.md"]);
    // indietro: l'ultima copia, cioè le regole di prima
    rimettiPrima(d.regole, d.casa);
    expect(sceltaDi(readFileSync(d.regole, "utf8"))).toEqual({ ingresso: "segue-1.5-dopo-30", uscita: "A", modo: "short" });
  });

  test("ogni voce del menu, in ogni verso, il desk la legge e il sito la riconosce", () => {
    for (const ingresso of INGRESSI_MENU) {
      for (const modo of ["long", "short", "insieme"] as const) {
        const uscita = USCITE[(ingresso.nome.length + modo.length) % USCITE.length]!;
        const testo = conRegole(REGOLE_PROVA, testoRegole(ingresso, uscita, modo));
        expect(() => leggiRegole(testo)).not.toThrow();
        expect(sceltaDi(testo)).toEqual({ ingresso: ingresso.nome, uscita: uscita.codice, modo });
      }
    }
  });

  test("l'uscita dinamica si mette e si riconosce con ogni ingresso, e il vecchio menu non cambia", () => {
    for (const ingresso of INGRESSI_MENU)
      for (const uscita of USCITE_DINAMICHE) {
        const testo = conRegole(REGOLE_PROVA, testoRegole(ingresso, uscita, "insieme"));
        expect(leggiRegole(testo).regole.map((r) => r.uscita !== null)).toEqual([true, true]);
        expect(sceltaDi(testo)).toEqual({ ingresso: ingresso.nome, uscita: uscita.codice, modo: "insieme" });
      }
    expect(USCITE).toHaveLength(28);
  });

  test("una voce che non c'è, o un file senza le regole, non scrive niente", () => {
    const d = deskDiProva();
    expect(() => metti(d.regole, d.casa, { ingresso: "inventata", uscita: "A", modo: "long" })).toThrow("non è nel menu");
    expect(() => metti(d.regole, d.casa, { ingresso: "rottura-60", uscita: "ZZ", modo: "long" })).toThrow("non è nel menu");
    expect(readFileSync(d.regole, "utf8")).toBe(REGOLE_PROVA);
    expect(existsSync(cartellaCopie(d.casa))).toBe(false);
    expect(() => rimettiPrima(d.regole, d.casa)).toThrow("nessuna copia");
  });
});

describe("I cambi chiesti dal sito", () => {
  function cambi(adesso: number) {
    const d = deskDiProva();
    const riavviati: string[] = [];
    let ora = adesso;
    const c = new CambiRegole({
      desk: [d],
      file: join(cartellaNuova(), "regole-in-attesa.json"),
      adesso: () => ora,
      riavvia: (x) => {
        riavviati.push(x.id);
        return "Ho riacceso la prova di Milano: usa già le regole nuove.";
      },
    });
    return { c, d, riavviati, alle: (t: number) => (ora = t) };
  }

  test("fuori dall'orario del desk: si mette subito, con la copia, e la prova riparte", () => {
    const { c, d, riavviati } = cambi(NY_SERA);
    expect(c.stato("milano")).toMatchObject({ attuale: null, nomi: ["gradino"], errore: null, inAttesa: null, indietro: false });
    const testo = c.chiedi("milano", { tipo: "scelta", ingresso: "rottura-60", uscita: "D", modo: "insieme" });
    expect(testo).toContain("📝 Milano, regole nuove: rottura della prima ora");
    expect(testo).toContain("✅ Milano: regole cambiate (rottura-60-long, rottura-60-short)");
    expect(testo).toContain("Ho riacceso la prova di Milano");
    expect(riavviati).toEqual(["milano"]);
    expect(c.stato("milano")).toMatchObject({ attuale: { ingresso: "rottura-60", uscita: "D", modo: "insieme" }, inAttesa: null, indietro: true });
    // la stessa voce di nuovo: niente da fare
    expect(c.chiedi("milano", { tipo: "scelta", ingresso: "rottura-60", uscita: "D", modo: "insieme" })).toBe("Milano ha già queste regole: non cambio niente.");
    expect(riavviati).toHaveLength(1);
    // indietro: le regole di prima
    expect(c.chiedi("milano", { tipo: "indietro" })).toContain("↩️ Milano: rimesse le regole di prima.");
    expect(readFileSync(d.regole, "utf8")).toBe(REGOLE_PROVA);
    expect(riavviati).toHaveLength(2);
  });

  test("col desk al lavoro: resta in attesa, si può annullare, e si mette da solo quando ha finito", () => {
    const { c, d, riavviati, alle } = cambi(NY_MEZZOGIORNO);
    const testo = c.chiedi("milano", { tipo: "scelta", ingresso: "segue-1.5", uscita: "C", modo: "long" });
    expect(testo).toContain("Il desk adesso è al lavoro: le metto quando ha finito la giornata");
    expect(readFileSync(d.regole, "utf8")).toBe(REGOLE_PROVA);
    expect(c.stato("milano")!.inAttesa).toEqual({ tipo: "scelta", ingresso: "segue-1.5", uscita: "C", modo: "long", chiesta: NY_MEZZOGIORNO });
    expect(c.applica()).toEqual([]);
    expect(c.annulla("milano")).toBe("↩️ Annullato: Milano tiene le regole di adesso.");
    expect(c.annulla("milano")).toContain("non c'era nessun cambio in attesa");
    expect(c.stato("milano")!.inAttesa).toBeNull();

    // chiesto di nuovo: un'altra scelta prende il posto della prima
    c.chiedi("milano", { tipo: "scelta", ingresso: "segue-1.5", uscita: "C", modo: "long" });
    c.chiedi("milano", { tipo: "scelta", ingresso: "segue-2.0", uscita: "A", modo: "insieme" });
    expect(c.stato("milano")!.inAttesa).toMatchObject({ ingresso: "segue-2.0", uscita: "A", modo: "insieme" });
    // alle 16:30 di New York c'è ancora la pagella da fare: no; alle 17:30 sì
    alle(Date.parse("2026-12-14T21:30:00Z"));
    expect(c.applica()).toEqual([]);
    alle(NY_SERA);
    const fatti = c.applica();
    expect(fatti).toHaveLength(1);
    expect(fatti[0]).toStartWith("✅ Milano: regole cambiate (segue-2-0-long, segue-2-0-short).");
    expect(riavviati).toEqual(["milano"]);
    expect(sceltaDi(readFileSync(d.regole, "utf8"))).toEqual({ ingresso: "segue-2.0", uscita: "A", modo: "insieme" });
    expect(c.stato("milano")!.inAttesa).toBeNull();
    expect(c.applica()).toEqual([]);
  });

  test("richieste che non vanno: desk sconosciuto, voce fuori menu, niente copie da rimettere, file rovinato", () => {
    const { c, d, riavviati } = cambi(NY_SERA);
    expect(c.chiedi("tokyo", { tipo: "indietro" })).toBe("Questo desk non lo conosco: non cambio niente.");
    expect(c.chiedi("milano", { tipo: "scelta", ingresso: "inventata", uscita: "A", modo: "long" })).toBe("Questa scelta non è nel menu: non cambio niente.");
    expect(c.chiedi("milano", { tipo: "indietro" })).toBe("Di Milano non c'è nessuna copia delle regole di prima: non ho niente da rimettere.");
    expect(riavviati).toEqual([]);
    // un file delle regole che il desk non legge: lo dice, e non lo tocca
    writeFileSync(d.regole, "# niente\n");
    expect(c.stato("milano")).toMatchObject({ attuale: null, errore: expect.any(String) });
    const testo = c.chiedi("milano", { tipo: "scelta", ingresso: "rottura-60", uscita: "D", modo: "insieme" });
    expect(testo).toContain("⚠️ Milano: le regole non le ho cambiate");
    expect(readFileSync(d.regole, "utf8")).toBe("# niente\n");
    expect(riavviati).toEqual([]);
  });
});

/** Come il bot scrive l'ora di una copia: nell'ora del PC. */
function oraDelPc(t: number): string {
  const x = new Date(t);
  const due = (n: number) => String(n).padStart(2, "0");
  return `${x.getDate() === 8 || x.getDate() === 11 ? "l'" : "il "}${due(x.getDate())}/${due(x.getMonth() + 1)} alle ${due(x.getHours())}:${due(x.getMinutes())}`;
}

describe("Le copie delle regole: sceglierne una", () => {
  test("il nome di una copia è l'ora in cui è stata salvata", () => {
    expect(quandoCopia("2026-12-14T22-30-00-001Z")).toBe(Date.parse("2026-12-14T22:30:00.001Z"));
    for (const no of ["2026-12-14T22-30-00Z", "../REGOLE", "2026-12-14T22:30:00.000Z", ""]) expect(quandoCopia(no)).toBeNull();
  });

  test("rimettiCopia: rimette quella scelta, intera, salvando prima le regole di adesso", () => {
    const d = deskDiProva();
    metti(d.regole, d.casa, { ingresso: "rottura-60", uscita: "D", modo: "insieme" }, new Date(NY_SERA));
    metti(d.regole, d.casa, { ingresso: "segue-2.0", uscita: "A", modo: "long" }, new Date(NY_SERA + 60_000));
    const [prima, seconda] = copieDi(d.casa).map((f) => f.replace(/\.md$/, ""));
    expect(readFileSync(join(cartellaCopie(d.casa), `${seconda}.md`), "utf8")).toContain("rottura-60-long");
    // la più vecchia: le regole di prova di partenza
    const { copia, lette } = rimettiCopia(d.regole, d.casa, prima!, new Date(NY_SERA + 120_000));
    expect(readFileSync(d.regole, "utf8")).toBe(REGOLE_PROVA);
    expect(lette.regole.map((r) => r.nome)).toEqual(["gradino"]);
    expect(sceltaDi(readFileSync(copia!, "utf8"))).toEqual({ ingresso: "segue-2.0", uscita: "A", modo: "long" });
    expect(copieDi(d.casa)).toHaveLength(3);
    // la stessa di nuovo: sono già quelle, non salva niente
    expect(rimettiCopia(d.regole, d.casa, prima!, new Date(NY_SERA + 180_000)).copia).toBeNull();
    expect(copieDi(d.casa)).toHaveLength(3);
    // nomi che non sono copie, o copie che non ci sono: non tocca niente
    for (const no of ["../REGOLE", "2026-01-01T00-00-00-000Z"]) expect(() => rimettiCopia(d.regole, d.casa, no)).toThrow("Questa copia non c'è");
    // una copia che il desk non capisce: non la mette
    writeFileSync(join(cartellaCopie(d.casa), "2026-01-01T00-00-00-000Z.md"), "# niente\n");
    expect(() => rimettiCopia(d.regole, d.casa, "2026-01-01T00-00-00-000Z")).toThrow();
    expect(readFileSync(d.regole, "utf8")).toBe(REGOLE_PROVA);
    expect(copieDi(d.casa)).toHaveLength(4);
  });

  test("dal sito: l'elenco delle copie, dalla più recente, e quella scelta si rimette come gli altri cambi", () => {
    const d = deskDiProva();
    let ora = NY_SERA;
    const riavviati: string[] = [];
    const c = new CambiRegole({
      desk: [d],
      file: join(cartellaNuova(), "regole-in-attesa.json"),
      adesso: () => ora,
      riavvia: (x) => {
        riavviati.push(x.id);
        return "Ho riacceso la prova.";
      },
    });
    expect(c.stato("milano")!.copie).toEqual([]);
    metti(d.regole, d.casa, { ingresso: "rottura-60", uscita: "D", modo: "insieme" }, new Date(NY_SERA));
    metti(d.regole, d.casa, { ingresso: "segue-2.0", uscita: "A", modo: "long" }, new Date(NY_SERA + 60_000));
    const copie = c.stato("milano")!.copie!;
    expect(copie.map((x) => [x.quando, x.scelta, x.nomi])).toEqual([
      [NY_SERA + 60_000, { ingresso: "rottura-60", uscita: "D", modo: "insieme" }, ["rottura-60-long", "rottura-60-short"]],
      [NY_SERA, null, ["gradino"]],
    ]);
    // col desk al lavoro resta in attesa
    ora = NY_MEZZOGIORNO + 86_400_000;
    const attesa = c.chiedi("milano", { tipo: "copia", nome: copie[1]!.nome });
    expect(attesa).toBe(`📝 Milano, rimettere le regole salvate ${oraDelPc(NY_SERA)} (regole scritte a mano: gradino).\nIl desk adesso è al lavoro: le metto quando ha finito la giornata, e poi riavvio la prova. Fino ad allora puoi annullare dal sito.`);
    expect(c.stato("milano")!.inAttesa).toEqual({ tipo: "copia", nome: copie[1]!.nome, chiesta: ora });
    expect(riavviati).toEqual([]);
    // la sera si mette
    ora = NY_SERA + 86_400_000;
    expect(c.applica()).toEqual([`↩️ Milano: rimesse le regole salvate ${oraDelPc(NY_SERA)} (regole scritte a mano: gradino). Quelle di prima sono salvate. Ho riacceso la prova.`]);
    expect(readFileSync(d.regole, "utf8")).toBe(REGOLE_PROVA);
    expect(riavviati).toEqual(["milano"]);
    // la stessa di nuovo: già quelle
    expect(c.chiedi("milano", { tipo: "copia", nome: copie[1]!.nome })).toContain("sono già quelle di adesso: non cambio niente.");
    expect(riavviati).toEqual(["milano"]);
    // una copia che non c'è
    expect(c.chiedi("milano", { tipo: "copia", nome: "2020-01-01T00-00-00-000Z" })).toBe("Di Milano questa copia delle regole non c'è (forse è stata tolta): non cambio niente.");
    // il sito ne mostra solo le ultime
    for (let i = 0; i < COPIE_SUL_SITO + 3; i++) writeFileSync(join(cartellaCopie(d.casa), `2027-01-${String(i + 1).padStart(2, "0")}T10-00-00-000Z.md`), REGOLE_PROVA);
    const ultime = c.stato("milano")!.copie!;
    expect(ultime).toHaveLength(COPIE_SUL_SITO);
    expect(ultime[0]!.nome).toBe(`2027-01-${COPIE_SUL_SITO + 3}T10-00-00-000Z`);
  });
});

describe("La strategia di ogni giorno", () => {
  test("il registro: un giorno si scrive una volta sola", () => {
    const file = join(cartellaNuova(), "sito", "strategie.json");
    const r = new RegistroStrategie(file);
    expect(r.leggi()).toEqual({});
    expect(r.di("milano", "2026-12-14")).toBeUndefined();
    const voce = { scelta: { ingresso: "rottura-60", uscita: "D", modo: "insieme" as const }, nomi: ["rottura-60-long", "rottura-60-short"] };
    expect(r.segna("milano", "2026-12-14", voce)).toBe(true);
    expect(r.segna("milano", "2026-12-14", { scelta: null, nomi: ["altro"] })).toBe(false);
    expect(r.segna("nasdaq", "2026-12-14", { scelta: null, nomi: ["gradino"] })).toBe(true);
    expect(new RegistroStrategie(file).di("milano", "2026-12-14")).toEqual(voce);
    expect(r.di("nasdaq", "2026-12-14")).toEqual({ scelta: null, nomi: ["gradino"] });
    // una riga rovinata non si usa
    writeFileSync(file, JSON.stringify({ milano: { "2026-12-15": { scelta: { ingresso: "inventata" }, nomi: [] } } }));
    expect(r.di("milano", "2026-12-15")).toBeUndefined();
    writeFileSync(file, "{ a metà");
    expect(r.leggi()).toEqual({});
  });

  test("l'etichetta: la voce del menu, oppure i nomi delle regole scritte a mano", () => {
    expect(etichettaStrategia({ scelta: { ingresso: "segue-1.5", uscita: "C", modo: "insieme" }, nomi: [] })).toBe("segue-1.5 · C · long e short");
    expect(etichettaStrategia({ scelta: { ingresso: "rottura-60", uscita: "A", modo: "short" }, nomi: [] })).toBe("rottura-60 · A · solo short");
    expect(etichettaStrategia({ scelta: null, nomi: ["gradino", "scalino"] })).toBe("a mano: gradino, scalino");
    expect(etichettaStrategia({ scelta: null, nomi: [] })).toBe("—");
  });

  test("al lavoro: dall'apertura alla chiusura, solo nei giorni di borsa aperta", () => {
    const d = deskDiProva();
    const rotto = deskDiProva("# niente\n");
    expect(alLavoro([d, rotto], NY_MEZZOGIORNO)).toEqual([{ d, giorno: "2026-12-14" }]);
    // prima dell'apertura (9:35) e dopo la chiusura (15:45) di New York: no
    expect(alLavoro([d], Date.parse("2026-12-14T14:30:00Z"))).toEqual([]);
    expect(alLavoro([d], Date.parse("2026-12-14T14:35:00Z"))).toHaveLength(1);
    expect(alLavoro([d], Date.parse("2026-12-14T20:45:00Z"))).toEqual([]);
    // sabato e Natale: borsa chiusa
    expect(alLavoro([d], Date.parse("2026-12-19T17:00:00Z"))).toEqual([]);
    expect(alLavoro([d], Date.parse("2026-12-25T17:00:00Z"))).toEqual([]);
  });
});
