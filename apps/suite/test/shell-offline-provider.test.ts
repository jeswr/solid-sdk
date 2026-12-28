// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6
import { createRequire } from "node:module";
import { act as reactAct } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h } from "./drive-ui-dom";

const requireUi = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
);
const { cleanup, render, screen } = requireUi(
  "@testing-library/react",
) as typeof import("../../../packages/suite-ui/node_modules/@testing-library/react");
const fixture = vi.hoisted(() => ({
  account: {
    active: { id: "one", kind: "demo", storageUrl: "https://example.org/" },
    status: "ready",
    unverified: false,
    isActiveAccount: (id: string): boolean => fixture.account.active.id === id,
  },
  settings: { preferences: { offline: true, offlineHintSeen: true }, ready: true, update: vi.fn() },
  pathname: "/drive/my",
  state: "online" as "online" | "offline" | "reconnecting",
  listeners: new Set<() => void>(),
  remember: vi.fn(),
  options: undefined as undefined | import("../src/shell/lib/connectivity").ConnectivityOptions,
  browser: { online: vi.fn(), offline: vi.fn() },
  probe: vi.fn(async () => true),
  session: null as null | { storage: unknown; adapter?: unknown },
  toast: Object.assign(vi.fn(), { dismiss: vi.fn() }),
}));
vi.mock("../src/shell/session/accounts-provider", () => ({ useAccounts: () => fixture.account }));
vi.mock("../src/shell/settings/preferences", () => ({ useAllPreferences: () => fixture.settings }));
vi.mock("next/navigation", () => ({ usePathname: () => fixture.pathname }));
vi.mock("../src/shell/sync/service-worker", () => ({ rememberPage: fixture.remember }));
vi.mock("../src/shell/sync/outbox-session", () => ({ useOutboxSession: () => fixture.session }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  toast: fixture.toast,
}));
vi.mock("../src/shell/lib/connectivity", async (original) => ({
  ...(await original<typeof import("../src/shell/lib/connectivity")>()),
  probeReachable: fixture.probe,
  createConnectivity: (options: import("../src/shell/lib/connectivity").ConnectivityOptions) => {
    fixture.options = options;
    return {
      ...fixture.browser,
      getState: () => fixture.state,
      subscribe: (listener: () => void) => {
        fixture.listeners.add(listener);
        return () => fixture.listeners.delete(listener);
      },
    };
  },
}));

import { walletCacheKey } from "../src/apps/wallet/state/offline-cache-key";
import { createLocalOutbox, type Outbox } from "../src/shell/lib/outbox";
import { clearRecentItems } from "../src/shell/lib/recent-items-storage";
import {
  localOutboxFactory,
  OfflineProvider,
  OutboxFactoryContext,
  useOutbox,
  useRecentTitle,
} from "../src/shell/sync/offline-provider";
import { offlineHint } from "../src/shell/sync/offline-words";
import { useSyncSnapshot } from "../src/shell/sync/online";
import { useNeedsConnection } from "../src/shell/sync/requires-online";

function Snapshot() {
  return h("p", {
    "data-testid": "snapshot",
    children: JSON.stringify({
      online: useSyncSnapshot().online,
      disabled: useNeedsConnection().disabled,
    }),
  });
}
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  sessionStorage.clear();
  fixture.state = "online";
  fixture.account.active.id = "one";
  fixture.account.unverified = false;
  fixture.settings.preferences.offline = true;
  fixture.settings.ready = true;
  fixture.pathname = "/drive/my";
  fixture.remember.mockClear();
  fixture.session = null;
  fixture.toast.mockClear();
  fixture.toast.dismiss.mockClear();
  fixture.settings.update.mockClear();
  fixture.settings.preferences.offlineHintSeen = true;
  fixture.account.active.kind = "demo";
  document.title = "Drive · Solid Suite";
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
const tick = async (ms = 0) => {
  await reactAct(async () => {
    vi.advanceTimersByTime(ms);
  });
};
const connection = async (state: typeof fixture.state) => {
  await reactAct(async () => {
    fixture.state = state;
    for (const listener of fixture.listeners) listener();
  });
};

it("a late title cannot refill the recent list after clearing saved copies", async () => {
  const view = render(h(OfflineProvider, { children: h(Snapshot) }));
  clearRecentItems(localStorage);
  document.title = "Late title · Drive · Solid Suite";
  await tick();
  expect(localStorage.getItem("suite.recent.v1.one")).toBeNull();
  fixture.pathname = "/docs";
  view.rerender(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  expect(localStorage.getItem("suite.recent.v1.one")).toContain("/docs");
});

it.each([
  "suite.recent.v1.one",
  null,
])("a tab with an open page respects a clear of %s in another tab", async (cleared) => {
  const view = render(h(OfflineProvider, { children: h(Snapshot) }));
  const key = "suite.recent.v1.one";
  window.dispatchEvent(new window.StorageEvent("storage", { key: "suite.recent.v1.two" }));
  window.dispatchEvent(new window.StorageEvent("storage", { key, newValue: "[]" }));
  await tick();
  const oldValue = localStorage.getItem(key);
  expect(oldValue).toContain("/drive/my");
  localStorage.removeItem(key);
  await reactAct(async () => {
    window.dispatchEvent(
      new window.StorageEvent("storage", { key: cleared, oldValue, newValue: null }),
    );
  });
  document.title = "Late title · Drive · Solid Suite";
  await tick();
  expect(localStorage.getItem(key)).toBeNull();
  fixture.pathname = "/docs";
  view.rerender(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  expect(localStorage.getItem(key)).toContain("/docs");
});

it("honours opt-out before recording, clears history when disabled and leaves other accounts", async () => {
  localStorage.setItem("suite.recent.v1.two", "[]");
  fixture.settings.ready = false;
  const view = render(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  expect(fixture.remember).not.toHaveBeenCalled();
  fixture.settings.ready = true;
  view.rerender(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  expect(JSON.parse(localStorage.getItem("suite.recent.v1.one") ?? "[]")).toMatchObject([
    { href: "/drive/my", title: "Drive" },
  ]);
  fixture.remember.mockClear();
  fixture.settings.preferences.offline = false;
  view.rerender(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  expect(localStorage.getItem("suite.recent.v1.one")).toBeNull();
  expect(localStorage.getItem("suite.recent.v1.two")).toBe("[]");
  fixture.pathname = "/docs";
  view.rerender(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  expect(localStorage.getItem("suite.recent.v1.one")).toBeNull();
  expect(fixture.remember).not.toHaveBeenCalled();
});

// Only an open Wallet used to notice, so its cards stayed on the device until it was next opened.
it("removes the apps' saved copies when Offline is turned off, wherever the person is", async () => {
  const webId = "https://example.org/#me";
  const wallet = walletCacheKey(webId, "https://example.org/");
  const other = walletCacheKey(webId, "https://second.example/");
  Object.assign(fixture.account.active, { webId });
  fixture.pathname = "/settings/offline";
  for (const key of [wallet, other]) localStorage.setItem(key, "{}");
  const view = render(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  expect(localStorage.getItem(wallet)).toBe("{}");
  fixture.settings.preferences.offline = false;
  view.rerender(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  expect(localStorage.getItem(wallet)).toBeNull();
  expect(localStorage.getItem(other)).toBe("{}");
  Reflect.deleteProperty(fixture.account.active, "webId");
});

// Slides, Forms and others show every item on one path, so history opened the list instead.
it("keeps what names the item in the address, one entry for each item", async () => {
  fixture.pathname = "/slides";
  window.history.replaceState(null, "", "/slides?deck=one&panel=notes");
  document.title = "Launch · Slides · Solid Suite";
  render(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  // Another deck, on the same path.
  window.history.replaceState(null, "", "/slides?deck=two");
  await reactAct(async () => {
    document.title = "Review · Slides · Solid Suite";
  });
  await tick();
  // A new name for it is not another entry.
  await reactAct(async () => {
    document.title = "Yearly review · Slides · Solid Suite";
  });
  await tick();
  window.history.replaceState(null, "", "/drive/my");
  expect(JSON.parse(localStorage.getItem("suite.recent.v1.one") ?? "[]")).toMatchObject([
    { href: "/slides?deck=two", title: "Yearly review" },
    { href: "/slides?deck=one", title: "Launch" },
  ]);
});

it("records a route's title after navigation and disconnects the previous title observer", async () => {
  const view = render(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  fixture.pathname = "/docs";
  view.rerender(h(OfflineProvider, { children: h(Snapshot) }));
  await reactAct(async () => {
    document.title = "Documents · Solid Suite";
  });
  await tick();
  const recent = JSON.parse(localStorage.getItem("suite.recent.v1.one") ?? "[]");
  expect(recent).toMatchObject([
    { href: "/docs", title: "Documents" },
    { href: "/drive/my", title: "Drive" },
  ]);
});

it("never copies the open page into the next account's history after a switch or sign-out", async () => {
  document.title = "Salary review · Docs · Solid Suite";
  fixture.pathname = "/docs/d/salary";
  const view = render(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  expect(JSON.parse(localStorage.getItem("suite.recent.v1.one") ?? "[]")).toHaveLength(1);
  fixture.remember.mockClear();
  fixture.account.active.id = "two";
  view.rerender(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  // A later re-run on the same page (preferences settling for the new account) still skips it.
  fixture.settings.ready = false;
  view.rerender(h(OfflineProvider, { children: h(Snapshot) }));
  fixture.settings.ready = true;
  view.rerender(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  expect(localStorage.getItem("suite.recent.v1.two")).toBeNull();
  expect(fixture.remember).not.toHaveBeenCalled();
  fixture.pathname = "/drive/my";
  view.rerender(h(OfflineProvider, { children: h(Snapshot) }));
  await reactAct(async () => {
    document.title = "Drive · Solid Suite";
  });
  await tick();
  expect(JSON.parse(localStorage.getItem("suite.recent.v1.two") ?? "[]")).toMatchObject([
    { href: "/drive/my", title: "Drive" },
  ]);
  expect(fixture.remember).toHaveBeenCalledWith("/drive/my");
});

it("still skips the previous account's page when sign-in returns the new account to it", async () => {
  document.title = "Salary review · Docs · Solid Suite";
  fixture.pathname = "/docs/d/salary";
  const first = render(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  // "Add another account" leaves the suite layout for /signin, then comes back to the same page.
  first.unmount();
  fixture.account.active.id = "two";
  fixture.remember.mockClear();
  const second = render(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  expect(localStorage.getItem("suite.recent.v1.two")).toBeNull();
  // A reload on that page still skips it; navigating elsewhere ends the skip.
  second.unmount();
  const third = render(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  expect(localStorage.getItem("suite.recent.v1.two")).toBeNull();
  expect(fixture.remember).not.toHaveBeenCalled();
  fixture.pathname = "/drive/my";
  third.rerender(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  expect(JSON.parse(localStorage.getItem("suite.recent.v1.two") ?? "[]")).toMatchObject([
    { href: "/drive/my" },
  ]);
});

it("starts fresh when this tab's last-seen record is malformed", async () => {
  sessionStorage.setItem("suite.recent.last-seen.v2", '{"accountId":1}');
  render(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  expect(JSON.parse(localStorage.getItem("suite.recent.v1.one") ?? "[]")).toHaveLength(1);
});

function Named({ title }: { title: string }) {
  useRecentTitle(title);
  return null;
}

it("records the title a shell page names over a document title Next resets", async () => {
  document.title = "Solid Suite";
  fixture.pathname = "/notifications";
  const tree = (title: string) => h(OfflineProvider, { children: h(Named, { title }) });
  const view = render(tree("Notifications · Home · Solid Suite"));
  await tick();
  expect(JSON.parse(localStorage.getItem("suite.recent.v1.one") ?? "[]")).toMatchObject([
    { href: "/notifications", title: "Notifications" },
  ]);
  // A name given for one path never labels the next, and the suite's own name labels nothing.
  fixture.pathname = "/search";
  view.rerender(h(OfflineProvider, { children: null }));
  await tick();
  expect(JSON.parse(localStorage.getItem("suite.recent.v1.one") ?? "[]")).toMatchObject([
    { href: "/notifications", title: "Notifications" },
  ]);
});

it("does not save excluded pages such as onboarding for offline use", async () => {
  fixture.pathname = "/onboarding";
  render(h(OfflineProvider, { children: h(Snapshot) }));
  await tick();
  expect(fixture.remember).not.toHaveBeenCalled();
  expect(localStorage.getItem("suite.recent.v1.one")).toBeNull();
});

it("flushes an outbox on its initial online binding, on account change and after reconnect", async () => {
  const make = () =>
    createLocalOutbox({ storage: null, key: "test", now: () => new Date(), newId: () => "id" });
  const first = make();
  const second = make();
  const one = vi.spyOn(first, "reconnected");
  const two = vi.spyOn(second, "reconnected");
  const factory = (id: string) => (id === "one" ? first : second);
  const tree = () =>
    h(OutboxFactoryContext.Provider, {
      value: factory,
      children: h(OfflineProvider, { children: h(Snapshot) }),
    });
  const view = render(tree());
  expect(one).toHaveBeenCalledOnce();
  fixture.account.active.id = "two";
  view.rerender(tree());
  expect(two).toHaveBeenCalledOnce();
  await connection("reconnecting");
  expect(screen.getByTestId("snapshot").textContent).toBe('{"online":false,"disabled":true}');
  expect(two).toHaveBeenCalledOnce();
  await connection("online");
  expect(two).toHaveBeenCalledTimes(2);
  expect(screen.getByTestId("snapshot").textContent).toBe('{"online":true,"disabled":false}');
});

it("debounces connection announcements and suppresses short flaps", async () => {
  render(h(OfflineProvider, { children: h(Snapshot) }));
  const status = screen.getByRole("status");
  expect(status.textContent).toBe("");
  await connection("offline");
  await tick(499);
  expect(status.textContent).toBe("");
  await connection("reconnecting");
  await tick(500);
  expect(status.textContent).toBe("Reconnecting…");
  await connection("offline");
  await tick(500);
  expect(status.textContent).toBe("You're offline");
  await connection("online");
  await tick(500);
  expect(status.textContent).toBe("Back online");
});

it("passes unreadable records and the last sync to the sheet, (sst-07e9)", async () => {
  const local = createLocalOutbox({
    storage: null,
    key: "test",
    now: () => new Date(5000),
    newId: () => "id",
  });
  let snapshot = local.getSnapshot();
  const durable: Outbox = {
    ...local,
    getSnapshot: () => snapshot,
    discardUnreadable: vi.fn(async () => {}),
  };
  let binding: ReturnType<typeof useOutbox> | undefined;
  function Sheet() {
    binding = useOutbox();
    const sync = useSyncSnapshot();
    return h("p", {
      "data-testid": "sheet",
      children: JSON.stringify({ unreadable: sync.unreadable, synced: sync.lastSyncedAt }),
    });
  }
  const tree = (outbox: Outbox) =>
    h(OutboxFactoryContext.Provider, {
      value: () => outbox,
      children: h(OfflineProvider, { children: h(Sheet) }),
    });
  const view = render(tree(durable));
  expect(screen.getByTestId("sheet").textContent).toBe("{}");
  snapshot = {
    ...snapshot,
    unreadable: [{ id: "invalid:1", conflict: true }],
    lastSyncedAt: new Date(0),
  };
  view.rerender(tree({ ...durable }));
  expect(JSON.parse(screen.getByTestId("sheet").textContent ?? "")).toEqual({
    unreadable: [{ id: "invalid:1", conflict: true }],
    synced: new Date(0).toISOString(),
  });
  // Discards are scheduled through useDeferredDiscard (shell-deferred-discard.test.tsx).
  expect(binding).not.toHaveProperty("discard");
  view.rerender(tree(local));
  const resolve = vi.spyOn(local, "resolve");
  expect(binding?.enqueue({ label: "Note", where: "/" })).toBe("id");
  await binding?.retry("id");
  await binding?.retryAll();
  await binding?.resolve("c", "mine");
  expect(resolve).toHaveBeenCalledWith("c", "mine");
});

// sst-e596: the remaining paths of offline-provider.tsx.
const storage = (key: string | null) => Object.assign(new Event("storage"), { key });
it("wires the shell monitor to browser events, its probe and window timers", async () => {
  render(h(OfflineProvider, { children: h(Snapshot) }));
  const options = fixture.options;
  if (!options) throw new Error("Expected the connectivity monitor");
  window.dispatchEvent(new Event("online"));
  window.dispatchEvent(new Event("offline"));
  expect(fixture.browser.online).toHaveBeenCalled();
  expect(fixture.browser.offline).toHaveBeenCalled();
  const previous = Reflect.get(globalThis, "location");
  vi.stubGlobal("location", { origin: "https://suite.example" });
  await expect(options.probe()).resolves.toBe(true);
  vi.stubGlobal("location", previous);
  expect(fixture.probe).toHaveBeenCalled();
  const callback = vi.fn();
  const handle = options.timers.setTimeout(callback, 10);
  options.timers.clearTimeout(handle);
  options.timers.setTimeout(callback, 10);
  await tick(10);
  expect(callback).toHaveBeenCalledOnce();
  expect(options.timers.now()).toBe(Date.now());
});

it("is inert outside the provider", async () => {
  let binding: ReturnType<typeof useOutbox> | undefined;
  function Outside() {
    binding = useOutbox();
    useRecentTitle("Lonely page");
    useRecentTitle(undefined);
    return null;
  }
  render(h(Outside));
  expect(binding?.snapshot).toMatchObject({ pending: [], conflicts: [] });
  expect(binding?.enqueue({ label: "Note", where: "/" })).toBeNull();
  await expect(binding?.retry("x")).resolves.toBeUndefined();
  await expect(binding?.retryAll()).resolves.toBeUndefined();
  await expect(binding?.resolve("x", "mine")).resolves.toBeUndefined();
});

it("gives demo accounts one local outbox each and reloads it from other tabs", async () => {
  let binding: ReturnType<typeof useOutbox> | undefined;
  function Probe() {
    binding = useOutbox();
    return null;
  }
  fixture.account.active.id = "local-demo";
  const view = render(h(OfflineProvider, { children: h(Probe) }));
  const outbox = localOutboxFactory("local-demo");
  expect(localOutboxFactory("local-demo")).toBe(outbox);
  expect(binding?.enqueue({ label: "Note", where: "/notes" })).toEqual(expect.any(String));
  const reload = vi.spyOn(outbox, "reload");
  window.dispatchEvent(storage("unrelated"));
  expect(reload).not.toHaveBeenCalled();
  window.dispatchEvent(storage(null));
  expect(reload).toHaveBeenCalledOnce();
  view.unmount();
  window.dispatchEvent(storage(null));
  expect(reload).toHaveBeenCalledOnce();
});

it("keeps a local outbox in memory when browser storage is blocked", () => {
  const storage = vi.spyOn(window, "localStorage", "get").mockImplementation(() => {
    throw new Error("blocked");
  });
  try {
    const outbox = localOutboxFactory("blocked-demo");
    expect(outbox.enqueue({ label: "Note", where: "/" })).toEqual(expect.any(String));
  } finally {
    storage.mockRestore();
  }
});

it("uses the signed-in session's outbox and flushes it only once its storage is known", async () => {
  const adapter = createLocalOutbox({
    storage: null,
    key: "solid",
    now: () => new Date(),
    newId: () => "id",
  });
  const reconnected = vi.spyOn(adapter, "reconnected");
  fixture.account.active.kind = "solid";
  fixture.session = { storage: undefined, adapter };
  let binding: ReturnType<typeof useOutbox> | undefined;
  function Probe() {
    binding = useOutbox();
    return null;
  }
  const view = render(h(OfflineProvider, { children: h(Probe) }));
  expect(binding?.enqueue({ label: "Note", where: "/" })).toBe("id");
  expect(reconnected).not.toHaveBeenCalled();
  fixture.session = { storage: {}, adapter };
  view.rerender(h(OfflineProvider, { children: h(Probe) }));
  expect(reconnected).toHaveBeenCalledOnce();
  fixture.session = null;
  view.rerender(h(OfflineProvider, { children: h(Probe) }));
  expect(binding?.enqueue({ label: "Note", where: "/" })).toBeNull();
});

it.each(["events", "recipes"])("keeps the offline hint away from %s form actions", async (app) => {
  fixture.pathname = `/${app}`;
  fixture.settings.preferences.offlineHintSeen = false;
  render(h(OfflineProvider, { children: h(Snapshot) }));
  await connection("offline");
  expect(fixture.toast).toHaveBeenCalledWith(expect.stringContaining("Reconnect to save"), {
    duration: 8000,
    position: "top-center",
  });
});

it("explains offline use once per account, the first time it goes offline", async () => {
  fixture.settings.preferences.offlineHintSeen = false;
  fixture.toast.mockReturnValueOnce("hint");
  const view = render(h(OfflineProvider, { children: h(Snapshot) }));
  expect(fixture.toast).not.toHaveBeenCalled();
  await connection("offline");
  expect(fixture.toast).toHaveBeenCalledWith(
    // Drive doesn't keep changes made without a connection.
    "You're offline. Some changes can't be saved until you're back.",
    { duration: 8000 },
  );
  expect(fixture.settings.update).toHaveBeenCalledWith("offlineHintSeen", true);
  expect(fixture.toast.dismiss).not.toHaveBeenCalled();
  // The preference write may lag: this tab never repeats the hint for the same account.
  await connection("online");
  expect(fixture.toast.dismiss).toHaveBeenCalledExactlyOnceWith("hint");
  await connection("offline");
  view.rerender(h(OfflineProvider, { children: h(Snapshot) }));
  expect(fixture.toast).toHaveBeenCalledOnce();
  fixture.settings.preferences.offlineHintSeen = true;
  fixture.account.active.id = "two";
  view.rerender(h(OfflineProvider, { children: h(Snapshot) }));
  expect(fixture.toast).toHaveBeenCalledOnce();
});

it("promises to keep changes only in an app that does", () => {
  expect(offlineHint({ slug: "notes", name: "Notes" })).toBe(
    "You're offline. Changes in Notes are saved on this device and sync when you reconnect.",
  );
  const plain = "You're offline. Some changes can't be saved until you're back.";
  expect(offlineHint({ slug: "mail", name: "Mail" })).toBe(plain);
  expect(offlineHint()).toBe(plain);
});

it("says which changes need a connection in Events and Recipes", () => {
  expect(offlineHint({ slug: "events", name: "Events" })).toBe(
    "You're offline. Reconnect to save events or send replies.",
  );
  expect(offlineHint({ slug: "recipes", name: "Recipes" })).toBe(
    "You're offline. You can use your shopping list. Reconnect to save recipes.",
  );
});

it("keeps a later page name when an earlier one unmounts, and absorbs a failed flush", async () => {
  document.title = "Solid Suite";
  fixture.pathname = "/notifications";
  const failing = createLocalOutbox({
    storage: null,
    key: "failing",
    now: () => new Date(),
    newId: () => "id",
  });
  const reconnected = vi.spyOn(failing, "reconnected").mockRejectedValue(new Error("cancelled"));
  const tree = (first: boolean) =>
    h(OutboxFactoryContext.Provider, {
      value: () => failing,
      children: h(OfflineProvider, {
        children: [
          first && h(Named, { key: "a", title: "First name" }),
          h(Named, { key: "b", title: "Second name" }),
        ],
      }),
    });
  const view = render(tree(true));
  view.rerender(tree(false));
  await tick();
  expect(reconnected).toHaveBeenCalled();
  expect(JSON.parse(localStorage.getItem("suite.recent.v1.one") ?? "[]")).toMatchObject([
    { href: "/notifications", title: "Second name" },
  ]);
});

it("keeps changes waiting and refuses online-only actions while sign-in is unchecked", async () => {
  const adapter = localOutboxFactory("unchecked");
  const reconnect = vi.spyOn(adapter, "reconnected");
  fixture.account.active.kind = "solid";
  fixture.account.unverified = true;
  fixture.session = { storage: {}, adapter };
  const tree = () => h(OfflineProvider, { children: h(Snapshot) });
  const view = render(tree());
  expect(screen.getByTestId("snapshot").textContent).toBe('{"online":false,"disabled":true}');
  await connection("offline");
  await tick(510);
  expect(screen.getByRole("status").textContent).toBe("You're offline");
  await connection("online");
  await tick(510);
  expect(screen.getByRole("status").textContent).toBe("Reconnecting…");
  expect(reconnect).not.toHaveBeenCalled();
  fixture.account.unverified = false;
  view.rerender(tree());
  expect(reconnect).toHaveBeenCalledOnce();
  expect(screen.getByTestId("snapshot").textContent).toBe('{"online":true,"disabled":false}');
});

it("drops a scheduled history write if the account changes before React can clean it up", async () => {
  render(h(OfflineProvider, { children: h(Snapshot) }));
  fixture.account.active.id = "two";
  await tick();
  expect(localStorage.getItem("suite.recent.v1.one")).toBeNull();
  expect(localStorage.getItem("suite.recent.v1.two")).toBeNull();
});
