// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";
import { askedBefore, rememberAsked } from "../src/shell/share/asked-before";

const me = "https://bob.example/profile#me";
const asked = (id: number, page = "/docs/d/x") => ({
  url: `https://alice.example/docs/${id}.ttl`,
  at: id,
  page,
});
beforeEach(() => localStorage.clear());

it("keeps one entry for each item, the newest hundred, apart for each account", () => {
  for (let id = 0; id < 102; id++) rememberAsked(me, asked(id));
  rememberAsked(me, { ...asked(50), at: 999 });
  const all = askedBefore(me);
  expect(all).toHaveLength(100);
  expect(all.at(-1)).toEqual({ ...asked(50), at: 999 });
  expect(all.filter(({ url }) => url === asked(50).url)).toHaveLength(1);
  expect(askedBefore("https://carol.example/#me")).toEqual([]);
});

it("returns only pages of this suite", () => {
  for (const page of ["https://evil.example/", "//evil.example/", "/\\evil.example", ""])
    rememberAsked(me, asked(1, page));
  expect(askedBefore(me)).toEqual([]);
});

it("does without storage that is broken, full or blocked", () => {
  const key = `suite.access-asked:${JSON.stringify([me])}`;
  for (const broken of ["{", "{}", "null", '[null,{"url":1}]']) {
    localStorage.setItem(key, broken);
    expect(askedBefore(me)).toEqual([]);
  }
  const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Full");
  });
  expect(() => rememberAsked(me, asked(1))).not.toThrow();
  blocked.mockRestore();
});
