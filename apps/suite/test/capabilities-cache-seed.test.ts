// AUTHORED-BY Claude Opus 5.5
import { createPodClient } from "@jeswr/storage-client";
import { expect, it, vi } from "vitest";
import { sessionCapabilitiesCache } from "@/lib/session/capabilities-cache";
import { sharePodDescription } from "@/lib/session/pod-client";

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

it("a real pod is asked what it supports once for each time someone signs in", async () => {
  // Each app, and each privacy check, used to put the same questions to the pod again.
  const link =
    '<http://www.w3.org/ns/pim/space#Storage>; rel="type", <.acl>; rel="acl", <.meta>; rel="http://www.w3.org/ns/solid/terms#storageDescription"';
  const pod = vi.fn<typeof globalThis.fetch>(async (input) =>
    String(input).endsWith(".meta")
      ? new Response("", { headers: { "content-type": "text/turtle" } })
      : new Response(null, { headers: { link, allow: "GET, HEAD, PUT, PATCH" } }),
  );
  const session = { mode: "solid", storageUrl: ROOT, webId: `${ROOT}profile/card#me` } as const;
  /** An app opens the pod, with a fetch of its own, as the account that signed in. */
  const open = async (account: object) => {
    const fetch: typeof globalThis.fetch = (input, init) => pod(input, init);
    sharePodDescription(fetch, account);
    const capabilities = await sessionCapabilitiesCache({ ...session, fetch });
    await createPodClient({ fetch, storage: ROOT, capabilities });
    return pod.mock.calls.splice(0).length;
  };
  const signedIn = {};
  const asked = await open(signedIn);
  expect(asked).toBeGreaterThan(0);
  expect(await open(signedIn)).toBe(0);
  // Someone else, or the same person signing in again: the server may have changed.
  const again = {};
  const both = await Promise.all([open(again), open(again)]);
  expect(both[0] + both[1]).toBe(asked);
});
