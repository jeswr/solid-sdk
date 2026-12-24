// AUTHORED-BY Claude Opus 5.6
// @vitest-environment node
import { type ICellData, InterceptorManager, numfmt } from "@univerjs/core";
import { AFTER_CELL_EDIT } from "@univerjs/sheets";
import { afterEach, beforeEach, expect, it } from "vitest";
import {
  followDateOrder,
  formatMonthFirst,
  monthFirst,
} from "../src/apps/sheets/lib/engine/date-order";
import { setDateLocale } from "../src/lib/dates";

const JANUARY_12 = 46034;
const DECEMBER_1 = 46357;
const serial = (text: string) => numfmt.parseDate(text, { locale: "en" })?.v;

let stop: () => void;
let writeCellInterceptor: InterceptorManager<{ AFTER_CELL_EDIT: typeof AFTER_CELL_EDIT }>;

beforeEach(() => {
  setDateLocale("en-GB");
  writeCellInterceptor = new InterceptorManager({ AFTER_CELL_EDIT });
  stop = followDateOrder({ writeCellInterceptor } as never);
});
afterEach(() => {
  stop();
  setDateLocale(undefined);
});

/** What the engine reads when `value` is typed into a cell with the format `pattern`. */
function typed(value: ICellData | null, pattern?: string) {
  let read: unknown;
  const engine = writeCellInterceptor.intercept(AFTER_CELL_EDIT, {
    priority: 0,
    handler: (cell, _context, next) => {
      read = serial(String(cell?.v));
      return next(cell);
    },
  });
  const cell = writeCellInterceptor.fetchThroughInterceptors(AFTER_CELL_EDIT)(value, {
    row: 0,
    col: 0,
    worksheet: { getCellRaw: () => null },
    workbook: {
      getStyles: () => ({ getStyleByCell: () => (pattern ? { n: { pattern } } : undefined) }),
    },
  } as never);
  engine();
  return { read, value: cell?.v };
}

it.each([
  ["en-GB", false],
  ["en-US", true],
  ["de-DE", false],
  ["ja-JP", true],
])("knows whether %s writes the month first", (locale, first) => {
  expect(monthFirst(locale)).toBe(first);
});

it.each([
  ["dd/mm/yyyy", false],
  ["d-m-yy hh:mm", false],
  ["m/d/yyyy", true],
  ["yyyy-mm-dd", true],
  ['"due" d.m.yyyy', false],
  ["d mmm yyyy", undefined],
  ["mmmm d", undefined],
  ["[$-409]hh:mm", undefined],
  ["#,##0.00", undefined],
  ["", undefined],
])("reads the order of the format %s", (pattern, first) => {
  expect(formatMonthFirst(pattern)).toBe(first);
});

// 12/01/2026 used to become 1 December for everyone, and 25/12/2026 stayed text.
it("reads a date the way the reader's region writes it, and follows a changed setting", () => {
  expect(serial("12/01/2026")).toBe(JANUARY_12);
  expect(serial("25/12/2026")).toBe(46381);
  setDateLocale("en-US");
  expect(serial("12/01/2026")).toBe(DECEMBER_1);
  expect(serial("25/12/2026")).toBeUndefined();
});

it("stops following when the grid closes", () => {
  stop();
  setDateLocale("en-US");
  expect(serial("12/01/2026")).toBe(JANUARY_12);
});

// Opening a cell for editing and pressing Enter used to swap the day and month of a date written
// the other way round.
it("reads a date back in the order its own cell shows it", async () => {
  expect(typed({ v: "12/01/2026" }).read).toBe(JANUARY_12);
  expect(typed({ v: "12/01/2026" }, "m/d/yyyy").read).toBe(DECEMBER_1);
  await Promise.resolve();
  expect(typed({ v: "12/01/2026" }, "0.00").read).toBe(JANUARY_12);
  setDateLocale("en-US");
  expect(typed({ v: "12/01/2026" }, "dd/mm/yyyy").read).toBe(JANUARY_12);
  await Promise.resolve();
  // The next cell is read in the reader's own order again.
  expect(serial("12/01/2026")).toBe(DECEMBER_1);
});

it("reads a day and month without a year day first too", () => {
  const year = new Date().getFullYear();
  expect(typed({ v: "1/2" }).value).toBe(`1/2/${year}`);
  expect(typed({ v: "1/2" }, "@").value).toBe("1/2");
  expect(typed({ v: "1/2 cup" }).value).toBe("1/2 cup");
  expect(typed(null).value).toBeUndefined();
  setDateLocale("en-US");
  expect(typed({ v: "1/2" }).value).toBe("1/2");
});
