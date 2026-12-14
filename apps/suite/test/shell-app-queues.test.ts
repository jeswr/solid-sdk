// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it, vi } from "vitest";
import { appQueueItems, reportAppQueue, subscribeAppQueues } from "../src/shell/lib/app-queues";

const item = (id: string, label = id) => ({
  id,
  label,
  where: "Contacts",
  queuedAt: new Date(0),
  state: "pending" as const,
});

describe("app-owned offline queues in the shell's sync status", () => {
  it("lists every app's reported items and notifies only on a change", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeAppQueues(listener);
    expect(appQueueItems()).toEqual([]);
    const clearA = reportAppQueue("a", [item("1"), item("2")]);
    reportAppQueue("b", [item("3")]);
    expect(appQueueItems().map((entry) => entry.id)).toEqual(["1", "2", "3"]);
    // Marked as retried by their app, so the Sync sheet offers no Retry all for them alone.
    expect(appQueueItems().every((entry) => entry.appQueued)).toBe(true);
    expect(listener).toHaveBeenCalledTimes(2);
    const before = appQueueItems();
    // The same list again changes nothing, and keeps the snapshot stable.
    const clearSame = reportAppQueue("a", [item("1"), item("2")]);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(appQueueItems()).toBe(before);
    reportAppQueue("a", [item("1", "renamed")]);
    expect(listener).toHaveBeenCalledTimes(3);
    // A release from an older report leaves the newer list alone.
    clearA();
    clearSame();
    expect(appQueueItems().map((entry) => entry.label)).toEqual(["renamed", "3"]);
    reportAppQueue("a", []);
    expect(appQueueItems().map((entry) => entry.id)).toEqual(["3"]);
    reportAppQueue("a", []);
    expect(listener).toHaveBeenCalledTimes(4);
    const clearB = reportAppQueue("b", [item("3")]);
    clearB();
    expect(appQueueItems()).toEqual([]);
    unsubscribe();
    reportAppQueue("c", [item("4")])();
    expect(listener).toHaveBeenCalledTimes(5);
  });
});
