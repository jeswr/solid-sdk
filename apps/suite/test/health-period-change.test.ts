// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { hasCoeliacDisease } from "../src/apps/health/lib/data/diary-insights";
import { periodChange } from "../src/apps/health/lib/data/period-change";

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
  expect(periodChange("weight", month, false)).toEqual({ first: 73.5, last: 71.5 });
});

it("compares four weeks at each end of a year", () => {
  const year = days({ "2026-01-05": 80, "2026-01-26": 78, "2026-02-02": 50, "2026-06-01": 70 });
  expect(periodChange("steps", year, true)).toEqual({ first: 79, last: 70 });
});

it("says nothing when there is too little to compare", () => {
  expect(periodChange("weight", [], false)).toBeNull();
  // Thirteen days: the two weeks would share one.
  expect(periodChange("weight", days({ "2026-11-01": 74, "2026-11-14": 73 }), false)).toBeNull();
  // One day of steps says little about a week, at either end.
  const full = { "2026-11-01": 1, "2026-11-02": 1, "2026-11-03": 1 };
  expect(periodChange("steps", days({ ...full, "2026-11-30": 9 }), false)).toBeNull();
  expect(
    periodChange(
      "steps",
      days({ "2026-11-01": 9, "2026-11-28": 1, "2026-11-29": 1, "2026-11-30": 1 }),
      false,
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
