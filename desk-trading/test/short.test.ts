// Lo short: il desk entra anche vendendo allo scoperto, quando lo dice una regola con «verso: short».
// Resta tutto il resto: niente leva, niente registrazione senza un mio tocco, stessi limiti.
import { describe, expect, test } from "bun:test";
import { riassuntoRegole } from "../src/controlla.ts";
import { patrimonio, type Quadro, rischioAperto, verificaIngresso, verificaUscita } from "../src/controllore.ts";
import { PortafoglioSimulato } from "../src/esecutore.ts";
import { calcolaPagella } from "../src/pagella.ts";
import { ErroreRegole, leggiRegole } from "../src/regole.ts";
import { esamina } from "../src/tecnico.ts";
import { apre, type Barra, latoIngresso, latoUscita, type OperazioneProposta, type Posizione, risultatoA, rischioA, valoreA } from "../src/tipi.ts";
import { join } from "node:path";
import { alle, banco, cartellaNuova, GIORNO, procedi, REGOLE_PROVA, ritocca } from "./aiuti.ts";

const MINUTO = 60_000;

/** Le regole di prova con in più uno scalino in giù: quando il prezzo scende di più di 1 in un minuto si vende allo scoperto. */
const CON_SHORT = ritocca(
  REGOLE_PROVA,
  "## Limiti",
  ["### scalino-giu", "- verso: short", "- ingresso: chiusura < prec(chiusura, 1) - 1", "- stop: chiusura + 2", "- obiettivo: chiusura - 2", "", "## Limiti"].join("\n"),
);

describe("le regole dicono il verso", () => {
  test("senza la riga «verso» una regola è long; con «verso: short» è short", () => {
    const r = leggiRegole(CON_SHORT);
    expect(r.regole.map((x) => `${x.nome} ${x.verso}`)).toEqual(["gradino long", "scalino-giu short"]);
    expect(leggiRegole(ritocca(CON_SHORT, "- verso: short", "- verso: Long")).regole[1]!.verso).toBe("long");
    const righe = riassuntoRegole(r, new Date(alle(GIORNO, "10:00")));
    expect(righe.filter((x) => x.includes("verso:"))).toEqual(["    verso:     short (vende allo scoperto e poi ricompra: guadagna se il prezzo scende)"]);
  });

  test("un verso che non esiste ferma tutto: il desk non indovina", () => {
    expect(() => leggiRegole(ritocca(CON_SHORT, "- verso: short", "- verso: ribasso"))).toThrow(ErroreRegole);
    try {
      leggiRegole(ritocca(CON_SHORT, "- verso: short", "- verso: ribasso"));
    } catch (e) {
      expect((e as ErroreRegole).problemi).toEqual(["Regola scalino-giu, verso: «ribasso» non lo conosco: scrivi long (compra e poi vende) oppure short (vende allo scoperto e poi ricompra)"]);
    }
  });
});

describe("i conti di una posizione short", () => {
  const short = { quantita: 10, prezzoCarico: 50, verso: "short" as const };
  const long = { quantita: 10, prezzoCarico: 50 };

  test("lo short guadagna quando il prezzo scende e perde quando sale: il contrario del long", () => {
    expect([risultatoA(short, 48), risultatoA(short, 53)]).toEqual([20, -30]);
    expect([risultatoA(long, 48), risultatoA(long, 53)]).toEqual([-20, 30]);
    // Vale l'importo messo da parte più il guadagno, o meno la perdita.
    expect([valoreA(short, 50), valoreA(short, 48), valoreA(short, 53)]).toEqual([500, 520, 470]);
    expect(valoreA(long, 53)).toBe(530);
    // Allo stop il long perde sotto, lo short sopra.
    expect([rischioA(long, 50, 48.5), rischioA(short, 50, 51.5), rischioA(short, 50, null)]).toEqual([15, 15, 500]);
  });

  test("si entra da una parte e si esce dall'altra", () => {
    expect([latoIngresso("long"), latoUscita("long"), latoIngresso("short"), latoUscita("short")]).toEqual(["compra", "vendi", "vendi", "compra"]);
    expect([apre({ lato: "compra" }), apre({ lato: "vendi" }), apre({ lato: "vendi", verso: "short" }), apre({ lato: "compra", verso: "short" })]).toEqual([true, false, true, false]);
  });
});

describe("il portafoglio simulato con gli short", () => {
  const T0 = alle(GIORNO, "10:00");
  const nuovo = () => new PortafoglioSimulato(join(cartellaNuova(), "simulato.json"), 1000);
  const op = (id: string, extra: Partial<OperazioneProposta>): OperazioneProposta => ({ idOperazione: id, titolo: "ALFA", lato: "vendi", quantita: 10, prezzo: 50, stop: null, obiettivo: null, regola: "scalino-giu", motivo: "ingresso", ...extra });
  /** Prepara e registra con un tocco arrivato un secondo dopo la preparazione. */
  async function fai(p: PortafoglioSimulato, o: OperazioneProposta, quando: number) {
    const prep = await p.prepara(o, new Date(quando));
    if (!prep.ok) return prep;
    return p.registra(prep.preparazione.id, { idPreparazione: prep.preparazione.id, ricevutoAlle: quando + 1000, idAggiornamento: 1 }, new Date(quando + 1000));
  }

  test("entrare short mette da parte tutto l'importo: il saldo scende, non sale", async () => {
    const p = nuovo();
    const esito = await fai(p, op("a", { verso: "short", stop: 51.5, obiettivo: 48 }), T0);
    expect(esito).toMatchObject({ esito: "registrata", movimento: { lato: "vendi", verso: "short", quantita: 10, prezzo: 50, importo: 500, risultato: null } });
    expect(await p.saldo()).toBe(500);
    expect(await p.posizioni()).toMatchObject([{ titolo: "ALFA", quantita: 10, prezzoCarico: 50, verso: "short", stop: 51.5, obiettivo: 48 }]);
  });

  test("ricomprare più in basso è un guadagno, più in alto una perdita; i soldi messi da parte tornano", async () => {
    const giu = nuovo();
    await fai(giu, op("a", { verso: "short" }), T0);
    expect(await fai(giu, op("b", { verso: "short", lato: "compra", prezzo: 48, motivo: "obiettivo" }), T0 + MINUTO)).toMatchObject({ esito: "registrata", movimento: { lato: "compra", verso: "short", risultato: 20 } });
    expect([await giu.saldo(), (await giu.posizioni()).length]).toEqual([1020, 0]);

    const su = nuovo();
    await fai(su, op("a", { verso: "short" }), T0);
    expect(await fai(su, op("b", { verso: "short", lato: "compra", prezzo: 51.5, motivo: "stop" }), T0 + MINUTO)).toMatchObject({ movimento: { risultato: -15 } });
    expect(await su.saldo()).toBe(985);
  });

  test("niente leva: uno short più grande del saldo non si prepara, e lo short non libera soldi per altro", async () => {
    const p = nuovo();
    expect(await p.prepara(op("troppo", { verso: "short", quantita: 21 }), new Date(T0))).toMatchObject({ ok: false, codice: "fondi" });
    await fai(p, op("a", { verso: "short", quantita: 12 }), T0); // 600 messi da parte, ne restano 400
    expect(await p.prepara(op("b", { titolo: "BETA", lato: "compra", quantita: 9, prezzo: 50 }), new Date(T0 + MINUTO))).toMatchObject({ ok: false, codice: "fondi" });
    expect(await p.prepara(op("c", { titolo: "BETA", lato: "compra", quantita: 8, prezzo: 50 }), new Date(T0 + MINUTO))).toMatchObject({ ok: true });
  });

  test("una vendita senza posizione non diventa uno short per sbaglio: serve una regola short", async () => {
    const p = nuovo();
    const esito = await p.prepara(op("a", {}), new Date(T0));
    expect(esito).toMatchObject({ ok: false, codice: "scoperto" });
    expect(esito.ok ? "" : esito.motivo).toContain("allo scoperto si entra solo con una regola short");
    expect(await p.movimenti()).toEqual([]);
  });

  test("si chiude solo quello che c'è, e nel suo verso", async () => {
    const p = nuovo();
    await fai(p, op("a", { verso: "short" }), T0);
    // Ricomprare più pezzi di quelli venduti allo scoperto, o «vendere» uno short come fosse un long: no.
    expect(await p.prepara(op("b", { verso: "short", lato: "compra", quantita: 11 }), new Date(T0 + MINUTO))).toMatchObject({ ok: false, codice: "scoperto" });
    expect(await p.prepara(op("c", { lato: "vendi" }), new Date(T0 + MINUTO))).toMatchObject({ ok: false, codice: "scoperto" });
    // E sullo stesso titolo non si apre un long finché c'è lo short.
    expect(await p.prepara(op("d", { lato: "compra" }), new Date(T0 + MINUTO))).toMatchObject({ ok: false, codice: "non_valida" });
    expect((await p.posizioni())[0]).toMatchObject({ quantita: 10, verso: "short" });
  });

  test("anche lo short si registra solo con un tocco arrivato dopo la preparazione", async () => {
    const p = nuovo();
    const prep = await p.prepara(op("a", { verso: "short" }), new Date(T0));
    if (!prep.ok) throw new Error("la preparazione doveva riuscire");
    const id = prep.preparazione.id;
    expect((await p.registra(id, { idPreparazione: id, ricevutoAlle: T0 - 1, idAggiornamento: 1 }, new Date(T0))).esito).toBe("senza_tocco");
    expect(await p.movimenti()).toEqual([]);
    expect(await p.saldo()).toBe(1000);
  });
});

describe("il controllore con gli short", () => {
  const regole = leggiRegole(CON_SHORT);
  const quadro = (extra: Partial<Quadro> = {}): Quadro => ({ regole, adesso: new Date(alle(GIORNO, "10:00")), saldo: 10000, posizioni: [], movimenti: [], preparazioni: [], prezzi: {}, fermo: false, inPausa: false, bloccati: [], ...extra });
  const posizione = (extra: Partial<Posizione> = {}): Posizione => ({ titolo: "ALFA", quantita: 50, prezzoCarico: 98, verso: "short", stop: 100, obiettivo: 94, regola: "scalino-giu", apertaAlle: alle(GIORNO, "09:41"), idOperazione: "x", ...extra });

  test("per uno short lo stop deve stare sopra il prezzo, e il costo si conta da lì", () => {
    const sotto = verificaIngresso({ titolo: "ALFA", verso: "short", prezzo: 98, stop: 96, importo: null }, quadro());
    expect(sotto).toMatchObject({ ok: false, codice: "stop_regola" });
    expect(sotto.ok ? "" : sotto.motivo).toContain("non sta sopra il prezzo");
    // Stop a 2 di distanza, sopra: 20 pezzi (il peso massimo è il 20% di 10000) e 40 di costo, come per un long con lo stop 2 sotto.
    expect(verificaIngresso({ titolo: "ALFA", verso: "short", prezzo: 98, stop: 100, importo: null }, quadro())).toMatchObject({ ok: true, quantita: 20, costo: 40 });
    expect(verificaIngresso({ titolo: "ALFA", prezzo: 98, stop: 96, importo: null }, quadro())).toMatchObject({ ok: true, quantita: 20, costo: 40 });
    // Lo stesso stop sopra il prezzo, per un long, resta un errore.
    expect(verificaIngresso({ titolo: "ALFA", prezzo: 98, stop: 100, importo: null }, quadro())).toMatchObject({ ok: false, codice: "stop_regola" });
  });

  test("patrimonio e rischio di uno short aperto si contano dalla sua parte", () => {
    const q = quadro({ saldo: 5100, posizioni: [posizione()], prezzi: { ALFA: 96 } });
    // 5100 liberi + 4900 messi da parte + 100 guadagnati col prezzo sceso da 98 a 96.
    expect(patrimonio(q)).toBe(10100);
    expect(patrimonio({ ...q, prezzi: { ALFA: 100 } })).toBe(9900);
    // Se sale fino allo stop a 100 costa 2 a pezzo.
    expect(rischioAperto(q.posizioni, [])).toBe(100);
    expect(verificaIngresso({ titolo: "ALFA", verso: "short", prezzo: 98, stop: 100, importo: null }, q)).toMatchObject({ ok: false, codice: "doppia" });
  });

  test("l'uscita di uno short è un riacquisto: passa, ma solo per i pezzi che ci sono", () => {
    const q = quadro({ saldo: 5100, posizioni: [posizione()] });
    expect(verificaUscita({ titolo: "ALFA", quantita: 50, prezzo: 96 }, q)).toMatchObject({ ok: true, quantita: 50 });
    const troppi = verificaUscita({ titolo: "ALFA", quantita: 51, prezzo: 96 }, q);
    expect(troppi).toMatchObject({ ok: false, codice: "scoperto" });
    expect(troppi.ok ? "" : troppi.motivo).toContain("si possono ricomprare al massimo 50 pezzi");
  });
});

describe("il tecnico con una posizione short", () => {
  const regole = leggiRegole(CON_SHORT);
  const adesso = new Date(alle(GIORNO, "09:50"));
  /** Diciannove minuti fermi a 98, poi l'ultimo col massimo e il minimo indicati. Scarti sotto il 3%: oltre, il minuto è «sospetto» e non si decide niente. */
  const barre = (massimo: number, minimo: number, chiusura = 98): Barra[] => {
    const t0 = alle(GIORNO, "09:30");
    const ferme = Array.from({ length: 19 }, (_, i) => ({ t: t0 + i * MINUTO, o: 98, h: 98, l: 98, c: 98, v: 1000 }));
    return [...ferme, { t: t0 + 19 * MINUTO, o: 98, h: massimo, l: minimo, c: chiusura, v: 1000 }];
  };
  const short: Posizione = { titolo: "ALFA", quantita: 50, prezzoCarico: 98, verso: "short", stop: 100, obiettivo: 96, regola: "scalino-giu", apertaAlle: alle(GIORNO, "09:41"), idOperazione: "x" };
  const long: Posizione = { ...short, verso: undefined, stop: 96, obiettivo: 100.5, regola: "gradino" };
  const uscita = (b: Barra[], p: Posizione) => esamina("ALFA", b, regole, adesso, p).uscita?.motivo ?? null;

  test("lo stop di uno short scatta quando il prezzo sale fin lì, l'obiettivo quando scende fin lì", () => {
    expect(uscita(barre(100, 98), short)).toBe("stop");
    expect(uscita(barre(98, 96), short)).toBe("obiettivo");
    expect(uscita(barre(99.9, 96.1), short)).toBe(null);
    // Per il long resta com'era: stop sotto, obiettivo sopra.
    expect(uscita(barre(98, 96), long)).toBe("stop");
    expect(uscita(barre(100.5, 98), long)).toBe("obiettivo");
    // E gli stessi prezzi che chiudono lo short non toccano un long che ha stop e obiettivo altrove.
    expect(uscita(barre(100, 98), long)).toBe(null);
  });

  test("il segnale d'ingresso porta il verso della sua regola", () => {
    const giu = [...barre(98, 98).slice(0, 19), { t: alle(GIORNO, "09:49"), o: 98, h: 98, l: 96, c: 96, v: 1000 }];
    const esame = esamina("ALFA", giu, regole, adesso, null);
    expect(esame.ingressi).toEqual([{ titolo: "ALFA", regola: "scalino-giu", verso: "short", minuto: alle(GIORNO, "09:49"), prezzo: 96, stop: 98, obiettivo: 94 }]);
    const su = [...barre(98, 98).slice(0, 19), { t: alle(GIORNO, "09:49"), o: 98, h: 100, l: 98, c: 100, v: 1000 }];
    // Un segnale long resta senza la voce «verso», com'era prima dello short.
    expect(esamina("ALFA", su, regole, adesso, null).ingressi).toEqual([{ titolo: "ALFA", regola: "gradino", minuto: alle(GIORNO, "09:49"), prezzo: 100, stop: 98, obiettivo: 104 }]);
  });
});

describe("il desk che entra short", () => {
  /** ALFA scende da 100 a 98 nel minuto prima di `ora`: scatta lo scalino in giù. */
  async function scende(b: ReturnType<typeof banco>, ora = "09:41", titolo = "ALFA") {
    b.fonte.scrivi(titolo, b.ts(ora) - MINUTO, 98);
    b.alle(ora);
    await b.giro();
  }

  test("propone di vendere allo scoperto, e senza il mio tocco non registra niente", async () => {
    const b = banco({ regole: CON_SHORT });
    await b.desk.avvia();
    await scende(b);
    const [dettagli, domanda] = b.tg.messaggi.slice(-2).map((m) => m.text);
    expect(dettagli).toContain("SIMULAZIONE");
    // Stop a 100 (2 sopra), costo massimo 100: 50 pezzi sarebbero 4900, ma il peso massimo è il 20% di 10000: 20 pezzi.
    expect(dettagli).toContain("📋 Proposta P-00001 — VENDI ALLO SCOPERTO 20 ALFA a 98.00");
    expect(dettagli).toContain("Short: guadagna se il prezzo scende, perde se sale.");
    expect(dettagli).toContain("Stop 100.00 → se va male costa al massimo 40.00");
    expect(dettagli).toContain("Obiettivo 96.00");
    expect(domanda).toContain("Vendo allo scoperto 20 ALFA a 98.00?");
    expect((await b.preparazioni()).map((p) => `${p.lato} ${p.verso} ${p.titolo}`)).toEqual(["vendi short ALFA"]);
    expect(await b.movimenti()).toEqual([]);
    expect(await b.esecutore.saldo()).toBe(10000);
  });

  test("col mio tocco entra, e quando il prezzo scende all'obiettivo propone di ricomprare in guadagno", async () => {
    const b = banco({ regole: CON_SHORT });
    await b.desk.avvia();
    await scende(b);
    await procedi(b);
    expect(b.tg.messaggi.at(-1)!.text).toContain("✅ Registrata nel portafoglio simulato: vendi allo scoperto 20 ALFA a 98.00.");
    expect(await b.esecutore.saldo()).toBe(10000 - 1960);
    expect(await b.esecutore.posizioni()).toMatchObject([{ titolo: "ALFA", verso: "short", quantita: 20, prezzoCarico: 98, stop: 100, obiettivo: 96 }]);

    // Un quarto d'ora fermo a 98, poi scende a 96: l'obiettivo.
    b.fonte.scrivi("ALFA", b.ts("09:54"), 96);
    b.alle("09:55");
    await b.giro();
    const [dettagli, domanda] = b.tg.messaggi.slice(-2).map((m) => m.text);
    expect(dettagli).toContain("📋 Proposta P-00002 — RICOMPRA 20 ALFA a 96.00");
    expect(dettagli).toContain("Motivo: il prezzo ha raggiunto l'obiettivo a 96.00");
    expect(dettagli).toContain("Venduti allo scoperto a 98.00 → risultato +40.00");
    expect(domanda).toContain("Ricompro 20 ALFA a 96.00?");
    // Finché non tocco, lo short resta aperto.
    expect((await b.esecutore.posizioni()).length).toBe(1);
    await procedi(b);
    expect(b.tg.messaggi.at(-1)!.text).toContain("✅ Registrata nel portafoglio simulato: ricompra 20 ALFA a 96.00. Risultato: +40.00.");
    expect(await b.esecutore.posizioni()).toEqual([]);
    expect(await b.esecutore.saldo()).toBe(10040);
    expect((await b.movimenti()).map((m) => `${m.lato} ${m.verso} ${m.motivo} ${m.risultato}`)).toEqual(["vendi short ingresso null", "compra short obiettivo 40"]);
  });

  test("se invece il prezzo sale fino allo stop, propone di ricomprare in perdita", async () => {
    const b = banco({ regole: CON_SHORT });
    await b.desk.avvia();
    await scende(b);
    await procedi(b);
    b.fonte.scrivi("ALFA", b.ts("09:54"), 100.5);
    b.alle("09:55");
    await b.giro();
    expect(b.tg.messaggi.at(-2)!.text).toContain("Venduti allo scoperto a 98.00 → risultato -50.00");
    expect(b.tg.messaggi.at(-1)!.text).toContain("Ricompro 20 ALFA a 100.50?");
    expect(b.tg.messaggi.at(-1)!.text).toContain("il prezzo ha toccato lo stop a 100.00");
    await procedi(b);
    expect(await b.esecutore.saldo()).toBe(9950);
  });

  test("/stato lo chiama short, /stop propone di richiuderlo, e la pagella lo conta", async () => {
    const b = banco({ regole: CON_SHORT });
    await b.desk.avvia();
    await scende(b);
    await procedi(b);
    b.fonte.scrivi("ALFA", b.ts("09:54"), 97);
    b.alle("09:56");
    await b.giro();
    b.tg.scrivi("/stato");
    await b.desk.ricevi();
    expect(b.tg.messaggi.at(-1)!.text).toContain("• ALFA: 20 short a 98.00, ora 97.00 (+20.00), stop 100.00");
    expect(b.tg.messaggi.at(-1)!.text).toContain("patrimonio 10020.00");

    b.tg.scrivi("/stop");
    await b.desk.ricevi();
    expect(b.tg.messaggi.at(-1)!.text).toContain("Ricompro 20 ALFA a 97.00?");
    expect((await b.preparazioni()).map((p) => `${p.lato} ${p.verso} ${p.motivo}`)).toEqual(["compra short emergenza"]);
    await procedi(b);
    expect(await b.esecutore.saldo()).toBe(10020);
    expect(calcolaPagella(b.giorno, b.eventi())).toMatchObject({ acquisti: 1, vendite: 1, short: 1, shortChiusi: 1, risultato: 20, saldo: 10020, aperte: [] });
  });

  test("/stop annulla la proposta di entrare short ancora in attesa", async () => {
    const b = banco({ regole: CON_SHORT });
    await b.desk.avvia();
    await scende(b);
    b.tg.scrivi("/stop");
    await b.desk.ricevi();
    expect(await b.preparazioni()).toEqual([]);
    expect(await b.movimenti()).toEqual([]);
  });

  test("nella stessa giornata il desk fa un long su un titolo e uno short su un altro, dentro gli stessi limiti", async () => {
    const b = banco({ regole: CON_SHORT });
    await b.desk.avvia();
    b.fonte.scrivi("ALFA", b.ts("09:40"), 102);
    b.fonte.scrivi("BETA", b.ts("09:40"), 98);
    b.alle("09:41");
    await b.giro();
    expect((await b.preparazioni()).map((p) => `${p.lato} ${p.verso ?? "long"} ${p.titolo}`).sort()).toEqual(["compra long ALFA", "vendi short BETA"]);
    // Il limite è di due posizioni: aperte queste due, un terzo ingresso non passa, long o short che sia.
    for (const d of b.tg.domande()) b.tg.tocca("si", d.message_id);
    await b.desk.ricevi();
    expect((await b.esecutore.posizioni()).map((p) => `${p.titolo} ${p.verso ?? "long"}`).sort()).toEqual(["ALFA long", "BETA short"]);
  });
});
