// AUTHORED-BY Claude Opus 5.5
import { beforeEach, expect, it, vi } from "vitest";
import { enqueueCapture, listQueuedCaptures } from "../src/apps/notes/lib/offline/capture-queue";
import { createNoteCopies } from "../src/apps/notes/lib/offline/copies";
import { notesSnapshotKey, writeNotesSnapshot } from "../src/apps/notes/lib/offline/snapshot";
import { NotesProvider, useNotesContext } from "../src/apps/notes/state/notes-context";
import { CAPTURE_RETRY_MAX_MS, CAPTURE_RETRY_MS } from "../src/apps/notes/state/offline";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { AccountsContext } from "../src/shell/session/accounts-context";
import type { AccountsContextValue } from "../src/shell/session/accounts-provider";
import { act, h, mount } from "./drive-ui-dom";

const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: toasts,
}));
vi.mock("../src/apps/notes/components/share-note", () => ({ ShareNote: () => null }));
const settings = vi.hoisted(() => ({
  value: null as null | { ready: boolean; preferences: { offline: boolean } },
}));
vi.mock("../src/shell/settings/preferences", async (original) => ({
  ...(await original<typeof import("../src/shell/settings/preferences")>()),
  useOptionalPreferences: () => settings.value,
}));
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
  settings.value = null;
  Object.defineProperty(navigator, "onLine", { configurable: true, get: () => online });
  toasts.error.mockClear();
  toasts.success.mockClear();
});

type Mode = "ok" | "network" | "http";
function fixture(pod = createDemoPod({ root: POD })) {
  let mode: Mode = "ok";
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (mode === "network") throw new TypeError("Failed to fetch");
    if (mode === "http") return new Response("no", { status: 500 });
    return pod.fetch(input, init);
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
  const accounts = (webIds: string[], status: string) =>
    ({ status, accounts: webIds.map((webId) => ({ webId })) }) as unknown as AccountsContextValue;
  const render = (known?: string[], status = "ready") => {
    const tree = h(NotesProvider, { session, children: h(Harness) });
    return known ? h(AccountsContext.Provider, { value: accounts(known, status) }, tree) : tree;
  };
  return {
    pod,
    get value() {
      return value;
    },
    fetchCount: () => fetchImpl.mock.calls.length,
    setMode(next: Mode) {
      mode = next;
    },
    async mount(known?: string[], status?: string) {
      const ui = await mount(render(known, status));
      await vi.waitFor(() =>
        expect(value.active.loading || value.archived.loading || value.trashed.loading).toBe(false),
      );
      return ui;
    },
  };
}
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
const goOnline = async () => {
  online = true;
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
};

it("keeps recent notes on the device and shows them when the pod can't be reached", async () => {
  const s = fixture();
  const ui = await s.mount();
  await act(async () => {
    await s.value.create({ title: "Packing list", body: "<p>Socks</p>" }, false, "default");
  });
  await vi.waitFor(() =>
    expect(localStorage.getItem(notesSnapshotKey(WEBID, POD))).toContain("Packing list"),
  );
  expect(s.value.offline.fromDevice).toBeUndefined();
  await ui.unmount();

  const offline = fixture(s.pod);
  offline.setMode("network");
  await offline.mount();
  expect(offline.value.active.error).toBeUndefined();
  expect(offline.value.active.fromDevice).toBe(true);
  expect(offline.value.notes.map((note) => note.title)).toEqual(["Packing list"]);
  expect(offline.value.offline.fromDevice).toMatch(/^\d{4}-/);
  // Back online, Notes leaves the device copy.
  offline.setMode("ok");
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  await goOnline();
  await settle();
  await vi.waitFor(() => expect(offline.value.offline.fromDevice).toBeUndefined());
  expect(offline.value.notes.map((note) => note.title)).toEqual(["Packing list"]);
});

// A read that began offline can fail just after the reconnect. Nothing read the lists again, so
// the old copy stayed and changes made offline went on waiting.
it("reads the lists again when they failed although the connection is back", async () => {
  const s = fixture();
  const ui = await s.mount();
  await act(async () => {
    await s.value.create({ title: "Packing list", body: "" }, false, "default");
  });
  await ui.unmount();
  const back = fixture(s.pod);
  back.setMode("network");
  await back.mount();
  expect(back.value.active.fromDevice).toBe(true);
  back.setMode("ok");
  await vi.waitFor(() => expect(back.value.active.data).toHaveLength(1), { timeout: 3000 });
  await vi.waitFor(() => expect(back.value.offline.fromDevice).toBeUndefined(), { timeout: 3000 });
});

it("never shows the device copy for an error the pod answered", async () => {
  const s = fixture();
  const ui = await s.mount();
  await ui.unmount();
  expect(localStorage.getItem(notesSnapshotKey(WEBID, POD))).not.toBeNull();
  const failing = fixture(s.pod);
  failing.setMode("http");
  await failing.mount();
  expect(failing.value.active.error).toBeDefined();
  expect(failing.value.active.fromDevice).toBe(false);
  expect(failing.value.offline.fromDevice).toBeUndefined();
});

it("removes device copies of accounts that are signed out, once the account list is known", async () => {
  const other = "https://other.example/profile/card#me";
  localStorage.setItem(notesSnapshotKey(other, POD), "{}");
  // While the accounts are still loading, an empty list says nothing about who signed out.
  const loading = await fixture().mount([], "loading");
  expect(localStorage.getItem(notesSnapshotKey(other, POD))).toBe("{}");
  await loading.unmount();
  const s = fixture();
  await s.mount([WEBID]);
  expect(localStorage.getItem(notesSnapshotKey(other, POD))).toBeNull();
  expect(localStorage.getItem(notesSnapshotKey(WEBID, POD))).not.toBeNull();
});

it("keeps captures made offline on the device and adds them when back online", async () => {
  const s = fixture();
  await s.mount();
  online = false;
  s.setMode("network");
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  let card!: Awaited<ReturnType<typeof s.value.create>>;
  await act(async () => {
    card = await s.value.create({ title: "Call Sam", body: "<p>Tuesday</p>" }, true, "blue");
  });
  expect(card.url).toMatch(/\/pending-offline-/);
  expect(toasts.success).toHaveBeenCalledWith(expect.stringContaining("Saved on this device"));
  expect(s.value.offline.queued).toHaveLength(1);
  expect(s.value.notes.find((note) => note.title === "Call Sam")?.etag).toBeNull();
  await act(async () => {
    await s.value.create({ title: "Second" }, false, "default");
  });
  s.setMode("ok");
  await goOnline();
  await vi.waitFor(() => expect(s.value.offline.queued).toHaveLength(0));
  await vi.waitFor(() =>
    expect(
      s.value.notes
        .filter((note) => note.etag !== null)
        .map((note) => note.title)
        .sort(),
    ).toEqual(["Call Sam", "Second"]),
  );
  const saved = s.value.notes.find((note) => note.title === "Call Sam");
  expect(saved?.url).not.toMatch(/pending-/);
  expect(s.value.prefs.pinned).toContain(saved?.url);
  expect(s.value.prefs.colours[saved?.url as string]).toBe("blue");
  expect(toasts.success).toHaveBeenLastCalledWith(
    "2 notes saved on this device were added to your notes",
  );
});

it("queues a capture whose create can't reach the pod, but not one the pod refused", async () => {
  const s = fixture();
  await s.mount();
  s.setMode("network");
  await act(async () => {
    await s.value.create({ title: "Lost connection" }, false, "default");
  });
  expect(listQueuedCaptures(localStorage, WEBID).map((entry) => entry.input.title)).toEqual([
    "Lost connection",
  ]);
  s.setMode("http");
  await expect(
    act(() => s.value.create({ title: "Refused" }, false, "default")),
  ).rejects.toBeDefined();
  expect(listQueuedCaptures(localStorage, WEBID)).toHaveLength(1);
  s.setMode("ok");
  await act(async () => {
    await s.value.offline.retry();
  });
  expect(s.value.offline.queued).toEqual([]);
  expect(toasts.success).toHaveBeenLastCalledWith(
    "A note saved on this device was added to your notes",
  );
});

it("lets a failed capture be retried or discarded with undo", async () => {
  const s = fixture();
  await s.mount();
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  await act(async () => {
    await s.value.create({ title: "Refused later" }, false, "default");
  });
  s.setMode("http");
  await goOnline();
  await vi.waitFor(() => expect(s.value.offline.queued[0]?.error).toBeDefined());
  expect(toasts.error).toHaveBeenCalledWith(
    "Some notes saved on this device couldn't be added to your notes",
  );
  const [entry] = s.value.offline.queued;
  await act(async () => s.value.offline.discard(entry as (typeof s.value.offline.queued)[0]));
  expect(s.value.offline.queued).toEqual([]);
  const undo = toasts.success.mock.lastCall?.[1]?.action?.onClick as () => void;
  await act(async () => undo());
  expect(s.value.offline.queued.map((item) => [item.input.title, item.error])).toEqual([
    ["Refused later", undefined],
  ]);
  s.setMode("ok");
  await act(async () => {
    await s.value.offline.retry();
  });
  expect(s.value.offline.queued).toEqual([]);
});

it("picks up captures another tab queued", async () => {
  const s = fixture();
  await s.mount();
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  await act(async () => {
    await s.value.create({ title: "From here" }, false, "default");
  });
  const key = Object.keys(localStorage).find((name) => name.includes("capture-queue"));
  localStorage.removeItem(key as string);
  await act(async () => {
    window.dispatchEvent(new Event("storage"));
  });
  expect(s.value.offline.queued).toEqual([]);
});

it("keeps images referenced by a waiting note out of image clean-up", async () => {
  const { storedDraftTexts } = await import("../src/apps/notes/lib/image-cleanup");
  const s = fixture();
  await s.mount();
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  await act(async () => {
    await s.value.create(
      { title: "Copy", body: `<p><img src="${POD}notes/media/cat.png"></p>` },
      false,
      "default",
    );
  });
  expect(storedDraftTexts().some((text) => text.includes("cat.png"))).toBe(true);
});

it("follows Settings > Offline: no device copy is kept, read or left behind when it is off", async () => {
  const s = fixture();
  settings.value = { ready: false, preferences: { offline: false } };
  const ui = await s.mount();
  // Not written while the account's settings load, and not yet removed either.
  expect(localStorage.getItem(notesSnapshotKey(WEBID, POD))).toBeNull();
  await ui.unmount();
  settings.value = { ready: true, preferences: { offline: true } };
  const kept = await fixture(s.pod).mount();
  await vi.waitFor(() => expect(localStorage.getItem(notesSnapshotKey(WEBID, POD))).not.toBeNull());
  await kept.unmount();
  settings.value = { ready: true, preferences: { offline: false } };
  const off = fixture(s.pod);
  off.setMode("network");
  await off.mount();
  expect(localStorage.getItem(notesSnapshotKey(WEBID, POD))).toBeNull();
  expect(off.value.active.fromDevice).toBe(false);
  expect(off.value.active.error).toBeDefined();
});

it("sends a capture whose answer was lost while online, without waiting for a reconnect", async () => {
  const s = fixture();
  await s.mount();
  s.setMode("network");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(async () => {
      await s.value.create({ title: "Lost answer" }, true, "default");
    });
    expect(s.value.offline.queued).toHaveLength(1);
    s.setMode("ok");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CAPTURE_RETRY_MS);
    });
  } finally {
    vi.useRealTimers();
  }
  await vi.waitFor(() => expect(s.value.offline.queued).toEqual([]));
  await vi.waitFor(() =>
    expect(s.value.notes.filter((note) => note.title === "Lost answer")).toHaveLength(1),
  );
  const saved = s.value.notes.find((note) => note.title === "Lost answer");
  expect(saved?.etag).not.toBeNull();
  expect(s.value.prefs.pinned).toEqual([saved?.url]);
});

it("keeps a capture waiting through a long outage while online, with no error, and sends it after", async () => {
  const s = fixture();
  await s.mount();
  s.setMode("network");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(async () => {
      await s.value.create({ title: "Long outage" }, false, "default");
    });
    // Ten minutes of retries with no answer: the note keeps waiting, and nothing says it failed.
    for (let step = 0; step < 10; step++)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(CAPTURE_RETRY_MAX_MS);
      });
    expect(s.value.offline.queued.map((entry) => entry.error)).toEqual([undefined]);
    expect(toasts.error).not.toHaveBeenCalled();
    s.setMode("ok");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CAPTURE_RETRY_MAX_MS);
    });
  } finally {
    vi.useRealTimers();
  }
  await vi.waitFor(() => expect(s.value.offline.queued).toEqual([]));
  expect(toasts.error).not.toHaveBeenCalled();
});

it("sends waiting captures after any load in which the pod answered", async () => {
  const s = fixture();
  await s.mount();
  s.setMode("network");
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(async () => {
      await s.value.create({ title: "Next load" }, false, "default");
    });
  } finally {
    vi.useRealTimers();
  }
  s.setMode("ok");
  await act(async () => {
    await s.value.refresh();
  });
  await vi.waitFor(() => expect(s.value.offline.queued).toEqual([]));
});

it("drops this account's device copy to make room for a capture", async () => {
  const s = fixture();
  await s.mount();
  await vi.waitFor(() => expect(localStorage.getItem(notesSnapshotKey(WEBID, POD))).not.toBeNull());
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  // jsdom keeps setItem on Storage.prototype; an own property would be stored as an item.
  const proto = (window as unknown as { Storage: typeof Storage }).Storage.prototype;
  const setItem = proto.setItem;
  const full = vi.spyOn(proto, "setItem").mockImplementation(function (
    this: Storage,
    key: string,
    value: string,
  ) {
    if (key.includes("capture-queue") && this.getItem(notesSnapshotKey(WEBID, POD)) !== null)
      throw new DOMException("full", "QuotaExceededError");
    setItem.call(this, key, value);
  });
  try {
    await act(async () => {
      await s.value.create({ title: "Must keep" }, false, "default");
    });
  } finally {
    full.mockRestore();
  }
  expect(localStorage.getItem(notesSnapshotKey(WEBID, POD))).toBeNull();
  expect(listQueuedCaptures(localStorage, WEBID).map((entry) => entry.input.title)).toEqual([
    "Must keep",
  ]);
});

it("pins a capture once when it is adopted twice, and leaves the queue to a tab already sending", async () => {
  const s = fixture();
  await s.mount();
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  await act(async () => {
    await s.value.create({ title: "Twice" }, true, "default");
  });
  const [entry] = listQueuedCaptures(localStorage, WEBID);
  const { version: _version, ...rest } = entry as NonNullable<typeof entry>;
  // Another tab holds the lock: this tab leaves the queue alone.
  const request = vi.fn(async (_name: string, _options: unknown, run: (lock: null) => unknown) =>
    run(null),
  );
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
  try {
    online = true;
    await goOnline();
    await act(async () => {
      await s.value.offline.retry();
    });
    expect(request).toHaveBeenCalled();
    expect(s.value.offline.queued).toHaveLength(1);
  } finally {
    Reflect.deleteProperty(navigator, "locks");
  }
  await act(async () => {
    await s.value.offline.retry();
  });
  expect(s.value.offline.queued).toEqual([]);
  // The other tab had read the same capture and adopts the same note.
  enqueueCapture(localStorage, rest);
  await act(async () => {
    await s.value.offline.retry();
  });
  expect(s.value.offline.queued).toEqual([]);
  const saved = s.value.notes.filter((note) => note.title === "Twice");
  expect(saved).toHaveLength(1);
  expect(s.value.prefs.pinned).toEqual([saved[0]?.url]);
});

it("shows a capture once when its note is already in the pod, and never discards one being sent", async () => {
  const s = fixture();
  await s.mount();
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  await act(async () => {
    await s.value.create({ title: "Once" }, false, "default");
  });
  const [entry] = s.value.offline.queued;
  // The note landed, but this tab can't remove the entry yet (another tab is sending).
  await s.value.store.createOnce({ title: "Once" }, (entry as NonNullable<typeof entry>).id);
  const request = vi.fn(async () => undefined);
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
  try {
    online = true;
    await goOnline();
    await act(async () => {
      await s.value.refresh();
    });
    await vi.waitFor(() =>
      expect(s.value.active.data?.some((note) => note.title === "Once")).toBe(true),
    );
    expect(s.value.offline.queued).toHaveLength(1);
    expect(s.value.notes.filter((note) => note.title === "Once")).toHaveLength(1);
  } finally {
    Reflect.deleteProperty(navigator, "locks");
  }
  // Discard is refused while a send is in flight.
  let finish!: () => void;
  const hold = new Promise<void>((resolve) => {
    finish = resolve;
  });
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { request: async () => hold },
  });
  try {
    let sending!: Promise<void>;
    act(() => {
      sending = s.value.offline.retry();
    });
    await vi.waitFor(() => expect(s.value.offline.sending).toBe(true));
    await act(async () => s.value.offline.discard(entry as NonNullable<typeof entry>));
    expect(listQueuedCaptures(localStorage, WEBID)).toHaveLength(1);
    finish();
    await act(async () => {
      await sending;
    });
    expect(s.value.offline.sending).toBe(false);
  } finally {
    Reflect.deleteProperty(navigator, "locks");
  }
});

it("never discards a capture while another tab is sending the queue (review D4)", async () => {
  const s = fixture();
  await s.mount();
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  await act(async () => {
    await s.value.create({ title: "Elsewhere" }, false, "default");
  });
  const [entry] = s.value.offline.queued;
  // Another tab holds the drain lock: this tab's Discard can't take it, so nothing is removed.
  let held = true;
  const request = vi.fn(
    async (name: string, options: LockOptions, callback: (lock: Lock | null) => unknown) => {
      expect(name).toContain(WEBID);
      expect(options).toEqual({ ifAvailable: true });
      return callback(held ? null : ({ name, mode: "exclusive" } as Lock));
    },
  );
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
  try {
    toasts.error.mockClear();
    await act(async () => s.value.offline.discard(entry as NonNullable<typeof entry>));
    expect(listQueuedCaptures(localStorage, WEBID)).toHaveLength(1);
    expect(toasts.error).toHaveBeenCalledWith(
      "This note is being added to your notes right now, so it can't be discarded.",
    );
    // Once the other tab is done, Discard holds the lock while it removes the note.
    held = false;
    await act(async () => s.value.offline.discard(entry as NonNullable<typeof entry>));
    expect(listQueuedCaptures(localStorage, WEBID)).toEqual([]);
  } finally {
    Reflect.deleteProperty(navigator, "locks");
  }
});

it("drains again soon when the lock was held, by a Discard or another tab (review F5)", async () => {
  const s = fixture();
  await s.mount();
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  await act(async () => {
    await s.value.create({ title: "Blocked" }, false, "default");
  });
  // The first drain finds the lock held; the retry gets it.
  let held = true;
  const request = vi.fn(
    async (name: string, _options: LockOptions, callback: (lock: Lock | null) => unknown) =>
      callback(held ? null : ({ name, mode: "exclusive" } as Lock)),
  );
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    online = true;
    await goOnline();
    await act(async () => {
      await s.value.offline.retry();
    });
    expect(s.value.offline.queued).toHaveLength(1);
    held = false;
    expect(vi.getTimerCount()).toBe(1);
    await act(async () => {
      await vi.advanceTimersToNextTimerAsync();
    });
  } finally {
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, "locks");
  }
  await vi.waitFor(() => expect(s.value.offline.queued).toEqual([]));
  expect(s.value.notes.filter((note) => note.title === "Blocked")).toHaveLength(1);
  // Offline, a held lock schedules nothing.
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  const refused = vi.fn(
    async (_name: string, _options: LockOptions, callback: (lock: Lock | null) => unknown) =>
      callback(null),
  );
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request: refused } });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    await act(async () => {
      await s.value.offline.retry();
    });
    const calls = refused.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(CAPTURE_RETRY_MS * 4);
    });
    expect(refused).toHaveBeenCalledTimes(calls);
  } finally {
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, "locks");
  }
});

it("reports a Discard the browser's lock refused, and keeps the note (review F5)", async () => {
  const s = fixture();
  await s.mount();
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  await act(async () => {
    await s.value.create({ title: "Kept" }, false, "default");
  });
  const [entry] = s.value.offline.queued;
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: { request: async () => Promise.reject(new DOMException("denied", "SecurityError")) },
  });
  try {
    toasts.error.mockClear();
    await act(async () => s.value.offline.discard(entry as NonNullable<typeof entry>));
    expect(listQueuedCaptures(localStorage, WEBID)).toHaveLength(1);
    expect(toasts.error).toHaveBeenCalledWith("This note couldn't be discarded. Try again.");
  } finally {
    Reflect.deleteProperty(navigator, "locks");
  }
});

it("shows the notes past the 500 newest too without the pod, and counts those not kept here", async () => {
  const note = (index: number) => ({
    url: `${POD}notes/n${index}.ttl`,
    title: `Note ${index}`,
    format: "text/html",
    body: "<p>Text</p>",
    labels: [],
    location: "active" as const,
    modified: new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString(),
    revisions: [],
    etag: '"1"',
  });
  const notes = Array.from({ length: 503 }, (_, index) => note(index) as never);
  writeNotesSnapshot(localStorage, { webId: WEBID, podRoot: POD }, notes, new Date());
  const copies = createNoteCopies(WEBID, POD);
  copies.save(
    [0, 2].map((index) => ({ url: note(index).url, stamp: "[1,1]", note: note(index) as never })),
    [],
  );
  await copies.load();
  const s = fixture();
  s.setMode("network");
  const ui = await s.mount();
  await vi.waitFor(() => expect(s.value.active.data).toHaveLength(502));
  expect(s.value.active.data?.map((item) => item.title)).toContain("Note 0");
  expect(s.value.offline.missing).toBe(1);
  await ui.unmount();
});
