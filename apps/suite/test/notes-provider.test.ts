// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
import type { ReactNode } from "react";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";
import { writeRdf } from "../src/apps/docs/lib/model/rdf-io";
import { privateAcl } from "../src/apps/drive/lib/client/access";
import {
  CHECK_COPIES,
  NoteConflictError,
  NoteMoveBlockedError,
  NoteMoveCleanupError,
  NoteMoveUncertainError,
} from "../src/apps/notes/lib/model/errors";
import { buildNote } from "../src/apps/notes/lib/model/note";
import { createNotesStore, type StoredNote } from "../src/apps/notes/lib/model/store";
import { NoteSharingAdapter } from "../src/apps/notes/lib/sharing";
import { taskListHtml } from "../src/apps/notes/lib/ui/capture";
import { checklistItems } from "../src/apps/notes/lib/ui/checklist";
import { getPendingDrafts } from "../src/apps/notes/state/draft-registry";
import { NotesProvider, useNotesContext } from "../src/apps/notes/state/notes-context";
import { picturesShared, sharePictureOnceSaved } from "../src/apps/notes/state/share-pictures";
import { useNoteDraft } from "../src/apps/notes/state/use-note-draft";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { encodeRef } from "../src/lib/refs";
import type { PodSession } from "../src/lib/session/pod-session";
import { VerifiedWacSharingAdapter } from "../src/shell/share/verified-wac-adapter";
import { act, click, deferred, h, mount } from "./drive-ui-dom";

const navigation = vi.hoisted(() => ({
  pathname: "/notes",
  query: new URLSearchParams(),
  push: vi.fn(),
  toastError: vi.fn(),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: { error: navigation.toastError },
}));
vi.mock("../src/apps/notes/components/share-note", () => ({
  ShareNote: ({ note }: { note: StoredNote }) =>
    h("div", { role: "dialog", "aria-label": "Share" }, note.url),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => navigation.query,
  useRouter: () => ({ push: navigation.push }),
}));
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("history", window.history);
  history.replaceState({}, "");
  navigation.pathname = "/notes";
  navigation.query = new URLSearchParams();
  navigation.push.mockClear();
  navigation.toastError.mockClear();
});
afterEach(() => vi.useRealTimers());
async function fixture(children?: ReactNode) {
  const pod = createDemoPod({ root: "https://notes.example/" });
  const fetchImpl = vi.fn(pod.fetch);
  const session: PodSession = {
    mode: "demo",
    webId: "https://notes.example/profile/card#me",
    storageUrl: "https://notes.example/",
    displayName: "Notes",
    fetch: fetchImpl,
    subscribe: () => () => {},
    reset: async () => {},
  };
  let value!: ReturnType<typeof useNotesContext>;
  function Harness() {
    value = useNotesContext();
    return children ?? null;
  }
  const render = () => h(NotesProvider, { session, children: h(Harness) });
  const ui = await mount(render());
  await vi.waitFor(() =>
    expect(value.active.loading || value.archived.loading || value.trashed.loading).toBe(false),
  );
  return {
    get value() {
      return value;
    },
    fetchImpl,
    ui,
    render,
  };
}
it("sends each new capture straight to its own address without reloading any list", async () => {
  const s = await fixture();
  await act(async () => {
    await s.value.create({ title: "Set up folders" }, false, "default");
  });
  s.fetchImpl.mockClear();
  await act(async () => {
    await s.value.create({ title: "Market" }, false, "default", [], crypto.randomUUID(), "first");
    await s.value.create({ title: "Apples" }, false, "default");
  });
  const requests = s.fetchImpl.mock.calls.filter(([url]) =>
    String(url).startsWith(s.value.store.containers.active),
  );
  expect(requests).toHaveLength(2);
  for (const [, init] of requests) {
    expect(init?.method).toBe("PUT");
    expect(new Headers(init?.headers).get("if-none-match")).toBe("*");
  }
  expect(s.value.notes).toHaveLength(3);
});

it("shows one card when the lists load during a replay and keeps the edited archive afterwards", async () => {
  const s = await fixture();
  const send = s.fetchImpl.getMockImplementation() as typeof fetch;
  const other = createNotesStore({
    fetch: send,
    webId: s.value.session.webId,
    podRoot: s.value.session.storageUrl,
    now: () => new Date("2026-01-01T12:00:00Z"),
  });
  const started = deferred<void>();
  const release = deferred<void>();
  const id = crypto.randomUUID();
  const input = { title: "Trip", body: "Tuesday" };
  s.fetchImpl.mockImplementation(async (address, init) => {
    if (String(address).endsWith(".ttl") && String(address).includes("/notes/trip-")) {
      if (init?.method === "PUT") {
        const saved = await other.createOnce(input, id, true);
        const moved = await other.archive(saved);
        await other.save(moved, { body: "Wednesday" }, moved.etag);
      }
      if (init?.method === "DELETE") {
        started.resolve();
        await release.promise;
      }
    }
    return send(address, init);
  });
  let saving!: Promise<StoredNote>;
  await act(async () => {
    saving = s.value.create(input, false, "default", [], id);
    await started.promise;
  });
  try {
    await act(async () => {
      await s.value.refresh();
    });
    expect(s.value.notes.filter((note) => note.title === "Trip")).toHaveLength(1);
  } finally {
    await act(async () => {
      release.resolve();
      await saving;
    });
  }
  expect(s.value.notes).toMatchObject([{ location: "archived", body: "Wednesday" }]);
  expect(await other.list("active")).toEqual([]);
});

it("keeps all three lists mounted across route and dialog navigation", async () => {
  const s = await fixture();
  let note!: Awaited<ReturnType<typeof s.value.create>>;
  await act(async () => {
    note = await s.value.create({ title: "Keep", body: "<p>A thought</p>" }, false, "default");
  });
  navigation.pathname = "/notes/label/Ideas%20%26%20plans";
  navigation.query = new URLSearchParams("q=words");
  await s.ui.render(s.render());
  const calls = s.fetchImpl.mock.calls.length;
  const opener = document.createElement("button");
  await act(() => s.value.openNote(note, opener));
  navigation.pathname = `/notes/n/${encodeRef(note.url)}`;
  await s.ui.render(s.render());
  expect(s.fetchImpl).toHaveBeenCalledTimes(calls);
  expect(history.state.from).toBe("/notes/label/Ideas%20%26%20plans?q=words");
  expect(s.value.opener.current).toBe(opener);
  await act(() => s.value.closeNote());
  expect(navigation.push).toHaveBeenLastCalledWith("/notes/label/Ideas%20%26%20plans?q=words", {
    scroll: false,
  });
  history.replaceState({ from: "https://untrusted.example/" }, "");
  await act(() => s.value.closeNote());
  expect(navigation.push).toHaveBeenLastCalledWith("/notes", { scroll: false });
});

it("exposes discovered collaborators for search and refreshes them after sharing changes", async () => {
  const s = await fixture();
  const bob = "https://notes.example/bob#me";
  let adapter!: NoteSharingAdapter;
  let url!: string;
  await act(async () => {
    const note = await s.value.create({ title: "Shared garden" }, false, "default");
    url = note.url;
    adapter = new NoteSharingAdapter(note, s.value.session);
    await adapter.load(url, new AbortController().signal);
    await adapter.setPerson(url, bob, "viewer");
    // Nothing asks about a note until its card is near the window or a filter needs them all.
    expect(s.value.sharingPending).toBe(false);
    s.value.wantAllSharing(true);
  });
  await vi.waitFor(() => {
    expect(s.value.sharingPending).toBe(false);
    expect(s.value.sharedNotes[url]).toBe(true);
    expect(s.value.collaborators[url]).toEqual([bob]);
  });
  await act(async () => {
    await adapter.setPerson(url, bob, null);
    s.value.refreshSharing(url);
  });
  await vi.waitFor(() => {
    expect(s.value.sharedNotes[url]).toBe(false);
    expect(s.value.collaborators[url]).toEqual([]);
  });
});

const shopping = [1, 2, 3].map((n) => ({ text: `Item ${n}`, checked: false }));

it("saves quick ticks on a card together, each shown at once", async () => {
  const s = await fixture();
  let note!: StoredNote;
  await act(async () => {
    note = await s.value.create({ title: "Shop", body: taskListHtml(shopping) }, false, "default");
  });
  s.fetchImpl.mockClear();
  await act(() => s.value.toggleItem(note, 0));
  await act(() => s.value.toggleItem(note, 2));
  const ticks = () => checklistItems(s.value.notes[0]?.body as string).map((item) => item.checked);
  expect(ticks()).toEqual([true, false, true]);
  expect(s.fetchImpl).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(getPendingDrafts(s.value.session.webId).all()).toEqual([]), 3000);
  expect(s.fetchImpl.mock.calls.filter(([, init]) => init?.method === "PUT")).toHaveLength(1);
  expect(ticks()).toEqual([true, false, true]);
  const stored = await s.value.store.read(note.url);
  expect(checklistItems(stored?.body as string).map((item) => item.checked)).toEqual([
    true,
    false,
    true,
  ]);
});

it("keeps a tick on this device and tells the card when a save is forbidden", async () => {
  const s = await fixture();
  let note!: StoredNote;
  await act(async () => {
    note = await s.value.create({ title: "Shop", body: taskListHtml(shopping) }, false, "default");
  });
  const answer = s.fetchImpl.getMockImplementation() as typeof fetch;
  s.fetchImpl.mockImplementation(async (input, init) =>
    init?.method === "PUT" ? new Response(null, { status: 403 }) : answer(input, init),
  );
  await act(() => s.value.toggleItem(note, 1));
  await vi.waitFor(() => expect(s.value.unsaved(note.url)).toBe("read-only"), 3000);
  const pending = getPendingDrafts(s.value.session.webId);
  expect(checklistItems(pending.get(note.url)?.draft.body as string)[1]?.checked).toBe(true);
  await act(() => pending.discard(note.url));
});

it("keeps ticks a poor connection refused, says so, and saves them again by itself", async () => {
  const s = await fixture();
  let note!: StoredNote;
  await act(async () => {
    note = await s.value.create({ title: "Shop", body: taskListHtml(shopping) }, false, "default");
  });
  const answer = s.fetchImpl.getMockImplementation() as typeof fetch;
  s.fetchImpl.mockImplementation(async (input, init) => {
    if (init?.method === "PUT") throw new TypeError("Failed to fetch");
    return answer(input, init);
  });
  await act(() => s.value.toggleItem(note, 1));
  expect(s.value.unsaved(note.url)).toBeUndefined();
  await vi.waitFor(() => expect(s.value.unsaved(note.url)).toBe("failed"), 3000);
  expect(checklistItems(s.value.notes[0]?.body as string)[1]?.checked).toBe(true);
  s.fetchImpl.mockImplementation(answer);
  await vi.waitFor(() => expect(s.value.unsaved(note.url)).toBeUndefined(), 6000);
  await vi.waitFor(() => expect(getPendingDrafts(s.value.session.webId).all()).toEqual([]), 2000);
  const stored = await s.value.store.read(note.url);
  expect(checklistItems(stored?.body as string)[1]?.checked).toBe(true);
}, 15_000);

it("keeps acknowledged text and ETags while the provider's list refresh is deferred", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-11-11T12:00:00Z") });
  let draft!: ReturnType<typeof useNoteDraft>;
  function Draft({ note }: { note: StoredNote }) {
    const context = useNotesContext();
    draft = useNoteDraft(
      note,
      context.store,
      context.refresh,
      getPendingDrafts(context.session.webId),
    );
    return null;
  }
  function Editor() {
    const note = useNotesContext().notes[0];
    return note ? h(Draft, { note }) : null;
  }
  const s = await fixture(h(Editor));
  let original!: StoredNote;
  await act(async () => {
    original = await s.value.create({ title: "Original", body: "Old body" }, false, "default");
  });
  const gate = deferred<void>();
  const list = s.value.store.list.bind(s.value.store);
  vi.spyOn(s.value.store, "list").mockImplementation(async (location) => {
    await gate.promise;
    return list(location);
  });
  const save = vi.spyOn(s.value.store, "save");
  vi.setSystemTime(Date.now() + 1000);
  await act(() => draft.change({ title: "Acknowledged", body: "New body" }));
  await act(() => draft.flush());
  expect(getPendingDrafts(s.value.session.webId).get(original.url)).toBeUndefined();
  expect(s.value.active.loading).toBe(true);
  expect(draft.draft).toEqual({ title: "Acknowledged", body: "New body", labels: [] });
  const acknowledged = await save.mock.results[0]?.value;
  // The list takes the acknowledged version at once, while its own refresh is still held up.
  expect(s.value.notes[0]).toMatchObject({ title: "Acknowledged", etag: acknowledged.etag });
  await act(() => draft.change({ body: "Next edit during refresh" }));
  await act(() => draft.flush());
  expect(save.mock.calls[1]?.[2]).toBe(acknowledged.etag);
  expect(draft.status).toBe("saved");
  await act(() => gate.resolve());
  expect(s.value.active.loading).toBe(false);
  expect(draft.draft).toEqual({
    title: "Acknowledged",
    body: "Next edit during refresh",
    labels: [],
  });
  expect(await s.value.store.read(original.url)).toMatchObject(draft.draft);
});
it("carries pin and colour preferences through archive, trash and restore URL changes", async () => {
  const s = await fixture();
  let note!: Awaited<ReturnType<typeof s.value.create>>;
  await act(async () => {
    note = await s.value.create(
      { title: "Remember", body: "<p>Keep me</p>", labels: ["Ideas"] },
      true,
      "teal",
    );
  });
  expect(s.value.labels).toContain("Ideas");
  for (const action of ["archive", "unarchive", "trash", "restore"] as const) {
    const oldUrl = note.url;
    await act(async () => {
      note = await s.value.move(note, action);
    });
    expect(s.value.prefs.pinned).toContain(note.url);
    expect(s.value.prefs.pinned).not.toContain(oldUrl);
    expect(s.value.prefs.colours[note.url]).toBe("teal");
    expect(s.value.prefs.colours[oldUrl]).toBeUndefined();
    expect(s.value.notes.find((item) => item.url === note.url)?.body).toBe("<p>Keep me</p>");
  }
});

it("flushes an unmounted dialog's pending draft before a card moves its URL", async () => {
  const s = await fixture();
  let note!: Awaited<ReturnType<typeof s.value.create>>;
  await act(async () => {
    note = await s.value.create(
      { title: "Pending move", body: "<p>Pod copy</p>" },
      false,
      "default",
    );
  });
  const pending = getPendingDrafts(s.value.session.webId);
  await act(() => {
    pending.change(
      note,
      { title: "Latest title", body: "<p>Latest text</p>", labels: ["A"] },
      (...args) => s.value.store.save(...args),
    );
  });
  expect(s.value.notes.find((item) => item.url === note.url)?.title).toBe("Latest title");
  let moved!: typeof note;
  await act(async () => {
    moved = await s.value.move(note, "archive");
  });
  expect(moved).toMatchObject({ title: "Latest title", body: "<p>Latest text</p>", labels: ["A"] });
  expect(await s.value.store.read(moved.url)).toEqual({
    ...moved,
    readOnly: false,
    localGeneration: expect.any(Number),
  });
  expect(pending.get(note.url)).toBeUndefined();
  expect(s.value.notes.some((item) => item.url === note.url)).toBe(false);
});

it("keeps denied drafts locked through provider redraws and unlocks them after a fresh Write hint", async () => {
  let draft!: ReturnType<typeof useNoteDraft>;
  function Draft({ note }: { note: StoredNote }) {
    const context = useNotesContext();
    draft = useNoteDraft(
      note,
      context.store,
      context.refresh,
      getPendingDrafts(context.session.webId),
    );
    return null;
  }
  function Editor() {
    const note = useNotesContext().notes[0];
    return note ? h(Draft, { note }) : null;
  }
  const s = await fixture(h(Editor));
  let note!: StoredNote;
  await act(async () => {
    note = await s.value.create({ title: "Before" }, false, "default");
  });
  const transport = s.fetchImpl.getMockImplementation();
  expect(transport).toBeDefined();
  s.fetchImpl.mockImplementation(async (input, init) =>
    init?.method === "PUT" && String(input) === note.url
      ? new Response(null, { status: 403 })
      : (transport as typeof fetch)(input, init),
  );
  await act(() => draft.change({ title: "Recoverable" }));
  await act(() => draft.flush().catch(() => {}));
  const pending = getPendingDrafts(s.value.session.webId);
  expect(draft.viewOnly).toBe(true);
  const deniedCalls = s.fetchImpl.mock.calls.length;
  await act(() => pending.retry());
  await s.ui.render(s.render());
  expect(draft.viewOnly).toBe(true);
  expect(s.fetchImpl).toHaveBeenCalledTimes(deniedCalls);
  s.fetchImpl.mockImplementation(transport as typeof fetch);
  await act(() => s.value.refresh());
  expect(draft.viewOnly).toBe(false);
  await act(() => pending.retry());
  expect(pending.get(note.url)).toBeUndefined();
  expect((await s.value.store.read(note.url))?.title).toBe("Recoverable");
});

it.each([
  "archive",
  "trash",
] as const)("reports shared and unknown notes while batch %s moves unshared notes", async (action) => {
  const s = await fixture();
  let shared!: StoredNote;
  let unknown!: StoredNote;
  let unshared!: StoredNote;
  await act(async () => {
    shared = await s.value.create({ title: "Shared" }, true, "teal");
    unknown = await s.value.create({ title: "Unknown" }, false, "default");
    unshared = await s.value.create({ title: "Unshared" }, true, "yellow");
  });
  await writeRdf(`${shared.url}.acl`, privateAcl(shared.url, s.value.session.webId), {
    createOnly: true,
    fetchImpl: s.value.session.fetch,
  });
  const transport = s.fetchImpl.getMockImplementation();
  s.fetchImpl.mockImplementation((input, init) =>
    String(input) === `${unknown.url}.acl`
      ? Promise.resolve(new Response(null, { status: 403 }))
      : (transport as typeof fetch)(input, init),
  );
  s.fetchImpl.mockClear();
  let result!: Awaited<ReturnType<typeof s.value.moveMany>>;
  await act(async () => {
    result = await s.value.moveMany([shared, unknown, unshared], action);
  });
  expect(result.moved).toHaveLength(1);
  expect(result.moved[0]?.title).toBe("Unshared");
  expect(result.failed).toEqual([
    { url: shared.url, error: expect.any(NoteMoveBlockedError) },
    { url: unknown.url, error: expect.any(NoteMoveBlockedError) },
  ]);
  expect(s.value.prefs.pinned).toContain(shared.url);
  expect(s.value.prefs.colours[shared.url]).toBe("teal");
  expect(s.value.prefs.pinned).toContain(result.moved[0]?.url);
  expect(s.value.notes.map((note) => note.url)).toContain(shared.url);
  expect(s.value.notes.map((note) => note.url)).toContain(unknown.url);
  for (const [input, init] of s.fetchImpl.mock.calls) {
    if (init?.method === "DELETE") expect(String(input)).toBe(unshared.url);
    if (init?.method === "PUT") expect(String(input)).toBe(result.moved[0]?.url);
  }
  const alert = document.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain(
    "Shared: Stop sharing this note before archiving or deleting it.",
  );
  expect(alert?.textContent).toContain("Unknown: Stop sharing");
  await click(alert?.querySelector("button") as HTMLButtonElement);
  expect(document.querySelector('[aria-label="Share"]')?.textContent).toBe(shared.url);
});

it("explains a draft conflict before a move and keeps the unsaved tick for review", async () => {
  const s = await fixture();
  let note!: StoredNote;
  await act(async () => {
    note = await s.value.create({ title: "Shop", body: taskListHtml(shopping) }, false, "default");
  });
  const pending = getPendingDrafts(s.value.session.webId);
  const move = vi.spyOn(s.value.store, "archive");
  vi.spyOn(s.value.store, "save").mockRejectedValue(new NoteConflictError(note.url));
  await act(() => s.value.toggleItem(note, 1));
  await act(() => s.value.attempt(() => s.value.move(note, "archive")));
  await vi.waitFor(() =>
    expect(navigation.toastError).toHaveBeenLastCalledWith(
      "This note changed somewhere else. Open it to review your changes.",
    ),
  );
  expect(move).not.toHaveBeenCalled();
  expect(s.value.unsaved(note.url)).toBe("conflict");
  expect(checklistItems(pending.get(note.url)?.draft.body as string)[1]?.checked).toBe(true);
  await act(() => pending.discard(note.url));
});

it("asks for review after an uncertain move without offering to create another copy", async () => {
  const s = await fixture();
  for (const cause of [new Error("unknown"), { status: 403 }]) {
    const issue = new NoteMoveUncertainError("a", "b", { cause });
    await act(() =>
      s.value.attempt(async () => {
        throw issue;
      }),
    );
    expect(navigation.toastError).toHaveBeenLastCalledWith(
      "status" in cause ? `You don't have access. ${CHECK_COPIES}` : CHECK_COPIES,
    );
  }
});

it("explains refused changes and sharing, and retries the same change on request", async () => {
  const s = await fixture();
  const work = vi.fn().mockRejectedValueOnce({ status: 403 }).mockResolvedValue(undefined);
  await act(() => s.value.attempt(work));
  expect(navigation.toastError).toHaveBeenCalledWith("You don't have access.", {
    action: { label: "Retry", onClick: expect.any(Function) },
  });
  await act(() => navigation.toastError.mock.calls.at(-1)?.[1].action.onClick());
  expect(work).toHaveBeenCalledTimes(2);
  s.fetchImpl.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await act(() => s.value.openShare("https://notes.example/notes/refused.ttl"));
  await vi.waitFor(() =>
    expect(navigation.toastError).toHaveBeenLastCalledWith("You don't have access."),
  );
  expect(document.querySelector('[aria-label="Share"]')).toBeNull();
});

it("does not let another session retry a note change or see a late sharing response", async () => {
  const s = await fixture();
  let active = true;
  s.value.session.active = () => active;
  const first = vi.fn().mockRejectedValue({ status: 403 });
  await act(() => s.value.attempt(first));
  const retry = navigation.toastError.mock.lastCall?.[1].action;
  expect(retry.label).toBe("Retry");
  navigation.toastError.mockClear();
  const share = deferred<StoredNote>();
  vi.spyOn(s.value.store, "read").mockReturnValueOnce(share.promise);
  const write = deferred<void>();
  await act(() => {
    s.value.openShare("https://notes.example/notes/private.ttl");
    s.value.attempt(() => write.promise);
  });
  active = false;
  await act(() => {
    retry.onClick();
    share.reject({ status: 403 });
    write.reject({ status: 403 });
  });
  expect(first).toHaveBeenCalledOnce();
  expect(navigation.toastError).not.toHaveBeenCalled();
});

it("names a note whose move was refused and keeps it in the list", async () => {
  const s = await fixture();
  let note!: StoredNote;
  await act(async () => {
    note = await s.value.create({ title: "Walk" }, false, "default");
  });
  vi.spyOn(s.value.store, "archive").mockRejectedValueOnce({ status: 403 });
  await act(async () => {
    expect((await s.value.moveMany([note], "archive")).moved).toEqual([]);
  });
  const alert = document.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("Walk");
  expect(alert?.textContent).toContain("You don't have access");
  expect(s.value.notes.some((existing) => existing.url === note.url)).toBe(true);
});

it("offers Share for a single refusal instead of retrying the move", async () => {
  const s = await fixture();
  let note!: StoredNote;
  await act(async () => {
    note = await s.value.create({ title: "Shared" }, false, "default");
  });
  await writeRdf(`${note.url}.acl`, privateAcl(note.url, s.value.session.webId), {
    createOnly: true,
    fetchImpl: s.value.session.fetch,
  });
  await act(() => s.value.attempt(() => s.value.move(note, "archive")));
  await vi.waitFor(() =>
    expect(navigation.toastError).toHaveBeenCalledWith(
      "Stop sharing this note before archiving or deleting it.",
      { action: { label: "Share", onClick: expect.any(Function) } },
    ),
  );
  const options = navigation.toastError.mock.calls.at(-1)?.[1];
  await act(() => options.action.onClick());
  expect(document.querySelector('[aria-label="Share"]')?.textContent).toBe(note.url);
});

const prefsKey = "suite.notes.prefs.https://notes.example/profile/card#me";
const storedPrefs = () => JSON.parse(localStorage.getItem(prefsKey) ?? "{}");
it("keeps a colour set just before archiving when the page goes away before the move finishes", async () => {
  const s = await fixture();
  let note!: StoredNote;
  await act(async () => {
    note = await s.value.create({ title: "Colour me" }, true, "default");
  });
  await act(async () => s.value.colour(note.url, "red"));
  const target = s.value.store.destinationOf(note, "archive") as string;
  const transport = s.fetchImpl.getMockImplementation() as typeof fetch;
  const held = deferred<void>();
  s.fetchImpl.mockImplementation(async (input, init) => {
    if (init?.method === "DELETE" && String(input) === note.url) await held.promise;
    return transport(input, init);
  });
  let moving!: Promise<StoredNote>;
  await act(async () => {
    moving = s.value.move(note, "archive");
  });
  await vi.waitFor(() =>
    expect(s.fetchImpl).toHaveBeenCalledWith(
      note.url,
      expect.objectContaining({ method: "DELETE" }),
    ),
  );
  // What a reload now reads: the colour and pin already wait where the note is going.
  expect(storedPrefs().colours[target]).toBe("red");
  expect(storedPrefs().pinned).toContain(target);
  held.resolve();
  let moved!: StoredNote;
  await act(async () => {
    moved = await moving;
  });
  expect(moved.url).toBe(target);
  expect(storedPrefs().colours).toEqual({ [target]: "red" });
  expect(storedPrefs().pinned).toEqual([target]);
});

it("gives the destination back when a move fails, and keeps it when the move may have happened", async () => {
  const s = await fixture();
  let note!: StoredNote;
  await act(async () => {
    note = await s.value.create({ title: "Stay" }, false, "teal");
  });
  const target = s.value.store.destinationOf(note, "archive") as string;
  const transport = s.fetchImpl.getMockImplementation() as typeof fetch;
  // The new copy can't be written: nothing moved.
  s.fetchImpl.mockImplementation(async (input, init) =>
    init?.method === "PUT" && String(input) === target
      ? new Response(null, { status: 500 })
      : transport(input, init),
  );
  await act(() => expect(s.value.move(note, "archive")).rejects.toThrow());
  expect(storedPrefs().colours).toEqual({ [note.url]: "teal" });
  // The old copy's removal can't be confirmed: both copies are kept, and so are both colours.
  s.fetchImpl.mockImplementation(async (input, init) => {
    if (String(input) === note.url && init?.method === "DELETE")
      return new Response(null, { status: 500 });
    if (String(input) === note.url && (init?.method ?? "GET") === "GET")
      throw new TypeError("offline");
    return transport(input, init);
  });
  await act(() => expect(s.value.move(note, "archive")).rejects.toThrow(/verify the move/));
  expect(storedPrefs().colours).toEqual({ [note.url]: "teal", [target]: "teal" });
});

it("replaces what an interrupted move left at the destination, and takes it back from a taken name", async () => {
  const s = await fixture();
  let note!: StoredNote;
  await act(async () => {
    note = await s.value.create({ title: "Taken" }, false, "teal");
  });
  const target = s.value.store.destinationOf(note, "archive") as string;
  // Something else already lives at the destination's first name: the move takes the next one.
  await s.value.session.fetch(target, {
    method: "PUT",
    headers: { "content-type": "text/plain" },
    body: "taken",
  });
  const transport = s.fetchImpl.getMockImplementation() as typeof fetch;
  const seen: unknown[] = [];
  s.fetchImpl.mockImplementation(async (input, init) => {
    if (init?.method === "DELETE") seen.push(storedPrefs().colours[target]);
    return transport(input, init);
  });
  let moved!: StoredNote;
  await act(async () => {
    moved = await s.value.move(note, "archive");
  });
  expect(moved.url).not.toBe(target);
  expect(seen).toEqual(["teal"]);
  expect(storedPrefs().colours).toEqual({ [moved.url]: "teal" });
  // A pin and colour an interrupted move left where no note lives (round 7 follow-up): the next
  // move's copy replaces them, and they never outlive it.
  s.fetchImpl.mockImplementation(transport);
  let other!: StoredNote;
  await act(async () => {
    other = await s.value.create({ title: "Other" }, false, "red");
  });
  const otherTarget = s.value.store.destinationOf(other, "archive") as string;
  await act(async () => s.value.colour(otherTarget, "blue"));
  await act(async () => s.value.pin(otherTarget));
  const during: unknown[] = [];
  s.fetchImpl.mockImplementation(async (input, init) => {
    if (init?.method === "DELETE")
      during.push(storedPrefs().colours[otherTarget], storedPrefs().pinned.includes(otherTarget));
    return transport(input, init);
  });
  await act(async () => {
    other = await s.value.move(other, "archive");
  });
  expect(during).toEqual(["red", false]);
  expect(other.url).toBe(otherTarget);
  expect(storedPrefs().colours[other.url]).toBe("red");
  expect(storedPrefs().pinned).not.toContain(other.url);
});

it("never lends a pin or colour to a name another listed note already has", async () => {
  const s = await fixture();
  let first = await s.value.store.create({ title: "Same" });
  await act(async () => {
    first = await s.value.move(first, "archive");
  });
  // An older client could reuse the name before the move to Archive.
  const address = `${s.value.store.containers.active}same.ttl`;
  await writeRdf(address, buildNote(address, { title: "Same" }), {
    fetchImpl: s.value.session.fetch,
    createOnly: true,
  });
  const note = await s.value.store.read(address);
  assert(note);
  await act(async () => s.value.refresh());
  await act(async () => s.value.pin(note.url));
  await act(async () => s.value.colour(note.url, "teal"));
  const target = s.value.store.destinationOf(note, "archive") as string;
  expect(target).toBe(first.url);
  await vi.waitFor(() =>
    expect(s.value.archived.data?.some((item) => item.url === target)).toBe(true),
  );
  const transport = s.fetchImpl.getMockImplementation() as typeof fetch;
  const seen: unknown[] = [];
  s.fetchImpl.mockImplementation(async (input, init) => {
    if (init?.method === "DELETE") seen.push(storedPrefs().colours[target] ?? "none");
    return transport(input, init);
  });
  let moved!: StoredNote;
  await act(async () => {
    moved = await s.value.move(note, "archive");
  });
  expect(moved.url).not.toBe(target);
  expect(seen).toEqual(["none"]);
  expect(storedPrefs().colours).toEqual({ [moved.url]: "teal" });
  expect(storedPrefs().pinned).toEqual([moved.url]);
});

it("honours an unpin and a new colour made while the move runs", async () => {
  const s = await fixture();
  let note!: StoredNote;
  await act(async () => {
    note = await s.value.create({ title: "Changing" }, true, "red");
  });
  const target = s.value.store.destinationOf(note, "archive") as string;
  const transport = s.fetchImpl.getMockImplementation() as typeof fetch;
  const held = deferred<void>();
  s.fetchImpl.mockImplementation(async (input, init) => {
    if (init?.method === "DELETE" && String(input) === note.url) await held.promise;
    return transport(input, init);
  });
  let moving!: Promise<StoredNote>;
  await act(async () => {
    moving = s.value.move(note, "archive");
  });
  await vi.waitFor(() => expect(storedPrefs().pinned).toContain(target));
  await act(async () => s.value.pin(note.url));
  await act(async () => s.value.colour(note.url, "blue"));
  held.resolve();
  let moved!: StoredNote;
  await act(async () => {
    moved = await moving;
  });
  expect(moved.url).toBe(target);
  expect(storedPrefs().pinned).toEqual([]);
  expect(storedPrefs().colours).toEqual({ [target]: "blue" });
});

it("keeps what was lent when a failed move's new copy can't be removed", async () => {
  const s = await fixture();
  let note!: StoredNote;
  await act(async () => {
    note = await s.value.create({ title: "Twice" }, false, "teal");
  });
  const target = s.value.store.destinationOf(note, "archive") as string;
  const transport = s.fetchImpl.getMockImplementation() as typeof fetch;
  s.fetchImpl.mockImplementation(async (input, init) => {
    if (init?.method === "DELETE" && String(input) === note.url)
      return new Response(null, { status: 403 });
    if (init?.method === "DELETE" && String(input) === target)
      return new Response(null, { status: 500 });
    return transport(input, init);
  });
  await act(() =>
    expect(s.value.move(note, "archive")).rejects.toBeInstanceOf(NoteMoveCleanupError),
  );
  expect(storedPrefs().colours).toEqual({ [note.url]: "teal", [target]: "teal" });
});

// pr874 N5: a list that isn't loaded can't show the name is free, so nothing is lent.
it("lends nothing while a list that could hold the destination isn't loaded", async () => {
  const s = await fixture();
  let note!: StoredNote;
  await act(async () => {
    note = await s.value.create({ title: "Unknown" }, true, "teal");
  });
  const target = s.value.store.destinationOf(note, "archive") as string;
  const archive = new URL("./", target).href;
  const transport = s.fetchImpl.getMockImplementation() as typeof fetch;
  s.fetchImpl.mockImplementation(async (input, init) =>
    String(input) === archive && (init?.method ?? "GET") === "GET"
      ? new Response(null, { status: 500 })
      : transport(input, init),
  );
  await act(async () => s.value.refresh());
  await vi.waitFor(() => expect(s.value.archived.data).toBeUndefined());
  const seen: unknown[] = [];
  s.fetchImpl.mockImplementation(async (input, init) => {
    if (init?.method === "DELETE") seen.push(storedPrefs().colours[target] ?? "none");
    return transport(input, init);
  });
  let moved!: StoredNote;
  await act(async () => {
    moved = await s.value.move(note, "archive");
  });
  expect(seen).toEqual(["none"]);
  expect(moved.url).toBe(target);
  expect(storedPrefs().colours).toEqual({ [target]: "teal" });
  expect(storedPrefs().pinned).toEqual([target]);
});

// pr874 N6: the copy a failed move leaves keeps what was lent, at the name it actually took.
it("gives what was lent to the copy a failed move left at a suffixed name", async () => {
  for (const uncertain of [false, true]) {
    localStorage.clear();
    const s = await fixture();
    let note!: StoredNote;
    await act(async () => {
      note = await s.value.create({ title: uncertain ? "Unsure" : "Twice" }, true, "teal");
    });
    const target = s.value.store.destinationOf(note, "archive") as string;
    // Something that isn't a note has the first name: the move takes the next one.
    await s.value.session.fetch(target, {
      method: "PUT",
      headers: { "content-type": "text/plain" },
      body: "taken",
    });
    const transport = s.fetchImpl.getMockImplementation() as typeof fetch;
    let copy: string | undefined;
    s.fetchImpl.mockImplementation(async (input, init) => {
      const url = String(input);
      if (init?.method === "PUT" && url.startsWith(new URL("./", target).href) && url !== target)
        copy = url;
      if (init?.method === "DELETE" && url === note.url)
        return new Response(null, { status: uncertain ? 500 : 403 });
      if (uncertain && url === note.url && (init?.method ?? "GET") === "GET")
        throw new TypeError("offline");
      if (init?.method === "DELETE" && url === copy) return new Response(null, { status: 500 });
      return transport(input, init);
    });
    await act(() =>
      expect(s.value.move(note, "archive")).rejects.toThrow(
        uncertain ? /verify the move/ : /copy could not be removed/,
      ),
    );
    expect(copy).toBeDefined();
    expect(storedPrefs().colours).toEqual({ [note.url]: "teal", [copy as string]: "teal" });
    expect(storedPrefs().pinned).toEqual([note.url, copy]);
    await s.ui.unmount();
  }
});

// Another person's note is saved by the same drafts as one's own. Once saved it stood in the
// main list as if it were one's own, where nothing could be done with it.
it("lists no one else's note that was changed here", async () => {
  const s = await fixture();
  await act(async () => {
    await s.value.create({ title: "Mine" }, false, "default");
  });
  const pending = getPendingDrafts(s.value.session.webId);
  const mine = s.value.notes[0] as StoredNote;
  const theirs = { ...mine, url: "https://bob.example/notes/shop.ttl", title: "Bob's" };
  const save = async (note: StoredNote) => ({ ...note, title: "Changed", etag: '"2"' });
  const draft = { title: "Changed", body: "", labels: [] };
  await act(async () => {
    pending.change(theirs, draft, async () => save(theirs));
    await pending.flush(theirs, async () => save(theirs));
  });
  expect(s.value.notes.map(({ title }) => title)).toEqual(["Mine"]);
  await act(async () => {
    pending.change(mine, draft, async () => save(mine));
    await pending.flush(mine, async () => save(mine));
  });
  expect(s.value.notes.map(({ title }) => title)).toEqual(["Changed"]);
});

it("closes a picture taken out of a shared note, also one that an earlier page left open", async () => {
  const s = await fixture();
  const bob = "https://bob.example/profile/card#me";
  const { store, session } = s.value;
  const access = async (src: string) => {
    const { people } = await new VerifiedWacSharingAdapter(session).load(
      src,
      new AbortController().signal,
    );
    return people.map((person) => person.webId).filter((webId) => webId !== session.webId);
  };
  let note!: StoredNote;
  let src!: string;
  await act(async () => {
    note = await s.value.create({ title: "Patio", body: "<p>Plan</p>" }, false, "default");
    const adapter = new NoteSharingAdapter(note, session);
    await adapter.load(note.url, new AbortController().signal);
    await adapter.setPerson(note.url, bob, "viewer");
    src = await store.uploadImage(new Blob(["x"], { type: "image/png" }));
    sharePictureOnceSaved(note.url, src, session);
    note = await store.save(note, { body: `<img src="${src}">` }, note.etag);
    await picturesShared(note.url);
  });
  expect(await access(src)).toEqual([bob]);
  await act(async () => {
    note = await store.save(note, { body: "<p>Plan</p>" }, note.etag);
    await picturesShared(note.url);
  });
  expect(await access(src)).toEqual([]);
  // The page went away between a save and the closing: the next one does it.
  await act(async () => {
    note = await store.save(note, { body: `<img src="${src}">` }, note.etag);
    await picturesShared(note.url);
    await s.ui.unmount();
    note = await createNotesStore({
      fetch: session.fetch,
      podRoot: session.storageUrl,
      webId: session.webId,
    }).save(note, { body: "<p>Plan</p>" }, note.etag);
  });
  expect(await access(src)).toEqual([bob]);
  localStorage.setItem(
    `suite.notes.picture-access.v1:${session.webId}`,
    JSON.stringify([{ note: note.url, picture: src, want: "close", at: 1 }]),
  );
  await mount(s.render());
  await vi.waitFor(async () => expect(await access(src)).toEqual([]));
});

it("returns to the same label and scroll position from a native trailing-slash route", async () => {
  navigation.pathname = "/notes/label/Tea%20%26%20coffee/";
  const s = await fixture(h("main", { id: "main-content" }));
  const main = s.ui.host.querySelector("main") as HTMLElement;
  const url = "https://notes.example/notes/menu.ttl";
  main.scrollTop = 812;
  await act(() => s.value.openNote({ url } as StoredNote, main));
  navigation.pathname = `/notes/n/${encodeRef(url)}/`;
  await s.ui.render(s.render());
  main.scrollTop = 0;
  await act(() => s.value.closeNote());
  expect(navigation.push).toHaveBeenLastCalledWith("/notes/label/Tea%20%26%20coffee", {
    scroll: false,
  });
  navigation.pathname = "/notes/label/Tea%20%26%20coffee/";
  await s.ui.render(s.render());
  expect(main.scrollTop).toBe(812);
});

it.each([
  "Back",
  "Close",
])("restores the list scroll offset on %s, including after following another note", async (how) => {
  navigation.pathname = "/notes/search";
  navigation.query = new URLSearchParams("q=coast");
  const s = await fixture(h("main", { id: "main-content" }, h("button", null, "Coast")));
  const main = s.ui.host.querySelector("main") as HTMLElement;
  const first = main.querySelector("button") as HTMLButtonElement;
  main.scrollTop = 2456;
  const open = async (id: string) => {
    const url = `https://notes.example/notes/${id}.ttl`;
    await act(() => s.value.openNote({ url } as StoredNote, first));
    navigation.pathname = `/notes/n/${encodeRef(url)}`;
    navigation.query = new URLSearchParams();
    await s.ui.render(s.render());
  };
  await open("one");
  main.scrollTop = 0;
  await open("two");
  if (how === "Close") {
    await act(() => s.value.closeNote());
    expect(navigation.push).toHaveBeenLastCalledWith("/notes/search?q=coast", { scroll: false });
  }
  navigation.pathname = "/notes/search";
  navigation.query = new URLSearchParams("q=coast");
  await s.ui.render(s.render());
  expect(main.scrollTop).toBe(2456);
  main.scrollTop = 780;
  await s.ui.render(s.render());
  expect(main.scrollTop).toBe(780);
  await open("three");
  main.scrollTop = 0;
  navigation.pathname = "/notes/archive";
  await s.ui.render(s.render());
  expect(main.scrollTop).toBe(0);
});
