// Un mercato inventato per i test dei desk QQQ: prezzi di fantasia, sempre gli stessi dallo stesso seme.
import { aperturaDi, minutiDi } from "../src/qqq/motore.ts";
import type { Barra } from "../src/tipi.ts";

export type Finto = Record<"QQQ" | "TQQQ" | "SQQQ", Barra[]>;

/** Ogni giornata ha una sua spinta: a volte forte, così i segnali ci sono. Qualche minuto manca. */
export function mercatoFinto(giorni: string[], seme: number): Finto {
  let s = seme;
  const caso = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const out: Finto = { QQQ: [], TQQQ: [], SQQQ: [] };
  let ieri = 400;
  for (const g of giorni) {
    const [da, n] = [aperturaDi(g), minutiDi(g)];
    const spinta = (caso() - 0.5) * (caso() < 0.45 ? 0.00012 : 0.00003);
    const inizio = ieri * (1 + (caso() - 0.5) * 0.006);
    let p = inizio;
    for (let m = 0; m < n; m++) {
      const q = p * (1 + spinta + (caso() - 0.5) * 0.0014);
      const [r0, r1] = [p / inizio - 1, q / inizio - 1];
      const largo = caso() * 0.0003;
      const barra = (o: number, c: number, x: number): Barra => ({ t: da + m * 60_000, o: +o.toFixed(4), h: +(Math.max(o, c) * (1 + x)).toFixed(4), l: +(Math.min(o, c) * (1 - x)).toFixed(4), c: +c.toFixed(4), v: 1000 + Math.floor(caso() * 90_000) });
      out.QQQ.push(barra(p, q, largo));
      if (caso() > 0.003) out.TQQQ.push(barra(60 * (1 + 3 * r0), 60 * (1 + 3 * r1), 3 * largo));
      if (caso() > 0.003) out.SQQQ.push(barra(25 * (1 - 3 * r0), 25 * (1 - 3 * r1), 3 * largo));
      p = q;
    }
    ieri = p;
  }
  return out;
}
export const csvFinto = (b: Barra[]): string => `t,o,h,l,c,v\n${b.map((x) => `${x.t / 1000},${x.o},${x.h},${x.l},${x.c},${x.v}`).join("\n")}\n`;

/** Le barre di ogni titolo, seduta per seduta: una seduta di New York sta tutta in un giorno UTC. */
export function perSeduta(f: Finto, giorni: string[]): Record<keyof Finto, Map<string, Barra[]>> {
  const nomi = new Map(giorni.map((g) => [Math.floor(aperturaDi(g) / 86_400_000), g]));
  const dividi = (b: Barra[]) => {
    const m = Map.groupBy(b, (x) => nomi.get(Math.floor(x.t / 86_400_000))!);
    return new Map(giorni.map((g) => [g, m.get(g) ?? []]));
  };
  return { QQQ: dividi(f.QQQ), TQQQ: dividi(f.TQQQ), SQQQ: dividi(f.SQQQ) };
}
