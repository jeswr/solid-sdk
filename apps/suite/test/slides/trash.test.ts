// AUTHORED-BY Claude Opus 5.6
import { newDeck } from "@jeswr/solid-slides";
import { expect, it } from "vitest";
import { createSolidDriveClient } from "../../src/apps/drive/lib/client/client";
import { listTrash, restoreItems } from "../../src/apps/drive/lib/operations/operations";
import { connectSlides } from "../../src/apps/slides/lib/data/connect";
import { deletingToTrash } from "../../src/apps/slides/lib/data/trash";
import { createDemoPod } from "../../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../../src/lib/demo-pod/seed";
import type { PodSession } from "../../src/lib/session/pod-session";

const setup = async () => {
  const pod = createDemoPod({
    root: DEMO_ROOT,
    seed: await buildDemoSeed(Date.now(), { calendar: false }),
  });
  const session: PodSession = {
    mode: "demo",
    fetch: pod.fetch,
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    displayName: "Demo",
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const opened = await connectSlides(session);
  await opened.initialise();
  const client = createSolidDriveClient({
    storageUrl: DEMO_ROOT,
    webId: DEMO_WEBID,
    fetch: pod.fetch,
  });
  const drive = new URL("drive/", DEMO_ROOT).href;
  return { opened, repository: deletingToTrash(opened, session), client, drive };
};

it("puts a deleted presentation in Drive's Trash under its title, and it comes back whole", async () => {
  const { opened, repository, client, drive } = await setup();
  expect(repository.container).toBe(opened.container);
  const item = await repository.create({ ...newDeck(), name: "Quarterly plan" });
  await repository.remove(item);
  expect((await opened.list()).decks.map(({ url }) => url)).not.toContain(item.url);
  const entries = await listTrash(client, drive);
  expect(entries.map(({ name, original }) => ({ name, original }))).toEqual([
    { name: "Quarterly plan", original: item.url },
  ]);
  await restoreItems(client, drive, entries);
  expect((await opened.read(item.url)).deck.name).toBe("Quarterly plan");
});

it("takes a presentation that is already gone as deleted", async () => {
  const { opened, repository, client, drive } = await setup();
  const item = await repository.create(newDeck());
  await opened.remove(item);
  await expect(repository.remove(item)).resolves.toBeUndefined();
  expect(await listTrash(client, drive)).toEqual([]);
});
