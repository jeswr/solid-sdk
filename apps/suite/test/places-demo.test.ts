// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex (GPT-6.1 Sol)
import { ownerPolicy, writeWac } from "@jeswr/pod-access";
import { createPodClient } from "@jeswr/storage-client";
import { expect, it, vi } from "vitest";
import { openPlaces } from "../src/apps/places/lib/data";
import { placesController } from "../src/apps/places/state/controller";
import { createDemoPod } from "../src/lib/demo-pod/pod";

it("can build the demo while a reader of that address is waiting for the demo to exist", async () => {
  const root = "https://building.demo.pod/";
  const webId = `${root}profile/card#me`;
  const pod = createDemoPod({
    root,
    seed: [
      {
        path: ".acl",
        contentType: "text/turtle",
        body: await writeWac(ownerPolicy(webId, true), root, `${root}.acl`),
      },
    ],
  });
  const waiting = Promise.withResolvers<void>();
  const made = Promise.withResolvers<void>();
  const reader = createPodClient({
    storage: root,
    fetch: async (...args) => {
      waiting.resolve();
      await made.promise;
      return pod.fetch(...args);
    },
  });
  await waiting.promise;
  const fetch = vi.fn(pod.fetch);
  const opening = openPlaces(
    {
      mode: "demo",
      webId,
      storageUrl: root,
      fetch,
      subscribe: pod.subscribe,
      displayName: "Demo",
      reset: async () => {},
    },
    vi.fn(),
  );
  try {
    // No timer or completed reader should be needed for the builder's first request.
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(fetch).toHaveBeenCalled();
  } finally {
    made.resolve();
    await Promise.all([reader, opening]);
  }
});

it("opens the real in-browser pod and persists a fictional week through the production data path", async () => {
  const root = "https://places.demo.pod/",
    webId = `${root}profile/card#me`;
  const pod = createDemoPod({
    root,
    seed: [
      {
        path: ".acl",
        contentType: "text/turtle",
        body: await writeWac(ownerPolicy(webId, true), root, `${root}.acl`),
      },
      {
        path: "profile/card",
        contentType: "text/turtle",
        body: `<${webId}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${root}settings/privateTypeIndex.ttl>.`,
      },
      {
        path: "settings/privateTypeIndex.ttl",
        contentType: "text/turtle",
        body: `<${root}settings/privateTypeIndex.ttl> a <http://www.w3.org/ns/solid/terms#TypeIndex>.`,
      },
    ],
  });
  const session = {
    mode: "demo",
    webId,
    storageUrl: root,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    displayName: "Fictional traveller",
    reset: async () => {},
  } as const;
  const repo = await openPlaces(session, vi.fn());
  await repo.initialize();
  const controller = placesController(repo, true, vi.fn());
  await controller.open();
  expect(controller.getSnapshot().error).toBeNull();
  expect(controller.getSnapshot().status).toBe("ready");
  expect(controller.getSnapshot().snapshot.places).toHaveLength(8);
  expect(controller.getSnapshot().snapshot.visits).toHaveLength(19);
  expect(controller.getSnapshot().snapshot.journeys).toHaveLength(7);
  const again = placesController(repo, true, vi.fn());
  await again.open();
  expect(again.getSnapshot().snapshot.visits).toHaveLength(19);
});
