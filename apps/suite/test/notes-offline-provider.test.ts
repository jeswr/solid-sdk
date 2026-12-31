// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra
import { useState } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { CaptureBar } from "../src/apps/notes/components/capture-bar";
import { createNotesStore } from "../src/apps/notes/lib/model/store";
import { draftSettled, submittingDrafts } from "../src/apps/notes/lib/offline/capture-drafts";
import { enqueueCapture, listQueuedCaptures } from "../src/apps/notes/lib/offline/capture-queue";
import { createNoteCopies } from "../src/apps/notes/lib/offline/copies";
import { notesSnapshotKey, writeNotesSnapshot } from "../src/apps/notes/lib/offline/snapshot";
import { rememberNote } from "../src/apps/notes/lib/opened-notes";
import { createDraftRegistry, getPendingDrafts } from "../src/apps/notes/state/draft-registry";
import { NotesProvider, useNotesContext } from "../src/apps/notes/state/notes-context";
import { CAPTURE_RETRY_MAX_MS, CAPTURE_RETRY_MS } from "../src/apps/notes/state/offline";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import type { PodSession } from "../src/lib/session/pod-session";
import { AccountsContext } from "../src/shell/session/accounts-context";
import type { AccountsContextValue } from "../src/shell/session/accounts-provider";
import { act, click, h, mount } from "./drive-ui-dom";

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
function fixture(pod = createDemoPod({ root: POD }), solid = false) {
  let mode: Mode = "ok";
  let refused = "";
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (mode === "network") throw new TypeError("Failed to fetch");
    if (refused && init?.method === "PUT" && String(input).startsWith(refused) && init.body)
      throw new TypeError("Failed to fetch");
    if (mode === "http") return new Response("no", { status: 500 });
    return pod.fetch(input, init);
  });
  const session: PodSession = {
    ...(solid
      ? { mode: "solid" as const, publicFetch: fetchImpl }
      : { mode: "demo" as const, reset: async () => {} }),
    webId: WEBID,
    storageUrl: POD,
    displayName: "Notes",
    fetch: fetchImpl,
    subscribe: () => () => {},
  };
  let value!: ReturnType<typeof useNotesContext>;
  let openBox: (open: boolean) => void = () => {};
  function Harness() {
    value = useNotesContext();
    const [box, setBox] = useState(false);
    openBox = setBox;
    return box ? h(CaptureBar) : null;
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
    /** Requests for the notes themselves. The pins and colours, in `settings/`, retry by themselves. */
    listCount: () =>
      fetchImpl.mock.calls.filter(([input]) => {
        const url = input instanceof Request ? input.url : String(input);
        return !url.startsWith(`${POD}settings/`);
      }).length,
    /** Go to a page that has the box for new notes. */
    openBox: () => act(async () => openBox(true)),
    /** Cut off what is written under this address. */
    refuse(under: string) {
      refused = under;
    },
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

it("cleans a discarded recording on the next online visit after the grace period", async () => {
  const pod = createDemoPod({ root: POD });
  const other = createNotesStore({ fetch: pod.fetch, webId: WEBID, podRoot: POD });
  const earlier = vi.spyOn(Date, "now").mockReturnValue(Date.now() - 31 * 86_400_000);
  const src = await other
    .uploadImage(new Blob(["recording"], { type: "audio/webm" }))
    .finally(() => earlier.mockRestore());
  const s = fixture(pod);
  online = false;
  await s.mount();
  expect((await pod.fetch(src)).status).toBe(200);
  await goOnline();
  await vi.waitFor(async () => expect((await pod.fetch(src)).status).toBe(404));
});

const goOnline = async () => {
  online = true;
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
};

/** Storage has accepted the write. Only its reply is lost. */
function lostReply(failure: "network" | "gateway", ending = ".ttl") {
  const pod = createDemoPod({ root: POD });
  const writes: string[] = [];
  const s = fixture({
    ...pod,
    fetch: async (input, init) => {
      const response = await pod.fetch(input, init);
      const url = input instanceof Request ? input.url : String(input);
      const method = input instanceof Request ? input.method : init?.method;
      if (
        response.ok &&
        method === "PUT" &&
        url.startsWith(`${POD}notes/`) &&
        url.endsWith(ending)
      ) {
        writes.push(url);
        if (writes.length === 1) {
          if (failure === "network") throw new TypeError("Failed to fetch");
          return new Response(null, { status: 504 });
        }
      }
      return response;
    },
  });
  const other = createNotesStore({ fetch: pod.fetch, webId: WEBID, podRoot: POD });
  return { s, pod, other, writes };
}

it("waits even when the transport could accept a write during a connection check", async () => {
  const s = fixture();
  await s.mount();
  await act(async () => {
    await s.value.create({ title: "Morning", body: "<p>Before</p>" }, false, "default");
  });
  const note = s.value.notes.find((item) => item.title === "Morning");
  if (!note) throw new Error("Missing note");
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  const pending = getPendingDrafts(WEBID);
  const store = s.value.store;
  await act(async () => {
    pending.change(
      note,
      { title: "Morning", body: "<p>A quiet start</p>", labels: [] },
      (...args) => store.save(...args),
    );
    await pending.retry();
  });
  expect(pending.kept(note.url)).toBe(true);
  expect(s.value.waiting).toBe(true);
  const words = () => s.pod.fetch(note.url).then((r) => r.text());
  expect(await words()).not.toContain("A quiet start");
  await goOnline();
  await vi.waitFor(() => expect(s.value.waiting).toBe(false));
  expect(await words()).toContain("A quiet start");
});

it("recovers a closed page's pending edit without taking another live page's words", async () => {
  const s = fixture();
  const ui = await s.mount();
  await act(async () => {
    await s.value.create({ title: "Park", body: "<p>Before</p>" }, false, "default");
    await s.value.create({ title: "Station", body: "<p>Before</p>" }, false, "default");
  });
  const park = s.value.notes.find((note) => note.title === "Park");
  const station = s.value.notes.find((note) => note.title === "Station");
  if (!park || !station) throw new Error("Missing notes");
  await ui.unmount();
  const previous = createDraftRegistry(WEBID, {
    storage: localStorage,
    tabId: "old",
    now: Date.now,
  });
  const other = createDraftRegistry(WEBID, { storage: localStorage, tabId: "live", now: Date.now });
  const offline = vi.fn().mockRejectedValue(new TypeError("Offline"));
  previous.change(park, { title: "Park", labels: [], body: "<p>Trees</p>" }, offline);
  other.change(station, { title: "Station", labels: [], body: "<p>Platform 2</p>" }, offline);
  await previous.retry();
  previous.release();
  online = false;
  const restored = fixture(s.pod);
  restored.setMode("network");
  await restored.mount();
  const text = (title: string) => restored.value.notes.find((note) => note.title === title)?.body;
  expect(text("Park")).toBe("<p>Trees</p>");
  expect(text("Station")).toBe("<p>Before</p>");
  expect(restored.value.waiting).toBe(true);
  restored.setMode("ok");
  await goOnline();
  await vi.waitFor(() => expect(restored.value.waiting).toBe(false));
  expect(await s.pod.fetch(park.url).then((r) => r.text())).toContain("Trees");
  expect(await s.pod.fetch(station.url).then((r) => r.text())).not.toContain("Platform 2");
  expect(other.kept(station.url)).toBe(true);
  expect(Object.keys(localStorage).some((key) => key.endsWith(":old"))).toBe(false);
});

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

it("doesn't let an older saved folder replace a note just written on the phone", async () => {
  const first = fixture();
  const open = await first.mount();
  await act(async () => {
    await first.value.create(
      { title: "Saturday plans", body: "<p>Take the train</p>" },
      false,
      "default",
    );
  });
  const key = notesSnapshotKey(WEBID, POD);
  await vi.waitFor(() => expect(localStorage.getItem(key)).toContain("Saturday plans"));
  await open.unmount();
  online = false;
  // No request reaches the pod. Its last saved folder response predates the new note.
  const cold = fixture(undefined, true);
  const view = await cold.mount();
  await settle();
  expect(cold.value.notes.map(({ title }) => title)).toEqual(["Saturday plans"]);
  expect(cold.value.active.fromDevice).toBe(true);
  expect(localStorage.getItem(key)).toContain("Saturday plans");
  const before = cold.listCount();
  await goOnline();
  await vi.waitFor(() => expect(cold.listCount()).toBeGreaterThan(before));
  await vi.waitFor(() => expect(cold.value.active.fromDevice).toBe(false));
  expect(cold.value.notes).toEqual([]);
  expect(localStorage.getItem(key)).not.toContain("Saturday plans");
  await view.unmount();
});

it("loads the notes when the connection returns and this device held no copy", async () => {
  const s = fixture();
  s.setMode("network");
  online = false;
  await s.mount();
  expect(s.value.active.error).toBeDefined();
  expect(s.value.active.fromDevice).toBe(false);
  s.setMode("ok");
  await goOnline();
  await vi.waitFor(() => expect(s.value.active.data).toEqual([]));
  expect(s.value.active.error).toBeUndefined();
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
  // The read that follows at once fails too, and there is one more after it.
  // Opening asks four times and that read three times. On a slow machine both can be over by now,
  // so waiting for one more than there were here would wait for nothing.
  await vi.waitFor(() => expect(back.fetchCount()).toBeGreaterThanOrEqual(7));
  await settle();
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

it.each([
  "send",
  "discard",
  "undo",
])("keeps offline capture messages and actions in their session (%s)", async (action) => {
  const s = fixture();
  await s.mount();
  let active = true;
  s.value.session.active = () => active;
  s.setMode("network");
  await act(() => s.value.create({ title: "Private capture" }, false, "default"));
  const [entry] = s.value.offline.queued;
  expect(entry).toBeDefined();
  toasts.success.mockClear();
  s.setMode("ok");
  await act(async () => {
    const operation =
      action === "send"
        ? s.value.offline.retry()
        : s.value.offline.discard(entry as NonNullable<typeof entry>);
    if (action !== "undo") active = false;
    await operation;
  });
  if (action === "undo") {
    const undo = toasts.success.mock.lastCall?.[1].action;
    expect(undo.label).toBe("Undo");
    active = false;
    await act(() => undo.onClick());
  } else {
    expect(toasts.success).not.toHaveBeenCalled();
  }
  // A discard that the change of account overtook leaves the note waiting for its owner.
  expect(listQueuedCaptures(localStorage, WEBID)).toHaveLength(action === "discard" ? 1 : 0);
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

it("retries a 504 after the note was stored with the same ID and no second note", async () => {
  const { s, other, writes } = lostReply("gateway");
  const ui = await s.mount();
  await s.openBox();
  await click(ui.host.querySelector('[aria-label="Take a note"]') as HTMLElement);
  const field = ui.host.querySelector("textarea");
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      field,
      "Instructions for Friday",
    );
    field?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click(
    [...ui.host.querySelectorAll("button")].find(
      (button) => button.textContent === "Close",
    ) as HTMLElement,
  );
  await vi.waitFor(() =>
    expect(toasts.error).toHaveBeenCalledWith(
      expect.stringContaining("Couldn't create"),
      expect.any(Object),
    ),
  );
  const [saved] = await other.list("active");
  expect(saved?.title).toBe("Instructions for Friday");
  const retry = toasts.error.mock.calls.find(([message]) =>
    message.includes("Couldn't create"),
  )?.[1].action;
  expect(retry.label).toBe("Retry");
  await act(() => retry.onClick());
  await vi.waitFor(() => expect(ui.host.querySelector("textarea")).toBeNull());
  expect(writes).toEqual([saved?.url]);
  expect((await other.list("active")).map((note) => note.instanceId)).toEqual([saved?.instanceId]);
  await ui.unmount();
});

it("keeps the pin and colour when the first write has reached the list before retry", async () => {
  const { s, other, writes } = lostReply("network");
  const ui = await s.mount();
  await act(async () => {
    await s.value.create({ title: "Important" }, true, "blue");
  });
  const [saved] = await other.list("active");
  if (!saved) throw new Error("The first write did not reach storage");
  expect(s.value.offline.queued[0]?.id).toBe(saved.instanceId);
  await act(async () => {
    await s.value.active.refresh();
  });
  await vi.waitFor(() => expect(s.value.offline.queued).toHaveLength(0));
  expect(writes).toEqual([saved.url]);
  expect(s.value.prefs.pinned).toEqual([saved.url]);
  expect(s.value.prefs.colours[saved.url]).toBe("blue");
  await ui.unmount();
});

it("verifies the first recording after a lost upload reply and uses it for the queued note", async () => {
  const { s, pod, other, writes } = lostReply("network", ".webm");
  const ui = await s.mount();
  const id = await s.value.pictures.keep(new Blob(["private voice"], { type: "audio/webm" }));
  await act(async () => {
    await s.value.create({ title: "Voice" }, false, "default", [
      { id, alt: "Just me (0:02)", voice: true },
    ]);
  });
  expect(s.value.offline.queued).toHaveLength(1);
  expect(writes).toHaveLength(1);
  await act(async () => {
    await s.value.offline.retry();
  });
  expect(s.value.offline.queued).toHaveLength(0);
  expect(writes).toHaveLength(1);
  expect(await (await pod.fetch(writes[0] as string)).text()).toBe("private voice");
  const saved = await other.list("active");
  expect(saved).toHaveLength(1);
  expect(saved[0]?.body).toContain(writes[0]);
  await ui.unmount();
});

it.each([
  "archived",
  "trashed",
] as const)("does not recreate a queued note %s elsewhere after storage accepted the first save", async (location) => {
  const { s, pod, other, writes } = lostReply("network");
  const ui = await s.mount();
  await act(async () => {
    await s.value.create({ title: "Buy presents" }, false, "default");
  });
  expect(s.value.offline.queued).toHaveLength(1);
  const [saved] = await other.list("active");
  expect(writes).toEqual([saved?.url]);
  expect(saved?.instanceId).toBe(s.value.offline.queued[0]?.id);
  if (!saved) throw new Error("The first write did not reach storage");
  const moved = await (location === "archived" ? other.archive(saved) : other.trash(saved));
  // Try both a fresh page and a page whose lists predate the move.
  let back = s;
  let page = ui;
  if (location === "trashed") {
    await ui.unmount();
    back = fixture(pod);
    page = await back.mount();
  } else {
    await act(async () => {
      await s.value.offline.retry();
    });
  }
  await vi.waitFor(() => expect(back.value.offline.queued).toHaveLength(0));
  expect((await other.list("active")).map((note) => note.instanceId)).toEqual([]);
  expect((await other.list(location)).map((note) => note.instanceId)).toEqual([moved.instanceId]);
  expect(back.value.notes.filter((note) => note.location === "active")).toEqual([]);
  await page.unmount();
});

it("settles a second interrupted draft by ID in Trash without creating another note", async () => {
  const s = fixture();
  const other = createNotesStore({ fetch: s.pod.fetch, webId: WEBID, podRoot: POD });
  const noteId = crypto.randomUUID();
  await other.trash(await other.createOnce({ title: "Meeting notes" }, noteId));
  for (const draft of [
    { tabId: "recent", updatedAt: 120, body: "Unrelated" },
    { tabId: "older", updatedAt: 100, body: "Meeting notes", noteId },
  ]) {
    localStorage.setItem(
      `notes-capture-draft:${draft.tabId}`,
      JSON.stringify({
        webId: WEBID,
        podRoot: POD,
        title: "",
        labels: [],
        pinned: false,
        colour: "default",
        ...draft,
      }),
    );
  }
  const ui = await s.mount();
  expect(s.value.trashed.data?.map((note) => note.instanceId)).toContain(noteId);
  await s.openBox();
  expect(ui.host.querySelector("textarea")?.value).toBe("Unrelated");
  await vi.waitFor(() => expect(localStorage.getItem("notes-capture-draft:older")).toBeNull());
  expect(await other.list("active")).toHaveLength(0);
  expect((await other.list("trashed")).map((note) => note.instanceId)).toEqual([noteId]);
  await ui.unmount();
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
  if (!entry) throw new Error("The capture should be waiting");
  await expect(s.value.store.createOnce({ title: "Once" }, entry.id)).rejects.toThrow(
    "could not be reached",
  );
  const other = createNotesStore({ fetch: s.pod.fetch, podRoot: POD, webId: WEBID });
  await other.createOnce({ title: "Once" }, entry.id);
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

const OTHER = "https://other-storage.example/";
const queuedFor = (podRoot: string | undefined, id: string, title: string) =>
  enqueueCapture(localStorage, {
    id,
    webId: WEBID,
    ...(podRoot === undefined ? {} : { podRoot }),
    input: { title, body: "", labels: [] },
    pinned: false,
    colour: "default",
    queuedAt: "2026-12-24T10:00:00.000Z",
  });
const waitingTitles = (s: ReturnType<typeof fixture>) =>
  s.value.elsewhere.map(({ title, storage }) => [title, storage]);

it.each([
  "discard",
  "move",
])("does not %s a capture another tab has moved or the device cannot update", async (action) => {
  const current = queuedFor(OTHER, "aaaaaaaa-1", "Before");
  const s = fixture();
  await s.mount();
  await settle();
  const item = s.value.elsewhere[0];
  const tryAction = async () => {
    if (action === "discard") {
      await act(async () => item?.discard());
      expect(toasts.success).not.toHaveBeenCalledWith("Note discarded", expect.anything());
      expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining("discard"));
    } else {
      await act(async () => {
        await expect(item?.saveHere?.()).rejects.toThrow();
      });
    }
  };
  const method = action === "move" ? "setItem" : "removeItem";
  const spy = vi.spyOn(window.Storage.prototype, method).mockImplementation(() => {
    throw new Error("Device blocked");
  });
  try {
    await tryAction();
  } finally {
    spy.mockRestore();
  }
  expect(listQueuedCaptures(localStorage, WEBID)).toEqual([current]);
  const changed = queuedFor("https://third.example/", current.id, "After");
  await tryAction();
  expect(listQueuedCaptures(localStorage, WEBID)).toEqual([changed]);
  expect(s.value.notes).toEqual([]);
});

it("Undo of a discarded capture never replaces a later version and reports device failure", async () => {
  const original = queuedFor(OTHER, "aaaaaaaa-1", "Before");
  const s = fixture();
  await s.mount();
  await act(async () => s.value.elsewhere[0]?.discard());
  const undo = toasts.success.mock.lastCall?.[1]?.action?.onClick as () => void;
  const spy = vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("Full");
  });
  try {
    await act(async () => undo());
  } finally {
    spy.mockRestore();
  }
  expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining("restore"));
  const changed = queuedFor("https://third.example/", original.id, "After");
  await act(async () => undo());
  expect(listQueuedCaptures(localStorage, WEBID)).toEqual([changed]);
});

// An account whose storage left its profile keeps its id, so its notes went to the next storage.
it("keeps notes for another storage waiting, and saves one here only when asked", async () => {
  queuedFor(OTHER, "aaaaaaaa-1", "For the other storage");
  // Queued by a release that did not record the storage.
  queuedFor(undefined, "bbbbbbbb-2", "For no known storage");
  const s = fixture();
  await s.mount();
  await settle();
  expect(s.value.offline.queued).toEqual([]);
  expect(s.value.notes).toEqual([]);
  expect(waitingTitles(s)).toEqual([
    ["For the other storage", OTHER],
    ["For no known storage", undefined],
  ]);
  await act(async () => {
    await s.value.elsewhere[1]?.saveHere?.();
  });
  expect(s.value.notes.map((note) => note.title)).toEqual(["For no known storage"]);
  expect(waitingTitles(s)).toEqual([["For the other storage", OTHER]]);
  expect(listQueuedCaptures(localStorage, WEBID).map((entry) => entry.podRoot)).toEqual([OTHER]);
  await act(async () => {
    await s.value.elsewhere[0]?.discard();
  });
  expect(s.value.elsewhere).toEqual([]);
  expect(s.value.notes).toHaveLength(1);
});

it("keeps a new note that was being written for another storage out of this one", async () => {
  const key = "notes-capture-draft:closed-tab";
  const draft = {
    webId: WEBID,
    podRoot: OTHER,
    title: "Half written",
    body: "",
    labels: ["Home"],
    pinned: false,
    colour: "default",
    tabId: "closed-tab",
  };
  localStorage.setItem(key, JSON.stringify(draft));
  const s = fixture();
  await s.mount();
  expect(waitingTitles(s)).toEqual([["Half written", OTHER]]);
  await act(async () => {
    await s.value.elsewhere[0]?.saveHere?.();
  });
  expect(s.value.notes).toMatchObject([{ title: "Half written", labels: ["Home"] }]);
  expect(localStorage.getItem(key)).toBeNull();
  expect(s.value.elsewhere).toEqual([]);
  localStorage.setItem(key, JSON.stringify(draft));
  await act(async () => {
    window.dispatchEvent(new Event("storage"));
  });
  await act(async () => {
    await s.value.elsewhere[0]?.discard();
  });
  expect(localStorage.getItem(key)).toBeNull();
  expect(s.value.elsewhere).toEqual([]);
});

/** A new note this very tab was writing for the other storage. */
function ownDraft() {
  const { tabId } = getPendingDrafts(WEBID);
  const key = `notes-capture-draft:${tabId}`;
  localStorage.setItem(
    key,
    JSON.stringify({
      webId: WEBID,
      podRoot: OTHER,
      title: "Else",
      body: "",
      labels: [],
      pinned: false,
      colour: "default",
      tabId,
    }),
  );
  return key;
}
const keptDrafts = () =>
  Object.keys(localStorage).filter((key) => key.startsWith("notes-capture-draft"));

// The box moves this tab's draft to a key of its own. The list went on naming the old one, so
// the note was saved again at each press and Discard deleted nothing.
it("saves this tab's draft for another storage once, beside the box", async () => {
  ownDraft();
  const s = fixture();
  await s.mount();
  const before = s.value.elsewhere[0];
  await s.openBox();
  const [item] = s.value.elsewhere;
  await act(async () => {
    // Both what is listed now and what a press may still hold from before the box opened.
    await before?.saveHere?.();
    await item?.saveHere?.();
    await item?.saveHere?.();
  });
  expect(s.value.notes.map((note) => note.title)).toEqual(["Else"]);
  expect(s.value.elsewhere).toEqual([]);
  expect(keptDrafts()).toEqual([]);
});

it("discards this tab's draft for another storage at the first press, beside the box", async () => {
  ownDraft();
  const s = fixture();
  await s.mount();
  await s.openBox();
  expect(waitingTitles(s)).toEqual([["Else", OTHER]]);
  await act(async () => {
    await s.value.elsewhere[0]?.discard();
  });
  expect(keptDrafts()).toEqual([]);
  expect(s.value.elsewhere).toEqual([]);
  expect(s.value.notes).toEqual([]);
});

// Its create goes to its own storage: saving it here as well made a second note.
it("lists a draft being sent to another storage only if that fails", async () => {
  const key = ownDraft();
  submittingDrafts.add(key);
  const s = fixture();
  await s.mount();
  expect(s.value.elsewhere).toEqual([]);
  submittingDrafts.delete(key);
  await act(async () => draftSettled(key));
  const [item] = s.value.elsewhere;
  expect(item?.title).toBe("Else");
  submittingDrafts.add(key);
  await act(async () => {
    await item?.saveHere?.();
    await item?.discard();
  });
  submittingDrafts.delete(key);
  expect(s.value.notes).toEqual([]);
  expect(keptDrafts()).toEqual([key]);
});

it("keeps a draft that could not be saved here, and saves it once when pressed twice", async () => {
  ownDraft();
  const s = fixture();
  await s.mount();
  s.setMode("http");
  await act(async () => {
    await expect(s.value.elsewhere[0]?.saveHere?.()).rejects.toBeDefined();
  });
  expect(waitingTitles(s)).toEqual([["Else", OTHER]]);
  s.setMode("ok");
  const [item] = s.value.elsewhere;
  await act(async () => {
    await Promise.all([item?.saveHere?.(), item?.saveHere?.()]);
  });
  expect(s.value.notes.map((note) => note.title)).toEqual(["Else"]);
  expect(s.value.elsewhere).toEqual([]);
});

it("keeps unsaved words of a note in another storage, from a tab that closed too", async () => {
  const url = `${OTHER}notes/plan.ttl`;
  const words = (tabId: string, updatedAt: number, body: string) =>
    localStorage.setItem(
      `suite.notes.pending-drafts.${WEBID}:${url}:${tabId}`,
      JSON.stringify({
        version: 3,
        webId: WEBID,
        tabId,
        updatedAt,
        revision: tabId,
        snapshot: {
          note: {
            url,
            title: "Plan",
            body: "",
            labels: [],
            format: "text/html",
            location: "active",
            revisions: [],
            etag: '"1"',
          },
          draft: { title: "Plan", body, labels: [] },
          status: "failed",
        },
      }),
    );
  words("first", 1, "<p>Older words</p>");
  words("second", 2, "<p>Newer words</p>");
  const s = fixture();
  await s.mount();
  expect(waitingTitles(s)).toEqual([["Plan", OTHER]]);
  expect(s.value.notes).toEqual([]);
  await act(async () => {
    await s.value.elsewhere[0]?.saveHere?.();
  });
  expect(s.value.elsewhere).toEqual([]);
  expect(s.value.notes.map(({ title, body }) => [title, body]).sort()).toEqual([
    ["Plan (recovered)", "<p>Older words</p>"],
    ["Plan", "<p>Newer words</p>"],
  ]);
  expect(Object.keys(localStorage).filter((key) => key.includes(url))).toEqual([]);
  words("third", 3, "<p>More</p>");
  await act(async () => {
    window.dispatchEvent(new Event("storage"));
  });
  expect(waitingTitles(s)).toEqual([["Plan", OTHER]]);
  await act(async () => {
    await s.value.elsewhere[0]?.discard();
  });
  expect(s.value.elsewhere).toEqual([]);
  expect(Object.keys(localStorage).filter((key) => key.includes(url))).toEqual([]);
});

// The editor of someone else's note handles its own words, but it isn't shown any more once the
// owner took the access back: the words were still stored, and nothing said so.
it("lists the words of someone else's note once they can't go into it any more", async () => {
  const words = (name: string, status: string) => {
    const url = `${OTHER}notes/${name}.ttl`;
    rememberNote(WEBID, url, name);
    localStorage.setItem(
      `suite.notes.pending-drafts.${WEBID}:${url}:closed-tab`,
      JSON.stringify({
        version: 3,
        webId: WEBID,
        tabId: "closed-tab",
        updatedAt: 1,
        revision: name,
        snapshot: {
          note: {
            url,
            title: name,
            body: "",
            labels: [],
            format: "text/html",
            location: "active",
            revisions: [],
            etag: '"1"',
          },
          draft: { title: name, body: "<p>Words</p>", labels: [] },
          status,
        },
      }),
    );
  };
  words("Refused", "read-only");
  words("Going", "failed");
  const s = fixture();
  await s.mount();
  expect(s.value.elsewhere).toMatchObject([{ title: "Refused", kind: "words", refused: true }]);
  await act(async () => {
    await s.value.elsewhere[0]?.saveHere?.();
  });
  expect(s.value.elsewhere).toEqual([]);
  expect(s.value.notes.map((note) => note.title)).toContain("Refused");
});

it("sends a picture kept on this device with its note once the connection is back", async () => {
  const s = fixture();
  await s.mount();
  online = false;
  s.setMode("network");
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  const id = await s.value.pictures.keep(
    new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" }),
  );
  await act(async () => {
    await s.value.create({ title: "Receipt" }, false, "default", [
      { id, alt: "A receipt" },
      { id: "lost", alt: "" },
    ]);
  });
  expect(s.value.notes[0]?.body).toContain("2 pictures");
  s.setMode("ok");
  await goOnline();
  await vi.waitFor(() => expect(s.value.notes[0]?.etag).toBeTruthy());
  expect(s.value.notes[0]?.body).toMatch(
    new RegExp(`^<img src="${POD}notes/media/[^"]+" alt="A receipt"[^>]*>$`),
  );
  expect(toasts.error).toHaveBeenCalledWith(
    "A picture for a note is no longer on this device. The note was added without it.",
  );
  await vi.waitFor(async () => expect(await s.value.pictures.read(id)).toBeUndefined());
});

it("sends the notes after one whose picture the server cuts off", async () => {
  const s = fixture();
  await s.mount();
  online = false;
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  const id = await s.value.pictures.keep(new Blob(["too large"], { type: "image/png" }));
  await act(async () => {
    await s.value.create({ title: "Photo" }, false, "default", [{ id, alt: "" }]);
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  await act(async () => {
    await s.value.create({ title: "Milk" }, false, "default");
  });
  s.refuse(`${POD}notes/media/`);
  await goOnline();
  await vi.waitFor(() =>
    expect(s.value.offline.queued.map((entry) => [entry.input.title, entry.tries])).toEqual([
      ["Photo", expect.any(Number)],
    ]),
  );
  expect(s.value.notes.find((note) => note.title === "Milk")?.etag).toBeTruthy();
});

// Two attempts after a reconnect were all: when both failed, the old copy stayed for good.
it("goes on reading the lists until the pod answers, and shows the device copy meanwhile", async () => {
  const s = fixture();
  const ui = await s.mount();
  await act(async () => {
    await s.value.create({ title: "Packing list", body: "" }, false, "default");
  });
  await ui.unmount();
  const back = fixture(s.pod);
  back.setMode("network");
  await back.mount();
  vi.useFakeTimers();
  try {
    const seen = new Set<unknown>();
    const wait = async (ms: number) => {
      const before = back.listCount();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
      seen.add(back.value.active.data?.length);
      return back.listCount() - before;
    };
    // The effect that waits starts under the real clock: a failure starts it under this one.
    online = false;
    await act(async () => {
      window.dispatchEvent(new Event("offline"));
    });
    await goOnline();
    expect(await wait(0)).toBeGreaterThan(0);
    for (const pause of [1000, 2000, 4000, 8000]) {
      expect(await wait(pause - 10)).toBe(0);
      expect(await wait(10)).toBeGreaterThan(0);
    }
    expect([...seen]).toEqual([1]);
    expect(back.value.offline.fromDevice).toBeDefined();
    back.setMode("ok");
    await wait(16_000);
    await wait(100);
    expect(back.value.offline.fromDevice).toBeUndefined();
    expect(back.value.active.data).toHaveLength(1);
    // Nothing is left to try.
    expect(await wait(120_000)).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
