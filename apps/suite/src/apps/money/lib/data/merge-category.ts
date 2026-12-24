// AUTHORED-BY Claude Opus 5.6
/** Taking a category away: on its own, or into another that takes over all that used it. */
import { money } from "../budget";
import type { Category } from "../model";
import { incomeCategoryIds, loadBudgetHistory, saveBudgetAssignments } from "./budget";
import { assertCategoryMovable, deleteCategory, loadCategories, reparent } from "./categories";
import type { MoneyClient } from "./container";
import { loadRules, RulesFileError, saveRules } from "./rules";

/**
 * Moves everything filed under `id` to `into`, then deletes it: its transactions, the budget set
 * for it in each month, and the rules that file under it. The category goes last, so one that
 * stops half-way is still there to try again, and what has moved is not moved twice.
 */
export async function mergeCategory(client: MoneyClient, id: string, into: string) {
  if (id === into) throw new Error("Choose another category");
  await assertCategoryMovable(client, id);
  try {
    const { rules } = await loadRules(client);
    if (rules.some((rule) => rule.category === id))
      await saveRules(client, (latest) =>
        latest.map((rule) => (rule.category === id ? { ...rule, category: into } : rule)),
      );
  } catch (cause) {
    // Rules that can't be read file nothing, and Rules says how to start them again.
    if (!(cause instanceof RulesFileError)) throw cause;
  }
  // Income has no envelope, so what was planned for the category goes back to be assigned.
  const income = incomeCategoryIds((await loadCategories(client)).categories).has(into);
  for (const { month, assignments } of await loadBudgetHistory(client)) {
    const moving = assignments.filter((row) => row.categoryId === id && row.amount.minor !== 0);
    if (!moving.length) continue;
    const currencies = new Set(moving.map((row) => row.amount.currency));
    const held = assignments.filter(
      (row) => row.categoryId === into && currencies.has(row.amount.currency),
    );
    await saveBudgetAssignments(
      client,
      month,
      moving.flatMap(({ amount }) => {
        const own = held.find((row) => row.amount.currency === amount.currency)?.amount.minor ?? 0;
        return [
          { categoryId: id, amount: money(amount.currency, 0) },
          ...(income
            ? []
            : [{ categoryId: into, amount: money(amount.currency, own + amount.minor) }]),
        ];
      }),
      income ? moving : [...moving, ...held],
    );
  }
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
