// AUTHORED-BY Claude Opus 5.6
import type { InvalidationWatch, WatchInvalidationsOptions } from "@jeswr/pod-notifications";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LIVE_MIN_GAP_MS, liveUpdatesAllowed, watchLive } from "../src/lib/live-watch";

const storageUrl = "https://pod.example/alice/";
const inbox = `${storageUrl}inbox/`;
const close = vi.fn(async () => {});
const watch = vi.fn<(options: WatchInvalidationsOptions) => InvalidationWatch>();
const onChange = vi.fn();
const options = () => {
  const [call] = watch.mock.calls[0] ?? [];
  if (!call) throw new Error("Nothing is watched");
  return call;
};
const hint = (object: string, type: "Update" | "Add" = "Update") =>
  options().onInvalidate({ type, object } as Parameters<
    WatchInvalidationsOptions["onInvalidate"]
  >[0]);
const start = (topic: () => Promise<string | null | undefined> = async () => inbox) =>
  watchLive({
    storageUrl,
    fetch: vi.fn(),
    topic,
    onChange,
    load: async () => ({ watchInvalidations: watch }),
  });
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  watch.mockReturnValue({ close, ready: Promise.resolve() } as unknown as InvalidationWatch);
});
afterEach(() => vi.useRealTimers());

it("is on unless a capability turns it off", () => {
  expect(liveUpdatesAllowed({})).toBe(true);
  expect(liveUpdatesAllowed({ liveUpdates: true })).toBe(true);
  expect(liveUpdatesAllowed({ liveUpdates: false })).toBe(false);
});

it("watches the topic by push alone, on the storage's own server", async () => {
  start();
  await settle();
  expect(options()).toMatchObject({
    storage: storageUrl,
    topics: [inbox],
    push: true,
    pollIntervalMs: 0,
  });
  expect(options().scope?.("https://pod.example/.notifications/ws")).toBe(true);
  expect(options().scope?.("https://evil.example/.notifications/ws")).toBe(false);
});

it("answers a burst once, later ones at a distance, and a reconnection", async () => {
  start();
  await settle();
  hint(inbox); // Connected: the caller has just read the inbox.
  await vi.advanceTimersByTimeAsync(LIVE_MIN_GAP_MS * 2);
  expect(onChange).not.toHaveBeenCalled();
  hint(`${inbox}one`, "Add");
  hint(inbox);
  await vi.advanceTimersByTimeAsync(300);
  expect(onChange).toHaveBeenCalledTimes(1);
  // Someone who keeps writing to the inbox can't make every open tab read it all the time.
  for (let second = 0; second < 14; second++) {
    hint(inbox);
    await vi.advanceTimersByTimeAsync(1_000);
  }
  expect(onChange).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(onChange).toHaveBeenCalledTimes(2);
});

it("counts a first hint about something else as a change, and ignores one outside the storage", async () => {
  start();
  await settle();
  hint("https://pod.example/bob/inbox/");
  await vi.advanceTimersByTimeAsync(LIVE_MIN_GAP_MS);
  expect(onChange).not.toHaveBeenCalled();
  hint(`${inbox}one`, "Add");
  await vi.advanceTimersByTimeAsync(LIVE_MIN_GAP_MS);
  expect(onChange).toHaveBeenCalledOnce();
});

it("stops for good on sign-out or an account switch, whatever it was waiting for", async () => {
  const stop = start();
  await settle();
  hint(inbox);
  hint(inbox);
  stop();
  hint(inbox);
  await vi.advanceTimersByTimeAsync(LIVE_MIN_GAP_MS * 2);
  expect(onChange).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
  // Before the topic is known, and before the client is loaded.
  watch.mockClear();
  start()();
  await settle();
  expect(watch).not.toHaveBeenCalled();
  let load: (value: { watchInvalidations: typeof watch }) => void = () => {};
  const early = watchLive({
    storageUrl,
    fetch: vi.fn(),
    topic: async () => inbox,
    onChange,
    load: () =>
      new Promise((resolve) => {
        load = resolve;
      }),
  });
  await settle();
  early();
  load({ watchInvalidations: watch });
  await settle();
  expect(watch).not.toHaveBeenCalled();
});

it.each([
  ["no topic", async () => null],
  ["a topic outside the storage", async () => "https://elsewhere.example/inbox/"],
  ["a topic that can't be found", async () => Promise.reject(new Error("offline"))],
])("watches nothing for %s", async (_name, topic) => {
  start(topic)();
  start(topic);
  await settle();
  expect(watch).not.toHaveBeenCalled();
});

it("is quiet about a server without live updates, also when closing fails", async () => {
  close.mockRejectedValueOnce(new Error("gone"));
  watch.mockReturnValue({
    close,
    ready: Promise.reject(new Error("No notification service")),
  } as unknown as InvalidationWatch);
  const stop = start();
  await settle();
  stop();
  await settle();
  expect(onChange).not.toHaveBeenCalled();
});

it("falls back quietly with the real client when the server has no notification service", async () => {
  vi.useRealTimers();
  const fetch = vi.fn(async () => new Response("", { status: 404 }));
  const stop = watchLive({ storageUrl, fetch, topic: async () => inbox, onChange });
  await vi.waitFor(() => expect(fetch).toHaveBeenCalled(), { timeout: 5_000 });
  await new Promise((resolve) => setTimeout(resolve, 50));
  stop();
  expect(onChange).not.toHaveBeenCalled();
});
