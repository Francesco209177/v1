// I 16 test del contratto, numerati come nel contratto. Girano tutti sui gemelli finti: niente rete, niente Claude, niente Telegram.
import { describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { addestra } from "../src/addestramento.ts";
import { Cervello, MotoreFinto } from "../src/cervello.ts";
import { verificaIngresso } from "../src/controllore.ts";
import { OrologioFinto } from "../src/orologio.ts";
import { ricostruisci } from "../src/pagella.ts";
import { ambienteDi, dirEventi, dirPagelle, fileAppunti, fileSimulato } from "../src/percorsi.ts";
import { leggiEventi } from "../src/registro.ts";
import { ErroreRegole, leggiRegole } from "../src/regole.ts";
import { riproduci, type Utente } from "../src/replay.ts";
import type { SegnaleIngresso } from "../src/tecnico.ts";
import { Telegram } from "../src/telegram.ts";
import type { Movimento } from "../src/tipi.ts";
import { prendiLucchetto } from "../src/vivo.ts";
import { alle, type Banco, banco, cartellaNuova, CHAT, CON_GAMMA, ESTRANEO, GIORNO, perdita, procedi, proposta, REGOLE_PROVA, ritocca, salvaGiornata, SORGENTI } from "./aiuti.ts";

const segnale = (b: Banco, titolo: string, ora: string): SegnaleIngresso => ({ titolo, regola: "gradino", minuto: b.ts(ora), prezzo: 102, stop: 100, obiettivo: 106 });
const ultimoRifiuto = (b: Banco) => b.eventi("controllore", "rifiuto").at(-1)?.dati.codice;
const sorgenti = () => readdirSync(SORGENTI).filter((f) => f.endsWith(".ts"));
/** In quali file di src/ compare quel pezzo di codice, una voce per ogni riga che lo contiene. */
const dove = (ago: string) => sorgenti().flatMap((f) => readFileSync(join(SORGENTI, f), "utf8").split("\n").filter((r) => r.includes(ago)).map(() => f));

describe("1. Nessuna registrazione senza un tocco arrivato dopo la preparazione", () => {
  test("la proposta resta ferma finché non tocco «Procedi»", async () => {
    const b = banco();
    await proposta(b);
    const [prep] = await b.preparazioni();
    expect(prep?.titolo).toBe("ALFA");
    expect(b.tg.domande()).toHaveLength(1);

    // I minuti passano, il desk gira, io non tocco niente.
    for (const ora of ["09:42", "09:45", "09:50"]) {
      b.alle(ora);
      await b.giro();
    }
    expect(await b.movimenti()).toHaveLength(0);
    expect(await b.esecutore.posizioni()).toHaveLength(0);

    // Scrivere «procedi» non è toccare il tasto.
    b.tg.scrivi("procedi");
    b.tg.scrivi("sì, compra");
    await b.desk.ricevi();
    expect(await b.movimenti()).toHaveLength(0);

    await procedi(b);
    const movimenti = await b.movimenti();
    expect(movimenti).toHaveLength(1);
    expect(movimenti[0]!.idPreparazione).toBe(prep!.id);
    expect(movimenti[0]!.tocco.ricevutoAlle).toBeGreaterThanOrEqual(prep!.creataAlle);
    expect(await b.esecutore.saldo()).toBe(10000 - 19 * 102);
  });

  test("l'esecutore rifiuta da solo un tocco finto, vecchio o di un'altra proposta", async () => {
    const b = banco();
    await proposta(b);
    const [prep] = await b.preparazioni();
    const adesso = b.orologio.adesso();
    const prove = [
      { idPreparazione: prep!.id, ricevutoAlle: prep!.creataAlle - 1, idAggiornamento: 1 }, // arrivato prima della preparazione
      { idPreparazione: "P-99999", ricevutoAlle: +adesso, idAggiornamento: 1 }, // di un'altra proposta
      null as never, // nessun tocco
    ];
    for (const tocco of prove) expect((await b.esecutore.registra(prep!.id, tocco, adesso)).esito).toBe("senza_tocco");
    expect(await b.movimenti()).toHaveLength(0);
  });

  test("«Lascia stare» non registra, e ripensarci sullo stesso messaggio nemmeno", async () => {
    const b = banco();
    await proposta(b);
    b.tg.tocca("no");
    await b.desk.ricevi();
    await procedi(b);
    expect(await b.movimenti()).toHaveLength(0);
    expect(await b.preparazioni()).toHaveLength(0);
  });

  test("nel codice si registra in un posto solo, e solo con la prova del tocco", () => {
    expect(dove(".registra(")).toEqual(["desk.ts"]);
    expect(dove("movimenti.push(")).toEqual(["esecutore.ts"]);
    const riga = readFileSync(join(SORGENTI, "desk.ts"), "utf8").split("\n").find((r) => r.includes(".registra("))!;
    expect(riga).toContain("toccoDa(a)");
  });
});

describe("2. Tocco arrivato dopo 10 minuti → nessuna registrazione", () => {
  test("dieci minuti e un secondo: troppo tardi", async () => {
    const b = banco();
    await proposta(b); // preparata alle 09:41
    b.orologio.imposta(b.ts("09:51") + 1000);
    await procedi(b);
    expect(await b.movimenti()).toHaveLength(0);
    expect(b.eventi("sistema", "scaduta")).toHaveLength(1);
    expect(b.tg.testi().at(-1)).toContain("scaduta");
    // e non c'è modo di rianimarla
    await procedi(b);
    expect(await b.movimenti()).toHaveLength(0);
  });

  test("se nel frattempo il desk l'ha già fatta scadere, il tocco non la riapre", async () => {
    const b = banco();
    await proposta(b);
    b.alle("09:52");
    await b.giro();
    expect(b.eventi("sistema", "scaduta")).toHaveLength(1);
    await procedi(b);
    expect(await b.movimenti()).toHaveLength(0);
  });

  test("l'esecutore rifiuta da solo un tocco arrivato dopo la scadenza", async () => {
    const b = banco();
    await proposta(b);
    const [prep] = await b.preparazioni();
    const tardi = prep!.scadeAlle + 1;
    const esito = await b.esecutore.registra(prep!.id, { idPreparazione: prep!.id, ricevutoAlle: tardi, idAggiornamento: 1 }, new Date(tardi));
    expect(esito.esito).toBe("scaduta");
    expect(await b.movimenti()).toHaveLength(0);
  });

  test("nove minuti e 59 secondi: ancora in tempo", async () => {
    const b = banco();
    await proposta(b);
    b.orologio.imposta(b.ts("09:51") - 1000);
    await procedi(b);
    expect(await b.movimenti()).toHaveLength(1);
  });
});

describe("3. Stesso segnale due volte, o processo lanciato due volte → una sola operazione", () => {
  test("lo stesso segnale due volte, e poi due tocchi di fila", async () => {
    const b = banco();
    b.alle("09:41");
    await b.giro();
    const s = segnale(b, "ALFA", "09:40");
    await b.desk.giroIngresso(s);
    await b.desk.giroIngresso(s);
    expect(await b.preparazioni()).toHaveLength(1);
    expect(b.tg.domande()).toHaveLength(1);

    b.tg.tocca("si");
    b.tg.tocca("si");
    await b.desk.ricevi();
    expect(await b.movimenti()).toHaveLength(1);
    expect(b.esecutore.tentativi).toBe(1);

    await b.desk.giroIngresso(s);
    expect(await b.movimenti()).toHaveLength(1);
    expect(b.tg.domande()).toHaveLength(1);
  });

  test("due desk sullo stesso portafoglio vedono lo stesso segnale nello stesso istante", async () => {
    const a = banco();
    const c = banco({ gemelloDi: a });
    a.fonte.scrivi("ALFA", a.ts("09:40"), 102);
    a.alle("09:41");
    await Promise.all([a.desk.minuto(), c.desk.minuto()]);
    expect(await a.preparazioni()).toHaveLength(1);
    expect(a.tg.domande()).toHaveLength(1);
    expect([...a.eventi("esecutore", "doppione"), ...c.eventi("esecutore", "doppione")]).toHaveLength(1);

    a.tg.tocca("si");
    await a.desk.ricevi();
    await c.desk.ricevi();
    expect(await a.movimenti()).toHaveLength(1);
    expect(a.esecutore.tentativi + c.esecutore.tentativi).toBe(1);
  });

  test("il secondo desk partito dopo trova la proposta già fatta e non la rifà", async () => {
    const a = banco();
    await proposta(a);
    const c = banco({ gemelloDi: a });
    await c.giro();
    expect(await a.preparazioni()).toHaveLength(1);
    expect(a.tg.domande()).toHaveLength(1);
  });

  test("dal vivo un secondo desk non parte nemmeno", () => {
    const file = join(cartellaNuova(), "desk.lock");
    expect(prendiLucchetto(file)).toBe(true);
    writeFileSync(file, String(process.ppid)); // il lucchetto è di un altro processo, vivo
    expect(prendiLucchetto(file)).toBe(false);
    writeFileSync(file, "99999999"); // di un processo che non esiste più
    expect(prendiLucchetto(file)).toBe(true);
  });
});

describe("4. Processo ucciso tra la registrazione e la risposta → al riavvio rilegge il portafoglio e non rifà", () => {
  const uccidi = (quando: "prima" | "dopo") => {
    const casa = cartellaNuova();
    const figlio = Bun.spawnSync(["bun", "run", join(import.meta.dir, "fixtures", "processo-che-muore.ts"), casa, quando], { stdout: "pipe", stderr: "pipe" });
    expect(figlio.exitCode).toBe(137);
    return casa;
  };
  const riparti = async (casa: string) => {
    const b = banco({ casa });
    b.fonte.scrivi("ALFA", b.ts("09:40"), 102); // i prezzi sono gli stessi di prima
    b.alle("09:42");
    await b.desk.avvia();
    return b;
  };

  test("morto dopo che il portafoglio ha scritto: l'operazione c'è, non si rifà", async () => {
    const casa = uccidi("dopo");
    const stato = JSON.parse(readFileSync(join(casa, "stato.json"), "utf8"));
    expect(Object.values<{ stato: string }>(stato.giri).map((g) => g.stato)).toEqual(["in_registrazione"]);

    const b = await riparti(casa);
    expect(b.eventi("esecutore", "riconciliata")).toHaveLength(1);
    expect(Object.values(b.desk.stato.giri).map((g) => g.stato)).toEqual(["registrata"]);
    expect(b.tg.testi().at(-1)).toContain("Non la rifaccio");

    // Il desk continua a girare e io ritocco pure il vecchio messaggio: resta una sola operazione.
    await b.giro();
    b.alle("09:43");
    await b.giro();
    const [m] = await b.movimenti();
    await b.esecutore.registra(m!.idPreparazione, { idPreparazione: m!.idPreparazione, ricevutoAlle: +b.orologio.adesso(), idAggiornamento: 9 }, b.orologio.adesso());
    expect(await b.movimenti()).toHaveLength(1);
    expect((await b.esecutore.posizioni()).map((p) => p.quantita)).toEqual([19]);
    expect(b.tg.domande()).toHaveLength(0);
  });

  test("morto prima che il portafoglio scrivesse: l'operazione non c'è, e da solo non la registra", async () => {
    const b = await riparti(uccidi("prima"));
    expect(b.eventi("esecutore", "non_registrata")).toHaveLength(1);
    expect(b.esecutore.tentativi).toBe(0);
    await b.giro();
    expect(await b.movimenti()).toHaveLength(0);
    expect(await b.preparazioni()).toHaveLength(0);
    expect(b.tg.testi().at(-1)).toContain("da solo non la registro");
  });
});

describe("5. Esito incerto → nessun secondo tentativo, allarme, titolo bloccato finché non decido io", () => {
  test("il portafoglio non risponde e l'operazione non risulta", async () => {
    const b = banco();
    await proposta(b);
    b.esecutore.guasti.incerto = "non_scritta";
    await procedi(b);
    expect(b.esecutore.tentativi).toBe(1);
    expect(await b.movimenti()).toHaveLength(0);
    expect(b.eventi("sistema", "allarme").map((e) => e.dati.tipo)).toEqual(["esito_incerto"]);
    expect(b.tg.testi().at(-1)).toContain("🚨 Esito incerto");
    expect(Object.keys(b.desk.stato.bloccati)).toEqual(["ALFA"]);

    // Il guasto passa, io ritocco, il prezzo fa un altro gradino: su ALFA non si muove niente.
    b.esecutore.guasti = {};
    await procedi(b);
    b.fonte.scrivi("ALFA", b.ts("09:49"), 103.5);
    b.alle("09:50");
    await b.giro();
    expect(b.esecutore.tentativi).toBe(1);
    expect(await b.movimenti()).toHaveLength(0);
    expect(await b.preparazioni()).toHaveLength(0);
    expect(b.tg.domande()).toHaveLength(1);
    await b.desk.giroIngresso(segnale(b, "ALFA", "09:49"));
    expect(ultimoRifiuto(b)).toBe("bloccato");

    // Decido io: sblocco, e dal gradino dopo il desk torna a proporre.
    b.tg.scrivi("/sblocca ALFA");
    await b.desk.ricevi();
    expect(Object.keys(b.desk.stato.bloccati)).toEqual([]);
    expect(b.tg.testi().at(-1)).toContain("non c'è nessuna posizione");
    await proposta(b, "ALFA", "09:54", 105);
    expect(b.tg.domande()).toHaveLength(2);
  });

  test("la risposta si perde ma l'operazione c'è: si rilegge il portafoglio, senza riprovare", async () => {
    const b = banco();
    await proposta(b);
    b.esecutore.guasti.incerto = "scritta";
    await procedi(b);
    expect(b.esecutore.tentativi).toBe(1);
    expect(await b.movimenti()).toHaveLength(1);
    expect(b.eventi("esecutore", "registrata")).toHaveLength(1);
    expect(b.desk.stato.bloccati).toEqual({});
  });

  test("nemmeno il portafoglio si rilegge: allarme e blocco lo stesso", async () => {
    const b = banco();
    await proposta(b);
    b.esecutore.guasti = { incerto: "non_scritta", letturaRotta: true };
    await procedi(b);
    expect(b.esecutore.tentativi).toBe(1);
    expect(Object.keys(b.desk.stato.bloccati)).toEqual(["ALFA"]);
    expect(b.tg.testi().at(-1)).toContain("non riesco a rileggere il portafoglio");
  });
});

describe("6. Titolo fuori elenco o posizione oltre il limite → rifiutata o ridotta", () => {
  test("un titolo che non è nell'elenco viene rifiutato", async () => {
    const b = banco();
    b.alle("09:41");
    await b.giro();
    await b.desk.giroIngresso(segnale(b, "GAMMA", "09:40"));
    expect(ultimoRifiuto(b)).toBe("elenco");
    expect(b.tg.testi().at(-1)).toContain("⛔ Rifiutata dal controllore");
    expect(await b.preparazioni()).toHaveLength(0);
    expect(b.motore.chiamate).toHaveLength(0); // un segnale fuori dai limiti non arriva nemmeno al gestore
  });

  test("una posizione più grande del peso massimo viene ridotta", async () => {
    const b = banco({ regole: ritocca(REGOLE_PROVA, "- obiettivo: chiusura + 4", "- obiettivo: chiusura + 4\n- importo: 5000") });
    await proposta(b);
    const [prep] = await b.preparazioni();
    expect(prep!.quantita).toBe(19); // 5000 sarebbero 49 pezzi; il 20% di 10000 ne lascia passare 19
    expect(prep!.quantita * prep!.prezzo).toBeLessThanOrEqual(0.2 * 10000);
    expect(b.tg.testi().join("\n")).toContain("ridotta da 49 a 19 pezzi");
  });

  test("se non ci sta nemmeno un pezzo viene rifiutata", async () => {
    const b = banco({ regole: ritocca(REGOLE_PROVA, "- peso massimo posizione: 20%", "- peso massimo posizione: 1%") });
    await proposta(b);
    expect(ultimoRifiuto(b)).toBe("dimensione");
    expect(await b.preparazioni()).toHaveLength(0);
  });

  test("la terza posizione, con un limite di due, viene rifiutata", async () => {
    const b = banco({ regole: CON_GAMMA });
    await proposta(b, "ALFA", "09:41");
    await procedi(b);
    await proposta(b, "BETA", "09:43");
    await procedi(b);
    await proposta(b, "GAMMA", "09:45");
    expect(ultimoRifiuto(b)).toBe("posizioni");
    expect(await b.movimenti()).toHaveLength(2);
    expect(await b.preparazioni()).toHaveLength(0);
  });
});

describe("7. Tetto del giorno raggiunto → nessuna operazione nuova fino a domani", () => {
  test("persi 55.10 con un tetto di 50: oggi basta, domani si riparte", async () => {
    const b = banco({ regole: ritocca(REGOLE_PROVA, "- perdita massima giorno: 150", "- perdita massima giorno: 50") });
    await perdita(b);
    expect((await b.movimenti()).map((m) => m.risultato)).toEqual([null, -55.1]);

    await proposta(b, "BETA", "09:44");
    expect(ultimoRifiuto(b)).toBe("tetto_giorno");
    expect(b.tg.testi().at(-1)).toContain("fino a domani");
    await proposta(b, "BETA", "11:00", 104);
    expect(ultimoRifiuto(b)).toBe("tetto_giorno");
    expect(await b.preparazioni()).toHaveLength(0);
    expect(b.tg.domande()).toHaveLength(2); // solo l'acquisto e la vendita di ALFA

    b.giorno = "2026-03-04";
    await proposta(b, "BETA", "09:41");
    expect((await b.preparazioni()).map((p) => p.titolo)).toEqual(["BETA"]);
  });
});

describe("8. Budget superato da perdite + posizioni aperte + nuova operazione → nessuna preparazione", () => {
  test("55.10 persi + 38 in gioco + 38 nuovi superano 100", async () => {
    const b = banco({ regole: ritocca(CON_GAMMA, "- perdita massima giorno: 150", "- perdita massima giorno: 100") });
    await perdita(b); // perdite: 55.10
    await proposta(b, "BETA", "09:44"); // 55.10 + 38 = 93.10: ci sta
    await procedi(b);
    expect((await b.esecutore.posizioni()).map((p) => p.titolo)).toEqual(["BETA"]);

    await proposta(b, "GAMMA", "09:46"); // 55.10 + 38 + 38 = 131.10: non ci sta
    expect(ultimoRifiuto(b)).toBe("budget_giorno");
    expect(b.tg.testi().at(-1)).toContain("budget del giorno");
    expect(await b.preparazioni()).toHaveLength(0);
    expect(await b.movimenti()).toHaveLength(3);
  });

  test("anche una proposta ancora in attesa del mio tocco conta come già in gioco", async () => {
    const b = banco({ regole: ritocca(CON_GAMMA, "- perdita massima giorno: 150", "- perdita massima giorno: 100") });
    await perdita(b);
    await proposta(b, "BETA", "09:44"); // in attesa, non toccata
    await proposta(b, "GAMMA", "09:46");
    expect(ultimoRifiuto(b)).toBe("budget_giorno");
    expect((await b.preparazioni()).map((p) => p.titolo)).toEqual(["BETA"]);
  });
});

describe("9. Ora di chiusura con posizioni aperte → arrivano le proposte di chiusura", () => {
  test("alle 15:45 una proposta per ogni posizione, e nessun acquisto nuovo", async () => {
    const b = banco();
    await proposta(b, "ALFA", "09:41");
    await procedi(b);
    await proposta(b, "BETA", "09:43");
    await procedi(b);
    const prima = b.tg.domande().length;

    b.alle("15:45");
    await b.giro();
    const chiusure = b.tg.domande().slice(prima);
    expect(chiusure.map((m) => m.text.split("\n")[1])).toEqual(["Vendo 19 ALFA a 102.00?", "Vendo 19 BETA a 102.00?"]);
    expect(chiusure[0]!.text).toContain("ora di chiusura");
    expect(await b.movimenti()).toHaveLength(2); // proposte, non vendite: serve il mio tocco

    for (const m of chiusure) b.tg.tocca("si", m.message_id);
    await b.desk.ricevi();
    expect(await b.esecutore.posizioni()).toHaveLength(0);

    b.fonte.scrivi("ALFA", b.ts("15:46"), 103.5); // un gradino dopo l'ora di chiusura non interessa più
    for (const ora of ["15:46", "15:47", "15:48"]) {
      b.alle(ora);
      await b.giro();
    }
    expect(b.tg.domande()).toHaveLength(prima + 2);
    expect(b.eventi("tecnico", "segnale")).toHaveLength(2);
    expect(b.tg.testi().some((t) => t.includes("📒 Pagella"))).toBe(true);
  });

  test("dopo l'ora di chiusura il controllore rifiuta qualunque ingresso", async () => {
    const b = banco();
    b.alle("15:45");
    await b.giro();
    await b.desk.giroIngresso(segnale(b, "ALFA", "15:44"));
    expect(ultimoRifiuto(b)).toBe("orari");
  });
});

describe("10. Prezzo fermo da 4 minuti → nessun segnale", () => {
  test("l'ultima barra farebbe scattare la regola, ma è vecchia di 4 minuti", async () => {
    const b = banco();
    b.fonte.scrivi("ALFA", b.ts("09:40"), 102);
    b.fonte.fermaDopo("ALFA", b.ts("09:40")); // l'ultimo minuto arrivato finisce alle 09:41
    b.alle("09:45");
    await b.giro();
    expect(b.eventi("tecnico", "segnale")).toHaveLength(0);
    expect(b.eventi("tecnico", "prezzo_fermo").map((e) => e.titolo)).toEqual(["ALFA"]);
    expect(b.tg.testi().at(-1)).toContain("Prezzo fermo su ALFA");
    expect(await b.preparazioni()).toHaveLength(0);

    b.alle("09:46"); // l'allarme non si ripete ogni minuto
    await b.giro();
    expect(b.eventi("sistema", "allarme")).toHaveLength(1);
  });

  test("a 3 minuti esatti il prezzo vale ancora", async () => {
    const b = banco();
    b.fonte.scrivi("ALFA", b.ts("09:40"), 102);
    b.fonte.fermaDopo("ALFA", b.ts("09:40"));
    b.alle("09:44");
    await b.giro();
    expect(b.eventi("tecnico", "segnale")).toHaveLength(1);
  });

  test("con i prezzi fermi non parte nemmeno un'uscita; quando ripartono, sì", async () => {
    const b = banco();
    await proposta(b, "ALFA", "09:41");
    await procedi(b);
    b.fonte.scrivi("ALFA", b.ts("09:42"), 99.5); // sotto lo stop
    b.fonte.fermaDopo("ALFA", b.ts("09:42"));
    b.alle("09:47");
    await b.giro();
    expect(b.eventi("tecnico", "segnale_uscita")).toHaveLength(0);
    expect(b.tg.testi().at(-1)).toContain("niente uscite");

    b.fonte.fermaDopo("ALFA", Infinity);
    b.alle("09:48");
    await b.giro();
    expect(b.eventi("tecnico", "prezzo_ripartito")).toHaveLength(1);
    expect(b.eventi("tecnico", "segnale_uscita")).toHaveLength(1);
  });
});

describe("11. Minuto sospetto → nessun segnale, nessuna uscita", () => {
  test("un minuto lontanissimo dai precedenti non fa scattare la regola", async () => {
    const b = banco();
    b.fonte.scrivi("ALFA", b.ts("09:40"), 110);
    b.fonte.scrivi("ALFA", b.ts("09:41"), 100);
    b.alle("09:41");
    await b.giro();
    expect(b.eventi("tecnico", "minuto_sospetto").map((e) => e.titolo)).toEqual(["ALFA"]);
    b.alle("09:42");
    await b.giro();
    expect(b.eventi("tecnico", "segnale")).toHaveLength(0);
    expect(await b.preparazioni()).toHaveLength(0);
  });

  test("un minuto lontanissimo sotto lo stop non fa partire l'uscita; un calo credibile sì", async () => {
    const b = banco();
    await proposta(b, "ALFA", "09:41");
    await procedi(b);
    b.fonte.scrivi("ALFA", b.ts("09:42"), 90); // molto sotto lo stop a 100, ma non credibile
    b.fonte.scrivi("ALFA", b.ts("09:43"), 102);
    b.alle("09:43");
    await b.giro();
    b.alle("09:44");
    await b.giro();
    expect(b.eventi("tecnico", "minuto_sospetto")).toHaveLength(1);
    expect(b.eventi("tecnico", "segnale_uscita")).toHaveLength(0);
    expect(b.tg.domande()).toHaveLength(1);

    b.fonte.scrivi("ALFA", b.ts("09:44"), 99.5);
    b.alle("09:45");
    await b.giro();
    expect(b.eventi("tecnico", "segnale_uscita").map((e) => e.dati.motivo)).toEqual(["stop"]);
    expect(b.tg.domande()).toHaveLength(2);
  });
});

describe("12. /stop → nessuna operazione nuova, proposte di chiusura", () => {
  test("ferma gli acquisti, annulla quelli in attesa e propone di chiudere", async () => {
    const b = banco();
    await proposta(b, "ALFA", "09:41");
    await procedi(b);
    await proposta(b, "BETA", "09:43"); // resta in attesa
    const domandaBeta = b.tg.domande().at(-1)!;

    b.alle("09:44");
    b.tg.scrivi("/stop");
    await b.desk.ricevi();
    expect(b.desk.stato.fermo).toBe(true);
    expect((await b.preparazioni()).map((p) => `${p.lato} ${p.titolo}`)).toEqual(["vendi ALFA"]);
    const chiusura = b.tg.domande().at(-1)!;
    expect(chiusura.text).toContain("Vendo 19 ALFA a 102.00?");
    expect(chiusura.text).toContain("/stop");

    // Il «Procedi» sul vecchio acquisto di BETA non vale più.
    b.tg.tocca("si", domandaBeta.message_id);
    await b.desk.ricevi();
    expect((await b.movimenti()).map((m) => `${m.lato} ${m.titolo}`)).toEqual(["compra ALFA"]);

    b.tg.tocca("si", chiusura.message_id);
    await b.desk.ricevi();
    expect(await b.esecutore.posizioni()).toHaveLength(0);

    // Un gradino nuovo mentre /stop è attivo: nessun segnale, e il controllore direbbe comunque di no.
    const domande = b.tg.domande().length;
    b.fonte.scrivi("BETA", b.ts("09:49"), 103.5);
    b.alle("09:50");
    await b.giro();
    expect(b.tg.domande()).toHaveLength(domande);
    await b.desk.giroIngresso(segnale(b, "BETA", "09:49"));
    expect(ultimoRifiuto(b)).toBe("stop");
    expect(await b.preparazioni()).toHaveLength(0);

    // /riprendi: dal gradino dopo si torna a proporre.
    b.tg.scrivi("/riprendi");
    await b.desk.ricevi();
    await proposta(b, "BETA", "09:53", 105);
    expect((await b.preparazioni()).map((p) => `${p.lato} ${p.titolo}`)).toEqual(["compra BETA"]);
  });

  test("se la chiusura la lascio stare, lo stop della posizione resta sorvegliato", async () => {
    const b = banco();
    await proposta(b, "ALFA", "09:41");
    await procedi(b);
    b.alle("09:44");
    b.tg.scrivi("/stop");
    await b.desk.ricevi();
    b.tg.tocca("no");
    await b.desk.ricevi();
    b.alle("09:45");
    await b.giro();
    expect(b.tg.domande()).toHaveLength(2); // non me lo richiede ogni minuto

    b.fonte.scrivi("ALFA", b.ts("09:45"), 99.5);
    b.alle("09:46");
    await b.giro();
    expect(b.eventi("tecnico", "segnale_uscita").map((e) => e.dati.motivo)).toEqual(["stop"]);
  });
});

describe("13. Il replay di una giornata arriva in fondo e il registro basta a ricostruirla", () => {
  const copione = {
    ALFA: { "09:40": 102, "10:00": 104, "10:10": 106 }, // entra a 102, obiettivo a 106
    BETA: { "11:00": 102, "11:30": 99.5, "14:00": 101.6 }, // entra a 102, stop; rientra a 101.60 e resta fino alla chiusura
  };
  const prepara = () => {
    const casa = cartellaNuova();
    const cartellaBarre = join(casa, "barre");
    salvaGiornata(cartellaBarre, GIORNO, copione);
    return { casa, cartellaBarre, regole: leggiRegole(REGOLE_PROVA), ambiente: ambienteDi("replay", "", casa) };
  };

  test("la giornata arriva alla pagella, e i conti tornano", async () => {
    const { casa, cartellaBarre, regole, ambiente } = prepara();
    const esito = await riproduci({ giorno: GIORNO, regole, cartellaBarre, ambiente });
    expect(esito.pagella).toMatchObject({ segnali: 3, proposte: 6, approvate: 6, acquisti: 3, vendite: 3, risultato: 28.5, saldo: 10028.5, aperte: [] });
    expect(esito.saldo).toBe(10028.5);

    const eventi = leggiEventi(dirEventi(ambiente), GIORNO);
    expect(eventi.filter((e) => e.ruolo === "sistema" && e.tipo === "pagella")).toHaveLength(1);
    expect(eventi.at(-1)!.testo).toContain("📒 Pagella"); // l'ultima cosa della giornata è la pagella mandata su Telegram
    expect(existsSync(join(dirPagelle(ambiente), `${GIORNO}.md`))).toBe(true);
    // Ogni messaggio dice che è una simulazione.
    const messaggi = eventi.filter((e) => e.tipo === "messaggio");
    expect(messaggi.length).toBeGreaterThan(12);
    expect(messaggi.every((e) => e.testo.includes("SIMULAZIONE"))).toBe(true);
    // Il replay non tocca i file del vivo.
    expect(existsSync(fileSimulato(ambienteDi("vivo", "", casa)))).toBe(false);
  });

  test("dal solo registro si rifanno saldo, posizioni e movimenti, anche con una posizione rimasta aperta", async () => {
    const { cartellaBarre, regole, ambiente } = prepara();
    const nonChiudo: Utente = (domanda) => (domanda.includes("ora di chiusura") ? { scelta: "niente", dopoSec: 0 } : { scelta: "si", dopoSec: 20 });
    const esito = await riproduci({ giorno: GIORNO, regole, cartellaBarre, ambiente, utente: nonChiudo });
    expect(esito.aperte).toEqual(["BETA"]);

    const eventi = leggiEventi(dirEventi(ambiente), GIORNO);
    const portafoglio = JSON.parse(readFileSync(fileSimulato(ambiente), "utf8"));
    const rifatto = ricostruisci(eventi)!;
    expect(rifatto.saldo).toBe(portafoglio.saldo);
    expect(rifatto.posizioni).toEqual(Object.values(portafoglio.posizioni));
    const registrati = eventi.filter((e) => e.ruolo === "esecutore" && e.tipo === "registrata").map((e) => e.dati.movimento as Movimento);
    expect(registrati).toEqual(portafoglio.movimenti);
    expect(esito.pagella).toMatchObject({ acquisti: 3, vendite: 2, aperte: ["BETA"], saldo: portafoglio.saldo });
    // Ogni registrazione ha, prima di sé nel registro, il segnale, la preparazione e il mio tocco.
    for (const m of registrati) {
      const fino = eventi.findIndex((e) => e.tipo === "registrata" && (e.dati.movimento as Movimento).idOperazione === m.idOperazione);
      const prima = eventi.slice(0, fino);
      expect(prima.some((e) => e.tipo === "preparata" && e.dati.idGiro === m.idOperazione)).toBe(true);
      expect(prima.some((e) => e.ruolo === "io" && e.tipo === "tocco" && e.dati.idPreparazione === m.idPreparazione && e.dati.scelta === "si")).toBe(true);
    }
  });

  test("se mancano le barre di un titolo il replay non parte", async () => {
    const { casa, regole, ambiente } = prepara();
    const soloAlfa = join(casa, "barre-a-meta");
    salvaGiornata(soloAlfa, GIORNO, { ALFA: copione.ALFA });
    expect(riproduci({ giorno: GIORNO, regole, cartellaBarre: soloAlfa, ambiente })).rejects.toThrow("Mancano le barre");
  });
});

describe("14. L'addestramento arriva in fondo, registra solo nel simulato, scrive pagelle e appunti", () => {
  test("due giornate, col gestore e con le regole da sole", async () => {
    const casa = cartellaNuova();
    const cartellaBarre = join(casa, "barre");
    const giorni = ["2026-03-02", "2026-03-03"];
    for (const g of giorni) salvaGiornata(cartellaBarre, g, { ALFA: { "09:40": 102, "10:00": 104, "10:10": 106 }, BETA: { "11:00": 102 } });

    const motore = new MotoreFinto();
    motore.gestore = (richiesta) =>
      richiesta.includes('"titolo": "BETA"')
        ? { decisione: "scarta", perche: "Su BETA il gradino arriva senza volumi.", fiducia: "bassa" }
        : { decisione: "proponi", perche: "Il segnale rispetta la regola.", fiducia: "media" };
    motore.diario = () => ({
      appunti: [
        ...Array.from({ length: 12 }, (_, n) => ({ giornata: giorni[n % 2], titolo: n % 3 ? "ALFA" : "BETA", testo: `Appunto numero ${n + 1}.` })),
        { giornata: "2020-01-01", titolo: "ALFA", testo: "Una giornata che non c'è stata." },
        { giornata: giorni[0], titolo: "ZETA", testo: "Un titolo che non è nell'elenco." },
      ],
    });

    const esito = await addestra({ regole: leggiRegole(REGOLE_PROVA), cartellaBarre, casa, cervello: new Cervello(motore.motore) });
    expect(esito.giornate.map((g) => g.giorno)).toEqual(giorni);
    expect(esito.erroreAppunti).toBeNull();
    // Il gestore ha scartato BETA; le regole da sole no.
    expect(esito.giornate.map((g) => g.conGestore.acquisti)).toEqual([1, 1]);
    expect(esito.giornate.map((g) => g.regoleDaSole.acquisti)).toEqual([2, 2]);
    expect(esito.giornate[0]!.pareri.map((p) => `${p.titolo} ${p.decisione}`)).toEqual(["ALFA proponi", "BETA scarta"]);

    // Pagelle di ogni giornata, per tutti e due i binari.
    for (const binario of ["gestore", "regole-da-sole"]) {
      const ambiente = ambienteDi("addestramento", binario, casa);
      for (const g of giorni) expect(readFileSync(join(dirPagelle(ambiente), `${g}.md`), "utf8")).toContain(`Pagella del ${g}`);
    }
    // Appunti: al massimo dieci, ognuno con la giornata e il titolo da cui nasce.
    const righe = readFileSync(fileAppunti(ambienteDi("vivo", "", casa)), "utf8").split("\n").filter((r) => r.startsWith("- "));
    expect(righe).toHaveLength(10);
    for (const r of righe) expect(r).toMatch(/^- 2026-03-0[23] · (ALFA|BETA): /);

    // Registra solo nei portafogli simulati dell'addestramento: quello del vivo non esiste nemmeno.
    const delGestore = JSON.parse(readFileSync(fileSimulato(ambienteDi("addestramento", "gestore", casa)), "utf8"));
    expect(delGestore.movimenti).toHaveLength(4);
    for (const f of ["simulato.json", "stato.json", "eventi"]) expect(existsSync(join(casa, f))).toBe(false);
    // L'analista resta spento; il gestore è stato interpellato su ogni segnale.
    expect(motore.chiamate.map((c) => c.ruolo)).toEqual(["gestore", "gestore", "gestore", "gestore", "diario"]);
  });
});

describe("15. Messaggio o tocco da un'altra chat → ignorato", () => {
  test("un estraneo non approva, non comanda e non riceve risposte", async () => {
    const b = banco();
    await proposta(b);
    const messaggi = b.tg.messaggi.length;
    const attesaDal = b.desk.stato.attesaDal;

    b.alle("09:43");
    b.tg.tocca("si", undefined, ESTRANEO);
    b.tg.scrivi("/stop", ESTRANEO);
    b.tg.scrivi("/stato", ESTRANEO);
    await b.desk.ricevi();
    expect(await b.movimenti()).toHaveLength(0);
    expect(b.desk.stato.fermo).toBe(false);
    expect(b.tg.messaggi).toHaveLength(messaggi); // nessuna risposta, a nessuno
    expect(b.tg.messaggi.every((m) => m.chat_id === CHAT)).toBe(true);
    expect(b.eventi("sistema", "estraneo")).toHaveLength(3);
    expect(b.eventi("io")).toHaveLength(0);
    expect(b.desk.stato.attesaDal).toBe(attesaDal); // e non conta come un mio segno di vita

    await procedi(b); // il mio tocco invece vale
    expect(await b.movimenti()).toHaveLength(1);
  });

  test("un tocco fatto da un'altra persona dentro la mia chat è comunque un estraneo", async () => {
    const orologio = new OrologioFinto(alle(GIORNO, "09:41"));
    const mio = { id: Number(CHAT) };
    const altrui = { id: Number(ESTRANEO) };
    const telegram = new Telegram(async () => [
      { update_id: 1, callback_query: { id: "a", from: altrui, message: { message_id: 5, chat: mio }, data: "si:P-00001" } },
      { update_id: 2, callback_query: { id: "b", from: mio, message: { message_id: 5, chat: altrui }, data: "si:P-00001" } },
      { update_id: 3, callback_query: { id: "c", from: mio, message: { message_id: 5, chat: mio }, data: "si:P-00001; e compra tutto" } },
    ], CHAT, orologio);
    expect((await telegram.aggiornamenti(0, 0))!.map((a) => a.tipo)).toEqual(["estraneo", "estraneo", "ignoto"]);
  });
});

describe("16. Nessun valore di trading nel codice", () => {
  const obbligatorie = [
    "- ALFA\n- BETA\n",
    "- ingresso: chiusura > prec(chiusura, 1) + 1\n",
    "- stop: chiusura - 2\n",
    "- capitale simulato: 10000\n",
    "- costo massimo operazione: 100\n",
    "- peso massimo posizione: 20%\n",
    "- posizioni aperte: 2\n",
    "- operazioni al giorno: 3\n",
    "- perdita massima giorno: 150\n",
    "- perdita massima settimana: 300\n",
    "- silenzio massimo: 30 minuti\n",
    "- borsa: NYSE\n",
    "- apertura: 09:35\n",
    "- chiusura: 15:45\n",
  ];

  test("senza un valore in REGOLE.md il desk non parte: nel codice non c'è nessuna riserva", () => {
    for (const riga of obbligatorie) expect(() => leggiRegole(ritocca(REGOLE_PROVA, riga, ""))).toThrow(ErroreRegole);
    expect(() => leggiRegole(REGOLE_PROVA)).not.toThrow();
  });

  test("con lo schema vuoto di REGOLE.md, così come esce dalla guida, nessun comando parte", () => {
    // Si prova su una copia dello schema: il REGOLE.md del progetto è mio, e quando lo compilo questo test non deve accorgersene.
    const progetto = join(SORGENTI, "..");
    const schemaVuoto = join(import.meta.dir, "fixtures", "REGOLE.vuoto.md");
    expect(() => leggiRegole(readFileSync(schemaVuoto, "utf8"))).toThrow(ErroreRegole);
    const ambiente: Record<string, string | undefined> = { ...process.env, DESK_HOME: cartellaNuova(), DESK_REGOLE: schemaVuoto };
    for (const comando of [["src/replay.ts", "--giorno", GIORNO], ["src/addestramento.ts", "--finto"], ["src/vivo.ts"]]) {
      const figlio = Bun.spawnSync(["bun", "run", ...comando], { cwd: progetto, env: ambiente, stdout: "pipe", stderr: "pipe" });
      expect(figlio.exitCode).toBe(1);
      expect(figlio.stderr.toString()).toContain("REGOLE.md non si può usare così");
    }
  });

  test("cambiando REGOLE.md cambia il comportamento, senza toccare il codice", async () => {
    const pezzi = async (regole: string) => {
      const b = banco({ regole });
      await proposta(b);
      return (await b.preparazioni()).map((p) => p.quantita);
    };
    expect(await pezzi(REGOLE_PROVA)).toEqual([19]);
    expect(await pezzi(ritocca(REGOLE_PROVA, "- costo massimo operazione: 100", "- costo massimo operazione: 10"))).toEqual([5]);
    expect(await pezzi(ritocca(REGOLE_PROVA, "- peso massimo posizione: 20%", "- peso massimo posizione: 5%"))).toEqual([4]);
    expect(await pezzi(ritocca(REGOLE_PROVA, "- stop: chiusura - 2", "- stop: chiusura - 10"))).toEqual([10]);
    expect(await pezzi(ritocca(REGOLE_PROVA, "prec(chiusura, 1) + 1", "prec(chiusura, 1) + 3"))).toEqual([]);
    expect(await pezzi(ritocca(REGOLE_PROVA, "- apertura: 09:35", "- apertura: 10:00"))).toEqual([]);
    expect(await pezzi(ritocca(REGOLE_PROVA, "- ALFA\n", ""))).toEqual([]);
  });

  test("gli stessi prezzi con limiti diversi danno verdetti diversi", () => {
    const quadro = (testo: string) => {
      const regole = leggiRegole(testo);
      return { regole, adesso: new Date(alle(GIORNO, "10:00")), saldo: regole.limiti.capitale, posizioni: [], movimenti: [], preparazioni: [], prezzi: {}, fermo: false, inPausa: false, bloccati: [] };
    };
    const richiesta = { titolo: "ALFA", prezzo: 50, stop: 49, importo: null };
    expect(verificaIngresso(richiesta, quadro(REGOLE_PROVA))).toMatchObject({ ok: true, quantita: 40 });
    expect(verificaIngresso(richiesta, quadro(ritocca(REGOLE_PROVA, "- capitale simulato: 10000", "- capitale simulato: 1000")))).toMatchObject({ ok: true, quantita: 4 });
    expect(verificaIngresso(richiesta, quadro(ritocca(REGOLE_PROVA, "- perdita massima giorno: 150", "- perdita massima giorno: 1%")))).toMatchObject({ ok: true, quantita: 40 });
    expect(verificaIngresso(richiesta, quadro(ritocca(REGOLE_PROVA, "- perdita massima giorno: 150", "- perdita massima giorno: 30")))).toMatchObject({ ok: false, codice: "budget_giorno" });
  });

  test("nel codice non compare nessun titolo", () => {
    for (const f of sorgenti()) expect(readFileSync(join(SORGENTI, f), "utf8")).not.toMatch(/\b(ALFA|BETA|GAMMA)\b/);
  });
});
