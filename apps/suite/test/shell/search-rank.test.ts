// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { rankResults } from "../../src/shell/lib/search-rank";
import type { SearchResult } from "../../src/shell/lib/search-results";
import { withAppItems } from "../../src/shell/search/app-items";
import { createLocalSearchSource } from "../../src/shell/search/local-source";

const row = (
  title: string,
  type: SearchResult["type"] = "file",
  modified?: string,
): SearchResult => ({
  id: title,
  title,
  type,
  href: "/x",
  app: type === "person" ? "contacts" : "drive",
  ...(modified ? { modified: new Date(modified) } : {}),
});
const titles = (results: readonly SearchResult[]) => results.map(({ title }) => title);

it("puts the exact title first, then titles that start with it, then titles with every word", () => {
  const results = [
    row("Send the short announcement", "task"),
    row("The plan for the launch party", "task"),
    row("Launch planning notes"),
    row("launch  Plán"),
  ];
  expect(titles(rankResults("Launch plan", results))).toEqual([
    "launch  Plán",
    "Launch planning notes",
    "The plan for the launch party",
    "Send the short announcement",
  ]);
  // The last word may be half typed.
  expect(titles(rankResults("launch pa", results))[0]).toBe("The plan for the launch party");
});

it("puts people first among equal matches, then the latest change", () => {
  const results = [
    row("Carol singing.jpg", "file", "2026-12-20"),
    row("Carol notes"),
    row("Carol budget", "file", "2026-12-22"),
    row("Carol Wilder", "person"),
    row("Christmas carol", "person", "2026-12-24"),
  ];
  expect(titles(rankResults("carol", results))).toEqual([
    "Carol Wilder",
    "Carol budget",
    "Carol singing.jpg",
    "Carol notes",
    "Christmas carol",
  ]);
});

it("keeps the order by relevance for matches in the text, and for no words at all", () => {
  const results = [row("B", "file", "2020-01-01"), row("A", "person", "2026-01-01")];
  expect(titles(rankResults("seeds", results))).toEqual(["B", "A"]);
  expect(titles(rankResults("!", results))).toEqual(["B", "A"]);
});

it("orders an app's own items and the rest of the storage together", async () => {
  const own = [
    { ...row("Launch, and the plan after it"), app: "forms" as const, body: "launch plan" },
    { ...row("Plan of the launch"), app: "forms" as const },
  ];
  const signal = new AbortController().signal;
  const base = createLocalSearchSource([row("Launch plan"), row("Old launch plan")]);
  const both = await withAppItems(base, [
    { webId: "https://pod.example/#me", app: "forms", items: own },
  ]).search("launch plan", { signal });
  expect(titles(both.results)[0]).toBe("Launch plan");
});
