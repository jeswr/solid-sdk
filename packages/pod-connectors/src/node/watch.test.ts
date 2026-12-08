// AUTHORED-BY Codex GPT-6.1-Sol
import { afterEach, expect, it, vi } from "vitest";
import { parseImportArgs } from "./cli.js";
import { httpStatus, isTransientCause, StateStoreError } from "./errors.js";
import { watchImports } from "./watch.js";

afterEach(() => vi.useRealTimers());
it("parses default/minimum watch intervals and rejects unsupported flags", () => {
  expect(parseImportArgs(["import", "vesync", "--watch"])).toMatchObject({ watch: 10 });
  expect(parseImportArgs(["import", "vesync", "--watch", "5", "--room", "Office"])).toMatchObject({
    watch: 5,
    room: "Office",
  });
  const slug = `vesync-${"a".repeat(64)}`;
  expect(parseImportArgs(["import", "vesync", "--room", `${slug}=Office`]).room).toEqual({
    [slug]: "Office",
  });
  for (const args of [
    ["import", "vesync", "--watch", "4"],
    ["import", "vesync", "--watch", "NaN"],
    ["import", "vesync", "--watch", "Infinity"],
    ["import", "vesync", "--watch", "1441"],
    ["import", "spotify", "--watch"],
    ["import", "vesync", "--watch", "--since"],
    ["import", "vesync", "--room"],
    ["import", "vesync", "--room", `${slug}=${"x".repeat(257)}`],
    ["import", "vesync", "--room", `${slug}= `],
    ["import", "vesync", "--room", `${slug}=`],
    ["import", "spotify", "--room", "Office"],
  ])
    expect(() => parseImportArgs(args)).toThrow();
});
it("runs until cancelled, backs off after errors, resets on success and removes timers", async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const run = vi
    .fn(async () => {})
    .mockRejectedValueOnce(new Error())
    .mockRejectedValueOnce(new Error());
  const errors = vi.fn();
  const pending = watchImports({
    run,
    minutes: 10,
    signal: controller.signal,
    retry: () => true,
    onError: errors,
    random: () => 0.5,
  });
  const check = expect(pending).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(0);
  expect(run).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(10 * 60000);
  expect(run).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(20 * 60000);
  expect(run).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(10 * 60000);
  expect(run).toHaveBeenCalledTimes(4);
  expect(errors).toHaveBeenCalledTimes(2);
  controller.abort();
  await check;
  expect(vi.getTimerCount()).toBe(0);
});
it("does not retry an authentication or checkpoint failure", async () => {
  const run = vi.fn(async () => {
    throw new Error("safe");
  });
  await expect(
    watchImports({ run, minutes: 5, retry: () => false, onError: () => {} }),
  ).rejects.toThrow("safe");
  expect(run).toHaveBeenCalledTimes(1);
});

// AUTHORED-BY Claude Fable 5.2
it.each([
  4,
  1441,
  Number.NaN,
])("refuses a %s minute watch interval before running", async (minutes) => {
  const run = vi.fn();
  await expect(watchImports({ minutes, run, onError: vi.fn(), retry: () => true })).rejects.toThrow(
    "Watch minutes must be between 5 and 1440.",
  );
  expect(run).not.toHaveBeenCalled();
});
it("jitters the retry delay with the platform random source by default", async () => {
  const controller = new AbortController();
  const delays: number[] = [];
  await expect(
    watchImports({
      minutes: 10,
      signal: controller.signal,
      run: async () => {
        throw new Error("transient");
      },
      onError: vi.fn(),
      retry: () => true,
      sleep: (async (milliseconds: number) => {
        delays.push(milliseconds);
        controller.abort(new Error("stopped"));
      }) as never,
    }),
  ).rejects.toThrow("stopped");
  expect(delays).toHaveLength(1);
  expect(delays[0]).toBeGreaterThanOrEqual(10 * 0.75 * 60000);
  expect(delays[0]).toBeLessThanOrEqual(10 * 1.25 * 60000);
});
it("classifies untyped values and typed checkpoint failures for retry", () => {
  expect(httpStatus(null)).toBeUndefined();
  expect(httpStatus("503")).toBeUndefined();
  expect(httpStatus({ status: 503 })).toBe(503);
  expect(isTransientCause(new StateStoreError("checkpoint busy", true))).toBe(true);
  expect(isTransientCause(new StateStoreError("checkpoint malformed", false))).toBe(false);
});
