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

describe("the order of Netflix's dates", () => {
  it("is one for the whole file, whichever row shows it", async () => {
    // Each row used to decide alone: 3 April, 13 March and 25 March for one week in March.
    expect(await watched("Title,Date\nA,3/4/2026\nB,3/13/2026\nC,3/25/2026\n")).toEqual([
      ["A", "2026-03-04"],
      ["B", "2026-03-13"],
      ["C", "2026-03-25"],
    ]);
    expect(await watched("Title,Date\nA,3/4/2026\nB,13/4/2026\n")).toEqual([
      ["A", "2026-04-03"],
      ["B", "2026-04-13"],
    ]);
  });

  const add = async (
    pod: Awaited<ReturnType<typeof fileImport>>["pod"] | undefined,
    csv: string,
  ) => {
    const done = await fileImport(
      netflixFileAdapter,
      memoryFile("NetflixViewingHistory.csv", `Title,Date\n${csv}`),
      pod && { pod },
    );
    const dates = things(done.pod.dataset(DOC), CLASSES.WatchAction, WatchAction)
      .map((w) => `${w.name} ${w.startTime?.toISOString().slice(0, 10)}`)
      .sort();
    return { pod: done.pod, warnings: done.report.warnings, dates };
  };
  it("is month first, and said so, when nothing settles it", async () => {
    const { warnings, dates } = await add(undefined, "A,3/4/2026\nB,5/5/2026\n");
    expect(dates).toEqual(["A 2026-03-04", "B 2026-05-05"]);
    expect(warnings).toEqual([expect.stringContaining("We read 3/4/2026 as 4 March 2026.")]);
    expect((await add(undefined, "B,5/5/2026\n")).warnings).toBeUndefined();
    // A day that does not exist settles nothing, and is stored without a date.
    expect((await add(undefined, "A,2/31/2026\n")).dates).toEqual(["A undefined"]);
  });

  it("follows what an earlier file settled, and a later file puts right what was read wrongly", async () => {
    const first = await add(undefined, "A,3/4/2026\nB,13/4/2026\n");
    const again = await add(first.pod, "A,3/4/2026\nC,5/4/2026\n");
    expect(again.dates).toEqual(["A 2026-04-03", "B 2026-04-13", "C 2026-04-05"]);
    expect(again.warnings).toBeUndefined();
    const guessed = await add(undefined, "A,3/4/2026\n");
    expect((await add(guessed.pod, "A,3/4/2026\n")).warnings).toBeUndefined();
    const longer = await add(guessed.pod, "A,3/4/2026\nB,13/4/2026\n");
    expect(longer.dates).toEqual(["A 2026-04-03", "B 2026-04-13"]);
  });
});
