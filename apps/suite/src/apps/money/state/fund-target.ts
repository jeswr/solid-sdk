// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { money } from "../lib/budget";
import { type BudgetTarget, targetProgress } from "../lib/budget/targets";
import { budgetMove, budgetView, saveBudgetAssignments } from "../lib/data/budget";
import type { MoneyClient } from "../lib/data/container";
import { sameTarget } from "../lib/data/targets";
import { MoneyIoError } from "../lib/model";
import { readMoneySnapshot } from "./read-snapshot";

/**
 * Read the active target and ready pool again before committing the amount on the button.
 * A stale screen cannot increase a payment. Return Undo only for the write we actually made.
 */
export async function setAsideForTarget(
  client: MoneyClient,
  target: BudgetTarget,
  month: string,
  today: string,
  minor: number,
) {
  const snapshot = await readMoneySnapshot(client, today);
  if (
    snapshot.problems.some(({ kind }) => kind !== "rules") ||
    !snapshot.targets.some((stored) => sameTarget(stored, target))
  )
    throw new MoneyIoError(412);
  const { budgets, transactions, categories, accounts } = snapshot;
  const { currency } = target.amount;
  const view = budgetView(
    budgets,
    transactions,
    categories,
    month,
    accounts.map((account) => account.currency),
    today.slice(0, 7),
  );
  const budget = view.current.currencies.find((row) => row.currency === currency);
  if (!budget) throw new MoneyIoError(412);
  const envelope = budget.envelopes.find((row) => row.categoryId === target.categoryId);
  const progress = targetProgress(target, month, envelope, budget.availableToBudget);
  if (minor <= 0 || progress.status !== "active" || minor > progress.setAside)
    throw new MoneyIoError(412);
  const assignments = budgets.find((file) => file.month === month)?.assignments ?? [];
  const move = budgetMove(assignments, { to: target.categoryId, amount: money(currency, minor) });
  await saveBudgetAssignments(client, month, move.changes, assignments, "unchanged");
  return async () => {
    await saveBudgetAssignments(client, month, move.back, move.changes, "undo");
  };
}
