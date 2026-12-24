// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6

import {
  addAmounts,
  type Category,
  compareAmounts,
  DEFAULT_DESCRIPTION,
  isTransactionWritable,
  MoneyDocument,
  createTransfer as modelTransfer,
  monthKey,
  parseAmount,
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
import { readNumber } from "@/lib/amounts";
import { carryTransactions, MoneyIoError, type MoneyStore, takeTransaction } from "../model";
import { minorUnits, parseMoney } from "../reports";
import type { AccountSummary } from "./accounts";
import { loadCategories, resolveCategory } from "./categories";
import { type MoneyClient, storeOf } from "./container";
import { assertImportDeletionAllowed } from "./import";
import { outcomeOf, reconcileMutation } from "./mutations";

/** Shown when a stored record holds links Money could not read; saving would erase them. */
export const READ_ONLY_TRANSACTION =
  "This transaction holds links Money can't read, so changing it here would erase them. Repair the record in the pod first.";
function assertWritable(row: Transaction) {
  if (!isTransactionWritable(row)) throw new Error(READ_ONLY_TRANSACTION);
}
/** Shown when an ordinary edit or delete reaches one side of a transfer. */
export const TRANSFER_LEGS_TOGETHER =
  "This is one side of a transfer, and both sides have to change together. Close it, then open the transfer again.";
/** Shown for an older producer's standalone transfer: nothing says where its other side is. */
export const TRANSFER_WITHOUT_ACCOUNTS =
  "This transfer doesn't say which accounts it was between, so Money can't change it.";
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
      throw new Error(TRANSFER_WITHOUT_ACCOUNTS, { cause });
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
  /** What each account is called, so that a transfer is found by the names its row shows. */
  accountNames?: ReadonlyMap<string, string> | undefined;
}
/** What a search means as an amount in each currency, kept for as long as the filters are. */
const amountsSought = new WeakMap<LedgerFilters, Map<string, readonly string[]>>();
function amountsIn(filters: LedgerFilters, query: string, currency: string): readonly string[] {
  const known = amountsSought.get(filters) ?? new Map<string, readonly string[]>();
  amountsSought.set(filters, known);
  let found = known.get(currency);
  if (!found) {
    let digits: number | undefined;
    try {
      digits = minorUnits(currency);
    } catch {
      // Not a currency Money knows, but its amounts can still be looked for.
    }
    const read = readNumber(query, { currency, ...(digits === undefined ? {} : { digits }) });
    found =
      read.kind === "number"
        ? [read.value]
        : read.kind === "unclear"
          ? [read.whole, read.fraction]
          : [];
    known.set(currency, found);
  }
  return found;
}
/** "12" finds 12.00 to 12.99, and "12.50" just that, whichever way the money went. */
function hasAmount(row: Transaction, filters: LedgerFilters, query: string) {
  const size = parseAmount(row.amount.replace("-", ""));
  return amountsIn(filters, query, row.currency).some((typed) => {
    const sought = typed.replace("-", "");
    return sought.includes(".")
      ? compareAmounts(sought, size) === 0
      : size.split(".")[0] === sought;
  });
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
  const names = [row.debitAccount, row.creditAccount].flatMap(
    (id) => filters.accountNames?.get(id ?? "") ?? [],
  );
  return (
    (!filters.query ||
      `${row.payee ?? ""} ${row.description} ${names.join(" to ")}`
        .toLowerCase()
        .includes(filters.query.toLowerCase()) ||
      hasAmount(row, filters, filters.query)) &&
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
        // Everything stored about it goes along, also what other apps said, and then the edit.
        const everything = new MoneyDocument();
        for (const quad of source.document.dataset) everything.dataset.add(quad);
        const removed = new MoneyDocument();
        takeTransaction(everything, current.id, removed);
        carryTransactions(
          // Read back, so that its blank nodes can't share a label with one already there.
          await parseMoneyDocument(await serialiseMoney(removed), source.url),
          new Map([[current.id, moved.id]]),
          destination.document,
        );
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
/** Whether two readings of a record hold the same values. */
export function sameTransaction(left: Transaction, right: Transaction) {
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
 * Deletes the transaction from the document version whose record we checked. A 412 whose second
 * look shows it gone counts as done: that can't tell our own delete from someone else's, and
 * restoring refuses if the ID was reused.
 */
async function deleteAtVersion(
  client: MoneyClient,
  row: Transaction,
  loaded: Awaited<ReturnType<MoneyStore["read"]>>,
): Promise<void> {
  const store = storeOf(client);
  await reconcileMutation(
    loaded,
    (value) => !value.document.transactions().some((current) => current.id === row.id),
    async () => {
      if (!loaded.document.transactions().some((value) => sameTransaction(value, row)))
        throw new MoneyIoError(412);
      takeTransaction(loaded.document, row.id, new MoneyDocument());
      await store.write(loaded.url, loaded.document, loaded.condition);
    },
    () => store.read(loaded.url),
  );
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
/** Records deleted from one document as they were stored, with all other apps had added. */
export interface DeletedRecords {
  readonly rows: readonly Transaction[];
  readonly turtle: string;
}
export interface DeletedTransaction {
  readonly row: Transaction;
  readonly turtle: string;
}
/** Deletes a transaction, and returns what `restoreTransaction` needs to bring it back. */
export async function deleteTransaction(
  client: MoneyClient,
  row: Transaction,
): Promise<DeletedTransaction | undefined> {
  const loaded = await storeOf(client).read(documentOf(row.id));
  const current = loaded.document.transactions().find((value) => value.id === row.id);
  if (current?.debitAccount || current?.creditAccount) throw new Error(TRANSFER_LEGS_TOGETHER);
  if (isStoredTransfer(loaded.document, row.id)) throw new Error(TRANSFER_WITHOUT_ACCOUNTS);
  if (current) await assertStatementsImported(client, loaded.document, current.id);
  if (!current) return undefined;
  // Kept beforehand: when the answer is lost, this is what Undo needs.
  const before = new MoneyDocument();
  for (const quad of loaded.document.dataset) before.dataset.add(quad);
  const removed = new MoneyDocument();
  takeTransaction(before, row.id, removed);
  const deleted = { row: current, turtle: await serialiseMoney(removed) };
  const outcome = await outcomeOf(
    () => deleteAtVersion(client, row, loaded),
    () => storeOf(client).read(loaded.url),
    ({ document }) => !document.transactions().some((value) => value.id === row.id),
  );
  if (outcome.state === "undone") throw outcome.cause;
  if (outcome.state === "unknown")
    throw new PartlyDeletedError(
      [{ rows: [current], turtle: deleted.turtle }],
      outcome.cause,
      MAYBE_DELETED,
      ...MAYBE_OFFER,
    );
  return deleted;
}
/** Shown when neither the answer to a delete nor the pod itself could be read. */
export const MAYBE_DELETED =
  "The connection dropped, so Money can't tell whether this was deleted.";
export const MAYBE_OFFER = ["If it was deleted, Undo brings it back", "Undo"] as const;
/**
 * A deletion that stopped part-way, or may have. `deleted` brings back all that went or may have
 * gone: restoring skips what is still there. `offer` and `action` are the words of that offer.
 */
export class PartlyDeletedError extends Error {
  constructor(
    readonly deleted: DeletedRecords[],
    cause: unknown,
    message: string,
    readonly offer = "Only part of this was deleted",
    readonly action = "Put it back",
  ) {
    super(message, { cause });
  }
}
/**
 * An unreadable derivedFrom is left out of the listed record: check every stored value, so
 * a row of an unfinished import cannot be deleted because its link was ambiguous.
 */
export async function assertStatementsImported(
  client: MoneyClient,
  document: MoneyDocument,
  id: string,
) {
  for (const derivedFrom of document.linkIris(id, "derivedFrom"))
    await assertImportDeletionAllowed(client, derivedFrom);
}
/** Shown when a deleted transaction's ID now belongs to something else. */
export const TRANSACTION_REPLACED =
  "Something else has been saved in this transaction's place, so it can't be brought back.";
/** Shown when a deletion that spanned two months is only half undone. */
export const PARTLY_RESTORED =
  "One side of this transfer is back, but the other isn't yet. Try again to bring it back too.";
/** Puts a deleted transaction back exactly as it was stored, under the same ID. */
export const restoreTransaction = (
  client: MoneyClient,
  { row, turtle }: DeletedTransaction,
): Promise<void> => restoreRecords(client, [{ rows: [row], turtle }]);
/**
 * Puts deleted records back, one write for each document. Nothing is written unless all of them
 * can come back, and a second try skips the documents that are done.
 */
export async function restoreRecords(
  client: MoneyClient,
  parts: readonly DeletedRecords[],
  partly = PARTLY_RESTORED,
): Promise<void> {
  const store = storeOf(client);
  const writes: (() => Promise<void>)[] = [];
  let used: Set<string> | undefined;
  for (const { rows, turtle } of parts) {
    const url = documentOf((rows[0] as Transaction).id);
    // Parsing gives its blank nodes labels of their own, so they can't meet others in the month.
    const stored = [...(await parseMoneyDocument(turtle, url)).dataset];
    const isBack = (document: MoneyDocument) => {
      const { items } = document.listTransactions();
      return (
        rows.every((row) => items.some((value) => sameTransaction(value, row))) &&
        stored.every(
          (quad) =>
            quad.subject.termType === "BlankNode" ||
            quad.object.termType === "BlankNode" ||
            document.dataset.has(quad),
        )
      );
    };
    const loaded = await store.read(url);
    const { document } = loaded;
    if (isBack(document)) continue;
    used ??= new Set((await allTransactions(client)).map((row) => transactionKey(row.id)));
    // A move keeps the key, so look in every month. An older layout can leave the ID in use as
    // another record's amount, which is no reuse of it.
    const taken = used;
    if (
      rows.some(
        (row) =>
          taken.has(transactionKey(row.id)) ||
          [...document.node(row.id).types].some((type) => type !== V.amountClass),
      )
    )
      throw new Error(TRANSACTION_REPLACED);
    for (const quad of stored) document.dataset.add(quad);
    // Never save a mixture of this record and statements made about its ID since.
    if (!isBack(document)) throw new Error(TRANSACTION_REPLACED);
    writes.push(() => saveDocument(store, loaded, isBack));
  }
  for (const [index, write] of writes.entries()) {
    try {
      await write();
    } catch (cause) {
      if (index || writes.length < parts.length) throw new Error(partly, { cause });
      throw cause;
    }
  }
}
/** Saves a changed document over the version it was read at; a lost answer is looked up. */
export function saveDocument(
  store: MoneyStore,
  loaded: Awaited<ReturnType<MoneyStore["read"]>>,
  isDone: (document: MoneyDocument) => boolean,
): Promise<void> {
  return reconcileMutation(
    loaded,
    (value) => isDone(value.document),
    () => store.write(loaded.url, loaded.document, loaded.condition),
    () => store.read(loaded.url),
    false,
  );
}
/** The document a record is stored in. */
export const documentOf = (id: string) => id.slice(0, id.indexOf("#"));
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
  note = "",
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
  ).map((leg) =>
    note.trim() ? { ...leg, description: `${leg.description}\n${note.trim()}` } : leg,
  );
  const persisted = (await allTransactions(client)).filter((row) =>
    expected.some((leg) => transactionKey(leg.id) === transactionKey(row.id)),
  );
  if (persisted.length) {
    if (!expected.every((leg) => persisted.some((row) => sameTransaction(row, leg))))
      throw new MoneyIoError(412);
    return persisted;
  }
  return store.transfer(
    key,
    from.id,
    to.id,
    date,
    { amount, currency: from.currency },
    expected[0]?.description,
  );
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
