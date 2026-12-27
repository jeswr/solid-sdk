// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { describe, expect, it } from "vitest";
import { money } from "../src/apps/money/lib/budget";
import { createAccount, listAccounts } from "../src/apps/money/lib/data/accounts";
import { budgetView, saveBudgetAssignments } from "../src/apps/money/lib/data/budget";
import {
  CATEGORY_IN_USE,
  deleteCategory,
  loadCategories,
  saveCategories,
  usesCategory,
  withCategoryLinks,
} from "../src/apps/money/lib/data/categories";
import { type MoneyClient, provision, storeOf } from "../src/apps/money/lib/data/container";
import { transactionsCsv } from "../src/apps/money/lib/data/download";
import { safeToSpend } from "../src/apps/money/lib/data/figures";
import { commitImport, previewImport, suggestMapping } from "../src/apps/money/lib/data/import";
import {
  addTransaction,
  allTransactions,
  bulkCategorise,
  deleteTransaction,
  documentOf,
  matchesFilters,
  restoreTransaction,
  sameTransaction,
  updateTransaction,
} from "../src/apps/money/lib/data/ledger";
import { mergeCategory } from "../src/apps/money/lib/data/merge-category";
import { recurringPayments } from "../src/apps/money/lib/data/recurring";
import { buildReport, reportRows } from "../src/apps/money/lib/data/reports";
import { categoriseByRules, ruleMatches } from "../src/apps/money/lib/data/rules";
import {
  inCategoryOnly,
  isSplit,
  leftToAssign,
  partLabels,
  portionsOf,
  sameParts,
  withParts,
} from "../src/apps/money/lib/data/splits";
import { undoImport } from "../src/apps/money/lib/data/undo-import";
import { possibleSides } from "../src/apps/money/lib/data/unnamed-transfers";
import type { Transaction } from "../src/apps/money/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { must } from "./money/helpers";

async function setup() {
  const pod = createDemoPod({ root: "https://split.example/", latency: 0 });
  const client: MoneyClient = {
    storageUrl: pod.root,
    webId: `${pod.root}me`,
    mode: "demo",
    fetch: pod.fetch,
  };
  await provision(client);
  const base = storeOf(client).resolve("categories.ttl");
  const id = (name: string) => `${base}#${name}`;
  await saveCategories(client, () => [
    { id: id("income"), label: "Income" },
    { id: id("food"), label: "Food" },
    { id: id("treats"), label: "Treats", parent: id("food") },
    { id: id("home"), label: "Household" },
    { id: id("toys"), label: "Toys" },
  ]);
  const account = await createAccount(client, "a", {
    name: "Main",
    type: "current",
    currency: "GBP",
    openingBalance: "0",
    date: "2026-01-01",
  });
  const { categories } = await loadCategories(client);
  /** A shop of £55: £40 food and £15 for the house, unless said otherwise. */
  const shop = (extra: Partial<Transaction> = {}) => ({
    account: account.id,
    postingTime: "2026-12-03",
    description: "Corner Shop",
    currency: "GBP",
    amount: "-55.00",
    parts: [
      { amount: "-40.00", category: id("food") },
      { amount: "-15.00", category: id("home") },
    ],
    ...extra,
  });
  const add = (key: string, extra?: Partial<Transaction>) =>
    addTransaction(client, key, shop(extra));
  const stored = async (key: string) =>
    must((await allTransactions(client)).find((row) => row.id.endsWith(`#${key}`)));
  /** What another app might do: change one part, and leave the rest as it was. */
  const breakSplit = async (
    key: string,
    change: (part: { amount?: string | undefined }) => void,
  ) => {
    const row = await stored(key);
    const loaded = await storeOf(client).read(documentOf(row.id));
    change(must(loaded.document.partNodes(row.id).find((part) => part.amount === "-15.00")));
    await storeOf(client).write(loaded.url, loaded.document, loaded.condition);
    return stored(key);
  };
  const accounts = () => listAccounts(client, "2026-12-20");
  return { client, id, account, categories, shop, add, stored, breakSplit, accounts };
}

describe("a split payment in the ledger", () => {
  it("is added, changed, put back whole and moved to another month as one payment", async () => {
    const { client, id, add, stored, accounts } = await setup();
    const row = await add("shop");
    expect(await allTransactions(client)).toEqual([row]);
    expect(must((await accounts())[0]).currentBalance).toBe("-55");
    // Saving the same thing twice, after a lost answer, adds nothing.
    expect(await add("shop")).toEqual(row);
    await expect(add("shop", { parts: undefined } as never)).rejects.toThrow();
    const next = withParts({ ...row, amount: "-60.00", postingTime: "2026-11-30" }, [
      { amount: "-45.00", category: id("food") },
      { amount: "-15.00", category: id("toys") },
    ]);
    await updateTransaction(client, row, next);
    const moved = await stored("shop");
    expect(moved).toEqual({ ...next, id: moved.id });
    expect(moved.id).toContain("2026-11.ttl");
    expect(await allTransactions(client)).toHaveLength(1);
    const whole = withParts(moved, undefined, id("food"));
    await updateTransaction(client, moved, whole);
    expect(await stored("shop")).toEqual(whole);
    // Nothing of the parts is left behind.
    const { document } = await storeOf(client).read(documentOf(whole.id));
    expect(document.partNodes(whole.id)).toEqual([]);
    // Somebody split it meanwhile: an edit made from the old view is refused.
    await expect(
      updateTransaction(client, moved, { ...whole, amount: "-1" }),
    ).rejects.toMatchObject({ status: 412 });
  });

  it("comes back with its parts after a delete is undone", async () => {
    const { client, add, stored } = await setup();
    const row = await add("shop");
    const deleted = must(await deleteTransaction(client, row));
    expect(await allTransactions(client)).toEqual([]);
    await restoreTransaction(client, deleted);
    expect(await stored("shop")).toEqual(row);
  });

  it("is told from the same payment with other parts", async () => {
    const { add, id } = await setup();
    const row = await add("shop");
    const parts = must(row.parts);
    expect(sameTransaction(row, { ...row, parts: [...parts].reverse() })).toBe(true);
    expect(
      sameParts(row, { ...row, parts: [{ amount: "-40", category: id("food") }, must(parts[1])] }),
    ).toBe(true);
    for (const other of [
      withParts(row, undefined),
      withParts(row, [must(parts[0]), { amount: "-15.00" }]),
      { ...withParts(row, undefined), brokenParts: parts },
    ])
      expect(sameTransaction(row, other)).toBe(false);
  });
});

describe("what a split payment counts as", () => {
  it("gives each category its part, and every total the whole payment once", async () => {
    const { client, id, add, categories } = await setup();
    await add("shop");
    await add("treat", { amount: "-5", parts: undefined, category: id("treats") } as never);
    await add("half", {
      amount: "-10",
      parts: [{ amount: "-7", category: id("toys") }, { amount: "-3" }],
    });
    const rows = await allTransactions(client);
    const report = buildReport(rows, categories, "GBP", "month", "2026-12-20", { rollUp: true });
    expect(report.expense.amount).toBe("70.00");
    expect(report.categories.map((row) => [row.label, row.amount])).toEqual([
      ["Food", "45.00"],
      ["Household", "15.00"],
      ["Toys", "7.00"],
      ["Uncategorised", "3.00"],
    ]);
    await saveBudgetAssignments(
      client,
      "2026-12",
      [{ categoryId: id("food"), amount: money("GBP", 5000) }],
      [],
    );
    const files = [
      {
        month: "2026-12",
        assignments: [{ categoryId: id("food"), amount: money("GBP", 5000) }],
      },
    ];
    const view = budgetView(files, rows, categories, "2026-12", ["GBP"], "2026-12");
    const spent = Object.fromEntries(
      must(view.current.currencies[0]).envelopes.map((row) => [row.categoryId, row.activity]),
    );
    expect(spent).toMatchObject({
      [id("food")]: -4000,
      [id("home")]: -1500,
      [id("toys")]: -700,
      [id("treats")]: -500,
    });
    expect(view.uncategorised).toBe(1);
  });

  it("splits a refund and pay in the budget, and counts one with two unfiled parts once", async () => {
    const { client, id, add, categories } = await setup();
    await add("refund", {
      amount: "20",
      parts: [
        { amount: "12", category: id("food") },
        { amount: "8", category: id("home") },
      ],
    });
    await add("pay", {
      amount: "100",
      parts: [
        { amount: "90", category: id("income") },
        { amount: "10", category: id("food") },
      ],
    });
    await add("odd", { amount: "-3", parts: [{ amount: "-2" }, { amount: "-1" }] });
    const rows = await allTransactions(client);
    const view = budgetView([], rows, categories, "2026-12", ["GBP"], "2026-12");
    const budget = must(view.current.currencies[0]);
    expect(budget.availableToBudget).toBe(9000);
    expect(budget.envelopes.map((row) => [row.categoryId, row.activity])).toEqual(
      expect.arrayContaining([
        [id("food"), 2200],
        [id("home"), 800],
      ]),
    );
    expect(view.uncategorised).toBe(1);
    expect(reportRows(rows, categories, "GBP").filter((row) => row.kind === "income")).toHaveLength(
      2,
    );
  });

  it("counts by the payment when the parts don't add up or are too exact", async () => {
    const { client, id, add, breakSplit, categories } = await setup();
    await add("shop");
    const row = await breakSplit("shop", (part) => {
      part.amount = "-99";
    });
    expect(row.brokenParts).toHaveLength(2);
    expect(isSplit(row)).toBe(true);
    expect(portionsOf(row)).toEqual([{ amount: "-55.00" }]);
    const report = buildReport([row], categories, "GBP", "month", "2026-12-20");
    expect(report.categories.map((bar) => [bar.label, bar.amount])).toEqual([
      ["Uncategorised", "55.00"],
    ]);
    expect(matchesFilters(row, { category: id("food") }, categories)).toBe(false);
    expect(matchesFilters(row, { category: "uncategorised" }, categories)).toBe(true);
    const exact = {
      ...withParts(row, [{ amount: "-54.995", category: id("food") }, { amount: "-0.005" }]),
    };
    expect(portionsOf(exact)).toEqual([{ amount: "-55.00" }]);
    // Saving something else about it leaves the parts for a person to put right.
    await updateTransaction(client, row, { ...row, description: "Shop" });
    expect((await allTransactions(client))[0]?.brokenParts).toEqual(row.brokenParts);
  });

  it("keeps recurring payments and what is safe to spend to the whole payment", async () => {
    const { client, id, account, add, accounts } = await setup();
    const card = await createAccount(client, "card", {
      name: "Card",
      type: "credit card",
      currency: "GBP",
      openingBalance: "0",
      date: "2026-01-01",
    });
    const parts = [
      { amount: "-30", category: id("food") },
      { amount: "-20", category: id("home") },
    ];
    for (const month of ["09", "10", "11", "12"]) {
      await add(`out${month}`, {
        description: "Card payment",
        amount: "-50",
        postingTime: `2026-${month}-05`,
        parts,
      });
      await add(`in${month}`, {
        description: "Thank you",
        account: card.id,
        amount: "50",
        postingTime: `2026-${month}-06`,
        parts: undefined,
      } as never);
    }
    const rows = await allTransactions(client);
    const payments = recurringPayments(rows, "2026-12-20").filter(
      (p) => p.accountId === account.id,
    );
    expect(payments.map((payment) => payment.amount)).toEqual(["-50.00"]);
    const safe = must(safeToSpend(await accounts(), payments, rows, "GBP", "2026-12-20"));
    // It pays a card that is kept here, so it is no bill as well.
    expect(safe.bills.minor).toBe(0);
    expect(safe.balance.minor).toBe(-20000);
  });
});

describe("finding split payments", () => {
  it("includes only genuinely unassigned parts when reviewing the budget", async () => {
    const { id, add, categories } = await setup();
    const row = await add("shop", {
      parts: [{ amount: "-40", category: id("gone") }, { amount: "-15" }],
    });
    const wanted = { category: "unassigned" };
    expect(matchesFilters(row, wanted, categories)).toBe(true);
    expect(inCategoryOnly([row], wanted.category, categories)[0]?.amount).toBe("-15");
    expect(inCategoryOnly([row], "uncategorised", categories)[0]?.amount).toBe("-55");
    expect(matchesFilters(withParts(row, undefined, id("gone")), wanted, categories)).toBe(false);
    expect(matchesFilters({ ...row, debitAccount: "from" }, wanted, categories)).toBe(false);
    expect(matchesFilters({ ...row, creditAccount: "to" }, wanted, categories)).toBe(false);
  });

  it("finds one by any of its categories, and by the amount of a part", async () => {
    const { id, add, categories } = await setup();
    const row = await add("shop", {
      parts: [{ amount: "-40", category: id("treats") }, { amount: "-15" }],
    });
    const found = (filters: Parameters<typeof matchesFilters>[1]) =>
      matchesFilters(row, filters, categories);
    expect(found({ category: id("treats") })).toBe(true);
    // Under a category that is under it.
    expect(found({ category: id("food") })).toBe(true);
    expect(found({ category: id("home") })).toBe(false);
    expect(found({ category: "uncategorised" })).toBe(true);
    expect(["55", "40", "15.00"].map((query) => found({ query }))).toEqual([true, true, true]);
    expect(["25", "41", "40.50"].map((query) => found({ query }))).toEqual([false, false, false]);
  });

  it("takes only the parts in a category when that category is added up", async () => {
    const { id, add, categories } = await setup();
    const row = await add("shop");
    const whole = { ...withParts(row, undefined, id("food")), id: "whole" };
    const only = (category?: string) =>
      inCategoryOnly([row, whole], category, categories).map(({ amount }) => amount);
    expect(only()).toEqual(["-55.00", "-55.00"]);
    expect(only(id("food"))).toEqual(["-40", "-55.00"]);
    expect(only(id("toys"))).toEqual(["-55.00"]);
    const two = withParts(row, [
      { amount: "-30", category: id("food") },
      { amount: "-20", category: id("treats") },
      { amount: "-5" },
    ]);
    expect(inCategoryOnly([two], id("food"), categories)[0]?.amount).toBe("-50");
    expect(inCategoryOnly([two], "uncategorised", categories)[0]).toEqual({
      ...withParts(row, undefined),
      amount: "-5",
    });
  });

  it("names the parts, largest first and each once", async () => {
    const { id, categories } = await setup();
    expect(
      partLabels(
        [
          { amount: "-5", category: id("home") },
          { amount: "-1", category: "gone" },
          { amount: "-3" },
          { amount: "-40", category: id("food") },
          { amount: "-2", category: id("food") },
        ],
        categories,
      ),
    ).toEqual(["Food", "Household", "Uncategorised"]);
    expect(leftToAssign("55", ["40", "12.5"])).toBe("2.5");
    expect(leftToAssign("55", ["40", "20"])).toBe("-5");
    expect(leftToAssign("-55", ["-40", "-15"])).toBe("0");
  });
});

describe("filing many at once", () => {
  it("never flattens a split payment, by hand or by rule", async () => {
    const { client, id, add, stored, categories } = await setup();
    const row = await add("shop", {
      parts: [{ amount: "-40", category: id("food") }, { amount: "-15" }],
    });
    const plain = await add("plain", { amount: "-3", parts: undefined } as never);
    await expect(bulkCategorise(client, [plain.id, row.id], id("toys"))).rejects.toThrow(
      "filed by its parts",
    );
    expect(await stored("plain")).toEqual(plain);
    const rules = [{ id: "r", match: "contains", value: "corner", category: id("toys") }] as const;
    expect([...ruleMatches(rules, categories, [row, plain]).values()]).toEqual([[plain.id]]);
    expect(await categoriseByRules(client, rules, categories)).toEqual({ filed: 1, skipped: 0 });
    expect(await stored("shop")).toEqual(row);
  });

  it("isn't offered as the other side of a transfer", async () => {
    const { id, account, add } = await setup();
    const row = await add("shop");
    const other = {
      ...withParts(row, undefined),
      id: "x",
      account: "https://b.example/#a",
      amount: "55",
    };
    expect(possibleSides([row], other, account.id)).toEqual([]);
    const whole = withParts(row, undefined, id("food"));
    expect(possibleSides([whole], other, account.id)).toEqual([whole]);
  });
});

describe("deleting and merging categories", () => {
  it("moves only the parts that were in the category", async () => {
    const { client, id, add, stored } = await setup();
    await add("shop");
    await expect(deleteCategory(client, id("home"))).rejects.toThrow(CATEGORY_IN_USE);
    await mergeCategory(client, id("home"), id("toys"));
    expect((await stored("shop")).parts).toEqual([
      { amount: "-40.00", category: id("food") },
      { amount: "-15.00", category: id("toys") },
    ]);
    // Merging the two leaves two parts in one category, which a person can put together.
    await mergeCategory(client, id("toys"), id("food"));
    expect((await stored("shop")).parts?.map((part) => part.category)).toEqual([
      id("food"),
      id("food"),
    ]);
    expect((await loadCategories(client)).categories.map((row) => row.label).sort()).toEqual([
      "Food",
      "Income",
      "Treats",
    ]);
  });

  it("moves parts that don't add up too, also one that can't be read", async () => {
    const { client, id, add, breakSplit, stored } = await setup();
    await add("shop");
    const row = await breakSplit("shop", (part) => {
      part.amount = undefined;
    });
    expect(row.brokenParts).toEqual([{ amount: "-40.00", category: id("food") }]);
    const { document } = await storeOf(client).read(documentOf(row.id));
    const linked = withCategoryLinks(document, row);
    expect([id("food"), id("home"), id("toys")].map((one) => usesCategory(linked, one))).toEqual([
      true,
      true,
      false,
    ]);
    await expect(deleteCategory(client, id("home"))).rejects.toThrow(CATEGORY_IN_USE);
    await mergeCategory(client, id("home"), id("toys"));
    const after = await storeOf(client).read(documentOf(row.id));
    expect(
      [...must(withCategoryLinks(after.document, await stored("shop")).categoryLinks)].sort(),
    ).toEqual([id("food"), id("toys")].sort());
  });

  it("moves a payment's own category when it stands beside parts", async () => {
    const { client, id, add, stored } = await setup();
    const row = await add("shop");
    const loaded = await storeOf(client).read(documentOf(row.id));
    // An app that doesn't know about parts files the payment.
    loaded.document.node(row.id).category = id("home");
    await storeOf(client).write(loaded.url, loaded.document, loaded.condition);
    expect(await stored("shop")).toMatchObject({ category: id("home"), brokenParts: row.parts });
    expect(portionsOf(await stored("shop"))).toEqual([{ amount: "-55.00", category: id("home") }]);
    await mergeCategory(client, id("home"), id("toys"));
    expect(await stored("shop")).toMatchObject({
      category: id("toys"),
      brokenParts: [
        { amount: "-40.00", category: id("food") },
        { amount: "-15.00", category: id("toys") },
      ],
    });
  });
});

describe("statements and files", () => {
  it("downloads one line for the payment, which an import knows for the one it has", async () => {
    const { client, id, account, add, categories, accounts } = await setup();
    const row = await add("shop", {
      parts: [{ amount: "-40", category: id("food") }, { amount: "-15" }],
    });
    const plain = await add("plain", {
      amount: "-3",
      parts: undefined,
      category: id("toys"),
    } as never);
    const csv = transactionsCsv([row, plain], await accounts(), categories);
    expect(csv.split("\r\n").slice(0, 3)).toEqual([
      "\uFEFFDate,Account,Payee,Category,Amount,Currency,Transfer partner,Notes,Split",
      "2026-12-03,Main,Corner Shop,Split,-55.00,GBP,,,Food -40.00; Uncategorised -15.00",
      "2026-12-03,Main,Corner Shop,Toys,-3.00,GBP,,,",
    ]);
    // No column that says nothing.
    expect(transactionsCsv([plain], await accounts(), categories)).not.toContain("Split");
    const { options } = suggestMapping(csv);
    const preview = await previewImport(client, account.id, "GBP", csv, "csv", options);
    expect(preview.map((line) => line.duplicate)).toEqual([true, true]);
  });

  it("knows a bank's line for a payment that was split, and undo keeps one split since", async () => {
    const { client, id, account, stored } = await setup();
    const text = "Date,Description,Amount\n2026-12-03,Corner Shop,-55\n2026-12-04,Milk,-1\n";
    const { options } = suggestMapping(text);
    const preview = () => previewImport(client, account.id, "GBP", text, "csv", options);
    const made = await commitImport(
      client,
      account.id,
      "GBP",
      text,
      "csv",
      options,
      await preview(),
      () => {},
    );
    const [row] = made.transactions;
    await updateTransaction(
      client,
      must(row),
      withParts(must(row), [
        { amount: "-40", category: id("food") },
        { amount: "-15", category: id("home") },
      ]),
    );
    expect((await preview()).map((line) => line.duplicate)).toEqual([true, true]);
    expect(await undoImport(client, made)).toEqual({ removed: 1, kept: 1 });
    expect((await stored(must(row).id.split("#")[1] as string)).parts).toHaveLength(2);
  });
});
