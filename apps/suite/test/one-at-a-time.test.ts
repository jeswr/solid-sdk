// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";
import { oneAtATime } from "../src/lib/one-at-a-time";

it("runs once more after a run for everything asked during it, and again after a failure", async () => {
  const runs: PromiseWithResolvers<void>[] = [];
  const task = vi.fn(() => {
    const run = Promise.withResolvers<void>();
    runs.push(run);
    return run.promise;
  });
  const ask = oneAtATime(task);
  const all = ask();
  void ask();
  void ask();
  expect(task).toHaveBeenCalledTimes(1);
  runs[0]?.resolve();
  await vi.waitFor(() => expect(task).toHaveBeenCalledTimes(2));
  runs[1]?.resolve();
  await all;
  expect(task).toHaveBeenCalledTimes(2);
  const failing = ask();
  runs[2]?.reject(new Error("no"));
  await expect(failing).rejects.toThrow("no");
  void ask();
  expect(task).toHaveBeenCalledTimes(4);
});
