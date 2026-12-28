// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLooks } from "./looks.js";

afterEach(() => {
  vi.useRealTimers();
});

/** Lets everything that waits on something already settled run. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

function setUp(maxWaitMs = 1000) {
  let made = 0;
  const looks = createLooks(() => ++made, maxWaitMs);
  /** Joins, and tells what became of it without waiting. */
  const join = (key: string) => {
    const state: { reads?: number; leave: () => void } = { leave: () => {} };
    void looks.join(key).then((joined) => {
      state.reads = joined.reads;
      state.leave = joined.leave;
    });
    return state;
  };
  return { join };
}

describe("looks", () => {
  it("gives a check on its own a new look at once", async () => {
    const { join } = setUp();
    const first = join("a");
    await settle();
    expect(first.reads).toBe(1);
    first.leave();
    const second = join("a");
    await settle();
    expect(second.reads).toBe(2);
  });

  it("shares a look between checks asked for in the same step", async () => {
    const { join } = setUp();
    const all = [join("a"), join("b"), join("c")];
    await settle();
    expect(all.map(({ reads }) => reads)).toEqual([1, 1, 1]);
  });

  it("never lets a check into a look that may have read something", async () => {
    const { join } = setUp();
    const first = join("a");
    await settle();
    const late = [join("b"), join("c")];
    await settle();
    expect(late.map(({ reads }) => reads)).toEqual([undefined, undefined]);
    first.leave();
    await settle();
    expect(late.map(({ reads }) => reads)).toEqual([2, 2]);
    // The look they waited for has begun, so the next one is new again.
    const later = join("d");
    await settle();
    expect(later.reads).toBeUndefined();
    late[0]?.leave();
    await settle();
    expect(later.reads).toBeUndefined();
    late[1]?.leave();
    await settle();
    expect(later.reads).toBe(3);
  });

  it("counts a check that leaves twice once", async () => {
    const { join } = setUp();
    const [first, second] = [join("a"), join("b")];
    await settle();
    const late = join("c");
    await settle();
    first.leave();
    first.leave();
    await settle();
    expect(late.reads).toBeUndefined();
    second.leave();
    await settle();
    expect(late.reads).toBe(2);
  });

  it("gives two checks of the same thing a look each", async () => {
    const { join } = setUp();
    const [first, second] = [join("a"), join("a")];
    await settle();
    expect(first.reads).toBe(1);
    expect(second.reads).toBe(2);
    // Leaving the second does not end the look that the first is in.
    second.leave();
    const late = join("b");
    await settle();
    expect(late.reads).toBeUndefined();
  });

  it("stops waiting for a look that does not end", async () => {
    vi.useFakeTimers();
    const { join } = setUp(1000);
    const stuck = join("stuck");
    await settle();
    const [a, b] = [join("a"), join("b")];
    await vi.advanceTimersByTimeAsync(999);
    expect(a.reads).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    // Each on its own: neither has the look the stuck one is in, or the one after it.
    expect(new Set([stuck.reads, a.reads, b.reads]).size).toBe(3);
    // When the stuck one ends, nobody is waiting, and the next check starts at once.
    stuck.leave();
    const next = join("c");
    await settle();
    expect(next.reads).toBeDefined();
  });
});
