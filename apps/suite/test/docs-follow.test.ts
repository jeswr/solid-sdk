// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { Blob as NodeBlob } from "node:buffer";
import { createRequire } from "node:module";
import { generateHTML, getSchema, type JSONContent } from "@tiptap/react";
import { prosemirrorJSONToYDoc, yDocToProsemirrorJSON } from "@tiptap/y-tiptap";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { applyUpdate, encodeStateAsUpdate, type XmlElement, type XmlText } from "yjs";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { DocumentPersistence } from "../src/apps/docs/editor/persistence";
import { buildDocument, serializeTurtle } from "../src/apps/docs/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";

const { IDBFactory, IDBKeyRange: KeyRange } = createRequire(
  `${process.cwd()}/../../packages/solid-offline/package.json`,
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory; IDBKeyRange: typeof IDBKeyRange };
const ROOT = DEMO_ROOT;
const open: DocumentPersistence[] = [];
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", KeyRange);
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("Blob", NodeBlob);
});
afterEach(async () => {
  for (const page of open.splice(0)) await page.destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function person(name: string, pod: ReturnType<typeof createDemoPod>, http: typeof fetch) {
  const session = {
    mode: "demo",
    storageUrl: ROOT,
    webId: name === "ann" ? DEMO_WEBID : `https://${name}.test/#me`,
    displayName: name,
    fetch: http,
    subscribe: pod.subscribe,
    reset: async () => {},
  } as unknown as PodSession;
  const page = new DocumentPersistence(session, undefined, {});
  open.push(page);
  return page;
}
const text = (page: DocumentPersistence) =>
  (page.doc.getXmlFragment("prosemirror").get(0) as XmlElement).get(0) as XmlText;
function type(page: DocumentPersistence, letter: string) {
  text(page).insert(text(page).length, letter);
  const json = yDocToProsemirrorJSON(page.doc) as JSONContent;
  page.change(generateHTML(json, baseExtensions(page.session.fetch)), json);
}

/** Two people with one long document open on a server without push. */
async function together() {
  const pod = createDemoPod({ root: ROOT, seed: await buildDemoSeed(Date.now()) });
  const writes: { url: string; size: number }[] = [];
  const recorded: typeof fetch = async (input, init) => {
    const response = await pod.fetch(input, init);
    if (init?.method === "PUT" || init?.method === "POST") {
      const body = init.body as string | Uint8Array;
      writes.push({
        url: String(input),
        size: typeof body === "string" ? body.length : body.byteLength,
      });
    }
    return response;
  };
  const ann = person("ann", pod, recorded);
  await ann.open();
  ann.title = "Plan";
  const json: JSONContent = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [{ type: "text", text: "The ferry left on time. ".repeat(400) }],
      },
    ],
  };
  const extensions = baseExtensions(ann.session.fetch);
  applyUpdate(ann.doc, encodeStateAsUpdate(prosemirrorJSONToYDoc(getSchema(extensions), json)));
  ann.change(generateHTML(json, extensions), json);
  await ann.flush();
  expect(ann.state).toBe("saved");
  const url = ann.stored?.url as string;
  const bob = person("bob", pod, pod.fetch);
  await bob.open(url);
  expect(ann.collaboration?.shouldPoll).toBe(true);
  writes.length = 0;
  return { ann, bob, writes, url };
}
// Looking for others' words saved the whole document, and added all of it to the log, each time
// that the person's own letters had been seen there.
it("takes in others' words without saving the document while the person is still typing", async () => {
  const { ann, bob, writes, url } = await together();
  for (const letter of "abc") {
    type(ann, letter);
    type(bob, letter.toUpperCase());
    await bob.provider?.flush();
    await ann.provider?.flush();
    await ann.follow();
  }
  expect(text(ann).toString()).toMatch(/A.*B.*C/);
  expect(writes.filter((write) => write.url === url)).toEqual([]);
  // Three letters, and never the whole text.
  expect(writes).toHaveLength(3);
  expect(Math.max(...writes.map(({ size }) => size))).toBeLessThan(1000);
  expect(writes.every((write) => ann.wrote(write.url))).toBe(true);
  expect(bob.wrote(writes[0]?.url as string)).toBe(false);
  // Nothing is left out once the person pauses.
  await ann.flush();
  expect(ann.state).toBe("saved");
  expect((await ann.store.read(url))?.data.body).toMatch(/A.*B.*C/);
});
it("starts afresh when others' words can't be read, and does nothing once closed", async () => {
  const { ann, bob } = await together();
  type(bob, "Z");
  await bob.provider?.flush();
  const first = ann.collaboration;
  const failing = vi
    .spyOn(first as NonNullable<typeof first>, "sync")
    .mockRejectedValue(new Error("network"));
  await ann.follow();
  expect(failing).toHaveBeenCalled();
  expect(ann.collaboration).not.toBe(first);
  expect(text(ann).toString()).toContain("Z");
  // A connection that is already known to be broken is made again at once.
  ann.collaboration?.destroy();
  type(bob, "Y");
  await bob.provider?.flush();
  await ann.follow();
  expect(text(ann).toString()).toContain("Y");
  await ann.destroy();
  const reconnect = vi.spyOn(ann, "reconnect");
  await ann.follow();
  expect(reconnect).not.toHaveBeenCalled();
});

const DOC = `${ROOT}docs/plan.ttl`;
const turtle = (words: string) =>
  serializeTurtle(buildDocument(DOC, { title: "Plan", body: `<p>${words}</p>` }));
// One answer of 404 made the page say "in Trash" until it was loaded again, and a server without
// ETags never showed a reader anything new.
it.each([
  "missing for a moment",
  "without ETags",
])("keeps showing a reader the document (%s)", async (server) => {
  const pod = createDemoPod({
    root: ROOT,
    seed: [{ path: "docs/plan.ttl", body: await turtle("one"), contentType: "text/turtle" }],
  });
  let gone = false;
  const http: typeof fetch = async (input, init) => {
    if (gone && String(input) === DOC) return new Response(null, { status: 404 });
    const response = await pod.fetch(input, init);
    const headers = new Headers(response.headers);
    headers.set("wac-allow", 'user="read",public=""');
    if (server === "without ETags") headers.delete("etag");
    return new Response(response.status === 304 ? null : response.body, {
      status: response.status,
      headers,
    });
  };
  const reader = person("reader", pod, http);
  await reader.open(DOC);
  expect(reader.readOnly).toBe(true);
  if (server === "missing for a moment") {
    gone = true;
    await reader.reconnect();
    expect(reader.trashed).toBe(true);
    gone = false;
  }
  await pod.fetch(DOC, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: await turtle("two"),
  });
  await reader.reconnect();
  expect(reader.body).toContain("two");
  expect(reader.trashed).toBe(false);
  expect(reader.state).toBe("saved");
});
