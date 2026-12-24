// AUTHORED-BY Codex GPT-6.1
// @vitest-environment jsdom
import { createRequire } from "node:module";
import { fetchRdf } from "@jeswr/fetch-rdf";
import { Editor } from "@tiptap/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { editorExtensions } from "../src/apps/docs/editor/extensions";
import { DocumentPersistence } from "../src/apps/docs/editor/persistence";
import { parseDocument } from "../src/apps/docs/lib/model/document";
import { createDocsStore } from "../src/apps/docs/lib/model/store";
import { createDemoPod, type DemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { buildDemoStory } from "../src/lib/demo-pod/story";
import type { PodSession } from "../src/lib/session/pod-session";

// Use the same IndexedDB shim as the other Docs integration tests, with real mirrors.
const { IDBFactory, IDBKeyRange: KeyRange } = createRequire(
  `${process.cwd()}/../../packages/solid-offline/package.json`,
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory; IDBKeyRange: typeof IDBKeyRange };
const runtimes: DocumentPersistence[] = [];
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", KeyRange);
  vi.stubGlobal("BroadcastChannel", undefined);
});
afterEach(async () => {
  for (const runtime of runtimes.splice(0)) {
    runtime.online = false;
    await runtime.destroy();
  }
  vi.unstubAllGlobals();
});

it("opens every seeded Docs document through the editor loader with its title and body", async () => {
  // Keep the production seed options and await initialization just as getDemoPod does.
  const seed = await buildDemoSeed(Date.now());
  const documents = await openEveryDocument(createDemoPod({ root: DEMO_ROOT, seed }));
  expect(documents).toEqual(
    expect.arrayContaining([
      {
        url: `${DEMO_ROOT}docs/launch.ttl`,
        data: expect.objectContaining({
          title: "Launch plan",
          body: "A shared plan for the next chapter.",
          format: "text/plain",
        }),
      },
    ]),
  );
});

it("opens the story's documents through the editor loader, with their links", async () => {
  const snapshot = await buildDemoStory(Date.now());
  const documents = await openEveryDocument(createDemoPod({ root: DEMO_ROOT, snapshot }));
  expect(documents.map(({ data }) => data.title).sort()).toEqual([
    "Harbour Map brief",
    "Launch plan",
    "Open day plan",
    "Three days in Ghent",
  ]);
});

/** Inspects the pod itself, so a document silently omitted from list() cannot escape testing. */
async function openEveryDocument(pod: DemoPod) {
  const session: PodSession = {
    mode: "demo",
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    displayName: DEMO_NAME,
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const documents = [];
  for (const [url, { contentType }] of pod.snapshot().resources) {
    // Notes and template content snapshots are Docs-shaped but not documents (sst-3yw7).
    const [app = ""] = url.slice(DEMO_ROOT.length).split("/");
    if (["notes", "templates"].includes(app) || contentType !== "text/turtle") continue;
    const { dataset } = await fetchRdf(url, { fetch: pod.fetch });
    const data = parseDocument(url, dataset);
    if (data) documents.push({ url, data });
  }
  const store = createDocsStore({ podRoot: DEMO_ROOT, webId: DEMO_WEBID, fetchImpl: pod.fetch });
  // A file's own date is when it was last written, also when it only came back from Trash.
  const listed = new Map((await store.list()).map(({ url, modified }) => [url, modified]));
  for (const { url, data } of documents) expect(listed.get(url)).toBe(data.modified);
  expect((await store.list()).map(({ url }) => url).sort()).toEqual(
    documents.map(({ url }) => url).sort(),
  );
  for (const { url, data } of documents) {
    // useDocument, called by DocumentEditor, awaits this exact open path.
    const runtime = new DocumentPersistence(session);
    runtimes.push(runtime);
    await runtime.open(url);
    expect(runtime.title).toBe(data.title);
    expect(runtime.stored?.data.body).toBe(data.body);
    expect(runtime.provider?.synced).toBe(true);
    const editor = new Editor({
      element: document.createElement("div"),
      extensions: editorExtensions(runtime.doc, session.fetch),
    });
    try {
      const expectedText =
        data.format === "text/plain"
          ? data.body
          : new window.DOMParser().parseFromString(data.body, "text/html").body.textContent;
      // The editor separates blocks with blank lines, which the stored HTML has no text for.
      expect(editor.getText({ blockSeparator: "" })).toBe(expectedText);
    } finally {
      editor.destroy();
    }
    await runtime.destroy();
  }
  return documents;
}
