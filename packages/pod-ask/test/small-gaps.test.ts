// AUTHORED-BY Claude Opus 5.6
/** Answers that were wrong in a small way: each of these said something that its sources don't. */
import { describe, expect, it } from "vitest";
import { series } from "./health-pod.js";
import { make } from "./pod.js";
import { answer, pay } from "./rows.js";

const reading = (title: string, unit: string, value: number) =>
  make("health", title, {
    also: { type: "reading" },
    readings: { unit, daily: false, values: [{ at: "2026-12-23T08:00:00Z", value }] },
  });
const health = [
  ...series,
  reading("Blood oxygen", "%", 97),
  reading("Body temperature", "°C", 37.1),
  reading("Blood glucose", "mmol/L", 5.6),
];

describe("whether a reading is healthy", () => {
  // "ok" and "all right" were passed over as small talk, so the bare number read as a yes.
  const measures = [
    "oxygen",
    "blood pressure",
    "heart rate",
    "weight",
    "temperature",
    "blood sugar",
    "sleep",
  ];
  const words = "ok OK okay alright healthy fine normal".split(" ").concat("all right");
  it.each(words)("says that it can't take “%s” into account", (word) => {
    for (const measure of measures) {
      const { text, unchecked } = answer(`Is my ${measure} ${word}?`, health);
      expect(text).toContain(`I couldn't take “${word}” into account`);
      expect(unchecked).toEqual([word]);
    }
  });
  it.each([
    "Are my steps ok?",
    "Do I have an ok heart rate?",
    "Was my heart rate all right yesterday?",
  ])("%s", (question) => {
    expect(answer(question, health).unchecked).toBeDefined();
  });
  it("still passes over the small talk before a question", () => {
    const { text, unchecked } = answer("Ok, what is my oxygen right now?", health);
    expect(text).toContain("97 %");
    expect(unchecked).toBeUndefined();
  });
});

describe("a payment that is split between categories, and pay", () => {
  const parts = (day: string) => [
    pay("Tesco", day, -55, { group: "Groceries", part: { payment: `urn:${day}` } }),
    pay("Tesco", day, 15, { group: "Household", part: { payment: `urn:${day}` } }),
  ];
  const bills = [...parts("2026-12-20"), ...parts("2026-11-20")];
  const wages = [pay("Northbank", "2026-11-28", 900), pay("Northbank", "2026-10-28", 900)];
  // The discount on a shop was "You were last paid £15.00, “Tesco”".
  it.each([
    "When do I get paid?",
    "When was I last paid?",
    "When is payday?",
    "Did I get paid in December?",
    "How much do I earn a month?",
    "How much did I receive from household?",
  ])("%s", (question) => {
    expect(answer(question, bills).text).not.toMatch(/£15|£30|^Yes/u);
    expect(answer(question, [...bills, ...wages]).text).not.toMatch(/£\d*15|£30|Tesco/u);
  });
  it("finds the pay behind it", () => {
    expect(answer("When do I get paid?", [...bills, ...wages]).text).toContain(
      "last paid on Saturday 28 November: £900.00, “Northbank”",
    );
  });
  it("says what was received of pay that is split itself", () => {
    const split = [
      pay("Northbank", "2026-11-28", -100, { group: "Pension", part: { payment: "urn:pay" } }),
      pay("Northbank", "2026-11-28", 1000, { group: "Salary", part: { payment: "urn:pay" } }),
    ];
    expect(answer("When do I get paid?", split).text).toContain("£900.00");
  });
});

describe("steps of last night", () => {
  // The night just gone was read as today, which is right for sleep alone.
  it.each([
    "How many steps last night",
    "How many steps did I take last night?",
    "What were my steps last night?",
  ])("%s", (question) => {
    const { text } = answer(question, health);
    expect(text).toContain("9,000 steps yesterday, Tuesday 22 December");
    expect(text).toContain("only by the day");
    expect(text).not.toContain("1,500");
  });
  it("has none of yesterday", () => {
    const today = make("health", "Steps", {
      also: { type: "reading" },
      readings: { unit: "steps", daily: true, values: [{ at: "2026-12-23", value: 1500 }] },
    });
    expect(answer("How many steps last night?", [today]).text).toContain(
      "Health has no steps for yesterday",
    );
  });
  it("gives no yes or no about the night from the whole day", () => {
    expect(answer("Did I do more than 5,000 steps last night?", health).text).not.toMatch(
      /^(?:Yes|No)\b/u,
    );
  });
  it("leaves sleep as it was", () => {
    expect(answer("How did I sleep last night?", health).text).toContain("7 hours 1 minute");
  });
});
