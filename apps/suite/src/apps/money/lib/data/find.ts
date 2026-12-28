// AUTHORED-BY Claude Opus 5.6
/** What Money suggests while someone types in its search box, from what is loaded already. */
import type { Category, Transaction } from "@jeswr/solid-money";
import type { AccountSummary } from "./accounts";
import { isTransfer, type Merchant, merchants, titleOf } from "./figures";
import { type LedgerFilters, matchesFilters } from "./ledger";

export type Found =
  | { readonly kind: "account"; readonly account: AccountSummary }
  | { readonly kind: "category"; readonly category: Category }
  | { readonly kind: "payee"; readonly payee: Merchant }
  | { readonly kind: "transaction"; readonly row: Transaction };

/** Accents and capitals make no difference to a search. */
const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
const wordsOf = (text: string) => text.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/**
 * How well a name answers what was typed, lowest first: it is the name, its start, the starts of
 * words in it in any order, or somewhere inside it. Nothing when it doesn't.
 */
function rankOf(name: string, typed: string): number | undefined {
  const text = fold(name).trim();
  if (text === typed) return 0;
  if (text.startsWith(typed)) return 1;
  const words = wordsOf(text);
  const sought = wordsOf(typed);
  if (sought.length && sought.every((word) => words.some((own) => own.startsWith(word)))) return 2;
  return text.includes(typed) ? 3 : undefined;
}

/** The name a transaction goes by: a transfer by its accounts, as far as they are known. */
export function nameOfTransaction(row: Transaction, accounts: ReadonlyMap<string, string>): string {
  const [from, to] = [row.debitAccount, row.creditAccount].map((id) => accounts.get(id ?? ""));
  return from && to ? `${from} to ${to}` : titleOf(row);
}

/** Room that is kept for transactions themselves, below the places they are in. */
const TRANSACTIONS = 2;
/**
 * Finds accounts, categories and payees, the best name first, and then the latest transactions
 * that the list itself would show for the same words or amount. Nothing is worked out before the
 * first search, so this can be made again whenever what is loaded changes.
 */
export function finder(
  accounts: readonly AccountSummary[],
  categories: readonly Category[],
  transactions: readonly Transaction[],
): (query: string, limit?: number) => Found[] {
  const names = new Map(accounts.map((account) => [account.id, account.label]));
  let ready: { places: { name: string; found: Found }[]; rows: Transaction[] } | undefined;
  const prepare = () => ({
    places: [
      ...accounts.map((account) => ({
        name: account.label,
        found: { kind: "account", account } as const,
      })),
      ...categories.map((category) => ({
        name: category.label,
        found: { kind: "category", category } as const,
      })),
      // Somebody who was paid once is found by that payment.
      ...merchants(transactions, categories)
        .filter(({ count }) => count > 1)
        .map((payee) => ({ name: payee.name, found: { kind: "payee", payee } as const })),
    ],
    rows: transactions
      // Both sides of a transfer are stored; it is found once.
      .filter(
        (row) =>
          !(
            isTransfer(row) &&
            row.account === row.creditAccount &&
            names.has(row.debitAccount ?? "")
          ),
      )
      .sort((a, b) => b.postingTime.localeCompare(a.postingTime) || b.id.localeCompare(a.id)),
  });
  // The search box asks again whenever it is drawn, with what it asked before.
  let last: { query: string; limit: number; found: Found[] } | undefined;
  return (query, limit = 6) => {
    if (last?.query !== query || last.limit !== limit)
      last = { query, limit, found: search(query, limit) };
    return last.found;
  };
  function search(query: string, limit: number): Found[] {
    const typed = fold(query).trim();
    if (!typed) return [];
    ready ??= prepare();
    const places = ready.places
      .map(({ name, found }) => ({ found, rank: rankOf(name, typed) }))
      .filter((place): place is { found: Found; rank: number } => place.rank !== undefined)
      .sort((a, b) => a.rank - b.rank)
      .map(({ found }) => found);
    const filters: LedgerFilters = { query: query.trim(), accountNames: names };
    const rows: Found[] = [];
    const room = Math.max(TRANSACTIONS, limit - places.length);
    for (const row of ready.rows) {
      if (rows.length === room) break;
      if (
        matchesFilters(row, filters) ||
        rankOf(nameOfTransaction(row, names), typed) !== undefined
      )
        rows.push({ kind: "transaction", row });
    }
    return [...places.slice(0, limit - rows.length), ...rows];
  }
}
