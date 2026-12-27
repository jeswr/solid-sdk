// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, type MockInstance, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "../../../packages/suite-ui/node_modules/@testing-library/react";
import { NoteDialog } from "../src/apps/notes/components/note-dialog";
import { NoteVersionHistory, restoredTitle } from "../src/apps/notes/components/version-history";
import type { StoredNote } from "../src/apps/notes/lib/model/store";
import { createNotesStore } from "../src/apps/notes/lib/model/store";
import { getPendingDrafts } from "../src/apps/notes/state/draft-registry";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const mock = vi.hoisted(() => ({ context: {} as Record<string, unknown> }));
vi.mock("../src/apps/notes/state/notes-context", () => ({
  useNotesContext: () => mock.context,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

const podRoot = "https://pod.example/";
let serial = 0;
let now: Date;
let stored: StoredNote;
let webId: string;
let store: ReturnType<typeof createNotesStore>;
let save: MockInstance<ReturnType<typeof createNotesStore>["save"]>;
let failWrite: number | undefined;
let writes: Headers[];
let http: typeof fetch;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  HTMLElement.prototype.scrollIntoView = vi.fn();
  window.matchMedia = vi
    .fn()
    .mockReturnValue({ matches: false, addEventListener() {}, removeEventListener() {} });
  localStorage.clear();
  webId = `${podRoot}profile#history-${++serial}`;
  now = new Date("2026-11-11T12:00:00Z");
  const pod = createDemoPod({ root: podRoot });
  failWrite = undefined;
  writes = [];
  http = async (input, init) => {
    if (init?.method === "PUT" && String(input).endsWith("original.ttl")) {
      writes.push(new Headers(init.headers));
      if (failWrite) {
        const status = failWrite;
        failWrite = undefined;
        return new Response(null, { status });
      }
    }
    return pod.fetch(input, init);
  };
  store = createNotesStore({ fetch: http, podRoot, webId, now: () => now });
  const original = await store.create({
    title: "Original",
    body: "<p>Original body</p>",
    labels: ["work"],
  });
  (original.revisions[0] as StoredNote["revisions"][number]).label = "First draft";
  now = new Date("2026-11-11T12:11:00Z");
  stored = await store.save(
    original,
    { title: "Current title", body: "<p>Current body</p>" },
    original.etag,
  );
  writes = [];
  save = vi.spyOn(store, "save");
  mock.context = {
    store,
    session: { webId, storageUrl: podRoot, fetch: http },
    refresh: vi.fn(async () => {}),
    commit: vi.fn(),
    updatePrefs: vi.fn(),
    prefs: { pinned: [], colours: {}, view: "grid", order: [], showTicked: false },
    opener: { current: null },
    closeNote: vi.fn(),
    labels: [],
  };
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const button = (name: string | RegExp) => screen.getByRole("button", { name });
async function openHistory() {
  fireEvent.click(button("More note actions"));
  fireEvent.click(button("Version history"));
  await screen.findByRole("dialog", { name: "Version history" });
}
async function selectFirst() {
  fireEvent.click(button(/First draft/));
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Version preview" }).textContent).toBe(
      "Original body",
    ),
  );
}
/**
 * While the confirm dialog is open, Radix marks the history dialog aria-hidden, so
 * `queryByRole("dialog", { name: "Version history" })` is null before the restore
 * even runs (and a hidden dialog has no computed name, so `hidden: true` is no
 * better). The restore's final state updates land outside act, so wait on the
 * DOM until React has really unmounted the history dialog.
 */
async function restoreFinished() {
  await waitFor(() => expect(document.querySelector(".notes-version-history")).toBeNull());
}
async function restoreFirst() {
  await selectFirst();
  fireEvent.click(button("Restore this version"));
  fireEvent.click(button("Restore"));
}

it("lists newest first with time, author and labels, previews without saving, and returns focus to the menu", async () => {
  render(<NoteDialog note={stored} />);
  await openHistory();
  const list = screen.getByRole("list", { name: "Note versions" });
  const times = Array.from(list.querySelectorAll("time")).map((time) => time.dateTime);
  expect(times).toEqual(["2026-11-11T12:11:00.000Z", "2026-11-11T12:00:00.000Z"]);
  // The signed-in author reads "You" (as in Docs), with the WebID kept as the tooltip.
  expect(within(list).queryByText(webId)).toBeNull();
  expect(within(list).getAllByText("You")).toHaveLength(2);
  expect(within(list).getAllByText("You")[0]?.getAttribute("title")).toBe(webId);
  await selectFirst();
  expect(button(/First draft/).getAttribute("aria-current")).toBe("true");
  const preview = screen.getByRole("textbox", { name: "Version preview" });
  expect(preview.getAttribute("contenteditable")).toBe("false");
  expect(preview.getAttribute("aria-readonly")).toBe("true");
  expect(screen.getByRole("heading", { name: "Original" })).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(button("Current version"));
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Version preview" }).textContent).toBe(
      "Current body",
    ),
  );
  fireEvent.click(button("Close version history"));
  await waitFor(() => expect(document.activeElement).toBe(button("More note actions")));
  expect((screen.getByRole("textbox", { name: "Note title" }) as HTMLInputElement).value).toBe(
    "Current title",
  );
});

it("confirms restore, flushes local edits first, preserves metadata and uses the acknowledged ETag", async () => {
  render(<NoteDialog note={stored} />);
  fireEvent.change(screen.getByLabelText("Note title"), { target: { value: "Pending title" } });
  await openHistory();
  await selectFirst();
  // The 800 ms autosave may or may not have fired by now; either way Cancel must not save.
  const before = save.mock.calls.length;
  fireEvent.click(button("Restore this version"));
  fireEvent.click(button("Cancel"));
  expect(save).toHaveBeenCalledTimes(before);
  fireEvent.click(button("Restore this version"));
  fireEvent.click(button("Restore"));
  await restoreFinished();
  const saved = await store.read(stored.url);
  expect(saved).toMatchObject({
    title: "Original",
    body: "<p>Original body</p>",
    labels: ["work"],
  });
  expect(saved?.revisions[0]).toMatchObject({
    label: "Before restore",
    title: "Pending title",
    body: "<p>Current body</p>",
  });
  expect(save).toHaveBeenCalledTimes(2);
  expect(writes.map((headers) => headers.get("if-match"))).toEqual([
    stored.etag,
    (await save.mock.results[0]?.value)?.etag,
  ]);
  expect(getPendingDrafts(webId).get(stored.url)).toBeUndefined();
  expect((screen.getByLabelText("Note title") as HTMLInputElement).value).toBe("Original");
  await waitFor(() => expect(document.activeElement).toBe(button("More note actions")));
});

it("shows the restored version in the editor after the pending edit already autosaved", async () => {
  render(<NoteDialog note={stored} />);
  fireEvent.change(screen.getByLabelText("Note title"), { target: { value: "Pending title" } });
  await openHistory();
  await selectFirst();
  // Wait past the 800 ms draft debounce so the pending edit autosaves before the restore.
  await waitFor(() => expect(getPendingDrafts(webId).get(stored.url)).toBeUndefined(), {
    timeout: 3000,
  });
  expect(save).toHaveBeenCalledOnce();
  fireEvent.click(button("Restore this version"));
  fireEvent.click(button("Restore"));
  await restoreFinished();
  expect(save).toHaveBeenCalledTimes(2);
  expect(writes.map((headers) => headers.get("if-match"))).toEqual([
    stored.etag,
    (await save.mock.results[0]?.value)?.etag,
  ]);
  const saved = await store.read(stored.url);
  expect(saved).toMatchObject({ title: "Original", body: "<p>Original body</p>" });
  expect(saved?.revisions[0]).toMatchObject({
    label: "Before restore",
    title: "Pending title",
    body: "<p>Current body</p>",
  });
  expect(getPendingDrafts(webId).get(stored.url)).toBeUndefined();
  expect((screen.getByLabelText("Note title") as HTMLInputElement).value).toBe("Original");
  await waitFor(() =>
    expect(screen.getByRole("textbox", { name: "Note body" }).textContent).toBe("Original body"),
  );
});

it("keeps a restore conflict in the normal draft flow, leaves the server intact, and loads the latest version", async () => {
  render(<NoteDialog note={stored} />);
  await act(async () => {
    await store.save(stored, { title: "Other editor" }, stored.etag);
  });
  save.mockClear();
  await openHistory();
  await restoreFirst();
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toContain("Close version history to review"),
  );
  expect((await store.read(stored.url))?.title).toBe("Other editor");
  expect(getPendingDrafts(webId).get(stored.url)).toMatchObject({
    status: "conflict",
    draft: { title: "Original", preserveCurrent: true },
  });
  fireEvent.click(button("Close version history"));
  expect(screen.getByRole("alert").textContent).toContain("This note changed somewhere else");
  fireEvent.click(button("Load latest"));
  await waitFor(() =>
    expect((screen.getByLabelText("Note title") as HTMLInputElement).value).toBe("Other editor"),
  );
  expect(getPendingDrafts(webId).get(stored.url)).toBeUndefined();
});

it.each([
  "Keep mine",
  "Load latest",
])("asks again when the note changed after comparison before %s", async (choice) => {
  const registry = getPendingDrafts(webId);
  registry.restore({
    note: stored,
    draft: { title: "Typed here", body: stored.body, labels: stored.labels },
    status: "conflict",
  });
  const other = await store.save(stored, { title: "Another device" }, stored.etag);
  render(<NoteDialog note={stored} />);
  await screen.findByText("Another device");
  const after = await store.save(other, { title: "One more change" }, other.etag);
  save.mockClear();
  fireEvent.click(button(choice));
  await screen.findByText("One more change");
  expect(screen.getByRole("alert").textContent).toContain("This note changed again");
  expect(registry.get(stored.url)?.draft.title).toBe("Typed here");
  expect(save).not.toHaveBeenCalled();
  expect((await store.read(stored.url))?.title).toBe("One more change");
  fireEvent.click(button(choice));
  await waitFor(() => expect(registry.get(stored.url)).toBeUndefined());
  if (choice === "Keep mine") {
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ url: stored.url }),
      expect.objectContaining({ title: "Typed here" }),
      after.etag,
    );
    expect((await store.read(stored.url))?.title).toBe("Typed here");
  } else {
    expect(save).not.toHaveBeenCalled();
    expect((screen.getByLabelText("Note title") as HTMLInputElement).value).toBe("One more change");
  }
});

it("keeps a conflict for later when the pod cannot supply the other version", async () => {
  const registry = getPendingDrafts(webId);
  registry.restore({
    note: stored,
    draft: { title: "Written here", body: stored.body, labels: stored.labels },
    status: "conflict",
  });
  const read = vi.spyOn(store, "read").mockRejectedValueOnce(new Error("Unavailable"));
  render(<NoteDialog note={stored} />);
  await screen.findByText("Check again");
  expect((button("Load latest") as HTMLButtonElement).disabled).toBe(true);
  expect((button("Keep mine") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(button("Check again"));
  await screen.findByText("Current title");
  read.mockRejectedValueOnce(new Error("Unavailable"));
  fireEvent.click(button("Keep mine"));
  await waitFor(() => expect(read.mock.calls.length).toBeGreaterThanOrEqual(4));
  expect(save).not.toHaveBeenCalled();
  fireEvent.click(button("Review later"));
  expect(mock.context.closeNote).toHaveBeenCalledOnce();
  expect(registry.get(stored.url)?.draft.title).toBe("Written here");
  expect(registry.kept(stored.url)).toBe(true);
});

it.each([
  "copy",
  "failed copy",
  "discard",
  "read-only",
])("offers a way out when the other version can't be replaced (%s)", async (action) => {
  const registry = getPendingDrafts(webId);
  const draft = { title: "My version", body: "<p>My text</p>", labels: ["home"] };
  const locked = action === "read-only";
  const source = { ...stored, etag: null, readOnly: locked };
  registry.restore({ note: source, draft, status: locked ? "read-only" : "conflict" });
  const create = vi.fn();
  mock.context.create = create;
  if (action === "failed copy") create.mockRejectedValue(new Error("Storage full"));
  vi.spyOn(store, "read").mockResolvedValue(source);
  render(<NoteDialog note={source} />);
  if (action === "discard") {
    fireEvent.click(await screen.findByRole("button", { name: "Discard my changes" }));
    fireEvent.click(button("Cancel"));
    expect(registry.get(stored.url)?.draft).toEqual(draft);
    fireEvent.click(button("Discard my changes"));
    fireEvent.click(button("Discard local changes"));
    expect(create).not.toHaveBeenCalled();
  } else {
    fireEvent.click(await screen.findByRole("button", { name: "Save as a new note" }));
    await waitFor(() => expect(create).toHaveBeenCalledWith(draft, false, "default"));
  }
  expect(save).not.toHaveBeenCalled();
  if (action === "failed copy") {
    expect(registry.get(stored.url)?.draft).toEqual(draft);
    expect(mock.context.closeNote).not.toHaveBeenCalled();
  } else {
    await waitFor(() => expect(mock.context.closeNote).toHaveBeenCalledOnce());
    expect(registry.get(stored.url)).toBeUndefined();
    expect(mock.context.commit).not.toHaveBeenCalledWith(source, undefined);
  }
});

it.each([
  "copy",
  "discard",
  "load",
])("does not close or lose local words during a failed cleanup or a newer edit (%s)", async (action) => {
  const registry = getPendingDrafts(webId);
  const draft = { title: "My version", body: "<p>My text</p>", labels: ["home"] };
  const source = action === "discard" ? { ...stored, readOnly: true } : stored;
  const entry = { note: source, draft, status: "conflict" as const };
  registry.restore(entry);
  const later = { ...draft, title: "My next line" };
  const create = vi.fn(async () => {
    registry.restore({ ...entry, draft: later });
  });
  mock.context.create = create;
  if (action === "copy") vi.spyOn(store, "read").mockResolvedValue({ ...stored, etag: null });
  render(<NoteDialog note={source} />);
  if (action === "discard") {
    fireEvent.click(await screen.findByRole("button", { name: "Discard my changes" }));
    const spy = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw new Error("Device refused the removal");
    });
    await act(async () => fireEvent.click(button("Discard local changes")));
    spy.mockRestore();
  } else if (action === "load") {
    await screen.findByText("Current title");
    vi.spyOn(store, "read").mockImplementationOnce(async () => {
      registry.restore({ ...entry, draft: later });
      return stored;
    });
    await act(async () => fireEvent.click(button("Load latest")));
  } else {
    const copy = await screen.findByRole("button", { name: "Save as a new note" });
    await act(async () => fireEvent.click(copy));
    expect(create).toHaveBeenCalledWith(draft, false, "default");
  }
  expect(registry.get(stored.url)?.draft).toEqual(action === "discard" ? draft : later);
  expect(mock.context.closeNote).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it("aborts before restore when flushing the pending draft conflicts", async () => {
  render(<NoteDialog note={stored} />);
  fireEvent.change(screen.getByLabelText("Note title"), { target: { value: "Local edits" } });
  await act(async () => {
    await store.save(stored, { title: "Remote edits" }, stored.etag);
  });
  save.mockClear();
  await openHistory();
  await restoreFirst();
  await waitFor(() =>
    expect(screen.getByRole("alert").textContent).toContain("changed somewhere else"),
  );
  expect(save).toHaveBeenCalledOnce();
  expect(getPendingDrafts(webId).get(stored.url)?.draft.title).toBe("Local edits");
  expect((await store.read(stored.url))?.title).toBe("Remote edits");
});

it("keeps failed restores recoverable and retries through the editor's normal save path", async () => {
  render(<NoteDialog note={stored} />);
  await openHistory();
  failWrite = 503;
  await restoreFirst();
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Couldn't restore"));
  expect((await store.read(stored.url))?.title).toBe("Current title");
  fireEvent.click(button("Close version history"));
  fireEvent.click(button("Retry"));
  await waitFor(() => expect(getPendingDrafts(webId).get(stored.url)).toBeUndefined());
  const revisions = (await store.read(stored.url))?.revisions ?? [];
  expect(revisions[0]).toMatchObject({ title: "Current title", body: "<p>Current body</p>" });
  // The newest revision already held the replaced content, so no duplicate safety copy.
  expect(revisions.filter((revision) => revision.body === "<p>Current body</p>")).toHaveLength(1);
});

it("disables history in Trash and lets view-only collaborators browse without restoring", async () => {
  const view = render(<NoteDialog note={{ ...stored, location: "trashed" }} />);
  fireEvent.click(button("More note actions"));
  expect((button("Version history") as HTMLButtonElement).disabled).toBe(true);
  view.unmount();
  render(<NoteDialog note={{ ...stored, readOnly: true }} />);
  await openHistory();
  await selectFirst();
  expect((button("Restore this version") as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(button("Restore this version"));
  expect(screen.queryByRole("dialog", { name: "Restore this version?" })).toBeNull();
  expect(save).not.toHaveBeenCalled();
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog", { name: "Version history" })).toBeNull());
});

it("stops restoring after a permission refusal and keeps browse access", async () => {
  render(<NoteDialog note={stored} />);
  await openHistory();
  failWrite = 403;
  await restoreFirst();
  await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("Couldn't restore"));
  expect((button("Restore this version") as HTMLButtonElement).disabled).toBe(true);
  expect(getPendingDrafts(webId).get(stored.url)?.status).toBe("read-only");
  expect((await store.read(stored.url))?.title).toBe("Current title");
});

it("previews legacy HTML through the editor sanitizer and keeps the title for untitled legacy revisions", async () => {
  const revision = {
    ...(stored.revisions[1] as StoredNote["revisions"][number]),
    title: undefined,
    attributedTo: undefined,
    body: '<p onclick="bad()">Safe <a href="javascript:bad()">link</a></p><script>bad()</script><img src="https://evil.example/track" onerror="bad()">',
  };
  const legacy = { ...stored, title: "", revisions: [revision] };
  render(<NoteDialog note={legacy} />);
  await openHistory();
  expect(screen.getByText("Unknown author")).toBeTruthy();
  fireEvent.click(button(/First draft/));
  const preview = await screen.findByRole("textbox", { name: "Version preview" });
  await waitFor(() => expect(preview.textContent).toBe("Safe link"));
  expect(preview.querySelector("script, img, [onclick], [onerror], a[href] ")).toBeNull();
  expect(screen.getByRole("heading", { name: "Untitled note" })).toBeTruthy();
  fireEvent.click(button("Restore this version"));
  fireEvent.click(button("Restore"));
  await restoreFinished();
  expect((await store.read(stored.url))?.title).toBe("");
});

it("shows an empty history and ignores a duplicate confirmation while restoring", async () => {
  const restore = vi.fn<() => Promise<void>>();
  let finish!: () => void;
  restore.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const props = {
    revisions: [],
    current: stored,
    readOnly: false,
    restore,
    close: vi.fn(),
    menu: { current: null },
    http,
    podRoot,
  };
  const view = render(<NoteVersionHistory {...props} />);
  expect(screen.getByText("No saved versions yet.")).toBeTruthy();
  view.rerender(<NoteVersionHistory {...props} revisions={stored.revisions} />);
  await restoreFirst();
  fireEvent.click(button("Restoring…"));
  fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Escape" });
  expect(restore).toHaveBeenCalledOnce();
  expect(props.close).not.toHaveBeenCalled();
  await act(async () => finish());
  await waitFor(() =>
    expect(screen.queryByRole("dialog", { name: "Restore this version?" })).toBeNull(),
  );
});

it("restores a revision whose title is over the 200 character limit, keeping the current title (F5)", async () => {
  const revisions = stored.revisions.map((revision) =>
    revision.label === "First draft" ? { ...revision, title: "x".repeat(300) } : revision,
  );
  render(<NoteDialog note={{ ...stored, revisions }} />);
  await openHistory();
  await selectFirst();
  fireEvent.click(button("Restore this version"));
  fireEvent.click(button("Restore"));
  await restoreFinished();
  expect(screen.queryByText("Couldn't restore this version")).toBeNull();
  const saved = await store.read(stored.url);
  expect(saved).toMatchObject({ title: "Current title", body: "<p>Original body</p>" });
  expect(getPendingDrafts(webId).get(stored.url)).toBeUndefined();
});

it("picks a revision title only when it fits (F5)", () => {
  expect(restoredTitle("x".repeat(200), "Now")).toBe("x".repeat(200));
  expect(restoredTitle("x".repeat(201), "Now")).toBe("Now");
  expect(restoredTitle(undefined, "Now")).toBe("Now");
});
