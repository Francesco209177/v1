// Il linguaggio di REGOLE.md: cosa capisce, cosa calcola, e come dice di no quando una regola non è un calcolo preciso.
import { describe, expect, test } from "bun:test";
import { ErroreEspressione, leggiEspressione, Valutatore } from "../src/espressioni.ts";
import { ErroreRegole, leggiQuantita, leggiRegole } from "../src/regole.ts";
import type { Barra } from "../src/tipi.ts";
import { alle, FUSO, REGOLE_PROVA, ritocca } from "./aiuti.ts";
import { giornoLocale } from "../src/orologio.ts";
import { riassuntoRegole } from "../src/controlla.ts";

const MINUTO = 60_000;
const INIZIO = alle("2026-03-03", "09:30");

/** Una barra al minuto a partire dalle 09:30: basta la chiusura; massimo e minimo le stanno mezzo punto sopra e sotto. */
const barre = (chiusure: number[], da = INIZIO): Barra[] => chiusure.map((c, n) => ({ t: da + n * MINUTO, o: c, h: c + 0.5, l: c - 0.5, c, v: 100 * (n + 1) }));

function calcola(testo: string, serie: Barra[], posizione?: { prezzo: number; dalle: number }, i = serie.length - 1) {
  const v = new Valutatore({ barre: serie, giorni: serie.map((b) => giornoLocale(b.t, FUSO)), posizione });
  return v.v(leggiEspressione(testo), i);
}

const sale = barre([1, 2, 3, 4, 5]);

describe("le espressioni: cosa calcolano", () => {
  test("serie, aritmetica e precedenze", () => {
    expect(calcola("chiusura", sale)).toBe(5);
    expect(calcola("massimo - minimo", sale)).toBe(1);
    expect(calcola("2 + 3 * 4", sale)).toBe(14);
    expect(calcola("(2 + 3) * 4", sale)).toBe(20);
    expect(calcola("-chiusura + 10", sale)).toBe(5);
    expect(calcola("chiusura * 2%", sale)).toBeCloseTo(0.1);
    expect(calcola("chiusura / 0", sale)).toBeNull();
    expect(calcola("ass(chiusura - 8)", sale)).toBe(3);
  });

  test("finestre sui minuti precedenti", () => {
    expect(calcola("media(chiusura, 3)", sale)).toBe(4);
    expect(calcola("prec(chiusura, 2)", sale)).toBe(3);
    expect(calcola("piu_alto(massimo, 3)", sale)).toBe(5.5);
    expect(calcola("più_basso(minimo, 3)", sale)).toBe(2.5);
    expect(calcola("piu_alto(prec(massimo, 1), 3)", sale)).toBe(4.5); // il massimo dei tre minuti prima di questo
    expect(calcola("media(volume, 2)", sale)).toBe(450);
  });

  test("medie esponenziali, RSI e ATR", () => {
    expect(calcola("ema(chiusura, 3)", sale)).toBe(4); // parte dalla media dei primi tre (2), poi 3, poi 4
    expect(calcola("ema(chiusura, 3)", barre([7, 7, 7, 7, 7, 7]))).toBe(7);
    expect(calcola("rsi(chiusura, 3)", barre([1, 2, 3, 4, 5, 6]))).toBe(100);
    expect(calcola("rsi(chiusura, 3)", barre([6, 5, 4, 3, 2, 1]))).toBe(0);
    expect(calcola("rsi(chiusura, 3)", barre([5, 5, 5, 5, 5]))).toBe(50);
    expect(calcola("rsi(chiusura, 2)", barre([10, 11, 10, 11, 10]))).toBeCloseTo(37.5); // media di Wilder: salite 0.5 → 0.75 → 0.375, discese 0.5 → 0.25 → 0.625
    expect(calcola("atr(3)", barre([5, 5, 5, 5, 5]))).toBe(1);
    expect(calcola("atr(2)", barre([5, 5, 9]))).toBe((1 + 4.5) / 2); // il salto dalla chiusura di prima conta
  });

  test("incroci", () => {
    const serie = barre([5, 4, 3, 3, 6]);
    expect(calcola("incrocia_sopra(chiusura, media(chiusura, 3))", serie)).toBe(true);
    expect(calcola("incrocia_sotto(chiusura, media(chiusura, 3))", serie)).toBe(false);
    expect(calcola("incrocia_sopra(chiusura, media(chiusura, 3))", barre([5, 4, 3, 6, 7]))).toBe(false); // era già sopra
    expect(calcola("incrocia_sotto(chiusura, 4)", barre([5, 5, 3]))).toBe(true);
  });

  test("valori della giornata", () => {
    const ieri = barre([20, 21, 22], alle("2026-03-02", "09:30"));
    const oggi = barre([10, 12, 11, 15, 13, 14]);
    const serie = [...ieri, ...oggi];
    expect(calcola("apertura_giorno", serie)).toBe(10);
    expect(calcola("massimo_giorno", serie)).toBe(15.5);
    expect(calcola("minimo_giorno", serie)).toBe(9.5);
    expect(calcola("chiusura_ieri", serie)).toBe(22);
    expect(calcola("chiusura_ieri", oggi)).toBeNull();
    expect(calcola("minuti_da_apertura", serie)).toBe(5);
    expect(calcola("massimo_primi(3)", serie)).toBe(12.5);
    expect(calcola("minimo_primi(3)", serie)).toBe(9.5);
    expect(calcola("massimo_primi(3)", serie, undefined, ieri.length + 1)).toBeNull(); // i primi tre minuti non sono ancora passati
    // vwap: prezzo tipico pesato sui volumi, dall'inizio della giornata
    const pesi = oggi.map((b) => b.v);
    const atteso = oggi.reduce((s, b) => s + b.c * b.v, 0) / pesi.reduce((s, x) => s + x, 0);
    expect(calcola("vwap", serie)).toBeCloseTo(atteso);
  });

  test("valori della posizione", () => {
    const serie = barre([10, 12, 11, 15, 13]);
    const posizione = { prezzo: 12, dalle: INIZIO + 2 * MINUTO }; // comprata alle 09:32
    expect(calcola("prezzo_ingresso", serie, posizione)).toBe(12);
    expect(calcola("minuti_in_posizione", serie, posizione)).toBe(3);
    expect(calcola("massimo_da_ingresso", serie, posizione)).toBe(15.5);
    expect(calcola("chiusura < massimo_da_ingresso - 2", serie, posizione)).toBe(true);
    expect(calcola("prezzo_ingresso", serie)).toBeNull();
  });

  test("condizioni: confronti, e, o, non", () => {
    expect(calcola("chiusura > 4 e volume > 100", sale)).toBe(true);
    expect(calcola("chiusura > 9 o chiusura == 5", sale)).toBe(true);
    expect(calcola("chiusura > 9 oppure chiusura = 5", sale)).toBe(true);
    expect(calcola("non chiusura > 9", sale)).toBe(true);
    expect(calcola("chiusura ≥ 5 e chiusura ≤ 5 e chiusura != 4", sale)).toBe(true);
    expect(calcola("chiusura > 4 e chiusura > 9 o chiusura > 1", sale)).toBe(true); // «e» lega più di «o»
    expect(calcola("CHIUSURA > Media(Chiusura, 3)", sale)).toBe(true);
  });

  test("senza abbastanza storia una condizione non è né vera né falsa, e non fa scattare niente", () => {
    expect(calcola("media(chiusura, 50)", sale)).toBeNull();
    expect(calcola("chiusura > media(chiusura, 50)", sale)).toBeNull();
    expect(calcola("non chiusura > media(chiusura, 50)", sale)).toBeNull();
    expect(calcola("chiusura > 100 e chiusura > media(chiusura, 50)", sale)).toBe(false);
    expect(calcola("chiusura > 1 o chiusura > media(chiusura, 50)", sale)).toBe(true);
    expect(calcola("rsi(chiusura, 14)", sale)).toBeNull();
    expect(calcola("ema(chiusura, 9)", sale)).toBeNull();
    expect(calcola("atr(14)", sale)).toBeNull();
    expect(calcola("prec(chiusura, 9)", sale)).toBeNull();
  });
});

describe("le espressioni: cosa rifiutano", () => {
  const rotte: [string, string][] = [
    ["quando il titolo rompe i massimi con forza", "non conosco «quando»"],
    ["prezzo > 10", "non conosco «prezzo»"],
    ["sma(chiusura, 20) > 1", "non conosco la funzione «sma»"],
    ["media(chiusura) > 1", "vuole 2 argomenti"],
    ["media(chiusura, 2.5) > 1", "intero"],
    ["media(chiusura, volume) > 1", "intero"],
    ["chiusura > 1,5", "fuori posto"],
    ["chiusura >", "finisce a metà"],
    ["(chiusura > 1", "mi aspettavo «)»"],
    ["chiusura > 1 2", "fuori posto"],
    ["media > 1", "argomenti tra parentesi"],
    ["chiusura > 10 $", "non capisco"],
  ];
  test.each(rotte)("«%s»", (testo, perche) => {
    expect(() => leggiEspressione(testo)).toThrow(ErroreEspressione);
    expect(() => leggiEspressione(testo)).toThrow(perche);
  });
});

describe("REGOLE.md: cosa viene letto", () => {
  const problemi = (testo: string): string[] => {
    try {
      leggiRegole(testo);
      return [];
    } catch (e) {
      if (!(e instanceof ErroreRegole)) throw e;
      return e.problemi;
    }
  };

  test("una regola che non è un calcolo preciso ferma tutto, e dice quale", () => {
    const p = problemi(ritocca(REGOLE_PROVA, "- ingresso: chiusura > prec(chiusura, 1) + 1", "- ingresso: quando il titolo rompe i massimi con forza"));
    expect(p).toHaveLength(1);
    expect(p[0]).toContain("Regola gradino, ingresso: non so tradurre «quando il titolo rompe i massimi con forza» in un calcolo preciso");
  });

  test("ingresso e uscita devono essere condizioni; stop e obiettivo prezzi", () => {
    expect(problemi(ritocca(REGOLE_PROVA, "- ingresso: chiusura > prec(chiusura, 1) + 1", "- ingresso: chiusura + 1"))[0]).toContain("deve dare un sì o un no");
    expect(problemi(ritocca(REGOLE_PROVA, "- stop: chiusura - 2", "- stop: chiusura < 2"))[0]).toContain("deve dare un prezzo");
    expect(problemi(ritocca(REGOLE_PROVA, "- stop: chiusura - 2", "- stop: prezzo_ingresso - 2"))[0]).toContain("esistono solo nell'uscita");
    expect(problemi(ritocca(REGOLE_PROVA, "- stop: chiusura - 2\n", ""))[0]).toContain("manca «stop»");
    expect(problemi(ritocca(REGOLE_PROVA, "- obiettivo: chiusura + 4", "- trailing: 2%"))[0]).toContain("righe ammesse: ingresso, uscita, stop, obiettivo, importo");
  });

  test("limiti e orari scritti male vengono rifiutati uno per uno", () => {
    expect(problemi(ritocca(REGOLE_PROVA, "- capitale simulato: 10000", "- capitale simulato: 10.000"))[0]).toContain("ambiguo");
    expect(problemi(ritocca(REGOLE_PROVA, "- capitale simulato: 10000", "- capitale simulato: 10%"))[0]).toContain("non una percentuale");
    expect(problemi(ritocca(REGOLE_PROVA, "- posizioni aperte: 2", "- posizioni aperte: due"))[0]).toContain("non è un numero");
    expect(problemi(ritocca(REGOLE_PROVA, "- posizioni aperte: 2", "- posizioni aperte: 2,5"))[0]).toContain("numero intero");
    expect(problemi(ritocca(REGOLE_PROVA, "- peso massimo posizione: 20%", "- peso massimo posizione: 120%"))[0]).toContain("supera il 100%");
    expect(problemi(ritocca(REGOLE_PROVA, "- silenzio massimo: 30 minuti", "- leva massima: 2"))[0]).toContain("non riconosco «- leva massima: 2»");
    expect(problemi(ritocca(REGOLE_PROVA, "- chiusura: 15:45", "- chiusura: 09:00"))).toContain("Orari: l'apertura deve venire prima della chiusura");
    expect(problemi(ritocca(REGOLE_PROVA, "- chiusura: 15:45", "- chiusura: alle quattro"))[0]).toContain("non è un'ora");
    expect(problemi(ritocca(REGOLE_PROVA, "- borsa: NYSE", "- borsa: MARTE"))[0]).toContain("non conosco la borsa «MARTE»");
    expect(problemi(ritocca(REGOLE_PROVA, "- borsa: NYSE", "- borsa: CONTINUA"))[0]).toContain("serve anche «fuso»");
    expect(problemi(ritocca(REGOLE_PROVA, "- mio fuso: Europe/Rome", "- mio fuso: Roma"))[0]).toContain("non è un fuso orario");
    expect(problemi(ritocca(REGOLE_PROVA, "- note del mattino: 09:00", "- note del mattino: 09:40"))[0]).toContain("prima dell'apertura");
  });

  test("tutti i problemi arrivano insieme, non uno alla volta", () => {
    let testo = ritocca(REGOLE_PROVA, "- stop: chiusura - 2", "- stop: boh");
    testo = ritocca(testo, "- posizioni aperte: 2", "- posizioni aperte: tante");
    testo = ritocca(testo, "- apertura: 09:35\n", "");
    expect(problemi(testo)).toHaveLength(4); // lo stop, le posizioni (scritte male, quindi mancanti) e l'apertura
  });

  test("le forme che un essere umano scrive davvero", () => {
    let testo = ritocca(REGOLE_PROVA, "- ALFA\n- BETA", "- alfa (la prima), Beta; BRK.B");
    testo = ritocca(testo, "### gradino", "### Rottura dell'apertura (ORB)\n- ingresso: chiusura > massimo_primi(15) e volume > media(volume, 20)\n- stop: minimo_primi(15)\n- importo: 1.500,50\n\n### gradino");
    testo = ritocca(testo, "- capitale simulato: 10000", "* Capitale simulato: 10.000,00 €");
    testo = ritocca(testo, "- perdita massima giorno: 150", "- Perdita massima giorno: 1,5%");
    testo = ritocca(testo, "- borsa: NYSE", "- borsa: continua\n- fuso: Etc/UTC");
    testo = ritocca(testo, "- chiusura: 15:45", "- chiusura: 15.45");
    const r = leggiRegole(testo);
    expect(r.titoli).toEqual(["ALFA", "BETA", "BRK.B"]);
    expect(r.regole.map((x) => x.nome)).toEqual(["rottura-dell-apertura-orb", "gradino"]);
    expect(r.regole[0]!.importo).toEqual({ valore: 1500.5, percento: false });
    expect(r.regole[0]!.uscita).toBeNull();
    expect(r.limiti.capitale).toBe(10000);
    expect(r.limiti.perditaGiorno).toEqual({ valore: 0.015, percento: true });
    expect(r.orari).toMatchObject({ borsa: "CONTINUA", fuso: "Etc/UTC", chiusura: 945 });
  });

  test("due regole con lo stesso nome, o una riga fuori da una regola", () => {
    expect(problemi(ritocca(REGOLE_PROVA, "- obiettivo: chiusura + 4", "- obiettivo: chiusura + 4\n### Gradino\n- ingresso: chiusura > 1\n- stop: chiusura - 1"))[0]).toContain("più di una regola «gradino»");
    expect(problemi(ritocca(REGOLE_PROVA, "### gradino", "- ingresso: chiusura > 1\n### gradino"))[0]).toContain("fuori da una regola");
  });

  test("i numeri: migliaia col punto e decimali con la virgola, mai il contrario", () => {
    expect(leggiQuantita("1.500,50")).toEqual({ valore: 1500.5, percento: false });
    expect(leggiQuantita("1500")).toEqual({ valore: 1500, percento: false });
    expect(leggiQuantita("2,5%")).toEqual({ valore: 0.025, percento: true });
    expect(leggiQuantita("0.5%")).toEqual({ valore: 0.005, percento: true });
    expect(leggiQuantita("30 minuti")).toEqual({ valore: 30, percento: false });
    expect(leggiQuantita("200 €")).toEqual({ valore: 200, percento: false });
    for (const no of ["1.000", "0", "-5", "abc", "", "10 pezzi"]) expect(typeof leggiQuantita(no)).toBe("string");
  });
});

describe("bun run regole: cosa ha capito il desk", () => {
  test("ripete titoli, regole, limiti e orari così come sono scritti, senza aggiungere niente", () => {
    const righe = riassuntoRegole(leggiRegole(REGOLE_PROVA), new Date(alle("2026-03-03", "08:00")));
    const testo = righe.join("\n");
    expect(testo).toContain("Titoli (2): ALFA, BETA");
    expect(testo).toContain("ingresso:  chiusura > prec(chiusura, 1) + 1");
    expect(testo).toContain("stop:      chiusura - 2");
    expect(testo).toContain("importo:   non indicato");
    expect(testo).toContain("costo massimo operazione:   100 ");
    expect(testo).toContain("peso massimo posizione:     20% del patrimonio");
    expect(testo).toContain("silenzio massimo:           30 minuti");
    expect(testo).toContain("apertura:         09:35");
    expect(testo).toContain("chiusura:         15:45");
    // Ogni numero del riassunto sta in REGOLE.md: qui non nasce nessun valore.
    const scritti = new Set(REGOLE_PROVA.match(/\d+/g));
    for (const riga of righe.filter((r) => !r.includes("Sul tuo orologio"))) {
      for (const n of riga.match(/\d+/g) ?? []) expect([riga, n, scritti.has(n)]).toEqual([riga, n, true]);
    }
  });

  test("gli orari sul mio orologio seguono il cambio dell'ora, e un giorno di borsa chiusa viene detto", () => {
    const il = (giorno: string) => riassuntoRegole(leggiRegole(REGOLE_PROVA), new Date(alle(giorno, "08:00"))).join("\n");
    expect(il("2026-03-03")).toContain("Sul tuo orologio (Europe/Rome), oggi: dalle 15:35 alle 21:45.");
    // tra l'8 e il 29 marzo l'America ha già l'ora legale e l'Italia no
    expect(il("2026-03-10")).toContain("Sul tuo orologio (Europe/Rome), oggi: dalle 14:35 alle 20:45.");
    expect(il("2026-03-03")).not.toContain("borsa è chiusa");
    expect(il("2026-03-07")).toContain("Oggi la borsa è chiusa (fine settimana).");
    // chi sta nello stesso fuso della borsa non ha bisogno della traduzione
    const aNewYork = riassuntoRegole(leggiRegole(ritocca(REGOLE_PROVA, "mio fuso: Europe/Rome", "mio fuso: America/New_York")), new Date(alle("2026-03-03", "08:00"))).join("\n");
    expect(aNewYork).not.toContain("Sul tuo orologio");
  });
});
