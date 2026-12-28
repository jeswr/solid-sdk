// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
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
  refileParts,
  runningBalance,
  serialiseMoney,
  type Transaction,
  V,
  validateTransaction,
} from "@jeswr/solid-money";
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import { readNumber } from "@/lib/amounts";
import {
  carryTransactions,
  MoneyIoError,
  type MoneyStore,
  missingFrom,
  takeTransaction,
} from "../model";
import { minorUnits, parseMoney } from "../reports";
import type { AccountSummary } from "./accounts";
import { loadCategories, usesCategory, withCategoryLinks } from "./categories";
import { type MoneyClient, storeOf } from "./container";
import { titleOf } from "./figures";
import { assertImportDeletionAllowed } from "./import";
import { outcomeOf, reconcileMutation } from "./mutations";
import { aboutToMove, type MovedTransaction } from "./refiled";
import { isIn, isSplit, portionsOf, sameParts } from "./splits";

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
  const months = [...container.contains]
    .map((member) => store.resolve(member.value))
    .filter((url) => /\/transactions\/\d{4}-\d{2}\.ttl$/.test(url));
  const read = await Promise.all(months.map((url) => store.read(url)));
  return read.flatMap(({ document }) => document.transactions());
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
/**
 * "12" finds 12.00 to 12.99, and "12.50" just that, whichever way the money went, also as one of
 * the parts of a payment.
 */
function hasAmount(row: Transaction, filters: LedgerFilters, query: string) {
  const sizes = [row, ...(row.parts ?? [])].map(({ amount }) =>
    parseAmount(amount.replace("-", "")),
  );
  return amountsIn(filters, query, row.currency).some((typed) => {
    const sought = typed.replace("-", "");
    return sizes.some((size) =>
      sought.includes(".") ? compareAmounts(sought, size) === 0 : size.split(".")[0] === sought,
    );
  });
}
/**
 * Whether a row passes the filters; a category includes the ones under it. One of its parts in
 * the category is enough.
 */
export function matchesFilters(
  row: Transaction,
  filters: LedgerFilters,
  categories: readonly Category[] = [],
) {
  if (filters.category) {
    const { category } = filters;
    if (
      (category === "uncategorised" || category === "unassigned") &&
      (row.debitAccount || row.creditAccount)
    )
      return false;
    if (!portionsOf(row).some((part) => isIn(part.category, category, categories))) return false;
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
/** Shown when something new would go into an account that this device still had as open. */
export const CLOSED_ELSEWHERE =
  "This account was closed on another device. Choose another account, or reopen it first.";
/** Reads the accounts again before something goes into them: a closed one is in no current total. */
export async function assertAccountsOpen(client: MoneyClient, ids: readonly string[]) {
  const store = storeOf(client);
  for (const id of new Set(ids)) {
    const { document } = await store.read(documentOf(id));
    if (document.accounts().some((row) => row.id === id && row.closed))
      throw new Error(CLOSED_ELSEWHERE);
  }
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
  await assertAccountsOpen(client, [value.account]);
  const shard = await store.read(`transactions/${monthKey(value.postingTime)}.ttl`);
  if (shard.document.transactions().some((existing) => existing.id === row.id))
    throw new Error("This transaction already exists");
  putTransaction(shard.document, row);
  await store.write(shard.url, shard.document, shard.condition);
  return row;
}
/** The same statements under labels of their own, so that they can go into another document. */
export const relabelled = async (document: MoneyDocument, url: string) =>
  parseMoneyDocument(await serialiseMoney(document), url);
function copyOf(document: MoneyDocument) {
  const copy = new MoneyDocument();
  for (const quad of document.dataset) copy.dataset.add(quad);
  return copy;
}
/**
 * Before an old copy goes, what was said about it after it had been copied: an earlier try may
 * have stopped in between, and another app written since. `removed` is that old copy and `put`
 * writes the edit. Adds it to `destination`, and returns what tells whether a document has it all.
 */
export async function carryLater(
  removed: MoneyDocument,
  url: string,
  ids: ReadonlyMap<string, string>,
  destination: MoneyDocument,
  put: (document: MoneyDocument) => void,
) {
  const copy = new MoneyDocument();
  carryTransactions(await relabelled(removed, url), ids, copy);
  put(copy);
  const expected = await relabelled(copy, url);
  const missing = missingFrom(destination, expected);
  // Two amounts for one record would make it unreadable.
  if (missing.some(({ predicate }) => predicate.value === V.amountNode))
    throw new MoneyIoError(412);
  for (const quad of missing) destination.dataset.add(quad);
  return {
    added: missing.length > 0,
    isIn: (document: MoneyDocument) => missingFrom(document, expected).length === 0,
  };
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
  if (current && current.account !== value.account)
    await assertAccountsOpen(client, [value.account]);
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
    const isSaved = (loaded: typeof destination) =>
      loaded.document.transactions().some((row) => sameTransaction(row, moved));
    if (current && isSaved(destination)) {
      const removed = new MoneyDocument();
      takeTransaction(copyOf(source.document), current.id, removed);
      const { added } = await carryLater(
        removed,
        source.url,
        new Map([[current.id, moved.id]]),
        destination.document,
        (document) => putTransaction(document, moved),
      );
      if (added) await store.write(destination.url, destination.document, destination.condition);
    }
    await reconcileMutation(
      destination,
      isSaved,
      async () => {
        if (!current || destination.document.transactions().some((row) => row.id === moved.id))
          throw new MoneyIoError(412);
        // Everything stored about it goes along, also what other apps said, and then the edit.
        const removed = new MoneyDocument();
        takeTransaction(copyOf(source.document), current.id, removed);
        carryTransactions(
          await relabelled(removed, source.url),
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
    (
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
    ).every((key) => left[key] === right[key]) && sameParts(left, right)
  );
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
export const SPLITS_IN_SELECTION =
  "A split payment is filed by its parts. Exclude it from your selection, or open it to change them.";
/**
 * Files whole payments under a category; a split one is refused, as its parts would be lost.
 *
 * With `from`, moves all that is under that category instead: also the parts of split payments,
 * and transfers. A category says nothing about a transfer, but one that is kept for it, by another
 * app say, would hold on to a category that is going away.
 */
export async function bulkCategorise(
  client: MoneyClient,
  ids: readonly string[],
  category?: string,
  from?: string,
  moving?: (moved: MovedTransaction) => void,
) {
  const rows = (await allTransactions(client)).filter((row) => ids.includes(row.id));
  if (rows.length !== new Set(ids).size) throw new Error("A selected transaction no longer exists");
  const refused = (row: Transaction) =>
    from === undefined && (Boolean(row.debitAccount || row.creditAccount) || isSplit(row));
  if (rows.some((row) => refused(row) && isSplit(row))) throw new Error(SPLITS_IN_SELECTION);
  if (rows.some(refused)) throw new Error(TRANSFERS_IN_SELECTION);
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
    if (from === undefined && group.some((row) => isStoredTransfer(loaded.document, row.id)))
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
              !refused(latest) &&
              (isSplit(latest)
                ? !usesCategory(withCategoryLinks(value.document, latest), from as string)
                : latest.category === category),
          ),
        );
      },
      async () => {
        const current = loaded.document.transactions();
        for (const row of group) {
          const latest = current.find((value) => value.id === row.id);
          if (!latest || refused(latest) || !isTransactionWritable(latest))
            throw new MoneyIoError(412);
          if (from !== undefined) {
            moving?.(aboutToMove(loaded.document, row.id, from, category));
            refileParts(loaded.document, row.id, from, category);
          }
          if (isSplit(latest) && latest.category !== from) continue;
          const { types } = loaded.document.node(row.id);
          // The model writes no single side of a transfer, but only the category changes here.
          const transfer = types.has(V.transferClass);
          if (transfer) types.delete(V.transferClass);
          putTransaction(loaded.document, categorised(latest, category));
          if (transfer) types.add(V.transferClass);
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
  /** From `copiesOf`. */
  readonly copies?: readonly string[];
  /** The IDs of both sides of each transfer: one never comes back without the other. */
  readonly pairs?: readonly (readonly string[])[];
}
export interface DeletedTransaction {
  readonly row: Transaction;
  readonly turtle: string;
  readonly copies?: readonly string[];
}
/**
 * Other records whose address ends like that of one about to go: the second copy that a stopped
 * move leaves, or another app's own way of naming. Undo must know that they didn't take its place.
 */
export async function copiesOf(client: MoneyClient, rows: readonly Transaction[]) {
  const going = new Set(rows.map(({ id }) => id));
  const keys = new Set(rows.map(({ id }) => transactionKey(id)));
  try {
    return (await allTransactions(client))
      .map(({ id }) => id)
      .filter((id) => keys.has(transactionKey(id)) && !going.has(id));
  } catch {
    // A month that can't be read stops no deletion; Undo then refuses where it isn't sure.
    return [];
  }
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
  const removed = new MoneyDocument();
  takeTransaction(copyOf(loaded.document), row.id, removed);
  const deleted = {
    row: current,
    turtle: await serialiseMoney(removed),
    copies: await copiesOf(client, [current]),
  };
  const outcome = await outcomeOf(
    () => deleteAtVersion(client, row, loaded),
    () => storeOf(client).read(loaded.url),
    ({ document }) => !document.transactions().some((value) => value.id === row.id),
  );
  if (outcome.state === "undone") throw outcome.cause;
  if (outcome.state === "unknown")
    throw new PartlyDeletedError(
      [{ rows: [current], ...deleted }],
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
export class PartlyDeletedError<T = DeletedRecords[]> extends Error {
  constructor(
    readonly deleted: T,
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
/** What can't be brought back at all, so trying again is of no use. */
export class ReplacedError extends Error {}
/** Puts a deleted transaction back with all that was stored about it, under the same ID. */
export const restoreTransaction = (
  client: MoneyClient,
  deleted: DeletedTransaction,
): Promise<void> => restoreRecords(client, [{ rows: [deleted.row], ...deleted }]);
/** The IDs of those of `rows` that a document holds as they were in `stored`. */
function backIn(document: MoneyDocument, stored: MoneyDocument, rows: readonly Transaction[]) {
  const items = new Map(document.listTransactions().items.map((item) => [item.id, item]));
  return rows
    .filter((row) => {
      const now = items.get(row.id);
      return (
        now &&
        sameTransaction(now, row) &&
        [...stored.dataset.match(DataFactory.namedNode(row.id))].every(
          (quad) => quad.object.termType === "BlankNode" || document.dataset.has(quad),
        )
      );
    })
    .map(({ id }) => id);
}
/**
 * Puts deleted records back, one write for each document. A second try skips what is back. What
 * something else has replaced stays away, with the other side of a transfer; once the rest is
 * back, a `ReplacedError` names it. A blank node that a record still there also points at comes
 * back as a copy.
 */
export async function restoreRecords(
  client: MoneyClient,
  parts: readonly DeletedRecords[],
  partly = PARTLY_RESTORED,
): Promise<void> {
  const store = storeOf(client);
  const months: {
    rows: readonly Transaction[];
    stored: MoneyDocument;
    loaded: Awaited<ReturnType<MoneyStore["read"]>>;
  }[] = [];
  const back = new Set<string>();
  for (const { rows, turtle } of parts) {
    const url = documentOf((rows[0] as Transaction).id);
    // Parsing gives its blank nodes labels of their own, so they can't meet others in the month.
    const stored = await parseMoneyDocument(turtle, url);
    const loaded = await store.read(url);
    for (const id of backIn(loaded.document, stored, rows)) back.add(id);
    months.push({ rows, stored, loaded });
  }
  const away = months.flatMap(({ rows }) => rows).filter(({ id }) => !back.has(id));
  if (!away.length) return;
  // A move keeps the key, so look in every month, but not at what was there already or is
  // brought back here itself.
  const known = new Set(
    parts.flatMap(({ rows, copies = [] }) => [...rows.map(({ id }) => id), ...copies]),
  );
  const used = new Set(
    (await allTransactions(client)).flatMap(({ id }) => (known.has(id) ? [] : transactionKey(id))),
  );
  const lost = new Set<string>();
  for (const { rows, loaded } of months)
    for (const { id } of rows)
      if (
        !back.has(id) &&
        (used.has(transactionKey(id)) ||
          // An older layout can leave the ID in use as another record's amount: no reuse of it.
          [...loaded.document.node(id).types].some((type) => type !== V.amountClass))
      )
        lost.add(id);
  const restored = ({ rows, stored, loaded }: (typeof months)[number]) => {
    const rest = copyOf(stored);
    for (const { id } of rows)
      if (back.has(id) || lost.has(id)) takeTransaction(rest, id, new MoneyDocument());
    const document = copyOf(loaded.document);
    for (const quad of rest.dataset) document.dataset.add(quad);
    return document;
  };
  const ready = () => {
    for (const pair of parts.flatMap(({ pairs = [] }) => pairs))
      if (pair.some((id) => lost.has(id)))
        for (const { id } of away) if (pair.includes(id)) lost.add(id);
    return months.map((month) => ({ ...month, document: restored(month) }));
  };
  let plan = ready();
  for (let size = -1; size !== lost.size; ) {
    size = lost.size;
    // Never save a mixture of a record and statements made about its ID since.
    for (const { rows, stored, document } of plan) {
      const whole = new Set(backIn(document, stored, rows));
      for (const { id } of rows) if (!whole.has(id)) lost.add(id);
    }
    if (lost.size > size) plan = ready();
  }
  const isWanted = ({ id }: Transaction) => !lost.has(id);
  const writes = plan.filter(({ rows }) => rows.some((row) => isWanted(row) && !back.has(row.id)));
  for (const [index, { rows, stored, loaded, document }] of writes.entries()) {
    const wanted = rows.filter(isWanted);
    try {
      await saveDocument(
        store,
        { ...loaded, document },
        (now) => backIn(now, stored, wanted).length === wanted.length,
      );
    } catch (cause) {
      if (index || back.size) throw new Error(partly, { cause });
      throw cause;
    }
  }
  const gone = away.filter((row) => !isWanted(row));
  if (!gone.length) return;
  if (gone.length === away.length && !back.size) throw new ReplacedError(TRANSACTION_REPLACED);
  const others = gone.length - 1;
  throw new ReplacedError(
    `“${titleOf(gone[0] as Transaction)}”${others ? ` and ${others.toLocaleString()} more` : ""} can't be brought back, because something else has been saved in ${others ? "their" : "its"} place. The rest are back.`,
  );
}
/** Saves a changed document over the version it was read at; a lost answer is looked up. */
export async function saveDocument(
  store: MoneyStore,
  loaded: Awaited<ReturnType<MoneyStore["read"]>>,
  isDone: (document: MoneyDocument) => boolean,
): Promise<void> {
  await reconcileMutation(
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
  await assertAccountsOpen(client, [from.id, to.id]);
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
