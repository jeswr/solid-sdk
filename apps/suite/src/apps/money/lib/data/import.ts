// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)

import { monthKey, putTransaction, type Transaction } from "@jeswr/solid-money";
import {
  type CategoryRule,
  type Column,
  type CsvOptions,
  categoriseTransactions,
  cellText,
  detectDuplicates,
  type ImportedTransaction,
  importCsv,
  importOfx,
  isMarker,
  parseCsv,
  saysOut,
  sniffDateFormat,
  sniffDelimiter,
} from "../import";
import { conditionalHeaders, importStatement, MoneyIoError } from "../model";
import { parseMoney } from "../reports";
import { type MoneyClient, storeOf } from "./container";
import { titleOf } from "./figures";
import { allTransactions, assertAccountsOpen, categorised, transactionKey } from "./ledger";
export function detectFormat(name: string, text: string): "csv" | "ofx" {
  if (/\.pdf$/i.test(name) || text.startsWith("%PDF"))
    throw new Error("PDF statements are not supported yet. Export CSV or OFX from your bank.");
  if (/\.(ofx|qfx)$/i.test(name) || /<OFX[>\s]/i.test(text)) return "ofx";
  sniffDelimiter(text);
  return "csv";
}
/** An amount that says itself which way it went. */
const isNegative = (value: string) => /^\(|[-−]|dr\.?$/i.test(value.trim());
export const hasSigns = (values: readonly string[]) => values.some(isNegative);
/** How the signs that amounts have, if any, go with the words beside them. */
export function signsBeside(says: readonly string[], amounts: readonly string[]) {
  if (!hasSigns(amounts)) return "none";
  const same = says.flatMap((value, row) => {
    const written = amounts[row] as string;
    const out = saysOut(value);
    return out === undefined || !/[1-9]/.test(written) ? [] : [out === isNegative(written)];
  });
  if (same.every(Boolean)) return "with";
  return same.some(Boolean) ? "mixed" : "against";
}
export const hasBothWords = (says: readonly string[]) =>
  new Set(says.map(saysOut).filter((out) => out !== undefined)).size > 1;
/** A column's cells, without its name. */
export const cellsOf = (rows: readonly string[][], at: number) =>
  rows.slice(1).map((row) => (row[at] as string).trim());
/**
 * The column that says debit or credit beside each amount. It can have any name, "Type" for one,
 * which is also what a kind of payment or of card is called, so `unclear` is one to ask about.
 */
function directions(
  rows: readonly string[][],
  amount: number,
  description: number,
): {
  readonly marker?: number;
  readonly unclear?: number;
  /** Both words are in it, and nothing else. */
  readonly tells?: boolean;
  /** Some rows of the unclear one say one word, and some the other. */
  readonly twoWay?: boolean;
  /** One that the amounts' own signs go before, though another reader may think otherwise. */
  readonly doubted?: number;
} {
  if (amount < 0) return {};
  const amounts = cellsOf(rows, amount);
  const all = (rows[0] as string[])
    .map((_, at) => ({ at, says: cellsOf(rows, at) }))
    .filter(({ at }) => at !== amount)
    .map((column) => ({
      ...column,
      ways: new Set(column.says.map(saysOut).filter((out) => out !== undefined)).size,
      signs: signsBeside(column.says, amounts),
    }));
  // The words of a description are about the payment, not about the row.
  const marked = all.filter(
    ({ at, says }) =>
      says.length > 0 &&
      says.every((value) => (at === description ? isMarker(value) : saysOut(value) !== undefined)),
  );
  // Only one with both words tells payments apart. One word on every row can be the card's kind.
  const both = marked.filter(({ ways }) => ways > 1);
  const [first] = both;
  if (first) {
    // Direct debits and credits can still be kinds of payment, but not if the signs say the same.
    const plain = first.signs === "with" || (first.signs === "none" && first.says.every(isMarker));
    const sure = both.length === 1 && plain;
    return { marker: first.at, tells: true, ...(!sure && { unclear: first.at }) };
  }
  if (hasSigns(amounts)) {
    const against = all.filter(({ signs }) => signs !== "with");
    const unclear = against.find(({ ways }) => ways > 1);
    if (unclear) return { unclear: unclear.at, twoWay: true };
    // Spending counted as positive, or only the kind of the card.
    const every = marked.find(({ signs, says }) => signs === "against" && says.every(isMarker));
    if (every) return { unclear: every.at };
    return against[0] ? { doubted: against[0].at } : {};
  }
  const [only] = marked;
  if (only) return { marker: only.at, unclear: only.at };
  const some = all.find(({ ways }) => ways > 0);
  return some ? { unclear: some.at, twoWay: some.ways > 1 } : {};
}

export const columnAt = (headers: readonly string[], column: Column) =>
  typeof column === "string" ? headers.indexOf(column) : column;

/** The evidence comes from the chosen amount and payee, however their columns were found.
 * Compare any previous direction choice with this fresh reading before reusing it. */
export function directionMapping(rows: readonly string[][], options: CsvOptions) {
  const headers = rows[0] as string[];
  const {
    flip,
    unmarked,
    columns: { marker: previous, ...columns },
    ...format
  } = options;
  const amount = options.hasHeader === false ? -1 : columnAt(headers, columns.amount ?? -1);
  const {
    marker,
    unclear,
    tells = false,
    twoWay = false,
    doubted = unclear,
  } = directions(rows, amount, columnAt(headers, columns.description));
  const next: CsvOptions = {
    ...format,
    columns: { ...columns, ...(marker !== undefined && { marker }) },
    ...(unclear !== undefined && marker === undefined && { unmarked: true }),
  };
  return {
    options: next,
    unclear: unclear === undefined ? undefined : headers[unclear],
    tells,
    twoWay,
    doubted: doubted === undefined ? undefined : headers[doubted],
  };
}

export function suggestMapping(text: string) {
  const delimiter = sniffDelimiter(text);
  const rows = parseCsv(text, delimiter);
  const headers = rows[0] as string[];
  const find = (pattern: RegExp) => headers.findIndex((value) => pattern.test(value.trim()));
  const date = find(/^(date|posted|posting date|transaction date)$/i);
  const description = find(/^(description|payee|merchant|details|narrative)$/i);
  const amount = find(/^(amount|value|signed amount)$/i);
  const debit = find(/^(debit|money out|withdrawal)$/i);
  const credit = find(/^(credit|money in|deposit)$/i);
  const dateFormat = sniffDateFormat([headers[0] as string]);
  const hasHeader = dateFormat === null;
  const currency = find(/^currency$/i);
  const balanceColumn = find(/^(balance|running balance)$/i);
  const accountColumn = hasHeader ? find(/^(account|account name)$/i) : -1;
  const transferColumn = hasHeader ? find(/^transfer partner$/i) : -1;
  const columns = !hasHeader
    ? { date: 0, description: 1, amount: 2 }
    : {
        ...(currency >= 0 ? { currency } : {}),
        date: Math.max(0, date),
        description: Math.max(0, description),
        ...(amount >= 0
          ? { amount }
          : { ...(debit >= 0 ? { debit } : {}), ...(credit >= 0 ? { credit } : {}) }),
      };
  return {
    headers,
    rows,
    balanceColumn,
    accountColumn,
    /** Where a file downloaded from Money names the other account of a transfer. */
    transferColumn,
    /** Every column that is needed has a name that says so, or there are only the three. */
    named: hasHeader
      ? date >= 0 && description >= 0 && (amount >= 0 || debit >= 0 || credit >= 0)
      : headers.length === 3,
    /** The accounts a file of several names, such as one downloaded from Money. */
    fileAccounts:
      accountColumn < 0
        ? []
        : [...new Set(rows.slice(1).map((row) => cellText(row[accountColumn] as string)))].filter(
            Boolean,
          ),
    sample: rows.slice(hasHeader ? 1 : 0, hasHeader ? 4 : 3),
    ...directionMapping(rows, {
      delimiter,
      columns,
      hasHeader,
      ...(dateFormat ? { dateFormat } : {}),
    }),
  };
}
/**
 * Stable content identity, independent of file name and chosen account. The rows of one account in
 * a file of several are a statement of their own, so each account can have its part.
 */
export function statementId(text: string, only?: CsvOptions["only"]) {
  let hash = BigInt("14695981039346656037");
  for (const character of only ? `${text}\u0000${only.value}` : text)
    hash = BigInt.asUintN(
      64,
      (hash ^ BigInt(character.codePointAt(0) as number)) * BigInt("1099511628211"),
    );
  return `statement-${hash.toString(16)}`;
}
export interface PreviewRow {
  row: ImportedTransaction;
  index: number;
  duplicate: boolean;
  include: boolean;
  category?: string | undefined;
  /** The category is a guess from its name, not the person's own rule or choice. */
  suggested?: boolean | undefined;
}
/**
 * What a payment is called besides its description: its title without the note below it, and what
 * the bank called it.
 */
export async function otherNames(client: MoneyClient, account: string) {
  const stored = (await allTransactions(client)).filter((row) => row.account === account);
  const originals = await originalDescriptions(client, stored);
  return (row: Transaction) => {
    const original = originals.get(row.id);
    return original === undefined ? [titleOf(row)] : [titleOf(row), original];
  };
}
/**
 * What the bank called each imported payment. A payee that a person has renamed since would
 * otherwise come in again with the next statement that overlaps this one.
 */
async function originalDescriptions(client: MoneyClient, stored: readonly Transaction[]) {
  const root = storeOf(client).resolve("statements/");
  const originals = new Map<string, string>();
  const sources = new Map<string, Transaction[]>();
  for (const row of stored)
    if (row.derivedFrom?.startsWith(root))
      sources.set(row.derivedFrom, [...(sources.get(row.derivedFrom) ?? []), row]);
  await Promise.all(
    [...sources].map(async ([source, rows]) => {
      const found = /statement-[a-f0-9]+\.(csv|ofx)$/.exec(source);
      try {
        const response = found && (await client.fetch(source, { redirect: "error" }));
        if (!response?.ok) return;
        const text = await response.text();
        let lines: ImportedTransaction[];
        if (found?.[1] === "ofx") lines = importOfx(text);
        else {
          const { previous } = await readImportPlan(client, found?.[0].slice(0, -4) as string);
          if (!previous) return;
          lines = importCsv(text, previous.options);
        }
        // An imported transaction's address ends with its place in the statement.
        for (const { id } of rows) {
          const line = lines[Number(id.slice(id.lastIndexOf("-") + 1))];
          if (line) originals.set(id, line.description);
        }
      } catch {
        // Without the statement, payments are still known by what they are called now.
      }
    }),
  );
  return originals;
}
export async function previewImport(
  client: MoneyClient,
  account: string,
  currency: string,
  text: string,
  format: "csv" | "ofx",
  options: CsvOptions,
  rules: readonly CategoryRule[] = [],
): Promise<PreviewRow[]> {
  const incoming = format === "csv" ? importCsv(text, { ...options, currency }) : importOfx(text);
  if (incoming.some((row) => row.currency !== undefined && row.currency !== currency))
    throw new Error("Statement currency mismatch");
  for (const row of incoming) parseMoney(currency, row.amount);
  const months = new Set(incoming.map((row) => row.date.slice(0, 7)));
  const stored = (await allTransactions(client)).filter(
    (row) =>
      row.account === account &&
      row.currency === currency &&
      months.has(row.postingTime.slice(0, 7)),
  );
  const originals = await originalDescriptions(client, stored);
  const existing = stored
    // A note is kept under the statement's text, so the first line alone is the same payment.
    .map((row) => ({
      date: row.postingTime.slice(0, 10),
      amount: row.amount,
      description: row.description,
      title: titleOf(row),
      original: originals.get(row.id),
    }));
  const duplicates = new Set(detectDuplicates(incoming, existing).duplicates);
  return categoriseTransactions(incoming, rules).map((row, index) => ({
    row,
    index,
    duplicate: duplicates.has(incoming[index] as ImportedTransaction),
    include: !duplicates.has(incoming[index] as ImportedTransaction),
    category: row.category,
    suggested: row.suggested,
  }));
}
interface ImportPlan {
  /** Marks whose save this is: two windows resuming one import write the same plan otherwise. */
  attempt?: string;
  account: string;
  currency: string;
  format: "csv" | "ofx";
  options: CsvOptions;
  selection: { include: boolean; category?: string | undefined; duplicate?: boolean }[];
  status: "pending" | "completed";
}
export class PendingImportError extends Error {
  constructor() {
    super(
      "This statement has an unfinished import. Resume import to recover missing rows using the original mapping and selection.",
    );
  }
}
async function planOf(client: MoneyClient, text: string, only?: CsvOptions["only"]) {
  return readImportPlan(client, statementId(text, only));
}
export async function readImportPlan(client: MoneyClient, key: string) {
  const journal = storeOf(client).resolve(`statements/${key}.import.json`);
  const response = await client.fetch(journal, { redirect: "error" });
  if (!response.ok && response.status !== 404) throw new MoneyIoError(response.status);
  const previous: ImportPlan | undefined = response.ok ? await response.json() : undefined;
  return { journal, response, previous };
}
/**
 * The version of a plan this import has just saved. Community Solid Server's answer to a save
 * names none, so the plan is read back, and counts only if it is still this attempt's.
 */
async function savedPlanVersion(client: MoneyClient, key: string, saved: ImportPlan) {
  const { response, previous } = await readImportPlan(client, key);
  if (previous?.attempt !== saved.attempt) throw new MoneyIoError(412);
  return response.headers.get("etag") ?? "";
}
/** A transaction can't go while the import that adds it could still be resumed. */
export class UnfinishedImportError extends Error {}
/** Recovery fills missing deterministic rows; keep pending rows until it has finished. */
export async function assertImportDeletionAllowed(client: MoneyClient, derivedFrom?: string) {
  const prefix = storeOf(client).resolve("statements/");
  if (!derivedFrom?.startsWith(prefix)) return;
  const source = derivedFrom.slice(prefix.length);
  if (!/^statement-[a-f0-9]+\.(csv|ofx)$/.test(source)) return;
  const { previous } = await readImportPlan(client, source.replace(/\.(csv|ofx)$/, ""));
  if (previous?.status === "pending")
    throw new UnfinishedImportError(
      "This transaction belongs to an unfinished import. Resume the statement import before deleting its transactions.",
    );
}
export async function importStatus(client: MoneyClient, text: string) {
  return (await planOf(client, text)).previous?.status ?? "new";
}
/** Recover the reserved mapping and decisions before attempting to parse a new mapping. */
export async function recoveryPreview(
  client: MoneyClient,
  account: string,
  currency: string,
  text: string,
  format: "csv" | "ofx",
  only?: CsvOptions["only"],
): Promise<PreviewRow[] | undefined> {
  const { previous } = await planOf(client, text, only);
  if (!previous) return undefined;
  if (previous.status === "completed")
    throw new Error("This statement has already been imported. Open the ledger to review it.");
  checkImportTarget(previous, account, currency, format);
  const rows =
    format === "csv" ? importCsv(text, { ...previous.options, currency }) : importOfx(text);
  return rows.map((row, index) => ({
    row,
    index,
    duplicate: previous.selection[index]?.duplicate ?? false,
    include: previous.selection[index]?.include ?? false,
    category: previous.selection[index]?.category,
  }));
}
function checkImportTarget(plan: ImportPlan, account: string, currency: string, format: string) {
  if (plan.account !== account || plan.currency !== currency || plan.format !== format)
    throw new Error(
      "Resume this import in its original account and currency using the original format.",
    );
}
export async function commitImport(
  client: MoneyClient,
  account: string,
  currency: string,
  text: string,
  format: "csv" | "ofx",
  options: CsvOptions,
  preview: readonly PreviewRow[],
  progress: (done: number, total: number) => void,
  recover = false,
) {
  const store = storeOf(client);
  const key = statementId(text, options.only);
  const { journal, response, previous } = await planOf(client, text, options.only);
  const alreadyImported = () =>
    new Error("This statement has already been imported. Open the ledger to review it.");
  if (previous?.status === "completed") throw alreadyImported();
  if (previous && !recover) throw new PendingImportError();
  // One that had started is finished where it was, or its rows would stay half there.
  if (previous) checkImportTarget(previous, account, currency, format);
  else await assertAccountsOpen(client, [account]);
  const plan: ImportPlan = {
    ...(previous ?? {
      account,
      currency,
      format,
      options,
      selection: preview.map(({ include, category, duplicate }) => ({
        include,
        category,
        duplicate,
      })),
      status: "pending",
    }),
    attempt: crypto.randomUUID(),
  };
  let condition = previous
    ? { etag: response.headers.get("etag") ?? "" }
    : { create: true as const };
  const statement =
    format === "csv"
      ? ({ format, text, options: { ...plan.options, currency } } as const)
      : ({ format, text } as const);
  const checked = await importStatement(
    {
      ...store,
      put: async (path, body, contentType, sourceCondition) => {
        // The original may have been saved just before a failed write/response. Never replace it.
        const original = await client.fetch(store.resolve(path), { redirect: "error" });
        if (!original.ok && original.status !== 404) throw new MoneyIoError(original.status);
        if (original.ok && (!previous || (await original.text()) !== text)) throw alreadyImported();
        const reserved = await store.put(
          journal,
          JSON.stringify(plan),
          "application/json",
          condition,
        );
        condition = {
          etag: reserved.headers.get("etag") ?? (await savedPlanVersion(client, key, plan)),
        };
        conditionalHeaders(condition);
        return original.ok ? original : store.put(path, body, contentType, sourceCondition);
      },
      saveTransactions: async (values) => {
        const included = values.flatMap((row, index) =>
          plan.selection[index]?.include ? [categorised(row, plan.selection[index].category)] : [],
        );
        const shards = new Map<string, typeof included>();
        for (const row of included) {
          const month = monthKey(row.postingTime);
          const group = shards.get(month) ?? [];
          group.push(row);
          shards.set(month, group);
        }
        const saved: string[] = [];
        const persisted = new Set(
          (await allTransactions(client)).map((row) => transactionKey(row.id)),
        );
        progress(0, shards.size);
        for (const [month, rows] of shards) {
          const loaded = await store.read(`transactions/${month}.ttl`);
          const existing = new Set(loaded.document.transactions().map((row) => row.id));
          const missing = rows.filter(
            (row) => !existing.has(row.id) && !persisted.has(transactionKey(row.id)),
          );
          // Recovery fills gaps only, preserving edits to rows saved by a previous attempt.
          if (missing.length) {
            for (const row of missing) putTransaction(loaded.document, row);
            await store.write(loaded.url, loaded.document, loaded.condition);
          }
          saved.push(loaded.url);
          progress(saved.length, shards.size);
        }
        await store.put(
          journal,
          JSON.stringify({ ...plan, status: "completed" }),
          "application/json",
          condition,
        );
        return saved;
      },
    },
    key,
    account,
    currency,
    statement,
  );
  const transactions = checked.transactions.flatMap((row, index) => {
    const entry = plan.selection[index];
    return entry?.include ? [categorised(row, entry.category)] : [];
  });
  return { ...checked, transactions, count: transactions.length };
}
