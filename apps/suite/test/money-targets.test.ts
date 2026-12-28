// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { NS } from "@jeswr/suite-vocab";
import { LiteralAs, LiteralFrom, SetFrom } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { describe, expect, it } from "vitest";
import { money } from "../src/apps/money/lib/budget";
import {
  type BudgetTarget,
  targetProgress,
  validateTarget,
} from "../src/apps/money/lib/budget/targets";
import {
  MoneyDocument,
  parseMoney,
  putMoney,
  serialiseMoney,
} from "../src/apps/money/lib/model/rdf";
import {
  putTarget,
  readTargets,
  removeTarget,
  TargetNode,
} from "../src/apps/money/lib/model/targets";
import { must } from "./money/helpers";

const url = "https://targets.example/money/budgets/targets.ttl";
const food = "https://targets.example/money/categories.ttl#food";
const due: BudgetTarget = {
  categoryId: food,
  amount: money("GBP", 10000),
  start: "2026-11",
  end: "2027-01-31",
};
const monthly: BudgetTarget = {
  categoryId: food,
  amount: money("GBP", 2500),
  start: "2026-11",
  repeat: "P1M",
};
const yearly: BudgetTarget = { ...monthly, repeat: "P1Y", amount: money("JPY", 12000) };
describe("how much to set aside", () => {
  it.each([
    ["deadline", due, "2026-12"],
    ["yearly", { ...yearly, amount: money("GBP", 10000) }, "2027-09"],
  ] as const)("caps a %s contribution at the balance still missing after money was moved out", (_, goal, selected) => {
    const progress = (assigned: number) =>
      targetProgress(goal, selected, { rollover: 20000, assigned }, 20000);
    expect(progress(-8000)).toMatchObject({ monthsLeft: 2, needed: 0, setAside: 0 });
    expect(progress(-10000)).toMatchObject({ needed: 0, setAside: 0 });
    expect(progress(-10001)).toMatchObject({ needed: 1, setAside: 1 });
    expect(progress(-12000)).toMatchObject({ needed: 2000, setAside: 2000 });
  });
  it("spreads what remains across the months left including this month, then deducts this month's assignment", () => {
    expect(targetProgress(due, "2026-11", { rollover: 1000, assigned: 2000 }, 400)).toEqual({
      status: "active",
      monthsLeft: 3,
      needed: 1000,
      setAside: 400,
    });
    expect(targetProgress(due, "2026-12", { rollover: 4000, assigned: 500 }, 9900)).toMatchObject({
      monthsLeft: 2,
      needed: 2500,
      setAside: 2500,
    });
    expect(targetProgress(due, "2027-01", { rollover: 7800, assigned: 100 }, -10)).toMatchObject({
      monthsLeft: 1,
      needed: 2100,
      setAside: 0,
    });
  });
  it("rounds up one minor unit, with no rounding drift on the final payment", () => {
    expect(targetProgress(due, "2026-11", undefined, 20000)).toMatchObject({ needed: 3334 });
    expect(targetProgress(due, "2026-12", { rollover: 3334, assigned: 0 }, 1200)).toMatchObject({
      needed: 3333,
    });
    expect(targetProgress(due, "2027-01", { rollover: 6667, assigned: 0 }, 1200)).toMatchObject({
      needed: 3333,
    });
    expect(
      targetProgress({ ...due, amount: money("KWD", 2) }, "2026-11", undefined, 5),
    ).toMatchObject({ setAside: 1 });
  });
  it("covers earlier overspending and never takes money from a category that is ahead", () => {
    expect(targetProgress(due, "2026-11", { rollover: -2000, assigned: 0 }, 5000)).toMatchObject({
      needed: 4000,
    });
    expect(targetProgress(due, "2026-11", { rollover: 12000, assigned: 3 }, 5000)).toMatchObject({
      needed: 0,
      setAside: 0,
    });
    expect(targetProgress(due, "2026-11", { rollover: 1000, assigned: 3200 }, 5000)).toMatchObject({
      needed: 0,
    });
  });
  it("keeps monthly contributions independent of unused money, and starts a fresh annual cycle", () => {
    expect(
      targetProgress(monthly, "2027-02", { rollover: 10000, assigned: 900 }, 2000),
    ).toMatchObject({ monthsLeft: 1, needed: 1600 });
    expect(targetProgress(yearly, "2026-11", undefined, 2000)).toMatchObject({
      monthsLeft: 12,
      needed: 1000,
    });
    expect(
      targetProgress(yearly, "2027-10", { rollover: 10700, assigned: 40 }, 2000),
    ).toMatchObject({ monthsLeft: 1, needed: 1260 });
    expect(targetProgress(yearly, "2027-11", { rollover: 0, assigned: 0 }, 2000)).toMatchObject({
      monthsLeft: 12,
      needed: 1000,
    });
  });
  it("doesn't fund before a start date or after a deadline", () => {
    expect(targetProgress(yearly, "2026-10", undefined, 3000)).toEqual({ status: "upcoming" });
    expect(targetProgress(due, "2027-02", undefined, 3000)).toEqual({ status: "past" });
    expect(targetProgress({ ...due, end: "2026-11" }, "2026-11", undefined, 3000)).toMatchObject({
      monthsLeft: 1,
    });
  });
  it("works at the integer limit and refuses unrepresentable results", () => {
    const maximum = Number.MAX_SAFE_INTEGER;
    const large = { ...due, amount: money("GBP", maximum) };
    expect(
      targetProgress(large, "2026-12", { rollover: -maximum, assigned: 1 }, maximum),
    ).toMatchObject({ needed: maximum - 1 });
    expect(() => targetProgress(large, "2027-01", { rollover: -1, assigned: 0 }, maximum)).toThrow(
      /overflow/,
    );
    expect(() => targetProgress(due, "2027-14", undefined, 0)).toThrow(/date/);
  });
  it.each([
    { ...due, start: "2026-00" },
    { ...due, end: "2027-02-29" },
    { ...due, end: "2026-10" },
    { ...due, end: "2026-12", repeat: "P1Y" },
    { ...monthly, repeat: undefined },
    { ...monthly, repeat: "P1W" },
    { ...due, amount: money("GBP", 0) },
    { ...due, amount: money("GBP", -1) },
    { ...due, amount: { currency: "GBP", minor: 0.4 } },
    { ...due, categoryId: "" },
  ])("rejects impossible dates, schedules and amounts (%o)", (target) => {
    expect(() => validateTarget(target as BudgetTarget)).toThrow();
  });
});

const node = (document: MoneyDocument, id: string) =>
  new TargetNode(DataFactory.namedNode(id), document.dataset, DataFactory);

describe("target RDF", () => {
  it("refuses to replace an ambiguous saved schedule", () => {
    const doc = new MoneyDocument();
    putTarget(doc, url, monthly);
    const root = node(doc, `${url}#targets`);
    const item = node(doc, must([...root.assignments][0]));
    const values = SetFrom.subjectPredicate(
      item,
      `${NS.SCHEMA}repeatFrequency`,
      LiteralAs.string,
      LiteralFrom.string,
    );
    values.add("P1Y");
    expect(() => readTargets(doc, url)).toThrow();
    expect(() => putTarget(doc, url, due)).toThrow();
    expect(values.size).toBe(2);
  });
  it("round trips separate currencies and a deadline, keeping the other program's metadata", async () => {
    const doc = new MoneyDocument();
    expect(readTargets(doc, url)).toEqual([]);
    doc.node(url).description = "Other data";
    putTarget(doc, url, monthly);
    putTarget(doc, url, yearly);
    const text = await serialiseMoney(doc);
    expect(text).toContain("temporalCoverage");
    expect(text).toContain("2026-11/..");
    expect(text).toContain("repeatFrequency");
    expect(text).toContain("P1Y");
    expect(text).toContain("P1M");
    const restored = await parseMoney(text, url);
    expect(readTargets(restored, url)).toEqual([monthly, yearly]);
    const root = node(restored, `${url}#targets`);
    const first = node(restored, must([...root.assignments][0]));
    first.description = "Keep this";
    const amount = first.amountNode;
    putTarget(restored, url, due);
    expect(first.amountNode).toEqual(amount);
    expect(first.month).toBe("2026-11/2027-01-31");
    expect(first.repeat).toBeUndefined();
    expect(readTargets(restored, url)).toEqual([due, yearly]);
    removeTarget(restored, url, due);
    expect(first.description).toBe("Keep this");
    expect(first.amountNode).toBeUndefined();
    expect(first.month).toBeUndefined();
    expect(first.budgetCategory).toBeUndefined();
    expect(restored.node(url).description).toBe("Other data");
    expect(readTargets(await parseMoney(await serialiseMoney(restored), url), url)).toEqual([
      yearly,
    ]);
    removeTarget(restored, url, due);
    putTarget(restored, url, monthly);
    expect(readTargets(restored, url)).toHaveLength(2);
  });
  it("keeps another writer's target node and accepts decimal trailing zeros", () => {
    const doc = new MoneyDocument();
    putTarget(doc, url, yearly);
    const root = node(doc, `${url}#targets`);
    const item = node(doc, `${url}#another-program`);
    item.budgetCategory = food;
    item.month = "2026-11/..";
    item.repeat = "P1M";
    item.amountNode = putMoney(doc, item.value, { amount: "25.0000", currency: "GBP" });
    root.assignments.add(item.value);
    expect(readTargets(doc, url)).toEqual([yearly, monthly]);
    putTarget(doc, url, due);
    expect(root.assignments.size).toBe(2);
    expect(item.month).toBe("2026-11/2027-01-31");
    expect(item.repeat).toBeUndefined();
    const shared = doc.node(`${url}#other`);
    shared.amountNode = item.amountNode;
    removeTarget(doc, url, due);
    expect(doc.money(shared)).toEqual({ currency: "GBP", amount: "100.00" });
  });
  it("rejects a different root, unrelated node, duplicate category or invalid category IRI", () => {
    const doc = new MoneyDocument();
    putTarget(doc, url, monthly);
    expect(() => readTargets(doc, `${url}-other`)).toThrow();
    expect(() => putTarget(doc, url, { ...monthly, categoryId: "invalid" })).toThrow();
    const root = node(doc, `${url}#targets`);
    const other = node(doc, `${url}#extra`);
    root.assignments.add(other.value);
    expect(() => readTargets(doc, url)).toThrow();
    other.budgetCategory = food;
    other.amountNode = putMoney(doc, other.value, { amount: "123", currency: "GBP" });
    other.repeat = "P1M";
    expect(() => readTargets(doc, url)).toThrow();
    other.month = "2026-11/../now";
    expect(() => readTargets(doc, url)).toThrow();
    other.month = "2026-11/..";
    other.repeat = "P1W";
    expect(() => readTargets(doc, url)).toThrow();
    other.repeat = "P1M";
    expect(() => readTargets(doc, url)).toThrow(/duplicate/i);
    root.assignments.delete(other.value);
    root.assignments.add("https://other.example/target");
    expect(() => readTargets(doc, url)).toThrow();
  });
});
