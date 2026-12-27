// @vitest-environment jsdom
// AUTHORED-BY Codex
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { Blob as NodeBlob } from "node:buffer";
import { createRequire } from "node:module";
import { SolidPersistence, SolidUpdateStore } from "@jeswr/y-solid";
import { Editor, getSchema, type JSONContent } from "@tiptap/react";
import { prosemirrorJSONToYDoc } from "@tiptap/y-tiptap";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyUpdate, Doc, encodeStateAsUpdate, XmlElement, XmlText } from "yjs";
import { copyDocument } from "../src/apps/docs/editor/copy";
import { rowExportJson } from "../src/apps/docs/editor/export-document";
import { baseExtensions, editorExtensions } from "../src/apps/docs/editor/extensions";
import { deleteDocument } from "../src/apps/docs/editor/operations";
import { DocumentPersistence, loadDocumentContent } from "../src/apps/docs/editor/persistence";
import { pictureOwner } from "../src/apps/docs/editor/picture-queue";
import { savePicture } from "../src/apps/docs/editor/picture-uploads";
import {
  embeddedPageSetup,
  readPageSetup,
  writePageSetup,
} from "../src/apps/docs/lib/editor/page-setup";
import { newPaper } from "../src/apps/docs/lib/editor/paper";
import { docContainerUrls } from "../src/apps/docs/lib/model/layout";
import { createSolidDriveClient } from "../src/apps/drive/lib/client/client";
import { listTrash, restoreItems } from "../src/apps/drive/lib/operations/operations";
import { trashIndexFrom } from "../src/apps/drive/lib/operations/trash-index";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import type { PodSession } from "../src/lib/session/pod-session";

// Browser IndexedDB is exercised by Playwright; the Node tests inspect mirror metadata.
const connections = vi.hoisted(() => new Set<object>());
const mirrors = vi.hoisted(() => new Map<string, Map<string, unknown>>());
const { IDBFactory } = createRequire(`${process.cwd()}/../../packages/solid-offline/package.json`)(
  "fake-indexeddb",
) as { IDBFactory: new () => IDBFactory };
// These adapter tests exercise reconnect without cross-tab notifications.
beforeEach(() => {
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("indexedDB", new IDBFactory());
});
vi.mock("y-indexeddb", () => ({
  IndexeddbPersistence: class {
    whenSynced = Promise.resolve(this);
    closed = false;
    constructor(
      readonly name: string,
      readonly doc: Doc,
    ) {
      if (!mirrors.has(name)) mirrors.set(name, new Map());
      const update = mirrors.get(name)?.get("update") as Uint8Array | undefined;
      if (update) applyUpdate(doc, update);
      doc.on("update", this._storeUpdate);
      connections.add(this);
    }
    save = () => {
      if (this.closed) throw new DOMException("The connection is closed", "InvalidStateError");
      mirrors.get(this.name)?.set("update", encodeStateAsUpdate(this.doc));
    };
    _storeUpdate = this.save;
    async get(key: string) {
      if (this.closed) throw new DOMException("The connection is closed", "InvalidStateError");
      return mirrors.get(this.name)?.get(key);
    }
    async set(key: string, value: unknown) {
      if (this.closed) throw new DOMException("The connection is closed", "InvalidStateError");
      mirrors.get(this.name)?.set(key, value);
    }
    async destroy() {
      this.doc.off("update", this._storeUpdate);
      connections.delete(this);
    }
    async clearData() {
      mirrors.delete(this.name);
    }
  },
  storeState: async (mirror: { save(): void }) => {
    mirror.save();
  },
  clearDocument: async (name: string) => {
    for (const connection of connections) {
      const mirror = connection as { name: string; closed: boolean };
      if (mirror.name === name) mirror.closed = true;
    }
    mirrors.delete(name);
  },
}));
const { mentionSaved } = vi.hoisted(() => ({ mentionSaved: vi.fn(async () => {}) }));
vi.mock("@jeswr/suite-sdk/chips", async (original) => ({
  ...(await original<object>()),
  notifySavedChips: mentionSaved,
}));
const json = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});
async function fixture(paper?: ReturnType<typeof newPaper>) {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  const writes: string[] = [];
  let failSnapshot = false;
  let intercept: typeof fetch | undefined;
  const http: typeof fetch = async (input, init) => {
    if (intercept) return intercept(input, init);
    const url = String(input);
    if (init?.method === "PUT") writes.push(url);
    if (failSnapshot && init?.method === "PUT" && url.includes("/docs/") && url.endsWith(".ttl"))
      return new Response(null, { status: 503 });
    return pod.fetch(input, init);
  };
  const session: PodSession = {
    mode: "demo",
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    displayName: DEMO_NAME,
    fetch: http,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const runtime = new DocumentPersistence(
    session,
    undefined,
    undefined,
    paper ? { paper } : undefined,
  );
  return {
    pod,
    session,
    runtime,
    writes,
    intercept: (value: typeof fetch | undefined) => {
      intercept = value;
    },
    fail: (value: boolean) => {
      failSnapshot = value;
    },
  };
}
const runtimes: DocumentPersistence[] = [];
it("saves an existing document during continuous typing", async () => {
  const { runtime } = await fixture();
  runtimes.push(runtime);
  await runtime.open();
  runtime.rename("Minutes");
  await runtime.flush();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  try {
    const save = vi.spyOn(runtime, "flush");
    for (let key = 0; key < 8; key++) {
      runtime.change(`<p>Line ${key}</p>`, json(`Line ${key}`));
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(save).toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

// Every key wrote the whole document out as HTML twice over and read it back to look for people,
// which was slow to type against in a long report.
it("works out what to save when it saves, not at every key", async () => {
  const { runtime, pod } = await fixture();
  runtimes.push(runtime);
  await runtime.open();
  runtime.rename("Report");
  const schema = getSchema(baseExtensions(vi.fn()));
  const bob = { iri: "https://bob.example/card#me", kind: "person", label: "Bob" };
  const drawn = (text: string, people: object[] = []) =>
    schema.nodeFromJSON({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text }, ...people.map((attrs) => ({ type: "chip", attrs }))],
        },
      ],
    });
  await runtime.flush();
  const keys = ["R", "Re", "Rep"].map((text) => drawn(text));
  const spies = keys.map((key) => vi.spyOn(key, "toJSON"));
  for (const key of keys) runtime.draw(key);
  runtime.draw(drawn("Report for ", [bob]));
  await runtime.flush();
  for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  expect(runtime.json).toMatchObject(drawn("Report for ", [bob]).toJSON());
  expect(runtime.stored?.data.body).toBe(runtime.body);
  expect(runtime.body).toMatch(/^<p>Report for <a .*>Bob<\/a><\/p>$/u);
  expect(mentionSaved).toHaveBeenLastCalledWith(
    expect.anything(),
    runtime.stored?.url,
    [],
    [bob],
    "Report",
  );
  // The same words drawn again are no edit; a letter less is one.
  const version = runtime.stored?.etag;
  runtime.draw(drawn("Report for ", [bob]));
  await runtime.flush();
  expect(runtime.stored?.etag).toBe(version);
  runtime.draw(drawn("Report"));
  await runtime.flush();
  const kept = await (await pod.fetch(runtime.stored?.url as string)).text();
  expect(kept).toContain("<p>Report</p>");
});
it.each([
  "snapshot",
  "companion",
])("round43 unrenamed restore retries its persisted destination after %s deletion is denied", async (denied) => {
  vi.stubGlobal("Blob", NodeBlob);
  const { runtime, session, pod } = await fixture();
  runtimes.push(runtime);
  await runtime.open();
  const paragraph = new XmlElement("paragraph");
  const text = new XmlText();
  text.insert(0, "Confidential plan");
  paragraph.insert(0, [text]);
  runtime.doc.getXmlFragment("prosemirror").insert(0, [paragraph]);
  runtime.rename("Plan");
  runtime.change("<p>Confidential plan</p>", json("Confidential plan"));
  await runtime.flush();
  const url = runtime.stored?.url as string;
  expect(url).toBe(`${DEMO_ROOT}docs/plan.ttl`);
  const log = runtime.stored?.data.updateLog;
  runtime.online = false;
  await runtime.destroy();
  const trashed = await deleteDocument(url, session);
  expect(trashed.failed).toEqual([]);
  const client = createSolidDriveClient({ storageUrl: DEMO_ROOT, fetch: pod.fetch });
  const snapshot = trashed.done.find((entry) => entry.original === url);
  if (!snapshot) throw new Error("Missing snapshot");
  const blocked = trashed.done.find(
    (entry) => entry.original.endsWith("/") === (denied === "companion"),
  );
  if (!blocked) throw new Error("Missing denied entry");
  const interrupted = createSolidDriveClient({
    storageUrl: DEMO_ROOT,
    fetch: async (input, init) =>
      String(input) === blocked.url && init?.method === "DELETE"
        ? new Response(null, { status: 403 })
        : pod.fetch(input, init),
  });
  const first = await restoreItems(interrupted, `${DEMO_ROOT}drive/`, [snapshot]);
  expect(first.failed).toHaveLength(1);
  expect(first.failed[0]?.url).toBe(blocked.url);
  const current = await client.readRdf(`${DEMO_ROOT}drive/.trash/index.ttl`);
  if (!current) throw new Error("Missing trash index");
  const remaining = await listTrash(client, `${DEMO_ROOT}drive/`);
  for (const entry of remaining)
    expect(trashIndexFrom(current.dataset).record(entry.url).restoredLocation).toBe(entry.original);
  const retry = await restoreItems(client, `${DEMO_ROOT}drive/`, remaining);
  expect(retry.failed).toEqual([]);
  expect(retry.done.map((item) => item.url)).toEqual(remaining.map((entry) => entry.original));
  const reopened = new DocumentPersistence(session);
  runtimes.push(reopened);
  await reopened.open(url);
  expect(reopened.state).toBe("saved");
  expect(reopened.stored?.data.updateLog).toBe(log);
  expect(reopened.doc.getXmlFragment("prosemirror").toString()).toBe(
    "<paragraph>Confidential plan</paragraph>",
  );
  expect(await listTrash(client, `${DEMO_ROOT}drive/`)).toEqual([]);
  expect(pod.snapshot().resources.some(([resource]) => resource.includes("(restored)"))).toBe(
    false,
  );
});
it("isolates a newly created document from the previous occupant's shared mirror", async () => {
  vi.stubGlobal("Blob", NodeBlob);
  const { runtime, session } = await fixture();
  runtimes.push(runtime);
  await runtime.open();
  const paragraph = new XmlElement("paragraph");
  const text = new XmlText();
  text.insert(0, "Old content");
  paragraph.insert(0, [text]);
  runtime.doc.getXmlFragment("prosemirror").insert(0, [paragraph]);
  runtime.rename("Plan");
  runtime.change("<p>Old content</p>", json("Old content"));
  await runtime.flush();
  const url = runtime.stored?.url as string;
  runtime.online = false;
  runtime.provider?.destroy();
  expect((await deleteDocument(url, session)).failed).toEqual([]);
  const replacement = new DocumentPersistence(session);
  runtimes.push(replacement);
  await replacement.open();
  replacement.doc.getXmlFragment("prosemirror").insert(0, [new XmlElement("replacement")]);
  replacement.rename("Plan");
  replacement.change("<p>Replacement</p>", json("Replacement"));
  await replacement.flush();
  expect(replacement.stored?.url).toBe(url);
  expect(await replayText(replacement, session)).toBe("<replacement></replacement>");
});
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((runtime) => runtime.destroy()));
  mirrors.clear();
  connections.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
describe("Docs pod and local mirror lifecycle", () => {
  it("previews the local paper and saves it with the first edit", async () => {
    const paper = newPaper("GB");
    const { runtime, writes, session } = await fixture(paper);
    runtimes.push(runtime);
    await runtime.open();
    expect(runtime.blankPaper).toEqual(paper);
    expect(readPageSetup(runtime.doc)).toEqual({});
    runtime.setPage(paper, paper);
    await runtime.flush();
    expect(writes).toEqual([]);
    runtime.rename("Minutes");
    await runtime.flush();
    expect(runtime.blankPaper).toBeUndefined();
    expect(embeddedPageSetup(runtime.stored?.data.body ?? "")).toEqual(paper);
    const other = new DocumentPersistence(session, undefined, undefined, { paper: newPaper("US") });
    runtimes.push(other);
    await other.open(runtime.stored?.url);
    expect(other.blankPaper).toBeUndefined();
    expect(readPageSetup(other.doc)).toEqual(paper);
  });
  it("keeps a header chosen before writing the first line with the selected paper", async () => {
    const paper = newPaper("US");
    const { runtime } = await fixture(paper);
    runtimes.push(runtime);
    await runtime.open();
    runtime.setPage({ ...paper, header: "Report" }, paper);
    await runtime.flush();
    expect(embeddedPageSetup(runtime.stored?.data.body ?? "")).toEqual({
      ...paper,
      header: "Report",
    });
  });
  it("undoing only a page change saves that choice and keeps the words", async () => {
    const { runtime, session } = await fixture();
    runtimes.push(runtime);
    await runtime.open();
    const editor = new Editor({
      extensions: editorExtensions(runtime.doc, session.fetch),
      onUpdate: ({ editor }) => runtime.draw(editor.state.doc),
    });
    try {
      editor.commands.setContent("<p>Signature</p>");
      await runtime.flush();
      const paper = { ...newPaper("GB"), landscape: true as const };
      runtime.setPage(paper, {}, editor);
      await runtime.flush();
      expect(embeddedPageSetup(runtime.stored?.data.body ?? "")).toEqual(paper);
      expect(editor.commands.undo()).toBe(true);
      expect(editor.getText()).toBe("Signature");
      expect(readPageSetup(runtime.doc)).toEqual({});
      await runtime.flush();
      expect(runtime.stored?.data.body).toBe("<p>Signature</p>");
      expect(editor.commands.redo()).toBe(true);
      await runtime.flush();
      expect(embeddedPageSetup(runtime.stored?.data.body ?? "")).toEqual(paper);
    } finally {
      editor.destroy();
    }
  });
  it("keeps an untouched draft off the pod and serializes edits during creation", async () => {
    const { runtime, writes, session } = await fixture();
    runtimes.push(runtime);
    await runtime.open();
    await runtime.flush();
    expect(writes).toEqual([]);
    runtime.doc.getXmlFragment("prosemirror").insert(0, [new XmlElement("paragraph")]);
    runtime.rename("Plan");
    runtime.change("<p>First paragraph</p>", json("First paragraph"));
    runtime.change("<p>Latest paragraph</p>", json("Latest paragraph"));
    await runtime.flush();
    expect(runtime.state).toBe("saved");
    expect(runtime.stored?.data.title).toBe("Plan");
    expect(runtime.stored?.data.body).toBe("<p>Latest paragraph</p>");
    expect(runtime.stored?.data.wordCount).toBe(2);
    expect(mirrors.get(runtime.local?.name as string)?.get("pending")).toBe(0);
    const replay = new Doc();
    const provider = new SolidPersistence({
      doc: replay,
      container: runtime.stored?.data.updateLog as string,
      fetch: session.fetch,
    });
    await provider.whenSynced;
    expect(replay.getXmlFragment("prosemirror").length).toBe(1);
    provider.destroy();
    replay.destroy();
  });
  it("retains failed snapshots for retry and reconciles offline edits", async () => {
    const { runtime, fail } = await fixture();
    runtimes.push(runtime);
    runtime.change("<p>Start</p>", json("Start"));
    await runtime.flush();
    fail(true);
    runtime.change("<p>Retry this</p>", json("Retry this"));
    await runtime.flush();
    expect(runtime.state).toBe("retrying");
    expect(mirrors.get(runtime.local?.name as string)?.get("pending")).toBe(1);
    fail(false);
    await runtime.flush();
    expect(runtime.state).toBe("saved");
    runtime.online = false;
    runtime.change("<p>Offline words</p>", json("Offline words"));
    await runtime.flush();
    expect(runtime.stored?.data.body).toBe("<p>Retry this</p>");
    await runtime.reconnect();
    expect(runtime.stored?.data.body).toBe("<p>Offline words</p>");
    expect(runtime.state).toBe("saved");
  });
  it("surfaces simultaneous title edits and supports keeping the remote title", async () => {
    const { runtime } = await fixture();
    runtimes.push(runtime);
    runtime.rename("Original");
    await runtime.flush();
    const baseline = runtime.stored;
    if (!baseline) throw new Error("Fixture was not created");
    await runtime.store.save(
      baseline,
      { title: "Theirs" },
      { regenerate: () => ({ body: "<p></p>", format: "text/html" }) },
    );
    runtime.rename("Mine");
    await runtime.flush();
    expect(runtime.conflict?.remoteTitle).toBe("Theirs");
    await runtime.resolveTitle(false);
    expect(runtime.title).toBe("Theirs");
    expect(runtime.stored?.data.title).toBe("Theirs");
    expect(runtime.state).toBe("saved");
  });
});

async function replayText(runtime: DocumentPersistence, session: PodSession) {
  const replay = new Doc();
  const provider = new SolidPersistence({
    doc: replay,
    container: runtime.stored?.data.updateLog as string,
    fetch: session.fetch,
  });
  try {
    await provider.whenSynced;
    return replay.getXmlFragment("prosemirror").toString();
  } finally {
    provider.destroy();
    replay.destroy();
  }
}
describe("Docs persistence review regressions", () => {
  it("reopens and resumes a reserved recovery copy without duplicating its log", async () => {
    const f = await fixture();
    const { runtime, session, pod } = f;
    runtimes.push(runtime);
    await runtime.open();
    const paragraph = new XmlElement("paragraph");
    const text = new XmlText();
    text.insert(0, "Original");
    paragraph.insert(0, [text]);
    runtime.doc.getXmlFragment("prosemirror").insert(0, [paragraph]);
    runtime.change("<p>Original</p>", json("Original"));
    await runtime.flush();
    const url = runtime.stored?.url as string;
    const recovered = new DocumentPersistence(session);
    runtimes.push(recovered);
    await recovered.open(url, true);
    text.insert(8, " pending");
    runtime.change("<p>Original pending</p>", json("Original pending"));
    f.intercept(async (input, init) =>
      /-copy(?:-\d+)?\.ttl$/.test(String(input)) &&
      init?.method === "PUT" &&
      new Headers(init.headers).has("if-match")
        ? new Response(null, { status: 503 })
        : pod.fetch(input, init),
    );
    await runtime.reconnect();
    expect(runtime.state).toBe("retrying");
    const owner = JSON.parse(
      mirrors.get(runtime.local?.name as string)?.get("edit") as string,
    ).owner;
    const pending = JSON.parse(
      mirrors.get(runtime.local?.name as string)?.get(`recovery:${owner}`) as string,
    );
    expect(pending.reservation.url).toMatch(/-copy\.ttl$/);
    runtime.online = false;
    await runtime.destroy();
    f.intercept(undefined);
    const reopened = new DocumentPersistence(session);
    runtimes.push(reopened);
    await reopened.open(url);
    await reopened.flush();
    expect(reopened.recoveredCopy).toBe(pending.reservation.url);
    const copy = await reopened.store.read(reopened.recoveredCopy as string);
    expect(copy?.data.body).toBe("<p>Original pending</p>");
    const reader = new DocumentPersistence(session);
    runtimes.push(reader);
    await reader.open(copy?.url);
    expect(await replayText(reader, session)).toBe("<paragraph>Original pending</paragraph>");
    expect(
      pod.snapshot().resources.filter(([resource]) => /-copy(?:-\d+)?\.ttl$/.test(resource)),
    ).toHaveLength(1);
  });
  it("ignores a retired mirror metadata write that rejects after the new Y.Doc is installed", async () => {
    const { runtime, session } = await fixture();
    runtimes.push(runtime);
    await runtime.open();
    const paragraph = new XmlElement("paragraph");
    const text = new XmlText();
    text.insert(0, "Original");
    paragraph.insert(0, [text]);
    runtime.doc.getXmlFragment("prosemirror").insert(0, [paragraph]);
    runtime.change("<p>Original</p>", json("Original"));
    await runtime.flush();
    const recovered = new DocumentPersistence(session);
    runtimes.push(recovered);
    await recovered.open(runtime.stored?.url, true);
    const oldMirror = runtime.local;
    if (!oldMirror) throw new Error("Missing mirror");
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let paused = false;
    const set = oldMirror.set.bind(oldMirror);
    const late = vi.spyOn(oldMirror, "set").mockImplementation(async (key, value) => {
      if (key === "edit") {
        paused = true;
        await gate;
        throw new DOMException("The connection is closed", "InvalidStateError");
      }
      return set(key, value);
    });
    try {
      text.insert(8, " pending");
      runtime.change("<p>Original pending</p>", json("Original pending"));
      await vi.waitFor(() => expect(paused).toBe(true));
      await runtime.reconnect();
      const currentMirror = runtime.local;
      expect(currentMirror?.name).not.toBe(oldMirror.name);
      release();
      await vi.waitFor(() =>
        expect(late.mock.settledResults.every((result) => result.type !== "incomplete")).toBe(true),
      );
      await runtime.flush();
      expect(runtime.local).toBe(currentMirror);
      expect(runtime.doc.getXmlFragment("prosemirror").toString()).toBe(
        "<paragraph>Original</paragraph>",
      );
      expect(await replayText(runtime, session)).toBe("<paragraph>Original</paragraph>");
    } finally {
      release();
      late.mockRestore();
    }
  });
  it("keeps saving a document created here after its saved copies were cleared", async () => {
    const { runtime, session } = await fixture();
    runtimes.push(runtime);
    await runtime.open();
    const paragraph = new XmlElement("paragraph");
    const text = new XmlText();
    text.insert(0, "First");
    paragraph.insert(0, [text]);
    runtime.doc.getXmlFragment("prosemirror").insert(0, [paragraph]);
    runtime.change("<p>First</p>", json("First"));
    await runtime.flush();
    const url = runtime.stored?.url as string;
    const draft = [...mirrors.keys()].find((name) => name.startsWith("suite.docs.draft:"));
    // "Clear saved copies" in another tab deletes both, which closes them here.
    const { clearDocument } = await import("y-indexeddb");
    for (const name of [draft, runtime.local?.name]) await clearDocument(name as string);
    text.insert(5, " and second");
    runtime.rename("Named later");
    runtime.change("<p>First and second</p>", json("First and second"));
    await runtime.flush();
    expect(runtime.state).toBe("saved");
    const saved = await new DocumentPersistence(session).store.read(url);
    expect(saved?.data.title).toBe("Named later");
    expect(saved?.data.body).toContain("First and second");
    // The cleared draft is not made again.
    expect(mirrors.has(draft as string)).toBe(false);
  });
  it("preserves another tab's pending rename when a body-only snapshot is saved", async () => {
    const { runtime, session } = await fixture();
    runtimes.push(runtime);
    await runtime.open();
    runtime.doc.getXmlFragment("prosemirror").insert(0, [new XmlElement("paragraph")]);
    runtime.rename("Original title");
    await runtime.flush();
    const url = runtime.stored?.url as string;
    const other = new DocumentPersistence(session);
    runtimes.push(other);
    await other.open(url);
    runtime.online = false;
    runtime.rename("Pending rename in A");
    await vi.waitFor(() =>
      expect(mirrors.get(runtime.local?.name as string)?.get("title")).toBe("Pending rename in A"),
    );
    other.change("<p>Body from B</p>", json("Body from B"));
    await other.flush();
    expect(other.stored?.data.title).toBe("Original title");
    expect(mirrors.get(runtime.local?.name as string)?.get("pending")).toBe(1);
    expect(
      JSON.parse(mirrors.get(runtime.local?.name as string)?.get("edit") as string).title,
    ).toBe("Pending rename in A");
    await runtime.destroy();
    const reopened = new DocumentPersistence(session);
    runtimes.push(reopened);
    await reopened.open(url);
    expect(reopened.title).toBe("Pending rename in A");
    await reopened.flush();
    expect(reopened.stored?.data.title).toBe("Pending rename in A");
  });
  it("exports the current recovery mirror from the document list after editing and saving", async () => {
    const { runtime, session } = await fixture();
    runtimes.push(runtime);
    await runtime.open();
    const paragraph = new XmlElement("paragraph");
    const text = new XmlText();
    text.insert(0, "Original");
    paragraph.insert(0, [text]);
    runtime.doc.getXmlFragment("prosemirror").insert(0, [paragraph]);
    runtime.change("<p>Original</p>", json("Original"));
    await runtime.flush();
    const recovered = new DocumentPersistence(session);
    runtimes.push(recovered);
    const url = runtime.stored?.url as string;
    await recovered.open(url, true);
    const recoveredText = (recovered.doc.getXmlFragment("prosemirror").get(0) as XmlElement).get(
      0,
    ) as XmlText;
    recoveredText.insert(8, " recovered edit");
    recovered.change("<p>Original recovered edit</p>", json("Original recovered edit"));
    await recovered.flush();
    expect(await rowExportJson(url, session)).toEqual(json("Original recovered edit"));
  });
  it("reloads a retired saved mirror into a fresh document without merging its old identities", async () => {
    const { runtime, session } = await fixture();
    runtimes.push(runtime);
    await runtime.open();
    runtime.doc.getXmlFragment("prosemirror").insert(0, [new XmlElement("original")]);
    runtime.rename("Reopened log transfer");
    await runtime.flush();
    const stored = runtime.stored;
    if (!stored) throw new Error("Missing fixture");
    await runtime.destroy();
    const container = (stored.data.updateLog as string).replace("updates/", "updates-123/");
    const recovered = new Doc();
    recovered.getMap("document").set("instanceId", stored.data.instanceId);
    recovered.getXmlFragment("prosemirror").insert(0, [new XmlElement("paragraph")]);
    await new SolidUpdateStore({ container, fetch: session.fetch }).appendUpdate(
      encodeStateAsUpdate(recovered),
    );
    recovered.destroy();
    await runtime.store.save(
      stored,
      { updateLog: container },
      {
        regenerate: () => ({ body: runtime.body, format: "text/html" }),
      },
    );
    const reopened = new DocumentPersistence(session);
    runtimes.push(reopened);
    await reopened.open(stored.url);
    expect(reopened.doc.getXmlFragment("prosemirror").toString()).toBe("<paragraph></paragraph>");
    expect(reopened.recoveredCopy).toBeUndefined();
    await reopened.flush();
    expect(reopened.state).toBe("saved");
    const replay = await replayText(reopened, session);
    expect(replay).toBe("<paragraph></paragraph>");
  });
  it("recovery leaves another tab's mirror usable and its next edit durable", async () => {
    const { runtime, session } = await fixture();
    runtimes.push(runtime);
    await runtime.open();
    runtime.doc.getXmlFragment("prosemirror").insert(0, [new XmlElement("paragraph")]);
    runtime.rename("Shared mirror");
    await runtime.flush();
    const recovered = new DocumentPersistence(session);
    runtimes.push(recovered);
    await recovered.open(runtime.stored?.url, true);
    expect(() =>
      runtime.doc.getXmlFragment("prosemirror").insert(1, [new XmlElement("paragraph")]),
    ).not.toThrow();
    runtime.change("<p>Local edit</p>", json("Local edit"));
    expect(mirrors.get(runtime.local?.name as string)?.get("update")).toEqual(
      encodeStateAsUpdate(runtime.doc),
    );
  });
  it("reopens a closed mirror connection without throwing or dropping the next edit", async () => {
    const { runtime } = await fixture();
    runtimes.push(runtime);
    await runtime.open();
    runtime.rename("Closed mirror");
    await runtime.flush();
    (runtime.local as unknown as { closed: boolean }).closed = true;
    expect(() =>
      runtime.doc.getXmlFragment("prosemirror").insert(0, [new XmlElement("paragraph")]),
    ).not.toThrow();
    runtime.change("<p>Survives closure</p>", json("Survives closure"));
    await runtime.flush();
    expect(runtime.state).toBe("saved");
    expect(mirrors.get(runtime.local?.name as string)?.get("update")).toEqual(
      encodeStateAsUpdate(runtime.doc),
    );
  });
  it("reopens a closed mirror for an offline title-only edit", async () => {
    const { runtime } = await fixture();
    runtimes.push(runtime);
    await runtime.open();
    runtime.rename("Before closure");
    await runtime.flush();
    const closed = runtime.local;
    (closed as unknown as { closed: boolean }).closed = true;
    runtime.online = false;
    runtime.rename("Durable offline title");
    await vi.waitFor(() => expect(runtime.local).not.toBe(closed));
    await vi.waitFor(() =>
      expect(mirrors.get(runtime.local?.name as string)?.get("title")).toBe(
        "Durable offline title",
      ),
    );
    expect(mirrors.get(runtime.local?.name as string)?.get("pending")).toBe(1);
  });
  it("follows recovery mirrors offline and preserves pending edits through another recovery", async () => {
    const f = await fixture();
    const { runtime, session } = f;
    runtimes.push(runtime);
    await runtime.open();
    const paragraph = new XmlElement("paragraph");
    const text = new XmlText();
    text.insert(0, "Original");
    paragraph.insert(0, [text]);
    runtime.doc.getXmlFragment("prosemirror").insert(0, [paragraph]);
    runtime.change("<p>Original</p>", json("Original"));
    await runtime.flush();
    const url = runtime.stored?.url as string;
    const first = new DocumentPersistence(session);
    runtimes.push(first);
    await first.open(url, true);
    first.online = false;
    const firstText = (first.doc.getXmlFragment("prosemirror").get(0) as XmlElement).get(
      0,
    ) as XmlText;
    firstText.insert(8, " offline");
    first.change("<p>Original offline</p>", json("Original offline"));
    await first.destroy();
    f.intercept(async () => {
      throw new TypeError("offline");
    });
    const offline = new DocumentPersistence(session);
    runtimes.push(offline);
    await offline.open(url);
    expect(offline.online).toBe(false);
    expect(offline.doc.getXmlFragment("prosemirror").toString()).toBe(
      "<paragraph>Original offline</paragraph>",
    );
    await offline.destroy();
    f.intercept(undefined);
    const second = new DocumentPersistence(session);
    runtimes.push(second);
    await second.open(url, true);
    const reopened = new DocumentPersistence(session);
    runtimes.push(reopened);
    await reopened.open(url);
    await reopened.flush();
    expect(reopened.state).toBe("saved");
    expect(await replayText(reopened, session)).toBe("<paragraph>Original</paragraph>");
    const copy = await reopened.store.read(reopened.recoveredCopy as string);
    expect(copy?.data.body).toBe("<p>Original offline</p>");
    expect(mirrors.get(first.local?.name as string)?.get("pending")).toBe(0);
  });
  it("retains a rename made during creation when the next snapshot fails and the document reopens", async () => {
    const f = await fixture();
    const { runtime, session, pod } = f;
    runtimes.push(runtime);
    await runtime.open();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let creating = false;
    f.intercept(async (input, init) => {
      if (
        init?.method === "PUT" &&
        String(input).endsWith(".ttl") &&
        String(input).includes("/docs/")
      ) {
        if (new Headers(init.headers).has("if-match")) return new Response(null, { status: 503 });
        creating = true;
        await gate;
      }
      return pod.fetch(input, init);
    });
    runtime.rename("Original title");
    const writing = runtime.flush();
    await vi.waitFor(() => expect(creating).toBe(true));
    runtime.rename("Renamed while creating");
    release();
    await writing;
    expect(runtime.state).toBe("retrying");
    runtime.online = false;
    await runtime.destroy();
    const reopened = new DocumentPersistence(session);
    runtimes.push(reopened);
    await reopened.open(runtime.stored?.url);
    expect(reopened.title).toBe("Renamed while creating");
    expect(reopened.state).not.toBe("saved");
    f.intercept(undefined);
    await reopened.flush();
    expect(reopened.stored?.data.title).toBe("Renamed while creating");
    expect(reopened.state).toBe("saved");
  });
  it("resumes creation after the initial log read fails without duplicating the document", async () => {
    const f = await fixture();
    const { runtime, pod, session } = f;
    runtimes.push(runtime);
    await runtime.open();
    const created = vi.fn();
    runtime.onCreated = created;
    runtime.doc.getXmlFragment("prosemirror").insert(0, [new XmlElement("paragraph")]);
    f.intercept(async (input, init) =>
      String(input).endsWith("/updates/") && (init?.method ?? "GET") === "GET"
        ? new Response(null, { status: 503 })
        : pod.fetch(input, init),
    );
    runtime.rename("Resume creation");
    await runtime.flush();
    const url = runtime.stored?.url;
    expect(runtime.state).toBe("retrying");
    expect(created).not.toHaveBeenCalled();
    f.intercept(undefined);
    runtime.change("<p>Edited while creating</p>", json("Edited while creating"));
    await runtime.flush();
    expect(runtime.stored?.data.body).toBe("<p>Edited while creating</p>");
    expect(runtime.stored?.url).toBe(url);
    expect(runtime.provider?.synced).toBe(true);
    expect(created).toHaveBeenCalledExactlyOnceWith(url);
    expect(mirrors.has(`suite.docs.draft:${session.webId}`)).toBe(false);
    expect(await replayText(runtime, session)).toContain("paragraph");
    expect(runtime.state).toBe("saved");
  });
  it("keeps full-state retry pending until the log really contains the latest edit", async () => {
    const f = await fixture();
    const { runtime, pod, session } = f;
    runtimes.push(runtime);
    runtime.doc.getXmlFragment("prosemirror").insert(0, [new XmlElement("old")]);
    runtime.rename("Retry log");
    await runtime.flush();
    f.intercept(async (input, init) =>
      init?.method === "PUT" && String(input).includes("/updates/")
        ? new Response(null, { status: 503 })
        : pod.fetch(input, init),
    );
    runtime.doc.getXmlFragment("prosemirror").insert(1, [new XmlElement("latest")]);
    await runtime.provider?.flush();
    runtime.change("<p>Latest</p>", json("Latest"));
    await runtime.flush();
    expect(runtime.state).toBe("retrying");
    expect(mirrors.get(runtime.local?.name as string)?.get("pending")).toBe(1);
    f.intercept(undefined);
    await runtime.flush();
    expect(await replayText(runtime, session)).toContain("latest");
    expect(runtime.state).toBe("saved");
    expect(mirrors.get(runtime.local?.name as string)?.get("pending")).toBe(0);
  });
  it("retains the pending title baseline across reopen and surfaces a remote rename", async () => {
    const { runtime, session } = await fixture();
    runtimes.push(runtime);
    await runtime.open();
    runtime.doc.getXmlFragment("prosemirror").insert(0, [new XmlElement("paragraph")]);
    runtime.rename("Original title");
    await runtime.flush();
    const original = runtime.stored;
    if (!original) throw new Error("Missing document");
    runtime.online = false;
    runtime.rename("Local title");
    runtime.change("<p>Local body</p>", json("Local body"));
    await runtime.destroy();
    await runtime.store.save(
      original,
      { title: "Remote title" },
      { regenerate: () => ({ body: original.data.body, format: "text/html" }) },
    );
    const reopened = new DocumentPersistence(session);
    runtimes.push(reopened);
    await reopened.open(original.url);
    reopened.capture("<p>Local body</p>", json("Local body"));
    await reopened.flush();
    expect(reopened.conflict?.remoteTitle).toBe("Remote title");
    expect((await reopened.store.read(original.url))?.data.title).toBe("Remote title");
    await reopened.resolveTitle(false);
    expect(reopened.stored?.data.body).toBe("<p>Local body</p>");
  });
  it("backs off and saves after reconnect synchronization temporarily fails", async () => {
    const { runtime } = await fixture();
    runtimes.push(runtime);
    runtime.rename("Reconnect");
    await runtime.flush();
    runtime.online = false;
    runtime.change("<p>After offline</p>", json("After offline"));
    vi.useFakeTimers();
    await vi.advanceTimersByTimeAsync(2000);
    const previous = runtime.provider as SolidPersistence;
    const sync = vi.spyOn(previous, "sync").mockRejectedValueOnce(new TypeError("unavailable"));
    await runtime.reconnect();
    expect(runtime.state).toBe("retrying");
    await vi.advanceTimersByTimeAsync(4000);
    expect(sync).toHaveBeenCalledOnce();
    expect(previous.destroyed).toBe(true);
    expect(runtime.provider).not.toBe(previous);
    expect(runtime.state).toBe("saved");
    expect(runtime.stored?.data.body).toBe("<p>After offline</p>");
  });
  it("opens a durable local copy before an offline pod read and reconciles on reconnect", async () => {
    const f = await fixture();
    const { runtime, session } = f;
    runtimes.push(runtime);
    await runtime.open();
    runtime.doc.getXmlFragment("prosemirror").insert(0, [new XmlElement("paragraph")]);
    runtime.rename("Cached title");
    await runtime.flush();
    runtime.online = false;
    const paragraph = runtime.doc.getXmlFragment("prosemirror").get(0) as XmlElement;
    const text = new XmlText();
    paragraph.insert(0, [text]);
    text.insert(0, "Durable offline");
    runtime.change("<p>Durable offline</p>", json("Durable offline"));
    await runtime.destroy();
    f.intercept(async () => {
      throw new TypeError("offline");
    });
    const reopened = new DocumentPersistence(session);
    runtimes.push(reopened);
    await reopened.open(runtime.stored?.url);
    expect(reopened.local).toBeDefined();
    expect(reopened.doc.getXmlFragment("prosemirror").toString()).toContain("offline");
    expect(reopened.title).toBe("Cached title");
    expect(reopened.online).toBe(false);
    reopened.capture("<p>Durable offline</p>", json("Durable offline"));
    f.intercept(undefined);
    await reopened.reconnect();
    expect(reopened.stored?.data.body).toBe("<p>Durable offline</p>");
    expect(reopened.provider?.synced).toBe(true);
    expect(await replayText(reopened, session)).toContain("offline");
  });
  it("finishes initial Yjs reconciliation before exposing a cached document for editing", async () => {
    const f = await fixture();
    const { runtime, session, pod } = f;
    runtimes.push(runtime);
    await runtime.open();
    runtime.doc.getXmlFragment("prosemirror").insert(0, [new XmlElement("paragraph")]);
    runtime.rename("Delayed reconciliation");
    await runtime.flush();
    await runtime.destroy();
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let loading = false;
    f.intercept(async (input, init) => {
      if (String(input).endsWith("/updates/") && (init?.method ?? "GET") === "GET") {
        loading = true;
        await gate;
      }
      return pod.fetch(input, init);
    });
    const reopened = new DocumentPersistence(session);
    runtimes.push(reopened);
    let editable = false;
    const opening = reopened.open(runtime.stored?.url).then(() => {
      editable = true;
    });
    await vi.waitFor(() => expect(loading).toBe(true));
    // Drain the cached-open microtasks while the network merge remains gated.
    for (let i = 0; i < 20; i++) await Promise.resolve();
    try {
      expect(editable).toBe(false);
    } finally {
      release();
      await opening;
    }
    expect(reopened.provider?.synced).toBe(true);
  });
  it("aborts an open whose pod read resolves after destruction without leaking mirrors or providers", async () => {
    const { runtime, session } = await fixture();
    runtimes.push(runtime);
    runtime.doc.getXmlFragment("prosemirror").insert(0, [new XmlElement("paragraph")]);
    runtime.rename("Late open");
    await runtime.flush();
    const opened = new DocumentPersistence(session);
    const read = vi.spyOn(opened.store, "read");
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    read.mockImplementation(async () => {
      await gate;
      return runtime.stored;
    });
    const pending = opened.open(runtime.stored?.url).catch((error: unknown) => error);
    // Let open enter its network read, regardless of whether IndexedDB is opened first.
    await vi.waitFor(() => expect(read).toHaveBeenCalled());
    await opened.destroy();
    const active = connections.size;
    release?.();
    await pending;
    expect(connections.size).toBe(active);
    expect(opened.provider?.destroyed ?? true).toBe(true);
  });
});

it("asks about a mismatched title when resuming legacy pending metadata without a baseline", async () => {
  const { runtime, session } = await fixture();
  runtimes.push(runtime);
  runtime.doc.getXmlFragment("prosemirror").insert(0, [new XmlElement("paragraph")]);
  runtime.rename("Current remote title");
  await runtime.flush();
  const url = runtime.stored?.url as string;
  await runtime.destroy();
  mirrors.get(runtime.local?.name as string)?.set("pending", 1);
  mirrors.get(runtime.local?.name as string)?.set("title", "Older cached title");
  mirrors.get(runtime.local?.name as string)?.delete("edit");
  const reopened = new DocumentPersistence(session);
  runtimes.push(reopened);
  await reopened.open(url);
  await reopened.flush();
  expect(reopened.conflict?.remoteTitle).toBe("Current remote title");
  expect((await reopened.store.read(url))?.data.title).toBe("Current remote title");
});

it("keeps the offline banner state while a background reconnect waits for the browser network", async () => {
  const { runtime } = await fixture();
  runtimes.push(runtime);
  runtime.rename("Wait for network");
  await runtime.flush();
  runtime.online = false;
  runtime.change("<p>Still offline</p>", json("Still offline"));
  vi.stubGlobal("navigator", { onLine: false });
  const sync = vi.spyOn(runtime.provider as SolidPersistence, "sync");
  await runtime.reconnect();
  expect(runtime.online).toBe(false);
  expect(sync).not.toHaveBeenCalled();
  expect(runtime.stored?.data.body).not.toBe("<p>Still offline</p>");
  vi.stubGlobal("navigator", { onLine: true });
  await runtime.reconnect();
  expect(runtime.online).toBe(true);
  expect(runtime.stored?.data.body).toBe("<p>Still offline</p>");
});

it("notifies only locally added people after save, excluding loaded/imported/remote chips and typo edits", async () => {
  const { runtime, session } = await fixture();
  runtimes.push(runtime);
  await runtime.open();
  const bob = { iri: "https://bob.example/#me", label: "Bob", kind: "person" };
  const cat = { iri: "https://cat.example/#me", label: "Cat", kind: "person" };
  const edit = (refs: (typeof bob)[], local: boolean, text = "Private body") => {
    const content: JSONContent = {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text }, ...refs.map((attrs) => ({ type: "chip", attrs }))],
        },
      ],
    };
    const seed = prosemirrorJSONToYDoc(getSchema(baseExtensions(session.fetch)), content);
    const fragment = runtime.doc.getXmlFragment("prosemirror");
    runtime.doc.transact(() => {
      fragment.delete(0, fragment.length);
      applyUpdate(runtime.doc, encodeStateAsUpdate(seed));
    });
    seed.destroy();
    runtime.change(
      `<p>${text}${refs.map((ref) => `<a href="${ref.iri}" data-chip data-chip-kind="person" data-chip-label="${ref.label}">${ref.label}</a>`).join("")}</p>`,
      content,
      local,
    );
  };
  const recipients = () =>
    mentionSaved.mock.calls.flatMap(
      (call) => (call as unknown as [unknown, unknown, unknown, (typeof bob)[]])[3],
    );
  mentionSaved.mockClear();
  edit([bob], false);
  await runtime.flush();
  expect(recipients()).toEqual([]);
  edit([bob], true, "Fixed a private typo");
  await runtime.flush();
  expect(recipients()).toEqual([]);
  edit([bob, cat], true);
  await runtime.flush();
  expect(recipients()).toEqual([cat]);
  expect(mentionSaved).toHaveBeenLastCalledWith(
    session,
    runtime.stored?.url,
    [],
    [cat],
    runtime.stored?.data.title,
  );
  expect(mentionSaved.mock.lastCall).not.toContain("Private body");
  // Writing on, and saving again, tells nobody a second time.
  edit([bob, cat], true, "More words");
  await runtime.flush();
  await runtime.flush();
  expect(recipients()).toEqual([cat]);
});
describe("a document that no longer takes its writer's changes", () => {
  const words = async (runtime: DocumentPersistence, text: string) => {
    const seed = prosemirrorJSONToYDoc(getSchema(baseExtensions(vi.fn())), json(text));
    applyUpdate(runtime.doc, encodeStateAsUpdate(seed));
    seed.destroy();
    runtime.change(`<p>${text}</p>`, json(text));
    await runtime.flush();
  };
  /** Refuses what `denied` names; everything else reaches the pod. */
  const refusing =
    (
      pod: { fetch: typeof fetch },
      asked: string[],
      denied: (url: string, method: string) => boolean,
    ) =>
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      const method = (input instanceof Request ? input.method : init?.method) ?? "GET";
      if (!denied(url, method)) return pod.fetch(input, init);
      asked.push(`${method} ${url}`);
      return new Response(null, { status: 403 });
    };
  const open = async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const f = await fixture();
    runtimes.push(f.runtime);
    await f.runtime.open();
    f.runtime.rename("Harbour plan");
    await words(f.runtime, "First words");
    expect(f.runtime.state).toBe("saved");
    return { ...f, url: f.runtime.stored?.url as string };
  };
  afterEach(() => vi.useRealTimers());
  const intoDocs = (url: string, method: string) =>
    ["PUT", "POST", "PATCH"].includes(method) && url.includes("/docs/harbour-plan");

  const intoDocsOf = (url: string) => (address: string, method: string) =>
    method !== "GET" && (address === url || address.startsWith(url.replace(/\.ttl$/, "/")));

  it("keeps the words on the device, asks only now and then, and saves once it may", async () => {
    const { runtime, pod, intercept, url } = await open();
    const asked: string[] = [];
    intercept(refusing(pod, asked, intoDocs));
    await words(runtime, "Words the pod refused");
    expect(runtime).toMatchObject({ refused: true, state: "failed", localState: "saved" });
    expect(runtime.hasUnsentChanges).toBe(true);
    // Neither time nor more typing sends anything for a while.
    const before = asked.length;
    await words(runtime, "More words the pod refused");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(asked).toHaveLength(before);
    expect(runtime).toMatchObject({ refused: true, localState: "saved" });
    intercept(undefined);
    await vi.advanceTimersByTimeAsync(31_000);
    await vi.waitFor(() => expect(runtime.state).toBe("saved"));
    expect(runtime.refused).toBe(false);
    expect((await runtime.store.read(url))?.data.body).toContain("More words the pod refused");
  });

  it("tells a refusal from a lost connection", async () => {
    const { runtime, intercept } = await open();
    intercept(async () => {
      throw new TypeError("Failed to fetch");
    });
    await words(runtime, "Words on a train");
    expect(runtime).toMatchObject({ refused: false, state: "retrying", localState: "saved" });
  });

  it.each([
    "writing",
    "reading and writing",
  ])("puts the changes in a copy when %s is refused, and leaves the document alone", async (what) => {
    const { runtime, pod, session, intercept, url } = await open();
    const denied = (address: string, method: string) =>
      what === "writing"
        ? intoDocs(address, method) && !address.includes("recovered") && !address.includes("copy")
        : /\/docs\/harbour-plan(\.ttl|\/)/.test(address);
    intercept(refusing(pod, [], denied));
    await words(runtime, "Words to keep");
    expect(runtime.refused).toBe(true);
    const copy = (await runtime.keepChangesAsCopy()) as string;
    expect(copy).toBeTruthy();
    expect(copy).not.toBe(url);
    expect(runtime).toMatchObject({ refused: false, readOnly: true });
    expect((await new DocumentPersistence(session).store.read(copy))?.data.body).toContain(
      "Words to keep",
    );
    intercept(undefined);
    expect((await runtime.store.read(url))?.data.body).not.toContain("Words to keep");
  });

  it("still offers the changes when the document can't be opened again at all", async () => {
    const { runtime, pod, session, intercept, url } = await open();
    intercept(refusing(pod, [], (address) => /\/docs\/harbour-plan(\.ttl|\/)/.test(address)));
    await words(runtime, "Words to keep");
    await runtime.destroy();
    const later = new DocumentPersistence(session);
    runtimes.push(later);
    await later.open(url);
    expect(later).toMatchObject({ closedToReader: true, readOnly: true });
    await later.resolveAccessConflict(true);
    expect((await later.store.read(later.recoveredCopy as string))?.data.body).toContain(
      "Words to keep",
    );
  });

  // The copy used to take these from the last version the pod accepted, or from the pod alone.
  it("keeps the header and the pictures the document didn't take in the copy", async () => {
    const { runtime, pod, session, intercept, url } = await open();
    intercept(refusing(pod, [], intoDocsOf(url)));
    const src = `${docContainerUrls(url).assets}quay.png`;
    const picture = new NodeBlob(["pixels"], { type: "image/png" }) as Blob;
    savePicture(
      src,
      picture,
      async () => {
        throw new Error("Upload failed");
      },
      pictureOwner(session, runtime.stored),
    );
    const content = {
      type: "doc",
      content: [...json("Words to keep").content, { type: "image", attrs: { src } }],
    };
    const seed = prosemirrorJSONToYDoc(getSchema(baseExtensions(vi.fn())), content);
    applyUpdate(runtime.doc, encodeStateAsUpdate(seed));
    writePageSetup(runtime.doc, { header: "Draft for the board" });
    runtime.change("", content);
    await runtime.flush();
    expect(runtime.refused).toBe(true);
    const leaving = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leaving()).toBe(true);
    const copy = (await runtime.keepChangesAsCopy()) as string;
    const kept = await new DocumentPersistence(session).store.read(copy);
    expect(embeddedPageSetup(kept?.data.body ?? "")).toEqual({ header: "Draft for the board" });
    expect(kept?.data.body).not.toContain("Image unavailable");
    const saved = await pod.fetch(`${docContainerUrls(copy).assets}quay.png`);
    expect(await saved.text()).toBe("pixels");
    expect(leaving()).toBe(false);
  });

  it("doesn't export or copy what may no longer be read as if it were current", async () => {
    const { runtime, pod, session, intercept, url } = await open();
    intercept(refusing(pod, [], (address) => /\/docs\/harbour-plan(\.ttl|\/)/.test(address)));
    await words(runtime, "Words to keep");
    await runtime.destroy();
    await expect(loadDocumentContent(url, session)).rejects.toMatchObject({ status: 403 });
  });
});
it("copies a document with a picture that never reached the pod", async () => {
  const { runtime, session } = await fixture();
  runtimes.push(runtime);
  await runtime.open();
  runtime.rename("Quay plan");
  await runtime.flush();
  const stored = runtime.stored as NonNullable<typeof runtime.stored>;
  const src = `${docContainerUrls(stored.url).assets}quay.png`;
  const copy = await copyDocument(runtime.store, stored, session, {
    type: "doc",
    content: [...json("Words").content, { type: "image", attrs: { src, alt: "The quay" } }],
  });
  expect(copy.data.body).toContain("Words");
  expect(copy.data.body).toContain("[Image unavailable: The quay]");
});
