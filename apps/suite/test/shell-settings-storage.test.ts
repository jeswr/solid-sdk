// AUTHORED-BY Codex GPT-6.1-Sol
import { describe, expect, it, vi } from "vitest";
import { CONTACTS_CACHE_PREFIX } from "../src/apps/contacts/state/offline-cache";
import { CAPTURE_QUEUE_PREFIX, NOTES_SNAPSHOT_PREFIX } from "../src/apps/notes/lib/offline/keys";
import { CACHE_PREFIX as TASKS_PREFIX } from "../src/apps/tasks/state/offline-cache-key";
import { diagnostics } from "../src/shell/lib/settings-diagnostics";
import { clearSavedCopies, countKeptNotes } from "../src/shell/lib/settings-offline";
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
      removeItem: (key: string) => entries.delete(key),
    };
    await clearSavedCopies({ storage });
    expect([...entries.keys()]).toEqual(["suite.outbox.v1.one"]);
  });
  it("clears Tasks, Contacts and Notes copies of the signed-in accounts and keeps unsent notes", async () => {
    const alice = "https://alice.example/profile#me";
    const bob = "https://bob.example/profile#me";
    const kept = [
      `${TASKS_PREFIX}${bob}\u0000https://bob.example/`,
      `${CONTACTS_CACHE_PREFIX}${bob}\u0000https://bob.example/`,
      `${NOTES_SNAPSHOT_PREFIX}${bob}\u0000https://bob.example/`,
      `${CAPTURE_QUEUE_PREFIX}${alice}\u0000one`,
      `${CAPTURE_QUEUE_PREFIX}${alice}\u0000two`,
      "tasks.firedReminders.v2",
      "suite.outbox.v1.alice",
    ];
    const entries = new Map<string, string>(
      [
        ...kept,
        `${TASKS_PREFIX}${alice}\u0000https://alice.example/`,
        `${CONTACTS_CACHE_PREFIX}${alice}\u0000https://alice.example/`,
        `${NOTES_SNAPSHOT_PREFIX}${alice}\u0000https://alice.example/`,
      ].map((key) => [key, "{}"]),
    );
    const storage = {
      get length() {
        return entries.size;
      },
      key: (index: number) => [...entries.keys()][index] ?? null,
      removeItem: (key: string) => entries.delete(key),
    };
    expect(countKeptNotes([alice, alice, bob], storage)).toBe(2);
    expect(countKeptNotes([], storage)).toBe(0);
    // The same WebID twice (two accounts of one person) is cleared once.
    await clearSavedCopies({ storage, webIds: [alice, alice] });
    expect([...entries.keys()]).toEqual(kept);
    // Without storage, no account copy is touched.
    await clearSavedCopies({ webIds: [bob] });
    expect([...entries.keys()]).toEqual(kept);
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
