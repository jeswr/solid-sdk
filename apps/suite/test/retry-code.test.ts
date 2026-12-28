// AUTHORED-BY Claude Opus 5.6
import { afterEach, expect, it, vi } from "vitest";
import { type CodeLoader, retryCode } from "../src/lib/retry-code";

afterEach(() => vi.unstubAllGlobals());
const failure = Object.assign(new Error("Loading chunk 7 failed."), { name: "ChunkLoadError" });

it("asks once more for code that didn't arrive", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  const load = vi.fn<CodeLoader["e"]>().mockRejectedValueOnce(failure).mockResolvedValue("code");
  const loader = { e: load };
  retryCode(loader, 0);
  await expect(loader.e(7)).resolves.toBe("code");
  expect(load.mock.calls).toEqual([[7], [7]]);
});

it("gives up after the second failure", async () => {
  vi.stubGlobal("navigator", { onLine: true });
  const load = vi.fn<CodeLoader["e"]>().mockRejectedValue(failure);
  const loader = { e: load };
  retryCode(loader, 0);
  await expect(loader.e(7)).rejects.toBe(failure);
  expect(load).toHaveBeenCalledTimes(2);
});

it("says so at once without a connection, and asks once for code that arrives", async () => {
  vi.stubGlobal("navigator", { onLine: false });
  const load = vi.fn<CodeLoader["e"]>().mockRejectedValueOnce(failure).mockResolvedValue("code");
  const loader = { e: load };
  retryCode(loader, 0);
  await expect(loader.e(7)).rejects.toBe(failure);
  await expect(loader.e(8)).resolves.toBe("code");
  expect(load).toHaveBeenCalledTimes(2);
  expect(() => retryCode(undefined)).not.toThrow();
});
