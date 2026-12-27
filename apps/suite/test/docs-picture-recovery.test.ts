// AUTHORED-BY GPT-6.3 Astra
// @vitest-environment jsdom
import { Blob as NodeBlob, File as NodeFile } from "node:buffer";
import { createRequire } from "node:module";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Editor } from "@tiptap/react";
import { createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ImageUpload } from "../src/apps/docs/components/image-upload";
import { copyDocument } from "../src/apps/docs/editor/copy";
import { documentImageConsent } from "../src/apps/docs/editor/document-fetch";
import { editorExtensions } from "../src/apps/docs/editor/extensions";
import { insertPictures, picturePosition } from "../src/apps/docs/editor/insert-pictures";
import { resumeListedPictures, resumePictures } from "../src/apps/docs/editor/pending-pictures";
import { DocumentPersistence } from "../src/apps/docs/editor/persistence";
import {
  keepPicture,
  type PictureOwner,
  pendingPictures,
  pictureOwner,
  readPicture,
} from "../src/apps/docs/editor/picture-queue";
import { pictureUpload, savePicture } from "../src/apps/docs/editor/picture-uploads";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { buildDemoSeed, DEMO_NAME, DEMO_ROOT, DEMO_WEBID } from "../src/lib/demo-pod/seed";
import { settleCopies } from "../src/lib/session/device-databases";
import { closeOpenCopies } from "../src/lib/session/open-copies";
import type { PodSession } from "../src/lib/session/pod-session";

const { IDBFactory, IDBKeyRange: KeyRange } = createRequire(
  `${process.cwd()}/../../packages/solid-offline/package.json`,
)("fake-indexeddb") as { IDBFactory: new () => IDBFactory; IDBKeyRange: typeof IDBKeyRange };
const cleanups: (() => void)[] = [];
const file = () =>
  new NodeFile(["pixels"], "picture.png", { type: "image/png" }) as unknown as File;
const beforeUnload = () => {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IDBKeyRange", KeyRange);
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal("BroadcastChannel", undefined);
  HTMLElement.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => "blob:picture");
      static revokeObjectURL = vi.fn();
    },
  );
});
afterEach(async () => {
  cleanup();
  for (const clean of cleanups.splice(0)) clean();
  await closeOpenCopies(DEMO_WEBID);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function fixture() {
  const pod = createDemoPod({ root: DEMO_ROOT, seed: await buildDemoSeed(Date.now()) });
  let active = true;
  let upload: typeof fetch = async () => new Response(null, { status: 503 });
  const puts: string[] = [];
  const session: PodSession = {
    mode: "demo",
    webId: DEMO_WEBID,
    storageUrl: DEMO_ROOT,
    displayName: DEMO_NAME,
    subscribe: pod.subscribe,
    reset: async () => {},
    active: () => active,
    fetch: async (input, init) => {
      if (init?.method === "PUT" && String(input).endsWith(".png")) {
        puts.push(String(input));
        return upload(input, init);
      }
      return pod.fetch(input, init);
    },
  };
  const open = async (url?: string) => {
    const runtime = new DocumentPersistence(session);
    await runtime.open(url);
    return runtime;
  };
  const initial = await open();
  initial.rename("Walk");
  await initial.flush();
  const url = initial.stored?.url as string;
  const edit = (runtime: DocumentPersistence) => {
    const editor = new Editor({
      extensions: editorExtensions(runtime.doc, session.fetch, documentImageConsent(runtime)),
      onUpdate: ({ editor }) => runtime.draw(editor.state.doc),
    });
    cleanups.push(() => editor.destroy());
    return editor;
  };
  const editor = edit(initial);
  const insert = async () => {
    const src = (await insertPictures(editor, initial, file()))?.[0]?.src;
    expect(src).toMatch(/\/assets\/[a-f0-9-]+\.png$/);
    await initial.flush();
    expect(initial.stored?.data.body).toContain(src);
    return src as string;
  };
  return {
    pod,
    session,
    owner: pictureOwner(session, initial.stored) as PictureOwner,
    initial,
    url,
    editor,
    puts,
    open,
    edit,
    insert,
    active(value: boolean) {
      active = value;
    },
    upload(next: typeof fetch) {
      upload = next;
    },
    queued: async () => (await settleCopies([session], { remove: false })).queued,
    close: async () => {
      editor.destroy();
      await closeOpenCopies(session.webId);
    },
  };
}

it("saves a replacement with its caption before sending it and resumes after closing", async () => {
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value: () => [new DOMRect()],
  });
  Object.defineProperty(Range.prototype, "getBoundingClientRect", {
    configurable: true,
    value: () => new DOMRect(),
  });
  const f = await fixture();
  f.upload(f.pod.fetch);
  const original = await f.insert();
  await vi.waitFor(async () => expect(await f.queued()).toBe(0));
  f.editor.commands.setNodeSelection(picturePosition(f.editor, original) as number);
  f.editor.commands.updateAttributes("image", { width: 320, alt: "At sunset", caption: "Before" });
  const lost = Promise.withResolvers<Response>();
  f.upload(() => lost.promise);
  const close = vi.fn();
  const view = render(
    createElement(ImageUpload, {
      runtime: f.initial,
      editor: f.editor,
      file: null,
      figure: true,
      close,
    }),
  );
  const replacement = new NodeFile(["new picture"], "new.png", { type: "image/png" });
  fireEvent.change(screen.getByLabelText("Replacement image"), {
    target: { files: [replacement] },
  });
  fireEvent.change(screen.getByLabelText("Caption (optional)"), {
    target: { value: "At sunrise" },
  });
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Replace image" }));
  });
  await vi.waitFor(() => expect(f.puts).toHaveLength(2));
  const src = f.puts[1] as string;
  try {
    expect(close).toHaveBeenCalledOnce();
    expect(f.editor.getAttributes("image")).toMatchObject({
      src,
      alt: "At sunset",
      caption: "At sunrise",
      width: 320,
    });
    expect(await f.queued()).toBe(1);
    expect(await (await readPicture(f.owner, src))?.file.text()).toBe("new picture");
    view.unmount();
    await f.initial.flush();
    expect(f.initial.stored?.data.body).toContain(src);
    await f.close();
    f.upload(f.pod.fetch);
    const reopened = await f.open(f.url);
    expect(reopened.stored?.data.body).toContain("At sunrise");
    await vi.waitFor(async () => expect(await f.queued()).toBe(0));
    expect(f.puts).toEqual([original, src, src]);
    expect(await (await f.pod.fetch(src)).text()).toBe("new picture");
  } finally {
    lost.resolve(new Response(null, { status: 503 }));
  }
});
it("keeps an interrupted picture across sign-out and sends the same bytes on reopening", async () => {
  const f = await fixture();
  f.upload(
    async (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () =>
          reject(new DOMException("Closed", "AbortError")),
        );
      }),
  );
  const src = await f.insert();
  await vi.waitFor(() => expect(f.puts).toEqual([src]));
  expect(await f.queued()).toBe(1);
  expect(beforeUnload()).toBe(false);
  await f.close();
  expect((await settleCopies([f.session], { remove: true })).queued).toBe(1);
  f.upload(f.pod.fetch);
  const reopened = await f.open(f.url);
  expect(reopened.stored?.data.body).toContain(src);
  await vi.waitFor(async () => expect(await f.queued()).toBe(0));
  expect(f.puts).toEqual([src, src]);
  expect(await (await f.pod.fetch(src)).text()).toBe("pixels");
});

it("a copy made after reopening can take a pending picture from this device", async () => {
  const f = await fixture();
  const src = await f.insert();
  await vi.waitFor(() => expect(f.puts).toEqual([src]));
  await f.close();
  f.upload(async (input, init) =>
    String(input) === src ? new Response(null, { status: 503 }) : f.pod.fetch(input, init),
  );
  const copy = await copyDocument(
    f.initial.store,
    f.initial.stored as NonNullable<typeof f.initial.stored>,
    f.session,
  );
  const address = String(copy.data.assets) + src.split("/").at(-1);
  expect(copy.data.body).toContain(address);
  expect(await (await f.pod.fetch(address)).text()).toBe("pixels");
  expect(await f.queued()).toBe(1);
});

it("resumes the listed writer’s uploads when returning to the document list", async () => {
  const f = await fixture();
  const src = await f.insert();
  await f.close();
  f.upload(f.pod.fetch);
  await resumeListedPictures(f.session, f.initial.store, []);
  expect(f.puts).toEqual([src]);
  await resumeListedPictures(f.session, f.initial.store, [{ url: f.url }]);
  await vi.waitFor(async () => expect(await f.queued()).toBe(0));
  expect(f.puts).toEqual([src, src]);
  expect(await (await f.pod.fetch(src)).text()).toBe("pixels");
});

it("accepts a lost reply only after checking the bytes stored at that address", async () => {
  const f = await fixture();
  f.upload(async (input, init) => {
    await f.pod.fetch(input, init);
    throw new TypeError("Disconnected");
  });
  const src = await f.insert();
  await vi.waitFor(() => expect(pictureUpload(src, f.owner)?.failed).toBe(true));
  expect(f.editor.view.dom.querySelector('[role="alert"]')?.textContent).toContain(
    "saved on this device",
  );
  await f.close();
  f.upload(f.pod.fetch);
  await f.open(f.url);
  await vi.waitFor(async () => expect(await f.queued()).toBe(0));
  expect(f.puts).toEqual([src, src]);
  expect(await (await f.pod.fetch(src)).text()).toBe("pixels");
});

it("keeps a local picture and the other file when their contents differ", async () => {
  const f = await fixture();
  const src = await f.insert();
  await f.close();
  await f.pod.fetch(src, { method: "PUT", body: "others" });
  f.upload(f.pod.fetch);
  await f.open(f.url);
  await vi.waitFor(() => expect(pictureUpload(src, f.owner)?.failed).toBe(true));
  expect(await f.queued()).toBe(1);
  expect(await (await f.pod.fetch(src)).text()).toBe("others");
  expect(await (await readPicture(f.owner, src))?.file.text()).toBe("pixels");
});

it("undo cancels the pending picture and redo keeps it again", async () => {
  const f = await fixture();
  const src = await f.insert();
  expect(await f.queued()).toBe(1);
  f.editor.commands.undo();
  await vi.waitFor(async () => expect(await f.queued()).toBe(0));
  expect(beforeUnload()).toBe(false);
  window.dispatchEvent(new Event("online"));
  expect(f.puts).toEqual([src]);
  f.editor.commands.redo();
  await vi.waitFor(async () => expect(await f.queued()).toBe(1));
  await f.initial.flush();
  expect(f.initial.stored?.data.body).toContain(src);
  expect(await (await readPicture(f.owner, src))?.file.text()).toBe("pixels");
});

it("warns before closing when this device cannot keep a copy", async () => {
  const f = await fixture();
  const open = indexedDB.open.bind(indexedDB);
  vi.spyOn(indexedDB, "open").mockImplementation((name, version) => {
    if (name.startsWith("suite.docs.pictures:"))
      throw new DOMException("Full", "QuotaExceededError");
    return open(name, version);
  });
  const src = await f.insert();
  await vi.waitFor(() => expect(pictureUpload(src, f.owner)?.failed).toBe(true));
  expect(beforeUnload()).toBe(true);
  expect(f.editor.view.dom.querySelector('[role="alert"]')?.textContent).toContain(
    "Keep this page open",
  );
  f.upload(f.pod.fetch);
  window.dispatchEvent(new Event("online"));
  await vi.waitFor(() => expect(beforeUnload()).toBe(false));
  expect(await (await f.pod.fetch(src)).text()).toBe("pixels");
});

it("only resumes an existing reference at its own address for the current account", async () => {
  const f = await fixture();
  const src = await f.insert();
  await f.close();
  const other = { ...f.owner, webId: "https://elsewhere.test/#me" };
  expect(await pendingPictures(other)).toEqual([]);
  expect(await readPicture(other, src)).toBeUndefined();
  expect(await readPicture({ ...f.owner, instanceId: "another" }, src)).toBeUndefined();
  expect(
    await keepPicture(f.owner, `https://elsewhere.test/${src.split("/").at(-1)}`, file()),
  ).toBe(false);
  expect(await keepPicture(f.owner, src.replace(".png", ".svg"), file())).toBe(false);
  const stored = f.initial.stored as NonNullable<typeof f.initial.stored>;
  await resumePictures(f.session, f.initial.store, stored, new Set(), () => false);
  await resumePictures(f.session, f.initial.store, stored, new Set([src]), () => true);
  await resumePictures(
    f.session,
    f.initial.store,
    { ...stored, readOnly: true },
    new Set([src]),
    () => false,
  );
  f.active(false);
  await resumePictures(f.session, f.initial.store, stored, new Set([src]), () => false);
  expect(f.puts).toEqual([src]);
  expect(pictureUpload(src, f.owner)).toBeUndefined();
  expect(await f.queued()).toBe(1);
});

it.each([
  "read only",
  "replacement",
  "deleted",
  "signed out",
])("rechecks access on retry when %s", async (change) => {
  const f = await fixture();
  const src = await f.insert();
  await vi.waitFor(() => expect(pictureUpload(src, f.owner)?.failed).toBe(true));
  const stored = f.initial.stored as NonNullable<typeof f.initial.stored>;
  const retry = vi.spyOn(f.initial.store, "read").mockImplementationOnce(async () => {
    if (change === "signed out") f.active(false);
    if (change === "deleted") return undefined;
    return {
      ...stored,
      ...(change === "read only" && { readOnly: true as const }),
      data: { ...stored.data, instanceId: change === "replacement" ? "new" : f.owner.instanceId },
    };
  });
  pictureUpload(src, f.owner)?.send();
  await vi.waitFor(() => expect(pictureUpload(src, f.owner)?.failed).toBe(true));
  expect(retry).toHaveBeenCalledWith(f.url);
  expect(f.puts).toEqual([src]);
  expect(await f.queued()).toBe(1);
});

it("gives a new picture a home during continuous typing from the first letter", async () => {
  const f = await fixture();
  f.upload(f.pod.fetch);
  const runtime = new DocumentPersistence(f.session);
  await runtime.open();
  const editor = f.edit(runtime);
  const flush = runtime.flush.bind(runtime);
  let count = 0;
  const saves = vi.spyOn(runtime, "flush").mockImplementation((...args) => {
    const saving = flush(...args);
    // A key lands during every save preparation while the file is being named.
    if (count++ < 2) editor.commands.insertContent("word ");
    return saving;
  });
  try {
    const inserted = await insertPictures(editor, runtime, file());
    expect(inserted).toHaveLength(1);
    expect(runtime.stored?.url).toBeTruthy();
    expect(editor.getText()).toContain("word");
    await runtime.flush();
    expect(runtime.stored?.data.body).toContain(inserted?.[0]?.src);
  } finally {
    saves.mockRestore();
    editor.destroy();
    await runtime.destroy();
  }
});

it("keeps the local bytes before an upload can be interrupted", async () => {
  const f = await fixture();
  const picture = file();
  const src = f.url.replace(/\.ttl$/, "/assets/00000000-0000-4000-8000-000000000001.png");
  const bytes = await picture.arrayBuffer();
  let release!: () => void;
  const ready = new Promise<ArrayBuffer>((resolve) => {
    release = () => resolve(bytes);
  });
  vi.spyOn(picture, "arrayBuffer").mockReturnValue(ready);
  const recorded: boolean[] = [];
  const send = vi.fn(async () => {
    recorded.push(pictureUpload(src, f.owner)?.kept ?? false);
    throw new Error("Closed during upload");
  });
  savePicture(src, picture, send, f.owner);
  expect(pictureUpload(src, f.owner)?.file).toBe(picture);
  expect(beforeUnload()).toBe(true);
  window.dispatchEvent(new Event("online"));
  const early = send.mock.calls.length;
  release();
  await vi.waitFor(() => expect(pictureUpload(src, f.owner)?.failed).toBe(true));
  expect(early).toBe(0);
  expect(recorded.length).toBeGreaterThan(0);
  expect(recorded.every(Boolean)).toBe(true);
  await f.close();
  expect(await (await readPicture(f.owner, src))?.file.text()).toBe("pixels");
});
