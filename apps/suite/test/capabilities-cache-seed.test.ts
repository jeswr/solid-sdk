// AUTHORED-BY Claude Opus 5.5
import { createPodClient } from "@jeswr/storage-client";
import { describe, expect, it, vi } from "vitest";
import { sessionCapabilitiesCache } from "@/lib/session/capabilities-cache";

const ROOT = "https://seed.demo.pod/";

it("the demo seed is read by the current resolver, so the fixture is never rediscovered", async () => {
  // A seed whose version differs from storage-capabilities' parsed-cache version is dropped,
  // and the demo pod would be probed again (sst-2c9b moved that version to 4).
  const fetch = vi.fn<typeof globalThis.fetch>(async () => {
    throw new Error("the seeded demo pod must not be requested");
  });
  const capabilities = await sessionCapabilitiesCache({
    fetch,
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

describe("a real pod", () => {
  const Links = {
    link: '<http://www.w3.org/ns/pim/space#Storage>; rel="type", <.acl>; rel="acl", <.meta>; rel="http://www.w3.org/ns/solid/terms#storageDescription"',
    allow: "GET, HEAD, PUT, PATCH",
  };
  const pod = () =>
    vi.fn<typeof globalThis.fetch>(async (input) =>
      String(input).endsWith(".meta")
        ? new Response("", { headers: { "content-type": "text/turtle" } })
        : new Response(null, { headers: Links }),
    );
  const session = (fetch: typeof globalThis.fetch, storageUrl = ROOT) =>
    ({ fetch, mode: "solid", storageUrl, webId: `${ROOT}profile/card#me` }) as const;

  // Each app, and each privacy check, used to put the same few questions to the pod again.
  it("is asked what it supports once, however many parts of the suite want to know", async () => {
    const fetch = pod();
    const open = async () => {
      const capabilities = await sessionCapabilitiesCache(session(fetch));
      return createPodClient({ fetch, storage: ROOT, capabilities });
    };
    await open();
    const asked = fetch.mock.calls.length;
    expect(asked).toBeGreaterThan(0);
    const [first, second] = await Promise.all([open(), open()]);
    expect(fetch.mock.calls.length).toBe(asked);
    expect(first.features).toEqual(second.features);
  });

  it("is asked again after an answer that never came, and apart from another transport or pod", async () => {
    const fetch = pod();
    fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const failed = await sessionCapabilitiesCache(session(fetch));
    expect(await failed.lookupPrefix(ROOT)).toBeUndefined();
    const cache = await sessionCapabilitiesCache(session(fetch));
    expect(cache).not.toBe(failed);
    expect(await cache.lookupPrefix(ROOT)).toBeDefined();
    expect(await sessionCapabilitiesCache(session(fetch))).toBe(cache);
    expect(await sessionCapabilitiesCache(session(pod()))).not.toBe(cache);
    expect(await sessionCapabilitiesCache(session(fetch, "https://other.example/"))).not.toBe(
      cache,
    );
  });
});
