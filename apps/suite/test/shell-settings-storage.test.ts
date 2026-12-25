// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { describe, expect, it, vi } from "vitest";
import { CALENDAR_CACHE_PREFIX } from "../src/apps/calendar/state/offline-cache";
import {
  CONTACTS_CACHE_PREFIX,
  CONTACTS_OUTBOX_PREFIX,
} from "../src/apps/contacts/state/offline-cache";
import {
  CAPTURE_QUEUE_PREFIX,
  CHANGE_QUEUE_PREFIX,
  countQueuedNotesFor,
  NOTES_SNAPSHOT_PREFIX,
} from "../src/apps/notes/lib/offline/keys";
import { CACHE_PREFIX as TASKS_PREFIX } from "../src/apps/tasks/state/offline-cache-key";
import { WALLET_CACHE_PREFIX } from "../src/apps/wallet/state/offline-cache-key";
import { diagnostics } from "../src/shell/lib/settings-diagnostics";
import {
  clearSavedCopies,
  countKeptChanges,
  keptChangesMessage,
  keptCopies,
} from "../src/shell/lib/settings-offline";
import { defaultPreferences } from "../src/shell/lib/settings-preferences";

describe("clearing saved copies", () => {
  it("clears recent history for every account and leaves outbox keys", async () => {
    const entries = new Map([
      ["suite.recent.v1.one", "[]"],
      ["suite.recent.v1.two", "[]"],
      ["suite.outbox.v1.one", "unsent"],
    ]);
    const storage = {
      get length() {
        return entries.size;
      },
      key: (index: number) => [...entries.keys()][index] ?? null,
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => void entries.set(key, value),
      removeItem: (key: string) => entries.delete(key),
    };
    await clearSavedCopies({ storage });
    expect([...entries.keys()]).toEqual(["suite.outbox.v1.one"]);
  });
  it("clears Tasks, Contacts, Notes, Calendar and Wallet copies of the signed-in accounts and keeps unsent notes", async () => {
    const alice = "https://alice.example/profile#me";
    const bob = "https://bob.example/profile#me";
    const kept = [
      `${TASKS_PREFIX}${bob}\u0000https://bob.example/`,
      `${CONTACTS_CACHE_PREFIX}${bob}\u0000https://bob.example/`,
      `${NOTES_SNAPSHOT_PREFIX}${bob}\u0000https://bob.example/`,
      `${CALENDAR_CACHE_PREFIX}${bob}\u0000https://bob.example/`,
      `${WALLET_CACHE_PREFIX}${bob}\u0000https://bob.example/`,
      `${CAPTURE_QUEUE_PREFIX}${alice}\u0000one`,
      `${CHANGE_QUEUE_PREFIX}${alice}\u0000three`,
      `${CAPTURE_QUEUE_PREFIX}${alice}\u0000two`,
      `${CONTACTS_OUTBOX_PREFIX}${alice}\u0000https://alice.example/`,
      "tasks.firedReminders.v2",
      "suite.outbox.v1.alice",
    ];
    const entries = new Map<string, string>(
      [
        ...kept,
        `${TASKS_PREFIX}${alice}\u0000https://alice.example/`,
        `${CONTACTS_CACHE_PREFIX}${alice}\u0000https://alice.example/`,
        `${NOTES_SNAPSHOT_PREFIX}${alice}\u0000https://alice.example/`,
        `${CALENDAR_CACHE_PREFIX}${alice}\u0000https://alice.example/`,
        `${CALENDAR_CACHE_PREFIX}${alice}\u0000https://other.example/`,
        `${WALLET_CACHE_PREFIX}${alice}\u0000https://alice.example/`,
      ].map((key) => [key, key.startsWith(CONTACTS_OUTBOX_PREFIX) ? "[1,2,3]" : "{}"]),
    );
    const storage = {
      get length() {
        return entries.size;
      },
      key: (index: number) => [...entries.keys()][index] ?? null,
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => void entries.set(key, value),
      removeItem: (key: string) => entries.delete(key),
    };
    expect(countKeptChanges([alice, alice, bob], storage)).toEqual({
      notes: 2,
      noteChanges: 1,
      contacts: 3,
    });
    expect(countKeptChanges([], storage)).toEqual({ notes: 0, noteChanges: 0, contacts: 0 });
    // The same WebID twice (two accounts of one person) is cleared once.
    await clearSavedCopies({ storage, webIds: [alice, alice] });
    expect([...entries.keys()]).toEqual(kept);
    // Without storage, no account copy is touched.
    await clearSavedCopies({ webIds: [bob] });
    expect([...entries.keys()]).toEqual(kept);
  });
  it("says which offline changes stay, counting changes to notes apart from new notes", () => {
    const kept = (notes: number, noteChanges: number, contacts: number) =>
      keptChangesMessage({ notes, noteChanges, contacts });
    expect(kept(0, 0, 0)).toBe("");
    // Unsent Chat messages, counted by the sign-out notice (review M2).
    const chat = (count: number) =>
      keptChangesMessage({ notes: 0, noteChanges: 0, contacts: 0, chat: count });
    expect(chat(1)).toBe(
      "1 unsent Chat message is still waiting to be saved and will stay on this device.",
    );
    expect(chat(2)).toBe(
      "2 unsent Chat messages are still waiting to be saved and will stay on this device.",
    );
    expect(kept(1, 0, 0)).toBe(
      "1 note you made offline is still waiting to be saved and will stay on this device.",
    );
    expect(kept(0, 0, 1)).toBe(
      "1 change to your contacts is still waiting to be saved and will stay on this device.",
    );
    expect(kept(0, 1, 0)).toBe(
      "changes to 1 note are still waiting to be saved and will stay on this device.",
    );
    expect(kept(2, 0, 3)).toBe(
      "2 notes you made offline and 3 changes to your contacts are still waiting to be saved and will stay on this device.",
    );
    expect(kept(1, 2, 1)).toBe(
      "1 note you made offline, changes to 2 notes and 1 change to your contacts are still waiting to be saved and will stay on this device.",
    );
  });
  it("counts notes made offline apart from changes to notes, and never throws", () => {
    const webId = "https://alice.example/profile#me";
    const keys = [
      `${CAPTURE_QUEUE_PREFIX}${webId}\u0000a`,
      `${CHANGE_QUEUE_PREFIX}${webId}\u0000b`,
      `${CHANGE_QUEUE_PREFIX}${webId}\u0000c`,
    ];
    const storage = {
      length: keys.length,
      key: (index: number) => keys[index] ?? null,
      removeItem: () => {},
    };
    expect(countQueuedNotesFor(webId, storage)).toEqual({ notes: 1, changes: 2 });
    const broken = {
      get length(): number {
        throw new Error("blocked");
      },
      key: () => null,
      removeItem: () => {},
    };
    expect(countQueuedNotesFor(webId, broken)).toEqual({ notes: 0, changes: 0 });
  });
  it("deletes suite copies and preserves unrelated caches, demo originals and sessions", async () => {
    const cacheStorage = {
      keys: vi.fn(async () => ["suite-files", "other-cache", "suite-shell"]),
      delete: vi.fn(async (_name: string) => true),
    };
    const deleted: string[] = [];
    const databaseFactory = {
      databases: async () => [
        { name: "suite-offline" },
        { name: "suite-notifications-demo" },
        { name: "solid-suite-demo" },
        { name: "other" },
        {},
      ],
      deleteDatabase(name: string) {
        deleted.push(name);
        const request = {} as IDBOpenDBRequest;
        queueMicrotask(() => request.onsuccess?.call(request, new Event("success")));
        return request;
      },
    };
    await clearSavedCopies({ cacheStorage, databaseFactory });
    expect(cacheStorage.delete.mock.calls.map(([name]) => name)).toEqual([
      "suite-files",
      "suite-shell",
    ]);
    expect(deleted).toEqual(["suite-offline"]);
    await expect(clearSavedCopies({})).resolves.toBeUndefined();
    await expect(clearSavedCopies({ cacheStorage })).resolves.toBeUndefined();
  });
  it.each(["error", "blocked"] as const)("reports database %s", async (eventName) => {
    const databaseFactory = {
      databases: async () => [{ name: "suite-files" }],
      deleteDatabase() {
        const request = {} as IDBOpenDBRequest;
        queueMicrotask(() => {
          if (eventName === "blocked")
            request.onblocked?.call(request, new Event("blocked") as IDBVersionChangeEvent);
          else request.onerror?.call(request, new Event("error"));
        });
        return request;
      },
    };
    await expect(clearSavedCopies({ databaseFactory, blockedTimeoutMs: 1 })).rejects.toThrow(
      eventName === "blocked" ? "Close other" : "Couldn't clear",
    );
  });
  it("waits out a blocked delete that then succeeds", async () => {
    const databaseFactory = {
      databases: async () => [{ name: "suite-files" }],
      deleteDatabase() {
        const request = {} as IDBOpenDBRequest;
        queueMicrotask(() => {
          request.onblocked?.call(request, new Event("blocked") as IDBVersionChangeEvent);
          request.onblocked?.call(request, new Event("blocked") as IDBVersionChangeEvent);
          setTimeout(() => request.onsuccess?.call(request, new Event("success")), 5);
        });
        return request;
      },
    };
    await expect(
      clearSavedCopies({ databaseFactory, blockedTimeoutMs: 1000 }),
    ).resolves.toBeUndefined();
  });
  it("reports a saved workbook that could not be deleted", async () => {
    const databaseFactory = {
      databases: async () => [
        {
          name: `suite.sheets.offline:${JSON.stringify(["https://alice.example/#me", "https://alice.example/sheets/a/"])}`,
        },
      ],
      deleteDatabase() {
        const request = {} as IDBOpenDBRequest;
        queueMicrotask(() => request.onerror?.call(request, new Event("error")));
        return request;
      },
    };
    await expect(clearSavedCopies({ databaseFactory })).rejects.toThrow("Close other");
  });
  it("names only the kinds of database that hold unsaved work", () => {
    expect(keptCopies({ documents: 0, spreadsheets: 0, queued: 0 })).toEqual({});
    expect(keptCopies({ documents: 1, spreadsheets: 2, queued: 3 })).toEqual({
      documents: 1,
      spreadsheets: 2,
      queued: 3,
    });
    const photos = keptCopies({ documents: 0, spreadsheets: 0, queued: 0, photos: 2 });
    expect(keptChangesMessage({ notes: 0, noteChanges: 0, contacts: 0, ...photos })).toBe(
      "2 photos not uploaded yet are still waiting to be saved and will stay on this device.",
    );
  });
  it("reports unavailable enumeration and browser storage failures", async () => {
    await expect(
      clearSavedCopies({ databaseFactory: { deleteDatabase: vi.fn() } as unknown as IDBFactory }),
    ).rejects.toThrow("can't list");
    await expect(
      clearSavedCopies({
        cacheStorage: {
          keys: async () => {
            throw new Error("unavailable");
          },
          delete: vi.fn(),
        },
      }),
    ).rejects.toThrow("unavailable");
  });
});

describe("diagnostics", () => {
  it("exports valid, redacted JSON without account identifiers or resource references", () => {
    const result = diagnostics({
      version: "preview",
      route: "/drive/f/private-reference?account=https://example.org/me#person",
      caps: { move: true, serverSearch: false },
      preferences: { ...defaultPreferences, theme: "dark" },
    });
    expect(JSON.parse(result)).toEqual({
      version: "preview",
      route: "/drive/f/[ref]",
      capabilities: { move: true, serverSearch: false },
      preferences: { ...defaultPreferences, theme: "dark" },
    });
    expect(result).not.toContain("example.org");
    expect(result).not.toContain("private-reference");
  });
  it("redacts hostile strings, strips unknown preference data and ignores non-boolean caps", () => {
    const result = diagnostics({
      version: 'preview https://example.org/me#person "quoted"',
      route: "/settings/advanced?url=https://example.org",
      caps: {
        move: true,
        liveUpdates: "https://example.org",
        "https://example.org/private": true,
      } as never,
      preferences: { ...defaultPreferences, webId: "https://example.org/me#person" } as never,
    });
    expect(result).not.toContain("example.org");
    expect(JSON.parse(result).version).toContain("<redacted>");
    expect(JSON.parse(result).preferences).toEqual(defaultPreferences);
    expect(JSON.parse(result).capabilities).toEqual({ move: true });
  });
});

import { largestItems, measureUsage } from "../src/shell/lib/settings-usage";

it("breaks equal-size ties by URL even when the last place in the top ten is contested", () => {
  const root = "https://pod.example/";
  const top = largestItems(root);
  for (let i = 1; i <= 9; i++) top.add(`${root}large-${i}`, 100 + i);
  top.add(`${root}z`, 100);
  top.add(`${root}a`, 100);
  expect(top.items).toHaveLength(10);
  expect(top.items.at(-1)).toEqual({ url: `${root}a`, size: 100 });
});

it("collects the ten largest visible files during a bounded, partially successful usage scan", async () => {
  const root = "https://pod.example/";
  const top = largestItems(root);
  const entry = (url: string, size: number) => ({
    url,
    size,
    kind: url.endsWith("/") ? ("container" as const) : ("resource" as const),
    types: [],
    contentType: null,
    modified: null,
  });
  const items = [
    entry(`${root}other/`, 0),
    entry(`${root}.trash/password`, 1000),
    entry(`${root}test.acl`, 1000),
    entry("https://another.example/item", 1000),
    ...Array.from({ length: 25 }, (_, i) => entry(`${root}test${i}`, i)),
  ];
  const list = vi.fn(async () => ({ items, next: null, etag: null, total: items.length }));
  const usage = await measureUsage(
    { root, list, isWithinStorage: (url) => url.startsWith(root) },
    new AbortController().signal,
    { maxRequests: 1, maxEntries: 50, maxBytes: 10000 },
    top.add,
  );
  expect(usage.truncated).toBe(true);
  expect(list).toHaveBeenCalledOnce();
  expect(top.items.map((row) => row.size)).toEqual([24, 23, 22, 21, 20, 19, 18, 17, 16, 15]);
});
