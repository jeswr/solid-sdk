// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/**
 * A payment for several things. It stays one transaction with its full amount, so balances, lists,
 * statements and transfers look at the payment; what asks about categories looks at its parts here.
 */
import {
  addAmounts,
  type Category,
  compareAmounts,
  type Transaction,
  type TransactionPart,
  validateTransaction,
} from "@jeswr/solid-money";
import { resolveCategory } from "./categories";
import { storedMoney } from "./reports";

/** Whether a payment has parts, also ones that don't add up. It is never filed as a whole. */
export const isSplit = (row: Pick<Transaction, "parts" | "brokenParts">) =>
  row.parts !== undefined || row.brokenParts !== undefined;

/**
 * What a payment counts as in each category: its parts, or all of it under its own category. One
 * whose parts don't add up, or can't be counted exactly, counts as a whole, never by wrong parts.
 */
export function portionsOf(row: Transaction): readonly TransactionPart[] {
  const whole = [{ amount: row.amount, ...(row.category ? { category: row.category } : {}) }];
  if (!row.parts) return whole;
  try {
    for (const part of row.parts) storedMoney(row.currency, part.amount);
    return row.parts;
  } catch {
    return whole;
  }
}

/**
 * The category that an app which doesn't know parts gave all of a split payment, whose parts are
 * still right in themselves. The payment counts there until a person goes back to the parts.
 */
export function filedAsWhole(row: Transaction): string | undefined {
  const { brokenParts, category, ...whole } = row;
  if (!brokenParts || !category) return undefined;
  try {
    validateTransaction({ ...whole, parts: brokenParts });
    return category;
  } catch {
    return undefined;
  }
}

/** Whether a category is the wanted one or under it; "uncategorised" wants none. */
export function isIn(id: string | undefined, wanted: string, categories: readonly Category[]) {
  // A deleted category still has its own envelope. Only a missing link is outside the budget.
  if (wanted === "unassigned") return !id;
  const seen = new Set<string>();
  let current = resolveCategory(id, categories);
  if (wanted === "uncategorised") return !current;
  while (current && current !== wanted && !seen.has(current)) {
    seen.add(current);
    const now: string = current;
    current = categories.find((category) => category.id === now)?.parent;
  }
  return current === wanted;
}

/**
 * What of these payments is in a category (or in none, for "uncategorised"): a whole payment, or
 * a payment of just the parts that are. With no category, the payments themselves.
 */
export function inCategoryOnly<T extends Transaction>(
  rows: readonly T[],
  category: string | undefined,
  categories: readonly Category[],
): T[] {
  if (!category) return [...rows];
  return rows.flatMap((row) => {
    if (!row.parts) return [row];
    const own = portionsOf(row).filter((part) => isIn(part.category, category, categories));
    const { parts: _parts, ...rest } = row;
    return own.length
      ? [
          {
            ...(rest as T),
            amount: own.reduce((sum, part) => addAmounts(sum, part.amount), "0"),
          },
        ]
      : [];
  });
}

/** What is left of a payment once these parts are taken off; "0" when they add up. */
export const leftToAssign = (amount: string, parts: readonly string[]) =>
  parts.reduce(
    (left, part) => addAmounts(left, part.startsWith("-") ? part.slice(1) : `-${part}`),
    amount,
  );

/** The same payment with these parts, or with none and one category for all of it. */
export function withParts<T extends Transaction>(
  row: T,
  parts: readonly TransactionPart[] | undefined,
  category?: string,
): T {
  const { parts: _parts, brokenParts: _broken, category: _category, ...rest } = row;
  return { ...rest, ...(parts ? { parts } : category ? { category } : {}) } as T;
}

const keysOf = (parts: readonly TransactionPart[] | undefined) =>
  parts?.map(({ amount, category }) => JSON.stringify([addAmounts(amount, "0"), category ?? ""]));
/** Whether two readings of a payment have the same parts, in any order. */
export function sameParts(left: Transaction, right: Transaction): boolean {
  return (["parts", "brokenParts"] as const).every((kind) => {
    const [a, b] = [keysOf(left[kind]), keysOf(right[kind])];
    return JSON.stringify(a?.sort()) === JSON.stringify(b?.sort());
  });
}

/** What parts are called, for a row and a file: each category once, largest first. */
export function partLabels(
  parts: readonly TransactionPart[],
  categories: readonly Category[],
): string[] {
  const labels = new Map(categories.map(({ id, label }) => [id, label]));
  return [
    ...new Set(
      [...parts]
        .sort((a, b) => compareAmounts(b.amount.replace("-", ""), a.amount.replace("-", "")))
        .map(({ category }) => labels.get(category ?? "") ?? "Uncategorised"),
    ),
  ];
}
