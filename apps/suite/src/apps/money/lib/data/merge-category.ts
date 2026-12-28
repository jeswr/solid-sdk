// AUTHORED-BY Claude Opus 5.6
/** Taking a category away: on its own, or into another that takes over all that used it. */
import { type Allocation, money } from "../budget";
import { type Category, MoneyIoError } from "../model";
import {
  assertIncomeKept,
  forgetEmptyAssignments,
  incomeCategoryIds,
  loadBudgetHistory,
  saveBudgetAssignments,
} from "./budget";
import {
  assertCategoryMovable,
  CATEGORY_IN_USE,
  deleteCategory,
  loadCategories,
} from "./categories";
import type { MoneyClient } from "./container";
import { PartlyDeletedError } from "./ledger";
import type { MovedTransaction } from "./refiled";
import { loadRules, RulesFileError, type SavedRule, saveRules } from "./rules";
import type { MergedCategory } from "./undo-merge";

/** Whether a rule files under the category. */
async function hasRules(client: MoneyClient, id: string): Promise<boolean> {
  try {
    return (await loadRules(client)).rules.some((rule) => rule.category === id);
  } catch (cause) {
    // Rules that can't be read file nothing, and Rules says how to start them again.
    if (cause instanceof RulesFileError) return false;
    throw cause;
  }
}
/** The months that name the category, and the amounts set for it. */
const plannedFor = async (client: MoneyClient, id: string) =>
  (await loadBudgetHistory(client)).flatMap(({ month, assignments }) => {
    const own = assignments.filter((row) => row.categoryId === id);
    const moving = own.filter((row) => row.amount.minor !== 0);
    return own.length ? [{ month, assignments, moving }] : [];
  });
const emptyMonths = (planned: Awaited<ReturnType<typeof plannedFor>>) =>
  planned.filter(({ moving }) => !moving.length).map(({ month }) => month);

export const CATEGORY_HAS_PLANS =
  "This category has a budget or rules. Delete it again to choose where they go.";
/** Deletes a category that nothing uses, also no budget in any month and no rule. */
export async function deleteUnusedCategory(client: MoneyClient, id: string) {
  const planned = await plannedFor(client, id);
  if ((await hasRules(client, id)) || planned.some(({ moving }) => moving.length))
    throw new Error(CATEGORY_HAS_PLANS);
  const { categories } = await loadCategories(client);
  return carryOut(client, categories, {
    id,
    into: undefined,
    ruled: false,
    months: [],
    empty: emptyMonths(planned),
  });
}

/** Shown when a merge or deletion stopped with some of it done. */
export const MERGE_STOPPED =
  "This stopped before it was finished, so some of it may have moved already. Delete the category again to finish, or put it all back.";
const STOPPED_OFFER = ["What has moved out of the category can go back", "Put it back"] as const;
/** True when the pod may have made a change though it gave no answer, or an error of its own. */
const isUnsure = (cause: unknown) =>
  cause instanceof MoneyIoError ? cause.status >= 500 : cause instanceof TypeError;

/**
 * Moves everything filed under `id` to `into`, then deletes it: its transactions, the budget set
 * for it in each month, and the rules that file under it. Without `into`, which only does when it
 * has no transactions, its budget goes back to be assigned and its rules go.
 *
 * All that could refuse is asked before the first write. The category goes last, so one that stops
 * half-way is still there to try again, and what has moved is not moved twice.
 *
 * Returns what `undoMerge` needs, or nothing when the category was gone already. One that stopped
 * throws a `PartlyDeletedError` with the same for what it did.
 */
export async function mergeCategory(
  client: MoneyClient,
  id: string,
  into?: string,
): Promise<MergedCategory | undefined> {
  const { categories } = await loadCategories(client);
  if (into !== undefined && (into === id || !categories.some((row) => row.id === into)))
    throw new Error("Choose another category");
  assertIncomeKept(categories, id);
  if ((await assertCategoryMovable(client, id)).length && into === undefined)
    throw new Error(CATEGORY_IN_USE);
  const ruled = await hasRules(client, id);
  // Income has no envelope, so what was planned for the category goes back to be assigned.
  const envelope = into === undefined || incomeCategoryIds(categories).has(into) ? undefined : into;
  const planned = await plannedFor(client, id);
  const moves = planned.filter(({ moving }) => moving.length);
  const months = moves.map(({ month, assignments, moving }) => {
    const currencies = new Set(moving.map((row) => row.amount.currency));
    const held = assignments.filter(
      (row) => row.categoryId === envelope && currencies.has(row.amount.currency),
    );
    return {
      month,
      expected: [...moving, ...held],
      changes: moving.flatMap(({ amount }) => {
        const own = held.find((row) => row.amount.currency === amount.currency)?.amount.minor ?? 0;
        return [
          { categoryId: id, amount: money(amount.currency, 0) },
          ...(envelope === undefined
            ? []
            : [{ categoryId: envelope, amount: money(amount.currency, own + amount.minor) }]),
        ];
      }),
    };
  });
  return carryOut(client, categories, { id, into, ruled, months, empty: emptyMonths(planned) });
}

/** Does what was found to be needed, and keeps what `undoMerge` needs of it. */
async function carryOut(
  client: MoneyClient,
  categories: readonly Category[],
  {
    id,
    into,
    ruled,
    months,
    empty,
  }: {
    id: string;
    into: string | undefined;
    ruled: boolean;
    months: readonly {
      month: string;
      changes: readonly Allocation[];
      expected: readonly Allocation[];
    }[];
    /** Months with nothing set for it, which are still told that it goes. */
    empty: readonly string[];
  },
): Promise<MergedCategory | undefined> {
  const category = categories.find((row) => row.id === id);
  const transactions: MovedTransaction[] = [];
  const budgets: MergedCategory["budgets"][number][] = [];
  let rules: readonly SavedRule[] = [];
  const merged = (): MergedCategory | undefined =>
    category && {
      category,
      children: categories.filter((row) => row.parent === id).map((row) => row.id),
      into,
      transactions,
      budgets,
      rules,
    };
  let started = false;
  try {
    if (ruled) {
      await saveRules(client, (latest) => {
        rules = latest;
        return latest.flatMap((rule) =>
          rule.category !== id ? [rule] : into === undefined ? [] : [{ ...rule, category: into }],
        );
      });
      started = true;
    }
    for (const { month, changes, expected } of months) {
      budgets.push({
        month,
        left: changes,
        was: changes.map(
          ({ categoryId, amount }) =>
            expected.find(
              (row) => row.categoryId === categoryId && row.amount.currency === amount.currency,
            ) ?? { categoryId, amount: money(amount.currency, 0) },
        ),
      });
      await saveBudgetAssignments(client, month, changes, expected);
      started = true;
    }
    for (const month of empty) await forgetEmptyAssignments(client, month, id);
    await deleteCategory(client, id, into, (row) => transactions.push(row));
  } catch (cause) {
    const partly = merged();
    if (!partly || !(started || transactions.length || isUnsure(cause))) throw cause;
    // The category goes last, so when that is gone only the answer was lost.
    if (!(await isGone(client, id)))
      throw new PartlyDeletedError(partly, cause, MERGE_STOPPED, ...STOPPED_OFFER);
  }
  return merged();
}
/** Whether the pod has the category no longer; one that can't be asked doesn't say so. */
async function isGone(client: MoneyClient, id: string): Promise<boolean> {
  try {
    return !(await loadCategories(client)).categories.some((row) => row.id === id);
  } catch {
    return false;
  }
}
