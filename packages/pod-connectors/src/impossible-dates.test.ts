// AUTHORED-BY Claude Fable 5.2
/** Calendar dates that do not exist (30 February, month 13) are refused the way each parser
 * already refuses an unparseable date, never rolled into a neighbouring month or year. */
import { describe, expect, it } from "vitest";
import { things } from "../test/things.js";
import { amazonOrdersFileAdapter, parseDate } from "./amazon-orders/file-adapter.js";
import { parseFlexibleDate, parseOfxDate } from "./bank-statements/file-adapter.js";
import { parseGenericDate } from "./bank-statements/generic-csv.js";
import { utcDate } from "./core/calendar-date.js";
import { fileImport, memoryFile, TEST_POD_ROOT } from "./core/testing.js";
import { CLASSES, Invoice } from "./core/vocab.js";
import { parseNetflixDate } from "./netflix/file-adapter.js";
import { parseWhatsappChat } from "./whatsapp/file-adapter.js";

const iso = (date: Date | undefined) => date?.toISOString();

describe("utcDate", () => {
  it("returns the UTC instant of a real calendar date and time", () => {
    expect(iso(utcDate(2024, 2, 29))).toBe("2024-02-29T00:00:00.000Z");
    expect(iso(utcDate(2023, 12, 31, 23, 59, 59))).toBe("2023-12-31T23:59:59.000Z");
    expect(iso(utcDate(50, 1, 1))).toBe("0050-01-01T00:00:00.000Z");
  });
  it.each([
    [2023, 2, 29, 0, 0, 0],
    [2023, 13, 1, 0, 0, 0],
    [2023, 0, 10, 0, 0, 0],
    [2023, 4, 31, 0, 0, 0],
    [2023, 6, 0, 0, 0, 0],
    [2023, 6, 1, 24, 0, 0],
    [2023, 6, 1, 0, 60, 0],
    [2023, 6, 1, 0, 0, 60],
    [Number.NaN, 6, 1, 0, 0, 0],
    [2023, 6, 1.5, 0, 0, 0],
  ])("refuses %s-%s-%s %s:%s:%s", (y, mo, d, h, mi, s) => {
    expect(utcDate(y, mo, d, h, mi, s)).toBeUndefined();
  });
});

describe("Amazon order dates", () => {
  it.each([
    "13/45/2024",
    "99/99/9999",
    "2/30/2024",
    "2024-02-30",
    "0/10/2024",
  ])("refuses %s", (raw) => {
    expect(parseDate(raw)).toBeUndefined();
  });
  it("still reads real dates in both spellings", () => {
    expect(iso(parseDate("2/29/2024"))).toBe("2024-02-29T00:00:00.000Z");
    expect(iso(parseDate("2024-02-29"))).toBe("2024-02-29T00:00:00.000Z");
    expect(iso(parseDate("12/31/23"))).toBe("2023-12-31T00:00:00.000Z");
  });
  it("stores an order with an impossible date without any date", async () => {
    const csv = [
      "Order ID,Order Date,Product Name,Total Owed,Currency",
      "TEST-1,13/45/2024,Synthetic mug,9.99,GBP",
      "TEST-2,99/99/9999,Synthetic lamp,19.99,GBP",
    ].join("\n");
    const { pod } = await fileImport(
      amazonOrdersFileAdapter,
      memoryFile("Retail.OrderHistory.1.csv", csv),
    );
    const doc = `${TEST_POD_ROOT}integrations/amazon-orders/finance/amazon-orders.ttl`;
    expect(
      things(pod.dataset(doc), CLASSES.Invoice, Invoice)
        .map((order) => [order.identifier, order.dateCreated])
        .sort(),
    ).toEqual([
      ["TEST-1", undefined],
      ["TEST-2", undefined],
    ]);
  });
});

describe("bank statement dates", () => {
  it.each(["20261345", "20260230", "99999999", "20260010", "20260100"])("OFX refuses %s", (raw) => {
    expect(parseOfxDate(raw)).toBeUndefined();
  });
  it("OFX still reads a real date with a time suffix", () => {
    expect(iso(parseOfxDate("20240229120000[0:GMT]"))).toBe("2024-02-29T00:00:00.000Z");
  });
  it.each([
    ["flexible", parseFlexibleDate],
    ["generic", parseGenericDate],
  ])("the %s parser refuses days a month does not have", (_name, parse) => {
    expect(parse("31/02/2024")).toBeUndefined();
    expect(parse("30.02.24")).toBeUndefined();
    expect(parse("31/04/2024")).toBeUndefined();
    expect(parse("2024-02-30")).toBeUndefined();
    expect(parse("13/45/2024")).toBeUndefined();
    expect(iso(parse("29/02/2024"))).toBe("2024-02-29T00:00:00.000Z");
    expect(iso(parse("02/13/2024"))).toBe("2024-02-13T00:00:00.000Z");
    expect(iso(parse("2024-02-29"))).toBe("2024-02-29T00:00:00.000Z");
  });
});

describe("Netflix viewing dates", () => {
  it("refuses days a month does not have", () => {
    expect(parseNetflixDate("2/31/2024")).toBeUndefined();
    expect(parseNetflixDate("31/2/2024")).toBeUndefined();
    expect(parseNetflixDate("13/45/2024")).toBeUndefined();
    expect(iso(parseNetflixDate("2/29/24"))).toBe("2024-02-29T00:00:00.000Z");
  });
});

describe("WhatsApp message times", () => {
  it("keeps a message whose date or clock is impossible, without a time", () => {
    const parsed = parseWhatsappChat(
      [
        "[31/02/2023, 09:30:15] Alice: No such day",
        "[14/02/2023, 99:30:15] Alice: No such hour",
        "[14/02/2023, 09:75:15] Alice: No such minute",
        "[14/02/2023, 09:30:99] Alice: No such second",
        "2/14/23, 13:05 PM - Alice: No such afternoon",
        "[14/02/2023, 09:30:15] Alice: Real",
      ].join("\n"),
    );
    expect(parsed.map((m) => [m.text, iso(m.when)])).toEqual([
      ["No such day", undefined],
      ["No such hour", undefined],
      ["No such minute", undefined],
      ["No such second", undefined],
      ["No such afternoon", undefined],
      ["Real", "2023-02-14T09:30:15.000Z"],
    ]);
  });
});
