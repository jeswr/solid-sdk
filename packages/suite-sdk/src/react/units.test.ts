// AUTHORED-BY Claude Opus 5.5
import "fake-indexeddb/auto";
import { Blob as NodeBlob } from "node:buffer";
import { webcrypto } from "node:crypto";
import type { Identity } from "@jeswr/pod-auth";
import type { AccountManager } from "@jeswr/pod-auth/accounts";
import { createMemoryStore, createMockOp } from "@jeswr/pod-auth/testing";
import type { NotificationsClient, Subscription } from "@jeswr/pod-notifications";
import type { Outbox } from "@jeswr/solid-offline/outbox";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import type { PodClient } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { IDBFactory } from "fake-indexeddb";
import { DataFactory, Parser, Store } from "n3";
import { act, createElement, type ReactNode, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useOutbox } from "../offline.js";
import { createFakeSuite } from "../testing.js";
import {
  Connection,
  type ConnectionInit,
  defaultAdapters,
  outboxNamespace,
  Slot,
  type SuiteAdapters,
} from "./connection.js";
import { ProfileCache } from "./context.js";
import {
  type ReadState,
  useCapabilities,
  useClientId,
  useProfile,
  useResource,
  useSession,
  useSubscription,
} from "./hooks.js";
import { ProfileAgent, profileFromDataset, readProfile } from "./profile.js";
import { ProvenanceTracker, READ_TAG_HEADER } from "./provenance.js";
import { ExpiryTracker, observedManager, SuiteSdkProvider } from "./provider.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALICE = "https://alice.example/profile/card#me";
const ROOT = "https://alice.example/";
const BOB = "https://bob.example/profile/card#me";
const CAROL = "https://carol.example/profile/card#me";

let root: Root | undefined;
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("Blob", NodeBlob);
  vi.stubGlobal("Uint8Array", new TextEncoder().encode("").constructor);
});
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
async function settle(rounds = 4): Promise<void> {
  for (let round = 0; round < rounds; round++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}
async function mount(node: ReactNode): Promise<void> {
  root = createRoot(document.createElement("div"));
  await act(async () => root?.render(createElement(StrictMode, null, node)));
  await settle();
}
function deferred<T = void>() {
  let resolve: (value: T) => void = () => {};
  let reject: (error: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const parse = (text: string, base: string) => new Store(new Parser({ baseIRI: base }).parse(text));

function memoryClient(): PodClient {
  const storage = createMemoryStorage({ root: ROOT });
  return {
    storage,
    features: storage.features,
    description: {
      protocol: "solid",
      id: ROOT,
      root: ROOT,
      owner: ALICE,
      descriptionUrl: null,
      services: [],
      capabilities: [],
      sources: ["probe"],
      fetchedAt: 0,
      etag: null,
      maxAgeMs: 1,
      verificationMethods: [],
    },
  };
}
function init(
  overrides: Partial<SuiteAdapters> = {},
  fetch?: typeof globalThis.fetch,
): ConnectionInit {
  return {
    webId: ALICE,
    storage: ROOT,
    fetch: fetch ?? (async () => new Response(null, { status: 204 })),
    cache: createMemoryCache(),
    profile: async () => ({}),
    adapters: {
      ...defaultAdapters,
      createClient: async () => memoryClient(),
      createOutbox: () => null,
      ...overrides,
    },
  };
}

describe("ProvenanceTracker", () => {
  it("records tagged responses only, removes the tag, and forgets closed tags", async () => {
    const seen: Headers[] = [];
    const tracker = new ProvenanceTracker();
    const values = ["stale", "hit", "miss", null];
    const fetch = tracker.wrap(async (_input, init) => {
      seen.push(new Headers(init?.headers));
      const value = values.shift();
      return new Response(null, {
        status: 204,
        headers: value ? { "X-Solid-Offline-Cache": value } : {},
      });
    });
    const tag = tracker.open();
    for (let page = 0; page < 3; page++)
      await fetch("https://x/", { headers: { [READ_TAG_HEADER]: tag, accept: "*/*" } });
    expect(seen.every((headers) => !headers.has(READ_TAG_HEADER))).toBe(true);
    expect(seen[0]?.get("accept")).toBe("*/*");
    expect(tracker.close(tag)).toEqual({ fromCache: true, stale: true });
    expect(tracker.close(tag)).toEqual({ fromCache: false, stale: false });
    // A response for a tag that was already closed is ignored.
    values.push("stale");
    await fetch("https://x/", { headers: { [READ_TAG_HEADER]: tag } });
    await fetch("https://x/");
  });
});

describe("profile", () => {
  it("applies the fallback chains and cleans names", () => {
    const store = parse(
      `<#me> <http://www.w3.org/2006/vcard/ns#fn> "  ", <https://x/not-a-literal>;
        <http://xmlns.com/foaf/0.1/name> "A‮​  ${"x".repeat(100)}";
        <http://www.w3.org/2006/vcard/ns#hasPhoto> "literal", <ftp://x/a.png>, <https://u:p@x/a.png>;
        <http://xmlns.com/foaf/0.1/img> <https://x/a.png>;
        <http://www.w3.org/ns/ldp#inbox> "literal", <https://x/inbox/>.`,
      "https://x/card",
    );
    const profile = profileFromDataset("https://x/card#me", store);
    expect(profile.displayName).toHaveLength(80);
    expect(profile.displayName?.startsWith("A x")).toBe(true);
    expect(profile.displayName?.endsWith("…")).toBe(true);
    expect(profile.avatarUrl).toBe("https://x/a.png");
    expect(profile.inbox).toBe("https://x/inbox/");
    expect(profileFromDataset("https://x/other#me", store)).toEqual({});
    const bad = parse(
      `<#me> <http://www.w3.org/ns/ldp#inbox> <https://u:p@x/inbox/>.`,
      "https://x/c",
    );
    expect(new ProfileAgent("https://x/c#me", bad, DataFactory).inbox).toBeUndefined();
    const invalid = new Store([
      DataFactory.quad(
        DataFactory.namedNode("https://x/c#me"),
        DataFactory.namedNode("http://xmlns.com/foaf/0.1/img"),
        DataFactory.namedNode("not a url"),
      ),
    ]);
    expect(profileFromDataset("https://x/c#me", invalid)).toEqual({});
  });

  it("reads a profile over the given fetch without redirects", async () => {
    const requests: RequestInit[] = [];
    const fetch: typeof globalThis.fetch = async (_input, init) => {
      requests.push(init ?? {});
      return new Response(`<#me> <http://xmlns.com/foaf/0.1/name> "Alice".`, {
        headers: { "content-type": "text/turtle" },
      });
    };
    expect(await readProfile(ALICE, { fetch })).toEqual({ displayName: "Alice" });
    expect(
      await defaultAdapters.readProfile(ALICE, { fetch, signal: new AbortController().signal }),
    ).toEqual({ displayName: "Alice" });
    expect(requests[0]?.redirect).toBe("error");
  });

  it("caches per fetch and WebID, retries failures and invalidates", async () => {
    const cache = new ProfileCache();
    let calls = 0;
    const read: SuiteAdapters["readProfile"] = async () => {
      calls++;
      if (calls === 1) throw new Error("first fails");
      return { displayName: `v${calls}` };
    };
    await expect(cache.get(fetch, ALICE, read)).rejects.toThrow("first fails");
    await expect(cache.get(fetch, ALICE, read)).resolves.toEqual({ displayName: "v2" });
    await expect(cache.get(fetch, ALICE, read)).resolves.toEqual({ displayName: "v2" });
    // A failure that was already replaced does not evict its replacement.
    const failing = deferred<never>();
    const pending = cache.get(
      async () => new Response(),
      ALICE,
      () => failing.promise,
    );
    const listener = vi.fn();
    const stop = cache.subscribe(listener);
    cache.invalidate(fetch, ALICE);
    expect(listener).toHaveBeenCalledOnce();
    stop();
    expect(cache.version(ALICE)).toBe(1);
    await expect(cache.get(fetch, ALICE, read)).resolves.toEqual({ displayName: "v3" });
    const other: typeof globalThis.fetch = async () => new Response();
    const first = cache.get(other, ALICE, () => failing.promise);
    cache.invalidate(other, ALICE);
    const second = cache.get(other, ALICE, async () => ({ displayName: "kept" }));
    failing.reject(new Error("late"));
    await expect(first).rejects.toThrow("late");
    await expect(pending).rejects.toThrow("late");
    await expect(second).resolves.toEqual({ displayName: "kept" });
    expect(await cache.get(other, ALICE, read)).toEqual({ displayName: "kept" });
  });
});

describe("default adapters", () => {
  it("build real SDK services", async () => {
    expect(
      defaultAdapters.createLocalSearch({ webId: ALICE, storage: memoryClient().storage }),
    ).toBeNull();
    const notifications = defaultAdapters.createNotifications({
      fetch,
      storage: memoryClient().storage,
    });
    expect(notifications.plan().channel).toBe("poll");
    await expect(
      defaultAdapters.createClient({
        storage: ROOT,
        fetch: async () => {
          throw new TypeError("offline");
        },
        capabilities: createMemoryCache(),
        signal: new AbortController().signal,
      }),
    ).rejects.toBeDefined();
    const outbox = defaultAdapters.createOutbox({ webId: ALICE, storage: ROOT });
    expect(outbox?.webId).toBe(ALICE);
    outbox?.close();
    vi.stubGlobal("indexedDB", undefined);
    expect(defaultAdapters.createOutbox({ webId: ALICE, storage: ROOT })).toBeNull();
  });

  it("derives distinct, valid outbox namespaces per storage", () => {
    const one = outboxNamespace("https://one.example/");
    expect(one).toMatch(/^suite\.[0-9a-f]{16}$/);
    expect(outboxNamespace("https://two.example/")).not.toBe(one);
    expect(outboxNamespace("https://one.example/")).toBe(one);
  });
});

describe("Connection", () => {
  it("refuses requests once closed and ignores late discovery", async () => {
    const discovery = deferred<PodClient>();
    const connection = new Connection(init({ createClient: () => discovery.promise }));
    connection.close();
    connection.close();
    expect(connection.closed).toBe(true);
    await expect(connection.fetch(ROOT)).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(connection.client()).rejects.toMatchObject({ code: "unauthenticated" });
    discovery.resolve(memoryClient());
    await expect(connection.refresh()).resolves.toBeUndefined();
    expect(connection.snapshot().status).toBe("connecting");
  });

  it("rejects calls that were waiting when it closes", async () => {
    const discovery = deferred<PodClient>();
    const connection = new Connection(init({ createClient: () => discovery.promise }));
    const waiting = connection.client();
    connection.close();
    discovery.resolve(memoryClient());
    await expect(waiting).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("refresh while connecting waits for the connection, even a failing one", async () => {
    const discovery = deferred<PodClient>();
    const connection = new Connection(init({ createClient: () => discovery.promise }));
    const refreshed = connection.refresh();
    discovery.reject(new Error("down"));
    await expect(refreshed).resolves.toBeUndefined();
    expect(connection.snapshot().status).toBe("error");
    const ok = new Connection(init());
    await ok.refresh();
    await ok.refresh();
    expect(ok.snapshot().status).toBe("ready");
    // Concurrent refreshes share one resolution.
    const a = ok.refresh();
    expect(ok.refresh()).toBe(a);
    await a;
    const listener = vi.fn();
    const stop = ok.subscribe(listener);
    stop();
    ok.close();
  });

  it("replays the outbox when online, skips while offline, survives a failed hydration", async () => {
    const replays: unknown[] = [];
    const outbox = (ready: Promise<void>) =>
      ({
        ready,
        replay: async (client: unknown) => {
          replays.push(client);
          throw new Error("replay failed");
        },
        close: () => {},
      }) as unknown as Outbox;
    const connection = new Connection(init({ createOutbox: () => outbox(Promise.resolve()) }));
    const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
    await connection.client();
    await tick();
    expect(replays).toHaveLength(1);
    vi.stubGlobal("navigator", { onLine: false });
    window.dispatchEvent(new Event("online"));
    await tick();
    expect(replays).toHaveLength(1);
    vi.stubGlobal("navigator", { onLine: true });
    window.dispatchEvent(new Event("online"));
    await tick();
    expect(replays).toHaveLength(2);
    connection.close();
    window.dispatchEvent(new Event("online"));
    await tick();
    expect(replays).toHaveLength(2);
    const failed = new Connection(
      init({ createOutbox: () => outbox(Promise.reject(new Error("idb"))) }),
    );
    await failed.client();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(replays).toHaveLength(2);
    // A refresh without an outbox keeps writes direct.
    const direct = new Connection(init());
    await direct.refresh();
    expect((await direct.writer(false)).queueing).toBe(false);
    failed.close();
    direct.close();
  });

  it("memoises services per client", async () => {
    const created: unknown[] = [];
    const connection = new Connection(
      init({
        createNotifications: () => {
          const client = { plan: () => ({ channel: "poll", reason: "" }) } as NotificationsClient;
          created.push(client);
          return client;
        },
      }),
    );
    expect(await connection.notifications()).toBe(await connection.notifications());
    expect(created).toHaveLength(1);
    await connection.search({});
    await connection.search({});
    expect(await connection.typeIndex()).toBe(await connection.typeIndex());
    connection.close();
  });
});

describe("Slot", () => {
  it("queues, attaches, detaches and refuses", async () => {
    const connection = new Connection(init());
    const slot = new Slot(ROOT);
    const waiting = slot.get();
    slot.attach(connection);
    await expect(waiting).resolves.toBe(connection);
    slot.detach(new Connection(init()));
    expect(slot.current).toBe(connection);
    slot.detach(connection);
    slot.setAvailable(false);
    await expect(slot.get()).rejects.toMatchObject({ code: "unauthenticated" });
    slot.setAvailable(true);
    const late = slot.get();
    slot.close();
    slot.close();
    await expect(late).rejects.toMatchObject({ code: "unauthenticated" });
    slot.attach(connection);
    expect(slot.current).toBeNull();
    connection.close();
  });

  it("hands waiters to an open fallback when closed", async () => {
    const gate = new Slot("about:restore");
    const slot = new Slot(ROOT, gate);
    const waiting = slot.get();
    slot.close();
    const connection = new Connection(init());
    gate.attach(connection);
    await expect(waiting).resolves.toBe(connection);
    gate.close();
    await expect(slot.get()).rejects.toMatchObject({ code: "unauthenticated" });
    connection.close();
  });

  it("closes only after a real unmount", async () => {
    const slot = new Slot(ROOT);
    const release = slot.retain();
    release();
    const again = slot.retain();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(slot.closed).toBe(false);
    again();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(slot.closed).toBe(true);
  });
});

describe("ExpiryTracker and the observed manager", () => {
  function stubManager(accounts: Identity[], active: string | null) {
    return {
      accounts: () => accounts,
      active: () => accounts.find((identity) => identity.webId === active) ?? null,
    } as unknown as AccountManager;
  }
  const identity = (webId: string, grantId?: string): Identity => ({
    webId,
    issuer: "https://idp/",
    subject: webId,
    clientId: null,
    protocol: "solid-oidc",
    storages: [],
    ...(grantId === undefined ? {} : { grantId }),
  });

  it("clears an expiry when the same WebID signs in again with a new grant", () => {
    const accounts = [identity(ALICE, "g1")];
    const tracker = new ExpiryTracker(stubManager(accounts, ALICE));
    tracker.expired(ALICE);
    expect(tracker.snapshot()).toEqual({ expired: [ALICE], activeExpired: ALICE });
    tracker.changed();
    expect(tracker.snapshot().expired).toEqual([ALICE]);
    accounts[0] = identity(ALICE, "g2");
    tracker.changed();
    expect(tracker.snapshot()).toEqual({ expired: [], activeExpired: null });
    const listener = vi.fn();
    const stop = tracker.subscribe(listener);
    tracker.acknowledge();
    expect(listener).not.toHaveBeenCalled();
    stop();
  });

  it("N2: after restore only the last active account's expiry is the active one", () => {
    const remembered = { value: BOB as string | null };
    const manager = (accounts: Identity[], active: string | null) =>
      ({
        ...stubManager(accounts, active),
        rememberedActive: () => remembered.value,
      }) as unknown as AccountManager;
    // Inactive Alice expired while restoring; Bob was active last time and restored.
    const inactive = new ExpiryTracker(manager([identity(BOB)], BOB));
    inactive.expired(ALICE);
    inactive.restored();
    expect(inactive.snapshot()).toEqual({ expired: [ALICE], activeExpired: null });
    // Bob was active last time and expired; Alice restored but must not be acted as silently.
    const lastActive = new ExpiryTracker(manager([identity(ALICE)], ALICE));
    lastActive.expired(CAROL);
    lastActive.expired(BOB);
    lastActive.restored();
    expect(lastActive.snapshot()).toEqual({ expired: [CAROL, BOB], activeExpired: BOB });
    // The manager remembered no active account: stay conservative.
    remembered.value = null;
    const unknown = new ExpiryTracker(manager([identity(BOB)], BOB));
    unknown.expired(ALICE);
    unknown.restored();
    expect(unknown.snapshot()).toEqual({ expired: [ALICE], activeExpired: ALICE });
    // A manager without `rememberedActive` behaves the same way.
    const legacy = new ExpiryTracker(stubManager([identity(BOB)], BOB));
    legacy.expired(ALICE);
    legacy.restored();
    expect(legacy.snapshot()).toEqual({ expired: [ALICE], activeExpired: ALICE });
    // Nothing expired: nothing is active, whatever was remembered.
    remembered.value = BOB;
    const clean = new ExpiryTracker(manager([identity(BOB)], BOB));
    clean.restored();
    expect(clean.snapshot()).toEqual({ expired: [], activeExpired: null });
  });

  it("N2: a live active account expiring during restore stays the active expiry", () => {
    const manager = {
      ...stubManager([identity(ALICE)], ALICE),
      rememberedActive: () => BOB,
    } as unknown as AccountManager;
    const tracker = new ExpiryTracker(manager);
    tracker.expired(ALICE);
    tracker.restored();
    expect(tracker.snapshot()).toEqual({ expired: [ALICE], activeExpired: ALICE });
  });

  it("sst-tgzs: a last active account that came back without expiring blocks another one", () => {
    const manager = (accounts: Identity[], active: string | null, remembered: string | null) =>
      ({
        ...stubManager(accounts, active),
        rememberedActive: () => remembered,
      }) as unknown as AccountManager;
    // Bob was active last time; his restore was refused (no expiry), Alice expired, Carol restored.
    const refused = new ExpiryTracker(manager([identity(CAROL)], CAROL, BOB));
    refused.expired(ALICE);
    refused.restored();
    expect(refused.snapshot()).toEqual({ expired: [ALICE, BOB], activeExpired: BOB });
    // Without any expiry it blocks too.
    const silent = new ExpiryTracker(manager([identity(CAROL)], CAROL, BOB));
    silent.restored();
    expect(silent.snapshot()).toEqual({ expired: [BOB], activeExpired: BOB });
    // Signing Bob in again (or restoring him) clears it.
    const accounts = [identity(CAROL)];
    const back = new ExpiryTracker(manager(accounts, CAROL, BOB));
    back.restored();
    accounts.push(identity(BOB, "g1"));
    back.changed();
    expect(back.snapshot()).toEqual({ expired: [], activeExpired: null });
    // Nothing restored: the app is signed out, not expired.
    const none = new ExpiryTracker(manager([], null, BOB));
    none.restored();
    expect(none.snapshot()).toEqual({ expired: [], activeExpired: null });
    // Bob restored: nothing to block.
    const restored = new ExpiryTracker(manager([identity(BOB)], BOB, BOB));
    restored.restored();
    expect(restored.snapshot()).toEqual({ expired: [], activeExpired: null });
  });

  it("passes rememberedActive through only when the manager has it", () => {
    const base = stubManager([], null);
    expect("rememberedActive" in observedManager(base, () => {})).toBe(false);
    const manager = {
      ...base,
      rememberedActive(this: unknown) {
        return this === manager ? BOB : null;
      },
    } as unknown as AccountManager;
    expect(observedManager(manager, () => {}).rememberedActive?.()).toBe(BOB);
  });

  it("passes remembered, restore and forget through only when the manager has them", async () => {
    const base = stubManager([], null);
    const bare = observedManager(base, () => {});
    expect(["remembered", "restore", "forget"].filter((name) => name in bare)).toEqual([]);
    const calls: unknown[][] = [];
    const manager = {
      ...base,
      async remembered(this: unknown) {
        calls.push(["remembered", this === manager]);
        return [{ webId: BOB, live: false, active: true }];
      },
      async restore(this: unknown, webId: string) {
        calls.push(["restore", this === manager, webId]);
        return null;
      },
      async forget(this: unknown, webId: string) {
        calls.push(["forget", this === manager, webId]);
      },
    } as unknown as AccountManager;
    const acknowledged = vi.fn();
    const observed = observedManager(manager, acknowledged);
    expect(await observed.remembered?.()).toEqual([{ webId: BOB, live: false, active: true }]);
    expect(await observed.restore?.(BOB)).toBeNull();
    expect(acknowledged).not.toHaveBeenCalled();
    await observed.forget?.(BOB);
    // Forgetting is an explicit sign-out: it acknowledges an active expiry, as remove does.
    expect(acknowledged).toHaveBeenCalledOnce();
    expect(calls).toEqual([
      ["remembered", true],
      ["restore", true, BOB],
      ["forget", true, BOB],
    ]);
  });

  it("delegates every manager method", async () => {
    const calls: string[] = [];
    const record =
      (name: string, value?: unknown) =>
      (..._args: unknown[]) => {
        calls.push(name);
        return value;
      };
    const manager = {
      accounts: record("accounts", []),
      active: record("active", null),
      switchTo: record("switchTo", Promise.resolve()),
      add: record("add", Promise.resolve(identity(ALICE))),
      remove: record("remove", Promise.resolve()),
      restoreAll: record("restoreAll", Promise.resolve([])),
      fetchFor: record("fetchFor"),
      fetch: record("fetch"),
      nonInteractiveFetch: record("nonInteractiveFetch"),
      authFor: record("authFor"),
      on: record("on"),
      dispose: record("dispose"),
    } as unknown as AccountManager;
    const acknowledged = vi.fn();
    const observed = observedManager(manager, acknowledged);
    observed.accounts();
    observed.active();
    await observed.switchTo(ALICE);
    await observed.add();
    await observed.remove(ALICE);
    await observed.restoreAll();
    observed.fetchFor(ALICE);
    void observed.fetch(ROOT);
    void observed.nonInteractiveFetch(ROOT);
    observed.authFor(null);
    observed.on("change", () => {});
    observed.dispose();
    expect(calls).toEqual([
      "accounts",
      "active",
      "switchTo",
      "add",
      "remove",
      "restoreAll",
      "fetchFor",
      "fetch",
      "nonInteractiveFetch",
      "authFor",
      "on",
      "dispose",
    ]);
    expect(acknowledged).toHaveBeenCalledTimes(3);
  });
});

describe("SuiteSdkProvider", () => {
  it("creates, restores and disposes its own account manager", async () => {
    const op = createMockOp({ refreshTokens: true });
    vi.stubGlobal("crypto", webcrypto);
    vi.stubGlobal("indexedDB", undefined);
    vi.stubGlobal("location", { origin: "https://app.example" });
    let status = "";
    let clientId = {};
    function Probe() {
      status = useSession().status;
      clientId = useClientId();
      return null;
    }
    await mount(
      createElement(
        SuiteSdkProvider,
        {
          clientId: op.clientId,
          redirectUri: op.redirectUri,
          ui: { getWebId: async () => ALICE, getCode: op.getCode },
          authOptions: { storage: { sessions: createMemoryStore(), caches: createMemoryStore() } },
        },
        createElement(Probe),
      ),
    );
    expect(status).toBe("signed-out");
    expect(clientId).toEqual({ url: op.clientId });
    await act(async () => root?.unmount());
    root = undefined;
    await settle();
  });

  it("treats a failed restore as signed out", async () => {
    const fake = createFakeSuite();
    fake.manager.restoreAll = async () => {
      throw new Error("storage unavailable");
    };
    let status = "";
    function Probe() {
      status = useSession().status;
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(status).toBe("signed-out");
  });

  it("renders on the server without effects", () => {
    const fake = createFakeSuite();
    function Probe() {
      const session = useSession();
      const caps = useCapabilities();
      const profile = useProfile(ALICE);
      const outbox = useOutbox();
      return createElement(
        "span",
        null,
        `${session.status} ${caps.loading} ${profile.loading} ${outbox.pending.length}`,
      );
    }
    expect(renderToString(createElement(fake.Provider, null, createElement(Probe)))).toContain(
      "restoring true true 0",
    );
  });

  it("throws outside the provider", () => {
    function Probe() {
      useClientId();
      return null;
    }
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const local = createRoot(document.createElement("div"));
    expect(() => act(() => local.render(createElement(Probe)))).toThrow(/SuiteSdkProvider/);
    errors.mockRestore();
  });
});

describe("hook races", () => {
  it("ignores a read that settles after its URL changed, and reports a missing storage", async () => {
    const fake = createFakeSuite();
    await fake.storage().write(`${ROOT}a`, "a", { contentType: "text/plain", ifMatch: "*" });
    await fake.storage().write(`${ROOT}b`, "b", { contentType: "text/plain", ifMatch: "*" });
    const gate = deferred();
    let state = {} as ReadState & { data?: string };
    function Probe({ url }: { url: string }) {
      state = useResource(url, async (result) => {
        if (url.endsWith("a")) await gate.promise;
        return result.text();
      });
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe, { url: `${ROOT}a` })));
    await act(async () =>
      root?.render(
        createElement(
          StrictMode,
          null,
          createElement(fake.Provider, null, createElement(Probe, { url: `${ROOT}b` })),
        ),
      ),
    );
    await settle();
    gate.resolve();
    await settle();
    expect(state.data).toBe("b");

    const empty = createFakeSuite();
    const active = empty.manager.active;
    empty.manager.active = () => {
      const current = active();
      return current === null ? null : { ...current, storages: [] };
    };
    let missing = {} as ReadState;
    function Missing() {
      missing = useResource(`${ROOT}a`, (result) => result.text());
      return null;
    }
    await act(async () => root?.unmount());
    await mount(createElement(empty.Provider, null, createElement(Missing)));
    expect(missing.loading).toBe(false);
    expect(String(missing.error)).toMatch(/no storage/);
  });

  it("closes subscriptions that resolve late, swallows close failures, forwards resyncs", async () => {
    const fake = createFakeSuite();
    let visibility: DocumentVisibilityState = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    const subscribed = deferred<Subscription>();
    const refused = deferred<Subscription>();
    let calls = 0;
    const handlers: Record<string, (...args: unknown[]) => void> = {};
    const closes: string[] = [];
    const subscription = {
      topics: [ROOT],
      state: "live",
      channel: "poll",
      on: (event: string, handler: (...args: unknown[]) => void) => {
        handlers[event] = handler;
        return () => {};
      },
      close: async () => {
        closes.push("closed");
        throw new Error("close failed");
      },
    } as unknown as Subscription;
    const notifications: NotificationsClient = {
      plan: () => ({ channel: "poll", reason: "" }),
      subscribe: async () => {
        calls++;
        if (calls === 1) return subscribed.promise;
        if (calls === 2) return refused.promise;
        return subscription;
      },
    };
    const errors: unknown[] = [];
    const resyncs: Date[] = [];
    function Probe() {
      useSubscription(ROOT, () => {}, {
        onError: (error) => errors.push(error),
        onResync: (since) => resyncs.push(since),
      });
      return null;
    }
    root = createRoot(document.createElement("div"));
    await act(async () =>
      root?.render(
        createElement(
          SuiteSdkProvider,
          {
            manager: fake.manager,
            adapters: { ...fake.adapters, createNotifications: () => notifications },
          },
          createElement(Probe),
        ),
      ),
    );
    await settle();
    // The first subscribe is pending; hiding the tab supersedes it.
    visibility = "hidden";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    subscribed.resolve(subscription);
    await settle();
    expect(closes).toEqual(["closed"]);
    visibility = "visible";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    visibility = "hidden";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    refused.reject(new Error("late refusal"));
    await settle();
    expect(errors).toEqual([]);
    visibility = "visible";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await settle();
    handlers.resync?.(new Date(0));
    expect(resyncs.at(-1)).toEqual(new Date(0));
    await act(async () => root?.unmount());
    root = undefined;
    await settle();
    expect(closes).toEqual(["closed", "closed"]);
  });

  it("stops a subscription whose connection settles after the tab was hidden", async () => {
    const fake = createFakeSuite();
    let visibility: DocumentVisibilityState = "visible";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    const discovery = deferred();
    const createClient: SuiteAdapters["createClient"] = async (options) => {
      await discovery.promise;
      return fake.adapters.createClient(options);
    };
    function Probe() {
      useSubscription(ROOT, () => {});
      return null;
    }
    root = createRoot(document.createElement("div"));
    await act(async () =>
      root?.render(
        createElement(
          SuiteSdkProvider,
          { manager: fake.manager, adapters: { ...fake.adapters, createClient } },
          createElement(Probe),
        ),
      ),
    );
    await settle();
    visibility = "hidden";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    discovery.resolve();
    await settle();
    expect(fake.subscriptions()).toEqual([]);
  });
});

describe("fake suite details", () => {
  it("expires sessions on the transport, lists through the client and maps containers", async () => {
    const fake = createFakeSuite({
      accounts: [{ webId: ALICE, avatarUrl: "https://alice.example/a.png" }],
    });
    await fake.manager.restoreAll();
    const fetch = fake.manager.fetchFor(ALICE);
    const expiring = fake.manager.expire(ALICE);
    await expect(fetch(ROOT)).rejects.toThrow("Session expired");
    await expiring;
    expect(await fake.manager.add()).toMatchObject({ webId: ALICE });
    expect(await fake.manager.add()).toMatchObject({ webId: ALICE });
    expect(await fake.adapters.readProfile(ALICE, { fetch })).toEqual({
      avatarUrl: "https://alice.example/a.png",
    });
    const client = await fake.adapters.createClient({
      storage: ROOT,
      fetch: fake.manager.fetch,
      capabilities: createMemoryCache(),
      signal: new AbortController().signal,
    });
    const entries = [];
    for await (const entry of client.storage.listAll(ROOT)) entries.push(entry);
    expect(entries).toEqual([]);
    const events: string[] = [];
    const subscription = await fake.adapters
      .createNotifications({} as never)
      .subscribe([ROOT], { depth: "members" });
    subscription.on("change", (change) => events.push(change.objectKind));
    fake.notify({ url: `${ROOT}folder/` });
    fake.notify({ url: `${ROOT}file` });
    expect(events).toEqual(["container", "resource"]);
    await subscription.close();
  });
});
