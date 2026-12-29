// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  connection: "online",
  preferences: null as null | { ready: boolean; preferences: { offline: boolean } },
  account: undefined as object | undefined,
  seed: vi.fn().mockResolvedValue(undefined),
  load: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => mocks.connection }));
vi.mock("@/shell/settings/preferences", () => ({
  useOptionalPreferences: () => mocks.preferences,
}));
vi.mock("@/shell/session/accounts-context", () => ({
  useOptionalAccounts: () => mocks.account && { active: mocks.account },
}));
vi.mock("../src/apps/insights/demo/sample", () => ({ ensureSample: mocks.seed }));
vi.mock("../src/apps/insights/lib/sources", () => ({ loadSources: mocks.load }));

import { InsightsProvider, useInsights } from "../src/apps/insights/state/insights-context";
import { InsightsCopy } from "../src/apps/insights/state/offline-cache";
import { insightsCacheKey } from "../src/apps/insights/state/offline-cache-key";
import { clearCopiedKeys } from "../src/lib/session/device-storage";
import { closeOpenCopies } from "../src/lib/session/open-copies";
import type { PodSession } from "../src/lib/session/pod-session";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  vi.useRealTimers();
  mocks.connection = "online";
  mocks.preferences = null;
  localStorage.clear();
  mocks.account = undefined;
  vi.clearAllMocks();
});
describe("Insights provider", () => {
  const sessionForTabs = () =>
    ({
      mode: "demo",
      webId: "https://a.test/#me",
      storageUrl: "https://a.test/",
      displayName: "Alice",
      fetch: vi.fn(),
      reset: async () => {},
      subscribe: () => () => {},
    }) satisfies PodSession;
  const weight = (value: number) => [
    {
      id: "health",
      label: "Health",
      status: "found",
      days: 1,
      series: [{ id: "health.weight", aggregation: "last", points: [{ at: new Date(), value }] }],
    },
  ];
  const denied = [
    { id: "health", label: "Health", status: "error", denied: true, days: 0, series: [] },
  ];
  const tabs = () => {
    const session = sessionForTabs();
    mocks.account = {};
    const Child = () => {
      const { sources, status, refresh } = useInsights();
      return (
        <button type="button" onClick={refresh}>
          {status} {sources[0]?.series[0]?.points[0]?.value}
        </button>
      );
    };
    const tab = (name: string) => (
      <InsightsProvider key={name} session={session}>
        <Child />
      </InsightsProvider>
    );
    const host = document.createElement("div");
    root = createRoot(host);
    return {
      host,
      draw: (...names: string[]) => act(async () => root?.render(names.map(tab))),
      key: insightsCacheKey(session),
      copy: new InsightsCopy(session, Intl.DateTimeFormat().resolvedOptions().timeZone),
    };
  };
  it.each([
    "success",
    "refusal",
  ])("orders access refusals across tabs when the earlier %s finishes last", async (earlier) => {
    const held = Promise.withResolvers<unknown>();
    const oldSuccess = earlier === "success";
    mocks.load
      .mockReturnValueOnce(held.promise)
      .mockResolvedValueOnce(oldSuccess ? denied : weight(75));
    const { host, draw, copy } = tabs();
    await draw("first");
    expect(mocks.load).toHaveBeenCalledOnce();
    await draw("first", "second");
    expect(mocks.load).toHaveBeenCalledTimes(2);
    const saved = () => copy.read()?.sources[0]?.series[0]?.points[0]?.value;
    expect(saved()).toBe(oldSuccess ? undefined : 75);
    await act(async () => held.resolve(oldSuccess ? weight(90) : denied));
    expect(saved()).toBe(oldSuccess ? undefined : 75);
    mocks.connection = "offline";
    await draw("first", "second");
    expect([...host.querySelectorAll("button")].map((p) => p.textContent?.trim())).toEqual(
      oldSuccess ? ["error", "error"] : ["ready 75", "ready 75"],
    );
    await draw("offline");
    expect(host.textContent?.trim()).toBe(oldSuccess ? "error" : "ready 75");
    expect(mocks.load).toHaveBeenCalledTimes(2);
  });

  it("keeps a refusal when the phone goes offline while waiting for the write lock", async () => {
    mocks.load.mockResolvedValueOnce(weight(90)).mockResolvedValueOnce(denied);
    const { host, draw, copy, key } = tabs();
    await draw("phone");
    expect(host.textContent?.trim()).toBe("ready 90");
    const held = Promise.withResolvers<void>();
    const lock = navigator.locks.request(key, () => held.promise);
    try {
      await act(async () => host.querySelector("button")?.click());
      expect(host.textContent?.trim()).toBe("error");
      mocks.connection = "offline";
      await draw("phone");
      expect(host.textContent?.trim()).toBe("error");
    } finally {
      held.resolve();
      await lock;
    }
    await navigator.locks.request(key, () => {});
    expect(copy.read()).toBeUndefined();
    await draw("reopened");
    expect(host.textContent?.trim()).toBe("error");
  });

  it.each([
    true,
    false,
  ])("removes refused data and stops late requests from writing a copy after sign-out (account context %s)", async (account) => {
    const session = sessionForTabs();
    if (account) mocks.account = {};
    const Child = () => {
      const data = useInsights();
      return (
        <button type="button" onClick={data.refresh}>
          {data.status}
        </button>
      );
    };
    const host = document.createElement("div");
    root = createRoot(host);
    const key = insightsCacheKey(session);
    mocks.load.mockResolvedValue([]);
    await act(async () =>
      root?.render(
        <InsightsProvider session={session}>
          <Child />
        </InsightsProvider>,
      ),
    );
    expect(localStorage.getItem(key)).toBeTruthy();
    mocks.load.mockResolvedValue([
      { id: "health", label: "Health", status: "error", denied: true, days: 0, series: [] },
      {
        id: "music",
        label: "Music",
        status: "found",
        days: 1,
        series: [
          { id: "music.listens", aggregation: "sum", points: [{ at: new Date(), value: 12 }] },
        ],
      },
    ]);
    await act(async () => host.querySelector("button")?.click());
    expect(host.textContent).toBe("ready");
    expect(localStorage.getItem(key)).toContain("music.listens");
    expect(localStorage.getItem(key)).not.toContain("health.steps");
    mocks.load.mockResolvedValue([
      { id: "health", label: "Health", status: "error", denied: true, days: 0, series: [] },
    ]);
    const before = localStorage.getItem(key);
    const held = Promise.withResolvers<void>();
    const lock = navigator.locks.request(key, () => held.promise);
    try {
      await act(async () => host.querySelector("button")?.click());
      expect(host.textContent).toBe("error");
      expect(localStorage.getItem(key)).toBe(before);
    } finally {
      held.resolve();
      await lock;
    }
    await navigator.locks.request(key, () => {});
    const copy = new InsightsCopy(session, Intl.DateTimeFormat().resolvedOptions().timeZone);
    expect(copy.read()).toBeUndefined();
    expect(JSON.parse(localStorage.getItem(key) ?? "null")).toEqual({
      key,
      now: expect.any(Number),
      startedAt: expect.any(Number),
    });
    const later = Promise.withResolvers<[]>();
    mocks.load.mockReturnValue(later.promise);
    await act(async () => host.querySelector("button")?.click());
    await act(async () => closeOpenCopies(session.webId));
    clearCopiedKeys([session.webId], localStorage);
    expect(localStorage.getItem(key)).toBeNull();
    await act(async () => later.resolve([]));
    expect(localStorage.getItem(key)).toBeNull();
    mocks.load.mockResolvedValue([]);
  });
  it("restores daily readings on an offline reload, without reading a pod, and clears them on preference changes", async () => {
    const session = {
      mode: "demo",
      webId: "https://a.test/#me",
      storageUrl: "https://a.test/",
      displayName: "Alice",
      fetch: vi.fn(),
      reset: async () => {},
      subscribe: () => () => {},
    } satisfies PodSession;
    const key = insightsCacheKey(session);
    const Child = () => {
      const data = useInsights();
      return (
        <button type="button" onClick={data.refresh}>
          {data.status} {data.sources[0]?.series[0]?.points[0]?.value}
        </button>
      );
    };
    const host = document.createElement("div");
    const draw = async () => {
      root ??= createRoot(host);
      await act(async () =>
        root?.render(
          <InsightsProvider session={session}>
            <Child />
          </InsightsProvider>,
        ),
      );
    };
    const leave = async () => {
      await act(async () => root?.unmount());
      root = undefined;
    };
    const choice = (ready: boolean, offline: boolean) => {
      mocks.preferences = { ready, preferences: { offline } };
    };
    mocks.load.mockResolvedValue([
      {
        id: "health",
        label: "Health",
        status: "found",
        days: 1,
        series: [
          {
            id: "health.steps",
            label: "Steps",
            unit: "steps",
            aggregation: "sum",
            points: [{ at: new Date(), value: 2137 }],
          },
        ],
      },
    ]);
    choice(false, true);
    await draw();
    expect(localStorage.getItem(key)).toBeNull();
    choice(true, true);
    await draw();
    expect(localStorage.getItem(key)).toContain("2137");
    await leave();
    vi.clearAllMocks();
    mocks.connection = "offline";
    await draw();
    expect(host.textContent).toBe("ready 2137");
    await act(async () => host.querySelector("button")?.click());
    expect(mocks.load).not.toHaveBeenCalled();
    expect(mocks.seed).not.toHaveBeenCalled();
    choice(true, false);
    await draw();
    expect(localStorage.getItem(key)).toBeNull();
    await leave();
    await draw();
    expect(host.textContent).not.toContain("2137");
    expect(mocks.load).not.toHaveBeenCalled();
    mocks.connection = "online";
    await draw();
    expect(host.textContent).toBe("ready 2137");
    expect(localStorage.getItem(key)).toBeNull();
    await leave();
    mocks.load.mockResolvedValue([]);
  });
  it("subscribes, debounces online changes, preserves loaded data offline and refreshes on reconnect", async () => {
    let changed = (_url: string) => {};
    const off = vi.fn();
    const session = {
      mode: "demo",
      storageUrl: "https://a.test/",
      webId: "https://a.test/#me",
      displayName: "Fictional",
      fetch: vi.fn(),
      reset: async () => {},
      subscribe: (listener: typeof changed) => {
        changed = listener;
        return off;
      },
    } satisfies PodSession;
    function Child() {
      const state = useInsights();
      return (
        <p>
          {state.status}
          <button type="button" onClick={state.refresh}>
            Refresh
          </button>
        </p>
      );
    }
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const render = () =>
      root?.render(
        <InsightsProvider session={session}>
          <Child />
        </InsightsProvider>,
      );
    await act(async () => {
      render();
    });
    expect(host.textContent).toContain("ready");
    expect(mocks.load).toHaveBeenCalledTimes(1);
    vi.useFakeTimers();
    await act(async () => {
      changed("https://a.test/health/");
      changed("https://a.test/");
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(mocks.load).toHaveBeenCalledTimes(2);
    mocks.connection = "offline";
    await act(async () => {
      render();
    });
    await act(async () => {
      changed("https://a.test/");
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(mocks.load).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain("ready");
    mocks.connection = "online";
    await act(async () => {
      render();
    });
    expect(mocks.load).toHaveBeenCalledTimes(3);
    await act(async () => host.querySelector("button")?.click());
    expect(mocks.load).toHaveBeenCalledTimes(4);
    await act(async () => root?.unmount());
    root = undefined;
    expect(off).toHaveBeenCalled();
    host.remove();
  });
  it("reads again when it is looked at on a new day, and only then", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-11T20:00:00Z") });
    const session = {
      mode: "demo",
      storageUrl: "https://a.test/",
      webId: "https://a.test/#me",
      displayName: "Fictional",
      fetch: vi.fn(),
      reset: async () => {},
      subscribe: () => () => {},
    } satisfies PodSession;
    function Child() {
      const { sources, setOn } = useInsights();
      return (
        <button type="button" onClick={() => setOn("health", false)}>
          {sources.map((s) => s.status).join()}
        </button>
      );
    }
    mocks.load.mockResolvedValue([
      { id: "health", label: "Health", status: "found", days: 1, series: [] },
    ]);
    const host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const look = () =>
      act(async () => {
        window.dispatchEvent(new Event("focus"));
      });
    await act(async () =>
      root?.render(
        <InsightsProvider session={session}>
          <Child />
        </InsightsProvider>,
      ),
    );
    await look();
    expect(mocks.load).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date("2026-11-12T08:00:00Z"));
    // A page in the background waits until someone looks at it.
    const visible = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    await look();
    expect(mocks.load).toHaveBeenCalledTimes(1);
    visible.mockRestore();
    await look();
    expect(mocks.load).toHaveBeenCalledTimes(2);
    await look();
    expect(mocks.load).toHaveBeenCalledTimes(2);
    await act(async () => host.querySelector("button")?.click());
    expect(host.textContent).toBe("off");
    localStorage.clear();
    host.remove();
  });
  it("follows a source turned off in another tab", async () => {
    const session = {
      mode: "demo",
      storageUrl: "https://a.test/",
      webId: "https://a.test/#me",
      displayName: "Fictional",
      fetch: vi.fn(),
      reset: async () => {},
      subscribe: () => () => {},
    } satisfies PodSession;
    function Child() {
      return <p>{useInsights().sources.map((s) => s.status)}</p>;
    }
    mocks.load.mockResolvedValue([
      { id: "health", label: "Health", status: "found", days: 1, series: [] },
    ]);
    const host = document.createElement("div");
    root = createRoot(host);
    await act(async () =>
      root?.render(
        <InsightsProvider session={session}>
          <Child />
        </InsightsProvider>,
      ),
    );
    const key = `suite.insights.off.${session.webId}`;
    const told = (changed: string | null) =>
      act(async () => {
        window.dispatchEvent(new StorageEvent("storage", { key: changed }));
      });
    localStorage.setItem(key, '["health"]');
    await told("something.else");
    expect(host.textContent).toBe("found");
    await told(key);
    expect(host.textContent).toBe("off");
    // Everything stored for the site was cleared.
    localStorage.clear();
    await told(null);
    expect(host.textContent).toBe("found");
    expect(mocks.load).toHaveBeenCalledTimes(1);
  });
  it("shows an account what it read last when it comes back, and no other account", async () => {
    const session = {
      mode: "demo",
      storageUrl: "https://a.test/",
      webId: "https://a.test/#me",
      displayName: "Fictional",
      fetch: vi.fn(),
      reset: async () => {},
      subscribe: () => () => {},
    } satisfies PodSession;
    const Child = () => <p>{useInsights().status}</p>;
    const visit = async () => {
      if (root) await act(async () => root?.unmount());
      const host = document.createElement("div");
      root = createRoot(host);
      await act(async () =>
        root?.render(
          <InsightsProvider session={{ ...session }}>
            <Child />
          </InsightsProvider>,
        ),
      );
      return host.textContent;
    };
    const alice = {};
    mocks.account = alice;
    expect(await visit()).toBe("ready");
    // From here nothing answers, so only what is kept can be shown.
    mocks.load.mockReturnValue(new Promise(() => {}));
    expect(await visit()).toBe("ready");
    mocks.account = {};
    expect(await visit()).toBe("loading");
    mocks.account = alice;
    expect(await visit()).toBe("ready");
    const zone = vi
      .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockReturnValue({ timeZone: "Pacific/Auckland" } as Intl.ResolvedDateTimeFormatOptions);
    expect(await visit()).toBe("loading");
    zone.mockRestore();
    mocks.load.mockResolvedValue([]);
  });
  it("requires a provider", () => {
    function Invalid() {
      useInsights();
      return null;
    }
    // Server rendering exercises the guard without triggering the external store hook.
    expect(() => renderToString(<Invalid />)).toThrow("InsightsProvider is required");
  });
});
