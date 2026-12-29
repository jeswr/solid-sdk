// AUTHORED-BY Claude Fable 5.2
/** Amazon, Netflix and WhatsApp refuse calendar dates that do not exist (30 February, month
 * 13) the way each already refuses an unparseable date. Bank OFX and generic CSV keep their
 * lenient origin/main rollover (compatibility policy), except past year 9999. */
import { describe, expect, it } from "vitest";
import { things } from "../test/things.js";
import { amazonOrdersFileAdapter, parseDate } from "./amazon-orders/file-adapter.js";
import {
  bankStatementsFileAdapter,
  parseFlexibleDate,
  parseOfxDate,
} from "./bank-statements/file-adapter.js";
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

describe("bank statement dates keep the lenient compatibility policy", () => {
  it.each([
    ["20260230", "2026-03-02"],
    ["20261345", "2027-02-14"],
    ["20260010", "2025-12-10"],
    ["20260100", "2025-12-31"],
    ["00500101", "1950-01-01"],
    ["99991231", "9999-12-31"],
  ])("OFX %s still rolls to %s", (raw, day) => {
    expect(iso(parseOfxDate(raw))).toBe(`${day}T00:00:00.000Z`);
  });
  it.each([
    "99999999",
    "99991232",
    "99991301",
  ])("OFX %s has no xsd:dateTime form and is no date", (raw) => {
    expect(parseOfxDate(raw)).toBeUndefined();
  });
  it("OFX still reads a real date with a time suffix", () => {
    expect(iso(parseOfxDate("20240229120000[0:GMT]"))).toBe("2024-02-29T00:00:00.000Z");
  });
  it.each([
    ["flexible", parseFlexibleDate],
    ["generic", parseGenericDate],
  ])("the %s parser still rolls a day the month does not have", (_name, parse) => {
    expect(iso(parse("31/02/2024"))).toBe("2024-03-02T00:00:00.000Z");
    expect(iso(parse("30.02.24"))).toBe("2024-03-01T00:00:00.000Z");
    expect(iso(parse("31/04/2024"))).toBe("2024-05-01T00:00:00.000Z");
    expect(iso(parse("2024-02-30"))).toBe("2024-03-01T00:00:00.000Z");
    expect(parse("13/45/2024")).toBeUndefined();
    expect(parse("2024-13-45")).toBeUndefined();
    // The latest date either branch can produce still has a four-digit year.
    expect(iso(parse("9999-12-31"))).toBe("9999-12-31T00:00:00.000Z");
    expect(iso(parse("31/12/9999"))).toBe("9999-12-31T00:00:00.000Z");
    expect(iso(parse("29/02/2024"))).toBe("2024-02-29T00:00:00.000Z");
    expect(iso(parse("02/13/2024"))).toBe("2024-02-13T00:00:00.000Z");
  });
  it("stores generic CSV and OFX rows with impossible dates as origin/main did", async () => {
    const doc = `${TEST_POD_ROOT}integrations/bank-statements/finance/bank-transactions.ttl`;
    const stored = async (name: string, text: string) => {
      const { pod } = await fileImport(bankStatementsFileAdapter, memoryFile(name, text));
      return things(pod.dataset(doc), CLASSES.Invoice, Invoice)
        .map((row) => [row.value.slice(doc.length), row.name, iso(row.dateCreated)])
        .sort();
    };
    expect(
      await stored(
        "statement.csv",
        "Date,Description,Amount\n2026-02-30,Coffee,-3.50\n31/02/2026,Tea,-2\n28/02/2026,Bun,-1\n",
      ),
    ).toEqual([
      ["#txn-bun-ae52759a", "Bun", "2026-02-28T00:00:00.000Z"],
      ["#txn-coffee-1f60a2f5", "Coffee", "2026-03-02T00:00:00.000Z"],
      ["#txn-tea-d2f96a3b", "Tea", "2026-03-03T00:00:00.000Z"],
    ]);
    expect(
      await stored(
        "statement.ofx",
        "OFXHEADER:100\r\n<OFX><CURDEF>GBP\r\n" +
          "<STMTTRN><DTPOSTED>20260230<TRNAMT>-12.50<NAME>Shop</STMTTRN>" +
          "<STMTTRN><DTPOSTED>99999999<TRNAMT>-1.00<NAME>Far</STMTTRN></OFX>",
      ),
    ).toEqual([
      ["#txn-far-923d5d95", "Far", undefined],
      ["#txn-shop-befe6419", "Shop", "2026-03-02T00:00:00.000Z"],
    ]);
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
  it("keeps a message whose calendar date is impossible, without a time", () => {
    const parsed = parseWhatsappChat(
      [
        "[31/02/2023, 09:30:15] Alice: No such day",
        "[31/04/2023, 09:30:15] Alice: Thirty days hath April",
        "2/30/23, 1:05 PM - Alice: No such day either",
        "[14/02/2023, 09:30:15] Alice: Real",
      ].join("\n"),
    );
    expect(parsed.map((m) => [m.text, iso(m.when)])).toEqual([
      ["No such day", undefined],
      ["Thirty days hath April", undefined],
      ["No such day either", undefined],
      ["Real", "2023-02-14T09:30:15.000Z"],
    ]);
  });
  it("still rolls an out-of-range clock value forward", () => {
    const parsed = parseWhatsappChat(
      [
        "[14/02/2023, 24:00:00] Alice: Midnight as 24",
        "[14/02/2023, 09:30:60] Alice: Leap second",
        "[14/02/2023, 09:75:15] Alice: Minute 75",
        "2/14/23, 13:05 PM - Alice: Afternoon twice",
      ].join("\n"),
    );
    expect(parsed.map((m) => [m.text, iso(m.when)])).toEqual([
      ["Midnight as 24", "2023-02-15T00:00:00.000Z"],
      ["Leap second", "2023-02-14T09:31:00.000Z"],
      ["Minute 75", "2023-02-14T10:15:15.000Z"],
      ["Afternoon twice", "2023-02-15T01:05:00.000Z"],
    ]);
  });
});
