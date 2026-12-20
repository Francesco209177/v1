// La composizione storica di Londra dalle fonti ufficiali: lettura dello storico, degli avvisi e del registro delle
// imprese, ricostruzione all'indietro e file per l'audit. Solo nomi, codici e identificativi inventati.
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { componi } from "../ricerca/londra/componi.ts";
import { leggiComposizione, membriIl, seduteVerificate } from "../ricerca/londra/composizione.ts";
import { avvisi, componentiLista, listaBorsa, type Rete, revisioniTrimestrali, URL_RICERCA_NOTIZIE, URL_STORIA, urlArticolo } from "../ricerca/londra/fonti.ts";
import {
  cifraIsin,
  type EventoIndice,
  isinDaSedol,
  leggiAvviso,
  leggiRegistro,
  leggiStoria,
  membriRicostruiti,
  nomiDiOggiDaRegistro,
  paroleNome,
  ricostruisci,
  righeComposizione,
  rigaCsv,
  somiglianza,
  testoComunicato,
} from "../ricerca/londra/ricostruzione.ts";

const intestazione = ` ${"Date".padEnd(14)}${"Added".padEnd(30)}${"Deleted".padEnd(38)}Notes`;
const riga = (data: string, entra: string, esce: string, note = "") => ` ${data.padEnd(14)}${entra.padEnd(30)}${esce.padEnd(38)}${note}`.trimEnd();

describe("lo storico FTSE Russell", () => {
  test("righe su più pagine, nomi e note a capo, piede, date scritte male", () => {
    const testo = [
      "FTSE 250 – Historic Additions and Deletions, October 2099",
      "",
      intestazione,
      riga("02-Jan-20", "Alfa Holdings*", "Beta Group"),
      riga("15-Mar-20", "", "Gamma Trust", "Corporate Event – acquisition of"),
      riga("", "", "", "Gamma Trust by a buyer"),
      riga("24 Mar-25", "Delta", "-"),
      riga("", "Industries", ""),
      "",
      "FTSE Russell                                                      1 of 2",
      "Altro testo che non è una riga",
      intestazione,
      riga("01-Apr -26", "Echo Fund", "Alfa Holdings"),
      "Further information",
      riga("03-Apr-26", "Non letto", "Non letto"),
    ].join("\n");
    const s = leggiStoria(testo);
    expect(s.edizione).toBe("October 2099");
    expect(s.righe).toEqual([
      { data: "2020-01-02", entra: "Alfa Holdings", esce: "Beta Group", note: "" },
      { data: "2020-03-15", entra: null, esce: "Gamma Trust", note: "Corporate Event – acquisition of Gamma Trust by a buyer" },
      { data: "2025-03-24", entra: "Delta Industries", esce: null, note: "" },
      { data: "2026-04-01", entra: "Echo Fund", esce: "Alfa Holdings", note: "" },
    ]);
  });
});

describe("gli avvisi FTSE Russell", () => {
  test("il testo dalla pagina (stringa JavaScript) e le frasi con SEDOL e data effettiva", () => {
    const corpo =
      "RNS Number : 0000X\\r\\nFTSE Russell\\r\\n<p>Alfa Holdings (UK, B0ABCD1) will be added to the FTSE 100 Index and deleted from the FTSE 250 Index.</p>" +
      "<p>Beta Group (UK, 0123456) will be deleted from the FTSE 100 Index.</p><p>All changes effective from 08 October 2099.</p>";
    const pagina = `<html><script>var x = {\\x22body\\x22:\\x22${corpo.replace(/\//g, "\\/")}\\x22}</script></html>`;
    const t = testoComunicato(pagina);
    expect(t.startsWith("RNS Number : 0000X")).toBe(true);
    expect(t).not.toContain("\\r");
    const a = leggiAvviso(t);
    expect(a.problema).toBeNull();
    expect(a.eventi).toEqual([
      { data: "2099-10-08", indice: "FTSE100", azione: "entra", nome: "Alfa Holdings", sedol: "B0ABCD1" },
      { data: "2099-10-08", indice: "FTSE250", azione: "esce", nome: "Alfa Holdings", sedol: "B0ABCD1" },
      { data: "2099-10-08", indice: "FTSE100", azione: "esce", nome: "Beta Group", sedol: "0123456" },
    ]);
  });

  test("due date effettive nello stesso avviso: non si legge", () => {
    const a = leggiAvviso("Alfa (UK, B0ABCD1) will be added to the FTSE 250 Index.\nAll changes effective from 08 October 2099.\nOther changes effective from 09 October 2099.");
    expect(a.eventi).toEqual([]);
    expect(a.problema).toBe("più date effettive nello stesso comunicato");
  });

  test("lo stesso titolo in più avvisi: vale il più recente; solo FTSE Russell e solo FTSE 100 e 250", async () => {
    const cartella = mkdtempSync(join(tmpdir(), "londra-avvisi-"));
    const notizie = [
      { announcementId: "c3", releasedUTC: "2099-10-05T07:00:00Z", companyName: "FTSE Russell", headline: "Alfa - Update", indexCodes: ["MCX"], path: "/news/c3" },
      { announcementId: "c2", releasedUTC: "2099-10-02T07:00:00Z", companyName: "Altra società", headline: "Risultati", indexCodes: ["MCX"], path: "/news/c2" },
      { announcementId: "c1", releasedUTC: "2099-10-01T07:00:00Z", companyName: "FTSE Russell", headline: "Alfa", indexCodes: ["MCX"], path: "/news/c1" },
      { announcementId: "c0", releasedUTC: "2099-08-01T07:00:00Z", companyName: "FTSE Russell", headline: "Vecchio", indexCodes: ["MCX"], path: "/news/c0" },
    ];
    const articolo = (data: string) => `x RNS Number : 1\\nAlfa (UK, B0ABCD1) will be deleted from the FTSE 250 Index.\\nAll changes effective from ${data}.`;
    const chiesti: string[] = [];
    const rete: Rete = async (u, o) => {
      chiesti.push(u);
      const testo =
        u === URL_RICERCA_NOTIZIE ? JSON.stringify({ Data: JSON.parse(o!.corpo!).startRow === 0 ? notizie : [] }) : u === urlArticolo("/news/c1") ? articolo("08 October 2099") : u === urlArticolo("/news/c3") ? articolo("12 October 2099") : "";
      return { stato: testo ? 200 : 404, corpo: new TextEncoder().encode(testo) };
    };
    const a = await avvisi(cartella, rete, "2099-09-01", "2099-12-31", 0);
    expect(a.letti).toBe(2);
    expect(a.eventi.map((e) => [e.data, e.indice, e.azione, e.sedol, e.fonte])).toEqual([["2099-10-12", "FTSE250", "esce", "B0ABCD1", "comunicato"]]);
    expect(chiesti.filter((u) => u.includes("/news/c2") || u.includes("/news/c0"))).toEqual([]);
    // la seconda volta gli articoli si leggono dal PC
    chiesti.length = 0;
    await avvisi(cartella, rete, "2099-09-01", "2099-12-31", 0);
    expect(chiesti.filter((u) => u !== URL_RICERCA_NOTIZIE)).toEqual([]);
  });
});

describe("i nomi", () => {
  test("parole che contano, P.L.C., N.V., sinonimi", () => {
    expect(paroleNome("Alfa (John) Holdings P.L.C.")).toEqual(["john", "alfa", "holdings"]);
    expect(paroleNome("Beta Intl Inv Trusts N.V.")).toEqual(["beta", "international", "investment", "trust"]);
    expect(paroleNome("Gamma (rank 322) Group plc")).toEqual(["gamma", "group"]);
  });

  test("la linea C non è la linea ordinaria; un nome contenuto nell'altro conta almeno 0,8", () => {
    expect(somiglianza(paroleNome("Alfa Space Fund"), paroleNome("Alfa Space Fund C"))).toBe(0);
    expect(somiglianza(paroleNome("Alfa Space Fund C"), paroleNome("Alfa Space Fund Plc C"))).toBe(1);
    expect(somiglianza(paroleNome("Morello"), paroleNome("Morello (Wx) Markets"))).toBeGreaterThanOrEqual(0.8);
    expect(somiglianza(paroleNome("Morello (Wx) Markets"), paroleNome("Morello"))).toBeGreaterThanOrEqual(0.8);
  });

  test("cifra di controllo dell'ISIN e ISIN possibili di un SEDOL", () => {
    expect(cifraIsin("XS00ABCDEF1")).toBe(0);
    expect(cifraIsin("GB00QQQQQQ1")).toBe(7);
    expect(isinDaSedol("0123456")[0]).toBe("GB0001234565");
    expect(isinDaSedol("0123456")).toHaveLength(5);
  });
});

describe("il registro delle imprese", () => {
  const pagina = `
<script id="hit-template" type="text/html"><li class="type-company"><a href="{{url}}">{{{title}}}</a>{{#snippet}}Matching previous names:<br/><span>{{{ snippet }}}</span>{{/snippet}}</li></script>
<li class="type-company"><h3><a class="govuk-link" href="/company/00000001" title="View company">
  NUOVO NOME PLC
</a></h3><p class="meta crumbtrail inset">Matching previous names: <br/><span>VECCHIO NOME P.L.C. · NOME DI MEZZO PLC</span></p>
<p class="meta crumbtrail"> 00000001 - Incorporated on 1 January 1990 </p></li>
<li class="type-company"><h3><a class="govuk-link" href="/company/00000002">VECCHIO NOME SERVICES LIMITED</a></h3>
<p class="meta crumbtrail"> 00000002 - Dissolved on 1 January 2000 </p></li>
<li class="type-company"><h3><a class="govuk-link" href="/company/00000003">ALTRA LIMITED</a></h3><p class="meta crumbtrail inset">Matching previous names: <br/><span>VECCHIO NOME UK LIMITED</span></p></li>`;

  test("i risultati, senza il modello della pagina", () => {
    const r = leggiRegistro(pagina);
    expect(r).toEqual([
      { nome: "NUOVO NOME PLC", precedenti: ["VECCHIO NOME P.L.C.", "NOME DI MEZZO PLC"], cessata: false },
      { nome: "VECCHIO NOME SERVICES LIMITED", precedenti: [], cessata: true },
      { nome: "ALTRA LIMITED", precedenti: ["VECCHIO NOME UK LIMITED"], cessata: false },
    ]);
  });

  test("i nomi di oggi e intermedi di chi era una PLC con quel nome", () => {
    expect(nomiDiOggiDaRegistro("Vecchio Nome", leggiRegistro(pagina))).toEqual(["NUOVO NOME PLC", "NOME DI MEZZO PLC"]);
    expect(nomiDiOggiDaRegistro("Sconosciuto", leggiRegistro(pagina))).toEqual([]);
  });
});

describe("la ricostruzione all'indietro", () => {
  const ancora = {
    FTSE100: [
      { nome: "Alfa Holdings", isin: "XS0000000011", sedol: null, tidm: "ALF" },
      { nome: "Bravo Group", isin: "XS0000000022", sedol: null, tidm: "BRV" },
      { nome: "Golf Trust", isin: null, sedol: null, tidm: "GLF" },
    ],
    FTSE250: [
      { nome: "Charlie Mining", isin: "XS0000000033", sedol: null, tidm: "CHL" },
      { nome: "Delta Industries", isin: "XS0000000044", sedol: null, tidm: "DLT" },
    ],
  };
  const ev = (data: string, indice: "FTSE100" | "FTSE250", azione: "entra" | "esce", nome: string, r?: number): EventoIndice => ({ data, indice, azione, nome, sedol: null, fonte: "storia", url: `storico-${indice}`, riga: r });
  const eventi: EventoIndice[] = [
    ev("2099-03-20", "FTSE100", "entra", "Bravo Group", 1),
    ev("2099-03-20", "FTSE100", "esce", "Echo Plc", 1),
    // la stessa riga scritta due volte
    ev("2099-03-20", "FTSE100", "entra", "Bravo Group", 2),
    ev("2099-03-20", "FTSE100", "esce", "Echo Plc", 2),
    // colonne scambiate: Charlie è entrato, Foxtrot è uscito
    ev("2099-02-10", "FTSE250", "entra", "Foxtrot", 3),
    ev("2099-02-10", "FTSE250", "esce", "Charlie Mining", 3),
    // un nome di prima di Delta
    ev("2099-01-05", "FTSE250", "entra", "Vecchia Delta", 4),
    // Golf passa al FTSE 100: lo storico del FTSE 250 non scrive l'uscita
    ev("2099-04-01", "FTSE100", "entra", "Golf Trust", 5),
    ev("2098-06-01", "FTSE250", "entra", "Golf Trust", 6),
  ];
  const r = ricostruisci(ancora, "2099-06-30", eventi, { nomiDiOggi: (n) => (n === "Vecchia Delta" ? ["DELTA INDUSTRIES PLC"] : []) });
  const nomi = (indice: "FTSE100" | "FTSE250", g: string) =>
    membriRicostruiti(r, indice, g)
      .map((id) => r.titoli[id]!.nomi[0])
      .sort();

  test("membri giorno per giorno", () => {
    expect(nomi("FTSE100", "2099-06-30")).toEqual(["Alfa Holdings", "Bravo Group", "Golf Trust"]);
    expect(nomi("FTSE100", "2099-03-25")).toEqual(["Alfa Holdings", "Bravo Group"]);
    expect(nomi("FTSE100", "2099-03-19")).toEqual(["Alfa Holdings", "Echo Plc"]);
    expect(nomi("FTSE250", "2099-03-25")).toEqual(["Charlie Mining", "Delta Industries", "Golf Trust"]);
    expect(nomi("FTSE250", "2099-02-09")).toEqual(["Delta Industries", "Foxtrot", "Golf Trust"]);
    expect(nomi("FTSE250", "2099-01-04")).toEqual(["Foxtrot", "Golf Trust"]);
    expect(nomi("FTSE250", "2098-05-31")).toEqual(["Foxtrot"]);
  });

  test("le correzioni, con il motivo, e nessuna anomalia", () => {
    expect(r.anomalie).toEqual([]);
    expect(r.correzioni.map((c) => `${c.data} ${c.indice} ${c.tipo}`).sort()).toEqual([
      "2099-01-05 FTSE250 nome di prima",
      "2099-02-10 FTSE250 colonne scambiate",
      "2099-03-20 FTSE100 riga ripetuta",
      "2099-03-20 FTSE100 riga ripetuta",
      "2099-04-01 FTSE250 uscita dedotta dall'altro indice",
    ]);
  });

  test("i file per l'audit si rileggono uguali (chi non ha ISIN né codice resta col nome)", () => {
    const f = righeComposizione(r, "2099-01-01", "2099-06-30", { periodi: "fonte di prova" });
    const dir = mkdtempSync(join(tmpdir(), "londra-ric-"));
    const scrivi = (nome: string, intestazione: string, righe: string[][]) => writeFileSync(join(dir, nome), `${[intestazione, ...righe.map(rigaCsv)].join("\n")}\n`);
    scrivi("iniziale.csv", "indice,data,isin,ticker,nome,fonte", f.iniziale);
    scrivi("variazioni.csv", "data_effettiva,indice,azione,isin,ticker,nome,fonte", f.variazioni);
    scrivi("collegamenti.csv", "data,da_isin,da_ticker,a_isin,a_ticker,fonte", f.collegamenti);
    scrivi("periodi.csv", "indice,dal,al,fonte", f.periodi);
    const c = leggiComposizione(dir, null, "2099-06-30");
    expect(c.problemi).toEqual([]);
    for (const g of ["2099-01-04", "2099-02-09", "2099-03-19", "2099-03-25", "2099-06-30"])
      for (const indice of ["FTSE100", "FTSE250"] as const) expect(membriIl(c, indice, g).length).toBe(membriRicostruiti(r, indice, g).length);
    // Foxtrot non ha né ISIN né codice: resta col nome
    expect([...c.membri.FTSE250.keys()].some((k) => k === "N:foxtrot")).toBe(true);
    expect(f.periodi).toEqual([
      ["FTSE100", "2099-01-01", "2099-06-30", "fonte di prova"],
      ["FTSE250", "2099-01-01", "2099-06-30", "fonte di prova"],
    ]);
  });
});

describe("le fonti sul PC", () => {
  test("le revisioni trimestrali: il lunedì dopo il terzo venerdì", () => {
    expect(revisioniTrimestrali("2026-01-01", "2026-12-31")).toEqual(["2026-03-23", "2026-06-22", "2026-09-21", "2026-12-21"]);
    expect(revisioniTrimestrali("2026-10-01", "2026-12-20")).toEqual([]);
  });

  test("la lista della Borsa: niente prezzi, linea C distinta", () => {
    const c = componentiLista({
      Data: [
        { issuerName: "Alfa Space Fund Plc", name: "Alfa Space Fund Plc ORD 1P", isinCode: "xs0000000011", sedol: "b000001", tidm: "asf", price: 123 },
        { issuerName: "Alfa Space Fund Plc", name: "Alfa Space Fund Plc CONV C SHS", isinCode: "XS0000000022", sedol: "B000002", tidm: "ASFC", price: 99 },
        { issuerName: "Bravo Plc", name: "Bravo Plc ORD", isinCode: "", sedol: null, tidm: "BRV" },
      ],
    });
    expect(c).toEqual([
      { nome: "Alfa Space Fund Plc", isin: "XS0000000011", sedol: "B000001", tidm: "ASF" },
      { nome: "Alfa Space Fund Plc C", isin: "XS0000000022", sedol: "B000002", tidm: "ASFC" },
      { nome: "Bravo Plc", isin: null, sedol: null, tidm: "BRV" },
    ]);
  });

  test("la lista di partenza: si salva quella di oggi; dopo una revisione si usa quella salvata prima", async () => {
    const cartella = mkdtempSync(join(tmpdir(), "londra-lista-"));
    const lista = (n: number) => JSON.stringify({ Data: Array.from({ length: n }, (_, i) => ({ issuerName: `Titolo ${i}`, name: `Titolo ${i} ORD`, isinCode: "", sedol: "", tidm: `T${i}` })) });
    let richieste = 0;
    const rete: Rete = async (u) => {
      richieste++;
      return { stato: 200, corpo: new TextEncoder().encode(lista(u.includes("UKX") ? 100 : 250)) };
    };
    const a = await listaBorsa(cartella, rete, "2026-12-20", "2026-10-01", 0);
    expect(a.data).toBe("2026-12-20");
    expect(a.componenti.FTSE100).toHaveLength(100);
    expect(richieste).toBe(2);
    const b = await listaBorsa(cartella, rete, "2026-12-22", "2026-10-01", 0);
    expect(b.data).toBe("2026-12-20");
    expect(richieste).toBe(2);
    const vuota = mkdtempSync(join(tmpdir(), "londra-lista-"));
    await expect(listaBorsa(vuota, rete, "2026-12-22", "2026-10-01", 0)).rejects.toThrow("revisione trimestrale del 2026-12-21");
    const corta: Rete = async () => ({ stato: 200, corpo: new TextEncoder().encode(lista(10)) });
    await expect(listaBorsa(mkdtempSync(join(tmpdir(), "londra-lista-")), corta, "2026-12-20", "2026-10-01", 0)).rejects.toThrow("non è completa");
  });

  test("dall'inizio alla fine: storico, lista, avvisi → file dell'audit, sedute verificate", async () => {
    const cartella = mkdtempSync(join(tmpdir(), "londra-componi-"));
    // FTSE 100: oggi «Titolo 1…99» e «Riserva 60»; ogni giorno dal 2 marzo 2025 «Riserva n» ha preso il posto di «Riserva n-1».
    const giorno = (n: number) => new Date(Date.UTC(2025, 2, 1 + n)).toISOString().slice(0, 10);
    const breve = (g: string) => {
      const [a, m, d] = g.split("-");
      return `${d}-${["Jan", "Feb", "Mar", "Apr", "May", "Jun"][Number(m) - 1]}-${a!.slice(2)}`;
    };
    const storico = (titolo: string, prefisso: string, primo: string) =>
      [
        `${titolo} – Historic Additions and Deletions, May 2025`,
        intestazione,
        ...Array.from({ length: 60 }, (_, i) => riga(breve(giorno(i + 1)), `${prefisso} ${i + 1}`, i === 0 ? primo : `${prefisso} ${i}`)),
        "Further information",
      ].join("\n");
    const testi: Record<string, string> = {
      "ftse-100-constituent-history.txt": storico("FTSE 100", "Riserva", "Titolo 100"),
      "ftse-250-constituent-history.txt": storico("FTSE 250", "Scorta", "Fondo 250"),
    };
    const lista = (prefisso: string, n: number, ultimo: string) =>
      JSON.stringify({ Data: [...Array.from({ length: n - 1 }, (_, i) => `${prefisso} ${i + 1}`), ultimo].map((nome, i) => ({ issuerName: nome, name: `${nome} ORD`, isinCode: `XS${String(i).padStart(9, "0")}${prefisso === "Titolo" ? 1 : 2}`, sedol: "", tidm: "" })) });
    const rete: Rete = async (u, o) => {
      const t =
        u === URL_STORIA.FTSE100 || u === URL_STORIA.FTSE250
          ? "%PDF-1.4 finto"
          : u.includes("UKX")
            ? lista("Titolo", 100, "Riserva 60")
            : u.includes("MCX")
              ? lista("Fondo", 250, "Scorta 60")
              : u === URL_RICERCA_NOTIZIE && o?.metodo === "POST"
                ? JSON.stringify({ Data: [] })
                : "";
      return { stato: t ? 200 : 404, corpo: new TextEncoder().encode(t) };
    };
    const righe: string[] = [];
    const e = await componi({
      cartella,
      rete,
      simboli: [],
      adesso: new Date("2025-05-15T10:00:00Z"),
      oggi: "2025-05-15",
      inizio: "2025-01-01",
      di: (x) => righe.push(x),
      pausaMs: 0,
      leggiPdf: (pdf, txt) => writeFileSync(txt, testi[txt.split("/").at(-1)!]!),
    });
    expect(e.dataLista).toBe("2025-05-15");
    expect(e.ricostruzione.anomalie).toEqual([]);
    expect(righe.join("\n")).toContain("Sedute fuori tolleranza (lacune): FTSE 100 0, FTSE 250 0");
    expect(existsSync(join(cartella, "ricostruzione.txt"))).toBe(true);
    const c = leggiComposizione(join(cartella, "composizione"), null, "2025-05-15");
    expect(c.problemi).toEqual([]);
    expect(membriIl(c, "FTSE100", "2025-01-02")).toHaveLength(100);
    expect(membriIl(c, "FTSE250", "2025-04-15")).toHaveLength(250);
    expect(seduteVerificate(c, "FTSE100", "2025-01-02", "2025-05-14").lacune).toEqual([]);
    // sullo schermo solo conteggi: nessun nome di titolo
    expect(righe.join("\n")).not.toMatch(/Titolo \d|Riserva \d|Fondo \d|Scorta \d/);
    // i file hanno la fonte di ogni riga
    const variazioni = readFileSync(join(cartella, "composizione", "variazioni.csv"), "utf8").trim().split("\n");
    expect(variazioni).toHaveLength(1 + 2 * 60 * 2);
    expect(variazioni.slice(1).every((r) => r.includes("constituent-history.pdf"))).toBe(true);
  });
});
