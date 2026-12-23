// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
/**
 * Community Solid Server refuses every PUT to an existing container with 409, where the demo pod
 * says 412. Apps that knew only 412 worked once: the second document or room with a name, and the
 * second version of any document, failed.
 */
import { getSchema } from "@tiptap/react";
import { prosemirrorJSONToYDoc } from "@tiptap/y-tiptap";
import { expect, it } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { createDocsStore, docContainerUrls } from "../src/apps/docs/lib/model";
import { DocumentVersionStore } from "../src/apps/docs/lib/model/versions";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";

/** A pod that answers as Community Solid Server does; `broken` containers conflict without existing. */
async function strictPod(broken?: string) {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  const http: typeof fetch = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    if (method === "PUT" && url.endsWith("/"))
      if (url === broken || (await pod.fetch(url, { method: "HEAD" })).ok)
        return new Response("Conflict", { status: 409 });
    return pod.fetch(input, init);
  };
  return http;
}
const docs = (fetchImpl: typeof fetch) =>
  createDocsStore({ podRoot: DEMO_ROOT, webId: DEMO_WEBID, fetchImpl });

it("creates a second document with the same title", async () => {
  const store = docs(await strictPod());
  const first = await store.create({ title: "Minutes" });
  const second = await store.create({ title: "Minutes" });
  expect(first.url).toMatch(/minutes\.ttl$/);
  expect(second.url).toMatch(/minutes-2\.ttl$/);
});

it("reports a conflict that is not about an existing folder, instead of trying names for ever", async () => {
  const store = docs(await strictPod(`${DEMO_ROOT}docs/minutes/`));
  await expect(store.create({ title: "Minutes" })).rejects.toMatchObject({ status: 409 });
});

it("saves a second version of a document", async () => {
  const http = await strictPod();
  const document = await docs(http).create({ title: "Minutes" });
  const versions = new DocumentVersionStore(docContainerUrls(document.url).versions, http);
  const doc = prosemirrorJSONToYDoc(getSchema(baseExtensions(http)), {
    type: "doc",
    content: [{ type: "paragraph", content: [{ type: "text", text: "Agenda" }] }],
  });
  doc.getMap("document").set("instanceId", document.data.instanceId);
  await versions.create(doc, { kind: "named", name: "One", creator: DEMO_WEBID });
  await versions.create(doc, { kind: "named", name: "Two", creator: DEMO_WEBID });
  expect((await versions.list()).map((version) => version.name).sort()).toEqual(["One", "Two"]);
  doc.destroy();
});

it("creates a second chat room with the same name", async () => {
  const chat = new ChatClient(await strictPod(), DEMO_ROOT, DEMO_WEBID);
  const first = await chat.createRoom({ name: "Plot nine", members: [] });
  const second = await chat.createRoom({ name: "Plot nine", members: [] });
  expect(first.url).toMatch(/plot-nine\/$/);
  expect(second.url).toMatch(/plot-nine-2\/$/);
});

it("reports a room conflict that is not about an existing room", async () => {
  const chat = new ChatClient(
    await strictPod(`${DEMO_ROOT}chat/rooms/plot-nine/`),
    DEMO_ROOT,
    DEMO_WEBID,
  );
  await expect(chat.createRoom({ name: "Plot nine", members: [] })).rejects.toMatchObject({
    status: 409,
  });
});
