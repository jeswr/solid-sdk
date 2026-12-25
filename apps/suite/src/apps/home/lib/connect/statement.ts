// AUTHORED-BY Claude Opus 5.6
/**
 * Bank statements go into Money itself: the same account, transaction and statement files that
 * Money's own importer writes, through that importer. This module only turns a bank's file into
 * the plain statement Money reads, and splits a file that covers several accounts.
 */
import { type ImportFile, IntegrationSyncError } from "@jeswr/pod-connectors";
import type { BankCsvFormat } from "@jeswr/pod-connectors/adapters/bank-statements";
import { isKnownBankCsv, parseBankCsv } from "@jeswr/pod-connectors/bank-statements/csv";
import {
  type PlainCsvAnswers,
  PlainCsvError,
  type PlainCsvPair,
  type PlainCsvProblem,
  type PlainCsvQuestions,
  readPlainCsv,
} from "@jeswr/pod-connectors/bank-statements/plain-csv";
import { minorUnits, parseMoney } from "@/apps/money/lib/budget/money";
import {
  type AccountSummary,
  createAccount,
  isOpen,
  listAccounts,
  nameOf,
  unfinishedImportAccounts,
} from "@/apps/money/lib/data/accounts";
import { loadCategories } from "@/apps/money/lib/data/categories";
import { type MoneyClient, readOnce, storeOf } from "@/apps/money/lib/data/container";
import {
  commitImport,
  importStatus,
  otherNames,
  previewImport,
  recoveryPreview,
  statementId,
} from "@/apps/money/lib/data/import";
import { importRules, loadRules } from "@/apps/money/lib/data/rules";
import {
  type FinishedImport,
  type UndoneImport,
  undoImport,
} from "@/apps/money/lib/data/undo-import";
import {
  type CategoryRule,
  categoriseTransactions,
  importCsv,
  importOfx,
} from "@/apps/money/lib/import";
import { MAX_STATEMENT_BYTES, readStatementText } from "@/apps/money/lib/import/statement-text";
import { ReportsError } from "@/apps/money/lib/reports";
import { alreadyStored } from "./statement-matching";

const ID = "bank-statements";

/** Money's own limit for a statement. */
export { MAX_STATEMENT_BYTES };

const MAX_ROWS = 100_000;
export const STATEMENT_CURRENCIES = ["GBP", "EUR", "USD", "CHF", "CAD", "AUD", "JPY"] as const;

const refuse = (message: string, cause?: unknown) =>
  new IntegrationSyncError(ID, message, { cause });

/** Rows shown before anything is saved. */
const SAMPLE_ROWS = 5;
export interface StatementRow {
  readonly date: string;
  readonly description: string;
  /** Signed: money out is negative. */
  readonly amount: string;
}

/** One account's transactions in a chosen file. */
export interface StatementPart {
  readonly key: string;
  readonly suggestedName: string;
  /** What the file calls the account, in one that covers several. */
  readonly account?: string;
  /** Absent when the file does not say; the person has to. */
  readonly currency?: string;
  readonly rows: number;
  /** First and last day, as YYYY-MM-DD. */
  readonly from: string;
  readonly to: string;
  readonly format: "csv" | "ofx";
  readonly text: string;
  readonly sample: readonly StatementRow[];
  /** By row: the bank's own id. */
  readonly references?: readonly (string | undefined)[];
  /** By row: the day an earlier version of Connect saved, where it was another one. */
  readonly earlierDays?: readonly (string | undefined)[];
}
export type StatementAnswers = PlainCsvAnswers;
export interface Statement {
  readonly parts: readonly StatementPart[];
  /** Rows left out: pending ones, and ones without a date or an amount. */
  readonly skipped: number;
  /** Set for a bank whose layout is not known: what the file leaves open, for the person to say. */
  readonly questions?: PlainCsvQuestions;
  /** A question has no answer yet, so there are no parts. */
  readonly unanswered?: boolean;
  /** A column that may say which way money went, for the person to look at. */
  readonly doubt?: string;
  /** Only signs say which way money went. */
  readonly bySign?: boolean;
  /** The signs in the file with the words beside them, and the name of the column of the words. */
  readonly pairs?: readonly PlainCsvPair[];
  readonly words?: string;
  /** Every row reads like a payment to the account. */
  readonly paid?: boolean;
}

const field = (value: string) => `"${value.replace(/\s+/g, " ").trim().replaceAll('"', '""')}"`;
/** Banks pad pence ("3.2000"); Money refuses more places than the currency has. */
const plainAmount = (value: string) => value.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");

interface Row extends StatementRow {
  readonly reference?: string | undefined;
  readonly earlierDay?: string | undefined;
}
function part(
  rows: readonly Row[],
  rest: Pick<StatementPart, "key" | "suggestedName" | "format" | "text"> & {
    currency?: string | undefined;
    account?: string;
  },
): StatementPart {
  const { currency, account, ...fields } = rest;
  const days = rows.map((row) => row.date).sort();
  return {
    ...fields,
    ...(currency && { currency }),
    ...(account && { account }),
    rows: rows.length,
    from: days[0] as string,
    to: days.at(-1) as string,
    sample: rows
      .slice(0, SAMPLE_ROWS)
      .map(({ date, description, amount }) => ({ date, description, amount })),
    ...(rows.some(({ reference }) => reference) && {
      references: rows.map(({ reference }) => reference),
    }),
    ...(rows.some(({ earlierDay }) => earlierDay) && {
      earlierDays: rows.map(({ earlierDay }) => earlierDay),
    }),
  };
}

/** Read a chosen file; rejects with a sentence a person can act on. */
export async function readStatement(
  file: ImportFile,
  csvFormat?: BankCsvFormat,
  answers?: StatementAnswers,
): Promise<Statement> {
  if (file.size > MAX_STATEMENT_BYTES)
    throw refuse("This statement is larger than 10 MB. Download a shorter date range.");
  const text = await readStatementText(file);
  const result = /<OFX[>\s]/i.test(text) ? readOfx(text) : readCsv(text, csvFormat, answers);
  if (!result.parts.length && !result.unanswered)
    throw refuse(
      result.skipped
        ? "None of the transactions in this file could be read. Choose your bank and try again, or download it again as CSV."
        : "There are no transactions in this file.",
    );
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
      part(
        rows.map(({ date, description, amount, externalId }) => ({
          date,
          description,
          amount,
          reference: externalId,
        })),
        {
          key: "ofx",
          suggestedName: "Current account",
          currency: rows[0]?.currency,
          format: "ofx",
          text,
        },
      ),
    ],
    skipped: 0,
  };
}

interface Group {
  readonly name: string;
  readonly account: string;
  readonly currency: string | undefined;
  readonly rows: Row[];
}
function readCsv(
  text: string,
  csvFormat: BankCsvFormat | undefined,
  answers: StatementAnswers | undefined,
): Statement {
  const groups = new Map<string, Group>();
  const add = (name: string, account: string, currency: string | undefined, row: Row) => {
    const key = JSON.stringify([name, account, currency]);
    const group = groups.get(key) ?? { name, account, currency, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  };
  const known = csvFormat !== undefined || isKnownBankCsv(text);
  const read = known ? readKnown(text, csvFormat, add) : readOther(text, answers, add);
  const count = [...groups.values()].reduce((sum, { rows }) => sum + rows.length, 0);
  if (count + read.skipped >= MAX_ROWS)
    throw refuse("This statement has too many transactions. Download a shorter date range.");
  return {
    ...read,
    parts: [...groups].map(([key, { name, account, currency, rows }]) =>
      part(rows, {
        key,
        account,
        suggestedName: accountName(name, currency, groups.size),
        currency,
        format: "csv",
        text: statementText(rows),
      }),
    ),
  };
}
type AddRow = (name: string, account: string, currency: string | undefined, row: Row) => void;

/** Two accounts in one file need their currency in the name; one alone does not. */
function accountName(name: string, currency: string | undefined, groups: number) {
  const ending = ` ${currency}`;
  if (!currency) return name;
  if (groups > 1) return name.endsWith(ending) ? name : `${name}${ending}`;
  return name.endsWith(ending) ? name.slice(0, -ending.length) : name;
}
const statementText = (rows: readonly Row[]) => {
  const referenced = rows.some(({ reference }) => reference);
  return `Date,Description,Amount${referenced ? ",Reference" : ""}\n${rows
    .map(({ date, description, amount, reference }) =>
      [date, field(description), amount, ...(referenced ? [field(reference ?? "")] : [])].join(","),
    )
    .join("\n")}\n`;
};

/** A bank whose columns are known. */
function readKnown(text: string, csvFormat: BankCsvFormat | undefined, add: AddRow) {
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
  for (const { day, postingTime, accountLabel, currency, ...row } of transactions) {
    // Known layouts always give these three.
    const date = day as string;
    const earlierDay = (postingTime as string).slice(0, 10);
    add(accountLabel as string, "", currency, {
      date,
      description: row.description,
      amount: plainAmount(row.amount),
      reference: row.sourceId,
      ...(earlierDay !== date && { earlierDay }),
    });
  }
  return { skipped };
}

const PROBLEMS: Readonly<Record<PlainCsvProblem, string>> = {
  "no-columns":
    "We couldn't find the dates and amounts in this file. Choose your bank and try again, or download it again as CSV.",
  "mixed-dates":
    "Some dates in this file have the day first and others the month first, so we can't tell what they mean. Download it from your bank again.",
  "mixed-amounts":
    "Some amounts in this file use a comma for pence and others a point, so we can't tell what they mean. Download it from your bank again.",
};

/** Any other bank: one reading for the whole file, shown to the person before it is saved. */
function readOther(text: string, answers: StatementAnswers | undefined, add: AddRow) {
  let read: ReturnType<typeof readPlainCsv>;
  try {
    read = readPlainCsv(text, answers);
  } catch (cause) {
    /* v8 ignore next -- @preserve: the reader throws nothing else */
    if (!(cause instanceof PlainCsvError)) throw cause;
    throw refuse(PROBLEMS[cause.problem], cause);
  }
  for (const { account, currency, ...row } of read.rows ?? [])
    add(account ? `Account ${account.slice(-4)}` : "Current account", account ?? "", currency, {
      ...row,
      amount: plainAmount(row.amount),
    });
  return {
    skipped: read.skipped,
    questions: read.questions,
    ...(!read.rows && { unanswered: true }),
    ...(read.doubt !== undefined && { doubt: read.doubt }),
    ...(read.bySign && { bySign: true }),
    ...(read.pairs.length > 0 && { pairs: read.pairs }),
    ...(read.words !== undefined && { words: read.words }),
    ...(read.paid && { paid: true }),
  };
}

export type StatementAccount = Pick<AccountSummary, "id" | "label" | "currency">;
/**
 * Money's accounts, to choose where a statement goes. A closed one takes nothing new, but an
 * import that stopped part-way can only be finished in the account it was started in.
 */
export async function statementAccounts(
  client: MoneyClient,
  today: string,
): Promise<StatementAccount[]> {
  const accounts = await listAccounts(client, today);
  const unfinished = accounts.every(isOpen) ? undefined : await unfinishedImportAccounts(client);
  return accounts
    .filter((account) => isOpen(account) || unfinished?.has(account.id))
    .map((account) => ({ id: account.id, label: nameOf(account), currency: account.currency }));
}

/** The account that a statement was already added to, whole or in part. */
export interface StatementHolder {
  readonly account: string;
  readonly currency: string;
  readonly status: "pending" | "completed";
}
/** Money names a statement by its contents alone, and keeps the account in the import's record. */
export async function statementHolder(
  client: MoneyClient,
  text: string,
): Promise<StatementHolder | undefined> {
  const status = await importStatus(client, text);
  if (status === "new") return undefined;
  const record = storeOf(client).resolve(`statements/${statementId(text)}.import.json`);
  const response = await client.fetch(record, { redirect: "error" });
  if (!response.ok) return undefined;
  const { account, currency } = await response.json();
  return { account, currency, status };
}

/**
 * The same statement for another account. Two accounts can have identical statements, and one can
 * be added to the wrong account first; Money would refuse the second as already added.
 */
function textFor({ format, text }: StatementPart, account: string, currency: string) {
  const mark = statementId(`${account} ${currency}`).slice("statement-".length);
  return format === "csv" ? text.replace(/^Date/, `Date (${mark})`) : `${text}\n<!-- ${mark} -->`;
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

/**
 * One part for everything of one file that goes to one account. Imported one by one, the second
 * part would find the first already there, and a payment that looks like one in it would be lost.
 */
export function joinTargets(
  placed: readonly { readonly file: number; readonly target: StatementTarget }[],
): StatementTarget[] {
  const groups = new Map<string, StatementTarget[]>();
  for (const { file, target } of placed) {
    const { account } = target;
    const to = account.kind === "existing" ? account.id : account.key;
    const key = JSON.stringify([file, account.kind, to]);
    groups.set(key, [...(groups.get(key) ?? []), target]);
  }
  return [...groups.values()].map((targets) => {
    const [first] = targets as [StatementTarget];
    return targets.length > 1
      ? { ...first, part: joinParts(targets.map(({ part }) => part)) }
      : first;
  });
}
/** Only a CSV has several parts, and each is our own text with one line for each row. */
function joinParts(parts: readonly StatementPart[]): StatementPart {
  const [first] = parts as [StatementPart];
  const referenced = parts.some(({ references }) => references);
  const lines = parts.flatMap(({ text, references }) =>
    text
      .trimEnd()
      .split("\n")
      .slice(1)
      .map((line) => (referenced && !references ? `${line},""` : line)),
  );
  const byRow = (field: "references" | "earlierDays") =>
    parts.some((part) => part[field]) && {
      [field]: parts.flatMap((part) => part[field] ?? Array<undefined>(part.rows).fill(undefined)),
    };
  return {
    ...first,
    rows: parts.reduce((sum, { rows }) => sum + rows, 0),
    from: parts.map(({ from }) => from).sort()[0] as string,
    to: parts
      .map(({ to }) => to)
      .sort()
      .at(-1) as string,
    text: `Date,Description,Amount${referenced ? ",Reference" : ""}\n${lines.join("\n")}\n`,
    ...byRow("references"),
    ...byRow("earlierDays"),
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
  /** Where Money shows what is in the file. */
  readonly page: string;
  /** What was made, in order, for `undoStatements`. */
  readonly imports: readonly FinishedImport[];
}

/** Take back what one run added; what the person has changed since stays. */
export async function undoStatements(
  client: MoneyClient,
  imports: readonly FinishedImport[],
): Promise<UndoneImport> {
  let removed = 0;
  let kept = 0;
  for (const one of imports) {
    const undone = await undoImport(client, one);
    removed += undone.removed;
    kept += undone.kept;
  }
  return { removed, kept };
}

/** Money's own list, open on the days of the file: its other pages start at this month. */
function moneyPage(targets: readonly StatementTarget[], accounts: ReadonlySet<string>): string {
  const days = targets.flatMap(({ part }) => [part.from, part.to]).sort();
  const [account] = accounts;
  return `/money/transactions?${new URLSearchParams({
    period: "custom",
    from: days[0] as string,
    to: days.at(-1) as string,
    ...(accounts.size === 1 && { account: account as string }),
  })}`;
}

/** Add every part to its account. Money skips transactions and statements it already has. */
export async function importStatementParts(
  client: MoneyClient,
  targets: readonly StatementTarget[],
  signal: AbortSignal,
  onProgress: (done: number, total: number) => void,
): Promise<StatementResult> {
  const { rules } = await statementFiling(client);
  let added = 0;
  let already = 0;
  const imports: FinishedImport[] = [];
  const accounts = new Set<string>();
  // Several files can go into one new account, which then opens before the first of them.
  const opens = new Map<string, string>();
  for (const { part, account } of targets)
    if (account.kind === "new") {
      const known = opens.get(account.key);
      if (!known || part.from < known) opens.set(account.key, part.from);
    }
  for (const [index, { part, currency, account }] of targets.entries()) {
    signal.throwIfAborted();
    onProgress(index, targets.length);
    const id =
      account.kind === "existing"
        ? account.id
        : `${storeOf(client).resolve(`accounts/${account.key}.ttl`)}#account`;
    accounts.add(id);
    let { text } = part;
    const { format } = part;
    let holder = await statementHolder(client, text);
    if (holder?.status === "completed" && (holder.account !== id || holder.currency !== currency)) {
      text = textFor(part, id, currency);
      holder = await statementHolder(client, text);
    }
    if (holder?.status === "completed") {
      already += part.rows;
      continue;
    }
    const preview = async () => {
      const once = readOnce(client);
      const rows = await previewImport(once, id, currency, text, format, CSV_OPTIONS, rules).catch(
        (cause) => {
          if (!(cause instanceof ReportsError)) throw cause;
          throw refuse("Some amounts in this statement don't match the chosen currency.", cause);
        },
      );
      const stored = await alreadyStored(
        once,
        id,
        currency,
        format,
        rows.map(({ row, index }) => ({
          row,
          reference: part.references?.[index],
          earlierDay: part.earlierDays?.[index],
        })),
        await otherNames(once, id),
      );
      return rows.map((row, index) => ({
        ...row,
        duplicate: !!stored[index],
        include: !stored[index],
      }));
    };
    const resuming = holder?.status === "pending";
    // Read and check everything first, so a refusal never leaves an empty account behind.
    let rows = await preview();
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
        date: opens.get(account.key) as string,
      });
    signal.throwIfAborted();
    const { count, source, transactions } = await commitImport(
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
    if (count) imports.push({ source, transactions });
    already += rows.filter((row) => row.duplicate).length;
  }
  return { added, already, page: moneyPage(targets, accounts), imports };
}

/** How Money files what arrives, with the names of its categories. */
export interface StatementFiling {
  readonly rules: readonly CategoryRule[];
  readonly names: ReadonlyMap<string, string>;
}
/** The person's own filing rules; without them the transactions simply arrive unfiled. */
export async function statementFiling(client: MoneyClient): Promise<StatementFiling> {
  try {
    const [{ rules }, { categories }] = await Promise.all([
      loadRules(client),
      loadCategories(client),
    ]);
    return {
      rules: importRules(rules, categories),
      names: new Map(categories.map(({ id, label }) => [id, label])),
    };
  } catch {
    return { rules: [], names: new Map() };
  }
}

/** The categories a part's transactions will get, to show before they are saved. */
export interface FiledPart {
  /** By row of the part's sample. */
  readonly sample: readonly { readonly category: string; readonly suggested: boolean }[];
  /** How many of all its transactions get a guess, not something the person's rules say. */
  readonly suggested: number;
}
export function filedPart(
  { format, text, sample }: StatementPart,
  { rules, names }: StatementFiling,
): FiledPart {
  const rows = categoriseTransactions(
    format === "csv" ? importCsv(text, CSV_OPTIONS) : importOfx(text),
    rules,
  );
  return {
    sample: rows.slice(0, sample.length).map(({ category, suggested }) => ({
      category: names.get(category as string) ?? "",
      suggested: !!suggested,
    })),
    suggested: rows.filter(({ suggested }) => suggested).length,
  };
}
