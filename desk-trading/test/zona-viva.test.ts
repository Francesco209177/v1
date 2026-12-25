// La simulazione dal vivo «Fuori dalla zona», con un orologio finto e prezzi finti che arrivano in ritardo. Nessuna rete.
import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { BARRE, COSTO_BASE, FUSO, operazioni, sedute, SGUARDI } from "../ricerca/zona.ts";
import { giornoLocale, minutiLocali } from "../src/orologio.ts";
import { ErroreFonte } from "../src/prezzi.ts";
import type { Sistema } from "../src/servizio.ts";
import type { Barra } from "../src/tipi.ts";
import { accendi, borsaPrima, CAPITALE, comanda, type Dipendenze, fileUnitaZona, leggiConto, prossimaSeduta, righeStato, tasse, testoUnitaZona, Zona } from "../src/zona.ts";
import { alle, cartellaNuova } from "./aiuti.ts";

const MIN = 60_000;
// 20 sedute intere e una corta (il giorno dopo il Ringraziamento), nel 2026
const GIORNI: string[] = [];
for (let g = "2026-11-02"; GIORNI.length < 26; g = new Date(Date.parse(g) + 864e5).toISOString().slice(0, 10)) if (prossimaSeduta(g) === g || g === "2026-11-27") GIORNI.push(g);

/** Tre titoli finti: l'indice a caso, e i due fondi che ne fanno tre volte il movimento. */
const mercato = new Map<string, Barra[]>();
beforeAll(() => {
  let seme = 77;
  const caso = () => (seme = (seme * 16807) % 2147483647) / 2147483647;
  const p: Record<string, number> = { "QQQ.US": 600, "TQQQ.US": 60, "SQQQ.US": 40 };
  for (const t of Object.keys(p)) mercato.set(t, []);
  for (const g of GIORNI) {
    const spinta = (caso() - 0.5) * 0.0003;
    for (let m = 0; m < (g === "2026-11-27" ? 210 : 390); m++) {
      const r = (caso() - 0.5) * 0.0016 + spinta;
      for (const [t, k] of [["QQQ.US", 1], ["TQQQ.US", 3], ["SQQQ.US", -3]] as const) {
        const o = p[t]!;
        p[t] = o * (1 + k * r);
        mercato.get(t)!.push({ t: alle(g, "09:30") + m * MIN, o, h: Math.max(o, p[t]!), l: Math.min(o, p[t]!), c: p[t]!, v: 100 + Math.floor(caso() * 100) });
      }
    }
  }
});

const giornate = new Map<string, Barra[]>();
function mercatoDel(t: string, g: string): Barra[] {
  if (!giornate.has(`${t} ${g}`)) giornate.set(`${t} ${g}`, mercato.get(t)!.filter((b) => giornoLocale(b.t, FUSO) === g));
  return giornate.get(`${t} ${g}`)!;
}

interface Banco {
  casa: string;
  ora: number;
  /** dopo quanti ms dalla fine un minuto arriva */
  ritardo: number;
  guasta: boolean;
  richieste: string[];
  senza: (titolo: string, b: Barra) => boolean;
  dip: Dipendenze;
}
function banco(casa = cartellaNuova(), ritardo = 12_000): Banco {
  const b: Banco = { casa, ora: 0, ritardo, guasta: false, richieste: [], senza: () => false, dip: null! };
  const chiedi = (che: string) => {
    b.richieste.push(che);
    if (b.guasta) throw new ErroreFonte("la fonte dei prezzi non risponde", "rete");
  };
  b.dip = {
    casa,
    adesso: () => b.ora,
    fonte: {
      barre: async (t) => (chiedi(t), mercatoDel(t, giornoLocale(b.ora, FUSO)).filter((x) => x.t + MIN + b.ritardo <= b.ora && x.t >= b.ora - 120 * MIN && !b.senza(t, x))),
      storico: async (t, da, a) => (chiedi(`storico ${t}`), mercato.get(t)!.filter((x) => x.t >= +da && x.t < +a && x.t < b.ora - 180 * MIN && !b.senza(`storico ${t}`, x))),
    },
  };
  return b;
}
async function gira(b: Banco, fino: number, z = new Zona(b.dip), mentre: (b: Banco) => void = () => {}): Promise<Zona> {
  while (b.ora < fino) {
    mentre(b);
    b.ora += await z.giro();
  }
  return z;
}
/** Tutte le giornate di fila, una volta sola: la guardano due prove. */
let tutte: { b: Banco; z: Zona };
beforeAll(async () => {
  const b = banco();
  b.ora = alle(PRIMO, "08:00");
  tutte = { b, z: await gira(b, alle(ULTIMO, "17:00")) };
}, 60_000);
const [PRIMO, ULTIMO] = [GIORNI[14]!, GIORNI.at(-1)!];
/** Un giorno in cui lo studio entra e poi esce prima della chiusura. */
const conOperazione = () => {
  const ss = sedute(mercato.get("QQQ.US")!);
  const g = operazioni(ss).find(({ operazioni: o }) => o?.length && o[0]!.a < BARRE && o[0]!.a - o[0]!.da >= 6);
  if (!g) throw new Error("il mercato finto non ha una giornata adatta");
  return g;
};

describe("dal vivo", () => {
  test("fa le stesse scelte dello studio, ai prezzi del minuto dopo, e i conti tornano", () => {
    const { z } = tutte;
    const studio = operazioni(sedute(mercato.get("QQQ.US")!)).filter((g) => g.operazioni && g.giorno >= PRIMO);
    const attese = studio.flatMap((g) => g.operazioni!.map((o) => ({ giorno: o.giorno, verso: o.verso, da: o.da, a: o.a })));
    expect(attese.length).toBeGreaterThan(5);
    expect(new Set(attese.map((o) => o.verso)).size).toBe(2);
    // il minuto arriva 12 secondi dopo la mezz'ora: si entra al minuto dopo ancora
    const barra = (t: number) => (minutiLocali(t, FUSO) - 570 - 1) / 5;
    expect(z.conto.operazioni.map((o) => ({ giorno: o.giorno, verso: o.verso, da: barra(o.entrata), a: o.perche === "chiusura" ? BARRE : barra(o.uscita) }))).toEqual(attese);
    let capitale = CAPITALE;
    for (const o of z.conto.operazioni) {
      const f = mercatoDel(o.verso > 0 ? "TQQQ.US" : "SQQQ.US", o.giorno);
      const entra = f.find((x) => x.t === o.entrata)!.o;
      const esce = o.perche === "chiusura" ? f.at(-1)!.c : f.find((x) => x.t === o.uscita)!.o;
      const pezzi = Math.floor(capitale / (entra * (1 + COSTO_BASE)));
      capitale += pezzi * (esce - entra) - pezzi * (esce + entra) * COSTO_BASE;
      expect([o.pezzi, o.prezzo, o.prezzoUscita]).toEqual([pezzi, entra, esce]);
    }
    expect(z.conto.capitale).toBeCloseTo(capitale, 6);
    expect(z.conto.posizione).toBeNull();
    // la seduta corta non si fa; le altre ci sono tutte, con tutti gli sguardi
    expect(z.conto.giornate.map((g) => [g.giorno, g.sguardi])).toEqual(studio.map((g) => [g.giorno, SGUARDI.length]));
    expect(z.conto.giornate.at(-1)!.dopo).toBeCloseTo(capitale, 6);
  });

  test("dopo la seduta corta «ieri» è la seduta corta", () => {
    expect(borsaPrima("2026-11-30")).toBe("2026-11-27");
    expect(borsaPrima("2026-12-28")).toBe("2026-12-24");
    expect(prossimaSeduta("2026-12-24")).toBe("2026-12-28");
    const ss = sedute(mercato.get("QQQ.US")!);
    expect(ss.find((s) => s.giorno === "2026-11-30")!.ieri).toBe(mercatoDel("QQQ.US", "2026-11-27").at(-1)!.c);
  });

  test("riaccesa a metà giornata riprende da dov'era; accesa tardi non indovina", async () => {
    const g = conOperazione().giorno;
    const intera = banco();
    intera.ora = alle(g, "09:00");
    const giusta = await gira(intera, alle(g, "17:00"));
    const b = banco();
    b.ora = alle(g, "09:00");
    for (const ora of ["10:03", "11:47", "14:31", "17:00"]) await gira(b, alle(g, ora)); // ogni volta un processo nuovo
    expect(leggiConto(b.casa).operazioni).toEqual(giusta.conto.operazioni);
    // alle 13:00 la fonte ha solo le ultime due ore: i minuti dall'apertura non ci sono
    const tardi = banco();
    tardi.ora = alle(g, "13:00");
    const z = await gira(tardi, alle(g, "17:00"));
    expect(z.conto.operazioni).toEqual([]);
    expect(z.conto.note.some((n) => n.testo.includes("mancano dei minuti"))).toBe(true);
  });

  test("se la fonte tace non decide; l'uscita aspetta il prezzo e non si perde", async () => {
    const { giorno: g, operazioni: fatte } = conOperazione();
    const o = fatte![0]!;
    const [entra, esce] = [alle(g, "09:30") + o.da * 5 * MIN, alle(g, "09:30") + o.a * 5 * MIN];
    // guasta per mezz'ora proprio prima di entrare: lo sguardo è perso, e resta scritto
    const b = banco();
    b.ora = alle(g, "09:00");
    const z = await gira(b, entra + 40 * MIN, undefined, (x) => (x.guasta = x.ora >= entra - MIN && x.ora < entra + 12 * MIN));
    expect(z.conto.note.some((n) => n.testo.includes("perso"))).toBe(true);
    expect(z.conto.posizione?.entrata ?? Number.POSITIVE_INFINITY).toBeGreaterThan(entra + 12 * MIN);
    // il fondo non ha prezzi per 8 minuti dopo la decisione di uscire
    const f = banco();
    f.ora = alle(g, "09:00");
    f.senza = (t, x) => t !== "QQQ.US" && x.t >= esce && x.t < esce + 8 * MIN;
    const y = await gira(f, esce + 20 * MIN);
    expect(y.conto.operazioni[0]!.uscita).toBe(esce + 8 * MIN);
  });

  test("un ingresso senza prezzi entro 5 minuti si annulla", async () => {
    const { giorno: g, operazioni: fatte } = conOperazione();
    const entra = alle(g, "09:30") + fatte![0]!.da * 5 * MIN;
    const b = banco();
    b.ora = alle(g, "09:00");
    b.senza = (t, x) => t !== "QQQ.US" && x.t >= entra && x.t < entra + 9 * MIN;
    const z = await gira(b, entra + 25 * MIN);
    expect(z.conto.note.some((n) => n.testo.includes("annullato"))).toBe(true);
    expect(z.conto.posizione).toBeNull();
  });

  test("PC spento alla chiusura: si vende il giorno dopo all'ultimo prezzo di allora, e si vede", async () => {
    const trovato = operazioni(sedute(mercato.get("QQQ.US")!)).find((x) => x.operazioni?.at(-1)?.a === BARRE && x.giorno < ULTIMO)!;
    const b = banco();
    b.ora = alle(trovato.giorno, "09:00");
    await gira(b, alle(trovato.giorno, "15:50"));
    expect(leggiConto(b.casa).posizione).not.toBeNull();
    b.ora = alle(prossimaSeduta(new Date(Date.parse(trovato.giorno) + 864e5).toISOString().slice(0, 10)), "08:00");
    await gira(b, b.ora + MIN);
    const c = leggiConto(b.casa);
    const o = c.operazioni.at(-1)!;
    expect(c.posizione).toBeNull();
    expect(o).toMatchObject({ giorno: trovato.giorno, tardi: true, prezzoUscita: mercatoDel(o.verso > 0 ? "TQQQ.US" : "SQQQ.US", trovato.giorno).at(-1)!.c });
    expect(c.giornate.map((x) => x.giorno)).toContain(trovato.giorno);
    expect(righeStato(b.casa, true, b.ora).join("\n")).toContain("chiusa in ritardo");
  });

  test("senza la seduta di ieri non opera, ma coi minuti salvati dal vivo sì", async () => {
    const [ieri, g] = [GIORNI[15]!, GIORNI[16]!];
    const manca = (t: string, x: Barra) => t === "storico QQQ.US" && giornoLocale(x.t, FUSO) === ieri;
    const b = banco();
    b.senza = manca;
    b.ora = alle(g, "09:00");
    const z = await gira(b, alle(g, "12:00"));
    expect(z.testo).toContain("seduta di ieri");
    expect(z.conto.fatti).toBe(0);
    const c = banco();
    c.ora = alle(ieri, "09:00");
    await gira(c, alle(ieri, "17:00"));
    c.senza = manca;
    c.ora = alle(g, "09:00");
    expect((await gira(c, alle(g, "17:00"))).conto.giornate.at(-1)).toMatchObject({ giorno: g, sguardi: SGUARDI.length });
  });

  test("a borsa chiusa non chiede niente", async () => {
    const b = banco();
    b.ora = alle("2026-11-26", "09:00"); // Ringraziamento
    await gira(b, alle("2026-11-27", "20:00")); // e la seduta corta dopo
    expect(b.richieste).toEqual([]);
    expect(righeStato(b.casa, true, b.ora).join("\n")).toContain("Riparte lunedì 30/11, primo sguardo alle 16:00");
  });
});

describe("a schermo e il servizio", () => {
  test("lo stato dice conto e giornate, mai i prezzi", () => {
    const { b, z } = tutte;
    const t = righeStato(b.casa, true, b.ora).join("\n");
    expect(t).toContain("SIMULAZIONE, nessun ordine vero");
    expect(t).toContain("partito da 3.000,00 €");
    expect(t).toContain("commissione a ordine");
    expect(t).toContain("Dopo le tasse italiane");
    for (const o of z.conto.operazioni) for (const p of [o.prezzo, o.prezzoUscita]) expect(t).not.toContain(p.toFixed(2).replace(".", ","));
    expect(righeStato(cartellaNuova(), null, b.ora).join("\n")).toContain("Ancora nessuna operazione chiusa");
  });

  test("sugli ETF si paga su ogni vincita, altrove sul saldo, e mai su una perdita", () => {
    const t = tasse([{ lordo: 101, costi: 1 }, { lordo: -59, costi: 1 }]);
    expect(t.etf).toBeCloseTo(26, 9);
    expect(t.conCompensazione).toBeCloseTo(10.4, 9);
    expect(tasse([{ lordo: -10, costi: 1 }])).toEqual({ etf: 0, conCompensazione: 0 });
  });

  test("accende e spegne solo il suo servizio", () => {
    const casa = cartellaNuova();
    const comandi: string[] = [];
    const detto: string[] = [];
    const s: Sistema = { piattaforma: "linux", ambiente: { HOME: casa }, dove: (c) => `/usr/bin/${c}`, bun: "/usr/bin/bun", progetto: "/prog", di: (r) => detto.push(r), esegui: (c) => (comandi.push(c.join(" ")), { codice: 0, uscita: c.includes("is-active") ? "active\n" : "" }) };
    expect(accendi(s, 0, alle("2026-12-24", "12:00"))).toBe(true);
    expect(detto[0]).toContain("Prossima seduta: lunedì 28/12, primo sguardo alle 16:00");
    expect(readFileSync(fileUnitaZona(s.ambiente), "utf8")).toBe(testoUnitaZona(s));
    expect(testoUnitaZona(s)).toContain("run src/zona.ts gira");
    expect(comanda(s, "spegni")).toBe(true);
    expect(comandi.filter((c) => /enable|disable|restart|start/.test(c)).every((c) => c.endsWith("desk-zona.service"))).toBe(true);
    expect(existsSync(join(casa, ".config", "systemd", "user"))).toBe(true);
  });
});
