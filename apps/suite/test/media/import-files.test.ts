// AUTHORED-BY Claude Opus 5.6
import { MAX_IMPORT_CHARS } from "@jeswr/solid-media-log";
import { strToU8, zipSync } from "fflate";
import { expect, it } from "vitest";
import { unpackImports } from "../../src/apps/media/lib/import-files";

const zip = (files: Record<string, string>, name = "export.zip", type = "") =>
  new File(
    [
      zipSync(
        Object.fromEntries(Object.entries(files).map(([path, text]) => [path, strToU8(text)])),
      ).slice(),
    ],
    name,
    { type },
  );
it("takes the lists out of an export and leaves the rest of it", async () => {
  const csv = new File(["a"], "mine.csv");
  const { files, tooLarge } = await unpackImports([
    csv,
    zip(
      {
        "letterboxd-aster/diary.csv": "Name,Year\nA,2020",
        "letterboxd-aster/watchlist.csv": "Name,Year",
        "letterboxd-aster/deleted/diary.csv": "x",
        "letterboxd-aster/likes/films.csv": "x",
        "readme.txt": "x",
      },
      "export",
      "application/zip",
    ),
  ]);
  expect(files.map(({ name }) => name)).toEqual(["mine.csv", "diary.csv", "watchlist.csv"]);
  expect(await files[1]?.text()).toBe("Name,Year\nA,2020");
  expect(tooLarge).toEqual([]);
  expect(await unpackImports([])).toEqual({ files: [], tooLarge: [] });
});
it("says what is wrong with a ZIP that can't be used", async () => {
  await expect(unpackImports([zip({ "a.txt": "x" })])).rejects.toThrow("no list to import");
  await expect(unpackImports([new File(["not a zip"], "a.zip")])).rejects.toThrow("Couldn't open");
  const large = Object.defineProperty(new File([], "a.zip"), "size", { value: 60 * 1024 * 1024 });
  await expect(unpackImports([large])).rejects.toThrow("50 MB");
});
// It used to be dropped without a word when the ZIP had another list.
it("names the lists in a ZIP that are too large to read", async () => {
  const large = "Name,Year\n".padEnd(MAX_IMPORT_CHARS + 1, "A,2020\n");
  const both = await unpackImports([zip({ "x/diary.csv": large, "x/watched.csv": "Name,Year" })]);
  expect(both.files.map(({ name }) => name)).toEqual(["watched.csv"]);
  expect(both.tooLarge).toEqual(["diary.csv"]);
  expect(await unpackImports([zip({ "x/diary.csv": large })])).toEqual({
    files: [],
    tooLarge: ["diary.csv"],
  });
});

it("takes Letterboxd's lists along, except those that were deleted or are too large", async () => {
  const text = "Letterboxd list export v7";
  const { files, tooLarge } = await unpackImports([
    zip({
      "x/lists/rainy.csv": text,
      "x/deleted/lists/old.csv": text,
      "x/lists/vast.csv": "x".repeat(600 * 1024),
      "x/watched.csv": "Name,Year",
    }),
  ]);
  expect(files.map(({ name }) => name).sort()).toEqual(["rainy.csv", "watched.csv"]);
  expect(tooLarge).toEqual(["vast.csv"]);
});
