// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
import { fileURLToPath } from "node:url";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient } from "@jeswr/storage-client";
import { createReplayFetch, loadFixtures } from "@jeswr/storage-client/testing";
import { expect, test } from "vitest";
import { storageCases } from "./cases.js";

const directory = fileURLToPath(
  new URL("../../../packages/storage-client/testing/fixtures/css/baseline/", import.meta.url),
);

for (const id of [
  "SC-PATCH-rdf",
  "SC-PATCH-json",
  "SC-PATCH-where",
  "SC-MOVE-resource",
  "SC-META-links",
  "SC-CAP-discovery-cache",
]) {
  test(`recorded CSS replays shared ${id} offline`, async () => {
    const setup = await loadFixtures(`${directory}/setup`);
    let current = createReplayFetch(setup);
    const fetch: typeof globalThis.fetch = (input, init) => current(input, init);
    const root = setup[0]?.request.url;
    expect(root).toBeTypeOf("string");
    const { storage } = await createPodClient({
      storage: root as string,
      fetch,
      capabilities: createMemoryCache(),
    });
    current.assertDone();
    const recorded = await loadFixtures(`${directory}/${id}`);
    const [folder] = recorded;
    // Recorded before discovery also asked for the folder's links and its access document. The
    // server's answers are the headers it gave already, and that a new folder has no such document.
    if (id === "SC-CAP-discovery-cache" && folder) {
      const url = `${folder.request.url}.acl`;
      recorded.push(folder, {
        ...folder,
        request: { ...folder.request, url },
        response: { ...folder.response, url, status: 404, statusText: "Not Found", headers: [] },
      });
    }
    current = createReplayFetch(recorded);
    const scenario = storageCases.find((item) => item.id === id);
    expect(scenario).toBeDefined();
    await scenario?.run({
      root: storage.root,
      webId: "https://identity.example/alice#me",
      storage,
      fetch,
      anonymousFetch: fetch,
      claims: {},
      authFetchFor: async () => fetch,
      stop: async () => {},
    });
    current.assertDone();
  });
}
