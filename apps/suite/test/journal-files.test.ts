// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import type { JournalEntry } from "@jeswr/solid-journal";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { expect, it, vi } from "vitest";
import {
  DayOneError,
  entriesToImport,
  readDayOne,
  sameEntry,
} from "../src/apps/journal/lib/day-one";
import { exportArchive } from "../src/apps/journal/lib/export";

const zip = (files: Record<string, string | Uint8Array>) =>
  new Blob([
    zipSync(
      Object.fromEntries(
        Object.entries(files).map(([name, value]) => [
          name,
          typeof value === "string" ? strToU8(value) : value,
        ]),
      ),
    ) as Uint8Array<ArrayBuffer>,
  ]);
const document = (...entries: unknown[]) =>
  JSON.stringify({ metadata: { version: "1.0" }, entries });

it("keeps distinct Day One photos from one second and retries only the missing entry", async () => {
  const creationDate = "2025-06-07T08:09:10Z";
  const picture = (...names: string[]) => ({
    creationDate,
    photos: names.map((identifier) => ({ identifier, type: "png" })),
  });
  const file = await readDayOne(
    zip({
      "Journal.json": document(
        picture("one"),
        picture("two"),
        picture("one"),
        picture("one", "two"),
      ),
      "photos/one.png": "red",
      "photos/two.png": "sky",
    }),
  );
  const read = vi.fn(
    async (url: string) => new Blob([url === "a" ? "red" : "sky"], { type: "image/png" }),
  );
  const signal = new AbortController().signal;
  const base = { text: "", created: new Date(creationDate), etag: '"1"', url: "one.ttl" };
  const first = { ...base, images: ["a"] };
  const both = { ...base, url: "both.ttl", images: ["b", "a"] };
  const one = file.entries[0];
  if (!one) throw new Error("Missing first photo");
  const unzip = vi.spyOn(one, "photos");
  expect((await entriesToImport(file, [], read, signal)).fresh).toHaveLength(3);
  expect(unzip).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
  const retry = await entriesToImport(file, [first, both], read, signal);
  expect(retry.fresh).toEqual([file.entries[1]]);
  expect(await retry.fresh[0]?.photos()[0]?.text()).toBe("sky");
  const all = [first, both, { ...base, url: "two.ttl", images: ["b"] }];
  expect((await entriesToImport(file, all, read, signal)).fresh).toEqual([]);
});

it("doesn't call an unreadable photo a match or read more photos after closing the import", async () => {
  const creationDate = "2025-06-07T08:09:10Z";
  const file = await readDayOne(
    zip({
      "Journal.json": document({
        creationDate,
        photos: [{ identifier: "one" }, { identifier: "two" }],
      }),
      "one.jpeg": "one",
      "two.jpeg": "two",
    }),
  );
  const saved = [
    { text: "", created: new Date(creationDate), etag: '"1"', url: "one.ttl", images: ["a", "b"] },
  ];
  const stop = new AbortController();
  for (const status of [403, 503]) {
    const result = await entriesToImport(
      file,
      saved,
      vi.fn().mockRejectedValue({ status }),
      stop.signal,
    );
    expect(result).toMatchObject({ fresh: file.entries, unchecked: true, denied: status === 403 });
  }
  const read = vi.fn(async () => {
    stop.abort();
    return new Blob(["one"]);
  });
  await expect(entriesToImport(file, saved, read, stop.signal)).rejects.toThrow();
  expect(read).toHaveBeenCalledOnce();
});

it("compares titles, moods and other details even when the words match", async () => {
  const creationDate = "2025-06-07T08:09:10Z";
  const original = { creationDate, text: "A walk", tags: ["one", "two"] };
  const changes = [
    { title: "Waterloo" },
    { mood: "great" },
    { tags: ["one"] },
    { location: { placeName: "Bath" } },
    { weather: { conditionsDescription: "Windy" } },
  ];
  const file = await readDayOne(
    zip({
      "Journal.json": document(original, ...changes.map((item) => ({ ...original, ...item }))),
    }),
  );
  const saved = [
    {
      created: new Date(creationDate),
      text: original.text,
      tags: ["two", "one"],
      etag: '"1"',
      url: "one.ttl",
    },
  ];
  const result = await entriesToImport(file, saved, vi.fn(), new AbortController().signal);
  expect(result.fresh).toEqual(file.entries.slice(1));
});

it("reads a Day One export: words, dates, tags, place, weather and photos", async () => {
  const file = zip({
    "Journal.json": document(
      {
        uuid: "A1",
        creationDate: "2024-03-02T18:30:00Z",
        modifiedDate: "2024-03-03T08:00:00Z",
        starred: true,
        timeZone: "Europe/London",
        text: "# A day by the sea\\!\n\nWe walked \\(far\\)\\.\n\n![](dayone-moment://P1)\n\n\n\n1\\. Not a list\n\nThen home\\.",
        tags: ["family", "sea"],
        location: { placeName: "Bracken Bay", country: "United Kingdom" },
        weather: { conditionsDescription: "Mostly Clear", temperatureCelsius: 8.6 },
        photos: [
          { identifier: "P1", md5: "abc", type: "jpeg" },
          { identifier: "P2", md5: "def", type: "heic" },
          { identifier: "P3", md5: "gone", type: "jpeg" },
        ],
      },
      { creationDate: "2024-03-04T10:00:00Z", text: "Only words", modifiedDate: "never" },
      { creationDate: "2024-03-04T11:00:00Z", text: "# Only a title", tags: "wrong", photos: 3 },
      {
        creationDate: "2024-03-04T12:00:00Z",
        text: "Elsewhere",
        location: { localityName: "Leeds" },
        weather: {},
        photos: [{ identifier: "p9" }],
      },
      { creationDate: "2024-03-04T13:00:00Z", text: "Abroad", location: { country: "Portugal" } },
      // An entry of only a photo used to be left out.
      { creationDate: "2024-03-05T10:00:00Z", photos: [{ identifier: "P1", md5: "abc" }] },
      {
        creationDate: "2024-03-05T11:00:00Z",
        photos: [{ identifier: "P2", md5: "def", type: "heic" }],
      },
      { creationDate: "2024-03-05T12:00:00Z", title: "Titled" },
      { creationDate: "nonsense", text: "No date" },
      "not an entry",
    ),
    "photos/abc.jpeg": "sea",
    "photos/def.heic": "sea",
    "photos/P9.jpeg": "p9",
    "__MACOSX/._Journal.json": "junk",
    "broken.json": "{",
    "other.json": '{"entries": 4}',
  });
  const { entries, skipped } = await readDayOne(file);
  expect(skipped).toBe(3);
  expect(entries.map(({ data }) => data)).toEqual([
    {
      title: "A day by the sea!",
      text: "We walked (far).\n\n1\\. Not a list\n\nThen home.",
      created: new Date("2024-03-02T18:30:00Z"),
      modified: new Date("2024-03-03T08:00:00Z"),
      tags: ["family", "sea"],
      location: "Bracken Bay",
      weather: "Mostly Clear, 9°C",
    },
    {
      text: "Only words",
      created: new Date("2024-03-04T10:00:00Z"),
      modified: new Date("2024-03-04T10:00:00Z"),
    },
    expect.objectContaining({ text: "# Only a title" }),
    expect.objectContaining({ text: "Elsewhere", location: "Leeds" }),
    expect.objectContaining({ text: "Abroad", location: "Portugal" }),
    expect.objectContaining({ text: "" }),
    expect.objectContaining({ text: "", title: "Titled" }),
  ]);
  expect(entries.map(({ missing }) => missing)).toEqual([2, 0, 0, 0, 0, 0, 0]);
  expect(entries[5]?.photos()).toHaveLength(1);
  const [photo, ...others] = entries[0]?.photos() ?? [];
  expect(others).toEqual([]);
  expect(photo?.type).toBe("image/jpeg");
  expect(await photo?.text()).toBe("sea");
  expect(entries[1]?.photos()).toEqual([]);
  expect(await entries[3]?.photos()[0]?.text()).toBe("p9");
});
it("says what is wrong with another file", async () => {
  await expect(readDayOne(new Blob(["words"]))).rejects.toThrow("isn't a ZIP file");
  await expect(readDayOne(zip({ "notes.txt": "x" }))).rejects.toBeInstanceOf(DayOneError);
  const huge = new Blob([]);
  Object.defineProperty(huge, "size", { value: 2 ** 31 + 1 });
  await expect(readDayOne(huge)).rejects.toThrow("over 2 GB");
});
it("exports a readable file with its photos, which it can import again", async () => {
  const base = "https://pod.example/journal/";
  const entries: JournalEntry[] = [
    {
      url: `${base}2.ttl`,
      etag: '"1"',
      created: new Date("2026-02-01T09:00:00Z"),
      modified: new Date("2026-02-02T09:00:00Z"),
      title: "By the river",
      text: "Cold and bright.",
      tags: ["walks"],
      mood: "great",
      location: "Leeds",
      weather: "Bright",
      images: [`${base}a.jpg`, `${base}lost.png`],
    },
    { url: `${base}1.ttl`, etag: '"1"', created: new Date("2026-01-01T09:00:00Z"), text: "First" },
  ];
  const progress = vi.fn();
  const { blob, missing } = await exportArchive(
    entries,
    async (url) => {
      if (url.includes("lost")) throw new Error("gone");
      return new Blob(["picture"], { type: "image/jpeg" });
    },
    progress,
  );
  expect(missing).toBe(1);
  expect(progress).toHaveBeenLastCalledWith(2, 2);
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  expect(Object.keys(files).sort()).toEqual(["Journal.json", "my-journal.md", "photos/0001.jpg"]);
  const text = strFromU8(files["my-journal.md"] as Uint8Array);
  expect(text).toContain("![Attached photo](<photos/0001.jpg>)");
  expect(text).not.toContain("pod.example");

  const again = await readDayOne(blob);
  expect(again.skipped).toBe(0);
  expect(again.entries.map(({ data }) => sameEntry(data))).toEqual(entries.map(sameEntry));
  const { url: _url, etag: _etag, images: _images, ...first } = entries[0] as JournalEntry;
  expect(again.entries[0]?.data).toEqual(first);
  expect(await again.entries[0]?.photos()[0]?.text()).toBe("picture");
});
it("doesn't hand over a broken file", async () => {
  const entries = [{ url: "u", etag: null, created: new Date("nonsense"), text: "x" }];
  await expect(exportArchive(entries, vi.fn(), vi.fn())).rejects.toThrow();
});

// Its own files were read as Day One's: headings became titles and blank lines went, so bringing
// one in twice made every such entry a second time.
it("reads its own export back in just the words that were written", async () => {
  const texts = ["## Morning\n\nWent out", "a\n\n\n\nb", "1\\. Not a list"];
  const written: JournalEntry[] = texts.map((text, day) => ({
    url: `https://pod.example/journal/${day}.ttl`,
    etag: '"1"',
    created: new Date(Date.UTC(2026, 0, day + 1)),
    text,
  }));
  const { blob } = await exportArchive(written, vi.fn(), vi.fn());
  const { entries } = await readDayOne(blob);
  expect(entries.map(({ data }) => data.text)).toEqual(texts);
  expect(entries.map(({ data }) => data.title)).toEqual([undefined, undefined, undefined]);
  expect(entries.map(({ data }) => sameEntry(data))).toEqual(written.map(sameEntry));
});
it("brings back its own entries that are only a mood, a place, the weather or tags", async () => {
  const noted: Partial<JournalEntry>[] = [
    { mood: "good" },
    { location: "Ghent" },
    { weather: "Rain" },
    { tags: ["travel"] },
  ];
  const written = noted.map((rest, day) => ({
    url: `https://pod.example/journal/${day}.ttl`,
    etag: '"1"',
    created: new Date(Date.UTC(2026, 0, day + 1)),
    text: "",
    ...rest,
  }));
  const { blob } = await exportArchive(written, vi.fn(), vi.fn());
  const { entries, skipped } = await readDayOne(blob);
  expect(skipped).toBe(0);
  expect(entries.map(({ data }) => data)).toMatchObject(noted);
});
it("leaves out an empty photo, and refuses a file that unpacks to far too much", async () => {
  const { entries } = await readDayOne(
    zip({
      "Journal.json": document({
        creationDate: "2024-03-02T18:30:00Z",
        text: "Sea",
        photos: [{ identifier: "P1", md5: "abc", type: "jpeg" }],
      }),
      "photos/abc.jpeg": "",
    }),
  );
  expect(entries[0]?.missing).toBe(1);
  expect(entries[0]?.photos()).toEqual([]);
  const huge = zip({ "Journal.json": new Uint8Array(201 * 1024 * 1024) });
  expect(huge.size).toBeLessThan(1024 * 1024);
  await expect(readDayOne(huge)).rejects.toThrow("too large");
});
