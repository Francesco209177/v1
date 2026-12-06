// La dimostrazione: il desk vero su prezzi inventati. Qui gira coi gemelli finti e un utente che tocca i tasti.
import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { conEtichetta, dimostra, ETICHETTA, giornoDimostrazione, inizioDimostrazione, type OpzioniDimostrazione, scatta } from "../src/dimostrazione.ts";
import { istante, oraLocale, OrologioFinto, OrologioSpostato } from "../src/orologio.ts";
import { ambienteDi, fileSimulato, fileStato } from "../src/percorsi.ts";
import { leggiRegole } from "../src/regole.ts";
import { Telegram, TelegramFinto } from "../src/telegram.ts";
import { cartellaNuova, CHAT, REGOLE_PROVA } from "./aiuti.ts";

/** Titoli inventati e una regola a percentuale, come quelle che il copione sa far scattare. */
const REGOLE_DIMOSTRAZIONE = `# Regole finte per la dimostrazione

## Titoli
- ALFA
- BETA
- GAMMA
- DELTA

## Regole d'ingresso e d'uscita
### gradino-su-ieri
- ingresso: incrocia_sopra(chiusura, chiusura_ieri * 1.01)
- stop: chiusura * 0.98
- obiettivo: chiusura * 1.01

## Limiti
- capitale simulato: 5000
- costo massimo operazione: 50
- peso massimo posizione: 1000
- posizioni aperte: 3
- operazioni al giorno: 20
- perdita massima giorno: 500
- perdita massima settimana: 800
- silenzio massimo: 30 minuti

## Orari
- borsa: MILANO
- mio fuso: Europe/Rome
- note del mattino: 08:30
- apertura: 09:00
- chiusura: 17:15
`;

/** Una domenica: l'ultima seduta finita è venerdì 4. */
const ADESSO = new Date("2026-12-06T14:00:00Z");

type Scelta = "si" | "no" | "niente";

function palco(scegli: (domanda: string) => Scelta, testoRegole = REGOLE_DIMOSTRAZIONE) {
  const regole = leggiRegole(testoRegole);
  const casa = cartellaNuova();
  const giorno = giornoDimostrazione(regole, ADESSO);
  const inizio = inizioDimostrazione(regole, giorno);
  const orologio = new OrologioFinto(inizio);
  const tg = new TelegramFinto(CHAT, orologio);
  const viste = new Set<number>();
  const opzioni: OpzioniDimostrazione = {
    regole,
    trasporto: tg.trasporto,
    chat: CHAT,
    ambiente: ambienteDi("replay", "dimostrazione", casa),
    orologio,
    giorno,
    inizio,
    // A metà di ogni minuto l'utente finto risponde alle domande nuove.
    aspetta: async (desk, finoA) => {
      orologio.imposta(finoA - 30_000);
      for (const d of tg.domande()) {
        if (viste.has(d.message_id)) continue;
        viste.add(d.message_id);
        const scelta = scegli(d.text);
        if (scelta !== "niente") tg.tocca(scelta, d.message_id);
      }
      await desk.ricevi();
      orologio.imposta(finoA);
    },
  };
  return { regole, casa, giorno, inizio, orologio, tg, opzioni };
}

const operazioni = (movimenti: { lato: string; titolo: string }[]) => movimenti.map((m) => `${m.lato} ${m.titolo}`);

describe("la dimostrazione", () => {
  test("il giorno finto è l'ultima seduta già finita, e si parte a seduta avviata", () => {
    const regole = leggiRegole(REGOLE_DIMOSTRAZIONE);
    expect(giornoDimostrazione(regole, ADESSO)).toBe("2026-12-04");
    // Di lunedì la seduta di oggi è quella vera del desk: la dimostrazione usa il venerdì prima.
    expect(giornoDimostrazione(regole, new Date("2026-12-07T10:00:00Z"))).toBe("2026-12-04");
    expect(giornoDimostrazione(regole, new Date("2026-12-09T10:00:00Z"))).toBe("2026-12-08");
    expect(oraLocale(inizioDimostrazione(regole, "2026-12-04"), "Europe/Rome")).toBe("10:00");
  });

  test("seguendo i suggerimenti: un acquisto chiuso all'obiettivo, uno allo stop, il terzo lasciato stare, poi la pagella", async () => {
    const p = palco((domanda) => (domanda.includes("Compro") && domanda.includes("GAMMA") ? "no" : "si"));
    const esito = await dimostra(p.opzioni);
    expect(esito.finita).toBe(true);
    expect(operazioni(esito.movimenti)).toEqual(["compra ALFA", "vendi ALFA", "compra BETA", "vendi BETA"]);
    const [, vendiAlfa, , vendiBeta] = esito.movimenti;
    expect(vendiAlfa!.motivo).toBe("obiettivo");
    expect(vendiAlfa!.risultato!).toBeGreaterThan(0);
    expect(vendiBeta!.motivo).toBe("stop");
    expect(vendiBeta!.risultato!).toBeLessThan(0);
    expect(esito.pagella).toMatchObject({ proposte: 5, approvate: 4, lasciate: 1, scadute: 0, acquisti: 2, vendite: 2, aperte: [], allarmi: 0 });
    expect(esito.minuti).toBeLessThan(12);
    const testi = p.tg.testi();
    expect(testi.some((t) => t.includes("📒 Pagella del 2026-12-04"))).toBe(true);
    expect(testi.some((t) => t.includes("Lasciata stare: compra") && t.includes("GAMMA"))).toBe(true);
    // Il quarto titolo non ha una parte nel copione: resta fermo e non genera proposte.
    expect(testi.filter((t) => t.includes("Proposta P-")).some((t) => t.includes("DELTA"))).toBe(false);
  });

  test("ogni messaggio dice che è una dimostrazione, e resta una SIMULAZIONE", async () => {
    const p = palco(() => "si");
    await dimostra(p.opzioni);
    const testi = p.tg.testi();
    expect(testi.length).toBeGreaterThan(15);
    for (const t of testi) expect(t.startsWith(`${ETICHETTA}\n`)).toBe(true);
    // I messaggi del desk tengono la loro intestazione; le note della dimostrazione cominciano con 👉.
    for (const t of testi) expect(/^.*\n(🧪 SIMULAZIONE · |👉 )/.test(t)).toBe(true);
    expect(testi[0]).toContain("prezzi e orario li invento io");
  });

  test("le proposte partono da P-90001 e i file del desk non si toccano", async () => {
    const p = palco(() => "si");
    const esito = await dimostra(p.opzioni);
    expect(esito.movimenti.map((m) => m.idPreparazione)).toEqual(["P-90001", "P-90002", "P-90003", "P-90004", "P-90005", "P-90006"]);
    const vivo = ambienteDi("vivo", "", p.casa);
    expect(existsSync(fileSimulato(vivo))).toBe(false);
    expect(existsSync(fileStato(vivo))).toBe(false);
    expect(existsSync(join(p.casa, "diario"))).toBe(false);
    expect(existsSync(fileSimulato(p.opzioni.ambiente))).toBe(true);
  });

  test("comprando anche il terzo, all'ora di chiusura il desk propone di venderlo e poi manda la pagella", async () => {
    const p = palco(() => "si");
    const esito = await dimostra(p.opzioni);
    expect(esito.finita).toBe(true);
    expect(operazioni(esito.movimenti)).toEqual(["compra ALFA", "vendi ALFA", "compra BETA", "vendi BETA", "compra GAMMA", "vendi GAMMA"]);
    expect(esito.movimenti.at(-1)!.motivo).toBe("chiusura");
    expect(oraLocale(esito.movimenti.at(-1)!.ts, "Europe/Rome")).toBe("17:15");
    expect(esito.pagella.aperte).toEqual([]);
    expect(p.tg.testi().some((t) => t.includes("Salto all'ora di chiusura (17:15)"))).toBe(true);
  });

  test("lasciando stare un'uscita la storia va avanti, e la posizione si chiude a fine giornata", async () => {
    const p = palco((domanda) => (domanda.includes("Vendo") && domanda.includes("ALFA") && !domanda.includes("ora di chiusura") ? "no" : "si"));
    const esito = await dimostra(p.opzioni);
    expect(esito.finita).toBe(true);
    const alfa = esito.movimenti.filter((m) => m.titolo === "ALFA");
    expect(alfa.map((m) => `${m.lato} ${m.motivo}`)).toEqual([expect.stringMatching(/^compra /), "vendi chiusura"]);
    expect(operazioni(esito.movimenti)).toContain("vendi BETA");
  });

  test("senza nessuna risposta le proposte scadono, niente viene registrato e la dimostrazione finisce da sola", async () => {
    const p = palco(() => "niente");
    const esito = await dimostra(p.opzioni);
    expect(esito.finita).toBe(true);
    expect(esito.movimenti).toEqual([]);
    expect(esito.pagella).toMatchObject({ proposte: 3, approvate: 0, scadute: 3, acquisti: 0 });
    expect(esito.minuti).toBeLessThanOrEqual(21);
  });

  test("quello che era arrivato al bot prima non conta: un vecchio /stop non ferma la dimostrazione", async () => {
    const p = palco(() => "si");
    p.tg.scrivi("/stop");
    p.tg.scrivi("/stop");
    const esito = await dimostra(p.opzioni);
    expect(esito.movimenti.length).toBe(6);
    expect(p.tg.testi().some((t) => t.includes("/stop") && !t.includes("Comandi:"))).toBe(false);
  });

  test("se Telegram non risponde la dimostrazione non parte e non prepara niente", async () => {
    const p = palco(() => "si");
    p.tg.giu = true;
    await expect(dimostra(p.opzioni)).rejects.toThrow("Telegram non risponde");
    expect(existsSync(fileSimulato(p.opzioni.ambiente))).toBe(false);
  });

  test("non gira mai sul portafoglio del desk", async () => {
    const p = palco(() => "si");
    await expect(dimostra({ ...p.opzioni, ambiente: ambienteDi("vivo", "", p.casa) })).rejects.toThrow("non gira mai sul portafoglio del desk");
  });

  test("si ferma quando glielo si chiede, e lo dice", async () => {
    const p = palco(() => "si");
    let giri = 0;
    const esito = await dimostra({ ...p.opzioni, continua: () => ++giri < 6 });
    expect(esito.finita).toBe(false);
    expect(p.tg.testi().at(-1)).toContain("Dimostrazione interrotta");
  });

  test("dice se con le regole date il copione non ha niente da far vedere", () => {
    const buone = leggiRegole(REGOLE_DIMOSTRAZIONE);
    expect(scatta(buone, "2026-12-04", inizioDimostrazione(buone, "2026-12-04"))).toBe(true);
    // La regola dei test vuole un gradino di un punto intero: su un titolo da 10 è il 10%, troppo per un minuto credibile.
    const altre = leggiRegole(REGOLE_PROVA);
    expect(scatta(altre, "2026-03-03", inizioDimostrazione(altre, "2026-03-03"))).toBe(false);
  });
});

describe("l'etichetta e l'orologio della dimostrazione", () => {
  test("l'etichetta va in cima e i nomi di file restano segnati al posto giusto", async () => {
    const orologio = new OrologioFinto(+istante("2026-12-04", 600, "Europe/Rome"));
    const tg = new TelegramFinto(CHAT, orologio);
    const telegram = new Telegram(conEtichetta(tg.trasporto), CHAT, orologio);
    expect(await telegram.manda("Guarda REGOLE.md e poi riprova.")).not.toBeNull();
    const m = tg.messaggi[0]!;
    expect(m.text).toBe(`${ETICHETTA}\nGuarda REGOLE.md e poi riprova.`);
    expect(m.entities!.map((e) => m.text.slice(e.offset, e.offset + e.length))).toEqual(["REGOLE.md"]);
    // Le altre chiamate passano come sono.
    expect(await telegram.aggiornamenti(0, 0)).toEqual([]);
  });

  test("l'orologio spostato cammina col passo di quello vero e si può spostare", () => {
    let vero = 1_000_000;
    const o = new OrologioSpostato(5_000_000, () => vero);
    expect(+o.adesso()).toBe(5_000_000);
    vero += 90_000;
    expect(+o.adesso()).toBe(5_090_000);
    o.imposta(9_000_000);
    vero += 1000;
    expect(+o.adesso()).toBe(9_001_000);
  });
});
