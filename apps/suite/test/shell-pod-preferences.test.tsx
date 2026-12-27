// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { createElement as h } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  acknowledgeKeys,
  customisedKeys,
  defaultPreferences,
  differsFromPod,
  isPodSyncedKey,
  mergePreferences,
  POD_PREFERENCES_KEY,
  parsePodSyncState,
  podPreferences,
  podPreferencesSchema,
  podSyncKey,
  preferencesKey,
  reconcilePod,
} from "../src/shell/lib/settings-preferences";
import { PreferencesProvider, usePreferences } from "../src/shell/settings/preferences";
import { OPEN_TIMEOUT_MS, REOPEN_BASE_MS } from "../src/shell/sync/opening";

const pod = vi.hoisted(() => ({
  value: undefined as string | undefined,
  loading: true,
  error: undefined as unknown,
  sets: [] as unknown[],
  disposed: 0,
  listeners: new Set<() => void>(),
  fail: false,
  hang: false,
  opens: 0,
  rejectSet: false,
  keys: [] as string[],
  accounts: undefined as unknown,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/home" }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "system", setTheme: vi.fn() }) }));
vi.mock("../src/shell/session/accounts-provider", () => ({ useAccounts: () => pod.accounts }));
vi.mock("@jeswr/storage-client", () => ({
  createPodClient: async () => {
    pod.opens++;
    if (pod.hang) await new Promise(() => {});
    if (pod.fail) throw new Error("offline");
    return { storage: {}, features: {} };
  },
}));
vi.mock("@jeswr/pod-type-index", () => ({ createTypeIndex: () => ({}) }));
vi.mock("@jeswr/suite-sdk/preferences", async () => {
  const { useSyncExternalStore } = await import("react");
  const notify = () => {
    for (const listener of pod.listeners) listener();
  };
  return {
    createPreferences: () =>
      Object.assign(
        (key: string, schema: { parse(value: unknown): unknown }, fallback: unknown) => {
          pod.keys.push(key);
          useSyncExternalStore(
            (listener) => {
              pod.listeners.add(listener);
              return () => pod.listeners.delete(listener);
            },
            () => `${pod.value}|${pod.loading}|${String(pod.error)}`,
          );
          return {
            value: pod.value === undefined ? fallback : schema.parse(JSON.parse(pod.value)),
            loading: pod.loading,
            pending: false,
            error: pod.error,
            set: async (next: unknown) => {
              if (pod.rejectSet) throw new Error("session-changed");
              pod.sets.push(next);
              pod.value = JSON.stringify(next);
              notify();
            },
          };
        },
        {
          flush: async () => {},
          dispose: () => {
            pod.disposed++;
          },
        },
      ),
    // Tests drive the store from outside.
    notify,
  };
});

const notify = async () => {
  const module = (await import("@jeswr/suite-sdk/preferences")) as unknown as {
    notify(): void;
  };
  await act(async () => module.notify());
};
const account = (kind: "solid" | "demo" = "solid", id = "alice") => ({
  id,
  kind,
  webId: `https://${id}.example/profile#me`,
  name: id,
  storageUrl: `https://${id}.example/`,
});
function accounts(active = account(), sessionVersion = 1) {
  return { active, status: "ready", fetchFor: () => vi.fn(), sessionVersion };
}
const syncState = (id = "alice") => parsePodSyncState(localStorage.getItem(podSyncKey(id)));
const goOnline = async () => {
  await act(async () => {
    dispatchEvent(new Event("online"));
  });
};
const loadPod = async () => {
  await waitFor(() => expect(pod.keys).toContain(POD_PREFERENCES_KEY));
  pod.loading = false;
  await notify();
};
let theme: ReturnType<typeof usePreferences<"theme">> | undefined;
function Probe() {
  theme = usePreferences("theme");
  return h("span", null, theme.value);
}
beforeEach(() => {
  Object.assign(pod, {
    value: undefined,
    loading: true,
    error: undefined,
    fail: false,
    hang: false,
    opens: 0,
    rejectSet: false,
  });
  pod.sets = [];
  pod.disposed = 0;
  pod.keys = [];
  pod.accounts = accounts();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("pod preference helpers (sst-85f3)", () => {
  it("syncs account-wide keys and keeps device choices local", () => {
    expect(isPodSyncedKey("rail")).toBe(true);
    expect(isPodSyncedKey("weekStart")).toBe(true);
    expect(isPodSyncedKey("locale")).toBe(false);
    expect(isPodSyncedKey("desktop")).toBe(false);
    const synced = podPreferences(defaultPreferences);
    expect(synced).toHaveProperty("theme", "system");
    expect(synced).toHaveProperty("weekStart", null);
    expect(synced).not.toHaveProperty("offline");
  });
  it("parses only the synced keys present, falling back per field", () => {
    expect(podPreferencesSchema.parse({ weekStart: 0 })).toEqual({ weekStart: 0 });
    expect(podPreferencesSchema.parse({ weekStart: 7 })).toEqual({ weekStart: null });
    expect(podPreferencesSchema.parse(null)).toBeNull();
    expect(podPreferencesSchema.parse([1])).toBeNull();
    expect(podPreferencesSchema.parse({ theme: "dark", locale: "fr", density: "huge" })).toEqual({
      theme: "dark",
      density: "comfortable",
    });
  });
  it("tells whether the pod copy changes anything", () => {
    expect(differsFromPod(defaultPreferences, { theme: "system" })).toBe(false);
    expect(differsFromPod(defaultPreferences, { theme: "dark" })).toBe(true);
  });
});

describe("PreferencesProvider pod sync (sst-85f3)", () => {
  it("applies the pod's copy once loaded and pushes account-wide edits", async () => {
    pod.value = JSON.stringify({ theme: "dark" });
    const view = render(h(PreferencesProvider, null, h(Probe)));
    expect(view.container.textContent).toBe("system");
    await waitFor(() => expect(pod.keys).toContain(POD_PREFERENCES_KEY));
    pod.loading = false;
    await notify();
    await waitFor(() => expect(view.container.textContent).toBe("dark"));
    expect(JSON.parse(localStorage.getItem(preferencesKey("alice")) ?? "{}").theme).toBe("dark");
    await act(async () => theme?.update("light"));
    expect(pod.sets.at(-1)).toMatchObject({ theme: "light" });
    // A device choice is never sent to the pod.
    const sent = pod.sets.length;
    render(h(PreferencesProvider, null, h(LocaleProbe)));
    await act(async () => locale?.update("fr"));
    expect(pod.sets.length).toBe(sent);
  });
  it("seeds an empty pod from this browser's choices", async () => {
    localStorage.setItem(preferencesKey("alice"), JSON.stringify({ theme: "light" }));
    render(h(PreferencesProvider, null, h(Probe)));
    await waitFor(() => expect(pod.keys).toContain(POD_PREFERENCES_KEY));
    pod.loading = false;
    await notify();
    await waitFor(() => expect(pod.sets).toHaveLength(1));
    expect(pod.sets[0]).toMatchObject({ theme: "light" });
  });
  it("keeps browser storage when the pod can't be opened or errors", async () => {
    pod.fail = true;
    const view = render(h(PreferencesProvider, null, h(Probe)));
    await act(async () => theme?.update("dark"));
    expect(view.container.textContent).toBe("dark");
    expect(pod.keys).toEqual([]);
    cleanup();
    pod.fail = false;
    pod.error = new Error("unsupported-access");
    pod.loading = false;
    render(h(PreferencesProvider, null, h(Probe)));
    await waitFor(() => expect(pod.keys).toContain(POD_PREFERENCES_KEY));
    expect(pod.sets).toEqual([]);
  });
  it("never opens a pod store for demo accounts and disposes it on switch", async () => {
    pod.accounts = accounts(account("demo"));
    const view = render(h(PreferencesProvider, null, h(Probe)));
    await act(async () => {});
    expect(pod.keys).toEqual([]);
    pod.accounts = accounts();
    view.rerender(h(PreferencesProvider, null, h(Probe)));
    await waitFor(() => expect(pod.keys).toContain(POD_PREFERENCES_KEY));
    pod.accounts = accounts(account("solid", "bob"));
    view.rerender(h(PreferencesProvider, null, h(Probe)));
    await waitFor(() => expect(pod.disposed).toBe(1));
  });
});

let locale: ReturnType<typeof usePreferences<"locale">> | undefined;
function LocaleProbe() {
  locale = usePreferences("locale");
  return null;
}

describe("pod preference reconciliation helpers (review B M1, M2)", () => {
  it("parses the per-account sync record defensively", () => {
    expect(parsePodSyncState(null)).toEqual({ adopted: false, dirty: [] });
    expect(parsePodSyncState("{")).toEqual({ adopted: false, dirty: [] });
    expect(parsePodSyncState("[1]")).toEqual({ adopted: false, dirty: [] });
    expect(
      parsePodSyncState(JSON.stringify({ adopted: true, dirty: ["theme", "locale", "x"] })),
    ).toEqual({ adopted: true, dirty: ["theme"] });
    expect(parsePodSyncState(JSON.stringify({ adopted: "yes", dirty: "theme" }))).toEqual({
      adopted: false,
      dirty: [],
    });
  });
  it("keeps chosen keys and says whether the pod needs the merge", () => {
    const local = mergePreferences(defaultPreferences, { theme: "dark" });
    expect(customisedKeys(defaultPreferences)).toEqual([]);
    expect(customisedKeys(local)).toEqual(["theme"]);
    expect(reconcilePod(local, { theme: "light", density: "compact" }, ["theme"])).toEqual({
      incoming: { density: "compact" },
      push: true,
    });
    expect(reconcilePod(local, { theme: "dark" }, ["theme"])).toEqual({
      incoming: {},
      push: false,
    });
    expect(
      acknowledgeKeys(["theme", "density"], local, { theme: "dark", density: "x" } as never),
    ).toEqual(["density"]);
  });
});

describe("PreferencesProvider pod reconciliation (review B M1, M2, L3)", () => {
  it("keeps an edit made while the pod store could not open, and pushes it once it does", async () => {
    localStorage.setItem(podSyncKey("alice"), JSON.stringify({ adopted: true, dirty: [] }));
    pod.fail = true;
    const view = render(h(PreferencesProvider, null, h(Probe)));
    await act(async () => {});
    await act(async () => theme?.update("dark"));
    expect(syncState().dirty).toEqual(["theme"]);
    // The pod holds an older choice; another device changed density meanwhile.
    pod.value = JSON.stringify({ theme: "light", density: "compact" });
    pod.fail = false;
    await goOnline();
    await loadPod();
    await waitFor(() =>
      expect(pod.sets.at(-1)).toMatchObject({ theme: "dark", density: "compact" }),
    );
    expect(view.container.textContent).toBe("dark");
    const stored = JSON.parse(localStorage.getItem(preferencesKey("alice")) ?? "{}");
    expect(stored).toMatchObject({ theme: "dark", density: "compact" });
    await waitFor(() => expect(syncState()).toEqual({ adopted: true, dirty: [] }));
    // Reconciled: later pod changes apply, and edits push straight away.
    pod.value = JSON.stringify({ theme: "light", density: "compact" });
    await notify();
    await waitFor(() => expect(view.container.textContent).toBe("light"));
    await act(async () => theme?.update("dark"));
    expect(pod.sets.at(-1)).toMatchObject({ theme: "dark" });
    // A retry is only made when something failed.
    const opened = pod.keys.length;
    await goOnline();
    expect(pod.keys.length).toBe(opened);
  });
  it("lets the pod win for keys this device already gave it", async () => {
    localStorage.setItem(podSyncKey("alice"), JSON.stringify({ adopted: true, dirty: [] }));
    localStorage.setItem(preferencesKey("alice"), JSON.stringify({ theme: "dark" }));
    pod.value = JSON.stringify({ theme: "light" });
    const view = render(h(PreferencesProvider, null, h(Probe)));
    await loadPod();
    await waitFor(() => expect(view.container.textContent).toBe("light"));
    expect(pod.sets).toEqual([]);
    expect(syncState()).toEqual({ adopted: true, dirty: [] });
  });
  it("merges on a device's first contact with an existing pod copy", async () => {
    localStorage.setItem(
      preferencesKey("alice"),
      JSON.stringify({ theme: "dark", technicalDetails: true }),
    );
    pod.value = JSON.stringify({ theme: "system", density: "compact", technicalDetails: true });
    const view = render(h(PreferencesProvider, null, h(Probe)));
    await loadPod();
    await waitFor(() => expect(pod.sets).toHaveLength(1));
    expect(pod.sets[0]).toMatchObject({
      theme: "dark",
      density: "compact",
      technicalDetails: true,
    });
    expect(view.container.textContent).toBe("dark");
    await waitFor(() => expect(syncState().adopted).toBe(true));
  });
  it("adopts an identical pod copy without writing", async () => {
    localStorage.setItem(preferencesKey("alice"), JSON.stringify({ theme: "dark" }));
    pod.value = JSON.stringify({ theme: "dark" });
    render(h(PreferencesProvider, null, h(Probe)));
    await loadPod();
    await waitFor(() => expect(syncState().adopted).toBe(true));
    expect(pod.sets).toEqual([]);
  });
  it("never seeds the pod from a read made offline, and seeds once back online", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    render(h(PreferencesProvider, null, h(Probe)));
    await loadPod();
    await act(async () => theme?.update("light"));
    expect(pod.sets).toEqual([]);
    expect(syncState()).toEqual({ adopted: false, dirty: ["theme"] });
    online.mockReturnValue(true);
    const opened = pod.keys.length;
    await goOnline();
    await waitFor(() => expect(pod.keys.length).toBeGreaterThan(opened));
    await notify();
    await waitFor(() => expect(pod.sets).toHaveLength(1));
    expect(pod.sets[0]).toMatchObject({ theme: "light" });
    await waitFor(() => expect(syncState()).toEqual({ adopted: true, dirty: [] }));
  });
  it("rereads at once when the connection dropped during the read but is back", async () => {
    render(h(PreferencesProvider, null, h(Probe)));
    await waitFor(() => expect(pod.keys).toContain(POD_PREFERENCES_KEY));
    await act(async () => {
      dispatchEvent(new Event("offline"));
    });
    const opened = pod.keys.length;
    pod.loading = false;
    await notify();
    await waitFor(() => expect(pod.keys.length).toBeGreaterThan(opened));
    await waitFor(() => expect(pod.sets).toHaveLength(1));
    expect(pod.disposed).toBeGreaterThan(0);
  });
  it("retries after a pod error once back online", async () => {
    pod.error = new Error("server");
    pod.loading = false;
    render(h(PreferencesProvider, null, h(Probe)));
    await waitFor(() => expect(pod.keys).toContain(POD_PREFERENCES_KEY));
    await act(async () => theme?.update("dark"));
    expect(pod.sets).toEqual([]);
    pod.error = undefined;
    await goOnline();
    await waitFor(() => expect(pod.sets.at(-1)).toMatchObject({ theme: "dark" }));
  });
  it("reopens the store when the same account signs in again", async () => {
    const view = render(h(PreferencesProvider, null, h(Probe)));
    await waitFor(() => expect(pod.keys).toContain(POD_PREFERENCES_KEY));
    pod.accounts = accounts(account(), 2);
    view.rerender(h(PreferencesProvider, null, h(Probe)));
    await waitFor(() => expect(pod.disposed).toBe(1));
  });
  it("keeps working when browser storage refuses the sync record", async () => {
    const { getItem, setItem } = Storage.prototype;
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
      if (key === podSyncKey("alice")) throw new Error("denied");
      return getItem.call(this, key);
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (key === podSyncKey("alice")) throw new Error("denied");
      return setItem.call(this, key, value);
    });
    render(h(PreferencesProvider, null, h(Probe)));
    await loadPod();
    await act(async () => theme?.update("dark"));
    await waitFor(() => expect(pod.sets.at(-1)).toMatchObject({ theme: "dark" }));
  });
  it("falls back to defaults when browser storage cannot be read at all", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    const view = render(h(PreferencesProvider, null, h(Probe)));
    await loadPod();
    await waitFor(() => expect(pod.sets).toHaveLength(1));
    expect(view.container.textContent).toBe("system");
  });
  it("opens no store when the account's fetch cannot be bound", async () => {
    pod.accounts = {
      ...accounts(),
      fetchFor: () => {
        throw new Error("Sign in again");
      },
    };
    render(h(PreferencesProvider, null, h(Probe)));
    await act(async () => {});
    expect(pod.keys).toEqual([]);
  });
  it("keeps an edit marked unsent when the store refuses it", async () => {
    render(h(PreferencesProvider, null, h(Probe)));
    await loadPod();
    await waitFor(() => expect(pod.sets).toHaveLength(1));
    pod.rejectSet = true;
    await act(async () => theme?.update("dark"));
    expect(syncState().dirty).toEqual(["theme"]);
  });
});

describe("unsent edits and a pod that recovers (review, 23 December)", () => {
  const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const fakeTimers = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

  it("keeps an unsent edit when an earlier pod value arrives after it", async () => {
    pod.value = JSON.stringify({ theme: "system", density: "comfortable" });
    const view = render(h(PreferencesProvider, null, h(Probe)));
    await loadPod();
    pod.rejectSet = true;
    await act(async () => theme?.update("light"));
    await act(async () => theme?.update("dark"));
    expect(syncState().dirty).toEqual(["theme"]);
    pod.value = JSON.stringify({ theme: "light", density: "compact" });
    await notify();
    expect(view.container.textContent).toBe("dark");
    // A choice this browser has no unsent edit for still follows the pod.
    expect(JSON.parse(localStorage.getItem(preferencesKey("alice")) ?? "{}")).toMatchObject({
      theme: "dark",
      density: "compact",
    });
  });

  it("does the same when browser storage refuses to record that the edit is unsent", async () => {
    const { setItem } = Storage.prototype;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (key === podSyncKey("alice")) throw new Error("full");
      return setItem.call(this, key, value);
    });
    pod.value = JSON.stringify({ theme: "system" });
    const view = render(h(PreferencesProvider, null, h(Probe)));
    await loadPod();
    pod.rejectSet = true;
    await act(async () => theme?.update("dark"));
    pod.value = JSON.stringify({ theme: "light" });
    await notify();
    expect(view.container.textContent).toBe("dark");
    // Storage that accepts it again takes over from the copy kept for the visit.
    vi.mocked(Storage.prototype.setItem).mockRestore();
    pod.rejectSet = false;
    await act(async () => theme?.update("dark"));
    await waitFor(() => expect(syncState()).toEqual({ adopted: true, dirty: [] }));
  });

  it("opens again by itself after a failure, and when the window regains focus", async () => {
    fakeTimers();
    pod.fail = true;
    render(h(PreferencesProvider, null, h(Probe)));
    await advance(0);
    expect(pod.opens).toBe(1);
    await advance(REOPEN_BASE_MS);
    expect(pod.opens).toBe(2);
    pod.fail = false;
    await act(async () => void dispatchEvent(new Event("focus")));
    expect(pod.opens).toBe(3);
    pod.loading = false;
    await notify();
    await advance(REOPEN_BASE_MS * 100);
    expect(pod.opens).toBe(3);
  });

  it("gives up on an opening that never answers, and tries again", async () => {
    fakeTimers();
    pod.hang = true;
    render(h(PreferencesProvider, null, h(Probe)));
    await advance(OPEN_TIMEOUT_MS);
    expect(pod.opens).toBe(1);
    await advance(REOPEN_BASE_MS);
    expect(pod.opens).toBe(2);
  });

  it("reopens after the pod refuses an edit, so the store sends it again", async () => {
    fakeTimers();
    pod.value = JSON.stringify({ theme: "dark" });
    render(h(PreferencesProvider, null, h(Probe)));
    await advance(0);
    pod.loading = false;
    await notify();
    pod.error = new Error("503");
    await notify();
    await advance(REOPEN_BASE_MS);
    expect(pod.opens).toBe(2);
    expect(pod.disposed).toBe(1);
  });
});
