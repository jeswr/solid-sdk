// AUTHORED-BY Claude Fable 5.2
/** Netflix viewing-history edges: header case, missing cells, date bounds and the row cap. */
import { describe, expect, it } from "vitest";
import { things } from "../../test/things.js";
import type { FileImportAdapter } from "../core/file-import.js";
import { fileImport, memoryFile, TEST_POD_ROOT } from "../core/testing.js";
import { CLASSES, WatchAction } from "../core/vocab.js";
import { netflixFileAdapter, parseNetflixDate } from "./file-adapter.js";

const DOC = `${TEST_POD_ROOT}integrations/netflix/media/viewing-history.ttl`;
const watched = (csv: string, adapter = netflixFileAdapter) =>
  fileImport(adapter, memoryFile("NetflixViewingHistory.csv", csv)).then(({ pod }) =>
    things(pod.dataset(DOC), CLASSES.WatchAction, WatchAction)
      .map((w) => [w.name, w.startTime?.toISOString().slice(0, 10)])
      .sort(),
  );

describe("netflix date parser", () => {
  it("expands two-digit years and refuses out-of-range parts", () => {
    expect(parseNetflixDate("2/14/23")?.toISOString()).toBe("2023-02-14T00:00:00.000Z");
    expect(parseNetflixDate("14-2-2023")?.toISOString()).toBe("2023-02-14T00:00:00.000Z");
    expect(parseNetflixDate("13/13/2023")).toBeUndefined();
    expect(parseNetflixDate("0/5/2023")).toBeUndefined();
    expect(parseNetflixDate("5/32/2023")).toBeUndefined();
    expect(parseNetflixDate("5/0/2023")).toBeUndefined();
    expect(parseNetflixDate("2023-02-14")).toBeUndefined();
  });
});

describe("netflix file import", () => {
  it("accepts lower-case headers and keeps a title whose date is missing or unreadable", async () => {
    expect(await watched("title,date\nSynthetic Show,2/14/23\nUndated Film,soon")).toEqual([
      ["Synthetic Show", "2023-02-14"],
      ["Undated Film", undefined],
    ]);
    expect(await watched("Title\nOnly Title\n")).toEqual([["Only Title", undefined]]);
  });

  it("skips rows without a title and stops at the row cap", async () => {
    const adapter: FileImportAdapter = {
      ...netflixFileAdapter,
      importFile: (file, ctx) => netflixFileAdapter.importFile(file, { ...ctx, maxRows: 2 }),
    };
    expect(
      await watched("Title,Date\n,1/1/23\nFirst,1/2/23\nSecond,1/3/23\nThird,1/4/23", adapter),
    ).toEqual([
      ["First", "2023-01-02"],
      ["Second", "2023-01-03"],
    ]);
  });
});
