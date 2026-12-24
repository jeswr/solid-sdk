// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { hasCoeliacDisease } from "../src/apps/health/lib/data/diary-insights";
import { periodChange } from "../src/apps/health/lib/data/period-change";

const TODAY = "2026-11-30";
const days = (values: Record<string, number>) =>
  Object.entries(values).map(([key, value]) => ({ key, value }));

it("compares the average of a month's first week with that of its last", () => {
  const month = days({
    "2026-11-01": 74,
    "2026-11-07": 73,
    // The eighth day belongs to neither end.
    "2026-11-08": 90,
    "2026-11-23": 60,
    "2026-11-24": 72,
    "2026-11-30": 71,
  });
  expect(periodChange("weight", month, false, TODAY)).toEqual({
    first: 73.5,
    last: 71.5,
    firstDays: ["2026-11-01", "2026-11-07"],
    lastDays: ["2026-11-24", "2026-11-30"],
  });
});

it("compares four weeks at each end of a year", () => {
  const year = days({ "2026-01-05": 80, "2026-01-26": 78, "2026-02-02": 50, "2026-06-01": 70 });
  expect(periodChange("steps", year, true, "2026-06-03")).toEqual({
    first: 79,
    last: 70,
    firstDays: ["2026-01-05", "2026-02-01"],
    // Four weeks from Monday, the last of which has only reached Wednesday.
    lastDays: ["2026-05-11", "2026-06-03"],
  });
});

// It used to call these "the first week" and "the last", whenever they were.
it("says which days the averages are about when readings stopped before today", () => {
  const old = days({ "2026-11-25": 80, "2026-12-10": 75 });
  expect(periodChange("weight", old, false, "2026-12-24")).toMatchObject({
    firstDays: ["2026-11-25", "2026-12-01"],
    lastDays: ["2026-12-04", "2026-12-10"],
  });
  const year = days({ "2026-01-05": 80, "2026-06-01": 70 });
  expect(periodChange("weight", year, true, "2026-12-24")).toMatchObject({
    lastDays: ["2026-05-11", "2026-06-07"],
  });
});

it("says nothing when there is too little to compare", () => {
  expect(periodChange("weight", [], false, TODAY)).toBeNull();
  // Thirteen days: the two weeks would share one.
  expect(
    periodChange("weight", days({ "2026-11-01": 74, "2026-11-14": 73 }), false, TODAY),
  ).toBeNull();
  // One day of steps says little about a week, at either end.
  const full = { "2026-11-01": 1, "2026-11-02": 1, "2026-11-03": 1 };
  expect(periodChange("steps", days({ ...full, "2026-11-30": 9 }), false, TODAY)).toBeNull();
  expect(
    periodChange(
      "steps",
      days({ "2026-11-01": 9, "2026-11-28": 1, "2026-11-29": 1, "2026-11-30": 1 }),
      false,
      TODAY,
    ),
  ).toBeNull();
});

it.each([
  ["Coeliac disease", true],
  [" celiac ", true],
  ["COELIAC SPRUE", true],
  ["Suspected coeliac disease", false],
  ["Coeliac disease in the family", false],
  ["Coeliac disease ruled out", false],
  ["Low iron", false],
])("reads the condition %j as a coeliac diagnosis: %s", (name, expected) => {
  expect(hasCoeliacDisease([{ name: "Hay fever" }, { name }])).toBe(expected);
});
