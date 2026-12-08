// AUTHORED-BY Claude Fable 5.2
/**
 * Letterboxd edges: signature sniffing of short and slice-less streams, rows without links
 * or dates, review attachment by link, and malformed rows past the row cap.
 */
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { things } from "../../test/things.js";
import type { FileImportAdapter, ImportFile } from "../core/file-import.js";
import { fileImport, memoryFile, streamedBytesFile, TEST_POD_ROOT } from "../core/testing.js";
import { CLASSES, Movie, WatchAction } from "../core/vocab.js";
import { letterboxdFileAdapter } from "./file-adapter.js";

const ROOT = `${TEST_POD_ROOT}integrations/letterboxd/media/letterboxd/`;
const DIARY_HEADER = "Date,Name,Year,Letterboxd URI,Rating,Watched Date";
const REVIEW_HEADER = "Date,Name,Year,Letterboxd URI,Rating,Review,Watched Date";
const zipFile = (entries: Record<string, string>) =>
  streamedBytesFile(
    "export.zip",
    zipSync(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, strToU8(v)]))),
    97,
  );

describe("letterboxd input sniffing", () => {
  it("reads a stream shorter than a ZIP signature as an (empty) CSV", async () => {
    await expect(
      fileImport(letterboxdFileAdapter, streamedBytesFile("diary.csv", "Na", 1)),
    ).rejects.toThrow(/No importable records/);
  });

  it("refuses a ZIP stream that cannot be read by ranges", async () => {
    const { slice: _, ...streamOnly } = zipFile({ "diary.csv": `${DIARY_HEADER}\n` });
    await expect(fileImport(letterboxdFileAdapter, streamOnly as ImportFile)).rejects.toThrow(
      "Letterboxd ZIP imports require file.slice().",
    );
  });
});

describe("letterboxd sparse rows", () => {
  it("keeps watchlist and watched films that have no link or date", async () => {
    const { pod } = await fileImport(
      letterboxdFileAdapter,
      zipFile({
        "watchlist.csv": "Date,Name,Year,Letterboxd URI\n,Someday Film,2024,\n",
        "watched.csv": "Date,Name,Year,Letterboxd URI\n,Seen Film,2001,\n",
      }),
    );
    const [wanted] = things(pod.dataset(`${ROOT}watchlist.ttl`), CLASSES.Movie, Movie);
    expect(wanted?.name).toBe("Someday Film");
    expect(wanted?.sourceUrl).toBeUndefined();
    expect(wanted?.dateCreated).toBeUndefined();
    const [seen] = things(pod.dataset(`${ROOT}watched.ttl`), CLASSES.Movie, Movie);
    expect(seen?.name).toBe("Seen Film");
    expect(seen?.sourceUrl).toBeUndefined();
  });

  it("imports a diary without a Rewatch column", async () => {
    const { pod } = await fileImport(
      letterboxdFileAdapter,
      memoryFile("diary.csv", `${DIARY_HEADER}\n2024-01-03,Synthetic Orbit,2019,,4,2024-01-02`),
    );
    const [viewing] = things(pod.dataset(`${ROOT}diary.ttl`), CLASSES.WatchAction, WatchAction);
    expect(viewing?.name).toBe("Synthetic Orbit");
    expect(viewing?.ratingValue).toBe(4);
    expect(viewing?.rewatch).toBe(false);
  });
});

describe("letterboxd review attachment", () => {
  const viewings = async (diaryUri: string, reviewUri: string) => {
    const { pod } = await fileImport(
      letterboxdFileAdapter,
      zipFile({
        "diary.csv": `${DIARY_HEADER}\n2024-01-03,Synthetic Orbit,2019,${diaryUri},4,2024-01-02\n`,
        "reviews.csv": `${REVIEW_HEADER}\n2024-01-03,Synthetic Orbit,2019,${reviewUri},4,Fine,2024-01-02\n`,
      }),
    );
    return {
      diary: things(pod.dataset(`${ROOT}diary.ttl`), CLASSES.WatchAction, WatchAction),
      reviews: things(pod.dataset(`${ROOT}reviews.ttl`), CLASSES.WatchAction, WatchAction),
    };
  };

  it("attaches a review to the film's only viewing that day when either has no link", async () => {
    for (const [diaryUri, reviewUri] of [
      ["", "https://boxd.it/rev01"],
      ["https://boxd.it/aaa01", ""],
    ] as const) {
      const { diary, reviews } = await viewings(diaryUri, reviewUri);
      expect(diary).toHaveLength(1);
      expect(diary[0]?.reviewBody).toBe("Fine");
      expect(reviews.map((r) => r.value)).toEqual([diary[0]?.value]);
    }
  });

  it("keeps a review with a different link as its own viewing", async () => {
    const { diary, reviews } = await viewings("https://boxd.it/aaa01", "https://boxd.it/zzz99");
    expect(diary).toHaveLength(1);
    expect(diary[0]?.reviewBody).toBeUndefined();
    expect(reviews).toHaveLength(1);
    expect(reviews[0]?.value).not.toBe(diary[0]?.value);
    expect(reviews[0]?.sourceUrl).toBe("https://boxd.it/zzz99");
  });
});

describe("letterboxd row cap", () => {
  it("counts a malformed row past the cap as capped, not as a second skip", async () => {
    const adapter: FileImportAdapter = {
      ...letterboxdFileAdapter,
      importFile: (file, ctx) => letterboxdFileAdapter.importFile(file, { ...ctx, maxRows: 1 }),
    };
    const row = "2024-01-03,Synthetic Orbit,2019,,4,2024-01-02";
    const { report } = await fileImport(
      adapter,
      memoryFile("diary.csv", `${DIARY_HEADER}\n${row}\n${row},extra,cells\n`),
    );
    expect(report).toMatchObject({ written: [], skipped: 2, warnings: ["row-cap"] });
  });
});
