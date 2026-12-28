// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { watchInvalidations } from "@jeswr/pod-notifications";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  LOOK_EVERY_MS,
  QUIET_AFTER_MS,
  QUIET_EVERY_MS,
  watchLive,
} from "../src/lib/session/watch-live";

vi.mock("@jeswr/pod-notifications", () => ({ watchInvalidations: vi.fn() }));
const watched = vi.mocked(watchInvalidations);
const close = vi.fn(async () => {});
const topic = "https://pod.example/bea/sheets/one/collab/";
function session(mode: "demo" | "solid") {
  let tell: (url: string) => void = () => {};
  const stop = vi.fn();
  const subscribe = (listener: (url: string) => void) => {
    tell = listener;
    return stop;
  };
  return { value: { mode, fetch: vi.fn(), subscribe }, stop, tell: (url: string) => tell(url) };
}
beforeEach(() => {
  vi.clearAllMocks();
  watched.mockReturnValue({ ready: Promise.resolve(), close });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("tells of changes this device makes to what is open, and to nothing else", () => {
  const { value, stop, tell } = session("demo");
  const changed = vi.fn();
  const end = watchLive(value, topic, changed);
  for (const url of [topic, `${topic}1`, "https://pod.example/bea/sheets/one/", `${topic}1`])
    tell(url);
  expect(changed.mock.calls.flat()).toEqual([topic, `${topic}1`, `${topic}1`]);
  // A file has nothing inside it: one with a longer name is another file.
  const file = vi.fn();
  watchLive(value, "https://pod.example/a.ttl", file);
  tell("https://pod.example/a.ttl.acl");
  expect(file).not.toHaveBeenCalled();
  end();
  expect(stop).toHaveBeenCalled();
  expect(watched).not.toHaveBeenCalled();
});
it("asks the pod to tell of what others save, sending the account to its server alone", async () => {
  const { value } = session("solid");
  const changed = vi.fn();
  watched.mockReturnValue({ ready: Promise.reject(new Error("no")), close });
  const end = watchLive(value, topic, changed);
  const options = watched.mock.calls[0]?.[0];
  expect(options).toMatchObject({ topics: [topic] });
  expect(options?.scope("https://pod.example/.notifications/")).toBe(true);
  expect(options?.scope("https://elsewhere.example/.notifications/")).toBe(false);
  options?.onInvalidate({ type: "Add", object: `${topic}2` });
  expect(changed).toHaveBeenCalledWith(`${topic}2`);
  close.mockRejectedValueOnce(new Error("gone"));
  end();
  expect(close).toHaveBeenCalled();
});

/** Community Solid Server takes subscriptions for every pod at one address of the server. */
async function refusing() {
  const { value } = session("solid");
  value.fetch.mockResolvedValue(new Response(null, { status: 401 }));
  const end = watchLive(value, topic, vi.fn());
  const ask = watched.mock.calls[0]?.[0].fetch as typeof fetch;
  return { value, end, ask };
}
it("looks for changes every few seconds when the server refuses to tell of them", async () => {
  const { value, end, ask } = await refusing();
  await ask(topic);
  expect(watched).toHaveBeenCalledTimes(1);
  await ask("https://pod.example/.notifications/", { method: "POST" });
  expect(close).toHaveBeenCalledTimes(1);
  expect(watched).toHaveBeenCalledTimes(2);
  expect(watched.mock.calls[1]?.[0]).toMatchObject({
    push: false,
    fetch: value.fetch,
    pollIntervalMs: LOOK_EVERY_MS,
  });
  // A second refusal, already on its way, starts nothing more.
  await ask("https://pod.example/.notifications/", { method: "POST" });
  expect(watched).toHaveBeenCalledTimes(2);
  end();
  expect(close).toHaveBeenCalledTimes(2);
});
it("starts nothing when the refusal comes after the page has been closed", async () => {
  const { end, ask } = await refusing();
  close.mockRejectedValueOnce(new Error("gone"));
  end();
  await ask("https://pod.example/.notifications/", { method: "POST" });
  expect(watched).toHaveBeenCalledTimes(1);
});
it("does not look while the page is in the background, and does as soon as it is shown", async () => {
  vi.useFakeTimers();
  const { ask } = await refusing();
  close.mockRejectedValueOnce(new Error("gone"));
  await ask("https://pod.example/.notifications/", { method: "POST" });
  const timers = watched.mock.calls[1]?.[0].timers;
  const look = vi.fn();
  timers?.setTimeout(look, LOOK_EVERY_MS);
  timers?.clearTimeout(timers.setTimeout(look, LOOK_EVERY_MS));
  vi.advanceTimersByTime(LOOK_EVERY_MS);
  expect(look).toHaveBeenCalledTimes(1);
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
  timers?.setTimeout(look, LOOK_EVERY_MS);
  timers?.clearTimeout(timers.setTimeout(look, LOOK_EVERY_MS));
  vi.advanceTimersByTime(10 * LOOK_EVERY_MS);
  expect(look).toHaveBeenCalledTimes(1);
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  document.dispatchEvent(new Event("visibilitychange"));
  expect(look).toHaveBeenCalledTimes(2);
  hidden.mockRestore();
});
it("looks less often once nothing has changed for a while, until something does", async () => {
  vi.useFakeTimers();
  const { ask } = await refusing();
  await ask("https://pod.example/.notifications/", { method: "POST" });
  const options = watched.mock.calls[1]?.[0];
  const look = vi.fn();
  vi.advanceTimersByTime(QUIET_AFTER_MS + 1);
  options?.timers?.setTimeout(look, LOOK_EVERY_MS);
  vi.advanceTimersByTime(QUIET_EVERY_MS - 1);
  expect(look).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(look).toHaveBeenCalledTimes(1);
  // Not a change that was seen: the pod doesn't say, so there may have been one.
  options?.onInvalidate({ type: "Update", object: topic });
  options?.timers?.clearTimeout(options.timers.setTimeout(look, LOOK_EVERY_MS));
  options?.timers?.setTimeout(look, LOOK_EVERY_MS);
  vi.advanceTimersByTime(LOOK_EVERY_MS);
  expect(look).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(QUIET_EVERY_MS - LOOK_EVERY_MS);
  expect(look).toHaveBeenCalledTimes(2);
  const seen = { type: "Create" as const, object: `${topic}3`, via: "poll" };
  options?.onInvalidate(seen);
  options?.timers?.setTimeout(look, LOOK_EVERY_MS);
  vi.advanceTimersByTime(LOOK_EVERY_MS);
  expect(look).toHaveBeenCalledTimes(3);
});
