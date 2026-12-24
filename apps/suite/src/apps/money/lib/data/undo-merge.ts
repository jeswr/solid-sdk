// AUTHORED-BY Claude Opus 5.6
import type { Category } from "@jeswr/solid-money";
import { type Allocation, money } from "../budget";
import { loadBudgetHistory, saveBudgetAssignments } from "./budget";
import { reparent, saveCategories } from "./categories";
import { type MoneyClient, storeOf } from "./container";
import { allTransactions, documentOf, saveDocument, transactionKey } from "./ledger";
import { type MovedTransaction, putBack } from "./refiled";
import { RulesFileError, type SavedRule, saveRules } from "./rules";

/** What a merge or deletion of a category took away, which is all that Undo needs. */
export interface MergedCategory {
  readonly category: Category;
  /** The categories that were directly under it. */
  readonly children: readonly string[];
  /** Where all it had went; nowhere when it was only deleted. */
  readonly into?: string | undefined;
  readonly transactions: readonly MovedTransaction[];
  /** The amounts that changed in each month, as they were and as they were left. */
  readonly budgets: readonly {
    readonly month: string;
    readonly was: readonly Allocation[];
    readonly left: readonly Allocation[];
  }[];
  /** All the rules in their order, when some filed under it. */
  readonly rules: readonly SavedRule[];
}
/** What stayed as it was after an Undo, because it was changed in the meantime. */
export interface NotBack {
  /** How many payments are filed elsewhere, or have other parts, by now. */
  readonly transactions: number;
  /** The months whose budget has other amounts by now. */
  readonly months: readonly string[];
  readonly rules: number;
  /** The rules can't be read at all. */
  readonly rulesUnreadable: boolean;
  /** The category it was under is gone, so it is at the top level. */
  readonly topLevel: boolean;
}

/** The categories as they are now, with `gone` back and the ones that were under it under it. */
export function withCategoryBack(
  current: readonly Category[],
  gone: Category,
  children: readonly string[],
): Category[] {
  if (current.some((row) => row.id === gone.id)) return [...current];
  const parent = current.some((row) => row.id === gone.parent) ? gone.parent : undefined;
  return [
    ...current.map((row) =>
      // One moved elsewhere since stays where it was put.
      children.includes(row.id) && row.parent === gone.parent ? reparent(row, gone.id) : row,
    ),
    reparent(gone, parent),
  ];
}

/**
 * Brings a merged or deleted category back with all that was moved out of it. Only what is still
 * as the merge left it goes back, and what a person has changed since stays theirs. It looks at
 * what the pod holds rather than at what an earlier try did, so it can be run again at any time.
 *
 * The category goes first: nothing is ever filed under one that isn't there.
 */
export async function undoMerge(client: MoneyClient, merged: MergedCategory): Promise<NotBack> {
  const { category, children } = merged;
  let topLevel = false;
  await saveCategories(client, (now) => {
    const has = (id: string | undefined) => now.some((row) => row.id === id);
    topLevel = category.parent !== undefined && !has(category.id) && !has(category.parent);
    return withCategoryBack(now, category, children);
  });
  const transactions = await transactionsBack(client, merged);
  const months = await budgetsBack(client, merged);
  return { transactions, months, topLevel, ...(await rulesBack(client, merged)) };
}

async function transactionsBack(
  client: MoneyClient,
  { category, into, transactions }: MergedCategory,
): Promise<number> {
  if (into === undefined || !transactions.length) return 0;
  const now = (await allTransactions(client)).map(({ id }) => id);
  const documents = new Map<string, MovedTransaction[]>();
  for (const row of transactions) {
    // With another date it can be in another month by now, where it keeps the end of its address.
    const key = transactionKey(row.id);
    const [moved, ...others] = now.filter((id) => transactionKey(id) === key);
    const id = now.includes(row.id) || !moved || others.length ? row.id : moved;
    const url = documentOf(id);
    documents.set(url, [...(documents.get(url) ?? []), { ...row, id }]);
  }
  const store = storeOf(client);
  let staying = 0;
  for (const [url, rows] of documents) {
    const loaded = await store.read(url);
    const all = (document: typeof loaded.document) =>
      rows.map((row) => putBack(document, row, category.id, into));
    const done = all(loaded.document);
    staying += done.filter(({ stays }) => stays).length;
    if (done.some(({ changed }) => changed))
      await saveDocument(
        store,
        loaded,
        (document) => !all(document).some(({ changed }) => changed),
      );
  }
  return staying;
}

const isFor = (one: Allocation, other: Allocation) =>
  one.categoryId === other.categoryId && one.amount.currency === other.amount.currency;
async function budgetsBack(client: MoneyClient, { budgets }: MergedCategory): Promise<string[]> {
  if (!budgets.length) return [];
  const files = await loadBudgetHistory(client);
  const staying: string[] = [];
  for (const { month, was, left } of budgets) {
    const now = files.find((file) => file.month === month)?.assignments ?? [];
    const isNow = (rows: readonly Allocation[], currency: string) =>
      rows
        .filter((row) => row.amount.currency === currency)
        .every(
          (row) =>
            (now.find((other) => isFor(row, other)) ?? { amount: money(currency, 0) }).amount
              .minor === row.amount.minor,
        );
    const currencies = [...new Set(was.map((row) => row.amount.currency))];
    const away = currencies.filter((currency) => !isNow(was, currency));
    const going = away.filter((currency) => isNow(left, currency));
    const changes = was.filter((row) => going.includes(row.amount.currency));
    if (changes.length)
      await saveBudgetAssignments(
        client,
        month,
        changes,
        now.filter((row) => changes.some((change) => isFor(row, change))),
      );
    if (going.length < away.length) staying.push(month);
  }
  return staying;
}

const textOf = ({ match, value }: SavedRule) => `${match} ${value.toLowerCase()}`;
async function rulesBack(client: MoneyClient, { category, into, rules: before }: MergedCategory) {
  const own = before.filter((rule) => rule.category === category.id);
  if (!own.length) return { rules: 0, rulesUnreadable: false };
  let staying = 0;
  try {
    await saveRules(client, (now) => {
      const next = [...now];
      for (const rule of own) {
        const at = next.findIndex(({ id }) => id === rule.id);
        const current = next[at];
        if (into !== undefined) {
          // One that was deleted since stays deleted, and one with another text keeps it.
          if (current?.category === into) next[at] = { ...current, category: category.id };
          else if (current && current.category !== category.id) staying += 1;
        } else if (!current) {
          // A rule made since for the same text is what the person wants now.
          if (next.some((other) => textOf(other) === textOf(rule))) staying += 1;
          else next.splice(placeOf(rule, before, next), 0, rule);
        }
      }
      return next;
    });
  } catch (cause) {
    if (cause instanceof RulesFileError) return { rules: 0, rulesUnreadable: true };
    throw cause;
  }
  return { rules: staying, rulesUnreadable: false };
}
/** Right after the nearest rule that went before it, as the first one that matches wins. */
function placeOf(rule: SavedRule, before: readonly SavedRule[], now: readonly SavedRule[]) {
  const earlier = before.slice(0, before.indexOf(rule)).reverse();
  for (const { id } of earlier) {
    const at = now.findIndex((other) => other.id === id);
    if (at >= 0) return at + 1;
  }
  return 0;
}
