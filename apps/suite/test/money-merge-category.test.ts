// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import { money } from "../src/apps/money/lib/budget";
import {
  ACCOUNT_IN_USE,
  ACCOUNT_MAYBE_DELETED,
  ACCOUNT_NOT_CHECKED,
  ACCOUNT_USED_MEANWHILE,
  createAccount,
  deleteAccount,
  listAccounts,
  restoreAccount,
  UNFINISHED_IMPORT_HERE,
} from "../src/apps/money/lib/data/accounts";
import {
  budgetMove,
  budgetView,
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
import { commitImport, previewImport, suggestMapping } from "../src/apps/money/lib/data/import";
import {
  addTransaction,
  allTransactions,
  bulkCategorise,
  createTransfer,
  PartlyDeletedError,
} from "../src/apps/money/lib/data/ledger";
import {
  CATEGORY_HAS_PLANS,
  deleteUnusedCategory,
  mergeCategory,
} from "../src/apps/money/lib/data/merge-category";
import { loadRules, saveRules } from "../src/apps/money/lib/data/rules";
import {
  saveStarterCategories,
  starterCategories,
} from "../src/apps/money/lib/data/starter-categories";
import { withCategoryBack } from "../src/apps/money/lib/data/undo-merge";
import { unnamedTransfers } from "../src/apps/money/lib/data/unnamed-transfers";
import { V } from "../src/apps/money/lib/model";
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

  it("finishes after stopping between two months of budgets, or before the transactions", async () => {
    const { client, state, id, add, budgets } = await setup();
    await add("one", "coffee");
    for (const [month, minor] of [
      ["2026-11", 5000],
      ["2026-12", 4000],
    ] as const)
      await saveBudgetAssignments(
        client,
        month,
        [
          { categoryId: id("coffee"), amount: GBP(minor) },
          { categoryId: id("out"), amount: GBP(100) },
        ],
        [],
      );
    for (const stop of ["budgets/2026-12.ttl", "transactions/2026-11.ttl"]) {
      state.fail = (url, method) => (method === "PUT" && url.endsWith(stop) ? 500 : undefined);
      await expect(mergeCategory(client, id("coffee"), id("out"))).rejects.toThrow();
      expect((await allTransactions(client))[0]?.category).toBe(id("coffee"));
    }
    state.fail = () => undefined;
    await mergeCategory(client, id("coffee"), id("out"));
    expect(await budgets()).toEqual({ "2026-11": { out: 5100 }, "2026-12": { out: 4100 } });
    expect((await allTransactions(client))[0]?.category).toBe(id("out"));
  });

  it("takes a category off income only when no category stops being income by it", async () => {
    const { client, state, id, add, budgets } = await setup();
    await saveCategories(client, (now) => [
      ...now,
      { id: id("salary"), label: "Salary", parent: id("income") },
      { id: id("bonus"), label: "Bonus", parent: id("salary") },
    ]);
    await add("pay", "salary");
    await saveBudgetAssignments(
      client,
      "2026-11",
      [{ categoryId: id("food"), amount: GBP(500) }],
      [],
    );
    const ready = async () =>
      budgetView(
        await loadBudgetHistory(client),
        await allTransactions(client),
        (await loadCategories(client)).categories,
        "2026-11",
        [],
        "2026-11",
      ).current.currencies[0]?.availableToBudget;
    const before = [await ready(), await budgets(), await loadCategories(client)];
    let writes = 0;
    state.fail = (_url, method) => {
      if (method !== "GET") writes++;
      return undefined;
    };
    // Pay under Salary used to become money set aside, and the budget over-assigned.
    const refused = "Salary and Bonus count as income because they are under Income.";
    await expect(deleteCategory(client, id("income"))).rejects.toThrow(refused);
    await expect(mergeCategory(client, id("income"), id("salary"))).rejects.toThrow(refused);
    await expect(mergeCategory(client, id("income"), id("food"))).rejects.toThrow(refused);
    expect(writes).toBe(0);
    expect([await ready(), await budgets(), await loadCategories(client)]).toEqual(before);
    // One under it leaves its children where they still count.
    await mergeCategory(client, id("salary"), id("income"));
    expect(await ready()).toBe(before[0]);
    await expect(deleteCategory(client, id("income"), id("food"))).rejects.toThrow(
      "Bonus counts as income because it is under Income. Delete or merge it first.",
    );
  });

  it("moves transfers that carry the category too, and they stay transfers", async () => {
    const { client, id, account, add, budgets } = await setup();
    await add("one", "coffee");
    const pot = await createAccount(client, "pot", {
      name: "Pot",
      type: "savings",
      currency: "GBP",
      openingBalance: "0",
      date: "2026-01-01",
    });
    const accounts = await listAccounts(client, "2026-12-24");
    const [from, to] = [account.id, pot.id].map((key) => accounts.find((row) => row.id === key));
    if (!from || !to) throw new Error("Missing fixture");
    await createTransfer(client, "t", from, to, "2026-11-04", "3", "Saving");
    // Another app's transfer that names no accounts.
    const old = await add("old", "coffee");
    const store = storeOf(client);
    const month = await store.read("transactions/2026-11.ttl");
    const leg = month.document.transactions().find((row) => row.debitAccount);
    if (!leg) throw new Error("Missing fixture");
    month.document.node(leg.id).category = id("coffee");
    month.document.node(old.id).types.add(V.transferClass);
    await store.write(month.url, month.document, month.condition);
    await saveBudgetAssignments(
      client,
      "2026-11",
      [{ categoryId: id("coffee"), amount: GBP(5000) }],
      [],
    );
    const before = await allTransactions(client);
    expect(before.filter((row) => row.category === id("coffee"))).toHaveLength(3);
    // The budget used to move, and then nothing else could, however often it was tried.
    await mergeCategory(client, id("coffee"), id("out"));
    const byId = (rows: typeof before) => [...rows].sort((a, b) => a.id.localeCompare(b.id));
    expect(byId(await allTransactions(client))).toEqual(
      byId(before.map((row) => (row.category ? { ...row, category: id("out") } : row))),
    );
    const { document } = await store.read("transactions/2026-11.ttl");
    expect(document.node(leg.id).types.has(V.transferClass)).toBe(true);
    expect(unnamedTransfers(document)).toEqual([old.id]);
    expect(await budgets()).toEqual({ "2026-11": { out: 5000 } });
    // A selection still has to leave them out.
    await expect(bulkCategorise(client, [leg.id], id("out"))).rejects.toThrow("Transfer legs");
  });

  it("changes nothing when the other category is gone, or nowhere is given for what it holds", async () => {
    const { client, id, add, budgets } = await setup();
    await add("one", "coffee");
    const set = [{ categoryId: id("coffee"), amount: GBP(5000) }];
    await saveBudgetAssignments(client, "2026-11", set, []);
    await expect(mergeCategory(client, id("coffee"), id("gone"))).rejects.toThrow(
      "Choose another category",
    );
    await expect(mergeCategory(client, id("coffee"))).rejects.toThrow("in use");
    expect(await budgets()).toEqual({ "2026-11": { coffee: 5000 } });
  });

  it("gives back the budget and drops the rules of one that no transaction uses", async () => {
    const { client, state, id, budgets } = await setup();
    const rule = (key: string, name: string) =>
      ({ id: key, match: "contains", value: key, category: id(name) }) as const;
    await saveRules(client, () => [rule("beans", "coffee"), rule("pizza", "out")]);
    await expect(deleteUnusedCategory(client, id("coffee"))).rejects.toThrow(CATEGORY_HAS_PLANS);
    await saveBudgetAssignments(
      client,
      "2026-11",
      [{ categoryId: id("food"), amount: GBP(5000) }],
      [],
    );
    await expect(deleteUnusedCategory(client, id("food"))).rejects.toThrow(CATEGORY_HAS_PLANS);
    expect((await loadCategories(client)).categories).toHaveLength(5);
    await mergeCategory(client, id("coffee"));
    await mergeCategory(client, id("food"));
    expect(await budgets()).toEqual({ "2026-11": {} });
    expect((await loadRules(client)).rules).toEqual([rule("pizza", "out")]);
    await deleteUnusedCategory(client, id("beans"));
    // Again, or on another device: it is gone either way.
    await mergeCategory(client, id("beans"));
    state.fail = (url) => (url.endsWith("rules.json") ? 500 : undefined);
    await expect(deleteUnusedCategory(client, id("income"))).rejects.toThrow();
    expect((await loadCategories(client)).categories.map((row) => row.label).sort()).toEqual([
      "Eating out",
      "Income",
    ]);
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
  if (!gone) throw new Error("Missing what Undo needs");
  // Gone already, on another device: there is nothing for Undo to write.
  expect(await deleteAccount(client, other.id)).toBeUndefined();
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

it("puts an account back when something is added to it while it is deleted", async () => {
  const { client, state, account, add } = await setup();
  const labels = async () => (await listAccounts(client, "2026-12-24")).map((row) => row.label);
  let racing: Promise<unknown> | undefined;
  const late: MoneyClient = {
    ...client,
    fetch: async (input, init) => {
      if (init?.method === "DELETE") {
        racing ??= add("late");
        await racing;
      }
      return client.fetch(input, init);
    },
  };
  await expect(deleteAccount(late, account.id)).rejects.toThrow(ACCOUNT_IN_USE);
  expect(await labels()).toEqual(["Main"]);
  expect(await allTransactions(client)).toHaveLength(1);
  const spare = await createAccount(client, "spare", {
    name: "Spare",
    type: "cash",
    currency: "GBP",
    openingBalance: "0",
    date: "2026-01-01",
  });
  // Nobody can say whether something was added, so it stays too.
  let gone = false;
  state.fail = (url, method) => {
    if (method === "DELETE") gone = true;
    return gone && method === "GET" && url.endsWith("transactions/") ? 500 : undefined;
  };
  await expect(deleteAccount(client, spare.id)).rejects.toThrow();
  state.fail = () => undefined;
  expect((await labels()).sort()).toEqual(["Main", "Spare"]);
});

/** An account by itself, and a connection that is lost once its DELETE has reached the pod. */
async function losingSignal(answered: boolean) {
  const { client } = await setup();
  const spare = await createAccount(client, "spare", {
    name: "Spare",
    type: "savings",
    currency: "GBP",
    openingBalance: "120",
    date: "2026-01-01",
  });
  let lost = false;
  const phone: MoneyClient = {
    ...client,
    fetch: async (input, init) => {
      if (lost) throw new TypeError("Failed to fetch");
      const response = await client.fetch(input, init);
      if (init?.method !== "DELETE") return response;
      lost = true;
      if (!answered) throw new TypeError("Failed to fetch");
      return response;
    },
  };
  const labels = async () => (await listAccounts(client, "2026-12-24")).map((row) => row.label);
  const failed = await deleteAccount(phone, spare.id).then(
    () => undefined,
    (cause) => cause as PartlyDeletedError<Awaited<ReturnType<typeof deleteAccount>>>,
  );
  return { client, labels, failed };
}
it.each([
  ["just after an account is deleted", true, ACCOUNT_NOT_CHECKED],
  ["before the pod's answer to the delete arrives", false, ACCOUNT_MAYBE_DELETED],
] as const)("keeps what brings an account back when the signal goes %s", async (_, answered, says) => {
  // The account used to be gone for good, with only "Failed to fetch" to say so.
  const { client, labels, failed } = await losingSignal(answered);
  expect(await labels()).toEqual(["Main"]);
  expect(failed).toBeInstanceOf(PartlyDeletedError);
  expect([failed?.message, failed?.action]).toEqual([says, "Put it back"]);
  if (!failed?.deleted) throw new Error("Missing what Put it back needs");
  await restoreAccount(client, failed.deleted);
  const [back] = (await listAccounts(client, "2026-12-24")).filter((row) => row.label === "Spare");
  expect(back).toMatchObject({ type: "savings", currentBalance: "120" });
});

it("goes by what the pod holds when the answer to an account's delete is an error", async () => {
  const { client, state } = await setup();
  const make = (key: string) =>
    createAccount(client, key, {
      name: key,
      type: "cash",
      currency: "GBP",
      openingBalance: "0",
      date: "2026-01-01",
    });
  const one = await make("one");
  const late: MoneyClient = {
    ...client,
    fetch: async (input, init) => {
      const response = await client.fetch(input, init);
      return init?.method === "DELETE" ? new Response(null, { status: 502 }) : response;
    },
  };
  // It did go, so it is a delete like any other, with Undo.
  expect(await deleteAccount(late, one.id)).toMatchObject({ exists: true });
  const two = await make("two");
  state.fail = (_url, method) => (method === "DELETE" ? 503 : undefined);
  await expect(deleteAccount(client, two.id)).rejects.toMatchObject({ status: 503 });
});

it("says that an account can be put back when something was added to it and it is gone", async () => {
  const { client, state, account, add } = await setup();
  let gone = false;
  state.fail = (url, method) =>
    gone && method === "PUT" && url.includes("accounts/") ? 503 : undefined;
  const racing: MoneyClient = {
    ...client,
    fetch: async (input, init) => {
      if (init?.method === "DELETE") {
        await add("late");
        gone = true;
      }
      return client.fetch(input, init);
    },
  };
  await expect(deleteAccount(racing, account.id)).rejects.toMatchObject({
    message: ACCOUNT_USED_MEANWHILE,
    action: "Put it back",
    deleted: { exists: true },
  });
});

it("reads past imports together, once, and isn't stopped by one that can't be read as a plan", async () => {
  const { client, account } = await setup();
  const store = storeOf(client);
  for (let index = 0; index < 12; index++)
    await store.put(
      `statements/statement-${index.toString(16)}.import.json`,
      index ? JSON.stringify({ status: "completed", account: account.id }) : "{ not JSON",
      "application/json",
      { create: true },
    );
  let reads = 0;
  let open = 0;
  let most = 0;
  const counting: MoneyClient = {
    ...client,
    fetch: async (input, init) => {
      if (!String(input).endsWith(".import.json")) return client.fetch(input, init);
      reads++;
      most = Math.max(most, ++open);
      const response = await client.fetch(input, init);
      open--;
      return response;
    },
  };
  // One after another, and all of them twice, kept the pod busy while the account was at risk.
  expect(await deleteAccount(counting, account.id)).toBeDefined();
  expect(reads).toBe(12);
  expect(most).toBeGreaterThan(1);
});
it("keeps an account when a past import can't be read at all", async () => {
  const { client, state, account } = await setup();
  await storeOf(client).put("statements/statement-a.import.json", "{}", "application/json", {
    create: true,
  });
  state.fail = (url) => (url.endsWith(".import.json") ? 500 : undefined);
  await expect(deleteAccount(client, account.id)).rejects.toMatchObject({ status: 500 });
  state.fail = () => undefined;
  expect(await listAccounts(client, "2026-12-24")).toHaveLength(1);
});

it("keeps an account that an unfinished import still has rows for", async () => {
  const { client, state, account } = await setup();
  const text = "Date,Payee,Amount\n2026-11-03,A,-1";
  const { options } = suggestMapping(text);
  const rows = await previewImport(client, account.id, "GBP", text, "csv", options);
  const run = (recover = false) =>
    commitImport(client, account.id, "GBP", text, "csv", options, rows, () => {}, recover);
  state.fail = (url, method) =>
    method === "PUT" && url.includes("transactions/") ? 500 : undefined;
  await expect(run()).rejects.toThrow();
  state.fail = () => undefined;
  expect(await allTransactions(client)).toEqual([]);
  await expect(deleteAccount(client, account.id)).rejects.toThrow(UNFINISHED_IMPORT_HERE);
  // One for another account, and a finished one, are no reason to keep this one.
  const other = await createAccount(client, "other", {
    name: "Other",
    type: "cash",
    currency: "GBP",
    openingBalance: "0",
    date: "2026-01-01",
  });
  expect(await deleteAccount(client, other.id)).toBeDefined();
  await run(true);
  await expect(deleteAccount(client, account.id)).rejects.toThrow(ACCOUNT_IN_USE);
});
