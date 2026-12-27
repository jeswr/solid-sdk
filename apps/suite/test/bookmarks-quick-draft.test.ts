// AUTHORED-BY Codex GPT-6
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { draftKey, keepDrafts, readDrafts } from "../src/apps/bookmarks/lib/quick-draft";

const owner = { webId: "https://example.org/#me", storageUrl: "https://example.org/" };
const key = draftKey(owner);
const drafts = [{ text: "still typing" }, { text: "example.com", details: { title: "Example" } }];
afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

it("remembers unfinished text with its own storage and account only", () => {
  expect(keepDrafts(key, drafts)).toBe(true);
  expect(readDrafts(key)).toEqual(drafts);
  expect(readDrafts(draftKey({ ...owner, webId: "https://example.org/#other" }))).toEqual([]);
  expect(readDrafts(draftKey({ ...owner, storageUrl: "https://example.org/other/" }))).toEqual([]);
  expect(keepDrafts(key, [])).toBe(true);
  expect(sessionStorage.length).toBe(0);
});

it("checks the preceding copy and confirms both saving and clearing it", () => {
  expect(keepDrafts(key, drafts, [])).toBe(true);
  expect(keepDrafts(key, [], [])).toBe(false);
  expect(readDrafts(key)).toEqual(drafts);
  vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(() => {});
  expect(keepDrafts(key, [], drafts)).toBe(false);
  expect(readDrafts(key)).toEqual(drafts);
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {});
  expect(keepDrafts(key, [{ text: "Next" }], drafts)).toBe(false);
  expect(readDrafts(key)).toEqual(drafts);
  expect(keepDrafts(key, [], drafts)).toBe(true);
});

it("rejects unreadable drafts and reports when they could not be kept", () => {
  for (const text of ["not JSON", '[{"text":3}]', '[{"text":"x","details":42}]']) {
    sessionStorage.setItem(key, text);
    expect(readDrafts(key)).toEqual([]);
  }
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Full");
  });
  expect(keepDrafts(key, drafts)).toBe(false);
});
