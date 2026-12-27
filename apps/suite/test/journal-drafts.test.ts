// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
import { beforeEach, expect, it, vi } from "vitest";
import {
  createJournalDrafts,
  draftSavedAs,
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
  purgeDrafts(storage, (webId) => webId === bob.webId);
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
  expect(drafts.getStranded()).toEqual([]);
  expect(() => drafts.dropStranded("one")).not.toThrow();
  expect(() => purgeDrafts(blocked, () => false)).not.toThrow();
  const vanished = () => ({ ...storage(), length: 1, key: () => null });
  expect(createJournalDrafts(vanished, alice).getSnapshot()).toEqual([]);
});

it("stops storing and removes its drafts once another tab signed the account out", () => {
  let signedIn = true;
  const drafts = createJournalDrafts(storage, alice, undefined, () => signedIn);
  drafts.put(draft("one"));
  createJournalDrafts(storage, bob).put(draft("two"));
  signedIn = false;
  expect(drafts.put(draft("late"))).toBe(false);
  // The other tab's sign-out reaches this one as a storage event.
  drafts.refresh();
  expect(ids(drafts)).toEqual([]);
  expect([...values.keys()]).toHaveLength(1);
});

it("leaves a draft that another tab carried on with, and offers one that comes back", () => {
  const drafts = createJournalDrafts(storage, alice);
  drafts.put(draft("one", 1));
  drafts.send("one");
  createJournalDrafts(storage, alice).put(draft("one", 2));
  drafts.remove("one", 1);
  expect(drafts.stored("one")?.updated).toBe(2);
  expect(ids(drafts)).toEqual(["one"]);
  drafts.send("one");
  expect(ids(drafts)).toEqual([]);
  drafts.recall("one");
  expect(ids(drafts)).toEqual(["one"]);
  drafts.remove("one", 2);
  expect(drafts.stored("one")).toBeUndefined();
});

it("knows a draft the pod already has, as a new entry or a newer version of one", () => {
  const url = "https://alice.example/journal/one.ttl";
  const started = { ...draft("one"), entry: { url, etag: '"1"' }, tags: ["b", "a"], images: ["i"] };
  const saved = {
    url,
    etag: '"2"',
    text: "Words of one ",
    created: new Date(started.created),
    tags: ["a", "b"],
    images: ["i", "new photo"],
  };
  expect(draftSavedAs(started, saved)).toBe(true);
  expect(draftSavedAs({ ...started, entry: undefined }, saved)).toBe(true);
  expect(draftSavedAs(started, { ...saved, etag: null })).toBe(false);
  expect(draftSavedAs(started, { ...saved, etag: '"1"' })).toBe(false);
  expect(draftSavedAs(started, { ...saved, url: `${url}2` })).toBe(false);
  expect(draftSavedAs(started, { ...saved, tags: ["a"] })).toBe(false);
  const { images: _, ...withoutPhotos } = saved;
  expect(draftSavedAs(started, withoutPhotos)).toBe(false);
  const { tags: _tags, ...untagged } = saved;
  expect(draftSavedAs({ ...draft("one"), entry: undefined }, untagged)).toBe(true);
});

it("keeps the drafts of a storage the account left, and never mixes them with the new one's", () => {
  const moved = { ...alice, storageUrl: "https://new.example/" };
  createJournalDrafts(storage, alice).put(draft("old"));
  createJournalDrafts(storage, bob).put(draft("bob"));
  values.set(`journal:draft:1:${JSON.stringify([alice.webId, alice.storageUrl, "bad"])}`, "{");
  purgeDrafts(storage, (webId) => webId === alice.webId || webId === bob.webId);
  const drafts = createJournalDrafts(storage, moved);
  expect(ids(drafts)).toEqual([]);
  const [stranded, ...more] = drafts.getStranded();
  expect(more).toEqual([]);
  expect(stranded).toMatchObject({ storageUrl: alice.storageUrl, draft: { text: "Words of old" } });
  drafts.refresh();
  expect(drafts.getStranded()).toHaveLength(1);
  drafts.dropStranded(stranded?.key as string);
  expect(drafts.getStranded()).toEqual([]);
  // A storage that another account signed in here uses is not one that was left.
  createJournalDrafts(storage, alice).put(draft("old"));
  const beside = createJournalDrafts(
    storage,
    moved,
    undefined,
    undefined,
    (url) => url === alice.storageUrl,
  );
  expect(beside.getStranded()).toEqual([]);
});

it("protects each memory-only draft until it is stored, discarded or the editor closes", () => {
  const written = storage();
  const release = vi.fn();
  const hold = vi.fn(() => release);
  let full = true;
  const drafts = createJournalDrafts(
    () => ({
      ...written,
      setItem(key: string, value: string) {
        if (full) throw new Error("Full");
        written.setItem(key, value);
      },
    }),
    alice,
    undefined,
    undefined,
    undefined,
    hold,
  );
  expect(drafts.put(draft("one"))).toBe(false);
  expect(drafts.put(draft("one", 2))).toBe(false);
  expect(drafts.put(draft("two"))).toBe(false);
  expect(drafts.put(draft("three"))).toBe(false);
  expect(drafts.hasUnstored()).toBe(true);
  expect(hold).toHaveBeenCalledTimes(3);
  expect(release).not.toHaveBeenCalled();
  full = false;
  expect(drafts.put(draft("one", 3))).toBe(true);
  expect(release).toHaveBeenCalledOnce();
  drafts.remove("two");
  expect(drafts.hasUnstored()).toBe(true);
  expect(release).toHaveBeenCalledTimes(2);
  drafts.dispose();
  expect(drafts.hasUnstored()).toBe(false);
  expect(release).toHaveBeenCalledTimes(3);
});
