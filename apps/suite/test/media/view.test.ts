// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
import type { MediaEntry, MediaRecord } from "@jeswr/solid-media-log";
import { describe, expect, it } from "vitest";
import {
  againLabel,
  countLabel,
  creatorLabel,
  entryPatch,
  filterMedia,
  finishedAgain,
  frontPage,
  historyOf,
  localMediaDate,
  type MediaFilters,
  progressLabel,
  progressStep,
  progressUnitFor,
  readFilters,
  shelfHref,
  sortMedia,
  sourceName,
  statusLabel,
  statusPatch,
} from "../../src/apps/media/lib/view";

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
const all: MediaFilters = { kind: "all", status: "all", query: "", rating: "any", sort: "title", list: false };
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
    expect([page.continuing, page.next, page.finished].map(ids)).toEqual(["c", "a", "b"]);
    const books = frontPage(records, "book");
    expect([books.continuing, books.next, books.finished].map(ids)).toEqual(["c", "", ""]);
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
    expect(creatorLabel("game")).toBe("Studio");
    expect([countLabel("book", 1), countLabel("tv", 2)]).toEqual(["1 book", "2 series"]);
    expect(
      sourceName({ title: "A", kind: "film", status: "want", source: "Demo" }),
    ).toBeUndefined();
  });
  it("counts books in pages and series in episodes", () => {
    const at = (progress?: number, progressUnit?: "page" | "episode") =>
      progressLabel({ title: "A", kind: "book", status: "in-progress", progress, progressUnit });
    expect([at(), at(3), at(12, "page"), at(4, "episode")]).toEqual([
      undefined,
      "Progress 3",
      "Page 12",
      "Episode 4",
    ]);
    expect([progressUnitFor("book"), progressUnitFor("episode"), progressUnitFor("film")]).toEqual([
      "page",
      "episode",
      undefined,
    ]);
    expect([progressStep("book"), progressStep("tv")]).toEqual([10, 1]);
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
