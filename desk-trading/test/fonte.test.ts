// La fonte dei prezzi dal vivo: chi la indica, come si leggono le sue risposte, e cosa fa il desk quando la storia non è intera.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FonteEodhd, leggiStoriche, leggiVive } from "../src/eodhd.ts";
import { controllaFonte, type DoveViva, fileFonte, fonteDalVivo, fonteIndicata, FonteViva, indicaFonte, raccontaControllo, recuperaStoria, sedutaPrima } from "../src/fonte.ts";
import { giornoLocale, istante, minutiDi } from "../src/orologio.ts";
import { ErroreFonte, type FonteConStorico, type FontePrezzi, FonteSalvata, salvaBarre } from "../src/prezzi.ts";
import { leggiRegole } from "../src/regole.ts";
import { scarica } from "../src/scarica.ts";
import { leggiChiaveFonte, leggiSegreti, salvaChiaveFonte, salvaToken } from "../src/segreti.ts";
import { esamina } from "../src/tecnico.ts";
import type { Barra } from "../src/tipi.ts";
import { banco, cartellaNuova, procedi, proposta } from "./aiuti.ts";

const MINUTO = 60_000;
const ROMA = "Europe/Rome";
const CHIAVE = "CHIAVE-SEGRETISSIMA-123";
/** Un mercoledì, un giovedì, un venerdì e il lunedì dopo: tutte giornate di borsa a Milano. */
const [MER, GIO, VEN, LUN] = ["2026-11-11", "2026-11-12", "2026-11-13", "2026-11-16"];

const quando = (giorno: string, ora: string): number => +istante(giorno, minutiDi(ora)!, ROMA);
/** Una barra al minuto tra due ore, a prezzo fisso. */
function minuti(giorno: string, da: string, a: string, prezzo: number): Barra[] {
  const barre: Barra[] = [];
  for (let t = quando(giorno, da); t < quando(giorno, a); t += MINUTO) barre.push({ t, o: prezzo, h: prezzo, l: prezzo, c: prezzo, v: 100 });
  return barre;
}

const REGOLE_MILANO = leggiRegole(`
## Titoli
- ENI.MI
- ENEL.MI

## Regole d'ingresso e d'uscita
### piu-1-su-ieri
- ingresso: incrocia_sopra(chiusura, chiusura_ieri * 1.01)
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
- borsa: MILANO
- apertura: 09:00
- chiusura: 17:15
`);

/** Una fonte dal vivo finta: dà solo le ultime due ore di quello che le è stato scritto, come quella vera. */
class UltimeDueOre implements FonteConStorico {
  nome = "finta";
  giorniDiStorico = 30;
  tutte: Barra[] = [];
  chiesto: { titolo: string; da: Date; a: Date }[] = [];
  async barre(_titolo: string, adesso: Date): Promise<Barra[]> {
    return this.tutte.filter((b) => b.t + MINUTO <= +adesso).slice(-120);
  }
  async storico(titolo: string, da: Date, a: Date): Promise<Barra[]> {
    this.chiesto.push({ titolo, da, a });
    return this.tutte.filter((b) => b.t >= +da && b.t < +a);
  }
}

function dove(): DoveViva {
  const casa = cartellaNuova();
  return { cartella: join(casa, "barre"), cartellaOggi: join(casa, "barre-oggi"), fuso: ROMA, borsa: "MILANO", apertura: 9 * 60 };
}

describe("EODHD: come si leggono le sue risposte", () => {
  test("dal vivo le barre sono già nella forma del desk", () => {
    const corpo = JSON.stringify([
      { s: "ENI.MI", i: "1m", t: 1796394540000, o: 24.935, h: 24.95, l: 24.935, c: 24.935, v: 4528 },
      { s: "ENI.MI", i: "1m", t: 1796394480000, o: 24.92, h: 24.93, l: 24.92, c: 24.93, v: 547 },
    ]);
    expect(leggiVive(corpo, "ENI.MI")).toEqual([
      { t: 1796394480000, o: 24.92, h: 24.93, l: 24.92, c: 24.93, v: 547 },
      { t: 1796394540000, o: 24.935, h: 24.95, l: 24.935, c: 24.935, v: 4528 },
    ]);
  });

  test("nello storico il tempo è in secondi, e un minuto senza scambi non diventa una barra", () => {
    const corpo = JSON.stringify([
      { timestamp: 1796292780, gmtoffset: 0, datetime: "2026-12-03 10:13:00", open: 24.5, high: 24.6, low: 24.4, close: 24.55, volume: 184 },
      { timestamp: 1796292840, gmtoffset: 0, datetime: "2026-12-03 10:14:00", open: null, high: null, low: null, close: null, volume: null },
    ]);
    expect(leggiStoriche(corpo, "ENI.MI")).toEqual([{ t: 1796292780000, o: 24.5, h: 24.6, l: 24.4, c: 24.55, v: 184 }]);
  });

  test("una risposta che non è un elenco, o con un campo in meno, è un errore di dati", () => {
    expect(() => leggiVive('{"status":"boh"}', "ENI.MI")).toThrow(ErroreFonte);
    expect(() => leggiVive("<html>", "ENI.MI")).toThrow(ErroreFonte);
    expect(() => leggiVive(JSON.stringify([{ t: 1, o: 1, h: 1, l: 1, v: 1 }]), "ENI.MI")).toThrow("manca il campo «c»");
  });

  test("i titoli europei si chiedono con la loro sigla intera, quelli americani senza il «.US»", async () => {
    const chiesti: string[] = [];
    const fonte = new FonteEodhd(CHIAVE, async (indirizzo) => {
      chiesti.push(indirizzo);
      return { stato: 200, corpo: "[]" };
    });
    await fonte.barre("ENI.MI", new Date());
    await fonte.barre("AAPL.US", new Date());
    await fonte.storico("AAPL", new Date(0), new Date(86_400_000));
    expect(chiesti[0]).toContain("market=eu&symbol=ENI.MI");
    expect(chiesti[1]).toContain("market=us&symbol=AAPL&");
    expect(chiesti[2]).toContain("/intraday/AAPL.US?interval=1m");
  });

  test("dei titoli americani tiene solo la seduta regolare: niente minuti prima dell'apertura o dopo la chiusura", async () => {
    const NY = "America/New_York";
    const alle = (ora: string) => +istante("2026-12-03", minutiDi(ora)!, NY);
    const riga = (ora: string) => ({ s: "AAPL", i: "1m", t: alle(ora), o: 345, h: 345, l: 345, c: 345, v: 10 });
    const fonte = new FonteEodhd(CHIAVE, async () => ({ stato: 200, corpo: JSON.stringify(["08:15", "09:29", "09:30", "15:59", "16:00", "19:40"].map(riga)) }));
    expect((await fonte.barre("AAPL.US", new Date())).map((b) => b.t)).toEqual([alle("09:30"), alle("15:59")]);
    // Per un titolo europeo gli stessi minuti restano tutti: lì non c'è un fuori orario.
    expect(await fonte.barre("ENI.MI", new Date())).toHaveLength(6);
  });

  test("gli errori dicono cosa è successo senza mai mostrare la chiave", async () => {
    const con = (stato: number) => new FonteEodhd(CHIAVE, async () => ({ stato, corpo: `{"message":"token ${CHIAVE} refused"}` }));
    const errore = async (f: FonteEodhd) => (await f.barre("ENI.MI", new Date()).catch((e) => e)) as ErroreFonte;

    const rifiutata = await errore(con(403));
    expect(rifiutata.tipo).toBe("configurazione");
    expect(rifiutata.message).toContain("non riconosce la chiave");
    expect((await errore(con(429))).tipo).toBe("limite");
    expect((await errore(con(500))).tipo).toBe("rete");
    const muta = await errore(
      new FonteEodhd(CHIAVE, async (indirizzo) => {
        throw new Error(`connessione caduta su ${indirizzo}`);
      }),
    );
    expect(muta.tipo).toBe("rete");
    for (const e of [rifiutata, muta, await errore(con(429)), await errore(con(500))]) expect(e.message).not.toContain(CHIAVE);
  });
});

describe("quale fonte: la indico io, e la sua chiave è un segreto", () => {
  test("finché non la indico il desk non ne usa nessuna", () => {
    const casa = cartellaNuova();
    expect(fonteIndicata(casa)).toBeNull();
    expect(() => fonteDalVivo(casa)).toThrow("non è ancora stata indicata");
  });

  test("indicata ma senza chiave: lo dice, e dice dove salvarla", () => {
    const casa = cartellaNuova();
    indicaFonte("eodhd", casa);
    expect(fonteIndicata(casa)?.nome).toBe("EODHD");
    expect(() => fonteDalVivo(casa)).toThrow("manca la sua chiave");
  });

  test("con la chiave salvata la fonte è pronta", () => {
    const casa = cartellaNuova();
    indicaFonte("eodhd", casa);
    salvaChiaveFonte(CHIAVE, join(casa, "secrets.json"));
    expect(fonteDalVivo(casa).nome).toBe("EODHD");
  });

  test("un file che nomina una fonte sconosciuta è un errore, non una fonte a caso", () => {
    const casa = cartellaNuova();
    writeFileSync(fileFonte(casa), '{"fonte":"quella-di-mio-cugino"}');
    expect(() => fonteIndicata(casa)).toThrow("non dice una fonte che conosco");
    writeFileSync(fileFonte(casa), "non è json");
    expect(() => fonteDalVivo(casa)).toThrow(ErroreFonte);
  });

  test("la chiave sta nel file dei segreti, leggibile solo da me, e non fa perdere token e chat", async () => {
    const file = join(cartellaNuova(), "secrets.json");
    expect(leggiChiaveFonte(file)).toBe("");
    writeFileSync(file, JSON.stringify({ telegram_token: "123456:ABC-def", telegram_chat_id: "424242" }), { mode: 0o600 });

    salvaChiaveFonte(CHIAVE, file);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(leggiChiaveFonte(file)).toBe(CHIAVE);
    expect(leggiSegreti(file)).toEqual({ token: "123456:ABC-def", chat: "424242" });

    // Cambiare il token del bot non butta via la chiave della fonte.
    const esito = await salvaToken("654321:XYZ-uvw", file, async () => ({ username: "desk_bot" }));
    expect(esito.salvato).toBe(true);
    expect(leggiChiaveFonte(file)).toBe(CHIAVE);
    expect(leggiSegreti(file)).toEqual({ token: "654321:XYZ-uvw", chat: "424242" });

    salvaChiaveFonte("", file);
    expect(leggiChiaveFonte(file)).toBe("");
    expect(readFileSync(file, "utf8")).not.toContain(CHIAVE);
    expect(leggiSegreti(file).chat).toBe("424242");
  });
});

describe("la memoria: giornate salvate davanti, minuti di oggi dietro", () => {
  test("la seduta prima di un lunedì è il venerdì, e i festivi si saltano", () => {
    expect(sedutaPrima(LUN, "MILANO")).toBe(VEN);
    expect(sedutaPrima(VEN, "MILANO")).toBe(GIO);
    expect(sedutaPrima("2026-12-28", "MILANO")).toBe("2026-12-23"); // vigilia, Natale, Santo Stefano e il fine settimana
  });

  test("con ieri salvato, «chiusura_ieri» è davvero quella di ieri e la regola scatta", async () => {
    const d = dove();
    salvaBarre(d.cartella, "ENI.MI", minuti(GIO, "09:00", "17:30", 20), ROMA);
    const viva = new UltimeDueOre();
    viva.tutte = [...minuti(VEN, "09:00", "09:30", 20.1), ...minuti(VEN, "09:30", "09:31", 20.3)];
    const fonte = new FonteViva(viva, d);

    const adesso = new Date(quando(VEN, "09:31"));
    const barre = await fonte.barre("ENI.MI", adesso);
    expect(giornoLocale(barre[0]!.t, ROMA)).toBe(GIO);
    expect(fonte.incompleto("ENI.MI", adesso)).toBeNull();
    const esame = esamina("ENI.MI", barre, REGOLE_MILANO, adesso, null);
    expect(esame.stato).toBe("ok");
    // 20.3 supera 20 × 1.01 = 20.2 nel minuto delle 09:30.
    expect(esame.ingressi.map((s) => s.regola)).toEqual(["piu-1-su-ieri"]);
    expect(esame.ingressi[0]!.obiettivo).toBeCloseTo(20.3 * 1.005);
  });

  test("se ieri manca, l'altro ieri non prende il suo posto: la regola resta muta", async () => {
    const d = dove();
    salvaBarre(d.cartella, "ENI.MI", minuti(MER, "09:00", "17:30", 20), ROMA); // mercoledì c'è, giovedì no
    const viva = new UltimeDueOre();
    viva.tutte = [...minuti(VEN, "09:00", "09:30", 20.1), ...minuti(VEN, "09:30", "09:31", 20.3)];
    const fonte = new FonteViva(viva, d);

    const adesso = new Date(quando(VEN, "09:31"));
    const barre = await fonte.barre("ENI.MI", adesso);
    expect(new Set(barre.map((b) => giornoLocale(b.t, ROMA)))).toEqual(new Set([VEN]));
    expect(esamina("ENI.MI", barre, REGOLE_MILANO, adesso, null).ingressi).toEqual([]);
  });

  test("ieri non è salvato ma la fonte ne dà ancora la coda: la chiusura di ieri viene da lì", async () => {
    const d = dove();
    const viva = new UltimeDueOre();
    viva.tutte = [...minuti(GIO, "16:00", "17:30", 20), ...minuti(VEN, "09:00", "09:20", 20.1), ...minuti(VEN, "09:20", "09:21", 20.3)];
    const fonte = new FonteViva(viva, d);
    const adesso = new Date(quando(VEN, "09:21"));
    const esame = esamina("ENI.MI", await fonte.barre("ENI.MI", adesso), REGOLE_MILANO, adesso, null);
    expect(esame.ingressi).toHaveLength(1);
  });

  test("un computer rimasto in sonno per giorni non porta minuti vecchi dentro oggi", async () => {
    const d = dove();
    const viva = new UltimeDueOre();
    viva.tutte = minuti(MER, "09:00", "11:00", 30);
    const fonte = new FonteViva(viva, d);
    await fonte.barre("ENI.MI", new Date(quando(MER, "11:00")));
    // Si risveglia venerdì: giovedì non l'ha visto nessuno.
    viva.tutte = [...viva.tutte, ...minuti(VEN, "09:00", "09:10", 20)];
    const barre = await fonte.barre("ENI.MI", new Date(quando(VEN, "09:10")));
    expect(new Set(barre.map((b) => giornoLocale(b.t, ROMA)))).toEqual(new Set([VEN]));
  });

  test("dopo un riavvio a metà giornata ritrova i minuti che aveva già visto", async () => {
    const d = dove();
    mkdirSync(d.cartellaOggi, { recursive: true });
    writeFileSync(join(d.cartellaOggi, "ENI.MI.json"), JSON.stringify({ titolo: "ENI.MI", giorno: VEN, barre: minuti(VEN, "09:00", "11:30", 20) }));
    const viva = new UltimeDueOre();
    viva.tutte = minuti(VEN, "09:00", "12:00", 20);
    const fonte = new FonteViva(viva, d);
    const adesso = new Date(quando(VEN, "12:00"));
    const barre = await fonte.barre("ENI.MI", adesso);
    expect(barre).toHaveLength(180); // dalle 09:00, non solo le ultime due ore
    expect(fonte.incompleto("ENI.MI", adesso)).toBeNull();

    // Il file di ieri, invece, non conta come oggi.
    writeFileSync(join(d.cartellaOggi, "ENEL.MI.json"), JSON.stringify({ titolo: "ENEL.MI", giorno: GIO, barre: minuti(GIO, "09:00", "11:30", 7) }));
    expect(await new FonteViva(viva, d).barre("ENEL.MI", adesso)).toHaveLength(120);
  });

  test("acceso tardi: i prezzi di oggi non partono dall'apertura, e lo dice", async () => {
    const viva = new UltimeDueOre();
    viva.tutte = minuti(VEN, "09:00", "14:00", 20);
    const fonte = new FonteViva(viva, dove());
    const adesso = new Date(quando(VEN, "14:00"));
    await fonte.barre("ENI.MI", adesso);
    expect(fonte.incompleto("ENI.MI", adesso)).toBe("i prezzi di oggi cominciano alle 12:00, non dall'apertura");
  });

  test("spento a lungo in mezzo alla giornata: dice quale pezzo manca", async () => {
    const d = dove();
    mkdirSync(d.cartellaOggi, { recursive: true });
    writeFileSync(join(d.cartellaOggi, "ENI.MI.json"), JSON.stringify({ titolo: "ENI.MI", giorno: VEN, barre: minuti(VEN, "09:00", "10:00", 20) }));
    const viva = new UltimeDueOre();
    viva.tutte = minuti(VEN, "09:00", "15:00", 20);
    const fonte = new FonteViva(viva, d);
    const adesso = new Date(quando(VEN, "15:00"));
    await fonte.barre("ENI.MI", adesso);
    expect(fonte.incompleto("ENI.MI", adesso)).toBe("oggi mancano i prezzi tra le 10:00 e le 13:00");
  });

  test("all'accensione le sedute che mancano si chiedono alla fonte e si salvano", async () => {
    const d = dove();
    const viva = new UltimeDueOre();
    viva.tutte = [...minuti(MER, "09:00", "17:30", 19), ...minuti(GIO, "09:00", "17:30", 20), ...minuti(VEN, "09:00", "09:05", 20.1)];
    const righe = await recuperaStoria(viva, ["ENI.MI"], d, new Date(quando(VEN, "08:50")));
    expect(righe).toEqual(["ENI.MI: recuperate dalla fonte le barre delle ultime sedute."]);
    const salvate = new FonteSalvata(d.cartella);
    expect(salvate.giorni("ENI.MI", ROMA)).toEqual([MER, GIO]); // oggi no: non è finita
    // La seconda volta c'è già tutto: nessuna richiesta.
    viva.chiesto = [];
    expect(await recuperaStoria(viva, ["ENI.MI"], d, new Date(quando(VEN, "08:55")))).toEqual([]);
    expect(viva.chiesto).toEqual([]);
  });

  test("se la fonte non ha la seduta di ieri lo dice chiaro", async () => {
    const viva = new UltimeDueOre();
    viva.tutte = minuti(MER, "09:00", "17:30", 19);
    const righe = await recuperaStoria(viva, ["ENI.MI"], dove(), new Date(quando(VEN, "08:50")));
    expect(righe[0]).toContain(`non ha dato le barre dell'ultima seduta (${GIO})`);
    expect(righe[0]).toContain("restano mute");
  });
});

describe("dove lo storico non c'è (Milano su EODHD): gli ultimi minuti di ieri si prendono dal vivo", () => {
  /** Come EODHD coi titoli di Milano: dal vivo risponde, lo storico dice che il titolo non lo conosce. */
  function senzaStorico(): UltimeDueOre {
    const viva = new UltimeDueOre();
    viva.tutte = minuti(VEN, "09:00", "17:30", 20);
    viva.storico = async (titolo) => {
      throw new ErroreFonte(`${titolo}: la fonte non conosce questo titolo`, "dati");
    };
    return viva;
  }
  const DOMENICA = "2026-11-15";

  test("all'accensione salva la coda dell'ultima seduta, e la mattina dopo la chiusura di ieri c'è", async () => {
    const d = dove();
    const viva = senzaStorico();
    const righe = await recuperaStoria(viva, ["ENI.MI"], d, new Date(quando(DOMENICA, "19:00")));
    expect(righe).toHaveLength(1);
    expect(righe[0]).toContain(`dal vivo c'erano ancora i suoi ultimi 120 minuti (fino alle 17:30): salvati`);
    expect(new FonteSalvata(d.cartella).giorni("ENI.MI", ROMA)).toEqual([VEN]);
    // La seconda volta c'è già: nessuna riga.
    expect(await recuperaStoria(viva, ["ENI.MI"], d, new Date(quando(LUN, "08:50")))).toEqual([]);

    // Lunedì la fonte dal vivo ha ormai solo i minuti di lunedì: ieri arriva da quello che è stato salvato.
    viva.tutte = minuti(LUN, "09:00", "12:00", 20.5);
    const barre = await new FonteViva(viva, d).barre("ENI.MI", new Date(quando(LUN, "12:00")));
    const diVenerdi = barre.filter((b) => giornoLocale(b.t, ROMA) === VEN);
    expect(diVenerdi).toHaveLength(120);
    expect(diVenerdi.at(-1)!.c).toBe(20);
  });

  test("se dal vivo non c'è più niente di ieri resta l'avviso di prima", async () => {
    const viva = senzaStorico();
    viva.tutte = minuti(GIO, "09:00", "17:30", 20);
    const righe = await recuperaStoria(viva, ["ENI.MI"], dove(), new Date(quando(DOMENICA, "19:00")));
    expect(righe[0]).toContain("non sono riuscito a recuperare le sedute passate");
    expect(righe[0]).toContain("la fonte non conosce questo titolo");
  });

  test("bun run scarica: le settimane passate non ci sono, ma la coda di ieri la salva e lo dice", async () => {
    const cartella = join(cartellaNuova(), "barre");
    const righe: string[] = [];
    const esito = await scarica({ fonte: senzaStorico(), regole: REGOLE_MILANO, cartella, adesso: new Date(quando(DOMENICA, "19:00")), di: (r) => righe.push(r) });
    expect(esito).toEqual({ scritte: 0, saltate: 0, vuoti: ["ENI.MI", "ENEL.MI"], code: ["ENI.MI", "ENEL.MI"] });
    // Se la coda c'è, il «non conosce questo titolo» dello storico non si dice: spaventa per niente.
    expect(righe.filter((r) => r.includes("la fonte non conosce questo titolo"))).toHaveLength(0);
    expect(righe.filter((r) => r.includes("salvati, così la chiusura di ieri c'è"))).toHaveLength(2);
    expect(righe).toHaveLength(2);
    expect(new FonteSalvata(cartella).giorni("ENEL.MI", ROMA)).toEqual([VEN]);
  });

  test("bun run scarica: se non c'è nemmeno la coda di ieri, il titolo che manca lo dice", async () => {
    const cartella = join(cartellaNuova(), "barre");
    const righe: string[] = [];
    const viva = senzaStorico();
    viva.tutte = minuti(GIO, "09:00", "17:30", 20);
    const esito = await scarica({ fonte: viva, regole: REGOLE_MILANO, cartella, adesso: new Date(quando(DOMENICA, "19:00")), di: (r) => righe.push(r) });
    expect(esito).toEqual({ scritte: 0, saltate: 0, vuoti: ["ENI.MI", "ENEL.MI"] });
    expect(righe).toEqual(["ENI.MI: ENI.MI: la fonte non conosce questo titolo.", "ENEL.MI: ENEL.MI: la fonte non conosce questo titolo."]);
  });
});

describe("il desk con una giornata a metà", () => {
  test("niente nuovi ingressi su quel titolo, un solo avviso, e la posizione aperta resta sorvegliata", async () => {
    const b = banco();
    await proposta(b, "ALFA", "09:41");
    await procedi(b);
    expect(await b.movimenti()).toHaveLength(1);

    // Da qui la fonte dichiara che i prezzi di oggi hanno un vuoto.
    (b.fonte as FontePrezzi).incompleto = () => "oggi mancano i prezzi tra le 10:00 e le 13:00";
    await proposta(b, "BETA", "09:43");
    expect(b.tg.domande()).toHaveLength(1); // solo quella di ALFA, di prima
    const avvisi = () => b.tg.messaggi.filter((m) => m.text.includes("non propongo ingressi"));
    expect(avvisi()).toHaveLength(1);
    expect(avvisi()[0]!.text).toContain("Su BETA oggi mancano i prezzi tra le 10:00 e le 13:00");
    b.alle("09:44");
    await b.giro();
    expect(avvisi()).toHaveLength(1);

    // ALFA scende sotto lo stop: l'uscita viene proposta lo stesso.
    b.fonte.scrivi("ALFA", b.ts("09:44"), 99.1);
    b.alle("09:45");
    await b.giro();
    expect(b.tg.domande()).toHaveLength(2);
    await procedi(b);
    expect((await b.movimenti()).map((m) => m.lato)).toEqual(["compra", "vendi"]);
  });
});

describe("bun run fonte: i prezzi arrivano in tempo?", () => {
  const fissa = (barre: Barra[]): FontePrezzi => ({ nome: "finta", barre: async () => barre });

  test("a borsa aperta: fresco se l'ultimo minuto è di adesso, vecchio se ha più di 3 minuti", async () => {
    const adesso = new Date(quando(VEN, "10:30"));
    const fonte: FontePrezzi = {
      nome: "finta",
      barre: async (titolo) => {
        if (titolo === "ENI.MI") return minuti(VEN, "09:00", "10:30", 20);
        if (titolo === "ENEL.MI") return minuti(VEN, "09:00", "10:10", 7); // venti minuti di ritardo
        throw new ErroreFonte(`${titolo}: la fonte non conosce questo titolo`, "dati");
      },
    };
    const esiti = await controllaFonte(fonte, ["ENI.MI", "ENEL.MI", "BOH.MI"], adesso);
    expect(esiti.map((e) => e.stato)).toEqual(["fresco", "vecchio", "errore"]);
    expect(esiti[1]!.minutiFa).toBe(20);
    const righe = raccontaControllo(esiti, REGOLE_MILANO, adesso);
    expect(righe[0]).toBe("✅ ENI.MI: ultimo prezzo delle 10:30, meno di un minuto fa");
    expect(righe[1]).toBe("✋ ENEL.MI: ultimo prezzo delle 10:10, 20 minuti fa: è troppo vecchio");
    expect(righe[2]).toBe("✋ BOH.MI: BOH.MI: la fonte non conosce questo titolo");
    expect(righe.at(-1)).toContain("solo sui titoli col ✅");

    const tutteFresche = raccontaControllo(await controllaFonte(fissa(minuti(VEN, "09:00", "10:30", 20)), ["ENI.MI"], adesso), REGOLE_MILANO, adesso);
    expect(tutteFresche.at(-1)).toBe("I prezzi arrivano in tempo: con questa fonte il desk può dare segnali.");
  });

  test("a borsa chiusa non giudica il ritardo, e dice quando riprovare", async () => {
    const domenica = new Date(quando("2026-11-15", "11:00"));
    const esiti = await controllaFonte(fissa(minuti(VEN, "15:30", "17:30", 20)), ["ENI.MI"], domenica);
    const righe = raccontaControllo(esiti, REGOLE_MILANO, domenica);
    expect(righe[0]).toBe(`·  ENI.MI: ultimo prezzo delle 17:30 del ${VEN}, 42 ore fa`);
    expect(righe.join("\n")).toContain("la borsa è chiusa (fine settimana)");
    expect(righe.join("\n")).toContain("tra le 09:05 e le 17:15");
    expect(righe.join("\n")).not.toContain("troppo vecchio");
  });

  test("nessun prezzo: chiede se la sigla è quella giusta", async () => {
    const adesso = new Date(quando(VEN, "10:30"));
    const righe = raccontaControllo(await controllaFonte(fissa([]), ["ENIM.XD"], adesso), REGOLE_MILANO, adesso);
    expect(righe[0]).toContain("La sigla è scritta come la vuole la fonte?");
  });
});

describe("bun run scarica: le settimane passate in dati/barre", () => {
  const adesso = new Date(quando(VEN, "18:00"));
  function fontePiena(): UltimeDueOre {
    const f = new UltimeDueOre();
    f.giorniDiStorico = 10;
    f.tutte = ["2026-11-04", "2026-11-05", "2026-11-09", "2026-11-10", GIO].flatMap((g) => minuti(g, "09:00", "09:10", 20));
    return f;
  }

  test("scarica quello che manca, un file per titolo e per settimana", async () => {
    const cartella = join(cartellaNuova(), "barre");
    const righe: string[] = [];
    const esito = await scarica({ fonte: fontePiena(), regole: REGOLE_MILANO, cartella, adesso, di: (r) => righe.push(r) });
    expect(esito).toEqual({ scritte: 4, saltate: 0, vuoti: [] });
    expect(existsSync(join(cartella, "2026-11-02", "ENI.MI.json"))).toBe(true);
    expect(existsSync(join(cartella, "2026-11-09", "ENEL.MI.json"))).toBe(true);
    expect(righe[0]).toBe("ENI.MI: 50 barre, 5 giornate, dal 2026-11-04 al 2026-11-12.");
    expect(new FonteSalvata(cartella).giorni("ENI.MI", ROMA)).toHaveLength(5);
  });

  test("una settimana finita e già salvata non si riscarica, tranne con --forza", async () => {
    const cartella = join(cartellaNuova(), "barre");
    const fonte = fontePiena();
    await scarica({ fonte, regole: REGOLE_MILANO, cartella, adesso });
    const vecchia = join(cartella, "2026-11-02", "ENI.MI.json");
    writeFileSync(vecchia, JSON.stringify({ titolo: "ENI.MI", barre: minuti("2026-11-04", "09:00", "09:03", 99) }));

    fonte.chiesto = [];
    const esito = await scarica({ fonte, regole: REGOLE_MILANO, cartella, adesso });
    expect(esito.saltate).toBe(2); // la settimana del 2 novembre, per i due titoli
    // Si chiede solo dalla settimana in corso in poi.
    expect(fonte.chiesto.every((c) => +c.da === +istante("2026-11-09", 0, ROMA))).toBe(true);
    expect(JSON.parse(readFileSync(vecchia, "utf8")).barre).toHaveLength(3);

    await scarica({ fonte, regole: REGOLE_MILANO, cartella, adesso, settimana: "2026-11-02", forza: true });
    const rifatta = JSON.parse(readFileSync(vecchia, "utf8")).barre as Barra[];
    expect(rifatta).toHaveLength(20);
    expect(rifatta.every((b) => b.c === 20)).toBe(true);
  });

  test("se la fonte non ha barre al minuto per un titolo lo dice, e non scrive file vuoti", async () => {
    const cartella = join(cartellaNuova(), "barre");
    const righe: string[] = [];
    const esito = await scarica({ fonte: new UltimeDueOre(), regole: REGOLE_MILANO, cartella, adesso, settimana: "2026-11-09", di: (r) => righe.push(r) });
    expect(esito).toEqual({ scritte: 0, saltate: 0, vuoti: ["ENI.MI", "ENEL.MI"] });
    expect(righe[0]).toBe("ENI.MI: la fonte non ha dato nessuna barra da un minuto per la settimana del 2026-11-09.");
    expect(existsSync(cartella)).toBe(false);
  });

  test("un errore della fonte su un titolo non ferma gli altri", async () => {
    const cartella = join(cartellaNuova(), "barre");
    const fonte = fontePiena();
    const vera = fonte.storico.bind(fonte);
    fonte.storico = async (titolo, da, a) => {
      if (titolo === "ENI.MI") throw new ErroreFonte("ENI.MI: la fonte non riconosce la chiave, oppure l'abbonamento non comprende questi prezzi", "configurazione");
      return vera(titolo, da, a);
    };
    const esito = await scarica({ fonte, regole: REGOLE_MILANO, cartella, adesso });
    expect(esito.vuoti).toEqual(["ENI.MI"]);
    expect(new FonteSalvata(cartella).giorni("ENEL.MI", ROMA)).toHaveLength(5);
  });
});
