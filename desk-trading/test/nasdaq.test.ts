// Il desk del Nasdaq: file e bot suoi, il calendario americano, i prezzi americani di EODHD (seduta regolare soltanto).
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { borsaChiusa, FUSO_BORSA } from "../src/calendario.ts";
import { FonteEodhd } from "../src/eodhd.ts";
import { chiaveDelDeskDiSempre, controllaFonte, indicaFonte, raccontaControllo, senzaFonte } from "../src/fonte.ts";
import { ambienteNasdaq, COMANDI_NASDAQ, usoNasdaq } from "../src/nasdaq.ts";
import { istante, minutiDi } from "../src/orologio.ts";
import { comandiDelDesk, fileSegreti } from "../src/percorsi.ts";
import { leggiRegole } from "../src/regole.ts";
import { salvaChiaveFonte } from "../src/segreti.ts";
import { cartellaNuova, SORGENTI } from "./aiuti.ts";

const NY = "America/New_York";
const CHIAVE = "CHIAVE-SEGRETISSIMA-123";
const quando = (giorno: string, ora: string): number => +istante(giorno, minutiDi(ora)!, NY);

const REGOLE_NASDAQ = leggiRegole(`
## Titoli
- AAPL.US (Apple)
- MSFT.US (Microsoft)

## Regole d'ingresso e d'uscita
### piu-15-su-ieri
- ingresso: incrocia_sopra(chiusura, chiusura_ieri * 1.015)
- stop: chiusura * 0.97
- obiettivo: chiusura * 1.005

## Limiti
- capitale simulato: 3000
- costo massimo operazione: 15
- peso massimo posizione: 500
- posizioni aperte: 3
- operazioni al giorno: 100
- perdita massima giorno: 50%
- perdita massima settimana: 50%
- silenzio massimo: 15 minuti

## Orari
- borsa: NASDAQ
- note del mattino: 09:00
- apertura: 09:30
- chiusura: 15:45
`);

describe("Nasdaq: file e bot suoi, separati da quelli del desk di sempre", () => {
  test("regole, segreti, dati e portafoglio stanno in posti diversi: dollari ed euro non si mescolano", () => {
    expect(ambienteNasdaq({}, "/home/io", "/home/io/desk")).toEqual({
      DESK_NOME: "nasdaq",
      DESK_HOME: "/home/io/.desk-trading-nasdaq",
      DESK_REGOLE: "/home/io/desk/REGOLE.nasdaq.md",
      DESK_DATI: "/home/io/desk/dati/barre-nasdaq",
    });
    // Il token del bot sta nella cartella del desk: un'altra cartella, quindi un altro bot.
    expect(fileSegreti("/home/io/.desk-trading-nasdaq")).toBe("/home/io/.desk-trading-nasdaq/secrets.json");
  });

  test("un posto già indicato a mano non viene scavalcato", () => {
    expect(ambienteNasdaq({ DESK_HOME: "/altrove" }, "/home/io", "/home/io/desk").DESK_HOME).toBe("/altrove");
  });

  test("ogni comando porta a un file che esiste, e ci sono quelli per il bot e per la prova automatica", () => {
    for (const [file] of Object.values(COMANDI_NASDAQ)) expect(existsSync(join(SORGENTI, file!))).toBe(true);
    expect(COMANDI_NASDAQ.token).toEqual(["segreti.ts", "token"]);
    expect(COMANDI_NASDAQ.chat).toEqual(["segreti.ts", "chat"]);
    expect(Object.keys(COMANDI_NASDAQ)).toEqual(expect.arrayContaining(["regole", "fonte", "scarica", "automatico", "prova", "sera"]));
    expect(Object.keys(COMANDI_NASDAQ)).not.toContain("accendi");
    expect(usoNasdaq()).toContain("vale solo per il desk di sempre");
  });

  test("il comando «bun run nasdaq» c'è, e regole e barre del Nasdaq restano fuori da git", () => {
    const progetto = join(SORGENTI, "..");
    expect(JSON.parse(readFileSync(join(progetto, "package.json"), "utf8")).scripts.nasdaq).toBe("bun run src/nasdaq.ts");
    const ignorati = readFileSync(join(progetto, ".gitignore"), "utf8").split("\n");
    expect(ignorati).toContain("REGOLE.nasdaq.md");
    expect(ignorati).toContain("dati/barre-nasdaq/");
  });

  test("i comandi suggeriti prendono il nome del desk, così chi li copia non lavora sul desk di sempre", () => {
    expect(comandiDelDesk("Per ripartire: «bun run automatico» nel terminale.", "nasdaq")).toBe("Per ripartire: «bun run nasdaq automatico» nel terminale.");
    expect(comandiDelDesk("Lancia «bun run src/segreti.ts chat» e poi «bun run prova».", "nasdaq")).toBe("Lancia «bun run nasdaq chat» e poi «bun run nasdaq prova».");
    expect(comandiDelDesk("bun run fonte eodhd --ho-letto", "nasdaq")).toBe("bun run nasdaq fonte eodhd --ho-letto");
    expect(comandiDelDesk("i titoli di REGOLE.md", "nasdaq")).toBe("i titoli di REGOLE.nasdaq.md");
    // Già a posto: non si raddoppia.
    expect(comandiDelDesk("Uso: bun run nasdaq <comando> su REGOLE.nasdaq.md", "nasdaq")).toBe("Uso: bun run nasdaq <comando> su REGOLE.nasdaq.md");
    // Sul desk di sempre non cambia niente.
    expect(comandiDelDesk("«bun run automatico» e REGOLE.md", undefined)).toBe("«bun run automatico» e REGOLE.md");
    expect(comandiDelDesk("«bun run automatico»", "")).toBe("«bun run automatico»");
  });
});

describe("Nasdaq: il calendario e gli orari sono quelli di New York", () => {
  test("stesso fuso e stesse feste del NYSE", () => {
    expect(FUSO_BORSA.NASDAQ).toBe(NY);
    expect(REGOLE_NASDAQ.orari.borsa).toBe("NASDAQ");
    expect(REGOLE_NASDAQ.orari.fuso).toBe(NY);
    expect(REGOLE_NASDAQ.orari.apertura).toBe(9 * 60 + 30);
    for (const giorno of ["2026-11-26", "2026-11-27", "2026-12-24", "2026-12-25", "2027-01-01", "2027-01-18", "2026-12-07", "2026-12-08"]) {
      expect(borsaChiusa(giorno, "NASDAQ")).toBe(borsaChiusa(giorno, "NYSE"));
    }
    expect(borsaChiusa("2026-11-26", "NASDAQ")).toBe("Thanksgiving");
    // L'8 dicembre in Italia è festa, a New York no.
    expect(borsaChiusa("2026-12-08", "NASDAQ")).toBeNull();
  });

  test("tra le fonti che il desk sa leggere ce n'è una che dà il Nasdaq in tempo reale: dal vivo può partire", () => {
    expect(senzaFonte("NASDAQ")).toBeNull();
  });
});

describe("Nasdaq: i prezzi americani di EODHD", () => {
  const riga = (giorno: string, ora: string) => ({ s: "AAPL", i: "1m", t: quando(giorno, ora), o: 345, h: 345, l: 345, c: 345, v: 10 });

  test("lo storico si aspetta più a lungo dei prezzi dal vivo: cento giorni di minuti pesano", async () => {
    const tempi: (number | undefined)[] = [];
    const fonte = new FonteEodhd(CHIAVE, async (_indirizzo, tempoMs) => {
      tempi.push(tempoMs);
      return { stato: 200, corpo: "[]" };
    });
    await fonte.barre("AAPL.US", new Date());
    await fonte.storico("AAPL.US", new Date(0), new Date(86_400_000));
    expect(tempi[0]).toBe(20_000);
    expect(tempi[1]).toBeGreaterThanOrEqual(120_000);
  });

  test("centoventi giorni di storico si chiedono in due volte, e resta solo la seduta regolare", async () => {
    const chiesti: string[] = [];
    const fonte = new FonteEodhd(CHIAVE, async (indirizzo) => {
      chiesti.push(indirizzo);
      const righe = ["04:00", "09:30", "15:59", "16:00", "19:59"].map((ora) => ({ timestamp: quando("2026-12-03", ora) / 1000, open: 345, high: 346, low: 344, close: 345.5, volume: 10 }));
      return { stato: 200, corpo: chiesti.length === 1 ? JSON.stringify(righe) : "[]" };
    });
    const a = quando("2026-12-06", "12:00");
    const barre = await fonte.storico("AAPL.US", new Date(a - 120 * 86_400_000), new Date(a));
    expect(chiesti).toHaveLength(2);
    expect(barre.map((b) => b.t)).toEqual([quando("2026-12-03", "09:30"), quando("2026-12-03", "15:59")]);
  });

  test("a borsa chiusa la fonte dà i minuti del dopo chiusura: il controllo dice che il titolo risponde, non che la sigla è sbagliata", async () => {
    const adesso = new Date(quando("2026-12-06", "15:00")); // domenica
    const fonte = new FonteEodhd(CHIAVE, async (indirizzo) => ({
      stato: 200,
      // Apple risponde coi minuti di venerdì sera; la seconda sigla la fonte non la conosce.
      corpo: indirizzo.includes("symbol=AAPL&") ? JSON.stringify(["19:57", "19:58", "19:59"].map((ora) => riga("2026-12-04", ora))) : "[]",
    }));
    expect(await fonte.barre("AAPL.US", adesso)).toEqual([]);
    expect(fonte.fuoriSeduta("AAPL.US")).toBe(quando("2026-12-04", "19:59"));
    expect(fonte.fuoriSeduta("MSFT.US")).toBeNull();

    const esiti = await controllaFonte(fonte, ["AAPL.US", "MSFT.US"], adesso);
    expect(esiti.map((e) => e.stato)).toEqual(["fuori", "vuoto"]);
    const righe = raccontaControllo(esiti, REGOLE_NASDAQ, adesso);
    expect(righe[0]).toContain("AAPL.US: risponde, ultimo prezzo delle 20:00 del 2026-12-04");
    expect(righe[0]).toContain("fuori seduta");
    expect(righe[1]).toContain("✋ MSFT.US: la fonte non ha dato nessun prezzo");
    expect(righe.join("\n")).toContain("La fonte risponde.");
  });

  test("appena tornano i minuti di seduta, il «fuori seduta» non vale più", async () => {
    let corpo = JSON.stringify([riga("2026-12-07", "08:00")]);
    const fonte = new FonteEodhd(CHIAVE, async () => ({ stato: 200, corpo }));
    await fonte.barre("AAPL.US", new Date());
    expect(fonte.fuoriSeduta("AAPL.US")).not.toBeNull();
    corpo = JSON.stringify([riga("2026-12-07", "08:00"), riga("2026-12-07", "09:30")]);
    expect(await fonte.barre("AAPL.US", new Date())).toHaveLength(1);
    expect(fonte.fuoriSeduta("AAPL.US")).toBeNull();
  });

  test("il controllo chiede tanti titoli pochi alla volta, e li racconta nell'ordine di REGOLE.md", async () => {
    let aperte = 0;
    let insieme = 0;
    const titoli = Array.from({ length: 20 }, (_, i) => `T${i}.US`);
    const fonte = {
      nome: "finta",
      barre: async () => {
        insieme = Math.max(insieme, ++aperte);
        await Promise.resolve();
        aperte--;
        return [];
      },
    };
    const esiti = await controllaFonte(fonte, titoli, new Date());
    expect(esiti.map((e) => e.titolo)).toEqual(titoli);
    expect(insieme).toBeGreaterThan(1);
    expect(insieme).toBeLessThanOrEqual(8);
  });
});

describe("Nasdaq: la chiave della fonte è la stessa del desk di sempre", () => {
  test("se il desk di sempre usa già quella fonte, la chiave si prende da lì senza richiederla", () => {
    const [diSempre, nasdaq] = [cartellaNuova(), cartellaNuova()];
    indicaFonte("eodhd", diSempre);
    salvaChiaveFonte(CHIAVE, fileSegreti(diSempre));
    expect(chiaveDelDeskDiSempre("eodhd", nasdaq, diSempre)).toBe(CHIAVE);
  });

  test("niente chiave se questo è il desk di sempre, se lì la fonte non è indicata o se la chiave manca", () => {
    const [diSempre, nasdaq] = [cartellaNuova(), cartellaNuova()];
    expect(chiaveDelDeskDiSempre("eodhd", nasdaq, diSempre)).toBe("");
    indicaFonte("eodhd", diSempre);
    expect(chiaveDelDeskDiSempre("eodhd", nasdaq, diSempre)).toBe("");
    salvaChiaveFonte(CHIAVE, fileSegreti(diSempre));
    expect(chiaveDelDeskDiSempre("eodhd", diSempre, diSempre)).toBe("");
    expect(chiaveDelDeskDiSempre("un-altra-fonte", nasdaq, diSempre)).toBe("");
  });
});
