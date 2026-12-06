// Le giornate in fila: «bun run storico» (tutte quelle scaricate) e «bun run sera» (una per sera, sullo stesso portafoglio).
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PortafoglioSimulato } from "../src/esecutore.ts";
import { ambienteDi, fileSimulato } from "../src/percorsi.ts";
import { type FonteConStorico, FonteSalvata } from "../src/prezzi.ts";
import { leggiRegole } from "../src/regole.ts";
import { seduteFinite, sera } from "../src/sera.ts";
import { csvStorico, fileCsvStorico, giornateComplete, riepiloga, rigaStorico, rigioca, testataStorico, testoRiepilogo } from "../src/storico.ts";
import type { Barra } from "../src/tipi.ts";
import { alle, cartellaNuova, FonteFinta, REGOLE_PROVA, salvaGiornata } from "./aiuti.ts";

const REGOLE = leggiRegole(REGOLE_PROVA);
const MARTEDI = "2026-03-03";
const MERCOLEDI = "2026-03-04";
const GIOVEDI = "2026-03-05";
/** ALFA entra a 102 e arriva all'obiettivo a 106; BETA entra a 102, prende lo stop, rientra e viene chiusa a fine seduta: +28.50 in tutto. */
const BUONA = { ALFA: { "09:40": 102, "10:00": 104, "10:10": 106 }, BETA: { "11:00": 102, "11:30": 99.5, "14:00": 101.6 } };
/** ALFA entra a 102 e scende a 99.50: stop. BETA sta ferma. */
const CATTIVA = { ALFA: { "09:40": 102, "09:50": 99.5 }, BETA: {} };
/** Nessun titolo si muove: nessun segnale. */
const PIATTA = { ALFA: {}, BETA: {} };

function prepara(giornate: Record<string, Record<string, Record<string, number>>>) {
  const casa = cartellaNuova();
  const cartellaBarre = join(casa, "dati", "barre");
  for (const [giorno, copione] of Object.entries(giornate)) salvaGiornata(cartellaBarre, giorno, copione);
  const portafoglio = (sotto: string) => new PortafoglioSimulato(fileSimulato(ambienteDi("replay", sotto, casa)), REGOLE.limiti.capitale);
  return { casa, cartellaBarre, portafoglio };
}

describe("Le sedute da rigiocare", () => {
  test("contano solo quelle di borsa aperta, finite, con le barre di tutti i titoli", () => {
    const { cartellaBarre } = prepara({ [MARTEDI]: BUONA, "2026-03-07": PIATTA, "2026-04-03": PIATTA, [GIOVEDI]: PIATTA });
    // Mercoledì c'è solo ALFA: la giornata non è completa.
    salvaGiornata(cartellaBarre, MERCOLEDI, { ALFA: {} });
    const fonte = new FonteSalvata(cartellaBarre);
    const fuso = REGOLE.orari.fuso;
    // Giovedì a mezzogiorno la seduta di giovedì non è finita: non conta ancora. Sabato e Venerdì Santo la borsa è chiusa.
    expect(giornateComplete(fonte, REGOLE, new Date(alle(GIOVEDI, "12:00")))).toEqual([MARTEDI]);
    expect(giornateComplete(fonte, REGOLE, new Date(alle(GIOVEDI, "15:45")))).toEqual([MARTEDI, GIOVEDI]);
    expect(giornateComplete(fonte, REGOLE, new Date(alle("2026-04-10", "18:00")))).toEqual([MARTEDI, GIOVEDI]);
    expect(giornateComplete(fonte, REGOLE, new Date(alle("2026-04-10", "18:00")), GIOVEDI)).toEqual([GIOVEDI]);
    expect(giornateComplete(fonte, REGOLE, new Date(alle("2026-04-10", "18:00")), undefined, MERCOLEDI)).toEqual([MARTEDI]);
    expect(fonte.giorni("ALFA", fuso)).toContain("2026-03-07");
  });

  test("le sedute finite dopo un giorno saltano fine settimana e feste", () => {
    expect(seduteFinite(REGOLE, "2026-03-05", new Date(alle("2026-03-10", "12:00")))).toEqual(["2026-03-06", "2026-03-09"]);
    expect(seduteFinite(REGOLE, "2026-04-01", new Date(alle("2026-04-06", "18:00")))).toEqual(["2026-04-02", "2026-04-06"]);
  });
});

describe("bun run storico: le giornate in fila sullo stesso portafoglio", () => {
  test("ogni giornata parte da dove è finita quella prima, e il riepilogo dice subito com'è andata", async () => {
    const { casa, cartellaBarre, portafoglio } = prepara({ [MARTEDI]: BUONA, [MERCOLEDI]: CATTIVA, [GIOVEDI]: PIATTA });
    const ambiente = ambienteDi("replay", "storico", casa);
    const viste: string[] = [];
    const righe = await rigioca({ giorni: [MARTEDI, MERCOLEDI, GIOVEDI], regole: REGOLE, cartellaBarre, ambiente, daCapo: true, di: (r) => viste.push(r.giorno) });
    expect(viste).toEqual([MARTEDI, MERCOLEDI, GIOVEDI]);

    const [buona, cattiva, piatta] = righe.map((r) => r.pagella);
    expect(buona).toMatchObject({ acquisti: 3, vendite: 3, risultato: 28.5, saldo: 10028.5 });
    // Mercoledì si riparte da 10028.50, non da 10000: 19 pezzi comprati a 102 e venduti a 99.50 sono 47.50 persi.
    expect(cattiva).toMatchObject({ acquisti: 1, vendite: 1, risultato: -47.5, saldo: 9981 });
    expect(piatta).toMatchObject({ segnali: 0, acquisti: 0, vendite: 0, risultato: 0, saldo: 9981 });
    expect(righe.map((r) => r.patrimonio)).toEqual([10028.5, 9981, 9981]);

    // Quattro vendite in tutto: ALFA all'obiettivo (+76), BETA allo stop (-47.50), BETA chiusa a fine seduta al prezzo d'ingresso (0), ALFA allo stop (-47.50).
    const riepilogo = riepiloga(righe, await portafoglio("storico").movimenti(), REGOLE.limiti.capitale);
    expect(riepilogo).toMatchObject({ giornate: 3, dal: MARTEDI, al: GIOVEDI, capitale: 10000, patrimonio: 9981, risultato: -19, acquisti: 4, inUtile: 1, inPerdita: 2, inPari: 1 });
    expect(riepilogo.migliore).toEqual({ giorno: MARTEDI, risultato: 28.5 });
    expect(riepilogo.peggiore).toEqual({ giorno: MERCOLEDI, risultato: -47.5 });
    const testo = testoRiepilogo(riepilogo);
    expect(testo.split("\n")[0]).toBe(`In 3 giornate (dal ${MARTEDI} al ${GIOVEDI}) le regole di REGOLE.md avrebbero PERSO 19.00 su 10000.00 (-0.19%).`);
    expect(testo).toContain("SIMULAZIONE");
    expect(testo).toContain("approvata in automatico");
    expect(testo).toContain("Vendite chiuse in utile 1, in perdita 2, in pari 1.");
  });

  test("un periodo chiuso in utile lo dice con la stessa chiarezza", async () => {
    const { casa, cartellaBarre, portafoglio } = prepara({ [MARTEDI]: BUONA });
    const righe = await rigioca({ giorni: [MARTEDI], regole: REGOLE, cartellaBarre, ambiente: ambienteDi("replay", "storico", casa), daCapo: true });
    const testo = testoRiepilogo(riepiloga(righe, await portafoglio("storico").movimenti(), 10000));
    expect(testo.split("\n")[0]).toBe(`In 1 giornata (dal ${MARTEDI} al ${MARTEDI}) le regole di REGOLE.md avrebbero GUADAGNATO 28.50 su 10000.00 (+0.29%).`);
  });

  test("la tabella si legge a schermo e si apre come foglio di calcolo", async () => {
    const { casa, cartellaBarre } = prepara({ [MARTEDI]: BUONA, [MERCOLEDI]: CATTIVA });
    const righe = await rigioca({ giorni: [MARTEDI, MERCOLEDI], regole: REGOLE, cartellaBarre, ambiente: ambienteDi("replay", "storico", casa), daCapo: true });
    // Tre colonne dicono cos'è successo: posizioni aperte long, aperte short, e chiuse.
    expect(testataStorico()).toBe("Giorno      Segnali  Proposte   Long  Short  Uscite   Incassato  Patrimonio  Note");
    expect(rigaStorico(righe[0]!)).toBe("2026-03-03        3         6      3      0       3      +28.50    10028.50");
    expect(csvStorico(righe).split("\r\n")).toEqual(["Giorno;Segnali;Proposte;Long;Short;Uscite;Incassato;Patrimonio;Note", "2026-03-03;3;6;3;0;3;28,50;10028,50;", "2026-03-04;1;2;1;0;1;-47,50;9981,00;"]);
    expect(fileCsvStorico("/qui/dati/barre")).toBe("/qui/dati/storico.csv");
    expect(fileCsvStorico("/qui/dati/barre-tokyo")).toBe("/qui/dati/storico-tokyo.csv");
  });
});

describe("bun run sera: una seduta per sera, a borsa chiusa", () => {
  const sera_ = (p: ReturnType<typeof prepara>, quando: number, altro: Partial<Parameters<typeof sera>[0]> = {}) => {
    const mandati: string[] = [];
    const righe: string[] = [];
    return sera({ regole: REGOLE, cartellaBarre: p.cartellaBarre, casa: p.casa, adesso: new Date(quando), fonte: null, manda: async (t) => (mandati.push(t), true), di: (r) => righe.push(r), ...altro }).then((esito) => ({ esito, mandati, righe }));
  };

  test("la prima sera rigioca solo l'ultima seduta finita e manda la pagella", async () => {
    const p = prepara({ [MARTEDI]: BUONA, [MERCOLEDI]: CATTIVA });
    const { esito, mandati } = await sera_(p, alle(MERCOLEDI, "18:00"));
    expect(esito.righe.map((r) => r.giorno)).toEqual([MERCOLEDI]);
    expect(esito).toMatchObject({ niente: null, senzaBarre: [], consegnati: 1 });
    // Si parte dal capitale di REGOLE.md: martedì non è stato rigiocato.
    expect(esito.righe[0]!.pagella).toMatchObject({ risultato: -47.5, saldo: 9952.5 });
    expect(mandati).toHaveLength(1);
    expect(mandati[0]).toContain("🧪 SIMULAZIONE · sera");
    expect(mandati[0]).toContain(`Seduta del ${MERCOLEDI}, rigiocata a borsa chiusa`);
    expect(mandati[0]).toContain("Risultato incassato oggi: -47.50");
    expect(mandati[0]).toContain("Patrimonio simulato a fine giornata: 9952.50 (-47.50 da quando è partito con 10000.00)");
    expect(mandati[0]).toContain("Nessun ordine vero");
  });

  test("la stessa sera non si rigioca due volte: il portafoglio resta com'è", async () => {
    const p = prepara({ [MARTEDI]: BUONA });
    await sera_(p, alle(MARTEDI, "18:00"));
    const file = fileSimulato(ambienteDi("replay", "sera", p.casa));
    const prima = readFileSync(file, "utf8");
    const { esito, mandati } = await sera_(p, alle(MARTEDI, "21:00"));
    expect(esito.righe).toEqual([]);
    expect(esito.niente).toContain(`quella del ${MARTEDI} e l'ho già rigiocata`);
    expect(mandati).toEqual([]);
    expect(readFileSync(file, "utf8")).toBe(prima);
  });

  test("la sera dopo si continua dal portafoglio della sera prima", async () => {
    const p = prepara({ [MARTEDI]: BUONA, [MERCOLEDI]: CATTIVA });
    await sera_(p, alle(MARTEDI, "18:00"));
    const { esito, mandati } = await sera_(p, alle(MERCOLEDI, "18:00"));
    expect(esito.righe.map((r) => r.giorno)).toEqual([MERCOLEDI]);
    expect(esito.righe[0]!.pagella).toMatchObject({ risultato: -47.5, saldo: 9981 });
    expect(mandati[0]).toContain("9981.00 (-19.00 da quando è partito con 10000.00)");
    expect((await p.portafoglio("sera").movimenti()).length).toBe(8);
  });

  test("se salto una sera, quella dopo recupera le sedute rimaste indietro, in ordine", async () => {
    const p = prepara({ [MARTEDI]: PIATTA, [MERCOLEDI]: BUONA, [GIOVEDI]: CATTIVA });
    await sera_(p, alle(MARTEDI, "18:00"));
    const { esito, mandati } = await sera_(p, alle(GIOVEDI, "18:00"));
    expect(esito.righe.map((r) => r.giorno)).toEqual([MERCOLEDI, GIOVEDI]);
    expect(esito.righe.map((r) => r.patrimonio)).toEqual([10028.5, 9981]);
    expect(mandati).toHaveLength(2);
  });

  test("prima della chiusura l'ultima seduta finita è quella di ieri", async () => {
    const p = prepara({ [MARTEDI]: BUONA, [MERCOLEDI]: CATTIVA });
    const { esito } = await sera_(p, alle(MERCOLEDI, "12:00"));
    expect(esito.righe.map((r) => r.giorno)).toEqual([MARTEDI]);
  });

  test("se le barre della seduta non ci sono ancora lo dice e non tocca niente", async () => {
    const p = prepara({ [MARTEDI]: BUONA });
    salvaGiornata(p.cartellaBarre, MERCOLEDI, { ALFA: {} });
    const { esito, mandati } = await sera_(p, alle(MERCOLEDI, "18:00"));
    expect(esito.righe).toEqual([]);
    expect(esito.senzaBarre).toEqual([MERCOLEDI]);
    expect(esito.niente).toBe(`Per la seduta del ${MERCOLEDI} mancano ancora le barre di BETA. La fonte chiude la giornata due o tre ore dopo la fine della seduta: riprova più tardi.`);
    expect(mandati).toEqual([]);
    expect(existsSync(fileSimulato(ambienteDi("replay", "sera", p.casa)))).toBe(false);
  });

  test("con --dal la prima volta si parte da quel giorno; con --da-capo si ricomincia", async () => {
    const p = prepara({ [MARTEDI]: BUONA, [MERCOLEDI]: CATTIVA, [GIOVEDI]: PIATTA });
    const prima = await sera_(p, alle(GIOVEDI, "18:00"), { dal: MERCOLEDI });
    expect(prima.esito.righe.map((r) => r.giorno)).toEqual([MERCOLEDI, GIOVEDI]);
    expect(prima.esito.righe.at(-1)!.patrimonio).toBe(9952.5);
    // Una volta partito, --dal non riporta indietro: le sedute già rigiocate restano quelle.
    const dopo = await sera_(p, alle(GIOVEDI, "18:30"), { dal: MARTEDI });
    expect(dopo.esito.righe).toEqual([]);
    const daCapo = await sera_(p, alle(GIOVEDI, "19:00"), { dal: MARTEDI, daCapo: true });
    expect(daCapo.esito.righe.map((r) => r.giorno)).toEqual([MARTEDI, MERCOLEDI, GIOVEDI]);
    expect(daCapo.esito.righe.at(-1)!.patrimonio).toBe(9981);
  });

  test("con --dal si può partire anche da un mese prima: le sedute senza barre vengono dette, non inventate", async () => {
    const p = prepara({ "2026-02-02": BUONA, [MARTEDI]: CATTIVA });
    const { esito } = await sera_(p, alle(MARTEDI, "18:00"), { dal: "2026-02-02" });
    expect(esito.righe.map((r) => r.giorno)).toEqual(["2026-02-02", MARTEDI]);
    expect(esito.righe.at(-1)!.patrimonio).toBe(9981);
    // In mezzo ci sono diciannove sedute di borsa aperta di cui non ho le barre; il 16 febbraio è festa e non conta.
    expect(esito.senzaBarre).toHaveLength(19);
    expect(esito.senzaBarre).not.toContain("2026-02-16");
  });

  test("se il programma si ferma a metà di una seduta, la volta dopo la rifà intera dal portafoglio di prima", async () => {
    const p = prepara({ [MARTEDI]: BUONA, [MERCOLEDI]: CATTIVA });
    await sera_(p, alle(MARTEDI, "18:00"));
    const ambiente = ambienteDi("replay", "sera", p.casa);
    const file = fileSimulato(ambiente);
    const buono = readFileSync(file, "utf8");
    // Come se mercoledì sera il programma fosse morto a metà: la seduta è segnata «in corso» e il portafoglio è già stato toccato.
    writeFileSync(`${file}.prima`, buono);
    writeFileSync(file, buono.replace('"saldo": 10028.5', '"saldo": 1'));
    expect(readFileSync(file, "utf8")).not.toBe(buono);
    writeFileSync(join(ambiente.base, "sere.json"), JSON.stringify({ giorni: [MARTEDI], inCorso: MERCOLEDI }));
    const { esito, righe } = await sera_(p, alle(MERCOLEDI, "18:00"));
    expect(righe[0]).toContain(`mi sono fermato a metà della seduta del ${MERCOLEDI}`);
    expect(esito.righe.map((r) => r.giorno)).toEqual([MERCOLEDI]);
    expect(esito.righe[0]!.pagella.saldo).toBe(9981);
    expect(JSON.parse(readFileSync(join(ambiente.base, "sere.json"), "utf8"))).toEqual({ giorni: [MARTEDI, MERCOLEDI] });
  });

  test("con una fonte indicata scarica prima le barre che mancano, e senza Telegram la pagella resta a schermo", async () => {
    const p = prepara({});
    const finta = new FonteFinta();
    finta.scrivi("ALFA", alle(MARTEDI, "09:40"), 102);
    finta.scrivi("ALFA", alle(MARTEDI, "09:50"), 99.5);
    const chieste: string[] = [];
    const fonte: FonteConStorico = {
      nome: "fonte di prova",
      giorniDiStorico: 3,
      barre: async () => [],
      storico: async (titolo: string, da: Date, a: Date): Promise<Barra[]> => {
        chieste.push(titolo);
        return finta.genera(titolo, alle(MARTEDI, "09:30"), alle(MARTEDI, "15:59")).filter((b) => b.t >= +da && b.t < +a);
      },
    };
    const righe: string[] = [];
    const esito = await sera({ regole: REGOLE, cartellaBarre: p.cartellaBarre, casa: p.casa, adesso: new Date(alle(MARTEDI, "18:00")), fonte, di: (r) => righe.push(r) });
    expect(chieste).toEqual(["ALFA", "BETA"]);
    expect(esito.righe.map((r) => r.giorno)).toEqual([MARTEDI]);
    expect(esito.righe[0]!.pagella).toMatchObject({ acquisti: 1, vendite: 1, risultato: -47.5 });
    expect(esito.consegnati).toBe(0);
    expect(righe.join("\n")).toContain("🧪 SIMULAZIONE · sera");
  });
});
