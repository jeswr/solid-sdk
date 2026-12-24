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
  type CsvOptions,
  DateFormatError,
  importCsv,
  parseCsv,
} from "../import";
import type { MoneyClient } from "./container";
import {
  importStatus,
  type PreviewRow,
  previewImport,
  readImportPlan,
  suggestMapping,
} from "./import";

export type { StatementAnswers, StatementPart };

type Suggested = ReturnType<typeof suggestMapping>;
export type Mapping = Omit<Suggested, "options"> & { readonly options: CsvOptions };
export type BankFile =
  /** `sure` when nothing about the columns has to be asked. */
  | { readonly kind: "columns"; readonly mapping: Mapping; readonly sure: boolean }
  | { readonly kind: "bank"; readonly statement: Statement; readonly options: CsvOptions };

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
): Promise<CsvOptions | undefined> {
  const latest = new Map<string, string>();
  for (const { account: own, derivedFrom, postingTime } of transactions)
    if (
      own === account &&
      derivedFrom?.endsWith(".csv") &&
      postingTime > (latest.get(derivedFrom) ?? "")
    )
      latest.set(derivedFrom, postingTime);
  const sources = [...latest].sort(([, a], [, b]) => b.localeCompare(a)).slice(0, RECENT);
  for (const [source] of sources) {
    try {
      const key = source.slice(source.lastIndexOf("/") + 1, -".csv".length);
      const { previous } = await readImportPlan(client, key);
      const response = await client.fetch(source, { redirect: "error" });
      if (!response.ok || previous?.format !== "csv" || previous.options.hasHeader === false)
        continue;
      const { only: _only, currency: _currency, ...options } = previous.options;
      const [names = []] = parseCsv(await response.text(), options.delimiter);
      if (names.length === headers.length && names.every((name, at) => name === headers[at]))
        return options;
    } catch {
      // What an earlier file says only saves a step.
    }
  }
  return undefined;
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
  let mapping: Suggested | undefined;
  let named = false;
  try {
    mapping = suggestMapping(text);
    named = mapping.named;
  } catch {
    // Lines above the table, for instance. The bank readers look past them.
  }
  if (mapping) {
    const before = await matchedBefore(client, account, transactions, mapping.headers);
    // The same names can come with dates written another way, as from another bank.
    if (before && readable(text, before) === "yes")
      return { kind: "columns", mapping: { ...mapping, options: before }, sure: true };
    // A bank's own file can have these names too, with pending payments and lines without a payee.
    if (named && !isKnownBankCsv(text) && readable(text, mapping.options) !== "no")
      return { kind: "columns", mapping, sure: true };
    // One that was started as it is, is also finished, or known as imported, as it is.
    if ((await importStatus(client, text)) !== "new")
      return { kind: "columns", mapping, sure: true };
  }
  try {
    const statement = await readStatement(file, undefined, answers);
    const [lines = ""] = statement.parts.map((part) => part.text.split("\n", 1)[0]);
    // Money in and out turned round for this account once are turned round again.
    const before = await matchedBefore(client, account, transactions, lines.split(","));
    return {
      kind: "bank",
      statement,
      options: { ...PART_OPTIONS, ...(before?.flip && { flip: true }) },
    };
  } catch (cause) {
    if (!mapping) throw cause;
    return { kind: "columns", mapping, sure: false };
  }
}

/** The preview of one account's part of a bank's file. The bank's own ids settle what is there. */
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
  );
  return rows.map((row, index) => ({
    ...row,
    duplicate: Boolean(stored[index]),
    include: !stored[index],
  }));
}

/** The part to start with: the one that is called as the account is, or in its currency. */
export const usualPart = (
  parts: readonly StatementPart[],
  account: { readonly label: string; readonly currency: string },
) =>
  parts.find(({ suggestedName }) => suggestedName.toLowerCase() === account.label.toLowerCase()) ??
  parts.find(({ currency }) => currency === account.currency) ??
  parts[0];
