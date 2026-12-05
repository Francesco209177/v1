// L'addestramento: le giornate salvate in fila, una volta col parere del gestore e una con le regole da sole. bun run addestramento
import { existsSync, readFileSync, rmSync } from "node:fs";
import { type Appunto, Cervello, ErroreCervello, MotoreFinto, motoreClaude, rigaAppunto } from "./cervello.ts";
import { scriviAppunti } from "./desk.ts";
import { giornoSettimana, lunediDi } from "./orologio.ts";
import type { Pagella } from "./pagella.ts";
import { ambienteDi, casaDesk, dirBarre, dirEventi, fileAppunti } from "./percorsi.ts";
import { FonteSalvata } from "./prezzi.ts";
import { leggiEventi } from "./registro.ts";
import type { Regole } from "./regole.ts";
import { argomento, regoleOppureEsci, riproduci } from "./replay.ts";

export interface GiornataAddestramento {
  giorno: string;
  /** i pareri del gestore su ogni segnale, col perché */
  pareri: { titolo: string; decisione: string; fiducia: string; perche: string }[];
  conGestore: Pagella;
  regoleDaSole: Pagella;
}

export interface EsitoAddestramento {
  giornate: GiornataAddestramento[];
  appunti: Appunto[];
  /** null se il quaderno è stato scritto; altrimenti il motivo per cui è rimasto com'era */
  erroreAppunti: string | null;
}

export interface OpzioniAddestramento {
  regole: Regole;
  cartellaBarre: string;
  casa?: string;
  /** il gestore da mettere alla prova: quello vero, salvo nei test */
  cervello: Cervello;
  /** il lunedì della settimana da usare; senza, l'ultima scaricata */
  settimana?: string;
}

/** I giorni della settimana scelta per cui ci sono le barre di tutti i titoli. */
export function giornateSalvate(fonte: FonteSalvata, regole: Regole, settimana?: string): string[] {
  const lunedi = settimana ?? fonte.settimane().at(-1);
  if (!lunedi) return [];
  const perTitolo = regole.titoli.map((t) => fonte.giorni(t, regole.orari.fuso).filter((g) => lunediDi(g) === lunedi && giornoSettimana(g) <= 5));
  return (perTitolo[0] ?? []).filter((g) => perTitolo.every((giorni) => giorni.includes(g))).sort();
}

export async function addestra(o: OpzioniAddestramento): Promise<EsitoAddestramento> {
  const { regole } = o;
  const casa = o.casa ?? casaDesk();
  const fonte = new FonteSalvata(o.cartellaBarre);
  const giorni = giornateSalvate(fonte, regole, o.settimana);
  if (!giorni.length) throw new Error(`In ${o.cartellaBarre} non c'è nessuna giornata con le barre di tutti i titoli: prima vanno scaricate.`);

  // Due binari separati e mai quelli del vivo: uno col gestore, uno dove ogni segnale viene proposto.
  const binari = { gestore: ambienteDi("addestramento", "gestore", casa), regole: ambienteDi("addestramento", "regole-da-sole", casa) };
  for (const b of Object.values(binari)) rmSync(b.base, { recursive: true, force: true });
  const sempreSi = new Cervello(new MotoreFinto().motore);

  const giornate: GiornataAddestramento[] = [];
  for (const [n, giorno] of giorni.entries()) {
    const comune = { giorno, regole, cartellaBarre: o.cartellaBarre, daCapo: n === 0 };
    const conGestore = await riproduci({ ...comune, ambiente: binari.gestore, cervello: o.cervello });
    const regoleDaSole = await riproduci({ ...comune, ambiente: binari.regole, cervello: sempreSi });
    const pareri = leggiEventi(dirEventi(binari.gestore), giorno)
      .filter((e) => e.ruolo === "gestore")
      .map((e) => ({
        titolo: e.titolo ?? "",
        decisione: e.tipo === "errore" ? "errore" : String(e.dati.decisione),
        fiducia: String(e.dati.fiducia ?? "—"),
        perche: e.tipo === "errore" ? e.testo : String(e.dati.perche),
      }));
    giornate.push({ giorno, pareri, conGestore: conGestore.pagella, regoleDaSole: regoleDaSole.pagella });
  }

  const riepilogo = giornate.map(rigaGiornata).join("\n\n");
  let appunti: Appunto[] = [];
  let erroreAppunti: string | null = null;
  // Gli appunti che c'erano già non si buttano: il quaderno li rilegge e decide quali tenere tra i dieci.
  const quaderno = fileAppunti(binari.gestore);
  const prima = existsSync(quaderno) ? readFileSync(quaderno, "utf8").trim() : "";
  try {
    appunti = await o.cervello.diario(riepilogo, prima, [...giorni, ...(prima.match(/\d{4}-\d{2}-\d{2}/g) ?? [])], regole.titoli);
    scriviAppunti(quaderno, appunti);
  } catch (e) {
    erroreAppunti = e instanceof ErroreCervello ? e.message : "errore imprevisto";
  }
  return { giornate, appunti, erroreAppunti };
}

const conSegno = (x: number) => `${x >= 0 ? "+" : ""}${x.toFixed(2)}`;

export function rigaGiornata(g: GiornataAddestramento): string {
  const pareri = g.pareri.map((p) => `  · ${p.titolo}: ${p.decisione} (fiducia ${p.fiducia}) — ${p.perche}`);
  return [
    `${g.giorno} — segnali ${g.conGestore.segnali}`,
    ...(pareri.length ? pareri : ["  · nessun parere chiesto al gestore"]),
    `  col parere del gestore: ${g.conGestore.acquisti} acquisti, risultato ${conSegno(g.conGestore.risultato)}`,
    `  con le regole da sole:  ${g.regoleDaSole.acquisti} acquisti, risultato ${conSegno(g.regoleDaSole.risultato)}`,
  ].join("\n");
}

if (import.meta.main) {
  const regole = regoleOppureEsci();
  const finto = process.argv.includes("--finto");
  try {
    const esito = await addestra({
      regole,
      cartellaBarre: dirBarre(),
      cervello: new Cervello(finto ? new MotoreFinto().motore : motoreClaude()),
      settimana: argomento("settimana"),
    });
    console.log(esito.giornate.map(rigaGiornata).join("\n\n"));
    const somma = (chi: "conGestore" | "regoleDaSole") => esito.giornate.reduce((s, g) => s + g[chi].risultato, 0);
    console.log(`\nIn tutto — col parere del gestore: ${conSegno(somma("conGestore"))} · con le regole da sole: ${conSegno(somma("regoleDaSole"))}`);
    console.log(esito.erroreAppunti ? `\nAppunti non scritti: ${esito.erroreAppunti}` : `\nAppunti (${esito.appunti.length}):\n${esito.appunti.map(rigaAppunto).join("\n") || "nessuno"}`);
    console.log("\nTutto questo è una simulazione su giornate passate: non dice niente su quelle future.");
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
}
