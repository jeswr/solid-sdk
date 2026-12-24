// AUTHORED-BY Claude Opus 5.5
import { createPodClient } from "@jeswr/storage-client";
import { expect, it, vi } from "vitest";
import { forgetCapabilities, sessionCapabilitiesCache } from "@/lib/session/capabilities-cache";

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

it("a real pod is asked what it supports once for each account, until it signs out", async () => {
  // Each app, and each privacy check, used to put the same questions to the pod again.
  const link =
    '<http://www.w3.org/ns/pim/space#Storage>; rel="type", <.acl>; rel="acl", <.meta>; rel="http://www.w3.org/ns/solid/terms#storageDescription"';
  const fetch = vi.fn<typeof globalThis.fetch>(async (input) =>
    String(input).endsWith(".meta")
      ? new Response("", { headers: { "content-type": "text/turtle" } })
      : new Response(null, { headers: { link, allow: "GET, HEAD, PUT, PATCH" } }),
  );
  const account = { storageUrl: ROOT, webId: `${ROOT}profile/card#me` };
  const open = async (webId = account.webId) => {
    const capabilities = await sessionCapabilitiesCache({ ...account, webId, mode: "solid" });
    await createPodClient({ fetch, storage: ROOT, capabilities });
    return fetch.mock.calls.splice(0).length;
  };
  const asked = await open();
  expect(asked).toBeGreaterThan(0);
  expect(await open()).toBe(0);
  expect(await open("https://bob.example/#me")).toBe(asked);
  forgetCapabilities(account);
  expect(await Promise.all([open(), open()])).toEqual([asked, 0]);
});
