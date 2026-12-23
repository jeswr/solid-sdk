// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it, vi } from "vitest";
import {
  createJournalDrafts,
  type JournalDraft,
  purgeDrafts,
} from "../src/apps/journal/lib/drafts";

const alice = { webId: "https://alice.example/#me", storageUrl: "https://alice.example/" };
const bob = { webId: "https://bob.example/#me", storageUrl: "https://bob.example/" };
const draft = (id: string, updated = 1): JournalDraft => ({
  id,
  updated,
  created: "2026-12-23T18:00:00.000Z",
  title: "",
  text: `Words of ${id}`,
  tags: [],
  location: "",
  weather: "",
  images: [],
});
const values = new Map<string, string>();
const storage = () => ({
  get length() {
    return values.size;
  },
  key: (index: number) => [...values.keys()][index] ?? null,
  getItem: (key: string) => values.get(key) ?? null,
  setItem: (key: string, value: string) => void values.set(key, value),
  removeItem: (key: string) => void values.delete(key),
});
const ids = (drafts: ReturnType<typeof createJournalDrafts>) =>
  drafts.getSnapshot().map(({ id }) => id);
beforeEach(() => values.clear());

it("keeps each account's drafts apart, newest first, across page loads", () => {
  const mine = createJournalDrafts(storage, alice);
  const changed = vi.fn();
  const stop = mine.subscribe(changed);
  mine.put(draft("one", 1));
  mine.put(draft("two", 2));
  stop();
  createJournalDrafts(storage, bob).put(draft("private"));
  expect(changed).toHaveBeenCalledTimes(2);
  expect(ids(createJournalDrafts(storage, alice))).toEqual(["two", "one"]);
  expect(ids(createJournalDrafts(storage, bob))).toEqual(["private"]);
  expect(ids(createJournalDrafts(storage, { ...alice, storageUrl: bob.storageUrl }))).toEqual([]);
});

it("hides a draft on its way to the pod but stores it until the pod has it", () => {
  const drafts = createJournalDrafts(storage, alice);
  drafts.put(draft("one"));
  drafts.send("one");
  expect(ids(drafts)).toEqual([]);
  // The page closed before the save finished.
  expect(ids(createJournalDrafts(storage, alice))).toEqual(["one"]);
  drafts.remove("one");
  expect(values.size).toBe(0);
});

it("writes nothing for an account that is no longer active", () => {
  let active = true;
  const drafts = createJournalDrafts(storage, alice, () => active);
  active = false;
  expect(drafts.put(draft("late"))).toBe(false);
  expect(values.size).toBe(0);
});

it("removes the drafts of accounts that signed out and nothing else", () => {
  createJournalDrafts(storage, alice).put(draft("one"));
  createJournalDrafts(storage, bob).put(draft("two"));
  values.set("journal:draft:1:damaged", "{}");
  values.set("suite.other", "kept");
  purgeDrafts(storage, ({ webId }) => webId === bob.webId);
  expect(ids(createJournalDrafts(storage, alice))).toEqual([]);
  expect(ids(createJournalDrafts(storage, bob))).toEqual(["two"]);
  expect([...values.keys()]).toHaveLength(2);
  expect(values.has("suite.other")).toBe(true);
});

it("reads the good drafts beside a damaged one, and picks up another tab's", () => {
  const drafts = createJournalDrafts(storage, alice);
  drafts.put(draft("good"));
  values.set(
    `journal:draft:1:${JSON.stringify([alice.webId, alice.storageUrl, "bad"])}`,
    '{"id":"bad"}',
  );
  createJournalDrafts(storage, alice).put(draft("elsewhere", 5));
  expect(ids(drafts)).toEqual(["good"]);
  drafts.refresh();
  expect(ids(drafts)).toEqual(["elsewhere", "good"]);
});

it("says so when the browser keeps nothing", () => {
  const blocked = () => {
    throw new Error("blocked");
  };
  const drafts = createJournalDrafts(blocked, alice);
  expect(drafts.getSnapshot()).toEqual([]);
  expect(drafts.put(draft("one"))).toBe(false);
  expect(() => drafts.remove("one")).not.toThrow();
  expect(() => purgeDrafts(blocked, () => false)).not.toThrow();
  const vanished = () => ({ ...storage(), length: 1, key: () => null });
  expect(createJournalDrafts(vanished, alice).getSnapshot()).toEqual([]);
});
