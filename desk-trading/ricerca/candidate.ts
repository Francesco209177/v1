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
  /** esci quando questa condizione è vera, scritta come in REGOLE.md: una per il long e una per lo short (null: niente) */
  seLong: string | null;
  seShort: string | null;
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

/**
 * «Non prendermi azioni ferme» (l'utente, 28/12/2026): l'ingresso del desk Nasdaq, ma solo se negli ultimi 15 minuti tra il massimo e il
 * minimo c'è almeno lo 0,5%. Sta nel menu, ma non nei 17 ingressi degli studi: la prova sul passato è ricerca/mosse.ts.
 */
export const MOSSA = { minuti: 15, almeno: 0.005 };
const SI_MUOVE = ` e (piu_alto(massimo, ${MOSSA.minuti}) - piu_basso(minimo, ${MOSSA.minuti})) / chiusura >= ${MOSSA.almeno}`;
export const INGRESSI_NUOVI: Ingresso[] = [
  {
    nome: "segue-1.5-mosse",
    idea: "segue il movimento oltre l'1.5% sulla chiusura di ieri, da mezz'ora a cinque ore dopo l'apertura, ma solo su azioni che si muovono: almeno 0,5% tra massimo e minimo degli ultimi 15 minuti",
    long: `${DOPO_MEZZORA}incrocia_sopra(chiusura, chiusura_ieri * 1.015)${SI_MUOVE}`,
    short: `${DOPO_MEZZORA}incrocia_sotto(chiusura, chiusura_ieri * 0.985)${SI_MUOVE}`,
  },
];
/** Tutti quelli che si possono mettere nel desk. */
export const INGRESSI_MENU: Ingresso[] = [...INGRESSI, ...INGRESSI_NUOVI];

/** «1.005» per +0,5%, «0.97» per −3%: il moltiplicatore come si scrive in REGOLE.md. */
const per = (percento: number, segno: 1 | -1): string => String(Number((1 + (segno * percento) / 100).toFixed(4)));
const virgola = (percento: number) => String(percento).replace(".", ",");

interface Altro {
  minuti?: number;
  /** [quando esce il long, quando esce lo short, come si dice in parole] */
  se?: [string, string, string];
}

/** Un'uscita: obiettivo e stop in percento del prezzo d'ingresso (obiettivo null: si resta fino a chiusura). */
function uscita(codice: string, obiettivo: number | null, stop: number, altro: Altro = {}): Uscita {
  const nome = [
    obiettivo === null ? (altro.minuti || altro.se ? "nessun obiettivo" : "nessun obiettivo (fino a chiusura)") : `obiettivo ${virgola(obiettivo)}%`,
    `stop ${virgola(stop)}%`,
    ...(altro.minuti ? [`fuori comunque dopo ${altro.minuti} minuti`] : []),
    ...(altro.se ? [altro.se[2]] : []),
  ].join(", ");
  return {
    codice,
    nome,
    obiettivoLong: obiettivo === null ? null : per(obiettivo, 1),
    obiettivoShort: obiettivo === null ? null : per(obiettivo, -1),
    stopLong: per(stop, -1),
    stopShort: per(stop, 1),
    minuti: altro.minuti ?? null,
    seLong: altro.se?.[0] ?? null,
    seShort: altro.se?.[1] ?? null,
  };
}

const TORNA_AL_VWAP: [string, string, string] = ["chiusura < vwap", "chiusura > vwap", "fuori se torna dall'altra parte del prezzo medio del giorno"];
const TORNA_ALLA_MEDIA: [string, string, string] = ["chiusura < media(chiusura, 60)", "chiusura > media(chiusura, 60)", "fuori se torna dall'altra parte della media a 60 minuti"];
const CORSA_FINITA: [string, string, string] = ["rsi(chiusura, 14) > 70", "rsi(chiusura, 14) < 30", "fuori quando la corsa è arrivata (indice di forza oltre 70 per il long, sotto 30 per lo short)"];

export const USCITE: Uscita[] = [
  // Le prime sette sono quelle del primo studio (la A è l'uscita delle regole di partenza).
  uscita("A", 0.5, 3),
  uscita("B", 0.5, 1),
  uscita("C", 1, 1),
  uscita("D", 1, 3),
  uscita("E", 2, 1),
  uscita("F", null, 1),
  uscita("G", 0.5, 3, { minuti: 60 }),
  // Altre misure di obiettivo e stop.
  uscita("H", 0.3, 1),
  uscita("I", 1, 0.5),
  uscita("J", 2, 0.5),
  uscita("K", 1.5, 1.5),
  uscita("L", 2, 2),
  uscita("M", 3, 1),
  uscita("N", 3, 3),
  uscita("O", null, 0.5),
  uscita("P", null, 2),
  uscita("Q", null, 3),
  // Uscite a tempo.
  uscita("R", 0.5, 1, { minuti: 30 }),
  uscita("S", 1, 1, { minuti: 60 }),
  uscita("T", 1, 1, { minuti: 120 }),
  uscita("U", null, 3, { minuti: 15 }),
  uscita("V", null, 3, { minuti: 30 }),
  uscita("W", null, 1, { minuti: 120 }),
  // La A (obiettivo piccolo, stop largo) per chi vuole restare dentro poco: fuori comunque dopo un quarto d'ora o mezz'ora.
  uscita("A15", 0.5, 3, { minuti: 15 }),
  uscita("A30", 0.5, 3, { minuti: 30 }),
  // Uscite «quando la tendenza si rompe».
  uscita("X", null, 1, { se: TORNA_AL_VWAP }),
  uscita("Y", null, 2, { se: TORNA_ALLA_MEDIA }),
  uscita("Z", null, 3, { se: CORSA_FINITA }),
];

/**
 * L'uscita dinamica dell'utente (28/12/2026): il passo, cioè la percentuale divisa per i minuti che si è dentro. Se corre (almeno +1%,
 * andando almeno a 0,1% al minuto) si incassa; se dopo un po' è sotto lo 0,01% al minuto, in guadagno o in perdita, si libera il
 * posto; se cammina si resta. Stop 2%, chiusura di fine giornata come sempre. Sta nel menu, ma non nelle 28 uscite degli studi, che
 * non sanno rifare un'uscita legata al prezzo d'ingresso: la prova sul passato è ricerca/tua.ts.
 */
function passo(minuti: number): Uscita {
  const esce = (guadagno: string, corre: string) => `(${corre} e ${guadagno} >= 0.001 * minuti_in_posizione) o (minuti_in_posizione >= ${minuti} e ${guadagno} < 0.0001 * minuti_in_posizione)`;
  return {
    ...uscita(`P${minuti}`, null, 2),
    nome: `il passo: incassa se corre (+1%, almeno 0,1% al minuto); dopo ${minuti} minuti, se va sotto lo 0,01% al minuto, esce e libera il posto; stop 2%`,
    seLong: esce("chiusura / prezzo_ingresso - 1", "chiusura >= prezzo_ingresso * 1.01"),
    seShort: esce("1 - chiusura / prezzo_ingresso", "chiusura <= prezzo_ingresso * 0.99"),
  };
}
export const USCITE_DINAMICHE: Uscita[] = [passo(10), passo(20), passo(40)];
/** Tutte quelle che si possono mettere nel desk. */
export const USCITE_MENU: Uscita[] = [...USCITE, ...USCITE_DINAMICHE];

/** Le righe da mettere in REGOLE.md per un ingresso, un'uscita e un modo («long», «short» o «insieme»). */
export function testoRegole(ingresso: Ingresso, u: Uscita, modo: "long" | "short" | "insieme"): string {
  const blocco = (verso: "long" | "short") =>
    [
      `### ${ingresso.nome}-${verso}`,
      ...(verso === "short" ? ["- verso: short"] : []),
      `- ingresso: ${verso === "short" ? ingresso.short : ingresso.long}`,
      ...(u.minuti === null ? [] : [`- uscita: minuti_in_posizione >= ${u.minuti}`]),
      ...(u.seLong === null ? [] : [`- uscita: ${verso === "short" ? u.seShort : u.seLong}`]),
      `- stop: chiusura * ${verso === "short" ? u.stopShort : u.stopLong}`,
      ...(u.obiettivoLong === null ? [] : [`- obiettivo: chiusura * ${verso === "short" ? u.obiettivoShort : u.obiettivoLong}`]),
    ].join("\n");
  return (modo === "insieme" ? ["long", "short"] : [modo]).map((v) => blocco(v as "long" | "short")).join("\n\n");
}
