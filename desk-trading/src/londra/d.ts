// Londra · SIMULAZIONE SPERIMENTALE · D — Falsa rottura.
//
// Solo funzioni pure, trascritte dal sorgente di ricerca del «Cacciatore di volatilità» (features, vector, score, fit,
// signal con la regola D, order, il conto di simulate): niente rete, niente file, niente orologio. Le usano il motore
// della giornata (giornata.ts), il modello datato (modello.ts) e le prove, che le confrontano col sorgente su dati finti.
//
// I minuti «m» contano dalle 08:00 di Londra: la finestra è 31..60 (08:31–09:00), la scelta alle 61 (09:01), i segnali
// sulle barre fino alla 180 (11:00), l'uscita per tempo alla 495 (16:15). Una barra «m» va da m a m+1: è chiusa al
// minuto m+1.
//
// Non è una strategia validata né redditizia: sul periodo di ricerca (67 sedute del 2023) ha perso lo 0,25%.

export const STRATEGIA = Object.freeze({
  nome: "D — Falsa rottura",
  regola: "D" as const,
  /** margine oltre il massimo e il minimo della finestra (0,20%) */
  margine: 0.002,
  /** obiettivo e stop dell'operazione, simmetrici rispetto all'entrata */
  obiettivo: 0.07,
  stop: 0.015,
  /** stop mobile spento */
  mobile: false,
  /** la soglia dell'evento con cui si addestra il modello (non è l'obiettivo) */
  sogliaEvento: 0.03,
  /** quota del capitale di inizio giornata per posizione */
  quota: 0.19,
  /** costi: 0,10% del controvalore per lato e 0,50% su ogni acquisto (anche la copertura dello short) */
  costoLato: 0.001,
  bollo: 0.005,
  titoli: 3,
  minimoIdonei: 50,
});

/** Le dimensioni del vettore del modello. */
export const D = 18;
/** 08:00 di Londra, in minuti dalla mezzanotte */
export const APERTURA = 480;
/** la scelta: alle 09:01, sulle barre della finestra (m da 31 a 60 compresi) */
export const T = 61;
export const FINESTRA_DA = 31;
/** le barre dei segnali vanno fino alla 180 (11:00) compresa */
export const FINE_SEGNALI = 181;
/** 16:15: l'uscita per tempo, all'apertura di questa barra */
export const FINE = 495;
/** la rottura vale se il rientro arriva entro 10 minuti */
export const RIENTRO_MINUTI = 10;
/** l'approvazione simulata dopo 90 secondi; l'entrata entro 3 minuti dalla decisione */
export const APPROVAZIONE_MS = 90_000;
export const SCADENZA_MINUTI = 3;

export interface BarraM {
  /** minuto dalle 08:00 di Londra */
  m: number;
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

/** Gli indicatori della finestra (features del sorgente). */
export interface Indicatori {
  r: number;
  last: number;
  acc: number;
  range: number;
  loc: number;
  flow: number;
  volume: number;
  burst: number;
  rv: number;
}

/** Un titolo idoneo della giornata: gli indicatori, il massimo H e il minimo L della finestra e le barre dopo le 09:01. */
export interface Candidato extends Indicatori {
  codice: string;
  /** barre valide nella finestra */
  n: number;
  hi: number;
  lo: number;
  /** la chiusura dell'ultima barra della finestra */
  start: number;
  /** le barre dalla 61 alla FINE comprese */
  b: BarraM[];
}

/** features(w, t) */
export function indicatori(w: BarraM[], t = T): Indicatori | null {
  const a = w.filter((b) => b.m < t - 10);
  const b = w.filter((x) => x.m >= t - 10 && x.m < t - 5);
  const c = w.filter((x) => x.m >= t - 5);
  if (b.length < 3 || c.length < 3) return null;
  const ret = (z: BarraM[]) => z.at(-1)!.c / z[0]!.o - 1;
  const vol = (z: BarraM[]) => z.reduce((s, x) => s + x.v, 0) / z.length;
  const hi = Math.max(...w.map((x) => x.h));
  const lo = Math.min(...w.map((x) => x.l));
  return {
    r: ret(w),
    last: ret(c),
    acc: ret(c) - ret(b),
    range: hi / lo - 1,
    loc: hi > lo ? (w.at(-1)!.c - lo) / (hi - lo) - 0.5 : 0,
    flow: w.reduce((s, x) => s + Math.sign(x.c - x.o), 0) / w.length,
    volume: Math.log(vol(c) / vol(a)),
    burst: Math.log(vol(c) / vol(b)),
    rv: Math.sqrt(w.reduce((s, x) => s + (x.c / x.o - 1) ** 2, 0)),
  };
}

/** vector(x, m): «m» è la media dei rendimenti della finestra di tutti i titoli idonei della giornata. */
export function vettore(x: Indicatori, m: number): number[] {
  return [
    1,
    x.r * 100,
    Math.abs(x.r) * 100,
    Math.abs(x.r - m) * 100,
    Math.abs(x.last) * 200,
    Math.abs(x.acc) * 200,
    Math.abs(x.loc) * 3,
    Math.abs(x.flow) * 5,
    x.range * 100,
    x.rv * 200,
    x.volume,
    x.burst,
    Math.abs(m) * 100,
    Math.abs(x.r) * 100 * x.volume,
    x.last * 200,
    x.acc * 200,
    x.flow * 5,
    m * 100,
  ].map((z) => Math.max(-6, Math.min(6, z)));
}

/** score(w, a) */
export function punteggio(w: ArrayLike<number>, a: ArrayLike<number>): number {
  let z = 0;
  for (let i = 0; i < D; i++) z += w[i]! * a[i]!;
  return 1 / (1 + Math.exp(-z));
}

/** fit(rows, g): regressione logistica con 25 passi di Newton e cresta 5 (non sull'intercetta). null se gli eventi sono meno di 10. */
export function addestra(righe: { a: number[]; y: number }[], g = STRATEGIA.sogliaEvento): Float64Array | null {
  const count = righe.reduce((s, x) => s + Number(x.y >= g), 0);
  if (count < 10) return null;
  const w = new Float64Array(D);
  w[0] = Math.log(count / (righe.length - count));
  for (let it = 0; it < 25; it++) {
    const h = new Float64Array(D * D);
    const b = new Float64Array(D);
    for (const x of righe) {
      const a = x.a;
      const p = punteggio(w, a);
      const q = p * (1 - p);
      const e = Number(x.y >= g) - p;
      for (let j = 0; j < D; j++) {
        b[j]! += a[j]! * e;
        const u = a[j]! * q;
        for (let k = 0; k <= j; k++) h[j * D + k]! += u * a[k]!;
      }
    }
    for (let j = 0; j < D; j++) {
      if (j) {
        h[j * D + j]! += 5;
        b[j]! -= 5 * w[j]!;
      }
      for (let k = 0; k < j; k++) h[k * D + j] = h[j * D + k]!;
    }
    for (let j = 0; j < D; j++) {
      const z = h[j * D + j]!;
      for (let k = j + 1; k < D; k++) {
        const ratio = h[k * D + j]! / z;
        b[k]! -= ratio * b[j]!;
        for (let l = j; l < D; l++) h[k * D + l]! -= ratio * h[j * D + l]!;
      }
    }
    for (let j = D - 1; j >= 0; j--) {
      for (let k = j + 1; k < D; k++) b[j]! -= h[j * D + k]! * b[k]!;
      b[j]! /= h[j * D + j]!;
    }
    const delta = Math.max(...Array.from(b, Math.abs));
    if (!Number.isFinite(delta)) throw new Error("Stima non valida");
    for (let j = 0; j < D; j++) w[j]! += b[j]! / Math.max(1, delta / 0.5);
    if (delta < 1e-6) return w;
  }
  throw new Error("Mancata convergenza");
}

// ───────────────────────────── i minuti di un titolo

/** Una barra grezza come la dà la fonte: i numeri possono mancare. */
export interface BarraGrezza {
  o: number | null;
  h: number | null;
  l: number | null;
  c: number | null;
  v: number | null;
}

export type Classe = "valido" | "volume_zero" | "invalido" | "assente";

/** Come classifica() dell'audit: più barre diverse nello stesso minuto, prezzi incoerenti o mancanti → invalido. */
export function classe(barre: BarraGrezza[]): Classe {
  if (!barre.length) return "assente";
  const p = barre[0]!;
  if (!barre.every((b) => b.o === p.o && b.h === p.h && b.l === p.l && b.c === p.c && b.v === p.v)) return "invalido";
  const { o, h, l, c, v } = p;
  if (o === null || h === null || l === null || c === null || v === null) return "invalido";
  if (!(o > 0 && h > 0 && l > 0 && c > 0) || v < 0) return "invalido";
  if (!(h >= l && h >= o && h >= c && l <= o && l <= c)) return "invalido";
  return v === 0 ? "volume_zero" : "valido";
}

/**
 * Un salto di scala (pence ↔ sterline, ×100): la barra è lontana almeno 20 volte dall'ultima chiusura valida. Il
 * sorgente usava salto() di un file di ricerca che non è in questo progetto: qui la soglia è scritta e provata.
 */
export const SOGLIA_SALTO = 20;
export function salto(prima: number, b: { o: number; h: number; l: number; c: number }): boolean {
  const alto = Math.max(b.o, b.h, b.l, b.c) / prima;
  const basso = prima / Math.min(b.o, b.h, b.l, b.c);
  return alto >= SOGLIA_SALTO || basso >= SOGLIA_SALTO;
}

/**
 * Le barre buone di un titolo in una seduta (la prima metà di add()): per ogni minuto atteso, nell'ordine, solo le
 * barre «valide» e senza salto di scala rispetto all'ultima chiusura valida. Mai riempire i buchi.
 * «minuti» sono minuti dalla mezzanotte di Londra (aste escluse), «leggi» dà le barre grezze di quel minuto.
 */
export function barreBuone(minuti: number[], leggi: (minuto: number) => BarraGrezza[], apertura = APERTURA): BarraM[] {
  const a: BarraM[] = [];
  let prima = 0;
  for (const m of minuti) {
    const r = leggi(m);
    if (classe(r) !== "valido") continue;
    const x = r[0] as { o: number; h: number; l: number; c: number; v: number };
    if (prima && salto(prima, x)) continue;
    prima = x.c;
    a.push({ m: m - apertura, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v });
  }
  return a;
}

/** Perché un titolo non è idoneo (per il registro e la pagina; nessun prezzo). */
export type NonIdoneo = "meno di 20 minuti validi" | "nessun minuto nei primi tre" | "manca l'ultimo minuto" | "pochi minuti negli ultimi blocchi";

/** La seconda metà di add(): idoneità e indicatori sulla finestra 31..60. */
export function idoneita(a: BarraM[], fine = FINE): { ok: Omit<Candidato, "codice"> } | { no: NonIdoneo } {
  const w = a.filter((b) => b.m >= FINESTRA_DA && b.m < T);
  if (w.length < 20) return { no: "meno di 20 minuti validi" };
  if (w[0]!.m > FINESTRA_DA + 2) return { no: "nessun minuto nei primi tre" };
  if (w.at(-1)!.m !== T - 1) return { no: "manca l'ultimo minuto" };
  const f = indicatori(w, T);
  if (!f) return { no: "pochi minuti negli ultimi blocchi" };
  return {
    ok: {
      ...f,
      n: w.length,
      hi: Math.max(...w.map((x) => x.h)),
      lo: Math.min(...w.map((x) => x.l)),
      start: w.at(-1)!.c,
      b: a.filter((x) => x.m >= T && x.m <= fine),
    },
  };
}

/** La media dei rendimenti della finestra dei titoli idonei (la «m» di vector). */
export const mediaMercato = (idonei: Pick<Indicatori, "r">[]): number => idonei.reduce((n, x) => n + x.r, 0) / idonei.length;

/** I tre punteggi più alti, a parità il codice; con meno di 50 idonei la giornata non si fa. */
export function scegli<X extends Candidato>(idonei: X[], modello: ArrayLike<number>): { titoli: (X & { punteggio: number })[]; m: number } | null {
  if (idonei.length < STRATEGIA.minimoIdonei) return null;
  const m = mediaMercato(idonei);
  const conPunti = idonei.map((x) => ({ ...x, punteggio: punteggio(modello, vettore(x, m)) }));
  conPunti.sort((x, y) => y.punteggio - x.punteggio || x.codice.localeCompare(y.codice));
  return { titoli: conPunti.slice(0, STRATEGIA.titoli), m };
}

/** L'etichetta di addestramento di un titolo (il massimo movimento dopo le 09:03); null se la prima barra arriva tardi. */
export function etichetta(b: BarraM[], fine = FINE): number | null {
  const dopo = b.filter((u) => u.m >= 63);
  if (!dopo.length || dopo[0]!.m > 64) return null;
  const p = dopo[0]!.o;
  return Math.max(...dopo.map((u) => (u.m === fine ? Math.abs(u.o / p - 1) : Math.max(u.h / p - 1, 1 - u.l / p))));
}

// ───────────────────────────── la falsa rottura

export interface StatoSegnale {
  /** il minuto della prima rottura; -1 se non c'è ancora */
  primo: number;
  /** +1 rottura in alto, -1 in basso */
  verso: 0 | 1 | -1;
  /** finita: segnale dato, oppure scaduto o finestra chiusa (niente seconda possibilità) */
  finito: boolean;
  /** perché è finito */
  esito?: "rientro" | "scaduto" | "finestra chiusa";
}

export const statoSegnaleIniziale = (): StatoSegnale => ({ primo: -1, verso: 0, finito: false });

/**
 * Un passo del signal() con la regola D, barra per barra (chiuse, in ordine). Restituisce la decisione [quando, verso]:
 * «quando» è il minuto di fine della barra di rientro, il verso è contrario alla rottura (SHORT dopo una rottura in alto).
 */
export function passoSegnale(s: StatoSegnale, x: Pick<Candidato, "hi" | "lo">, b: BarraM, margine = STRATEGIA.margine): [number, 1 | -1] | null {
  if (s.finito) return null;
  if (b.m >= FINE_SEGNALI) {
    s.finito = true;
    s.esito = s.primo < 0 ? "finestra chiusa" : "scaduto";
    return null;
  }
  const alto = x.hi * (1 + margine);
  const basso = x.lo * (1 - margine);
  const z = b.c > alto ? 1 : b.c < basso ? -1 : 0;
  if (s.primo < 0) {
    if (!z) return null;
    s.primo = b.m;
    s.verso = z;
    return null;
  }
  if (b.m - s.primo > RIENTRO_MINUTI) {
    s.finito = true;
    s.esito = "scaduto";
    return null;
  }
  if (b.c >= x.lo && b.c <= x.hi) {
    s.finito = true;
    s.esito = "rientro";
    return [b.m + 1, -s.verso as 1 | -1];
  }
  return null;
}

/** signal(x, s, 'D', margine) su tutte le barre: la decisione, o null. */
export function segnaleD(x: Pick<Candidato, "hi" | "lo" | "b">, margine = STRATEGIA.margine): [number, 1 | -1] | null {
  const s = statoSegnaleIniziale();
  for (const b of x.b) {
    const d = passoSegnale(s, x, b, margine);
    if (d) return d;
    if (s.finito) return null;
  }
  return null;
}

// ───────────────────────────── l'operazione

export type MotivoUscita = "target" | "stop" | "tempo" | "stima";

export interface Aperta {
  /** prezzo d'entrata (nella valuta della fonte: pence per i titoli in GBX) */
  p: number;
  verso: 1 | -1;
  stopA: number;
  /** il minuto della barra d'entrata */
  m: number;
}

export const apri = (p: number, verso: 1 | -1, m: number, stop = STRATEGIA.stop): Aperta => ({ p, verso, m, stopA: p * (1 - verso * stop) });

/**
 * Un passo di order() senza stop mobile: la barra «b» (dalla barra d'entrata compresa) chiude la posizione? Prima il
 * tempo (alla 16:15 si esce all'apertura), poi lo stop (prevale se nella stessa barra c'è anche l'obiettivo; con un
 * buco sfavorevole si esce all'apertura), poi l'obiettivo.
 */
export function passoUscita(a: Aperta, b: BarraM, fine = FINE, obiettivo = STRATEGIA.obiettivo): { u: number; motivo: MotivoUscita; m: number } | null {
  const v = a.verso;
  if (b.m === fine) return { u: b.o, motivo: "tempo", m: b.m };
  if (v * (v === 1 ? b.l : b.h) <= v * a.stopA) return { u: v * Math.min(v * b.o, v * a.stopA), motivo: "stop", m: b.m };
  const meglio = v === 1 ? b.h : b.l;
  if ((meglio / a.p - 1) * v >= obiettivo) return { u: a.p * (1 + v * obiettivo), motivo: "target", m: b.m };
  return null;
}

export interface Esito {
  p: number;
  u: number;
  verso: 1 | -1;
  /** il minuto della barra d'entrata e quello della barra d'uscita */
  entrata: number;
  m: number;
  motivo: MotivoUscita;
}

/**
 * order(x, s, quando, verso, 0.07, false): l'entrata all'apertura della prima barra dalla quando+2 (l'approvazione arriva
 * 90 secondi dopo la decisione: la prima apertura dopo è quella del minuto quando+2), mai dopo la quando+3. «daMinuto»
 * sposta più avanti la prima barra possibile, se il segnale si è saputo tardi; la scadenza resta quella.
 */
export function ordine(b: BarraM[], quando: number, verso: 1 | -1, fine = FINE, daMinuto = quando + 2): Esito | null {
  const primo = b.find((x) => x.m >= Math.max(quando + 2, daMinuto));
  if (!primo || primo.m > quando + SCADENZA_MINUTI) return null;
  const a = apri(primo.o, verso, primo.m);
  let ultima = primo;
  for (const x of b) {
    if (x.m < primo.m) continue;
    const u = passoUscita(a, x, fine);
    if (u) return { p: a.p, u: u.u, verso, entrata: primo.m, m: u.m, motivo: u.motivo };
    ultima = x;
  }
  return { p: a.p, u: ultima.c, verso, entrata: primo.m, m: ultima.m, motivo: "stima" };
}

// ───────────────────────────── quantità e conti

/** Quante azioni: il 19% del capitale di inizio giornata, per difetto, senza leva. «scala» 100 per i prezzi in pence. */
export const quantita = (inizio: number, p: number, scala: number, quota = STRATEGIA.quota): number => Math.max(0, Math.floor((inizio * quota * scala) / p));

/** I conti di un'operazione chiusa, in sterline: lordo, costi (0,10% per lato e 0,50% su ogni acquisto) e netto. */
export function conti(q: number, p: number, u: number, verso: 1 | -1, scala: number): { lordo: number; costi: number; netto: number } {
  const lordo = (q * verso * (u - p)) / scala;
  const costi = (q * (STRATEGIA.costoLato * (p + u) + STRATEGIA.bollo * (verso === 1 ? p : u))) / scala;
  // la stessa formula del sorgente, in un'espressione sola: è il netto che conta
  const netto = (q * (verso * (u - p) - STRATEGIA.costoLato * (p + u) - STRATEGIA.bollo * (verso === 1 ? p : u))) / scala;
  return { lordo, costi, netto };
}
