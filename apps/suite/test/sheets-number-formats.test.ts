// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const settings = vi.hoisted(() => ({ locale: undefined as string | undefined }));
vi.mock("@/lib/dates", () => ({ dateLocale: () => settings.locale }));

import {
  currencyOf,
  datePattern,
  dateSerial,
  formatName,
  numberFormats,
  readerLocale,
} from "../src/apps/sheets/lib/engine/number-formats";

beforeEach(() => {
  settings.locale = undefined;
});
afterEach(() => vi.useRealTimers());

it("uses the language chosen in Settings, or else the browser's", () => {
  expect(readerLocale()).toBe(new Intl.DateTimeFormat().resolvedOptions().locale);
  settings.locale = "de-DE";
  expect(readerLocale()).toBe("de-DE");
  expect(numberFormats().currency.name).toBe("Currency (€)");
});

it.each([
  ["en-GB", "GBP", "dd/mm/yyyy"],
  ["en-US", "USD", "mm/dd/yyyy"],
  ["de-DE", "EUR", "dd.mm.yyyy"],
  ["ja-JP", "JPY", "yyyy/mm/dd"],
  ["sv-SE", "SEK", "yyyy-mm-dd"],
  ["fr", "EUR", "dd/mm/yyyy"],
  // Its slash comes with a mark for writing from right to left.
  ["ar-EG", "EGP", "dd/mm/yyyy"],
  ["en-AQ", "USD", undefined],
  // Written with a space after each point, which a number format can do without.
  ["cs-CZ", "CZK", "dd.mm.yyyy"],
  ["ko-KR", "KRW", "yyyy.mm.dd"],
])("knows the currency and the order of a date in %s", (locale, currency, date) => {
  expect(currencyOf(locale)).toBe(currency);
  if (date) expect(datePattern(locale)).toBe(date);
});

it("puts the currency sign where the reader's language does", () => {
  const now = new Date(2026, 0, 2, 9, 5);
  const british = numberFormats("en-GB", now);
  expect(british.currency).toEqual({
    name: "Currency (£)",
    pattern: '"£"#,##0.00',
    example: "£1,234.50",
  });
  expect(british.list[2]?.map(({ name }) => name)).toEqual([
    "Currency (£)",
    "Currency (€)",
    "Currency ($)",
  ]);
  expect(british.list[3]?.map(({ example }) => example)).toEqual([
    "02/01/2026",
    "2 Jan 2026",
    "09:05",
    "02/01/2026 09:05",
    "24:01:00",
  ]);
  expect(numberFormats("de-DE").currency.pattern).toBe('#,##0.00" €"');
  expect(numberFormats("de-DE").currency.example).toBe("1,234.50 €");
  expect(numberFormats("ja-JP").currency).toMatchObject({
    example: expect.stringMatching(/1,235$/),
  });
  expect(numberFormats("de-CH").currency).toMatchObject({
    pattern: '"CHF "#,##0.00',
    example: "CHF 1,234.50",
  });
});

it("names a cell's format, or its kind when it came from another program", () => {
  const formats = numberFormats("en-GB");
  const name = (pattern: string) => formatName(formats, pattern);
  expect(name("")).toBe("Automatic");
  expect(name("General")).toBe("Automatic");
  expect(name("0.00%")).toBe("Percent");
  expect(name("0.0%")).toBe("Percent");
  expect(name("0.0E+0")).toBe("Scientific");
  expect(name("[$¥]#,##0")).toBe("Currency");
  expect(name("dddd")).toBe("Date");
  expect(name("h:ss")).toBe("Time");
  expect(name("0.000")).toBe("Number");
  expect(name("@@")).toBe("Custom");
  // Letters in quotes and brackets were read as days and hours.
  for (const pattern of [
    "#,##0_);[Red](#,##0)",
    '"USD "#,##0.00',
    '"CHF "#,##0.00',
    '0.0"h"',
    "0\\d",
    "[Blue]0",
  ])
    expect(name(pattern), pattern).toBe("Number");
  expect(name('"£"#,##0.0')).toBe("Currency");
  expect(name("[$CHF-807] #,##0.00")).toBe("Currency");
  expect(name("[$-409]d mmmm yyyy")).toBe("Date");
  expect(name("[h]:mm")).toBe("Time");
});

it("counts days from 30 December 1899 in local time", () => {
  expect(dateSerial(new Date(1899, 11, 31), "date")).toBe(1);
  expect(dateSerial(new Date(2026, 0, 2, 23, 59), "date")).toBe(46024);
  expect(dateSerial(new Date(2026, 0, 2, 12, 0), "time")).toBe(0.5);
});
