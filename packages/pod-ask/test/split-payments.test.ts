// AUTHORED-BY Claude Opus 5.6
/** A payment split between categories is one payment, whichever way it is asked about. */
import { describe, expect, it } from "vitest";
import { answerQuestion } from "../src/index.js";
import { make, options } from "./pod.js";

const paid = (title: string, date: string, value: number, group: string, payment?: string) =>
  make("transaction", title, {
    date,
    amount: { value, currency: "GBP" },
    group,
    ...(payment ? { part: { payment } } : {}),
  });
const items = [
  paid("Tesco", "2026-12-20", -35.1, "Groceries", "urn:tesco"),
  paid("Tesco", "2026-12-20", -20.2, "Household", "urn:tesco"),
  paid("Shell", "2026-12-18", -40, "Fuel"),
  paid("Tesco", "2026-12-10", -12, "Groceries"),
];
const ask = (question: string) => answerQuestion(question, items, options).text;

describe("a payment split between categories", () => {
  // Each part was a payment of its own, so the biggest was Shell and the last at Tesco was £35.10.
  it("is the whole payment when the question is about payments", () => {
    expect(ask("What was my biggest payment?")).toContain("£55.30 for “Tesco”");
    expect(ask("What was my last Tesco payment?")).toContain("£55.30");
    expect(ask("How many payments did I make to Tesco?")).toContain("two payments");
    expect(ask("How much did I spend at Tesco?")).toMatch(/£67\.30.*two payments/u);
    expect(ask("How many times did I go to Tesco?")).toContain("twice");
  });
  it("is only its part when the question is about a category", () => {
    expect(ask("How much did I spend on groceries?")).toContain("£47.10");
    expect(ask("How much did I spend on household?")).toContain("£20.20");
    expect(ask("What was my biggest groceries payment?")).toContain("£35.10");
    expect(ask("What did I spend the most on?")).toContain("groceries: £47.10");
  });
  it("leaves out only the part in the category that is left out", () => {
    expect(ask("How much did I spend on everything except groceries?")).toContain("£60.20");
  });
});

describe("readings that need a decimal", () => {
  // 37.5 °C was read out as 38 °C, which is a fever.
  it.each([
    ["Body temperature", "°C", 37.5, "37.5 °C"],
    ["Blood glucose", "mmol/L", 5.6, "5.6 mmol/L"],
    ["Height", "cm", 172.5, "172.5 cm"],
  ])("%s", (title, unit, value, text) => {
    const reading = make("health", title, {
      facts: [{ label: "type", value: "reading" }],
      readings: { unit, daily: false, values: [{ at: "2026-12-20T08:00:00Z", value }] },
    });
    expect(answerQuestion("What are my latest readings?", [reading], options).text).toContain(text);
  });
});
