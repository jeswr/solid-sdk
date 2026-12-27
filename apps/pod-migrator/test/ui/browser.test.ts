// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { deadline, prepareBrowser } from "../../src/browser.js";
import { browserHistory } from "./history-fake.js";

const original = Object.getOwnPropertyDescriptor(AbortSignal, "any");
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (original) Object.defineProperty(AbortSignal, "any", original);
  else Reflect.deleteProperty(AbortSignal, "any");
});
it("provides abort propagation to the sign-in libraries on a browser missing AbortSignal.any", () => {
  browserHistory();
  vi.stubGlobal("crypto", { randomUUID: vi.fn(), subtle: {} });
  Object.defineProperty(AbortSignal, "any", { value: undefined, configurable: true });
  expect(prepareBrowser()).toBe(true);
  const a = new AbortController(),
    b = new AbortController();
  const remove = vi.spyOn(a.signal, "removeEventListener");
  const combined = AbortSignal.any([a.signal, b.signal, a.signal]);
  const nested = AbortSignal.any([combined]);
  expect(combined.aborted).toBe(false);
  const reason = new Error("account changed");
  b.abort(reason);
  a.abort("later");
  expect(remove).toHaveBeenCalledExactlyOnceWith("abort", expect.any(Function));
  expect(combined.reason).toBe(reason);
  expect(nested.reason).toBe(reason);
  expect(AbortSignal.any([a.signal, b.signal]).reason).toBe("later");
  expect(AbortSignal.any([]).aborted).toBe(false);
  const installed = AbortSignal.any;
  expect(prepareBrowser()).toBe(true);
  expect(AbortSignal.any).toBe(installed);
});
it("reports missing mandatory features before an account can be connected", () => {
  browserHistory();
  vi.stubGlobal("indexedDB", undefined);
  expect(prepareBrowser()).toBe(false);
});
it("cancels an expiring account check and clears the timer and parent listener when it finishes", () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const remove = vi.spyOn(controller.signal, "removeEventListener");
  const cancelled = deadline(100, controller.signal);
  controller.abort("stopped");
  expect(cancelled.signal.reason).toBe("stopped");
  cancelled.dispose();
  expect(remove).toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
  const already = deadline(100, controller.signal);
  expect(already.signal.reason).toBe("stopped");
  already.dispose();
  const pending = deadline(100);
  vi.advanceTimersByTime(100);
  expect(pending.signal.reason.name).toBe("TimeoutError");
  pending.dispose();
});
