// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { money } from "../src/apps/money/lib/budget";
import {
  ACCOUNT_IN_USE,
  createAccount,
  deleteAccount,
  listAccounts,
  restoreAccount,
} from "../src/apps/money/lib/data/accounts";
import {
  budgetMove,
  loadBudgetHistory,
  saveBudgetAssignments,
  withAssignments,
} from "../src/apps/money/lib/data/budget";
import {
  deleteCategory,
  loadCategories,
  saveCategories,
} from "../src/apps/money/lib/data/categories";
import { type MoneyClient, provision, storeOf } from "../src/apps/money/lib/data/container";
import { addTransaction, allTransactions, createTransfer } from "../src/apps/money/lib/data/ledger";
import { mergeCategory, withCategoryBack } from "../src/apps/money/lib/data/merge-category";
import { loadRules, saveRules } from "../src/apps/money/lib/data/rules";
import {
  saveStarterCategories,
  starterCategories,
} from "../src/apps/money/lib/data/starter-categories";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const GBP = (minor: number) => money("GBP", minor);
async function setup() {
  const pod = createDemoPod({ root: "https://merge.example/", latency: 0 });
  const state = { fail: (_url: string, _method: string) => undefined as number | undefined };
  const client: MoneyClient = {
    storageUrl: pod.root,
    webId: `${pod.root}me`,
    mode: "demo",
    fetch: async (input, init) => {
      const status = state.fail(String(input), init?.method ?? "GET");
      return status ? new Response(null, { status }) : pod.fetch(input, init);
    },
  };
  await provision(client);
  const base = storeOf(client).resolve("categories.ttl");
  const id = (name: string) => `${base}#${name}`;
  await saveCategories(client, () => [
    { id: id("income"), label: "Income" },
    { id: id("food"), label: "Food" },
    { id: id("coffee"), label: "Coffee", parent: id("food") },
    { id: id("beans"), label: "Beans", parent: id("coffee") },
    { id: id("out"), label: "Eating out", parent: id("food") },
  ]);
  const account = await createAccount(client, "a", {
    name: "Main",
    type: "current",
    currency: "GBP",
    openingBalance: "0",
    date: "2026-01-01",
  });
  const add = (key: string, category?: string, date = "2026-11-03") =>
    addTransaction(client, key, {
      account: account.id,
      postingTime: date,
      description: key,
      amount: "-5",
      currency: "GBP",
      ...(category ? { category: id(category) } : {}),
    });
  const budgets = async () =>
    Object.fromEntries(
      (await loadBudgetHistory(client)).map(({ month, assignments }) => [
        month,
        Object.fromEntries(
          assignments
            .filter((row) => row.amount.minor)
            .map((row) => [row.categoryId.split("#")[1], row.amount.minor]),
        ),
      ]),
    );
  return { client, state, id, account, add, budgets };
}

describe("merging one category into another", () => {
  it("takes its transactions, its budget in every month and its rules along", async () => {
    const { client, id, add, budgets } = await setup();
    await add("one", "coffee");
    await add("two", "coffee", "2026-12-03");
    await add("three", "out");
    const row = (name: string, minor: number) => ({ categoryId: id(name), amount: GBP(minor) });
    await saveBudgetAssignments(client, "2026-11", [row("coffee", 5000), row("out", 9000)], []);
    await saveBudgetAssignments(client, "2026-12", [row("coffee", 4000)], []);
    await saveBudgetAssignments(client, "2027-01", [row("out", 100)], []);
    await saveRules(client, () => [
      { id: "r1", match: "contains", value: "beans", category: id("coffee") },
      { id: "r2", match: "contains", value: "pizza", category: id("out") },
    ]);
    await mergeCategory(client, id("coffee"), id("out"));
    expect((await allTransactions(client)).every((tx) => tx.category === id("out"))).toBe(true);
    expect(await budgets()).toEqual({
      "2026-11": { out: 14000 },
      "2026-12": { out: 4000 },
      "2027-01": { out: 100 },
    });
    expect((await loadRules(client)).rules.map((rule) => rule.category)).toEqual([
      id("out"),
      id("out"),
    ]);
    const { categories } = await loadCategories(client);
    expect(categories.some((category) => category.id === id("coffee"))).toBe(false);
    expect(categories.find((category) => category.id === id("beans"))?.parent).toBe(id("food"));
  });

  it("gives a budget back when it goes into income, which has none", async () => {
    const { client, id, add, budgets } = await setup();
    await add("one", "coffee");
    await saveBudgetAssignments(
      client,
      "2026-11",
      [{ categoryId: id("coffee"), amount: GBP(5000) }],
      [],
    );
    await mergeCategory(client, id("coffee"), id("income"));
    expect(await budgets()).toEqual({ "2026-11": {} });
  });

  it("finishes on a second try, without moving a budget twice", async () => {
    const { client, state, id, add, budgets } = await setup();
    await add("one", "coffee");
    await saveBudgetAssignments(
      client,
      "2026-11",
      [{ categoryId: id("coffee"), amount: GBP(5000) }],
      [],
    );
    state.fail = (url, method) =>
      method === "PUT" && url.endsWith("categories.ttl") ? 500 : undefined;
    await expect(mergeCategory(client, id("coffee"), id("out"))).rejects.toThrow();
    state.fail = () => undefined;
    await mergeCategory(client, id("coffee"), id("out"));
    expect(await budgets()).toEqual({ "2026-11": { out: 5000 } });
  });

  it("goes on without rules that can't be read, and stops when the pod doesn't answer", async () => {
    const { client, state, id, add } = await setup();
    await add("one", "coffee");
    await expect(mergeCategory(client, id("coffee"), id("coffee"))).rejects.toThrow(
      "Choose another category",
    );
    state.fail = (url) => (url.endsWith("rules.json") ? 500 : undefined);
    await expect(mergeCategory(client, id("coffee"), id("out"))).rejects.toThrow();
    expect((await allTransactions(client))[0]?.category).toBe(id("coffee"));
    state.fail = () => undefined;
    await storeOf(client).put("rules.json", "not json", "application/json", { create: true });
    await mergeCategory(client, id("coffee"), id("out"));
    expect((await allTransactions(client))[0]?.category).toBe(id("out"));
  });

  it("puts a deleted category back with the ones that were under it", async () => {
    const { client, id } = await setup();
    const { categories: before } = await loadCategories(client);
    const gone = before.find((row) => row.id === id("coffee"));
    if (!gone) throw new Error("Missing fixture");
    await deleteCategory(client, gone.id);
    await saveCategories(client, (now) => withCategoryBack(now, gone, [id("beans")]));
    const { categories } = await loadCategories(client);
    const sorted = (rows: typeof before) => [...rows].sort((a, b) => a.id.localeCompare(b.id));
    expect(sorted(categories)).toEqual(sorted(before));
    expect(withCategoryBack(before, gone, [])).toEqual(before);
    // Its own parent went meanwhile.
    expect(withCategoryBack([], gone, [])).toEqual([{ id: gone.id, label: "Coffee" }]);
  });
});

it("moves an amount between two categories, or from what is ready to assign, and back", async () => {
  const { client, id, budgets } = await setup();
  const start = [{ categoryId: id("coffee"), amount: GBP(5000) }];
  await saveBudgetAssignments(client, "2026-11", start, []);
  const move = budgetMove(start, { from: id("coffee"), to: id("out"), amount: GBP(5000) });
  await saveBudgetAssignments(client, "2026-11", move.changes, move.was);
  expect(await budgets()).toEqual({ "2026-11": { out: 5000 } });
  await saveBudgetAssignments(client, "2026-11", move.back, move.changes);
  expect(await budgets()).toEqual({ "2026-11": { coffee: 5000 } });
  expect(budgetMove(start, { to: id("coffee"), amount: GBP(1) }).changes).toEqual([
    { categoryId: id("coffee"), amount: GBP(5001) },
  ]);
  expect(withAssignments([], "2026-11", start)).toEqual([{ month: "2026-11", assignments: start }]);
});

it("starts with common categories, and leaves ones that are already there alone", async () => {
  const { client } = await setup();
  const { categories } = await loadCategories(client);
  await saveStarterCategories(client, starterCategories(client));
  expect((await loadCategories(client)).categories).toHaveLength(categories.length);
  await saveCategories(client, () => []);
  await saveStarterCategories(client, starterCategories(client));
  const { categories: starter } = await loadCategories(client);
  const food = starter.find((row) => row.label === "Food");
  expect(starter.find((row) => row.label === "Groceries")?.parent).toBe(food?.id);
});

it("deletes an account nothing is recorded in, brings it back, and refuses one in use", async () => {
  const { client, state, account, add } = await setup();
  const other = await createAccount(client, "b", {
    name: "Mistake",
    type: "savings",
    currency: "GBP",
    openingBalance: "12",
    date: "2026-01-01",
  });
  const labels = async () => (await listAccounts(client, "2026-12-24")).map((row) => row.label);
  await add("one");
  await expect(deleteAccount(client, account.id)).rejects.toThrow(ACCOUNT_IN_USE);
  state.fail = (_url, method) => (method === "DELETE" ? 500 : undefined);
  await expect(deleteAccount(client, other.id)).rejects.toThrow();
  state.fail = () => undefined;
  const gone = await deleteAccount(client, other.id);
  expect(await labels()).toEqual(["Main"]);
  // Pressed again, or on another device: it is gone either way.
  await deleteAccount(client, other.id);
  await restoreAccount(client, gone);
  await restoreAccount(client, gone);
  expect((await labels()).sort()).toEqual(["Main", "Mistake"]);
  const accounts = await listAccounts(client, "2026-12-24");
  const [from, to] = [accounts[0], accounts[1]];
  if (!from || !to) throw new Error("Missing fixture");
  await createTransfer(client, "t", from, to, "2026-12-01", "3", "");
  await expect(deleteAccount(client, other.id)).rejects.toThrow(ACCOUNT_IN_USE);
  state.fail = (_url, method) => (method === "DELETE" ? 404 : undefined);
  const store = storeOf(client);
  const loaded = await store.read(other.id.split("#")[0] as string);
  await expect(store.remove(loaded.url, loaded.condition)).resolves.toBeUndefined();
});
