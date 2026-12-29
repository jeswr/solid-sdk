// AUTHORED-BY Claude Opus 5.5
import "fake-indexeddb/auto";
import { Blob as NodeBlob } from "node:buffer";
import type { PodClient, ReadResult, StorageClient } from "@jeswr/storage-client";
import { IDBFactory } from "fake-indexeddb";
import { act, createElement, type ReactNode, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AccountsSession, useAccounts } from "../accounts.js";
import { type UseOutboxResult, useOutbox } from "../offline.js";
import { type UseSearchResult, useSearch } from "../search/use-search.js";
import { createFakeSuite, type FakeSuite } from "../testing.js";
import type { SuiteAdapters } from "./connection.js";
import {
  type ReadState,
  SubscriptionClosedError,
  type SuiteChangeEvent,
  type SuiteStorage,
  type SuiteTypeIndex,
  type UseCapabilitiesResult,
  type UseProfileResult,
  useCapabilities,
  useClientId,
  useContainer,
  useProfile,
  useResource,
  useStorage,
  useSubscription,
  useTypeIndex,
} from "./hooks.js";
import { SuiteSdkProvider } from "./provider.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALICE = "https://alice.example/profile/card#me";
const BOB = "https://bob.example/profile/card#me";
const ALICE_ROOT = "https://alice.example/";
const DOC = `${ALICE_ROOT}doc.txt`;
const PROFILE = `${ALICE_ROOT}profile/card`;

let root: Root | undefined;
beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  // jsdom's Blob has no stream(); the memory backend streams bodies.
  vi.stubGlobal("Blob", NodeBlob);
  // One realm for bytes: structuredClone (fake-indexeddb) and TextEncoder make Node's.
  vi.stubGlobal("Uint8Array", new TextEncoder().encode("").constructor);
});
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function settle(rounds = 4): Promise<void> {
  for (let round = 0; round < rounds; round++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}
async function mount(node: ReactNode): Promise<void> {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(StrictMode, null, node)));
  await settle();
}
async function rerender(node: ReactNode): Promise<void> {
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
const turtle = (name: string, extra = "") =>
  `<#me> <http://www.w3.org/2006/vcard/ns#fn> "${name}" ${extra}.`;
async function seedProfile(storage: StorageClient, body: string): Promise<void> {
  await storage.write(PROFILE, body, { contentType: "text/turtle", ifMatch: "*" });
}
async function seedDoc(fake: FakeSuite, text = "cached"): Promise<void> {
  await fake.storage().write(DOC, text, { contentType: "text/plain", ifMatch: "*" });
}

describe("useResource / useContainer (A-13, review M3)", () => {
  it("reads, refreshes stale-while-revalidate, and reports errors", async () => {
    const fake = createFakeSuite();
    await seedDoc(fake, "v1");
    let state = {} as ReadState & { data?: string };
    let missing = {} as ReadState & { data?: string };
    let none = {} as ReadState & { data?: string };
    function Probe() {
      state = useResource(DOC, (result) => result.text());
      missing = useResource(`${ALICE_ROOT}missing`, (result) => result.text());
      none = useResource(undefined, (result) => result.text());
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(state).toMatchObject({ data: "v1", loading: false, fromCache: false, stale: false });
    expect(state.etag).toEqual(expect.any(String));
    expect(missing.loading).toBe(false);
    expect(missing.error).toMatchObject({ code: "not-found" });
    expect(none).toMatchObject({ loading: false, etag: null });
    await fake.storage().write(DOC, "v2", { contentType: "text/plain", ifMatch: "*" });
    act(() => state.refresh());
    expect(state).toMatchObject({ data: "v1", loading: true });
    await settle();
    expect(state).toMatchObject({ data: "v2", loading: false });
    // A failed refresh keeps the data and reports the error.
    fake.setOnline(false);
    act(() => state.refresh());
    await settle();
    expect(state.data).toBe("v2");
    expect(state.error).toMatchObject({ code: "network" });
    fake.setOnline(true);
  });

  it("reports fromCache and stale from the worker's header (SDK-APP-08)", async () => {
    const fake = createFakeSuite();
    await seedDoc(fake);
    fake.setCacheProvenance(DOC, "stale");
    fake.setCacheProvenance(ALICE_ROOT, "hit");
    let resource = {} as ReadState;
    let listing = {} as ReadState;
    function Probe() {
      resource = useResource(DOC, (result) => result.text());
      listing = useContainer(ALICE_ROOT);
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(resource).toMatchObject({ fromCache: true, stale: true });
    expect(listing).toMatchObject({ fromCache: true, stale: false });
    fake.setCacheProvenance(DOC, null);
    act(() => resource.refresh());
    await settle();
    expect(resource).toMatchObject({ fromCache: false, stale: false });
  });

  it("M3: provenance belongs to the response that produced the data, despite overlapping reads", async () => {
    const fake = createFakeSuite();
    await seedDoc(fake);
    fake.setCacheProvenance(DOC, "stale");
    const gate = deferred();
    let slow = {} as ReadState & { data?: string };
    let fast = {} as ReadState & { data?: string };
    let storage = {} as SuiteStorage;
    function Slow() {
      slow = useResource(DOC, async (result: ReadResult) => {
        const text = await result.text();
        await gate.promise;
        return text;
      });
      storage = useStorage();
      return null;
    }
    function Fast() {
      fast = useResource(DOC, (result) => result.text());
      return null;
    }
    const tree = (second: boolean) =>
      createElement(fake.Provider, null, createElement(Slow), second ? createElement(Fast) : null);
    await mount(tree(false));
    expect(slow.loading).toBe(true);
    // Interleave: the same URL is read again, fresh, while the first parse is pending.
    fake.setCacheProvenance(DOC, "miss");
    await storage.read(DOC);
    await rerender(tree(true));
    expect(fast).toMatchObject({ data: "cached", fromCache: false, stale: false });
    gate.resolve();
    await settle();
    expect(slow).toMatchObject({ data: "cached", fromCache: true, stale: true });
  });

  it("M3: fresh data is not labelled stale by a later stale read", async () => {
    const fake = createFakeSuite();
    await seedDoc(fake);
    const gate = deferred();
    let slow = {} as ReadState & { data?: string };
    let fast = {} as ReadState & { data?: string };
    function Slow() {
      slow = useResource(DOC, async (result: ReadResult) => {
        await gate.promise;
        return result.text();
      });
      return null;
    }
    function Fast() {
      fast = useResource(DOC, (result) => result.text());
      return null;
    }
    const tree = (second: boolean) =>
      createElement(fake.Provider, null, createElement(Slow), second ? createElement(Fast) : null);
    await mount(tree(false));
    fake.setCacheProvenance(DOC, "stale");
    await rerender(tree(true));
    expect(fast).toMatchObject({ fromCache: true, stale: true });
    gate.resolve();
    await settle();
    expect(slow).toMatchObject({ data: "cached", fromCache: false, stale: false });
  });

  it("collects every page of a listing (LWS paging)", async () => {
    const fake = createFakeSuite({ protocol: "lws", memory: { pageSize: 1 } });
    const storage = fake.storage();
    for (const name of ["a", "b", "c"])
      await storage.create(ALICE_ROOT, name, { contentType: "text/plain", name });
    let listing = {} as ReturnType<typeof useContainer>;
    let all: SuiteStorage | undefined;
    function Probe() {
      listing = useContainer(ALICE_ROOT);
      all = useStorage();
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(listing.listing?.entries).toHaveLength(3);
    expect(listing.listing?.url).toBe(ALICE_ROOT);
    expect(await all?.listAll(ALICE_ROOT)).toHaveLength(3);
  });

  it("refuses listings whose pages repeat or never end", async () => {
    const fake = createFakeSuite();
    let pages = 0;
    const createClient: SuiteAdapters["createClient"] = async (options) => {
      const client = await fake.adapters.createClient(options);
      const storage: StorageClient = {
        ...client.storage,
        list: async (container, opts) => {
          pages++;
          if (container.endsWith("loop/"))
            return { items: [], next: { url: "x" }, total: null, etag: null };
          return {
            items: [],
            next: { url: `${container}?page=${opts?.cursor?.url ?? ""}${pages}` },
            total: null,
            etag: null,
          };
        },
      };
      return { ...client, storage } as PodClient;
    };
    let loop = {} as ReadState;
    let endless = {} as ReadState;
    function Probe() {
      loop = useContainer(`${ALICE_ROOT}loop/`);
      endless = useContainer(`${ALICE_ROOT}endless/`);
      return null;
    }
    await mount(
      createElement(
        SuiteSdkProvider,
        {
          manager: fake.manager,
          adapters: { ...fake.adapters, createClient },
        },
        createElement(Probe),
      ),
    );
    await settle(20);
    expect(loop.error).toMatchObject({ code: "invalid-response" });
    expect(endless.error).toMatchObject({ code: "invalid-response" });
  });

  it("never renders another account's data after a switch", async () => {
    const fake = createFakeSuite({ accounts: [{ webId: ALICE }, { webId: BOB }] });
    await seedDoc(fake);
    let state = {} as ReadState & { data?: string };
    let accounts = {} as AccountsSession;
    function Probe() {
      state = useResource(DOC, (result) => result.text());
      accounts = useAccounts();
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(state.data).toBe("cached");
    await act(async () => accounts.switchTo(BOB));
    await settle();
    expect(state.data).toBeUndefined();
    // Bob's storage refuses Alice's URL without a request.
    expect(state.error).toMatchObject({ code: "scope" });
  });
});

describe("useCapabilities (review L3, L4)", () => {
  it("L3: refresh keeps data, caps and the outbox while features re-resolve", async () => {
    const fake = createFakeSuite();
    await seedDoc(fake);
    const second = deferred();
    // The next discovery waits for `pause`, or fails once with `fail` (each used once).
    let pause: Promise<void> | null = null;
    let fail = false;
    const createClient: SuiteAdapters["createClient"] = async (options) => {
      const paused = pause;
      pause = null;
      if (paused !== null) await paused;
      if (fail) {
        fail = false;
        throw new Error("description unreachable");
      }
      return fake.adapters.createClient(options);
    };
    const history: { caps: boolean; data: unknown }[] = [];
    let caps = {} as UseCapabilitiesResult;
    let outbox = {} as UseOutboxResult;
    function Probe() {
      caps = useCapabilities();
      outbox = useOutbox();
      const resource = useResource(DOC, (result) => result.text());
      history.push({ caps: caps.caps !== undefined, data: resource.data });
      return null;
    }
    await mount(
      createElement(
        SuiteSdkProvider,
        { manager: fake.manager, adapters: { ...fake.adapters, createClient } },
        createElement(Probe),
      ),
    );
    const before = caps.caps;
    const retry = outbox.retry;
    history.length = 0;
    pause = second.promise;
    act(() => caps.refresh());
    expect(caps.loading).toBe(true);
    expect(caps.caps).toBe(before);
    second.resolve();
    await settle();
    expect(caps.loading).toBe(false);
    expect(caps.caps).toEqual(before);
    expect(outbox.retry).toBe(retry);
    expect(history.every((entry) => entry.caps && entry.data === "cached")).toBe(true);
    // A failed refresh keeps the previous capabilities and reports the error.
    fail = true;
    act(() => caps.refresh());
    await settle();
    expect(caps.caps).toEqual(before);
    expect(String(caps.error)).toMatch(/unreachable/);
  });

  it("retries a failed connection on refresh", async () => {
    const fake = createFakeSuite();
    let calls = 0;
    const createClient: SuiteAdapters["createClient"] = async (options) => {
      if (++calls === 1) throw new Error("offline at start");
      return fake.adapters.createClient(options);
    };
    let caps = {} as UseCapabilitiesResult;
    function Probe() {
      caps = useCapabilities();
      return null;
    }
    await mount(
      createElement(
        SuiteSdkProvider,
        { manager: fake.manager, adapters: { ...fake.adapters, createClient } },
        createElement(Probe),
      ),
    );
    expect(caps.caps).toBeUndefined();
    expect(String(caps.error)).toMatch(/offline at start/);
    expect(caps.loading).toBe(false);
    await act(async () => caps.refresh());
    await settle();
    expect(caps.caps?.protocol).toBe("solid");
    expect(caps.error).toBeUndefined();
  });

  it("L4: one description cache across account switches", async () => {
    const fake = createFakeSuite({ accounts: [{ webId: ALICE }, { webId: BOB }] });
    const caches = new Set<unknown>();
    const createClient: SuiteAdapters["createClient"] = async (options) => {
      caches.add(options.capabilities);
      return fake.adapters.createClient(options);
    };
    let accounts = {} as AccountsSession;
    function Probe() {
      accounts = useAccounts();
      return null;
    }
    await mount(
      createElement(
        SuiteSdkProvider,
        { manager: fake.manager, adapters: { ...fake.adapters, createClient } },
        createElement(Probe),
      ),
    );
    await act(async () => accounts.switchTo(BOB));
    await settle();
    await act(async () => accounts.switchTo(ALICE));
    await settle();
    expect(caches.size).toBe(1);
  });

  it("derives accessRequests from the profile inbox on Solid", async () => {
    const fake = createFakeSuite();
    await seedProfile(
      fake.storage(),
      turtle("Alice", "; <http://www.w3.org/ns/ldp#inbox> <https://alice.example/inbox/> "),
    );
    let caps = {} as UseCapabilitiesResult;
    function Probe() {
      caps = useCapabilities();
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(caps.caps?.accessRequests).toBe(true);
    expect(caps.caps?.notifyAgents).toBe(true);
  });

  it("keeps accessRequests off when the profile cannot be read", async () => {
    const fake = createFakeSuite();
    let caps = {} as UseCapabilitiesResult;
    function Probe() {
      caps = useCapabilities();
      return null;
    }
    await mount(
      createElement(
        SuiteSdkProvider,
        {
          manager: fake.manager,
          adapters: {
            ...fake.adapters,
            readProfile: async () => {
              throw new Error("unreadable");
            },
          },
          selfRegistration: true,
        },
        createElement(Probe),
      ),
    );
    expect(caps.caps?.accessRequests).toBe(false);
    expect(caps.caps?.selfRegistration).toBe(true);
  });
});

describe("useOutbox (SDK-APP-08, review L5)", () => {
  it("queues three writes offline, then replays them in order when back online", async () => {
    const fake = createFakeSuite();
    let outbox = {} as UseOutboxResult;
    let storage = {} as SuiteStorage;
    function Probe() {
      outbox = useOutbox();
      storage = useStorage();
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    fake.setOnline(false);
    for (const name of ["one", "two", "three"])
      await act(async () =>
        storage.write(`${ALICE_ROOT}${name}.txt`, name, {
          contentType: "text/plain",
          ifMatch: "*",
        }),
      );
    await settle();
    expect(outbox.pending.map((item) => item.url)).toEqual([
      `${ALICE_ROOT}one.txt`,
      `${ALICE_ROOT}two.txt`,
      `${ALICE_ROOT}three.txt`,
    ]);
    const before = fake.requests.length;
    await act(async () => fake.setOnline(true));
    // The three go one after another, which a busy machine doesn't do in a set number of turns.
    for (let i = 0; i < 100 && outbox.pending.length; i++) await settle(1);
    expect(outbox.pending).toEqual([]);
    const puts = fake.requests.slice(before).filter((request) => request.method === "PUT");
    expect(puts.map((request) => request.url)).toEqual([
      `${ALICE_ROOT}one.txt`,
      `${ALICE_ROOT}two.txt`,
      `${ALICE_ROOT}three.txt`,
    ]);
    expect(await (await fake.storage().read(`${ALICE_ROOT}two.txt`)).text()).toBe("two");
  });

  it("turns a 412 on replay into a conflict that resolve('theirs') drops", async () => {
    const fake = createFakeSuite();
    await seedDoc(fake, "base");
    const { etag } = await fake.storage().head(DOC);
    let outbox = {} as UseOutboxResult;
    let storage = {} as SuiteStorage;
    function Probe() {
      outbox = useOutbox();
      storage = useStorage();
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    fake.setOnline(false);
    await act(async () =>
      storage.write(DOC, "mine", { contentType: "text/plain", ifMatch: etag as string }),
    );
    await fake.storage().write(DOC, "theirs", { contentType: "text/plain", ifMatch: "*" });
    await act(async () => fake.setOnline(true));
    await settle(10);
    expect(outbox.conflicts).toHaveLength(1);
    await act(async () => outbox.resolve(outbox.conflicts[0] as never, "theirs"));
    await settle();
    expect(outbox.conflicts).toEqual([]);
    expect(await (await fake.storage().read(DOC)).text()).toBe("theirs");
  });

  it("L5: each storage of an account has its own queue", async () => {
    const Second = "https://alice-two.example/";
    const fake = createFakeSuite({ accounts: [{ webId: ALICE, moreStorages: [Second] }] });
    const namespaces: string[] = [];
    const createOutbox: SuiteAdapters["createOutbox"] = (options) => {
      namespaces.push(options.storage);
      return fake.adapters.createOutbox(options);
    };
    let outbox = {} as UseOutboxResult;
    let storage = {} as SuiteStorage;
    function Probe() {
      outbox = useOutbox();
      storage = useStorage();
      return null;
    }
    const tree = (storageUrl?: string) =>
      createElement(
        SuiteSdkProvider,
        { manager: fake.manager, adapters: { ...fake.adapters, createOutbox }, storageUrl },
        createElement(Probe),
      );
    await mount(tree());
    fake.setOnline(false);
    await act(async () =>
      storage.write(`${ALICE_ROOT}queued.txt`, "q", { contentType: "text/plain", ifMatch: "*" }),
    );
    await settle();
    expect(outbox.pending).toHaveLength(1);
    fake.setOnline(true);
    // Storage B connects and replays its own (empty) queue; A's write is untouched.
    await rerender(tree(Second));
    await settle(10);
    expect(storage.root).toBe(Second);
    expect(outbox.pending).toEqual([]);
    await rerender(tree(ALICE_ROOT));
    await settle(10);
    expect(namespaces).toEqual([ALICE_ROOT, Second, ALICE_ROOT]);
    expect(await (await fake.storage(ALICE_ROOT).read(`${ALICE_ROOT}queued.txt`)).text()).toBe("q");
  });

  it("sends directly when there is no outbox", async () => {
    const fake = createFakeSuite();
    let storage = {} as SuiteStorage;
    let outbox = {} as UseOutboxResult;
    function Probe() {
      storage = useStorage();
      outbox = useOutbox();
      return null;
    }
    await mount(
      createElement(
        SuiteSdkProvider,
        { manager: fake.manager, adapters: { ...fake.adapters, createOutbox: () => null } },
        createElement(Probe),
      ),
    );
    const result = await storage.create(ALICE_ROOT, "x", { contentType: "text/plain", name: "x" });
    expect(result.queued).toBeUndefined();
    const rdf = await storage.writeRdf(`${ALICE_ROOT}x.ttl`, [], { ifMatch: "*" });
    await storage.delete(`${ALICE_ROOT}x.ttl`, { ifMatch: rdf.etag as string });
    expect(outbox.pending).toEqual([]);
  });

  it("passes the remaining operations through", async () => {
    const fake = createFakeSuite();
    let storage = {} as SuiteStorage;
    function Probe() {
      storage = useStorage();
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    await storage.create(ALICE_ROOT, null, { kind: "container", name: "folder" });
    const written = await storage.write(`${ALICE_ROOT}a.ttl`, "<#a> <#b> <#c>.", {
      contentType: "text/turtle",
      ifMatch: "*",
    });
    expect((await storage.head(`${ALICE_ROOT}a.ttl`)).status).toBe(200);
    expect(await (await storage.read(`${ALICE_ROOT}a.ttl`)).text()).toContain("<#a>");
    expect((await storage.readRdf(`${ALICE_ROOT}a.ttl`)).dataset.size).toBe(1);
    expect(await storage.parentOf(`${ALICE_ROOT}a.ttl`)).toBe(ALICE_ROOT);
    const patched = await storage
      .patch(`${ALICE_ROOT}a.ttl`, { insert: [], delete: [] } as never, {
        ifMatch: written.etag as string,
      })
      .catch((error: unknown) => error);
    expect(patched).toBeDefined();
    const current = await storage.head(`${ALICE_ROOT}a.ttl`);
    const moved = await storage.move(`${ALICE_ROOT}a.ttl`, `${ALICE_ROOT}folder/`, {
      ifMatch: current.etag as string,
    });
    expect(moved.url).toBe(`${ALICE_ROOT}folder/a.ttl`);
    const metadata = await storage.metadata(moved.url).catch((error: unknown) => error);
    expect(metadata).toBeDefined();
    const set = await storage
      .setMetadata(moved.url, [], { ifMatch: "*" })
      .catch((error: unknown) => error);
    expect(set).toBeDefined();
    await storage.delete(moved.url, { requiresOnline: true, ifMatch: moved.etag as string });
  });

  it("is empty and inert outside a provider, and accepts a conflict ID", async () => {
    let outbox = {} as UseOutboxResult;
    function Probe() {
      outbox = useOutbox();
      return null;
    }
    await mount(createElement(Probe));
    expect(outbox.pending).toEqual([]);
    await expect(outbox.resolve("id", "mine")).resolves.toBeUndefined();
  });
});

describe("useProfile (A-19, review L8, L9)", () => {
  it("reads the WebID document from the fake storage, with fallbacks, and refreshes", async () => {
    const fake = createFakeSuite({
      accounts: [
        { webId: ALICE, name: "Fallback Alice" },
        { webId: BOB, name: "Bob" },
      ],
    });
    await seedProfile(
      fake.storage(),
      turtle("Alice Example", "; <http://xmlns.com/foaf/0.1/img> <https://alice.example/me.png> "),
    );
    let alice = {} as UseProfileResult;
    let bob = {} as UseProfileResult;
    let stranger = {} as UseProfileResult;
    let none = {} as UseProfileResult;
    function Probe() {
      alice = useProfile(ALICE);
      bob = useProfile(BOB);
      stranger = useProfile("https://stranger.example/#me");
      none = useProfile(undefined);
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(alice).toMatchObject({
      displayName: "Alice Example",
      avatarUrl: "https://alice.example/me.png",
      loading: false,
    });
    expect(bob).toMatchObject({ displayName: "Bob", loading: false });
    expect(stranger).toMatchObject({ loading: false });
    expect(stranger.displayName).toBeUndefined();
    expect(none.loading).toBe(false);
    act(() => none.refresh());
    await seedProfile(fake.storage(), turtle("Alice Renamed"));
    act(() => alice.refresh());
    expect(alice.loading).toBe(true);
    await settle();
    expect(alice.displayName).toBe("Alice Renamed");
    expect(alice.avatarUrl).toBeUndefined();
  });

  it("reports an unreadable profile", async () => {
    const fake = createFakeSuite();
    await fake.storage().write(PROFILE, "not turtle", { contentType: "text/plain", ifMatch: "*" });
    let alice = {} as UseProfileResult;
    function Probe() {
      alice = useProfile(ALICE);
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(alice.loading).toBe(false);
    expect(alice.error).toBeDefined();
  });
});

describe("useSubscription (A-15, review L10)", () => {
  it("delivers changes, maps their types and stops on unmount", async () => {
    const fake = createFakeSuite();
    const events: SuiteChangeEvent[] = [];
    const errors: unknown[] = [];
    function Probe({ url }: { url?: string }) {
      useSubscription(url, (event) => events.push(event), {
        recursive: true,
        onError: (error) => errors.push(error),
      });
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe, { url: ALICE_ROOT })));
    expect(fake.subscriptions()).toEqual([[ALICE_ROOT]]);
    for (const type of ["Create", "Add", "Update", "Move", "Delete", "Remove"] as const)
      fake.notify({ url: `${ALICE_ROOT}deep/x`, type, actor: BOB });
    fake.notify({ url: "https://elsewhere.example/x" });
    expect(events.map((event) => event.type)).toEqual([
      "create",
      "create",
      "update",
      "update",
      "delete",
      "delete",
    ]);
    expect(events[0]).toMatchObject({ url: `${ALICE_ROOT}deep/x`, actor: BOB });
    await rerender(createElement(fake.Provider, null, createElement(Probe, {})));
    expect(fake.subscriptions()).toEqual([]);
    expect(errors).toEqual([]);
  });

  it("L10: reports a subscription the server closes after it was established", async () => {
    const fake = createFakeSuite();
    const errors: unknown[] = [];
    const events: SuiteChangeEvent[] = [];
    function Probe() {
      useSubscription(DOC, (event) => events.push(event), {
        onError: (error) => errors.push(error),
      });
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    fake.notify({ url: DOC });
    expect(events[0]).toMatchObject({ type: "update", url: DOC });
    expect(events[0]?.actor).toBeUndefined();
    act(() => fake.closeSubscriptions("gone"));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toBeInstanceOf(SubscriptionClosedError);
    expect((errors[0] as SubscriptionClosedError).reason).toBe("gone");
    expect(new SubscriptionClosedError().message).toBe("Subscription closed");
  });

  it("pauses while hidden and resyncs when visible again", async () => {
    const fake = createFakeSuite();
    let visibility: DocumentVisibilityState = "hidden";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    const resyncs: Date[] = [];
    function Probe() {
      useSubscription(DOC, () => {}, { onResync: (since) => resyncs.push(since) });
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(fake.subscriptions()).toEqual([]);
    visibility = "visible";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await settle();
    expect(fake.subscriptions()).toEqual([[DOC]]);
    expect(resyncs).toHaveLength(1);
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    expect(resyncs).toHaveLength(1);
    visibility = "hidden";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await settle();
    expect(fake.subscriptions()).toEqual([]);
    visibility = "visible";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    // Hidden again before the subscription resolves: it is closed, not kept.
    visibility = "hidden";
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await settle();
    expect(fake.subscriptions()).toEqual([]);
  });

  it("forwards resyncs and refusals", async () => {
    const fake = createFakeSuite();
    const errors: unknown[] = [];
    function Probe() {
      useSubscription(DOC, () => {}, { onError: (error) => errors.push(error) });
      return null;
    }
    await mount(
      createElement(
        SuiteSdkProvider,
        {
          manager: fake.manager,
          adapters: {
            ...fake.adapters,
            createNotifications: () => ({
              plan: () => ({ channel: "none", reason: "test" }),
              subscribe: async () => {
                throw new Error("refused");
              },
            }),
          },
        },
        createElement(Probe),
      ),
    );
    expect(errors.map(String)).toContain("Error: refused");
  });
});

describe("useSearch, useTypeIndex, useClientId", () => {
  it("searches the active storage, locally when there is no server search", async () => {
    const fake = createFakeSuite();
    let empty = {} as UseSearchResult;
    let found = {} as UseSearchResult;
    function Empty() {
      empty = useSearch({ text: "x" });
      return null;
    }
    function Found() {
      found = useSearch({ text: "y" });
      return null;
    }
    await mount(
      createElement(
        "div",
        null,
        createElement(fake.Provider, null, createElement(Empty)),
        createElement(
          SuiteSdkProvider,
          {
            manager: createFakeSuite().manager,
            adapters: {
              ...fake.adapters,
              createLocalSearch: () => ({
                search: async () => ({
                  source: "local",
                  results: [{ url: DOC, title: "doc", parent: ALICE_ROOT }],
                }),
              }),
            },
          },
          createElement(Found),
        ),
      ),
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
    await settle();
    expect(empty.page).toEqual({ source: "local", results: [] });
    expect(found.page?.results.map((result) => result.url)).toEqual([DOC]);
  });

  it("needs a search function outside a provider", () => {
    function Probe() {
      useSearch(null);
      return null;
    }
    const local = createRoot(document.createElement("div"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => act(() => local.render(createElement(Probe)))).toThrow(/search function/);
    errors.mockRestore();
  });

  it("registers and finds a type on Solid", async () => {
    const fake = createFakeSuite();
    await seedProfile(fake.storage(), turtle("Alice"));
    let index = {} as SuiteTypeIndex;
    function Probe() {
      index = useTypeIndex();
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    const Tracker = "http://www.w3.org/2005/01/wf/flow#Tracker";
    const container = `${ALICE_ROOT}tasks/`;
    await index.register(Tracker, { container });
    expect(await index.find(Tracker)).toEqual([container]);
    expect((await index.findAll([Tracker])).get(Tracker)).toEqual([container]);
    expect(await index.findRegistrations(Tracker)).toEqual([
      { location: container, source: "private" },
    ]);
    expect((await index.findAllRegistrations([Tracker])).get(Tracker)).toHaveLength(1);
    await index.unregister(Tracker, { container });
    expect(await index.find(Tracker)).toEqual([]);
    await expect(index.listClasses()).rejects.toMatchObject({ code: "unsupported" });
  });

  it("returns the create hint on LWS", async () => {
    const fake = createFakeSuite({ protocol: "lws" });
    let index = {} as SuiteTypeIndex;
    function Probe() {
      index = useTypeIndex();
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    const Task = "http://www.w3.org/2005/01/wf/flow#Task";
    expect(await index.register(Task, { container: `${ALICE_ROOT}tasks/` })).toEqual({
      links: [{ rel: "type", target: Task }],
    });
  });

  it("exposes the Client ID Document", async () => {
    const fake = createFakeSuite();
    let info = {} as ReturnType<typeof useClientId>;
    function Probe() {
      info = useClientId();
      return null;
    }
    await mount(
      createElement(
        SuiteSdkProvider,
        {
          manager: fake.manager,
          adapters: fake.adapters,
          clientIdDocument: {
            url: "https://app.example/.well-known/solid-client-id.jsonld",
            name: "Suite",
            logo: "https://app.example/logo.svg",
          },
        },
        createElement(Probe),
      ),
    );
    expect(info).toEqual({
      url: "https://app.example/.well-known/solid-client-id.jsonld",
      name: "Suite",
      logo: "https://app.example/logo.svg",
    });
  });
});

describe("the fake suite", () => {
  it("looks storages up by root or WebID and rejects unknown storages", async () => {
    const fake = createFakeSuite();
    expect(fake.storage(ALICE_ROOT)).toBe(fake.storage());
    expect(fake.storage(ALICE)).toBe(fake.storage());
    await expect(
      fake.adapters.createClient({
        storage: "https://nowhere.example/",
        fetch,
        capabilities: {} as never,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(/No fake storage/);
    expect(fake.adapters.createLocalSearch({ webId: ALICE, storage: fake.storage() })).toBeNull();
    const auth = fake.manager.authFor(null);
    await expect(auth.login()).rejects.toThrow(/fake account manager/);
    expect(await auth.identity()).toBeNull();
    expect(await auth.remembered()).toEqual([]);
    await auth.logout();
    expect(await auth.retireIfOwnedBy({} as never)).toEqual({ retired: false, reason: "no-grant" });
    expect(auth.fetchFor({} as never)).toBe(auth.fetch);
    expect(auth.nonInteractiveFetch).not.toBe(auth.fetch);
    const stop = auth.on("login", () => {});
    stop();
    expect(fake.manager.fetchFor).toThrow();
    await fake.manager.restoreAll();
    expect(fake.manager.fetchFor(ALICE)).toBeTypeOf("function");
    expect((await fake.manager.fetch(`${ALICE_ROOT}x`)).status).toBe(204);
    expect((await fake.manager.nonInteractiveFetch(`${ALICE_ROOT}x`)).status).toBe(204);
    await fake.manager.remove(ALICE);
    expect((await fake.manager.fetch(new Request(`${ALICE_ROOT}x`))).status).toBe(204);
    expect((await fake.manager.nonInteractiveFetch(`${ALICE_ROOT}x`)).status).toBe(204);
    expect(fake.adapters.createNotifications({} as never).plan().channel).toBe("poll");
    fake.manager.dispose();
    const subscription = await fake.adapters
      .createNotifications({} as never)
      .subscribe([ALICE_ROOT]);
    const stopState = subscription.on("state", () => {});
    stopState();
    const iterator = subscription[Symbol.asyncIterator]();
    expect(await iterator.next()).toEqual({ done: true, value: undefined });
    expect(subscription.matches(`${ALICE_ROOT}x`)).toBe(true);
    expect(subscription.matches(`${ALICE_ROOT}a/b`)).toBe(false);
    await subscription.close();
    await subscription.close();
    expect(fake.subscriptions()).toEqual([]);
  });
});
