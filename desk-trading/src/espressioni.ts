// Il linguaggio in cui REGOLE.md scrive le condizioni: si legge una volta, si calcola a ogni minuto.
import type { Barra } from "./tipi.ts";

export type Valore = number | boolean | null;

export type Nodo =
  | { k: "num"; v: number }
  | { k: "nome"; nome: string }
  | { k: "chiama"; nome: string; arg: Nodo[] }
  | { k: "un"; op: "-" | "non"; a: Nodo }
  | { k: "bin"; op: string; a: Nodo; b: Nodo };

const SERIE = ["apertura", "massimo", "minimo", "chiusura", "volume"];
const GIORNATA = ["apertura_giorno", "massimo_giorno", "minimo_giorno", "chiusura_ieri", "minuti_da_apertura", "vwap"];
const POSIZIONE = ["prezzo_ingresso", "minuti_in_posizione", "massimo_da_ingresso"];

/** nome → forma degli argomenti: "x" un'espressione, "n" un numero intero di minuti */
const FUNZIONI: Record<string, string> = {
  media: "xn",
  ema: "xn",
  rsi: "xn",
  atr: "n",
  piu_alto: "xn",
  piu_basso: "xn",
  prec: "xn",
  incrocia_sopra: "xx",
  incrocia_sotto: "xx",
  ass: "x",
  massimo_primi: "n",
  minimo_primi: "n",
  // queste contano i minuti veri di oggi, anche dove manca qualche scambio
  ampiezza: "n",
  variazione: "n",
  volume_relativo: "n",
  paniere: "n",
};

export const VOCABOLARIO = { serie: SERIE, giornata: GIORNATA, posizione: POSIZIONE, funzioni: Object.keys(FUNZIONI) };

export class ErroreEspressione extends Error {}

type Gettone = { t: "num"; v: number } | { t: "nome"; v: string } | { t: "op"; v: string };

function gettoni(testo: string): Gettone[] {
  const out: Gettone[] = [];
  const re = /\s*(?:(\d+(?:\.\d+)?)(%)?|([a-zàèéìòù_][a-z0-9_àèéìòù]*)|(>=|<=|==|!=|≥|≤|[-+*/()<>,=]))/giy;
  let fine = 0;
  for (let m = re.exec(testo); m; m = re.exec(testo)) {
    fine = re.lastIndex;
    if (m[1] !== undefined) out.push({ t: "num", v: Number(m[1]) / (m[2] ? 100 : 1) });
    else if (m[3] !== undefined) out.push({ t: "nome", v: m[3].toLowerCase().replace("più", "piu") });
    else out.push({ t: "op", v: m[4] === "≥" ? ">=" : m[4] === "≤" ? "<=" : m[4] === "=" ? "==" : m[4]! });
  }
  if (testo.slice(fine).trim()) throw new ErroreEspressione(`non capisco «${testo.slice(fine).trim()}»`);
  return out;
}

/** Traduce il testo di una condizione in un albero, oppure dice con precisione cosa non torna. */
export function leggiEspressione(testo: string): Nodo {
  const g = gettoni(testo);
  let i = 0;
  const guarda = () => g[i];
  const e = (t: string, v?: string) => g[i]?.t === t && (v === undefined || g[i]!.v === v);
  const prendi = (v: string) => {
    if (!e("op", v)) throw new ErroreEspressione(`mi aspettavo «${v}»`);
    i++;
  };

  const primario = (): Nodo => {
    const x = guarda();
    if (!x) throw new ErroreEspressione("la condizione finisce a metà");
    i++;
    if (x.t === "num") return { k: "num", v: x.v };
    if (x.t === "op" && x.v === "(") {
      const dentro = oppure();
      prendi(")");
      return dentro;
    }
    if (x.t !== "nome") throw new ErroreEspressione(`«${x.v}» è fuori posto`);
    if (e("op", "(")) {
      const forma = FUNZIONI[x.v];
      if (!forma) throw new ErroreEspressione(`non conosco la funzione «${x.v}»`);
      i++;
      const arg: Nodo[] = [];
      if (!e("op", ")")) {
        arg.push(oppure());
        while (e("op", ",")) {
          i++;
          arg.push(oppure());
        }
      }
      prendi(")");
      if (arg.length !== forma.length) throw new ErroreEspressione(`«${x.v}» vuole ${forma.length} argomenti, non ${arg.length}`);
      forma.split("").forEach((tipo, n) => {
        const a = arg[n]!;
        if (tipo === "n" && !(a.k === "num" && Number.isInteger(a.v) && a.v >= 1)) {
          throw new ErroreEspressione(`in «${x.v}» il numero di minuti deve essere un intero scritto in cifre`);
        }
      });
      return { k: "chiama", nome: x.v, arg };
    }
    if (FUNZIONI[x.v]) throw new ErroreEspressione(`«${x.v}» vuole gli argomenti tra parentesi`);
    if (![...SERIE, ...GIORNATA, ...POSIZIONE].includes(x.v)) throw new ErroreEspressione(`non conosco «${x.v}»`);
    return { k: "nome", nome: x.v };
  };
  const unario = (): Nodo => {
    if (e("op", "-")) {
      i++;
      return { k: "un", op: "-", a: unario() };
    }
    return primario();
  };
  const binari = (sotto: () => Nodo, ops: string[]) => (): Nodo => {
    let a = sotto();
    while (guarda()?.t === "op" && ops.includes(guarda()!.v as string)) {
      const op = g[i++]!.v as string;
      a = { k: "bin", op, a, b: sotto() };
    }
    return a;
  };
  const prodotto = binari(unario, ["*", "/"]);
  const somma = binari(prodotto, ["+", "-"]);
  const confronto = (): Nodo => {
    const a = somma();
    const x = guarda();
    if (x?.t === "op" && [">", ">=", "<", "<=", "==", "!="].includes(x.v)) {
      i++;
      return { k: "bin", op: x.v, a, b: somma() };
    }
    return a;
  };
  const negazione = (): Nodo => {
    if (e("nome", "non")) {
      i++;
      return { k: "un", op: "non", a: negazione() };
    }
    return confronto();
  };
  const congiunzione = (): Nodo => {
    let a = negazione();
    while (e("nome", "e")) {
      i++;
      a = { k: "bin", op: "e", a, b: negazione() };
    }
    return a;
  };
  function oppure(): Nodo {
    let a = congiunzione();
    while (e("nome", "o") || e("nome", "oppure")) {
      i++;
      a = { k: "bin", op: "o", a, b: congiunzione() };
    }
    return a;
  }

  const albero = oppure();
  if (i < g.length) throw new ErroreEspressione(`«${g[i]!.v}» è fuori posto`);
  return albero;
}

export function usaPosizione(n: Nodo): boolean {
  if (n.k === "nome") return POSIZIONE.includes(n.nome);
  if (n.k === "chiama") return n.arg.some(usaPosizione);
  if (n.k === "un") return usaPosizione(n.a);
  if (n.k === "bin") return usaPosizione(n.a) || usaPosizione(n.b);
  return false;
}

/** true se l'espressione, a colpo d'occhio, dà un sì/no e non un numero. */
export function daSiNo(n: Nodo): boolean {
  if (n.k === "bin") return ["e", "o", ">", ">=", "<", "<=", "==", "!="].includes(n.op);
  if (n.k === "un") return n.op === "non";
  return n.k === "chiama" && n.nome.startsWith("incrocia_");
}

export interface Contesto {
  /** barre valide in ordine di tempo, già senza i minuti sospetti */
  barre: Barra[];
  /** il giorno di borsa di ogni barra */
  giorni: string[];
  posizione?: { prezzo: number; dalle: number };
  /** quanto si è mosso in media il mercato negli ultimi minuti, fino a un minuto compreso (src/dinamica.ts) */
  paniere?: (t: number, minuti: number) => number | null;
}

const MINUTO = 60_000;
const GIORNO_MS = 1440 * MINUTO;
/** Quanta storia serve a una media esponenziale per non dipendere dal punto di partenza. */
const RODAGGIO = 10;

const numero = (v: Valore): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export class Valutatore {
  private memo = new Map<Nodo, Map<number, Valore>>();
  private inizi = new Map<string, number>();

  constructor(private ctx: Contesto) {
    ctx.giorni.forEach((g, i) => {
      if (!this.inizi.has(g)) this.inizi.set(g, i);
    });
  }

  vero(n: Nodo, i: number): boolean {
    return this.v(n, i) === true;
  }

  numero(n: Nodo, i: number): number | null {
    return numero(this.v(n, i));
  }

  v(n: Nodo, i: number): Valore {
    if (i < 0 || i >= this.ctx.barre.length) return null;
    let m = this.memo.get(n);
    if (!m) this.memo.set(n, (m = new Map()));
    if (!m.has(i)) m.set(i, this.calcola(n, i));
    return m.get(i)!;
  }

  private calcola(n: Nodo, i: number): Valore {
    switch (n.k) {
      case "num":
        return n.v;
      case "nome":
        return this.nome(n.nome, i);
      case "un": {
        const a = this.v(n.a, i);
        if (n.op === "-") return typeof a === "number" ? -a : null;
        return typeof a === "boolean" ? !a : null;
      }
      case "bin":
        return this.binario(n.op, this.v(n.a, i), this.v(n.b, i));
      case "chiama":
        return this.funzione(n.nome, n.arg, i);
    }
  }

  private binario(op: string, a: Valore, b: Valore): Valore {
    if (op === "e") return a === false || b === false ? false : a === true && b === true ? true : null;
    if (op === "o") return a === true || b === true ? true : a === false && b === false ? false : null;
    const x = numero(a);
    const y = numero(b);
    if (x === null || y === null) return null;
    switch (op) {
      case "+":
        return x + y;
      case "-":
        return x - y;
      case "*":
        return x * y;
      case "/":
        return y === 0 ? null : x / y;
      case ">":
        return x > y;
      case ">=":
        return x >= y;
      case "<":
        return x < y;
      case "<=":
        return x <= y;
      case "==":
        return x === y;
      default:
        return x !== y;
    }
  }

  private inizioGiorno(i: number): number {
    return this.inizi.get(this.ctx.giorni[i]!)!;
  }

  private nome(nome: string, i: number): Valore {
    const { barre, posizione } = this.ctx;
    const b = barre[i]!;
    const da = this.inizioGiorno(i);
    switch (nome) {
      case "apertura":
        return b.o;
      case "massimo":
        return b.h;
      case "minimo":
        return b.l;
      case "chiusura":
        return b.c;
      case "volume":
        return b.v;
      case "apertura_giorno":
        return barre[da]!.o;
      case "massimo_giorno":
        return Math.max(...barre.slice(da, i + 1).map((x) => x.h));
      case "minimo_giorno":
        return Math.min(...barre.slice(da, i + 1).map((x) => x.l));
      case "chiusura_ieri":
        return da > 0 ? barre[da - 1]!.c : null;
      case "minuti_da_apertura":
        return (b.t - barre[da]!.t) / MINUTO;
      case "vwap": {
        let soldi = 0;
        let pezzi = 0;
        for (let k = da; k <= i; k++) {
          const x = barre[k]!;
          soldi += ((x.h + x.l + x.c) / 3) * x.v;
          pezzi += x.v;
        }
        return pezzi > 0 ? soldi / pezzi : null;
      }
      case "prezzo_ingresso":
        return posizione?.prezzo ?? null;
      case "minuti_in_posizione":
        return posizione ? Math.max(0, (b.t + MINUTO - posizione.dalle) / MINUTO) : null;
      case "massimo_da_ingresso": {
        if (!posizione) return null;
        const dopo = barre.slice(0, i + 1).filter((x) => x.t + MINUTO > posizione.dalle);
        return dopo.length ? Math.max(...dopo.map((x) => x.h)) : null;
      }
    }
    return null;
  }

  /** I valori di x negli ultimi `quanti` minuti fino a i; null se ne manca anche uno solo. */
  private finestra(x: Nodo, i: number, quanti: number): number[] | null {
    if (i - quanti + 1 < 0) return null;
    const out: number[] = [];
    for (let k = i - quanti + 1; k <= i; k++) {
      const v = numero(this.v(x, k));
      if (v === null) return null;
      out.push(v);
    }
    return out;
  }

  /** La storia disponibile di x fino a i, dal primo valore definito, per le medie che si portano dietro il passato. */
  private storia(x: Nodo, i: number, n: number): number[] | null {
    const out: number[] = [];
    for (let k = Math.max(0, i - RODAGGIO * n); k <= i; k++) {
      const v = numero(this.v(x, k));
      if (v === null) {
        if (out.length) return null;
        continue;
      }
      out.push(v);
    }
    return out;
  }

  private funzione(nome: string, arg: Nodo[], i: number): Valore {
    const n = (k: number) => (arg[k] as { k: "num"; v: number }).v;
    const media = (xs: number[]) => xs.reduce((s, x) => s + x, 0) / xs.length;
    switch (nome) {
      case "media": {
        const f = this.finestra(arg[0]!, i, n(1));
        return f ? media(f) : null;
      }
      case "piu_alto": {
        const f = this.finestra(arg[0]!, i, n(1));
        return f ? Math.max(...f) : null;
      }
      case "piu_basso": {
        const f = this.finestra(arg[0]!, i, n(1));
        return f ? Math.min(...f) : null;
      }
      case "prec":
        return this.v(arg[0]!, i - n(1));
      case "ass": {
        const x = numero(this.v(arg[0]!, i));
        return x === null ? null : Math.abs(x);
      }
      case "incrocia_sopra":
      case "incrocia_sotto": {
        const [a1, b1, a0, b0] = [this.v(arg[0]!, i), this.v(arg[1]!, i), this.v(arg[0]!, i - 1), this.v(arg[1]!, i - 1)].map(numero);
        if (a1 == null || b1 == null || a0 == null || b0 == null) return null;
        return nome === "incrocia_sopra" ? a1 > b1 && a0 <= b0 : a1 < b1 && a0 >= b0;
      }
      case "ema": {
        const periodo = n(1);
        const s = this.storia(arg[0]!, i, periodo);
        if (!s || s.length < periodo) return null;
        const peso = 2 / (periodo + 1);
        let e = media(s.slice(0, periodo));
        for (let k = periodo; k < s.length; k++) e = peso * s[k]! + (1 - peso) * e;
        return e;
      }
      case "rsi": {
        const periodo = n(1);
        const s = this.storia(arg[0]!, i, periodo);
        if (!s || s.length < periodo + 1) return null;
        const salite: number[] = [];
        const discese: number[] = [];
        for (let k = 1; k < s.length; k++) {
          const d = s[k]! - s[k - 1]!;
          salite.push(Math.max(d, 0));
          discese.push(Math.max(-d, 0));
        }
        let su = media(salite.slice(0, periodo));
        let giu = media(discese.slice(0, periodo));
        for (let k = periodo; k < salite.length; k++) {
          su = (su * (periodo - 1) + salite[k]!) / periodo;
          giu = (giu * (periodo - 1) + discese[k]!) / periodo;
        }
        if (giu === 0) return su === 0 ? 50 : 100;
        return 100 - 100 / (1 + su / giu);
      }
      case "atr": {
        const periodo = n(0);
        const { barre } = this.ctx;
        const escursioni: number[] = [];
        for (let k = Math.max(1, i - RODAGGIO * periodo); k <= i; k++) {
          const x = barre[k]!;
          const ieri = barre[k - 1]!.c;
          escursioni.push(Math.max(x.h - x.l, Math.abs(x.h - ieri), Math.abs(x.l - ieri)));
        }
        if (escursioni.length < periodo) return null;
        let a = media(escursioni.slice(0, periodo));
        for (let k = periodo; k < escursioni.length; k++) a = (a * (periodo - 1) + escursioni[k]!) / periodo;
        return a;
      }
      case "ampiezza": {
        // tra il massimo e il minimo degli ultimi minuti di oggi; null se la giornata è cominciata da meno
        const { barre } = this.ctx;
        const [da, t] = [this.inizioGiorno(i), barre[i]!.t];
        const primo = t - (n(0) - 1) * MINUTO;
        if (barre[da]!.t > primo) return null;
        let [alto, basso] = [barre[i]!.h, barre[i]!.l];
        for (let k = i - 1; k >= da && barre[k]!.t >= primo; k--) [alto, basso] = [Math.max(alto, barre[k]!.h), Math.min(basso, barre[k]!.l)];
        return (alto - basso) / barre[i]!.c;
      }
      case "variazione": {
        // dall'ultimo prezzo di oggi di almeno tanti minuti fa
        const { barre } = this.ctx;
        const da = this.inizioGiorno(i);
        for (let k = i - 1; k >= da; k--) if (barre[k]!.t <= barre[i]!.t - n(0) * MINUTO) return barre[i]!.c / barre[k]!.c - 1;
        return null;
      }
      case "volume_relativo": {
        // il volume degli ultimi minuti diviso quello delle giornate prima alla stessa ora, in media
        const { barre, giorni } = this.ctx;
        const da = this.inizioGiorno(i);
        const [t, largo] = [barre[i]!.t, n(0) * MINUTO];
        let adesso = 0;
        for (let k = i; k >= da && barre[k]!.t > t - largo; k--) adesso += barre[k]!.v;
        let solito = 0;
        // La giornata più vecchia può arrivare tagliata: se comincia dopo quest'ora non dice niente, e non si conta.
        const ora = (x: number) => ((x % GIORNO_MS) + GIORNO_MS) % GIORNO_MS;
        const tagliata = da > 0 && ora(barre[0]!.t) > ora(t) - largo + MINUTO ? giorni[0] : null;
        for (let k = 0; k < da; k++) {
          if (giorni[k] === tagliata) continue;
          const fa = (((t - barre[k]!.t) % GIORNO_MS) + GIORNO_MS) % GIORNO_MS;
          if (fa < largo) solito += barre[k]!.v;
        }
        solito /= Math.max(1, new Set(giorni.slice(0, da).filter((g) => g !== tagliata)).size);
        return solito > 0 ? adesso / solito : null;
      }
      case "paniere":
        return this.ctx.paniere?.(this.ctx.barre[i]!.t, n(0)) ?? null;
      case "massimo_primi":
      case "minimo_primi": {
        const { barre } = this.ctx;
        const da = this.inizioGiorno(i);
        const limite = barre[da]!.t + n(0) * MINUTO;
        if (barre[i]!.t < limite) return null;
        const primi = barre.slice(da, i + 1).filter((x) => x.t < limite);
        return nome === "massimo_primi" ? Math.max(...primi.map((x) => x.h)) : Math.min(...primi.map((x) => x.l));
      }
    }
    return null;
  }
}
