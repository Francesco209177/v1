// «bun run regole»: legge REGOLE.md e dice cosa ha capito, oppure tutto quello che non va. Non accende niente.
import { basename } from "node:path";
import { borsaChiusa } from "./calendario.ts";
import { giornoLocale, hhmm, istante, oraLocale } from "./orologio.ts";
import { fileRegole } from "./percorsi.ts";
import { caricaRegole, ErroreRegole, type Quantita, type Regole } from "./regole.ts";

const numero = (x: number): string => (Number.isInteger(x) ? String(x) : x.toFixed(2));
const quanto = (q: Quantita): string => (q.percento ? `${numero(q.valore * 100)}% del patrimonio` : numero(q.valore));
const conta = (n: number, uno: string, tanti: string): string => `${n} ${n === 1 ? uno : tanti}`;

/** Le regole come le ha capite il desk, riga per riga, in parole. Niente che non sia scritto in REGOLE.md. */
export function riassuntoRegole(r: Regole, adesso: Date): string[] {
  const { limiti: l, orari: o } = r;
  const righe: string[] = [];
  righe.push(`Titoli (${r.titoli.length}): ${r.titoli.join(", ")}`);

  righe.push("", `Regole (${r.regole.length})`);
  for (const regola of r.regole) {
    righe.push(`  ${regola.nome}`);
    if (regola.verso === "short") righe.push("    verso:     short (vende allo scoperto e poi ricompra: guadagna se il prezzo scende)");
    righe.push(`    ingresso:  ${regola.testo.ingresso}`);
    righe.push(`    uscita:    ${regola.testo.uscita ?? "non indicata: si esce solo per stop, obiettivo o ora di chiusura"}`);
    righe.push(`    stop:      ${regola.testo.stop}`);
    righe.push(`    obiettivo: ${regola.testo.obiettivo ?? "non indicato"}`);
    righe.push(`    importo:   ${regola.importo ? quanto(regola.importo) : "non indicato: la quantità la decidono i limiti qui sotto"}`);
  }

  righe.push("", "Limiti");
  righe.push(`  capitale simulato:          ${numero(l.capitale)}`);
  righe.push(`  costo massimo operazione:   ${quanto(l.costoOperazione)} (quanto si perde se scatta lo stop)`);
  righe.push(`  peso massimo posizione:     ${quanto(l.pesoPosizione)}`);
  righe.push(`  posizioni aperte:           al massimo ${l.posizioniAperte}`);
  righe.push(`  operazioni al giorno:       al massimo ${l.operazioniGiorno}`);
  righe.push(`  perdita massima giorno:     ${quanto(l.perditaGiorno)}`);
  righe.push(`  perdita massima settimana:  ${quanto(l.perditaSettimana)}`);
  righe.push(`  silenzio massimo:           ${conta(l.silenzioMinuti, "minuto", "minuti")}, poi il desk va in pausa`);

  righe.push("", `Orari (ora della borsa: ${o.borsa}, ${o.fuso})`);
  righe.push(`  note del mattino: ${o.note === null ? "non richieste" : hhmm(o.note)}`);
  righe.push(`  apertura:         ${hhmm(o.apertura)} (da qui può proporre)`);
  righe.push(`  chiusura:         ${hhmm(o.chiusura)} (da qui propone di chiudere tutto)`);
  if (o.intervallo) righe.push(`  intervallo:       ${hhmm(o.intervallo.da)}–${hhmm(o.intervallo.a)} (la borsa non scambia: il desk aspetta)`);
  const oggi = giornoLocale(adesso, o.fuso);
  const mia = (minuti: number) => oraLocale(istante(oggi, minuti, o.fuso), o.mioFuso);
  if (o.mioFuso !== o.fuso) {
    const pausa = o.intervallo ? `, con l'intervallo dalle ${mia(o.intervallo.da)} alle ${mia(o.intervallo.a)}` : "";
    righe.push(`  Sul tuo orologio (${o.mioFuso}), oggi: dalle ${mia(o.apertura)} alle ${mia(o.chiusura)}${pausa}.`);
  }
  const chiusa = borsaChiusa(oggi, o.borsa);
  if (chiusa) righe.push(`  Oggi la borsa è chiusa (${chiusa}).`);
  return righe;
}

if (import.meta.main) {
  try {
    const regole = caricaRegole();
    console.log(`✅ ${fileRegole()} si legge. Ecco cosa ha capito il desk:\n`);
    console.log(riassuntoRegole(regole, new Date()).join("\n"));
    console.log(`\nSe una riga non dice quello che intendevi, correggi ${basename(fileRegole())} e rilancia.`);
  } catch (e) {
    if (!(e instanceof ErroreRegole)) throw e;
    console.error(`✋ ${fileRegole()} non si può ancora usare. ${conta(e.problemi.length, "cosa", "cose")} da sistemare:\n`);
    console.error(e.problemi.map((p) => `- ${p}`).join("\n"));
    console.error("\nIl desk non inventa niente: sistema queste righe (il formato è nel README) e rilancia «bun run regole».");
    process.exit(1);
  }
}
