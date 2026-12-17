// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { afterEach, describe, expect, it, vi } from "vitest";
import { DelayedDeletes, SETTLE_ROUNDS } from "../../src/apps/tasks/state/delayed-delete";

afterEach(() => vi.useRealTimers());
describe("delayed delete", () => {
  it("hides immediately and waits for toast expiry, including a paused toast", () => {
    vi.useFakeTimers();
    const queue = new DelayedDeletes();
    const hide = vi.fn();
    const commit = vi.fn();
    expect(queue.schedule("a", hide, commit, vi.fn())).toBe(true);
    expect(queue.schedule("a", hide, commit, vi.fn())).toBe(false);
    expect(hide).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(8000);
    expect(commit).not.toHaveBeenCalled();
    // Hover, interaction and document hiding can keep Sonner's Undo visible indefinitely.
    vi.advanceTimersByTime(60_000);
    expect(commit).not.toHaveBeenCalled();
    queue.finish("a");
    expect(commit).toHaveBeenCalledOnce();
    queue.finish("a");
    queue.flush();
    expect(commit).toHaveBeenCalledOnce();
    expect(queue.undo("a")).toBe(false);
  });
  it("can still Undo while the toast is paused past its original deadline", () => {
    vi.useFakeTimers();
    const queue = new DelayedDeletes();
    const commit = vi.fn();
    const restore = vi.fn();
    queue.schedule("a", vi.fn(), commit, restore);
    vi.advanceTimersByTime(60_000);
    expect(queue.undo("a")).toBe(true);
    queue.finish("a");
    expect(commit).not.toHaveBeenCalled();
    expect(restore).toHaveBeenCalledOnce();
  });
  it("Undo cancels and restores; dismissal and pagehide flush only pending resources", () => {
    vi.useFakeTimers();
    const queue = new DelayedDeletes();
    const commit = vi.fn();
    const restore = vi.fn();
    queue.schedule("a", vi.fn(), commit, restore);
    expect(queue.undo("a")).toBe(true);
    vi.runAllTimers();
    expect(restore).toHaveBeenCalledOnce();
    expect(commit).not.toHaveBeenCalled();
    queue.schedule("a", vi.fn(), commit, restore);
    queue.schedule("b", vi.fn(), commit, restore);
    queue.finish("a");
    queue.flush();
    vi.runAllTimers();
    expect(commit).toHaveBeenCalledTimes(2);
  });
});

it("completion visuals finish at 400ms, flush on teardown, and skip waiting for reduced motion", async () => {
  const { completionVisuals } = await import("../../src/apps/tasks/state/completion-visuals");
  const { frameCache } = await import("./tasks-frame-fixtures");
  const { cache } = await frameCache();
  const visuals = completionVisuals(cache);
  expect(completionVisuals(cache)).toBe(visuals);
  vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
  vi.useFakeTimers();
  const listener = vi.fn();
  const unsubscribe = visuals.subscribe(listener);
  const settled = vi.fn();
  const waiting = visuals.wait("a").then(settled);
  expect(visuals.getSnapshot().has("a")).toBe(true);
  await vi.advanceTimersByTimeAsync(399);
  expect(settled).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  await waiting;
  expect(settled).toHaveBeenCalledOnce();
  expect(visuals.getSnapshot().size).toBe(0);
  const flushing = visuals.wait("b");
  visuals.flush();
  await flushing;
  expect(visuals.getSnapshot().size).toBe(0);
  expect(listener).toHaveBeenCalledTimes(4);
  unsubscribe();
  vi.stubGlobal("window", { matchMedia: () => ({ matches: true }) });
  await visuals.wait("c");
  expect(visuals.getSnapshot().size).toBe(0);
  vi.unstubAllGlobals();
  await visuals.wait("d");
  expect(visuals.getSnapshot().size).toBe(0);
});

it("settles every pending delete and waits for its write, failed or not", async () => {
  const queue = new DelayedDeletes();
  let landed = false;
  queue.schedule(
    "a",
    vi.fn(),
    async () => {
      await Promise.resolve();
      landed = true;
      return true;
    },
    vi.fn(),
  );
  queue.schedule("b", vi.fn(), () => Promise.reject(new Error("offline")), vi.fn());
  queue.schedule("c", vi.fn(), vi.fn(), vi.fn());
  // sst-c3af: a failed write (b) or one that reports no deletion (c) is not finished.
  expect(await queue.settle()).toBe(false);
  expect(landed).toBe(true);
  expect(queue.undo("a")).toBe(false);
  expect(await queue.settle()).toBe(true);
  await queue.finish("a");
});

it("settle reports a delete that resolved without deleting as unfinished", async () => {
  for (const outcome of [undefined, false]) {
    const queue = new DelayedDeletes();
    queue.schedule("a", vi.fn(), async () => outcome, vi.fn());
    expect(await queue.settle()).toBe(false);
  }
  const queue = new DelayedDeletes();
  queue.schedule("a", vi.fn(), () => true, vi.fn());
  expect(await queue.settle()).toBe(true);
});

it("settle also waits for flushed writes and for deletes scheduled while it waits", async () => {
  const queue = new DelayedDeletes();
  const order: string[] = [];
  let land!: () => void;
  queue.schedule(
    "a",
    vi.fn(),
    () =>
      new Promise<boolean>((resolve) => {
        land = () => {
          order.push("a");
          // A delete confirmed during the wait commits in the same settle.
          queue.schedule(
            "b",
            vi.fn(),
            () => {
              order.push("b");
              return true;
            },
            vi.fn(),
          );
          resolve(true);
        };
      }),
    vi.fn(),
  );
  // Already committed (pagehide, toast expiry) but not landed: settle still waits for it.
  queue.flush();
  let done: boolean | undefined;
  const settling = queue.settle().then((value) => {
    done = value;
  });
  await Promise.resolve();
  expect(done).toBeUndefined();
  land();
  await settling;
  expect(done).toBe(true);
  expect(order).toEqual(["a", "b"]);
});

it("settle gives up, reporting false, on deletes that keep being scheduled", async () => {
  const queue = new DelayedDeletes();
  let next = 0;
  const again = (): void => {
    queue.schedule(String(++next), vi.fn(), again, vi.fn());
  };
  again();
  expect(await queue.settle()).toBe(false);
  expect(next).toBe(SETTLE_ROUNDS + 1);
});
