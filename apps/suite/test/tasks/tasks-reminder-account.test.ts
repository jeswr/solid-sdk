// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2-Astra
// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@jeswr/suite-ui", () => ({ toast: vi.fn() }));
async function load() {
  vi.resetModules();
  return import("../../src/apps/tasks/state/reminders");
}
const alice = "https://alice.example/profile#me";
const bob = "https://bob.example/profile#me";
const key = "https://pod.test/tasks/a.ttl/reminder-PT0S@2026-11-02T09:00:00.000Z|due=x";

describe("fired reminder store accounts", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal("indexedDB", undefined);
  });
  it("lets another account in the same browser claim the same reminder", async () => {
    const { firedReminderStore } = await load();
    expect(await firedReminderStore(alice).claim(key)).toBe(true);
    expect(await firedReminderStore(alice).claim(key)).toBe(false);
    expect(await firedReminderStore(bob).claim(key)).toBe(true);
  });
  it("stores no task URL or title and drops the old unscoped entry", async () => {
    localStorage.setItem("tasks.firedReminders", JSON.stringify({ "Secret|title": 1 }));
    const { firedReminderStore } = await load();
    await firedReminderStore(alice).claim(`${key}|2026|Call the clinic`);
    expect(localStorage.getItem("tasks.firedReminders")).toBeNull();
    const raw = Object.keys(localStorage)
      .map((name) => `${name}${localStorage.getItem(name)}`)
      .join("");
    expect(raw).not.toMatch(/clinic|pod\.test|alice/);
  });
});
it("hashes with SHA-256", async () => {
  vi.stubGlobal("indexedDB", undefined);
  localStorage.clear();
  const { firedReminderStore } = await load();
  await firedReminderStore("").claim("abc");
  const { createHash } = await import("node:crypto");
  const account = createHash("sha256").update("").digest("hex");
  const expected = createHash("sha256").update("\nabc").digest("hex");
  expect(Object.keys(localStorage)).toEqual([
    `tasks.firedReminders.v2.claim.${account}:${expected}`,
  ]);
});
it("sign-out clears that account's claims from the localStorage fallback (sst-1wq3)", async () => {
  vi.stubGlobal("indexedDB", undefined);
  localStorage.clear();
  const { firedReminderStore } = await load();
  const { clearTasksCachesFor } = await import("../../src/apps/tasks/state/offline-cache-key");
  expect(await firedReminderStore(alice).claim(key)).toBe(true);
  expect(await firedReminderStore(bob).claim(key)).toBe(true);
  clearTasksCachesFor(alice);
  await vi.waitFor(() =>
    expect(
      Object.keys(localStorage).filter((name) => name.startsWith("tasks.firedReminders.v2.claim.")),
    ).toHaveLength(1),
  );
  const fresh = await load();
  expect(await fresh.firedReminderStore(alice).claim(key)).toBe(true);
  expect(await fresh.firedReminderStore(bob).claim(key)).toBe(false);
});
it("serializes sign-out with a competing fallback writer", async () => {
  const {
    clearFiredRemindersFor,
    accountFiredPrefix,
    createLocalStorageFiredStore,
    SCOPED_LOCAL_KEY,
  } = await import("../../src/apps/tasks/lib/reminders/fired-store");
  const values = localStorage;
  values.clear();
  const keyA = `${accountFiredPrefix(alice)}a`;
  const keyB = `${accountFiredPrefix(bob)}b`;
  values.setItem(SCOPED_LOCAL_KEY, JSON.stringify({ [keyA]: Date.now() }));
  vi.stubGlobal("navigator", {});
  const other = createLocalStorageFiredStore(values, SCOPED_LOCAL_KEY);
  const read = Storage.prototype.getItem;
  let competing: Promise<boolean> | undefined;
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, name) {
    const value = read.call(this, name);
    if (name === SCOPED_LOCAL_KEY && !competing) {
      vi.restoreAllMocks();
      competing = other.claim(keyB);
    }
    return value;
  });
  try {
    await clearFiredRemindersFor(alice, { storage: values });
    expect(await competing).toBe(true);
    expect(await other.keys?.()).toEqual([keyB]);
  } finally {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});

describe("sign-out cleanup bound (sst-1wq3)", () => {
  it("removes this account's interrupted deletion even if clearing alerts fails", async () => {
    const reminders = await import("../../src/apps/tasks/lib/reminders/fired-store");
    const { clearTasksCachesFor, closingDeleteKey } = await import(
      "../../src/apps/tasks/state/offline-cache-key"
    );
    const store = localStorage;
    const mine = closingDeleteKey(alice, "https://pod.test/");
    const other = closingDeleteKey(bob, "https://pod.test/");
    store.setItem(mine, "mine");
    store.setItem(other, "other");
    vi.stubGlobal("indexedDB", { databases: async () => [] });
    const unavailable = vi
      .spyOn(reminders, "clearFiredRemindersFor")
      .mockRejectedValueOnce(new Error("Blocked"));
    try {
      await expect(clearTasksCachesFor(alice)).resolves.toBeUndefined();
      expect(unavailable).toHaveBeenCalledOnce();
      expect(store.getItem(mine)).toBeNull();
      expect(store.getItem(other)).toBe("other");
      const blocked = vi.spyOn(globalThis, "localStorage", "get").mockImplementation(() => {
        throw new Error("Storage blocked");
      });
      try {
        await expect(clearTasksCachesFor(alice)).resolves.toBeUndefined();
        expect(store.getItem(other)).toBe("other");
      } finally {
        blocked.mockRestore();
      }
    } finally {
      store.clear();
      unavailable.mockRestore();
      vi.unstubAllGlobals();
    }
  });
  it("settles once the IndexedDB claims are cleared", async () => {
    localStorage.clear();
    const { clearTasksCachesFor } = await import("../../src/apps/tasks/state/offline-cache-key");
    const databases = vi.fn(async () => []);
    await expect(
      clearTasksCachesFor(alice, undefined, {
        storage: localStorage,
        indexedDB: { databases } as unknown as IDBFactory,
      }),
    ).resolves.toBeUndefined();
    // Once for the claims, once for the saved documents.
    expect(databases).toHaveBeenCalledTimes(2);
  });
  it("never holds sign-out past its bound when IndexedDB does not answer", async () => {
    vi.useFakeTimers();
    try {
      localStorage.clear();
      localStorage.setItem(`suite.tasks.cache.v1.${alice}\u0000https://pod.test/`, "{}");
      const { clearTasksCachesFor, FIRED_CLEANUP_BOUND_MS } = await import(
        "../../src/apps/tasks/state/offline-cache-key"
      );
      const stalled = { databases: () => new Promise(() => {}) } as unknown as IDBFactory;
      let settled = false;
      const done = clearTasksCachesFor(alice, undefined, { indexedDB: stalled }).then(() => {
        settled = true;
      });
      // The cached documents go at once; only the database cleanup is awaited.
      expect(localStorage.length).toBe(0);
      await vi.advanceTimersByTimeAsync(FIRED_CLEANUP_BOUND_MS - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await done;
      expect(settled).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
