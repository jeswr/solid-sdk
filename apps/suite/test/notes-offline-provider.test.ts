// AUTHORED-BY Claude Opus 5.5
import { beforeEach, expect, it, vi } from "vitest";
import { listQueuedCaptures } from "../src/apps/notes/lib/offline/capture-queue";
import { notesSnapshotKey } from "../src/apps/notes/lib/offline/snapshot";
import { NotesProvider, useNotesContext } from "../src/apps/notes/state/notes-context";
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
  const accounts = (webIds: string[]) =>
    ({ accounts: webIds.map((webId) => ({ webId })) }) as unknown as AccountsContextValue;
  const render = (known?: string[]) => {
    const tree = h(NotesProvider, { session, children: h(Harness) });
    return known ? h(AccountsContext.Provider, { value: accounts(known) }, tree) : tree;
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
    async mount(known?: string[]) {
      const ui = await mount(render(known));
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

it("removes device copies of accounts that are signed out", async () => {
  const other = "https://other.example/profile/card#me";
  localStorage.setItem(notesSnapshotKey(other, POD), "{}");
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
