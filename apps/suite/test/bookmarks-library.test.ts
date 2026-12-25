// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it } from "vitest";
import {
  bookmarkDraft,
  bookmarkEditorFields,
  bookmarkEditPatch,
  bookmarkTags,
  bookmarkTitle,
  commonTags,
  localDay,
  rebaseDraft,
  visibleBookmarks,
} from "../src/apps/bookmarks/lib/library";

const items = [
  {
    id: "a",
    data: {
      url: "https://example.org/first",
      title: "Zebra",
      notes: "A quiet afternoon",
      tags: ["reading", "reading"],
      created: new Date(1000),
    },
  },
  {
    id: "b",
    data: {
      url: "https://example.net/second",
      title: "Apple",
      description: "A design story",
      archived: true,
      tags: ["design", "reading"],
      created: new Date(2000),
    },
  },
  { id: "c", data: { url: "https://example.com/third" } },
];
const base = { view: "all" as const, tags: [], search: "", sort: "newest" as const };
describe("bookmark presentation", () => {
  it.each([
    ["https://example.com", "https://example.com/"],
    ["HTTPS://EXAMPLE.org/", "https://example.org/"],
    ["https://de.wikipedia.org/wiki/Äpfel", "https://de.wikipedia.org/wiki/%C3%84pfel"],
  ])("canonicalises typed bookmark URLs: %s", (input, url) => {
    expect(bookmarkDraft({ url: input, title: "", description: "", notes: "", tags: [] }).url).toBe(
      url,
    );
  });
  it.each([
    "java&#x73;cript:alert(1)",
    "java\nscript:alert(1)",
    "jav\tascript:alert(1)",
    "&#x64;ata:text/html,x",
    "&#x66;ile:///x",
    "ht\ntps://example.org/",
    "h\tttps://example.org/",
    "https:example.org",
  ])("rejects encoded or control-character schemes: %s", (url) => {
    expect(() => bookmarkDraft({ url, title: "", description: "", notes: "", tags: [] })).toThrow(
      "http",
    );
  });
  it("finds words whatever their accents, and links of one site", () => {
    const cafe = { id: "d", data: { url: "https://www.example.org/d", title: "Le Café" } };
    const titles = (filters: object) =>
      visibleBookmarks([...items, cafe], { ...base, ...filters }).map(({ id }) => id);
    expect(titles({ search: "cafe" })).toEqual(["d"]);
    expect(titles({ search: "CAFÉ" })).toEqual(["d"]);
    expect(titles({ site: "example.org" }).sort()).toEqual(["a", "d"]);
  });
  it("offers the most used tags first, and always the chosen ones", () => {
    const tags: [string, number][] = [
      ["art", 1],
      ["bread", 9],
      ["cities", 4],
      ["dogs", 2],
    ];
    expect(commonTags(tags, 2, ["art", "gone"]).map(([name]) => name)).toEqual([
      "art",
      "bread",
      "cities",
    ]);
  });
  it("validates drafts, defaults titles to the host, trims and deduplicates tags", () => {
    expect(
      bookmarkDraft({
        url: " https://example.org/a ",
        title: " ",
        description: " x ",
        notes: " n ",
        tags: [" two", "one", "one ", " "],
      }),
    ).toMatchObject({
      url: "https://example.org/a",
      title: "example.org",
      description: "x",
      notes: "n",
      tags: ["one", "two"],
    });
    expect(
      bookmarkDraft({
        url: "http://example.net/",
        title: " Custom ",
        description: "",
        notes: "",
        tags: [],
      }).title,
    ).toBe("Custom");
    for (const url of ["", "example.org", "file:///x", "javascript:alert(1)", "data:text/html,x"])
      expect(() => bookmarkDraft({ url, title: "", description: "", notes: "", tags: [] })).toThrow(
        "http",
      );
  });
  it("submits only fields changed since opening without defaulting absent fields", () => {
    const opening = { url: "https://example.org/", notes: " Original ", tags: ["one", "two"] };
    expect(bookmarkEditorFields()).toEqual({
      url: "",
      title: "",
      description: "",
      notes: "",
      tags: [],
    });
    const draft = bookmarkEditorFields(opening);
    expect(bookmarkEditPatch(draft, opening)).toEqual({});
    expect(bookmarkEditPatch({ ...draft, title: " New title " }, opening)).toEqual({
      title: "New title",
    });
    expect(bookmarkEditPatch({ ...draft, notes: "", tags: ["one"] }, opening)).toEqual({
      notes: "",
      tags: ["one"],
    });
  });
  it("filters all, unread, archive, tags and terms across every text field", () => {
    expect(visibleBookmarks(items, base).map((item) => item.id)).toEqual(["b", "a", "c"]);
    expect(visibleBookmarks(items, { ...base, view: "unread" }).map((item) => item.id)).toEqual([
      "a",
      "c",
    ]);
    expect(visibleBookmarks(items, { ...base, view: "archived" }).map((item) => item.id)).toEqual([
      "b",
    ]);
    for (const search of ["ZEBRA", "quiet", "example.org", "reading afternoon"])
      expect(visibleBookmarks(items, { ...base, search }).some((item) => item.id === "a")).toBe(
        true,
      );
    expect(
      visibleBookmarks(items, { ...base, tags: ["design"], search: "story" }).map(
        (item) => item.id,
      ),
    ).toEqual(["b"]);
    expect(visibleBookmarks(items, { ...base, tags: ["missing"] })).toEqual([]);
    expect(visibleBookmarks(items, { ...base, search: "not present" })).toEqual([]);
  });
  it("sorts deterministically by date and fallback title without mutating inputs", () => {
    expect(visibleBookmarks(items, { ...base, sort: "oldest" }).map((item) => item.id)).toEqual([
      "c",
      "a",
      "b",
    ]);
    expect(visibleBookmarks(items, { ...base, sort: "title" }).map((item) => item.id)).toEqual([
      "b",
      "c",
      "a",
    ]);
    expect(
      visibleBookmarks(
        [
          { id: "b", data: { url: "https://example.org/" } },
          { id: "a", data: { url: "https://example.org/" } },
        ],
        base,
      ).map((item) => item.id),
    ).toEqual(["a", "b"]);
    expect(items.map((item) => item.id)).toEqual(["a", "b", "c"]);
    expect(bookmarkTitle(items[2]?.data as { url: string })).toBe("example.com");
  });
  it("counts each tag once per bookmark across all views", () => {
    expect(bookmarkTags(items)).toEqual([
      ["design", 1],
      ["reading", 2],
    ]);
    expect(bookmarkTags([])).toEqual([]);
  });
});

it("moves a failed edit onto the latest version, keeping only what was changed", () => {
  const url = "https://example.org/one";
  const opening = { url, title: "Old", notes: "Old notes", tags: ["a"] };
  const draft = { ...bookmarkEditorFields(opening), notes: "My notes" };
  expect(
    rebaseDraft(draft, opening, { url, title: "Theirs", notes: "Their notes", tags: ["a", "b"] }),
  ).toMatchObject({ url, title: "Theirs", notes: "My notes", tags: ["a", "b"] });
});

it("dates a bookmark by the reader's own day", () => {
  // Just after midnight in a London summer is still the day before in UTC.
  expect(localDay(new Date("2026-07-01T23:30:00Z"))).toBe("2026-07-02");
});
