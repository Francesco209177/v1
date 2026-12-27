// I due desk QQQ dal vivo, con orologio e fonte finti: lo stesso conto del backtest, e quello che succede quando va storto.
import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { giornoLocale } from "../src/orologio.ts";
import { ErroreFonte } from "../src/prezzi.ts";
import { aperturaDi, FUSO, type FonteQqq, minutiDi, Motore, prossimaSeduta, sedutePrima } from "../src/qqq/motore.ts";
import { BANDA, type Conto, contoNuovo, indicatori, type Riga, riga, rigioca, VARIANTI } from "../src/qqq/regole.ts";
import { accendiServizio, comanda, controllaDati, fileUnitaQqq, righeStato, servitore } from "../src/qqq/servizio.ts";
import type { Sistema } from "../src/servizio.ts";
import { mercatoFinto, perSeduta } from "./qqq-finto.ts";

const MIN = 60_000;
const giorni = sedutePrima("2023-12-12", 60);
const finto = mercatoFinto(giorni, 41);
/** Le barre di ogni titolo, giorno per giorno. */
const B = perSeduta(finto, giorni);
const righe = (t: keyof typeof finto) => new Map(giorni.map((g) => [g, riga(B[t].get(g)!, aperturaDi(g), minutiDi(g))]));
const M = { QQQ: righe("QQQ"), TQQQ: righe("TQQQ"), SQQQ: righe("SQQQ") };
const cartelle: string[] = [];
const nuova = () => cartelle[cartelle.push(mkdtempSync(join(tmpdir(), "qqq-"))) - 1]!;
afterEach(() => {
  for (const c of cartelle.splice(0)) rmSync(c, { recursive: true, force: true });
});

/** Quello che dà il backtest sulle stesse giornate, partendo dallo stesso conto. */
function backtest(quali: string[], v = VARIANTI[0]!): Conto {
  const c = contoNuovo(v);
  for (const g of quali) {
    const i = giorni.indexOf(g);
    rigioca(c, v, g, minutiDi(g), { QQQ: M.QQQ.get(g)!, TQQQ: M.TQQQ.get(g)!, SQQQ: M.SQQQ.get(g)! }, indicatori(giorni.slice(i - BANDA, i).map((x) => ({ riga: M.QQQ.get(x) as Riga }))));
  }
  return c;
}
/** Un banco: l'ora si sposta a mano, la fonte dà un minuto un secondo dopo la sua fine. */
function banco(casa = nuova(), inizio = aperturaDi(giorni[30]!) - 2 * 60 * MIN) {
  const b = { casa, ora: inizio, muta: false, righe: [] as string[], fonte: null as unknown as FonteQqq, m: null as unknown as Motore, riparti() {
    b.m = new Motore({ casa, adesso: () => b.ora, fonte: b.fonte, di: (r) => b.righe.push(r) });
  }, async fino(t: number, prima?: () => void) {
    while (b.ora < t) {
      const fra = await b.m.giro();
      prima?.();
      b.ora = Math.min(t, b.ora + fra);
    }
  } };
  b.fonte = {
    vive: async (t) => {
      if (b.muta) throw new ErroreFonte("finta fonte muta", "rete");
      return (B[t].get(giornoLocale(b.ora, FUSO)) ?? []).filter((x) => x.t >= b.ora - 120 * MIN && x.t + MIN + 1000 <= b.ora);
    },
    storia: async (t, dal, al) => giorni.filter((g) => g >= dal && g <= al && aperturaDi(g) + 400 * MIN < b.ora - 180 * MIN).flatMap((g) => B[t].get(g)!),
    frazionamenti: async () => [{ data: "2000-03-20", rapporto: 2 }],
  };
  b.riparti();
  return b;
}
const conOperazione = (da: number, v = VARIANTI[0]!) => giorni.slice(da).find((g) => backtest([g], v).operazioni.length)!;
const pulito = (c: Conto) => ({ operazioni: c.operazioni.map(({ ritardo: _, ...o }) => o), giornate: c.giornate, operativo: c.operativo, riserva: c.riserva, massimo: c.massimo, caloMinuto: c.caloMinuto });

test("dodici sedute di fila, una corta: i due conti sono quelli del backtest, e il giorno dopo i dati definitivi confermano", async () => {
  const quali = giorni.slice(42, 54);
  expect(quali.some((g) => minutiDi(g) === 210)).toBe(true);
  const b = banco(nuova(), aperturaDi(quali[0]!) - 3 * 60 * MIN);
  await b.fino(aperturaDi(quali.at(-1)!) + 9 * 60 * MIN);
  for (const v of VARIANTI) {
    const c = backtest(quali, v);
    expect(c.operazioni.length).toBeGreaterThan(3);
    expect(pulito(b.m.conti[v.id]!)).toEqual(pulito(c));
  }
  expect(b.m.riconciliazioni.length).toBe(22);
  expect(b.m.riconciliazioni.every((r) => r.uguale)).toBe(true);
  expect(b.m.quadro().latenza).toMatchObject({ mediana: 2, massima: 2 });
  // riletto da disco è lo stesso, e il registro non ha prezzi
  expect(new Motore({ casa: b.casa, adesso: () => b.ora, fonte: b.fonte }).quadro().desk).toEqual(b.m.quadro().desk);
  expect(readFileSync(join(b.casa, "registro.log"), "utf8")).not.toMatch(/\d \$/);
}, 20_000);

test("ripartenze continue durante la giornata: stesso risultato", async () => {
  const g = conOperazione(30);
  const b = banco(nuova(), aperturaDi(g) - 60 * MIN);
  let n = 0;
  await b.fino(aperturaDi(g) + 8 * 60 * MIN, () => { if (n++ % 7 === 0) b.riparti(); });
  expect(pulito(b.m.conti[15]!)).toEqual(pulito(backtest([g])));
});

test("il segnale arriva troppo tardi: quel giorno non si entra, nemmeno dopo", async () => {
  const g = conOperazione(30);
  const entrata = backtest([g]).operazioni[0]!.m;
  const b = banco(nuova(), aperturaDi(g) - 60 * MIN);
  await b.fino(aperturaDi(g) + entrata * MIN - 30_000);
  b.muta = true;
  await b.fino(aperturaDi(g) + (entrata + 4) * MIN);
  expect(b.m.testo).toContain("La fonte dei prezzi non va");
  b.muta = false;
  await b.fino(aperturaDi(g) + 8 * 60 * MIN);
  for (const v of VARIANTI) {
    expect(b.m.conti[v.id]!.operazioni).toEqual([]);
    expect(b.m.conti[v.id]!.giornate).toMatchObject([{ giorno: g, patrimonio: 10_000 }]);
  }
  expect(b.righe.join("\n")).toContain("segnale saputo troppo tardi");
  // acceso a segnale già passato: lo vede dai minuti di prima, e non lo rincorre
  const c = banco(nuova(), aperturaDi(g) + (entrata + 20) * MIN);
  await c.fino(aperturaDi(g) + 8 * 60 * MIN);
  expect(c.m.conti[15]!.operazioni).toEqual([]);
});

test("PC spento con una posizione aperta: si finisce coi prezzi veri di quel giorno, come il backtest", async () => {
  const g = conOperazione(30);
  const entrata = backtest([g]).operazioni[0]!.m;
  const b = banco(nuova(), aperturaDi(g) - 60 * MIN);
  await b.fino(aperturaDi(g) + (entrata + 3) * MIN);
  expect(b.m.quadro().desk[0]!.posizione).not.toBeNull();
  b.ora = aperturaDi(prossimaSeduta(giornoLocale(aperturaDi(g) + 24 * 60 * MIN, FUSO))) - 60 * MIN;
  b.riparti();
  await b.m.giro();
  for (const v of VARIANTI) expect(pulito(b.m.conti[v.id]!)).toEqual(pulito(backtest([g], v)));
  expect(b.righe.join("\n")).toContain("era rimasta a metà");
});

test("un desk si rompe: l'altro finisce la giornata come niente fosse", async () => {
  const g = conOperazione(30);
  const b = banco(nuova(), aperturaDi(g) - 60 * MIN);
  const m = b.m as unknown as { elabora: (...a: unknown[]) => void };
  const vera = m.elabora.bind(b.m);
  m.elabora = (...a) => { if ((a[0] as { id: number }).id === 16) throw new Error("finto guasto"); vera(...a); };
  await b.fino(aperturaDi(g) + 395 * MIN);
  expect(b.m.errori[16]).toBe("finto guasto");
  expect(b.m.errori[15]).toBeNull();
  expect(pulito(b.m.conti[15]!)).toEqual(pulito(backtest([g])));
  expect(b.m.quadro().desk[1]).toMatchObject({ errore: "finto guasto", patrimonio: 10_000 });
});

test("la chiusura a mano sta in un registro a parte: i conti automatici restano identici", async () => {
  const g = giorni.slice(30).find((x) => { const o = backtest([x]).operazioni[0]; return o && o.uscitaM - o.m > 40; })!;
  const o = backtest([g]).operazioni[0]!;
  const b = banco(nuova(), aperturaDi(g) - 60 * MIN);
  await b.fino(aperturaDi(g) + 5 * MIN);
  expect(b.m.chiudiAMano(15).ok).toBe(false);
  await b.fino(aperturaDi(g) + (o.m + 12) * MIN + 20_000);
  const rispondi = servitore(b.m, 4190, "<p>pagina</p>");
  const chiedi = (testate: Record<string, string>, metodo = "POST") => rispondi(new Request("http://127.0.0.1:4190/api/chiudi?desk=15", { method: metodo, headers: { host: "127.0.0.1:4190", ...testate } }));
  const giuste = { origin: "http://127.0.0.1:4190", "x-desk-tasto": "chiusura-simulata" };
  expect(chiedi({}).status).toBe(403);
  expect(chiedi({ ...giuste, origin: "https://altro.example" }).status).toBe(403);
  expect(chiedi({ ...giuste, host: "altro.example:4190" }).status).toBe(403);
  expect(b.m.manuali).toEqual([]);
  expect(chiedi(giuste).status).toBe(200);
  expect(chiedi(giuste).status).toBe(409);
  expect(b.m.quadro().desk[0]!.manuali).toMatchObject([{ stato: "attesa", netto: null, automatica: null }]);
  await b.fino(aperturaDi(g) + (o.m + 16) * MIN);
  const mia = b.m.manuali[0]!;
  expect(mia).toMatchObject({ stato: "fatta", uscitaM: o.m + 13, uscita: M[o.verso > 0 ? "TQQQ" : "SQQQ"].get(g)![o.m + 13]!.o });
  expect(b.m.conti[15]!.oggi!.posizione).not.toBeNull();
  await b.fino(aperturaDi(g) + 8 * 60 * MIN);
  expect(b.m.manuali[0]!.automatica).toBe(o.netto);
  for (const v of VARIANTI) expect(pulito(b.m.conti[v.id]!)).toEqual(pulito(backtest([g], v)));
});

test("la pagina risponde solo su questo computer e non accetta altro", async () => {
  const b = banco();
  const r = servitore(b.m, 4190);
  const vai = (p: string, o: RequestInit = {}, host = "127.0.0.1:4190") => r(new Request(`http://127.0.0.1:4190${p}`, { ...o, headers: { host } }));
  expect(await vai("/").text()).toContain("SIMULAZIONE · nessun ordine vero");
  expect(vai("/", {}, "192.168.1.5:4190").status).toBe(403);
  expect(vai("/", { method: "DELETE" }).status).toBe(405);
  expect(vai("/api/altro").status).toBe(404);
  const q = (await vai("/api/quadro").json()) as { desk: { id: number; patrimonio: number }[] };
  expect(q.desk.map((d) => [d.id, d.patrimonio])).toEqual([[15, 10_000], [16, 10_000]]);
  // nessun indirizzo esterno, né nella pagina né nei programmi oltre alla fonte dei prezzi
  const pagina = readFileSync(join(import.meta.dir, "..", "src", "qqq", "pagina.html"), "utf8");
  expect([...pagina.matchAll(/https?:\/\/[^"'\s)]+/g)].map((x) => x[0]).filter((x) => x !== "http://www.w3.org/2000/svg")).toEqual([]);
});

test("il calendario di New York: feste, sedute corte e le 28 sedute prima del 28 dicembre", () => {
  const attesi: Record<string, number> = { "2026-12-24": 210, "2026-12-25": 0, "2026-12-28": 390, "2027-01-01": 0, "2027-01-18": 0, "2027-03-26": 0, "2027-07-02": 390, "2027-07-05": 0, "2027-11-26": 210, "2027-12-24": 0, "2025-01-09": 0, "2025-07-03": 210 };
  for (const [g, n] of Object.entries(attesi)) expect([g, minutiDi(g)]).toEqual([g, n]);
  const prima = sedutePrima("2026-12-28", 28);
  expect([prima[0], prima.at(-1), prima.filter((g) => minutiDi(g) === 210)]).toEqual(["2026-11-16", "2026-12-24", ["2026-11-27", "2026-12-24"]]);
});

test("il controllo dei dati dice quando ci possono essere segnali, e senza una seduta si ferma", async () => {
  const righe: string[] = [];
  const b = banco();
  // il giorno dopo il Ringraziamento: tra le 28 sedute c'è quella corta
  b.ora = aperturaDi("2023-11-27") - 5 * 60 * MIN;
  expect(await controllaDati(b.fonte, b.ora, (r) => righe.push(r))).toBe(true);
  expect(righe.join("\n")).toContain("28 sedute su 28");
  expect(righe.join("\n")).toContain("16:00, 16:30, 17:00, 17:30, 18:00, 18:30, 19:00.");
  expect(await controllaDati({ ...b.fonte, storia: async (t, d, a) => (await b.fonte.storia(t, d, a)).filter((x) => giornoLocale(x.t, FUSO) !== "2023-11-20") }, b.ora, () => undefined)).toBe(false);
});

test("il servizio è uno solo ed è suo; lo stato si legge anche a desk spenti", () => {
  const casa = nuova();
  const lanciati: string[] = [];
  const righe: string[] = [];
  const s: Sistema = { piattaforma: "linux", ambiente: { HOME: casa, XDG_CONFIG_HOME: join(casa, "config") }, dove: () => "/usr/bin/x", esegui: (c) => { lanciati.push(c.join(" ")); return { codice: 0, uscita: c.includes("is-active") ? "active" : "" }; }, bun: "/bin/bun", progetto: "/progetto", di: (r) => righe.push(r) };
  expect(accendiServizio(s, 0)).toBe(true);
  expect(readFileSync(fileUnitaQqq(s.ambiente), "utf8")).toContain("run src/qqq/servizio.ts gira\n");
  expect(righe.join("\n")).toContain("Desk 2 ACCESO: 10.000 € finti, stop 2%, rischio 2%.");
  expect(comanda(s, "riavvia") && comanda(s, "spegni")).toBe(true);
  expect(lanciati.filter((c) => /\.service/.test(c)).every((c) => c.includes("desk-qqq.service"))).toBe(true);
  const stato = righeStato(new Motore({ casa: join(casa, "vuota"), adesso: () => 0, fonte: null as never }), false).join("\n");
  expect(stato).toContain("Desk 1 · variante 15 · rischio 1,5%");
  expect(stato).toContain("SPENTO");
  expect(existsSync(join(casa, "vuota"))).toBe(false);
});
