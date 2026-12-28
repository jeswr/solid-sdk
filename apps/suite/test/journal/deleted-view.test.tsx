// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DeletedView } from "../../src/apps/journal/components/deleted-view";
import type { BinSnapshot, DeletedEntry, Purged } from "../../src/apps/journal/state/bin-store";
import { BinMovePendingError } from "../../src/lib/bin";

const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-25T12:00:00Z");
const item = (title: string): DeletedEntry => ({
  url: `https://pod.example/journal/.trash/${title}.ttl`,
  etag: "1",
  original: `https://pod.example/journal/${title}.ttl`,
  deletedAt: new Date(now.getTime() - 3 * DAY),
  data: { url: title, etag: null, title, text: `Words of ${title}`, created: new Date(0) },
});
let snapshot: BinSnapshot;
const listeners = new Set<() => void>();
const set = (patch: Partial<BinSnapshot>) => {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) listener();
};
const drop = (gone: readonly DeletedEntry[]) =>
  set({ items: snapshot.items.filter((entry) => !gone.includes(entry)) });
const bin = {
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  load: vi.fn(async () => {}),
  restore: vi.fn(async (entry: DeletedEntry) => drop([entry])),
  purge: vi.fn(async (items: readonly DeletedEntry[]): Promise<Purged> => {
    drop(items);
    return { deleted: items.length, failed: 0 };
  }),
};
let signedIn = true;
vi.mock("../../src/apps/journal/state/journal-context", () => ({
  useJournal: () => ({ bin, active: () => signedIn }),
  useDeleted: () => useSyncExternalStore(bin.subscribe, () => snapshot),
}));
let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
  signedIn = true;
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  snapshot = { status: "ready", items: ["one", "two", "three"].map(item), unreadable: 0 };
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<DeletedView now={now} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});
const click = async (name: string, within: ParentNode = document) => {
  const found = [...within.querySelectorAll("button")].find((node) => node.textContent === name);
  if (!found) throw new Error(`Button missing: ${name}`);
  await act(async () => {
    found.focus();
    found.click();
  });
};
/** A dialog hands the focus back a moment after it has closed. */
const focused = (text: string) =>
  vi.waitFor(() => expect(document.activeElement?.textContent).toBe(text));
const dialog = () => document.querySelector('[role="alertdialog"]') as HTMLElement;
const status = () => host.querySelector('[role="status"]')?.textContent;

it("lists what was deleted, restores it and moves on to the next", async () => {
  expect(bin.load).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("Deleted 3 days ago, deleted for good in 27 days");
  await click("Restore “two”");
  expect(status()).toBe("“two” is back in your journal.");
  await focused("Restore “three”");
  bin.restore.mockRejectedValueOnce(new Error("offline"));
  await click("Restore “three”");
  expect(status()).toContain("Check your connection");
  await focused("Restore “three”");
});

it("does not announce a restored title after the account changes", async () => {
  const pending = Promise.withResolvers<void>();
  bin.restore.mockReturnValueOnce(pending.promise);
  await click("Restore “two”");
  expect(bin.restore).toHaveBeenCalledOnce();
  signedIn = false;
  await act(async () => pending.resolve());
  expect(host.textContent).not.toContain("“two” is back in your journal.");
});

it("does not show a late listing of the previous account's entries", async () => {
  signedIn = false;
  await act(async () => set({ items: [item("Private entry")] }));
  expect(host.textContent).not.toContain("Private entry");
});

it("asks before deleting for good and before emptying", async () => {
  await click("Delete for good “one”");
  expect(dialog().textContent).toContain("“one” will be deleted for good");
  expect(dialog().textContent).toContain("Photos stay in your journal folder in Drive.");
  expect(dialog().textContent).toContain("This can't be undone.");
  await click("Cancel", dialog());
  expect(bin.purge).not.toHaveBeenCalled();
  await focused("Delete for good “one”");
  await click("Delete for good “one”");
  await click("Delete for good", dialog());
  expect(status()).toBe("“one” deleted for good.");
  await focused("Restore “two”");
  bin.purge.mockImplementationOnce(async (items) => {
    drop(items);
    return { deleted: 2, failed: 0, hasPhotos: true };
  });
  await click("Empty bin");
  expect(dialog().textContent).toContain("2 entries will be deleted for good");
  await click("Empty bin", dialog());
  expect(status()).toBe("2 entries deleted for good. Photos stay in your journal folder in Drive.");
  await focused("Recently deleted");
  expect(host.textContent).toContain("Nothing here.");
});

it("shows loading, errors and what couldn't be read", async () => {
  await act(async () => set({ status: "loading" }));
  expect(host.querySelector('[aria-label="Loading recently deleted entries"]')).not.toBeNull();
  await act(async () => set({ status: "error" }));
  expect(host.textContent).toContain("We couldn't open your recently deleted entries.");
  await click("Retry");
  expect(bin.load).toHaveBeenCalledTimes(2);
  await act(async () => set({ status: "ready", items: [], unreadable: 2 }));
  expect(host.textContent).toContain("2 entries here couldn't be read. They are kept");
  await click("Try again");
  expect(bin.load).toHaveBeenCalledTimes(3);
});

it("separates access refusals, missing entries and incomplete listings", async () => {
  bin.restore.mockRejectedValueOnce({ status: 403 });
  await click("Restore “two”");
  expect(status()).toBe("You don't have access.");
  bin.purge.mockResolvedValueOnce({
    deleted: 0,
    failed: 1,
    denied: true,
  });
  await click("Delete for good “one”");
  await click("Delete for good", dialog());
  expect(status()).toContain("You don't have access.");
  expect(status()).not.toContain("Check your connection");
  await focused("Restore “one”");
  bin.purge.mockResolvedValueOnce({
    deleted: 0,
    failed: 0,
    missing: 1,
  });
  await click("Delete for good “one”");
  await click("Delete for good", dialog());
  expect(status()).toContain("already left Recently deleted");
  await act(async () => set({ status: "forbidden" }));
  expect(host.textContent).toContain("You don't have access.");
  expect(host.textContent).not.toContain("Words of one");
  await click("Try again");
  await act(async () => set({ status: "ready", incomplete: true }));
  expect(host.textContent).toContain("Some entries may be missing");
  await act(async () => set({ status: "unavailable" }));
  expect(host.textContent).toContain("deletion is permanent");
  expect(host.textContent).not.toContain("30 days");
});
it("explains a refused 30-day deletion and any photos left behind", async () => {
  const expiry = { deleted: 0, failed: 1, denied: true };
  await act(async () => set({ items: [], expiry }));
  expect(host.querySelector("[role=alert]")?.textContent).toContain("You don't have access.");
  expect(host.textContent).not.toContain("Nothing here");
  await click("Try again");
  expect(bin.load).toHaveBeenCalledTimes(2);
  await act(async () => set({ expiry: { deleted: 1, failed: 0, hasPhotos: true } }));
  expect(host.querySelector("[role=alert]")?.textContent?.trim()).toBe(
    "Photos stay in your journal folder in Drive.",
  );
  expect(host.textContent).not.toContain("You don't have access");
  expect(host.textContent).not.toContain("Try again");
});
it("disables destructive actions offline", async () => {
  await act(async () => root.render(<DeletedView now={now} online={false} />));
  expect(host.textContent).toContain("Reconnect to restore");
  await click("Delete for good “one”");
  await click("Empty bin");
  await click("Restore “two”");
  expect(dialog()).toBeNull();
  expect(bin.restore).not.toHaveBeenCalled();
  expect(bin.purge).not.toHaveBeenCalled();
});

it("leaves focus on another action chosen during a slow restore", async () => {
  const waiting = Promise.withResolvers<void>();
  bin.restore.mockImplementationOnce(async (entry) => {
    await waiting.promise;
    drop([entry]);
  });
  await click("Restore “one”");
  const chosen = [...host.querySelectorAll("button")].find(
    (node) => node.textContent === "Delete for good “three”",
  );
  if (!chosen) throw new Error("Missing action");
  chosen.focus();
  expect(document.activeElement).toBe(chosen);
  await act(async () => waiting.resolve());
  expect(status()).toBe("“one” is back in your journal.");
  expect(document.activeElement).toBe(chosen);
});

it("focuses the heading as the final row leaves, even while the journal is reloading", async () => {
  const reloading = Promise.withResolvers<void>();
  await act(async () => set({ items: [item("one")] }));
  bin.restore.mockImplementationOnce(async (entry) => {
    drop([entry]);
    await reloading.promise;
  });
  await click("Restore “one”");
  expect(status()).toBe("Working…");
  expect(document.activeElement).toBe(host.querySelector("h2"));
  await act(async () => reloading.resolve());
  await focused("Recently deleted");
});

it("explains why a move still in progress cannot be restored yet", async () => {
  bin.restore.mockRejectedValueOnce(new BinMovePendingError());
  await click("Restore “one”");
  expect(status()).toBe("This item is still being moved. Try again in a moment.");
  await focused("Restore “one”");
  await click("Restore “one”");
  expect(status()).toBe("“one” is back in your journal.");
});
