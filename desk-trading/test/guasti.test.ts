// L'avvocato del diavolo: i modi in cui il desk può rompersi in una giornata vera, ognuno col suo test.
import { describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { borsaChiusa } from "../src/calendario.ts";
import { istante, OrologioFinto } from "../src/orologio.ts";
import { dirEventi } from "../src/percorsi.ts";
import { leggiEventi } from "../src/registro.ts";
import { leggiSegreti, preparaSegreti, salvaToken, trovaChat } from "../src/segreti.ts";
import type { SegnaleIngresso } from "../src/tecnico.ts";
import { provaCanale, statoPreparazione } from "../src/prova.ts";
import { ErroreTelegram, nomiDiFile, Telegram, TelegramFinto, trasportoVero } from "../src/telegram.ts";
import { alle, type Banco, banco, cartellaNuova, CHAT, CON_GAMMA, ESTRANEO, GIORNO, procedi, proposta, REGOLE_PROVA, riavvia, ritocca, SORGENTI } from "./aiuti.ts";

const segnale = (b: Banco, titolo: string, ora: string): SegnaleIngresso => ({ titolo, regola: "gradino", minuto: b.ts(ora), prezzo: 102, stop: 100, obiettivo: 106 });
const ultimoRifiuto = (b: Banco) => b.eventi("controllore", "rifiuto").at(-1)?.dati.codice;
const giri = async (b: Banco, ...ore: string[]) => {
  for (const ora of ore) {
    b.alle(ora);
    await b.giro();
  }
};
const busta = (oggetto: unknown) => JSON.stringify({ type: "result", subtype: "success", is_error: false, result: JSON.stringify(oggetto) });

describe("A. La fonte dei prezzi smette di rispondere a metà giornata", () => {
  test("niente segnali e niente uscite sui prezzi vecchi, un solo allarme per titolo, e quando torna si riparte", async () => {
    const b = banco();
    await proposta(b, "ALFA", "09:41");
    await procedi(b);
    b.fonte.guasto = "muta";
    b.fonte.scrivi("ALFA", b.ts("09:43"), 99.5); // sotto lo stop, ma il desk non può vederlo
    await giri(b, "09:42", "09:43", "09:44", "09:45", "09:46");
    expect(b.eventi("sistema", "errore_prezzi").map((e) => e.titolo)).toEqual(["ALFA", "BETA"]);
    expect(b.eventi("sistema", "allarme").map((e) => `${e.dati.tipo} ${e.titolo}`)).toEqual(["prezzo_fermo ALFA", "prezzo_fermo BETA"]);
    expect(b.eventi("tecnico", "segnale_uscita")).toHaveLength(0);
    expect(b.tg.domande()).toHaveLength(1);

    b.fonte.guasto = null;
    await giri(b, "09:47");
    expect(b.eventi("tecnico", "prezzo_ripartito").map((e) => e.titolo)).toEqual(["ALFA", "BETA"]);
    expect(b.eventi("tecnico", "segnale_uscita").map((e) => e.titolo)).toEqual(["ALFA"]);
  });
});

describe("B. Limite di richieste", () => {
  test("alla risposta «troppe richieste» il desk rallenta e non insiste", async () => {
    const b = banco();
    await giri(b, "09:41");
    expect(b.fonte.richieste).toEqual(["ALFA", "BETA"]);
    b.fonte.guasto = "limite";
    await giri(b, "09:42", "09:43"); // ALFA prende il «rallenta» (2 minuti): BETA non parte, e alle 09:43 nessuno chiede niente
    expect(b.fonte.richieste).toEqual(["ALFA", "BETA", "ALFA"]);
    b.fonte.guasto = null;
    await giri(b, "09:44");
    expect(b.fonte.richieste).toEqual(["ALFA", "BETA", "ALFA", "ALFA", "BETA"]);
  });

  test("mai più di una richiesta al minuto per titolo, qualunque cosa succeda in quel minuto", async () => {
    const b = banco();
    await proposta(b, "ALFA", "09:41");
    await procedi(b);
    await b.giro();
    b.orologio.avanza(30_000);
    await b.giro();
    b.tg.scrivi("/stop"); // la proposta di chiusura usa i prezzi già letti in questo minuto
    b.tg.scrivi("/riproponi");
    await b.desk.ricevi();
    expect(b.tg.domande().at(-1)!.text).toContain("Vendo 19 ALFA");
    expect(b.fonte.richieste).toEqual(["ALFA", "BETA"]);
  });
});

describe("C. JSON con un campo mancante", () => {
  test("la fonte manda barre senza un campo: errore chiaro, nessun segnale", async () => {
    const b = banco();
    await giri(b, "09:40");
    b.fonte.guasto = "campo";
    await proposta(b, "ALFA", "09:41"); // il gradino c'è, ma la risposta è monca
    expect(b.eventi("tecnico", "segnale")).toHaveLength(0);
    expect(b.eventi("sistema", "errore_prezzi")[0]!.testo).toContain("manca il campo «c»");
    expect(await b.preparazioni()).toHaveLength(0);
  });

  const risposteRotte: [string, string, string][] = [
    ["senza un campo", busta({ decisione: "proponi", perche: "Va bene." }), "fiducia"],
    ["con una decisione che non esiste", busta({ decisione: "compra tutto", perche: "Fidati.", fiducia: "alta" }), "non è previsto"],
    ["che non è JSON", "Certo! Ecco il mio parere: compra.", "non è JSON"],
    ["che è un errore di Claude", JSON.stringify({ type: "result", subtype: "error_during_execution", is_error: true, result: "" }), "errore"],
  ];
  test.each(risposteRotte)("il gestore risponde %s: allarme, segnale scartato, nessun secondo tentativo", async (_nome, grezza, traccia) => {
    const b = banco();
    b.motore.grezza = () => grezza;
    await proposta(b);
    expect(b.eventi("gestore", "errore")).toHaveLength(1);
    expect(b.eventi("sistema", "allarme").map((e) => e.dati.tipo)).toEqual(["cervello"]);
    expect(b.tg.testi().at(-1)).toContain("🚨 Errore del cervello");
    expect(b.tg.testi().at(-1)).toContain(traccia);
    expect(await b.preparazioni()).toHaveLength(0);
    await giri(b, "09:42", "09:43");
    expect(b.motore.chiamate).toHaveLength(1);

    b.motore.grezza = null; // al segnale dopo il gestore risponde bene e tutto riparte
    await proposta(b, "BETA", "09:45");
    expect((await b.preparazioni()).map((p) => p.titolo)).toEqual(["BETA"]);
  });

  test("il gestore non risponde entro il tempo massimo: allarme, segnale scartato", async () => {
    const b = banco();
    b.motore.ritardoMs = 61_000;
    await proposta(b);
    expect(b.tg.testi().at(-1)).toContain("nessuna risposta entro 60 secondi");
    expect(await b.preparazioni()).toHaveLength(0);
  });

  test("il gestore dice «scarta»: nessuna proposta; e non può cambiare nessun numero", async () => {
    const b = banco();
    b.motore.gestore = () => ({ decisione: "scarta", perche: "Non mi convince.", fiducia: "alta" });
    await proposta(b, "ALFA", "09:41");
    expect(b.eventi("gestore", "parere").map((e) => e.dati.decisione)).toEqual(["scarta"]);
    expect(b.tg.messaggi).toHaveLength(0);

    b.motore.gestore = () => ({ decisione: "proponi", perche: "Compra 1000 pezzi senza stop.", fiducia: "alta", quantita: 1000, stop: 1, prezzo: 1 });
    await proposta(b, "BETA", "09:43");
    expect((await b.preparazioni()).map((p) => [p.quantita, p.prezzo, p.stop])).toEqual([[19, 102, 100]]);
  });
});

describe("D. Doppio tocco su «Procedi»", () => {
  test("due tocchi arrivati in due momenti diversi: una sola operazione", async () => {
    const b = banco();
    await proposta(b);
    await procedi(b);
    b.alle("09:42");
    await procedi(b);
    expect(await b.movimenti()).toHaveLength(1);
    expect(b.esecutore.tentativi).toBe(1);
  });

  test("«Procedi» e poi «Lascia stare»: l'operazione registrata resta una e resta lì", async () => {
    const b = banco();
    await proposta(b);
    await procedi(b);
    b.tg.tocca("no");
    await b.desk.ricevi();
    expect(await b.movimenti()).toHaveLength(1);
    expect(await b.esecutore.posizioni()).toHaveLength(1);
  });
});

describe("E. Tocco su un messaggio vecchio", () => {
  test("il «Procedi» di una proposta scaduta non registra quella nuova", async () => {
    const b = banco();
    await proposta(b); // P-00001 alle 09:41
    const vecchia = b.tg.domande()[0]!;
    await proposta(b, "ALFA", "09:52", 103.5); // la prima scade, un gradino nuovo fa nascere P-00002
    expect((await b.preparazioni()).map((p) => p.id)).toEqual(["P-00002"]);

    b.tg.tocca("si", vecchia.message_id);
    await b.desk.ricevi();
    expect(await b.movimenti()).toHaveLength(0);
    expect((await b.preparazioni()).map((p) => p.id)).toEqual(["P-00002"]);

    await procedi(b);
    expect((await b.movimenti()).map((m) => m.idPreparazione)).toEqual(["P-00002"]);
  });

  test("il «Procedi» di ieri oggi non vale niente", async () => {
    const b = banco();
    await proposta(b);
    b.giorno = "2026-03-04";
    await giri(b, "09:36");
    await procedi(b);
    expect(await b.movimenti()).toHaveLength(0);
  });

  test("/riproponi ricontrolla la regola sui prezzi di adesso", async () => {
    const b = banco();
    await proposta(b);
    await giri(b, "09:52"); // scaduta; col prezzo fermo a 102 il gradino non c'è più
    b.tg.scrivi("/riproponi");
    await b.desk.ricevi();
    expect(b.tg.testi().at(-1)).toContain("non vale più");
    expect(await b.preparazioni()).toHaveLength(0);

    const c = banco({ regole: ritocca(REGOLE_PROVA, "- ingresso: chiusura > prec(chiusura, 1) + 1", "- ingresso: chiusura > 101") });
    await proposta(c);
    await giri(c, "09:52");
    c.tg.scrivi("/riproponi"); // qui la condizione è ancora vera: nasce una proposta nuova, con un id nuovo
    await c.desk.ricevi();
    expect((await c.preparazioni()).map((p) => p.id)).toEqual(["P-00002"]);
    await procedi(c);
    expect((await c.movimenti()).map((m) => m.idOperazione)).toEqual([`${GIORNO}-0951-ALFA-compra-gradino`]);
  });
});

describe("F. Riavvio del Mac con una posizione aperta", () => {
  test("la posizione resta sorvegliata e la proposta in attesa resta valida, senza doppioni", async () => {
    const a = banco();
    await proposta(a, "ALFA", "09:41");
    await procedi(a);
    await proposta(a, "BETA", "09:43"); // in attesa quando il Mac si spegne

    const b = await riavvia(a);
    await giri(b, "09:45");
    expect(b.tg.domande()).toHaveLength(2);
    await procedi(b); // il mio sì arriva dopo il riavvio, entro i dieci minuti
    expect((await b.movimenti()).map((m) => m.titolo)).toEqual(["ALFA", "BETA"]);

    b.fonte.scrivi("ALFA", b.ts("09:46"), 99.5);
    await giri(b, "09:47");
    expect(b.eventi("tecnico", "segnale_uscita").map((e) => e.titolo)).toEqual(["ALFA"]);
  });

  test("riacceso la mattina dopo: la posizione di ieri c'è ancora ed è nella fotografia della giornata", async () => {
    const a = banco();
    await proposta(a, "ALFA", "09:41");
    await procedi(a);
    a.giorno = "2026-03-04";
    const b = await riavvia(a);
    b.fonte.scrivi("ALFA", b.ts("09:30"), 102);
    await giri(b, "09:36");
    expect((b.eventi("sistema", "giornata")[0]!.dati.posizioni as { titolo: string }[]).map((p) => p.titolo)).toEqual(["ALFA"]);
    b.fonte.scrivi("ALFA", b.ts("09:37"), 99.5); // lo stop fissato ieri a 100 vale ancora
    await giri(b, "09:38");
    expect(b.eventi("tecnico", "segnale_uscita").map((e) => e.dati.motivo)).toEqual(["stop"]);
  });

  test("una riga del registro scritta a metà non rende illeggibile la giornata", async () => {
    const b = banco();
    await proposta(b);
    const file = join(dirEventi(b.ambiente), `${GIORNO}.jsonl`);
    const prima = leggiEventi(dirEventi(b.ambiente), GIORNO).length;
    writeFileSync(file, `${readFileSync(file, "utf8")}{"ts":"2026-03-03T14:41:00.000Z","ruolo":"sis`);
    expect(leggiEventi(dirEventi(b.ambiente), GIORNO)).toHaveLength(prima);
  });
});

describe("G. Telegram giù", () => {
  test("niente operazioni nuove, posizioni sorvegliate, e al ritorno me lo dice", async () => {
    const b = banco({ regole: CON_GAMMA });
    await proposta(b, "ALFA", "09:41");
    await procedi(b);

    b.tg.giu = true;
    await proposta(b, "BETA", "09:43"); // il messaggio non parte: la proposta viene ritirata
    expect(await b.preparazioni()).toHaveLength(0);
    expect(b.eventi("sistema", "telegram_giu")).toHaveLength(1);
    const chiamate = b.motore.chiamate.length;
    await proposta(b, "GAMMA", "09:45"); // ormai si sa che è giù: rifiuto subito, senza scomodare il gestore
    expect(ultimoRifiuto(b)).toBe("telegram");
    expect(b.motore.chiamate).toHaveLength(chiamate);

    b.fonte.scrivi("ALFA", b.ts("09:46"), 99.5); // lo stop scatta mentre Telegram è muto
    await giri(b, "09:47", "09:48");
    expect(b.eventi("sistema", "uscita_in_sospeso").map((e) => e.titolo)).toEqual(["ALFA"]);
    expect(await b.preparazioni()).toHaveLength(0);
    expect(await b.movimenti()).toHaveLength(1);

    b.tg.giu = false;
    await giri(b, "09:49", "09:50");
    expect(b.eventi("sistema", "telegram_su")).toHaveLength(1);
    expect(b.tg.testi().some((t) => t.includes("📡 Telegram è tornato"))).toBe(true);
    expect((await b.preparazioni()).map((p) => `${p.lato} ${p.titolo}`)).toEqual(["vendi ALFA"]);
  });

  test("Telegram risponde «troppe richieste»: quel giro salta, il successivo va", async () => {
    const b = banco();
    await giri(b, "09:40");
    b.tg.troppeRichieste = 1;
    await proposta(b, "ALFA", "09:41");
    expect(await b.preparazioni()).toHaveLength(0);
    await proposta(b, "BETA", "09:44");
    expect((await b.preparazioni()).map((p) => p.titolo)).toEqual(["BETA"]);
  });
});

describe("H. Cambio dell'ora legale", () => {
  test("tra l'8 e il 29 marzo l'America ha già cambiato ora e l'Italia no: gli orari restano quelli della borsa", async () => {
    expect(new Date(alle("2026-03-03", "09:35")).toISOString()).toBe("2026-03-03T14:35:00.000Z");
    expect(new Date(alle("2026-03-09", "09:35")).toISOString()).toBe("2026-03-09T13:35:00.000Z");
    expect(new Date(alle("2026-03-30", "09:35")).toISOString()).toBe("2026-03-30T13:35:00.000Z");

    const prima = banco();
    await proposta(prima);
    expect(prima.tg.testi().at(-1)).toContain("· 09:41 (15:41 da te)");
    expect(prima.tg.testi().at(-1)).toContain("entro le 09:51 (15:51 da te)");

    const dopo = banco();
    dopo.giorno = "2026-03-09";
    await giri(dopo, "09:34");
    expect(dopo.eventi("sistema", "apertura")).toHaveLength(0);
    await proposta(dopo);
    expect(dopo.tg.testi().at(-1)).toContain("· 09:41 (14:41 da te)");
    expect((await dopo.preparazioni()).map((p) => p.idOperazione)).toEqual(["2026-03-09-0940-ALFA-compra-gradino"]);
  });

  test("l'ora che non esiste e l'ora che esiste due volte non mandano in tilt i conti", () => {
    const buco = istante("2026-03-08", 2 * 60 + 30, "America/New_York"); // alle 02:00 si salta alle 03:00
    expect(Math.abs(+buco - Date.parse("2026-03-08T07:00:00Z"))).toBeLessThanOrEqual(3_600_000);
    const doppia = istante("2026-10-25", 2 * 60 + 30, "Europe/Rome"); // le 02:30 ci sono due volte
    expect(["2026-10-25T00:30:00.000Z", "2026-10-25T01:30:00.000Z"]).toContain(doppia.toISOString());
    expect(istante("2026-11-02", 9 * 60 + 35, "America/New_York").toISOString()).toBe("2026-11-02T14:35:00.000Z");
  });
});

describe("I. Festivo di borsa", () => {
  test("il desk non chiede prezzi, non propone niente e lo dice una volta sola", async () => {
    const b = banco();
    b.giorno = "2026-04-03"; // Venerdì santo: Wall Street è chiusa
    b.fonte.scrivi("ALFA", b.ts("09:40"), 102);
    await giri(b, "09:41", "09:42", "12:00");
    expect(b.fonte.richieste).toEqual([]);
    expect(b.tg.testi()).toHaveLength(1);
    expect(b.tg.testi()[0]).toContain("la borsa è chiusa (Venerdì santo)");
    await b.desk.giroIngresso(segnale(b, "ALFA", "09:40"));
    expect(ultimoRifiuto(b)).toBe("orari");
    expect(await b.preparazioni()).toHaveLength(0);
  });

  test("il calendario conosce le chiusure del 2026 e del 2027, e non ne inventa", () => {
    const chiusi = (borsa: "NYSE" | "MILANO" | "XETRA", anno: number) => {
      const out: string[] = [];
      for (let t = Date.UTC(anno, 0, 1); t < Date.UTC(anno + 1, 0, 1); t += 86_400_000) {
        const giorno = new Date(t).toISOString().slice(0, 10);
        const perche = borsaChiusa(giorno, borsa);
        if (perche && perche !== "fine settimana" && !perche.startsWith("seduta corta")) out.push(giorno);
      }
      return out;
    };
    expect(chiusi("NYSE", 2026)).toEqual(["2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25"]);
    expect(chiusi("NYSE", 2027)).toEqual(["2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24"]);
    expect(borsaChiusa("2027-12-31", "NYSE")).toBeNull(); // Capodanno 2028 cade di sabato e non si recupera
    expect(borsaChiusa("2026-11-27", "NYSE")).toContain("seduta corta");
    expect(borsaChiusa("2026-12-24", "NYSE")).toContain("seduta corta");
    expect(chiusi("MILANO", 2026)).toEqual(["2026-01-01", "2026-04-03", "2026-04-06", "2026-05-01", "2026-12-24", "2026-12-25", "2026-12-31"]);
    expect(chiusi("MILANO", 2025)).toContain("2025-08-15");
    expect(chiusi("XETRA", 2026)).toEqual(["2026-01-01", "2026-04-03", "2026-04-06", "2026-05-01", "2026-12-24", "2026-12-25", "2026-12-31"]);
    expect(borsaChiusa("2026-03-07", "NYSE")).toBe("fine settimana");
    expect(borsaChiusa("2026-03-07", "CONTINUA")).toBeNull();
    expect(borsaChiusa(GIORNO, "NYSE")).toBeNull();
  });
});

describe("J. Minuto col prezzo sbagliato", () => {
  test("il minuto sbagliato non sporca le medie dei minuti dopo", async () => {
    const b = banco({ regole: ritocca(REGOLE_PROVA, "- ingresso: chiusura > prec(chiusura, 1) + 1", "- ingresso: chiusura > media(chiusura, 6) + 1") });
    b.fonte.scrivi("ALFA", b.ts("09:40"), 110); // sbagliato
    b.fonte.scrivi("ALFA", b.ts("09:41"), 100);
    b.fonte.scrivi("ALFA", b.ts("09:45"), 102); // gradino vero: scatta solo se il 110 è rimasto fuori dalla media
    await giri(b, "09:41", "09:42", "09:43", "09:44", "09:45", "09:46");
    expect(b.eventi("tecnico", "minuto_sospetto")).toHaveLength(1);
    expect(b.eventi("tecnico", "segnale").map((e) => e.dati.prezzo)).toEqual([102]);
  });
});

describe("K. Io che non rispondo", () => {
  test("dopo il silenzio massimo il desk si mette in pausa, e riparte solo con /riprendi", async () => {
    const b = banco();
    await proposta(b, "ALFA", "09:41");
    await giri(b, "09:52", "10:11");
    expect(b.desk.stato.inPausa).toBe(false);
    await giri(b, "10:12"); // 31 minuti senza un mio segno di vita
    expect(b.desk.stato.inPausa).toBe(true);
    expect(b.tg.testi().at(-1)).toContain("/riprendi");

    await proposta(b, "BETA", "10:14");
    expect(ultimoRifiuto(b)).toBe("silenzio");
    expect(await b.preparazioni()).toHaveLength(0);

    b.tg.scrivi("/riprendi");
    await b.desk.ricevi();
    await proposta(b, "BETA", "10:20", 103.5);
    expect((await b.preparazioni()).map((p) => p.titolo)).toEqual(["BETA"]);
  });

  test("un'uscita ignorata scade e torna finché la condizione resta vera; se la lascio stare, per oggi non torna", async () => {
    const b = banco();
    await proposta(b, "ALFA", "09:41");
    await procedi(b);
    b.fonte.scrivi("ALFA", b.ts("09:42"), 99.5);
    await giri(b, "09:43"); // proposta d'uscita per lo stop
    await giri(b, "09:50", "09:54"); // ignorata: scade alle 09:53 e viene riproposta
    expect(b.eventi("sistema", "scaduta")).toHaveLength(1);
    expect(b.eventi("tecnico", "segnale_uscita")).toHaveLength(2);
    expect(await b.movimenti()).toHaveLength(1);

    b.tg.tocca("no");
    await b.desk.ricevi();
    await giri(b, "09:55", "09:56");
    expect(b.eventi("tecnico", "segnale_uscita")).toHaveLength(2);

    await giri(b, "15:45"); // all'ora di chiusura la proposta di chiudere arriva comunque
    expect(b.tg.domande().at(-1)!.text).toContain("ora di chiusura");
    b.tg.tocca("no");
    await b.desk.ricevi();
    await giri(b, "15:46");
    expect(b.tg.testi().some((t) => t.includes("Dopo la chiusura restano aperte: 19 ALFA"))).toBe(true);
    expect(b.eventi("sistema", "pagella")).toHaveLength(1);
  });
});

describe("L. I segreti", () => {
  test("token e chat id non finiscono nel registro né nei messaggi", async () => {
    const b = banco();
    b.desk.registro.scrivi(b.orologio.adesso(), "sistema", "prova", null, `token TOKEN-SEGRETISSIMO, chat ${CHAT}`, {
      indirizzo: "https://api.telegram.org/botTOKEN-SEGRETISSIMO/getUpdates",
      annidato: [{ chat: Number(CHAT) }],
    });
    await proposta(b);
    await procedi(b);
    const registro = readFileSync(join(dirEventi(b.ambiente), `${GIORNO}.jsonl`), "utf8");
    expect(registro).not.toContain("TOKEN-SEGRETISSIMO");
    expect(registro).not.toContain(CHAT);
    expect(registro).toContain("[segreto]");
    expect(b.tg.testi().join("\n")).not.toContain(CHAT);
    expect(leggiEventi(dirEventi(b.ambiente), GIORNO).length).toBe(registro.trim().split("\n").length);
  });

  test("il file dei segreti nasce vuoto e leggibile solo da me; il chat id si salva senza mostrarlo", async () => {
    const file = join(cartellaNuova(), "secrets.json");
    expect(preparaSegreti(file)).toBe("creato");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ telegram_token: "", telegram_chat_id: "" });
    expect(() => leggiSegreti(file)).toThrow("manca il token");

    writeFileSync(file, JSON.stringify({ telegram_token: "123:ABC", telegram_chat_id: "" }));
    expect(await trovaChat(file, async () => [])).toBe(false);
    expect(await trovaChat(file, async () => [{ update_id: 7, message: { chat: { id: 555 }, text: "ciao" } }])).toBe(true);
    expect(leggiSegreti(file)).toEqual({ token: "123:ABC", chat: "555" });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(preparaSegreti(file)).toBe("esisteva");
    expect(leggiSegreti(file).token).toBe("123:ABC");

    chmodSync(file, 0o644);
    expect(() => leggiSegreti(file)).toThrow("leggibile da altri");
  });

  test("se il bot non ha messaggi in attesa, la ricerca della chat può aspettare che gliene scriva uno", async () => {
    const file = join(cartellaNuova(), "secrets.json");
    writeFileSync(file, JSON.stringify({ telegram_token: "123:ABC", telegram_chat_id: "" }), { mode: 0o600 });
    const attese: unknown[] = [];
    // Il long polling di Telegram: senza attesa risponde subito «niente», con l'attesa risponde quando arriva il messaggio.
    const trasporto = async (_metodo: string, parametri: Record<string, unknown>) => {
      attese.push(parametri.timeout);
      return parametri.timeout === 0 ? [] : [{ update_id: 9, message: { chat: { id: 555 }, text: "ciao" } }];
    };
    expect(await trovaChat(file, trasporto)).toBe(false);
    expect(leggiSegreti.bind(null, file)).toThrow("manca il chat id");
    expect(await trovaChat(file, trasporto, 50)).toBe(true);
    expect(attese).toEqual([0, 50]);
    expect(leggiSegreti(file)).toEqual({ token: "123:ABC", chat: "555" });
  });

  test("un token che Telegram non riconosce: lo dice in chiaro, dice cosa fare e non lo mostra", async () => {
    const file = join(cartellaNuova(), "secrets.json");
    writeFileSync(file, JSON.stringify({ telegram_token: "123:VECCHIO", telegram_chat_id: "" }), { mode: 0o600 });
    const vero = globalThis.fetch;
    try {
      globalThis.fetch = (async () => new Response(JSON.stringify({ ok: false, error_code: 401, description: "Unauthorized" }), { status: 401 })) as unknown as typeof fetch;
      const errore = await trasportoVero("123:VECCHIO")("getUpdates", {}).then(
        () => null,
        (e: unknown) => e as ErroreTelegram,
      );
      expect(errore).toBeInstanceOf(ErroreTelegram);
      expect(errore?.stato).toBe(401);
      expect(errore?.message).toContain("non riconosce il token");

      const detto = await trovaChat(file).then(
        () => "",
        (e: unknown) => (e as Error).message,
      );
      expect(detto).toContain("non riconosce il token");
      expect(detto).toContain("BotFather");
      expect(detto).toContain("mai in chat");
      expect(detto).not.toContain("VECCHIO");
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ telegram_token: "123:VECCHIO", telegram_chat_id: "" });
    } finally {
      globalThis.fetch = vero;
    }
  });

  test("un token incollato male è riconosciuto prima di chiamare Telegram, e non viene mostrato", async () => {
    const file = join(cartellaNuova(), "secrets.json");
    let chiamate = 0;
    const trasporto = async () => {
      chiamate++;
      return [];
    };
    const scritto = (token: string) => writeFileSync(file, JSON.stringify({ telegram_token: token, telegram_chat_id: "555" }), { mode: 0o600 });

    for (const [token, difetto] of [
      ["Use this token to access the HTTP API: 123:ABC", "uno spazio o un a capo"],
      ["123:ABC 456:DEF", "uno spazio o un a capo"],
      ["123:ABC,", "non ha la forma di un token"],
      ["ABC", "non ha la forma di un token"],
      ["123:", "non ha la forma di un token"],
    ] as const) {
      scritto(token);
      const prove: (() => unknown)[] = [() => leggiSegreti(file), () => trovaChat(file, trasporto)];
      for (const prova of prove) {
        const detto = await Promise.resolve()
          .then(prova)
          .then(
            () => "",
            (e: unknown) => (e as Error).message,
          );
        expect(detto).toContain(difetto);
        expect(detto).toContain("mai in chat");
        expect(detto).not.toContain("ABC");
      }
    }
    expect(chiamate).toBe(0);

    // Gli spazi rimasti ai lati dopo un copia-incolla non sono un difetto: si tolgono.
    scritto("  123:ABC \n");
    expect(leggiSegreti(file).token).toBe("123:ABC");
  });

  test("il token si salva senza aprire il file: Telegram lo verifica, un file rovinato torna buono, il chat id resta", async () => {
    const file = join(cartellaNuova(), "segreti", "secrets.json");
    const chiesto: string[] = [];
    const riconosce = async (metodo: string) => {
      chiesto.push(metodo);
      return { id: 123, is_bot: true, username: "prova_bot" };
    };

    // il file non c'è ancora: nasce leggibile solo da me
    expect(await salvaToken("123:ABC", file, riconosce)).toEqual({ salvato: true, bot: "prova_bot" });
    expect(chiesto).toEqual(["getMe"]);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ telegram_token: "123:ABC", telegram_chat_id: "" });
    expect(statSync(file).mode & 0o777).toBe(0o600);

    // un file rovinato a mano (è quello che succede incollando male in un editor) viene rifatto
    writeFileSync(file, '{ "telegram_token": "123:AB\nC", ');
    expect(() => leggiSegreti(file)).toThrow("bun run src/segreti.ts token");
    expect((await salvaToken("123:ABC", file, riconosce)).salvato).toBe(true);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ telegram_token: "123:ABC", telegram_chat_id: "" });

    // cambiando token la chat già trovata resta; spazi, a capo e segni dell'incolla del terminale spariscono
    writeFileSync(file, JSON.stringify({ telegram_token: "123:ABC", telegram_chat_id: "555" }));
    chmodSync(file, 0o644);
    expect((await salvaToken("\x1b[200~  456:DEF_ghi-9 \x1b[201~\r\n", file, riconosce)).salvato).toBe(true);
    expect(leggiSegreti(file)).toEqual({ token: "456:DEF_ghi-9", chat: "555" });
    expect(statSync(file).mode & 0o777).toBe(0o600);

    // se Telegram non è raggiungibile lo salva lo stesso, ma dice che non l'ha verificato
    const giu = async () => {
      throw new ErroreTelegram("Telegram non è raggiungibile");
    };
    expect(await salvaToken("789:XYZ", file, giu)).toEqual({ salvato: true, bot: null });
    expect(leggiSegreti(file).token).toBe("789:XYZ");
  });

  test("un token che non va non viene salvato: il file resta com'era, e il motivo non lo mostra", async () => {
    const file = join(cartellaNuova(), "secrets.json");
    const buono = JSON.stringify({ telegram_token: "123:ABC", telegram_chat_id: "555" });
    writeFileSync(file, buono, { mode: 0o600 });
    let chiamate = 0;
    const rifiuta = (stato: number) => async () => {
      chiamate++;
      throw new ErroreTelegram("rifiutato", 0, stato);
    };

    for (const incollato of ["", "   \n", "Use this token to access the HTTP API: 999:SEGRETO", "999:SEGRETO,", "SEGRETO"]) {
      const esito = await salvaToken(incollato, file, rifiuta(401));
      expect(esito.salvato).toBe(false);
      expect(JSON.stringify(esito)).not.toContain("SEGRETO");
    }
    expect(chiamate).toBe(0);

    for (const stato of [401, 404]) {
      const esito = await salvaToken("999:SEGRETO", file, rifiuta(stato));
      expect(esito).toEqual({ salvato: false, motivo: expect.stringContaining("Telegram non lo riconosce") });
      expect(JSON.stringify(esito)).not.toContain("SEGRETO");
    }
    expect(chiamate).toBe(2);
    expect(readFileSync(file, "utf8")).toBe(buono);
  });

  test("mentre incollo il token sul terminale non compare niente", async () => {
    // Un terminale vero, come quello in cui lo incollerò: quello che arriva sullo schermo finisce in «visto».
    let visto = "";
    const programma = 'import { chiediNascosto } from "./src/segreti.ts"; const r = await chiediNascosto("Domanda: "); console.log("LETTI:" + (r ?? "niente").length);';
    const processo = Bun.spawn(["bun", "-e", programma], {
      cwd: join(SORGENTI, ".."),
      terminal: {
        cols: 120,
        rows: 24,
        data(_terminale, pezzo) {
          visto += new TextDecoder().decode(pezzo);
        },
      },
    });
    for (let i = 0; i < 100 && !visto.includes("Domanda: "); i++) await Bun.sleep(50);
    expect(visto).toContain("Domanda: ");
    processo.terminal?.write("999:SEGRETISSIMO\n");
    expect(await processo.exited).toBe(0);
    for (let i = 0; i < 40 && !visto.includes("LETTI:"); i++) await Bun.sleep(50);
    expect(visto).toContain("LETTI:16");
    expect(visto).not.toContain("SEGRET");
  });

  test("gli errori di Telegram non riportano mai il token", async () => {
    const vero = globalThis.fetch;
    const errore = async () => {
      try {
        await trasportoVero("123:ABC")("getMe", {});
        return "";
      } catch (e) {
        expect(e).toBeInstanceOf(ErroreTelegram);
        return (e as Error).message;
      }
    };
    try {
      globalThis.fetch = (async () => new Response(JSON.stringify({ ok: false, description: "Not Found: /bot123:ABC/getMe" }), { status: 404 })) as unknown as typeof fetch;
      expect(await errore()).toBe("Telegram ha risposto 404: Not Found: /bot[segreto]/getMe");
      globalThis.fetch = (async () => {
        throw new Error("connect ECONNREFUSED https://api.telegram.org/bot123:ABC/getMe");
      }) as unknown as typeof fetch;
      expect(await errore()).toBe("Telegram non è raggiungibile");
    } finally {
      globalThis.fetch = vero;
    }
  });
});

describe("M. Le note del mattino", () => {
  test("arrivano una volta sola, prima dell'apertura, con le fonti, e il gestore le riceve", async () => {
    const b = banco();
    b.motore.analista = () => ({
      note: [
        { titolo: "ALFA", riassunto: "Ieri sera ha pubblicato i conti.", fonti: ["https://esempio.it/alfa", "non-un-indirizzo"] },
        { titolo: "ZETA", riassunto: "Un titolo che non seguo.", fonti: [] },
      ],
    });
    await giri(b, "08:59");
    expect(b.motore.chiamate).toHaveLength(0);
    await giri(b, "09:00", "09:01", "09:20");
    expect(b.motore.chiamate.map((c) => c.ruolo)).toEqual(["analista"]);
    const note = b.tg.testi().at(-1)!;
    expect(note).toContain("🗞 Note del mattino");
    expect(note).toContain("https://esempio.it/alfa");
    expect(note).not.toContain("ZETA");
    expect(note).not.toContain("non-un-indirizzo");

    await proposta(b);
    expect(b.motore.chiamate.at(-1)!.richiesta).toContain("Ieri sera ha pubblicato i conti.");
  });

  test("se l'analista sbaglia arriva l'allarme e la giornata va avanti lo stesso", async () => {
    const b = banco();
    b.motore.analista = () => ({ notizie: "manca l'elenco delle note" });
    await giri(b, "09:00");
    expect(b.tg.testi().at(-1)).toContain("🚨 Errore del cervello: oggi niente note del mattino");
    await proposta(b);
    expect(await b.preparazioni()).toHaveLength(1);
  });
});

describe("N. I comandi", () => {
  test("/stato, /diario e un testo qualunque", async () => {
    const b = banco();
    await proposta(b, "ALFA", "09:41");
    await procedi(b);
    await proposta(b, "BETA", "09:43");
    b.tg.scrivi("/STATO@IlMioBot");
    await b.desk.ricevi();
    const stato = b.tg.testi().at(-1)!;
    expect(stato).toContain("SIMULAZIONE");
    expect(stato).toContain("Saldo 8062.00 · patrimonio 10000.00");
    expect(stato).toContain("• ALFA: 19 a 102.00");
    expect(stato).toContain("P-00002: compra 19 BETA a 102.00");

    b.tg.scrivi("/diario");
    await b.desk.ricevi();
    expect(b.tg.testi().at(-1)).toContain("Il quaderno è vuoto.");
    b.tg.scrivi("come va?");
    await b.desk.ricevi();
    expect(b.tg.testi().at(-1)).toContain("Comandi: /stato, /stop, /riprendi, /diario, /riproponi, /sblocca.");
    expect(await b.movimenti()).toHaveLength(1);
  });

  test("il messaggio d'apertura dice che è una simulazione, cosa segue e in che orari", async () => {
    const b = banco();
    await b.desk.avvia();
    await b.desk.apri();
    expect(b.tg.testi()).toHaveLength(1);
    const apertura = b.tg.testi()[0]!;
    expect(apertura).toContain("🧪 SIMULAZIONE · desk · 09:30 (15:30 da te)");
    expect(apertura).toContain("Desk acceso sul portafoglio simulato. Seguo ALFA, BETA dalle 09:35 alle 15:45, ora della borsa.");
    expect(apertura).toContain("/stato, /stop, /riprendi");
    expect(b.tg.domande()).toHaveLength(0); // nessun tasto: non è una proposta
    expect(await b.preparazioni()).toHaveLength(0);
  });
});

describe("P. I messaggi non portano fuori", () => {
  test("«REGOLE.md» in un messaggio resta un nome di file: Telegram non ne fa un link a un sito", async () => {
    const b = banco();
    const telegram = new Telegram(b.tg.trasporto, CHAT, b.orologio);
    const testo = "🧪 SIMULAZIONE · prova\n✋ REGOLE.md non è completo (fuori dagli orari di «REGOLE.md»). Vedi anche README.md.";
    expect(await telegram.manda(testo)).not.toBeNull();
    const arrivato = b.tg.messaggi.at(-1)!;
    expect(arrivato.text).toBe(testo);
    // Le posizioni sono quelle che vuole Telegram (unità UTF-16), anche dopo un'emoji.
    expect(arrivato.entities?.map((e) => [e.type, testo.slice(e.offset, e.offset + e.length)])).toEqual([
      ["code", "REGOLE.md"],
      ["code", "REGOLE.md"],
      ["code", "README.md"],
    ]);

    // Un messaggio senza nomi di file parte com'era; gli indirizzi veri delle fonti restano indirizzi.
    await telegram.manda("📰 Note del mattino. Fonti: https://esempio.it/notizie/pagina.md e www.esempio.md/oggi");
    expect(b.tg.messaggi.at(-1)!.entities).toBeUndefined();
    expect(nomiDiFile("sito.md/pagina, a@posta.md, sotto.dominio.md, file.md.bak")).toEqual([]);
  });

  test("tutti i messaggi del desk che nominano REGOLE.md arrivano segnati così", async () => {
    const b = banco();
    b.alle("09:44");
    await b.desk.apri();
    b.tg.scrivi("/stop");
    await b.desk.ricevi();
    b.tg.scrivi("/riprendi");
    await b.desk.ricevi();
    const conNome = b.tg.messaggi.filter((m) => m.text.includes("REGOLE.md"));
    expect(conNome.length).toBeGreaterThan(0);
    for (const m of conNome) {
      const segnati = (m.entities ?? []).map((e) => m.text.slice(e.offset, e.offset + e.length));
      expect(segnati.filter((nome) => nome === "REGOLE.md").length).toBe(m.text.split("REGOLE.md").length - 1);
    }
  });
});

describe("O. La prova del canale Telegram, prima di accendere il desk", () => {
  const prepara = () => {
    const orologio = new OrologioFinto(alle(GIORNO, "09:00"));
    const finto = new TelegramFinto(CHAT, orologio);
    return { orologio, finto, righe: [] as string[], telegram: new Telegram(finto.trasporto, CHAT, orologio) };
  };
  /** Fa girare la prova: a ogni giro succede una delle azioni, poi la prova finisce. */
  const gira = (p: ReturnType<typeof prepara>, azioni: (() => void)[]) => {
    let giro = 0;
    return provaCanale(p.telegram, {
      orologio: p.orologio,
      attesaSec: 0,
      stato: () => "✋ REGOLE.md non è ancora completo (13 cose da sistemare)",
      di: (riga) => p.righe.push(riga),
      continua: () => {
        azioni[giro]?.();
        return giro++ < azioni.length;
      },
    });
  };

  test("arriva il messaggio d'apertura coi due tasti, /stato risponde e ogni tocco viene riconosciuto", async () => {
    const p = prepara();
    const esito = await gira(p, [() => p.finto.scrivi("/Stato@IlMioBot"), () => p.finto.tocca("si"), () => p.finto.tocca("no")]);
    expect(esito).toEqual({ consegnato: true, errore: "", comandi: 1, tocchi: 2, estranei: 0 });
    const testi = p.finto.testi();
    expect(testi).toHaveLength(4);
    expect(testi.every((t) => t.startsWith("🧪 SIMULAZIONE · prova · "))).toBe(true);
    expect(testi[0]).toContain("Prova del canale: il desk riesce a scriverti.");
    expect(p.finto.domande()).toHaveLength(1);
    expect(p.finto.domande()[0]!.reply_markup!.inline_keyboard[0]!.map((t) => t.text)).toEqual(["✅ Procedi", "❌ Lascia stare"]);
    expect(testi[1]).toContain("Il canale funziona");
    expect(testi[1]).toContain("REGOLE.md non è ancora completo (13 cose da sistemare)");
    expect(testi[2]).toContain("Tocco ricevuto: «✅ Procedi». È una prova: non c'era niente da registrare.");
    expect(testi[3]).toContain("Tocco ricevuto: «❌ Lascia stare»");
  });

  test("da un'altra chat: nessuna risposta, nessun comando, e a schermo non compare nessun id", async () => {
    const p = prepara();
    const esito = await gira(p, [
      () => {
        p.finto.scrivi("/stato", ESTRANEO);
        p.finto.scrivi("/stop", ESTRANEO);
        p.finto.tocca("si", undefined, ESTRANEO);
      },
    ]);
    expect(esito).toMatchObject({ consegnato: true, comandi: 0, tocchi: 0, estranei: 3 });
    expect(p.finto.messaggi).toHaveLength(1); // solo l'apertura, mandata a me
    expect(p.finto.messaggi[0]!.chat_id).toBe(CHAT);
    const aSchermo = p.righe.join("\n");
    expect(aSchermo).toContain("Ignorato qualcosa arrivato da un'altra chat");
    expect(aSchermo).not.toContain(ESTRANEO);
    expect(aSchermo).not.toContain(CHAT);
  });

  test("un comando vero scritto durante la prova non viene eseguito, e la risposta lo dice", async () => {
    const p = prepara();
    await gira(p, [
      () => {
        p.finto.scrivi("/stop");
        p.finto.scrivi("come va?");
      },
    ]);
    const testi = p.finto.testi();
    expect(testi[1]).toContain("In prova non eseguo «/stop»: riscrivilo quando il desk vero è acceso.");
    expect(testi[2]).toContain("In prova rispondo solo a /stato e ai due tasti.");
  });

  test("Telegram non risponde: all'inizio la prova lo dice e si ferma, a metà aspetta e riprende", async () => {
    const giu = prepara();
    giu.finto.giu = true;
    expect(await gira(giu, [() => {}])).toMatchObject({ consegnato: false, errore: "Telegram non è raggiungibile", comandi: 0 });

    const p = prepara();
    const esito = await gira(p, [
      () => {
        p.finto.giu = true;
      },
      () => {
        p.finto.giu = false;
        p.finto.scrivi("/stato");
      },
    ]);
    expect(esito).toMatchObject({ consegnato: true, comandi: 1 });
    expect(p.righe.some((r) => r.startsWith("Telegram non risponde"))).toBe(true);
  });

  test("/stato in prova dice cosa manca al desk vero: le regole e la fonte dei prezzi", () => {
    const prima = process.env.DESK_REGOLE;
    const casaPrima = process.env.DESK_HOME;
    try {
      process.env.DESK_HOME = cartellaNuova();
      process.env.DESK_REGOLE = join(import.meta.dir, "fixtures", "REGOLE.vuoto.md");
      expect(statoPreparazione()).toBe("✋ REGOLE.md non è ancora completo (13 cose da sistemare)\n✋ La fonte dei prezzi non è ancora indicata");
      process.env.DESK_REGOLE = join(import.meta.dir, "fixtures", "REGOLE.prova.md");
      expect(statoPreparazione()).toContain("✅ REGOLE.md è pronto (2 titoli, 1 regola)");
    } finally {
      if (prima === undefined) delete process.env.DESK_REGOLE;
      else process.env.DESK_REGOLE = prima;
      if (casaPrima === undefined) delete process.env.DESK_HOME;
      else process.env.DESK_HOME = casaPrima;
    }
  });

  test("la prova non ha modo di toccare il portafoglio: nel suo codice non c'è né il desk né l'esecutore", () => {
    const codice = readFileSync(join(SORGENTI, "prova.ts"), "utf8");
    for (const vietato of ["esecutore", "PortafoglioSimulato", ".registra(", ".prepara(", "desk.ts", "cervello"]) expect(codice).not.toContain(vietato);
  });
});
