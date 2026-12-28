// AUTHORED-BY Claude Opus 5.6
/** Deleting everything a person selected, with what Undo needs to put it back as it was. */
import { MoneyDocument, serialiseMoney, type Transaction } from "@jeswr/solid-money";
import { MoneyIoError, takeTransaction } from "../model";
import { type MoneyClient, storeOf } from "./container";
import { isTransfer, titleOf } from "./figures";
import { assertImportDeletionAllowed, UnfinishedImportError } from "./import";
import {
  allTransactions,
  copiesOf,
  type DeletedRecords,
  documentOf,
  isStoredTransfer,
  PartlyDeletedError,
  sameTransaction,
  saveDocument,
} from "./ledger";
import { outcomeOf } from "./mutations";
import { findTransfer } from "./transfers";

/** What goes together: a payment by itself, or both sides of a transfer. */
export type DeletionItem = readonly Transaction[];
/** Shown when some of the deleted transactions could not be brought back yet. */
export const SOME_RESTORED =
  "Some of these transactions are back, but not all of them yet. Try again to bring back the rest.";
const deselect = (row: Transaction, why: string) =>
  new Error(`“${titleOf(row)}” ${why} Deselect it, then delete the rest.`);

/** Each selected row with the other side of its transfer, as far as `rows` shows one. */
export function deletionItems(
  rows: readonly Transaction[],
  selected: readonly Transaction[],
): DeletionItem[] {
  const taken = new Set<string>();
  const items: DeletionItem[] = [];
  for (const row of selected) {
    if (taken.has(row.id)) continue;
    const { debit, credit } = isTransfer(row)
      ? findTransfer(rows, row)
      : { debit: row, credit: undefined };
    const item = [debit, credit].filter((side) => side !== undefined);
    for (const { id } of item) taken.add(id);
    items.push(item);
  }
  return items;
}

/** One side alone may only go while its other side really isn't stored anywhere. */
async function assertAlone(client: MoneyClient, items: readonly DeletionItem[]) {
  const alone = items.flatMap((item) => (item.length === 1 ? item : [])).filter(isTransfer);
  if (!alone.length) return;
  const all = await allTransactions(client);
  for (const row of alone) {
    const { debit, credit, unclear } = findTransfer(all, row);
    if (unclear)
      throw deselect(row, "is a transfer, and more than one transaction could be its other side.");
    if (debit && credit) throw new MoneyIoError(412);
  }
}

const transactions = (count: number) =>
  `${count.toLocaleString()} ${count === 1 ? "transaction" : "transactions"}`;
/** Says exactly what became of a deletion that stopped, from the records that went. */
function unfinished(
  items: readonly DeletionItem[],
  gone: ReadonlySet<string>,
  unseen: ReadonlySet<string>,
) {
  const count = (test: (item: DeletionItem) => boolean) => items.filter(test).length;
  const went = count((item) => item.every(({ id }) => gone.has(id)));
  const unsure = count((item) => item.some(({ id }) => unseen.has(id)));
  const half = count(
    (item) =>
      item.some(({ id }) => gone.has(id)) &&
      item.some(({ id }) => !gone.has(id) && !unseen.has(id)),
  );
  const message = [
    (went > 0 || !unsure) && `Deleted ${went.toLocaleString()} of ${transactions(items.length)}.`,
    half && "One side of a transfer went too, but not the other.",
    unsure &&
      `The connection dropped, so Money can't tell whether ${unsure.toLocaleString()} ${went ? "more" : `of ${transactions(items.length)}`} ${unsure === 1 ? "was" : "were"} deleted.`,
    items.length > went + half + unsure && "The rest are still there.",
  ];
  return {
    message: message.filter(Boolean).join(" "),
    offer: unsure
      ? "Undo brings back what was deleted"
      : `Undo brings back the ${transactions(went + half)}`,
  };
}

/**
 * Deletes all of `items` with one conditional write for each month. Everything is read and checked
 * first, so what can't be deleted stops it before anything has gone. Returns what `restoreRecords`
 * needs, or nothing when it had all gone already. When a write fails, a `PartlyDeletedError` says
 * how much went and holds that.
 */
export async function deleteTransactions(
  client: MoneyClient,
  items: readonly DeletionItem[],
): Promise<DeletedRecords[] | undefined> {
  const store = storeOf(client);
  await assertAlone(client, items);
  const months = new Map<string, Transaction[]>();
  for (const row of items.flat()) {
    const url = documentOf(row.id);
    months.set(url, [...(months.get(url) ?? []), row]);
  }
  const gone = new Set<string>();
  const statements = new Map<string, Transaction>();
  const steps = [];
  for (const [url, rows] of months) {
    const loaded = await store.read(url);
    const { document } = loaded;
    const stored = new Map(document.transactions().map((row) => [row.id, row]));
    const current: Transaction[] = [];
    for (const row of rows) {
      const now = stored.get(row.id);
      if (!now) {
        gone.add(row.id);
        continue;
      }
      if (!sameTransaction(now, row)) throw new MoneyIoError(412);
      if (isStoredTransfer(document, row.id) && !isTransfer(row))
        throw deselect(row, "is an old transfer that doesn't say which accounts it was between.");
      for (const iri of document.linkIris(row.id, "derivedFrom")) statements.set(iri, row);
      current.push(now);
    }
    if (current.length) steps.push({ loaded, current });
  }
  for (const [iri, row] of statements) {
    try {
      await assertImportDeletionAllowed(client, iri);
    } catch (cause) {
      if (cause instanceof UnfinishedImportError)
        throw deselect(row, "belongs to an import that hasn't finished.");
      throw cause;
    }
  }
  const copies = await copiesOf(client, items.flat());
  const pairs = items.filter((item) => item.length > 1).map((item) => item.map(({ id }) => id));
  const deleted: DeletedRecords[] = [];
  for (const { loaded, current } of steps) {
    const removed = new MoneyDocument();
    for (const { id } of current) takeTransaction(loaded.document, id, removed);
    const part = { rows: current, turtle: await serialiseMoney(removed), copies, pairs };
    const ids = new Set(current.map(({ id }) => id));
    const isGone = (document: MoneyDocument) =>
      !document.transactions().some(({ id }) => ids.has(id));
    const outcome = await outcomeOf(
      () => saveDocument(store, loaded, isGone),
      () => store.read(loaded.url),
      ({ document }) => isGone(document),
    );
    if (outcome.state === "done") {
      for (const id of ids) gone.add(id);
      deleted.push(part);
      continue;
    }
    const unseen = outcome.state === "unknown";
    // Putting back skips what is still there.
    if (unseen) deleted.push(part);
    if (!deleted.length) throw outcome.cause;
    const { message, offer } = unfinished(items, gone, unseen ? ids : new Set());
    throw new PartlyDeletedError(deleted, outcome.cause, message, offer, "Undo");
  }
  return deleted.length ? deleted : undefined;
}
