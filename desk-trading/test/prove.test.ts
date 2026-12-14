// Le due prove automatiche come servizi: si accendono da sole, riprovano se all'avvio manca la rete, non pestano i piedi al desk dal vivo.
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { accendi, type Prova, proveDi, riavvia, riavviaPerRegole, spegni, stato, testoProva } from "../src/prove.ts";
import { type Eseguito, fileUnita, type Sistema } from "../src/servizio.ts";
import { cartellaNuova } from "./aiuti.ts";

/** Un Linux finto: ricorda i comandi lanciati e risponde come gli si dice. */
function sistema(risposte: Record<string, Eseguito> = {}, ambiente: Record<string, string | undefined> = {}) {
  const lanciati: string[] = [];
  const righe: string[] = [];
  const s: Sistema = {
    piattaforma: "linux",
    ambiente: { XDG_CONFIG_HOME: cartellaNuova(), HOME: cartellaNuova(), USER: "io", ...ambiente },
    dove: (comando) => ({ systemctl: "/usr/bin/systemctl", claude: "/home/io/.local/bin/claude" })[comando] ?? null,
    esegui: (comando) => {
      const riga = comando.join(" ");
      lanciati.push(riga);
      return Object.entries(risposte).find(([inizio]) => riga.startsWith(inizio))?.[1] ?? { codice: 0, uscita: "" };
    },
    bun: "/home/io/.bun/bin/bun",
    progetto: "/home/io/desk-trading",
    di: (riga) => righe.push(riga),
  };
  return { s, lanciati, righe };
}
const ATTIVE = { "systemctl --user is-active desk-prova": { codice: 0, uscita: "active" }, "systemctl --user is-enabled desk-prova": { codice: 0, uscita: "enabled" } };
const unitaScritta = (s: Sistema, p: Prova) => readFileSync(join(dirname(fileUnita(s.ambiente)), p.unita), "utf8");

describe("Il file di ciascuna prova", () => {
  test("Milano lancia la prova automatica, il Nasdaq la sua; riprovano ogni due minuti senza arrendersi", () => {
    const { s } = sistema({}, { DESK_MODELLO: "un-modello", DESK_HOME: "/altrove" });
    const [milano, nasdaq] = proveDi(s.ambiente) as [Prova, Prova];
    const m = testoProva(s, milano);
    expect(m).toContain('ExecStart="/home/io/.bun/bin/bun" run src/automatico.ts\n');
    expect(m).toContain("StartLimitIntervalSec=0\n");
    expect(m).toContain("RestartSec=120\n");
    expect(m).toContain("Restart=on-failure\n");
    expect(m).toContain('Environment="DESK_HOME=/altrove"');
    expect(m).toContain('Environment="PATH=/home/io/.bun/bin:/home/io/.local/bin:/usr/local/bin:/usr/bin:/bin"');
    const n = testoProva(s, nasdaq);
    expect(n).toContain('ExecStart="/home/io/.bun/bin/bun" run src/nasdaq.ts automatico\n');
    expect(n).toContain('Environment="DESK_MODELLO=un-modello"');
    // I file di Milano non valgono per il Nasdaq: lui ha i suoi.
    expect(n).not.toContain("DESK_HOME");
    expect(`${m}${n}`.toLowerCase()).not.toContain("token");
  });

  test("ognuna guarda il lucchetto del suo desk", () => {
    const [milano, nasdaq] = proveDi({ HOME: "/home/io" }) as [Prova, Prova];
    expect(milano.lucchetto).toBe("/home/io/.desk-trading/desk.lock");
    expect(nasdaq.lucchetto).toBe("/home/io/.desk-trading-nasdaq/desk.lock");
  });
});

describe("Accendere, spegnere, vedere, riavviare", () => {
  test("accendi: scrive i due servizi, li abilita e controlla che restino accesi", () => {
    const { s, lanciati, righe } = sistema({ ...ATTIVE, "systemctl --user is-enabled desk-trading": { codice: 1, uscita: "disabled" }, "systemctl --user is-active desk-trading": { codice: 3, uscita: "inactive" }, "loginctl show-user io -p Linger": { codice: 0, uscita: "Linger=no" } });
    // Prima di «enable --now» le prove sono spente: si accendono solo lì.
    const esegui = s.esegui;
    s.esegui = (comando) => {
      const riga = comando.join(" ");
      const unita = riga.match(/^systemctl --user is-active (desk-prova-\w+\.service)$/)?.[1];
      if (unita && !lanciati.includes(`systemctl --user enable --now ${unita}`)) {
        lanciati.push(riga);
        return { codice: 3, uscita: "inactive" };
      }
      return esegui(comando);
    };
    const prove = proveDi(s.ambiente);
    expect(accendi(s, 0, prove)).toBe(true);
    for (const p of prove) expect(unitaScritta(s, p)).toContain(`run ${p.comando}`);
    expect(lanciati.filter((c) => /daemon-reload|enable --now|reset-failed/.test(c))).toEqual([
      "systemctl --user daemon-reload",
      "systemctl --user reset-failed desk-prova-milano.service",
      "systemctl --user enable --now desk-prova-milano.service",
      "systemctl --user reset-failed desk-prova-nasdaq.service",
      "systemctl --user enable --now desk-prova-nasdaq.service",
    ]);
    expect(righe.join("\n")).toContain("Milano: prova automatica ACCESA");
    expect(righe.join("\n")).toContain("Nasdaq: prova automatica ACCESA");
    expect(righe.join("\n")).toContain("loginctl enable-linger"); // lo suggerisce, non lo fa
    expect(lanciati.some((c) => c.includes("enable-linger"))).toBe(false);
    expect(righe.join("\n")).toContain("bun run prove riavvia");
  });

  test("col desk dal vivo acceso come servizio, Milano non si accende: lo dice e accende solo il Nasdaq", () => {
    const { s, lanciati, righe } = sistema({ ...ATTIVE, "systemctl --user is-enabled desk-trading": { codice: 0, uscita: "enabled" } });
    const prove = proveDi(s.ambiente);
    expect(accendi(s, 0, prove)).toBe(false);
    expect(lanciati).not.toContain("systemctl --user enable --now desk-prova-milano.service");
    expect(lanciati).toContain("systemctl --user enable --now desk-prova-nasdaq.service");
    expect(existsSync(join(dirname(fileUnita(s.ambiente)), "desk-prova-milano.service"))).toBe(false);
    expect(righe.join("\n")).toContain("bun run spegni");
  });

  test("se il servizio è già acceso, il lucchetto è il suo: non dice «in un terminale»", () => {
    const { s, righe } = sistema(ATTIVE);
    const prove = proveDi(s.ambiente);
    const lucchetto = prove[0]!.lucchetto;
    require("node:fs").mkdirSync(dirname(lucchetto), { recursive: true });
    writeFileSync(lucchetto, JSON.stringify({ pid: process.pid }));
    accendi(s, 0, prove);
    expect(righe.join("\n")).not.toContain("in un terminale");
    // era già accesa: non è ripartita, e non ha riscritto su Telegram
    expect(righe.join("\n")).toContain("Milano: prova automatica già ACCESA: la lascio com'è.");
    expect(righe.join("\n")).not.toContain("ti ha scritto su Telegram");
  });

  test("se una prova è già accesa in un terminale, il servizio la prenderà in mano quando la chiudi", () => {
    const { s, righe } = sistema({ "systemctl --user is-active desk-prova": { codice: 3, uscita: "activating" } });
    const prove = proveDi(s.ambiente);
    // Il lucchetto di Milano è tenuto da un processo vivo: questo stesso test.
    const lucchetto = prove[0]!.lucchetto;
    require("node:fs").mkdirSync(dirname(lucchetto), { recursive: true });
    writeFileSync(lucchetto, JSON.stringify({ pid: process.pid }));
    accendi(s, 0, prove);
    expect(righe.join("\n")).toContain("Milano: la prova è già accesa in un terminale");
    expect(righe.join("\n")).toContain("Nasdaq: il servizio è scritto, ma la prova non resta accesa");
  });

  test("se una prova esce subito, accendi lo dice e mostra perché", () => {
    const perche = "REGOLE.md non si può usare così:\n- Titoli: l'elenco è vuoto";
    const { s, righe } = sistema({ "systemctl --user is-active": { codice: 3, uscita: "activating" }, "journalctl --user": { codice: 0, uscita: perche } });
    expect(accendi(s, 0, proveDi(s.ambiente))).toBe(false);
    expect(righe.join("\n")).toContain("la prova non resta accesa");
    expect(righe.join("\n")).toContain(perche);
  });

  test("spegni le toglie tutte e due; stato dice di ciascuna; riavvia tocca solo quelle accese come servizio", () => {
    const { s, lanciati, righe } = sistema({ ...ATTIVE, "journalctl --user": { codice: 0, uscita: "Prova automatica partita." } });
    const prove = proveDi(s.ambiente);
    expect(stato(s, prove)).toBe(true);
    expect(righe).toContain("Milano: prova ACCESA · avvio automatico sì");
    expect(righe).toContain("Nasdaq: prova ACCESA · avvio automatico sì");
    expect(riavvia(s, prove)).toBe(true);
    expect(lanciati).toContain("systemctl --user restart desk-prova-milano.service");
    expect(spegni(s, prove)).toBe(true);
    expect(lanciati).toContain("systemctl --user disable --now desk-prova-milano.service");
    expect(lanciati).toContain("systemctl --user disable --now desk-prova-nasdaq.service");

    const spente = sistema({ "systemctl --user is-active": { codice: 3, uscita: "inactive" }, "systemctl --user is-enabled": { codice: 1, uscita: "disabled" } });
    expect(stato(spente.s, prove)).toBe(false);
    expect(spente.righe).toContain("Milano: prova SPENTA · avvio automatico no");
    expect(riavvia(spente.s, prove)).toBe(true);
    expect(spente.lanciati.some((c) => c.includes("restart"))).toBe(false);
  });

  test("stato dice quando ha scritto le ultime righe: se sono di un altro giorno, che oggi non ha ancora avuto niente da dire", () => {
    const domenica = new Date(2026, 11, 13, 20, 14); // ora del PC
    const json = { codice: 0, uscita: `{"__REALTIME_TIMESTAMP":"${domenica.getTime() * 1000}","MESSAGE":"🚪 Oggi la borsa è chiusa (fine settimana)"}` };
    const { s, righe } = sistema({ "journalctl --user -u desk-prova-milano.service -n 1 --no-pager -o json": json, ...ATTIVE, "journalctl --user": { codice: 0, uscita: "🚪 Oggi la borsa è chiusa (fine settimana): il desk non fa niente." } });
    const prove = proveDi(s.ambiente);
    expect(stato(s, prove, new Date(2026, 11, 14, 8, 40))).toBe(true);
    const testo = righe.join("\n");
    expect(testo).toContain("Ultime righe che ha scritto (ieri alle 20:14):");
    expect(testo).toContain("Oggi non ha ancora avuto niente da scrivere, ed è normale");
    expect(testo).toContain("/stato");
    // del Nasdaq il registro non dice quando: niente ora inventata, niente nota
    expect(testo.match(/Ultime righe che ha scritto/g)).toHaveLength(1);
    expect(testo.match(/non ha ancora avuto niente/g)).toHaveLength(1);

    righe.length = 0;
    stato(s, prove, new Date(2026, 11, 13, 21, 0));
    expect(righe.join("\n")).toContain("Ultime righe che ha scritto (oggi alle 20:14):");
    expect(righe.join("\n")).not.toContain("non ha ancora avuto niente");

    righe.length = 0;
    stato(s, prove, new Date(2026, 11, 16, 9, 0));
    expect(righe.join("\n")).toContain("Ultime righe che ha scritto (dom 13/12 alle 20:14):");
  });

  test("dove non c'è systemd non scrive niente e spiega come accendere a mano", () => {
    const { s, righe } = sistema();
    s.piattaforma = "darwin";
    const prove = proveDi(s.ambiente);
    expect(accendi(s, 0, prove)).toBe(false);
    expect(spegni(s, prove)).toBe(false);
    expect(stato(s, prove)).toBe(false);
    expect(righe.join("\n")).toContain("bun run nasdaq automatico");
    expect(existsSync(dirname(fileUnita(s.ambiente)))).toBe(false);
  });
});

describe("Dopo un cambio di regole dal sito", () => {
  test("si riaccende solo la prova di quel desk, se gira come servizio; altrimenti dice cosa fare", () => {
    const acceso = sistema(ATTIVE);
    expect(riavviaPerRegole("Nasdaq", acceso.s)).toBe("Ho riacceso la prova di Nasdaq: usa già le regole nuove.");
    expect(acceso.lanciati.filter((l) => l.includes("restart"))).toEqual(["systemctl --user restart desk-prova-nasdaq.service"]);

    const rotto = sistema({ ...ATTIVE, "systemctl --user restart": { codice: 1, uscita: "Job failed" } });
    expect(riavviaPerRegole("Milano", rotto.s)).toBe("La prova di Milano non si riaccende (Job failed): le regole nuove le prende con «bun run prove riavvia».");

    const spento = sistema({ "systemctl --user is-active": { codice: 3, uscita: "inactive" } });
    expect(riavviaPerRegole("Milano", spento.s)).toBe("La prova di Milano adesso è spenta: le regole nuove valgono dalla prossima accensione.");
    expect(spento.lanciati.some((l) => l.includes("restart"))).toBe(false);

    // in un terminale (o il desk dal vivo): non si tocca
    const terminale = sistema({ "systemctl --user is-active": { codice: 3, uscita: "inactive" } });
    const lucchetto = proveDi(terminale.s.ambiente)[0]!.lucchetto;
    require("node:fs").mkdirSync(dirname(lucchetto), { recursive: true });
    writeFileSync(lucchetto, JSON.stringify({ pid: process.pid }));
    expect(riavviaPerRegole("Milano", terminale.s)).toBe("Il desk di Milano è acceso in un terminale (o è il desk dal vivo): prende le regole nuove quando lo fermi e lo riaccendi.");
    expect(terminale.lanciati.some((l) => l.includes("restart"))).toBe(false);
  });
});
