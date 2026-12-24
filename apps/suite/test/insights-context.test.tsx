// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  connection: "online",
  account: undefined as object | undefined,
  seed: vi.fn().mockResolvedValue(undefined),
  load: vi.fn().mockResolvedValue([]),
}));
vi.mock("@/shell/sync/connection-state", () => ({ useConnectionState: () => mocks.connection }));
vi.mock("@/shell/session/accounts-context", () => ({
  useOptionalAccounts: () => mocks.account && { active: mocks.account },
}));
vi.mock("../src/apps/insights/demo/sample", () => ({ ensureSample: mocks.seed }));
vi.mock("../src/apps/insights/lib/sources", () => ({ loadSources: mocks.load }));

import { InsightsProvider, useInsights } from "../src/apps/insights/state/insights-context";
import type { PodSession } from "../src/lib/session/pod-session";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  vi.useRealTimers();
  mocks.connection = "online";
  mocks.account = undefined;
  vi.clearAllMocks();
});
describe("Insights provider", () => {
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
