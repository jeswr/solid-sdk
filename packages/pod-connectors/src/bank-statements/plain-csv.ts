// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * A bank CSV whose layout is not one of the known ones, for a host that shows a person what it
 * read before it saves anything (Connect adds these to Money).
 *
 * The lenient reader in `generic-csv.ts` judges each cell alone, so one column could hold 3 April,
 * 13 March and 25 March for 03/04, 03/13 and 03/25. This one decides the date order and the
 * decimal mark once, from the whole column. When the column fits both readings it returns a
 * question with examples; when it fits neither it refuses. A row it cannot read
 * is counted, never repaired. The lenient reader keeps its values and ids for hosts of the
 * `bank-statements` file adapter.
 */
import { utcDate } from "../core/calendar-date.js";
import { MAX_CSV_COLUMNS, parseCsvRows } from "../core/csv.js";
import type { DateOrder } from "../core/date-order.js";
import { currencyCode } from "./values.js";

export type { DateOrder } from "../core/date-order.js";
export type DecimalMark = "." | ",";
export interface PlainCsvAnswers {
  readonly dateOrder?: DateOrder | undefined;
  readonly decimal?: DecimalMark | undefined;
  /** Money in and out are the other way round in this file. */
  readonly flip?: boolean | undefined;
  /** Go by the signs, or by the words beside them, where earlier files of the bank settled it. */
  readonly by?: "signs" | "words" | undefined;
}
/** The sign of an amount, and which way the word beside it says that the money went. */
export type PlainCsvPair = `${"+" | "-"}${"" | "in" | "out"}`;

export interface PlainCsvRow {
  /** The bank's own calendar day, YYYY-MM-DD. */
  readonly date: string;
  readonly description: string;
  /** Signed decimal: money out is negative. */
  readonly amount: string;
  readonly currency?: string;
  /** The bank's own id for the transaction. */
  readonly reference?: string;
  /** Set only when the file covers more than one account. */
  readonly account?: string;
}
/** What a cell would mean under each reading. */
export interface PlainCsvSample<Reading extends string> {
  readonly raw: string;
  readonly readings: Readonly<Record<Reading, string>>;
}
export interface PlainCsvQuestions {
  readonly dateOrder?: readonly PlainCsvSample<DateOrder>[];
  readonly decimal?: readonly PlainCsvSample<DecimalMark>[];
}
export interface PlainCsv {
  /** Undefined while a question has no answer. */
  readonly rows: readonly PlainCsvRow[] | undefined;
  /** Rows with a date or an amount that cannot be read, or an impossible date. */
  readonly skipped: number;
  /** What the file cannot settle itself, answered or not. */
  readonly questions: PlainCsvQuestions;
  /** The name of a column that may say which way money went, where the file leaves that open. */
  readonly doubt?: string;
  /** Only the signs of the amounts say which way money went. A card can have them the other way. */
  readonly bySign: boolean;
  /** The pairs of signs and words in the file, for a host that remembers a bank's earlier ones. */
  readonly pairs: readonly PlainCsvPair[];
  /** The name of the column those words are in. */
  readonly words?: string;
  /** Every row says that it is a payment to the account, as when a card is paid off. */
  readonly paid: boolean;
}
export type PlainCsvProblem = "no-columns" | "mixed-dates" | "mixed-amounts";
export class PlainCsvError extends Error {
  readonly problem: PlainCsvProblem;
  constructor(problem: PlainCsvProblem) {
    super(`Bank CSV: ${problem}`);
    this.name = "PlainCsvError";
    this.problem = problem;
  }
}

/** Lower case without accents, so "Débit" and "debit" are one name. */
const plain = (value: string) =>
  value.normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim().toLowerCase();

/** Column names in the order they are preferred. English first, then six other languages. */
const NAMES = {
  date: [
    /^(?:date|datum|fecha|data)$/,
    /^(?:transaction|posting|posted|booking|completed) date$|^date posted$|^posted$/,
    /^(?:buchungstag|buchungsdatum|date (?:de l'|d')?operation|date comptable|fecha (?:de )?operacion|data (?:operazione|contabile|mov\.?|movimento)|boekdatum|transactiedatum)$/,
    /^(?:value|started|processed|processing) date$|^(?:valutadatum|wertstellung|date (?:de )?valeur|fecha valor|data valuta|rentedatum|valuta)$/,
  ],
  amount: [
    /^(?:signed |transaction )?amount$/,
    /^(?:betrag|umsatz|montant|importe|importo|bedrag|valor|value)$/,
  ],
  debit: [
    /^(?:debits?|debit amount|money out|paid out|withdrawals?|withdrawal amount|soll|cargo|uscite|addebiti)$/,
  ],
  credit: [
    /^(?:credits?|credit amount|money in|paid in|deposits?|deposit amount|haben|abono|entrate|accrediti)$/,
  ],
  indicator: [
    /^(?:dr ?\/ ?cr|cr ?\/ ?dr|debit ?\/ ?credit|credit ?\/ ?debit|credit debit indicator|af bij|soll\/haben)$/,
    /^(?:type|transaction type)$/,
  ],
  currency: [/^(?:currency|ccy|currency code|wahrung|waehrung|devise|divisa|moneda|valuta|munt)$/],
  reference: [/^(?:transaction id|unique id|fitid)$/],
  // The person's own account. `IBAN` and `Kontonummer` are left out: in German downloads they are
  // the other side's, and every payee would become an account.
  account: [
    /^(?:iban )?(?:auftragskonto|auftraggeberkonto)$/,
    /^(?:own |your )?account(?: (?:number|no\.?|id|iban))?$|^(?:numero de compte|rekening)$/,
  ],
  description: [
    /^(?:transaction )?description$/,
    /^(?:narrative|details|transaction details|payee|merchant|merchant name|counter ?party|partner name|name|particulars|memo|transaction)$/,
    /^(?:naam ?\/ ?omschrijving|beguenstigter ?\/ ?zahlungspflichtiger|auftraggeber ?\/ ?(?:begunstigter|beguenstigter)|name zahlungsbeteiligter)$/,
    /^(?:verwendungszweck|beschreibung|buchungstext|empfanger|libelle|concepto|descripcion|descrizione|causale|omschrijving|naam|descricao|historico|reference|notes?)$/,
  ],
} satisfies Record<string, readonly RegExp[]>;
type Column = keyof typeof NAMES;

/** Who a payment was to or from. An account named straight after it is theirs. */
const OTHER_SIDE =
  /^(?:payee|payer|merchant|merchant name|counter ?party|counter ?party name|partner name|name|naam|naam ?\/ ?omschrijving|beneficiary|recipient)$/;
/** A column that is plainly the other side's account, so that a plain "account" is one's own. */
const OTHER_ACCOUNT =
  /^(?:tegenrekening(?: iban\/bban)?|(?:counter ?party|partner|payee|beneficiary) (?:account|iban)(?: number)?)$/;

/** Longer cells are not column names or dates; nothing here has to work through them. */
const MAX_LABEL_CHARS = 128;
const oneLine = (cell: string) => cell.replace(/\s+/g, " ").trim();

/** `Amount (GBP)`, `Betrag EUR` and `Paid out (£)` name the currency too. Takes one line. */
function headerCurrency(header: string): { name: string; currency?: string } {
  const match = /^(.+?) ?[([]? ?([A-Za-z]{3}|£|€) ?[)\]]?$/.exec(header);
  const mark = match?.[2] ?? "";
  const currency = SYMBOLS[mark] ?? (/^[A-Z]{3}$/.test(mark) ? currencyCode(mark) : undefined);
  return currency && match?.[1] ? { name: match[1], currency } : { name: header };
}
/** A dollar sign belongs to many currencies, so it says nothing. */
const SYMBOLS: Readonly<Record<string, string>> = { "£": "GBP", "€": "EUR" };

interface Layout {
  readonly columns: Partial<Record<Column, number>>;
  readonly descriptions: readonly number[];
  readonly currency?: string;
  readonly headers: readonly string[];
  /** The column of debits and credits is called so, and not only "Type". */
  readonly certain: boolean;
}

/** The columns a header row names, or undefined when it is not one for transactions. */
function layoutOf(cells: readonly string[]): Layout | undefined {
  const headers = cells.map((cell): { full: string; name: string; currency?: string } => {
    const label = oneLine(cell);
    if (label.length > MAX_LABEL_CHARS) return { full: "", name: "" };
    const { name, currency } = headerCurrency(label);
    return { full: plain(label), name: plain(name), ...(currency && { currency }) };
  });
  const find = (column: Column) => {
    for (const pattern of NAMES[column]) {
      const at = headers.findIndex(
        ({ full, name }) => pattern.test(full) || (name !== full && pattern.test(name)),
      );
      if (at >= 0) return at;
    }
    return undefined;
  };
  const columns: Layout["columns"] = {};
  for (const column of Object.keys(NAMES) as Column[]) {
    const at = find(column);
    if (at !== undefined) columns[column] = at;
  }
  if (
    columns.account !== undefined &&
    OTHER_SIDE.test(headers[columns.account - 1]?.full ?? "") &&
    !headers.some(({ full }) => OTHER_ACCOUNT.test(full))
  )
    delete columns.account;
  const money = [columns.amount, columns.debit, columns.credit].filter((at) => at !== undefined);
  if (columns.date === undefined || !money.length) return undefined;
  const currency = money.map((at) => headers[at]?.currency).find(Boolean);
  return {
    columns,
    descriptions: NAMES.description
      .flatMap((pattern) => headers.map(({ full }, at) => (pattern.test(full) ? at : -1)))
      .filter((at) => at >= 0),
    ...(currency && { currency }),
    headers: cells.map((cell) => oneLine(cell).slice(0, MAX_LABEL_CHARS)),
    certain: (NAMES.indicator[0] as RegExp).test(headers[columns.indicator ?? -1]?.full ?? ""),
  };
}

const DELIMITERS = [",", ";", "\t", "|"] as const;
/** Lines a bank may print above the table: the account, the period, the balance. */
const MAX_PREAMBLE = 30;

/** The first line that names a date and an amount column, with the delimiter that shows it. */
function table(text: string): { layout: Layout; rows: string[][] } | undefined {
  const start = text.slice(0, 64 * 1024);
  // A date and an amount are two columns, so only the file's own delimiter can show them.
  for (const delimiter of DELIMITERS) {
    const rows = parseCsvRows(start, delimiter, MAX_CSV_COLUMNS).slice(0, MAX_PREAMBLE);
    for (const [at, cells] of rows.entries()) {
      const layout = layoutOf(cells);
      if (layout)
        return { layout, rows: parseCsvRows(text, delimiter, MAX_CSV_COLUMNS).slice(at + 1) };
    }
  }
  return undefined;
}

/** Whether a prefix of a file has a header that {@link readPlainCsv} reads. */
export const isPlainCsv = (prefix: string): boolean => table(prefix) !== undefined;

const DAY = 24 * 60 * 60 * 1000;
function day(year: number, month: number, date: number): string | undefined {
  const at = utcDate(year < 100 ? year + 2000 : year, month, date);
  // Later than next year, or before banks sent files: not a posting date.
  return at && at.getTime() >= 0 && at.getTime() <= Date.now() + 366 * DAY
    ? at.toISOString().slice(0, 10)
    : undefined;
}

let monthNames: Map<string, number> | undefined;
/** Month names and their short forms in the languages the column names cover. */
function monthOf(name: string): number | undefined {
  if (!monthNames) {
    monthNames = new Map();
    for (const locale of ["en", "de", "fr", "es", "it", "nl", "pt"])
      for (const month of ["long", "short"] as const) {
        const format = new Intl.DateTimeFormat(locale, { month, timeZone: "UTC" });
        for (let i = 0; i < 12; i++) {
          const key = plain(format.format(Date.UTC(2026, i, 1))).replace(/\.$/, "");
          if (!monthNames.has(key)) monthNames.set(key, i + 1);
        }
      }
  }
  return monthNames.get(plain(name).replace(/\.$/, ""));
}

const CLOCK =
  /[T ,]+\d{1,2}[:.]\d{2}(?:[:.]\d{2}(?:[.,]\d{1,9})?)?\s*(?:[ap]\.?m\.?)?\s*(?:Z|[+-]\d{2}:?\d{2}|UTC|GMT)?$/i;
type DateCell =
  | { readonly fixed: string | undefined }
  | { readonly first: number; readonly second: number; readonly year: number };

/** The day a cell names, or its two numbers when their order is not known. */
function dateCell(raw: string): DateCell {
  const line = oneLine(raw);
  if (line.length > MAX_LABEL_CHARS) return { fixed: undefined };
  const text = line.replace(CLOCK, "").trim();
  const iso = /^(\d{4})([-/.]?)(\d{2})\2(\d{2})$/.exec(text);
  if (iso) return { fixed: day(Number(iso[1]), Number(iso[3]), Number(iso[4])) };
  const numeric = /^(\d{1,2})([-/. ])(\d{1,2})\2(\d{4}|\d{2})$/.exec(text);
  if (numeric)
    return { first: Number(numeric[1]), second: Number(numeric[3]), year: Number(numeric[4]) };
  const named =
    /^(?:\p{L}{2,12}\.?,? )?(\d{1,2})(?:st|nd|rd|th|\.)?[ -]?(?:de )?(\p{L}{3,12}\.?),?[ -]?(?:de )?(\d{4}|\d{2})$/iu.exec(
      text,
    );
  if (named)
    return { fixed: day(Number(named[3]), monthOf(named[2] as string) ?? 0, Number(named[1])) };
  const american =
    /^(?:\p{L}{2,12}\.?,? )?(\p{L}{3,12}\.?)[ -](\d{1,2})(?:st|nd|rd|th)?,?[ -](\d{4}|\d{2})$/iu.exec(
      text,
    );
  if (american)
    return {
      fixed: day(Number(american[3]), monthOf(american[1] as string) ?? 0, Number(american[2])),
    };
  return { fixed: undefined };
}
function readDate(cell: DateCell, order: DateOrder): string | undefined {
  if ("fixed" in cell) return cell.fixed;
  return order === "day-first"
    ? day(cell.year, cell.second, cell.first)
    : day(cell.year, cell.first, cell.second);
}

interface AmountCell {
  /** Digits with their marks, without sign, symbol or spaces. */
  readonly digits: string;
  readonly sign: "-" | "+" | "DR" | "CR" | undefined;
  readonly currency?: string | undefined;
}
function amountCell(raw: string): AmountCell | undefined {
  if (raw.length > 64) return undefined;
  const whole = raw.replace(/\u2212/g, "-").trim();
  // Accountants write money out in brackets.
  const bracketed = /^\((.+)\)$/.exec(whole)?.[1];
  let text = bracketed?.trim() ?? whole;
  let sign: AmountCell["sign"] = bracketed ? "-" : undefined;
  let currency: string | undefined;
  const take = (pattern: RegExp, use: (found: string) => void) => {
    const match = pattern.exec(text);
    if (!match) return;
    use(match[1] as string);
    text = text.replace(pattern, "").trim();
  };
  take(/(?<![A-Z])(DR|CR|D|C)\.?$/i, (word) => {
    sign ??= /^d/i.test(word) ? "DR" : "CR";
  });
  const money = (mark: string) => {
    currency = SYMBOLS[mark] ?? (/^[A-Z]{3}$/.test(mark) ? currencyCode(mark) : undefined);
  };
  for (let pass = 0; pass < 2; pass++) {
    take(/^([+-])/, (mark) => {
      sign ??= mark as "-" | "+";
    });
    take(/^([£€$]|[A-Z]{3}(?![A-Za-z]))/, money);
  }
  take(/([£€$]|(?<![A-Za-z])[A-Z]{3})$/, money);
  take(/([+-])$/, (mark) => {
    sign ??= mark as "-" | "+";
  });
  const digits = text.replace(/[\s\u00a0\u202f'’]/g, "");
  return /^\d[\d.,]*$/.test(digits) ? { digits, sign, currency } : undefined;
}

/** Which decimal mark one amount proves, or `"either"` when it fits both. */
function decimalEvidence(digits: string): DecimalMark | "either" | undefined {
  const dot = digits.lastIndexOf(".");
  const comma = digits.lastIndexOf(",");
  if (dot < 0 && comma < 0) return undefined;
  if (dot >= 0 && comma >= 0) return dot > comma ? "." : ",";
  const mark: DecimalMark = dot >= 0 ? "." : ",";
  const other: DecimalMark = mark === "." ? "," : ".";
  const [whole = "", ...rest] = digits.split(mark);
  // 1.234.567 can only group; 12,50 and 0,125 can only be a fraction.
  if (rest.length > 1) return other;
  return rest[0]?.length === 3 && /^[1-9]\d{0,2}$/.test(whole) ? "either" : mark;
}
function decimalText(digits: string, mark: DecimalMark): string | undefined {
  const group = mark === "." ? "," : "\\.";
  const point = mark === "." ? "\\." : ",";
  if (!new RegExp(`^(?:\\d+|\\d{1,3}(?:${group}\\d{3})+)(?:${point}\\d+)?$`).test(digits))
    return undefined;
  const text = digits.replaceAll(mark === "." ? "," : ".", "").replace(mark, ".");
  return text.replace(/^0+(?=\d)/, "");
}
const isZero = (amount: string) => !/[1-9]/.test(amount);
const signed = (amount: string, negative: boolean) =>
  negative && !isZero(amount) ? `-${amount}` : amount;

const INDICATORS: Readonly<Record<string, "out" | "in">> = {
  ...{ dr: "out", d: "out", debit: "out", dbit: "out", out: "out", af: "out", s: "out" },
  ...{ cr: "in", c: "in", credit: "in", crdt: "in", in: "in", bij: "in", h: "in" },
};
type Way = "out" | "in";
/** What an amount says itself. Nothing went anywhere with `"none"`, or it can't be read. */
type Written = Way | "none" | undefined;
function codeOf(value: string): Way | undefined {
  if (value.length > MAX_LABEL_CHARS) return undefined;
  const code = plain(value).replace(".", "");
  return Object.hasOwn(INDICATORS, code) ? INDICATORS[code] : undefined;
}
const OUT_WORDS =
  /\b(?:debit(?:s|ed)?|withdraw(?:als?|n)|dr|(?:paid|money) out|purchases?|sale)\b/i;
const IN_WORDS =
  /\b(?:credit(?:s|ed)?|deposit(?:s|ed)?|cr|(?:paid|money) in|payments? received|refund(?:s|ed)?)\b/i;
/** Which way the words in a cell say that money went, as in "Direct Debit". */
function wordOf(value: string): Way | undefined {
  if (value.length > MAX_LABEL_CHARS) return undefined;
  const out = OUT_WORDS.test(value);
  return out === IN_WORDS.test(value) ? undefined : out ? "out" : "in";
}
const PAID = new RegExp(
  [
    // "PAYMENT RECEIVED - THANK YOU", "Zahlung erhalten", "Paiement reçu merci"
    String.raw`\b(?:payments?|zahlung|paiement|pago|pagamento|betaling)\b.*\b(?:received|thanks?|erhalten|dank|recu|merci|recibido|gracias|ricevuto|grazie|ontvangen)\b`,
    String.raw`\bthanks?\b.*\bpayment\b`,
    String.raw`\brefund(?:ed)?\b`,
    String.raw`^ach deposit\b`,
    "^thank you$",
    String.raw`^(?:(?:online|mobile|internet|automatic|auto|electronic|direct debit|ach|e)[ -]?)*payments?(?: [\d/.*#-]+)*$`,
    String.raw`^auto ?pay\b`,
    "^(?:zahlung|paiement|pago|pagamento|betaling)$",
  ].join("|"),
);
/**
 * Whether a cell reads like money that came to the account: what a card calls paying it off, or a
 * refund. An ordinary account's "Card payment" or "Bill payment" doesn't.
 */
export const readsAsPaid = (cell: string): boolean =>
  cell.length <= MAX_LABEL_CHARS && PAID.test(plain(cell));
/** Names of columns whose letters are directions. Many banks leave the name out. */
const DIRECTION_NAME = /^$|dir|type|sign|indic|d ?\/ ?c|c ?\/ ?d|s ?\/ ?h|cr|dr|richting|bij/i;
/** Without a sign an amount counts as money in. */
const goesAgainst = (way: Way | undefined, written: Written) =>
  way !== undefined && written !== "none" && way !== (written ?? "in");
interface Directions {
  readonly column: number;
  readonly ways: readonly (Way | undefined)[];
  /** The words can also mean something else, such as the kind of a card. */
  readonly doubtful: boolean;
}
/**
 * A column without a name that says so can still tell debits from credits. `written` is what the
 * amounts say themselves. Where they say nothing, a column with a direction on every row is used.
 */
function directionsOf(
  headers: readonly string[],
  rows: readonly (readonly string[])[],
  others: readonly number[],
  written: readonly Written[],
  /** One called "Type", where a letter is enough. */
  typed: number | undefined,
): {
  readonly use?: Directions;
  readonly doubt?: number;
  /** The column that is most likely to tell, used or not. */
  readonly told?: Directions;
} {
  const signed = written.includes("out") || written.includes("in");
  const found = others.map((column) => {
    const cells = rows.map((row) => row[column]?.trim() ?? "");
    const codes = cells.map(codeOf);
    // Letters among other texts are directions where both are there, or the name says so.
    const some = new Set(codes.filter(Boolean)).size;
    const named = DIRECTION_NAME.test(headers[column] as string);
    const allCodes = codes.every(Boolean);
    const ways = allCodes
      ? codes
      : cells.map((cell, row) => (some > 1 || named ? codes[row] : undefined) ?? wordOf(cell));
    // One word on every row can be a card's kind, and letters anything, as in "Class".
    const letters = cells.some((cell) => cell.length < 2);
    const doubtful = !allCodes || some < 2 || (letters && !named);
    return { column, ways, doubtful, letters };
  });
  const whole = found.filter(({ ways }) => ways.length > 0 && ways.every(Boolean));
  const best =
    whole.find(({ doubtful }) => !doubtful) ??
    whole.find(({ ways }) => new Set(ways).size > 1) ??
    whole.find(({ column, letters }) => column === typed || !letters);
  if (!signed && best) return { use: best, told: best };
  // One word beside signs is the kind of the card, unless it is one that no card is called.
  const against = found.find(
    ({ column, ways }) =>
      (!signed ||
        new Set(ways.filter(Boolean)).size > 1 ||
        rows.some((row) => /^(?:purchase|sale)$/i.test(row[column]?.trim() ?? ""))) &&
      ways.some((way, row) => goesAgainst(way, written[row])),
  );
  if (against) return { doubt: against.column, told: against };
  const told = best ?? whole[0];
  // A payment to a card that counts spending as positive looks like this, and so does the kind of
  // a card on which there was only spending.
  const odd = told?.ways.every(
    (way, row) => written[row] === "none" || goesAgainst(way, written[row]),
  );
  return told ? { told, ...(signed && odd && { doubt: told.column }) } : {};
}
const MAX_SAMPLES = 3;

/** What a whole column proves. Undefined when it fits both readings, or there is nothing to tell. */
function proven<Reading extends string>(
  evidence: ReadonlySet<Reading>,
  problem: PlainCsvProblem,
): Reading | undefined {
  if (evidence.size > 1) throw new PlainCsvError(problem);
  return [...evidence][0];
}

/** Read the file, or say what the person has to settle first. */
export function readPlainCsv(text: string, answers: PlainCsvAnswers = {}): PlainCsv {
  const found = table(text);
  if (!found) throw new PlainCsvError("no-columns");
  const { layout } = found;
  const { columns } = layout;
  const rows = found.rows.filter((cells) => cells.some((cell) => cell.trim()));
  const at = (cells: readonly string[], column: Column) =>
    cells[columns[column] ?? -1]?.trim() ?? "";
  const values = (column: Column) => rows.map((cells) => at(cells, column)).filter(Boolean);

  // "Type" is often a kind of payment, and "Valuta" a date or a currency: the values decide.
  const directions = values("indicator").map(codeOf);
  // One word on every row can be the kind of the card, which its amounts' signs go before.
  const oneWord = !layout.certain && new Set(directions).size === 1;
  const indicated =
    directions.length > 0 &&
    directions.every(Boolean) &&
    !(oneWord && directions.length === rows.length);
  const codes = values("currency").map((value) => currencyCode(value.toUpperCase()));
  const coded = codes.some(Boolean);

  const dates = rows.map((cells) => dateCell(at(cells, "date")));
  const orders = new Set<DateOrder>();
  const dateSamples = new Map<string, PlainCsvSample<DateOrder>>();
  for (const [index, cell] of dates.entries()) {
    if ("fixed" in cell) continue;
    if (cell.first > 12 && cell.second <= 12) orders.add("day-first");
    else if (cell.second > 12 && cell.first <= 12) orders.add("month-first");
    const [dayFirst, monthFirst] = [readDate(cell, "day-first"), readDate(cell, "month-first")];
    const raw = at(rows[index] as string[], "date");
    if (dayFirst && monthFirst && dayFirst !== monthFirst && dateSamples.size < MAX_SAMPLES)
      dateSamples.set(raw, {
        raw,
        readings: { "day-first": dayFirst, "month-first": monthFirst },
      });
  }
  const dateProof = proven(orders, "mixed-dates");

  const money = rows.map((cells) => ({
    amount: amountCell(at(cells, "amount")),
    debit: amountCell(at(cells, "debit")),
    credit: amountCell(at(cells, "credit")),
  }));
  const marks = new Set<DecimalMark>();
  const amountSamples = new Map<string, PlainCsvSample<DecimalMark>>();
  const amountSigns = new Set<AmountCell["sign"]>();
  for (const cells of money) {
    if (cells.amount) amountSigns.add(cells.amount.sign);
    for (const cell of [cells.amount, cells.debit, cells.credit]) {
      const evidence = cell && decimalEvidence(cell.digits);
      if (evidence === "either" && cell && amountSamples.size < MAX_SAMPLES)
        amountSamples.set(cell.digits, {
          raw: cell.digits,
          readings: {
            ".": decimalText(cell.digits, ".") as string,
            ",": decimalText(cell.digits, ",") as string,
          },
        });
      else if (evidence && evidence !== "either") marks.add(evidence);
    }
  }
  const markProof = proven(marks, "mixed-amounts");
  const questions: PlainCsvQuestions = {
    ...(!dateProof && dateSamples.size && { dateOrder: [...dateSamples.values()] }),
    ...(!markProof && amountSamples.size && { decimal: [...amountSamples.values()] }),
  };
  // Without a question every reading gives the same rows.
  const order = dateProof ?? answers.dateOrder ?? (questions.dateOrder ? undefined : "day-first");
  const mark = markProof ?? answers.decimal ?? (questions.decimal ? undefined : ".");
  if (!order || !mark)
    return { rows: undefined, skipped: 0, questions, bySign: false, pairs: [], paid: false };

  // A card statement marks only what was paid back ("100.00 CR"); the rest is spending.
  const onlyCredits =
    amountSigns.has("CR") && !amountSigns.has("DR") && !amountSigns.has("-") && !indicated;
  const written = money.map(({ amount }): Written => {
    if (!amount || isZero(amount.digits)) return "none";
    if (amount.sign === "-" || amount.sign === "DR") return "out";
    if (onlyCredits && !amount.sign) return "out";
    return amount.sign && "in";
  });
  const taken = new Set([
    ...[columns.date, columns.amount, columns.debit, columns.credit, columns.currency],
    ...layout.descriptions,
  ]);
  const directed = (column: number): ReturnType<typeof directionsOf> => {
    const ways = rows.map((cells) => codeOf(cells[column]?.trim() ?? ""));
    const use = { column, ways, doubtful: false };
    const doubt = oneWord || mixedUp(ways, written) ? column : undefined;
    return { use, told: use, ...(doubt !== undefined && { doubt }) };
  };
  const {
    use: usual,
    doubt,
    told,
  } = columns.amount === undefined
    ? {}
    : indicated
      ? directed(columns.indicator as number)
      : directionsOf(
          layout.headers,
          rows,
          layout.headers.map((_, column) => column).filter((column) => !taken.has(column)),
          written,
          columns.indicator,
        );
  const use = answers.by === "signs" ? undefined : answers.by === "words" ? told : usual;
  const pairs = new Set(
    written.flatMap((way, row): PlainCsvPair[] =>
      way === "none" ? [] : [`${way === "out" ? "-" : "+"}${told?.ways[row] ?? ""}`],
    ),
  );
  // A minus among debits that have none can take one of them back, and one on a credit is as odd.
  const minuses = (column: "debit" | "credit") =>
    money.flatMap(({ [column]: cell }) =>
      cell && !isZero(cell.digits) ? [cell.sign === "-"] : [],
    );
  const odd = new Set(minuses("debit")).size > 1 ? columns.debit : undefined;
  const oddCredit = minuses("credit").includes(true) ? columns.credit : undefined;
  const doubtful = doubt ?? (use?.doubtful ? use.column : undefined) ?? odd ?? oddCredit;
  const amountOf = (index: number, cells: readonly string[]): string | undefined => {
    const { amount, debit, credit } = money[index] as (typeof money)[number];
    if (at(cells, "amount")) {
      const value = amount && decimalText(amount.digits, mark);
      if (value === undefined || !amount) return undefined;
      const direction = use?.ways[index];
      if (indicated && use && !direction) return undefined;
      if (direction) return signed(value, direction === "out");
      return signed(
        value,
        amount.sign === "-" || amount.sign === "DR" || (onlyCredits && !amount.sign),
      );
    }
    const out = debit && decimalText(debit.digits, mark);
    const into = credit && decimalText(credit.digits, mark);
    // A cell that holds something unreadable must not turn into the other column's amount.
    if ((at(cells, "debit") && out === undefined) || (at(cells, "credit") && into === undefined))
      return undefined;
    if (out !== undefined && !isZero(out))
      return into === undefined || isZero(into) ? signed(out, true) : undefined;
    return into ?? out;
  };

  const accounts = new Set(values("account"));
  const read: PlainCsvRow[] = [];
  for (const [index, cells] of rows.entries()) {
    const date = readDate(dates[index] as DateCell, order);
    const amount = amountOf(index, cells);
    const cell = money[index] as (typeof money)[number];
    const code = at(cells, "currency").toUpperCase();
    const currency = coded
      ? currencyCode(code)
      : (layout.currency ?? (cell.amount ?? cell.debit ?? cell.credit)?.currency);
    if (!date || amount === undefined || (coded && !currency)) continue;
    const description = layout.descriptions
      .map((column) => cells[column]?.replace(/\s+/g, " ").trim())
      .find(Boolean);
    const reference = at(cells, "reference");
    read.push({
      date,
      description: description || "Transaction",
      amount: answers.flip ? signed(amount.replace(/^-/, ""), !amount.startsWith("-")) : amount,
      ...(currency && { currency }),
      ...(reference && { reference }),
      ...(accounts.size > 1 && at(cells, "account") && { account: at(cells, "account") }),
    });
  }
  return {
    rows: read,
    skipped: rows.length - read.length,
    questions,
    ...(doubtful !== undefined && { doubt: layout.headers[doubtful] as string }),
    bySign: columns.amount !== undefined && !use,
    pairs: columns.amount === undefined ? [] : [...pairs],
    ...(told && { words: layout.headers[told.column] as string }),
    paid: rows.length > 0 && rows.every((cells) => cells.some(readsAsPaid)),
  };
}
/** Whether amounts that have signs go against the column of directions. */
function mixedUp(ways: readonly (Way | undefined)[], written: readonly Written[]): boolean {
  // Without any minus, a plus or nothing says no more than the words do.
  return written.includes("out") && ways.some((way, row) => goesAgainst(way, written[row]));
}
