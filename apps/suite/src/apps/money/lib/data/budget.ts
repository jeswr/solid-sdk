// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { Container } from "@solid/object";
import { DataFactory } from "n3";
import {
  type Allocation,
  type BudgetMonth,
  type BudgetMonthInput,
  calculateBudget,
  groupMoney,
  type Money,
  money,
} from "../budget";
import { type Category, categoryTree, MoneyIoError, monthKeys, type Transaction } from "../model";
import { dropEmptyAssignments, putBudget, readBudget, validateBudget } from "../model/budget";
import { loadCategories, reparent } from "./categories";
import { ensureContainer, type MoneyClient, moneyRoot, storeOf } from "./container";
import { allTransactions } from "./ledger";
import { reconcileMutation } from "./mutations";
import { storedMoney } from "./reports";
import { portionsOf } from "./splits";

export interface BudgetFile {
  month: string;
  assignments: readonly Allocation[];
}

export async function loadBudgetMonths(client: MoneyClient, start: string, end: string) {
  validateBudget(start, []);
  validateBudget(end, []);
  const store = storeOf(client);
  const files: BudgetFile[] = [];
  for (const month of monthKeys({ start: `${start}-01`, end: `${end}-01` })) {
    const loaded = await store.read(`budgets/${month}.ttl`);
    files.push({ month, assignments: readBudget(loaded.document, loaded.url, month) });
  }
  return files;
}

/** Discover all recorded budgets; missing containers are an empty history, never an access error. */
export async function loadBudgetHistory(client: MoneyClient): Promise<BudgetFile[]> {
  const store = storeOf(client);
  const loaded = await store.read("budgets/");
  const container = new Container(loaded.url, loaded.document.dataset, DataFactory);
  const files: BudgetFile[] = [];
  for (const member of container.contains) {
    // Only direct monthly shards under this container are fetched, including on hostile listings.
    const prefix = `${moneyRoot(client)}budgets/`;
    if (!member.value.startsWith(prefix)) continue;
    const name = member.value.slice(prefix.length);
    if (!/^\d{4}-(0[1-9]|1[0-2])\.ttl$/.test(name)) continue;
    const month = name.slice(0, 7);
    files.push(...(await loadBudgetMonths(client, month, month)));
  }
  return files.sort((a, b) => a.month.localeCompare(b.month));
}

const keyOf = (row: Allocation) => JSON.stringify([row.categoryId, row.amount.currency]);
const nonzero = (rows: readonly Allocation[]) => rows.filter((row) => row.amount.minor !== 0);
export function hasAssignments(rows: readonly Allocation[], expected: readonly Allocation[]) {
  return expected.every((row) =>
    rows.some((other) => keyOf(row) === keyOf(other) && row.amount.minor === other.amount.minor),
  );
}
function same(left: readonly Allocation[], right: readonly Allocation[]) {
  return left.length === right.length && hasAssignments(right, left);
}

/** Patch only the edited envelopes. Only a confirmed write earns an Undo action. */
export async function saveBudgetAssignments(
  client: MoneyClient,
  month: string,
  changes: readonly Allocation[],
  expected: readonly Allocation[],
  guard: boolean | "unchanged" | "undo" = false,
) {
  validateBudget(month, changes);
  validateBudget(month, expected);
  const store = storeOf(client);
  const loaded = await store.read(`budgets/${month}.ttl`);
  const current = readBudget(loaded.document, loaded.url, month);
  const keys = new Set(changes.map(keyOf));
  const write = async () => {
    await ensureContainer(client, "budgets/");
    putBudget(loaded.document, loaded.url, month, [
      ...current.filter((row) => !keys.has(keyOf(row))),
      ...changes,
    ]);
    await store.write(loaded.url, loaded.document, loaded.condition);
  };
  // Setting aside ready money depends on every envelope. A competing write, even to a
  // different category, must not spend the same pool twice or offer Undo for another writer.
  if (guard === "unchanged") {
    if (!same(current, expected)) throw new MoneyIoError(412);
    await write();
    return "written" as const;
  }
  const emptyOnly = guard === true;
  const touched = (rows: readonly Allocation[]) => rows.filter((row) => keys.has(keyOf(row)));
  const comparable = (rows: readonly Allocation[]) => (emptyOnly ? nonzero(rows) : rows);
  return reconcileMutation(
    current,
    (rows) =>
      same(comparable(touched(rows)), comparable(changes)) &&
      (!emptyOnly || same(nonzero(rows), nonzero(changes))),
    async () => {
      if (
        !same(comparable(touched(current)), comparable(touched(expected))) ||
        (emptyOnly && nonzero(current).length > 0)
      )
        throw new MoneyIoError(412);
      // Merging skips zero amounts, so a matching month can still refer to a former category.
      if (guard === "undo") {
        const eligible = spendingCategoryIds((await loadCategories(client)).categories);
        if (changes.some(({ categoryId }) => !eligible.has(categoryId)))
          throw new MoneyIoError(412);
      }
      await write();
    },
    async () => {
      const latest = await store.read(loaded.url);
      return readBudget(latest.document, latest.url, month);
    },
  );
}

/**
 * Takes a category that is going out of a month where it has nothing set. That changes the month's
 * version, so an Undo prepared before it can't give the category money again.
 */
export async function forgetEmptyAssignments(client: MoneyClient, month: string, id: string) {
  const store = storeOf(client);
  const loaded = await store.read(`budgets/${month}.ttl`);
  // An Undo can have given it money after the merge looked. That must move as well.
  const rows = nonzero(readBudget(loaded.document, loaded.url, month));
  if (rows.some(({ categoryId }) => categoryId === id)) throw new MoneyIoError(412);
  dropEmptyAssignments(loaded.document, loaded.url, id);
  await store.write(loaded.url, loaded.document, loaded.condition);
}

/** A month's budgets with these amounts in place of the ones they change. */
export function withAssignments(
  files: readonly BudgetFile[],
  month: string,
  changes: readonly Allocation[],
): BudgetFile[] {
  const keys = new Set(changes.map(keyOf));
  const own = files.find((file) => file.month === month)?.assignments ?? [];
  return [
    ...files.filter((file) => file.month !== month),
    { month, assignments: [...own.filter((row) => !keys.has(keyOf(row))), ...changes] },
  ];
}

/** From one category to another, or from what is ready to assign when `from` is left out. */
export interface BudgetMove {
  readonly from?: string | undefined;
  readonly to: string;
  readonly amount: Money;
}
/** What moving an amount changes in a month, and what those amounts were, for a safe write. */
export function budgetMove(assignments: readonly Allocation[], { from, to, amount }: BudgetMove) {
  const sides = [
    { categoryId: to, by: amount.minor },
    ...(from === undefined ? [] : [{ categoryId: from, by: -amount.minor }]),
  ];
  const was = sides.flatMap(({ categoryId }) =>
    assignments.filter(
      (row) => row.categoryId === categoryId && row.amount.currency === amount.currency,
    ),
  );
  return {
    was,
    changes: sides.map(({ categoryId, by }) => ({
      categoryId,
      amount: money(
        amount.currency,
        (was.find((row) => row.categoryId === categoryId)?.amount.minor ?? 0) + by,
      ),
    })),
    /** The amounts to go back to: one that wasn't set goes back to nothing. */
    back: sides.map(({ categoryId }) => ({
      categoryId,
      amount: was.find((row) => row.categoryId === categoryId)?.amount ?? money(amount.currency, 0),
    })),
  };
}

/** Whether a category is income by its name alone, as all were before the fact was stored. */
export const namedIncome = (label: string) => label.trim().toLowerCase() === "income";
/**
 * Income and what is under it is reserved for inflows, not spending envelopes. What a category
 * itself says goes first, so its name can change and it can move.
 */
export function incomeCategoryIds(categories: readonly Category[]): Set<string> {
  const ids = new Set<string>();
  function walk(nodes: ReturnType<typeof categoryTree>, income: boolean) {
    for (const node of nodes) {
      const isIncome = node.income ?? (income || namedIncome(node.label));
      if (isIncome) ids.add(node.id);
      walk(node.children, isIncome);
    }
  }
  walk(categoryTree(categories), false);
  return ids;
}

/** Only a current spending category can hold a target or have an assignment restored. */
export function spendingCategoryIds(categories: readonly Category[]) {
  const income = incomeCategoryIds(categories);
  return new Set(categories.map(({ id }) => id).filter((id) => !income.has(id)));
}

/**
 * The categories after a change, with income stated where only a name or a place said it: on one
 * named Income, and on one that was income and has a new name or place that no longer says so.
 * The ones under them keep following their parent.
 */
export function withIncomeStated(
  before: readonly Category[],
  after: readonly Category[],
): Category[] {
  const was = incomeCategoryIds(before);
  const now = incomeCategoryIds(after);
  return after.map((row) => {
    if (row.income !== undefined) return row;
    const old = before.find(({ id }) => id === row.id);
    const changed = old && (old.label !== row.label || old.parent !== row.parent);
    return namedIncome(row.label) || (changed && was.has(row.id) && !now.has(row.id))
      ? { ...row, income: true }
      : row;
  });
}

/**
 * Refuses to take away a category that others are income by: pay filed under them would turn into
 * money set aside, and the budget would be over-assigned by it.
 */
export function assertIncomeKept(categories: readonly Category[], id: string): void {
  const gone = categories.find((row) => row.id === id);
  if (!gone) return;
  const left = categories
    .filter((row) => row !== gone)
    .map((row) => (row.parent === id ? reparent(row, gone.parent) : row));
  const after = incomeCategoryIds(left);
  const before = incomeCategoryIds(categories);
  const lost = left.filter((row) => before.has(row.id) && !after.has(row.id));
  if (!lost.length) return;
  const names = new Intl.ListFormat("en-GB").format(lost.map((row) => row.label));
  throw new Error(
    lost.length === 1
      ? `${names} counts as income because it is under ${gone.label}. Delete or merge it first.`
      : `${names} count as income because they are under ${gone.label}. Delete or merge them first.`,
  );
}

/** Bound navigation before generating months, using recorded history rather than the query. */
export function budgetMonthBounds(
  files: readonly BudgetFile[],
  transactions: readonly Transaction[],
  today = new Date().toISOString().slice(0, 7),
) {
  const months = [
    today,
    ...files.map((file) => file.month),
    ...transactions.map((row) => row.postingTime.slice(0, 7)),
  ].sort();
  const shiftYear = (month: string, offset: number) => {
    const index = Math.max(
      12,
      Math.min(119999, Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 + offset * 12),
    );
    return `${String(Math.floor(index / 12)).padStart(4, "0")}-${String((index % 12) + 1).padStart(2, "0")}`;
  };
  return {
    min: shiftYear(months[0] as string, -1),
    max: shiftYear(months[months.length - 1] as string, 1),
  };
}

/**
 * Recalculate from the earliest recorded month. Account balance snapshots are not new income.
 *
 * What came before the first budgeted month is added up once per currency: what was left of the
 * money that came in is there to assign, and if more went out than came in it counts as nothing.
 * Records often start with spending whose money was there before them (a card statement, an
 * opening balance), and nobody had planned any of it. For the same reason a currency with no
 * amount assigned in any month never goes below zero: only a plan can be too big.
 */
export function budgetView(
  files: readonly BudgetFile[],
  transactions: readonly Transaction[],
  categories: readonly Category[],
  month: string,
  currencies: readonly string[] = [],
  today = new Date().toISOString().slice(0, 7),
) {
  validateBudget(month, []);
  const bounds = budgetMonthBounds(files, transactions, today);
  if (month < bounds.min || month > bounds.max) throw new RangeError("Budget month out of range");
  const start = [
    month,
    ...files.map((file) => file.month),
    ...transactions.map((row) => row.postingTime.slice(0, 7)),
  ].sort()[0] as string;
  const end = [month, ...files.map((file) => file.month)].sort().pop() as string;
  const budgeted = [
    month,
    ...files.filter((file) => nonzero(file.assignments).length > 0).map((file) => file.month),
  ].sort()[0] as string;
  const knownCurrencies = new Set([
    ...currencies,
    ...files.flatMap((file) => file.assignments.map((row) => row.amount.currency)),
  ]);
  const incomeIds = incomeCategoryIds(categories);
  const before: Money[] = [];
  const uncategorised = new Set<string>();
  const filesByMonth = new Map(files.map((file) => [file.month, file]));
  // Group once so the month walk stays linear in months + transactions.
  const byMonth = new Map<string, Transaction[]>();
  for (const row of transactions) {
    if (row.debitAccount || row.creditAccount) continue;
    const key = row.postingTime.slice(0, 7);
    const rows = byMonth.get(key);
    if (rows) rows.push(row);
    else byMonth.set(key, [row]);
  }
  const inputs: BudgetMonthInput[] = monthKeys({ start: `${start}-01`, end: `${end}-01` }).map(
    (key) => {
      const income: BudgetMonthInput["income"][number][] = [];
      const activity: Allocation[] = [];
      for (const row of byMonth.get(key) ?? []) {
        // Each part of a split payment is its own category's; the payment is looked at once.
        for (const { amount: stored, category } of portionsOf(row)) {
          const amount = storedMoney(row.currency, stored);
          const value = money(amount.currency, amount.minor);
          if (key < budgeted) before.push(value);
          else if (category && !incomeIds.has(category))
            activity.push({ categoryId: category, amount: value });
          else if (value.minor >= 0 || (category && incomeIds.has(category))) income.push(value);
          else {
            if (key <= month) uncategorised.add(row.id);
            continue;
          }
          knownCurrencies.add(value.currency);
        }
      }
      return {
        month: key,
        income,
        activity,
        assignments: filesByMonth.get(key)?.assignments ?? [],
      };
    },
  );
  const results = calculateBudget(inputs, {
    availableToBudget: [
      ...[...knownCurrencies].map((c) => money(c, 0)),
      ...groupMoney(before).filter((value) => value.minor > 0),
    ],
    envelopes: [],
  });
  const remaining = results.filter((result) => result.month >= month);
  const current = remaining[0] as BudgetMonth;
  // Later income covers its own month's assignments; only pool shortfalls reserve earlier funds.
  const minimumPools = new Map<string, number>();
  for (const result of remaining) {
    for (const budget of result.currencies) {
      minimumPools.set(
        budget.currency,
        Math.min(
          minimumPools.get(budget.currency) ?? budget.availableToBudget,
          budget.availableToBudget,
        ),
      );
    }
  }
  const planned = new Set(
    files.flatMap((file) => nonzero(file.assignments).map((row) => row.amount.currency)),
  );
  return {
    start,
    budgeted,
    current: {
      ...current,
      currencies: current.currencies.map((budget) => {
        const pool = minimumPools.get(budget.currency) as number;
        return {
          ...budget,
          availableToBudget: planned.has(budget.currency) ? pool : Math.max(0, pool),
        };
      }),
    },
    uncategorised: uncategorised.size,
  };
}

export async function loadBudget(client: MoneyClient, month: string) {
  const [files, transactions, { categories }] = await Promise.all([
    loadBudgetHistory(client),
    allTransactions(client),
    loadCategories(client),
  ]);
  return budgetView(files, transactions, categories, month);
}
