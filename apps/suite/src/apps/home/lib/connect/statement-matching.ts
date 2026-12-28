// AUTHORED-BY Claude Opus 5.6
/**
 * Which transactions of a statement Money already has. Money's own importer drops a row that
 * looks like an earlier row of the same file, so two coffees at the same price on one day became
 * one. Here a file's own rows are never compared with each other: with N alike in the file and M
 * alike in Money, N - M are new. A bank's own id settles it where both sides have one.
 */
import type { Transaction } from "@jeswr/solid-money";
import { type MoneyClient, storeOf } from "@/apps/money/lib/data/container";
import { allTransactions } from "@/apps/money/lib/data/ledger";
import {
  type ImportedTransaction,
  importOfx,
  parseAmount,
  parseCsv,
} from "@/apps/money/lib/import";

/** Our own CSV with the bank's ids; the date heading may carry an account mark. */
const WITH_REFERENCES = /^Date(?: \([a-f0-9]+\))?,Description,Amount,Reference\n/;
/** A pending payment can move by a few days when it settles. An id reused later is another payment. */
const SAME_PAYMENT_DAYS = 3;

export interface IncomingRow {
  readonly row: ImportedTransaction;
  readonly reference?: string | undefined;
  /** The day an earlier version of Connect gave this row. */
  readonly earlierDay?: string | undefined;
}
/** What a stored statement says about one of its rows. */
interface Reference {
  readonly id: string;
  /** The bank's number for the account; OFX only. */
  readonly bankAccount?: string | undefined;
}
interface Known {
  readonly stored: Transaction;
  readonly reference: string | undefined;
  readonly bankAccount: string | undefined;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const day = (value: string) => Date.parse(`${value.slice(0, 10)}T00:00:00Z`) / DAY_MS;
const words = (description: string) =>
  description.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const LOST = "\uFFFD";
/** Money once read every file as UTF-8 and stored "Caf\uFFFD" for "Café". */
const folded = (text: string) => text.replace(/[^\p{ASCII}]+/gu, LOST);
function sameWords(left: string, right: string): boolean {
  const [a, b] = [words(left), words(right)];
  return a === b || ((a.includes(LOST) || b.includes(LOST)) && folded(a) === folded(b));
}
/** Whether two names of a payment have a word in common; numbers alone are not one. */
function sharesWord(left: string, right: string): boolean {
  const parts = (name: string) => words(name).match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  const known = new Set(parts(left).filter((part) => /\p{L}/u.test(part)));
  return parts(right).some((part) => known.has(part));
}
/** Groups candidates only; `sameWords` still has to agree. */
const alike = (date: string, amount: string, description: string) =>
  JSON.stringify([date.slice(0, 10), parseAmount(amount), folded(words(description))]);

/** For each row of a file, whether the account already has it. */
export async function alreadyStored(
  client: MoneyClient,
  account: string,
  currency: string,
  format: "csv" | "ofx",
  incoming: readonly IncomingRow[],
  /** What else a payment is called, such as before a person gave it another name. */
  otherNames: (row: Transaction) => readonly string[] = () => [],
): Promise<boolean[]> {
  const stored = (await allTransactions(client)).filter(
    (row) => row.account === account && row.currency === currency,
  );
  const counts = new Map<string, number>();
  for (const { reference } of incoming)
    if (reference) counts.set(reference, (counts.get(reference) ?? 0) + 1);
  // An "id" that repeats inside one file is not one.
  const idOf = ({ reference }: IncomingRow) =>
    reference && counts.get(reference) === 1 ? reference : undefined;
  const references = incoming.some(idOf) ? await storedReferences(client, stored) : undefined;
  const left = new Set<Known>(
    stored.map((row) => {
      const reference = references?.get(row.id);
      return { stored: row, reference: reference?.id, bankAccount: reference?.bankAccount };
    }),
  );
  const found = incoming.map(() => false);
  /** The bank gave one payment of this account two ids, so its ids say nothing about names. */
  let renumbered = false;
  const take = (index: number, known: Known | undefined) => {
    if (!known) return;
    left.delete(known);
    found[index] = true;
    const { row, reference } = incoming[index] as IncomingRow;
    if (known.bankAccount && known.bankAccount === row.accountId && known.reference !== reference)
      renumbered = true;
  };

  const byReference = new Map<string, Known[]>();
  for (const known of left)
    if (known.reference)
      byReference.set(known.reference, [...(byReference.get(known.reference) ?? []), known]);
  for (const [index, one] of incoming.entries()) {
    const id = idOf(one);
    if (!id) continue;
    // Some banks number OFX rows afresh in every download, so there an id can come back for
    // another payment of the same amount in the same days. It has to look the same as well.
    const renumbers = (known: Known) =>
      format === "ofx" || !!known.stored.derivedFrom?.endsWith(".ofx");
    take(
      index,
      byReference
        .get(id)
        ?.find(
          (known) =>
            left.has(known) &&
            parseAmount(known.stored.amount) === parseAmount(one.row.amount) &&
            (!renumbers(known) || sameWords(known.stored.description, one.row.description)) &&
            Math.abs(day(known.stored.postingTime) - day(one.row.date)) <= SAME_PAYMENT_DAYS,
        ),
    );
  }

  const byLooks = new Map<string, Known[]>();
  const lookFor = (known: Known, name: string) => {
    const key = alike(known.stored.postingTime, known.stored.amount, name);
    byLooks.set(key, [...(byLooks.get(key) ?? []), known]);
  };
  // One that is called this now goes before one that was.
  for (const known of left) lookFor(known, known.stored.description);
  for (const known of left) for (const name of otherNames(known.stored)) lookFor(known, name);
  const match = (index: number, one: IncomingRow, date: string) => {
    const id = idOf(one);
    take(
      index,
      byLooks.get(alike(date, one.row.amount, one.row.description))?.find(
        (known) =>
          left.has(known) &&
          [known.stored.description, ...otherNames(known.stored)].some((name) =>
            sameWords(name, one.row.description),
          ) &&
          // Two CSV ids that differ are two payments. Some banks number OFX rows afresh in
          // every download, so there a different id says nothing.
          !(format === "csv" && id && known.reference && known.reference !== id),
      ),
    );
  };
  for (const [index, one] of incoming.entries()) if (!found[index]) match(index, one, one.row.date);
  for (const [index, one] of incoming.entries())
    if (!found[index] && one.earlierDay) match(index, one, one.earlierDay);

  // What is left may be a payment that the bank has since given another name. Both files have to
  // be for one bank account, with ids that the bank keeps. The new one also has to cover the day
  // of the stored payment without listing it: were they two payments, it would list both. When
  // another new row could be the stored payment too, the bank may have numbered its rows afresh,
  // so then the names have to settle it. Adding a payment twice is easier to put right.
  const days = incoming.map(({ row }) => day(row.date));
  const from = days.reduce((first, one) => Math.min(first, one), Number.POSITIVE_INFINITY);
  const to = days.reduce((last, one) => Math.max(last, one), Number.NEGATIVE_INFINITY);
  const unmatched = incoming.filter((_, index) => !found[index]).map(({ row }) => row);
  if (format === "ofx" && !renumbered)
    for (const [index, one] of incoming.entries()) {
      const id = idOf(one);
      if (found[index] || !id || !one.row.accountId) continue;
      const [known, another] = byReference.get(id) ?? [];
      if (!known || another || !left.has(known)) continue;
      const posted = day(known.stored.postingTime);
      if (
        known.bankAccount === one.row.accountId &&
        parseAmount(known.stored.amount) === parseAmount(one.row.amount) &&
        Math.abs(posted - day(one.row.date)) <= SAME_PAYMENT_DAYS &&
        from <= posted &&
        posted <= to &&
        clearlyRenamed(known.stored, one.row, unmatched)
      )
        take(index, known);
    }
  return found;
}

/** Whether a row, rather than another one that the account does not have, is a stored payment. */
function clearlyRenamed(
  stored: Transaction,
  row: ImportedTransaction,
  unmatched: readonly ImportedTransaction[],
): boolean {
  const others = unmatched.filter(
    (other) =>
      other !== row &&
      parseAmount(other.amount) === parseAmount(stored.amount) &&
      Math.abs(day(other.date) - day(stored.postingTime)) <= SAME_PAYMENT_DAYS,
  );
  return (
    !others.length ||
    (sharesWord(stored.description, row.description) &&
      !others.some(({ description }) => sharesWord(stored.description, description)))
  );
}

/** The bank's ids of stored transactions, from the statements they were read from. */
async function storedReferences(client: MoneyClient, stored: readonly Transaction[]) {
  const root = storeOf(client).resolve("statements/");
  const sources = new Map<string, Transaction[]>();
  for (const row of stored)
    if (row.derivedFrom?.startsWith(root))
      sources.set(row.derivedFrom, [...(sources.get(row.derivedFrom) ?? []), row]);
  const references = new Map<string, Reference>();
  for (const [source, rows] of sources) {
    const ids = await sourceReferences(client, source);
    // Money ends an imported transaction's address with its place in the statement.
    for (const { id } of rows) {
      const reference = ids[Number(id.slice(id.lastIndexOf("-") + 1))];
      if (reference) references.set(id, reference);
    }
  }
  return references;
}

async function sourceReferences(
  client: MoneyClient,
  source: string,
): Promise<readonly (Reference | undefined)[]> {
  const response = await client.fetch(source, { redirect: "error" });
  // Without the original there are no ids; the transactions are still compared by their looks.
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`The statement could not be read (${response.status}).`);
  const text = await response.text();
  try {
    if (source.endsWith(".ofx"))
      return importOfx(text).map(({ externalId, accountId }) =>
        externalId ? { id: externalId, bankAccount: accountId } : undefined,
      );
    return WITH_REFERENCES.test(text)
      ? parseCsv(text, ",")
          .slice(1)
          .map(([, , , id]) => (id ? { id } : undefined))
      : [];
  } catch {
    return [];
  }
}
