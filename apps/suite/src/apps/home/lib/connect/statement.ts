// AUTHORED-BY Claude Opus 5.6
/**
 * Bank statements go into Money itself: the same account, transaction and statement files that
 * Money's own importer writes, through that importer. This module only turns a bank's file into
 * the plain statement Money reads, and splits a file that covers several accounts.
 */
import { IntegrationSyncError } from "@jeswr/pod-connectors";
import { type BankCsvFormat, parseBankCsv } from "@jeswr/pod-connectors/adapters/bank-statements";
import { minorUnits, parseMoney } from "@/apps/money/lib/budget/money";
import { type AccountSummary, createAccount, listAccounts } from "@/apps/money/lib/data/accounts";
import { loadCategories } from "@/apps/money/lib/data/categories";
import { type MoneyClient, storeOf } from "@/apps/money/lib/data/container";
import {
  commitImport,
  importStatus,
  previewImport,
  recoveryPreview,
} from "@/apps/money/lib/data/import";
import { importRules, loadRules } from "@/apps/money/lib/data/rules";
import { importOfx } from "@/apps/money/lib/import";
import { ReportsError } from "@/apps/money/lib/reports";

const ID = "bank-statements";
/** Money's own limit for a statement. */
export const MAX_STATEMENT_BYTES = 10 * 1024 * 1024;
const MAX_ROWS = 100_000;
export const STATEMENT_CURRENCIES = ["GBP", "EUR", "USD", "CHF", "CAD", "AUD", "JPY"] as const;

const refuse = (message: string, cause?: unknown) =>
  new IntegrationSyncError(ID, message, { cause });

/** One account's transactions in a chosen file. */
export interface StatementPart {
  readonly key: string;
  readonly suggestedName: string;
  /** Absent when the file does not say; the person has to. */
  readonly currency?: string;
  readonly rows: number;
  /** First and last day, as YYYY-MM-DD. */
  readonly from: string;
  readonly to: string;
  readonly format: "csv" | "ofx";
  readonly text: string;
}
export interface Statement {
  readonly parts: readonly StatementPart[];
  /** Rows left out: pending ones, and ones without a date or an amount. */
  readonly skipped: number;
}

const field = (value: string) => `"${value.replace(/\s+/g, " ").trim().replaceAll('"', '""')}"`;
/** Banks pad pence ("3.2000"); Money refuses more places than the currency has. */
const plainAmount = (value: string) => value.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");

function part(
  rows: readonly { date: string; line?: string }[],
  rest: Pick<StatementPart, "key" | "suggestedName" | "format" | "text"> & {
    currency?: string | undefined;
  },
): StatementPart {
  const { currency, ...fields } = rest;
  const days = rows.map((row) => row.date).sort();
  return {
    ...fields,
    ...(currency && { currency }),
    rows: rows.length,
    from: days[0] as string,
    to: days.at(-1) as string,
  };
}

/** Read a chosen file; rejects with a sentence a person can act on. */
export async function readStatement(
  file: { readonly size: number; text(): Promise<string> },
  csvFormat?: BankCsvFormat,
): Promise<Statement> {
  if (file.size > MAX_STATEMENT_BYTES)
    throw refuse("This statement is larger than 10 MB. Download a shorter date range.");
  const text = await file.text();
  const result = /<OFX[>\s]/i.test(text) ? readOfx(text) : readCsv(text, csvFormat);
  if (!result.parts.length) throw refuse("There are no transactions in this file.");
  return result;
}

function readOfx(text: string): Statement {
  let rows: ReturnType<typeof importOfx>;
  try {
    rows = importOfx(text);
  } catch (cause) {
    throw refuse(
      "This statement is damaged or incomplete. Download it from your bank again.",
      cause,
    );
  }
  if (!rows.length) return { parts: [], skipped: 0 };
  // Money files a statement in one account; two banks' rows in one would be wrong for both.
  if (
    new Set(rows.map(({ accountId, currency }) => JSON.stringify([accountId, currency]))).size > 1
  )
    throw refuse(
      "This statement covers more than one account. Download one account at a time from your bank.",
    );
  return {
    parts: [
      part(rows, {
        key: "ofx",
        suggestedName: "Current account",
        currency: rows[0]?.currency,
        format: "ofx",
        text,
      }),
    ],
    skipped: 0,
  };
}

function readCsv(text: string, csvFormat: BankCsvFormat | undefined): Statement {
  let transactions: ReturnType<typeof parseBankCsv>;
  let skipped = 0;
  try {
    transactions = parseBankCsv(
      text,
      MAX_ROWS,
      {
        ...(csvFormat && { csvFormat }),
        // HSBC UK files name no account. Money's account says which one it is instead.
        ...(csvFormat === "hsbc-uk" && { accountLabel: "HSBC UK" }),
      },
      () => skipped++,
    );
  } catch (cause) {
    throw refuse(
      "This statement couldn't be read. Choose your bank and try again, or download it again as CSV.",
      cause,
    );
  }
  if (transactions.length + skipped >= MAX_ROWS)
    throw refuse("This statement has too many transactions. Download a shorter date range.");
  const groups = new Map<
    string,
    { name: string; currency: string | undefined; rows: { date: string; line: string }[] }
  >();
  for (const row of transactions) {
    const date = row.postingTime?.slice(0, 10) ?? row.date?.toISOString().slice(0, 10);
    if (!date) {
      skipped++;
      continue;
    }
    const name = row.accountLabel ?? "Current account";
    const key = JSON.stringify([name, row.currency]);
    const group = groups.get(key) ?? { name, currency: row.currency, rows: [] };
    group.rows.push({
      date,
      line: [date, field(row.description), plainAmount(row.amount)].join(","),
    });
    groups.set(key, group);
  }
  return {
    skipped,
    parts: [...groups].map(([key, { name, currency, rows }]) =>
      part(rows, {
        key,
        suggestedName:
          groups.size === 1 && currency && name.endsWith(` ${currency}`)
            ? name.slice(0, -currency.length - 1)
            : name,
        currency,
        format: "csv",
        text: `Date,Description,Amount\n${rows.map(({ line }) => line).join("\n")}\n`,
      }),
    ),
  };
}

export type StatementAccount = Pick<AccountSummary, "id" | "label" | "currency">;
/** Money's accounts, to choose where a statement goes. */
export async function statementAccounts(
  client: MoneyClient,
  today: string,
): Promise<StatementAccount[]> {
  return (await listAccounts(client, today)).map(({ id, label, currency }) => ({
    id,
    label,
    currency,
  }));
}

export interface StatementTarget {
  readonly part: StatementPart;
  readonly currency: string;
  readonly account:
    | { readonly kind: "existing"; readonly id: string }
    /** `key` names the new account's file, so trying again finds it instead of making another. */
    | {
        readonly kind: "new";
        readonly key: string;
        readonly name: string;
        readonly openingBalance: string;
      };
}

/** Why a new account cannot be made yet, or undefined when it can. */
export function newAccountProblem(name: string, balance: string, currency: string) {
  if (!name.trim()) return "Give the account a name.";
  if (!currency) return "Choose a currency.";
  try {
    parseMoney(currency, balance.trim() || "0");
    return undefined;
  } catch {
    return minorUnits(currency)
      ? "Enter the starting balance as a number, such as 120.50."
      : "Enter the starting balance as a whole number.";
  }
}

const CSV_OPTIONS = {
  columns: { date: 0, description: 1, amount: 2 },
  delimiter: ",",
  dateFormat: "YYYY-MM-DD",
  decimalSeparator: ".",
  hasHeader: true,
} as const;

export interface StatementResult {
  readonly added: number;
  /** Transactions Money already had. */
  readonly already: number;
}

/** Add every part to its account. Money skips transactions and statements it already has. */
export async function importStatementParts(
  client: MoneyClient,
  targets: readonly StatementTarget[],
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void,
): Promise<StatementResult> {
  const rules = await filingRules(client);
  let added = 0;
  let already = 0;
  for (const [index, { part, currency, account }] of targets.entries()) {
    signal.throwIfAborted();
    onProgress(index, targets.length);
    const status = await importStatus(client, part.text);
    if (status === "completed") {
      already += part.rows;
      continue;
    }
    const { text, format } = part;
    const preview = (id: string) =>
      previewImport(client, id, currency, text, format, CSV_OPTIONS, rules).catch((cause) => {
        if (!(cause instanceof ReportsError)) throw cause;
        throw refuse("Some amounts in this statement don't match the chosen currency.", cause);
      });
    const id =
      account.kind === "existing"
        ? account.id
        : `${storeOf(client).resolve(`accounts/${account.key}.ttl`)}#account`;
    const resuming = status === "pending";
    // Read and check everything first, so a refusal never leaves an empty account behind.
    let rows = await preview(id);
    if (resuming)
      rows =
        (await recoveryPreview(client, id, currency, text, format).catch((cause) => {
          throw refuse(
            "This statement was started in another account and not finished. Choose that account to finish it.",
            cause,
          );
        })) ?? rows;
    signal.throwIfAborted();
    if (account.kind === "new")
      await createAccount(client, account.key, {
        name: account.name,
        type: "current",
        currency,
        openingBalance: account.openingBalance.trim() || "0",
        date: part.from,
      });
    signal.throwIfAborted();
    const { count } = await commitImport(
      client,
      id,
      currency,
      text,
      format,
      CSV_OPTIONS,
      rows,
      () => {},
      resuming,
    );
    added += count;
    already += rows.filter((row) => row.duplicate).length;
  }
  return { added, already };
}

/** The person's own filing rules; without them the transactions simply arrive unfiled. */
async function filingRules(client: MoneyClient) {
  try {
    const [{ rules }, { categories }] = await Promise.all([
      loadRules(client),
      loadCategories(client),
    ]);
    return importRules(rules, categories);
  } catch {
    return [];
  }
}
