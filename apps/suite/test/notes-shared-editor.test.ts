// AUTHORED-BY Claude Opus 5.6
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
