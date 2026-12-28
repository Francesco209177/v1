// Il desk della Germania: regole scritte una volta sola, servizio a parte senza Telegram, una giornata intera di Slancio con
// prezzi finti, e la piattaforma che lo mostra solo quando c'è.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { Automatico } from "../src/automatico.ts";
import { Cervello, MotoreFinto } from "../src/cervello.ts";
import { ambienteGermania, accendi, casaDellaFonte, prepara, regoleGermania, spegni, TITOLI_GERMANIA } from "../src/germania.ts";
import { istante, minutiLocali, OrologioSpostato } from "../src/orologio.ts";
import { ambienteDi } from "../src/percorsi.ts";
import { deskDiCasa, Piattaforma } from "../src/piattaforma.ts";
import { proveDi } from "../src/prove.ts";
import { leggiRegole } from "../src/regole.ts";
import { fileUnita, type Sistema } from "../src/servizio.ts";
import { servitoreConSito } from "../src/sito-pc.ts";
import { SLANCIO_SCELTA, usaSlancio } from "../src/slancio.ts";
import { sceltaDi } from "../src/strategia.ts";
import type { Barra } from "../src/tipi.ts";
import { cartellaNuova } from "./aiuti.ts";

const MIN = 60_000;
/** Un lunedì di borsa aperta a Francoforte. */
const GIORNO = "2026-12-07";
const alle = (m: number) => +istante(GIORNO, m, "Europe/Berlin");

function conFonte(casa: string) {
  mkdirSync(join(casa, ".desk-trading-nasdaq"), { recursive: true });
  writeFileSync(join(casa, ".desk-trading-nasdaq", "fonte.json"), JSON.stringify({ fonte: "eodhd" }));
  writeFileSync(join(casa, ".desk-trading-nasdaq", "secrets.json"), JSON.stringify({ chiave_fonte: "chiavefinta123" }), { mode: 0o600 });
}

describe("Le regole e i posti", () => {
  test("sono Slancio, le stesse di Milano, su titoli di Xetra", () => {
    const r = leggiRegole(regoleGermania());
    expect(usaSlancio(r)).toBe(true);
    expect(sceltaDi(regoleGermania())).toEqual(SLANCIO_SCELTA);
    expect(r.orari).toMatchObject({ borsa: "XETRA", fuso: "Europe/Berlin", apertura: 540, chiusura: 1035 });
    expect(r.limiti).toMatchObject({ capitale: 3000, posizioniAperte: 7, operazioniGiorno: 7 });
    expect(new Set(r.titoli).size).toBe(37);
    expect(TITOLI_GERMANIA.every((t) => /^[A-Z0-9]+\.XETRA$/.test(t))).toBe(true);
  });

  test("si scrivono una volta sola: quelle che ci sono non si toccano", () => {
    const [casa, progetto] = [cartellaNuova(), cartellaNuova()];
    expect(prepara(casa, progetto)).toBe(true);
    const file = ambienteGermania({}, casa, progetto).DESK_REGOLE!;
    writeFileSync(file, "cambiate a mano");
    expect(prepara(casa, progetto)).toBe(false);
    expect(readFileSync(file, "utf8")).toBe("cambiate a mano");
  });

  test("piattaforma e servizi la conoscono solo dopo la prima accensione", () => {
    const [casa, progetto] = [cartellaNuova(), cartellaNuova()];
    expect(deskDiCasa({}, casa, progetto).map((d) => d.id)).toEqual(["milano", "nasdaq"]);
    expect(proveDi({ HOME: casa }).map((p) => p.nome)).toEqual(["Milano", "Nasdaq"]);
    prepara(casa, progetto);
    expect(deskDiCasa({}, casa, progetto)[2]).toEqual({ id: "germania", nome: "Germania", valuta: "€", casa: join(casa, ".desk-trading-germania"), barre: join(progetto, "dati", "barre-germania"), regole: join(progetto, "REGOLE.germania.md") });
    expect(proveDi({ HOME: casa }).map((p) => p.nome)).toEqual(["Milano", "Nasdaq", "Germania"]);
  });
});

test("la piattaforma già aperta la vede comparire e sparire, senza riavvii", async () => {
  const [casa, progetto] = [cartellaNuova(), cartellaNuova()];
  const p = new Piattaforma(() => deskDiCasa({}, casa, progetto), () => alle(600), "Europe/Rome");
  const pagina = servitoreConSito(p, { casa: cartellaNuova(), bot: () => null });
  const viste = async () => ((await pagina(new Request("http://localhost:4180/api/sito", { headers: { host: "localhost:4180" } })).json()) as { desk: { id: string }[] }).desk.map((d) => d.id);
  const elenco = p.desk;
  expect(await viste()).toEqual(["milano", "nasdaq"]);
  prepara(casa, progetto);
  expect(await viste()).toEqual(["milano", "nasdaq", "germania"]);
  // report e cambi di regole tengono in mano lo stesso elenco: lo vedono aggiornato
  expect(elenco.map((d) => d.id)).toEqual(["milano", "nasdaq", "germania"]);
  writeFileSync(join(casa, ".desk-trading-germania", "spenta"), "");
  expect(await viste()).toEqual(["milano", "nasdaq"]);
});

describe("Il servizio", () => {
  function sistema(casa: string) {
    const lanciati: string[] = [];
    const righe: string[] = [];
    const s: Sistema = {
      piattaforma: "linux",
      ambiente: { XDG_CONFIG_HOME: join(casa, "config"), HOME: casa, DESK_HOME: "/altrove" },
      dove: (c) => (c === "systemctl" ? "/usr/bin/systemctl" : c === "claude" ? "/usr/bin/claude" : null),
      esegui: (c) => {
        lanciati.push(c.join(" "));
        const spenta = c.includes("is-active") && !lanciati.some((x) => x.includes("enable --now"));
        return { codice: 0, uscita: c.includes("is-active") ? (spenta ? "inactive" : "active") : "" };
      },
      bun: "/bin/bun",
      progetto: join(casa, "progetto"),
      di: (r) => righe.push(r),
    };
    mkdirSync(s.progetto, { recursive: true });
    return { s, lanciati, righe };
  }

  test("senza la fonte degli altri desk non si accende e non scrive niente", () => {
    const casa = cartellaNuova();
    const { s, righe, lanciati } = sistema(casa);
    expect(casaDellaFonte(casa)).toBeNull();
    expect(accendi(s, 0)).toBe(false);
    expect(righe.join("\n")).toContain("Non trovo la fonte dei prezzi");
    expect(lanciati).toEqual([]);
    expect(existsSync(join(casa, ".desk-trading-germania"))).toBe(false);
  });

  test("accende solo il suo servizio, e non parla di Telegram", () => {
    const casa = cartellaNuova();
    conFonte(casa);
    const { s, righe, lanciati } = sistema(casa);
    expect(casaDellaFonte(casa)).toBe(join(casa, ".desk-trading-nasdaq"));
    expect(accendi(s, 0)).toBe(true);
    const unita = readFileSync(join(dirname(fileUnita(s.ambiente)), "desk-prova-germania.service"), "utf8");
    expect(unita).toContain("run src/germania.ts automatico\n");
    // i file scelti a mano per Milano non valgono qui
    expect(unita).not.toContain("DESK_HOME");
    expect(lanciati.join("\n")).not.toMatch(/desk-prova-(milano|nasdaq)/);
    expect(righe.join("\n")).toContain("Germania: prova automatica ACCESA");
    expect(righe.join("\n")).not.toContain("Telegram");
  });

  test("spenta apposta sparisce da sito e avvisi, e riaccesa ritrova il suo conto", () => {
    const casa = cartellaNuova();
    conFonte(casa);
    const { s, lanciati } = sistema(casa);
    accendi(s, 0);
    const conto = join(casa, ".desk-trading-germania", "conto-di-prova");
    writeFileSync(conto, "3012");
    const viste = () => [deskDiCasa({}, casa, s.progetto).length, proveDi({ HOME: casa }).length];
    expect(viste()).toEqual([3, 3]);
    expect(spegni(s)).toBe(true);
    expect(viste()).toEqual([2, 2]);
    expect(lanciati.at(-1)).toBe("systemctl --user disable --now desk-prova-germania.service");
    accendi(s, 0);
    expect(viste()).toEqual([3, 3]);
    expect(readFileSync(conto, "utf8")).toBe("3012");
  });
});

/** Trenta minuti in linea retta fino al movimento, poi fermo: né stop né obiettivo, si esce dopo un'ora. */
const barreDi = (movimento: number, finoA: number): Barra[] =>
  Array.from({ length: Math.max(0, Math.min(495, Math.floor((finoA - alle(540)) / MIN))) }, (_, i) => {
    const p = 100 * (1 + (movimento * Math.min(i, 29)) / 29);
    return { t: alle(540) + i * MIN, o: p, h: p, l: p, c: p, v: 1000 };
  });

test("una giornata intera: sette operazioni alle 09:31, tutte fuori dopo un'ora, e il sito le mostra", async () => {
  const [casa, progetto] = [cartellaNuova(), cartellaNuova()];
  prepara(casa, progetto);
  const desk = deskDiCasa({}, casa, progetto);
  const g = desk[2]!;
  const regole = leggiRegole(readFileSync(g.regole, "utf8"));
  // i primi nove si muovono, metà su e metà giù; gli altri stanno fermi
  const mosse = new Map(regole.titoli.map((t, i) => [t, i < 9 ? (i % 2 ? -1 : 1) * (0.006 + i * 0.001) : 0]));
  let vero = alle(540);
  const cervello = new MotoreFinto();
  cervello.gestore = () => ({ decisione: "proponi", perche: "prova", fiducia: "media" });
  const righe: string[] = [];
  const orologio = new OrologioSpostato(vero);
  orologio.imposta(vero);
  const prova = new Automatico({
    regole,
    orologio,
    vero: () => vero,
    fonte: { nome: "finta", barre: async (t) => barreDi(mosse.get(t)!, vero) },
    cervello: new Cervello(cervello.motore),
    gestore: "nessuno",
    ambiente: ambienteDi("replay", "automatica", g.casa),
    manda: async () => true,
    salvaBarreIn: g.barre,
    di: (r) => righe.push(r),
  });
  await prova.avvia();
  // i minuti dove succede qualcosa: l'apertura, la scelta, l'uscita dopo un'ora, la chiusura del desk
  for (const m of [540, 541, 560, 569, 570, 571, 572, 600, 630, 631, 632, 633, 1034, 1035, 1036]) {
    vero = alle(m);
    orologio.imposta(vero + 5000);
    await prova.giro();
  }
  const movimenti = await prova.esecutore.movimenti();
  const ora = (t: number) => minutiLocali(t, "Europe/Berlin");
  const [entrate, uscite] = [movimenti.slice(0, 7), movimenti.slice(7)];
  expect(entrate.map((m) => m.titolo)).toEqual(regole.titoli.slice(2, 9).reverse());
  expect(entrate.every((m) => ora(m.ts) === 571)).toBe(true);
  expect(uscite.length).toBe(7);
  expect(uscite.every((m) => ora(m.ts) >= 631 && ora(m.ts) <= 633)).toBe(true);
  expect(await prova.esecutore.posizioni()).toEqual([]);

  const piattaforma = new Piattaforma(desk, () => alle(1038), "Europe/Rome");
  const d = piattaforma.essenziale().desk.find((x) => x.id === "germania")!;
  expect(d).toMatchObject({ nome: "Germania", valuta: "€", giorno: GIORNO });
  const sito = servitoreConSito(piattaforma, { casa: cartellaNuova(), bot: () => null });
  const dati = (await sito(new Request("http://localhost:4180/api/sito", { headers: { host: "localhost:4180" } })).json()) as { desk: { id: string; operazioni: unknown[] }[] };
  expect(dati.desk.map((x) => x.id)).toEqual(["milano", "nasdaq", "germania"]);
  expect(dati.desk[2]!.operazioni.length).toBeGreaterThan(0);
  expect(dati).not.toHaveProperty("londra");
});
