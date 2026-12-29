// AUTHORED-BY Claude Opus 5.6
import { MoneyDocument, putTransaction, type Transaction } from "@jeswr/solid-money";
import { MoneyIoError } from "../model";
import { takeTransaction } from "../model/record";
import { type MoneyClient, storeOf } from "./container";
import { readImportPlan } from "./import";
import {
  allTransactions,
  documentOf,
  isStoredTransfer,
  sameTransaction,
  transactionKey,
} from "./ledger";

/** What `commitImport` made, which is all that Undo needs. */
export interface FinishedImport {
  /** The saved statement's address. */
  readonly source: string;
  readonly transactions: readonly Transaction[];
}
export interface UndoneImport {
  readonly removed: number;
  /** Transactions that were changed after the import, and so are still there. */
  readonly kept: number;
}

/** How many statements a record has when only the import has written it. */
function importedSize(row: Transaction): number {
  const document = new MoneyDocument();
  putTransaction(document, row);
  return document.dataset.size;
}

/**
 * Takes back one import: only the transactions it added, and of those only the ones that are
 * still as it saved them. One conditional write for each month; a second try after a failure
 * does the rest. When nothing is left, the statement and the record of its import go too, so
 * the same file can be imported again, into another account for instance.
 */
export async function undoImport(
  client: MoneyClient,
  { source, transactions }: FinishedImport,
): Promise<UndoneImport> {
  const store = storeOf(client);
  const months = new Map<string, Transaction[]>();
  for (const row of transactions) {
    const url = documentOf(row.id);
    months.set(url, [...(months.get(url) ?? []), row]);
  }
  let removed = 0;
  for (const [url, rows] of months) {
    const { document, condition } = await store.read(url);
    const before = removed;
    for (const row of rows) {
      const current = document.transactions().find(({ id }) => id === row.id);
      if (!current || !sameTransaction(current, row) || isStoredTransfer(document, row.id))
        continue;
      const taken = new MoneyDocument();
      takeTransaction(document, row.id, taken);
      if (taken.dataset.size === importedSize(row)) removed += 1;
      // Another app has added something to it.
      else for (const quad of taken.dataset) document.dataset.add(quad);
    }
    if (removed > before) await store.write(url, document, condition);
  }
  // A changed transaction can be in another month by now, where it keeps the end of its address.
  const left = new Set((await allTransactions(client)).map(({ id }) => transactionKey(id)));
  const kept = transactions.filter(({ id }) => left.has(transactionKey(id))).length;
  if (!kept) await forgetStatement(client, source);
  return { removed, kept };
}

/** The statement goes first: while the import's record is there, a second try can finish this. */
async function forgetStatement(client: MoneyClient, source: string): Promise<void> {
  const key = source.slice(source.lastIndexOf("/") + 1, source.lastIndexOf("."));
  const { journal, response, previous } = await readImportPlan(client, key);
  if (!previous) return;
  const etag = response.headers.get("etag");
  await remove(client, source);
  await remove(client, journal, etag);
}
async function remove(client: MoneyClient, url: string, etag?: string | null): Promise<void> {
  const response = await client.fetch(url, {
    method: "DELETE",
    redirect: "error",
    ...(etag && { headers: { "if-match": etag } }),
  });
  if (!response.ok && response.status !== 404) throw new MoneyIoError(response.status);
}
