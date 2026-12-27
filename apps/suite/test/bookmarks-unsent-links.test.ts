// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import {
  cancelUnsent,
  dropUnsent,
  holdUnsent,
  releaseUnsent,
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

it("confirms a held copy and releases it for the next page after a refusal", () => {
  const item = link("refused");
  expect(holdUnsent(key, item)).toBe(true);
  releaseUnsent(item.id);
  expect(unsentLinks(key)).toEqual([item]);
  expect(unsentLinks(other)).toEqual([]);
  expect(dropUnsent(key, item.id)).toEqual(item);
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
  expect(holdUnsent(key, link("full"))).toBe(false);
  refuse.mockRestore();
  expect(unsentLinks(key)).toEqual([]);
});

it("doesn't replace or empty other unsent links on a failed read", () => {
  const previous = link("earlier");
  holdUnsent(key, previous);
  releaseUnsent(previous.id);
  const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("Unavailable");
  });
  let kept: boolean;
  try {
    kept = holdUnsent(key, link("later"));
    dropUnsent(key, "later");
  } finally {
    read.mockRestore();
  }
  expect(unsentLinks(key)).toEqual([previous]);
  expect(kept).toBe(false);
});

it("leaves a pending group together if removing only those links fails", () => {
  const items = ["first", "second", "third"].map(link);
  for (const item of items) holdUnsent(key, item);
  const write = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {});
  expect(cancelUnsent(key, ["first", "third"])).toBeUndefined();
  write.mockRestore();
  expect(unsentLinks(key)).toEqual([]);
  expect(cancelUnsent(key, ["first", "third"])).toEqual([items[0], items[2]]);
  releaseUnsent("second");
  expect(unsentLinks(key)).toEqual([items[1]]);
});

it("doesn't block deletion of a saved row with no pending link when storage is unavailable", () => {
  const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
    throw new Error("Unable to read");
  });
  try {
    expect(cancelUnsent(key, ["saved"])).toEqual([]);
  } finally {
    read.mockRestore();
  }
});
