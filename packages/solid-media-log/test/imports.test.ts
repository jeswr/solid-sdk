// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
import { describe, expect, it } from "vitest";
import {
  decodeMediaCsv,
  isGuessedEnding,
  joinMediaImports,
  MAX_IMPORT_CHARS,
  MAX_IMPORT_ROWS,
  mediaImportDuplicate,
  mediaImportIndex,
  mediaImportKey,
  mediaImportRevisions,
  missingDetails,
  parseGoodreadsCsv,
  parseLetterboxdCsv,
  parseMediaCsv,
  parseNetflixCsv,
  parseStoryGraphCsv,
  serializeMediaCsv,
} from "../src/imports.js";
import type { MediaEntry } from "../src/model.js";

const lb = "Name,Year,Watched Date,Rating,Review,Rewatch,Letterboxd URI\n";
const gr =
  "Title,Author,Exclusive Shelf,My Rating,Date Read,Read Count,Book Id,Original Publication Year,Year Published,My Review\n";
it("deduplicates abandoned rows without suppressing a later read of the same book", () => {
  const result = parseGoodreadsCsv(
    "Title,Author,Exclusive Shelf,Book Id,Date Read\nA,B,dnf,42,\nA,B,dnf,42,\nA,B,read,42,2026/2/5",
  );
  expect(result.entries.map(({ status }) => status)).toEqual(["abandoned", "finished"]);
  const pending = { title: "A", kind: "book", status: "in-progress", creator: "B" } as const;
  const index = mediaImportIndex([pending, { ...pending, status: "abandoned" }]);
  expect(index.completionTarget({ ...pending, status: "finished" })).toBe(pending);
});
describe("Letterboxd CSV", () => {
  it("reads quoted commas, quotes, multiline review, BOM and CRLF", () => {
    const result = parseLetterboxdCsv(
      `\uFEFF${lb.replace("\n", "\r\n")}"Paper, Moons",2025,2026-01-02,4.5,"A ""lovely"" film.\nSecond line.",Yes,https://letterboxd.com/film/paper-moons/\r\n`,
    );
    expect(result.issues).toEqual([]);
    expect(result.entries[0]).toMatchObject({
      title: "Paper, Moons",
      status: "finished",
      finished: "2026-01-02",
      rating: 4.5,
      review: 'A "lovely" film.\nSecond line.',
      repeatCount: 1,
      source: "Letterboxd",
    });
  });
  it("handles watched and watchlist exports without inventing dates", () => {
    expect(parseLetterboxdCsv("Name,Year\nA,2024").entries[0]).toMatchObject({
      status: "finished",
    });
    expect(parseLetterboxdCsv("Name,Year\nA,2024", "want").entries[0]).toMatchObject({
      status: "want",
    });
    expect(parseLetterboxdCsv("Name,Year\nA,2024").entries[0]?.finished).toBeUndefined();
    expect(parseLetterboxdCsv(`${lb}A,2024,,5,Great,No,`).entries[0]).toMatchObject({
      rating: 5,
      repeatCount: 0,
    });
  });
  it.each([
    ",2026,,,,,",
    "A,no,,,,,",
    "A,2026,2026-02-30,,,,",
    "A,2026,,bad,,,",
    "A,2026,,0,,,",
    "A,2026,,3.25,,,",
    "A,2026,,,,maybe,",
    "A,2026,,,,,javascript:bad",
  ])("reports invalid rows without throwing: %s", (row) => {
    const result = parseLetterboxdCsv(`${lb + row}\nValid,2025,2026-03-01,5,,No,`);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]?.row).toBe(2);
    expect(result.entries).toHaveLength(1);
  });
  it("deduplicates identical rows", () => {
    const result = parseLetterboxdCsv("Name,Year\nA,2025\nA,2025");
    expect(result.entries).toHaveLength(1);
    expect(result.issues).toEqual([{ row: 3, message: "Duplicate item" }]);
  });
});
describe("Goodreads CSV", () => {
  it("maps shelves, dates, zero ratings, review, source IDs, publication year and rereads", () => {
    const result = parseGoodreadsCsv(
      gr +
        "A,Aster,read,5,2026/2/28,3,42,2024,2025,Wonderful\nB,Ellis,currently-reading,0,,0,,,2022,\nC,,to-read,,,,,,,\nD,,did-not-finish,,,,,,,",
    );
    expect(result.issues).toEqual([]);
    expect(result.entries[0]).toMatchObject({
      kind: "book",
      status: "finished",
      finished: "2026-02-28",
      repeatCount: 2,
      year: 2024,
      origin: "https://www.goodreads.com/book/show/42",
      review: "Wonderful",
    });
    expect(result.entries[1]).toMatchObject({ status: "in-progress", year: 2022, repeatCount: 0 });
    expect(result.entries[1]?.rating).toBeUndefined();
    expect(result.entries[2]?.status).toBe("want");
    expect(result.entries[3]?.status).toBe("abandoned");
  });
  it("does not infer completion from Date Added or a missing Date Read", () => {
    const result = parseGoodreadsCsv(
      "Title,Author,Exclusive Shelf,Date Added\nA,Aster,read,2026/1/1",
    );
    expect(result.entries[0]?.finished).toBeUndefined();
  });
  it.each([
    "A,,read,6,,,,,,",
    "A,,read,,,1.5,,,,",
    "A,,read,,,,../bad,,,",
    "A,,read,,,,,,2026x,",
  ])("reports invalid Goodreads row: %s", (row) =>
    expect(parseGoodreadsCsv(gr + row).issues).toHaveLength(1));
});
describe("CSV bounds and schema", () => {
  it.each([
    "",
    "Title\nA",
    "Name,Name,Year\nA,A,2026",
  ])("refuses missing or duplicate columns", (csv) =>
    expect(() => parseLetterboxdCsv(csv)).toThrow(TypeError));
  it("handles a header-only valid export", () =>
    expect(parseLetterboxdCsv("Name,Year")).toEqual({ entries: [], issues: [] }));
  it("caps input characters and row count", () => {
    expect(() => parseLetterboxdCsv("x".repeat(MAX_IMPORT_CHARS + 1))).toThrow(/4 MiB/);
    expect(() =>
      parseLetterboxdCsv(`Name,Year\n${"A,2024\n".repeat(MAX_IMPORT_ROWS + 1)}`),
    ).toThrow(/5,000/);
  });
});
it("keeps separate dated rewatches of one Letterboxd work", () => {
  const result = parseLetterboxdCsv(
    `${lb}A,2025,2026-01-01,4,,No,https://letterboxd.com/film/a/\nA,2025,2026-02-01,4.5,,Yes,https://letterboxd.com/film/a/`,
  );
  expect(result.entries).toHaveLength(2);
  expect(result.issues).toEqual([]);
});
it("reports unsupported date spelling, blank required titles and impossible read counts", () => {
  expect(parseLetterboxdCsv(`${lb}A,2025,February 1,,,,`).issues).toHaveLength(1);
  expect(parseGoodreadsCsv(`${gr},,read,,,,,,,`).issues).toHaveLength(1);
  expect(parseGoodreadsCsv(`${gr}A,,read,,,9007199254740992,,,,`).issues).toHaveLength(1);
});
it("imports a Goodreads reread without treating its previous Date Read as this cycle's finish", () => {
  const result = parseGoodreadsCsv(
    `${gr}A,Aster,currently-reading,4,2025/03/01,2,42,2024,,A favourite`,
  );
  expect(result.issues).toEqual([]);
  expect(result.entries[0]).toMatchObject({
    status: "in-progress",
    repeatCount: 1,
    finished: undefined,
  });
});

it("matches realistic watched, ratings and diary exports by normalised title/year, not diary URLs", () => {
  const watched = parseLetterboxdCsv(
    "Date,Name,Year,Letterboxd URI\n2026-11-10,The Copper Shore,2025,https://letterboxd.com/film/the-copper-shore/",
  ).entries;
  const diary = parseLetterboxdCsv(
    "Date,Name,Year,Letterboxd URI,Rating,Rewatch,Watched Date\n2026-11-10,The Copper Shore,2025,https://letterboxd.com/aster-fiction/film/the-copper-shore/1/,4.5,No,2026-11-09",
  ).entries;
  const ratings = parseLetterboxdCsv(
    "Date,Name,Year,Letterboxd URI,Rating\n2026-11-10,  THE COPPER SHORE  ,2025,https://letterboxd.com/film/the-copper-shore/,4.5",
  ).entries;
  const film = diary[0];
  const rated = ratings[0];
  if (!film || !rated) throw new Error("Missing fixture");
  expect(mediaImportDuplicate(film, watched)).toBe(true);
  expect(mediaImportDuplicate(rated, diary)).toBe(true);
  expect(mediaImportKey(film)).toBe(mediaImportKey(rated));
  expect(mediaImportDuplicate({ ...film, finished: "2026-11-11" }, diary)).toBe(false);
  expect(mediaImportDuplicate({ ...film, year: 2001 }, watched)).toBe(false);
  expect(mediaImportDuplicate({ ...film, kind: "book" }, watched)).toBe(false);
});
it.each([
  ["dnf", "abandoned"],
  ["paused", "in-progress"],
  ["special-shelf", "want"],
])("maps custom exclusive shelf %s without dropping the book", (shelf, status) => {
  const result = parseGoodreadsCsv(`${gr}The Orchard Letters,Aster Vale,${shelf},4,,,,,,`);
  expect(result.issues).toEqual([]);
  expect(result.entries[0]?.status).toBe(status);
});
it.each([
  "2026/02/30",
  "Not a date",
])("drops only an unreadable Goodreads Date Read: %s", (date) => {
  const result = parseGoodreadsCsv(
    `${gr}The Orchard Letters,Aster Vale,read,4,${date},1,42,2024,,A favourite`,
  );
  expect(result.issues).toEqual([]);
  expect(result.entries[0]).toMatchObject({
    title: "The Orchard Letters",
    status: "finished",
    finished: undefined,
    rating: 4,
  });
});
it("decodes valid UTF-8 and falls back to Windows-1252 for legacy exports with a notice", () => {
  expect(decodeMediaCsv(new TextEncoder().encode("Café"))).toEqual({
    text: "Café",
    legacyEncoding: false,
  });
  expect(decodeMediaCsv(new Uint8Array([67, 97, 102, 233]))).toEqual({
    text: "Café",
    legacyEncoding: true,
  });
  expect(() => decodeMediaCsv(new Uint8Array(MAX_IMPORT_CHARS + 1))).toThrow(/4 MiB/);
});
it.each([
  "want",
  "in-progress",
] as const)("matches a later diary completion to an undated %s record without skipping it", (status) => {
  const watchlist = parseLetterboxdCsv("Name,Year\nThe Copper Shore,2025", "want").entries[0];
  const diary = parseLetterboxdCsv(`${lb}The Copper Shore,2025,2026-11-09,4.5,A favourite,No,`)
    .entries[0];
  if (!watchlist || !diary) throw new Error("Missing fixture");
  const pending = { ...watchlist, status };
  const index = mediaImportIndex([pending]);
  expect(index.has(pending)).toBe(true);
  expect(index.has(diary)).toBe(false);
  expect(index.completionTarget(diary)).toBe(pending);
  expect(index.completionTarget(pending)).toBeUndefined();
  index.add(diary);
  expect(index.has(diary)).toBe(true);
  expect(index.completionTarget(diary)).toBeUndefined();
  const rewatch = { ...diary, finished: "2026-11-10" };
  expect(index.has(rewatch)).toBe(false);
  expect(index.completionTarget(rewatch)).toBeUndefined();
  expect(index.has({ ...diary, finished: undefined })).toBe(true);
});
it("updates a watchlist item from an undated finished export as well", () => {
  const [want] = parseLetterboxdCsv("Name,Year\nA,2025", "want").entries;
  const [finished] = parseLetterboxdCsv("Name,Year\nA,2025").entries;
  if (!want || !finished) throw new Error("Missing fixture");
  expect(mediaImportIndex([want]).completionTarget(finished)).toBe(want);
  expect(mediaImportIndex().completionTarget(finished)).toBeUndefined();
});
it("keeps a pending reread as a completion target alongside existing dated history in either order", () => {
  const pending = { title: "A", kind: "book" as const, status: "in-progress" as const };
  const history = { ...pending, status: "finished" as const, finished: "2025-01-01" };
  const completion = { ...history, finished: "2026-11-10" };
  for (const records of [
    [pending, history],
    [history, pending],
  ]) {
    const index = mediaImportIndex(records);
    expect(index.has(history)).toBe(true);
    expect(index.completionTarget(history)).toBeUndefined();
    expect(index.completionTarget(completion)).toBe(pending);
    index.add(completion);
    expect(index.completionTarget({ ...completion, finished: "2026-11-11" })).toBeUndefined();
  }
});

it("rejects over-wide headers and records, even with a small input", () => {
  const commas = ",".repeat(1024);
  expect(() => parseLetterboxdCsv(`Name,Year${commas}\nA,2025`)).toThrow(/too many columns/);
  expect(() => parseLetterboxdCsv(`Name,Year\nA,2025${commas}`)).toThrow(/too many columns/);
});

it("bounds sparse rows under a wide header before building keyed row objects", () => {
  const columns = Array.from({ length: 1022 }, (_, i) => `column-${i}`).join(",");
  const csv = `Name,Year,${columns}\n${"A\n".repeat(MAX_IMPORT_ROWS + 1)}`;
  expect(() => parseLetterboxdCsv(csv)).toThrow(/5,000 rows/);
});

it("distinguishes Goodreads editions by ID and unidentified books by normalized author", () => {
  const result = parseGoodreadsCsv(
    "Title,Author,Exclusive Shelf,Book Id,Date Read\n" +
      "Debut,Aster,read,42,2026/2/28\n" +
      "Debut,Aster,read,43,2026/2/28\n" +
      "Debut,Aster,read,042,2026/2/28\n" +
      "Other,Aster,read,,2026/2/28\n" +
      "Other,Ellis,read,,2026/2/28\n" +
      "Other,ASTER,read,,2026/2/28",
  );
  expect(result.entries).toHaveLength(4);
  expect(result.issues).toEqual([
    { row: 4, message: "Duplicate item" },
    { row: 7, message: "Duplicate item" },
  ]);
});

// The column rows below are the ones the services write today.
const GOODREADS =
  "Book Id,Title,Author,Author l-f,Additional Authors,ISBN,ISBN13,My Rating,Average Rating,Publisher,Binding,Number of Pages,Year Published,Original Publication Year,Date Read,Date Added,Bookshelves,Bookshelves with positions,Exclusive Shelf,My Review,Spoiler,Private Notes,Read Count,Owned Copies";
const STORYGRAPH =
  "Title,Authors,Contributors,ISBN/UID,Format,Read Status,Date Added,Last Date Read,Dates Read,Read Count,Moods,Pace,Character- or Plot-Driven?,Strong Character Development?,Loveable Characters?,Diverse Characters?,Flawed Characters?,Star Rating,Review,Content Warnings,Content Warning Description,Tags,Owned?";
const storyGraphRow = (cells: Record<string, string>) =>
  STORYGRAPH.split(",")
    .map((name) => `"${cells[name] ?? ""}"`)
    .join(",");
it("reads a full Goodreads row, with its formula-style ISBNs and HTML line breaks", () => {
  const { format, entries, issues } = parseMediaCsv(
    `${GOODREADS}\n42,"The Clockwork Orchard (Orchard, #1)",Ada Fenn,"Fenn, Ada",,"=""0000000001""","=""9780000000019""",4,3.9,Small Press,Paperback,312,2021,2019,2026/12/16,2026/11/02,"book-club","book-club (#1)",read,"Loved it.<br/><br/>Even the ending.",,Lent to Sam.<br/>Ask for it,2,1\n`,
  );
  expect({ format, issues }).toEqual({ format: "goodreads", issues: [] });
  expect(entries).toEqual([
    expect.objectContaining({
      title: "The Clockwork Orchard (Orchard, #1)",
      creator: "Ada Fenn",
      year: 2019,
      finished: "2026-12-16",
      rating: 4,
      repeatCount: 1,
      review: "Loved it.\n\nEven the ending.",
      added: "2026-11-02T12:00:00.000Z",
      progressTotal: 312,
      progressUnit: "page",
      privateNote: "Lent to Sam.\nAsk for it",
    }),
  ]);
});
it("reads StoryGraph shelves, dates and quarter-star ratings", () => {
  const { format, entries, issues } = parseMediaCsv(
    [
      STORYGRAPH,
      storyGraphRow({
        Title: "Tidewrack",
        Authors: "Nell Harrow",
        "Read Status": "read",
        "Date Added": "2025/11/30",
        "Last Date Read": "2026/03/09",
        "Dates Read": "2024/01/01-2024/01/09, 2026/03/01-2026/03/09",
        "Read Count": "2",
        "Star Rating": "4.25",
        Review: "Salt on every page",
      }),
      storyGraphRow({
        Title: "Half a Map",
        "Read Status": "read",
        "Last Date Read": "2026/04",
        "Star Rating": "0.25",
      }),
      storyGraphRow({ Title: "Undated", "Read Status": "read", "Star Rating": "0.0" }),
      storyGraphRow({ Title: "Set down", "Read Status": "did-not-finish" }),
      storyGraphRow({ Title: "Next", "Read Status": "to-read" }),
      storyGraphRow({ Title: "Now", "Read Status": "currently-reading" }),
    ].join("\n"),
  );
  expect({ format, issues }).toEqual({ format: "storygraph", issues: [] });
  expect(entries[0]).toMatchObject({
    creator: "Nell Harrow",
    added: "2025-11-30T12:00:00.000Z",
    started: "2026-03-01",
    finished: "2026-03-09",
    rating: 4.5,
    repeatCount: 1,
    review: "Salt on every page",
  });
  expect(entries.map(({ status, rating, finished }) => [status, rating, finished])).toEqual([
    ["finished", 4.5, "2026-03-09"],
    ["finished", 0.5, undefined],
    ["finished", undefined, undefined],
    ["abandoned", undefined, undefined],
    ["want", undefined, undefined],
    ["in-progress", undefined, undefined],
  ]);
  expect(parseStoryGraphCsv("Title,Authors,Read Status\n,A,read").issues).toHaveLength(1);
});
it("tells a Letterboxd watchlist by its file name and refuses unknown files", () => {
  const text = "Date,Name,Year,Letterboxd URI\n2026-12-01,Low Water,2024,https://boxd.it/a1";
  expect(parseMediaCsv(text, "watchlist.csv").entries[0]?.status).toBe("want");
  expect(parseMediaCsv(text, "watched.csv")).toMatchObject({
    format: "letterboxd",
    entries: [{ status: "finished" }],
  });
  expect(() => parseMediaCsv("Artist,Track\nA,B")).toThrow(
    /Letterboxd, Goodreads, StoryGraph or Netflix/,
  );
});
it("joins the files of one Letterboxd export without losing dates, reviews or ratings", () => {
  const file = (name: string, text: string) => parseMediaCsv(text, name);
  const { entries } = joinMediaImports([
    file("watchlist.csv", "Date,Name,Year\n2026-01-01,Low Water,2024\n2026-01-01,Not Yet,2025"),
    file("watched.csv", "Date,Name,Year\n2026-01-01,Low Water,2024\n2026-01-01,Old One,1990"),
    file(
      "ratings.csv",
      "Date,Name,Year,Rating\n2026-01-01,Low Water,2024,4\n2026-01-01,Rated,2001,3",
    ),
    file(
      "diary.csv",
      "Date,Name,Year,Rating,Rewatch,Watched Date\n2026-02-02,Low Water,2024,4,,2026-02-01",
    ),
    file(
      "reviews.csv",
      "Date,Name,Year,Rating,Rewatch,Review,Watched Date\n2026-02-02,Low Water,2024,4,,Lovely,2026-02-01",
    ),
  ]);
  expect(
    entries.map(({ title, status, finished, review }) => [title, status, finished, review]),
  ).toEqual([
    ["Low Water", "finished", "2026-02-01", "Lovely"],
    ["Rated", "finished", undefined, undefined],
    ["Old One", "finished", undefined, undefined],
    ["Not Yet", "want", undefined, undefined],
  ]);
});
it("exports everything an entry holds and reads it back unchanged", () => {
  const full = {
    title: '=SUM(1,1) "quoted"',
    kind: "tv" as const,
    status: "finished" as const,
    year: 2025,
    creator: "'North, Window",
    started: "2026-01-02",
    finished: "2026-02-03",
    rating: 4.5,
    repeatCount: 0,
    progress: 8,
    progressUnit: "episode" as const,
    review: "Line one\n-line two",
    cover: "https://pod.example/cover.webp",
    source: "Manual",
    origin: "https://tv.example/1",
    season: 2,
    progressTotal: 10,
    privateNote: "=Sam's favourite, not for the review",
    added: "2026-01-01T19:20:00.000Z",
  };
  const plain = { title: "-Minus", kind: "game" as const, status: "want" as const };
  const csv = serializeMediaCsv([full, plain]);
  expect(csv).toContain('"\'=SUM(1,1) ""quoted"""');
  const { format, entries, issues } = parseMediaCsv(csv);
  expect({ format, issues }).toEqual({ format: "suite", issues: [] });
  expect(entries).toEqual([full, plain]);
  expect(parseMediaCsv("Title,Kind,Status\nA,opera,want").issues).toHaveLength(1);
});
it("reads back every log of its own export: a reread, an undated one, and one that differs in a field", () => {
  const dune = { title: "Dune", kind: "book" as const, status: "finished" as const };
  const logs = [
    { ...dune, finished: "2024-05-01", rating: 5 },
    { ...dune, status: "in-progress" as const, started: "2026-12-01", progress: 40 },
    { title: "Zero", kind: "film" as const, status: "finished" as const },
    { title: "Zero", kind: "film" as const, status: "finished" as const, finished: "2026-02-03" },
  ];
  const file = parseMediaCsv(serializeMediaCsv([...logs, logs[0] as (typeof logs)[0]]));
  expect(file.entries).toEqual(logs);
  expect(file.issues).toEqual([{ row: 6, message: "Duplicate item" }]);
  // The same rule against a library, and when another service's file is read at the same time.
  const shelf = mediaImportIndex([logs[0] as (typeof logs)[0]]);
  expect(file.entries.map((entry) => shelf.has(entry, true))).toEqual([true, false, false, false]);
  const pending = mediaImportIndex([{ ...dune, status: "want" }]);
  expect(pending.completionTarget(file.entries[0] as MediaEntry, true)).toBeUndefined();
  pending.add(file.entries[0] as MediaEntry, true);
  expect(pending.completionTarget({ ...dune, finished: "2026-01-01" })).toBeTruthy();
  const joined = joinMediaImports([
    parseLetterboxdCsv("Name,Year,Rating\nZero,,4\nHeat,1995,4"),
    file,
    file,
  ]);
  expect(joined.entries.map(({ title }) => title)).toEqual([
    "Dune",
    "Dune",
    "Zero",
    "Zero",
    "Heat",
  ]);
  expect(joined.own?.size).toBe(4);
  expect(joined.own?.has(joined.entries[4] as MediaEntry)).toBe(false);
});
it("keeps a watched date, rating or review that only one row has, whatever the order", () => {
  const diary = parseLetterboxdCsv(
    "Name,Year,Watched Date\nHeat,1995,2024-03-01\nHeat,1995,2025-03-01\nAlien,1979,2025-04-01",
  );
  const reviews = parseLetterboxdCsv(
    "Name,Year,Watched Date,Review\nHeat,1995,,Undated thoughts\nAlien,1979,2025-04-01,Still great",
  );
  const ratings = parseLetterboxdCsv("Name,Year,Rating\nAlien,1979,5\nHeat,1995,4");
  for (const files of [
    [diary, reviews, ratings],
    [ratings, reviews, diary],
  ]) {
    const { entries } = joinMediaImports(files);
    const facts = entries.map(({ title, finished, rating, review }) =>
      [title, finished, rating, review].join("|"),
    );
    expect(facts.sort()).toEqual([
      "Alien|2025-04-01|5|Still great",
      "Heat|2024-03-01||",
      "Heat|2025-03-01|4|Undated thoughts",
    ]);
  }
  const one = parseLetterboxdCsv(
    "Name,Year,Watched Date,Rating\nHeat,1995,,4\nHeat,1995,2025-03-01,",
  );
  expect(one.entries).toMatchObject([{ finished: "2025-03-01", rating: 4 }]);
  expect(one.issues).toEqual([{ row: 2, message: "Duplicate item" }]);
});

it("tells earlier versions of logs on the shelf from rereads and other works", () => {
  const log = (data: Partial<MediaEntry>): MediaEntry => ({
    title: "Winter Kitchen",
    kind: "book",
    status: "finished",
    ...data,
  });
  const first = log({ finished: "2024-01-01", rating: 3 });
  const second = log({ finished: "2025-01-01" });
  const again = log({ status: "in-progress" });
  const wanted = log({ title: "The Copper Shore", status: "want" });
  const other = log({ title: "Letters" });
  const file = [first, second, again, wanted, other];
  // Nothing was changed, so what is left over is new.
  expect(mediaImportRevisions(file, [first, second])).toEqual(new Set());
  expect(mediaImportRevisions(file, [])).toEqual(new Set());
  // A new rating, and something finished since the export.
  const shelf = [
    { ...first, rating: 5 },
    second,
    { ...wanted, status: "finished" as const, finished: "2026-02-02" },
  ];
  expect([...mediaImportRevisions(file, shelf)]).toEqual([first, wanted]);
  // Another date is another reading, and one log is an earlier version of one entry only.
  expect(mediaImportRevisions([first], [{ ...second, rating: 4 }]).size).toBe(0);
  expect([...mediaImportRevisions([again, first], [{ ...first, rating: 5 }])]).toEqual([first]);
});

describe("Netflix's viewing history", () => {
  const history = (...rows: string[]) => parseMediaCsv(["Title,Date", ...rows].join("\n"));
  it("logs films on their day, and a series once", () => {
    const { format, entries, issues } = history(
      '"Signal Station: Season 2: The Mast","12/20/26"',
      '"Signal Station: Season 2: Low Tide","12/19/26"',
      '"Signal Station: Season 2: Low Tide","12/18/26"',
      '"Signal Station: Season 1: Arrival","11/2/26"',
      '"The Copper Shore: Part Two","10/14/26"',
      '"The Copper Shore: Part Two","10/13/26"',
      '"Harbour Days: Limited Series: One","3/9/26"',
      '"Tide Tables: Season 4","3/8/26"',
      '"The Copper Shore: Part Two","1/31/25"',
    );
    expect(format).toBe("netflix");
    expect(issues).toEqual([]);
    expect(entries).toEqual([
      {
        title: "Signal Station",
        kind: "tv",
        status: "in-progress",
        started: "2026-11-02",
        progress: 2,
        progressUnit: "episode",
        season: 2,
        source: "Netflix",
      },
      {
        title: "The Copper Shore: Part Two",
        kind: "film",
        status: "finished",
        finished: "2026-10-14",
        source: "Netflix",
      },
      expect.objectContaining({
        title: "Harbour Days",
        kind: "tv",
        status: "finished",
        finished: "2026-03-09",
      }),
      expect.objectContaining({ title: "Tide Tables", kind: "tv", season: 4 }),
      expect.objectContaining({ title: "The Copper Shore: Part Two", finished: "2025-01-31" }),
    ]);
  });
  it.each([
    ["the day first", ["31/12/2026", "01/12/2026"], ["2026-12-31", "2026-12-01"]],
    ["the month first", ["12/31/26", "1/12/26"], ["2026-12-31", "2026-01-12"]],
    ["the year first", ["2026-12-31", "2026-1-12"], ["2026-12-31", "2026-01-12"]],
    ["points between them", ["31.12.26", "12.1.26"], ["2026-12-31", "2026-01-12"]],
    // Either order can be read, and only one of them is latest first.
    ["the day first, by their order", ["03/12/26", "04/11/26"], ["2026-12-03", "2026-11-04"]],
    ["nothing to tell by", ["4/11/26"], ["2026-04-11"]],
  ])("reads dates with %s", (_, dates, days) => {
    const { entries } = history(...dates.map((day, index) => `Film ${index},${day}`));
    expect(entries.map(({ finished }) => finished)).toEqual(days);
  });
  it("takes several titles that begin alike for a series, and says what it can't read", () => {
    const { entries, issues } = history(
      ...["Salt", "Rope", "Bell", "Glass"].map((name) => `Night Ferry: ${name},5/2/26`),
      "Room: One,5/1/26",
      ",5/1/26",
      "No day,soon",
      "No such day,123/1/12",
      `${"x".repeat(501)},5/1/26`,
    );
    expect(entries.map(({ title, kind, progress }) => [title, kind, progress])).toEqual([
      ["Night Ferry", "tv", 4],
      ["Room: One", "film", undefined],
    ]);
    expect(issues.map(({ row, message }) => [row, message])).toEqual([
      [7, "No title"],
      [8, "Invalid date"],
      [9, "Invalid date"],
      [10, "Enter a title of up to 500 characters"],
    ]);
    expect(history().entries).toEqual([]);
  });
  // Sequels seen over the years used to become one series, and their days were lost.
  it("keeps films that begin alike as films, unless four were seen close together", () => {
    const films = [
      "Night Ferry: Fog,6/1/26",
      "Night Ferry: Bell,3/1/25",
      "Night Ferry: Rope,3/1/24",
      "Night Ferry: Salt,1/1/20",
    ];
    expect(history(...films).entries.map(({ kind, finished }) => [kind, finished])).toEqual([
      ["film", "2026-06-01"],
      ["film", "2025-03-01"],
      ["film", "2024-03-01"],
      ["film", "2020-01-01"],
    ]);
    // Monthly is not close together; weekly is, with what was seen of it before.
    const at = (...days: string[]) =>
      history(...days.map((day, index) => `Night Ferry: ${index},${day}`)).entries;
    expect(at("5/1/26", "4/1/26", "3/1/26", "2/1/26", "1/1/26")).toHaveLength(5);
    expect(at("5/22/26", "5/15/26", "5/8/26", "5/1/26", "1/1/26")).toMatchObject([
      { title: "Night Ferry", kind: "tv", progress: 5, started: "2026-01-01" },
    ]);
    // The day that something was seen first counts, not when it was seen again.
    expect(
      history(
        "Dunes: A,5/4/26",
        "Dunes: B,5/3/26",
        "Dunes: C,5/2/26",
        "Dunes: D,5/1/26",
        "Dunes: A,1/1/20",
      ).entries,
    ).toHaveLength(5);
  });
  it("never takes a guessed ending for the end of something under way", () => {
    const { entries } = history("Tide,12/20/26", "Harbour Days: Season 1: One,3/9/26");
    const ended = entries[1] as MediaEntry;
    expect(isGuessedEnding(ended)).toBe(true);
    expect(isGuessedEnding(entries[0] as MediaEntry)).toBe(false);
    const mine = { title: "Harbour Days", kind: "tv", status: "in-progress" } as const;
    const index = mediaImportIndex([mine]);
    expect(index.has(ended)).toBe(true);
    expect(index.completionTarget(ended)).toBeUndefined();
    // One that a person gave a date is an ending like any other.
    expect(index.completionTarget({ ...ended, source: "Manual" })).toBe(mine);
    expect(mediaImportIndex([{ ...mine, status: "abandoned" }]).has(ended)).toBe(false);
  });
  it("reads a long history, within limits", () => {
    const rows = Array.from({ length: 5_100 }, (_, index) => `Show: Season 1: ${index},5/1/26`);
    expect(history(...rows).entries).toMatchObject([{ title: "Show", progress: 5_100 }]);
    expect(() => parseNetflixCsv("x".repeat(MAX_IMPORT_CHARS + 1))).toThrow("4 MiB");
    expect(() => parseNetflixCsv("Title,Day\nA,1/1/26")).toThrow("Title, Date");
    expect(() => history("a,1/1/26\n".repeat(50_001))).toThrow("50,000 rows");
  });
});

it("keeps the day that Letterboxd and Goodreads say something was added, when it can be read", () => {
  const letterboxd = parseLetterboxdCsv(
    "Date,Name,Year,Letterboxd URI\n2026-10-04,Zero,2010,\nsoon,Heat,1995,",
    "want",
  );
  expect(letterboxd.issues).toEqual([]);
  expect(letterboxd.entries.map(({ added }) => added)).toEqual([
    "2026-10-04T12:00:00.000Z",
    undefined,
  ]);
  const goodreads = parseGoodreadsCsv(
    "Title,Author,Exclusive Shelf,Number of Pages,Date Added\nA,B,to-read,0,\nC,D,to-read,many,x",
  );
  expect(goodreads.issues).toEqual([]);
  for (const entry of goodreads.entries) {
    expect(entry.progressTotal).toBeUndefined();
    expect(entry.added).toBeUndefined();
  }
});
it("takes an entry of its own export for the same one, whenever it was put on a shelf", () => {
  const entry = { title: "Dune", kind: "book" as const, status: "want" as const };
  const shelf = mediaImportIndex([{ ...entry, added: "2026-12-01T00:00:00.000Z" }]);
  expect(shelf.has(entry, true)).toBe(true);
  expect(shelf.has({ ...entry, privateNote: "From Maya" }, true)).toBe(false);
});

it("takes the details that a target lacks, and no length below the page it is on", () => {
  const target = { title: "Low Tide", kind: "book", status: "want" } as const;
  const entry = {
    ...target,
    privateNote: "From Sam",
    progressTotal: 200,
    progressUnit: "page",
  } as const;
  expect(missingDetails(target, entry)).toEqual({
    privateNote: "From Sam",
    progressTotal: 200,
    progressUnit: "page",
  });
  expect(
    missingDetails({ ...target, privateNote: "Mine", progress: 250, progressUnit: "page" }, entry),
  ).toEqual({});
  expect(missingDetails({ ...target, kind: "tv" }, { ...target, season: 2 })).toEqual({
    season: 2,
  });
});
