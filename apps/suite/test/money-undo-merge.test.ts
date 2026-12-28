// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { describe, expect, it } from "vitest";
import { money } from "../src/apps/money/lib/budget";
import { createAccount } from "../src/apps/money/lib/data/accounts";
import { loadBudgetHistory, saveBudgetAssignments } from "../src/apps/money/lib/data/budget";
import { loadCategories, reparent, saveCategories } from "../src/apps/money/lib/data/categories";
import { type MoneyClient, provision, storeOf } from "../src/apps/money/lib/data/container";
import {
  addTransaction,
  allTransactions,
  bulkCategorise,
  deleteTransaction,
  PartlyDeletedError,
  updateTransaction,
} from "../src/apps/money/lib/data/ledger";
import {
  deleteUnusedCategory,
  MERGE_STOPPED,
  mergeCategory,
} from "../src/apps/money/lib/data/merge-category";
import { loadRules, saveRules } from "../src/apps/money/lib/data/rules";
import { loadTargets, saveTarget } from "../src/apps/money/lib/data/targets";
import {
  type MergedCategory,
  type NotBack,
  undoMerge,
} from "../src/apps/money/lib/data/undo-merge";
import { type Transaction, V } from "../src/apps/money/lib/model";
import { readMoneySnapshot } from "../src/apps/money/state/read-snapshot";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { must } from "./money/helpers";

const ALL_BACK: NotBack = {
  transactions: 0,
  months: [],
  rules: 0,
  rulesUnreadable: false,
  topLevel: false,
};
const row = (categoryId: string, minor: number, currency = "GBP") => ({
  categoryId,
  amount: money(currency, minor),
});

/**
 * Coffee has two payments in two months, a part of a split one, budgets in two months and two
 * currencies, two rules, a category under it and one over it.
 */
async function setup() {
  const pod = createDemoPod({ root: "https://undo-merge.example/", latency: 0 });
  const state = {
    before: (_url: string, _method: string) => undefined as Response | Error | undefined,
    /** Called once the pod has done it. */
    after: (_url: string, _method: string) => undefined as Response | Error | undefined,
  };
  const client: MoneyClient = {
    storageUrl: pod.root,
    webId: `${pod.root}me`,
    mode: "demo",
    fetch: async (input, init) => {
      const [url, method] = [String(input), init?.method ?? "GET"];
      const early = state.before(url, method);
      if (early instanceof Error) throw early;
      if (early) return early;
      const response = await pod.fetch(input, init);
      const late = state.after(url, method);
      if (late instanceof Error) throw late;
      return late ?? response;
    },
  };
  await provision(client);
  const store = storeOf(client);
  const id = (name: string) => `${store.resolve("categories.ttl")}#${name}`;
  await saveCategories(client, () => [
    { id: id("income"), label: "Income" },
    { id: id("food"), label: "Food" },
    { id: id("coffee"), label: "Coffee", parent: id("food"), income: false },
    { id: id("beans"), label: "Beans", parent: id("coffee") },
    { id: id("out"), label: "Eating out" },
  ]);
  const account = await createAccount(client, "a", {
    name: "Main",
    type: "current",
    currency: "GBP",
    openingBalance: "0",
    date: "2026-01-01",
  });
  const add = (key: string, extra: Partial<Transaction> = {}) =>
    addTransaction(client, key, {
      account: account.id,
      postingTime: "2026-11-03",
      description: key,
      amount: "-5",
      currency: "GBP",
      ...extra,
    });
  await add("nov", { category: id("coffee") });
  await add("dec", { category: id("coffee"), postingTime: "2026-12-03" });
  await add("other", { category: id("out") });
  await add("split", {
    amount: "-12",
    parts: [
      { amount: "-3", category: id("coffee") },
      { amount: "-3", category: id("coffee") },
      { amount: "-3", category: id("out") },
      { amount: "-2", category: id("coffee") },
      { amount: "-1", category: id("beans") },
    ],
  });
  await saveBudgetAssignments(
    client,
    "2026-11",
    [row(id("coffee"), 5000), row(id("coffee"), 700, "EUR"), row(id("out"), 9000)],
    [],
  );
  await saveBudgetAssignments(client, "2026-12", [row(id("coffee"), 4000)], []);
  const rule = (key: string, name: string) =>
    ({ id: key, match: "contains", value: key, category: id(name) }) as const;
  const rules = [rule("r1", "out"), rule("r2", "coffee"), rule("r3", "food"), rule("r4", "coffee")];
  await saveRules(client, () => rules);
  const { categories } = await loadCategories(client);
  const byId = <T extends { id: string }>(rows: readonly T[]) =>
    [...rows].sort((a, b) => a.id.localeCompare(b.id));
  /** All that Money keeps, in an order of its own. */
  const held = async () => ({
    transactions: byId(await allTransactions(client)),
    categories: byId((await loadCategories(client)).categories),
    rules: (await loadRules(client)).rules,
    budgets: (await loadBudgetHistory(client)).map(({ month, assignments }) => [
      month,
      assignments
        .filter(({ amount }) => amount.minor)
        .map(({ categoryId, amount }) => `${categoryId} ${amount.currency} ${amount.minor}`)
        .sort(),
    ]),
  });
  const stored = async (key: string) =>
    must((await allTransactions(client)).find((one) => one.id.endsWith(`#${key}`)));
  const merge = async (into?: string) =>
    must(await mergeCategory(client, id("coffee"), into && id(into)));
  return { client, state, store, id, add, rules, categories, held, stored, merge };
}

describe("undoing a merge", () => {
  it("hides a merged category's target, keeps the other one, and shows both again on Undo", async () => {
    const { client, id, merge } = await setup();
    const goal = { ...row(id("coffee"), 5000), start: "2026-11", repeat: "P1M" as const };
    const other = { ...row(id("out"), 12000), start: "2026-11", end: "2027-01-20" };
    await saveTarget(client, goal, undefined);
    await saveTarget(client, other, undefined);
    const visible = async () => (await readMoneySnapshot(client, "2026-11-20")).targets;
    expect(await visible()).toEqual([goal, other]);
    const merged = await merge("out");
    expect(await visible()).toEqual([other]);
    expect(await loadTargets(client)).toEqual([goal, other]);
    await expect(saveTarget(client, undefined, goal)).rejects.toMatchObject({ status: 412 });
    expect(await undoMerge(client, merged)).toEqual(ALL_BACK);
    expect(await visible()).toEqual([goal, other]);
  });

  it("brings back the category, its place, and all that was moved, and can be run twice", async () => {
    const { client, id, held, merge } = await setup();
    const before = await held();
    const merged = await merge("out");
    const after = await held();
    expect(after.transactions.some((one) => JSON.stringify(one).includes(id("coffee")))).toBe(
      false,
    );
    expect(after.categories.some((one) => one.id === id("coffee"))).toBe(false);
    expect(await undoMerge(client, merged)).toEqual(ALL_BACK);
    expect(await held()).toEqual(before);
    expect(await undoMerge(client, merged)).toEqual(ALL_BACK);
    expect(await held()).toEqual(before);
  });

  it("gives back a budget that went to be assigned, as income has none", async () => {
    const { client, held, merge } = await setup();
    const before = await held();
    const merged = await merge("income");
    expect((await held()).budgets[1]).toEqual(["2026-12", []]);
    expect(await undoMerge(client, merged)).toEqual(ALL_BACK);
    expect(await held()).toEqual(before);
  });

  it("brings all of it back after each way a write can fail, on the next try", async () => {
    // A merge has writes for rules, two months of budgets, two of transactions and the categories.
    for (const lost of [false, true])
      for (let fail = 1; fail <= 6; fail++) {
        const f = await setup();
        const before = await f.held();
        const merged = await f.merge("out");
        let writes = 0;
        const stop = (url: string, method: string) =>
          method === "PUT" && !url.endsWith("/") && ++writes === fail
            ? new TypeError("Failed to fetch")
            : undefined;
        if (lost) f.state.after = stop;
        else f.state.before = stop;
        await expect(undoMerge(f.client, merged)).rejects.toThrow("Failed to fetch");
        expect(await undoMerge(f.client, merged)).toEqual(ALL_BACK);
        expect(await f.held()).toEqual(before);
      }
  });

  it("puts back what a merge that stopped had moved, or lets it be finished and undone", async () => {
    for (const lost of [false, true])
      for (let fail = 1; fail <= 6; fail++) {
        const f = await setup();
        const before = await f.held();
        let writes = 0;
        const stop = (url: string, method: string) =>
          method === "PUT" && !url.endsWith("/") && ++writes === fail
            ? new TypeError("Failed to fetch")
            : undefined;
        if (lost) f.state.after = stop;
        else f.state.before = stop;
        const stopped = await f.merge("out").then(
          (merged) => merged,
          (cause) => cause as PartlyDeletedError<MergedCategory>,
        );
        if (lost && fail === 6) {
          // Everything had gone, so it is a merge like any other: only the answer was lost.
          expect(stopped).not.toBeInstanceOf(Error);
          await undoMerge(f.client, stopped as MergedCategory);
          expect(await f.held()).toEqual(before);
          continue;
        }
        if (!(stopped instanceof PartlyDeletedError)) throw new Error("It should have stopped");
        expect([stopped.message, stopped.action]).toEqual([MERGE_STOPPED, "Put it back"]);
        if (fail % 2) {
          const rest = await f.merge("out");
          await undoMerge(f.client, rest);
        }
        expect(await undoMerge(f.client, stopped.deleted)).toEqual(ALL_BACK);
        expect(await f.held()).toEqual(before);
      }
  });

  it("counts what landed as done, though the pod answered that it had changed", async () => {
    const { client, state, held, merge } = await setup();
    const before = await held();
    const merged = await merge("out");
    const seen = new Set<string>();
    // A proxy sends each write twice, and only passes on the second answer.
    state.after = (url, method) =>
      method === "PUT" && !url.endsWith("/") && !seen.has(url) && seen.add(url)
        ? new Response(null, { status: 412 })
        : undefined;
    expect(await undoMerge(client, merged)).toEqual(ALL_BACK);
    expect(seen.size).toBe(6);
    expect(await held()).toEqual(before);
  });

  it("tells of a payment that is left without a category", async () => {
    const { client, id, stored } = await setup();
    const moved: unknown[] = [];
    const { id: nov } = await stored("nov");
    await bulkCategorise(client, [nov], undefined, id("coffee"), (one) => moved.push(one));
    expect(moved).toEqual([{ id: nov, whole: true, parts: [] }]);
    expect((await stored("nov")).category).toBeUndefined();
  });

  it("offers nothing to put back when the pod refused before anything moved", async () => {
    const { client, state, held, merge } = await setup();
    const before = await held();
    state.before = (_url, method) =>
      method === "PUT" ? new Response(null, { status: 403 }) : undefined;
    const refused = await merge("out").catch((cause) => cause);
    expect(refused).not.toBeInstanceOf(PartlyDeletedError);
    expect(refused).toMatchObject({ status: 403 });
    state.before = () => undefined;
    expect(await held()).toEqual(before);
    // The pod answers with an error of its own, and then not at all.
    let down = false;
    state.before = (_url, method) => {
      if (method === "PUT") down = true;
      return down ? new Response(null, { status: 503 }) : undefined;
    };
    await expect(merge("out")).rejects.toBeInstanceOf(PartlyDeletedError);
    state.before = () => undefined;
    // One that is gone has nothing to say about what happened to it.
    expect(await mergeCategory(client, "https://undo-merge.example/x", undefined)).toBeUndefined();
  });

  it("leaves what was filed elsewhere, deleted or moved on since as the person left it", async () => {
    const { client, id, stored, merge } = await setup();
    const merged = await merge("out");
    // A new name is no reason to stay; another category is. One in another month is found there.
    const nov = await stored("nov");
    await updateTransaction(client, nov, {
      ...nov,
      description: "Bean There",
      postingTime: "2026-10-30",
    });
    const dec = await stored("dec");
    await updateTransaction(client, dec, { ...dec, category: id("food") });
    expect(await undoMerge(client, merged)).toEqual({ ...ALL_BACK, transactions: 1 });
    expect(await stored("nov")).toMatchObject({
      category: id("coffee"),
      description: "Bean There",
      postingTime: "2026-10-30",
    });
    expect((await stored("dec")).category).toBe(id("food"));
    expect((await stored("other")).category).toBe(id("out"));
  });

  it("says nothing about a payment that was deleted since", async () => {
    const { client, stored, merge } = await setup();
    const merged = await merge("out");
    await deleteTransaction(client, await stored("dec"));
    expect(await undoMerge(client, merged)).toEqual(ALL_BACK);
    expect((await allTransactions(client)).some(({ id }) => id.split("#")[1] === "dec")).toBe(
      false,
    );
  });

  it("takes back only the parts that moved, also when one of the same amount went elsewhere", async () => {
    const { client, id, stored, merge } = await setup();
    const merged = await merge("out");
    const split = await stored("split");
    // Three parts of £3 are under Eating out now, one of them its own. One goes to Food, and £2
    // becomes £1 and £1.
    await updateTransaction(client, split, {
      ...split,
      parts: [
        { amount: "-3", category: id("out") },
        { amount: "-3", category: id("out") },
        { amount: "-3", category: id("food") },
        { amount: "-1", category: id("out") },
        { amount: "-1", category: id("out") },
        { amount: "-1", category: id("beans") },
      ],
    });
    expect(await undoMerge(client, merged)).toEqual({ ...ALL_BACK, transactions: 1 });
    const named = async () =>
      must((await stored("split")).parts)
        .map(({ amount, category }) => `${amount} ${category?.split("#")[1]}`)
        .sort();
    const expected = ["-1 beans", "-1 out", "-1 out", "-3 coffee", "-3 food", "-3 out"];
    expect(await named()).toEqual(expected);
    await undoMerge(client, merged);
    expect(await named()).toEqual(expected);
  });

  it("puts back a part whose amount can't be read, and a payment that is filed as a whole too", async () => {
    const { client, store, id, stored, merge } = await setup();
    const { id: split } = await stored("split");
    const url = "transactions/2026-11.ttl";
    const month = await store.read(url);
    const [part] = month.document
      .partNodes(split)
      .filter((node) => month.document.linkIris(node, "category").includes(id("coffee")));
    must(part).amount = undefined;
    month.document.node(split).category = id("coffee");
    await store.write(month.url, month.document, month.condition);
    const using = async (category: string) => {
      const { document } = await store.read(url);
      return [
        document.linkIris(split, "category").includes(category),
        document.partNodes(split).filter((node) => node.category === category).length,
      ];
    };
    expect(await using(id("coffee"))).toEqual([true, 3]);
    const merged = await merge("out");
    expect(await using(id("coffee"))).toEqual([false, 0]);
    expect(await undoMerge(client, merged)).toEqual(ALL_BACK);
    expect(await using(id("coffee"))).toEqual([true, 3]);
    expect(await using(id("out"))).toEqual([false, 1]);
  });

  it("changes nothing but the category of a transfer that carries one", async () => {
    const { client, store, id, held, stored, merge } = await setup();
    const { id: old } = await stored("nov");
    const month = await store.read("transactions/2026-11.ttl");
    month.document.node(old).types.add(V.transferClass);
    await store.write(month.url, month.document, month.condition);
    const before = await held();
    await undoMerge(client, await merge("out"));
    expect(await held()).toEqual(before);
    const { document } = await store.read("transactions/2026-11.ttl");
    expect(document.node(old).types.has(V.transferClass)).toBe(true);
    expect(document.node(old).category).toBe(id("coffee"));
  });

  it("keeps a budget that was changed since, in that month and currency alone", async () => {
    const { client, id, held, merge } = await setup();
    const merged = await merge("out");
    await saveBudgetAssignments(
      client,
      "2026-11",
      [row(id("out"), 20000)],
      [row(id("out"), 14000)],
    );
    expect(await undoMerge(client, merged)).toEqual({ ...ALL_BACK, months: ["2026-11"] });
    expect((await held()).budgets).toEqual([
      ["2026-11", [`${id("coffee")} EUR 700`, `${id("out")} GBP 20000`]],
      ["2026-12", [`${id("coffee")} GBP 4000`]],
    ]);
  });

  it("says so when a month's budget is gone altogether", async () => {
    const { client, store, merge } = await setup();
    const merged = await merge("out");
    const month = await store.read("budgets/2026-12.ttl");
    await store.remove(month.url, month.condition);
    expect(await undoMerge(client, merged)).toEqual({ ...ALL_BACK, months: ["2026-12"] });
  });

  it("gives rules their category back, unless they file elsewhere or are gone by now", async () => {
    const { client, id, rules, merge } = await setup();
    const merged = await merge("out");
    await saveRules(client, (now) =>
      now.map((one) => (one.id === "r2" ? { ...one, value: "espresso" } : one)),
    );
    await undoMerge(client, merged);
    expect((await loadRules(client)).rules).toEqual(
      rules.map((one) => (one.id === "r2" ? { ...one, value: "espresso" } : one)),
    );
    const again = await merge("out");
    await saveRules(client, (now) =>
      now.flatMap((one) =>
        one.id === "r2" ? [] : [one.id === "r4" ? { ...one, category: id("food") } : one],
      ),
    );
    expect(await undoMerge(client, again)).toEqual({ ...ALL_BACK, rules: 1 });
    expect((await loadRules(client)).rules.map((one) => [one.id, one.category])).toEqual([
      ["r1", id("out")],
      ["r3", id("food")],
      ["r4", id("food")],
    ]);
  });

  it("goes on when the rules can't be read any more, and says so", async () => {
    const { client, state, store, merge, stored, id } = await setup();
    const merged = await merge("out");
    state.before = (url, method) =>
      url.endsWith("rules.json") && method === "GET"
        ? new Response(null, { status: 500 })
        : undefined;
    await expect(undoMerge(client, merged)).rejects.toMatchObject({ status: 500 });
    state.before = () => undefined;
    const etag = must((await loadRules(client)).etag);
    await store.put("rules.json", "not json", "application/json", { etag });
    expect(await undoMerge(client, merged)).toEqual({ ...ALL_BACK, rulesUnreadable: true });
    expect((await stored("nov")).category).toBe(id("coffee"));
  });

  it("puts it at the top level when the one over it is gone, and leaves moved children", async () => {
    const { client, id, categories, merge } = await setup();
    const merged = await merge("out");
    await saveCategories(client, (now) =>
      now.flatMap((one) =>
        one.id === id("food") ? [] : [one.id === id("beans") ? reparent(one, id("out")) : one],
      ),
    );
    expect(await undoMerge(client, merged)).toEqual({ ...ALL_BACK, topLevel: true });
    const now = (await loadCategories(client)).categories;
    const coffee = must(categories.find((one) => one.id === id("coffee")));
    expect(now.find((one) => one.id === id("coffee"))).toEqual(reparent(coffee, undefined));
    expect(now.find((one) => one.id === id("beans"))?.parent).toBe(id("out"));
  });
});

describe("undoing a deletion", () => {
  /** Coffee with a budget and rules, but no transactions. */
  async function unused() {
    const f = await setup();
    for (const key of ["nov", "dec", "split"])
      await deleteTransaction(f.client, await f.stored(key));
    return f;
  }
  it("brings back the budget, and its rules in the places they had", async () => {
    const { client, held, merge } = await unused();
    const before = await held();
    const merged = await merge();
    expect((await loadRules(client)).rules.map((one) => one.id)).toEqual(["r1", "r3"]);
    expect(await undoMerge(client, merged)).toEqual(ALL_BACK);
    expect(await undoMerge(client, merged)).toEqual(ALL_BACK);
    expect(await held()).toEqual(before);
  });

  it("puts a rule first when all before it are gone, and not over a newer one for its text", async () => {
    const { client, id, rules, merge } = await unused();
    const merged = await merge();
    const newer = { id: "new", match: "contains", value: "R4", category: id("food") } as const;
    await saveRules(client, () => [newer]);
    expect(await undoMerge(client, merged)).toEqual({ ...ALL_BACK, rules: 1 });
    expect((await loadRules(client)).rules).toEqual([rules[1], newer]);
  });

  it("brings back one that nothing used, with what was under it", async () => {
    const { client, id, held } = await setup();
    await saveCategories(client, (now) => [
      ...now,
      { id: id("walks"), label: "Walks", parent: id("food") },
      { id: id("hills"), label: "Hills", parent: id("walks") },
    ]);
    const before = await held();
    const merged = must(await deleteUnusedCategory(client, id("walks")));
    expect((await loadCategories(client)).categories).toHaveLength(6);
    expect(await undoMerge(client, merged)).toEqual(ALL_BACK);
    expect(await held()).toEqual(before);
  });
});
