// AUTHORED-BY Claude Opus 5.5
import { afterEach, expect, it, vi } from "vitest";
import { DocumentPersistence, RECONNECT_STALE_MS } from "../src/apps/docs/editor/persistence";
import type { PodSession } from "../src/lib/session/pod-session";

const session = {
  webId: "https://pod.example/profile#me",
  storageUrl: "https://pod.example/",
  fetch: vi.fn(),
} as unknown as PodSession;
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("shares one in-flight reconnect between the retry timer, online event and poll merge (L2)", async () => {
  vi.useFakeTimers();
  const runs: (() => void)[] = [];
  const once = vi
    .spyOn(
      DocumentPersistence.prototype as unknown as { reconnectOnce: () => Promise<void> },
      "reconnectOnce",
    )
    .mockImplementation(() => new Promise<void>((resolve) => runs.push(resolve)));
  const runtime = new DocumentPersistence(session);
  const first = runtime.reconnect();
  const second = runtime.reconnect();
  expect(second).toBe(first);
  expect(once).toHaveBeenCalledTimes(1);
  runs.shift()?.();
  await first;
  // Settled: the next caller starts a fresh run.
  const third = runtime.reconnect();
  expect(third).not.toBe(first);
  expect(once).toHaveBeenCalledTimes(2);
  // A run pending past the stale bound is presumed hung and no longer shared.
  vi.advanceTimersByTime(RECONNECT_STALE_MS - 1);
  expect(runtime.reconnect()).toBe(third);
  vi.advanceTimersByTime(1);
  const fresh = runtime.reconnect();
  expect(fresh).not.toBe(third);
  expect(once).toHaveBeenCalledTimes(3);
  // The superseded run settling late does not clear the newer flight.
  runs.shift()?.();
  await third;
  expect(runtime.reconnect()).toBe(fresh);
  runs.shift()?.();
  await fresh;
  expect(once).toHaveBeenCalledTimes(3);
});
