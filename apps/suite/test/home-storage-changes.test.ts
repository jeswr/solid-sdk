// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, it, vi } from "vitest";
import { onStorageChange } from "../src/apps/home/state/storage-changes";

const storageUrl = "https://pod.example/";
afterEach(() => vi.useRealTimers());

it("limits focus to one reading a minute, hears real changes at once and ignores the heartbeat", () => {
  vi.useFakeTimers();
  const listener = vi.fn();
  let report = (_url: string) => {};
  const stop = vi.fn();
  const detach = onStorageChange(
    {
      storageUrl,
      subscribe: (next) => {
        report = next;
        return stop;
      },
    },
    listener,
  );
  // The page has just read the pod.
  report(storageUrl);
  expect(listener).not.toHaveBeenCalled();
  report(`${storageUrl}notes/a.ttl`);
  report(`${storageUrl}notes/`);
  expect(listener).toHaveBeenCalledTimes(2);
  report(`${storageUrl}agent/control/heartbeat.ttl`);
  expect(listener).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(60_000);
  report(storageUrl);
  report(storageUrl);
  expect(listener).toHaveBeenCalledTimes(3);
  detach?.();
  expect(stop).toHaveBeenCalledOnce();
});

it("has nothing to hear from a session without change events", () => {
  expect(onStorageChange({ storageUrl }, vi.fn())).toBeUndefined();
});
