// «bun run sera»: a borsa chiusa scarica la giornata, la rigioca sul portafoglio simulato delle sere prima e manda la pagella su Telegram.
// È il desk per chi di giorno non può guardare il telefono: stesse regole, stessi prezzi, ma a cose fatte e con ogni proposta approvata in automatico.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { borsaChiusa } from "./calendario.ts";
import { fonteDalVivo } from "./fonte.ts";
import { aggiungiGiorni, giornoLocale, giornoSettimana, istante, oraLocale, OrologioVero } from "./orologio.ts";
import { testoPagella } from "./pagella.ts";
import { type Ambiente, ambienteDi, dirBarre, fileSimulato, fileStato } from "./percorsi.ts";
import { type FonteConStorico, FonteSalvata } from "./prezzi.ts";
import type { Regole } from "./regole.ts";
import { argomento, regoleOppureEsci } from "./replay.ts";
import { scarica } from "./scarica.ts";
import { leggiSegreti } from "./segreti.ts";
import { giornateComplete, type RigaStorico, rigioca } from "./storico.ts";
import { Telegram, trasportoVero } from "./telegram.ts";

export interface OpzioniSera {
  regole: Regole;
  cartellaBarre: string;
  adesso: Date;
  casa?: string;
  /** da dove scaricare la giornata; null: si usa quello che c'è già tra le barre salvate */
  fonte: FonteConStorico | null;
  /** solo la prima volta: da che giorno cominciare. Senza, dall'ultima seduta finita. */
  dal?: string;
  /** butta il portafoglio delle sere e ricomincia da capo */
  daCapo?: boolean;
  /** manda un messaggio su Telegram: true se è arrivato */
  manda?: (testo: string) => Promise<boolean>;
  di?: (riga: string) => void;
}

export interface EsitoSera {
  /** le sedute rigiocate adesso */
  righe: RigaStorico[];
  /** se non si è rigiocato niente, il perché */
  niente: string | null;
  /** sedute rimaste indietro perché le loro barre non ci sono */
  senzaBarre: string[];
  consegnati: number;
}

interface Sere {
  giorni: string[];
  /** la seduta che si stava rigiocando quando il programma si è fermato a metà */
  inCorso?: string;
}

const conSegno = (x: number): string => `${x >= 0 ? "+" : ""}${x.toFixed(2)}`;
const fileSere = (a: Ambiente): string => join(a.base, "sere.json");
const daTenere = (a: Ambiente): string[] => [fileSimulato(a), fileStato(a)];

function leggiSere(a: Ambiente): Sere {
  try {
    const lette = JSON.parse(readFileSync(fileSere(a), "utf8")) as Sere;
    return Array.isArray(lette.giorni) ? lette : { giorni: [] };
  } catch {
    return { giorni: [] };
  }
}

function scriviSere(a: Ambiente, sere: Sere): void {
  mkdirSync(a.base, { recursive: true });
  writeFileSync(fileSere(a), `${JSON.stringify(sere, null, 1)}\n`);
}

/** Le sedute di borsa già finite dopo quel giorno, fino ad adesso. */
export function seduteFinite(regole: Regole, dopo: string, adesso: Date): string[] {
  const { fuso, borsa, chiusura } = regole.orari;
  const oggi = giornoLocale(adesso, fuso);
  const lista: string[] = [];
  for (let g = aggiungiGiorni(dopo, 1); g <= oggi; g = aggiungiGiorni(g, 1)) {
    if (giornoSettimana(g) <= 5 && !borsaChiusa(g, borsa) && +istante(g, chiusura, fuso) <= +adesso) lista.push(g);
  }
  return lista;
}

export function testoSera(riga: RigaStorico, capitale: number, adesso: Date, regole: Regole): string {
  return [
    `🧪 SIMULAZIONE · sera · ${oraLocale(adesso, regole.orari.mioFuso)}`,
    `🌙 Seduta del ${riga.giorno}, rigiocata a borsa chiusa`,
    testoPagella(riga.pagella),
    `Patrimonio simulato a fine giornata: ${riga.patrimonio.toFixed(2)} (${conSegno(riga.patrimonio - capitale)} da quando è partito con ${capitale.toFixed(2)})`,
    "Come leggerla: è la regola da sola, a cose fatte, con ogni proposta approvata in automatico. Nessun ordine vero.",
  ].join("\n");
}

export async function sera(o: OpzioniSera): Promise<EsitoSera> {
  const { regole } = o;
  const { fuso } = regole.orari;
  const di = o.di ?? (() => {});
  const ambiente = ambienteDi("replay", "sera", o.casa);
  if (o.daCapo) rmSync(ambiente.base, { recursive: true, force: true });
  const sere = leggiSere(ambiente);

  // Se l'ultima volta il programma si è fermato a metà di una seduta, il portafoglio torna a com'era prima: quella seduta si rifà intera, mai a pezzi.
  if (sere.inCorso) {
    for (const file of daTenere(ambiente)) {
      if (existsSync(`${file}.prima`)) copyFileSync(`${file}.prima`, file);
      else rmSync(file, { force: true });
    }
    di(`L'ultima volta mi sono fermato a metà della seduta del ${sere.inCorso}: riparto da com'era il portafoglio prima.`);
    delete sere.inCorso;
    scriviSere(ambiente, sere);
  }

  if (o.fonte) {
    try {
      await scarica({ fonte: o.fonte, regole, cartella: o.cartellaBarre, adesso: o.adesso, di });
    } catch {
      di("Non sono riuscito a scaricare le barre: uso quelle che ci sono già.");
    }
  }

  const salvate = new FonteSalvata(o.cartellaBarre);
  const complete = giornateComplete(salvate, regole, o.adesso);
  const ultimaFatta = sere.giorni.at(-1);
  // Dopo la prima volta si riprende dalla seduta successiva all'ultima rigiocata. La prima volta si parte dal giorno indicato con --dal, oppure dall'ultima seduta finita e basta.
  const daFare = ultimaFatta
    ? seduteFinite(regole, ultimaFatta, o.adesso)
    : o.dal
      ? seduteFinite(regole, aggiungiGiorni(o.dal, -1), o.adesso)
      : seduteFinite(regole, aggiungiGiorni(giornoLocale(o.adesso, fuso), -15), o.adesso).slice(-1);
  const giorni = daFare.filter((g) => complete.includes(g));
  const senzaBarre = daFare.filter((g) => !complete.includes(g));
  const esito: EsitoSera = { righe: [], niente: null, senzaBarre, consegnati: 0 };

  if (!giorni.length) {
    const mancante = senzaBarre.at(-1);
    if (mancante) {
      const titoli = regole.titoli.filter((t) => salvate.delGiorno(t, mancante, fuso).length === 0);
      esito.niente = `Per la seduta del ${mancante} mancano ancora le barre di ${titoli.join(", ") || "qualche titolo"}. La fonte chiude la giornata due o tre ore dopo la fine della seduta: riprova più tardi.`;
    } else if (ultimaFatta) {
      esito.niente = `L'ultima seduta finita è quella del ${ultimaFatta} e l'ho già rigiocata: il portafoglio della sera non si tocca due volte. Per ricominciare tutto da capo: «bun run sera --da-capo».`;
    } else esito.niente = "Non c'è ancora nessuna seduta finita da rigiocare.";
    return esito;
  }

  for (const giorno of giorni) {
    for (const file of daTenere(ambiente)) {
      if (existsSync(file)) copyFileSync(file, `${file}.prima`);
      else rmSync(`${file}.prima`, { force: true });
    }
    scriviSere(ambiente, { ...sere, inCorso: giorno });
    const [riga] = await rigioca({ giorni: [giorno], regole, cartellaBarre: o.cartellaBarre, ambiente, daCapo: sere.giorni.length === 0, fonte: salvate });
    sere.giorni.push(giorno);
    scriviSere(ambiente, sere);
    esito.righe.push(riga!);
    const testo = testoSera(riga!, regole.limiti.capitale, o.adesso, regole);
    di(`\n${testo}`);
    if (o.manda && (await o.manda(testo))) esito.consegnati++;
  }
  return esito;
}

if (import.meta.main) {
  const dal = argomento("dal");
  if (dal !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(dal)) {
    console.error("Uso: bun run sera [--dal AAAA-MM-GG] [--da-capo] [--senza-scaricare] [--senza-telegram]");
    process.exit(1);
  }
  const regole = regoleOppureEsci();
  try {
    const fonte = process.argv.includes("--senza-scaricare") ? null : fonteDalVivo();
    let manda: OpzioniSera["manda"];
    if (!process.argv.includes("--senza-telegram")) {
      try {
        const segreti = leggiSegreti();
        const telegram = new Telegram(trasportoVero(segreti.token), segreti.chat, new OrologioVero());
        manda = async (testo) => (await telegram.manda(testo)) !== null;
      } catch {
        console.log("Telegram non è ancora configurato: la pagella resta qui a schermo.\n");
      }
    }
    if (fonte) console.log(`Scarico da ${fonte.nome} le barre che mancano…`);
    const esito = await sera({ regole, cartellaBarre: dirBarre(), adesso: new Date(), fonte, dal, daCapo: process.argv.includes("--da-capo"), manda, di: (riga) => console.log(riga) });
    if (esito.niente) {
      console.log(`\n${esito.niente}`);
      process.exit(esito.senzaBarre.length ? 1 : 0);
    }
    if (esito.senzaBarre.length) console.log(`\nSaltate perché senza barre: ${esito.senzaBarre.join(", ")}.`);
    if (manda) console.log(`\n${esito.consegnati === esito.righe.length ? "Pagella mandata anche su Telegram." : "Telegram non ha risposto: la pagella è solo qui a schermo."}`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : "errore imprevisto");
    process.exit(1);
  }
}
