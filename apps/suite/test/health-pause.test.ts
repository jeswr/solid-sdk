// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { pause } from "../src/apps/health/lib/pause";

// An import almost stood still in a tab that wasn't on screen: browsers hold its timers back.
it("goes on without waiting for a timer", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
  try {
    await expect(pause()).resolves.toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
