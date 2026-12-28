// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { THERE_FOR_MS, watchAttention } from "../src/apps/sheets/lib/attention";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("counts a person as there for two minutes after they last touched the screen", () => {
  vi.useFakeTimers();
  const attention = watchAttention();
  expect(attention.present()).toBe(true);
  vi.advanceTimersByTime(THERE_FOR_MS);
  expect(attention.present()).toBe(false);
  window.dispatchEvent(new Event("keydown"));
  expect(attention.present()).toBe(true);
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  expect(attention.present()).toBe(false);
  online.mockRestore();
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
  expect(attention.present()).toBe(false);
  vi.restoreAllMocks();
  attention.stop();
  vi.advanceTimersByTime(THERE_FOR_MS);
  window.dispatchEvent(new Event("keydown"));
  expect(attention.present()).toBe(false);
});
