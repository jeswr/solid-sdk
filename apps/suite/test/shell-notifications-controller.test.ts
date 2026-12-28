// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { NotificationSource, SuiteNotification } from "../src/shell/lib/notifications-model";
import {
  createNotificationsController,
  OLD_PAGES,
  SOURCE_DEADLINE_MS,
} from "../src/shell/notifications/controller";
import { demoNotifications } from "../src/shell/notifications/demo-source";
import {
  changesNotificationState,
  createNotificationDismissals,
  createNotificationReadState,
} from "../src/shell/notifications/read-state";

function memory() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
}

it("merges partial results, preserves local reads and dismissal across stale source listings and retries failures", async () => {
  const items = demoNotifications();
  const markRead = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
  let fail = true;
  const controller = createNotificationsController([
    { id: "inbox", list: async () => items, markRead },
    {
      id: "requests",
      list: async () => {
        if (fail) throw new Error("offline");
        return [items[0]!];
      },
    },
  ]);
  const onChange = vi.fn();
  const stop = controller.subscribe(onChange);
  await controller.refresh();
  expect(controller.getSnapshot().items).toHaveLength(6);
  expect(controller.getSnapshot().error).toContain("Couldn't load");
  expect(controller.getSnapshot().coreReady).toBe(false);
  await controller.markRead(items[0]!.id);
  expect(controller.getSnapshot().unread).toBe(3);
  expect(controller.getSnapshot().error).toContain("Couldn't save");
  controller.dismiss(items[1]!.id);
  fail = false;
  await controller.refresh();
  expect(controller.getSnapshot().items).toHaveLength(5);
  expect(controller.getSnapshot().items.find((item) => item.id === items[0]!.id)?.read).toBe(true);
  expect(controller.getSnapshot().error).toBeNull();
  expect(controller.getSnapshot().coreReady).toBe(true);
  await controller.markAllRead();
  expect(controller.getSnapshot().unread).toBe(0);
  expect(markRead).toHaveBeenCalledTimes(3);
  expect(onChange).toHaveBeenCalled();
  stop();
  controller.stop();
});
it("fences overlapping refreshes and account teardown even when sources ignore AbortSignal", async () => {
  const waiting: ((items: SuiteNotification[]) => void)[] = [];
  const source: NotificationSource = {
    id: "slow",
    list: () => new Promise((resolve) => waiting.push(resolve)),
  };
  const old = createNotificationsController([source]);
  const first = old.refresh(),
    second = old.refresh();
  waiting[1]!(demoNotifications());
  expect(await second).toBe(true);
  waiting[0]!([]);
  expect(await first).toBe(false);
  expect(old.getSnapshot().items).toHaveLength(6);
  const third = old.refresh();
  old.stop();
  waiting[2]!([]);
  expect(await third).toBe(false);
  const next = createNotificationsController([]);
  await next.refresh();
  expect(next.getSnapshot().items).toEqual([]);
  expect(old.getSnapshot().items).toHaveLength(6);
});
it("keeps the last good optional agent results and keeps core readiness independent of read-save errors", async () => {
  const items = demoNotifications();
  const item = items[0];
  if (!item) throw new Error("Expected a core notification");
  const listAgent = vi
    .fn()
    .mockResolvedValueOnce([items[1]])
    .mockRejectedValue(new Error("unavailable"));
  const controller = createNotificationsController([
    {
      id: "inbox",
      list: async () => [item],
      markRead: async () => {
        throw new Error("offline");
      },
    },
    { id: "agent", optional: true, list: listAgent },
  ]);
  expect(controller.getSnapshot().coreReady).toBe(false);
  expect(await controller.refresh()).toBe(true);
  expect(controller.getSnapshot().items).toHaveLength(2);
  await controller.markRead(item.id);
  expect(controller.getSnapshot()).toMatchObject({
    coreReady: true,
    error: expect.stringContaining("Couldn't save"),
  });
  expect(await controller.refresh()).toBe(true);
  // A failure doesn't mean the agent's items are gone (review finding 15).
  expect(controller.getSnapshot().items).toHaveLength(2);
  expect(controller.getSnapshot()).toMatchObject({
    coreReady: true,
    error: expect.stringContaining("Couldn't save"),
  });
});
it("reports a listing superseded by a completion listener as false", async () => {
  const controller = createNotificationsController([{ id: "s", list: async () => [] }]);
  let replacement: Promise<boolean> | undefined;
  const stop = controller.subscribe(() => {
    if (!controller.getSnapshot().loading) {
      stop();
      replacement = controller.refresh();
    }
  });
  expect(await controller.refresh()).toBe(false);
  expect(await replacement).toBe(true);
});
it("decides with the offered role, leaves failures retryable and marks success read", async () => {
  const items = demoNotifications();
  const request = items.find((item) => item.request)!;
  const decide = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
  const controller = createNotificationsController([{ id: "test", list: async () => items }], {
    decide,
  });
  await controller.refresh();
  await expect(controller.decide(request.id, { approve: true, role: "manager" })).rejects.toThrow(
    "requested roles",
  );
  await expect(
    controller.decide(request.id, { approve: true, role: "editor", duration: "month" }),
  ).rejects.toThrow("offline");
  expect(
    controller.getSnapshot().items.find((item) => item.id === request.id)?.outcome,
  ).toBeUndefined();
  await controller.decide(request.id, { approve: true, role: "editor", duration: "month" });
  expect(decide).toHaveBeenLastCalledWith(request.request, {
    approve: true,
    role: "editor",
    duration: "month",
  });
  await controller.refresh();
  expect(controller.getSnapshot().items.find((item) => item.id === request.id)).toMatchObject({
    read: true,
    outcome: "Approved for Editor",
  });
  await controller.decide(request.id, { approve: false });
  expect(controller.getSnapshot().items.find((item) => item.id === request.id)?.outcome).toBe(
    "Denied",
  );
  await expect(controller.decide("missing", { approve: false })).rejects.toThrow(
    "aren't available",
  );
  const unavailable = createNotificationsController([{ id: "test", list: async () => items }]);
  await unavailable.refresh();
  await expect(unavailable.decide(request.id, { approve: false })).rejects.toThrow(
    "aren't available",
  );
});
it("announces only new unread events after the initial listing", async () => {
  let items = demoNotifications().slice(0, 1);
  const onNew = vi.fn();
  const controller = createNotificationsController(
    [{ id: "test", list: async () => items }],
    undefined,
    onNew,
  );
  await controller.refresh();
  expect(onNew).not.toHaveBeenCalled();
  items = demoNotifications();
  await controller.refresh();
  expect(onNew).toHaveBeenCalledTimes(3);
  await controller.refresh();
  expect(onNew).toHaveBeenCalledTimes(3);
});
it("a superseded refresh does not retry pending reads", async () => {
  const item = { ...demoNotifications()[0]!, read: false };
  const deferred: ((items: SuiteNotification[]) => void)[] = [];
  let slow = false;
  const markRead = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(undefined);
  const source: NotificationSource = {
    id: "live",
    list: () => (slow ? new Promise((resolve) => deferred.push(resolve)) : Promise.resolve([item])),
    markRead,
  };
  const controller = createNotificationsController([source]);
  await controller.refresh();
  // A failed write leaves the read pending, so a finished refresh would retry it.
  await controller.markRead(item.id);
  expect(markRead).toHaveBeenCalledTimes(1);
  slow = true;
  const first = controller.refresh();
  const second = controller.refresh();
  // The first listing returns after the second started: superseded, so it must not write
  // (its write could announce a change that starts yet another refresh, endlessly).
  deferred[0]?.([item]);
  await first;
  expect(markRead).toHaveBeenCalledTimes(1);
  deferred[1]?.([item]);
  await second;
  expect(markRead).toHaveBeenCalledTimes(2);
  controller.stop();
});

it("shows each source as it answers and gives up on one that hangs, keeping the rest", async () => {
  vi.useFakeTimers();
  try {
    const items = demoNotifications();
    let aborted = false;
    const controller = createNotificationsController([
      {
        id: "hung",
        list: (signal) => {
          signal.addEventListener("abort", () => {
            aborted = true;
          });
          return new Promise(() => {});
        },
      },
      { id: "inbox", list: async () => items },
    ]);
    const done = controller.refresh();
    await vi.advanceTimersByTimeAsync(0);
    expect(controller.getSnapshot()).toMatchObject({ loading: true, unread: 4 });
    expect(controller.getSnapshot().items).toHaveLength(6);
    await vi.advanceTimersByTimeAsync(SOURCE_DEADLINE_MS);
    expect(await done).toBe(true);
    expect(aborted).toBe(true);
    expect(controller.getSnapshot()).toMatchObject({ loading: false, coreReady: false });
    expect(controller.getSnapshot().error).toContain("Couldn't load");
    expect(controller.getSnapshot().items).toHaveLength(6);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
it.each([
  "answers",
  "hangs",
  "stops",
  "superseded",
])("retries a timed out request listing once without delaying the inbox (%s)", async (next) => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  const items = demoNotifications();
  const signals: AbortSignal[] = [];
  let reply: (items: SuiteNotification[]) => void = () => {};
  const requests = {
    id: "pod-access-requests",
    optional: true,
    retryOnTimeout: true,
    list: (signal: AbortSignal) => {
      signals.push(signal);
      if (signals.length > 2) return Promise.resolve([]);
      return new Promise<SuiteNotification[]>((resolve, reject) => {
        reply = resolve;
        if (signals.length === 1)
          signal.addEventListener("abort", () =>
            reject(new DOMException("Cancelled", "AbortError")),
          );
      });
    },
  };
  const controller = createNotificationsController([
    { id: "inbox", list: async () => items.slice(0, 1) },
    requests,
  ]);
  const first = controller.refresh();
  await vi.advanceTimersByTimeAsync(SOURCE_DEADLINE_MS);
  expect(signals).toHaveLength(2);
  expect(signals[0]?.aborted).toBe(true);
  expect(signals[1]?.aborted).toBe(false);
  expect(await first).toBe(true);
  expect(controller.getSnapshot()).toMatchObject({ loading: false, coreReady: true, error: null });
  expect(controller.getSnapshot().items).toHaveLength(1);
  if (next === "stops") controller.stop();
  if (next === "superseded") await controller.refresh();
  if (next !== "hangs") reply(items.slice(1, 2));
  await vi.advanceTimersByTimeAsync(SOURCE_DEADLINE_MS);
  expect(signals[1]?.aborted).toBe(next !== "answers");
  expect(signals).toHaveLength(next === "superseded" ? 3 : 2);
  expect(controller.getSnapshot().items).toHaveLength(next === "answers" ? 2 : 1);
  expect(vi.getTimerCount()).toBe(0);
});

it("doesn't announce old items as new after a source fails for a while", async () => {
  const [first, second] = demoNotifications();
  if (!first || !second) throw new Error("Expected notifications");
  const list = vi
    .fn()
    .mockResolvedValueOnce([first])
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce([first])
    .mockResolvedValue([first, second]);
  const onNew = vi.fn();
  const late = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue([second]);
  const controller = createNotificationsController(
    [{ id: "requests", optional: true, list }],
    undefined,
    onNew,
  );
  for (let i = 0; i < 3; i++) await controller.refresh();
  expect(onNew).not.toHaveBeenCalled();
  await controller.refresh();
  expect(onNew).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ id: second.id }));
  // A source that failed at first: what it lists next is history too.
  onNew.mockClear();
  const other = createNotificationsController(
    [
      { id: "inbox", list: async () => [first] },
      { id: "requests", optional: true, list: late },
    ],
    undefined,
    onNew,
  );
  await other.refresh();
  await other.refresh();
  expect(other.getSnapshot().items).toHaveLength(2);
  expect(onNew).not.toHaveBeenCalled();
});
it("remembers dismissals on this device, with undo, until their source drops the item", async () => {
  const storage = memory();
  const [first, second, third] = demoNotifications();
  if (!first || !second || !third) throw new Error("Expected notifications");
  let items = [first, second, third];
  const open = () =>
    createNotificationsController(
      [{ id: "inbox", list: async () => items }],
      undefined,
      undefined,
      undefined,
      createNotificationDismissals("alice", storage),
    );
  const shown = (controller: ReturnType<typeof open>) =>
    controller
      .getSnapshot()
      .items.map((item) => item.id)
      .sort();
  const controller = open();
  await controller.refresh();
  controller.dismiss(first.id);
  const entry = controller.dismiss(second.id);
  const reopened = open();
  await reopened.refresh();
  expect(shown(reopened)).toEqual([third.id]);
  const signal = new AbortController().signal;
  await entry?.undo(signal);
  const undone = open();
  await undone.refresh();
  expect(shown(undone)).toEqual([second.id, third.id].sort());
  await entry?.redo?.(signal);
  // An empty answer may hide a failure, and one listing may be partial: neither forgets.
  items = [];
  await controller.refresh();
  items = [third];
  await controller.refresh();
  items = [first, second, third];
  await controller.refresh();
  expect(shown(controller)).toEqual([third.id]);
  items = [first, third];
  await controller.refresh();
  await controller.refresh();
  expect([...createNotificationDismissals("alice", storage).load()]).toEqual([first.id]);
  items = [first, second, third];
  await controller.refresh();
  expect(shown(controller)).toEqual([second.id, third.id].sort());
});
it("ignores saved dismissals it can't read", () => {
  const storage = memory();
  storage.setItem(
    "suite:notification-dismissals:alice",
    JSON.stringify({ version: 1, accountId: "alice", ids: ["{", '["inbox","one"]'] }),
  );
  expect([...createNotificationDismissals("alice", storage).load()]).toEqual(["one"]);
});
it("follows another tab's read marks and dismissals", async () => {
  const storage = memory();
  const [first, second] = demoNotifications();
  if (!first || !second) throw new Error("Expected notifications");
  const open = () =>
    createNotificationsController(
      [{ id: "inbox", list: async () => [first, second] }],
      undefined,
      undefined,
      createNotificationReadState("alice", storage),
      createNotificationDismissals("alice", storage),
    );
  const one = open();
  const two = open();
  await one.refresh();
  await two.refresh();
  await one.markRead(first.id);
  one.dismiss(second.id);
  expect(two.getSnapshot().unread).toBe(2);
  two.sync();
  expect(two.getSnapshot()).toMatchObject({ unread: 0, items: [{ id: first.id }] });
  const plain = createNotificationsController([{ id: "inbox", list: async () => [first] }]);
  await plain.refresh();
  await plain.markRead(first.id);
  plain.dismiss(first.id);
  plain.sync();
  expect(plain.getSnapshot().items).toEqual([]);
  const keys = [...storage.values.keys()];
  expect(keys).toHaveLength(2);
  for (const key of [...keys, null]) expect(changesNotificationState({ key }, "alice")).toBe(true);
  expect(changesNotificationState({ key: keys[0] as string }, "bob")).toBe(false);
});

// AUTHORED-BY Claude Opus 5.6
const news = (id: string, day: number, read = false): SuiteNotification => ({
  id,
  kind: "comment",
  title: id,
  createdAt: new Date(Date.UTC(2026, 10, day)),
  read,
});

it("lists older items when asked, without announcing them as new (sst-8db7)", async () => {
  const all = [news("c", 3), news("b", 2), news("a", 1)];
  let shown = 1;
  const onNew = vi.fn();
  const controller = createNotificationsController(
    [
      {
        id: "inbox",
        list: async () => all.slice(0, shown),
        older: () => (shown < all.length ? { more: true, overflowing: false } : undefined),
        showOlder: () => {
          shown += 1;
        },
      },
      { id: "local", list: async () => [], showOlder: vi.fn() },
    ],
    undefined,
    onNew,
  );
  expect(controller.getSnapshot()).toMatchObject({ older: null, clearable: false });
  await controller.refresh();
  expect(controller.getSnapshot().older).toEqual({ more: true, overflowing: false });
  expect(await controller.showOlder()).toBe(1);
  expect(controller.getSnapshot().items.map(({ id }) => id)).toEqual(["c", "b"]);
  // A really new one is still announced while older ones are left out.
  all.unshift(news("d", 4));
  await controller.refresh();
  expect(onNew.mock.calls.map(([item]) => item.id)).toEqual(["d"]);
  expect(await controller.showOlder()).toBe(1);
  expect(await controller.showOlder()).toBe(1);
  expect(controller.getSnapshot().older).toBeNull();
  expect(onNew).toHaveBeenCalledOnce();
  expect(await controller.showOlder()).toBe(0);
});

it("offers for clearing only what was read on this device, then lists again (sst-7d21)", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 10, 30) });
  onTestFinished(() => void vi.useRealTimers());
  const storage = memory();
  let items = [news("read", 1), news("undone", 2), news("claimed", 3, true), news("unread", 4)];
  const find = vi.fn(async (isRead: (id: string) => boolean) => ({
    urls: items.map(({ id }) => id).filter(isRead),
    truncated: false,
  }));
  const clear = vi.fn(async (urls: readonly string[]) => {
    items = items.filter(({ id }) => !urls.includes(id));
    return { cleared: [...urls], kept: ["stuck"] };
  });
  const controller = createNotificationsController(
    [
      { id: "inbox", list: async () => items, cleaner: { find, clear } },
      { id: "local", list: async () => [] },
    ],
    undefined,
    undefined,
    createNotificationReadState("clear-old", storage),
  );
  expect(controller.getSnapshot().clearable).toBe(true);
  await controller.refresh();
  await controller.markRead("read");
  const undo = vi.fn();
  await controller.markAllRead(undo, ["undone"]);
  await undo.mock.calls[0]?.[0].undo(new AbortController().signal);
  const { signal } = new AbortController();
  // "claimed" is marked read by its source, which its sender may control.
  const found = await controller.findOld(signal);
  expect(found).toEqual([{ source: "inbox", urls: ["read"], truncated: false }]);
  expect(await controller.clearOld([...found, { source: "gone", urls: ["x"] }], signal)).toEqual({
    cleared: 1,
    kept: 1,
  });
  await vi.waitFor(() =>
    expect(controller.getSnapshot().items.map(({ id }) => id)).not.toContain("read"),
  );
  expect(await controller.findOld(signal)).toEqual([]);
});

describe("clearing on a device that has read nothing", () => {
  const day = 86_400_000;
  const aged = (id: string, days: number): SuiteNotification => ({
    ...news(id, 1),
    createdAt: new Date(Date.now() - days * day),
  });
  /** An inbox of which the tray lists `page` at first, and that can delete ids starting "old". */
  function inbox(items: SuiteNotification[], page = 50, more = items.length > page) {
    let shown = page;
    let held = items;
    const find = vi.fn(async (accepts: (id: string) => boolean) => ({
      urls: held.map(({ id }) => id).filter((id) => id.startsWith("old") && accepts(id)),
      truncated: false,
    }));
    return {
      find,
      id: "inbox",
      list: vi.fn(async () => held.slice(0, shown)),
      older: () => (more && shown < held.length ? { more: true, overflowing: false } : undefined),
      showOlder: () => {
        shown += page;
      },
      cleaner: {
        find,
        clear: async (urls: readonly string[]) => {
          held = held.filter(({ id }) => !urls.includes(id));
          return { cleared: [...urls], kept: [] };
        },
      },
    };
  }
  const { signal } = new AbortController();

  // It used to find nothing, although the tray said to clear old notifications.
  it("finds the old ones in the list, however far down, and says which they are", async () => {
    const source = inbox(
      [
        aged("new", 1),
        aged("old-young", 80),
        aged("old-a", 91),
        aged("share", 95),
        aged("old-b", 99),
      ],
      2,
    );
    const controller = createNotificationsController([
      source,
      { id: "local", list: async () => [aged("old-local", 200)] },
    ]);
    await controller.refresh();
    const found = await controller.findOld(signal);
    expect(found).toEqual([
      {
        source: "inbox",
        urls: ["old-a", "old-b"],
        truncated: false,
        unread: [
          expect.objectContaining({ id: "old-a" }),
          expect.objectContaining({ id: "old-b" }),
        ],
      },
    ]);
    expect(await controller.clearOld(found, signal)).toEqual({ cleared: 2, kept: 0 });
    expect(await controller.findOld(signal)).toEqual([]);
  });

  it("offers what was read here first, and says there may be more", async () => {
    const source = inbox([aged("old-read", 100), aged("old-unread", 101)]);
    const controller = createNotificationsController([source]);
    await controller.refresh();
    await controller.markRead("old-read");
    const first = await controller.findOld(signal);
    expect(first).toEqual([{ source: "inbox", urls: ["old-read"], truncated: true }]);
    await controller.clearOld(first, signal);
    expect(await controller.findOld(signal)).toMatchObject([{ urls: ["old-unread"] }]);
  });

  it("never offers one the tray doesn't list, such as a dismissed one", async () => {
    const source = inbox([aged("old-gone", 100), aged("old-kept", 100)]);
    source.find.mockResolvedValue({ urls: ["old-gone", "old-kept", "old-other"], truncated: true });
    const controller = createNotificationsController([source]);
    await controller.refresh();
    controller.dismiss("old-gone");
    source.find.mockResolvedValueOnce({ urls: [], truncated: true });
    expect(await controller.findOld(signal)).toMatchObject([
      { urls: ["old-kept"], truncated: true, unread: [{ id: "old-kept" }] },
    ]);
  });

  it("looks through so many pages at a time", async () => {
    const recent = Array.from({ length: OLD_PAGES + 1 }, (_, index) => aged(`new-${index}`, 1));
    const controller = createNotificationsController([inbox([...recent, aged("old", 100)], 1)]);
    await controller.refresh();
    expect(await controller.findOld(signal)).toEqual([
      { source: "inbox", urls: [], truncated: true, unread: [] },
    ]);
    expect(await controller.findOld(signal)).toMatchObject([{ urls: ["old"], truncated: false }]);
  });

  it("stops when the list can't be loaded, or the question is closed", async () => {
    const source = inbox([aged("new", 1), aged("old", 100)], 1);
    const controller = createNotificationsController([source]);
    await controller.refresh();
    source.list.mockRejectedValueOnce(new Error("offline"));
    await expect(controller.findOld(signal)).rejects.toThrow("Couldn't load");
    const closed = createNotificationsController([inbox([aged("new", 1), aged("old", 100)], 1)]);
    await closed.refresh();
    await expect(closed.findOld(AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });
  });
});

it("keeps a dismissal while its source leaves older notifications out", async () => {
  // Each reload lists only the newest page, and two such listings used to bring it back.
  const storage = memory();
  const all = Array.from({ length: 80 }, (_, index) => news(`n${index}`, 80 - index));
  const load = async () => {
    let shown = 50;
    const controller = createNotificationsController(
      [
        {
          id: "inbox",
          list: async () => all.slice(0, shown),
          older: () => (shown < all.length ? { more: true, overflowing: false } : undefined),
          showOlder: () => {
            shown += 50;
          },
        },
      ],
      undefined,
      undefined,
      undefined,
      createNotificationDismissals("paged", storage),
    );
    await controller.refresh();
    return controller;
  };
  const first = await load();
  await first.showOlder();
  first.dismiss("n70");
  const second = await load();
  await second.refresh();
  await second.refresh();
  await second.showOlder();
  expect(second.getSnapshot().items).toHaveLength(79);
  // Once everything is listed, one that is gone is forgotten as before.
  all.splice(70, 1);
  await second.refresh();
  await second.refresh();
  expect(createNotificationDismissals("paged", storage).load().size).toBe(0);
});
