// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Codex GPT-6
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  draftKey,
  keepDrafts,
  keepEdit,
  readDrafts,
  readEdits,
} from "../src/apps/bookmarks/lib/quick-draft";

const owner = { webId: "https://example.org/#me", storageUrl: "https://example.org/" };
const key = draftKey(owner);
const drafts = [{ text: "still typing" }, { text: "example.com", details: { title: "Example" } }];
afterEach(() => {
  vi.restoreAllMocks();
  sessionStorage.clear();
});

const opening = {
  title: "Title",
  url: "https://example.net/",
  notes: "",
  description: "",
  tags: [],
};
const edit = {
  id: "draft",
  target: "one",
  opening,
  draft: { ...opening, notes: "Words" },
  query: "",
};

it("protects concurrent edits and quick links until their own saves finish", () => {
  const second = { ...edit, id: "other", target: "two" };
  expect(keepEdit(key, undefined, edit)).toBe(true);
  expect(keepDrafts(key, drafts, [])).toBe(true);
  expect(keepEdit(key, undefined, second)).toBe(true);
  expect(readDrafts(key)).toEqual(drafts);
  expect(readEdits(key)).toEqual([edit, second]);
  expect(readEdits(draftKey({ ...owner, storageUrl: "https://another.org/" }))).toEqual([]);
  expect(readEdits(draftKey({ ...owner, webId: "https://another.org/#me" }))).toEqual([]);
  const later = { ...edit, query: "partial" };
  expect(keepEdit(key, edit, later)).toBe(true);
  expect(keepEdit(key, edit, undefined)).toBe(false);
  expect(keepEdit(key, undefined, edit)).toBe(false);
  expect(keepDrafts(key, [], drafts)).toBe(true);
  expect(readEdits(key)).toContainEqual(later);
  expect(keepEdit(key, second, undefined)).toBe(true);
  expect(readEdits(key)).toEqual([later]);
  expect(keepEdit(key, later, undefined)).toBe(true);
  expect(sessionStorage.length).toBe(0);
});

it("leaves unreadable drafts alone and verifies the new text reached this tab", () => {
  sessionStorage.setItem(key, '[{"draft":false}]');
  expect(readEdits(key)).toEqual([]);
  expect(keepEdit(key, undefined, edit)).toBe(false);
  expect(sessionStorage.getItem(key)).toBe('[{"draft":false}]');
  sessionStorage.clear();
  vi.spyOn(Storage.prototype, "setItem").mockImplementationOnce(() => {});
  expect(keepEdit(key, undefined, edit)).toBe(false);
  expect(keepEdit(key, undefined, edit)).toBe(true);
  vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(() => {
    throw new Error("Refused");
  });
  expect(keepEdit(key, edit, undefined)).toBe(false);
  expect(readEdits(key)).toEqual([edit]);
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
