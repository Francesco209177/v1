// La strategia D di Londra: le funzioni pure di src/londra/d.ts contro il sorgente di ricerca, trascritto qui sotto così
// com'era (features, vector, score, fit, prepare, signal con la regola D, order e il conto di simulate), su dati finti.
import { describe, expect, test } from "bun:test";
import { classifica } from "../ricerca/londra/audit.ts";
import {
  addestra,
  apri,
  type BarraGrezza,
  type BarraM,
  barreBuone,
  type Candidato,
  classe,
  conti,
  D,
  etichetta,
  idoneita,
  indicatori,
  ordine,
  passoSegnale,
  passoUscita,
  punteggio,
  quantita,
  STRATEGIA,
  salto,
  scegli,
  segnaleD,
  statoSegnaleIniziale,
  vettore,
} from "../src/londra/d.ts";

// ───────────────────────────── il sorgente di riferimento (trascritto; «salto» è quello di d.ts, il file di allora non c'è)
/* biome-ignore-start lint: copia fedele del sorgente */
// biome-ignore lint/suspicious/noExplicitAny: copia del sorgente
type Q = any;
const t = 61;
function refAdd(s: Q, id: string, code: string, read: (m: number) => BarraGrezza[]) {
  if (s.short) return;
  const a: Q[] = [];
  let prev = 0;
  for (const m of s.minutes) {
    const r = read(m);
    if (classifica(r as Q) !== "valido" || (prev && salto(prev, r[0] as Q))) continue;
    const { o, h, l, c, v } = r[0] as Q;
    prev = c;
    a.push({ m: m - s.open, o, h, l, c, v });
  }
  const w = a.filter((b) => b.m >= 31 && b.m < t);
  if (w.length < 20 || w[0].m > 33 || w.at(-1).m !== 60 || (s.map.get(id)?.n ?? 0) >= w.length) return;
  const f = refFeatures(w, t);
  if (!f) return;
  s.map.set(id, { ...f, code, n: w.length, hi: Math.max(...w.map((x) => x.h)), lo: Math.min(...w.map((x) => x.l)), start: w.at(-1).c, b: a.filter((x) => x.m >= 61 && x.m <= s.end) });
}
function refFeatures(w: Q[], t: number) {
  const a = w.filter((b) => b.m < t - 10), b = w.filter((b) => b.m >= t - 10 && b.m < t - 5), c = w.filter((b) => b.m >= t - 5);
  if (b.length < 3 || c.length < 3) return null;
  const ret = (z: Q[]) => z.at(-1).c / z[0].o - 1, vol = (z: Q[]) => z.reduce((s, x) => s + x.v, 0) / z.length;
  const hi = Math.max(...w.map((x) => x.h)), lo = Math.min(...w.map((x) => x.l));
  return {
    r: ret(w), last: ret(c), acc: ret(c) - ret(b), range: hi / lo - 1, loc: hi > lo ? (w.at(-1).c - lo) / (hi - lo) - 0.5 : 0,
    flow: w.reduce((s, x) => s + Math.sign(x.c - x.o), 0) / w.length, volume: Math.log(vol(c) / vol(a)), burst: Math.log(vol(c) / vol(b)),
    rv: Math.sqrt(w.reduce((s, x) => s + (x.c / x.o - 1) ** 2, 0)),
  };
}
function refScore(w: Q, a: Q) { let z = 0; for (let i = 0; i < 18; i++) z += w[i] * a[i]; return 1 / (1 + Math.exp(-z)); }
function refFit(rows: Q[], g: number) {
  const count = rows.reduce((s, x) => s + Number(x.y >= g), 0);
  if (count < 10) return null;
  const D = 18;
  const w = new Float64Array(D); w[0] = Math.log(count / (rows.length - count));
  for (let it = 0; it < 25; it++) {
    const h = new Float64Array(D * D), b = new Float64Array(D);
    for (const x of rows) {
      const a = x.a, p = refScore(w, a), q = p * (1 - p), e = Number(x.y >= g) - p;
      for (let j = 0; j < D; j++) {
        b[j] += a[j] * e;
        const u = a[j] * q;
        for (let k = 0; k <= j; k++) h[j * D + k] += u * a[k];
      }
    }
    for (let j = 0; j < D; j++) {
      if (j) { h[j * D + j] += 5; b[j] -= 5 * w[j]; }
      for (let k = 0; k < j; k++) h[k * D + j] = h[j * D + k];
    }
    for (let j = 0; j < D; j++) {
      const z = h[j * D + j];
      for (let k = j + 1; k < D; k++) {
        const ratio = h[k * D + j] / z;
        b[k] -= ratio * b[j];
        for (let l = j; l < D; l++) h[k * D + l] -= ratio * h[j * D + l];
      }
    }
    for (let j = D - 1; j >= 0; j--) {
      for (let k = j + 1; k < D; k++) b[j] -= h[j * D + k] * b[k];
      b[j] /= h[j * D + j];
    }
    const delta = Math.max(...b.map(Math.abs));
    if (!isFinite(delta)) throw Error("Stima non valida");
    for (let j = 0; j < D; j++) w[j] += b[j] / Math.max(1, delta / 0.5);
    if (delta < 1e-6) return w;
  }
  throw Error("Mancata convergenza");
}
function refVector(x: Q, m: number) {
  return [1, x.r * 100, Math.abs(x.r) * 100, Math.abs(x.r - m) * 100, Math.abs(x.last) * 200, Math.abs(x.acc) * 200, Math.abs(x.loc) * 3, Math.abs(x.flow) * 5, x.range * 100, x.rv * 200, x.volume, x.burst, Math.abs(m) * 100, Math.abs(x.r) * 100 * x.volume, x.last * 200, x.acc * 200, x.flow * 5, m * 100].map((z) => Math.max(-6, Math.min(6, z)));
}
/** prepare(days) con un numero di sedute qualsiasi e «allenamento» al posto di 30 (il sorgente vuole 97 e 30). */
function refPrepare(days: Q[], allenamento: number) {
  const rows: Q[] = [];
  let model: Q;
  for (const [j, s] of days.entries()) {
    if (j === allenamento) {
      model = refFit(rows, 0.03);
      if (!model) throw Error("Eventi insufficienti");
    }
    const a = [...s.map.values()];
    s.map.clear(); s.picks = [];
    if (a.length < 50) continue;
    const m = a.reduce((n, x) => n + x.r, 0) / a.length;
    for (const x of a) {
      const f = refVector(x, m);
      if (j < allenamento) {
        const b = x.b.filter((u: Q) => u.m >= 63);
        if (!b.length || b[0].m > 64) continue;
        const p = b[0].o;
        const y = Math.max(...b.map((u: Q) => (u.m === s.end ? Math.abs(u.o / p - 1) : Math.max(u.h / p - 1, 1 - u.l / p))));
        rows.push({ a: f, y });
      } else x.score = refScore(model, f);
    }
    if (j >= allenamento) s.picks = a.sort((x, y) => y.score - x.score || x.code.localeCompare(y.code)).slice(0, 3);
  }
  return { model, rows, days: days.slice(allenamento) };
}
function refSignalD(x: Q, margin: number) {
  const hi = x.hi * (1 + margin), lo = x.lo * (1 - margin);
  let first = -1, v = 0;
  for (const b of x.b) {
    if (b.m >= 181) break;
    const z = b.c > hi ? 1 : b.c < lo ? -1 : 0;
    if (first < 0) { if (!z) continue; first = b.m; v = z; continue; }
    if (b.m - first > 10) break;
    if (b.c >= x.lo && b.c <= x.hi) return [b.m + 1, -v];
  }
}
function refOrder(x: Q, s: Q, when: number, v: number, goal: number, tr: boolean) {
  const first = x.b.find((b: Q) => b.m >= when + 2);
  if (!first || first.m > when + 3) return null;
  const p = first.o;
  let stop = p * (1 - v * 0.015), last = first, armed = false;
  const done = (u: number, b: Q, reason: string) => ({ p, u, v, m: b.m, reason });
  for (const b of x.b) {
    if (b.m < first.m) continue;
    if (b.m === s.end) return done(b.o, b, "tempo");
    last = b;
    if (v * (v === 1 ? b.l : b.h) <= v * stop) return done(v * Math.min(v * b.o, v * stop), b, armed ? "mobile" : "stop");
    const best = v === 1 ? b.h : b.l;
    if ((best / p - 1) * v >= goal) return done(p * (1 + v * goal), b, "target");
    if (tr && (best / p - 1) * v >= 0.02) { armed = true; stop = v * Math.max(v * stop, v * best - p * 0.01); }
  }
  return done(last.c, last, "stima");
}
function refSimulateD(days: Q[]) {
  let cap = 10000, n = 0, est = 0, skip = 0;
  const trades: Q[] = [];
  for (const s of days) {
    const start = cap;
    for (const x of s.picks) {
      const sig = refSignalD(x, 0.002);
      if (!sig) continue;
      const [when, v] = sig;
      const z = refOrder(x, s, when, v, 0.07, false);
      if (!z) { skip++; continue; }
      const scale = 100, qty = Math.floor((start * 0.19 * scale) / z.p);
      if (!qty) continue;
      const net = (qty * (v * (z.u - z.p) - 0.001 * (z.p + z.u) - 0.005 * (v === 1 ? z.p : z.u))) / scale;
      cap += net; n++; est += +(z.reason === "stima");
      trades.push({ date: s.date, code: x.code, when, v, ...z, qty, net });
    }
  }
  return { cap, n, est, skip, trades };
}
/* biome-ignore-end */

// ───────────────────────────── dati finti

/** Un generatore di numeri a caso che si ripete (mulberry32). */
function aCaso(seme: number) {
  let a = seme >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

const MINUTI = Array.from({ length: 975 - 511 + 1 }, (_, i) => 511 + i).filter((m) => !(m >= 720 && m < 722));

/** Una seduta finta: per ogni titolo le barre per minuto (alcune mancano, alcune sono rotte, una volta un salto ×100). */
function seduta(rnd: () => number, titoli: number, giorno: number): Map<string, Map<number, BarraGrezza[]>> {
  const fuori = new Map<string, Map<number, BarraGrezza[]>>();
  for (let k = 0; k < titoli; k++) {
    const codice = `T${String(k).padStart(3, "0")}`;
    const barre = new Map<number, BarraGrezza[]>();
    let p = 500 + 4000 * rnd();
    const vol = 0.0008 + 0.004 * rnd() * (rnd() < 0.15 ? 4 : 1);
    const scatto = rnd() < 0.3 ? 571 + Math.floor(rnd() * 100) : -1;
    for (const m of MINUTI) {
      if (rnd() < 0.04) continue; // manca
      const spinta = m === scatto ? (rnd() < 0.5 ? 1 : -1) * 0.012 : 0;
      const o = p;
      const c = Math.max(1, o * (1 + spinta + vol * (rnd() * 2 - 1) * 1.7));
      const h = Math.max(o, c) * (1 + vol * rnd());
      const l = Math.min(o, c) * (1 - vol * rnd());
      p = c;
      let b: BarraGrezza = { o, h, l, c, v: Math.floor(100 + 5000 * rnd()) };
      if (rnd() < 0.01) b = { ...b, v: 0 }; // volume zero
      if (rnd() < 0.005) b = { ...b, h: b.l! * 0.9 }; // incoerente
      if (k === 7 && giorno === 3 && m === 600) b = { o: o / 100, h: h / 100, l: l / 100, c: c / 100, v: 10 }; // salto di scala
      const lista = [b];
      if (rnd() < 0.003) lista.push({ ...b, c: b.c! * 1.001 }); // due barre diverse nello stesso minuto
      barre.set(m, lista);
    }
    fuori.set(codice, barre);
  }
  return fuori;
}

function giornate(quante: number, titoli: number, seme: number) {
  const rnd = aCaso(seme);
  return Array.from({ length: quante }, (_, g) => ({ date: `2023-09-${String(g + 1).padStart(2, "0")}`, dati: seduta(rnd, titoli, g) }));
}

describe("Londra D: funzioni pure uguali al sorgente", () => {
  const sedute = giornate(36, 64, 20231229);

  // il sorgente
  const refDays = sedute.map((s) => ({ date: s.date, map: new Map(), minutes: MINUTI, short: false, open: 480, end: 495 }));
  sedute.forEach((s, i) => {
    for (const [codice, barre] of s.dati) refAdd(refDays[i], codice, codice, (m) => barre.get(m) ?? []);
  });
  const candidatiRef = refDays.map((d) => new Map(d.map));
  const rif = refPrepare(refDays, 30);
  const simRif = refSimulateD(rif.days);

  // le funzioni di d.ts
  const miei = sedute.map((s) => {
    const idonei: Candidato[] = [];
    for (const [codice, barre] of s.dati) {
      const r = idoneita(barreBuone(MINUTI, (m) => barre.get(m) ?? []));
      if ("ok" in r) idonei.push({ ...r.ok, codice });
    }
    return idonei;
  });

  test("gli stessi titoli idonei, con gli stessi indicatori e le stesse barre", () => {
    let quanti = 0;
    miei.forEach((idonei, i) => {
      const ref = candidatiRef[i]!;
      expect(idonei.map((x) => x.codice).sort()).toEqual([...ref.keys()].sort());
      for (const x of idonei) {
        const { code, score: _s, ...y } = ref.get(x.codice);
        expect(code).toBe(x.codice);
        expect({ ...x }).toEqual({ ...y, codice: x.codice });
        quanti++;
      }
    });
    expect(quanti).toBeGreaterThan(36 * 50);
  });

  test("lo stesso vettore e lo stesso modello datato", () => {
    const righe: { a: number[]; y: number }[] = [];
    for (const idonei of miei.slice(0, 30)) {
      if (idonei.length < 50) continue;
      const m = idonei.reduce((n, x) => n + x.r, 0) / idonei.length;
      for (const x of idonei) {
        const a = vettore(x, m);
        expect(a).toEqual(refVector(x, m));
        const y = etichetta(x.b);
        if (y !== null) righe.push({ a, y });
      }
    }
    expect(righe).toEqual(rif.rows);
    const w = addestra(righe);
    expect(w).not.toBeNull();
    expect(Array.from(w!)).toEqual(Array.from(rif.model));
    expect(w!.length).toBe(D);
    expect(righe.filter((r) => r.y >= 0.03).length).toBeGreaterThanOrEqual(10);
  });

  test("gli stessi tre titoli scelti, gli stessi segnali e le stesse operazioni", () => {
    const w = rif.model as Float64Array;
    let cap = 10000;
    const operazioni: unknown[] = [];
    miei.slice(30).forEach((idonei, i) => {
      const scelta = scegli(idonei, w);
      const refPicks = rif.days[i].picks;
      expect(scelta ? scelta.titoli.map((x) => x.codice) : []).toEqual(refPicks.map((x: Q) => x.code));
      if (!scelta) return;
      const inizio = cap;
      for (const x of scelta.titoli) {
        const s = segnaleD(x);
        expect(s ?? undefined).toEqual(refSignalD(x, 0.002));
        if (!s) continue;
        const z = ordine(x.b, s[0], s[1]);
        if (!z) continue;
        const q = quantita(inizio, z.p, 100);
        if (!q) continue;
        const c = conti(q, z.p, z.u, s[1], 100);
        cap += c.netto;
        operazioni.push({ date: sedute[30 + i]!.date, code: x.codice, when: s[0], v: s[1], p: z.p, u: z.u, m: z.m, reason: z.motivo, qty: q, net: c.netto });
      }
    });
    expect(operazioni).toEqual(simRif.trades.map((t: Q) => ({ date: t.date, code: t.code, when: t.when, v: t.v, p: t.p, u: t.u, m: t.m, reason: t.reason, qty: t.qty, net: t.net })));
    expect(cap).toBe(simRif.cap);
    expect(simRif.n).toBeGreaterThan(0);
  });

  test("punteggio uguale a score()", () => {
    const rnd = aCaso(7);
    for (let i = 0; i < 50; i++) {
      const w = Array.from({ length: D }, () => rnd() * 2 - 1);
      const a = Array.from({ length: D }, () => rnd() * 12 - 6);
      expect(punteggio(w, a)).toBe(refScore(w, a));
    }
  });
});

describe("Londra D: casi scritti a mano", () => {
  const barra = (m: number, o: number, h: number, l: number, c: number): BarraM => ({ m, o, h, l, c, v: 100 });
  const x = { hi: 1000, lo: 980 };

  test("rottura in alto e rientro entro 10 minuti → SHORT alla fine della barra di rientro", () => {
    const b = [barra(61, 999, 1001, 998, 1000), barra(62, 1000, 1003, 1000, 1002.5), barra(63, 1002, 1002, 995, 996)];
    expect(segnaleD({ ...x, b })).toEqual([64, -1]);
  });

  test("rottura in basso e rientro → LONG", () => {
    const b = [barra(70, 981, 982, 977, 977.9), barra(72, 978, 982, 978, 981)];
    expect(segnaleD({ ...x, b })).toEqual([73, 1]);
  });

  test("la chiusura deve superare il margine dello 0,20%: 1002 non basta, 1002,01 sì", () => {
    expect(segnaleD({ ...x, b: [barra(61, 1000, 1002, 999, 1002), barra(62, 1001, 1001, 990, 990)] })).toBeNull();
    expect(segnaleD({ ...x, b: [barra(61, 1000, 1003, 999, 1002.01), barra(62, 1001, 1001, 990, 990)] })).toEqual([63, -1]);
  });

  test("rientro dopo più di 10 minuti: scaduto, e niente seconda possibilità", () => {
    const b = [barra(61, 1000, 1004, 1000, 1003), barra(72, 1000, 1000, 990, 990), barra(80, 1000, 1004, 1000, 1003), barra(82, 999, 999, 990, 990)];
    const s = statoSegnaleIniziale();
    const decisioni = b.map((q) => passoSegnale(s, x, q));
    expect(decisioni.every((d) => d === null)).toBe(true);
    expect(s.esito).toBe("scaduto");
  });

  test("dopo le 11:00 non si guarda più (la barra 181 chiude la finestra)", () => {
    expect(segnaleD({ ...x, b: [barra(181, 1000, 1004, 1000, 1003), barra(182, 999, 999, 990, 990)] })).toBeNull();
    expect(segnaleD({ ...x, b: [barra(180, 1000, 1004, 1000, 1003), barra(181, 999, 999, 990, 990)] })).toBeNull();
    expect(segnaleD({ ...x, b: [barra(179, 1000, 1004, 1000, 1003), barra(180, 999, 999, 990, 990)] })).toEqual([181, -1]);
  });

  test("il rientro vale con la chiusura tra L e H compresi", () => {
    expect(segnaleD({ ...x, b: [barra(61, 1000, 1004, 1000, 1003), barra(62, 1001, 1001, 1000, 1000)] })).toEqual([63, -1]);
    expect(segnaleD({ ...x, b: [barra(61, 1000, 1004, 1000, 1003), barra(62, 1001, 1001, 1000, 1000.5)] })).toBeNull();
  });

  test("entrata alla prima apertura dalla quando+2, mai oltre la quando+3", () => {
    const b = [barra(64, 100, 100, 100, 100), barra(65, 101, 101, 101, 101), barra(66, 102, 102, 102, 102)];
    expect(ordine(b, 64, 1)!.p).toBe(102);
    expect(ordine(b.slice(0, 2), 64, 1)).toBeNull();
    expect(ordine([barra(67, 103, 103, 103, 103)], 64, 1)!.p).toBe(103);
    expect(ordine([barra(68, 103, 103, 103, 103)], 64, 1)).toBeNull();
    // saputo tardi: la prima barra possibile si sposta, la scadenza no
    expect(ordine([barra(66, 102, 102, 102, 102), barra(67, 103, 103, 103, 103)], 64, 1, 495, 67)!.p).toBe(103);
    expect(ordine([barra(66, 102, 102, 102, 102), barra(67, 103, 103, 103, 103)], 64, 1, 495, 68)).toBeNull();
  });

  test("stop e obiettivo nella stessa barra: vince lo stop; con un buco sfavorevole si esce all'apertura", () => {
    const a = apri(100, 1, 70);
    expect(passoUscita(a, barra(71, 99.9, 108, 98, 100))).toEqual({ u: 98.5, motivo: "stop", m: 71 });
    expect(passoUscita(a, barra(71, 97, 98, 96, 97))).toEqual({ u: 97, motivo: "stop", m: 71 });
    expect(passoUscita(a, barra(71, 101, 107.5, 99, 106))).toEqual({ u: 107, motivo: "target", m: 71 });
    const s = apri(100, -1, 70);
    expect(passoUscita(s, barra(71, 100, 101.6, 92, 95))).toMatchObject({ motivo: "stop", m: 71 });
    expect(passoUscita(s, barra(71, 100, 101.6, 92, 95))!.u).toBeCloseTo(101.5, 10);
    expect(passoUscita(s, barra(71, 103, 104, 102, 103))).toEqual({ u: 103, motivo: "stop", m: 71 });
    expect(passoUscita(s, barra(71, 99, 99.5, 92.9, 95))!.motivo).toBe("target");
  });

  test("alle 16:15 si esce all'apertura; se la barra manca, chiusura stimata sull'ultima", () => {
    expect(ordine([barra(70, 100, 100, 100, 100), barra(495, 100.5, 101, 99, 100)], 68, 1)).toMatchObject({ u: 100.5, motivo: "tempo", m: 495 });
    expect(ordine([barra(70, 100, 100, 100, 100), barra(494, 100.2, 100.6, 99.8, 100.4)], 68, 1)).toMatchObject({ u: 100.4, motivo: "stima", m: 494 });
  });

  test("costi: 0,10% per lato e 0,50% sull'acquisto (lo short paga la copertura)", () => {
    // 100 azioni a 1000 pence = 1000 sterline
    const long = conti(100, 1000, 1010, 1, 100);
    expect(long.lordo).toBeCloseTo(10, 10);
    expect(long.costi).toBeCloseTo(1 + 1.01 + 5, 10);
    expect(long.netto).toBeCloseTo(10 - 7.01, 10);
    const short = conti(100, 1000, 990, -1, 100);
    expect(short.lordo).toBeCloseTo(10, 10);
    expect(short.costi).toBeCloseTo(1 + 0.99 + 4.95, 10);
    expect(short.netto).toBeCloseTo(10 - 6.94, 10);
    // un titolo in sterline (scala 1): stessa operazione, stessi conti
    expect(conti(100, 10, 10.1, 1, 1).netto).toBeCloseTo(long.netto, 10);
  });

  test("quantità: 19% del capitale di inizio giornata, per difetto, conversione pence/sterline", () => {
    expect(quantita(10000, 2500, 100)).toBe(76); // 1900 £ / 25 £
    expect(quantita(10000, 25, 1)).toBe(76);
    expect(quantita(10000, 250000, 100)).toBe(0);
    expect(STRATEGIA.quota * 3).toBeLessThan(1); // tre posizioni insieme: niente leva
  });

  test("le barre: classi come l'audit, salti di scala fuori, buchi mai riempiti", () => {
    expect(classe([])).toBe("assente");
    expect(classe([{ o: 1, h: 2, l: 1, c: 2, v: 0 }])).toBe("volume_zero");
    expect(classe([{ o: 1, h: 2, l: 1, c: 2, v: 5 }, { o: 1, h: 2, l: 1, c: 2.1, v: 5 }])).toBe("invalido");
    expect(classe([{ o: 1, h: 0.5, l: 1, c: 2, v: 5 }])).toBe("invalido");
    expect(salto(2500, { o: 25, h: 25, l: 25, c: 25 })).toBe(true);
    expect(salto(25, { o: 2500, h: 2500, l: 2500, c: 2500 })).toBe(true);
    expect(salto(2500, { o: 2400, h: 2600, l: 2300, c: 2550 })).toBe(false);
    const dati = new Map<number, BarraGrezza[]>([
      [511, [{ o: 2500, h: 2510, l: 2490, c: 2505, v: 10 }]],
      [513, [{ o: 25, h: 25.1, l: 24.9, c: 25.05, v: 10 }]],
      [514, [{ o: 2505, h: 2510, l: 2500, c: 2508, v: 10 }]],
    ]);
    expect(barreBuone([511, 512, 513, 514], (m) => dati.get(m) ?? []).map((b) => b.m)).toEqual([31, 34]);
  });

  test("idoneità: 20 minuti, uno nei primi tre, l'ultimo, tre per blocco", () => {
    const tutti = Array.from({ length: 30 }, (_, i) => barra(31 + i, 100, 101, 99, 100));
    expect("ok" in idoneita(tutti)).toBe(true);
    expect(idoneita(tutti.slice(11))).toEqual({ no: "meno di 20 minuti validi" });
    expect(idoneita(tutti.filter((b) => b.m > 33))).toEqual({ no: "nessun minuto nei primi tre" });
    expect(idoneita(tutti.filter((b) => b.m !== 60))).toEqual({ no: "manca l'ultimo minuto" });
    expect(idoneita(tutti.filter((b) => b.m < 51 || b.m > 53))).toEqual({ no: "pochi minuti negli ultimi blocchi" });
    expect(indicatori(tutti)!.loc).toBe(0);
  });

  test("scelta: servono 50 idonei; a parità di punteggio vale il codice", () => {
    const base = { r: 0, last: 0, acc: 0, range: 0, loc: 0, flow: 0, volume: 0, burst: 0, rv: 0, n: 30, hi: 1, lo: 1, start: 1, b: [] };
    const cinquanta = Array.from({ length: 50 }, (_, i) => ({ ...base, codice: `Z${String(49 - i).padStart(2, "0")}` }));
    const w = new Float64Array(D);
    expect(scegli(cinquanta.slice(1), w)).toBeNull();
    expect(scegli(cinquanta, w)!.titoli.map((x) => x.codice)).toEqual(["Z00", "Z01", "Z02"]);
  });
});

describe("Londra D: il modello datato", () => {
  test("la versione è un'impronta dei pesi: sempre uguale per gli stessi pesi, diversa per pesi diversi", async () => {
    const { versioneDi } = await import("../src/londra/modello.ts");
    const a = versioneDi([0.1, -0.2, 0.3]);
    expect(a).toMatch(/^D-2023H2-[0-9a-f]{10}$/);
    expect(versioneDi([0.1, -0.2, 0.3])).toBe(a);
    expect(versioneDi(new Float64Array([0.1, -0.2, 0.3]))).toBe(a);
    expect(versioneDi([0.1, -0.2, 0.31])).not.toBe(a);
  });

  test("senza i dati di ricerca non si congela niente, e lo dice", async () => {
    const { mkdtempSync, existsSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { congela } = await import("../src/londra/modello.ts");
    const { fileModello } = await import("../src/londra/archivio.ts");
    const casa = mkdtempSync(join(tmpdir(), "londra-modello-"));
    const ricerca = mkdtempSync(join(tmpdir(), "londra-ricerca-"));
    try {
      expect(() => congela(casa, ricerca)).toThrow("Non trovo i dati di ricerca di Londra");
      expect(existsSync(fileModello(casa))).toBe(false);
    } finally {
      rmSync(casa, { recursive: true, force: true });
      rmSync(ricerca, { recursive: true, force: true });
    }
  });
});
