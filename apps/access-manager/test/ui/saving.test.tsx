// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { useOptimistic } from "../../src/ui/bits.jsx";

afterEach(() => {
  vi.useRealTimers();
});

it("does not let a previous success timer hide the next error", async () => {
  vi.useFakeTimers();
  const { result } = renderHook(useOptimistic);
  const change = {
    apply: vi.fn(),
    revert: vi.fn(),
    persist: vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("offline")),
  };
  await act(async () => {
    await result.current.run(change);
  });
  expect(result.current.state).toBe("saved");
  await act(async () => {
    await result.current.run(change);
  });
  expect(change.revert).toHaveBeenCalledTimes(1);
  act(() => {
    vi.advanceTimersByTime(2000);
  });
  expect(result.current).toMatchObject({ state: "error", error: "offline" });
});

it.each([
  true,
  false,
])("waits for concurrent saves and preserves failures (failed=%s)", async (failed) => {
  vi.useFakeTimers();
  const { result } = renderHook(useOptimistic);
  let finish = () => {};
  const slow = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const change = { apply: vi.fn(), revert: vi.fn(), persist: () => slow };
  await act(async () => {
    void result.current.run(change);
    await result.current.run({
      ...change,
      persist: async () => {
        if (failed) throw new Error("offline");
      },
    });
  });
  expect(result.current.state).toBe(failed ? "error" : "saving");
  await act(async () => finish());
  expect(result.current.state).toBe(failed ? "error" : "saved");
  act(() => {
    vi.advanceTimersByTime(2000);
  });
  expect(result.current.state).toBe(failed ? "error" : "idle");
});
