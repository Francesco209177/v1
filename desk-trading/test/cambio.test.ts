// Tenere le posizioni o cambiare la peggiore: la strategia del Nasdaq su prezzi finti. Nessuna rete.
import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { confronta, type Esito, gruppiDi, pezzo, POLITICHE, prezzoA, quadroDi, serieDi, simula, testo, verdetto } from "../ricerca/cambio.ts";
import { COSTO, media } from "../ricerca/estremi.ts";
import { conta, inOrdine, studiaTitolo } from "../ricerca/studio.ts";
import { leggiRegole, type Regole } from "../src/regole.ts";
import { metti } from "../src/strategia.ts";
import type { Barra } from "../src/tipi.ts";
import { alle, cartellaNuova, FUSO, REGOLE_PROVA } from "./aiuti.ts";

const MIN = 60_000;
/** La strategia che gira sul Nasdaq: segue l'1,5% da mezz'ora dopo l'apertura, stop 2%, long e short insieme. */
function regoleCon(titoli: string[], cambia: (testo: string) => string = (t) => t): Regole {
  const casa = cartellaNuova();
  const file = join(casa, "REGOLE.md");
  writeFileSync(file, cambia(REGOLE_PROVA.replace("- ALFA\n- BETA", titoli.map((t) => `- ${t}`).join("\n")).replace("apertura: 09:35", "apertura: 09:30")));
  metti(file, casa, { ingresso: "segue-1.5-dopo-30", uscita: "P", modo: "insieme" }, new Date("2026-02-28T10:00:00Z"));
  return leggiRegole(readFileSync(file, "utf8"));
}
const senzaLimiti = (t: string) => t.replace("operazioni al giorno: 3", "operazioni al giorno: 999").replace("perdita massima giorno: 150", "perdita massima giorno: 9999").replace("perdita massima settimana: 300", "perdita massima settimana: 9999");

describe("una giornata fatta a mano: due posti, tre titoli", () => {
  const [IERI, OGGI] = ["2026-03-02", "2026-03-03"];
  const titoli = ["TA", "TB", "TC"];
  /** Fermo a 100; da ogni ora scritta il prezzo va a quel valore e ci resta. Arriva a piccoli passi, così nessun minuto è sospetto. */
  const giornata = (passi: [string, number][]): Barra[] => {
    const fuori: Barra[] = [];
    for (const g of [IERI, OGGI]) {
      let p = 100;
      for (let t = alle(g, "09:30"); t < alle(g, "16:00"); t += MIN) {
        const meta = g === OGGI ? (passi.filter(([ora]) => alle(g, ora) <= t).at(-1)?.[1] ?? 100) : 100;
        p = Math.abs(meta - p) > 1.6 ? p + Math.sign(meta - p) * 1.6 : meta;
        fuori.push({ t, o: p, h: p, l: p, c: p, v: 1 });
      }
    }
    return fuori;
  };
  // TA entra alle 10:01, scende dello 0,98% e solo nel pomeriggio vola; TB entra alle 10:06 e guadagna; TC chiama alle 10:31
  const TA: [string, number][] = [["10:00", 101.6], ["10:10", 100.6], ["13:00", 108]];
  const TB: [string, number][] = [["10:05", 101.6], ["10:15", 103]];
  const TC: [string, number][] = [["10:30", 101.6], ["11:00", 104]];
  const prova = (regole: Regole, a = TA) => {
    const barre: Record<string, Barra[]> = { TA: giornata(a), TB: giornata(TB), TC: giornata(TC) };
    return Object.fromEntries(confronta(regole, [IERI, OGGI], [pezzo(regole, [IERI, OGGI], (t) => barre[t]!, [0, 1, 2])]).map((e) => [e.nome, e])) as Record<string, Esito>;
  };
  // 2000 di peso massimo a 101,6: 19 pezzi
  const vale = (...uscite: number[]) => uscite.reduce((s, u) => s + Math.round((u - 101.6) * 19 * 100) / 100, 0);

  test("oggi il terzo segnale si rifiuta; cambiando si chiude chi perde, al prezzo di quel minuto", () => {
    const e = prova(regoleCon(titoli));
    expect(e["come oggi"]).toMatchObject({ operazioni: 2, cambi: 0, pieni: 1 });
    expect(e["come oggi"]!.lordi[1]!).toBeCloseTo(vale(108, 103), 6);
    // il rifiuto è di TA stessa, che nel pomeriggio richiama mentre gli altri due guadagnano
    expect(e["cambia se perde"]).toMatchObject({ operazioni: 3, cambi: 1, pieni: 1 });
    expect(e["cambia se perde"]!.lordi[1]!).toBeCloseTo(vale(100.6, 103, 104), 6);
    // perde lo 0,98%: sotto l'1% non si tocca
    expect(e["cambia se perde 1%"]).toMatchObject({ operazioni: 2, cambi: 0, pieni: 1 });
    expect(e["cambia sempre"]!.lordi[1]!).toBeCloseTo(vale(100.6, 103, 104), 6);
    // i costi: 0,2% di quanto si è comprato, una volta per operazione
    expect(e["cambia se perde"]!.netti[1]!).toBeCloseTo((vale(100.6, 103, 104) - 3 * 19 * 101.6 * COSTO) / 10_000, 7);
    // quello rifiutato, tenuto fino in fondo, sarebbe finito a 104
    expect(e["come oggi"]!.rifiutate[0]!).toBeCloseTo(vale(104) / (19 * 101.6) - COSTO, 5);
  });

  test("niente senno di poi: quello che TA fa dopo il cambio non sposta niente", () => {
    const [vola, crolla] = [prova(regoleCon(titoli)), prova(regoleCon(titoli), [["10:00", 101.6], ["10:10", 100.6], ["13:00", 92]])];
    expect(crolla["cambia se perde"]!.lordi).toEqual(vola["cambia se perde"]!.lordi);
    expect(crolla["come oggi"]!.lordi[1]!).toBeLessThan(vola["come oggi"]!.lordi[1]!);
  });

  test("se tutti guadagnano cambia solo «cambia sempre»", () => {
    const e = prova(regoleCon(titoli), [["10:00", 101.6], ["10:10", 102]]);
    expect(POLITICHE.map((p) => e[p.nome]!.cambi)).toEqual([0, 0, 0, 1]);
  });

  test("se il segnale nuovo non passa gli altri limiti non si chiude niente", () => {
    const poche = prova(regoleCon(titoli, (t) => t.replace("operazioni al giorno: 3", "operazioni al giorno: 2")));
    // due posizioni in gioco costano al massimo 77: con un tetto di 90 la terza, dopo la perdita, non ci sta
    const tetto = prova(regoleCon(titoli, (t) => t.replace("perdita massima giorno: 150", "perdita massima giorno: 90")));
    for (const e of [poche, tetto]) {
      expect(e["cambia se perde"]).toMatchObject({ operazioni: 2, cambi: 0, pieni: 1 });
      expect(e["cambia se perde"]!.lordi).toEqual(e["come oggi"]!.lordi);
    }
  });

  test("un prezzo fermo da più di 3 minuti non si usa per cambiare", () => {
    const s = serieDi(giornata(TA), FUSO);
    const fine = alle(OGGI, "16:00");
    expect(prezzoA(s, fine + 3 * MIN)).toBeCloseTo(108, 9);
    expect(prezzoA(s, fine + 4 * MIN)).toBeNull();
    expect(prezzoA(s, alle(IERI, "09:30"))).toBeNull();
    // il minuto che comincia alle 10:00 si conosce solo alle 10:01
    expect(prezzoA(s, alle(OGGI, "10:00"))).toBe(100);
    expect(prezzoA(s, alle(OGGI, "10:01"))).toBeCloseTo(101.6, 9);
  });
});

describe("tante giornate a caso", () => {
  const titoli = Array.from({ length: 12 }, (_, i) => `T${String.fromCharCode(65 + i)}`);
  const giorni = ["2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-09", "2026-03-10"];
  const barre = new Map<string, Barra[]>();
  beforeAll(() => {
    let seme = 23;
    const caso = () => (seme = (seme * 16807) % 2147483647) / 2147483647;
    for (const t of titoli) {
      let p = 20 + caso() * 150;
      const sue: Barra[] = [];
      for (const g of giorni)
        for (let m = 0; m < 390; m++) {
          const o = p;
          p *= 1 + (caso() - 0.5) * 0.005;
          if (caso() < 0.04) continue;
          sue.push({ t: alle(g, "09:30") + m * MIN, o, h: Math.max(o, p) * 1.0002, l: Math.min(o, p) * 0.9998, c: p, v: 100 });
        }
      barre.set(t, sue);
    }
  });
  const barreDi = (t: string) => barre.get(t)!;
  const tutti = titoli.map((_, n) => n);

  test("«come oggi», tolti i limiti di operazioni e perdite, fa gli stessi conti dello studio", () => {
    const regole = regoleCon(titoli, senzaLimiti);
    const [q, gruppi] = [quadroDi(regole, giorni), gruppiDi(regole)!];
    titoli.forEach((t, n) => studiaTitolo(q, n, barreDi(t), gruppi));
    const ordine = inOrdine(gruppi);
    const c = conta(gruppi, ordine, [0, 1], 0, q);
    const e = simula(q, gruppi, ordine, titoli.map((t) => serieDi(barreDi(t), FUSO)), POLITICHE[0]!);
    expect(c.operazioni).toBeGreaterThan(10);
    expect([e.operazioni, e.vinte]).toEqual([c.operazioni, c.vinte]);
    e.lordi.forEach((x, g) => expect(x).toBeCloseTo(c.perGiorno[g]!, 6));
    e.netti.forEach((x, g) => expect(x * 10_000).toBeCloseTo(c.perGiorno[g]! - c.importoPerGiorno[g]! * COSTO, 3));
  });

  test("diviso tra più processi dà gli stessi conti, e coi limiti veri non li sfonda mai", () => {
    const regole = regoleCon(titoli);
    const uno = confronta(regole, giorni, [pezzo(regole, giorni, barreDi, tutti)]);
    expect(confronta(regole, giorni, [0, 1, 2].map((k) => pezzo(regole, giorni, barreDi, tutti.filter((n) => n % 3 === k))))).toEqual(uno);
    expect(uno.at(-1)!.cambi).toBeGreaterThan(0);
    for (const e of uno) {
      expect(e.operazioni).toBeLessThanOrEqual(3 * giorni.length);
      expect(e.prese).toHaveLength(e.operazioni);
    }
    const t = testo(uno, giorni.length, 2);
    expect(t).toContain("VERDETTO: non si può dare");
    expect(t).not.toMatch(/\bT[A-L]\b/); // nessun titolo
  });

  test("con un'uscita che non sa rifare si ferma", () => {
    expect(gruppiDi(leggiRegole(REGOLE_PROVA))).toBeNull();
  });
});

describe("il verdetto", () => {
  const e = (nome: string, netti: number[]): Esito => ({ nome, operazioni: 100, vinte: 50, cambi: 5, pieni: 9, lordi: netti, netti, prese: [0.001], rifiutate: [0.002] });
  const serie = (prima: number, dopo: number) => Array.from({ length: 100 }, (_, i) => (i < 70 ? prima : dopo) + (i % 2 ? 0.0004 : -0.0004));
  const oggi = e("come oggi", Array(100).fill(-0.0005));

  test("sceglie sulla prima parte, giudica sulla seconda, e sempre rispetto a oggi", () => {
    const v = verdetto([oggi, e("a", serie(0.002, -0.002)), e("b", serie(0.001, 0.002))]);
    expect(v.scelta.nome).toBe("a");
    expect(v.conviene).toBe(false);
    const w = verdetto([oggi, e("b", serie(0.001, -0.0001))]);
    expect(w.conviene).toBe(true);
    expect(w.dopo).toBeCloseTo(0.0004, 9);
    // meglio di oggi, ma ancora in perdita: lo dice
    expect(testo([oggi, e("b", serie(0.001, -0.0001))], 100, 3)).toContain("resta sotto zero anche così");
    expect(testo([oggi, e("a", serie(0.002, -0.002))], 100, 3)).toContain("non c'è prova che cambiare renda più che tenere");
    expect(media([])).toBe(0);
  });

  test("se i posti non sono mai pieni lo dice e non dà verdetti", () => {
    const t = testo([{ ...oggi, pieni: 0 }, e("a", serie(0, 0))], 100, 3);
    expect(t).toContain("non c'era niente da cambiare");
    expect(t).not.toContain("VERDETTO");
  });
});
