// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import type { Editor } from "@tiptap/react";
import { beforeEach, expect, it, vi } from "vitest";
import { createNotesStore } from "../src/apps/notes/lib/model/store";
import { forgetNote, openedNotes, rememberNote } from "../src/apps/notes/lib/opened-notes";
import { taskListHtml } from "../src/apps/notes/lib/ui/capture";
import { checklistItems, toggleChecklistItem } from "../src/apps/notes/lib/ui/checklist";
import { getPendingDrafts } from "../src/apps/notes/state/draft-registry";
import { useNoteDraft } from "../src/apps/notes/state/use-note-draft";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, click, h, mount } from "./drive-ui-dom";

const ALICE = "https://alice.example/profile/card#me";
const mocks = vi.hoisted(() => ({ context: {} as Record<string, unknown>, shared: {} as object }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/notes",
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("@/lib/session/pod-session", () => ({ usePodSessionState: () => ({ status: "loading" }) }));
vi.mock("@/lib/shared/use-shared-items", () => ({ useSharedItems: () => mocks.shared }));
vi.mock("../src/apps/notes/state/notes-context", () => ({ useNotesContext: () => mocks.context }));

const { SharedNoteEditor } = await import("../src/apps/notes/components/shared-note-editor");
const { SharedNotes } = await import("../src/apps/notes/components/shared-notes");

async function fixture() {
  const pod = createDemoPod({ root: "https://bob.example/" });
  const bob = createNotesStore({
    fetch: pod.fetch,
    podRoot: "https://bob.example/",
    webId: "https://bob.example/profile/card#me",
  });
  const note = await bob.create({
    title: "Shop",
    body: taskListHtml(["Milk", "Bread", "Eggs"].map((text) => ({ text, checked: false }))),
  });
  const session = {
    mode: "solid",
    webId: ALICE,
    storageUrl: "https://alice.example/",
    fetch: vi.fn(pod.fetch),
  } as unknown as PodSession;
  const ui = await mount(h(SharedNoteEditor, { note, ownerRoot: "https://bob.example/", session }));
  await vi.waitFor(() =>
    expect(document.querySelectorAll('.notes-editor input[type="checkbox"]')).toHaveLength(3),
  );
  return { bob, note, session, ui };
}
const ticks = (body: string) => checklistItems(body).map((item) => item.checked);
const box = (index: number) =>
  document.querySelectorAll('.notes-editor input[type="checkbox"]')[index] as HTMLInputElement;

beforeEach(() => {
  localStorage.clear();
  getPendingDrafts(ALICE).forget();
});

it("saves nothing when somebody only puts the caret in the note", async () => {
  // The editor's own empty line under the list used to be saved to the other person's pod.
  const { session } = await fixture();
  const editor = (document.querySelector(".tiptap") as unknown as { editor: Editor }).editor;
  await act(async () => void editor.commands.setTextSelection(3));
  await act(async () => void editor.commands.blur());
  expect(getPendingDrafts(ALICE).all()).toEqual([]);
  expect(session.fetch).not.toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ method: "PUT" }),
  );
});

it("lets two people tick items of one shared list, and keeps the ticks of both", async () => {
  const { bob, note } = await fixture();
  await bob.save(note, { body: toggleChecklistItem(note.body, 0) }, note.etag);
  await click(box(2));
  await vi.waitFor(
    async () => {
      const stored = await bob.read(note.url);
      expect(ticks(stored?.body as string)).toEqual([true, false, true]);
    },
    { timeout: 4000 },
  );
  // The other person's tick shows here as well, without opening the note again.
  await vi.waitFor(() => expect(box(0).checked).toBe(true), 3000);
  expect(document.querySelector('[role="status"]')?.textContent).toBe(
    "Saved for everyone with access",
  );
});

it("shows what the other person did when the window is looked at again", async () => {
  const { bob, note } = await fixture();
  await bob.save(note, { body: toggleChecklistItem(note.body, 1) }, note.etag);
  expect(box(1).checked).toBe(false);
  await act(() => window.dispatchEvent(new Event("focus")));
  await vi.waitFor(() => expect(box(1).checked).toBe(true), 3000);
});

it("becomes view only when the owner takes the right to change it away", async () => {
  const { session } = await fixture();
  const answer = vi.mocked(session.fetch).getMockImplementation() as typeof fetch;
  vi.mocked(session.fetch).mockImplementation(async (input, init) =>
    init?.method === "PUT" ? new Response(null, { status: 403 }) : answer(input, init),
  );
  await click(box(0));
  await vi.waitFor(
    () =>
      expect(document.querySelector('[role="status"]')?.textContent).toContain("no longer change"),
    { timeout: 4000 },
  );
});

it("remembers opened shared notes and lists them with those people sent word of", async () => {
  await fixture();
  expect(openedNotes(ALICE)).toMatchObject([{ title: "Shop" }]);
  mocks.context = { session: { webId: ALICE, storageUrl: "https://alice.example/" } };
  const remove = vi.fn();
  mocks.shared = {
    items: [
      { url: "https://carol.example/notes/trip.ttl", name: "Trip", app: "notes" },
      { url: "https://carol.example/docs/a.ttl", name: "A document", app: "docs" },
    ],
    remove,
    refresh: vi.fn(),
  };
  await mount(h(SharedNotes));
  const rows = () =>
    [...document.querySelectorAll(".notes-shared-list a")].map((item) => item.textContent);
  expect(rows()).toEqual(["Shopbob.example", "Tripcarol.example · New"]);
  await click(document.querySelector('[aria-label="Take Shop off this list"]') as Element);
  expect(rows()).toEqual(["Tripcarol.example · New"]);
  expect(openedNotes(ALICE)).toEqual([]);
});

it("keeps only valid addresses in the list of opened notes, newest first", () => {
  const key = `suite.notes.opened.v1:${ALICE}`;
  localStorage.setItem(
    key,
    JSON.stringify([
      null,
      { url: "javascript:alert(1)", title: "Bad", opened: 1 },
      { url: "https://bob.example/notes/a.ttl", title: 4, opened: 1 },
      { url: "https://bob.example/notes/a.ttl", title: "No date" },
      { url: "https://bob.example/notes/a.ttl", title: "A", opened: 1 },
    ]),
  );
  expect(openedNotes(ALICE)).toHaveLength(1);
  rememberNote(ALICE, "https://bob.example/notes/b.ttl", "B".repeat(300));
  rememberNote(ALICE, "https://bob.example/notes/a.ttl", "A2");
  expect(openedNotes(ALICE).map(({ title }) => title.length)).toEqual([2, 200]);
  forgetNote(ALICE, "https://bob.example/notes/a.ttl");
  forgetNote(ALICE, "https://bob.example/notes/b.ttl");
  expect(localStorage.getItem(key)).toBeNull();
  localStorage.setItem(key, "{");
  expect(openedNotes(ALICE)).toEqual([]);
  vi.spyOn(localStorage, "setItem").mockImplementationOnce(() => {
    throw new Error("full");
  });
  expect(() => rememberNote(ALICE, "https://bob.example/notes/a.ttl", "A")).not.toThrow();
});

// The editor shows what a save brought in a moment later. A key pressed in that moment sent the
// editor's old text as the whole note, which deleted the other person's words.
it("keeps the other person's words when a key is pressed just as they arrive", async () => {
  const pod = createDemoPod({ root: "https://bob.example/" });
  const root = "https://bob.example/";
  const store = createNotesStore({ fetch: pod.fetch, podRoot: root, webId: ALICE });
  const start = await store.create({ title: "Plan", body: "<p>Bob</p><p>Alice</p>" });
  const pending = getPendingDrafts(ALICE);
  let hook!: ReturnType<typeof useNoteDraft>;
  function Harness() {
    hook = useNoteDraft(start, store, () => {}, pending);
    return null;
  }
  await mount(h(Harness));
  const shown = "<p>Bob</p><p>Alice 1</p>";
  await act(() => hook.change({ body: shown }, start.body));
  await store.save(start, { body: "<p>BOB</p><p>Alice</p>" }, start.etag);
  await act(() => hook.flush());
  expect(hook.draft.body).toBe("<p>BOB</p><p>Alice 1</p>");
  await act(() => hook.change({ body: "<p>Bob</p><p>Alice 12</p>" }, shown));
  expect(hook.draft.body).toBe("<p>BOB</p><p>Alice 12</p>");
  await act(() => hook.flush());
  expect((await store.read(start.url))?.body).toBe("<p>BOB</p><p>Alice 12</p>");
  // Both changed the same words: what is being typed is kept.
  await act(() => hook.change({ body: "<p>Bobby</p><p>Alice 12</p>" }, shown));
  expect(hook.draft.body).toBe("<p>Bobby</p><p>Alice 12</p>");
});

// A clash in one paragraph sent the editor's old text as the whole note, which also deleted a line
// that the other person had written somewhere else.
it("keeps the other person's new line when the key pressed clashes with another change of theirs", async () => {
  const root = "https://bob.example/";
  const pod = createDemoPod({ root });
  const store = createNotesStore({ fetch: pod.fetch, podRoot: root, webId: ALICE });
  const start = await store.create({ title: "Plan", body: "<p>Bob</p><p>Alice</p>" });
  let hook!: ReturnType<typeof useNoteDraft>;
  function Harness() {
    hook = useNoteDraft(start, store, () => {}, getPendingDrafts(ALICE));
    return null;
  }
  await mount(h(Harness));
  const shown = "<p>Bob</p><p>Alice 1</p>";
  await act(() => hook.change({ body: shown }, start.body));
  await store.save(start, { body: "<p>BOB</p><p>Alice</p><p>Ring the plumber</p>" }, start.etag);
  await act(() => hook.flush());
  await act(() => hook.change({ body: "<p>Bobby</p><p>Alice 1</p>" }, shown));
  await act(() => hook.flush());
  expect((await store.read(start.url))?.body).toBe(
    "<p>Bobby</p><p>Alice 1</p><p>Ring the plumber</p>",
  );
});

const buttonNamed = (name: string) =>
  [...document.querySelectorAll("button")].find((item) => item.textContent === name) as Element;
const editorOf = () => (document.querySelector(".tiptap") as unknown as { editor: Editor }).editor;
const alertText = () => document.querySelector('[role="alert"]')?.textContent;
const look = () => act(async () => void window.dispatchEvent(new Event("focus")));

let plans = 0;
/** Bob's note, open in Alice's editor, on a server that the test can change its mind for. */
async function together(body = "<p>One</p><p>Two</p>") {
  const root = "https://bob.example/";
  const pod = createDemoPod({ root });
  const home = createDemoPod({ root: "https://alice.example/" });
  const bob = createNotesStore({
    fetch: pod.fetch,
    podRoot: root,
    webId: `${root}profile/card#me`,
  });
  const note = await bob.create({ title: `Plan ${++plans}`, body });
  const refuse = { reads: 0, writes: 0, home: 0 };
  const http = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.startsWith("https://alice.example/"))
      return refuse.home ? new Response(null, { status: refuse.home }) : home.fetch(input, init);
    const status = init?.method === "PUT" ? refuse.writes : refuse.reads;
    return status ? new Response(null, { status }) : pod.fetch(input, init);
  };
  const session = {
    mode: "solid",
    webId: ALICE,
    storageUrl: "https://alice.example/",
    fetch: vi.fn(http),
  } as unknown as PodSession;
  const onGone = vi.fn();
  const ui = await mount(h(SharedNoteEditor, { note, ownerRoot: root, session, onGone }));
  await vi.waitFor(() => expect(document.querySelector(".tiptap")).toBeTruthy());
  const mine = createNotesStore({
    fetch: home.fetch,
    podRoot: "https://alice.example/",
    webId: ALICE,
  });
  const type = (text: string, line = 0) =>
    act(async () => {
      const { doc } = editorOf().state;
      let end = 0;
      doc.forEach((node, offset, index) => {
        if (index === line) end = offset + node.nodeSize - 1;
      });
      editorOf().commands.insertContentAt(end, text);
    });
  return { bob, note, session, ui, refuse, onGone, mine, type };
}

it("keeps an overlong title in full in the shared note without changing its other words", async () => {
  const { note, bob, ui } = await together();
  const title = `1. ${"🍐".repeat(105)} <large>`;
  const input = document.querySelector("textarea") as HTMLTextAreaElement;
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      input,
      title,
    );
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  expect(input.getAttribute("aria-invalid")).toBe("true");
  expect(alertText()).toContain("This title is too long");
  await click(buttonNamed("Keep full title in note"));
  await vi.waitFor(() => expect(document.body.textContent).toContain("Saved for everyone"), 4000);
  expect(input.value.length).toBeLessThanOrEqual(200);
  expect(await bob.read(note.url)).toMatchObject({
    title: input.value,
    body: `<p>1. ${"🍐".repeat(105)} &lt;large&gt;</p>${note.body}`,
  });
  await ui.unmount();
});

it("offers to keep unsent words as a note of one's own when the owner takes writing away", async () => {
  // The draft used to stay in this browser for good, with no way to save or clear it.
  const { note, refuse, mine, type, bob } = await together(
    '<p>One</p><img src="https://bob.example/notes/media/a.png"><p>Two</p>',
  );
  refuse.writes = 403;
  await type(" more");
  await vi.waitFor(() => expect(alertText()).toContain("can't be saved in this note"), 4000);
  expect(document.querySelector("textarea")?.readOnly).toBe(true);
  refuse.home = 500;
  await click(buttonNamed("Save as my own note"));
  await vi.waitFor(() => expect(getPendingDrafts(ALICE).get(note.url)).toBeDefined());
  expect(alertText()).toContain("can't be saved in this note");
  refuse.home = 0;
  await vi.waitFor(() =>
    expect((buttonNamed("Save as my own note") as HTMLButtonElement).disabled).toBe(false),
  );
  await click(buttonNamed("Save as my own note"));
  await vi.waitFor(async () => {
    const notes = await mine.list("active");
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title: note.title });
    // An address in the other pod would only ever be a broken picture here.
    expect(notes[0]?.body).toContain("One more");
    expect(notes[0]?.body).not.toContain("<img");
  });
  await vi.waitFor(() => expect(getPendingDrafts(ALICE).all()).toEqual([]));
  // What is left is their note as it is, to look at.
  await vi.waitFor(() => expect(alertText()).toBeUndefined());
  await vi.waitFor(() => expect(editorOf().getText()).not.toContain("more"));
  expect(editorOf().isEditable).toBe(false);
  expect((await bob.read(note.url))?.body).toBe(note.body);
});

it("discards unsent words only when asked to, and then says why the note is gone", async () => {
  const { note, refuse, type, onGone, mine } = await together();
  refuse.writes = 403;
  refuse.reads = 403;
  await type(" more");
  await vi.waitFor(() => expect(alertText()).toContain("can't be saved in this note"), 4000);
  await look();
  await vi.waitFor(() =>
    expect(document.querySelector('[role="status"]')?.textContent).toBe(
      "You can no longer open this note.",
    ),
  );
  expect(onGone).not.toHaveBeenCalled();
  expect(getPendingDrafts(ALICE).get(note.url)?.draft.body).toContain("One more");
  expect(alertText()).toContain("You don't have access");
  expect(alertText()).toContain("can't be undone");
  await click(buttonNamed("Discard"));
  expect(getPendingDrafts(ALICE).all()).toEqual([]);
  expect(onGone).toHaveBeenCalledExactlyOnceWith("denied");
  expect(await mine.list("active")).toEqual([]);
});

it("says that the owner moved or deleted a note, and keeps what was being typed", async () => {
  const { refuse, type, onGone } = await together();
  refuse.reads = 404;
  refuse.writes = 500;
  await type(" more");
  await look();
  await vi.waitFor(() =>
    expect(document.querySelector('[role="status"]')?.textContent).toBe(
      "Its owner moved or deleted this note.",
    ),
  );
  expect(alertText()).toContain("kept in this browser until you choose");
  expect(onGone).not.toHaveBeenCalled();
});

it("leaves a note at once when nothing of one's own waits for it", async () => {
  const { refuse, onGone } = await together();
  refuse.reads = 404;
  await look();
  await vi.waitFor(() => expect(onGone).toHaveBeenCalledWith("missing"));
});

it("says who changed the note, once, and leaves focus and caret where they are", async () => {
  const { bob, note } = await together();
  expect(document.querySelector(".notes-shared-place")?.textContent).toContain(
    "Shared with you by",
  );
  const title = document.querySelector("textarea") as HTMLTextAreaElement;
  title.focus();
  await act(async () => void editorOf().commands.setTextSelection(4));
  const said: string[] = [];
  const news = document.querySelector(".notes-news") as Element;
  new MutationObserver(() => said.push(news.textContent ?? "")).observe(news, {
    childList: true,
    characterData: true,
    subtree: true,
  });
  // Long enough after the last entry in the note's history to be an entry with a name.
  vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 700_000 });
  const first = await bob.save(note, { body: "<p>One</p><p>Two!</p>" }, note.etag);
  await look();
  await vi.waitFor(() => expect(editorOf().getText()).toContain("Two!"));
  await vi.waitFor(() => expect(news.textContent).toMatch(/\S+ changed this note$/));
  await bob.save(first, { body: "<p>One</p><p>Two!!</p>" }, first.etag);
  await look();
  await vi.waitFor(() => expect(editorOf().getText()).toContain("Two!!"));
  expect(new Set(said).size).toBe(1);
  expect(document.activeElement).toBe(title);
  expect(editorOf().state.selection.from).toBe(4);
  vi.useRealTimers();
});

it("keeps my words in a clash without undoing the other person's other changes", async () => {
  const { bob, note, type } = await together("<p>One</p><p>Two</p><p>Three</p>");
  await bob.save(note, { body: "<p>One, theirs</p><p>Two</p><p>Three, theirs</p>" }, note.etag);
  await type(", mine");
  await vi.waitFor(
    () => expect(alertText()).toContain("Someone else changed the same words"),
    4000,
  );
  await click(buttonNamed("Keep mine"));
  await vi.waitFor(async () =>
    expect((await bob.read(note.url))?.body).toBe("<p>One, mine</p><p>Two</p><p>Three, theirs</p>"),
  );
  await vi.waitFor(() => expect(alertText()).toBeUndefined());
  // It was this person's own choice, so nothing says that news came in.
  expect(document.querySelector(".notes-news")?.textContent).toBe("");
});
