// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { describe, expect, it, vi } from "vitest";
import { money } from "../src/apps/money/lib/budget";
import type { BudgetTarget } from "../src/apps/money/lib/budget/targets";
import { createAccount } from "../src/apps/money/lib/data/accounts";
import {
  budgetView,
  loadBudgetHistory,
  saveBudgetAssignments,
} from "../src/apps/money/lib/data/budget";
import { saveCategories } from "../src/apps/money/lib/data/categories";
import { type MoneyClient, provision, storeOf } from "../src/apps/money/lib/data/container";
import { addTransaction } from "../src/apps/money/lib/data/ledger";
import { mergeCategory } from "../src/apps/money/lib/data/merge-category";
import { loadTargets, saveTarget } from "../src/apps/money/lib/data/targets";
import { setAsideForTarget } from "../src/apps/money/state/fund-target";
import { readMoneySnapshot } from "../src/apps/money/state/read-snapshot";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const today = "2026-11-20";
const month = "2026-11";
const root = "https://my-targets.example/";
const url = `${root}money/budgets/targets.ttl`;
const food = `${root}money/categories.ttl#food`;
const bus = `${root}money/categories.ttl#bus`;
const income = `${root}money/categories.ttl#income`;
const row = (minor: number, categoryId = food) => ({ categoryId, amount: money("GBP", minor) });
const target: BudgetTarget = { ...row(18000), start: month, end: "2027-01-31" };
const other: BudgetTarget = { ...row(5100, bus), start: month, repeat: "P1M" };
const later: BudgetTarget = { ...row(18000), start: month, repeat: "P1Y" };

async function setup() {
  const pod = createDemoPod({ root, latency: 0 });
  const seen: Request[] = [];
  const client: MoneyClient = {
    storageUrl: root,
    webId: `${root}profile#me`,
    mode: "demo",
    fetch: async (input, init) => {
      seen.push(new Request(input, init));
      return pod.fetch(input, init);
    },
  };
  await provision(client);
  await saveCategories(client, () => [
    { id: food, label: "Food" },
    { id: bus, label: "Bus" },
    { id: income, label: "Income" },
  ]);
  const main = await createAccount(client, "main", {
    name: "Main",
    type: "current",
    currency: "GBP",
    openingBalance: "0",
    date: "2026-11-01",
  });
  await addTransaction(client, "pay", {
    account: main.id,
    amount: "100",
    currency: "GBP",
    postingTime: "2026-11-02",
    description: "Pay",
  });
  const snapshot = () => readMoneySnapshot(client, today);
  const fund = (minor: number) => setAsideForTarget(client, target, month, today, minor);
  return { client, seen, snapshot, fund };
}

describe("private target file", () => {
  it("reads listed targets once and keeps them out of monthly history", async () => {
    const { client, seen, snapshot } = await setup();
    expect((await snapshot()).targets).toEqual([]);
    expect(seen.some((request) => request.url === url)).toBe(false);
    expect(await loadTargets(client)).toEqual([]);
    await saveTarget(client, target, undefined);
    expect(
      seen.find((r) => r.url === url && r.method === "PUT")?.headers.get("if-none-match"),
    ).toBe("*");
    await saveBudgetAssignments(client, month, [row(250)], []);
    seen.length = 0;
    expect(await loadBudgetHistory(client)).toEqual([{ month, assignments: [row(250)] }]);
    expect(seen.some((r) => r.url === url)).toBe(false);
    expect(await snapshot()).toMatchObject({
      targets: [target],
      budgets: [{ month, assignments: [row(250)] }],
      problems: [],
    });
    expect(seen.filter((r) => r.url === url)).toHaveLength(1);
  });
  it("edits one record with a precondition and keeps the other category, even on retry", async () => {
    const { client, seen } = await setup();
    await saveTarget(client, target, undefined);
    await saveTarget(client, other, undefined);
    await saveTarget(client, later, target);
    expect(
      seen
        .filter((r) => r.url === url && r.method === "PUT")
        .at(-1)
        ?.headers.get("if-match"),
    ).toBeTruthy();
    await saveTarget(client, later, target);
    expect(seen.filter((r) => r.url === url && r.method === "PUT")).toHaveLength(3);
    expect(await loadTargets(client)).toEqual([later, other]);
    await expect(saveTarget(client, { ...target, end: "2027-05" }, target)).rejects.toMatchObject({
      status: 412,
    });
    await expect(saveTarget(client, undefined, target)).rejects.toMatchObject({ status: 412 });
    await expect(saveTarget(client, target, undefined)).rejects.toMatchObject({ status: 412 });
    expect(await loadTargets(client)).toEqual([later, other]);
    await saveTarget(client, undefined, later);
    await saveTarget(client, undefined, later);
    expect(await loadTargets(client)).toEqual([other]);
    await saveTarget(client, later, undefined);
    expect(await loadTargets(client)).toEqual([other, later]);
  });
  it("rejects a different category or currency, bad input and targets for income", async () => {
    const { client, seen } = await setup();
    await expect(saveTarget(client, undefined, undefined)).rejects.toThrow();
    await expect(saveTarget(client, target, other)).rejects.toThrow();
    await expect(
      saveTarget(client, { ...target, amount: money("EUR", 21) }, target),
    ).rejects.toThrow();
    await expect(saveTarget(client, { ...target, end: "bad" }, undefined)).rejects.toThrow();
    await expect(
      saveTarget(client, { ...target, categoryId: income }, undefined),
    ).rejects.toMatchObject({ status: 412 });
    expect(seen.some((r) => r.url === url && r.method === "PUT")).toBe(false);
  });
  it("checks a lost precondition against the actual write and does not replay it", async () => {
    const { client, seen } = await setup();
    const race: MoneyClient = {
      ...client,
      fetch: async (input, init) => {
        const actual = await client.fetch(input, init);
        return String(input) === url && init?.method === "PUT"
          ? new Response(null, { status: 412 })
          : actual;
      },
    };
    await saveTarget(race, target, undefined);
    expect(await loadTargets(client)).toEqual([target]);
    expect(seen.filter((r) => r.url === url && r.method === "PUT")).toHaveLength(1);
  });
  it("keeps monthly figures readable when the targets are denied, missing or malformed", async () => {
    const { client } = await setup();
    await saveTarget(client, target, undefined);
    await saveBudgetAssignments(client, month, [row(4000)], []);
    for (const status of [403, 404, 200]) {
      const broken: MoneyClient = {
        ...client,
        fetch: async (input, init) =>
          String(input) === url
            ? new Response("bad file", { status, headers: { "Content-Type": "text/turtle" } })
            : client.fetch(input, init),
      };
      const snap = await readMoneySnapshot(broken, today);
      expect(snap.problems).toMatchObject([{ kind: "targets", url }]);
      expect(snap.incomplete.budgets).toBe(false);
      expect(snap.budgets).toEqual([{ month, assignments: [row(4000)] }]);
      await expect(setAsideForTarget(broken, target, month, today, 2000)).rejects.toThrow();
      await expect(saveTarget(broken, later, target)).rejects.toThrow();
    }
    expect(await loadTargets(client)).toEqual([target]);
  });
});

describe("set aside from money ready to assign", () => {
  it("serialises two tabs funding different months and categories from the same £100", async () => {
    const { client, snapshot } = await setup();
    const first: BudgetTarget = { ...row(10000), start: "2026-12", repeat: "P1M" };
    const second = { ...first, categoryId: bus };
    await saveTarget(client, first, undefined);
    await saveTarget(client, second, undefined);
    const attempts = await Promise.allSettled([
      setAsideForTarget(client, first, "2026-12", today, 10000),
      setAsideForTarget({ ...client }, second, "2027-01", today, 10000),
    ]);
    const { budgets, transactions, categories } = await snapshot();
    const { current } = budgetView(budgets, transactions, categories, "2026-12", [], month);
    expect(current.currencies[0]?.availableToBudget).toBe(0);
    expect(attempts.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(budgets).toHaveLength(1);
  });

  function afterWrite(client: MoneyClient, change: () => Promise<unknown>): MoneyClient {
    let changed = false;
    return {
      ...client,
      fetch: async (input, init) => {
        const response = await client.fetch(input, init);
        if (!changed && init?.method === "PUT" && String(input).endsWith("/budgets/2026-12.ttl")) {
          changed = true;
          await change();
        }
        return response;
      },
    };
  }

  it.each([
    ["2026-11", 10000],
    ["2027-01", 6500],
  ] as const)("takes the contribution back if a different device reserves money in %s during the write", async (otherMonth, reserved) => {
    const { client } = await setup();
    const goal: BudgetTarget = { ...row(10000), start: "2026-12", repeat: "P1M" };
    await saveTarget(client, goal, undefined);
    await saveBudgetAssignments(client, "2026-12", [row(500)], []);
    const racing = afterWrite(client, () =>
      saveBudgetAssignments(client, otherMonth, [row(reserved, bus)], []),
    );
    await expect(setAsideForTarget(racing, goal, "2026-12", today, 9500)).rejects.toThrow(
      /put back/i,
    );
    const history = await loadBudgetHistory(client);
    expect(history.find((file) => file.month === "2026-12")?.assignments).toEqual([row(500)]);
    expect(history.find((file) => file.month === otherMonth)?.assignments).toEqual([
      row(reserved, bus),
    ]);
  });

  it("does not claim an assignment changed again while there is still money ready", async () => {
    const { client } = await setup();
    await saveTarget(client, target, undefined);
    const racing = afterWrite(client, () =>
      saveBudgetAssignments(client, "2026-12", [row(3400)], [row(9000)]),
    );
    await expect(setAsideForTarget(racing, target, "2026-12", today, 9000)).rejects.toThrow(
      /check.*ready to assign/i,
    );
    expect((await loadBudgetHistory(client))[0]?.assignments).toEqual([row(3400)]);
  });

  it("does not promise success or retry when the answer to the write is lost", async () => {
    const { client, seen } = await setup();
    await saveTarget(client, target, undefined);
    const lost = afterWrite(client, async () => {
      throw new TypeError("Lost connection");
    });
    await expect(setAsideForTarget(lost, target, "2026-12", today, 9000)).rejects.toThrow(
      /check.*ready to assign/i,
    );
    expect((await loadBudgetHistory(client))[0]?.assignments).toEqual([row(9000)]);
    expect(
      seen.filter((r) => r.url.endsWith("/budgets/2026-12.ttl") && r.method === "PUT"),
    ).toHaveLength(1);
  });

  it("checks the pool even without Web Locks and leaves a later change in place", async () => {
    const { client } = await setup();
    await saveTarget(client, target, undefined);
    const racing = afterWrite(client, async () => {
      await saveBudgetAssignments(client, "2027-01", [row(10000, bus)], []);
      await saveBudgetAssignments(client, "2026-12", [row(3400)], [row(9000)]);
    });
    vi.stubGlobal("navigator", {});
    try {
      await expect(setAsideForTarget(racing, target, "2026-12", today, 9000)).rejects.toThrow(
        /check.*ready to assign/i,
      );
    } finally {
      vi.unstubAllGlobals();
    }
    expect((await loadBudgetHistory(client))[0]?.assignments).toEqual([row(3400)]);
  });

  it.each([
    "read",
    "restore",
  ] as const)("warns if the post-write %s fails and never promises success", async (failure) => {
    const { client } = await setup();
    await saveTarget(client, target, undefined);
    let written = false;
    const racing = afterWrite(client, async () => {
      written = true;
      await saveBudgetAssignments(client, "2027-01", [row(10000, bus)], []);
    });
    const broken: MoneyClient = {
      ...racing,
      fetch: (input, init) => {
        const refuse =
          failure === "read"
            ? String(input).endsWith("/transactions/2026-11.ttl")
            : String(input).endsWith("/budgets/2026-12.ttl") && init?.method === "PUT";
        if (written && refuse) return Promise.resolve(new Response(null, { status: 403 }));
        return racing.fetch(input, init);
      },
    };
    await expect(setAsideForTarget(broken, target, "2026-12", today, 9000)).rejects.toThrow(
      /check.*ready to assign/i,
    );
    expect((await loadBudgetHistory(client))[0]?.assignments).toEqual([row(9000)]);
  });

  it.each([
    undefined,
    0,
    1750,
  ])("rejects Undo if a merge wins between its category check and PUT, destination held %s", async (held) => {
    const { client, seen, snapshot } = await setup();
    const goal = { ...row(5000), start: "2026-12", end: "2026-12" };
    await saveBudgetAssignments(client, month, [row(5000)], []);
    const other = held === undefined ? [] : [row(held, bus)];
    await saveBudgetAssignments(client, "2026-12", [row(-5000), ...other], []);
    await saveTarget(client, goal, undefined);
    let waiting = false;
    const racing: MoneyClient = {
      ...client,
      fetch: async (input, init) => {
        if (waiting && init?.method === "PUT" && String(input).endsWith("/budgets/2026-12.ttl")) {
          waiting = false;
          await mergeCategory(client, food, bus);
        }
        return client.fetch(input, init);
      },
    };
    const undo = await setAsideForTarget(racing, goal, "2026-12", today, 5000);
    seen.length = 0;
    waiting = true;
    await expect(undo()).rejects.toMatchObject({ status: 412 });
    expect(waiting).toBe(false);
    const writes = seen.filter((r) => r.method === "PUT" && r.url.endsWith("/budgets/2026-12.ttl"));
    expect(writes).toHaveLength(2);
    expect(writes[0]?.headers.get("if-match")).toBeTruthy();
    expect(writes[1]?.headers.get("if-match")).toBe(writes[0]?.headers.get("if-match"));
    const { categories, transactions, budgets } = await snapshot();
    expect(categories.map(({ id }) => id)).not.toContain(food);
    expect(budgets[0]?.assignments).toContainEqual(row(5000, bus));
    expect(budgets[1]?.assignments).toEqual(other);
    const view = budgetView(budgets, transactions, categories, "2026-12");
    expect(view.current.currencies[0]?.availableToBudget).toBe(5000 - (held ?? 0));
  });
  it("doesn't merge a category that an Undo gives money while the merge runs", async () => {
    const { client, snapshot } = await setup();
    await saveBudgetAssignments(client, month, [row(5000)], []);
    await saveBudgetAssignments(client, "2026-12", [row(0)], []);
    let moved = false;
    const racing: MoneyClient = {
      ...client,
      fetch: async (input, init) => {
        const reply = await client.fetch(input, init);
        // The merge has planned by now, with nothing set for December.
        if (!moved && init?.method === "PUT" && String(input).endsWith(`/budgets/${month}.ttl`)) {
          moved = true;
          await saveBudgetAssignments(client, "2026-12", [row(-5000)], [row(0)]);
        }
        return reply;
      },
    };
    await expect(mergeCategory(racing, food, bus)).rejects.toThrow();
    const { categories, budgets } = await snapshot();
    expect(categories.map(({ id }) => id)).toContain(food);
    expect(budgets[1]?.assignments).toEqual([row(-5000)]);
  });
  it.each([
    "merged",
    "income",
  ] as const)("never undoes a zero assignment into a category now %s", async (change) => {
    const { client } = await setup();
    const goal = { ...row(5000), start: "2026-12", end: "2026-12" };
    await saveBudgetAssignments(client, month, [row(5000)], []);
    await saveBudgetAssignments(client, "2026-12", [row(-5000)], []);
    await saveTarget(client, goal, undefined);
    const undo = await setAsideForTarget(client, goal, "2026-12", today, 5000);
    if (change === "merged") await mergeCategory(client, food, bus);
    else
      await saveCategories(client, (categories) =>
        categories.map((category) =>
          category.id === food ? { ...category, income: true } : category,
        ),
      );
    const before = await loadBudgetHistory(client);
    // A merge takes the emptied row along, so that the month has another version.
    expect(before[1]?.assignments).toEqual(change === "merged" ? [] : [row(0)]);
    if (change === "merged") expect(before[0]?.assignments).toContainEqual(row(5000, bus));
    await expect(undo()).rejects.toMatchObject({ status: 412 });
    expect(await loadBudgetHistory(client)).toEqual(before);
  });

  it("undoes a first assignment, restores a previous one and never changes the target", async () => {
    const { client, fund } = await setup();
    await saveTarget(client, target, undefined);
    const undo = await fund(6000);
    expect(await loadBudgetHistory(client)).toEqual([{ month, assignments: [row(6000)] }]);
    await undo();
    expect(await loadBudgetHistory(client)).toEqual([{ month, assignments: [row(0)] }]);
    await saveBudgetAssignments(client, month, [row(810), row(8000, bus)], [row(0)]);
    const back = await fund(1190);
    expect(await loadBudgetHistory(client)).toEqual([
      { month, assignments: [row(2000), row(8000, bus)] },
    ]);
    await back();
    expect(await loadBudgetHistory(client)).toEqual([
      { month, assignments: [row(810), row(8000, bus)] },
    ]);
    expect(await loadTargets(client)).toEqual([target]);
  });
  it("counts later reservations and refuses stale amounts or another person's change on undo", async () => {
    const { client, fund } = await setup();
    await saveTarget(client, target, undefined);
    await saveBudgetAssignments(client, "2026-12", [row(7000, bus)], []);
    await expect(fund(6000)).rejects.toMatchObject({ status: 412 });
    const undo = await fund(3000);
    await saveBudgetAssignments(client, month, [row(4500)], [row(3000)]);
    await expect(undo()).rejects.toMatchObject({ status: 412 });
    expect((await loadBudgetHistory(client))[0]?.assignments).toEqual([row(4500)]);
    await expect(fund(1500)).rejects.toMatchObject({ status: 412 });
  });
  it("rechecks schedule, need, income and currency immediately before writing", async () => {
    const { client, fund } = await setup();
    await expect(fund(1)).rejects.toMatchObject({ status: 412 });
    await saveTarget(client, target, undefined);
    await expect(fund(0)).rejects.toThrow();
    await expect(fund(1.5)).rejects.toThrow();
    await expect(fund(6001)).rejects.toMatchObject({ status: 412 });
    await expect(setAsideForTarget(client, target, "2027-02", today, 1)).rejects.toMatchObject({
      status: 412,
    });
    const foreign = { ...target, amount: money("EUR", 200) };
    await saveTarget(client, foreign, undefined);
    await expect(setAsideForTarget(client, foreign, month, today, 1)).rejects.toMatchObject({
      status: 412,
    });
    await saveTarget(client, later, target);
    await expect(fund(6000)).rejects.toMatchObject({ status: 412 });
    await saveTarget(client, target, later);
    const incomplete: MoneyClient = {
      ...client,
      fetch: async (input, init) =>
        String(input).endsWith("/transactions/2026-11.ttl")
          ? new Response(null, { status: 403 })
          : client.fetch(input, init),
    };
    await expect(setAsideForTarget(incomplete, target, month, today, 1)).rejects.toThrow();
    expect(await loadBudgetHistory(client)).toEqual([]);
  });
  it("rejects a competing assignment to another category between refresh and conditional write", async () => {
    const { client } = await setup();
    await saveTarget(client, target, undefined);
    await saveBudgetAssignments(client, month, [row(2000, bus)], []);
    let reads = 0;
    const competing: MoneyClient = {
      ...client,
      fetch: async (input, init) => {
        if (
          String(input) === storeOf(client).resolve("budgets/2026-11.ttl") &&
          (init?.method ?? "GET") === "GET" &&
          ++reads === 2
        )
          await saveBudgetAssignments(client, month, [row(9500, bus)], [row(2000, bus)]);
        return client.fetch(input, init);
      },
    };
    await expect(setAsideForTarget(competing, target, month, today, 6000)).rejects.toMatchObject({
      status: 412,
    });
    expect(await loadBudgetHistory(client)).toEqual([{ month, assignments: [row(9500, bus)] }]);
  });
});
