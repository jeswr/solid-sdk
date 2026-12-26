// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { type BudgetTarget, validateTarget } from "../budget/targets";
import { type Category, MoneyIoError } from "../model";
import { putTarget, readTargets, removeTarget, targetKey } from "../model/targets";
import { incomeCategoryIds } from "./budget";
import { loadCategories } from "./categories";
import { ensureContainer, type MoneyClient, storeOf } from "./container";
import { reconcileMutation } from "./mutations";

export const TARGETS_FILE = "budgets/targets.ttl";

/** The saved record survives a merge. Only visible spending categories take part in the budget. */
export function activeTargets(targets: readonly BudgetTarget[], categories: readonly Category[]) {
  const income = incomeCategoryIds(categories);
  const ids = new Set(categories.map(({ id }) => id));
  return targets.filter(({ categoryId }) => ids.has(categoryId) && !income.has(categoryId));
}

export async function loadTargets(client: MoneyClient) {
  const { document, url } = await storeOf(client).read(TARGETS_FILE);
  return readTargets(document, url);
}

export function sameTarget(left: BudgetTarget | undefined, right: BudgetTarget | undefined) {
  if (!left || !right) return left === right;
  return (
    targetKey(left) === targetKey(right) &&
    left.amount.minor === right.amount.minor &&
    left.start === right.start &&
    left.end === right.end &&
    left.repeat === right.repeat
  );
}

/** Patch just the selected target against the version the person opened. No change to assignments. */
export async function saveTarget(
  client: MoneyClient,
  next: BudgetTarget | undefined,
  expected: BudgetTarget | undefined,
) {
  const selected = next ?? expected;
  if (!selected || (next && expected && targetKey(next) !== targetKey(expected)))
    throw new TypeError("Choose one budget category and currency");
  validateTarget(selected);
  const store = storeOf(client);
  const [loaded, { categories }] = await Promise.all([
    store.read(TARGETS_FILE),
    loadCategories(client),
  ]);
  if ((expected && !loaded.exists) || !activeTargets([selected], categories).length)
    throw new MoneyIoError(412);
  const { document, url } = loaded;
  const here = (rows: BudgetTarget[]) => rows.find((row) => targetKey(row) === targetKey(selected));
  const current = here(readTargets(document, url));
  await reconcileMutation(
    current,
    (target) => sameTarget(target, next),
    async () => {
      if (!sameTarget(current, expected)) throw new MoneyIoError(412);
      if (next) putTarget(document, url, next);
      else removeTarget(document, url, selected);
      await ensureContainer(client, "budgets/");
      await store.write(url, document, loaded.condition);
    },
    async () => here(await loadTargets(client)),
  );
}
