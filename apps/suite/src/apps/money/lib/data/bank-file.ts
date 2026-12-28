// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * What a chosen CSV is, so that a person is asked only what the file leaves open. A file whose
 * columns are plainly named is read as it is. Any other goes through the readers that Home's
 * Connect uses, which know the big banks' layouts, lines above the table and other languages.
 * Matching the columns by hand is what is left when neither can read it.
 */
import type { ImportFile } from "@jeswr/pod-connectors";
import { isKnownBankCsv } from "@jeswr/pod-connectors/bank-statements/csv";
import { type PlainCsvPair, readsAsPaid } from "@jeswr/pod-connectors/bank-statements/plain-csv";
import type { Transaction } from "@jeswr/solid-money";
import {
  readStatement,
  type Statement,
  type StatementAnswers,
  type StatementPart,
} from "@/apps/home/lib/connect/statement";
import { alreadyStored } from "@/apps/home/lib/connect/statement-matching";
import {
  AmountFormatError,
  type Column,
  type CsvOptions,
  cellText,
  DateFormatError,
  type ImportedTransaction,
  importCsv,
  parseCsv,
  saysOut,
} from "../import";
import { type MoneyClient, readOnce, storeOf } from "./container";
import {
  cellsOf,
  columnAt,
  directionMapping,
  hasBothWords,
  hasSigns,
  importStatus,
  otherNames,
  type PreviewRow,
  previewImport,
  readImportPlan,
  signsBeside,
  statementId,
  suggestMapping,
} from "./import";

export type { StatementAnswers, StatementPart };

export type Mapping = ReturnType<typeof suggestMapping>;
/** What is left open, or settled, about the signs of the amounts. */
interface Signs {
  /** Only signs say which way money went, and no earlier file settled what they mean. */
  readonly bySign?: boolean;
  /**
   * `paid` when every row that counts as money out reads like money that came in, as when a card
   * is paid off. `spent` when an earlier file had other payments with a minus, as banks do.
   */
  readonly minus?: "paid" | "spent" | undefined;
}
export type BankFile =
  /** `sure` when nothing about the columns has to be asked. */
  | ({
      readonly kind: "columns";
      readonly mapping: Mapping;
      readonly sure: boolean;
    } & Signs)
  | ({
      readonly kind: "bank";
      readonly statement: Statement;
      readonly options: CsvOptions;
      /** A column that may say which way money went, which the bank's reader can't settle. */
      readonly unclear?: string | undefined;
    } & Signs);

/** How the text of a bank's part is read: these are Connect's own lines, whatever the bank wrote. */
export const PART_OPTIONS = {
  columns: { date: 0, description: 1, amount: 2 },
  delimiter: ",",
  dateFormat: "YYYY-MM-DD",
  decimalSeparator: ".",
  hasHeader: true,
} as const satisfies CsvOptions;

/** Whether the columns give a payment on every line, or a date or a point still has to be asked. */
function readable(text: string, options: CsvOptions): "yes" | "asks" | "no" {
  try {
    return importCsv(text, options).length ? "yes" : "no";
  } catch (cause) {
    return cause instanceof DateFormatError || cause instanceof AmountFormatError ? "asks" : "no";
  }
}

/** How many of an account's latest statements are looked at for their columns. */
const RECENT = 3;
/** An earlier statement of the account, as it was imported. */
interface Earlier {
  readonly options: CsvOptions;
  readonly rows: readonly string[][];
}
/** Plans come from storage. Ignore a damaged hint instead of applying it to a new statement. */
function validDirections(
  { columns, by, flip, pairs, unmarked }: CsvOptions,
  names: readonly string[],
) {
  if (
    ![undefined, "signs", "words"].includes(by) ||
    ![undefined, false, true].includes(flip) ||
    ![undefined, false, true].includes(unmarked)
  )
    return false;
  if (
    pairs !== undefined &&
    (!Array.isArray(pairs) ||
      pairs.length < 1 ||
      pairs.length > 6 ||
      !pairs.every((pair) => typeof pair === "string" && /^[+-](?:in|out)?$/.test(pair)))
  )
    return false;
  return Object.values(columns).every((column) =>
    typeof column === "string"
      ? names.includes(column)
      : Number.isInteger(column) && column >= 0 && column < names.length,
  );
}
/**
 * How this account's last statements with the same columns as this file were read, the latest
 * first, so that a person settles it once and not every month. Their records already keep it.
 */
async function matchedBefore(
  client: MoneyClient,
  account: string,
  transactions: readonly Transaction[],
  headers: readonly string[],
): Promise<readonly Earlier[]> {
  const latest = new Map<string, string>();
  const folder = storeOf(client).resolve("statements/");
  for (const { account: own, derivedFrom, postingTime } of transactions)
    if (
      own === account &&
      derivedFrom?.startsWith(folder) &&
      /^statement-[a-f0-9]+\.csv$/.test(derivedFrom.slice(folder.length)) &&
      postingTime > (latest.get(derivedFrom) ?? "")
    )
      latest.set(derivedFrom, postingTime);
  const sources = [...latest].sort(([, a], [, b]) => b.localeCompare(a)).slice(0, RECENT);
  const read = async ([source]: readonly [string, string]) => {
    try {
      const key = source.slice(folder.length, -".csv".length);
      const { previous } = await readImportPlan(client, key);
      if (
        previous?.format !== "csv" ||
        previous.status !== "completed" ||
        previous.account !== account ||
        previous.options.hasHeader === false
      )
        return undefined;
      const response = await client.fetch(source, { redirect: "error" });
      if (!response.ok) return undefined;
      const { only, currency: _currency, ...options } = previous.options;
      const text = await response.text();
      const original = parseCsv(text, options.delimiter);
      const [names = []] = original;
      const same =
        names.length === headers.length && names.every((name, at) => name === headers[at]);
      // A file can have changed since the import. A choice belongs only to its original
      // statement and to this account's rows, even when the CSV includes other accounts.
      if (!same || !validDirections(options, names) || key !== statementId(text, only))
        return undefined;
      const rows = only
        ? original.filter(
            (row, index) => !index || cellText(row[only.column] as string) === only.value,
          )
        : original;
      return rows.length > 1 ? { options, rows } : undefined;
    } catch {
      // What an earlier file says only saves a step.
      return undefined;
    }
  };
  return (await Promise.all(sources.map(read))).filter((found) => found !== undefined);
}

/**
 * Whether an earlier file settled what amounts without a minus are: it was turned round, or came
 * in with as many of them.
 */
function plusSettled({ options, rows }: Earlier) {
  if (options.flip || options.unmarked || options.columns.amount === undefined) return true;
  const amounts = cellsOf(rows, columnAt(rows[0] as string[], options.columns.amount));
  return amounts.filter((amount) => !hasSigns([amount])).length * 2 >= amounts.length;
}
const signsAlone = ({ columns, by }: CsvOptions) =>
  columns.amount !== undefined && columns.marker === undefined && by !== "words";
// These descriptions can be on either side of a card payment. Ask without
// treating them as evidence that the money definitely came into this account.
const mayPayCard = (cell: string) =>
  readsAsPaid(cell) ||
  (cell.length <= 128 &&
    /\b(?:payments?\s+(?:by|via|from)|(?:american\s+express|amex|mastercard|visa)\s+(?:card\s+)?payments?)\b/iu.test(
      cell,
    ));
/** What the signs of a file mean, as far as its own texts and an earlier file say. */
function minusOf(paid: boolean, earlier: readonly Earlier[]): Signs["minus"] {
  const spent = earlier.some(({ options, rows }) => {
    const amount = columnAt(rows[0] as string[], options.columns.amount ?? -1);
    return (
      signsAlone(options) &&
      !options.flip &&
      rows.slice(1).some((row) => hasSigns([row[amount] as string]) && !row.some(mayPayCard))
    );
  });
  return spent ? "spent" : paid ? "paid" : undefined;
}

/**
 * What to say of the direction of the rows that a preview shows: `received` when many come in as
 * money received, as on a card that counts spending as positive, and `paid` when what counts as
 * money out reads like money that came in.
 */
export function directionHint(
  rows: readonly Pick<ImportedTransaction, "amount" | "description">[],
  { bySign = false, minus }: Signs,
  options: CsvOptions,
): "received" | "paid" | undefined {
  const out = rows.filter(({ amount }) => amount.startsWith("-"));
  if (bySign && !options.flip && out.length * 2 <= rows.length) {
    // A purchase and its refund are a common short statement, with the signs already explained.
    if (
      out.length * 2 === rows.length &&
      minus !== "paid" &&
      rows.every(({ amount, description }) => amount.startsWith("-") !== readsAsPaid(description))
    )
      return undefined;
    return "received";
  }
  if (minus === "spent" || !out.length || !(bySign || (options.flip && signsAlone(options))))
    return undefined;
  // On a reversed mixed statement the original minuses are already money in.
  const paid =
    (minus === "paid" && (!options.flip || out.length === rows.length)) ||
    out.every(({ description }) => mayPayCard(description));
  return paid ? "paid" : undefined;
}

/**
 * What can say which way money went: the words beside the amounts, their signs, the signs the
 * other way round, or, when a person said so, the words the other way round.
 */
type Reading = "words" | "signs" | "turned" | "against";
const wordIn = (pair: PlainCsvPair) => pair.slice(1);
/** Whether money went out for a pair of a sign and a word; undefined when nothing says. */
function goesOut(reading: Reading, pair: PlainCsvPair): boolean | undefined {
  if (reading === "signs" || reading === "turned")
    return pair.startsWith("-") === (reading === "signs");
  return wordIn(pair) ? (wordIn(pair) === "out") === (reading === "words") : undefined;
}
const pairsOf = ({ options, rows }: Earlier): readonly PlainCsvPair[] =>
  options.pairs ??
  // Before they were kept, only the signs of the amounts are known.
  cellsOf(rows, PART_OPTIONS.columns.amount).map((amount) => (hasSigns([amount]) ? "-" : "+"));

/** What a file of a bank's own is read by, and what a person has to look at. */
function settle(statement: Statement, pairs: readonly PlainCsvPair[], files: readonly Earlier[]) {
  const usual: Reading = statement.bySign ? "signs" : "words";
  // Each earlier file rules out the readings under which it would have come in another way.
  let open: readonly Reading[] = ["words", "signs", "turned", "against"];
  const seen = new Set(pairs);
  let turned = false;
  let reversedWords = false;
  const words = (all: Iterable<PlainCsvPair>) => new Set([...all].map(wordIn).filter(Boolean)).size;
  const signedIn = (all: Iterable<PlainCsvPair>) => [...all].some((pair) => pair.startsWith("-"));
  for (const file of files) {
    const { by = "signs", flip = false } = file.options;
    const read = pairsOf(file);
    // Amounts without a sign, and words that not every row had: no reading was right for that one,
    // so that it was imported says nothing.
    if (!signedIn(read) && words(read) > 1 && !read.every(wordIn)) continue;
    const left = open.filter(
      (reading) =>
        // Nobody was told that the signs of a file with mostly minuses can be the other way round.
        (reading === "turned" && by === "signs" && !plusSettled(file)) ||
        read.every((pair) => {
          const out = goesOut(reading, pair);
          return out === undefined || out === (goesOut(by, pair) !== flip);
        }),
    );
    // What was said of a later file goes before what was said of an earlier one.
    if (!left.length) break;
    open = left;
    turned ||= by === "signs" && flip;
    reversedWords ||= by === "words" && flip;
    for (const pair of read) seen.add(pair);
  }
  const can = (reading: Reading) => open.includes(reading);
  const same = (one: Reading, other: Reading) =>
    pairs.every((pair) => goesOut(one, pair) === goesOut(other, pair));
  // One word beside amounts of both signs is the kind of the card.
  const tells =
    pairs.every(wordIn) && (words(pairs) > 1 || new Set(pairs.map((pair) => pair[0])).size === 1);
  const both = words(seen) > 1;
  const signed = signedIn(seen);
  const name = statement.doubt ?? statement.words;
  // One sign cannot distinguish two directions, even if earlier files used signs.
  // Only an explicit reversal of the words can reverse this column.
  if (!signedIn(pairs) && words(pairs) > 1 && tells) {
    const reverse = reversedWords && can("against");
    const conflict = statement.bySign || (!reverse && !can("words"));
    return {
      reading: reverse ? ("against" as const) : ("words" as const),
      bySign: false,
      unclear: conflict ? name : can("signs") ? statement.doubt : undefined,
    };
  }
  // A month with only debits or only credits can still use the column seen in earlier files.
  const unsigned = both && !signed && usual === "words";
  if (tells && can("words") && (!can("signs") || same("words", "signs") || unsigned))
    return {
      reading: !both && same("words", "signs") ? ("signs" as const) : ("words" as const),
      bySign: !both && can("turned") && !same("words", "turned"),
    };
  if (can("signs"))
    return can("words")
      ? {
          reading: usual,
          unclear: statement.doubt,
          bySign: statement.bySign === true && can("turned"),
          open: true,
        }
      : { reading: "signs" as const, bySign: can("turned") };
  if (turned && can("turned")) {
    const odd = pairs.some((pair) => goesOut("words", pair) === !goesOut("turned", pair));
    return {
      reading: "turned" as const,
      unclear: can("words") && (odd || (!signed && pairs.some(wordIn))) ? name : undefined,
      bySign: false,
    };
  }
  if (tells && can("against")) return { reading: "against" as const, bySign: false };
  // The signs don't mean what they usually do, but how they are meant nobody has said yet.
  return { reading: usual, unclear: name, bySign: true, paid: true };
}

/** Says what a CSV is; rejects with a sentence a person can act on when it is no statement. */
export async function readBankFile(
  client: MoneyClient,
  file: ImportFile,
  text: string,
  account: string,
  transactions: readonly Transaction[],
  answers?: StatementAnswers,
): Promise<BankFile> {
  const once = readOnce(client);
  let mapping: Mapping | undefined;
  let named = false;
  try {
    mapping = suggestMapping(text);
    named = mapping.named;
  } catch {
    // Lines above the table, for instance. The bank readers look past them.
  }
  if (mapping) {
    const earlier = await matchedBefore(once, account, transactions, mapping.headers);
    const [before] = earlier;
    const matched = before && readable(text, before.options) === "yes" ? before : undefined;
    const { headers } = mapping;
    const at = (column: Column) => columnAt(headers, column);
    if (before && before.options.columns.amount !== undefined) {
      const { marker, ...saved } = before.options.columns;
      const guess = mapping.options.columns;
      // A marker that no longer fits doesn't invalidate the person's other columns.
      if (
        (saved.amount !== guess.amount || saved.description !== guess.description) &&
        (matched ||
          (marker !== undefined && readable(text, { ...before.options, columns: saved }) === "yes"))
      ) {
        mapping = { ...mapping, ...directionMapping(mapping.rows, before.options) };
        // The column that told the direction now has words nobody has explained.
        if (!matched && marker !== undefined && !mapping.unclear)
          return {
            kind: "columns",
            mapping: { ...mapping, unclear: headers[at(marker)] },
            sure: false,
          };
        named = true;
      }
    }
    // A mixed card statement may have more payments than purchases. Check the labels
    // beside the minus signs, even when the payee column just names the other bank.
    const { columns: found }: CsvOptions = mapping.options;
    const amountColumn = at(found.amount ?? -1);
    const negatives = mapping.rows
      .slice(mapping.options.hasHeader === false ? 0 : 1)
      .filter((row) => amountColumn >= 0 && hasSigns([row[amountColumn] as string]));
    const paid = negatives.length > 0 && negatives.every((row) => row.some(mayPayCard));
    const minus = minusOf(paid, earlier);
    // The same names can come with dates written another way, as from another bank.
    // Nor is their use settled if a column of debits and credits, or its place beside the signs of
    // the amounts, isn't as it was.
    const { unclear, tells, twoWay } = mapping;
    if (matched) {
      const { options, rows } = matched;
      const amount = at(options.columns.amount ?? -1);
      const saved = options.columns.marker;
      const mixedMarker = tells ? found.marker : undefined;
      const beside = saved ?? mixedMarker;
      // What was said of a file with one word doesn't hold for one that has the other as well.
      const newWord =
        unclear !== undefined && twoWay && !hasBothWords(cellsOf(rows, headers.indexOf(unclear)));
      // Without signs, amounts that some words say went the other way can't all be right.
      const lost = twoWay && options.unmarked === true && !hasSigns(cellsOf(mapping.rows, amount));
      // The column could not be read on every row then, and now it can.
      const readNow =
        unclear !== undefined &&
        found.marker !== undefined &&
        cellsOf(rows, headers.indexOf(unclear)).some((says) => saysOut(says) === undefined);
      let settled: boolean;
      if (beside !== undefined && amount >= 0) {
        const signs = (all: readonly string[][]) =>
          signsBeside(cellsOf(all, at(beside)), cellsOf(all, amount));
        const now = signs(mapping.rows);
        const then = signs(rows);
        // Preserve the person's date and amount mapping, but never apply a sign choice
        // or a different, repeated label to an unsigned file with both directions.
        if (now === "none" && mixedMarker !== undefined && at(saved ?? -1) !== at(mixedMarker)) {
          const { flip, unmarked, ...rest } = options;
          return {
            kind: "columns",
            mapping: {
              ...mapping,
              unclear: headers[at(mixedMarker)],
              options: { ...rest, columns: { ...rest.columns, marker: mixedMarker } },
            },
            sure: true,
          };
        }
        // A single label in both months has never distinguished money in from money out.
        // If there are now amounts of both signs, a flip of that label cannot fix the preview.
        const bothBefore = hasBothWords(cellsOf(rows, at(beside)));
        if (now === "mixed" && !bothBefore && !hasBothWords(cellsOf(mapping.rows, at(beside)))) {
          const { marker, ...columns } = options.columns;
          const { flip, ...rest } = options;
          return {
            kind: "columns",
            mapping: { ...mapping, unclear: headers[at(beside)], options: { ...rest, columns } },
            sure: false,
          };
        }
        const same =
          now === then && now !== "mixed" && (now !== "against" || options.flip === true);
        // One word on every row can be the card's kind, which signs settled before and don't now.
        const known = tells || then === "none" || bothBefore;
        // One repeating label on unsigned amounts didn't settle the first minus.
        // On a card it might be a payment, even when it also says Debit.
        settled =
          saved === undefined
            ? same && now !== "none"
            : now === "none"
              ? known
              : now === "against"
                ? then === "against"
                : now === "with" && (same || (!options.flip && (bothBefore || tells)));
      } else
        settled =
          unclear === undefined ||
          (options.unmarked === true && !newWord && !readNow) ||
          (!twoWay && amount >= 0 && hasSigns(cellsOf(rows, amount)));
      if (settled)
        return {
          kind: "columns",
          mapping: { ...mapping, unclear: lost ? unclear : undefined, options },
          sure: true,
          bySign: signsAlone(options) && !plusSettled(matched),
          minus,
        };
      if (saved !== undefined)
        return {
          kind: "columns",
          mapping: { ...mapping, unclear: headers[at(saved)], options },
          sure: false,
        };
    }
    // Nothing in the file says for sure which way its money went, so somebody has to look.
    if (unclear !== undefined && !isKnownBankCsv(text) && readable(text, mapping.options) !== "no")
      return { kind: "columns", mapping, sure: (await importStatus(once, text)) !== "new" };
    // A bank's own file can have these names too, with pending payments and lines without a payee.
    if (named && !isKnownBankCsv(text) && readable(text, mapping.options) !== "no")
      return {
        kind: "columns",
        mapping,
        sure: true,
        bySign: !(before && plusSettled(before)) && signsAlone(mapping.options),
        minus,
      };
    // One that was started as it is, is also finished, or known as imported, as it is.
    if ((await importStatus(once, text)) !== "new") return { kind: "columns", mapping, sure: true };
  }
  try {
    const statement = await readStatement(file, undefined, answers);
    const [lines = ""] = statement.parts.map((part) => part.text.split("\n", 1)[0]);
    const earlier = await matchedBefore(once, account, transactions, lines.split(","));
    const { pairs } = statement;
    if (!pairs) {
      // Money in and out turned round for this account once are turned round again.
      const last = earlier.find(({ options }) => options.by !== "signs" && !options.pairs);
      return {
        kind: "bank",
        statement,
        options: { ...PART_OPTIONS, by: "words", ...(last?.options.flip && { flip: true }) },
        ...(!isKnownBankCsv(text) && { unclear: statement.doubt ?? mapping?.doubted }),
      };
    }
    const known = earlier.filter(({ options }) => options.by !== "words" || options.pairs);
    const found = settle(statement, pairs, known);
    const by = found.reading === "signs" || found.reading === "turned" ? "signs" : "words";
    const flip = found.reading === "turned" || found.reading === "against";
    return {
      kind: "bank",
      statement:
        (by === "signs") === (statement.bySign === true)
          ? statement
          : await readStatement(file, undefined, { ...answers, by }),
      options: { ...PART_OPTIONS, by, pairs, ...(flip && { flip }) },
      unclear: found.unclear ?? (found.open ? mapping?.doubted : undefined),
      bySign: found.bySign,
      minus: found.paid ? "paid" : minusOf(statement.paid === true, known),
    };
  } catch (cause) {
    // Matching columns can't help a file that has nothing in them.
    if (!mapping || mapping.rows.length < 2) throw cause;
    return { kind: "columns", mapping, sure: false };
  }
}

/**
 * The preview of one account's part of a bank's file. The bank's own ids settle what is there,
 * and what payments look like settles the rest.
 */
export async function previewPart(
  client: MoneyClient,
  account: string,
  currency: string,
  part: StatementPart,
  options: CsvOptions,
  rules: Parameters<typeof previewImport>[6],
): Promise<PreviewRow[]> {
  const rows = await previewImport(client, account, currency, part.text, "csv", options, rules);
  if (!part.references) return rows;
  const stored = await alreadyStored(
    client,
    account,
    currency,
    "csv",
    rows.map(({ row, index }) => ({
      row,
      reference: part.references?.[index],
      earlierDay: part.earlierDays?.[index],
    })),
    await otherNames(client, account),
  );
  return rows.map((row, index) => ({
    ...row,
    duplicate: Boolean(stored[index]),
    include: !stored[index],
  }));
}

/**
 * The part to start with: the one that is called as the account is, or the only one in its
 * currency. Undefined when only the person can tell, or one account's payments could go into
 * another.
 */
export function usualPart(
  parts: readonly StatementPart[],
  account: { readonly label: string; readonly currency: string },
): StatementPart | undefined {
  if (parts.length === 1) return parts[0];
  const label = account.label.trim().toLowerCase();
  const named = parts.filter((part) =>
    [part.account, part.suggestedName].some((name) => name?.trim().toLowerCase() === label),
  );
  // One that the file gives another name is another account, even if it is the only one left.
  const own = (named.length ? named : parts.filter((part) => !part.account)).filter(
    ({ currency }) => !currency || currency === account.currency,
  );
  return own.length === 1 ? own[0] : undefined;
}
