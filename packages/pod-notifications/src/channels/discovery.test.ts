// AUTHORED-BY Claude Opus 5.6
import { expect, it } from "vitest";
import { discoveryCache } from "./discovery.js";

it("finds a storage by address once it is remembered, and nothing outside it", async () => {
  const cache = discoveryCache();
  const root = "https://pods.example/alice/";
  expect(await cache.lookupPrefix(`${root}notes/`)).toBeUndefined();
  await cache.rememberPrefix(root, "https://pods.example/alice/description");
  expect(await cache.lookupPrefix(`${root}notes/`)).toBe("https://pods.example/alice/description");
  expect(await cache.lookupPrefix("https://pods.example/bob/")).toBeUndefined();
  // A later discovery starts with nothing.
  expect(await discoveryCache().lookupPrefix(`${root}notes/`)).toBeUndefined();
});
