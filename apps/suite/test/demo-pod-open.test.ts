// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";

const toast = vi.hoisted(() => vi.fn());
vi.mock("@jeswr/suite-ui", () => ({ toast: { error: toast } }));
vi.mock("../src/lib/demo-pod/browser", () => {
  throw Object.assign(new Error("Loading chunk 1 failed."), { name: "ChunkLoadError" });
});

import { getDemoPod, resetDemoPod } from "../src/lib/demo-pod/open";
import { toastFailure } from "../src/lib/load-failure";

// Apps read a TypeError as a lost network, and then show their saved copies and queue edits.
it("a demo pod whose code can't be loaded is offline", async () => {
  await expect(getDemoPod()).rejects.toThrow(TypeError);
  const error = await resetDemoPod().catch((cause: unknown) => cause);
  expect(error).toMatchObject({ message: "Demo pod is offline" });
  // The person is still told that a reload is what helps.
  toastFailure(error, "Please try again.");
  expect(toast).toHaveBeenCalledWith(expect.stringContaining("Reload the page"), expect.anything());
});
