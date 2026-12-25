// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import type { Snapshot } from "../src/apps/sheets/lib/contract";
import { compareWithNow } from "../src/apps/sheets/lib/versions/compare";

type Cells = Record<number, Record<number, unknown>>;
const book = (sheets: Record<string, Cells | undefined>, names: Record<string, string> = {}) =>
  ({
    sheets: Object.fromEntries(
      Object.entries(sheets).map(([id, cellData]) => [
        id,
        { ...(names[id] !== "" && { name: names[id] ?? id }), ...(cellData && { cellData }) },
      ]),
    ),
  }) as unknown as Snapshot;

it("counts the cells that say something else now, and names their sheets", () => {
  const now = book({
    Budget: { 0: { 0: { v: "Rent" }, 1: { v: 950 } }, 1: { 1: { f: "=B1", v: 950 } } },
  });
  expect(compareWithNow(now, now)).toBe("Every cell says the same as now.");
  expect(compareWithNow({}, {})).toBe("Every cell says the same as now.");
  // A result that follows another cell, a format and an emptied cell are not changes of their own.
  const before = book({
    Budget: {
      0: { 0: { v: "Rent", s: "bold" }, 1: { v: 900 }, 2: { v: "" }, 3: null },
      1: { 1: { f: "=B1", v: 900 } },
    },
  });
  expect(compareWithNow(before, now)).toBe("1 cell is different now, in Budget.");
  // A sheet that is only in one of them.
  expect(compareWithNow(book({}), now)).toBe("3 cells are different now, in Budget.");
  expect(compareWithNow(now, book({ Budget: undefined }))).toBe(
    "3 cells are different now, in Budget.",
  );
  const one = { 0: { 0: { v: 1 } } };
  expect(compareWithNow(book({}), book({ A: one, B: one }))).toBe(
    "2 cells are different now, in A and B.",
  );
  expect(compareWithNow(book({ A: one, B: one, C: one, D: one, E: one }, { A: "" }), {})).toBe(
    "5 cells are different now, in Sheet, B, C and 2 more.",
  );
});
