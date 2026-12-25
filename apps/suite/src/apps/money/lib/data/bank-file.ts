// AUTHORED-BY Claude Opus 5.6
/**
 * What a chosen CSV is, so that a person is asked only what the file leaves open. A file whose
 * columns are plainly named is read as it is. Any other goes through the readers that Home's
 * Connect uses, which know the big banks' layouts, lines above the table and other languages.
 * Matching the columns by hand is what is left when neither can read it.
 */
import type { ImportFile } from "@jeswr/pod-connectors";
import { isKnownBankCsv } from "@jeswr/pod-connectors/bank-statements/csv";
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
  DateFormatError,
  importCsv,
  parseCsv,
} from "../import";
import { type MoneyClient, readOnce } from "./container";
import {
  cellsOf,
  hasSigns,
  importStatus,
  otherNames,
  type PreviewRow,
  previewImport,
  readImportPlan,
  signsAgree,
  suggestMapping,
} from "./import";

export type { StatementAnswers, StatementPart };

type Suggested = ReturnType<typeof suggestMapping>;
export type Mapping = Omit<Suggested, "options"> & { readonly options: CsvOptions };
export type BankFile =
  /** `sure` when nothing about the columns has to be asked. */
  | { readonly kind: "columns"; readonly mapping: Mapping; readonly sure: boolean }
  | {
      readonly kind: "bank";
      readonly statement: Statement;
      readonly options: CsvOptions;
      /** A column that may say which way money went, which the bank's reader can't settle. */
      readonly unclear?: string | undefined;
    };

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
/**
 * The columns a person matched for this account's last statements, when this file has the same
 * ones, so they are matched once and not every month. A statement's record already keeps them.
 */
async function matchedBefore(
  client: MoneyClient,
  account: string,
  transactions: readonly Transaction[],
  headers: readonly string[],
): Promise<{ readonly options: CsvOptions; readonly signed: boolean } | undefined> {
  const latest = new Map<string, string>();
  for (const { account: own, derivedFrom, postingTime } of transactions)
    if (
      own === account &&
      derivedFrom?.endsWith(".csv") &&
      postingTime > (latest.get(derivedFrom) ?? "")
    )
      latest.set(derivedFrom, postingTime);
  const sources = [...latest].sort(([, a], [, b]) => b.localeCompare(a)).slice(0, RECENT);
  const read = async ([source]: readonly [string, string]) => {
    try {
      const key = source.slice(source.lastIndexOf("/") + 1, -".csv".length);
      const { previous } = await readImportPlan(client, key);
      const response = await client.fetch(source, { redirect: "error" });
      if (!response.ok || previous?.format !== "csv" || previous.options.hasHeader === false)
        return undefined;
      const { only: _only, currency: _currency, ...options } = previous.options;
      const [names = [], ...rows] = parseCsv(await response.text(), options.delimiter);
      const same =
        names.length === headers.length && names.every((name, at) => name === headers[at]);
      const { amount } = options.columns;
      const at = typeof amount === "string" ? names.indexOf(amount) : amount;
      const signed = at !== undefined && hasSigns(rows.map((row) => row[at] as string));
      return same ? { options, signed } : undefined;
    } catch {
      // What an earlier file says only saves a step.
      return undefined;
    }
  };
  return (await Promise.all(sources.map(read))).find((found) => found);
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
  let mapping: Suggested | undefined;
  let named = false;
  try {
    mapping = suggestMapping(text);
    named = mapping.named;
  } catch {
    // Lines above the table, for instance. The bank readers look past them.
  }
  if (mapping) {
    const before = await matchedBefore(once, account, transactions, mapping.headers);
    // The same names can come with dates written another way, as from another bank.
    // Nor can columns that leave out debits and credits, unless a person said so or the amounts had
    // signs of their own, nor ones whose debits and credits go against the signs of this file.
    const { unclear, ...rest } = mapping;
    const usable = before && readable(text, before.options) === "yes";
    const saved = usable ? before.options.columns.marker : undefined;
    const again = usable && { ...rest, options: before.options };
    if (again && saved !== undefined) {
      const at = (column: Column) =>
        cellsOf(mapping.rows, typeof column === "string" ? rest.headers.indexOf(column) : column);
      const agrees = signsAgree(at(saved), at(before.options.columns.amount as Column));
      const column = typeof saved === "string" ? saved : (rest.headers[saved] as string);
      return agrees
        ? { kind: "columns", mapping: again, sure: true }
        : { kind: "columns", mapping: { ...again, unclear: column }, sure: false };
    }
    if (
      again &&
      !mapping.tells &&
      (before.signed || before.options.unmarked || unclear === undefined)
    )
      return { kind: "columns", mapping: again, sure: true };
    // Nothing in the file says for sure which way its money went, so somebody has to look.
    if (unclear !== undefined && !isKnownBankCsv(text) && readable(text, mapping.options) !== "no")
      return { kind: "columns", mapping, sure: (await importStatus(once, text)) !== "new" };
    // A bank's own file can have these names too, with pending payments and lines without a payee.
    if (named && !isKnownBankCsv(text) && readable(text, mapping.options) !== "no")
      return { kind: "columns", mapping, sure: true };
    // One that was started as it is, is also finished, or known as imported, as it is.
    if ((await importStatus(once, text)) !== "new") return { kind: "columns", mapping, sure: true };
  }
  try {
    const statement = await readStatement(file, undefined, answers);
    const [lines = ""] = statement.parts.map((part) => part.text.split("\n", 1)[0]);
    // Money in and out turned round for this account once are turned round again.
    const before = await matchedBefore(once, account, transactions, lines.split(","));
    return {
      kind: "bank",
      statement,
      options: { ...PART_OPTIONS, ...(before?.options.flip && { flip: true }) },
      ...(!isKnownBankCsv(text) && { unclear: mapping?.doubted }),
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
