// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import type { ImportedTransaction } from "./types";
import { parseAmount, parseDate } from "./values";

function tuple(transaction: ImportedTransaction): string {
  return JSON.stringify([
    parseDate(transaction.date, "YYYY-MM-DD"),
    parseAmount(transaction.amount),
    transaction.description.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase(),
  ]);
}

/** Stable non-cryptographic FNV-1a hash of the canonical date/amount/description tuple. */
export function transactionHash(transaction: ImportedTransaction): string {
  let hash = 0x811c9dc5;
  for (const char of tuple(transaction))
    hash = Math.imul(hash ^ (char.codePointAt(0) as number), 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * A payment that is there already. A note under the statement's text gives it a second reading,
 * and a payee that was given another name since is still what the bank called it, a third.
 */
export interface ExistingTransaction extends ImportedTransaction {
  readonly title?: string;
  readonly original?: string | undefined;
}
/**
 * Compare one account/currency at a time. Each existing payment accounts for one incoming row, so
 * of three equal rows with two already there, the last is new. Equal rows of one file are all kept.
 */
export function detectDuplicates(
  incoming: readonly ImportedTransaction[],
  existing: readonly ExistingTransaction[] = [],
): { unique: ImportedTransaction[]; duplicates: ImportedTransaction[] } {
  const matched = new Set<number>();
  const taken = new Set<ExistingTransaction>();
  // Whole descriptions first: a row that names just the title could use up another's only match.
  for (const read of [
    (row: ExistingTransaction) => row,
    ({ title, ...row }: ExistingTransaction) => title && { ...row, description: title },
    ({ original, ...row }: ExistingTransaction) => original && { ...row, description: original },
  ]) {
    const known = new Map<string, ExistingTransaction[]>();
    for (const row of existing) {
      const reading = taken.has(row) ? undefined : read(row);
      if (!reading) continue;
      const key = tuple(reading);
      known.set(key, [...(known.get(key) ?? []), row]);
    }
    for (const [index, row] of incoming.entries()) {
      const match = matched.has(index) ? undefined : known.get(tuple(row))?.pop();
      if (!match) continue;
      matched.add(index);
      taken.add(match);
    }
  }
  return {
    unique: incoming.filter((_, index) => !matched.has(index)),
    duplicates: incoming.filter((_, index) => matched.has(index)),
  };
}
