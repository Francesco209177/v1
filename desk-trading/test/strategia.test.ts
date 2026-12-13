import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { INGRESSI, testoRegole, USCITE } from "../ricerca/candidate.ts";
import { leggiRegole } from "../src/regole.ts";
import { CambiRegole, cartellaCopie, conRegole, type DeskRegole, MENU, metti, rimettiPrima, sceltaDi } from "../src/strategia.ts";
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
    expect(MENU.ingressi.map((i) => i.nome)).toEqual(INGRESSI.map((i) => i.nome));
    expect(MENU.uscite.map((u) => u.codice)).toEqual(USCITE.map((u) => u.codice));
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
    expect(readdirSync(cartellaCopie(d.casa))).toEqual(["2026-12-14T22-30-00-000Z.md", "2026-12-14T22-30-00-001Z.md"]);
    // indietro: l'ultima copia, cioè le regole di prima
    rimettiPrima(d.regole, d.casa);
    expect(sceltaDi(readFileSync(d.regole, "utf8"))).toEqual({ ingresso: "segue-1.5-dopo-30", uscita: "A", modo: "short" });
  });

  test("ogni voce del menu, in ogni verso, il desk la legge e il sito la riconosce", () => {
    for (const ingresso of INGRESSI) {
      for (const modo of ["long", "short", "insieme"] as const) {
        const uscita = USCITE[(ingresso.nome.length + modo.length) % USCITE.length]!;
        const testo = conRegole(REGOLE_PROVA, testoRegole(ingresso, uscita, modo));
        expect(() => leggiRegole(testo)).not.toThrow();
        expect(sceltaDi(testo)).toEqual({ ingresso: ingresso.nome, uscita: uscita.codice, modo });
      }
    }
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
