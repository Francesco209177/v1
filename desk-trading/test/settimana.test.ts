import { describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { giornoDaGuardare } from "../ricerca/giorno.ts";
import { type Desk, giornoDellaProva, lunediDaMostrare, nomeGiorno, soldi, testoSettimana } from "../ricerca/settimana.ts";
import { istante, minutiDi } from "../src/orologio.ts";
import type { Evento } from "../src/registro.ts";
import type { Orari } from "../src/regole.ts";
import { cartellaNuova } from "./aiuti.ts";

const MILANO: Orari = { borsa: "MILANO", fuso: "Europe/Rome", mioFuso: "Europe/Rome", note: null, apertura: 9 * 60, chiusura: 17 * 60 + 15, intervallo: null };
const NASDAQ: Orari = { borsa: "NASDAQ", fuso: "America/New_York", mioFuso: "Europe/Rome", note: null, apertura: 9 * 60 + 30, chiusura: 15 * 60 + 45, intervallo: null };

const quando = (giorno: string, ora: string, orari: Orari = MILANO) => +istante(giorno, minutiDi(ora)!, orari.fuso);
const ev = (giorno: string, ora: string, ruolo: string, tipo: string, dati: Record<string, unknown> = {}, orari: Orari = MILANO): Evento =>
  ({ ts: new Date(quando(giorno, ora, orari)).toISOString(), ruolo, tipo, titolo: null, testo: tipo, dati }) as Evento;
/** Un'operazione registrata: senza risultato è un'entrata, con il risultato un'uscita. */
const mossa = (giorno: string, ora: string, titolo: string, risultato: number | null, motivo = "stop", orari: Orari = MILANO): Evento =>
  ev(giorno, ora, "esecutore", "registrata", { movimento: { ts: quando(giorno, ora, orari), titolo, prezzo: 10, risultato, motivo, verso: "long" } }, orari);

function giornataRegolare(g: string): Evento[] {
  return [
    ev(g, "08:50", "sistema", "avvio"),
    ev(g, "08:50", "sistema", "giornata"),
    ev(g, "09:00", "sistema", "apertura"),
    mossa(g, "09:35", "AAA.MI", null),
    mossa(g, "15:00", "AAA.MI", 3.5, "chiusura"),
    mossa(g, "09:40", "BBB.MI", null),
    mossa(g, "11:00", "BBB.MI", -2, "stop"),
    ev(g, "17:15", "sistema", "ora_di_chiusura"),
  ];
}

describe("una giornata della prova", () => {
  const sera = (g: string) => quando(g, "22:00");

  test("acceso dall'apertura alla chiusura: i conti delle chiuse, nessuna nota", () => {
    const r = giornoDellaProva("2026-12-08", giornataRegolare("2026-12-08"), MILANO, sera("2026-12-08"));
    expect(r).toMatchObject({ operazioni: 2, vinte: 1, risultato: 1.5, inTempo: true, note: [] });
  });

  test("acceso tardi e chiuso a mano: lo dice", () => {
    const g = "2026-12-11";
    const eventi = [ev(g, "09:36", "sistema", "avvio"), ev(g, "09:37", "sistema", "apertura"), mossa(g, "09:38", "AAA.MI", null), mossa(g, "16:31", "AAA.MI", 3.85, "a_mano"), ev(g, "17:15", "sistema", "ora_di_chiusura")];
    const r = giornoDellaProva(g, eventi, MILANO, sera(g));
    expect(r.inTempo).toBe(false);
    expect(r.note).toEqual(["acceso tardi, alle 09:37: i segnali di prima non li ha visti", "1 chiusa a mano dalla piattaforma"]);
    expect(r.risultato).toBe(3.85);
  });

  test("entro cinque minuti dall'apertura conta come in tempo", () => {
    const g = "2026-12-08";
    const r = giornoDellaProva(g, [ev(g, "09:04", "sistema", "apertura"), ev(g, "17:15", "sistema", "ora_di_chiusura")], MILANO, sera(g));
    expect(r.inTempo).toBe(true);
    expect(r.note).toEqual([]);
  });

  test("riavviato a seduta aperta e spento prima della chiusura", () => {
    const g = "2026-12-09";
    const eventi = [ev(g, "08:55", "sistema", "avvio"), ev(g, "09:00", "sistema", "apertura"), ev(g, "12:10", "sistema", "avvio"), ev(g, "15:02", "tecnico", "segnale")];
    const r = giornoDellaProva(g, eventi, MILANO, sera(g));
    expect(r.note).toEqual(["riavviato alle 12:10", "spento prima della chiusura (l'ultimo segno alle 15:02)"]);
  });

  test("a seduta aperta la giornata è in corso, non spenta", () => {
    const g = "2026-12-09";
    const r = giornoDellaProva(g, [ev(g, "09:00", "sistema", "apertura")], MILANO, quando(g, "11:00"));
    expect(r.note).toEqual(["giornata in corso"]);
  });

  test("nessun evento in un giorno di borsa: desk spento", () => {
    const r = giornoDellaProva("2026-12-07", [], MILANO, sera("2026-12-07"));
    expect(r).toMatchObject({ operazioni: null, inTempo: false, note: ["desk spento tutto il giorno"] });
  });

  test("acceso solo dopo la chiusura", () => {
    const g = "2026-12-07";
    const r = giornoDellaProva(g, [ev(g, "17:20", "sistema", "avvio"), ev(g, "17:20", "sistema", "ora_di_chiusura")], MILANO, sera(g));
    expect(r.note).toEqual(["acceso solo dopo la chiusura: non ha guardato la seduta"]);
  });

  test("fine settimana: borsa chiusa, anche se il desk acceso ha scritto qualcosa", () => {
    const g = "2026-12-12";
    const r = giornoDellaProva(g, [ev(g, "00:01", "sistema", "giornata"), ev(g, "00:01", "sistema", "borsa_chiusa")], MILANO, sera(g));
    expect(r).toMatchObject({ operazioni: null, note: ["borsa chiusa (fine settimana)"] });
  });

  test("Nasdaq: l'ora della borsa e quella di chi guarda", () => {
    const g = "2026-12-11";
    const eventi = [ev(g, "10:02", "sistema", "apertura", {}, NASDAQ), ev(g, "15:45", "sistema", "ora_di_chiusura", {}, NASDAQ)];
    const r = giornoDellaProva(g, eventi, NASDAQ, quando(g, "18:00", NASDAQ));
    expect(r.note).toEqual(["acceso tardi, alle 10:02 della borsa (16:02 da te): i segnali di prima non li ha visti"]);
  });
});

describe("la settimana", () => {
  function deskFinto(orari: Orari, giorni: Record<string, Evento[]>): Desk {
    const dir = join(cartellaNuova(), "eventi");
    mkdirSync(dir, { recursive: true });
    for (const [g, eventi] of Object.entries(giorni)) writeFileSync(join(dir, `${g}.jsonl`), `${eventi.map((e) => JSON.stringify(e)).join("\n")}\n`);
    return { nome: orari.borsa === "MILANO" ? "Milano" : "Nasdaq", valuta: orari.borsa === "MILANO" ? "euro" : "dollari", orari, dirEventi: dir };
  }

  test("nel fine settimana si guarda la settimana appena finita; il lunedì mattina, se non c'è ancora niente, quella prima", () => {
    const d = deskFinto(MILANO, { "2026-12-08": giornataRegolare("2026-12-08") });
    expect(lunediDaMostrare([d], null, quando("2026-12-12", "10:00"))).toBe("2026-12-07");
    expect(lunediDaMostrare([d], null, quando("2026-12-14", "08:00"))).toBe("2026-12-07");
    expect(lunediDaMostrare([d], "2026-12-03", quando("2026-12-14", "08:00"))).toBe("2026-11-30");
  });

  test("una riga per giorno, il totale della settimana e quello dall'inizio", () => {
    const milano = deskFinto(MILANO, {
      "2026-12-01": giornataRegolare("2026-12-01"),
      "2026-12-08": giornataRegolare("2026-12-08"),
      "2026-12-09": giornataRegolare("2026-12-09"),
    });
    const nasdaq = deskFinto(NASDAQ, {});
    const testo = testoSettimana([milano, nasdaq], "2026-12-07", quando("2026-12-12", "10:00"));
    expect(testo).toContain("da lunedì 7 dicembre 2026 a venerdì 11 dicembre 2026");
    expect(testo).toContain("lunedì 7");
    expect(testo).toMatch(/martedì 8\s+2\s+1\s+\+1,50\s+regolare/);
    expect(testo).toMatch(/settimana\s+4\s+2\s+\+3,00/);
    expect(testo).toContain("dall'inizio della prova: 3 giornate, 6 operazioni, 3 vinte, +4,50 euro");
    expect(testo).toContain("NASDAQ (in dollari)");
    expect(testo).toContain("desk spento tutto il giorno");
  });

  test("i giorni che devono ancora venire non si mostrano", () => {
    const d = deskFinto(MILANO, { "2026-12-08": giornataRegolare("2026-12-08") });
    const testo = testoSettimana([d], "2026-12-07", quando("2026-12-08", "20:00"));
    expect(testo).toContain("martedì 8");
    expect(testo).not.toContain("mercoledì 9");
  });

  test("nomi e soldi", () => {
    expect(nomeGiorno("2026-12-11")).toBe("venerdì 11");
    expect(soldi(-1.5)).toBe("−1,50");
    expect(soldi(0)).toBe("0,00");
    expect(soldi(13.1)).toBe("+13,10");
  });
});

describe("il giorno da guardare senza data", () => {
  test("di sabato e di domenica è il venerdì, e lo dice", () => {
    expect(giornoDaGuardare("Europe/Rome", "MILANO", quando("2026-12-12", "10:00"))).toEqual({
      giorno: "2026-12-11",
      nota: "Oggi (2026-12-12) la borsa è chiusa (fine settimana): guardo l'ultima seduta, il 2026-12-11.",
    });
    expect(giornoDaGuardare("America/New_York", "NASDAQ", quando("2026-12-13", "10:00")).giorno).toBe("2026-12-11");
  });

  test("in un giorno di borsa è oggi", () => {
    expect(giornoDaGuardare("Europe/Rome", "MILANO", quando("2026-12-10", "18:00"))).toEqual({ giorno: "2026-12-10", nota: null });
  });
});
