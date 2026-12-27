// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { money } from "../lib/budget";
import { type BudgetTarget, targetProgress } from "../lib/budget/targets";
import { budgetMove, budgetView, hasAssignments, saveBudgetAssignments } from "../lib/data/budget";
import { type MoneyClient, moneyRoot } from "../lib/data/container";
import { sameTarget } from "../lib/data/targets";
import { MoneyIoError } from "../lib/model";
import { readMoneySnapshot } from "./read-snapshot";

/** The same income can fund different categories and months. Lock the whole currency pool. */
function withPool<T>(client: MoneyClient, currency: string, run: () => Promise<T>) {
  const locks = globalThis.navigator?.locks;
  return locks ? locks.request(`money:ready:${moneyRoot(client)}:${currency}`, run) : run();
}

async function readFunding(
  client: MoneyClient,
  target: BudgetTarget,
  month: string,
  today: string,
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
  const assignments = budgets.find((file) => file.month === month)?.assignments ?? [];
  return { ready: budget.availableToBudget, envelope, assignments };
}

const uncertain = (cause: unknown) =>
  new Error(
    "Couldn't confirm the amount set aside. Check this month's assignment and Ready to assign before trying again.",
    { cause },
  );

/** Apply the amount on the button once. Only offer Undo for a confirmed assignment. */
export function setAsideForTarget(
  client: MoneyClient,
  target: BudgetTarget,
  month: string,
  today: string,
  minor: number,
) {
  const { currency } = target.amount;
  return withPool(client, currency, async () => {
    const { assignments, envelope, ready } = await readFunding(client, target, month, today);
    const progress = targetProgress(target, month, envelope, ready);
    if (minor <= 0 || progress.status !== "active" || minor > progress.setAside)
      throw new MoneyIoError(412);
    const move = budgetMove(assignments, { to: target.categoryId, amount: money(currency, minor) });
    const restore = async () => {
      await saveBudgetAssignments(client, month, move.back, move.changes, "undo");
    };
    try {
      await saveBudgetAssignments(client, month, move.changes, assignments, "unchanged");
    } catch (cause) {
      if (cause instanceof TypeError || (cause instanceof MoneyIoError && cause.status >= 500))
        throw uncertain(cause);
      throw cause;
    }
    // A pod precondition covers only this month. A different device may have spent
    // the same income in another file. Restore just our edit if it no longer fits.
    try {
      const after = await readFunding(client, target, month, today);
      if (!hasAssignments(after.assignments, move.changes)) throw new MoneyIoError(412);
      if (after.ready >= 0) return () => withPool(client, currency, restore);
      await restore();
    } catch (cause) {
      throw uncertain(cause);
    }
    throw new Error(
      "The budget changed. The amount was put back. Check Ready to assign and try again.",
    );
  });
}
