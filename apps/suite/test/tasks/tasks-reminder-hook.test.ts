// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2-Astra
// @vitest-environment jsdom
import "./en-gb-reader";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Reminder } from "../../src/apps/tasks/lib/model/reminders";
import type { StoredTask } from "../../src/apps/tasks/lib/model/store";
import { createMemoryFiredStore } from "../../src/apps/tasks/lib/reminders/fired-store";
import type {
  ReminderEvent,
  ReminderSnapshot,
  ReminderSource,
} from "../../src/apps/tasks/lib/reminders/runner";
import type { TaskView } from "../../src/apps/tasks/lib/views/types";
import { encodeRef } from "../../src/lib/refs";
import type { AccountsContextValue } from "../../src/shell/session/accounts-provider";

const { toast } = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { dismiss: vi.fn() }) }));
vi.mock("@jeswr/suite-ui", () => ({ toast }));

type Module = typeof import("../../src/apps/tasks/state/reminders");
async function load(): Promise<Module> {
  vi.resetModules();
  return import("../../src/apps/tasks/state/reminders");
}
const now = new Date("2026-11-02T09:00:00Z");
const project = "https://pod.test/tasks/inbox.ttl";
const url = "https://pod.test/tasks/a.ttl";
const event: ReminderEvent = {
  taskUrl: url,
  title: "Call mum",
  fireTime: now,
  tag: `${url}@2026-11-02T09:00:00.000Z`,
  body: "Due today 10:00",
};

function snapshot(reminders: Reminder[], status: "loading" | "ready" = "ready"): ReminderSnapshot {
  const view = {
    url,
    title: "Call mum",
    state: "open",
    due: new Date("2026-11-02T10:00:00Z"),
    hasReminders: true,
  } as TaskView;
  const item = { url, task: { reminders } } as unknown as StoredTask;
  return {
    status,
    projects: [{ url: project }],
    tasks: { [project]: { status: "ready", items: [item] } },
    views: [view],
  };
}
class Source implements ReminderSource {
  listeners = new Set<() => void>();
  constructor(public value: ReminderSnapshot) {}
  getSnapshot = () => this.value;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  set(value: ReminderSnapshot) {
    this.value = value;
    for (const listener of this.listeners) listener();
  }
}
class FakeNotification {
  static permission: NotificationPermission = "default";
  static requestPermission = vi.fn(async () => "granted" as NotificationPermission);
  static instances: FakeNotification[] = [];
  onclick: (() => void) | null = null;
  close = vi.fn();
  constructor(
    readonly title: string,
    readonly options: NotificationOptions,
  ) {
    FakeNotification.instances.push(this);
  }
}
function action(call = 0) {
  const options = toast.mock.calls[call]?.[1] as { action: { onClick: () => void } } | undefined;
  if (!options) throw new Error(`Missing toast ${call}`);
  return options.action;
}
let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  toast.mockClear();
  FakeNotification.permission = "default";
  FakeNotification.instances = [];
  FakeNotification.requestPermission.mockClear();
  sessionStorage.clear();
  localStorage.clear();
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("fired reminder store", () => {
  it("deduplicates after reload using localStorage when IndexedDB is absent or fails", async () => {
    for (const factory of [
      undefined,
      {
        open: () => {
          throw new Error("Unavailable");
        },
      },
    ]) {
      localStorage.clear();
      vi.stubGlobal("indexedDB", factory);
      const first = await load();
      expect(await first.firedReminderStore().claim("reload")).toBe(true);
      const next = await load();
      expect(await next.firedReminderStore().claim("reload")).toBe(false);
    }
  });
  it("uses memory when localStorage is blocked or corrupt", async () => {
    vi.stubGlobal("indexedDB", undefined);
    for (const raw of ["invalid JSON", "{}"]) {
      localStorage.setItem("tasks.firedReminders", raw);
      const set = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("Quota");
      });
      const { firedReminderStore } = await load();
      expect(await firedReminderStore().claim("key")).toBe(true);
      expect(await firedReminderStore().claim("key")).toBe(false);
      set.mockRestore();
    }
    vi.stubGlobal("localStorage", undefined);
    const { firedReminderStore } = await load();
    expect(await firedReminderStore().claim("key")).toBe(true);
  });
  it("uses memory when accessing localStorage itself throws", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get: () => {
        throw new Error("Denied");
      },
    });
    try {
      const { firedReminderStore } = await load();
      expect(await firedReminderStore().claim("key")).toBe(true);
      expect(await firedReminderStore().claim("key")).toBe(false);
      expect(warn).toHaveBeenCalledWith("Tasks reminders:", expect.any(Error));
    } finally {
      if (original) Object.defineProperty(globalThis, "localStorage", original);
    }
  });
  it("writes the localStorage fallback under a Web Lock where there is one (int10 584-5)", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const request = vi.fn((_name: string, callback: () => Promise<unknown>) => callback());
    vi.stubGlobal("navigator", { locks: { request } });
    const locked = await load();
    expect(await locked.firedReminderStore().claim("locked")).toBe(true);
    expect(request).toHaveBeenCalledWith("tasks.firedReminders.v2.lock", expect.any(Function));
    // A browser without Web Locks: the unlocked fallback still claims.
    vi.stubGlobal("navigator", {});
    const bare = await load();
    expect(await bare.firedReminderStore().claim("locked")).toBe(false);
    expect(await bare.firedReminderStore().claim("bare")).toBe(true);
  });
  it("builds one durable store per tab and scopes each account's claims within it", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const remove = vi.spyOn(Storage.prototype, "removeItem");
    const { firedReminderStore } = await load();
    const alice = firedReminderStore("alice");
    const bob = firedReminderStore("bob");
    expect(bob).not.toBe(alice);
    // The legacy record is dropped once, when the tab's durable store is first built.
    expect(remove).toHaveBeenCalledOnce();
    expect(await alice.claim("same")).toBe(true);
    expect(await bob.claim("same")).toBe(true);
    expect(await alice.claim("same")).toBe(false);
  });
  it("is shared per tab and falls back to memory without IndexedDB", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const { firedReminderStore } = await load();
    const store = firedReminderStore();
    expect(firedReminderStore()).toBe(store);
    expect(await store.claim("a")).toBe(true);
    expect(await store.claim("a")).toBe(false);
  });
  it("uses IndexedDB and reports when it cannot open", async () => {
    const failure = new Error("blocked by policy");
    const open = vi.fn(() => {
      const request = {} as IDBOpenDBRequest;
      setTimeout(() => {
        Object.defineProperty(request, "error", { value: failure });
        request.onerror?.(new Event("error"));
      });
      return request;
    });
    vi.stubGlobal("indexedDB", { open });
    const { firedReminderStore } = await load();
    const store = firedReminderStore();
    expect(await store.claim("a")).toBe(true);
    expect(await store.claim("a")).toBe(false);
    expect(open).toHaveBeenCalledWith("tasks", undefined);
    expect(warn).toHaveBeenCalledWith("Tasks reminders:", failure);
  });
});

function stubServiceWorker(registration?: { showNotification: ReturnType<typeof vi.fn> }) {
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { controller: {}, getRegistration: vi.fn(async () => registration) },
  });
}
afterEach(() => {
  Reflect.deleteProperty(navigator, "serviceWorker");
});
const illegal = new TypeError("Illegal constructor");
class ThrowingNotification {
  static permission: NotificationPermission = "granted";
  static requestPermission = vi.fn();
  constructor() {
    throw illegal;
  }
}
const reminderToast = {
  id: event.tag,
  description: "Due today 10:00",
  duration: Number.POSITIVE_INFINITY,
  closeButton: true,
  action: { label: "Open", onClick: expect.any(Function) },
};

describe("reminder delivery", () => {
  it("shows a permitted notification and a persistent toast that both open the task", async () => {
    vi.stubGlobal("Notification", FakeNotification);
    FakeNotification.permission = "granted";
    const focus = vi.spyOn(window, "focus").mockImplementation(() => {});
    const open = vi.fn();
    const { deliverReminder } = await load();
    await deliverReminder(event, open);
    const [notification] = FakeNotification.instances;
    expect(notification?.title).toBe("Call mum");
    expect(notification?.options).toEqual({ body: "Due today 10:00", tag: event.tag });
    notification?.onclick?.();
    expect(focus).toHaveBeenCalled();
    expect(open).toHaveBeenCalledWith(url);
    expect(notification?.close).toHaveBeenCalled();
    expect(toast).toHaveBeenCalledExactlyOnceWith("Reminder: Call mum", reminderToast);
    open.mockClear();
    action().onClick();
    expect(open).toHaveBeenCalledWith(url);
  });
  it("uses the controlling service worker's registration when there is one", async () => {
    vi.stubGlobal("Notification", ThrowingNotification);
    const registration = { showNotification: vi.fn(async () => {}) };
    stubServiceWorker(registration);
    const { deliverReminder } = await load();
    await deliverReminder(event, vi.fn());
    expect(registration.showNotification).toHaveBeenCalledExactlyOnceWith("Call mum", {
      body: "Due today 10:00",
      tag: event.tag,
      navigate: `/tasks/inbox?task=${encodeRef(url)}`,
      data: { taskUrl: url, href: `/tasks/inbox?task=${encodeRef(url)}` },
    });
    expect(warn).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledExactlyOnceWith("Reminder: Call mum", reminderToast);
    // A controller without a registration falls back to the constructor.
    stubServiceWorker();
    vi.stubGlobal("Notification", FakeNotification);
    FakeNotification.permission = "granted";
    await deliverReminder(event, vi.fn());
    expect(FakeNotification.instances).toHaveLength(1);
  });
  it("falls back to the toast without permission, support, or a working constructor", async () => {
    const { deliverReminder } = await load();
    vi.stubGlobal("Notification", undefined);
    await deliverReminder(event, vi.fn());
    vi.stubGlobal("Notification", FakeNotification);
    FakeNotification.permission = "denied";
    await deliverReminder(event, vi.fn());
    expect(FakeNotification.instances).toEqual([]);
    vi.stubGlobal("Notification", ThrowingNotification);
    await deliverReminder(event, vi.fn());
    expect(warn).toHaveBeenCalledWith("Tasks reminders:", illegal);
    expect(toast).toHaveBeenCalledTimes(3);
  });
});

describe("what reminders promise", () => {
  it("says that they need Tasks open, and when the browser is blocking notifications", async () => {
    const { reminderPromise } = await load();
    const base =
      "Reminders appear while Tasks is open. If it's closed, you see them when you next open it, for up to a day.";
    vi.stubGlobal("Notification", undefined);
    expect(reminderPromise()).toBe(base);
    vi.stubGlobal("Notification", FakeNotification);
    FakeNotification.permission = "granted";
    expect(reminderPromise()).toBe(base);
    FakeNotification.permission = "denied";
    expect(reminderPromise()).toBe(
      `${base} Your browser is blocking notifications from this site, so keep Tasks in view to see them.`,
    );
  });
});

describe("notification permission offer", () => {
  it("offers once per session only while permission is undecided", async () => {
    const { offerNotificationPermission } = await load();
    vi.stubGlobal("Notification", undefined);
    offerNotificationPermission();
    vi.stubGlobal("Notification", FakeNotification);
    FakeNotification.permission = "denied";
    offerNotificationPermission();
    expect(toast).not.toHaveBeenCalled();
    FakeNotification.permission = "default";
    offerNotificationPermission();
    offerNotificationPermission();
    expect(toast).toHaveBeenCalledExactlyOnceWith("Get a notification when reminders are due?", {
      description: "They arrive while Tasks is open, even if you're in another tab.",
      duration: 10_000,
      action: { label: "Allow notifications", onClick: expect.any(Function) },
    });
    // The feature check's probe notification is closed at once.
    expect(FakeNotification.instances.every((probe) => probe.close.mock.calls.length)).toBe(true);
    expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
    action().onClick();
    expect(FakeNotification.requestPermission).toHaveBeenCalledOnce();
    // A reload in the same session does not ask again.
    const reloaded = await load();
    reloaded.offerNotificationPermission();
    expect(toast).toHaveBeenCalledOnce();
  });
  it("does not offer when neither a service worker nor the constructor can notify", async () => {
    ThrowingNotification.permission = "default";
    vi.stubGlobal("Notification", ThrowingNotification);
    const { offerNotificationPermission } = await load();
    offerNotificationPermission();
    expect(toast).not.toHaveBeenCalled();
    stubServiceWorker({ showNotification: vi.fn() });
    offerNotificationPermission();
    expect(toast).toHaveBeenCalledOnce();
    ThrowingNotification.permission = "granted";
  });
  it("treats a non-TypeError from the probe as a working constructor", async () => {
    vi.stubGlobal(
      "Notification",
      class {
        static permission = "default";
        constructor() {
          throw new DOMException("denied", "NotAllowedError");
        }
      },
    );
    const { offerNotificationPermission } = await load();
    offerNotificationPermission();
    expect(toast).toHaveBeenCalledOnce();
  });
  it("reports a rejected request and still limits the offer when storage is blocked", async () => {
    vi.stubGlobal("Notification", FakeNotification);
    const failure = new Error("denied by policy");
    FakeNotification.requestPermission.mockRejectedValueOnce(failure);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    const { offerNotificationPermission } = await load();
    offerNotificationPermission();
    offerNotificationPermission();
    expect(toast).toHaveBeenCalledOnce();
    action().onClick();
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith("Tasks reminders:", failure));
  });
});

describe("useReminderScheduler", () => {
  let host: HTMLElement;
  let root: Root;
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });
  function setVisibility(state: DocumentVisibilityState) {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
    document.dispatchEvent(new Event("visibilitychange"));
  }
  async function flush(ms = 0) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  }
  it("ticks after load, every five minutes and when visible, until unmounted", async () => {
    vi.useFakeTimers({ now });
    const { useReminderScheduler } = await load();
    const source = new Source(snapshot([], "loading"));
    const store = createMemoryFiredStore();
    const claim = vi.spyOn(store, "claim");
    const first = vi.fn();
    const latest = vi.fn();
    function Probe({ open }: { open: (url: string) => void }) {
      useReminderScheduler(source, open, store);
      return null;
    }
    await act(async () => root.render(createElement(Probe, { open: first })));
    await flush();
    expect(toast).not.toHaveBeenCalled();
    act(() => source.set(snapshot([{ offset: "-PT1H" }])));
    await flush();
    expect(toast).toHaveBeenCalledOnce();
    expect(toast.mock.calls[0]?.[0]).toBe("Reminder: Call mum");
    // Rows re-render with a fresh navigation callback; the toast action uses the newest one.
    await act(async () => root.render(createElement(Probe, { open: latest })));
    action().onClick();
    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledWith(url);
    act(() => source.set(snapshot([{ offset: "-PT1H" }, { offset: "-PT55M" }])));
    await flush(5 * 60_000);
    expect(toast).toHaveBeenCalledTimes(2);
    const calls = claim.mock.calls.length;
    setVisibility("hidden");
    await flush();
    expect(claim.mock.calls.length).toBe(calls);
    setVisibility("visible");
    await flush();
    expect(claim.mock.calls.length).toBe(calls + 2);
    expect((window as { tasksReminderTestHook?: unknown }).tasksReminderTestHook).toBeUndefined();
    act(() => root.unmount());
    root = createRoot(host);
    setVisibility("visible");
    await flush(15 * 60_000);
    expect(claim.mock.calls.length).toBe(calls + 2);
    expect(source.listeners.size).toBe(0);
  });
  it("leaves claims to a visible tab unless notifications are granted", async () => {
    vi.useFakeTimers({ now });
    setVisibility("hidden");
    vi.stubGlobal("Notification", FakeNotification);
    const { useReminderScheduler } = await load();
    const source = new Source(snapshot([{ offset: "-PT1H" }]));
    const store = createMemoryFiredStore();
    const claim = vi.spyOn(store, "claim");
    function Probe() {
      useReminderScheduler(source, vi.fn(), store);
      return null;
    }
    await act(async () => root.render(createElement(Probe)));
    await flush(5 * 60_000);
    expect(claim).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    // A system notification is visible from a hidden tab, so a granted tab may claim.
    FakeNotification.permission = "granted";
    await flush(5 * 60_000);
    expect(claim).toHaveBeenCalledOnce();
    expect(FakeNotification.instances).toHaveLength(1);
    expect(toast).toHaveBeenCalledOnce();
    setVisibility("visible");
  });
  it("delivers once across a strict-mode remount using the shared store", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const { useReminderScheduler } = await load();
    const source = new Source(snapshot([{ offset: "-PT1H" }]));
    function Probe() {
      useReminderScheduler(source, vi.fn());
      return null;
    }
    vi.useFakeTimers({ now });
    await act(async () => root.render(createElement(Probe)));
    act(() => root.unmount());
    root = createRoot(host);
    await act(async () => root.render(createElement(Probe)));
    await flush();
    expect(toast).toHaveBeenCalledOnce();
  });
  it("dismisses another account's reminder toasts when the scheduler starts for a new account (int10 584-6)", async () => {
    vi.useFakeTimers({ now });
    toast.dismiss.mockClear();
    const { useReminderScheduler } = await load();
    const source = new Source(snapshot([{ offset: "-PT1H" }]));
    const store = createMemoryFiredStore();
    function Probe({ webId }: { webId: string }) {
      useReminderScheduler(source, vi.fn(), store, webId);
      return null;
    }
    await act(async () => root.render(createElement(Probe, { webId: "https://a.example/#me" })));
    await flush();
    expect(toast).toHaveBeenCalledOnce();
    await act(async () => root.render(createElement(Probe, { webId: "https://a.example/#me" })));
    expect(toast.dismiss).not.toHaveBeenCalled();
    await act(async () => root.render(createElement(Probe, { webId: "https://b.example/#me" })));
    expect(toast.dismiss).toHaveBeenCalledExactlyOnceWith(event.tag);
  });
  it("keeps the same account's reminder toasts when its scheduler restarts for a new source", async () => {
    vi.useFakeTimers({ now });
    toast.dismiss.mockClear();
    const { useReminderScheduler } = await load();
    const store = createMemoryFiredStore();
    function Probe({ source, webId }: { source: Source; webId: string }) {
      useReminderScheduler(source, vi.fn(), store, webId);
      return null;
    }
    const first = new Source(snapshot([{ offset: "-PT1H" }]));
    await act(async () => root.render(createElement(Probe, { source: first, webId: "alice" })));
    await flush();
    expect(toast).toHaveBeenCalledOnce();
    // A new cache for the same account restarts the effect: the toast it showed stays.
    const second = new Source(snapshot([{ offset: "-PT1H" }]));
    await act(async () => root.render(createElement(Probe, { source: second, webId: "alice" })));
    await flush();
    expect(toast.dismiss).not.toHaveBeenCalled();
    // The restarted scheduler inherited the toast, so switching account still retires it.
    await act(async () => root.render(createElement(Probe, { source: second, webId: "bob" })));
    expect(toast.dismiss).toHaveBeenCalledExactlyOnceWith(event.tag);
  });
  it("reads the account from the source and routes its tray item to that shell account", async () => {
    vi.useFakeTimers({ now });
    const { AccountsContext } = await import("../../src/shell/session/accounts-context");
    const { localNotificationSource } = await import("../../src/shell/notifications/local-store");
    const { useReminderScheduler } = await import("../../src/apps/tasks/state/reminders");
    const source = Object.assign(new Source(snapshot([{ offset: "-PT1H" }])), {
      webId: "carol",
    });
    const store = createMemoryFiredStore();
    function Page() {
      useReminderScheduler(source, vi.fn(), store);
      return null;
    }
    const active = {
      id: "shell-carol",
      webId: "carol",
      kind: "demo",
      name: "Carol",
      storageUrl: project,
    } as const;
    // Like the provider, the check reads the live session version, not a render snapshot.
    let live = 1;
    const shell = {
      active,
      accounts: [active],
      status: "ready",
      sessionVersion: live,
      isActiveAccount: (id: string, version?: number) => id === active.id && version === live,
    } as unknown as AccountsContextValue;
    await act(async () =>
      root.render(createElement(AccountsContext.Provider, { value: shell }, createElement(Page))),
    );
    await flush();
    const signal = new AbortController().signal;
    expect(await localNotificationSource("shell-carol").list(signal)).toEqual([
      expect.objectContaining({ title: "Call mum", href: `/tasks/inbox?task=${encodeRef(url)}` }),
    ]);
    expect(toast).toHaveBeenCalledOnce();
    // A new session for the same account (sessionVersion bump) retires the old session's toast.
    toast.dismiss.mockClear();
    live = 2;
    const bumped = { ...shell, sessionVersion: live };
    await act(async () =>
      root.render(createElement(AccountsContext.Provider, { value: bumped }, createElement(Page))),
    );
    expect(toast.dismiss).toHaveBeenCalledExactlyOnceWith(event.tag);
  });
  it("delivers nothing while the shell's active account is not the Tasks account", async () => {
    vi.useFakeTimers({ now });
    const { AccountsContext } = await import("../../src/shell/session/accounts-context");
    const { localNotificationSource } = await import("../../src/shell/notifications/local-store");
    const { useReminderScheduler } = await import("../../src/apps/tasks/state/reminders");
    const source = new Source(snapshot([{ offset: "-PT1H" }]));
    const store = createMemoryFiredStore();
    function Page() {
      useReminderScheduler(source, vi.fn(), store, "dave");
      return null;
    }
    const active = {
      id: "shell-erin",
      webId: "erin",
      kind: "demo",
      name: "Erin",
      storageUrl: project,
    } as const;
    const shell = {
      active,
      accounts: [active],
      status: "ready",
      isActiveAccount: () => true,
    } as unknown as AccountsContextValue;
    await act(async () =>
      root.render(createElement(AccountsContext.Provider, { value: shell }, createElement(Page))),
    );
    await flush(5 * 60_000);
    expect(toast).not.toHaveBeenCalled();
    const signal = new AbortController().signal;
    expect(await localNotificationSource("shell-erin").list(signal)).toEqual([]);
    // Nothing was recorded, so the reminder is still due once the right account is active.
    expect(await store.keys?.()).toEqual([]);
  });
  it.each([
    true,
    false,
  ])("recovers an interrupted delivery after a full reload (Web Locks: %s)", async (locked) => {
    vi.useFakeTimers({ now });
    vi.stubGlobal("indexedDB", undefined);
    vi.stubGlobal(
      "navigator",
      locked ? { locks: { request: (_: string, run: () => Promise<unknown>) => run() } } : {},
    );
    const data = snapshot([{ offset: "-PT1H" }]);
    const source = new Source({
      ...data,
      views: data.views.map((view) => ({ ...view, created: now })),
    });
    async function mountFreshPage() {
      const { useReminderScheduler } = await load();
      function Page() {
        useReminderScheduler(source, vi.fn(), undefined, "alice");
        return null;
      }
      await act(async () => root.render(createElement(Page)));
      await flush();
    }
    // The tab disappears during its first notification. Its JS state never settles.
    vi.stubGlobal("Notification", ThrowingNotification);
    const showNotification = vi.fn(() => new Promise(() => {}));
    stubServiceWorker({ showNotification });
    await mountFreshPage();
    expect(showNotification).toHaveBeenCalledOnce();
    expect(toast).not.toHaveBeenCalled();
    act(() => root.unmount());
    root = createRoot(host);
    vi.stubGlobal("Notification", undefined);
    await mountFreshPage();
    await flush(5 * 60_000);
    expect(toast).toHaveBeenCalledExactlyOnceWith("Reminder: Call mum", reminderToast);
    act(() => root.unmount());
    root = createRoot(host);
    await mountFreshPage();
    await flush(5 * 60_000);
    expect(toast).toHaveBeenCalledOnce();
  });

  it("adds a due reminder to the active shell account's tray with a task link", async () => {
    vi.useFakeTimers({ now });
    const { AccountsContext } = await import("../../src/shell/session/accounts-context");
    const { localNotificationSource } = await import("../../src/shell/notifications/local-store");
    const { useReminderScheduler } = await import("../../src/apps/tasks/state/reminders");
    const source = new Source(snapshot([{ offset: "-PT1H" }]));
    const store = createMemoryFiredStore();
    function Page() {
      useReminderScheduler(source, vi.fn(), store, "alice");
      return null;
    }
    const active = {
      id: "shell-alice",
      webId: "alice",
      kind: "demo",
      name: "Alice",
      storageUrl: project,
    } as const;
    let live = true;
    const shell: AccountsContextValue = {
      active,
      accounts: [active],
      status: "ready",
      isActiveAccount: (id) => live && id === active.id,
      fetch,
      signIn: vi.fn(),
      signInWith: vi.fn(),
      signInDemo: vi.fn(),
      add: vi.fn(),
      switchTo: vi.fn(),
      signOut: vi.fn(),
      signOutAll: vi.fn(),
      reauth: vi.fn(),
      backendKinds: ["demo"],
    };
    await act(async () =>
      root.render(createElement(AccountsContext.Provider, { value: shell }, createElement(Page))),
    );
    await flush(5 * 60_000);
    const signal = new AbortController().signal;
    expect(await localNotificationSource("shell-alice").list(signal)).toEqual([
      expect.objectContaining({
        kind: "task",
        title: "Call mum",
        body: event.body,
        read: false,
        createdAt: now,
        href: `/tasks/inbox?task=${encodeRef(url)}`,
      }),
    ]);
    expect(await localNotificationSource("alice").list(signal)).toEqual([]);
    // The live shell can switch before React commits the new account. An in-flight
    // claim must not append another item or toast for the retired session.
    source.set(snapshot([{ offset: "-PT2H" }]));
    vi.spyOn(store, "claim").mockImplementationOnce(async () => {
      live = false;
      return true;
    });
    await flush(5 * 60_000);
    expect(await localNotificationSource("shell-alice").list(signal)).toHaveLength(1);
    expect(toast).toHaveBeenCalledOnce();
  });

  it("closes the old account's desktop reminder and retires its click handler", async () => {
    vi.useFakeTimers({ now });
    vi.stubGlobal("Notification", FakeNotification);
    FakeNotification.permission = "granted";
    const { useReminderScheduler } = await load();
    const source = new Source(snapshot([{ offset: "-PT1H" }]));
    const store = createMemoryFiredStore();
    const open = vi.fn();
    function Page({ account }: { account: string }) {
      useReminderScheduler(source, open, store, account);
      return null;
    }
    await act(async () => root.render(createElement(Page, { account: "alice" })));
    await flush();
    const notification = FakeNotification.instances[0];
    if (!notification) throw new Error("Expected an OS reminder");
    const click = notification.onclick;
    await act(async () => root.render(createElement(Page, { account: "bob" })));
    expect(notification.close).toHaveBeenCalledOnce();
    await act(async () => root.render(createElement(Page, { account: "alice" })));
    action().onClick();
    click?.();
    expect(open).not.toHaveBeenCalled();
  });

  it("closes a late worker notification on account switch without showing a stale toast", async () => {
    vi.useFakeTimers({ now });
    vi.stubGlobal("Notification", ThrowingNotification);
    let finish!: () => void;
    const showNotification = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const close = vi.fn();
    const registration = {
      showNotification,
      getNotifications: vi.fn(async (filter?: { tag: string }) =>
        filter ? [{ tag: filter.tag, close }] : [],
      ),
    };
    stubServiceWorker(registration);
    const { useReminderScheduler } = await load();
    const source = new Source(snapshot([{ offset: "-PT1H" }]));
    const store = createMemoryFiredStore();
    function Page({ account }: { account: string }) {
      useReminderScheduler(source, vi.fn(), store, account);
      return null;
    }
    await act(async () => root.render(createElement(Page, { account: "alice" })));
    await flush();
    expect(showNotification).toHaveBeenCalledOnce();
    await act(async () => root.render(createElement(Page, { account: "bob" })));
    finish();
    await flush();
    expect(close).toHaveBeenCalledOnce();
    expect(toast).not.toHaveBeenCalled();
  });

  it("skips a late worker lookup after unmount and reports a failed worker listing", async () => {
    vi.useFakeTimers({ now });
    vi.stubGlobal("Notification", ThrowingNotification);
    const failure = new Error("listing blocked");
    const showNotification = vi.fn();
    const registration = {
      showNotification,
      getNotifications: vi.fn(async () => {
        throw failure;
      }),
    };
    let finish!: (value: typeof registration) => void;
    const getRegistration = vi
      .fn()
      .mockResolvedValueOnce(registration)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
    Object.defineProperty(navigator, "serviceWorker", {
      configurable: true,
      value: { controller: {}, getRegistration },
    });
    const { useReminderScheduler } = await load();
    const source = new Source(snapshot([{ offset: "-PT1H" }]));
    function Page() {
      useReminderScheduler(source, vi.fn(), undefined, "alice");
      return null;
    }
    await act(async () => root.render(createElement(Page)));
    await flush();
    expect(warn).toHaveBeenCalledWith("Tasks reminders:", failure);
    await act(async () => root.render(null));
    finish(registration);
    await flush();
    expect(showNotification).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      "Tasks reminders:",
      expect.objectContaining({ message: "Reminder account changed during delivery." }),
    );
  });

  it("closes retired Tasks notifications left in the worker across a reload, keeping other notifications", async () => {
    vi.useFakeTimers({ now });
    const { accountFiredPrefix } = await import("../../src/apps/tasks/lib/reminders/fired-store");
    const notices = ["alice", "bob"].map((account) => ({
      tag: `tasks-reminder:${accountFiredPrefix(account)}${event.tag}`,
      close: vi.fn(),
    }));
    const legacy = { tag: event.tag, data: { taskUrl: url }, close: vi.fn() };
    notices.push({ tag: "calendar", close: vi.fn() }, legacy);
    const registration = {
      getNotifications: vi.fn(async () => notices),
      showNotification: vi.fn(),
    };
    stubServiceWorker(registration);
    const { useReminderScheduler } = await load();
    const source = new Source(snapshot([]));
    function Page() {
      useReminderScheduler(source, vi.fn(), undefined, "bob");
      return null;
    }
    await act(async () => root.render(createElement(Page)));
    await flush();
    expect(notices.map((item) => item.close.mock.calls.length)).toEqual([1, 0, 0, 1]);
    // Leaving Tasks keeps bob's own notification (review F6).
    await act(async () => root.render(null));
    expect(notices.map((item) => item.close.mock.calls.length)).toEqual([1, 0, 0, 1]);
    // The worker no longer lists it, so only the handle adopted at mount can close it when
    // Tasks starts for another account and retires bob's reminders.
    registration.getNotifications.mockResolvedValue([]);
    toast.dismiss.mockClear();
    function Carol() {
      useReminderScheduler(source, vi.fn(), undefined, "carol");
      return null;
    }
    await act(async () => root.render(createElement(Carol)));
    await flush();
    expect(notices.map((item) => item.close.mock.calls.length)).toEqual([1, 1, 0, 1]);
    expect(toast.dismiss).toHaveBeenCalledExactlyOnceWith(event.tag);
  });

  it("keeps another signed-in account's worker notifications for the tab that shows them (review F8)", async () => {
    vi.useFakeTimers({ now });
    const { accountFiredPrefix } = await import("../../src/apps/tasks/lib/reminders/fired-store");
    const notices = ["alice", "bob", "carol"].map((account) => ({
      tag: `tasks-reminder:${accountFiredPrefix(account)}${event.tag}`,
      close: vi.fn(),
    }));
    const registration = {
      getNotifications: vi.fn(async () => notices),
      showNotification: vi.fn(),
    };
    stubServiceWorker(registration);
    const { useReminderScheduler } = await load();
    const { AccountsContext } = await import("../../src/shell/session/accounts-context");
    const source = new Source(snapshot([]));
    function Page() {
      useReminderScheduler(source, vi.fn(), undefined, "bob");
      return null;
    }
    const account = (webId: string) =>
      ({ id: `shell-${webId}`, webId, kind: "demo", name: webId, storageUrl: project }) as const;
    // Alice is signed in too (another tab may have her active); Carol has signed out.
    const shell = {
      active: account("bob"),
      accounts: [account("alice"), account("bob")],
      status: "ready",
      isActiveAccount: (id: string) => id === "shell-bob",
    } as unknown as AccountsContextValue;
    await act(async () =>
      root.render(createElement(AccountsContext.Provider, { value: shell }, createElement(Page))),
    );
    await flush();
    expect(notices.map((item) => item.close.mock.calls.length)).toEqual([0, 0, 1]);
  });

  for (const [label, signedIn, closed] of [
    [
      "closes the worker notifications of a listed account whose session expired (review L9)",
      (id: string) => id !== "shell-dave",
      [0, 0, 1, 1],
    ],
    [
      "keeps every listed account's notifications when the shell cannot say who is signed in",
      undefined,
      [0, 0, 1, 0],
    ],
  ] as const) {
    it(label, async () => {
      vi.useFakeTimers({ now });
      const { accountFiredPrefix } = await import("../../src/apps/tasks/lib/reminders/fired-store");
      const notices = ["alice", "bob", "carol", "dave"].map((account) => ({
        tag: `tasks-reminder:${accountFiredPrefix(account)}${event.tag}`,
        close: vi.fn(),
      }));
      const registration = {
        getNotifications: vi.fn(async () => notices),
        showNotification: vi.fn(),
      };
      stubServiceWorker(registration);
      const { useReminderScheduler } = await load();
      const { AccountsContext } = await import("../../src/shell/session/accounts-context");
      const source = new Source(snapshot([]));
      function Page() {
        useReminderScheduler(source, vi.fn(), undefined, "bob");
        return null;
      }
      const account = (webId: string) =>
        ({ id: `shell-${webId}`, webId, kind: "demo", name: webId, storageUrl: project }) as const;
      // Dave is still listed, but his session expired; Carol has signed out.
      const shell = {
        active: account("bob"),
        accounts: [account("alice"), account("bob"), account("dave")],
        status: "ready",
        isActiveAccount: (id: string) => id === "shell-bob",
        isSignedInAccount: signedIn,
      } as unknown as AccountsContextValue;
      await act(async () =>
        root.render(createElement(AccountsContext.Provider, { value: shell }, createElement(Page))),
      );
      await flush();
      expect(notices.map((item) => item.close.mock.calls.length)).toEqual(closed);
    });
  }

  it("keeps reminders on screen when Tasks unmounts, and retires them when the account changes (review F6)", async () => {
    vi.useFakeTimers({ now });
    vi.stubGlobal("Notification", FakeNotification);
    FakeNotification.permission = "granted";
    const { useReminderScheduler } = await load();
    const { retireReminderSurfaces } = await import("../../src/apps/tasks/state/reminder-surfaces");
    const { AccountsContext } = await import("../../src/shell/session/accounts-context");
    const source = new Source(snapshot([{ offset: "-PT1H" }]));
    const store = createMemoryFiredStore();
    function Page() {
      useReminderScheduler(source, vi.fn(), store, "alice");
      return null;
    }
    const active = {
      id: "shell-alice",
      webId: "alice",
      kind: "demo",
      name: "Alice",
      storageUrl: project,
    } as const;
    let live = true;
    const shell = {
      active,
      accounts: [active],
      status: "ready",
      isActiveAccount: (id: string) => live && id === active.id,
    } as unknown as AccountsContextValue;
    await act(async () =>
      root.render(createElement(AccountsContext.Provider, { value: shell }, createElement(Page))),
    );
    await flush();
    expect(toast).toHaveBeenCalledOnce();
    toast.dismiss.mockClear();
    // Leaving Tasks for another app of the same account keeps them.
    await act(async () => root.render(null));
    await flush();
    retireReminderSurfaces();
    expect(FakeNotification.instances[0]?.close).not.toHaveBeenCalled();
    expect(toast.dismiss).not.toHaveBeenCalled();
    // The shell switches account: the provider retires them, once.
    live = false;
    retireReminderSurfaces();
    retireReminderSurfaces();
    expect(FakeNotification.instances[0]?.close).toHaveBeenCalledOnce();
    expect(toast.dismiss).toHaveBeenCalledExactlyOnceWith(event.tag);
  });

  it("deletes only the account's reminder items from its tray (review F7)", async () => {
    const { addLocalNotification, localNotificationSource } = await import(
      "../../src/shell/notifications/local-store"
    );
    const { clearReminderTray } = await import("../../src/apps/tasks/state/reminder-surfaces");
    const item = { kind: "task", title: "Call mum", createdAt: now, read: false } as const;
    await addLocalNotification("shell-f7", { ...item, id: "tasks-reminder:abc:one" });
    await addLocalNotification("shell-f7", { ...item, id: "legacy-warning" });
    await addLocalNotification("shell-other", { ...item, id: "tasks-reminder:def:two" });
    await clearReminderTray("shell-f7");
    const signal = new AbortController().signal;
    expect((await localNotificationSource("shell-f7").list(signal)).map(({ id }) => id)).toEqual([
      "legacy-warning",
    ]);
    expect((await localNotificationSource("shell-other").list(signal)).map(({ id }) => id)).toEqual(
      ["tasks-reminder:def:two"],
    );
  });

  it("reports tick errors without delivering", async () => {
    const { useReminderScheduler } = await load();
    const source = new Source(snapshot([{ offset: "P1M" }]));
    function Probe() {
      useReminderScheduler(source, vi.fn(), createMemoryFiredStore());
      return null;
    }
    await act(async () => root.render(createElement(Probe)));
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith("Tasks reminders:", expect.any(TypeError)),
    );
    expect(toast).not.toHaveBeenCalled();
  });
  it("exposes a clock and tick hook only in dev fixture builds", async () => {
    vi.stubEnv("NEXT_PUBLIC_DEV_FIXTURES", "1");
    const { useReminderScheduler } = await load();
    const source = new Source(snapshot([], "loading"));
    function Probe() {
      useReminderScheduler(source, vi.fn(), createMemoryFiredStore());
      return null;
    }
    await act(async () => root.render(createElement(Probe)));
    const hook = (
      window as {
        tasksReminderTestHook?: {
          setNow(value: string | number | null): void;
          tick(): Promise<number>;
        };
      }
    ).tasksReminderTestHook;
    if (!hook) throw new Error("Expected the dev reminder hook");
    expect(await hook.tick()).toBe(-1);
    source.value = snapshot([{ offset: "PT0S" }]);
    hook.setNow("2026-11-02T09:59:00Z");
    expect(await hook.tick()).toBe(0);
    hook.setNow(Date.parse("2026-11-02T10:00:00Z"));
    expect(await hook.tick()).toBe(1);
    hook.setNow(null);
    expect(await hook.tick()).toBe(0);
    act(() => root.unmount());
    root = createRoot(host);
    expect((window as { tasksReminderTestHook?: unknown }).tasksReminderTestHook).toBeUndefined();
  });
});
