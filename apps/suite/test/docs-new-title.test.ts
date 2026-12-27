// @vitest-environment jsdom
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { Blob as NodeBlob } from "node:buffer";
import { createRequire } from "node:module";
import { generateHTML, type JSONContent } from "@tiptap/react";
import { yDocToProsemirrorJSON } from "@tiptap/y-tiptap";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { XmlElement, XmlText } from "yjs";
import { baseExtensions } from "../src/apps/docs/editor/extensions";
import { DocumentPersistence } from "../src/apps/docs/editor/persistence";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";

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
  gate: { asked?: () => void; wait?: Promise<void>; written?: (body: string) => void } = {},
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
      if (init?.method === "PUT") gate.written?.(String(init.body));
      return response;
    },
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  return () => {
    const runtime = new DocumentPersistence(session);
    runtimes.push(runtime);
    return runtime;
  };
}

it("finishes the Drive placement once after Back during the first save, without navigating", async () => {
  let release = () => {};
  const asked = vi.fn();
  const create = await client({
    asked,
    wait: new Promise<void>((resolve) => {
      release = resolve;
    }),
  });
  const writer = create();
  await writer.open();
  const place = vi.fn();
  const navigate = vi.fn();
  writer.onFirstSave = place;
  writer.onCreated = navigate;
  writer.stageTitle("A trip together");
  append(writer, "Keep this");
  const saving = writer.flush();
  await vi.waitFor(() => expect(asked).toHaveBeenCalled(), { timeout: 5000 });
  writer.release();
  release();
  await saving;
  await vi.waitFor(() => expect(place).toHaveBeenCalledOnce());
  expect(place).toHaveBeenCalledWith(writer.stored?.url, "A trip together");
  expect(navigate).not.toHaveBeenCalled();
  expect(writer.stored?.data.body).toContain("Keep this");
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
