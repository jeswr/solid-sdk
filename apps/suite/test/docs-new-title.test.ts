// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
// AUTHORED-BY Claude Opus 5.6
import { Blob as NodeBlob } from "node:buffer";
import { createRequire } from "node:module";
import { generateHTML, type JSONContent } from "@tiptap/react";
import { yDocToProsemirrorJSON } from "@tiptap/y-tiptap";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { XmlElement, XmlText } from "yjs";
import {
  act,
  renderHook,
  waitFor,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { DocumentPersistence } from "../src/apps/docs/editor/persistence";
import { useDocument } from "../src/apps/docs/hooks/use-document";
import { newPaper } from "../src/apps/docs/lib/editor/paper";
import * as placement from "../src/apps/drive/state/place-new";
import { startInFolder } from "../src/apps/drive/state/start-document";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { encodeRef } from "../src/lib/refs";
import type { PodSession } from "../src/lib/session/pod-session";

const router = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

const { IDBFactory, IDBKeyRange: KeyRange } = createRequire(
  `${process.cwd()}/../../packages/solid-offline/package.json`,
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory; IDBKeyRange: typeof IDBKeyRange };
const runtimes: DocumentPersistence[] = [];
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", KeyRange);
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("Blob", NodeBlob);
});
afterEach(async () => {
  vi.useRealTimers();
  for (const runtime of runtimes.splice(0)) {
    runtime.online = false;
    await runtime.destroy();
  }
  window.history.replaceState(null, "", "/");
  vi.unstubAllGlobals();
});
function append(runtime: DocumentPersistence, value: string) {
  const paragraph = new XmlElement("paragraph");
  const text = new XmlText();
  text.insert(0, value);
  paragraph.insert(0, [text]);
  runtime.doc.getXmlFragment("prosemirror").push([paragraph]);
  const json = yDocToProsemirrorJSON(runtime.doc) as JSONContent;
  runtime.change(generateHTML(json, baseExtensions(runtime.session.fetch)), json);
}
/** `gate.wait` holds every write to the pod, once `gate.asked`; `gate.written` sees each one that lands. */
async function client(
  gate: {
    asked?: () => void;
    wait?: Promise<void>;
    written?: (body: string, url: string) => void;
  } = {},
) {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  const session: PodSession = {
    mode: "demo",
    storageUrl: DEMO_ROOT,
    webId: DEMO_WEBID,
    displayName: DEMO_NAME,
    fetch: async (input, init) => {
      if (init?.method === "PUT") {
        gate.asked?.();
        await gate.wait;
      }
      const response = await pod.fetch(input, init);
      if (init?.method === "PUT")
        gate.written?.(String(init.body), input instanceof Request ? input.url : String(input));
      return response;
    },
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  return (folder?: string) => {
    const runtime = new DocumentPersistence(session, undefined, undefined, {
      paper: newPaper(),
      ...(folder && { folder }),
    });
    runtimes.push(runtime);
    return runtime;
  };
}

it("files a draft in its original Drive folder when Back comes before the first write finishes", async () => {
  const hold = Promise.withResolvers<void>();
  const asked = vi.fn();
  const filed: string[] = [];
  const create = await client({
    asked,
    wait: hold.promise,
    written: (_body, url) => {
      if (url.endsWith(".shortcut.ttl")) filed.push(url);
    },
  });
  const { session } = create();
  const folder = `${DEMO_ROOT}drive/`;
  const draft = crypto.randomUUID();
  startInFolder(session, draft, folder);
  window.history.replaceState(null, "", `/docs/new?draft=${draft}`);
  const hook = renderHook(() => useDocument(session, undefined));
  await waitFor(() => expect(hook.result.current.runtime).not.toBeNull());
  const writer = hook.result.current.runtime as DocumentPersistence;
  runtimes.push(writer);
  try {
    await act(async () => {
      append(writer, "Title for a new document");
      void writer.flush();
      await vi.waitFor(() => expect(asked).toHaveBeenCalled(), { timeout: 5000 });
    });
    window.history.replaceState(null, "", "/docs");
  } finally {
    hook.unmount();
    hold.resolve();
  }
  await vi.waitFor(() => expect(writer.stored).toBeDefined(), { timeout: 5000 });
  await vi.waitFor(() => expect(filed).toHaveLength(1), { timeout: 5000 });
  expect(new URL(".", filed[0]).href).toBe(folder);
  expect(router.replace).not.toHaveBeenCalled();
});

it("the folder notice opens Share only on this editor and account, using their latest state", async () => {
  const place = vi.spyOn(placement, "placeNewDocument").mockResolvedValueOnce("added");
  try {
    const create = await client();
    const folder = encodeRef(`${DEMO_ROOT}drive/`);
    const writer = create(folder);
    let active = true;
    Object.assign(writer.session, { active: () => active });
    await writer.open();
    const first = vi.fn();
    writer.shareFromFolder = first;
    append(writer, "Hello");
    await writer.flush();
    expect(place).toHaveBeenCalledWith(
      writer.session,
      folder,
      writer.stored?.url,
      expect.any(Function),
    );
    const show = place.mock.calls[0]?.[3];
    expect(first).not.toHaveBeenCalled();
    const current = vi.fn();
    writer.shareFromFolder = current;
    show?.();
    expect(current).toHaveBeenCalledOnce();
    active = false;
    show?.();
    active = true;
    writer.release();
    show?.();
    expect(first).not.toHaveBeenCalled();
    expect(current).toHaveBeenCalledOnce();
  } finally {
    place.mockRestore();
  }
});

it("does not take a folder from the address of an existing document", async () => {
  const create = await client();
  const saved = create();
  await saved.open();
  append(saved, "A private plan");
  await saved.flush();
  const url = saved.stored?.url;
  if (!url) throw new Error("Document wasn't saved");
  await saved.destroy();
  window.history.replaceState(
    null,
    "",
    `/docs/d/${encodeRef(url)}?folder=${encodeRef(`${DEMO_ROOT}drive/`)}`,
  );
  const opens = vi.spyOn(DocumentPersistence.prototype, "open");
  const hook = renderHook(() => useDocument(saved.session, url));
  try {
    await waitFor(() => expect(hook.result.current.runtime).not.toBeNull());
    expect(opens).toHaveBeenCalledExactlyOnceWith(url, false);
  } finally {
    hook.unmount();
    opens.mockRestore();
  }
});

it("keeps a draft started outside Drive out of a folder added to its address later", async () => {
  const place = vi.spyOn(placement, "placeNewDocument").mockResolvedValueOnce("added");
  try {
    const create = await client();
    const writer = create();
    writer.online = false;
    await writer.open();
    append(writer, "Initial ideas");
    await vi.waitFor(() => expect(writer.localState).toBe("saved"));
    await writer.destroy();
    const reader = new DocumentPersistence(writer.session, writer.draftId, undefined, {
      paper: newPaper(),
      folder: encodeRef(`${DEMO_ROOT}drive/`),
    });
    runtimes.push(reader);
    await reader.open();
    await reader.flush();
    expect(reader.stored?.url).toBeDefined();
    expect(place).not.toHaveBeenCalled();
  } finally {
    place.mockRestore();
  }
});

it("remembers the folder when reopening an offline draft from the Docs list", async () => {
  const filed: string[] = [];
  const create = await client({
    written: (_body, url) => {
      if (url.endsWith(".shortcut.ttl")) filed.push(url);
    },
  });
  const folder = `${DEMO_ROOT}drive/`;
  const writer = create(encodeRef(folder));
  writer.online = false;
  await writer.open();
  append(writer, "Next month");
  await vi.waitFor(() => expect(writer.localState).toBe("saved"));
  await writer.destroy();
  expect(filed).toEqual([]);
  const reader = new DocumentPersistence(writer.session, writer.draftId);
  runtimes.push(reader);
  await reader.open();
  await reader.flush();
  await vi.waitFor(() => expect(filed).toHaveLength(1), { timeout: 5000 });
  expect(new URL(".", filed[0]).href).toBe(folder);
});

// Typing a title while a new document was still being created left the earlier spelling in the
// draft's cache. The next visit then asked the person to choose between their own two titles.
it("reopens a document whose title was finished while it was being created", async () => {
  let release = () => {};
  let asked = false;
  let finished = false;
  let created = false;
  const create = await client({
    asked: () => {
      asked = true;
    },
    wait: new Promise((resolve) => {
      release = resolve;
    }),
    // Typing carries on as the first word of the title reaches the pod, so there is no moment
    // at which everything is saved, and the rest of the title follows.
    written: (body) => {
      if (finished || !body.includes('"Trip"')) return;
      finished = true;
      append(writer, "World");
      void vi
        .waitFor(
          () => {
            expect(created).toBe(true);
            expect(writer.stored?.data.title).toBe("Trip");
          },
          { interval: 1 },
        )
        .then(() => writer.stageTitle("Trip plan for March"));
    },
  });
  const writer = create();
  await writer.open();
  writer.onCreated = () => {
    created = true;
  };
  append(writer, "Hello");
  // The file is made once the typing pauses.
  await vi.waitFor(() => expect(asked).toBe(true), { timeout: 5_000 });
  writer.stageTitle("Trip");
  await vi.waitFor(() => expect(writer.localState).toBe("saved"));
  release();
  const settled = () =>
    vi.waitFor(() => {
      expect(writer.state).toBe("saved");
      expect(writer.hasUnsavedChanges).toBe(false);
    });
  await vi.waitFor(() => expect(writer.stored?.data.title).toBe("Trip plan for March"));
  await settled();
  append(writer, "More");
  void writer.flush();
  await settled();
  const url = writer.stored?.url as string;
  expect(writer.stored?.data.title).toBe("Trip plan for March");
  await writer.destroy();
  const reader = create();
  await reader.open(url);
  await reader.flush();
  expect(reader.conflict).toBeUndefined();
  expect(reader.title).toBe("Trip plan for March");
  expect(reader.body).toContain("Hello");
});

// The file's name is part of its address and never changes, so it is chosen once the title is there.
it("names a new document's file after its whole title, and not after its first letters", async () => {
  const writer = (await client())();
  await writer.open();
  for (const title of ["B", "Bo", "Boat", "Boat club"]) {
    writer.stageTitle(title);
    append(writer, title);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(writer.stored).toBeUndefined();
  }
  await vi.waitFor(() => expect(writer.stored).toBeDefined(), { timeout: 5_000 });
  expect(writer.stored?.url).toMatch(/\/boat-club[^/]*\.ttl$/);
});

it("makes a file for someone who writes without a pause, within a quarter of a minute", async () => {
  const writer = (await client())();
  await writer.open();
  const flush = vi.spyOn(writer, "flush").mockResolvedValue(undefined);
  vi.useFakeTimers();
  writer.stageTitle("Boat club");
  for (let second = 0; second < 14; second++) {
    await vi.advanceTimersByTimeAsync(1_000);
    append(writer, `word ${second}`);
  }
  expect(flush).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(flush).toHaveBeenCalled();
});

it("leaves the file unnamed when the connection is checked, or a save was under way, as the title is typed", async () => {
  const writer = (await client())();
  await writer.open();
  const early = writer.flush();
  writer.stageTitle("Boat");
  append(writer, "Boat");
  await early;
  await writer.reconnect();
  expect(writer.stored).toBeUndefined();
  writer.stageTitle("Boat club");
  // Leaving the page or asking for it saves at once.
  await writer.flush();
  expect(writer.stored?.url).toMatch(/\/boat-club[^/]*\.ttl$/);
});
