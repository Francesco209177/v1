// Dal vivo su Linux: il servizio che parte da solo, il computer tenuto sveglio solo quando serve, un desk solo anche dopo un riavvio.
import { describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { leggiRegole } from "../src/regole.ts";
import { accendi, type Eseguito, fileUnita, type Sistema, spegni, stato, testoUnita } from "../src/servizio.ts";
import { type Blocco, daTenereSveglio, Sveglio } from "../src/sveglio.ts";
import { prendiLucchetto } from "../src/vivo.ts";
import { alle, cartellaNuova, GIORNO, REGOLE_PROVA, ritocca } from "./aiuti.ts";

describe("Un desk solo, anche dopo un riavvio del computer", () => {
  const partitoAlle = (pid: number) => Bun.spawnSync(["ps", "-p", String(pid), "-o", "lstart="]).stdout.toString().trim().replace(/\s+/g, " ");

  test("nel lucchetto c'è anche l'ora di partenza del processo", () => {
    const file = join(cartellaNuova(), "desk.lock");
    expect(prendiLucchetto(file)).toBe(true);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ pid: process.pid, partito: partitoAlle(process.pid) });
    expect(prendiLucchetto(file)).toBe(true); // è il mio: lo riprendo
  });

  test("un altro desk vivo lo tiene; lo stesso numero finito a un altro programma no", () => {
    const file = join(cartellaNuova(), "desk.lock");
    const altro = process.ppid; // un processo vivo che non sono io
    writeFileSync(file, JSON.stringify({ pid: altro, partito: partitoAlle(altro) }));
    expect(prendiLucchetto(file)).toBe(false);
    // Dopo un riavvio quel numero è di un programma partito in un altro momento: il lucchetto è vecchio.
    writeFileSync(file, JSON.stringify({ pid: altro, partito: "Thu Jan 1 00:00:00 1970" }));
    expect(prendiLucchetto(file)).toBe(true);
    expect(JSON.parse(readFileSync(file, "utf8")).pid).toBe(process.pid);
  });

  test("un lucchetto rovinato o di un processo sparito non blocca niente", () => {
    const file = join(cartellaNuova(), "desk.lock");
    for (const contenuto of ["", "{", "null", '{"pid":"abc"}', '{"pid":99999999,"partito":"Thu Jan 1 00:00:00 1970"}']) {
      writeFileSync(file, contenuto);
      expect(prendiLucchetto(file)).toBe(true);
    }
  });
});

describe("Il computer resta sveglio solo negli orari di REGOLE.md", () => {
  const regole = leggiRegole(REGOLE_PROVA); // note 09:00, apertura 09:35, chiusura 15:45, borsa NYSE
  const serve = (giorno: string, ora: string, pagellaFatta = false) => daTenereSveglio(new Date(alle(giorno, ora)), regole, pagellaFatta);

  test("dalle note del mattino alla pagella della sera", () => {
    expect(serve(GIORNO, "03:00")).toBe(false);
    expect(serve(GIORNO, "08:54")).toBe(false);
    expect(serve(GIORNO, "08:55")).toBe(true); // cinque minuti prima delle note
    expect(serve(GIORNO, "12:00")).toBe(true);
    expect(serve(GIORNO, "12:00", true)).toBe(true); // la pagella di ieri non conta: la borsa è aperta
    expect(serve(GIORNO, "15:44")).toBe(true);
    expect(serve(GIORNO, "15:50")).toBe(true); // dopo la chiusura, finché la pagella non è fatta
    expect(serve(GIORNO, "15:50", true)).toBe(false);
    expect(serve(GIORNO, "16:45")).toBe(false); // e comunque non oltre un'ora dalla chiusura
  });

  test("senza note del mattino si parte dall'apertura; nei giorni di borsa chiusa mai", () => {
    const senzaNote = leggiRegole(ritocca(REGOLE_PROVA, "- note del mattino: 09:00\n", ""));
    expect(daTenereSveglio(new Date(alle(GIORNO, "09:10")), senzaNote, false)).toBe(false);
    expect(daTenereSveglio(new Date(alle(GIORNO, "09:30")), senzaNote, false)).toBe(true);
    expect(serve("2026-03-07", "12:00")).toBe(false); // sabato
    expect(serve("2026-04-03", "12:00")).toBe(false); // venerdì santo
  });

  const finto = () => {
    const stato = { presi: 0, lasciati: 0, finisci: (_codice: number) => {} };
    const lancia = (): Blocco => {
      stato.presi++;
      return { ferma: () => void stato.lasciati++, finito: new Promise<number>((fine) => (stato.finisci = fine)) };
    };
    return { stato, lancia };
  };

  test("il blocco si prende una volta sola e si lascia quando non serve più", () => {
    const { stato: s, lancia } = finto();
    const righe: string[] = [];
    const sveglio = new Sveglio(lancia, (r) => righe.push(r));
    sveglio.imposta(false);
    expect(s).toMatchObject({ presi: 0, lasciati: 0 });
    for (let minuto = 0; minuto < 5; minuto++) sveglio.imposta(true);
    expect(s).toMatchObject({ presi: 1, lasciati: 0 });
    expect(sveglio.attivo).toBe(true);
    sveglio.imposta(false);
    sveglio.imposta(false);
    expect(s).toMatchObject({ presi: 1, lasciati: 1 });
    expect(sveglio.attivo).toBe(false);
    sveglio.imposta(true); // il giorno dopo
    expect(s.presi).toBe(2);
    expect(righe).toEqual([]);
  });

  test("se il sistema non lo permette lo dice una volta e il desk va avanti lo stesso", async () => {
    const { stato: s, lancia } = finto();
    const righe: string[] = [];
    const sveglio = new Sveglio(lancia, (r) => righe.push(r));
    sveglio.imposta(true);
    s.finisci(1); // il sistema ha rifiutato
    await Bun.sleep(0);
    expect(sveglio.attivo).toBe(false);
    for (let minuto = 0; minuto < 5; minuto++) sveglio.imposta(true);
    expect(s.presi).toBe(1); // non riprova a ogni minuto
    expect(righe).toEqual(["Il sistema non mi lascia impedire la sospensione: tieni acceso tu il computer negli orari di REGOLE.md."]);

    const senza: string[] = [];
    const nessuno = new Sveglio(() => null, (r) => senza.push(r));
    for (let minuto = 0; minuto < 5; minuto++) nessuno.imposta(true);
    expect(senza).toEqual(["Non so impedire la sospensione su questo computer: tienilo acceso tu negli orari di REGOLE.md."]);
  });

  test("un blocco lasciato di proposito non è un rifiuto", async () => {
    const { stato: s, lancia } = finto();
    const righe: string[] = [];
    const sveglio = new Sveglio(lancia, (r) => righe.push(r));
    sveglio.imposta(true);
    sveglio.imposta(false);
    s.finisci(0);
    await Bun.sleep(0);
    sveglio.imposta(true);
    expect(s.presi).toBe(2);
    expect(righe).toEqual([]);
  });
});

describe("Accendere, spegnere e vedere lo stato: un comando ciascuno", () => {
  /** Un Linux finto: ricorda i comandi lanciati e risponde come gli si dice. */
  const sistema = (risposte: Record<string, Eseguito> = {}, ambiente: Record<string, string | undefined> = {}) => {
    const lanciati: string[] = [];
    const righe: string[] = [];
    const s: Sistema = {
      piattaforma: "linux",
      ambiente: { XDG_CONFIG_HOME: cartellaNuova(), USER: "io", ...ambiente },
      dove: (comando) => ({ systemctl: "/usr/bin/systemctl", claude: "/home/io/.local/bin/claude" })[comando] ?? null,
      esegui: (comando) => {
        const riga = comando.join(" ");
        lanciati.push(riga);
        return Object.entries(risposte).find(([inizio]) => riga.startsWith(inizio))?.[1] ?? { codice: 0, uscita: "" };
      },
      bun: "/home/io/.bun/bin/bun",
      progetto: "/home/io/desk trading 100%",
      di: (riga) => righe.push(riga),
    };
    return { s, lanciati, righe };
  };
  const ACCESO = { "systemctl --user is-active": { codice: 0, uscita: "active" }, "systemctl --user is-enabled": { codice: 0, uscita: "enabled" } };

  test("il file del servizio lancia il desk dal vivo, con bun e claude raggiungibili, e riparte se cade", () => {
    const testo = testoUnita({ bun: "/home/io/.bun/bin/bun", progetto: "/home/io/desk trading 100%", percorso: "/home/io/.bun/bin:/usr/bin", variabili: { DESK_HOME: '/dati/"desk"' } });
    expect(testo).toContain('ExecStart="/home/io/.bun/bin/bun" run src/vivo.ts\n');
    expect(testo).toContain("WorkingDirectory=/home/io/desk trading 100%%\n"); // per systemd «%» va raddoppiato
    expect(testo).toContain('Environment="PATH=/home/io/.bun/bin:/usr/bin"\n');
    expect(testo).toContain('Environment="DESK_HOME=/dati/\\"desk\\""\n');
    expect(testo).toContain("Restart=on-failure\n");
    expect(testo).toContain("WantedBy=default.target\n");
    // Niente segreti nel servizio: il token resta nel suo file.
    expect(testo.toLowerCase()).not.toContain("token");
  });

  test("accendi: scrive il servizio, lo abilita e controlla che il desk resti acceso", () => {
    const { s, lanciati, righe } = sistema({ ...ACCESO, "loginctl show-user io": { codice: 0, uscita: "Linger=no" } }, { DESK_MODELLO: "un-modello", TELEGRAM_TOKEN: "non-deve-finire-nel-servizio" });
    expect(accendi(s, 0)).toBe(true);
    const scritto = readFileSync(fileUnita(s.ambiente), "utf8");
    expect(scritto).toContain('Environment="PATH=/home/io/.bun/bin:/home/io/.local/bin:/usr/local/bin:/usr/bin:/bin"');
    expect(scritto).toContain('Environment="DESK_MODELLO=un-modello"');
    expect(scritto).not.toContain("non-deve-finire-nel-servizio");
    expect(lanciati).toEqual([
      "systemctl --user show-environment",
      "systemctl --user daemon-reload",
      "systemctl --user reset-failed desk-trading.service",
      "systemctl --user enable --now desk-trading.service",
      "systemctl --user is-active desk-trading.service",
      "loginctl show-user io -p Linger",
    ]);
    expect(righe[0]).toContain("Desk acceso sul portafoglio SIMULATO");
    expect(righe[1]).toContain("loginctl enable-linger"); // lo suggerisce, non lo fa da solo
    expect(lanciati.some((c) => c.includes("enable-linger"))).toBe(false);
  });

  test("se il desk esce subito (mancano regole, segreti o prezzi) accendi lo dice e mostra perché", () => {
    const perche = "REGOLE.md non si può usare così:\n- Titoli: l'elenco è vuoto";
    const { s, righe } = sistema({ "systemctl --user is-active": { codice: 3, uscita: "activating" }, "journalctl --user": { codice: 0, uscita: perche } });
    expect(accendi(s, 0)).toBe(false);
    expect(righe.join("\n")).toContain("il desk non resta acceso");
    expect(righe.join("\n")).toContain(perche);
  });

  test("spegni toglie anche l'avvio automatico; stato dice se è acceso e mostra le ultime righe", () => {
    const { s, lanciati, righe } = sistema({ ...ACCESO, "journalctl --user": { codice: 0, uscita: "Desk acceso sul portafoglio SIMULATO." } });
    expect(stato(s)).toBe(true);
    expect(righe[0]).toBe("Desk ACCESO · avvio automatico sì");
    expect(righe[1]).toContain("Desk acceso sul portafoglio SIMULATO.");
    expect(spegni(s)).toBe(true);
    expect(lanciati).toContain("systemctl --user disable --now desk-trading.service");

    const spento = sistema({ "systemctl --user is-active": { codice: 3, uscita: "inactive" }, "systemctl --user is-enabled": { codice: 1, uscita: "disabled" } });
    expect(stato(spento.s)).toBe(false);
    expect(spento.righe[0]).toBe("Desk SPENTO · avvio automatico no");
  });

  test("dove non c'è systemd non scrive niente e spiega come accendere a mano", () => {
    for (const cambia of [(s: Sistema) => void (s.piattaforma = "darwin"), (s: Sistema) => void (s.dove = () => null), (s: Sistema) => void (s.esegui = () => ({ codice: 1, uscita: "Failed to connect to bus" }))]) {
      const { s, righe } = sistema();
      cambia(s);
      expect(accendi(s, 0)).toBe(false);
      expect(spegni(s)).toBe(false);
      expect(stato(s)).toBe(false);
      expect(righe.join("\n")).toContain("bun run desk");
      expect(() => readFileSync(fileUnita(s.ambiente))).toThrow();
    }
  });
});
