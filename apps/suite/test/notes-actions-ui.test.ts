// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import type { Editor } from "@tiptap/react";
import { Parser, Store } from "n3";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { buildDocument, parseDocument } from "../src/apps/docs/lib/model/document";
import type { StoredDocument } from "../src/apps/docs/lib/model/store";
import {
  CHECK_COPIES,
  NoteConflictError,
  NoteMoveBlockedError,
  NoteMoveCleanupError,
  NoteMoveUncertainError,
} from "../src/apps/notes/lib/model/errors";
import type { StoredNote } from "../src/apps/notes/lib/model/store";
import { formatDay } from "../src/lib/dates";
import { encodeRef } from "../src/lib/refs";
import { setPickerHost } from "../src/shell/pickers/pick";
import { act, click, deferred, h, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  context: {} as Record<string, unknown>,
  push: vi.fn(),
  createDoc: vi.fn(),
  toast: { error: vi.fn(), success: vi.fn(), dismiss: vi.fn() },
  owner: {
    destination: true as boolean,
    confirmed: true as boolean,
    note: { private: true } as {
      private: boolean;
      reasons?: { reason: string; subject?: string; modes?: string[] }[];
    },
    destinations: [] as string[],
    openFailures: 0,
    /** Whether the Docs audience is within the note's (sst-37f3). */
    within: false as boolean,
  },
  editor: undefined as Editor | undefined,
}));
// Who can read the Docs folder is checked in app-folder.test.ts; here only the writes count.
vi.mock("@/lib/app-folder", () => ({
  appFolderFetch: ({ fetch }: { fetch: typeof globalThis.fetch }) => fetch,
}));
vi.mock("../src/apps/notes/state/notes-context", () => ({ useNotesContext: () => mocks.context }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.push }),
  usePathname: () => "/notes",
}));
vi.mock("../src/apps/docs/lib/model/store", () => ({
  createDocsStore: () => ({
    create: async (
      input: { title: string; body: string; format: string },
      _slug: unknown,
      preparation: { prepare: (assets: string) => Promise<object> },
    ) => {
      const prepared = {
        ...input,
        ...(await preparation.prepare("https://pod.example/docs/converted-image/assets/")),
      };
      const document = await mocks.createDoc(prepared);
      return {
        ...document,
        data: parseDocument(document.url, buildDocument(document.url, prepared)),
      };
    },
  }),
}));
vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: async () => {
    if (mocks.owner.openFailures-- > 0) throw new Error("capability discovery failed");
    return { storage: {} };
  },
}));
vi.mock("@jeswr/pod-access", async (original) => ({
  ...(await original<typeof import("@jeswr/pod-access")>()),
  checkOwnerOnly: async () => mocks.owner.note,
  checkOwnerOnlyAuto: async () => mocks.owner.note,
  checkAudienceWithin: async () =>
    mocks.owner.within ? { within: true } : { within: false, reason: "wider" },
  createOwnerOnlyDestinationVerifier: () => async (url: string) => {
    mocks.owner.destinations.push(url);
    return mocks.owner.destination;
  },
  createOwnerOnlyDestinationChecks: () => ({
    confirmPrivateWrite: async () => mocks.owner.confirmed,
  }),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: mocks.toast,
}));
vi.mock("@tiptap/react", async (original) => {
  const actual = await original<typeof import("@tiptap/react")>();
  return {
    ...actual,
    useEditor: (...args: Parameters<typeof actual.useEditor>) => {
      const editor = actual.useEditor(...args);
      mocks.editor = editor ?? undefined;
      return editor;
    },
  };
});
const { getPendingDrafts } = await import("../src/apps/notes/state/draft-registry");
const webId = "https://pod.example/#me";
const captureKey = () => `notes-capture-draft:${getPendingDrafts(webId).tabId}`;
const { CaptureBar } = await import("../src/apps/notes/components/capture-bar");
const { useRescue } = await import("../src/apps/notes/components/kept-words");
const { NoteDialog } = await import("../src/apps/notes/components/note-dialog");
const { NotesGrid } = await import("../src/apps/notes/components/notes-grid");
const { NoteCard } = await import("../src/apps/notes/components/note-card");
const { NotesSidebar } = await import("../src/apps/notes/components/sidebar");
let serial = 0;
function note(): StoredNote {
  return {
    url: `https://pod.example/notes/ui-${++serial}.ttl`,
    title: "Original",
    body: "<p>Body</p>",
    labels: [],
    location: "active",
    format: "text/html",
    revisions: [],
    etag: '"v1"',
  };
}
function button(text: string): HTMLButtonElement {
  const found = [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (element) =>
      element.getAttribute("aria-label") === text || element.textContent?.trim() === text,
  );
  expect(found, text).toBeDefined();
  return found as HTMLButtonElement;
}
async function openDocs(mode = "Move to Docs") {
  await click(button("More note actions"));
  await click(button(mode));
}
async function fill(label: string, value: string) {
  const element = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `[aria-label="${label}"]`,
  );
  expect(element).toBeTruthy();
  await act(() => {
    const prototype =
      element?.tagName === "INPUT"
        ? window.HTMLInputElement.prototype
        : window.HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
    element?.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
afterEach(() => vi.useRealTimers());
beforeEach(() => {
  vi.clearAllMocks();
  mocks.owner.destination = true;
  mocks.owner.confirmed = true;
  mocks.owner.note = { private: true };
  mocks.owner.destinations = [];
  mocks.owner.openFailures = 0;
  mocks.owner.within = false;
  mocks.createDoc.mockReset();
  localStorage.clear();
  const save = vi.fn(async (baseline, input) => ({ ...baseline, ...input, etag: '"v2"' }));
  mocks.context = {
    active: {},
    archived: {},
    trashed: {},
    labels: ["A", "B"],
    create: vi.fn(async () => note()),
    store: { save, read: vi.fn(), assertMovable: vi.fn(async () => {}) },
    refresh: vi.fn(async () => {}),
    commit: vi.fn(),
    updatePrefs: vi.fn(),
    session: {
      fetch: vi.fn(),
      storageUrl: "https://pod.example/",
      webId,
    },
    prefs: { pinned: [], colours: {}, view: "grid", order: [], showTicked: false },
    pin: vi.fn(),
    colour: vi.fn(),
    closeNote: vi.fn(),
    opener: { current: null },
    move: vi.fn(async (saved) => saved),
    reportError: vi.fn(),
    openShare: vi.fn(),
    persistLabels: vi.fn(),
  };
});

it("opens the capture bar from the first-run primary action", async () => {
  const resource = { data: [], loading: false, error: undefined };
  Object.assign(mocks.context, {
    notes: [],
    active: resource,
    archived: resource,
    trashed: resource,
    prefs: { pinned: [], colours: {}, view: "grid", order: [], showTicked: false },
  });
  await mount(h(NotesGrid));
  await click(button("Create a note"));
  expect(document.querySelector('[aria-label="Note text"]')).toBe(document.activeElement);
  await fill("Note text", "My first note");
  await click(button("Close"));
  expect(mocks.context.create).toHaveBeenCalledWith(
    expect.objectContaining({ title: "My first note" }),
    false,
    "default",
    [],
    expect.any(String),
    "first",
  );
});

it.each([
  [new TypeError("Failed to fetch"), "unreachable"],
  [new Error("Unavailable"), "unknown"],
  [Object.assign(new Error("Refused"), { status: 403 }), "forbidden"],
] as const)("retries a failed Notes list instead of presenting it as an empty list (%s)", async (error, category) => {
  const resource = { data: undefined, loading: false, error };
  Object.assign(mocks.context, {
    notes: [],
    active: resource,
    archived: resource,
    trashed: resource,
    prefs: { pinned: [], colours: {}, view: "grid", order: [], showTicked: false },
  });
  await mount(h(NotesGrid));
  expect(document.querySelector(`[data-category="${category}"]`)).toBeTruthy();
  expect(document.querySelector('[data-variant="first-use"]')).toBeNull();
  await click(button("Retry"));
  expect(mocks.context.refresh).toHaveBeenCalledOnce();
});

it("submits a nonempty capture on keyboard navigation unmount, once", async () => {
  const ui = await mount(h(CaptureBar));
  await act(() => document.querySelector<HTMLInputElement>('[aria-label="Take a note"]')?.click());
  await fill("Note text", "Captured by keyboard\nFull text");
  await ui.unmount(); // Client navigation from an anchor activated with Enter.
  expect(mocks.context.create).toHaveBeenCalledExactlyOnceWith(
    {
      title: "Captured by keyboard",
      body: "<p>Full text</p>",
      labels: [],
    },
    false,
    "default",
    [],
    expect.any(String),
    "first",
  );
});

it("captures unsupported checklist markers literally when keyboard navigation removes the form", async () => {
  const ui = await mount(h(CaptureBar));
  await act(() => document.querySelector<HTMLInputElement>('[aria-label="Take a note"]')?.click());
  await fill("Note text", "[X] Done\nKeep <this> & that");
  await ui.unmount();
  expect(mocks.context.create).toHaveBeenCalledExactlyOnceWith(
    {
      title: "[X] Done",
      body: "<p>Keep &lt;this&gt; &amp; that</p>",
      labels: [],
    },
    false,
    "default",
    [],
    expect.any(String),
    "first",
  );
});

it.each([
  "Plain capture",
  "[X] Done",
])("restores raw capture text and its error after an unmounted create fails (%s)", async (raw) => {
  const writing = deferred<StoredNote>();
  const create = vi.fn().mockReturnValueOnce(writing.promise).mockResolvedValueOnce(note());
  mocks.context.create = create;
  const ui = await mount(h(CaptureBar));
  await act(() => document.querySelector<HTMLInputElement>('[aria-label="Take a note"]')?.click());
  await fill("Note text", raw);
  await ui.unmount();
  await act(() => writing.reject(new Error("Offline")));
  const kept = JSON.parse(localStorage.getItem(captureKey()) as string);
  expect(kept.webId).toBe(webId);
  expect(kept.body).toBe(raw);
  const reopened = await mount(h(CaptureBar));
  expect(document.querySelector<HTMLTextAreaElement>('[aria-label="Note text"]')?.value).toBe(raw);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Couldn't create");
  if (raw.startsWith("[X]")) {
    await click(button("Close"));
    expect(create).toHaveBeenCalledTimes(1);
    expect(mocks.toast.error).toHaveBeenLastCalledWith(
      expect.stringContaining("checklist markers"),
    );
    await fill("Note text", "[x] Done");
  }
  await click(button("Close"));
  expect(create).toHaveBeenCalledTimes(2);
  expect(localStorage.getItem(captureKey())).toBeNull();
  await reopened.unmount();
  expect(create).toHaveBeenCalledTimes(2);
});

it("restores a creation that started before navigation and then failed", async () => {
  const writing = deferred<StoredNote>();
  mocks.context.create = vi.fn().mockReturnValue(writing.promise);
  const ui = await mount(h(CaptureBar));
  await click(button("New list"));
  await fill("Note title", "Keep my list");
  await fill("List item 1", "First item");
  await click(button("Pin note"));
  await click(button("Close"));
  await ui.unmount();
  expect(mocks.context.create).toHaveBeenCalledTimes(1);
  await act(() => writing.reject(new Error("Offline")));
  const reopened = await mount(h(CaptureBar));
  expect(document.querySelector<HTMLInputElement>('[aria-label="Note title"]')?.value).toBe(
    "Keep my list",
  );
  expect(document.querySelector<HTMLInputElement>('[aria-label="List item 1"]')?.value).toBe(
    "First item",
  );
  expect(button("Unpin note").getAttribute("aria-pressed")).toBe("true");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Couldn't create");
  mocks.context.create = vi.fn().mockResolvedValue(note());
  await reopened.unmount();
});

it("keeps a failed capture editable, and does not resubmit an unfinished Close on unmount", async () => {
  const first = deferred<StoredNote>();
  const create = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(note());
  mocks.context.create = create;
  const ui = await mount(h(CaptureBar));
  await act(() => document.querySelector<HTMLInputElement>('[aria-label="Take a note"]')?.click());
  const line = "a".repeat(201);
  await fill("Note text", line);
  await click(button("Close"));
  expect(create).toHaveBeenCalledWith(
    { title: "", body: `<p>${line}</p>`, labels: [] },
    false,
    "default",
    [],
    expect.any(String),
    "first",
  );
  await act(() => first.reject(new Error("Offline")));
  expect(document.querySelector<HTMLTextAreaElement>('[aria-label="Note text"]')?.value).toBe(line);
  expect(document.querySelector<HTMLTextAreaElement>('[aria-label="Note text"]')?.disabled).toBe(
    false,
  );
  await fill("Note title", "Corrected");
  await click(button("Close"));
  expect(create).toHaveBeenLastCalledWith(
    { title: "Corrected", body: `<p>${line}</p>`, labels: [] },
    false,
    "default",
    [],
    expect.any(String),
    "first",
  );
  await ui.unmount();
  expect(create).toHaveBeenCalledTimes(2);
});

it("never duplicates a capture when navigation unmounts it during creation", async () => {
  const writing = deferred<StoredNote>();
  mocks.context.create = vi.fn().mockReturnValue(writing.promise);
  const ui = await mount(h(CaptureBar));
  await act(() => document.querySelector<HTMLInputElement>('[aria-label="Take a note"]')?.click());
  await fill("Note title", "One capture");
  await click(button("Close"));
  await ui.unmount();
  expect(mocks.context.create).toHaveBeenCalledTimes(1);
  await act(() => writing.resolve(note()));
});

it.each([
  "Archive note",
  "Delete",
])("locks both editors before the initial %s flush and restores them on failure", async (action) => {
  const saving = deferred<StoredNote>();
  const store = mocks.context.store as { save: ReturnType<typeof vi.fn> };
  store.save.mockImplementationOnce(() => {
    expect(document.querySelector<HTMLInputElement>('[aria-label="Note title"]')?.readOnly).toBe(
      true,
    );
    expect(mocks.editor?.isEditable).toBe(false);
    return saving.promise;
  });
  await mount(h(NoteDialog, { note: note() }));
  await fill("Note title", "Latest");
  await click(button(action));
  await act(() => saving.reject(new Error("Offline")));
  expect(document.querySelector<HTMLInputElement>('[aria-label="Note title"]')?.readOnly).toBe(
    false,
  );
  expect(mocks.editor?.isEditable).toBe(true);
  expect(mocks.context.move).not.toHaveBeenCalled();
});

it("saves nothing when somebody only clicks in a note that ends with a list", async () => {
  // The editor's own empty line under the list used to be saved, and the note became the newest.
  const store = mocks.context.store as { save: ReturnType<typeof vi.fn> };
  await mount(h(NoteDialog, { note: { ...note(), body: "<ul><li><p>Milk</p></li></ul>" } }));
  await act(async () => void mocks.editor?.commands.setTextSelection(3));
  expect(mocks.editor?.getHTML()).toContain("</ul><p></p>");
  await click(button("Close"));
  expect(store.save).not.toHaveBeenCalled();
});

it("closes without waiting for the save, and never holds a person in a note that can't be saved", async () => {
  const saving = deferred<StoredNote>();
  const store = mocks.context.store as { save: ReturnType<typeof vi.fn> };
  store.save.mockImplementationOnce(() => saving.promise);
  await mount(h(NoteDialog, { note: note() }));
  await fill("Note title", "Written in a shop");
  await click(button("Close"));
  expect(mocks.context.closeNote).toHaveBeenCalledOnce();
  await act(() => saving.reject(new Error("Offline")));
  // What was typed stays on this device, where the card says so and it is tried again.
  expect(Object.values({ ...localStorage }).join()).toContain("Written in a shop");
});

// Both choices read the note again, which failed, and Close only moved the focus to them.
it.each([
  ["Save as a new note", 1],
  ["Discard my changes", 0],
])("lets go of a note that was deleted elsewhere while words wait for it: %s", async (choice, made) => {
  const store = mocks.context.store as { save: ReturnType<typeof vi.fn> };
  const session = mocks.context.session as { fetch: ReturnType<typeof vi.fn>; webId: string };
  const open = note();
  store.save.mockRejectedValue(new NoteConflictError(open.url));
  session.fetch.mockImplementation(async () => new Response(null, { status: 404 }));
  await mount(h(NoteDialog, { note: open }));
  await fill("Note title", "Still wanted");
  await vi.waitFor(() => expect(document.body.textContent).toContain("deleted or moved"), 3000);
  expect(document.body.textContent).not.toContain("Keep mine");
  expect(document.body.textContent).toContain("can't be undone");
  await click(button("Close"));
  expect(document.activeElement).toBe(button("Save as a new note"));
  await click(button(choice));
  await vi.waitFor(() => expect(mocks.context.closeNote).toHaveBeenCalledOnce());
  expect(mocks.context.create).toHaveBeenCalledTimes(made);
  if (made)
    expect(mocks.context.create).toHaveBeenCalledWith(
      { title: "Still wanted", body: "<p>Body</p>", labels: [] },
      false,
      "default",
    );
  expect(getPendingDrafts(session.webId).get(open.url)).toBeUndefined();
  expect(mocks.context.commit).toHaveBeenCalledWith(open, undefined);
});

it("keeps the words of a deleted note when a new one can't be made of them", async () => {
  const store = mocks.context.store as { save: ReturnType<typeof vi.fn> };
  const session = mocks.context.session as { fetch: ReturnType<typeof vi.fn>; webId: string };
  const open = note();
  store.save.mockRejectedValue(new NoteConflictError(open.url));
  session.fetch.mockImplementation(async () => new Response(null, { status: 410 }));
  mocks.context.create = vi.fn().mockRejectedValue(new Error("full"));
  await mount(h(NoteDialog, { note: open }));
  await fill("Note title", "Still wanted");
  await vi.waitFor(() => expect(document.body.textContent).toContain("deleted or moved"), 3000);
  await click(button("Save as a new note"));
  await vi.waitFor(() => expect(button("Save as a new note").disabled).toBe(false));
  expect(mocks.context.closeNote).not.toHaveBeenCalled();
  expect(getPendingDrafts(session.webId).get(open.url)?.draft.title).toBe("Still wanted");
});

it("lists the notes that link to the open one, to go back along the link", async () => {
  const target = note();
  const from = {
    ...note(),
    url: "https://pod.example/notes/plans.ttl",
    title: "",
    body: `<p>Plans for <a href="${target.url}">it</a></p>`,
  };
  mocks.context.notes = [target, from];
  await mount(h(NoteDialog, { note: target }));
  const links = document.querySelectorAll<HTMLAnchorElement>(
    '[aria-label="Notes that link here"] a',
  );
  expect([...links].map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
    ["Plans for it", `/notes/n/${encodeRef(from.url)}`],
  ]);
});

// A chip that finds nothing at the old address links to the bare file, which left the app.
it("opens the note itself from a chip card that links to where the note was", async () => {
  const old = note().url;
  const moved = { ...note(), url: old.replace("/notes/", "/notes/archive/") };
  const open = note();
  const openNote = vi.fn();
  Object.assign(mocks.context, { notes: [open, moved], openNote, opener: { current: null } });
  await mount(h(NoteDialog, { note: open }));
  const press = async (
    href: string,
    inside = document.querySelector(".notes-dialog"),
    init = {},
  ) => {
    const link = document.createElement("a");
    link.href = href;
    inside?.append(link);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
    link.addEventListener("click", (later) => later.preventDefault());
    await act(async () => {
      link.dispatchEvent(event);
    });
    link.remove();
  };
  await press("https://pod.example/notes/other.ttl");
  await press(old, undefined, { ctrlKey: true });
  // In text that is being written, a click only selects the link.
  await press(old, document.querySelector(".ProseMirror"));
  expect(openNote).not.toHaveBeenCalled();
  await press(old);
  expect(openNote).toHaveBeenCalledExactlyOnceWith(moved, document.body);
});

it("confirms Move to Docs, holds the snapshot read-only during conversion, then trashes and navigates without Undo", async () => {
  const converting = deferred<{ url: string }>();
  mocks.createDoc.mockReturnValue(converting.promise);
  await mount(h(NoteDialog, { note: note() }));
  await fill("Note title", "Latest title");
  await openDocs();
  expect(document.body.textContent).toContain(
    "This note moves to Trash in Notes, and you can restore it from there.",
  );
  expect(mocks.createDoc).not.toHaveBeenCalled();
  await click(button("Cancel"));
  expect(mocks.editor?.isEditable).toBe(true);
  await openDocs();
  await click(button("Move to Docs?"));
  expect(mocks.createDoc).toHaveBeenCalledExactlyOnceWith({
    title: "Latest title",
    body: "<p>Body</p>",
    format: "text/html",
  });
  expect(document.querySelector<HTMLInputElement>('[aria-label="Note title"]')?.readOnly).toBe(
    true,
  );
  expect(mocks.editor?.isEditable).toBe(false);
  await fill("Note title", "Must not enter the draft");
  await act(() => converting.resolve({ url: "https://pod.example/docs/new.ttl" }));
  expect(mocks.context.move).toHaveBeenCalledWith(
    expect.objectContaining({ title: "Latest title" }),
    "trash",
  );
  expect(mocks.push).toHaveBeenCalledOnce();
  expect(mocks.toast.success).not.toHaveBeenCalled();
});

it("explains which part of a voice note expires after Move to Docs", async () => {
  const original = {
    ...note(),
    body: '<p>Wind</p><img src="https://pod.example/notes/media/wind.webm" alt="Wind (0:12)">',
  };
  await mount(h(NoteDialog, { note: original }));
  await openDocs();
  expect(document.body.textContent).toContain("You can restore the note from Trash for 30 days.");
  expect(document.body.textContent).toContain("Docs gets the names and lengths of recordings.");
  expect(document.body.textContent).toContain(
    "Unused recordings stay in Notes until you clean them up.",
  );
  expect(document.body.textContent).not.toContain("deleted with the note");
  await click(button("Cancel"));
  expect(mocks.createDoc).not.toHaveBeenCalled();
  expect(mocks.context.move).not.toHaveBeenCalled();
});

it("unlocks the draft when document conversion fails", async () => {
  mocks.createDoc.mockRejectedValue(new Error("Offline"));
  await mount(h(NoteDialog, { note: note() }));
  await openDocs();
  await click(button("Move to Docs?"));
  expect(document.querySelector<HTMLInputElement>('[aria-label="Note title"]')?.readOnly).toBe(
    false,
  );
  expect(mocks.editor?.isEditable).toBe(true);
  expect(mocks.context.move).not.toHaveBeenCalled();
});

it("reuses the created document after trashing fails, including after dismissing confirmation", async () => {
  const documentUrl = "https://pod.example/docs/converted.ttl";
  mocks.createDoc.mockResolvedValue({ url: documentUrl });
  const move = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce(note());
  mocks.context.move = move;
  const original = note();
  await mount(h(NoteDialog, { note: original }));
  await openDocs();
  await click(button("Move to Docs?"));
  expect(move).toHaveBeenCalledTimes(1);
  expect(mocks.push).not.toHaveBeenCalled();
  expect(mocks.editor?.isEditable).toBe(true);
  await openDocs();
  await click(button("Cancel"));
  await openDocs();
  await click(button("Move to Docs?"));
  expect(mocks.createDoc).toHaveBeenCalledExactlyOnceWith({
    title: original.title,
    body: original.body,
    format: "text/html",
  });
  expect(move).toHaveBeenCalledTimes(2);
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("/docs/d/"));
});

it("confirms an existing destination before merging labels", async () => {
  const store = mocks.context.store as Record<string, unknown>;
  store.renameLabelEverywhere = vi.fn(async () => []);
  await mount(h(NotesSidebar));
  await click(button("Edit labels"));
  await fill("Rename A", "B");
  const form = document.querySelector('[aria-label="Rename A"]')?.closest("form");
  await act(() => form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
  expect(store.renameLabelEverywhere).not.toHaveBeenCalled();
  await click(button("Merge “A” into “B”?"));
  expect(store.renameLabelEverywhere).toHaveBeenCalledExactlyOnceWith("A", "B");
});

it("asks before a label is deleted everywhere, since that can't be undone", async () => {
  const store = mocks.context.store as Record<string, unknown>;
  store.deleteLabelEverywhere = vi.fn(async () => []);
  await mount(h(NotesSidebar));
  await click(button("Edit labels"));
  await click(button("Delete label A"));
  await click(button("Cancel"));
  expect(store.deleteLabelEverywhere).not.toHaveBeenCalled();
  await click(button("Delete label A"));
  await click(button("Delete label"));
  expect(store.deleteLabelEverywhere).toHaveBeenCalledExactlyOnceWith("A");
});

it("starts a note from the sidebar, here or on the notes page", async () => {
  mocks.push.mockClear();
  await mount(h(NotesSidebar));
  await click(button("New note"));
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith("/notes?create=note");
  await mount(h(CaptureBar));
  await click(button("New note"));
  await vi.waitFor(() => expect(document.querySelector('[aria-label="Note title"]')).toBeTruthy());
  expect(mocks.push).toHaveBeenCalledOnce();
});

it("gives the age of a note up to a week, then its date", async () => {
  const edited = async (modified: Date) => {
    const ui = await mount(
      h(NoteDialog, { note: { ...note(), modified: modified.toISOString() } }),
    );
    const text = document.querySelector(".notes-dialog-edited")?.textContent;
    await ui.unmount();
    return text;
  };
  const day = 86_400_000;
  expect(await edited(new Date(Date.now() - 6 * day - 60_000))).toBe("Edited 6 days ago");
  expect(await edited(new Date(2024, 1, 3, 12))).toBe(`Edited ${formatDay("2024-02-03")}`);
});

it.each([
  false,
  true,
])("persists unfinished capture before creation, flushes pagehide, and restores after reload (list=%s)", async (list) => {
  vi.useFakeTimers();
  const writing = deferred<StoredNote>();
  mocks.context.create = vi.fn().mockReturnValue(writing.promise);
  const ui = await mount(h(CaptureBar));
  if (list) await click(button("New list"));
  else
    await act(() =>
      document.querySelector<HTMLInputElement>('[aria-label="Take a note"]')?.click(),
    );
  await fill("Note title", "Unfinished title");
  const field = list ? "List item 1" : "Note text";
  await fill(field, "First text");
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(JSON.parse(localStorage.getItem(captureKey()) as string)).toMatchObject({
    webId,
    title: "Unfinished title",
    ...(list ? { items: [{ text: "First text", checked: false }] } : { body: "First text" }),
  });
  await fill(field, "Last keystroke before reload");
  await act(() => window.dispatchEvent(new Event("pagehide")));
  expect(mocks.context.create).not.toHaveBeenCalled();
  const durable = JSON.parse(localStorage.getItem(captureKey()) as string);
  expect(list ? durable.items[0].text : durable.body).toBe("Last keystroke before reload");
  await ui.unmount();
  await act(() => writing.reject(new Error("Cancelled by reload")));
  const reloaded = await mount(h(CaptureBar));
  expect(document.querySelector<HTMLInputElement>('[aria-label="Note title"]')?.value).toBe(
    "Unfinished title",
  );
  expect(document.querySelector<HTMLInputElement>(`[aria-label="${field}"]`)?.value).toBe(
    "Last keystroke before reload",
  );
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Couldn't create");
  mocks.context.create = vi.fn().mockResolvedValue(note());
  await reloaded.render(h(CaptureBar));
  await click(button("Close"));
  expect(localStorage.getItem(captureKey())).toBeNull();
  await reloaded.unmount();
});

function createdDocument(url = "https://pod.example/docs/converted.ttl"): StoredDocument {
  return {
    url,
    etag: '"doc-v1"',
    data: parseDocument(
      url,
      buildDocument(url, { title: "Original", body: "<p>Body</p>", format: "text/html" }),
    ) as StoredDocument["data"],
  };
}

it.each([
  200, 412,
])("refreshes a conversion retry after further title/body edits (document update %s)", async (status) => {
  const first = createdDocument();
  const replacement = createdDocument("https://pod.example/docs/newer.ttl");
  mocks.createDoc.mockResolvedValueOnce(first).mockResolvedValueOnce(replacement);
  const fetchImpl = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(null, { status, headers: { etag: '"doc-v2"' } }),
  );
  (mocks.context.session as { fetch: typeof fetch }).fetch = fetchImpl;
  const move = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValueOnce(note());
  mocks.context.move = move;
  await mount(h(NoteDialog, { note: note() }));
  await openDocs();
  await click(button("Move to Docs?"));
  expect(mocks.editor?.isEditable).toBe(true);
  await fill("Note title", "Edited after conversion");
  await act(() =>
    mocks.editor?.commands.setContent("<p>More recent body</p>", { emitUpdate: true }),
  );
  await openDocs();
  await click(button("Move to Docs?"));
  expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(
    first.url,
    expect.objectContaining({ method: "PUT" }),
  );
  const init = fetchImpl.mock.calls[0]?.[1] as RequestInit;
  expect(new Headers(init.headers).get("if-match")).toBe(first.etag);
  const content = parseDocument(first.url, new Store(new Parser().parse(String(init.body))));
  expect(content).toMatchObject({
    title: "Edited after conversion",
    body: "<p>More recent body</p>",
  });
  expect(move).toHaveBeenLastCalledWith(
    expect.objectContaining({ title: "Edited after conversion", body: "<p>More recent body</p>" }),
    "trash",
  );
  expect(mocks.createDoc).toHaveBeenCalledTimes(status === 412 ? 2 : 1);
  if (status === 412)
    expect(mocks.createDoc).toHaveBeenLastCalledWith({
      title: "Edited after conversion",
      body: "<p>More recent body</p>",
      format: "text/html",
    });
  expect(mocks.push).toHaveBeenCalledExactlyOnceWith(
    `/docs/d/${encodeRef(status === 412 ? replacement.url : first.url)}`,
  );
});

it("retains the edited note and cached document validator if updating the conversion fails", async () => {
  const first = createdDocument();
  mocks.createDoc.mockResolvedValue(first);
  const fetchImpl = vi.fn(
    async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(null, { status: 503 }),
  );
  (mocks.context.session as { fetch: typeof fetch }).fetch = fetchImpl;
  const move = vi.fn().mockRejectedValueOnce(new Error("Offline")).mockResolvedValue(note());
  mocks.context.move = move;
  await mount(h(NoteDialog, { note: note() }));
  await openDocs();
  await click(button("Move to Docs?"));
  await fill("Note title", "Latest");
  await openDocs();
  await click(button("Move to Docs?"));
  expect(move).toHaveBeenCalledOnce();
  expect(mocks.push).not.toHaveBeenCalled();
  expect(mocks.editor?.isEditable).toBe(true);
  fetchImpl.mockResolvedValue(new Response(null, { headers: { etag: '"doc-v2"' } }));
  await openDocs();
  await click(button("Move to Docs?"));
  expect(new Headers(fetchImpl.mock.calls[1]?.[1]?.headers).get("if-match")).toBe(first.etag);
  expect(move).toHaveBeenCalledTimes(2);
  expect(mocks.push).toHaveBeenCalledOnce();
});

it.each([
  "card",
  "editor",
  "empty trash",
])("refuses permanent deletion if the connection drops before confirmation (%s)", async (surface) => {
  const trashed = { ...note(), location: "trashed" as const };
  const remove = vi.fn(async () => {});
  mocks.context.mutations = { deleteForever: remove };
  (mocks.context.store as Record<string, unknown>).deleteForever = remove;
  mocks.context.notes = [trashed];
  const resource = { data: [trashed], loading: false };
  Object.assign(mocks.context, { active: resource, archived: resource, trashed: resource });
  const control = surface === "empty trash" ? "Empty trash" : "Delete forever";
  await mount(
    surface === "editor"
      ? h(NoteDialog, { note: trashed })
      : surface === "card"
        ? h(NoteCard, { note: trashed })
        : h(NotesGrid, { view: "trashed" }),
  );
  const open = button(control);
  await click(open);
  const confirm = document.querySelector<HTMLButtonElement>(
    ".notes-confirm-actions button:last-child",
  );
  if (!confirm) throw new Error("Missing confirmation");
  expect(confirm.disabled).toBe(false);
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  onTestFinished(() => online.mockRestore());
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  expect(confirm.disabled).toBe(true);
  if (surface === "card") expect(open.getAttribute("aria-disabled")).toBe("true");
  else expect(open.disabled).toBe(true);
  expect(document.querySelector(".notes-confirm [role=status]")?.textContent).toContain(
    "Reconnect",
  );
  await click(confirm);
  expect(remove).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  expect(confirm.disabled).toBe(false);
  expect(remove).not.toHaveBeenCalled();
});

it.each([
  "card",
  "empty trash",
])("keeps confirmed validators on refresh and shows deletion conflicts (%s)", async (surface) => {
  const confirmed = { ...note(), location: "trashed" as const };
  const replacement = { ...confirmed, etag: '"replacement"', title: "Unrelated" };
  const deletion = vi.fn().mockRejectedValue(new NoteConflictError(confirmed.url));
  mocks.context.mutations = { deleteForever: deletion };
  (mocks.context.store as Record<string, unknown>).deleteForever = deletion;
  mocks.context.notes = [confirmed];
  mocks.context.prefs = { pinned: [], colours: {}, view: "grid", order: [], showTicked: false };
  const resource = { data: [confirmed], loading: false };
  Object.assign(mocks.context, { active: resource, archived: resource, trashed: resource });
  const render = (n: StoredNote) =>
    surface === "card" ? h(NoteCard, { note: n }) : h(NotesGrid, { view: "trashed" });
  const ui = await mount(render(confirmed));
  await click(button(surface === "card" ? "Delete forever" : "Empty trash"));
  mocks.context.notes = [replacement];
  await ui.render(render(replacement));
  const confirm = document.querySelector<HTMLButtonElement>(
    ".notes-confirm-actions button:last-child",
  );
  expect(confirm).toBeTruthy();
  await click(confirm as HTMLButtonElement);
  expect(deletion).toHaveBeenCalledExactlyOnceWith(
    ...(surface === "card" ? [confirmed] : [confirmed.url, confirmed.etag]),
  );
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("changed somewhere else");
  if (surface === "empty trash") expect(mocks.context.refresh).toHaveBeenCalled();
});

it("offers Add to Tasks only for notes with unchecked checklist items", async () => {
  const checklist =
    '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Buy milk</p></div></li></ul>';
  const ui = await mount(h(NoteDialog, { note: { ...note(), body: checklist } }));
  await click(button("More note actions"));
  await click(button("Add to Tasks"));
  expect(document.body.textContent).toContain("Each unchecked item becomes a task");
  expect(document.body.textContent).toContain("Buy milk");
  await click(button("Cancel"));
  expect(document.body.textContent).not.toContain("Each unchecked item becomes a task");
  await ui.unmount();
  await mount(h(NoteDialog, { note: note() }));
  await click(button("More note actions"));
  expect(button("Make a copy")).toBeTruthy();
  expect(
    [...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Add to Tasks"),
  ).toBe(false);
});

it("offers whole-checklist actions in the More note actions menu", async () => {
  const checklist =
    '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><label><input type="checkbox"><span></span></label><div><p>Milk</p></div></li><li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>Bread</p></div></li></ul>';
  const ui = await mount(h(NoteDialog, { note: { ...note(), body: checklist } }));
  await click(button("More note actions"));
  await click(button("Delete ticked items"));
  expect(mocks.editor?.getHTML()).not.toContain("Milk");
  expect(document.querySelector('[aria-label="More note actions"][role="dialog"]')).toBeNull();
  expect(mocks.toast.success).toHaveBeenCalledWith("Ticked items deleted", expect.anything());
  await ui.unmount();
  await mount(h(NoteDialog, { note: note() }));
  await click(button("More note actions"));
  expect(document.body.textContent).not.toContain("Untick all items");
});

it("copies Notes images into the document assets before moving to Docs", async () => {
  (mocks.context.session as { fetch: typeof fetch }).fetch = vi.fn(async (_input, init) =>
    init?.method === "PUT"
      ? new Response(null, { status: 201 })
      : new Response("pixels", { headers: { "content-type": "image/png" } }),
  );
  const original = {
    ...note(),
    body: '<p>Body</p><img src="https://pod.example/notes/media/bird.png" alt="A bird">',
  };
  const documentUrl = "https://pod.example/docs/converted-image.ttl";
  mocks.createDoc.mockResolvedValue({ url: documentUrl });
  await mount(h(NoteDialog, { note: original }));
  await openDocs();
  await click(button("Move to Docs?"));
  expect(mocks.createDoc).toHaveBeenCalledExactlyOnceWith({
    title: original.title,
    body: expect.stringMatching(/docs\/converted-image\/assets\/[a-f0-9-]+\.png/),
    format: "text/html",
  });
  expect(mocks.context.move).toHaveBeenCalledWith(
    expect.objectContaining({ body: original.body }),
    "trash",
  );
  expect(mocks.push).toHaveBeenCalledWith(`/docs/d/${encodeRef(documentUrl)}`);
});

it("opens read-only notes with locked title and body, recovery actions and no writer", async () => {
  const target = { ...note(), readOnly: true };
  await mount(h(NoteDialog, { note: target }));
  expect(document.querySelector<HTMLInputElement>('[aria-label="Note title"]')?.readOnly).toBe(
    true,
  );
  expect(mocks.editor?.isEditable).toBe(false);
  expect(document.body.textContent).toContain("View only");
  expect(button("Copy local changes")).toBeTruthy();
  expect(button("Download local changes")).toBeTruthy();
  expect(document.body.textContent).not.toContain("Collaborator");
  await click(button("Close"));
  expect(mocks.context.closeNote).toHaveBeenCalledOnce();
  expect((mocks.context.store as { save: unknown }).save).not.toHaveBeenCalled();
});

it("opens pictures directly at phone widths and keeps the open note when the picker is cancelled", async () => {
  const before = globalThis.matchMedia;
  const host = vi.fn();
  const release = setPickerHost(host);
  // A wide phone using a mouse has a fine pointer, even in the shell's phone layout.
  vi.stubGlobal("matchMedia", (query: string) => ({
    ...window.matchMedia(query),
    matches: query.includes("max-width: 767px"),
  }));
  try {
    const ui = await mount(h(NoteDialog, { note: note() }));
    const input = document.querySelector<HTMLInputElement>(
      '[aria-label="Choose note image"]',
    ) as HTMLInputElement;
    expect(input.accept).toBe("image/*");
    expect(input.multiple).toBe(false);
    expect(input.hasAttribute("capture")).toBe(false);
    const picker = vi.spyOn(input, "click");
    await fill("Note title", "On the hill");
    await click(button("Add image"));
    expect(picker).toHaveBeenCalledOnce();
    expect(host).not.toHaveBeenCalled();
    await act(() => input.dispatchEvent(new Event("cancel")));
    expect(document.querySelector<HTMLTextAreaElement>('[aria-label="Note title"]')?.value).toBe(
      "On the hill",
    );
    expect(mocks.editor?.getText()).toBe("Body");
    expect(mocks.context.closeNote).not.toHaveBeenCalled();
    await ui.unmount();
  } finally {
    release();
    vi.stubGlobal("matchMedia", before);
  }
});

it("offers to put an overlong title in the note without cutting off words or changing the original body", async () => {
  const target = note();
  target.body = "<p><strong>Keep this</strong></p>";
  const { save } = mocks.context.store as { save: ReturnType<typeof vi.fn> };
  await mount(h(NoteDialog, { note: target }));
  const long = `${"🍓".repeat(100)} <ripe>`;
  await fill("Note title", long);
  expect(document.body.textContent).toContain("This title is too long");
  await click(button("Close"));
  expect(mocks.context.closeNote).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
  const keep = button("Keep full title in note");
  expect(document.activeElement).toBe(keep);
  await click(keep);
  expect(document.body.textContent).not.toContain("This title is too long");
  expect(mocks.editor?.getText()).toBe(`${long}\n\nKeep this`);
  await click(button("Close"));
  expect(save).toHaveBeenCalledExactlyOnceWith(
    target,
    expect.objectContaining({
      title: `${"🍓".repeat(99)}…`,
      body: `<p>${"🍓".repeat(100)} &lt;ripe&gt;</p>${target.body}`,
    }),
    target.etag,
  );
  expect(mocks.context.closeNote).toHaveBeenCalledOnce();
});

it.each([
  [new NoteMoveUncertainError("from", "to", { cause: new Error() }), CHECK_COPIES],
  [
    new NoteMoveCleanupError("to", [new Error(), { status: 403 }], { cause: new Error() }),
    `You don't have access. ${CHECK_COPIES}`,
  ],
])("keeps the editor open and explains an unconfirmed move (%s)", async (error, message) => {
  const original = note();
  mocks.context.move = vi.fn().mockRejectedValue(error);
  await mount(h(NoteDialog, { note: original }));
  await click(button("Delete"));
  expect(mocks.toast.error).toHaveBeenCalledWith(message);
  expect(mocks.context.closeNote).not.toHaveBeenCalled();
  expect(mocks.context.refresh).toHaveBeenCalledOnce();
  expect(document.querySelector<HTMLTextAreaElement>('[aria-label="Note title"]')?.readOnly).toBe(
    false,
  );
});

it("locks the mounted editor on a 403 save and keeps the local text available", async () => {
  const { ResourceWriteError } = await import("../src/apps/docs/lib/model/errors");
  const target = note();
  const save = vi.fn().mockRejectedValue(new ResourceWriteError(target.url, 403));
  mocks.context.store = { save };
  const ui = await mount(h(NoteDialog, { note: target }));
  await fill("Note title", "Local work");
  await click(button("Close"));
  expect(document.querySelector<HTMLInputElement>('[aria-label="Note title"]')?.readOnly).toBe(
    true,
  );
  expect(mocks.editor?.isEditable).toBe(false);
  expect(document.querySelector<HTMLInputElement>('[aria-label="Note title"]')?.value).toBe(
    "Local work",
  );
  expect(document.body.textContent).toContain("You don't have access to edit this note");
  const pending = getPendingDrafts((mocks.context.session as { webId: string }).webId);
  await act(() => pending.retry());
  await ui.unmount();
  expect(save).toHaveBeenCalledTimes(1);
  expect(pending.get(target.url)?.draft.title).toBe("Local work");
});

it("shows a refused save and where the changes are kept after closing the editor", async () => {
  mocks.context.unsaved = () => "read-only";
  const ui = await mount(h(NoteCard, { note: note() }));
  expect(ui.host.textContent).toContain("You don't have access to edit this note");
  expect(ui.host.textContent).toContain("Your changes are on this device");
});

it("shows the shared card indicator only for known grants", async () => {
  const target = note();
  mocks.context.sharedNotes = {};
  const ui = await mount(h(NoteCard, { note: target }));
  expect(document.querySelector(".notes-shared-indicator")).toBeNull();
  mocks.context.sharedNotes = { [target.url]: false };
  await ui.render(h(NoteCard, { note: target }));
  expect(document.querySelector(".notes-shared-indicator")).toBeNull();
  mocks.context.sharedNotes = { [target.url]: true };
  await ui.render(h(NoteCard, { note: target }));
  expect(document.querySelector(".notes-shared-indicator")?.textContent).toBe("Shared");
});

it.each([
  ["active", "Archive note"],
  ["archived", "Unarchive note"],
  ["active", "Delete"],
  ["trashed", "Restore note"],
] as const)("shows the sharing refusal for %s / %s in the editor", async (location, label) => {
  const original = { ...note(), location };
  const error = new NoteMoveBlockedError(original.url);
  mocks.context.move = vi.fn().mockRejectedValue(error);
  await mount(h(NoteDialog, { note: original }));
  await click(button(label));
  expect(mocks.context.reportError).toHaveBeenCalledExactlyOnceWith(error);
  expect(mocks.context.closeNote).not.toHaveBeenCalled();
  expect(mocks.toast.error).not.toHaveBeenCalled();
  expect(button(label).disabled).toBe(false);
});

it("refuses Move to Docs before creating a copy of a shared note", async () => {
  const original = note();
  const error = new NoteMoveBlockedError(original.url);
  (
    mocks.context.store as { assertMovable: ReturnType<typeof vi.fn> }
  ).assertMovable.mockRejectedValue(error);
  await mount(h(NoteDialog, { note: original }));
  await openDocs();
  await click(button("Move to Docs?"));
  expect(mocks.createDoc).not.toHaveBeenCalled();
  expect(mocks.context.move).not.toHaveBeenCalled();
  expect(mocks.context.reportError).toHaveBeenCalledExactlyOnceWith(error);
});

it("offers Share from a refused permanent deletion", async () => {
  const original = { ...note(), location: "trashed" as const };
  mocks.context.mutations = {
    deleteForever: vi.fn().mockRejectedValue(new NoteMoveBlockedError(original.url)),
  };
  await mount(h(NoteCard, { note: original }));
  await click(button("Delete forever"));
  await click(
    document.querySelector(".notes-confirm-actions button:last-child") as HTMLButtonElement,
  );
  expect(document.querySelector('[role="alert"]')?.textContent).toContain(
    "Stop sharing this note before archiving or deleting it.",
  );
  await click(button("Share"));
  expect(mocks.context.openShare).toHaveBeenCalledExactlyOnceWith(original.url);
  expect(document.querySelector(".notes-confirm")).toBeNull();
});

it("empty trash reports refused notes and continues deleting the rest", async () => {
  const shared = { ...note(), title: "Shared", location: "trashed" as const };
  const unknown = { ...note(), title: "Unknown", location: "trashed" as const };
  const unshared = { ...note(), location: "trashed" as const };
  const deletion = vi.fn(async (url: string) => {
    if (url !== unshared.url) throw new NoteMoveBlockedError(url);
  });
  Object.assign(mocks.context, {
    notes: [shared, unknown, unshared],
    active: {},
    archived: {},
    trashed: { data: [shared, unknown, unshared], loading: false },
    prefs: { pinned: [], colours: {}, view: "grid", order: [], showTicked: false },
    store: { deleteForever: deletion },
  });
  await mount(h(NotesGrid, { view: "trashed" }));
  await click(button("Empty trash"));
  await click(
    document.querySelector(".notes-confirm-actions button:last-child") as HTMLButtonElement,
  );
  expect(deletion).toHaveBeenCalledTimes(3);
  expect(deletion).toHaveBeenCalledWith(unshared.url, unshared.etag);
  expect(document.querySelector(".notes-confirm")).toBeNull();
  const alert = document.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("Shared: Stop sharing");
  expect(alert?.textContent).toContain("Unknown: Stop sharing");
  expect(alert?.querySelectorAll("button")).toHaveLength(2);
  await click(alert?.querySelector("button") as HTMLButtonElement);
  expect(mocks.context.openShare).toHaveBeenCalledExactlyOnceWith(shared.url);
});

it.each([
  "saved",
  "failed",
])("does not announce rescued words after a session change (%s)", async (outcome) => {
  let active = true;
  const writing = deferred<void>();
  function Rescue() {
    const { rescue } = useRescue({
      ...(mocks.context.session as Parameters<typeof useRescue>[0]),
      active: () => active,
    });
    return h("button", { onClick: () => void rescue(() => writing.promise) }, "Rescue");
  }
  await mount(h(Rescue));
  await click(button("Rescue"));
  active = false;
  await act(() => (outcome === "saved" ? writing.resolve() : writing.reject({ status: 403 })));
  expect(mocks.toast.success).not.toHaveBeenCalled();
  expect(mocks.toast.error).not.toHaveBeenCalled();
});

it.each([
  "saved",
  "failed",
])("does not show a deleted title or close the new account's editor after a delayed move (%s)", async (outcome) => {
  let active = true;
  Object.assign(mocks.context.session as object, { active: () => active });
  const moving = deferred<StoredNote>();
  mocks.context.move = vi.fn().mockReturnValueOnce(moving.promise);
  const original = note();
  await mount(h(NoteDialog, { note: original }));
  await click(button("Delete"));
  expect(mocks.context.move).toHaveBeenCalledOnce();
  active = false;
  await act(() =>
    outcome === "saved" ? moving.resolve(original) : moving.reject({ status: 403 }),
  );
  expect(mocks.toast.success).not.toHaveBeenCalled();
  expect(mocks.toast.error).not.toHaveBeenCalled();
  expect(mocks.context.closeNote).not.toHaveBeenCalled();
});

it.each([
  true,
  false,
])("does not offer a document link when the account changed during Copy to Docs (private %s)", async (confirmed) => {
  let active = true;
  Object.assign(mocks.context.session as object, { active: () => active });
  const writing = deferred<StoredDocument>();
  mocks.createDoc.mockReturnValueOnce(writing.promise);
  mocks.owner.confirmed = confirmed;
  await mount(h(NoteDialog, { note: note() }));
  await openDocs("Copy to Docs");
  expect(mocks.createDoc).toHaveBeenCalledOnce();
  active = false;
  await act(() => writing.resolve(createdDocument()));
  expect(mocks.toast.success).not.toHaveBeenCalled();
  expect(mocks.toast.error).not.toHaveBeenCalled();
  expect(mocks.push).not.toHaveBeenCalled();
});

it.each([
  "editor",
  "card",
])("copies to Docs from the %s menu, keeps the note and offers an Open document link", async (surface) => {
  const original = note();
  const document = createdDocument();
  mocks.createDoc.mockResolvedValue(document);
  mocks.context.attempt = (work: () => Promise<unknown>) => {
    void work();
  };
  await mount(h(surface === "editor" ? NoteDialog : NoteCard, { note: original }));
  await openDocs("Copy to Docs");
  expect(mocks.createDoc).toHaveBeenCalledExactlyOnceWith({
    title: original.title,
    body: original.body,
    format: "text/html",
  });
  expect((mocks.context.store as { assertMovable: unknown }).assertMovable).not.toHaveBeenCalled();
  expect(mocks.context.move).not.toHaveBeenCalled();
  expect(mocks.push).not.toHaveBeenCalled();
  expect(mocks.toast.success).toHaveBeenCalledWith(
    "Copied to Docs",
    expect.objectContaining({ action: expect.anything() }),
  );
  const action = mocks.toast.success.mock.calls[0]?.[1].action;
  await mount(action);
  const link = window.document.querySelector<HTMLAnchorElement>('a[href^="/docs/d/"]');
  expect(link?.textContent).toBe("Open document");
  expect(link?.getAttribute("href")).toBe(`/docs/d/${encodeRef(document.url)}`);
  if (surface === "editor") expect(mocks.editor?.isEditable).toBe(true);
});

it.each([
  "editor",
  "card",
])("refuses Copy to Docs from the %s with a clear message when Docs is not owner-only, writing nothing (D1)", async (surface) => {
  mocks.owner.destination = false;
  mocks.context.attempt = (work: () => Promise<unknown>) => {
    void work();
  };
  await mount(h(surface === "editor" ? NoteDialog : NoteCard, { note: note() }));
  await openDocs("Copy to Docs");
  expect(mocks.createDoc).not.toHaveBeenCalled();
  expect(mocks.toast.success).not.toHaveBeenCalled();
  expect(mocks.toast.error).toHaveBeenCalledWith(
    expect.stringContaining("can't be confirmed as private"),
  );
  expect(mocks.context.move).not.toHaveBeenCalled();
  if (surface === "editor") expect(mocks.editor?.isEditable).toBe(true);
});

it("copies a private note when Docs is owner-only, and a shared note into a looser Docs (D1)", async () => {
  mocks.createDoc.mockResolvedValue(createdDocument());
  mocks.context.attempt = (work: () => Promise<unknown>) => {
    void work();
  };
  mocks.owner.destination = false;
  mocks.owner.note = {
    private: false,
    reasons: [{ reason: "non-owner", subject: "public", modes: ["read"] }],
  };
  await mount(h(NoteDialog, { note: note() }));
  await openDocs("Copy to Docs");
  expect(mocks.createDoc).toHaveBeenCalledOnce();
});

it("retries a failed storage open on the next copy instead of caching the failure (N7)", async () => {
  mocks.createDoc.mockResolvedValue(createdDocument());
  mocks.context.attempt = (work: () => Promise<unknown>) => {
    void work();
  };
  // The real verifier is replaced here, so the open is reached through the note check.
  mocks.owner.destination = false;
  mocks.owner.note = {
    private: false,
    reasons: [{ reason: "non-owner", subject: "public", modes: ["read"] }],
  };
  mocks.owner.openFailures = 1;
  await mount(h(NoteDialog, { note: note() }));
  await openDocs("Copy to Docs");
  expect(mocks.createDoc).not.toHaveBeenCalled();
  await openDocs("Copy to Docs");
  expect(mocks.createDoc).toHaveBeenCalledOnce();
});

it("refuses a note shared with specific people when Docs is not owner-only (N2)", async () => {
  mocks.createDoc.mockResolvedValue(createdDocument());
  mocks.context.attempt = (work: () => Promise<unknown>) => {
    void work();
  };
  mocks.owner.destination = false;
  mocks.owner.note = {
    private: false,
    reasons: [{ reason: "non-owner", subject: "agent", modes: ["read"] }],
  };
  await mount(h(NoteDialog, { note: note() }));
  await openDocs("Copy to Docs");
  expect(mocks.createDoc).not.toHaveBeenCalled();
  expect(mocks.toast.error).toHaveBeenCalledWith(
    expect.stringContaining("can't be confirmed as private"),
  );
});

it("copies a note shared with specific people into a Docs folder within its audience (sst-37f3)", async () => {
  mocks.createDoc.mockResolvedValue(createdDocument());
  mocks.context.attempt = (work: () => Promise<unknown>) => {
    void work();
  };
  mocks.owner.destination = false;
  mocks.owner.confirmed = false;
  mocks.owner.within = true;
  mocks.owner.note = {
    private: false,
    reasons: [{ reason: "non-owner", subject: "agent", modes: ["read"] }],
  };
  await mount(h(NoteDialog, { note: note() }));
  await openDocs("Copy to Docs");
  expect(mocks.createDoc).toHaveBeenCalledOnce();
  expect(mocks.toast.error).not.toHaveBeenCalled();
});

it("refuses Move to Docs when the written copy cannot be confirmed private, keeping the note (sst-yavk)", async () => {
  mocks.createDoc.mockResolvedValue(createdDocument());
  mocks.context.attempt = (work: () => Promise<unknown>) => {
    void work();
  };
  mocks.owner.confirmed = false;
  await mount(h(NoteDialog, { note: note() }));
  await openDocs("Move to Docs");
  await click(button("Move to Docs?"));
  await vi.waitFor(() => expect(mocks.toast.error).toHaveBeenCalledOnce());
  expect(mocks.createDoc).toHaveBeenCalledOnce();
  expect(mocks.context.move).not.toHaveBeenCalled();
  expect(mocks.push).not.toHaveBeenCalled();
  // The session's fetch could not remove the copy: the message links to it.
  const [message, options] = mocks.toast.error.mock.calls.at(-1) ?? [];
  expect(message).toContain("couldn't be removed");
  expect(options?.action?.props.href).toBe(
    `/docs/d/${encodeRef("https://pod.example/docs/converted.ttl")}`,
  );
});

it("shows one More note actions menu in the editor, holding history and the Docs actions (M1)", async () => {
  await mount(h(NoteDialog, { note: note() }));
  const menus = [...document.querySelectorAll("button")].filter(
    (element) => element.getAttribute("aria-label") === "More note actions",
  );
  expect(menus).toHaveLength(1);
  await click(menus[0] as HTMLButtonElement);
  for (const label of ["Version history", "Copy to Docs", "Move to Docs"]) button(label);
});

it("keeps the editor's archive, trash and restore made offline on the device and closes", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const queue = vi.fn();
  Object.assign(mocks.context, { offlineChanges: { queue } });
  const store = mocks.context.store as { save: ReturnType<typeof vi.fn> };
  const first = note();
  await mount(h(NoteDialog, { note: first }));
  await fill("Note title", "Edited offline");
  await click(button("Archive note"));
  // The draft stays on the device; the move is made on the version it was written over.
  expect(queue).toHaveBeenCalledWith([expect.objectContaining({ url: first.url, etag: '"v1"' })], {
    type: "archive",
  });
  expect(store.save).not.toHaveBeenCalled();
  expect(mocks.context.move).not.toHaveBeenCalled();
  expect(mocks.context.closeNote).toHaveBeenCalledOnce();
  expect(mocks.toast.success).toHaveBeenCalledWith(expect.stringMatching(/^Saved on this device/));
});

it("keeps the note open when this device can't keep an offline move", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const queue = vi.fn(() => {
    throw new Error("full");
  });
  Object.assign(mocks.context, { offlineChanges: { queue } });
  const trashed = { ...note(), location: "trashed" as const };
  await mount(h(NoteDialog, { note: trashed }));
  await click(button("Restore note"));
  expect(queue).toHaveBeenCalledWith([trashed], { type: "restore" });
  expect(mocks.context.closeNote).not.toHaveBeenCalled();
  expect(mocks.toast.error).toHaveBeenCalledWith(
    "Couldn't keep this change on this device. Your note is still here.",
  );
  expect(button("Restore note").disabled).toBe(false);
});

it("moves an archived note back from the editor offline, and trashes one", async () => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  const queue = vi.fn();
  Object.assign(mocks.context, { offlineChanges: { queue } });
  const archived = { ...note(), location: "archived" as const };
  const ui = await mount(h(NoteDialog, { note: archived }));
  await click(button("Unarchive note"));
  expect(queue).toHaveBeenLastCalledWith([archived], { type: "unarchive" });
  await ui.unmount();
  const active = note();
  await mount(h(NoteDialog, { note: active }));
  await click(button("Delete"));
  expect(queue).toHaveBeenLastCalledWith([active], { type: "trash" });
});
