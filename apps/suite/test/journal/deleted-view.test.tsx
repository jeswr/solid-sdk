// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DeletedView } from "../../src/apps/journal/components/deleted-view";
import type { BinSnapshot, DeletedEntry } from "../../src/apps/journal/state/bin-store";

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
  purge: vi.fn(async (items: readonly DeletedEntry[]) => {
    drop(items);
    return { deleted: items.length, failed: 0, photosKept: 0, photosFailed: 0 };
  }),
};
vi.mock("../../src/apps/journal/state/journal-context", () => ({
  useJournal: () => ({ bin }),
  useDeleted: () => useSyncExternalStore(bin.subscribe, () => snapshot),
}));
let root: Root;
let host: HTMLDivElement;
beforeEach(async () => {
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

it("asks before deleting for good and before emptying", async () => {
  await click("Delete for good “one”");
  expect(dialog().textContent).toContain("“one” will be deleted for good");
  await click("Cancel", dialog());
  expect(bin.purge).not.toHaveBeenCalled();
  await focused("Delete for good “one”");
  await click("Delete for good “one”");
  await click("Delete for good", dialog());
  expect(status()).toBe("“one” deleted for good.");
  await focused("Restore “two”");
  bin.purge.mockImplementationOnce(async (items) => {
    drop(items);
    return { deleted: 2, failed: 0, photosKept: 1, photosFailed: 1 };
  });
  await click("Empty bin");
  expect(dialog().textContent).toContain("2 entries will be deleted for good");
  await click("Empty bin", dialog());
  expect(status()).toContain("2 entries deleted for good. 1 photo was kept");
  expect(status()).toContain("1 photo couldn't be deleted");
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
