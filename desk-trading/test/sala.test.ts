// La sala operativa: legge registro, stato e barre, non scrive niente e non può dare ordini.
import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ambienteDi, dirBarreOggi, dirEventi, fileStato } from "../src/percorsi.ts";
import { leggiEventi } from "../src/registro.ts";
import { leggiRegole } from "../src/regole.ts";
import { riproduci } from "../src/replay.ts";
import { type GiornataSala, type Indice, ospiteLocale, Sala, servitore } from "../src/web.ts";
import { alle, banco, cartellaNuova, GIORNO, procedi, proposta, REGOLE_PROVA, salvaGiornata, SORGENTI } from "./aiuti.ts";

const COPIONE = {
  ALFA: { "09:40": 102, "10:00": 104, "10:10": 106 },
  BETA: { "11:00": 102, "11:30": 99.5, "14:00": 101.6 },
};

/** Una giornata rigiocata in una casa nuova, e la sala che la guarda. */
async function giornataRigiocata() {
  const casa = cartellaNuova();
  const cartellaBarre = join(casa, "barre");
  salvaGiornata(cartellaBarre, GIORNO, COPIONE);
  const ambiente = ambienteDi("replay", "", casa);
  await riproduci({ giorno: GIORNO, regole: leggiRegole(REGOLE_PROVA), cartellaBarre, ambiente });
  return { casa, cartellaBarre, ambiente, sala: new Sala(casa, cartellaBarre) };
}

/** Tutti i file sotto una cartella, con dimensione e ora dell'ultima scrittura. */
function fotografia(cartella: string): string[] {
  const righe: string[] = [];
  const visita = (dir: string) => {
    for (const voce of readdirSync(dir, { withFileTypes: true })) {
      const percorso = join(dir, voce.name);
      if (voce.isDirectory()) {
        righe.push(`${percorso}/`);
        visita(percorso);
      } else {
        const s = statSync(percorso);
        righe.push(`${percorso} ${s.size} ${s.mtimeMs}`);
      }
    }
  };
  visita(cartella);
  return righe.sort();
}

const chiedi = (rispondi: (r: Request) => Response, percorso: string, opzioni: RequestInit & { host?: string } = {}) =>
  rispondi(new Request(`http://localhost:4173${percorso}`, { ...opzioni, headers: { host: opzioni.host ?? "localhost:4173" } }));

describe("La sala operativa legge il registro", () => {
  test("l'indice elenca le giornate che ci sono, divise per ambito", async () => {
    const { sala } = await giornataRigiocata();
    const indice = sala.indice();
    expect(indice.ambiti.map((a) => a.id)).toEqual(["vivo", "automatica", "replay", "storico", "sera", "addestramento-gestore", "addestramento-regole"]);
    expect(indice.ambiti.filter((a) => a.dalVivo).map((a) => a.id)).toEqual(["vivo", "automatica"]);
    expect(indice.ambiti.find((a) => a.id === "replay")!.giorni).toEqual([GIORNO]);
    expect(indice.ambiti.find((a) => a.id === "vivo")!.giorni).toEqual([]);
  });

  test("una giornata arriva con eventi, barre al minuto, titoli e orari", async () => {
    const { sala, ambiente } = await giornataRigiocata();
    const g = sala.giornata("replay", GIORNO)!;
    const nelRegistro = leggiEventi(dirEventi(ambiente), GIORNO);
    expect(g.totale).toBe(nelRegistro.length);
    expect(g.eventi).toEqual(nelRegistro);
    expect(g.titoli).toEqual(["ALFA", "BETA"]);
    expect(g).toMatchObject({ ambito: "replay", giorno: GIORNO, fuso: "America/New_York", apertura: "09:35", chiusura: "15:45", stato: null });
    // 09:30–15:59, una barra al minuto: [inizio, apertura, massimo, minimo, chiusura, volume]
    expect(g.barre.ALFA).toHaveLength(390);
    expect(g.barre.BETA).toHaveLength(390);
    const alle0940 = g.barre.ALFA!.find((b) => b[4] === 102)!;
    expect(alle0940).toEqual([alle0940[0]!, 102, 102, 102, 102, 1000]);
    expect(g.barre.ALFA!.every((b, i, tutte) => i === 0 || b[0]! - tutte[i - 1]![0]! === 60_000)).toBe(true);
  });

  test("con «da» arrivano solo gli eventi nuovi: così la pagina si aggiorna senza rileggere tutto", async () => {
    const { sala } = await giornataRigiocata();
    const tutta = sala.giornata("replay", GIORNO)!;
    const coda = sala.giornata("replay", GIORNO, tutta.totale - 3)!;
    expect(coda.totale).toBe(tutta.totale);
    expect(coda.eventi).toEqual(tutta.eventi.slice(-3));
    expect(sala.giornata("replay", GIORNO, tutta.totale)!.eventi).toEqual([]);
  });

  test("ambito inventato, giorno scritto male o giornata che non c'è: niente dati, nessun errore", async () => {
    const { sala } = await giornataRigiocata();
    expect(sala.giornata("broker", GIORNO)).toBeNull();
    expect(sala.giornata("replay", "../../etc")).toBeNull();
    expect(sala.giornata("replay", "2026-3-3")).toBeNull();
    expect(sala.giornata("replay", "2020-01-02")).toMatchObject({ totale: 0, eventi: [], titoli: [], barre: {}, fuso: "UTC" });
  });

  test("dal vivo le barre sono quelle di oggi salvate dal desk, e lo stato dice se è fermo o in pausa", async () => {
    const casa = cartellaNuova();
    const b = banco({ casa, salvaBarreIn: join(casa, "barre-salvate") });
    await b.desk.avvia();
    await proposta(b);
    await procedi(b);
    b.tg.scrivi("/stop");
    await b.desk.ricevi();

    const sala = new Sala(b.casa, join(casa, "barre-salvate"));
    expect(sala.indice().ambiti.find((a) => a.id === "vivo")!.giorni).toEqual([GIORNO]);
    const g = sala.giornata("vivo", GIORNO)!;
    expect(g.stato).toEqual({ fermo: true, inPausa: false, bloccati: [] });
    expect(g.titoli).toEqual(["ALFA", "BETA"]);
    expect(g.barre.ALFA!.at(-1)).toEqual([b.ts("09:40"), 102, 102, 102, 102, 1000]);
    expect(g.eventi.some((e) => e.ruolo === "esecutore" && e.tipo === "registrata")).toBe(true);
    // Le barre di oggi valgono solo per oggi: di un altro giorno non ne racconta di inventate.
    expect(sala.giornata("vivo", "2026-03-02")!.barre).toEqual({});
  });

  test("la prova automatica si vede come il vivo: barre di oggi e stato dalla sua cartella, senza toccare quelle del desk", async () => {
    const casa = cartellaNuova();
    const prova = ambienteDi("replay", "automatica", casa);
    mkdirSync(dirEventi(prova), { recursive: true });
    mkdirSync(dirBarreOggi(prova), { recursive: true });
    const eventi = [
      { ts: new Date(alle(GIORNO, "09:30")).toISOString(), ruolo: "sistema", tipo: "giornata", testo: "inizio", dati: { fuso: "America/New_York", apertura: "09:35", chiusura: "15:45", titoli: ["ALFA"] } },
      { ts: new Date(alle(GIORNO, "09:41")).toISOString(), ruolo: "tecnico", tipo: "segnale", titolo: "ALFA", testo: "x", dati: {} },
    ];
    writeFileSync(join(dirEventi(prova), `${GIORNO}.jsonl`), eventi.map((e) => JSON.stringify(e)).join("\n") + "\n");
    const barra = { t: alle(GIORNO, "09:40"), o: 102, h: 102, l: 102, c: 102, v: 1000 };
    writeFileSync(join(dirBarreOggi(prova), "ALFA.json"), JSON.stringify({ titolo: "ALFA", giorno: GIORNO, barre: [barra] }));
    writeFileSync(fileStato(prova), JSON.stringify({ fermo: false, inPausa: true }));

    const sala = new Sala(casa, join(casa, "barre"));
    const indice = sala.indice();
    expect(indice.ambiti.find((a) => a.id === "automatica")!.giorni).toEqual([GIORNO]);
    expect(indice.ambiti.find((a) => a.id === "vivo")!.giorni).toEqual([]);
    const g = sala.giornata("automatica", GIORNO)!;
    expect(g).toMatchObject({ totale: 2, titoli: ["ALFA"], fuso: "America/New_York", stato: { fermo: false, inPausa: true, bloccati: [] } });
    expect(g.barre.ALFA).toEqual([[barra.t, 102, 102, 102, 102, 1000]]);
    // Le giornate rigiocate restano fotografie: niente barre di oggi e niente stato.
    expect(sala.giornata("storico", GIORNO)).toMatchObject({ totale: 0, stato: null, barre: {} });
  });

  test("il desk spento o mai acceso non dà errori: liste vuote, e l'ultima fotografia se c'è", async () => {
    const vuota = new Sala(cartellaNuova(), join(cartellaNuova(), "barre"));
    expect(vuota.indice().ambiti.every((a) => a.giorni.length === 0)).toBe(true);
    expect(vuota.giornata("vivo", GIORNO)).toMatchObject({ totale: 0, eventi: [], barre: {}, stato: null });

    // Uno stato e una barra scritti a metà (il Mac spento nel momento sbagliato) non rompono la pagina.
    const { casa, sala } = await giornataRigiocata();
    const vivo = ambienteDi("vivo", "", casa);
    mkdirSync(dirBarreOggi(vivo), { recursive: true });
    mkdirSync(dirEventi(vivo), { recursive: true });
    writeFileSync(fileStato(vivo), '{"fermo": tr');
    writeFileSync(join(dirBarreOggi(vivo), "ALFA.json"), '{"giorno": "2026');
    writeFileSync(join(dirEventi(vivo), `${GIORNO}.jsonl`), `${JSON.stringify({ ts: "2026-03-03T14:41:00.000Z", ruolo: "tecnico", tipo: "segnale", titolo: "ALFA", testo: "x", dati: {} })}\n{"ts": "2026-03-03T14:4`);
    const g = sala.giornata("vivo", GIORNO)!;
    expect(g).toMatchObject({ totale: 1, stato: null, titoli: ["ALFA"] });
    expect(g.barre.ALFA).toHaveLength(390); // quelle salvate in dati/barre
  });
});

describe("La sala operativa si può solo guardare", () => {
  test("la pagina e i dati rispondono solo a GET, con le testate che chiudono verso l'esterno", async () => {
    const { sala } = await giornataRigiocata();
    const rispondi = servitore(sala);

    const pagina = chiedi(rispondi, "/");
    expect(pagina.status).toBe(200);
    expect(pagina.headers.get("content-type")).toContain("text/html");
    expect(await pagina.text()).toContain("Sala operativa");
    const csp = pagina.headers.get("content-security-policy")!;
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("connect-src 'self'");
    expect(csp).toContain("form-action 'none'");
    expect(pagina.headers.get("cache-control")).toBe("no-store");

    const indice = (await chiedi(rispondi, "/api/indice").json()) as Indice;
    expect(indice.ambiti.find((a) => a.id === "replay")!.giorni).toEqual([GIORNO]);
    const giornata = (await chiedi(rispondi, `/api/giornata?ambito=replay&giorno=${GIORNO}`).json()) as GiornataSala;
    expect(giornata.totale).toBeGreaterThan(40);
    expect(Object.keys(giornata.barre)).toEqual(["ALFA", "BETA"]);
    const nuovi = (await chiedi(rispondi, `/api/giornata?ambito=replay&giorno=${GIORNO}&da=${giornata.totale - 2}`).json()) as GiornataSala;
    expect(nuovi.eventi).toHaveLength(2);
  });

  test("ogni verbo che non sia leggere è rifiutato: da qui non parte nessun comando", async () => {
    const { sala } = await giornataRigiocata();
    const rispondi = servitore(sala);
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      for (const percorso of ["/", "/api/indice", `/api/giornata?ambito=replay&giorno=${GIORNO}`, "/api/stop", "/api/tocco"]) {
        expect(chiedi(rispondi, percorso, { method, body: method === "DELETE" ? undefined : '{"comando":"/stop"}' }).status).toBe(405);
      }
    }
    // E non esiste nessun indirizzo che somigli a un ordine.
    for (const percorso of ["/api/stop", "/api/tocco", "/api/registra", "/api/riprendi", "/sala.html", "/api/"]) expect(chiedi(rispondi, percorso).status).toBe(404);
  });

  test("richieste sbagliate: 400, senza uscire dalle cartelle del desk", async () => {
    const { sala } = await giornataRigiocata();
    const rispondi = servitore(sala);
    const sbagliate = [
      "/api/giornata",
      `/api/giornata?ambito=broker&giorno=${GIORNO}`,
      "/api/giornata?ambito=replay&giorno=..%2F..%2Fetc%2Fpasswd",
      `/api/giornata?ambito=..%2Fvivo&giorno=${GIORNO}`,
      `/api/giornata?ambito=replay&giorno=${GIORNO}&da=-1`,
      `/api/giornata?ambito=replay&giorno=${GIORNO}&da=1.5`,
      `/api/giornata?ambito=replay&giorno=${GIORNO}&da=tutto`,
    ];
    for (const percorso of sbagliate) expect(chiedi(rispondi, percorso).status).toBe(400);
  });

  test("solo sulla rete locale: un nome di fuori non riceve niente", async () => {
    const { sala } = await giornataRigiocata();
    const rispondi = servitore(sala);
    for (const host of ["esempio.com", "sala.esempio.com:4173", "8.8.8.8:4173", "172.32.0.1", "localhost.esempio.com", ""]) {
      const r = chiedi(rispondi, "/api/indice", { host });
      expect(r.status).toBe(403);
      expect(await r.text()).not.toContain(GIORNO);
    }
    for (const host of ["localhost:4173", "127.0.0.1:4173", "[::1]:4173", "192.168.1.20:4173", "10.0.0.7", "172.16.4.2:80", "172.31.255.1", "mac-di-casa.local:4173"]) expect(ospiteLocale(host)).toBe(true);
    for (const host of [null, "", "esempio.com", "192.168.1.20.esempio.com", "1921681.20", "172.15.0.1", "11.0.0.1", "local", "127.esempio.com"]) expect(ospiteLocale(host)).toBe(false);
  });

  test("non scrive niente: dopo cento richieste ogni file è identico a prima", async () => {
    const { casa, sala } = await giornataRigiocata();
    const rispondi = servitore(sala);
    const prima = fotografia(casa);
    for (let i = 0; i < 20; i++) {
      chiedi(rispondi, "/");
      chiedi(rispondi, "/api/indice");
      chiedi(rispondi, `/api/giornata?ambito=replay&giorno=${GIORNO}`);
      chiedi(rispondi, `/api/giornata?ambito=vivo&giorno=${GIORNO}`);
      chiedi(rispondi, "/api/giornata?ambito=addestramento-gestore&giorno=2031-01-01", { method: "POST", body: "x" });
    }
    expect(fotografia(casa)).toEqual(prima);
  });

  test("nel codice della sala non c'è niente che scriva o che parli col desk", () => {
    const servizio = readFileSync(join(SORGENTI, "web.ts"), "utf8");
    for (const vietato of ["writeFile", "appendFile", "mkdir", "rmSync", "renameSync", "unlink", "esecutore", "telegram", "desk.ts", "segreti"]) expect(servizio).not.toContain(vietato);
    const pagina = readFileSync(join(SORGENTI, "sala.html"), "utf8");
    // La pagina sa solo leggere: nessun POST, nessun modulo, nessuna risorsa presa da fuori.
    for (const vietato of ['method: "POST"', "method:", "<form", "XMLHttpRequest", "WebSocket", "sendBeacon", "innerHTML", "document.write", "eval(", "https://", "//cdn"]) expect(pagina).not.toContain(vietato);
    expect(pagina.match(/fetch\(/g)).toHaveLength(1);
    expect(pagina).toContain("SIMULAZIONE");
  });
});
