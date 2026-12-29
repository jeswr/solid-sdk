// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  changeTouches,
  foldersOf,
  groupReloads,
  RELOAD_GAP_MS,
  reloadOnChange,
} from "../src/lib/pod-reloads";

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});
/** A reload that ends when told to. */
function held() {
  const ends: (() => void)[] = [];
  const reload = vi.fn(() => new Promise<void>((resolve) => ends.push(resolve)));
  return { reload, end: async () => ends.shift()?.() };
}

it("runs the first at once and joins a burst into one more", async () => {
  const { reload, end } = held();
  const reloads = groupReloads(reload);
  for (let change = 0; change < 1_000; change++) reloads.request();
  expect(reload).toHaveBeenCalledTimes(1);
  await end();
  reloads.request();
  expect(reload).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(RELOAD_GAP_MS);
  expect(reload).toHaveBeenCalledTimes(2);
  await end();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(reload).toHaveBeenCalledTimes(2);
  // Nothing is left over: the next change is read at once.
  reloads.request();
  expect(reload).toHaveBeenCalledTimes(3);
});
it("goes on after a reload that failed", async () => {
  const reload = vi.fn(async () => {
    throw new Error("Offline");
  });
  const reloads = groupReloads(reload);
  reloads.request();
  reloads.request();
  await vi.advanceTimersByTimeAsync(RELOAD_GAP_MS);
  expect(reload).toHaveBeenCalledTimes(2);
});
it("reloads nothing once stopped, whenever that is", async () => {
  const { reload, end } = held();
  const running = groupReloads(reload);
  running.request();
  running.request();
  running.stop();
  await end();
  await vi.advanceTimersByTimeAsync(10_000);
  running.request();
  const resting = groupReloads(async () => void reload());
  resting.request();
  resting.request();
  await vi.advanceTimersByTimeAsync(1);
  resting.stop();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(reload).toHaveBeenCalledTimes(2);
});
it("knows which changes matter to a folder", () => {
  const folders = ["https://pod.example/media/", "https://pod.example/films/"];
  expect(changeTouches("https://pod.example/media/one.ttl", folders)).toBe(true);
  expect(changeTouches("https://pod.example/films/", folders)).toBe(true);
  expect(changeTouches("https://pod.example/", folders)).toBe(true);
  expect(changeTouches("https://pod.example/media-old/", folders)).toBe(false);
  expect(changeTouches("https://pod.example/tasks/one.ttl", folders)).toBe(false);
  expect(changeTouches("https://pod.example/", [])).toBe(false);
});
it("follows an app's folders and wherever else its items came from", () => {
  const pod = "https://pod.example/";
  const items = [
    `${pod}media/one`,
    `${pod}films/seen.ttl#one`,
    `${pod}top.ttl`,
    "new:1",
    "https://other.example/media/1",
    pod,
  ];
  expect([...foldersOf(pod, ["media/", "integrations/"], items)]).toEqual([
    `${pod}media/`,
    `${pod}integrations/`,
    `${pod}films/`,
    `${pod}top.ttl`,
  ]);
  expect([...foldersOf(pod, ["media/"], [])]).toEqual([`${pod}media/`]);
});
it("reloads for the changes that are wanted, until it is stopped", async () => {
  const reload = vi.fn(async () => {});
  const heard = new Set<(url: string) => void>();
  const session = {
    subscribe(listener: (url: string) => void) {
      heard.add(listener);
      return () => heard.delete(listener);
    },
  };
  const change = (url: string) => {
    for (const listener of heard) listener(url);
  };
  const stop = reloadOnChange(session, reload, (url) => url.endsWith("yes"));
  change("no");
  expect(reload).not.toHaveBeenCalled();
  for (let i = 0; i < 20; i++) change("yes");
  await vi.advanceTimersByTimeAsync(10_000);
  expect(reload).toHaveBeenCalledTimes(2);
  change("yes");
  change("yes");
  stop();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(reload).toHaveBeenCalledTimes(3);
  expect(heard.size).toBe(0);
  reloadOnChange(session, reload);
  change("no");
  expect(reload).toHaveBeenCalledTimes(4);
});
