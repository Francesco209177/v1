// L'ora: vera dal vivo, finta nei test e nel replay. I conti sui fusi passano tutti da qui.

export interface Orologio {
  adesso(): Date;
}

export class OrologioVero implements Orologio {
  adesso(): Date {
    return new Date();
  }
}

export class OrologioFinto implements Orologio {
  private t: number;
  constructor(inizio: Date | number) {
    this.t = +inizio;
  }
  adesso(): Date {
    return new Date(this.t);
  }
  imposta(t: Date | number): void {
    this.t = +t;
  }
  avanza(ms: number): void {
    this.t += ms;
  }
}

/** L'orologio della dimostrazione: cammina col passo di quello vero, ma parte da un'ora scelta. */
export class OrologioSpostato implements Orologio {
  private scarto = 0;
  constructor(
    inizio: Date | number,
    private vero: () => number = Date.now,
  ) {
    this.imposta(inizio);
  }
  adesso(): Date {
    return new Date(this.vero() + this.scarto);
  }
  imposta(t: Date | number): void {
    this.scarto = +t - this.vero();
  }
}

export interface Parti {
  anno: number;
  mese: number;
  giorno: number;
  ora: number;
  minuto: number;
  /** 1 = lunedì … 7 = domenica */
  settimana: number;
}

const formati = new Map<string, Intl.DateTimeFormat>();
const GIORNI = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function formato(fuso: string): Intl.DateTimeFormat {
  let f = formati.get(fuso);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: fuso,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      weekday: "short",
    });
    formati.set(fuso, f);
  }
  return f;
}

export function fusoValido(fuso: string): boolean {
  try {
    formato(fuso);
    return true;
  } catch {
    return false;
  }
}

export function parti(t: Date | number, fuso: string): Parti {
  const p: Record<string, string> = {};
  for (const x of formato(fuso).formatToParts(new Date(+t))) p[x.type] = x.value;
  return {
    anno: Number(p.year),
    mese: Number(p.month),
    giorno: Number(p.day),
    ora: Number(p.hour),
    minuto: Number(p.minute),
    settimana: GIORNI.indexOf(p.weekday!) + 1,
  };
}

const due = (n: number) => String(n).padStart(2, "0");
const QUARTO = 15 * 60_000;
const memoGiorni = new Map<string, Map<number, string>>();

/** Il giorno di calendario (AAAA-MM-GG) in quel fuso. Memorizzato a quarti d'ora: i fusi non cambiano data a metà quarto. */
export function giornoLocale(t: Date | number, fuso: string): string {
  let m = memoGiorni.get(fuso);
  if (!m) memoGiorni.set(fuso, (m = new Map()));
  const quarto = Math.floor(+t / QUARTO);
  let g = m.get(quarto);
  if (!g) {
    const p = parti(t, fuso);
    g = `${p.anno}-${due(p.mese)}-${due(p.giorno)}`;
    m.set(quarto, g);
  }
  return g;
}

export function minutiLocali(t: Date | number, fuso: string): number {
  const p = parti(t, fuso);
  return p.ora * 60 + p.minuto;
}

export function oraLocale(t: Date | number, fuso: string): string {
  return hhmm(minutiLocali(t, fuso));
}

export const hhmm = (minuti: number): string => `${due(Math.floor(minuti / 60))}:${due(minuti % 60)}`;

export function minutiDi(testo: string): number | null {
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(testo.trim());
  if (!m) return null;
  const ore = Number(m[1]);
  const min = Number(m[2]);
  return ore > 23 || min > 59 ? null : ore * 60 + min;
}

/** L'istante in cui in quel fuso sono le HH:MM di quel giorno (regge il cambio dell'ora). */
export function istante(giorno: string, minuti: number, fuso: string): Date {
  const [a, m, g] = giorno.split("-").map(Number) as [number, number, number];
  const voluto = Date.UTC(a, m - 1, g, Math.floor(minuti / 60), minuti % 60);
  let t = voluto;
  for (let giro = 0; giro < 3; giro++) {
    const p = parti(t, fuso);
    const visto = Date.UTC(p.anno, p.mese - 1, p.giorno, p.ora, p.minuto);
    if (visto === voluto) break;
    t += voluto - visto;
  }
  return new Date(t);
}

export function aggiungiGiorni(giorno: string, n: number): string {
  const [a, m, g] = giorno.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(a, m - 1, g + n)).toISOString().slice(0, 10);
}

/** 1 = lunedì … 7 = domenica */
export function giornoSettimana(giorno: string): number {
  const [a, m, g] = giorno.split("-").map(Number) as [number, number, number];
  return ((new Date(Date.UTC(a, m - 1, g)).getUTCDay() + 6) % 7) + 1;
}

export const lunediDi = (giorno: string): string => aggiungiGiorni(giorno, 1 - giornoSettimana(giorno));
