// AUTHORED-BY Claude Opus 5.6
/**
 * Transfers from older apps that don't say which accounts they were between. Each is one record
 * in one account, so nothing here guesses: the person names the other account, and either points
 * at the payment there or asks for one to be added.
 */
import {
  addAmounts,
  compareAmounts,
  isTransactionWritable,
  type MoneyDocument,
  putTransaction,
  type Transaction,
  V,
} from "@jeswr/solid-money";
import { MoneyIoError } from "../model";
import { type MoneyClient, storeOf } from "./container";
import { daysBetween, isTransfer } from "./figures";
import {
  assertAccountsOpen,
  documentOf,
  isStoredTransfer,
  sameTransaction,
  saveDocument,
} from "./ledger";
import { outcomeOf } from "./mutations";
import { isSplit } from "./splits";
import { findTransfer, holds, openDocuments, relink, setSides } from "./transfers";

const HALF_NAMED =
  "Only one side of this transfer was saved. Save again to finish; until then the two aren't linked.";
/** The IDs of a document's transfers that name neither account. */
export const unnamedTransfers = (
  document: MoneyDocument,
  rows: readonly Transaction[] = document.transactions(),
): string[] =>
  rows
    .filter(
      (row) => !isTransfer(row) && isTransactionWritable(row) && isStoredTransfer(document, row.id),
    )
    .map(({ id }) => id);

const isOut = (row: Transaction) => row.amount.startsWith("-");
const named = (row: Transaction, other: string) => ({
  ...row,
  debitAccount: isOut(row) ? row.account : other,
  creditAccount: isOut(row) ? other : row.account,
});
/** Days between the two sides when a bank, not the person, wrote them down. */
const ARRIVES_WITHIN = 7;
/** Payments in `account` that could be the other side: the same amount the other way, days apart. */
export function possibleSides(
  rows: readonly Transaction[],
  row: Transaction,
  account: string,
): Transaction[] {
  const { debitAccount, creditAccount } = named(row, account);
  return rows.filter((other) => {
    if (
      other.account !== account ||
      other.currency !== row.currency ||
      isOut(other) === isOut(row) ||
      !isTransactionWritable(other) ||
      // Money split between categories was spent, not moved.
      isSplit(other) ||
      compareAmounts(addAmounts(other.amount, row.amount), "0") !== 0 ||
      Math.abs(daysBetween(other.postingTime.slice(0, 10), row.postingTime.slice(0, 10))) >
        ARRIVES_WITHIN
    )
      return false;
    if (!isTransfer(other)) return true;
    // One that an unfinished save left waiting for this row.
    const { debit, credit, unclear } = findTransfer(rows, other);
    return (
      other.debitAccount === debitAccount &&
      other.creditAccount === creditAccount &&
      !unclear &&
      !(debit && credit)
    );
  });
}

/** Saves, and asks the pod when the answer was lost: once saved, the row no longer needs naming. */
async function settled<T>(
  write: () => Promise<void>,
  read: () => Promise<T>,
  isDone: (value: T) => boolean,
) {
  const outcome = await outcomeOf(write, read, isDone);
  if (outcome.state !== "done") throw outcome.cause;
}
/**
 * Names the accounts of an old transfer. `other` is the payment at the other side, or the key for
 * one to add there. What other apps said about either stays. The same call again finishes a save
 * that stopped, and adds nothing twice.
 */
export async function nameTransfer(
  client: MoneyClient,
  row: Transaction,
  account: string,
  other: Transaction | string,
): Promise<void> {
  const store = storeOf(client);
  const side = named(row, account);
  if (typeof other !== "string") {
    // The row itself last: until it is saved, it still asks for its accounts.
    const match = { ...other, debitAccount: side.debitAccount, creditAccount: side.creditAccount };
    return settled(
      () => relink(client, [other, row], [match, side], HALF_NAMED),
      () => openDocuments(store, [match.id, side.id]),
      ({ at }) => [match, side].every((now) => holds(at(now.id).document, now)),
    );
  }
  const loaded = await store.read(documentOf(row.id));
  const added: Transaction = {
    id: `${loaded.url}#${other}`,
    account,
    postingTime: row.postingTime,
    amount: isOut(row) ? row.amount.slice(1) : `-${row.amount}`,
    currency: row.currency,
    description: row.description,
    debitAccount: side.debitAccount,
    creditAccount: side.creditAccount,
  };
  const isDone = (document: MoneyDocument) => holds(document, side) && holds(document, added);
  if (isDone(loaded.document)) return;
  if (!isStored(loaded.document, row)) throw new MoneyIoError(412);
  await assertAccountsOpen(client, [account]);
  setSides(loaded.document, side);
  putTransaction(loaded.document, added);
  setSides(loaded.document, added);
  await settled(
    () => saveDocument(store, loaded, isDone),
    () => store.read(loaded.url),
    ({ document }) => isDone(document),
  );
}
const isStored = (document: MoneyDocument, row: Transaction) =>
  unnamedTransfers(document).includes(row.id) &&
  document.transactions().some((stored) => sameTransaction(stored, row));

/** For one that wasn't a transfer after all: it becomes an ordinary payment. */
export async function makePayment(client: MoneyClient, row: Transaction): Promise<void> {
  const store = storeOf(client);
  const loaded = await store.read(documentOf(row.id));
  const isDone = (document: MoneyDocument) =>
    holds(document, row) && !document.node(row.id).types.has(V.transferClass);
  if (isDone(loaded.document)) return;
  if (!isStored(loaded.document, row)) throw new MoneyIoError(412);
  setSides(loaded.document, row);
  await settled(
    () => saveDocument(store, loaded, isDone),
    () => store.read(loaded.url),
    ({ document }) => isDone(document),
  );
}
