// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Fable 5.2
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearSavedCopies } from "../src/shell/lib/settings-offline";
import { AccountsContext } from "../src/shell/session/accounts-context";
import {
  clearRememberedPages,
  RememberedPagesAccountGuard,
  reconcileRememberedPages,
  rememberPage,
  ServiceWorkerRegistration,
} from "../src/shell/sync/service-worker";
import { act, h, mount } from "./drive-ui-dom";

function caches(names: string[]) {
  const stored = new Set(names);
  return {
    stored,
    keys: async () => [...stored],
    delete: async (name: string) => stored.delete(name),
  };
}
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
const OWNER = "suite.sw.pages-owner";
const ALL = ["suite-pages-v1", "app-shell-v1", "suite-other", "other"];

afterEach(() => {
  localStorage.clear();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("clearRememberedPages", () => {
  it("deletes only the remembered-page caches", async () => {
    const store = caches(ALL);
    await clearRememberedPages(store);
    expect([...store.stored]).toEqual(["app-shell-v1", "suite-other", "other"]);
  });
  it("tolerates missing or failing cache storage", async () => {
    await clearRememberedPages(undefined);
    await clearRememberedPages({
      keys: async () => {
        throw new Error("blocked");
      },
      delete: async () => true,
    });
  });
});

describe("reconcileRememberedPages", () => {
  it("clears when the account changes or signs out, and keeps them for the same account", async () => {
    const store = caches(ALL);
    expect(await reconcileRememberedPages("alice", localStorage, store)).toBe(true);
    store.stored.add("suite-pages-v1");
    expect(await reconcileRememberedPages("alice", localStorage, store)).toBe(false);
    expect(store.stored.has("suite-pages-v1")).toBe(true);
    expect(await reconcileRememberedPages("bob", localStorage, store)).toBe(true);
    expect(store.stored.has("suite-pages-v1")).toBe(false);
    store.stored.add("suite-pages-v1");
    expect(await reconcileRememberedPages(null, localStorage, store)).toBe(true);
    expect(localStorage.getItem(OWNER)).toBe("");
    expect(store.stored.has("suite-pages-v1")).toBe(false);
  });
  it("records a salted hash, never the account id, and nothing identifying when signed out", async () => {
    const webId = "solid:https://alice.example/profile/card#me";
    const store = caches(ALL);
    await reconcileRememberedPages(webId, localStorage, store);
    const owner = localStorage.getItem(OWNER) ?? "";
    expect(owner).toMatch(/^[0-9a-f]{32}$/);
    const dump = JSON.stringify({ ...localStorage });
    expect(dump).not.toContain("alice");
    expect(dump).not.toContain(webId);
    // The same account on the same device is recognised; a different salt yields a different token.
    expect(await reconcileRememberedPages(webId, localStorage, store)).toBe(false);
    await reconcileRememberedPages(null, localStorage, store);
    expect(localStorage.getItem(OWNER)).toBe("");
    expect(JSON.stringify({ ...localStorage })).not.toContain("alice");
  });
  it("clears the caches before it records the new owner", async () => {
    const order: string[] = [];
    const store = {
      keys: async () => ["suite-pages-v1"],
      delete: async () => {
        order.push("clear");
        return true;
      },
    };
    const storage = {
      getItem: (key: string) => localStorage.getItem(key),
      setItem: (key: string, value: string) => {
        if (key === OWNER) order.push("owner");
        localStorage.setItem(key, value);
      },
    };
    await reconcileRememberedPages("bob", storage, store);
    expect(order).toEqual(["clear", "owner"]);
  });
  it("tells every worker to forget pages, so in-flight writes are discarded", async () => {
    const post = vi.fn();
    vi.stubGlobal("navigator", {
      serviceWorker: {
        getRegistration: async () => ({
          installing: { postMessage: post },
          waiting: null,
          active: { postMessage: post },
        }),
      },
    });
    await clearRememberedPages(caches(ALL));
    expect(post).toHaveBeenCalledTimes(2);
    expect(post).toHaveBeenCalledWith({ type: "forget-pages" });
  });
  it("waits for the controlling worker to finish clearing before reporting success", async () => {
    const pending = Promise.withResolvers<MessagePort>();
    const store = caches(ALL);
    const active = {
      postMessage(message: unknown, ports: MessagePort[] = []) {
        expect(message).toEqual({ type: "forget-pages" });
        pending.resolve(ports[0] as MessagePort);
      },
    };
    const browser = globalThis.navigator;
    vi.stubGlobal("navigator", {
      serviceWorker: { controller: active, getRegistration: async () => ({ active }) },
    });
    try {
      const done = vi.fn();
      const clear = clearSavedCopies({ cacheStorage: store }).then(done);
      const port = await pending.promise;
      expect(port).toBeDefined();
      await settle();
      expect(done).not.toHaveBeenCalled();
      port.postMessage("forgotten");
      port.close();
      await clear;
      expect(done).toHaveBeenCalledOnce();
    } finally {
      vi.stubGlobal("navigator", browser);
    }
  });
  it("still clears when hashing or storage is unavailable", async () => {
    const crypto = globalThis.crypto;
    vi.stubGlobal("crypto", {});
    try {
      const store = caches(ALL);
      expect(await reconcileRememberedPages("alice", localStorage, store)).toBe(true);
      store.stored.add("suite-pages-v1");
      // The owner token cannot be recomputed, so it never matches and pages are never kept.
      expect(await reconcileRememberedPages("alice", localStorage, store)).toBe(true);
      expect(store.stored.has("suite-pages-v1")).toBe(false);
    } finally {
      vi.stubGlobal("crypto", crypto);
    }
  });
  it("clears when storage is blocked", async () => {
    const store = caches(ALL);
    const blocked = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    };
    expect(await reconcileRememberedPages("alice", blocked, store)).toBe(true);
    expect(await reconcileRememberedPages("alice", undefined, store)).toBe(true);
  });
});

describe("account change in a live tab", () => {
  it("clears remembered pages when the active account switches or signs out", async () => {
    const store = caches(ALL);
    vi.stubGlobal("caches", store);
    const value = (id: string | null) =>
      ({ status: id ? "ready" : "signed-out", active: id ? { id } : null }) as never;
    const view = (id: string | null) =>
      h(AccountsContext.Provider, { value: value(id) }, h(RememberedPagesAccountGuard));
    const mounted = await mount(view("alice"));
    await settle();
    store.stored.add("suite-pages-v1");
    await mounted.render(view("alice"));
    await settle();
    expect(store.stored.has("suite-pages-v1")).toBe(true);
    await mounted.render(view("bob"));
    await act(async () => {});
    expect(store.stored.has("suite-pages-v1")).toBe(false);
  });
  it("does nothing outside an account provider or while loading", async () => {
    const store = caches(ALL);
    vi.stubGlobal("caches", store);
    await mount(h(RememberedPagesAccountGuard));
    await mount(
      h(
        AccountsContext.Provider,
        { value: { status: "loading", active: null } as never },
        h(RememberedPagesAccountGuard),
      ),
    );
    expect(store.stored.has("suite-pages-v1")).toBe(true);
  });
});

describe("root registration", () => {
  it("clears pages saved for a previous account at load, in production only", async () => {
    const store = caches(ALL);
    vi.stubGlobal("caches", store);
    vi.stubGlobal("location", window.location);
    localStorage.setItem(OWNER, "alice");
    localStorage.setItem("suite.accounts.v1", JSON.stringify({ activeId: "bob", accounts: [] }));
    await mount(h(ServiceWorkerRegistration));
    expect(store.stored.has("suite-pages-v1")).toBe(true);
    vi.stubEnv("NODE_ENV", "production");
    vi.stubGlobal("navigator", { serviceWorker: { register: vi.fn(async () => ({})) } });
    await mount(h(ServiceWorkerRegistration));
    await act(async () => {});
    expect(store.stored.has("suite-pages-v1")).toBe(false);
  });
});

describe("rememberPage", () => {
  const worker = () => {
    const postMessage = vi.fn();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubGlobal("navigator", {
      serviceWorker: { ready: Promise.resolve({ active: { postMessage } }) },
    });
    return postMessage;
  };
  const browser = globalThis.navigator;
  afterEach(() => vi.stubGlobal("navigator", browser));
  function holdCleanup(id: string | null) {
    const started = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<string[]>();
    const checking = reconcileRememberedPages(id, localStorage, {
      keys() {
        started.resolve();
        return finish.promise;
      },
      delete: async () => true,
    });
    return { started, finish, checking };
  }
  it("drops a late visit during and after sign-out even if the worker is ready", async () => {
    const postMessage = worker();
    await reconcileRememberedPages("alice", localStorage, caches(ALL));
    const { started, finish, checking } = holdCleanup(null);
    await started.promise;
    rememberPage("/music/downloaded");
    await settle();
    finish.resolve([]);
    await checking;
    rememberPage("/docs/private");
    await settle();
    expect(postMessage).not.toHaveBeenCalled();
  });
  it("cannot claim the cache back from a tab that just signed out", async () => {
    const postMessage = worker();
    const checking = reconcileRememberedPages("alice", localStorage, caches(ALL));
    rememberPage("/docs/private");
    localStorage.setItem(OWNER, "");
    localStorage.setItem("suite.sw.pages-cleared", "signed-out");
    await checking;
    expect(localStorage.getItem(OWNER)).toBe("");
    rememberPage("/docs/still-open");
    await settle();
    expect(postMessage).not.toHaveBeenCalled();
  });
  it("saves the first page of a new sign-in after clearing the signed-out state", async () => {
    const postMessage = worker();
    await reconcileRememberedPages(null, localStorage, caches([]));
    const { started, finish, checking } = holdCleanup("alice");
    await started.promise;
    rememberPage("/home");
    await settle();
    expect(postMessage).not.toHaveBeenCalled();
    finish.resolve([]);
    await checking;
    await settle();
    expect(postMessage.mock.calls).toEqual([[{ type: "remember-page", path: "/home" }]]);
  });
  it("does not restore a first visit if an explicit clear overtakes account cleanup", async () => {
    const postMessage = worker();
    const { started, finish, checking } = holdCleanup("alice");
    rememberPage("/search");
    await started.promise;
    await clearSavedCopies({ cacheStorage: caches([]) });
    finish.resolve([]);
    await checking;
    await settle();
    expect(postMessage).not.toHaveBeenCalled();
  });
  it.each([
    "visit",
    "clear",
    "switch",
    "sign out",
  ])("on a first visit, waits for the owner check and honours a later %s", async (action) => {
    const store = caches(ALL);
    const postMessage = vi.fn();
    const ready = Promise.withResolvers<{ active: { postMessage: typeof postMessage } }>();
    vi.stubEnv("NODE_ENV", "production");
    vi.stubGlobal("navigator", { serviceWorker: { ready: ready.promise } });
    const checking = reconcileRememberedPages("alice", localStorage, store);
    rememberPage("/search");
    if (action === "clear") await clearSavedCopies({ cacheStorage: store });
    if (action === "switch") await reconcileRememberedPages("bob", localStorage, store);
    if (action === "sign out") await reconcileRememberedPages(null, localStorage, store);
    await checking;
    ready.resolve({ active: { postMessage } });
    await settle();
    expect(store.stored.has("suite-pages-v1")).toBe(false);
    expect(postMessage.mock.calls).toEqual(
      action === "visit" ? [[{ type: "remember-page", path: "/search" }]] : [],
    );
  });
  it("does not post a queued page after another tab clears copies for the same account", async () => {
    await reconcileRememberedPages("alice", localStorage, caches([]));
    const postMessage = worker();
    rememberPage("/docs/private");
    localStorage.setItem("suite.sw.pages-cleared", "elsewhere");
    await settle();
    expect(postMessage).not.toHaveBeenCalled();
  });
  it.each([
    "clear",
    "sign out",
  ])("drops a page waiting for the worker when I %s", async (action) => {
    const store = caches(ALL);
    await reconcileRememberedPages("alice", localStorage, store);
    const postMessage = vi.fn();
    const ready = Promise.withResolvers<{ active: { postMessage: typeof postMessage } }>();
    const registration = { active: { postMessage } };
    vi.stubEnv("NODE_ENV", "production");
    vi.stubGlobal("navigator", {
      serviceWorker: { ready: ready.promise, getRegistration: async () => registration },
    });
    rememberPage("/docs/private");
    if (action === "clear") await clearSavedCopies({ cacheStorage: store });
    else await reconcileRememberedPages(null, localStorage, store);
    ready.resolve(registration);
    await settle();
    expect(postMessage.mock.calls).toEqual([[{ type: "forget-pages" }]]);
    if (action === "clear") {
      rememberPage("/next");
      await settle();
      expect(postMessage).toHaveBeenLastCalledWith({ type: "remember-page", path: "/next" });
    }
  });
  it("asks the worker in production only", async () => {
    await reconcileRememberedPages("alice", localStorage, caches([]));
    rememberPage("/home");
    const postMessage = worker();
    rememberPage("/home");
    await settle();
    expect(postMessage.mock.calls).toEqual([[{ type: "remember-page", path: "/home" }]]);
  });
  it("keeps remembering the open page while this tab's own account switch is settling", async () => {
    await reconcileRememberedPages("alice", localStorage, caches([]));
    const postMessage = worker();
    let finishKeys: (names: string[]) => void = () => undefined;
    const slow = {
      keys: () =>
        new Promise<string[]>((resolve) => {
          finishKeys = resolve;
        }),
      delete: async () => true,
    };
    const switching = reconcileRememberedPages("bob", localStorage, slow);
    await settle();
    rememberPage("/home");
    await settle();
    expect(postMessage.mock.calls.map(([message]) => message.path)).toEqual(["/home"]);
    finishKeys([]);
    expect(await switching).toBe(true);
    rememberPage("/drive");
    await settle();
    expect(postMessage.mock.calls.map(([message]) => message.path)).toEqual(["/home", "/drive"]);
  });
  it("lets the latest of two quick switches record the owner, even when it settles first", async () => {
    await reconcileRememberedPages("alice", localStorage, caches([]));
    const postMessage = worker();
    let finishBob: (names: string[]) => void = () => undefined;
    const slow = {
      keys: () =>
        new Promise<string[]>((resolve) => {
          finishBob = resolve;
        }),
      delete: async () => true,
    };
    const toBob = reconcileRememberedPages("bob", localStorage, slow);
    await settle();
    expect(await reconcileRememberedPages("carol", localStorage, caches([]))).toBe(true);
    const carols = localStorage.getItem(OWNER);
    finishBob([]);
    await toBob;
    expect(localStorage.getItem(OWNER)).toBe(carols);
    rememberPage("/notes");
    await settle();
    expect(postMessage.mock.calls.map(([message]) => message.path)).toEqual(["/notes"]);
  });
  it("C5: stops once another tab has made a different account the owner", async () => {
    await reconcileRememberedPages("alice", localStorage, caches([]));
    const mine = localStorage.getItem(OWNER);
    const postMessage = worker();
    // Another tab switched to Bob and recorded his token.
    localStorage.setItem(OWNER, "bobs-token");
    rememberPage("/drive");
    await settle();
    expect(postMessage).not.toHaveBeenCalled();
    // Back in step (the other tab returned to Alice), an unset key, or unreadable storage: allowed.
    localStorage.setItem(OWNER, String(mine));
    rememberPage("/drive");
    localStorage.removeItem(OWNER);
    rememberPage("/tasks");
    vi.spyOn(localStorage, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    rememberPage("/notes");
    await settle();
    expect(postMessage.mock.calls.map(([message]) => message.path)).toEqual([
      "/drive",
      "/tasks",
      "/notes",
    ]);
  });
});
