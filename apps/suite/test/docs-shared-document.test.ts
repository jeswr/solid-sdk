// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
/**
 * A document in somebody else's pod, opened by its link. The store used to accept only the
 * reader's own document folder, so every shared link ended in "We couldn't open this document".
 */
import { expect, it } from "vitest";
import { documentServices } from "../src/apps/docs/editor/collaboration";
import { copyDocument } from "../src/apps/docs/editor/copy";
import { createDocsStore } from "../src/apps/docs/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";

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

// On a server with ACP access control nothing told a reader of someone else's document that it had
// become "view only": the editor stayed open and their words could not be saved.
it("asks a server that names no rights whether the reader may still change it", async () => {
  const { pod, document } = await shared();
  const asked: string[] = [];
  let mayEdit = true;
  const quiet: typeof fetch = async (input, init) => {
    if (init?.method === "PATCH") {
      asked.push(String(input));
      return new Response(null, { status: mayEdit ? 409 : 403 });
    }
    const response = await pod.fetch(input, init);
    const headers = new Headers(response.headers);
    headers.delete("wac-allow");
    headers.set("accept-patch", "text/n3");
    return new Response(response.status === 304 ? null : response.body, {
      status: response.status,
      headers,
    });
  };
  const guest = createDocsStore({ ...bob, fetchImpl: quiet, opened: () => document.url });
  expect((await guest.read(document.url))?.readOnly).toBeUndefined();
  mayEdit = false;
  expect((await guest.read(document.url))?.readOnly).toBe(true);
  expect(asked).toEqual([document.url, document.url]);
  // The owner's own documents are theirs to change, so nothing is asked.
  const owner = createDocsStore({
    podRoot: DEMO_ROOT,
    webId: DEMO_WEBID,
    fetchImpl: quiet,
    opened: () => document.url,
  });
  expect((await owner.read(document.url))?.readOnly).toBeUndefined();
  expect(asked).toHaveLength(2);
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

it("keeps another storage's services away from the reader's own pod", async () => {
  // The other pod's description could name the reader's inbox as the place to subscribe.
  const { pod } = await shared();
  const theirs = createDemoPod({ root: bob.podRoot });
  const asked: string[] = [];
  const inbox = `${bob.podRoot}inbox/`;
  const session = {
    mode: "demo",
    storageUrl: bob.podRoot,
    webId: bob.webId,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : String(input);
      asked.push(url);
      return (url.startsWith(bob.podRoot) ? theirs : pod).fetch(input, init);
    },
  } as unknown as PodSession;
  const foreign = await documentServices(session, {}, `${DEMO_ROOT}docs/rota.ttl`);
  asked.length = 0;
  await expect(foreign.fetch?.(inbox, { method: "POST" })).rejects.toThrow("your own storage");
  await expect(foreign.fetch?.(new Request(inbox))).rejects.toThrow("your own storage");
  // Nor may it name any other site: only the document's own server is asked.
  await expect(foreign.fetch?.("https://elsewhere.example/subscribe")).rejects.toThrow(
    "only use the server that holds the document",
  );
  expect(asked).toEqual([]);
  await foreign.fetch?.(`${DEMO_ROOT}docs/rota/`);
  expect(asked).toEqual([`${DEMO_ROOT}docs/rota/`]);
  const own = await documentServices(session, {});
  expect(own.fetch).toBe(session.fetch);
});

it("checks the current account for both the reader’s pod and the shared pod", async () => {
  let signedIn = true;
  const { pod, document } = await shared();
  const theirs = createDemoPod({ root: bob.podRoot });
  const session = {
    mode: "demo",
    storageUrl: bob.podRoot,
    webId: bob.webId,
    active: () => signedIn,
    fetch: (input: RequestInfo | URL, init?: RequestInit) =>
      (String(input instanceof Request ? input.url : input).startsWith(bob.podRoot)
        ? theirs
        : pod
      ).fetch(input, init),
  } as unknown as PodSession;
  const own = await documentServices(session, {});
  const foreign = await documentServices(session, {}, document.url);
  expect([own.active?.(), foreign.active?.()]).toEqual([true, true]);
  signedIn = false;
  expect([own.active?.(), foreign.active?.()]).toEqual([false, false]);
});

it("saves a guest's unsent changes as their own copy, with the shared document's images", async () => {
  // Alice reads a document in Bob's pod: a copy of one of hers, at his address.
  const { pod, document } = await shared();
  const theirs = createDemoPod({ root: bob.podRoot });
  const moved = (text: string) => text.replaceAll(DEMO_ROOT, bob.podRoot);
  await theirs.fetch(moved(document.url), {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: moved(await (await pod.fetch(document.url)).text()),
  });
  const image = moved(`${document.data.assets}bed.png`);
  await theirs.fetch(image, {
    method: "PUT",
    headers: { "content-type": "image/png" },
    body: "image",
  });
  const http: typeof fetch = (input, init) =>
    (String(input instanceof Request ? input.url : input).startsWith(bob.podRoot)
      ? theirs
      : pod
    ).fetch(input, init);
  const session = {
    mode: "demo",
    storageUrl: DEMO_ROOT,
    webId: DEMO_WEBID,
    fetch: http,
  } as PodSession;
  const mine = createDocsStore({
    podRoot: DEMO_ROOT,
    webId: DEMO_WEBID,
    fetchImpl: http,
    opened: () => moved(document.url),
  });
  const opened = await mine.read(moved(document.url));
  if (!opened) throw new Error("The shared document did not open");
  const copy = await copyDocument(
    mine,
    opened,
    session,
    { type: "doc", content: [{ type: "image", attrs: { src: image } }] },
    { recovery: { update: undefined, onUpdate: async () => {} } },
  );
  expect(copy.url.startsWith(DEMO_ROOT)).toBe(true);
  expect(await (await http(`${copy.data.assets}bed.png`)).text()).toBe("image");
});
