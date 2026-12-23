// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6

import {
  addAmounts,
  type Category,
  DEFAULT_DESCRIPTION,
  isTransactionWritable,
  MoneyDocument,
  createTransfer as modelTransfer,
  monthKey,
  parseMoney as parseMoneyDocument,
  putTransaction,
  type Range,
  runningBalance,
  serialiseMoney,
  type Transaction,
  V,
  validateTransaction,
} from "@jeswr/solid-money";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { conditionalHeaders, MoneyIoError, type MoneyStore } from "../model";
import { parseMoney } from "../reports";
import type { AccountSummary } from "./accounts";
import { loadCategories, resolveCategory } from "./categories";
import { type MoneyClient, storeOf } from "./container";
import { assertImportDeletionAllowed } from "./import";
import { reconcileMutation } from "./mutations";

/** Shown when a stored record holds links Money could not read; saving would erase them. */
export const READ_ONLY_TRANSACTION =
  "This transaction holds links Money can't read, so changing it here would erase them. Repair the record in the pod first.";
function assertWritable(row: Transaction) {
  if (!isTransactionWritable(row)) throw new Error(READ_ONLY_TRANSACTION);
}
/** Shown for any change to one leg of a transfer, including an older producer's standalone node. */
export const TRANSFER_LEGS_TOGETHER =
  "Transfer legs must be changed together. Editing transfers is not supported yet.";
/** True when the stored node is typed as a transfer, with or without readable account links. */
export function isStoredTransfer(document: MoneyDocument, id: string): boolean {
  return document.node(id).types.has(V.transferClass);
}
function assertStoredWritable(document: MoneyDocument, id: string) {
  try {
    document.assertTransactionWritable(id);
  } catch (cause) {
    // An older producer's transfer node without account links has no unreadable links: name
    // what refused it instead (int6 money F2).
    const row = document.transactions().find((value) => value.id === id);
    if (isStoredTransfer(document, id) && !row?.unreadableLinks?.length)
      throw new Error(TRANSFER_LEGS_TOGETHER, { cause });
    throw new Error(READ_ONLY_TRANSACTION, { cause });
  }
}
/** Shown when a move to another month would drop a stored description Money could not read. */
export const UNREADABLE_DESCRIPTION =
  "This transaction's description is stored in a form Money can't read, so moving it to another month would lose it. Enter a new description, or keep the date in the same month.";
export async function allTransactions(client: MoneyClient): Promise<Transaction[]> {
  const store = storeOf(client);
  const listing = await store.read("transactions/");
  const container = new Container(listing.url, listing.document.dataset, DataFactory);
  const rows: Transaction[] = [];
  for (const member of container.contains) {
    const url = store.resolve(member.value);
    if (/\/transactions\/\d{4}-\d{2}\.ttl$/.test(url))
      rows.push(...(await store.read(url)).document.transactions());
  }
  return rows;
}
export interface LedgerFilters {
  category?: string | undefined;
  query?: string | undefined;
  sign?: "in" | "out" | undefined;
}
/** Whether a row passes the filters; a category includes the ones under it. */
export function matchesFilters(
  row: Transaction,
  filters: LedgerFilters,
  categories: readonly Category[] = [],
) {
  if (filters.category) {
    let current = resolveCategory(row.category, categories);
    if (filters.category === "uncategorised") {
      if (current || row.debitAccount || row.creditAccount) return false;
    } else {
      const seen = new Set<string>();
      while (current && current !== filters.category && !seen.has(current)) {
        seen.add(current);
        const id: string = current;
        current = categories.find((category) => category.id === id)?.parent;
      }
      if (current !== filters.category) return false;
    }
  }
  return (
    (!filters.query ||
      `${row.payee ?? ""} ${row.description}`
        .toLowerCase()
        .includes(filters.query.toLowerCase())) &&
    (!filters.sign || (filters.sign === "out") === row.amount.startsWith("-"))
  );
}
export function ledgerRows(
  account: AccountSummary,
  transactions: readonly Transaction[],
  range: Range,
  filters: LedgerFilters = {},
  categories: readonly Category[] = [],
) {
  let opening = account.balance.amount;
  for (const row of transactions) {
    if (row.account === account.id && Date.parse(row.postingTime) <= Date.parse(account.asOf))
      opening = addAmounts(
        opening,
        row.amount.startsWith("-") ? row.amount.slice(1) : `-${row.amount}`,
      );
  }
  return runningBalance(
    transactions,
    account.id,
    { amount: opening, currency: account.currency },
    range,
  ).filter((row) => matchesFilters(row, filters, categories));
}
export async function loadLedger(
  client: MoneyClient,
  account: AccountSummary,
  range: Range,
  filters?: LedgerFilters,
) {
  const transactions = await allTransactions(client);
  const { categories } = await loadCategories(client);
  return ledgerRows(account, transactions, range, filters, categories);
}
export async function addTransaction(
  client: MoneyClient,
  key: string,
  value: Omit<Transaction, "id">,
) {
  const store = storeOf(client);
  parseMoney(value.currency, value.amount);
  const row = { ...value, id: store.transactionId(key, value.postingTime) };
  validateTransaction(row);
  const persisted = (await allTransactions(client)).find(
    (existing) => transactionKey(existing.id) === key,
  );
  if (persisted) {
    if (!sameTransaction(persisted, row)) throw new MoneyIoError(412);
    return persisted;
  }
  const shard = await store.read(`transactions/${monthKey(value.postingTime)}.ttl`);
  if (shard.document.transactions().some((existing) => existing.id === row.id))
    throw new Error("This transaction already exists");
  putTransaction(shard.document, row);
  await store.write(shard.url, shard.document, shard.condition);
  return row;
}
export async function updateTransaction(
  client: MoneyClient,
  original: Transaction,
  value: Transaction,
) {
  assertWritable(original);
  if (original.debitAccount || original.creditAccount) throw new Error(TRANSFER_LEGS_TOGETHER);
  parseMoney(value.currency, value.amount);
  validateTransaction(value);
  const store = storeOf(client);
  if (value.id !== original.id) throw new Error("A transaction ID cannot change");
  const source = await store.read(original.id.slice(0, original.id.indexOf("#")));
  const current = source.document.transactions().find((row) => row.id === original.id);
  if (current?.debitAccount || current?.creditAccount) throw new Error(TRANSFER_LEGS_TOGETHER);
  // Check the stored source before any write: a move copies the listed snapshot to another
  // shard, where nothing would refuse it, and then deletes every quad of the source.
  if (current) assertStoredWritable(source.document, current.id);
  const moving = monthKey(original.postingTime) !== monthKey(value.postingTime);
  const moved = {
    ...value,
    id: `${store.resolve(`transactions/${monthKey(value.postingTime)}.ttl`)}#${original.id.split("#")[1]}`,
  };
  if (moving) {
    // A completed destination never authorises removal of a subsequently changed source.
    if (current && !sameTransaction(current, original)) throw new MoneyIoError(412);
    // The copy would carry only the default text and the source's stored terms would then
    // be deleted. An explicit new description is an edit and may replace them.
    if (
      current &&
      value.description === DEFAULT_DESCRIPTION &&
      source.document.unreadableDescription(current.id).length
    )
      throw new Error(UNREADABLE_DESCRIPTION);
    const readDestination = () => store.read(moved.id.slice(0, moved.id.indexOf("#")));
    const destination = await readDestination();
    await reconcileMutation(
      destination,
      (loaded) => loaded.document.transactions().some((row) => sameTransaction(row, moved)),
      async () => {
        if (!current || destination.document.transactions().some((row) => row.id === moved.id))
          throw new MoneyIoError(412);
        putTransaction(destination.document, moved);
        await store.write(destination.url, destination.document, destination.condition);
      },
      readDestination,
    );
    if (current) {
      try {
        await deleteAtVersion(client, original, source);
      } catch (cause) {
        throw new Error(
          "The destination was saved, but the move did not finish. Retry the same edit to finish safely; both copies may currently be visible.",
          { cause },
        );
      }
    }
    return moved;
  }
  await reconcileMutation(
    source,
    (loaded) => loaded.document.transactions().some((row) => sameTransaction(row, value)),
    async () => {
      // Compare persisted fields, ignoring ledger presentation fields such as runningBalance.
      if (!current || !sameTransaction(current, original)) throw new MoneyIoError(412);
      putTransaction(source.document, value);
      await store.write(source.url, source.document, source.condition);
    },
    () => store.read(source.url),
  );
  return value;
}
function sameTransaction(left: Transaction, right: Transaction) {
  // Ledger rows also carry presentation fields such as runningBalance. Compare persisted fields only.
  return (
    [
      "id",
      "account",
      "postingTime",
      "amount",
      "currency",
      "description",
      "category",
      "payee",
      "derivedFrom",
      "debitAccount",
      "creditAccount",
    ] as const
  ).every((key) => left[key] === right[key]);
}
/**
 * Reuse the model's RDF deletion, pinned to the document version whose transaction we checked.
 * Returns what it removed; nothing when the transaction was already gone.
 */
async function deleteAtVersion(
  client: MoneyClient,
  row: Transaction,
  loaded: Awaited<ReturnType<MoneyStore["read"]>>,
): Promise<MoneyDocument | undefined> {
  let removed: MoneyDocument | undefined;
  await reconcileMutation(
    loaded,
    (value) => !value.document.transactions().some((current) => current.id === row.id),
    async () => {
      if (!loaded.document.transactions().some((value) => sameTransaction(value, row)))
        throw new MoneyIoError(412);
      const headers = conditionalHeaders(loaded.condition);
      const store = storeOf(client, (input, init) =>
        client.fetch(
          input,
          init?.method === "PUT"
            ? {
                ...init,
                headers: { ...Object.fromEntries(new Headers(init.headers)), ...headers },
              }
            : init,
        ),
      );
      removed = await store.deleteTransaction(transactionKey(row.id), row.postingTime);
    },
    () => storeOf(client).read(loaded.url),
  );
  return removed;
}
const TRANSFERS_IN_SELECTION =
  "Transfer legs must be changed together. Exclude transfers from your selection.";
export async function bulkCategorise(
  client: MoneyClient,
  ids: readonly string[],
  category?: string,
) {
  const rows = (await allTransactions(client)).filter((row) => ids.includes(row.id));
  if (rows.length !== new Set(ids).size) throw new Error("A selected transaction no longer exists");
  if (rows.some((row) => row.debitAccount || row.creditAccount))
    throw new Error(TRANSFERS_IN_SELECTION);
  // Refuse before any shard is written, so a selection never half-applies.
  if (!rows.every(isTransactionWritable))
    throw new Error(
      "A selected transaction holds links Money can't read. Exclude it from your selection.",
    );
  const store = storeOf(client);
  // Read every month first: an older producer's transfer node without account links lists as
  // an ordinary row, and only its stored type refuses it. Finding it in a later month after an
  // earlier one was written would leave the selection half-applied.
  const months: { loaded: Awaited<ReturnType<typeof store.read>>; group: Transaction[] }[] = [];
  for (const key of new Set(rows.map((row) => monthKey(row.postingTime)))) {
    const loaded = await store.read(`transactions/${key}.ttl`);
    const group = rows.filter((row) => monthKey(row.postingTime) === key);
    if (group.some((row) => isStoredTransfer(loaded.document, row.id)))
      throw new Error(TRANSFERS_IN_SELECTION);
    months.push({ loaded, group });
  }
  const saved: string[] = [];
  for (const { loaded, group } of months) {
    await reconcileMutation(
      loaded,
      (value) => {
        const current = value.document.transactions();
        return group.every((row) =>
          current.some(
            (latest) =>
              latest.id === row.id &&
              !latest.debitAccount &&
              !latest.creditAccount &&
              latest.category === category,
          ),
        );
      },
      async () => {
        const current = loaded.document.transactions();
        for (const row of group) {
          const latest = current.find((value) => value.id === row.id);
          if (
            !latest ||
            latest.debitAccount ||
            latest.creditAccount ||
            !isTransactionWritable(latest)
          )
            throw new MoneyIoError(412);
          putTransaction(loaded.document, categorised(latest, category));
        }
        await store.write(loaded.url, loaded.document, loaded.condition);
      },
      () => store.read(loaded.url),
    );
    saved.push(loaded.url);
  }
  return saved;
}
/** A deleted transaction as it was stored, with everything other apps had added to it. */
export interface DeletedTransaction {
  readonly row: Transaction;
  readonly turtle: string;
}
/** Deletes a transaction, and returns what `restoreTransaction` needs to bring it back. */
export async function deleteTransaction(
  client: MoneyClient,
  row: Transaction,
): Promise<DeletedTransaction | undefined> {
  const loaded = await storeOf(client).read(row.id.slice(0, row.id.indexOf("#")));
  const current = loaded.document.transactions().find((value) => value.id === row.id);
  // An unreadable derivedFrom is left out of the listed record: check every stored value, so
  // a row of an unfinished import cannot be deleted because its link was ambiguous.
  if (current)
    for (const derivedFrom of loaded.document.linkIris(current.id, "derivedFrom"))
      await assertImportDeletionAllowed(client, derivedFrom);
  const removed = await deleteAtVersion(client, row, loaded);
  return current && removed ? { row: current, turtle: await serialiseMoney(removed) } : undefined;
}
/** Shown when a deleted transaction's ID now belongs to something else. */
export const TRANSACTION_REPLACED =
  "Something else has been saved in this transaction's place, so it can't be brought back.";
/** Puts a deleted transaction back exactly as it was stored, under the same ID. */
export async function restoreTransaction(
  client: MoneyClient,
  { row, turtle }: DeletedTransaction,
): Promise<void> {
  const store = storeOf(client);
  const url = row.id.slice(0, row.id.indexOf("#"));
  // Parsing gives its blank nodes labels of their own, so they can't meet others in the month.
  const { dataset } = await parseMoneyDocument(turtle, url);
  const stored = [...dataset];
  const isBack = (document: MoneyDocument) =>
    document.listTransactions().items.some((value) => sameTransaction(value, row)) &&
    stored.every(
      (quad) =>
        quad.subject.termType === "BlankNode" ||
        quad.object.termType === "BlankNode" ||
        document.dataset.has(quad),
    );
  const loaded = await store.read(url);
  await reconcileMutation(
    loaded,
    (value) => isBack(value.document),
    async () => {
      const { document } = loaded;
      // A move keeps the key, so look in every month. An older layout can leave the ID in use as
      // another record's amount, which is no reuse of it.
      if (
        [...document.node(row.id).types].some((type) => type !== V.amountClass) ||
        (await allTransactions(client)).some(
          (value) => transactionKey(value.id) === transactionKey(row.id),
        )
      )
        throw new Error(TRANSACTION_REPLACED);
      for (const quad of stored) document.dataset.add(quad);
      // Never save a mixture of this record and statements made about its ID since.
      if (!isBack(document)) throw new Error(TRANSACTION_REPLACED);
      await store.write(url, document, loaded.condition);
    },
    () => store.read(url),
  );
}
/** The fragment remains stable when a transaction is explicitly moved to another month. */
export function transactionKey(id: string) {
  return id.slice(id.indexOf("#") + 1);
}
export async function createTransfer(
  client: MoneyClient,
  key: string,
  from: AccountSummary,
  to: AccountSummary,
  date: string,
  amount: string,
) {
  parseMoney(from.currency, amount);
  if (from.currency !== to.currency)
    throw new Error("Transfers require accounts with the same currency");
  const store = storeOf(client);
  // Use the model to validate and construct both expected legs, without issuing a write.
  const expected = modelTransfer(
    new MoneyDocument(),
    store.transactionId(key, date),
    from.id,
    to.id,
    date,
    {
      amount,
      currency: from.currency,
    },
  );
  const persisted = (await allTransactions(client)).filter((row) =>
    expected.some((leg) => transactionKey(leg.id) === transactionKey(row.id)),
  );
  if (persisted.length) {
    if (!expected.every((leg) => persisted.some((row) => sameTransaction(row, leg))))
      throw new MoneyIoError(412);
    return persisted;
  }
  return store.transfer(key, from.id, to.id, date, { amount, currency: from.currency });
}

/** Remove absent optional fields rather than persisting an undefined value. */
export function categorised<T extends { category?: string }>(
  row: T,
  category: string | undefined,
): T {
  const result = { ...row };
  if (category === undefined) delete result.category;
  else result.category = category;
  return result;
}
