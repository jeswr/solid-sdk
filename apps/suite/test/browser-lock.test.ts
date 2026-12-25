// AUTHORED-BY GPT-6.3 Astra
import { afterEach, expect, it, vi } from "vitest";
import { withBrowserLock } from "../src/lib/browser-lock";

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each([
  true,
  false,
])("gives successive callers a turn after a failed save with Web Locks available %s", async (available) => {
  if (!available) vi.stubGlobal("navigator", {});
  const started: string[] = [];
  const ready = Promise.withResolvers<void>();
  const first = withBrowserLock("one", async () => {
    started.push("first");
    return ready.promise;
  });
  const next = withBrowserLock("one", async () => {
    started.push("next");
    return "finished";
  });
  await withBrowserLock("two", async () => {
    started.push("independent");
  });
  expect(started).toEqual(["first", "independent"]);
  ready.reject(new Error("Try again"));
  await expect(first).rejects.toThrow("Try again");
  expect(await next).toBe("finished");
  expect(started).toEqual(["first", "independent", "next"]);
  expect(await withBrowserLock("one", async () => 3)).toBe(3);
});
