// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import type { MediaEntry, MediaRecord } from "@jeswr/solid-media-log";
import { describe, expect, it } from "vitest";
import {
  againEntry,
  againLabel,
  countLabel,
  creatorLabel,
  entryPatch,
  extraFilters,
  filterMedia,
  filterYears,
  finishedAgain,
  folded,
  frontPage,
  groupShelf,
  historyOf,
  isNarrowed,
  localMediaDate,
  type MediaFilters,
  onePerWork,
  readFilters,
  savedMessage,
  shelfHref,
  sortMedia,
  sourceName,
  statusLabel,
  statusPatch,
  timesFinished,
  timesLabel,
  titleSuggester,
  workFinder,
} from "../../src/apps/media/lib/view";
import { record as item } from "./kit";

const record = (id: string, data: MediaEntry, modified?: string): MediaRecord => ({
  id,
  url: null,
  etag: null,
  data,
  ...(modified ? { modified } : {}),
});
const records: MediaRecord[] = [
  record("a", {
    title: "Zulu",
    kind: "film",
    status: "want",
    creator: "Aster Vale",
    year: 2025,
    source: "Manual",
  }),
  record("b", {
    title: "Episode",
    kind: "episode",
    status: "finished",
    finished: "2026-02-03",
    review: "A quiet ending",
    rating: 4,
    source: "Netflix",
  }),
  record("c", {
    title: "Book",
    kind: "book",
    status: "in-progress",
    started: "2026-03-01",
    rating: 0.5,
    year: 1999,
  }),
];
const all: MediaFilters = {
  kind: "all",
  status: "all",
  query: "",
  rating: "any",
  sort: "title",
  list: false,
};
const ids = (found: MediaRecord[]) => found.map(({ id }) => id).join("");

describe("the shelf", () => {
  it("filters by kind (episodes stand with TV), status and every word searched for", () => {
    const found = (filters: Partial<MediaFilters>) =>
      ids(filterMedia(records, { ...all, ...filters }));
    expect(found({})).toBe("cba");
    expect(found({ kind: "tv" })).toBe("b");
    expect(found({ kind: "game" })).toBe("");
    expect(found({ status: "want" })).toBe("a");
    expect(found({ query: "  ASTER  " })).toBe("a");
    expect(found({ query: "2025" })).toBe("a");
    expect(found({ query: "quiet ending" })).toBe("b");
    expect(found({ query: "quiet zulu" })).toBe("");
    expect(found({ query: "Netflix" })).toBe("b");
    // "Manual" is ours, not something anyone would look for.
    expect(found({ query: "manual" })).toBe("");
  });
  it("sorts by what happened last, title, rating and year, with ties by title", () => {
    expect(ids(sortMedia(records, "recent"))).toBe("cba");
    expect(
      ids(
        sortMedia(
          [...records, record("d", { ...records[0]?.data } as MediaEntry, "2026-02-20T10:00:00Z")],
          "recent",
        ),
      ),
    ).toBe("cdba");
    expect(ids(sortMedia(records, "title"))).toBe("cba");
    expect(ids(sortMedia(records, "rating"))).toBe("bca");
    expect(ids(sortMedia([...records].reverse(), "rating"))).toBe("bca");
    expect(ids(sortMedia(records, "year"))).toBe("acb");
    expect(ids(sortMedia([...records].reverse(), "year"))).toBe("acb");
    const tie = (id: string, title: string) => record(id, { title, kind: "film", status: "want" });
    expect(ids(sortMedia([tie("x", "Part 10"), tie("y", "Part 9")], "recent"))).toBe("yx");
  });
  it("splits the front page into what goes on, what is next and what was finished lately", () => {
    const undated = record("u", { title: "Some time ago", kind: "film", status: "finished" });
    const page = frontPage([...records, undated]);
    expect([page.continuing, page.finished].map(ids)).toEqual(["c", "b"]);
    const books = frontPage(records, "book");
    expect([books.continuing, books.finished].map(ids)).toEqual(["c", ""]);
  });
  it("sorts by the date added, which an entry from before has only its last change for", () => {
    const want = (id: string, added?: string, modified?: string) =>
      record(
        id,
        { title: id, kind: "film", status: "want", ...(added ? { added } : {}) },
        modified,
      );
    const shelf = [
      want("a", "2026-01-01T09:00:00.000Z", "2026-09-09T09:00:00.000Z"),
      want("b", undefined, "2026-02-01T09:00:00.000Z"),
      want("c", "2026-02-01T18:00:00.000Z"),
      want("d"),
    ];
    expect(ids(sortMedia(shelf, "added"))).toBe("cbad");
    // Writing a note changed the file of the first, which used to bring it to the front.
    expect(ids(sortMedia(shelf, "recent"))).toBe("cbad");
    const seen = record("e", {
      title: "e",
      kind: "film",
      status: "finished",
      finished: "2026-01-15",
    });
    expect(ids(sortMedia([...shelf, seen], "recent"))).toBe("cbead");
    expect(ids(sortMedia([...shelf, seen], "mine"))).toBe("cbade");
    const groups = groupShelf(sortMedia(shelf, "added"), { ...all, sort: "added" });
    expect(groups.map(({ label }) => label)).toEqual(["2026", "No date"]);
  });
  it("offers an order of one's own only for what is wanted", () => {
    expect(readFilters(new URLSearchParams("sort=mine&status=want")).sort).toBe("mine");
    expect(readFilters(new URLSearchParams("sort=mine")).sort).toBe("recent");
  });
  it("keeps the shelf's settings in its address and ignores ones it does not know", () => {
    const filters: MediaFilters = {
      kind: "book",
      status: "finished",
      query: "moon light",
      rating: "4",
      decade: 1990,
      finishedIn: 2024,
      sort: "rating",
      list: true,
    };
    const address = shelfHref(filters);
    expect(readFilters(new URLSearchParams(address.split("?")[1]))).toEqual(filters);
    expect(shelfHref({ kind: "all", status: "all", query: "", sort: "recent" })).toBe("/media");
    expect(readFilters(new URLSearchParams("kind=vinyl&status=lost&sort=size"))).toEqual({
      ...all,
      sort: "recent",
    });
  });
  it("lists every time through the same work", () => {
    const first = record("1", {
      title: "Paper Moons",
      kind: "film",
      status: "finished",
      finished: "2024-01-01",
      year: 2020,
    });
    const again = record("2", { ...first.data, finished: "2026-01-01" });
    expect(ids(historyOf([first, ...records, again], first))).toBe("21");
  });
});

describe("words", () => {
  it("names states and actions the way people say them for each kind", () => {
    expect(statusLabel("want", "book")).toBe("Want to read");
    expect(statusLabel("in-progress", "episode")).toBe("Watching");
    expect(statusLabel("in-progress", "game")).toBe("Playing");
    expect(statusLabel("abandoned", "film")).toBe("Gave up");
    expect(againLabel("book")).toBe("Read again");
    expect(againLabel("film")).toBe("Watched again");
    expect(creatorLabel("game")).toBe("Studio");
    expect([countLabel("book", 1), countLabel("tv", 2)]).toEqual(["1 book", "2 series"]);
    expect(
      sourceName({ title: "A", kind: "film", status: "want", source: "Demo" }),
    ).toBeUndefined();
  });
});

describe("changes", () => {
  it("patches only changed fields, including explicit removal", () => {
    const before = records[1]?.data as MediaEntry;
    expect(entryPatch(before, { ...before, rating: 5, review: undefined })).toEqual({
      rating: 5,
      review: undefined,
    });
    expect(entryPatch(before, before)).toEqual({});
    const without: MediaEntry = { title: "New", kind: "film", status: "want" };
    expect(entryPatch(without, { ...without, creator: "Someone" })).toEqual({
      creator: "Someone",
    });
  });
  it("dates starting and finishing today, and keeps dates that are already there", () => {
    const data: MediaEntry = { title: "New", kind: "film", status: "want" };
    const today = "2026-12-23";
    expect(statusPatch(data, "in-progress", today)).toEqual({
      status: "in-progress",
      started: today,
      finished: undefined,
    });
    expect(statusPatch({ ...data, started: "2026-12-01" }, "in-progress", today).started).toBe(
      "2026-12-01",
    );
    expect(statusPatch(data, "finished", today)).toEqual({ status: "finished", finished: today });
    expect(statusPatch({ ...data, finished: "2026-01-01" }, "finished", today).finished).toBe(
      "2026-01-01",
    );
    // Started "tomorrow", such as in another time zone: finishing today would be refused.
    expect(statusPatch({ ...data, started: "2026-12-24" }, "finished", today).finished).toBe(
      "2026-12-24",
    );
    expect(statusPatch(data, "abandoned")).toEqual({ status: "abandoned", finished: undefined });
  });
  it("brings back the dates of something that is finished again, unless they no longer fit", () => {
    const today = "2026-12-23";
    const data: MediaEntry = { title: "New", kind: "film", status: "in-progress" };
    const dates = { started: undefined, finished: "2026-01-05", given: today };
    // It never had a start; the one it got on the way is taken back.
    expect(finishedAgain({ ...data, started: today }, dates, today)).toEqual({
      status: "finished",
      started: undefined,
      finished: "2026-01-05",
    });
    // A start that the person has set since is kept, and may rule the old finish out.
    expect(finishedAgain({ ...data, started: "2026-01-02" }, dates, today)).toEqual({
      status: "finished",
      started: "2026-01-02",
      finished: "2026-01-05",
    });
    expect(finishedAgain({ ...data, started: "2026-02-02" }, dates, today)).toEqual({
      status: "finished",
      finished: today,
    });
    expect(finishedAgain(data, { started: undefined, finished: undefined }, today).finished).toBe(
      today,
    );
    expect(finishedAgain(data, dates).finished).toBe("2026-01-05");
  });
  it("marks completion with the local calendar date near UTC midnight", () => {
    const date = new Date("2026-11-12T00:30:00Z");
    const local = new Date(date);
    Object.assign(local, { getFullYear: () => 2026, getMonth: () => 10, getDate: () => 11 });
    expect(localMediaDate(local)).toBe("2026-11-11");
    expect(localMediaDate(new Date(2026, 0, 2, 3))).toBe("2026-01-02");
  });
});

describe("a long shelf", () => {
  const work = (id: string, data: Partial<MediaEntry>) =>
    record(id, { title: `Work ${id}`, kind: "film", status: "finished", ...data });
  const shelf = [
    work("a", { title: "Émile", rating: 5, year: 1994, finished: "2024-03-01" }),
    work("b", { title: "Eastwards", rating: 3.5, year: 2001, finished: "2025-03-01" }),
    work("c", { title: "99 Boats", year: 1999, finished: "2025-01-01" }),
    work("d", { title: "Undated", rating: 1 }),
  ];
  const found = (filters: Partial<MediaFilters>) => ids(filterMedia(shelf, { ...all, ...filters }));
  it("filters by rating, decade and the year it was finished", () => {
    expect(found({ rating: "5" })).toBe("a");
    expect(found({ rating: "3" })).toBe("ba");
    expect(found({ rating: "none" })).toBe("c");
    expect(found({ decade: 1990 })).toBe("ca");
    expect(found({ finishedIn: 2025 })).toBe("cb");
    expect(found({ finishedIn: 2025, rating: "3" })).toBe("b");
    expect(filterYears(shelf)).toEqual({ decades: [2000, 1990], finishedIn: [2025, 2024] });
  });
  it("tells whether part of the shelf was asked for", () => {
    expect(isNarrowed({ ...all, kind: "book", sort: "year" })).toBe(false);
    expect(isNarrowed({ ...all, query: "x" })).toBe(true);
    expect(isNarrowed({ ...all, status: "want" })).toBe(true);
    expect(isNarrowed({ ...all, decade: 1990 })).toBe(true);
    expect(extraFilters({ ...all, decade: 1990, finishedIn: 2024, rating: "4" })).toBe(3);
    expect(readFilters(new URLSearchParams("decade=1994&finished=last"))).toMatchObject({
      decade: 1990,
      finishedIn: undefined,
    });
  });
  it("is divided by what it is sorted by", () => {
    const labels = (sort: MediaFilters["sort"]) =>
      groupShelf(sortMedia(shelf, sort), { ...all, sort }).map(
        ({ label, records: part }) => `${label}:${ids(part)}`,
      );
    expect(labels("title")).toEqual(["0–9:c", "E:ba", "U:d"]);
    expect(labels("rating")).toEqual(["5 stars:a", "3.5 stars:b", "1 star:d", "Not rated:c"]);
    expect(labels("year")).toEqual(["2000s:b", "1990s:ca", "No year:d"]);
    expect(labels("recent")).toEqual(["2025:bc", "2024:a", "No date:d"]);
  });
  // Each reread used to put the same cover on the shelf once more.
  it("shows a work once, as it was logged last, with how often it was finished", () => {
    const first = work("1", { title: "Again", finished: "2024-01-01" });
    const second = work("2", { title: "Again", finished: "2026-01-01" });
    const now = work("3", { title: "Again", status: "in-progress", started: "2026-02-01" });
    const logs = [first, second, now];
    expect(ids(onePerWork(logs))).toBe("3");
    expect(ids(onePerWork([...logs].reverse()))).toBe("3");
    expect(ids(filterMedia(logs, { ...all, status: "finished" }))).toBe("2");
    const imported = work("4", { title: "Imported", repeatCount: 2 });
    const times = timesFinished([...logs, imported]);
    expect(times(now)).toBe(2);
    expect(times(imported)).toBe(3);
    expect(times(work("5", {}))).toBe(0);
    expect(timesLabel("film", 2)).toBe("Watched 2 times");
    expect(timesLabel("book", 3)).toBe("Read 3 times");
  });
  it("starts another time through, and keeps what tells which work it is", () => {
    const book = work("1", {
      kind: "book",
      rating: 4,
      review: "Good",
      origin: "https://www.goodreads.com/book/show/42",
    });
    const mine = { ...book, url: "https://pod.example/media/1" };
    const again = againEntry(mine, "2026-05-05");
    expect(again).toMatchObject({ status: "in-progress", started: "2026-05-05" });
    expect(again).not.toHaveProperty("rating");
    // Without its address it used to count as another work.
    expect(ids(historyOf([book, record("2", again)], book))).toHaveLength(2);
    expect(againEntry(book).origin).toBeUndefined();
    expect(againEntry(work("1", {}), "2026-05-05")).toMatchObject({
      status: "finished",
      finished: "2026-05-05",
    });
  });
});

describe("finding and telling", () => {
  it("finds words without their accents, and what is called that before what mentions it", () => {
    expect(folded("Straße Inês")).toBe("strasse ines");
    const shelf = [
      item({ title: "Tide", review: "Better than Harbour", started: "2026-05-05" }, "1"),
      item({ title: "Harbour", creator: "Inês" }, "2"),
    ];
    const search = (q: string) =>
      filterMedia(shelf, readFilters(new URLSearchParams(q))).map(({ data }) => data.title);
    expect(search("q=harbour")).toEqual(["Harbour", "Tide"]);
    expect(search("q=harbour&sort=title")).toEqual(["Harbour", "Tide"]);
    expect(search("q=INES")).toEqual(["Harbour"]);
  });
  it("carries on what is open under a title, or else the latest of it", () => {
    const old = item({ title: "Café", status: "finished", finished: "2024-01-01" }, "1");
    const late = item({ title: "Cafe", status: "finished", finished: "2025-01-01" }, "2");
    const open = item({ title: "café", status: "want" }, "3");
    expect(workFinder([old, late])(" CAFE", "film")).toBe(late);
    expect(workFinder([old, late, open])("cafe", "film")).toBe(open);
    expect(workFinder([old])("cafe", "book")).toBeUndefined();
    expect(workFinder([old])(" ", "film")).toBeUndefined();
  });
  // Every mark used to be left out, which are the vowels of Hindi and tell consonants in Japanese.
  it.each([
    ["दिल", "दाल"],
    ["ガラス", "カラス"],
    ["パパ", "ハハ"],
    ["ม้า", "มา"],
    ["Мой", "Мои"],
  ])("tells %s from %s", (one, other) => {
    const find = workFinder([item({ title: one })]);
    expect(find(other, "film")).toBeUndefined();
    expect(find(one.normalize("NFD"), "film")).toBeTruthy();
  });
  it("takes accents of Latin, Greek and Cyrillic letters for the same", () => {
    for (const [one, other] of [
      ["Inês", "ines"],
      ["Οδύσσεια", "οδυσσεια"],
      ["Ёлки", "елки"],
    ] as const)
      expect(workFinder([item({ title: one })])(other, "film")).toBeTruthy();
  });
  // Another writer's book of the same name used to overwrite the one on the shelf.
  it("tells works of one name apart by who made them and when", () => {
    const austen = item({ title: "Emma", kind: "book", creator: "Jane Austen", year: 1815 }, "1");
    const smith = item(
      { title: "Emma", kind: "book", creator: "A. McCall Smith", year: 2014 },
      "2",
    );
    const find = workFinder([austen, smith]);
    expect(find("emma", "book", { creator: "Austen, Jane" })).toBe(austen);
    expect(find("emma", "book", { creator: "A McCall Smith" })).toBe(smith);
    expect(find("emma", "book", { year: 2014 })).toBe(smith);
    expect(find("emma", "book", { creator: "Jane Austen", year: 2014 })).toBeUndefined();
    expect(find("emma", "book", { creator: "Somebody Else" })).toBeUndefined();
    const bare = item({ title: "Emma", kind: "book", year: undefined }, "3");
    expect(workFinder([bare])("Emma", "book", { creator: "Jane Austen", year: 1815 })).toBe(bare);
  });
  it("suggests a few titles of the kind, those that begin with what was typed first", () => {
    const suggest = titleSuggester(
      [
        item({ title: "The Tide" }),
        item({ title: "Tidé Tables" }),
        item({ title: "Tidé Tables", status: "finished" }),
        item({ title: "Tide", kind: "book" }),
        ...Array.from({ length: 30 }, (_, index) => item({ title: `Film ${index}` })),
      ],
      "film",
    );
    expect(suggest("tide")).toEqual(["Tidé Tables", "The Tide"]);
    expect(suggest("film")).toHaveLength(20);
    expect(suggest(" ")).toEqual([]);
  });
  // Saving used to end in silence.
  it("says what a change came to, except for a review", () => {
    const { data } = item({ title: "Tide", kind: "book", status: "want" });
    expect(savedMessage(data, { progress: 106, progressUnit: "page" })).toBe("Tide: page 106");
    expect(savedMessage({ ...data, kind: "tv" }, { season: 2, progressUnit: "episode" })).toBe(
      "Tide: season 2",
    );
    expect(savedMessage(data, { status: "in-progress" })).toBe("Tide: Reading");
    expect(savedMessage(data, { rating: 1 })).toBe("Tide: 1 star");
    expect(savedMessage(data, { rating: 4.5 })).toBe("Tide: 4.5 stars");
    expect(savedMessage(data, { rating: undefined })).toBe("Tide: no rating");
    expect(savedMessage(data, { title: "Tides" })).toBe("Saved Tides");
    expect(savedMessage(data, { review: "x" })).toBeUndefined();
    expect(savedMessage(data, { privateNote: "x" })).toBeUndefined();
  });
});
