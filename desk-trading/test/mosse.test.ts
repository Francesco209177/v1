// «Non prendermi azioni ferme»: l'ingresso nuovo del menu e la sua prova sul passato. Prezzi inventati.
import { expect, test } from "bun:test";
import { INGRESSI_NUOVI, testoRegole, USCITE_MENU } from "../ricerca/candidate.ts";
import { GRUPPI, PROVE, studio } from "../ricerca/mosse.ts";
import type { Anno } from "../ricerca/tua.ts";
import { leggiRegole } from "../src/regole.ts";
import { conRegole } from "../src/strategia.ts";
import { esamina } from "../src/tecnico.ts";
import { alle, GIORNO, REGOLE_PROVA } from "./aiuti.ts";

const MIN = 60_000;
/** Ieri fermo a 100; oggi il prezzo di ogni minuto lo dice «p». L'ultimo minuto è quello delle 10:40. */
function barre(p: (m: number) => number) {
  const ieri = new Date(Date.parse(`${GIORNO}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const giorno = (g: string, a: string, prezzo: (m: number) => number) => {
    const da = alle(g, "09:30");
    return Array.from({ length: (alle(g, a) - da) / MIN + 1 }, (_, m) => {
      const [o, c] = [prezzo(Math.max(0, m - 1)), prezzo(m)];
      return { t: da + m * MIN, o, h: Math.max(o, c), l: Math.min(o, c), c, v: 1000 };
    });
  };
  return [...giorno(ieri, "15:59", () => 100), ...giorno(GIORNO, "10:40", p)];
}
const regole = (nome: string) => leggiRegole(conRegole(REGOLE_PROVA, testoRegole([...INGRESSI_NUOVI, { nome: "segue-1.5-dopo-30", idea: "", long: INGRESSI_NUOVI[0]!.long.split(" e (piu_alto")[0]!, short: INGRESSI_NUOVI[0]!.short.split(" e (piu_alto")[0]! }].find((i) => i.nome === nome)!, USCITE_MENU.find((u) => u.codice === "P")!, "insieme")));
const segnala = (nome: string, p: (m: number) => number) => esamina("ALFA", barre(p), regole(nome), new Date(alle(GIORNO, "10:41") + 1000), null).ingressi.map((x) => x.regola);

test("un'azione ferma che passa di un soffio l'1,5% non si prende più; una che si muove sì, long e short", () => {
  // l'ultimo minuto è il 70: prima ferma a +1,45%, poi appena sopra
  const ferma = (m: number) => (m < 70 ? 101.45 : 101.55);
  const viva = (m: number) => (m < 60 ? 100.8 : 100.8 + (m - 60) * 0.075);
  expect(segnala("segue-1.5-dopo-30", ferma)).toEqual(["segue-1-5-dopo-30-long"]);
  expect(segnala("segue-1.5-mosse", ferma)).toEqual([]);
  expect(segnala("segue-1.5-mosse", viva)).toEqual(["segue-1-5-mosse-long"]);
  expect(segnala("segue-1.5-mosse", (m) => 200 - viva(m))).toEqual(["segue-1-5-mosse-short"]);
  expect(segnala("segue-1.5-mosse", (m) => 200 - ferma(m))).toEqual([]);
});
test("il filtro aiuta solo se è meglio in tutti e due i periodi; il 2019–2023 si apre solo se è un guadagno", () => {
  const anni = (prima: number, dopo: number): Anno[] =>
    Array.from({ length: 20 }, (_, y) => {
      const giorni = Array.from({ length: 40 }, (_, i) => `${2004 + y}-03-${String(1 + (i % 28)).padStart(2, "0")}`);
      const conti = new Float64Array(40 * PROVE.length * 5);
      giorni.forEach((_, g) => PROVE.forEach((_, n) => { const x = (n === 6 ? (y < 7 ? prima : dopo) : -0.0005) + (g % 2 ? 0.0002 : -0.0002); [10, 10 * x, 10 * (x + 0.0005), 5, 5 * 0.003].forEach((v, k) => (conti[(g * PROVE.length + n) * 5 + k] = v)); }));
      return { giorni, conti };
    });
  expect([GRUPPI.length, PROVE.length]).toEqual([9, 18]);
  expect(studio(anni(-0.0003, -0.0002))).toMatchObject({ aiuta: true, buone: [] });
  expect(studio(anni(-0.0003, -0.0002)).testo).toContain("il 2019–2023 non si apre");
  expect(studio(anni(-0.0001, -0.0008))).toMatchObject({ aiuta: false, buone: [] });
  const si = studio(anni(0.0006, 0.0005));
  expect(si).toMatchObject({ aiuta: true, buone: [6] });
  expect(si.testo).toContain("REGGE");
});
