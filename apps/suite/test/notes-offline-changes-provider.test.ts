// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { beforeEach, expect, it, vi } from "vitest";
import { createNotesStore } from "../src/apps/notes/lib/model/store";
import { listQueuedCaptures } from "../src/apps/notes/lib/offline/capture-queue";
import {
  hasQueuedChange,
  listNoteChanges,
  TooManyQueuedChangesError,
} from "../src/apps/notes/lib/offline/change-queue";
import { getPendingDrafts } from "../src/apps/notes/state/draft-registry";
import { NotesProvider, useNotesContext } from "../src/apps/notes/state/notes-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { act, h, mount } from "./drive-ui-dom";

const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: toasts,
}));
vi.mock("../src/apps/notes/components/share-note", () => ({ ShareNote: () => null }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/notes",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn() }),
}));

const POD = "https://notes.example/";
const WEBID = `${POD}profile/card#me`;
let online = true;
beforeEach(() => {
  localStorage.clear();
  online = true;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  toasts.error.mockClear();
  toasts.success.mockClear();
});

function fixture() {
  const pod = createDemoPod({ root: POD });
  let unreachable = false;
  let held: Promise<void> | undefined;
  let loseReply: string | undefined;
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (unreachable) throw new TypeError("Failed to fetch");
    if (held && init?.method === "PUT") await held;
    const response = await pod.fetch(input, init);
    if (loseReply && init?.method === loseReply && response.ok) {
      // The pod made the write; its answer never arrives.
      loseReply = undefined;
      unreachable = true;
      throw new TypeError("Failed to fetch");
    }
    return response;
  });
  const session: PodSession = {
    mode: "demo",
    webId: WEBID,
    storageUrl: POD,
    displayName: "Notes",
    fetch: fetchImpl,
    subscribe: () => () => {},
    reset: async () => {},
  };
  let value!: ReturnType<typeof useNotesContext>;
  function Harness() {
    value = useNotesContext();
    return null;
  }
  return {
    session,
    get value() {
      return value;
    },
    setUnreachable(next: boolean) {
      unreachable = next;
    },
    get unreachable() {
      return unreachable;
    },
    loseNextReply(method = "PUT") {
      loseReply = method;
    },
    /** Hold every write until the returned function is called. */
    hold() {
      let release!: () => void;
      held = new Promise((resolve) => {
        release = resolve;
      });
      return () => {
        held = undefined;
        release();
      };
    },
    async mount(shown = session) {
      const ui = await mount(h(NotesProvider, { session: shown, children: h(Harness) }));
      await vi.waitFor(() => expect(value.active.loading).toBe(false));
      return ui;
    },
  };
}
const goOffline = async () => {
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
};
const goOnline = async () => {
  online = true;
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
};
const titled = (s: ReturnType<typeof fixture>, title: string) =>
  s.value.notes.find((note) => note.title === title);

it("archives and labels notes offline, shows them so at once and saves them on reconnect", async () => {
  const s = fixture();
  await s.mount();
  await act(async () => {
    await s.value.create({ title: "Trip", body: "<p>Bags</p>" }, false, "default");
  });
  await vi.waitFor(() => expect(titled(s, "Trip")?.etag).toBeTruthy());
  await goOffline();
  s.setUnreachable(true);
  const trip = titled(s, "Trip");
  await act(async () => {
    s.value.offlineChanges.queue([trip as never], { type: "addLabel", label: "Travel" });
    s.value.offlineChanges.queue([trip as never], { type: "archive" });
  });
  const shown = titled(s, "Trip");
  expect(shown).toMatchObject({ location: "archived", labels: ["Travel"] });
  expect(hasQueuedChange(shown as never)).toBe(true);
  expect(s.value.offlineChanges.changes).toHaveLength(1);
  s.setUnreachable(false);
  await goOnline();
  await vi.waitFor(() => expect(listNoteChanges(localStorage, WEBID)).toEqual([]));
  await vi.waitFor(() =>
    expect(s.value.archived.data?.map((note) => note.title)).toEqual(["Trip"]),
  );
  expect(s.value.archived.data?.[0]?.labels).toEqual(["Travel"]);
  expect(s.value.active.data).toEqual([]);
  expect(toasts.success).toHaveBeenCalledWith("Changes you made offline were saved to your notes");
});

it("tries again by itself when the first request after a lost connection fails", async () => {
  // The change used to stay on this device until the connection was lost and found once more.
  const s = fixture();
  await s.mount();
  await act(async () => {
    await s.value.create({ title: "Trip", body: "<p>Bags</p>" }, false, "default");
  });
  await vi.waitFor(() => expect(titled(s, "Trip")?.etag).toBeTruthy());
  const { url } = titled(s, "Trip") as { url: string };
  await goOffline();
  await act(async () =>
    s.value.offlineChanges.queue([titled(s, "Trip") as never], { type: "archive" }),
  );
  const real = s.session.fetch as ReturnType<typeof vi.fn>;
  const answer = real.getMockImplementation() as typeof fetch;
  let failed = 0;
  real.mockImplementation(async (input: string, init?: RequestInit) => {
    if (!failed && String(input) === url) {
      failed++;
      throw new TypeError("Failed to fetch");
    }
    return answer(input, init);
  });
  await goOnline();
  await vi.waitFor(() => expect(failed).toBe(1));
  expect(listNoteChanges(localStorage, WEBID)).toHaveLength(1);
  await vi.waitFor(() => expect(listNoteChanges(localStorage, WEBID)).toEqual([]), 5000);
});

it("leaves a note changed in the pod since alone and tells the person", async () => {
  const s = fixture();
  await s.mount();
  await act(async () => {
    await s.value.create({ title: "Plan", body: "<p>A</p>" }, false, "default");
  });
  await vi.waitFor(() => expect(titled(s, "Plan")?.etag).toBeTruthy());
  const plan = titled(s, "Plan");
  await goOffline();
  await act(async () => {
    s.value.offlineChanges.queue([plan as never], { type: "trash" });
  });
  expect(titled(s, "Plan")?.location).toBe("trashed");
  // Changed elsewhere (another device) while this one was offline.
  await createNotesStore({ fetch: s.session.fetch, podRoot: POD, webId: WEBID }).save(
    plan as never,
    { title: "Plan v2" },
    plan?.etag ?? null,
  );
  await goOnline();
  await vi.waitFor(() =>
    expect(toasts.error).toHaveBeenCalledWith(
      expect.stringContaining("changed in your pod since: Plan."),
      expect.objectContaining({ closeButton: true }),
    ),
  );
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
  await act(async () => {
    await s.value.refresh();
  });
  expect(s.value.active.data?.map((note) => note.title)).toEqual(["Plan v2"]);
});

it("does not drop a queued change or show a private title after leaving its account", async () => {
  const s = fixture();
  let active = true;
  s.session.active = () => active;
  const store = createNotesStore({ fetch: s.session.fetch, podRoot: POD, webId: WEBID });
  const note = await store.create({ title: "Personal plans" });
  const ui = await s.mount();
  await goOffline();
  await act(async () => s.value.offlineChanges.queue([note], { type: "trash" }));
  const latest = await store.save(note, { title: "From my phone" }, note.etag);
  const read = vi.spyOn(s.value.store, "read").mockImplementationOnce(async () => {
    // A response was read as the right person, but the account ended as it was parsed.
    active = false;
    return latest;
  });
  await goOnline();
  await vi.waitFor(() => expect(read).toHaveBeenCalled());
  await vi.waitFor(() => expect(s.value.offlineChanges.sending).toBe(false));
  expect(toasts.error.mock.calls.flat().join(" ")).not.toContain("Personal plans");
  expect(listNoteChanges(localStorage, WEBID)).toMatchObject([{ title: "Personal plans" }]);
  await ui.unmount();
});

it("an old Undo cannot return a discarded change to a signed-out account", async () => {
  const s = fixture();
  let active = true;
  s.session.active = () => active;
  const note = await createNotesStore({
    fetch: s.session.fetch,
    podRoot: POD,
    webId: WEBID,
  }).create({
    title: "Left behind",
  });
  const ui = await s.mount();
  await goOffline();
  await act(async () => s.value.offlineChanges.queue([note], { type: "archive" }));
  const [waiting] = s.value.offlineChanges.changes;
  if (!waiting) throw new Error("No queued change");
  await act(async () => s.value.offlineChanges.discard(waiting));
  const undo = toasts.success.mock.calls.at(-1)?.[1]?.action?.onClick as () => void;
  active = false;
  await ui.unmount();
  await act(async () => undo());
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
});

it("keeps a failed change until it is discarded, with Undo", async () => {
  const s = fixture();
  await s.mount();
  await goOffline();
  await act(async () => {
    s.value.offlineChanges.queue(
      [
        {
          url: `${POD}notes/elsewhere/odd.ttl`,
          etag: '"v1"',
          title: "Odd",
          body: "",
          labels: [],
          format: "text/html",
          location: "active",
          revisions: [],
        },
      ],
      { type: "archive" },
    );
  });
  await goOnline();
  // The note is outside Notes' folders: the change can never be made.
  await vi.waitFor(() => expect(s.value.offlineChanges.changes[0]?.error).toBeDefined());
  expect(toasts.error).toHaveBeenCalledWith("Some changes you made offline couldn't be saved");
  const entry = s.value.offlineChanges.changes[0];
  await act(async () => {
    s.value.offlineChanges.discard(entry as never);
  });
  expect(s.value.offlineChanges.changes).toEqual([]);
  const undo = toasts.success.mock.calls.at(-1)?.[1]?.action?.onClick as () => void;
  await act(async () => undo());
  expect(s.value.offlineChanges.changes).toHaveLength(1);
  await act(async () => {
    await s.value.offlineChanges.retry();
  });
  expect(s.value.offlineChanges.changes[0]?.error).toBeDefined();
});

it.each([
  "full",
  "changed",
  "sending",
  "lock refused",
])("never announces discard or removes a different change (%s)", async (reason) => {
  const s = fixture();
  await s.mount();
  await act(async () => {
    await s.value.create({ title: "Morning" }, false, "default");
  });
  await goOffline();
  const original = titled(s, "Morning");
  if (!original) throw new Error("Missing original");
  await act(async () => {
    s.value.offlineChanges.queue([original], { type: "archive" });
  });
  const [entry] = s.value.offlineChanges.changes;
  if (!entry) throw new Error("Missing change");
  if (reason === "changed") {
    await act(async () => {
      s.value.offlineChanges.queue([original], { type: "addLabel", label: "Keep" });
    });
  }
  const before = listNoteChanges(localStorage, WEBID);
  const remove = vi.spyOn(Object.getPrototypeOf(localStorage) as Storage, "removeItem");
  const existing = Object.getOwnPropertyDescriptor(navigator, "locks");
  if (reason === "full")
    remove.mockImplementationOnce(() => {
      throw new Error("No access");
    });
  if (reason === "sending" || reason === "lock refused") {
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: async (_key: string, _options: unknown, callback: (lock: null) => unknown) => {
          if (reason === "lock refused") throw new Error("Locks unavailable");
          return callback(null);
        },
      },
    });
  }
  toasts.success.mockClear();
  try {
    await act(async () => {
      await s.value.offlineChanges.discard(entry);
    });
    expect(toasts.success).not.toHaveBeenCalled();
    expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining("discard"));
    expect(listNoteChanges(localStorage, WEBID)).toEqual(before);
  } finally {
    remove.mockRestore();
    if (existing) Object.defineProperty(navigator, "locks", existing);
    else Reflect.deleteProperty(navigator, "locks");
  }
});

it("shows one card, not two, while a note saved on this device is being added", async () => {
  const s = fixture();
  await s.mount();
  await goOffline();
  await act(async () => {
    await s.value.create({ title: "Offline idea", body: "" }, false, "default");
  });
  expect(listQueuedCaptures(localStorage, WEBID)).toHaveLength(1);
  const release = s.hold();
  await goOnline();
  await vi.waitFor(() => expect(s.value.offline.sending).toBe(true));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(s.value.notes.filter((note) => note.title === "Offline idea")).toHaveLength(1);
  release();
  await vi.waitFor(() => expect(listQueuedCaptures(localStorage, WEBID)).toEqual([]));
  // The queue empties a moment before the lists show the note the pod answered with.
  await vi.waitFor(() => {
    expect(s.value.notes.filter((note) => note.title === "Offline idea")).toHaveLength(1);
    expect(titled(s, "Offline idea")?.etag).toBeTruthy();
  });
});

it("applies a change made offline after the person's own offline edit of the same note", async () => {
  const s = fixture();
  await s.mount();
  await act(async () => {
    await s.value.create({ title: "Draft", body: "<p>A</p>" }, false, "default");
  });
  await vi.waitFor(() => expect(titled(s, "Draft")?.etag).toBeTruthy());
  const draft = titled(s, "Draft");
  if (!draft) throw new Error("No draft");
  // A write already in flight can return after we go offline. No new
  // request may start in that state, even on the reachable demo pod.
  const release = s.hold();
  vi.mocked(s.session.fetch).mockClear();
  const saving = s.value.store.save(draft, { body: "<p>B</p>" }, draft.etag);
  await vi.waitFor(() =>
    expect(s.session.fetch).toHaveBeenCalledWith(
      draft.url,
      expect.objectContaining({ method: "PUT", headers: expect.anything() }),
    ),
  );
  await goOffline();
  await act(async () => {
    s.value.offlineChanges.queue([draft as never], { type: "archive" });
  });
  await act(async () => {
    await expect(s.value.store.save(draft, { body: "<p>C</p>" }, draft.etag)).rejects.toThrow();
    release();
    await saving;
  });
  expect(s.value.offlineChanges.changes[0]?.etag).not.toBe(draft?.etag);
  await goOnline();
  await vi.waitFor(() =>
    expect(s.value.archived.data?.map((note) => note.title)).toEqual(["Draft"]),
  );
  expect(s.value.archived.data?.[0]?.body).toBe("<p>B</p>");
  expect(toasts.error).not.toHaveBeenCalled();
});

it("shows an editor's offline move on its unsaved draft, then saves the draft and moves it", async () => {
  const s = fixture();
  await s.mount();
  await act(async () => {
    await s.value.create({ title: "Essay", body: "<p>A</p>" }, false, "default");
  });
  await vi.waitFor(() => expect(titled(s, "Essay")?.etag).toBeTruthy());
  const essay = titled(s, "Essay") as never;
  await goOffline();
  s.setUnreachable(true);
  await act(async () => {
    // The editor keeps the unsaved edit on this device, then the person archives the note.
    getPendingDrafts(WEBID).change(
      essay,
      { title: "Essay", body: "<p>B</p>", labels: [] },
      (...args) => s.value.store.save(...args),
    );
    s.value.offlineChanges.queue([essay], { type: "trash" });
  });
  expect(titled(s, "Essay")).toMatchObject({ location: "trashed", body: "<p>B</p>" });
  s.setUnreachable(false);
  await goOnline();
  await vi.waitFor(() =>
    expect(s.value.trashed.data?.map((note) => note.body)).toEqual(["<p>B</p>"]),
  );
  await vi.waitFor(() => expect(listNoteChanges(localStorage, WEBID)).toEqual([]));
  expect(toasts.error).not.toHaveBeenCalled();
});

it("finishes changes after a label save whose answer was lost, with no changed-since notice", async () => {
  const s = fixture();
  await s.mount();
  await act(async () => {
    await s.value.create({ title: "Trip", body: "<p>Bags</p>" }, false, "default");
  });
  await vi.waitFor(() => expect(titled(s, "Trip")?.etag).toBeTruthy());
  await goOffline();
  const trip = titled(s, "Trip");
  await act(async () => {
    s.value.offlineChanges.queue([trip as never], { type: "addLabel", label: "Travel" });
    s.value.offlineChanges.queue([trip as never], { type: "archive" });
  });
  s.loseNextReply();
  await goOnline();
  await vi.waitFor(() => expect(s.unreachable).toBe(true));
  await vi.waitFor(() => expect(listNoteChanges(localStorage, WEBID)[0]?.sent).toBeDefined());
  await goOffline();
  s.setUnreachable(false);
  await goOnline();
  await vi.waitFor(() => expect(listNoteChanges(localStorage, WEBID)).toEqual([]));
  await vi.waitFor(() =>
    expect(s.value.archived.data?.map((note) => [note.title, note.labels])).toEqual([
      ["Trip", ["Travel"]],
    ]),
  );
  expect(toasts.error).not.toHaveBeenCalled();
  expect(toasts.success).toHaveBeenCalledWith("Changes you made offline were saved to your notes");
});

it("says why a change can't be kept when a note has as many waiting as the device keeps", async () => {
  const s = fixture();
  await s.mount();
  const error = new TooManyQueuedChangesError();
  await act(async () => {
    s.value.attempt(() => Promise.reject(error));
  });
  await vi.waitFor(() => expect(toasts.error).toHaveBeenCalledWith(error.message));
});

it("holds an archive while a closed editor's last heartbeat may still be live", async () => {
  const s = fixture();
  const store = createNotesStore({ fetch: s.session.fetch, podRoot: POD, webId: WEBID });
  const note = await store.create({ title: "Old title", body: "<p>Old</p>" });
  const { createDraftRegistry } = await import("../src/apps/notes/state/draft-registry");
  const earlier = createDraftRegistry(WEBID, {
    storage: localStorage,
    tabId: "crashed",
    now: Date.now,
  });
  earlier.change(note, { title: "Old title", body: "<p>New words</p>", labels: [] }, vi.fn());
  const { queueNoteChange } = await import("../src/apps/notes/lib/offline/change-queue");
  queueNoteChange(localStorage, {
    webId: WEBID,
    note,
    change: { type: "archive" },
    id: crypto.randomUUID(),
    now: new Date(),
  });
  const view = await s.mount();
  await act(async () => {
    await s.value.offlineChanges.retry();
  });
  expect((await store.read(note.url))?.body).toBe("<p>Old</p>");
  expect(listNoteChanges(localStorage, WEBID)).toHaveLength(1);
  earlier.release();
  await view.unmount();
  await s.mount();
  await act(async () => {
    await s.value.offlineChanges.retry();
  });
  await vi.waitFor(() => expect(listNoteChanges(localStorage, WEBID)).toHaveLength(0));
  expect(await store.list("archived")).toMatchObject([{ body: "<p>New words</p>" }]);
});

async function interruptedArchive(method: string) {
  const s = fixture();
  const ui = await s.mount();
  await act(async () => {
    await s.value.create({ title: "Itinerary", body: "<p>Flight</p>" }, false, "default");
  });
  const source = titled(s, "Itinerary");
  if (!source) throw new Error("Missing original");
  await goOffline();
  await act(async () => {
    s.value.offlineChanges.queue([source], { type: "archive" });
    s.value.offlineChanges.queue([source], { type: "addLabel", label: "Travel" });
  });
  s.loseNextReply(method);
  await goOnline();
  await vi.waitFor(() => expect(s.unreachable).toBe(true));
  await goOffline();
  await ui.unmount();
  s.setUnreachable(false);
  const store = createNotesStore({ fetch: s.session.fetch, podRoot: POD, webId: WEBID });
  const [copy] = await store.list("archived");
  expect(copy).toMatchObject({ body: source.body });
  if (!copy) throw new Error("Missing copy");
  return { s, source, store, copy };
}

it.each([
  "PUT",
  "DELETE",
])("resumes the same move after losing the %s reply and reloading", async (method) => {
  const { s, store, copy } = await interruptedArchive(method);
  await s.mount();
  await goOnline();
  await act(async () => {
    await s.value.offlineChanges.retry();
  });
  await vi.waitFor(() => expect(listNoteChanges(localStorage, WEBID)).toEqual([]));
  expect(await store.list("archived")).toEqual([
    expect.objectContaining({ url: copy.url, body: copy.body, labels: ["Travel"] }),
  ]);
  expect(await store.list("active")).toEqual([]);
});

it("keeps both notes and the pending change if the interrupted copy changed", async () => {
  const { s, store, copy, source } = await interruptedArchive("PUT");
  await store.save(copy, { body: "<p>Changed elsewhere</p>" }, copy.etag);
  await s.mount();
  await goOnline();
  await vi.waitFor(() => expect(s.value.offlineChanges.changes[0]?.error).toBeDefined());
  expect(await store.read(source.url)).toMatchObject({ body: source.body });
  expect(await store.list("archived")).toEqual([
    expect.objectContaining({ body: "<p>Changed elsewhere</p>", labels: [] }),
  ]);
});

it("a queued move survives a DELETE that finishes after its 504, and is made on the next try", async () => {
  const s = fixture();
  const reach = s.session.fetch;
  let late: (() => Promise<Response>) | undefined;
  const session: PodSession = {
    ...s.session,
    fetch: async (input, init) => {
      if (init?.method === "DELETE" && !late) {
        late = () => reach(input, init);
        return new Response(null, { status: 504 });
      }
      return reach(input, init);
    },
  };
  await s.mount(session);
  await act(async () => {
    await s.value.create({ title: "Recipe", body: "<p>Only copy</p>" }, false, "default");
  });
  const source = titled(s, "Recipe");
  if (!source) throw new Error("Missing note");
  await goOffline();
  await act(async () => s.value.offlineChanges.queue([source], { type: "archive" }));
  await goOnline();
  await vi.waitFor(() => expect(s.value.offlineChanges.changes[0]?.error).toBeDefined());
  expect((await late?.())?.status).toBe(412);
  const store = createNotesStore({ fetch: reach, podRoot: POD, webId: WEBID });
  const kept = await store.read(source.url);
  expect(kept).toMatchObject({ body: source.body });
  // The entry follows the new version, so the pod's note doesn't count as changed elsewhere.
  expect(listNoteChanges(localStorage, WEBID)).toMatchObject([{ etag: kept?.etag }]);
  await act(async () => {
    await s.value.offlineChanges.retry();
  });
  expect(listNoteChanges(localStorage, WEBID)).toEqual([]);
  expect(await store.list("active")).toEqual([]);
  expect(await store.list("archived")).toMatchObject([{ body: source.body }]);
});
