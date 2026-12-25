// AUTHORED-BY Claude Opus 5.6
// @vitest-environment node
import { type ICellData, InterceptorManager, numfmt } from "@univerjs/core";
import { AFTER_CELL_EDIT } from "@univerjs/sheets";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  dayNumber,
  followDateOrder,
  followPastedDates,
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
  ["yyyy-mm-dd", undefined],
  ["yyyy/m/d", undefined],
  ["mm/yyyy", true],
  ['"due" d-m-yyyy', false],
  ["d.m.yyyy", undefined],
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

// Marks out of twenty used to be stored as 15/20/2026.
it.each([
  "15/20",
  "3/20",
  "31/2",
  "0/5",
  "99/100",
])("leaves %s, which is no date, as typed", (text) => {
  expect(typed({ v: text }).value).toBe(text);
  expect(dayNumber("31/2")).toBeUndefined();
});

// In these cells 12/01/2026 used to be 1 December, and 25/12/2026 stayed text.
it("reads a date typed into a year-first cell in the reader's own order", () => {
  expect(typed({ v: "12/01/2026" }, "yyyy-mm-dd").read).toBe(JANUARY_12);
  expect(typed({ v: "25/12/2026" }, "yyyy/mm/dd").read).toBe(46381);
  expect(typed({ v: "2026-01-12" }, "yyyy-mm-dd").read).toBe(JANUARY_12);
});

// The editor opens such a cell month first, and Enter used to swap the day and month.
it("reads a month and year cell back in the order the editor shows it", () => {
  expect(typed({ v: "01/12/2026" }, "mm/yyyy").read).toBe(JANUARY_12);
});

describe("dates that are pasted", () => {
  function clipboard(asText = false) {
    const pasted: unknown[] = [];
    const target = {
      legacyPaste: vi.fn(async (html?: string, text?: string) => {
        const shown = html
          ? [...html.matchAll(/<td[^>]*>([^<]*)/g)].map(([, cell]) => cell)
          : [text];
        pasted.push(...shown.map((cell) => serial(cell as string)));
        return true;
      }),
      paste: vi.fn(async (item: ClipboardItem) => {
        for (const type of item.types) {
          const text = await (await item.getType(type)).text();
          pasted.push(type === "text/html" ? serial(/<td>([^<]*)/.exec(text)?.[1] ?? "") : text);
        }
        return true;
      }),
    };
    const { legacyPaste, paste } = target;
    const release = followPastedDates(target, () => asText);
    return { target, pasted, release, legacyPaste, paste };
  }
  const excel = (format: string, text: string) =>
    `<style>.d{mso-number-format:${format};}</style><table><td class=d>${text}</td></table>`;

  // The date of a US table used to lose its day and month to a day-first reader, without a word.
  it("follow the format that a table from Excel gives them", async () => {
    const { target, pasted } = clipboard();
    await target.legacyPaste(excel('"mm\\/dd\\/yyyy"', "12/01/2026"));
    expect(serial("12/01/2026")).toBe(JANUARY_12);
    await target.legacyPaste(excel('"dd\\/mm\\/yyyy"', "12/01/2026"));
    await target.legacyPaste(excel('"\\#\\,\\#\\#0\\0022 d\\0022"', "12/01/2026"));
    const both = excel("mm\\/dd\\/yyyy", "12/01/2026") + excel("dd\\/mm\\/yyyy", "x");
    await target.legacyPaste(both);
    await target.legacyPaste(excel('"\\@"', "12/01/2026"));
    expect(pasted).toEqual([DECEMBER_1, JANUARY_12, JANUARY_12, JANUARY_12, undefined, JANUARY_12]);
  });

  // 25/12 used to stay text and 1/2 became 2 January.
  it("are read as if typed when they have no year", async () => {
    const { target, pasted, release, legacyPaste, paste } = clipboard();
    const year = new Date().getFullYear();
    await target.legacyPaste("<table><td>25/12</td><td>15/20</td></table>");
    await target.legacyPaste(undefined, "1/2");
    expect(pasted).toEqual([serial(`25/12/${year}`), undefined, serial(`1/2/${year}`)]);
    pasted.length = 0;
    const item = {
      types: ["text/plain", "text/html", "image/png"],
      getType: async (type: string) =>
        new Blob([
          type === "text/plain" ? "1/2\ta\n25/12" : type === "text/html" ? "<td>1/2</td>" : "p",
        ]),
    } as unknown as ClipboardItem;
    await target.paste(item);
    expect(pasted).toEqual([`1/2/${year}\ta\n25/12/${year}`, serial(`1/2/${year}`), "p"]);
    await target.paste({ types: [], getType: vi.fn() } as unknown as ClipboardItem);
    release();
    expect([target.legacyPaste, target.paste]).toEqual([legacyPaste, paste]);
  });

  it("stay as they are for a month-first reader and in cells of text", async () => {
    const text = clipboard(true);
    await text.target.legacyPaste("<td>1/2</td>", "1/2");
    expect(text.legacyPaste).toHaveBeenLastCalledWith("<td>1/2</td>", "1/2");
    setDateLocale("en-US");
    const { target, legacyPaste } = clipboard();
    await target.legacyPaste("<td>1/2</td>", "1/2");
    expect(legacyPaste).toHaveBeenLastCalledWith("<td>1/2</td>", "1/2");
  });
});
