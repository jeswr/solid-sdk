// AUTHORED-BY Claude Opus 5.5
// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { createElement as h } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  defaultPreferences,
  differsFromPod,
  isPodSyncedKey,
  POD_PREFERENCES_KEY,
  podPreferences,
  podPreferencesSchema,
  preferencesKey,
} from "../src/shell/lib/settings-preferences";
import { PreferencesProvider, usePreferences } from "../src/shell/settings/preferences";

const pod = vi.hoisted(() => ({
  value: undefined as string | undefined,
  loading: true,
  error: undefined as unknown,
  sets: [] as unknown[],
  disposed: 0,
  listeners: new Set<() => void>(),
  fail: false,
  keys: [] as string[],
  accounts: undefined as unknown,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/home" }));
vi.mock("next-themes", () => ({ useTheme: () => ({ theme: "system", setTheme: vi.fn() }) }));
vi.mock("../src/shell/session/accounts-provider", () => ({ useAccounts: () => pod.accounts }));
vi.mock("@jeswr/storage-client", () => ({
  createPodClient: async () => {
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
function accounts(active = account()) {
  return { active, status: "ready", fetchFor: () => vi.fn() };
}
let theme: ReturnType<typeof usePreferences<"theme">> | undefined;
function Probe() {
  theme = usePreferences("theme");
  return h("span", null, theme.value);
}
beforeEach(() => {
  Object.assign(pod, { value: undefined, loading: true, error: undefined, fail: false });
  pod.sets = [];
  pod.disposed = 0;
  pod.keys = [];
  pod.accounts = accounts();
  localStorage.clear();
});
afterEach(cleanup);

describe("pod preference helpers (sst-85f3)", () => {
  it("syncs account-wide keys and keeps device choices local", () => {
    expect(isPodSyncedKey("rail")).toBe(true);
    expect(isPodSyncedKey("locale")).toBe(false);
    expect(isPodSyncedKey("desktop")).toBe(false);
    const synced = podPreferences(defaultPreferences);
    expect(synced).toHaveProperty("theme", "system");
    expect(synced).not.toHaveProperty("offline");
  });
  it("parses only the synced keys present, falling back per field", () => {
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
