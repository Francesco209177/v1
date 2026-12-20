// L'audit di copertura di Londra, con dati finti: codici, ISIN e prezzi qui sono inventati.
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { aggiornaSimboli, barreA, calcolaCopertura, classifica, COLONNE, csv, deskAccesi, indicizza, INIZIO, leggiSimboli, mezzanotteLondra, type Riga, tuttiIPezziMancanti } from "../ricerca/londra/audit.ts";
import { aperta, astaEdsp, corta, minutiAttesi, scadenzaDelMese, sedute, ultimaSedutaPrima } from "../ricerca/londra/calendario.ts";
import { codiceEodhd, leggiComposizione, leggiCsv, type SimboliLondra, seduteVerificate } from "../ricerca/londra/composizione.ts";
import { chiediPezzo, deskInSeduta, type Grezze, leggiGrezze, pezziInCache, pezziMancanti, riservaPerIDesk, salvaFallito, salvaPezzo, scaricaPezzi } from "../ricerca/londra/scarico.ts";
import { cartellaNuova } from "./aiuti.ts";

const isin = (i: number) => `XS${String(i).padStart(9, "0")}0`;
const tick = (i: number) => `Q${i}`;

describe("il calendario di Londra", () => {
  test("festività, fine settimana e sedute corte", () => {
    expect(aperta("2022-09-19")).toBe(false); // funerale della regina
    expect(aperta("2023-05-08")).toBe(false); // incoronazione
    expect(aperta("2024-03-30")).toBe(false); // sabato
    expect(aperta("2024-03-28")).toBe(true);
    expect(corta("2024-12-24")).toBe(true);
    expect(corta("2024-12-31")).toBe(true);
    expect(corta("2024-12-23")).toBe(false);
    // il 24 e il 31 dicembre 2022 sono sabato: il venerdì prima (ipotesi, scritta nelle note)
    expect(corta("2022-12-23")).toBe(true);
    expect(corta("2022-12-30")).toBe(true);
    expect(ultimaSedutaPrima("2026-12-28")).toBe("2026-12-24");
  });

  test("minuti del continuo attesi, senza le aste programmate", () => {
    expect(minutiAttesi("2024-01-10", "FTSE100").length).toBe(240 + 268);
    expect(minutiAttesi("2024-12-24", "FTSE100").length).toBe(240 + 28);
    expect(minutiAttesi("2024-01-10", "FTSE100")).not.toContain(12 * 60);
    expect(minutiAttesi("2024-01-10", "FTSE100")).not.toContain(16 * 60 + 30);
    // asta EDSP del terzo venerdì: FTSE 100 ogni mese, FTSE 250 solo a marzo, giugno, settembre e dicembre
    expect(astaEdsp("2024-01-19", "FTSE100")).toBe(true);
    expect(astaEdsp("2024-01-19", "FTSE250")).toBe(false);
    expect(astaEdsp("2024-03-15", "FTSE250")).toBe(true);
    expect(minutiAttesi("2024-01-19", "FTSE100").length).toBe(508 - 5);
    expect(minutiAttesi("2024-01-19", "FTSE250").length).toBe(508);
    // terzo venerdì chiuso (venerdì santo 2025): il giorno di borsa prima
    expect(scadenzaDelMese(2025, 4)).toBe("2025-04-17");
    expect(minutiAttesi("2024-03-30", "FTSE100")).toEqual([]);
  });

  test("la mezzanotte di Londra con l'ora legale, e il giorno di una barra", () => {
    expect(mezzanotteLondra("2020-01-06") * 60_000).toBe(Date.parse("2020-01-06T00:00:00Z"));
    expect(mezzanotteLondra("2020-07-01") * 60_000).toBe(Date.parse("2020-06-30T23:00:00Z"));
    // una barra alle 07:00 UTC d'estate è alle 08:00 di Londra, del giorno giusto
    const ix = indicizza([{ t: [Date.parse("2020-07-01T07:00:00Z") / 1000], o: [1], h: [1], l: [1], c: [1], v: [1] }]);
    expect(ix.giorni.get("2020-07-01")).toEqual({ n: 1, ultimo: 480 });
  });
});

describe("la composizione dai file", () => {
  test("CSV con virgolette, BOM e a capo di Windows; codici nella forma di EODHD", () => {
    expect(leggiCsv('\uFEFFa,b\r\n"x, y",2\r\n')).toEqual([{ a: "x, y", b: "2" }]);
    expect(codiceEodhd("ABC.A")).toBe("ABC-A");
    expect(codiceEodhd("xyz.")).toBe("XYZ");
    expect(codiceEodhd("DEF.L")).toBe("DEF");
    expect(codiceEodhd("ABC.LSE")).toBe("ABC");
  });

  test("cambi di ISIN collegati, lacune e tolleranza", () => {
    const dir = cartellaNuova();
    const righe = Array.from({ length: 100 }, (_, i) => `FTSE100,2020-01-02,${isin(i)},${tick(i)},Società ${i},avviso finto`);
    writeFileSync(join(dir, "iniziale.csv"), `indice,data,isin,ticker,nome,fonte\n${righe.join("\n")}\n`);
    writeFileSync(
      join(dir, "variazioni.csv"),
      ["data_effettiva,indice,azione,isin,ticker,nome,fonte", `2020-01-07,FTSE100,esce,${isin(6)},${tick(6)},x,f`, `2020-01-07,FTSE100,entra,${isin(906)},${tick(906)},x,f`, `2020-01-09,FTSE100,esce,${isin(7)},${tick(7)},x,f`].join("\n"),
    );
    writeFileSync(join(dir, "collegamenti.csv"), `data,da_isin,da_ticker,a_isin,a_ticker,fonte\n2020-01-07,${isin(6)},${tick(6)},${isin(906)},${tick(906)},f\n`);
    const c = leggiComposizione(dir, null, "2020-01-10");
    expect(c.problemi).toEqual(["FTSE250: manca la composizione iniziale, quindi nessun periodo è documentato"]);
    // il cambio di ISIN è lo stesso titolo, senza interruzione, con i due codici
    const id6 = [...c.membri.FTSE100.keys()].find((id) => c.codici.get(id)?.has(tick(906)))!;
    expect(c.membri.FTSE100.get(id6)).toEqual([{ dal: "2020-01-02", al: null }]);
    expect([...c.codici.get(id6)!].sort()).toEqual([tick(6), tick(906)].sort());
    // 99 membri dal 9 gennaio: ancora dentro la tolleranza; FTSE 250 senza composizione = lacuna
    const v = seduteVerificate(c, "FTSE100", INIZIO, "2020-01-10");
    expect(v.verificate.size).toBe(sedute("2020-01-02", "2020-01-10").length);
    const v250 = seduteVerificate(c, "FTSE250", INIZIO, "2020-01-10");
    expect(v250.verificate.size).toBe(0);
    expect(v250.lacune).toEqual(["FTSE250: dal 2020-01-02 al 2020-01-10 (7 sedute) — composizione non documentata"]);
    // con un periodo documentato più corto, il resto è una lacuna
    writeFileSync(join(dir, "periodi.csv"), "indice,dal,al,fonte\nFTSE100,2020-01-02,2020-01-07,f\n");
    const corto = seduteVerificate(leggiComposizione(dir, null, "2020-01-10"), "FTSE100", INIZIO, "2020-01-10");
    expect(corto.verificate.size).toBe(4);
    expect(corto.lacune[0]).toContain("dal 2020-01-08 al 2020-01-10 (3 sedute)");
  });
});

describe("lo scaricamento", () => {
  test("i pezzi mancanti stanno sulla griglia di 118 giorni e saltano quello che c'è già", () => {
    const p = pezziMancanti("AAA", [{ dal: "2020-03-01", al: "2020-09-01" }], [{ dal: "2020-04-28", al: "2020-06-01" }]);
    expect(p).toEqual([
      { codice: "AAA", dal: "2020-03-01", al: "2020-04-28" },
      { codice: "AAA", dal: "2020-06-01", al: "2020-08-24" },
      { codice: "AAA", dal: "2020-08-24", al: "2020-09-01" },
    ]);
    for (const x of p) expect((Date.parse(x.al) - Date.parse(x.dal)) / 86_400_000).toBeLessThanOrEqual(118);
  });

  test("la risposta si legge senza perdere niente: doppioni e valori vuoti restano", () => {
    const corpo = JSON.stringify([
      { timestamp: 60, open: 1, high: 2, low: 1, close: 2, volume: 5 },
      { timestamp: 60, open: 1, high: 2, low: 1, close: 2, volume: 5 },
      { timestamp: 120, open: null, high: 2, low: 1, close: 2, volume: 5 },
      { datetime: "senza timestamp" },
    ]);
    const r = leggiGrezze(corpo)!;
    expect(r.barre.t).toEqual([60, 60, 120]);
    expect(r.barre.o).toEqual([1, 1, null]);
    expect(r.illeggibili).toBe(1);
    expect(leggiGrezze("non json")).toBeNull();
  });

  test("risposte della fonte: barre, vuota, fallita, quota finita; la chiave non finisce nei motivi", async () => {
    const p = { codice: "AAA", dal: "2020-06-01", al: "2020-06-03" };
    const adesso = () => new Date("2026-01-01T00:00:00Z");
    const con = (stato: number, corpo: string) => chiediPezzo("CHIAVE-SEGRETA-123", async () => ({ stato, corpo }), p, adesso);
    const vuota = await con(200, "[]");
    expect(vuota.tipo === "riuscita" && vuota.pezzo.esito).toBe("vuoto");
    expect((await con(402, "")).tipo).toBe("quota-finita");
    for (const [stato, corpo] of [[404, ""], [500, ""], [200, "{"], [403, ""]] as const) {
      const r = await con(stato, corpo);
      expect(r.tipo).toBe("fallita");
      expect(JSON.stringify(r)).not.toContain("CHIAVE-SEGRETA");
    }
    let chiesto = "";
    await chiediPezzo("K", async (u) => ((chiesto = u), { stato: 200, corpo: "[]" }), p, adesso);
    // dall'inizio del 1° giugno (01:00 di Londra d'estate = 23:00 UTC del giorno prima) a un secondo prima del 3
    expect(chiesto).toContain(`from=${Date.parse("2020-05-31T23:00:00Z") / 1000}`);
    expect(chiesto).toContain(`to=${Date.parse("2020-06-02T23:00:00Z") / 1000 - 1}`);
    expect(chiesto).toContain("interval=1m");
  });

  test("le richieste dei desk accesi hanno la precedenza", async () => {
    const milano = { titoli: 40, fuso: "Europe/Rome", apertura: 540, chiusura: 1050 };
    const nasdaq = { titoli: 100, fuso: "America/New_York", apertura: 570, chiusura: 960 };
    // un lunedì alle 06:00 UTC: restano tutte le sedute di Milano e del Nasdaq
    const lunedi = new Date("2026-03-02T06:00:00Z");
    expect(riservaPerIDesk([milano, nasdaq], lunedi, 0)).toBe(Math.ceil((40 * 510 + 100 * 390) * 1.25));
    // di sabato non serve niente, oltre al margine
    expect(riservaPerIDesk([milano, nasdaq], new Date("2026-03-07T12:00:00Z"))).toBe(3000);
    expect(deskInSeduta([milano], new Date("2026-03-02T10:00:00Z"))).toBe(true);
    expect(deskInSeduta([milano], new Date("2026-03-07T10:00:00Z"))).toBe(false);

    const cartella = cartellaNuova();
    const pezzi = Array.from({ length: 10 }, (_, i) => ({ codice: `C${i}`, dal: "2020-06-01", al: "2020-06-02" }));
    let minuti = 0;
    const fonte = (usate: number, limite = 100_000) => async (u: string) => {
      if (u.includes("/api/user")) return { stato: 200, corpo: JSON.stringify({ apiRequests: usate + minuti * 5, dailyRateLimit: limite, extraLimit: 0 }) };
      minuti++;
      return { stato: 200, corpo: "[]" };
    };
    // quota quasi finita per la riserva dei desk: non scarica niente
    const fermo = await scaricaPezzi({ chiave: "K", scarica: fonte(100_000 - 70_000), cartella, pezzi, desk: [milano, nasdaq], adesso: () => lunedi, aspetta: async () => {} });
    expect(fermo.riusciti).toBe(0);
    expect(fermo.rimandati).toBe(10);
    expect(fermo.motivoStop).toContain("ai desk accesi");
    // di sabato scarica tutto
    const tutto = await scaricaPezzi({ chiave: "K", scarica: fonte(0), cartella, pezzi, desk: [milano, nasdaq], adesso: () => new Date("2026-03-07T12:00:00Z"), aspetta: async () => {} });
    expect(tutto).toEqual({ riusciti: 10, conBarre: 0, falliti: 0, rimandati: 0, motivoStop: null });
    // la fonte dice che la quota è finita: si ferma e lascia il resto
    let n = 0;
    const finita = await scaricaPezzi({
      chiave: "K",
      scarica: async (u) => (u.includes("/api/user") ? { stato: 200, corpo: '{"apiRequests":0,"dailyRateLimit":100000}' } : ++n > 2 ? { stato: 402, corpo: "" } : { stato: 200, corpo: "[]" }),
      cartella: cartellaNuova(),
      pezzi,
      desk: [],
      adesso: () => new Date("2026-03-07T12:00:00Z"),
      aspetta: async () => {},
    });
    expect(finita.motivoStop).toContain("finite");
    expect(finita.riusciti).toBe(2);
    expect(finita.rimandati).toBe(8);
  });

  test("i desk si leggono dalle loro regole; se una non si legge, si suppone il caso largo", () => {
    const progetto = cartellaNuova();
    copyFileSync(join(import.meta.dir, "fixtures", "REGOLE.prova.md"), join(progetto, "REGOLE.md"));
    writeFileSync(join(progetto, "REGOLE.nasdaq.md"), "rotte");
    const { desk, avvisi } = deskAccesi(progetto);
    expect(desk).toEqual([
      { titoli: 2, fuso: "America/New_York", apertura: 9 * 60 + 35, chiusura: 15 * 60 + 45 },
      { titoli: 120, fuso: "America/New_York", apertura: 570, chiusura: 960 },
    ]);
    expect(avvisi).toEqual(["REGOLE.nasdaq.md non si legge: per la quota suppongo un desk largo."]);
  });

  test("l'elenco dei simboli si tiene una settimana", async () => {
    const cartella = cartellaNuova();
    let chiamate = 0;
    const scarica = async (u: string) => {
      chiamate++;
      return { stato: 200, corpo: JSON.stringify(u.includes("delisted") ? [{ Code: "OLD", Isin: isin(1) }] : [{ Code: "new", Isin: "" }, { Name: "senza codice" }]) };
    };
    await aggiornaSimboli(cartella, "K", scarica, new Date("2026-01-01T00:00:00Z"));
    expect(leggiSimboli(cartella)).toMatchObject({ attivi: [{ codice: "NEW", isin: null }], delistati: [{ codice: "OLD", isin: isin(1) }] });
    await aggiornaSimboli(cartella, "K", scarica, new Date("2026-01-05T00:00:00Z"));
    expect(chiamate).toBe(2);
  });
});

describe("un minuto", () => {
  const b = (o: number | null, h: number | null, l: number | null, c: number | null, v: number | null) => ({ o, h, l, c, v });
  test("valido, a volume zero, invalido, discordante, assente", () => {
    expect(classifica([])).toBe("assente");
    expect(classifica([b(10, 11, 9, 10, 5)])).toBe("valido");
    expect(classifica([b(10, 11, 9, 10, 5), b(10, 11, 9, 10, 5)])).toBe("valido");
    expect(classifica([b(10, 11, 9, 10, 5), b(10, 11, 9, 10, 6)])).toBe("invalido");
    expect(classifica([b(10, 11, 9, 10, 0)])).toBe("volume_zero");
    expect(classifica([b(10, 9, 11, 10, 5)])).toBe("invalido");
    expect(classifica([b(12, 11, 9, 10, 5)])).toBe("invalido");
    expect(classifica([b(null, 11, 9, 10, 5)])).toBe("invalido");
    expect(classifica([b(10, 11, 9, 10, null)])).toBe("invalido");
    expect(classifica([b(0, 0, 0, 0, 5)])).toBe("invalido");
  });
});

// ───────────────────────────── l'audit intero, su una settimana finta

const FINE = "2020-01-10";
const GIORNI = sedute("2020-01-02", FINE);

function barreDi(giorni: string[], scarto = 0, cambia?: (g: string, m: number, i: number) => { o: number | null; h: number | null; l: number | null; c: number | null; v: number | null }[] | null): Grezze {
  const x: Grezze = { t: [], o: [], h: [], l: [], c: [], v: [] };
  for (const g of giorni) {
    const base = mezzanotteLondra(g);
    minutiAttesi(g, "FTSE100").forEach((m, i) => {
      const righe = cambia ? cambia(g, m, i) : [{ o: 100, h: 101, l: 99, c: 100.5, v: 10 }];
      for (const r of righe ?? []) {
        x.t.push((base + m + scarto) * 60);
        x.o.push(r.o);
        x.h.push(r.h);
        x.l.push(r.l);
        x.c.push(r.c);
        x.v.push(r.v);
      }
    });
  }
  return x;
}

const pezzo = (codice: string, barre: Grezze, dal = "2020-01-01", al = "2020-01-11") => ({ codice, dal, al, esito: barre.t.length ? ("barre" as const) : ("vuoto" as const), illeggibili: 0, barre });

function preparaAudit(scarto = 0) {
  const cartella = cartellaNuova();
  const dir = join(cartella, "composizione");
  mkdirSync(dir, { recursive: true });
  const righe = Array.from({ length: 100 }, (_, i) => `FTSE100,2020-01-02,${isin(i)},${tick(i)},Società ${i},avviso finto`);
  writeFileSync(join(dir, "iniziale.csv"), `indice,data,isin,ticker,nome,fonte\n${righe.join("\n")}\n`);
  // il titolo 99 esce l'8 gennaio ed entra il 100; il 5 cambia ticker il 7 (stesso ISIN)
  writeFileSync(join(dir, "variazioni.csv"), `data_effettiva,indice,azione,isin,ticker,nome,fonte\n2020-01-08,FTSE100,esce,${isin(99)},${tick(99)},x,f\n2020-01-08,FTSE100,entra,${isin(100)},${tick(100)},x,f\n`);
  writeFileSync(join(dir, "collegamenti.csv"), `data,da_isin,da_ticker,a_isin,a_ticker,fonte\n2020-01-07,${isin(5)},${tick(5)},${isin(5)},Q5N,f\n`);
  // il titolo 0 è sospeso il 3 gennaio dalle 10:00 alle 11:00 (UTC = Londra d'inverno)
  writeFileSync(join(dir, "sospensioni.csv"), `isin,ticker,dal_utc,al_utc,fonte\n${isin(0)},${tick(0)},2020-01-03T10:00,2020-01-03T11:00,f\n`);
  const simboli: SimboliLondra = {
    attivi: [...Array.from({ length: 101 }, (_, i) => i).filter((i) => i !== 99 && i !== 5).map((i) => ({ codice: tick(i), isin: isin(i) })), { codice: "Q5N", isin: isin(5) }],
    delistati: [{ codice: tick(99), isin: isin(99) }],
  };
  // 0: tutto valido; 1: risposta valida senza barre; 2: un giorno misto; 3: richiesta fallita; 5: due codici; 99: uscito
  salvaPezzo(cartella, pezzo(tick(0), barreDi(GIORNI, scarto)));
  salvaPezzo(cartella, pezzo(tick(1), barreDi([])));
  salvaPezzo(
    cartella,
    pezzo(
      tick(2),
      barreDi(["2020-01-02"], scarto, (_g, _m, i) => {
        const buona = { o: 100, h: 101, l: 99, c: 100.5, v: 10 };
        if (i < 3) return [buona, buona]; // doppioni identici: un minuto valido
        if (i < 410) return [buona]; // 410 su 508: coperta all'80%, non al 90%
        if (i < 440) return [{ ...buona, v: 0 }];
        if (i < 450) return [{ ...buona, h: 98 }];
        if (i < 455) return [buona, { ...buona, c: 100.25 }]; // doppioni discordanti
        return null;
      }),
    ),
  );
  salvaFallito(cartella, { codice: tick(3), dal: "2020-01-01", al: "2020-01-11", motivo: "risposta 500", stato: 500, quando: "2026-01-01T00:00:00Z" });
  salvaPezzo(cartella, pezzo(tick(5), barreDi(GIORNI.filter((g) => g < "2020-01-07"), scarto)));
  salvaPezzo(cartella, pezzo("Q5N", barreDi(GIORNI.filter((g) => g >= "2020-01-07"), scarto)));
  // il 99 ha barre anche dopo l'uscita: non devono contare
  salvaPezzo(cartella, pezzo(tick(99), barreDi(GIORNI, scarto)));
  const composizione = leggiComposizione(dir, simboli, FINE);
  return { cartella, composizione, simboli };
}

const riga = (righe: Riga[], indice: string, tipo: string, gruppo: string) => righe.find((r) => r.anno === "2020" && r.indice === indice && r.tipo_seduta === tipo && r.gruppo === gruppo)!;

describe("la tabella copertura", () => {
  const a = preparaAudit();
  const r = calcolaCopertura({ ...a, fine: FINE });

  test("colonne esatte, una riga per anno, indice, tipo di seduta e gruppo", () => {
    expect(csv(r.righe).split("\n")[0]).toBe(COLONNE.join(","));
    expect(COLONNE).toHaveLength(24);
    expect(r.righe).toHaveLength(1 * 2 * 2 * 3);
    expect(a.composizione.problemi).toEqual(["FTSE250: manca la composizione iniziale, quindi nessun periodo è documentato"]);
  });

  test("i conti di FTSE 100, tutti i titoli", () => {
    expect(r.convenzione).toBe("inizio");
    const t = riga(r.righe, "FTSE 100", "standard", "tutti");
    const validi = 7 * 508 - 60 + 410 + 7 * 508 + 4 * 508;
    expect(t).toEqual({
      anno: "2020",
      indice: "FTSE 100",
      tipo_seduta: "standard",
      gruppo: "tutti",
      sedute_LSE_previste: "7",
      sedute_con_composizione_verificata: "7",
      sedute_con_almeno_una_barra_valida: "7",
      titoli_attesi: "101",
      titoli_con_almeno_una_barra_valida: "4",
      titoli_delistati_attesi: "1",
      titoli_delistati_con_almeno_una_barra_valida: "1",
      titolo_sedute_attese: "700",
      titolo_sedute_coperte_80: "19",
      copertura_titolo_sedute_80_pct: ((100 * 19) / 700).toFixed(2),
      // il titolo 0 nel giorno della sospensione ha 448 minuti validi su 508: coperto all'80%, non al 90%
      titolo_sedute_coperte_90: "17",
      copertura_titolo_sedute_90_pct: ((100 * 17) / 700).toFixed(2),
      minuti_attesi: String(700 * 508),
      minuti_validi: String(validi),
      copertura_minuti_pct: ((100 * validi) / (700 * 508)).toFixed(2),
      minuti_assenti: String(7 * 508 + 53 + 6 * 508),
      minuti_volume_zero: "30",
      minuti_invalidi_o_discordanti: "15",
      minuti_sospensione_confermata: "60",
      richieste_dati_fallite: "1",
    });
  });

  test("gruppi: chi è uscito conta solo nei giorni da membro; i gruppi si sovrappongono", () => {
    const u = riga(r.righe, "FTSE 100", "standard", "usciti");
    expect([u.titoli_attesi, u.titolo_sedute_attese, u.minuti_validi, u.copertura_titolo_sedute_90_pct, u.titoli_delistati_attesi]).toEqual(["1", "4", String(4 * 508), "100.00", "1"]);
    const d = riga(r.righe, "FTSE 100", "standard", "ancora_nell_indice");
    expect([d.titoli_attesi, d.titolo_sedute_attese, d.titoli_delistati_attesi]).toEqual(["100", "696", "0"]);
  });

  test("ND dove il denominatore è zero o la composizione non è documentata", () => {
    const f = riga(r.righe, "FTSE 250", "standard", "tutti");
    expect(f.sedute_LSE_previste).toBe("7");
    expect(f.sedute_con_composizione_verificata).toBe("0");
    for (const c of COLONNE.slice(6)) expect(f[c]).toBe("ND");
    const c = riga(r.righe, "FTSE 100", "corta", "tutti");
    expect([c.sedute_LSE_previste, c.titoli_attesi, c.copertura_minuti_pct]).toEqual(["0", "ND", "ND"]);
    // senza sospensioni.csv e senza elenco dei simboli: ND anche quelle colonne
    const senza = preparaAudit();
    const comp = { ...senza.composizione, sospensioni: null };
    const t = riga(calcolaCopertura({ cartella: senza.cartella, composizione: comp, simboli: null, fine: FINE }).righe, "FTSE 100", "standard", "tutti");
    expect([t.minuti_sospensione_confermata, t.titoli_delistati_attesi, t.titoli_delistati_con_almeno_una_barra_valida]).toEqual(["ND", "ND", "ND"]);
  });

  test("note: lacune, lettura del timestamp, ipotesi; mai ticker, ISIN o prezzi", () => {
    const testo = r.note.join("\n");
    expect(testo).toContain("Lacuna di composizione, FTSE 250: dal 2020-01-02 al 2020-01-10");
    expect(testo).toContain("indica l'inizio del minuto");
    expect(testo).toContain("Titolo-sedute non ancora scaricate: 661");
    expect(testo).toContain("richieste fallite: 7");
    const tutto = `${testo}\n${csv(r.righe)}`;
    expect(tutto).not.toMatch(/Q\d|XS\d|100\.5|100\.25/);
  });

  test("note: le titolo-sedute di chi non ha un codice non si dicono «da scaricare»", () => {
    // il titolo 4 non ha barre: senza codice, le sue sedute passano da «non ancora scaricate» a «non si possono scaricare»
    const codici = new Map([...a.composizione.codici].map(([id, c]) => [id, c.has(tick(4)) ? new Set<string>() : c]));
    const note = calcolaCopertura({ ...a, composizione: { ...a.composizione, codici }, fine: FINE }).note.join("\n");
    const daScaricare = Number(/Titolo-sedute non ancora scaricate: (\d+)/.exec(note)?.[1]);
    const senza = /Titoli senza un codice[^:]*: 1 \((\d+) titolo-sedute: non si possono scaricare/.exec(note);
    expect(senza).not.toBeNull();
    expect(Number(senza![1])).toBeGreaterThan(0);
    expect(daScaricare + Number(senza![1])).toBe(661);
  });

  test("timestamp alla fine del minuto: lo riconosce e conta gli stessi minuti", () => {
    const fine = preparaAudit(1);
    const x = calcolaCopertura({ ...fine, fine: FINE });
    expect(x.convenzione).toBe("fine");
    expect(riga(x.righe, "FTSE 100", "standard", "tutti").minuti_validi).toBe(riga(r.righe, "FTSE 100", "standard", "tutti").minuti_validi);
    expect(x.note.join("\n")).toContain("indica la fine del minuto");
  });

  test("da scaricare restano solo i pezzi che mancano, nei giorni da membro", () => {
    const mancanti = tuttiIPezziMancanti(a.cartella, a.composizione, FINE);
    const codici = new Set(mancanti.map((p) => p.codice));
    expect(codici.has(tick(0))).toBe(false);
    expect(codici.has(tick(3))).toBe(true); // fallita: si riprova
    expect(codici.has(tick(50))).toBe(true);
    // il 99 è già tutto in cache; il 100 entra l'8 gennaio
    expect(mancanti.find((p) => p.codice === tick(100))).toEqual({ codice: tick(100), dal: "2020-01-08", al: "2020-01-11" });
    expect(pezziInCache(a.cartella, tick(3)).falliti).toHaveLength(1);
  });

  test("le barre di un minuto si trovano dal minuto UTC", () => {
    const ix = indicizza([barreDi(["2020-01-02"])]);
    expect(barreA(ix, mezzanotteLondra("2020-01-02") + 480)).toHaveLength(1);
    expect(barreA(ix, mezzanotteLondra("2020-01-02") + 720)).toHaveLength(0);
  });
});
