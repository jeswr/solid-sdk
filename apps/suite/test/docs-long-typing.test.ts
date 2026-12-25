// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
// Each letter wrote the whole of a long document to this device, and each save read them all.
import { Blob as NodeBlob } from "node:buffer";
import { createRequire } from "node:module";
import { generateHTML, getSchema } from "@tiptap/react";
import { prosemirrorJSONToYDoc } from "@tiptap/y-tiptap";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { IndexeddbPersistence } from "y-indexeddb";
import { applyUpdate, Doc, encodeStateAsUpdate, type XmlElement, type XmlText } from "yjs";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { loadPersistedLocalState } from "../src/apps/docs/editor/local-state";
import { DocumentPersistence } from "../src/apps/docs/editor/persistence";
import { useDocument } from "../src/apps/docs/hooks/use-document";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";

vi.mock("next/navigation", () => {
  const router = { replace: vi.fn() };
  const params = new URLSearchParams();
  return { useRouter: () => router, useSearchParams: () => params };
});
const {
  IDBFactory,
  IDBKeyRange: KeyRange,
  IDBObjectStore: ObjectStore,
} = createRequire(`${process.cwd()}/../../packages/solid-offline/package.json`)(
  "fake-indexeddb",
) as {
  IDBFactory: new () => IDBFactory;
  IDBKeyRange: typeof IDBKeyRange;
  IDBObjectStore: typeof IDBObjectStore;
};
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", KeyRange);
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});
afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("takes in each update of this device's copy once, also what another tab wrote", async () => {
  const mine = new Doc();
  const mirror = new IndexeddbPersistence("copy", mine);
  await mirror.whenSynced;
  const other = new Doc();
  const theirs = new IndexeddbPersistence("copy", other);
  await theirs.whenSynced;
  const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
  other.getText("a").insert(0, "one");
  await settled();
  expect(await loadPersistedLocalState(mine, mirror)).toBe(true);
  expect(mine.getText("a").toString()).toBe("one");
  const all = vi.spyOn(ObjectStore.prototype, "getAll");
  other.getText("a").insert(3, " two");
  await settled();
  expect(await loadPersistedLocalState(mine, mirror)).toBe(true);
  expect(mine.getText("a").toString()).toBe("one two");
  expect(all.mock.calls.at(-1)?.[0]).toBeInstanceOf(KeyRange);
  expect(await loadPersistedLocalState(mine, mirror)).toBe(false);
  // Another document for the same copy starts from the beginning.
  const fresh = new Doc();
  await loadPersistedLocalState(fresh, mirror);
  expect(fresh.getText("a").toString()).toBe("one two");
  await Promise.all([mirror.destroy(), theirs.destroy()]);
});

it("keeps only what is new for each letter, draws the page when something it shows changes, and loses nothing", async () => {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  const session = {
    mode: "demo",
    storageUrl: DEMO_ROOT,
    webId: DEMO_WEBID,
    displayName: "Me",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  } as unknown as PodSession;
  const content = {
    type: "doc",
    content: [
      {
        type: "paragraph",
        content: [{ type: "text", text: "The ferry left on time.".repeat(2000) }],
      },
    ],
  };
  const extensions = baseExtensions(pod.fetch);
  const author = new DocumentPersistence(session);
  await author.open();
  author.title = "Plan";
  applyUpdate(
    author.doc,
    encodeStateAsUpdate(prosemirrorJSONToYDoc(getSchema(extensions), content)),
  );
  author.change(generateHTML(content, extensions), content);
  await author.flush();
  expect(author.state).toBe("saved");
  const url = author.stored?.url;
  await author.destroy();
  let runtime: DocumentPersistence | null = null;
  let renders = 0;
  function Page() {
    const opened = useDocument(session, url);
    if (opened.error) throw opened.error;
    runtime = opened.runtime;
    renders++;
    return null;
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root.render(createElement(Page)));
  await vi.waitFor(async () => {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(runtime).not.toBeNull();
  }, 10_000);
  const open = runtime as unknown as DocumentPersistence;
  const sizes: number[] = [];
  const add = ObjectStore.prototype.add;
  vi.spyOn(ObjectStore.prototype, "add").mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey,
  ) {
    if (value instanceof Uint8Array) sizes.push(value.length);
    return add.call(this, value, key);
  });
  const text = (open.doc.getXmlFragment("prosemirror").get(0) as XmlElement).get(0) as XmlText;
  const type = async (letters: string) => {
    for (const letter of letters) {
      await act(async () => {
        text.insert(text.length, letter);
        const body = open.body.replace(/<\/p>$/, `${letter}</p>`);
        open.change(body, open.json);
        await new Promise((resolve) => setTimeout(resolve, 15));
      });
    }
  };
  await type("ab");
  const drawn = renders;
  sizes.length = 0;
  await type("cdefgh");
  expect(Math.max(...sizes)).toBeLessThan(2000);
  expect(renders - drawn).toBeLessThan(6);
  await act(async () => open.flush());
  expect(open.state).toBe("saved");
  expect(open.stored?.data.body).toContain("on time.abcdefgh</p>");
  expect(encodeStateAsUpdate(open.doc).length).toBeGreaterThan(40_000);
  await act(async () => root.unmount());
}, 30_000);
