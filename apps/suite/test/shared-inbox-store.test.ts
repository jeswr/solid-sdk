// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.5
// 504-F8: one inbox read per session, superseded reads aborted, change events filtered.
import type { SharedInboxRead } from "@jeswr/suite-sdk/shared";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";

const read = vi.hoisted(() => vi.fn());
vi.mock("@jeswr/suite-sdk/shared", async (original) => ({
  ...(await original<object>()),
  readSharedInbox: read,
}));

const blocked = vi.hoisted(() => ({ list: new Set<string>(), changed: new Set<() => void>() }));
vi.mock("../src/shell/notifications/blocked-senders", () => ({
  createBlockedSenders: () => async () => (webId: string) => blocked.list.has(webId),
}));
vi.mock("../src/lib/chat-blocked", async (original) => ({
  ...(await original<object>()),
  onBlockedListChange: (listener: () => void) => {
    blocked.changed.add(listener);
    return () => blocked.changed.delete(listener);
  },
}));

const inbox = vi.hoisted(() => ({ changed: new Set<() => void>() }));
vi.mock("../src/lib/shared/inbox-change", () => ({
  onInboxChange: (listener: () => void) => {
    inbox.changed.add(listener);
    return () => inbox.changed.delete(listener);
  },
}));

import { INBOX_REFRESH_MS, sharedInboxStore } from "../src/lib/shared/inbox-store";

const ROOT = "https://alice.example/";
const INBOX = `${ROOT}inbox/`;
const ok: SharedInboxRead = {
  status: "ok",
  inbox: INBOX,
  notifications: [],
  truncated: false,
  limit: 100,
};
let emit: (url: string) => void;
const detach = vi.fn();
function makeSession(extra: Partial<PodSession> = {}): PodSession {
  return {
    mode: "demo",
    webId: `${ROOT}profile/card#me`,
    displayName: "Alice",
    storageUrl: ROOT,
    fetch: vi.fn(async () => new Response(null)),
    subscribe: (listener: (url: string) => void) => {
      emit = listener;
      return detach;
    },
    reset: async () => {},
    ...extra,
  } as PodSession;
}

beforeEach(() => {
  vi.useFakeTimers();
  read.mockReset().mockResolvedValue(ok);
  detach.mockReset();
});
afterEach(() => vi.useRealTimers());

it("reads once per session for every listener and reuses a recent read", async () => {
  const session = makeSession();
  const store = sharedInboxStore(session);
  expect(sharedInboxStore(session)).toBe(store);
  const first = vi.fn();
  const stop = store.subscribe(first);
  const stopSecond = store.subscribe(vi.fn());
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(1);
  expect(store.getSnapshot()).toEqual(ok);
  expect(first).toHaveBeenCalledTimes(1);
  // Requests shares the settled read.
  expect(await store.current()).toEqual(ok);
  stop();
  expect(detach).not.toHaveBeenCalled();
  stopSecond();
  expect(detach).toHaveBeenCalledTimes(1);
  // A remount within the minute reuses the read; after it, reads again.
  store.subscribe(vi.fn())();
  expect(read).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(INBOX_REFRESH_MS);
  store.subscribe(vi.fn());
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(2);
  // A stale snapshot: current() reads again, and a read in flight is shared.
  vi.advanceTimersByTime(INBOX_REFRESH_MS);
  const [a, b] = [store.current(), store.current()];
  expect(await a).toBe(await b);
  expect(read).toHaveBeenCalledTimes(3);
});

it("aborts a superseded read and never publishes it, and reports failures as network", async () => {
  const publicFetch = vi.fn<typeof fetch>();
  const session = makeSession({ mode: "solid", publicFetch } as Partial<PodSession>);
  const store = sharedInboxStore(session);
  let signal!: AbortSignal;
  let finish!: (value: SharedInboxRead) => void;
  read.mockImplementationOnce((options: { signal: AbortSignal }) => {
    signal = options.signal;
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  const listener = vi.fn();
  store.subscribe(listener);
  const stale = read.mock.calls[0]?.[0];
  expect(stale.publicFetch).toBeTypeOf("function");
  read.mockRejectedValueOnce(new Error("offline"));
  const next = store.refresh();
  expect(signal.aborted).toBe(true);
  expect(await next).toEqual({ status: "failed", reason: "network" });
  finish(ok);
  await vi.runAllTimersAsync();
  expect(store.getSnapshot()).toEqual({ status: "failed", reason: "network" });
  expect(listener).toHaveBeenCalledTimes(1);
  // The transports carry the read's signal and refuse once it is aborted.
  const live = read.mock.calls[1]?.[0];
  await live.fetch(`${ROOT}profile/card`, {});
  expect(session.fetch).toHaveBeenCalledWith(`${ROOT}profile/card`, { signal: live.signal });
  const own = new AbortController();
  await live.publicFetch("https://id.example/", { signal: own.signal });
  const forwarded = publicFetch.mock.calls[0]?.[1];
  own.abort();
  expect(forwarded?.signal?.aborted).toBe(true);
  expect(() => stale.fetch(`${ROOT}x`)).toThrow();
});

it("never reuses a failed read as fresh", async () => {
  const store = sharedInboxStore(makeSession());
  read.mockRejectedValueOnce(new Error("offline"));
  store.subscribe(vi.fn())();
  await vi.runAllTimersAsync();
  expect(store.getSnapshot()).toEqual({ status: "failed", reason: "network" });
  // Within the minute, a remount and current() both read again instead of reusing the failure.
  expect(await store.current()).toEqual(ok);
  expect(read).toHaveBeenCalledTimes(2);
  read.mockRejectedValueOnce(new Error("offline"));
  await store.refresh();
  store.subscribe(vi.fn());
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(4);
  expect(store.getSnapshot()).toEqual(ok);
});

it("reloads for inbox and profile changes, throttles container revalidations, ignores the rest", async () => {
  const session = makeSession();
  const store = sharedInboxStore(session);
  store.subscribe(vi.fn());
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(1);
  for (const url of [`${ROOT}docs/a.ttl`, `${ROOT}docs/`, "https://other.example/"]) emit(url);
  // A focus revalidation of the storage root within the minute is ignored too.
  emit(ROOT);
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(1);
  // Inbox changes are debounced into one read.
  emit(`${INBOX}1.ttl`);
  emit(INBOX);
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(2);
  emit(`${ROOT}profile/card`);
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(3);
  vi.advanceTimersByTime(INBOX_REFRESH_MS);
  emit(ROOT);
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(4);
  // With no inbox known, a storage revalidation is the only container event that counts.
  read.mockResolvedValue({ status: "none" });
  await store.refresh();
  vi.advanceTimersByTime(INBOX_REFRESH_MS);
  emit(`${INBOX}2.ttl`);
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(5);
  emit(ROOT);
  await vi.runAllTimersAsync();
  expect(read).toHaveBeenCalledTimes(6);
});

it("leaves out what people blocked in Chat shared, and reads again when that list changes", async () => {
  const from = (actor?: string) => ({ url: `${INBOX}${actor}`, ...(actor ? { actor } : {}) });
  const [bob, eve] = ["https://bob.example/#me", "https://eve.example/#me"];
  read.mockResolvedValue({ ...ok, notifications: [from(bob), from(eve), from()] });
  const session = makeSession({ mode: "solid", publicFetch: vi.fn() } as Partial<PodSession>);
  const store = sharedInboxStore(session);
  blocked.list.add(eve);
  blocked.changed.clear();
  const stop = store.subscribe(vi.fn());
  await vi.runAllTimersAsync();
  expect(store.getSnapshot()).toEqual({ ...ok, notifications: [from(bob), from()] });
  blocked.list.clear();
  for (const listener of blocked.changed) listener();
  await vi.runAllTimersAsync();
  expect(store.getSnapshot()).toMatchObject({ notifications: [{}, { actor: eve }, {}] });
  stop();
  expect(blocked.changed.size).toBe(0);
});

// The bell went on offering notices for a minute after they were turned on somewhere else.
it("forgets a read, also one under way, when the inbox was turned on with nobody listening", async () => {
  const store = sharedInboxStore(makeSession());
  read.mockResolvedValue({ status: "none" });
  expect((await store.current()).status).toBe("none");
  read.mockResolvedValue(ok);
  expect((await store.current()).status).toBe("none");
  for (const listener of inbox.changed) listener();
  const started = store.current();
  for (const listener of inbox.changed) listener();
  expect((await store.current()).status).toBe("ok");
  await started;
  expect((await store.current()).status).toBe("ok");
});

// On a slow device the first read gave up while the demo was still being made, and Shared with me
// said that it couldn't reach the storage.
it("reads the demo once it has been made, or could not be", async () => {
  for (const settle of ["resolve", "reject"] as const) {
    read.mockClear();
    const making = Promise.withResolvers<void>();
    const store = sharedInboxStore(makeSession({ made: () => making.promise }));
    const reading = store.refresh();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(read).not.toHaveBeenCalled();
    making[settle]();
    expect(await reading).toEqual(ok);
    expect(read).toHaveBeenCalledTimes(1);
  }
});
