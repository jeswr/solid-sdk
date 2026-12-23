// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { isDocumentSort, listDocuments } from "../src/apps/docs/lib/list";
import type { DocumentEntry } from "../src/apps/docs/lib/model";

const now = Date.parse("2026-12-23T12:00:00Z");
const entry = (title: string, modified?: string) =>
  ({ url: `https://pod.test/${title}`, title, modified }) as unknown as DocumentEntry;
const entries = [
  entry("Chapter 10", "2026-12-20T00:00:00Z"),
  entry("chapter 2", "2026-12-22T00:00:00Z"),
  entry("Allotment notes", "2025-01-01T00:00:00Z"),
  entry("", undefined),
];
const titles = (options: Partial<Parameters<typeof listDocuments>[1]>) =>
  listDocuments(entries, {
    filter: "all",
    query: "",
    sort: "newest",
    starred: [],
    now,
    ...options,
  }).map(({ title }) => title);

it("orders documents by date or by name, counting numbers as people do", () => {
  expect(titles({})).toEqual(["chapter 2", "Chapter 10", "Allotment notes", ""]);
  expect(titles({ sort: "oldest" })).toEqual(["", "Allotment notes", "Chapter 10", "chapter 2"]);
  expect(titles({ sort: "name" })).toEqual(["", "Allotment notes", "chapter 2", "Chapter 10"]);
  expect(isDocumentSort("name")).toBe(true);
  expect(isDocumentSort("size")).toBe(false);
});
it("finds every word of a search in any order, and untitled documents by what the list calls them", () => {
  expect(titles({ query: " 10 CHAP " })).toEqual(["Chapter 10"]);
  expect(titles({ query: "untitled" })).toEqual([""]);
  expect(titles({ query: "chapter ghent" })).toEqual([]);
});
it("shows the last 30 days under Recent and only starred documents under Starred", () => {
  expect(titles({ filter: "recent" })).toEqual(["chapter 2", "Chapter 10"]);
  expect(titles({ filter: "starred", starred: ["https://pod.test/Allotment notes"] })).toEqual([
    "Allotment notes",
  ]);
});
