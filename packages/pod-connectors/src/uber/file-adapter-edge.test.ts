// AUTHORED-BY Claude Fable 5.2
/** Uber trips CSV edges: sparse rows, unreadable times and the row cap. */
import { describe, expect, it } from "vitest";
import { things } from "../../test/things.js";
import type { FileImportAdapter } from "../core/file-import.js";
import { fileImport, memoryFile, TEST_POD_ROOT } from "../core/testing.js";
import { CLASSES, Invoice, TravelAction } from "../core/vocab.js";
import { parseDate, uberFileAdapter } from "./file-adapter.js";

const ROOT = `${TEST_POD_ROOT}integrations/uber/`;
const TRIPS = `${ROOT}mobility/uber-trips.ttl`;
const FARES = `${ROOT}finance/uber-fares.ttl`;
const HEADER = "City,Product Type,Begin Trip Time,Dropoff Address,Fare Amount,Fare Currency";

describe("uber date parser", () => {
  it("reads timestamps and bare dates as UTC and refuses anything else", () => {
    expect(parseDate("2023-02-14 09:30:00 +0000 UTC")?.toISOString()).toBe(
      "2023-02-14T09:30:00.000Z",
    );
    expect(parseDate(" 2023-02-14 ")?.toISOString()).toBe("2023-02-14T00:00:00.000Z");
    expect(parseDate("2023-13-14 09:30:00")).toBeUndefined();
    expect(parseDate("2023-13-14")).toBeUndefined();
    expect(parseDate("14/02/2023")).toBeUndefined();
    expect(parseDate("")).toBeUndefined();
    expect(parseDate(undefined)).toBeUndefined();
  });
});

describe("uber file import with sparse rows", () => {
  it("keeps a row with any trip field and skips rows with none", async () => {
    const { pod } = await fileImport(
      uberFileAdapter,
      memoryFile(
        "trips_data.csv",
        [
          HEADER,
          "London,UberX,,,,",
          ",,not a time,,7.25,",
          ",,,Synthetic Station,,",
          ",,2023-02-14,,,",
        ].join("\n"),
      ),
    );
    const trips = things(pod.dataset(TRIPS), CLASSES.TravelAction, TravelAction);
    expect(
      trips
        .map((t) => `${t.name}|${t.startTime?.toISOString() ?? "-"}|${t.description ?? "-"}`)
        .sort(),
    ).toEqual([
      "Uber trip|-|-",
      "Uber trip|-|To Synthetic Station",
      "Uber trip|2023-02-14T00:00:00.000Z|-",
    ]);
    const [fare, ...rest] = things(pod.dataset(FARES), CLASSES.Invoice, Invoice);
    expect(rest).toEqual([]);
    expect(fare?.totalPaymentDue).toBe("7.25");
    // No currency or date is invented for a fare whose row has neither.
    expect(fare?.priceCurrency).toBeUndefined();
    expect(fare?.dateCreated).toBeUndefined();
  });

  it("stops at the row cap, counting only trip rows", async () => {
    const adapter: FileImportAdapter = {
      ...uberFileAdapter,
      importFile: (file, ctx) => uberFileAdapter.importFile(file, { ...ctx, maxRows: 1 }),
    };
    const { pod } = await fileImport(
      adapter,
      memoryFile(
        "trips_data.csv",
        [HEADER, "London,UberX,,,,", "Paris,UberX,2023-02-14,,,", "Rome,UberX,2023-02-15,,,"].join(
          "\n",
        ),
      ),
    );
    expect(
      things(pod.dataset(TRIPS), CLASSES.TravelAction, TravelAction).map((t) => t.name),
    ).toEqual(["UberX in Paris"]);
  });
});
