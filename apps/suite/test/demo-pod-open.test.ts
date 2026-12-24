// AUTHORED-BY Claude Opus 5.6
import { expect, it, vi } from "vitest";

vi.mock("../src/lib/demo-pod/browser", () => {
  throw Object.assign(new Error("Loading chunk 1 failed."), { name: "ChunkLoadError" });
});

import { getDemoPod, resetDemoPod } from "../src/lib/demo-pod/open";

// Apps read a TypeError as a lost network, and then show their saved copies and queue edits.
it("a demo pod whose code can't be loaded is offline", async () => {
  await expect(getDemoPod()).rejects.toThrow(TypeError);
  await expect(resetDemoPod()).rejects.toThrow("Demo pod is offline");
});
