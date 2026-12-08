// AUTHORED-BY Claude Fable 5.2
/** Amazon order-history edges: rows with only an id or only a product, dates and the row cap. */
import { describe, expect, it } from "vitest";
import { things } from "../../test/things.js";
import type { FileImportAdapter } from "../core/file-import.js";
import { fileImport, memoryFile, TEST_POD_ROOT } from "../core/testing.js";
import { CLASSES, Invoice } from "../core/vocab.js";
import { amazonOrdersFileAdapter, parseDate } from "./file-adapter.js";

const DOC = `${TEST_POD_ROOT}integrations/amazon-orders/finance/amazon-orders.ttl`;
const orders = (csv: string, adapter = amazonOrdersFileAdapter) =>
  fileImport(adapter, memoryFile("Retail.OrderHistory.1.csv", csv)).then(({ pod }) =>
    things(pod.dataset(DOC), CLASSES.Invoice, Invoice)
      .map((o) => [o.name, o.identifier, o.dateCreated?.toISOString().slice(0, 10)])
      .sort(),
  );

describe("amazon date parser", () => {
  it("reads ISO and M/D/Y dates, expands two-digit years and refuses impossible ISO dates", () => {
    expect(parseDate("2023-02-14T09:00:00Z")?.toISOString()).toBe("2023-02-14T00:00:00.000Z");
    expect(parseDate("2/14/23")?.toISOString()).toBe("2023-02-14T00:00:00.000Z");
    expect(parseDate("02-14-2023")?.toISOString()).toBe("2023-02-14T00:00:00.000Z");
    expect(parseDate("2023-13-45")).toBeUndefined();
    expect(parseDate("February 14")).toBeUndefined();
    expect(parseDate(undefined)).toBeUndefined();
  });
});

describe("amazon file import", () => {
  it("names an order by its id when the product is missing and skips rows with neither", async () => {
    expect(
      await orders(
        "Order ID,Product Name,Order Date\n111-1,,2023-02-14\n,Synthetic Kettle,\n , ,2023-02-15",
      ),
    ).toEqual([
      ["Order 111-1", "111-1", "2023-02-14"],
      ["Synthetic Kettle", undefined, undefined],
    ]);
  });

  it("stops at the row cap", async () => {
    const adapter: FileImportAdapter = {
      ...amazonOrdersFileAdapter,
      importFile: (file, ctx) => amazonOrdersFileAdapter.importFile(file, { ...ctx, maxRows: 1 }),
    };
    expect(await orders("Order ID,Product Name\n1,First\n2,Second", adapter)).toEqual([
      ["First", "1", undefined],
    ]);
  });
});
