// Le regole che lo studio mette alla prova. Sono scritte nella stessa lingua di REGOLE.md: quella che si sceglie
// si copia lì così com'è. Ogni ingresso ha la sua versione long e quella short «a specchio».

export interface Ingresso {
  nome: string;
  /** l'idea, in parole */
  idea: string;
  long: string;
  short: string;
}

export interface Uscita {
  codice: string;
  nome: string;
  /** moltiplicatori del prezzo d'ingresso, scritti come andranno in REGOLE.md (null: nessun obiettivo, si esce a fine giornata) */
  obiettivoLong: string | null;
  stopLong: string;
  obiettivoShort: string | null;
  stopShort: string;
  /** esci comunque dopo tanti minuti (null: mai) */
  minuti: number | null;
}

/** «oltre l'1.5%», «oltre il 2.0%» */
const il = (percento: string) => `${percento.startsWith("1") ? "l'" : "il "}${percento}%`;

const suIeri = (percento: string, sopra: string, sotto: string) => ({
  segue: {
    nome: `segue-${percento}`,
    idea: `segue il movimento: compra se sale oltre ${il(percento)} sulla chiusura di ieri, vende allo scoperto se scende oltre ${il(percento)}`,
    long: `incrocia_sopra(chiusura, chiusura_ieri * ${sopra})`,
    short: `incrocia_sotto(chiusura, chiusura_ieri * ${sotto})`,
  },
  contro: {
    nome: `contro-${percento}`,
    idea: `va contro il movimento: vende allo scoperto se sale oltre ${il(percento)} sulla chiusura di ieri, compra se scende oltre ${il(percento)}`,
    long: `incrocia_sotto(chiusura, chiusura_ieri * ${sotto})`,
    short: `incrocia_sopra(chiusura, chiusura_ieri * ${sopra})`,
  },
});

const DOPO_MEZZORA = "minuti_da_apertura >= 30 e minuti_da_apertura <= 300 e ";

export const INGRESSI: Ingresso[] = [
  suIeri("1.0", "1.01", "0.99").segue,
  suIeri("1.5", "1.015", "0.985").segue,
  suIeri("2.0", "1.02", "0.98").segue,
  suIeri("3.0", "1.03", "0.97").segue,
  {
    nome: "segue-1.5-dopo-30",
    idea: "segue il movimento oltre l'1.5% sulla chiusura di ieri, ma solo da mezz'ora dopo l'apertura fino a cinque ore dopo (niente salti d'apertura)",
    long: `${DOPO_MEZZORA}incrocia_sopra(chiusura, chiusura_ieri * 1.015)`,
    short: `${DOPO_MEZZORA}incrocia_sotto(chiusura, chiusura_ieri * 0.985)`,
  },
  {
    nome: "segue-1.5-volume",
    idea: "segue il movimento oltre l'1.5% sulla chiusura di ieri, ma solo se in quel minuto si scambia più del doppio del solito",
    long: "incrocia_sopra(chiusura, chiusura_ieri * 1.015) e volume > 2 * media(volume, 20)",
    short: "incrocia_sotto(chiusura, chiusura_ieri * 0.985) e volume > 2 * media(volume, 20)",
  },
  suIeri("1.5", "1.015", "0.985").contro,
  suIeri("2.0", "1.02", "0.98").contro,
  suIeri("3.0", "1.03", "0.97").contro,
  {
    nome: "contro-1.5-dopo-30",
    idea: "va contro il movimento oltre l'1.5% sulla chiusura di ieri, ma solo da mezz'ora dopo l'apertura fino a cinque ore dopo",
    long: `${DOPO_MEZZORA}incrocia_sotto(chiusura, chiusura_ieri * 0.985)`,
    short: `${DOPO_MEZZORA}incrocia_sopra(chiusura, chiusura_ieri * 1.015)`,
  },
  {
    nome: "rottura-30",
    idea: "rottura della prima mezz'ora: compra se supera il massimo dei primi 30 minuti, vende allo scoperto se rompe il minimo",
    long: "incrocia_sopra(chiusura, massimo_primi(30))",
    short: "incrocia_sotto(chiusura, minimo_primi(30))",
  },
  {
    nome: "rottura-30-volume",
    idea: "rottura della prima mezz'ora (massimo o minimo dei primi 30 minuti), ma solo se in quel minuto si scambia più del doppio del solito",
    long: "incrocia_sopra(chiusura, massimo_primi(30)) e volume > 2 * media(volume, 20)",
    short: "incrocia_sotto(chiusura, minimo_primi(30)) e volume > 2 * media(volume, 20)",
  },
  {
    nome: "rottura-60",
    idea: "rottura della prima ora: compra se supera il massimo dei primi 60 minuti, vende allo scoperto se rompe il minimo",
    long: "incrocia_sopra(chiusura, massimo_primi(60))",
    short: "incrocia_sotto(chiusura, minimo_primi(60))",
  },
  {
    nome: "nuovo-estremo-60",
    idea: "compra su un nuovo massimo dell'ultima ora, vende allo scoperto su un nuovo minimo",
    long: "chiusura > prec(piu_alto(massimo, 60), 1)",
    short: "chiusura < prec(piu_basso(minimo, 60), 1)",
  },
  {
    nome: "riparte-col-vwap",
    idea: "con la tendenza del giorno: compra se è sopra il prezzo medio del giorno e torna sopra la media a 20 minuti; lo short a specchio",
    long: "chiusura > vwap e incrocia_sopra(chiusura, media(chiusura, 20))",
    short: "chiusura < vwap e incrocia_sotto(chiusura, media(chiusura, 20))",
  },
  {
    nome: "rimbalzo-dal-vwap",
    idea: "ritorno verso il prezzo medio: compra se è l'1% sotto il prezzo medio del giorno e risale; lo short a specchio",
    long: "chiusura < vwap * 0.99 e incrocia_sopra(chiusura, media(chiusura, 10))",
    short: "chiusura > vwap * 1.01 e incrocia_sotto(chiusura, media(chiusura, 10))",
  },
  {
    nome: "rsi-30-70",
    idea: "eccessi: compra quando l'RSI a 14 minuti risale sopra 30, vende allo scoperto quando riscende sotto 70",
    long: "incrocia_sopra(rsi(chiusura, 14), 30)",
    short: "incrocia_sotto(rsi(chiusura, 14), 70)",
  },
];

const uscita = (codice: string, nome: string, obiettivo: [string, string] | null, stop: [string, string], minuti: number | null = null): Uscita => ({
  codice,
  nome,
  obiettivoLong: obiettivo?.[0] ?? null,
  obiettivoShort: obiettivo?.[1] ?? null,
  stopLong: stop[0],
  stopShort: stop[1],
  minuti,
});

export const USCITE: Uscita[] = [
  uscita("A", "obiettivo 0,5% stop 3% (quella di adesso)", ["1.005", "0.995"], ["0.97", "1.03"]),
  uscita("B", "obiettivo 0,5% stop 1%", ["1.005", "0.995"], ["0.99", "1.01"]),
  uscita("C", "obiettivo 1% stop 1%", ["1.01", "0.99"], ["0.99", "1.01"]),
  uscita("D", "obiettivo 1% stop 3%", ["1.01", "0.99"], ["0.97", "1.03"]),
  uscita("E", "obiettivo 2% stop 1%", ["1.02", "0.98"], ["0.99", "1.01"]),
  uscita("F", "nessun obiettivo (fino a chiusura) stop 1%", null, ["0.99", "1.01"]),
  uscita("G", "obiettivo 0,5% stop 3%, fuori comunque dopo 60 minuti", ["1.005", "0.995"], ["0.97", "1.03"], 60),
];

/** Le righe da mettere in REGOLE.md per un ingresso, un'uscita e un modo («long», «short» o «insieme»). */
export function testoRegole(ingresso: Ingresso, u: Uscita, modo: "long" | "short" | "insieme"): string {
  const blocco = (verso: "long" | "short") =>
    [
      `### ${ingresso.nome}-${verso}`,
      ...(verso === "short" ? ["- verso: short"] : []),
      `- ingresso: ${verso === "short" ? ingresso.short : ingresso.long}`,
      ...(u.minuti === null ? [] : [`- uscita: minuti_in_posizione >= ${u.minuti}`]),
      `- stop: chiusura * ${verso === "short" ? u.stopShort : u.stopLong}`,
      ...(u.obiettivoLong === null ? [] : [`- obiettivo: chiusura * ${verso === "short" ? u.obiettivoShort : u.obiettivoLong}`]),
    ].join("\n");
  return (modo === "insieme" ? ["long", "short"] : [modo]).map((v) => blocco(v as "long" | "short")).join("\n\n");
}
