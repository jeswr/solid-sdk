// AUTHORED-BY Claude Opus 5.6
/**
 * Editing and deleting money moved between a person's own accounts. A transfer is stored as two
 * transactions, its sides, that only make sense together. A document is always written once,
 * over the version whose sides were checked, so sides in one month change in one step.
 *
 * Pods have no write across documents. Sides in two months, and a move to another month, take
 * several writes, so those are ordered to be repeatable: every document is read and checked
 * first, a new copy is complete before an old one goes, and each step already done is skipped.
 */
import {
  addAmounts,
  compareAmounts,
  isTransactionWritable,
  MoneyDocument,
  createTransfer as modelTransfer,
  monthKey,
  putTransaction,
  serialiseMoney,
  type Transaction,
  V,
} from "@jeswr/solid-money";
import { carryTransactions, MoneyIoError, type MoneyStore, takeTransaction } from "../model";
import { parseMoney } from "../reports";
import { type MoneyClient, storeOf } from "./container";
import { daysBetween, isTransfer, noteOf, titleOf } from "./figures";
import {
  allTransactions,
  assertAccountsOpen,
  assertStatementsImported,
  carryLater,
  copiesOf,
  type DeletedRecords,
  documentOf,
  MAYBE_DELETED,
  MAYBE_OFFER,
  PartlyDeletedError,
  READ_ONLY_TRANSACTION,
  relabelled,
  sameTransaction,
  saveDocument,
  transactionKey,
} from "./ledger";
import { outcomeOf } from "./mutations";

export { PartlyDeletedError };

const HALF_SAVED =
  "Only one side of this transfer was saved. Save again to finish; until then the two sides don't match.";
const OLD_COPY_LEFT =
  "The transfer was saved in its new month, but the old copy may still be there and counted too. Save again to finish, or delete the copy you don't want.";
const HALF_DELETED =
  "One side of this transfer was deleted, but the other may still be there. If you still see it, open it and delete it to finish.";
const HALF_SEPARATED =
  "Only one of the two sides was changed. Open the one still shown as a transfer to finish.";
/** Shown when the account of a side can't change; the form doesn't offer it either. */
export const ACCOUNT_FIXED =
  "A side that came from a statement, or is stored in another month than the other, keeps its account.";

/* ------------------------------------------------------------------- finding both sides */

export interface TransferSides {
  /** Where the money left. */
  readonly debit?: Transaction | undefined;
  /** Where it arrived. */
  readonly credit?: Transaction | undefined;
  /** True when several transactions could be the missing side. */
  readonly unclear: boolean;
}
/** Days between the two sides when a bank, not the person, wrote them down. */
const ARRIVES_WITHIN = 7;
const day = (row: Transaction) => row.postingTime.slice(0, 10);
const isDebit = (row: Transaction) => row.account === row.debitAccount;
const opposite = (a: Transaction, b: Transaction) =>
  [a, b].every((row) => row.account === (isDebit(row) ? row.debitAccount : row.creditAccount)) &&
  isDebit(a) !== isDebit(b) &&
  a.debitAccount === b.debitAccount &&
  a.creditAccount === b.creditAccount &&
  Math.abs(daysBetween(day(a), day(b))) <= ARRIVES_WITHIN;
const cancelsOut = (a: Transaction, b: Transaction) =>
  a.currency === b.currency && compareAmounts(addAmounts(a.amount, b.amount), "0") === 0;
/** Money's own transfers name their sides after each other. */
function otherKey(row: Transaction) {
  const [, key, side] = /^(.+)-(debit|credit)$/.exec(transactionKey(row.id)) ?? [];
  return key && `${key}-${side === "debit" ? "credit" : "debit"}`;
}
/** One record, though an unfinished move can leave it in two months: then the nearer copy. */
function only(found: readonly Transaction[], row: Transaction) {
  if (new Set(found.map((other) => transactionKey(other.id))).size !== 1) return undefined;
  return (
    found.find((other) => documentOf(other.id) === documentOf(row.id)) ??
    (found.length === 1 ? found[0] : undefined)
  );
}
/** The side that `row` belongs with, where each of the two finds only the other. */
function otherSide(rows: readonly Transaction[], row: Transaction) {
  const transfers = rows.filter(isTransfer);
  const byKey = new Map<string, Transaction[]>();
  for (const other of transfers) {
    const key = transactionKey(other.id);
    byKey.set(key, [...(byKey.get(key) ?? []), other]);
  }
  const named = (one: Transaction) => byKey.get(otherKey(one) ?? "") ?? [];
  const pairOf = (one: Transaction, options: (row: Transaction) => readonly Transaction[]) => {
    const found = options(one);
    const other = only(found, one);
    const back = other && only(options(other), other);
    return {
      other: back?.id === one.id ? other : undefined,
      unclear: other ? !back : found.length > 0,
    };
  };
  if (named(row).length) return pairOf(row, named);
  // Written by another app or paired from statements: the same accounts, close in time. Sides
  // that cancel out come first; a pair left half-changed is what remains.
  const loose = transfers.filter(
    (other) =>
      other.debitAccount === row.debitAccount &&
      other.creditAccount === row.creditAccount &&
      !named(other).length,
  );
  const exact = (one: Transaction) =>
    loose.filter((other) => opposite(one, other) && cancelsOut(one, other));
  const first = pairOf(row, exact);
  if (first.other) return first;
  const rest = loose.filter((one) => !pairOf(one, exact).other);
  return pairOf(row, (one) => rest.filter((other) => opposite(one, other)));
}
/** Both sides of the transfer that `row` is one of, as far as they can be told. */
export function findTransfer(rows: readonly Transaction[], row: Transaction): TransferSides {
  const { other, unclear } = otherSide(rows, row);
  return isDebit(row)
    ? { debit: row, credit: other, unclear }
    : { debit: other, credit: row, unclear };
}

/* ------------------------------------------------------------------------------ editing */

export interface TransferEdit {
  readonly from: { readonly id: string; readonly currency: string };
  readonly to: { readonly id: string; readonly currency: string };
  readonly date: string;
  readonly amount: string;
  readonly note: string;
}
/** The day shown for a transfer: when the money left. */
export const transferDay = day;
export const transferNote = (debit: Transaction, credit: Transaction) =>
  noteOf(debit) || noteOf(credit);
/**
 * Whether each side keeps its account. A bank wrote an imported side down for that account. Sides
 * in two months can't be written in one step, and one saved with new accounts alone would leave
 * nothing to find the other by.
 */
export function fixedAccounts(debit: Transaction, credit: Transaction) {
  const apart = documentOf(debit.id) !== documentOf(credit.id);
  return {
    from: apart || Boolean(debit.derivedFrom),
    to: apart || Boolean(credit.derivedFrom),
  };
}
/** Both sides after an edit, still under their old IDs. What wasn't edited stays as it was. */
export function editedTransfer(
  debit: Transaction,
  credit: Transaction,
  edit: TransferEdit,
): [Transaction, Transaction] {
  const noted = edit.note.trim() !== transferNote(debit, credit);
  const change = (row: Transaction) => ({
    ...row,
    currency: edit.from.currency,
    debitAccount: edit.from.id,
    creditAccount: edit.to.id,
    postingTime: edit.date === transferDay(debit) ? row.postingTime : edit.date,
    description: noted
      ? [titleOf(row), edit.note.trim()].filter(Boolean).join("\n")
      : row.description,
  });
  return [
    { ...change(debit), account: edit.from.id, amount: `-${edit.amount}` },
    { ...change(credit), account: edit.to.id, amount: edit.amount },
  ];
}
/** The documents that hold these IDs, each read once. */
export async function openDocuments(store: MoneyStore, ids: readonly string[]) {
  const documents = new Map<string, Awaited<ReturnType<MoneyStore["read"]>>>();
  for (const url of new Set(ids.map(documentOf))) documents.set(url, await store.read(url));
  const at = (id: string) =>
    documents.get(documentOf(id)) as Awaited<ReturnType<MoneyStore["read"]>>;
  return { documents, at, stored: (id: string) => find(at(id).document, id) };
}
const find = (document: MoneyDocument, id: string) =>
  document.transactions().find((row) => row.id === id);
export const holds = (document: MoneyDocument, row: Transaction) => {
  const stored = find(document, row.id);
  return stored !== undefined && sameTransaction(stored, row);
};
/**
 * Saves both sides of a transfer in place. If either changed since it was opened, nothing is
 * written. Calling it again finishes an edit that stopped part-way. `tried` remembers what each
 * attempt stored: pass the same map again, and the values may differ by then.
 */
export async function updateTransfer(
  client: MoneyClient,
  debit: Transaction,
  credit: Transaction,
  edit: TransferEdit,
  tried: Map<string, Transaction[]> = new Map(),
): Promise<Transaction[]> {
  const sides = [debit, credit];
  parseMoney(edit.from.currency, edit.amount);
  if (edit.from.currency !== edit.to.currency)
    throw new Error("Transfers require accounts with the same currency");
  // The same rules as for a new transfer, checked before the first request.
  modelTransfer(new MoneyDocument(), debit.id, edit.from.id, edit.to.id, edit.date, {
    amount: edit.amount,
    currency: edit.from.currency,
  });
  const fixed = fixedAccounts(debit, credit);
  if ((fixed.from && edit.from.id !== debit.account) || (fixed.to && edit.to.id !== credit.account))
    throw new Error(ACCOUNT_FIXED);
  const store = storeOf(client);
  const goals = editedTransfer(debit, credit, edit).map((row, index) => {
    const old = sides[index] as Transaction;
    const month = monthKey(row.postingTime);
    const id =
      month === monthKey(old.postingTime)
        ? old.id
        : `${store.resolve(`transactions/${month}.ttl`)}#${transactionKey(old.id)}`;
    return { old, next: { ...row, id } };
  });
  const { at, stored } = await openDocuments(store, [
    ...goals.flatMap(({ old, next }) => [old.id, next.id]),
    ...tried.keys(),
  ]);
  /** What an earlier try of this same form stored, which nobody else changed since. */
  const isOurs = (row: Transaction) =>
    (tried.get(row.id) ?? []).some((written) => sameTransaction(row, written));
  const steps = goals.map(({ old, next }) => {
    const key = transactionKey(old.id);
    const copies = [...tried.keys()]
      .filter((id) => id !== old.id && transactionKey(id) === key)
      .flatMap((id) => stored(id) ?? []);
    // Somebody changed a copy this form made, so which one to keep isn't for Money to say.
    if (copies.some((row) => row.id !== next.id && !isOurs(row))) throw new Error(OLD_COPY_LEFT);
    const original = stored(old.id);
    // The original as long as it is there, or else the copy that has taken its place.
    const source = original ?? copies.find(({ id }) => id !== next.id) ?? copies[0];
    const leaving = [...(original ? [original] : []), ...copies].filter(({ id }) => id !== next.id);
    return { old, next, source, leaving };
  });
  const leavingFrom = (url: string) =>
    steps.flatMap(({ leaving }) => leaving.filter(({ id }) => documentOf(id) === url));
  /** Saved already by an earlier try: every side that belongs in the document is there. */
  const isSaved = (url: string) => (document: MoneyDocument) =>
    steps.every(({ next }) => documentOf(next.id) !== url || holds(document, next));
  /** What other apps said about an old copy, for each document that a new one goes to. */
  const later: { url: string; isIn: (document: MoneyDocument) => boolean }[] = [];
  const isDone = (url: string) => (document: MoneyDocument) =>
    isSaved(url)(document) &&
    leavingFrom(url).every(({ id }) => !find(document, id)) &&
    later.every((carried) => carried.url !== url || carried.isIn(document));
  const pending = new Set(
    steps
      .map(({ next }) => documentOf(next.id))
      .filter((url) => !isSaved(url)(at(`${url}#`).document)),
  );
  for (const { old, next, source, leaving } of steps) {
    if ([old, ...(source ? [source] : [])].some((row) => !isTransactionWritable(row)))
      throw new Error(READ_ONLY_TRANSACTION);
    const expected = (row: Transaction) => sameTransaction(row, old) || isOurs(row);
    const taken = at(next.id).document.node(next.id).types.size > 0;
    const there = stored(next.id);
    if (
      !leaving.every(expected) ||
      (pending.has(documentOf(next.id)) &&
        (!source || !expected(source) || (taken && !(there && expected(there)))))
    )
      throw new MoneyIoError(412);
  }
  if (pending.size) {
    const had = [debit.account, credit.account];
    await assertAccountsOpen(
      client,
      [edit.from.id, edit.to.id].filter((id) => !had.includes(id)),
    );
  }
  // Prepare every document before the first write, so a record that can't be written stops it all.
  // Both sides' new addresses, because what an app said about one can name the other.
  const renamed = new Map(steps.map(({ old, next, source }) => [source?.id ?? old.id, next.id]));
  const emptied = new Set(steps.flatMap(({ leaving }) => leaving.map(({ id }) => documentOf(id))));
  const left: { removed: MoneyDocument; url: string; id: string; next: Transaction }[] = [];
  for (const url of emptied) {
    const { document } = at(`${url}#`);
    for (const { next, source, leaving } of steps)
      for (const { id } of leaving.filter((row) => documentOf(row.id) === url)) {
        const removed = new MoneyDocument();
        takeTransaction(document, id, removed);
        if (id !== source?.id || !pending.has(documentOf(next.id))) {
          left.push({ removed, url, id, next });
          continue;
        }
        const destination = at(next.id).document;
        // A copy that an earlier try left there makes way for this one.
        const replaced = new MoneyDocument();
        takeTransaction(destination, next.id, replaced);
        if (replaced.dataset.size)
          left.push({ removed: replaced, url: documentOf(next.id), id: next.id, next });
        carryTransactions(await relabelled(removed, url), renamed, destination);
      }
  }
  for (const { next } of steps.filter(({ next }) => pending.has(documentOf(next.id)))) {
    putSide(at(next.id).document, next);
    tried.set(next.id, [...(tried.get(next.id) ?? []), next]);
  }
  for (const { removed, url, id, next } of left) {
    const to = documentOf(next.id);
    const { added, isIn } = await carryLater(
      removed,
      url,
      new Map([...renamed, [id, next.id]]),
      at(next.id).document,
      (document) => putSide(document, next),
    );
    later.push({ url: to, isIn });
    if (added) pending.add(to);
  }
  // A document that also gives up a copy is written last, once what it held is stored elsewhere.
  const order = [...pending].sort((a, b) => Number(emptied.has(a)) - Number(emptied.has(b)));
  for (const [index, url] of order.entries()) {
    try {
      await saveDocument(store, at(`${url}#`), isDone(url));
    } catch (cause) {
      throw index ? new Error(HALF_SAVED, { cause }) : cause;
    }
  }
  for (const url of [...emptied].filter((one) => !pending.has(one))) {
    try {
      await saveDocument(store, at(`${url}#`), isDone(url));
    } catch (cause) {
      throw new Error(OLD_COPY_LEFT, { cause });
    }
  }
  return steps.map(({ next }) => next);
}

function putSide(document: MoneyDocument, side: Transaction) {
  const { types } = document.node(side.id);
  // The model refuses to write a single side; here both are written.
  types.delete(V.transferClass);
  putTransaction(document, side);
  types.add(V.transferClass);
}

/* ------------------------------------------------------------- deleting and taking apart */

/** One side alone may only be changed while its other side really isn't stored anywhere. */
async function assertAlone(client: MoneyClient, rows: readonly Transaction[]) {
  if (rows.length > 1) return;
  const { debit, credit, unclear } = findTransfer(
    await allTransactions(client),
    rows[0] as Transaction,
  );
  if (unclear || (debit && credit)) throw new MoneyIoError(412);
}
/**
 * Deletes a transfer: both sides, or the one that is left when the other is missing. Returns what
 * `restoreRecords` needs to bring it back, or nothing when it was already gone.
 */
export async function deleteTransfer(
  client: MoneyClient,
  rows: readonly Transaction[],
): Promise<DeletedRecords[] | undefined> {
  const store = storeOf(client);
  const { documents, stored } = await openDocuments(
    store,
    rows.map((row) => row.id),
  );
  if (rows.every((row) => !stored(row.id))) return undefined;
  const own = (url: string) => rows.filter((row) => documentOf(row.id) === url);
  for (const [url, { document }] of documents)
    for (const row of own(url)) {
      if (!holds(document, row)) throw new MoneyIoError(412);
      await assertStatementsImported(client, document, row.id);
    }
  await assertAlone(client, rows);
  const copies = await copiesOf(client, rows);
  const pairs = [rows.map((row) => row.id)];
  const deleted: DeletedRecords[] = [];
  for (const [url, { document }] of documents) {
    const current = own(url).map((row) => stored(row.id) as Transaction);
    const removed = new MoneyDocument();
    for (const row of current) takeTransaction(document, row.id, removed);
    deleted.push({ rows: current, turtle: await serialiseMoney(removed), copies, pairs });
  }
  for (const [index, [url, loaded]] of [...documents].entries()) {
    const isGone = (document: MoneyDocument) => own(url).every((row) => !find(document, row.id));
    // The answer may be all that was lost, and then this side is gone too.
    const outcome = await outcomeOf(
      () => saveDocument(store, loaded, isGone),
      () => store.read(url),
      (now) => isGone(now.document),
    );
    if (outcome.state === "done") continue;
    // Every side, for this one may have gone unseen; putting back skips what is still there.
    if (index) throw new PartlyDeletedError(deleted, outcome.cause, HALF_DELETED);
    if (outcome.state === "unknown")
      throw new PartlyDeletedError(deleted, outcome.cause, MAYBE_DELETED, ...MAYBE_OFFER);
    throw outcome.cause;
  }
  return deleted;
}
/** Sides that all came from statements are payments in their own right, paired afterwards. */
export const canSeparate = (rows: readonly Transaction[]) =>
  rows.every((row) => row.derivedFrom && isTransactionWritable(row));
/** Turns the sides into ordinary transactions, and returns them as they are now. */
export async function separateTransfer(client: MoneyClient, rows: readonly Transaction[]) {
  await assertAlone(client, rows);
  const plain = rows.map(
    ({ debitAccount: _debit, creditAccount: _credit, ...row }): Transaction => row,
  );
  await relink(client, rows, plain);
  return plain;
}
/** Undoes `separateTransfer`. */
export const rejoinTransfer = (
  client: MoneyClient,
  plain: readonly Transaction[],
  rows: readonly Transaction[],
) => relink(client, plain, rows);
/** Stores whether a record is a side of a transfer, and of which; the rest of it stays. */
export function setSides(document: MoneyDocument, row: Transaction) {
  const node = document.node(row.id);
  node.types.add(V.transactionClass);
  if (isTransfer(row)) node.types.add(V.transferClass);
  else node.types.delete(V.transferClass);
  node.debitAccount = row.debitAccount;
  node.creditAccount = row.creditAccount;
}
export async function relink(
  client: MoneyClient,
  before: readonly Transaction[],
  after: readonly Transaction[],
  halfDone = HALF_SEPARATED,
) {
  const store = storeOf(client);
  const { documents } = await openDocuments(
    store,
    before.map((row) => row.id),
  );
  const isDone = (url: string) => (document: MoneyDocument) =>
    after.every((row) => documentOf(row.id) !== url || holds(document, row));
  const pending = [...documents].filter(([url, { document }]) => !isDone(url)(document));
  for (const [url, { document }] of pending)
    if (!before.every((row) => documentOf(row.id) !== url || holds(document, row)))
      throw new MoneyIoError(412);
  for (const [url, { document }] of pending)
    for (const row of after.filter((side) => documentOf(side.id) === url)) setSides(document, row);
  for (const [index, [url, loaded]] of pending.entries()) {
    try {
      await saveDocument(store, loaded, isDone(url));
    } catch (cause) {
      throw index ? new Error(halfDone, { cause }) : cause;
    }
  }
}
