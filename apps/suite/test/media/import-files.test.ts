// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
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
  const { files, tooLarge, separate } = await unpackImports([
    zip({
      "x/lists/rainy.csv": text,
      "x/deleted/lists/old.csv": text,
      "x/lists/vast.csv": "x".repeat(600 * 1024),
      "x/watched.csv": "Name,Year",
    }),
  ]);
  expect(files.map(({ name }) => name).sort()).toEqual(["rainy.csv", "watched.csv"]);
  expect(tooLarge).toEqual(["vast.csv"]);
  expect(separate).toEqual(new Set(["vast.csv"]));
});

it.each([
  [201, "lists/", "csv"],
  [41, "", "csv"],
  [501, "", "txt"],
] as const)("never silently takes just part of a ZIP of %i files", async (count, folder, extension) => {
  const many = Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`${folder}${i}.${extension}`, "x"]),
  );
  await expect(unpackImports([zip(many)])).rejects.toThrow("too many files");
});

it("skips other files in a ZIP and gives large ordinary files their own limit", async () => {
  const result = await unpackImports([
    zip({
      "readme.txt": "small",
      "diary.csv": "Name,Year",
      "lists/a.csv": "x".repeat(MAX_IMPORT_CHARS + 1),
    }),
  ]);
  expect(result.tooLarge).toEqual(["a.csv"]);
  expect(result.separate).toBeUndefined();
});

it("bounds the selection as a whole before reading hundreds of files at once", async () => {
  const single = new File(["a"], "mine.csv");
  await expect(unpackImports(Array(241).fill(single))).rejects.toThrow("smaller groups");
  const archive = zip(
    Object.fromEntries(Array.from({ length: 110 }, (_, index) => [`lists/${index}.csv`, "x"])),
  );
  await expect(unpackImports([archive, archive])).rejects.toThrow("smaller groups");
  const part = Object.defineProperty(new File([], "part.csv"), "size", { value: MAX_IMPORT_CHARS });
  await expect(unpackImports(Array(13).fill(part))).rejects.toThrow("smaller groups");
});

it("counts the expanded CSV bytes as well as the files selected outside a ZIP", async () => {
  const part = Object.defineProperty(new File([], "part.csv"), "size", { value: MAX_IMPORT_CHARS });
  const archive = zip({ "diary.csv": "a".repeat(3 * 1024 * 1024) });
  await expect(unpackImports([...Array(12).fill(part), archive])).rejects.toThrow("smaller groups");
});

it("refuses a ZIP with two lists at one path before either can overwrite the other", async () => {
  const archive = zip({ "lists/a.csv": "first", "lists/b.csv": "second" });
  const bytes = new Uint8Array(await archive.arrayBuffer());
  // Give both entries the same name, in their headers and in the directory.
  const name = strToU8("lists/b.csv");
  for (let i = 0; i < bytes.length; i++)
    if (name.every((byte, index) => byte === bytes[i + index]))
      bytes.set(strToU8("lists/a.csv"), i);
  await expect(unpackImports([new File([bytes], "both.zip")])).rejects.toThrow("same path");
});
