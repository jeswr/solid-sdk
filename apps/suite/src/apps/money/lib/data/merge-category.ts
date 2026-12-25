// AUTHORED-BY Claude Opus 5.6
/** Taking a category away: on its own, or into another that takes over all that used it. */
import { money } from "../budget";
import type { Category } from "../model";
import {
  assertIncomeKept,
  incomeCategoryIds,
  loadBudgetHistory,
  saveBudgetAssignments,
} from "./budget";
import {
  assertCategoryMovable,
  CATEGORY_IN_USE,
  deleteCategory,
  loadCategories,
  reparent,
} from "./categories";
import type { MoneyClient } from "./container";
import { loadRules, RulesFileError, saveRules } from "./rules";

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
/** The months with an amount set for the category. */
const plannedFor = async (client: MoneyClient, id: string) =>
  (await loadBudgetHistory(client)).flatMap(({ month, assignments }) => {
    const moving = assignments.filter((row) => row.categoryId === id && row.amount.minor !== 0);
    return moving.length ? [{ month, assignments, moving }] : [];
  });

export const CATEGORY_HAS_PLANS =
  "This category has a budget or rules. Delete it again to choose where they go.";
/** Deletes a category that nothing uses, also no budget in any month and no rule. */
export async function deleteUnusedCategory(client: MoneyClient, id: string) {
  if ((await hasRules(client, id)) || (await plannedFor(client, id)).length)
    throw new Error(CATEGORY_HAS_PLANS);
  await deleteCategory(client, id);
}

/**
 * Moves everything filed under `id` to `into`, then deletes it: its transactions, the budget set
 * for it in each month, and the rules that file under it. Without `into`, which only does when it
 * has no transactions, its budget goes back to be assigned and its rules go.
 *
 * All that could refuse is asked before the first write. The category goes last, so one that stops
 * half-way is still there to try again, and what has moved is not moved twice.
 */
export async function mergeCategory(client: MoneyClient, id: string, into?: string) {
  const { categories } = await loadCategories(client);
  if (into !== undefined && (into === id || !categories.some((row) => row.id === into)))
    throw new Error("Choose another category");
  assertIncomeKept(categories, id);
  if ((await assertCategoryMovable(client, id)).length && into === undefined)
    throw new Error(CATEGORY_IN_USE);
  const ruled = await hasRules(client, id);
  // Income has no envelope, so what was planned for the category goes back to be assigned.
  const envelope = into === undefined || incomeCategoryIds(categories).has(into) ? undefined : into;
  const months = (await plannedFor(client, id)).map(({ month, assignments, moving }) => {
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
  if (ruled)
    await saveRules(client, (latest) =>
      latest.flatMap((rule) =>
        rule.category !== id ? [rule] : into === undefined ? [] : [{ ...rule, category: into }],
      ),
    );
  for (const { month, changes, expected } of months)
    await saveBudgetAssignments(client, month, changes, expected);
  await deleteCategory(client, id, into);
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
