// AUTHORED-BY Claude Opus 5.5
import { afterEach, expect, it, vi } from "vitest";
import { bounded, ShareTimeoutError } from "../src/shell/share/bounded";

afterEach(() => vi.useRealTimers());

it("resolves with the task's result and detaches from the cancel signal", async () => {
  const cancel = new AbortController();
  let seen: AbortSignal | undefined;
  await expect(
    bounded(
      async (signal) => {
        seen = signal;
        return 7;
      },
      1000,
      "Test",
      cancel.signal,
    ),
  ).resolves.toBe(7);
  cancel.abort();
  expect(seen?.aborted).toBe(false);
});

it("aborts the task and rejects with a timeout error when the task hangs", async () => {
  vi.useFakeTimers();
  let seen: AbortSignal | undefined;
  const pending = bounded(
    (signal) => {
      seen = signal;
      return new Promise<never>(() => {});
    },
    50,
    "Test write",
  );
  const outcome = expect(pending).rejects.toThrow(ShareTimeoutError);
  await vi.advanceTimersByTimeAsync(50);
  await outcome;
  expect(seen?.aborted).toBe(true);
  await expect(pending).rejects.toThrow("Test write timed out");
});

it("passes a cancel signal on, aborting the task already when it was cancelled", async () => {
  const cancelled = new AbortController();
  cancelled.abort();
  await expect(
    bounded(async (signal) => signal.aborted, 1000, "Test", cancelled.signal),
  ).resolves.toBe(true);
  const later = new AbortController();
  const pending = bounded(
    (signal) =>
      new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
    1000,
    "Test",
    later.signal,
  );
  later.abort();
  await expect(pending).rejects.toBeDefined();
});
