// AUTHORED-BY Claude Opus 5.6
/**
 * A document in somebody else's pod, opened by its link. The store used to accept only the
 * reader's own document folder, so every shared link ended in "We couldn't open this document".
 */
import { expect, it } from "vitest";
import { createDocsStore } from "../src/apps/docs/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

const bob = { podRoot: "https://bob.example/", webId: "https://bob.example/profile/card#me" };

async function shared() {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  const alice = { podRoot: DEMO_ROOT, webId: DEMO_WEBID };
  const theirs = createDocsStore({ ...alice, fetchImpl: pod.fetch });
  const document = await theirs.create({
    title: "Rota",
    body: "<p>Mondays</p>",
    format: "text/html",
    wordCount: 1,
  });
  const other = await theirs.create({
    title: "Diary",
    body: "<p>Private</p>",
    format: "text/html",
    wordCount: 1,
  });
  return { pod, document, other };
}

it("reads and saves the shared document that was opened, and no other", async () => {
  const { pod, document, other } = await shared();
  const mine = createDocsStore({ ...bob, fetchImpl: pod.fetch, opened: () => document.url });
  const opened = await mine.read(document.url);
  expect(opened?.data.title).toBe("Rota");
  if (!opened) return;
  await mine.save(opened, { title: "Watering rota" });
  expect((await mine.read(document.url))?.data.title).toBe("Watering rota");
  await expect(mine.read(other.url)).rejects.toThrow();
});

it("still refuses a document outside the user's folder that nobody opened", async () => {
  const { pod, document } = await shared();
  const mine = createDocsStore({ ...bob, fetchImpl: pod.fetch });
  await expect(mine.read(document.url)).rejects.toThrow();
});

it.each([
  `${bob.podRoot}private/x.ttl`,
  `${DEMO_ROOT}docs/`,
  `${DEMO_ROOT}docs/x.ttl?a=b`,
])("refuses %s even when it was the address opened", async (url) => {
  const { pod } = await shared();
  const mine = createDocsStore({ ...bob, fetchImpl: pod.fetch, opened: () => url });
  await expect(mine.read(url)).rejects.toThrow();
});
