// AUTHORED-BY Claude Opus 5.6
import { describe, expect, it, vi } from "vitest";
import { highlightParts, matchExcerpt, searchTerms } from "../src/apps/bookmarks/lib/highlight";
import {
  findSaved,
  guessTitle,
  newBookmarks,
  parseQuickAdd,
  saveButtonCode,
  sharedLink,
  siteTile,
} from "../src/apps/bookmarks/lib/links";
import {
  readFilters,
  readPreferences,
  writeFilters,
  writePreferences,
} from "../src/apps/bookmarks/lib/view-state";

describe("links", () => {
  it.each([
    ["example.org/a #reading", "example.org/a #reading"],
    ["Look at this (https://example.org/a?b=1).", "https://example.org/a?b=1"],
    ["Nothing here", "Nothing here"],
  ])("finds the link in shared words: %s", (text, link) => {
    expect(sharedLink(text)).toBe(link);
  });
  it("sends a page from the browser's bar without putting it where a server would see it", () => {
    const opened = vi.fn();
    const code = saveButtonCode("https://suite.example").replace("javascript:", "");
    new Function("location", "document", "getSelection", "open", code)(
      { href: "https://example.org/a?b=1#c" },
      { title: "Bread & butter" },
      () => "Chosen words",
      opened,
    );
    const [address, target, features] = opened.mock.lastCall ?? [];
    const { pathname, search, hash } = new URL(address);
    expect({ pathname, search, target, features }).toEqual({
      pathname: "/bookmarks",
      search: "",
      target: "_blank",
      features: "noopener",
    });
    expect(Object.fromEntries(new URLSearchParams(hash.slice(1)))).toEqual({
      add: "https://example.org/a?b=1#c",
      title: "Bread & butter",
      note: "Chosen words",
    });
  });
  it("puts together the tags of a link imported twice and leaves saved ones alone", () => {
    const saved = [{ id: "one", data: { url: "https://example.org/saved" } }];
    const imported = [
      { url: "https://example.org/new", title: "New", tags: ["b"] },
      { url: "http://www.example.org/new/", title: "Again", tags: ["a", "b"], notes: "Kept" },
      { url: "https://example.org/bare" },
      { url: "https://example.org/bare" },
      { url: "https://example.org/saved?utm_source=x" },
    ];
    expect(newBookmarks(imported, saved)).toEqual({
      fresh: [
        { url: "https://example.org/new", title: "New", tags: ["a", "b"], notes: "Kept" },
        { url: "https://example.org/bare", tags: [] },
      ],
      repeated: 2,
      already: 1,
    });
  });
  it.each([
    ["https://example.org/journal/quiet-gardens", "Quiet gardens"],
    ["https://example.org/2026/12/a_slow%20loaf.html?x=1", "A slow loaf"],
    ["https://example.org/the-long-read/48213", "The long read"],
    ["https://en.example.org/wiki/Lisbon", "Lisbon (en.example.org)"],
    ["https://www.example.com/watch?v=1", "example.com"],
    ["https://example.com/a1b2c3", "example.com"],
    ["https://example.com/%E0%A4%A", "example.com"],
    ["https://example.com/", "example.com"],
  ])("guesses a title from %s", (url, title) => {
    expect(guessTitle(url)).toBe(title);
  });
  it("reads a link with tags and refuses other text", () => {
    expect(parseQuickAdd(" example.org/a #reading #two ")).toEqual({
      url: "https://example.org/a",
      tags: ["reading", "two"],
    });
    expect(parseQuickAdd("https://example.org/#part")).toEqual({
      url: "https://example.org/#part",
      tags: [],
    });
    for (const text of [
      "",
      "hello",
      "hello world",
      "https://example.org/ and more",
      "javascript:x",
    ])
      expect(parseQuickAdd(text)).toBeUndefined();
    expect(parseQuickAdd("notes.txt", { strict: true })).toBeUndefined();
    expect(parseQuickAdd("https://example.org/", { strict: true })?.url).toBe(
      "https://example.org/",
    );
  });
  it("finds a saved link despite scheme, www, final slash and tracking tags", () => {
    const items = [{ id: "a", data: { url: "https://www.example.org/page/?id=1" } }];
    expect(findSaved(items, "http://example.org/page?utm_source=x&id=1&fbclid=2")?.id).toBe("a");
    expect(findSaved(items, "https://example.org/page?id=2")).toBeUndefined();
    const [query] = [{ id: "q", data: { url: "https://example.org/s?a=1&b=2#top" } }];
    expect(findSaved([query], "https://example.org/s?b=2&a=1")?.id).toBe("q");
    // A part of a page can be worth saving on its own.
    expect(findSaved([query], "https://example.org/s?a=1&b=2#part")).toBeUndefined();
  });
  it("gives each site a stable tile", () => {
    expect(siteTile("https://www.example.org/a")).toEqual(siteTile("http://example.org/b"));
    expect(siteTile("https://example.org/").letter).toBe("E");
    expect(siteTile("https://[::]/").letter).toBe("?");
    expect(siteTile("https://bracken.example/").colour).not.toBe(
      siteTile("https://willow.example/").colour,
    );
  });
});

describe("highlighting", () => {
  it("marks every term, longest first, without treating it as a pattern", () => {
    expect(searchTerms("  Gar garden gar ")).toEqual(["garden", "gar"]);
    expect(highlightParts("Garden (gar)", ["garden", "(gar"])).toEqual([
      { text: "Garden", at: 0, hit: true },
      { text: " ", at: 6, hit: false },
      { text: "(gar", at: 7, hit: true },
      { text: ")", at: 11, hit: false },
    ]);
    expect(highlightParts("Plain", [])).toEqual([{ text: "Plain", at: 0, hit: false }]);
  });
  it("cuts an excerpt around the first match", () => {
    const text = `${"word ".repeat(40)}harbour ${"later ".repeat(40)}`;
    expect(matchExcerpt(text, ["harbour"], 60)).toMatch(/^…word .*harbour.*…$/);
    expect(matchExcerpt("Short words", ["words"], 60)).toBe("Short words");
    expect(matchExcerpt("Short words", [], 5)).toBe("Short…");
  });
});

describe("view state", () => {
  it("round-trips filters through the address", () => {
    for (const filters of [
      { view: "all" as const, tags: [] },
      { view: "unread" as const, tags: ["a", "b & c"] },
      { view: "archived" as const, tags: [] },
    ])
      expect(readFilters(writeFilters(filters))).toEqual(filters);
    expect(readFilters("view=else&tag=&tag=a&tag=a&q=private")).toEqual({
      view: "all",
      tags: ["a"],
    });
  });
  it("remembers sort and layout, and works without storage", () => {
    const values = new Map<string, string>();
    const storage = () => ({
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    });
    expect(readPreferences(storage)).toEqual({ sort: "newest", layout: "list" });
    for (const preferences of [
      { sort: "title" as const, layout: "cards" as const },
      { sort: "oldest" as const, layout: "list" as const },
    ]) {
      writePreferences(storage, preferences);
      expect(readPreferences(storage)).toEqual(preferences);
    }
    expect(readPreferences(() => ({ getItem: () => "null" })).sort).toBe("newest");
    const blocked = vi.fn(() => {
      throw new Error("blocked");
    });
    expect(readPreferences(blocked)).toEqual({ sort: "newest", layout: "list" });
    expect(() => writePreferences(blocked, { sort: "title", layout: "list" })).not.toThrow();
  });
});
