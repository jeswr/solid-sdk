// AUTHORED-BY Claude Opus 5.5
import { createPodClient } from "@jeswr/storage-client";
import { expect, it, vi } from "vitest";
import { sessionCapabilitiesCache } from "@/lib/session/capabilities-cache";

const ROOT = "https://seed.demo.pod/";

it("the demo seed is read by the current resolver, so the fixture is never rediscovered", async () => {
  // A seed whose version differs from storage-capabilities' parsed-cache version is dropped,
  // and the demo pod would be probed again (sst-2c9b moved that version to 4).
  const fetch = vi.fn<typeof globalThis.fetch>(async () => {
    throw new Error("the seeded demo pod must not be requested");
  });
  const capabilities = await sessionCapabilitiesCache({
    mode: "demo",
    storageUrl: ROOT,
    webId: `${ROOT}profile/card#me`,
  });
  const { features } = await createPodClient({ fetch, storage: ROOT, capabilities });
  expect(fetch).not.toHaveBeenCalled();
  expect(features.accessControl).toEqual({
    state: "available",
    evidence: "header:Link",
    detail: { model: "wac" },
  });
});
