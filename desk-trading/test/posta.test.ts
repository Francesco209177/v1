// L'email del sito: come è fatta, cosa si dice col server, e che la password non esce mai.
import { describe, expect, test } from "bun:test";
import { componiEmail, difettoPasswordApp, ErrorePosta, indirizzoEmail, intestazione, type Linea, mandaEmail, type Posta, Postino, passwordApp, risposta, serverDi } from "../src/posta.ts";

const PASSWORD = "abcdefghijklmnop";
const POSTA: Posta = { server: "smtp.gmail.com", porta: 465, da: "mittente@gmail.com", a: "arrivo@example.org", password: PASSWORD };
const INIZIO = Date.UTC(2026, 11, 14, 14, 0);

const RISPOSTE: Record<string, string[]> = {
  EHLO: ["250-smtp.finto al servizio", "250-SIZE 35882577", "250-AUTH LOGIN PLAIN XOAUTH2", "250 SMTPUTF8"],
  AUTH: ["235 2.7.0 Accepted"],
  MAIL: ["250 2.1.0 OK"],
  RCPT: ["250 2.1.5 OK"],
  DATA: ["354 Go ahead"],
  CORPO: ["250 2.0.0 OK"],
  QUIT: ["221 2.0.0 closing connection"],
};

/** Un server della posta finto: risponde a ogni comando come Gmail, o come gli si dice. Ogni connessione comincia col saluto. */
function serverFinto(diverse: Record<string, string[]> = {}) {
  const scritti: string[] = [];
  const coda: string[] = [];
  let chiusa = false;
  const linea: Linea = {
    async riga() {
      if (!coda.length) throw new ErrorePosta("il server della posta ha chiuso la connessione");
      return coda.shift()!;
    },
    scrivi(testo) {
      scritti.push(testo);
      const verbo = /^(EHLO|AUTH|MAIL|RCPT|DATA|QUIT)\b/.exec(testo)?.[1] ?? "CORPO";
      coda.push(...(diverse[verbo] ?? RISPOSTE[verbo]!));
    },
    chiudi() {
      chiusa = true;
    },
  };
  const apri = async () => {
    coda.splice(0, coda.length, "220 smtp.finto ESMTP pronto");
    chiusa = false;
    return linea;
  };
  return { apri, scritti, chiusa: () => chiusa };
}

const decodifica = (base64: string) => Buffer.from(base64.replace(/\s/g, ""), "base64").toString("utf8");
const parole = (intestazione: string) =>
  intestazione
    .split("\r\n ")
    .map((p) => decodifica(/^=\?UTF-8\?B\?(.*)\?=$/.exec(p)![1]!))
    .join("");

describe("L'email", () => {
  test("gli indirizzi: puliti, e si manda solo da Gmail", () => {
    expect(indirizzoEmail("  Nome.Cognome@Gmail.com ")).toBe("nome.cognome@gmail.com");
    expect(indirizzoEmail("mailto:a@b.it")).toBe("a@b.it");
    expect(indirizzoEmail("senza-chiocciola")).toBeNull();
    expect(indirizzoEmail("a@b.it\r\nBcc: x@y.z")).toBeNull();
    expect(indirizzoEmail("a b@c.it")).toBeNull();
    expect(indirizzoEmail(undefined)).toBeNull();
    expect(serverDi("x@gmail.com")).toEqual({ server: "smtp.gmail.com", porta: 465 });
    expect(serverDi("x@googlemail.com")).toEqual({ server: "smtp.gmail.com", porta: 465 });
    expect(serverDi("x@libero.it")).toBeNull();
  });

  test("le intestazioni con emoji o accenti si codificano a pezzi corti, e si rileggono uguali", () => {
    expect(intestazione("Prova dal sito")).toBe("Prova dal sito");
    const lunga = "🔑 Link del sito dei risultati: è già l'ora — ancora più lunga perché così va spezzata";
    const scritta = intestazione(lunga);
    for (const pezzo of scritta.split("\r\n ")) expect(pezzo.length).toBeLessThanOrEqual(75);
    expect(scritta.split("\r\n ").length).toBeGreaterThan(1);
    expect(parole(scritta)).toBe(lunga);
  });

  test("com'è fatta: righe con CRLF, testo e pulsante, e la conversazione del giorno", () => {
    const testo = "Link nuovo, vale fino alle 15:17:\nhttps://utente.github.io/risultati/#" + "A".repeat(22);
    const email = componiEmail(POSTA, { oggetto: "🔑 Link del sito dei risultati", testo, html: "<p>ciao</p>", id: "<1.desk-sito@gmail.com>", radice: "<0.desk-sito@gmail.com>", data: INIZIO });
    expect(email).not.toMatch(/[^\r]\n/);
    const [testa, ...resto] = email.split("\r\n\r\n");
    expect(testa).toContain("From: Sito dei risultati <mittente@gmail.com>");
    expect(testa).toContain("To: <arrivo@example.org>");
    expect(testa).toContain("Date: Mon, 14 Dec 2026 14:00:00 +0000");
    expect(testa).toContain("Message-ID: <1.desk-sito@gmail.com>");
    expect(testa).toContain("In-Reply-To: <0.desk-sito@gmail.com>");
    expect(testa).toContain("References: <0.desk-sito@gmail.com>");
    expect(parole(/Subject: (.*(?:\r\n .*)*)/.exec(testa!)![1]!)).toBe("🔑 Link del sito dei risultati");
    expect(testa).toContain("multipart/alternative");
    // il testo e il pulsante si rileggono com'erano
    const corpo = resto.join("\r\n\r\n");
    const parti = corpo.split(/--desk-[A-Za-z0-9]+(?:--)?/).filter((p) => p.includes("base64"));
    expect(parti).toHaveLength(2);
    expect(decodifica(parti[0]!.split("\r\n\r\n")[1]!)).toBe(testo.replace(/\n/g, "\r\n"));
    expect(decodifica(parti[1]!.split("\r\n\r\n")[1]!)).toBe("<p>ciao</p>");
    // senza radice niente conversazione; senza html solo testo
    const sola = componiEmail(POSTA, { oggetto: "Prova", testo: "ok", id: "<2@x>", data: INIZIO });
    expect(sola).not.toContain("References");
    expect(sola).not.toContain("multipart");
    expect(sola).toContain("Subject: Prova");
  });

  test("le risposte su più righe del server si leggono intere", async () => {
    const righe = ["250-uno", "250-due", "250 tre", "354"];
    const l: Linea = { riga: async () => righe.shift()!, scrivi() {}, chiudi() {} };
    expect(await risposta(l)).toEqual({ codice: 250, testo: "uno\ndue\ntre" });
    expect(await risposta(l)).toEqual({ codice: 354, testo: "" });
    const strana: Linea = { riga: async () => "ciao", scrivi() {}, chiudi() {} };
    await expect(risposta(strana)).rejects.toThrow("in modo strano");
  });
});

describe("La consegna", () => {
  test("entra con la password per le app, consegna l'email e saluta", async () => {
    const s = serverFinto();
    await mandaEmail(POSTA, { oggetto: "Prova", testo: ".comincia col punto\nfine", id: "<1@x>", data: INIZIO }, s.apri);
    const comandi = s.scritti.map((t) => t.split(" ")[0]!.split(":")[0]!.trim());
    expect(comandi).toEqual(["EHLO", "AUTH", "MAIL", "RCPT", "DATA", "From", "QUIT"]);
    expect(s.scritti[1]).toBe(`AUTH PLAIN ${Buffer.from(`\0mittente@gmail.com\0${PASSWORD}`).toString("base64")}\r\n`);
    expect(s.scritti[2]).toBe("MAIL FROM:<mittente@gmail.com>\r\n");
    expect(s.scritti[3]).toBe("RCPT TO:<arrivo@example.org>\r\n");
    expect(s.scritti[5]!.endsWith("\r\n.\r\n")).toBe(true);
    expect(s.chiusa()).toBe(true);
  });

  test("se Google non accetta la password lo dice in italiano, e la password non compare da nessuna parte", async () => {
    for (const [codice, parola] of [
      ["535", "non accetta la password per le app"],
      ["534", "non la password normale"],
    ] as const) {
      const s = serverFinto({ AUTH: [`${codice}-5.7.8 Username and Password not accepted.`, `${codice} 5.7.8 https://support.google.com/mail/?p=BadCredentials`] });
      const errore = await mandaEmail(POSTA, { oggetto: "x", testo: "x", id: "<1@x>", data: INIZIO }, s.apri).catch((e: unknown) => e);
      expect(errore).toBeInstanceOf(ErrorePosta);
      expect((errore as ErrorePosta).message).toContain(parola);
      expect((errore as ErrorePosta).message).not.toContain(PASSWORD);
      expect((errore as ErrorePosta).message).not.toContain("support.google");
      // dopo il no non si va avanti, e la connessione si chiude
      expect(s.scritti.some((t) => t.startsWith("MAIL"))).toBe(false);
      expect(s.chiusa()).toBe(true);
    }
  });

  test("gli altri no: occupato, indirizzo rifiutato, email rifiutata, server muto", async () => {
    const prova = async (diverse: Record<string, string[]>) => ((await mandaEmail(POSTA, { oggetto: "x", testo: "x", id: "<1@x>", data: INIZIO }, serverFinto(diverse).apri).catch((e: unknown) => e)) as Error).message;
    expect(await prova({ MAIL: ["421 4.7.0 Try again later"] })).toContain("occupato");
    expect(await prova({ RCPT: ["550 5.1.1 No such user"] })).toContain("indirizzo che riceve");
    expect(await prova({ CORPO: ["550 5.4.5 Daily sending quota exceeded"] })).toContain("limite di email del giorno");
    expect(await prova({ EHLO: [] })).toContain("chiuso la connessione");
    const giu = await mandaEmail(POSTA, { oggetto: "x", testo: "x", id: "<1@x>", data: INIZIO }, async () => {
      throw new ErrorePosta("il server della posta (smtp.gmail.com) non si raggiunge: c'è la rete?");
    }).catch((e: unknown) => e);
    expect((giu as Error).message).toContain("non si raggiunge");
  });

  test("il postino: senza email preparata non manda; le email dello stesso giorno stanno in una conversazione", async () => {
    let adesso = INIZIO;
    let posta: Posta | null = null;
    const s = serverFinto();
    const postino = new Postino(() => posta, "Europe/Rome", () => adesso, s.apri);
    expect(await postino.manda("x", "x")).toBe(false);
    expect(s.scritti).toHaveLength(0);
    posta = POSTA;
    const intestazioni = async () => {
      const prima = s.scritti.length;
      expect(await postino.manda("🔑 Link", "testo", "<p>testo</p>")).toBe(true);
      return s.scritti.slice(prima).find((t) => t.startsWith("From"))!.split("\r\n\r\n")[0]!;
    };
    const uno = await intestazioni();
    expect(uno).not.toContain("References");
    const radice = /Message-ID: (<[^>]+>)/.exec(uno)![1]!;
    expect(radice).toMatch(/^<[0-9a-f]{24}\.desk-sito@gmail\.com>$/);
    adesso += 15 * 60_000;
    const due = await intestazioni();
    expect(due).toContain(`References: ${radice}`);
    expect(/Message-ID: (<[^>]+>)/.exec(due)![1]).not.toBe(radice);
    // il giorno dopo, conversazione nuova
    adesso += 24 * 60 * 60_000;
    const domani = await intestazioni();
    expect(domani).not.toContain("References");
  });
});

describe("La password per le app", () => {
  test("contano le 16 lettere: spazi, trattini, virgolette e segni invisibili della copia si buttano", () => {
    const incolla = "(come si incolla)";
    for (const buona of ["abcd efgh ijkl mnop", " ABCD EFGH IJKL MNOP \n", "abcd\u00a0efgh\u00a0ijkl\u00a0mnop", "abcd\u200befgh\u200bijkl\u200bmnop", "«abcd-efgh-ijkl-mnop».", "\x1b[200~abcd efgh ijkl mnop\x1b[201~", "abcdefghijklmnop"]) {
      expect(difettoPasswordApp(buona, incolla)).toBeNull();
      expect(passwordApp(buona)).toBe(PASSWORD);
    }
  });

  test("dice cosa è arrivato al posto suo, senza mostrarlo", () => {
    const incolla = "(come si incolla)";
    expect(difettoPasswordApp("", incolla)).toContain("Non è arrivato niente");
    expect(difettoPasswordApp("\x16", incolla)).toContain("Ctrl+V");
    const normale = difettoPasswordApp("MiaPassword2026!x", incolla)!;
    expect(normale).toContain("ha dei numeri");
    expect(normale).toContain("password normale");
    expect(normale).not.toContain("MiaPassword");
    const pezzo = difettoPasswordApp("abcd", incolla)!;
    expect(pezzo).toContain("Sono arrivate 4 lettere invece di 16");
    expect(pezzo).toContain("trascinando il mouse");
    expect(pezzo).not.toContain("abcd");
    expect(difettoPasswordApp("Password per le app: abcd efgh ijkl mnop", incolla)).toContain("dell'altro testo");
    expect(difettoPasswordApp("!!!", incolla)).toContain("nessuna lettera");
  });
});
