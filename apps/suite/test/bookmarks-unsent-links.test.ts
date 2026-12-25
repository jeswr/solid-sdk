// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import {
  dropUnsent,
  holdUnsent,
  unsentKey,
  unsentLinks,
} from "../src/apps/bookmarks/lib/unsent-links";

const key = unsentKey({ webId: "https://me.example/#i", storageUrl: "https://me.example/" });
const other = unsentKey({ webId: "https://me.example/#i", storageUrl: "https://two.example/" });
const link = (id: string) => ({
  id,
  data: { url: `https://example.org/${id}`, created: new Date("2026-12-25T00:00:00Z") },
});
beforeEach(() => sessionStorage.clear());

it("leaves alone what this page is still saving, and forgets what is saved", () => {
  holdUnsent(key, link("a"));
  holdUnsent(key, link("b"));
  holdUnsent(key, link("a"));
  expect(unsentLinks(key)).toEqual([]);
  expect(JSON.parse(sessionStorage.getItem(key) as string)).toHaveLength(2);
  dropUnsent(key, "a");
  dropUnsent(key, "b");
  expect(sessionStorage.length).toBe(0);
});

it("gives back what an earlier page left, of this storage only", () => {
  const { id, data } = link("left");
  sessionStorage.setItem(
    key,
    JSON.stringify([
      { id, data },
      { id: "x", data: { url: data.url } },
    ]),
  );
  expect(unsentLinks(key)).toEqual([
    { id, data },
    { id: "x", data: { url: data.url } },
  ]);
  expect(unsentLinks(other)).toEqual([]);
});

it.each([
  "not json",
  "{}",
  '[null, 3, {"id": "a"}, {"id": "b", "data": {"url": "no link"}}]',
])("makes nothing of a damaged record: %s", (value) => {
  sessionStorage.setItem(key, value);
  expect(unsentLinks(key)).toEqual([]);
});

it("goes on saving when the browser refuses to store", () => {
  const refuse = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  expect(() => holdUnsent(key, link("full"))).not.toThrow();
  refuse.mockRestore();
  expect(unsentLinks(key)).toEqual([]);
});
