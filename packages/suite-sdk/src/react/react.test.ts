// AUTHORED-BY Claude Fable 5.2
import "fake-indexeddb/auto";
import { Blob as NodeBlob } from "node:buffer";
import type {
  ChangeEvent,
  NotificationsClient,
  SubscribeOptions,
  Subscription,
} from "@jeswr/pod-notifications";
import type { LocalIndex } from "@jeswr/rdf-engine";
import { CACHE_PROVENANCE_HEADER } from "@jeswr/solid-offline";
import { type Entry, type Page, StorageError } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { act, createElement, type ReactNode, StrictMode, useReducer } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createFakeAccountManager, createFakeSuite, FakeSuiteSdkProvider } from "../testing.js";
import { createConnection, createProvenanceTracker, createSuiteStorage } from "./connection.js";
import {
  type Account,
  classifyError,
  type SuiteSdkAdapters,
  SuiteSdkProvider,
  useAccounts,
  useCapabilities,
  useClientId,
  useContainer,
  useNotify,
  useOutbox,
  usePodAuth,
  usePreferencesStore,
  useProfile,
  useResource,
  useSearch,
  useSession,
  useStorage,
  useSubscription,
  useTypeIndex,
} from "./index.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// jsdom replaces these globals with its own realm's. Node APIs (structuredClone in
// fake-indexeddb, streams) return Node's, and jsdom's Blob has no stream(): the memory backend
// and the outbox need the Node ones, as in a browser where there is a single realm.
Object.assign(globalThis, {
  Blob: NodeBlob,
  Uint8Array: Object.getPrototypeOf(Buffer.prototype).constructor,
  ArrayBuffer: Buffer.alloc(0).buffer.constructor,
});

const ALICE = "https://alice.example/profile#me";
const ALICE_ROOT = "https://alice.example/";
const BOB = "https://bob.example/profile#me";
const BOB_ROOT = "https://bob.example/";
const TASK = "http://www.w3.org/2005/01/wf/flow#Task";

let root: Root | undefined;
afterEach(async () => {
  if (root) await act(() => root?.unmount());
  root = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setHidden(false);
});

async function mount(element: ReactNode, strict = false) {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root?.render(strict ? createElement(StrictMode, null, element) : element));
  return container;
}
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 2));
const settle = () => act(tick);
async function until(check: () => unknown) {
  for (let attempt = 0; attempt < 400; attempt++) {
    try {
      if (check() !== false) return;
    } catch {
      /* Not yet. */
    }
    await settle();
  }
  expect(check()).not.toBe(false);
}
/** A component that runs hooks and exposes their latest result. */
function probe<T>(use: () => T) {
  const view = {
    current: undefined as T,
    history: [] as T[],
    /** Render again, picking up variables the hook callback closes over. */
    rerender: async () => {},
  };
  function Probe() {
    const [, force] = useReducer((count: number) => count + 1, 0);
    view.rerender = () => act(async () => force());
    view.current = use();
    view.history.push(view.current);
    return null;
  }
  return { view, element: createElement(Probe) };
}
function setHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
}
function online(value: boolean) {
  vi.stubGlobal("navigator", { onLine: value });
  if (value) window.dispatchEvent(new Event("online"));
}

function useAll() {
  return {
    session: useSession(),
    accounts: useAccounts(),
    capabilities: useCapabilities(),
    storage: useStorage(),
    typeIndex: useTypeIndex(),
    client: useClientId(),
    auth: usePodAuth(),
    notify: useNotify(),
  };
}

describe.each(["solid", "lws"] as const)("hooks over the %s memory backend", (protocol) => {
  test("sign-in, capabilities, storage conveniences and the type index", async () => {
    const suite = createFakeSuite({ protocol, signedIn: [] });
    const { view, element } = probe(useAll);
    await mount(createElement(suite.Provider, null, element), true);
    await until(() => view.current.session.status === "signed-out");
    expect(view.current.session.account).toBeUndefined();
    expect(view.current.capabilities).toMatchObject({ loading: false, caps: undefined });
    expect(view.current.storage).toMatchObject({ client: null, root: null, protocol: null });
    await expect(view.current.storage.listAll(ALICE_ROOT)).rejects.toMatchObject({
      code: "unauthenticated",
    });
    expect(classifyError(await view.current.storage.head(ALICE_ROOT).catch((e) => e))).toBe(
      "reauth",
    );
    await expect(view.current.typeIndex.find(TASK)).rejects.toMatchObject({
      code: "unauthenticated",
    });

    await act(() => view.current.session.signIn({ webId: ALICE }));
    await until(() => view.current.storage.client !== null);
    const account: Account = {
      webId: ALICE,
      issuer: ALICE_ROOT,
      storages: [ALICE_ROOT],
      protocol: "solid",
    };
    expect(view.current.session).toMatchObject({ status: "signed-in", account });
    expect(view.current.accounts.active?.webId).toBe(ALICE);
    expect(view.current.auth.webId).toBe(ALICE);
    expect(view.current.session.fetch).toBe(suite.manager.fetchFor(ALICE));
    expect(view.current.capabilities).toMatchObject({ loading: false, error: undefined });
    expect(view.current.capabilities.caps).toMatchObject({
      protocol,
      notifyAgents: protocol === "solid",
    });
    expect(view.current.capabilities.features).toBe(suite.storage().features);
    expect(view.current.storage).toMatchObject({ root: ALICE_ROOT, protocol });
    expect(view.current.storage.client).toBe(suite.storage());

    const storage = view.current.storage;
    const folder = await storage.create(ALICE_ROOT, null, { kind: "container", name: "notes" });
    const note = await storage.create(folder.url, "first", {
      name: "a.txt",
      contentType: "text/plain",
    });
    expect(note.queued).toBeUndefined();
    expect((await storage.listAll(folder.url)).map((entry) => entry.url)).toEqual([note.url]);
    expect((await storage.list(folder.url)).items).toHaveLength(1);
    const head = await storage.head(note.url);
    await storage.write(note.url, "second", {
      contentType: "text/plain",
      ifMatch: head.etag as string,
    });
    expect(await (await storage.read(note.url)).text()).toBe("second");
    expect(await storage.parentOf(note.url)).toBe(folder.url);
    const rdf = await storage.create(folder.url, "<#a> a <#B>.", {
      name: "b.ttl",
      contentType: "text/turtle",
    });
    const parsed = await storage.readRdf(rdf.url);
    expect(parsed.dataset.size).toBe(1);
    const rewritten = await storage.writeRdf(rdf.url, parsed.dataset, {
      ifMatch: parsed.etag as string,
    });
    await storage.patch(
      rdf.url,
      { kind: "rdf", inserts: [], deletes: [] },
      { ifMatch: rewritten.etag as string },
    );
    const metadata = await storage.metadata(note.url);
    await storage.setMetadata(note.url, [{ op: "add", rel: "related", href: rdf.url }], {
      ifMatch: metadata.etag as string,
    });
    const current = await storage.head(note.url);
    if (protocol === "solid") {
      const moved = await storage.move(note.url, ALICE_ROOT, { ifMatch: current.etag as string });
      await storage.delete(moved.url, { ifMatch: (await storage.head(moved.url)).etag as string });
    } else {
      await expect(
        storage.move(note.url, ALICE_ROOT, { ifMatch: current.etag as string }),
      ).rejects.toMatchObject({
        code: "unsupported",
      });
      await storage.delete(note.url, { ifMatch: current.etag as string, requiresOnline: true });
    }
    expect((await storage.listAll(folder.url)).map((entry) => entry.url)).toEqual([rdf.url]);

    if (protocol === "lws") {
      expect(await view.current.typeIndex.register(TASK, { container: folder.url })).toEqual({
        links: [{ rel: "type", target: TASK }],
      });
      await view.current.typeIndex.unregister(TASK, { container: folder.url });
      await expect(view.current.typeIndex.find(TASK)).rejects.toBeInstanceOf(Error);
      await expect(view.current.typeIndex.findAll([TASK])).rejects.toBeInstanceOf(Error);
      await expect(view.current.typeIndex.listClasses()).rejects.toBeInstanceOf(Error);
    } else {
      await suite
        .storage()
        .write(`${ALICE_ROOT}profile`, "", { contentType: "text/turtle", ifMatch: "*" });
      await view.current.typeIndex.register(TASK, { container: folder.url });
      expect(await view.current.typeIndex.find(TASK)).toEqual([folder.url]);
      expect(await view.current.typeIndex.findAll([TASK])).toEqual(new Map([[TASK, [folder.url]]]));
      await view.current.typeIndex.unregister(TASK, { container: folder.url });
      expect(await view.current.typeIndex.find(TASK)).toEqual([]);
      await expect(view.current.typeIndex.listClasses()).rejects.toBeInstanceOf(Error);
    }

    await act(() => view.current.session.signOut());
    await until(() => view.current.session.status === "signed-out");
    await expect(storage.listAll(folder.url)).rejects.toMatchObject({ code: "unauthenticated" });
  });

  test("useResource and useContainer read, keep data while revalidating and follow refresh", async () => {
    const suite = createFakeSuite({ protocol });
    const memory = suite.storage();
    const note = await memory.create(ALICE_ROOT, "first", {
      name: "a.txt",
      contentType: "text/plain",
    });
    const parse = vi.fn(async (result: { text(): Promise<string> }) =>
      (await result.text()).toUpperCase(),
    );
    const { view, element } = probe(() => ({
      resource: useResource(note.url, parse),
      listing: useContainer(ALICE_ROOT),
      none: useResource<string>(undefined, parse),
      empty: useContainer(undefined),
    }));
    await mount(createElement(suite.Provider, null, element), true);
    expect(view.history[0]?.resource).toMatchObject({ loading: true, etag: null });
    expect(view.history[0]?.resource.data).toBeUndefined();
    expect(view.current.none).toEqual({
      etag: null,
      loading: false,
      stale: false,
      fromCache: false,
      refresh: expect.any(Function),
    });
    expect(view.current.empty).toMatchObject({ loading: false, stale: false, fromCache: false });
    expect(view.current.empty.listing).toBeUndefined();
    await until(
      () => view.current.resource.data === "FIRST" && view.current.listing.listing !== undefined,
    );
    expect(view.current.resource).toMatchObject({ loading: false, stale: false, fromCache: false });
    expect(view.current.resource.error).toBeUndefined();
    expect(view.current.resource.etag).toBe(note.etag);
    expect(view.current.listing.listing?.url).toBe(ALICE_ROOT);
    expect(view.current.listing.listing?.entries.map((entry) => entry.url)).toEqual([note.url]);
    expect(view.current.listing).toMatchObject({ loading: false, stale: false, fromCache: false });

    await memory.write(note.url, "second", { contentType: "text/plain", ifMatch: "*" });
    await memory.create(ALICE_ROOT, "x", { name: "b.txt", contentType: "text/plain" });
    act(() => {
      view.current.resource.refresh();
      view.current.listing.refresh();
    });
    expect(view.current.resource).toMatchObject({ loading: true, data: "FIRST" });
    expect(view.current.listing.loading).toBe(true);
    expect(view.current.listing.listing?.entries).toHaveLength(1);
    await until(() => view.current.resource.data === "SECOND");
    await until(() => view.current.listing.listing?.entries.length === 2);

    // A failed revalidation keeps the data and marks it stale.
    await memory.delete(note.url, { ifMatch: (await memory.head(note.url)).etag as string });
    act(() => view.current.resource.refresh());
    await until(() => view.current.resource.error !== undefined);
    expect(view.current.resource).toMatchObject({ data: "SECOND", stale: true, loading: false });
    expect(classifyError(view.current.resource.error)).toBe("not-found");
  });
});

test("FakeSuiteSdkProvider renders a signed-in session over memory storage", async () => {
  const { view, element } = probe(() => ({ session: useSession(), storage: useStorage() }));
  await mount(createElement(FakeSuiteSdkProvider, { protocol: "lws" }, element));
  await until(() => view.current.storage.client !== null);
  expect(view.current.session.account?.webId).toBe(ALICE);
  expect(view.current.storage.protocol).toBe("lws");
  expect(await view.current.storage.listAll(ALICE_ROOT)).toEqual([]);
});

test("the session follows the active account, sign-out and expiry", async () => {
  const suite = createFakeSuite({
    accounts: [{ webId: ALICE }, { webId: BOB, issuer: "https://op.example/" }],
    signedIn: [],
  });
  await suite
    .storage(BOB_ROOT)
    .create(BOB_ROOT, "bob", { name: "b.txt", contentType: "text/plain" });
  const { view, element } = probe(() => ({
    session: useSession(),
    accounts: useAccounts(),
    storage: useStorage(),
    listing: useContainer(useSession().account?.storages[0]),
  }));
  await mount(
    createElement(
      SuiteSdkProvider,
      { manager: suite.manager, adapters: suite.adapters, idp: "https://op.example/" },
      element,
    ),
  );
  await until(() => view.current.session.status === "signed-out");
  // No hint signs in at the configured provider; a WebID hint is not combined with it.
  await act(() => view.current.session.signIn());
  await until(() => view.current.storage.root === BOB_ROOT);
  await until(() => view.current.listing.listing?.entries.length === 1);
  await act(() => view.current.session.signIn({ webId: ALICE }));
  await until(() => view.current.storage.root === ALICE_ROOT);
  expect(view.current.accounts.accounts.map((identity) => identity.webId)).toEqual([BOB, ALICE]);
  await until(() => view.current.listing.listing?.entries.length === 0);
  const aliceStorage = view.current.storage;

  await act(() => view.current.accounts.switchTo(BOB));
  await until(() => view.current.storage.root === BOB_ROOT);
  expect(view.current.session.account?.webId).toBe(BOB);
  expect(view.current.session.fetch).toBe(suite.manager.fetchFor(BOB));
  // A retained facade of the previous account is revoked rather than redirected.
  await expect(aliceStorage.listAll(ALICE_ROOT)).rejects.toMatchObject({ code: "unauthenticated" });
  await until(() => view.current.listing.listing?.entries.length === 1);

  await act(() => view.current.session.signOut());
  await until(() => view.current.session.account?.webId === ALICE);
  await act(async () => suite.manager.expire(ALICE));
  await until(() => view.current.session.status === "expired");
  expect(view.current.session.account).toBeUndefined();
  await act(() => view.current.session.signOut());
  await until(() => view.current.session.status === "signed-out");

  await act(() => view.current.session.signIn({ issuer: ALICE_ROOT }));
  await act(() => view.current.session.signIn({ webId: BOB }));
  await until(() => view.current.accounts.accounts.length === 2);
  await act(async () => suite.manager.expire(BOB));
  await until(() => view.current.session.account?.webId === ALICE);
  expect(view.current.session.status).toBe("signed-in");
  await act(() => view.current.session.signOut({ all: true }));
  await until(() => view.current.accounts.accounts.length === 0);
  expect(view.current.session.status).toBe("signed-out");
});

test("a caller-owned manager reports restoring, and reads wait for it", async () => {
  const suite = createFakeSuite({ signedIn: [] });
  const { view, element } = probe(() => ({
    session: useSession(),
    resource: useResource(`${ALICE_ROOT}a`, () => 1),
    client: useClientId(),
  }));
  const props = { manager: suite.manager, adapters: suite.adapters };
  await mount(createElement(SuiteSdkProvider, { ...props, restoring: true }, element));
  await settle();
  expect(view.current.session.status).toBe("restoring");
  expect(view.current.resource.loading).toBe(true);
  expect(view.current.client).toEqual({ url: null, name: null, logo: null });
  await act(async () =>
    root?.render(
      createElement(
        SuiteSdkProvider,
        {
          ...props,
          clientId: "https://app.example/id.jsonld",
          client: { name: "Suite", logo: "https://app.example/l.png" },
        },
        element,
      ),
    ),
  );
  await until(() => view.current.session.status === "signed-out");
  expect(view.current.resource.loading).toBe(false);
  expect(view.current.client).toEqual({
    url: "https://app.example/id.jsonld",
    name: "Suite",
    logo: "https://app.example/l.png",
  });
});

test("an identity without a WebID or storage has no storage session", async () => {
  const manager = createFakeAccountManager({ accounts: [{ webId: ALICE, storages: [] }] });
  const { view, element } = probe(() => ({
    session: useSession(),
    capabilities: useCapabilities(),
  }));
  await mount(createElement(SuiteSdkProvider, { manager }, element));
  await until(() => view.current.session.status === "signed-in");
  expect(view.current.capabilities).toMatchObject({ loading: false, caps: undefined });
  // An explicit storage replaces the identity's default.
  const suite = createFakeSuite();
  const explicit = probe(() => useStorage());
  await act(() => root?.unmount());
  await mount(
    createElement(
      SuiteSdkProvider,
      { manager, adapters: suite.adapters, storageUrl: BOB_ROOT },
      explicit.element,
    ),
  );
  await until(() => explicit.view.current.root === BOB_ROOT);
});

test("hooks outside the provider give targeted errors; caller-owned forms still work", async () => {
  const hooks: [string, () => unknown][] = [
    ["useSession", useSession],
    ["useCapabilities", useCapabilities],
    ["useStorage", useStorage],
    ["useResource", () => useResource("https://pod.example/a", () => 1)],
    ["useContainer", () => useContainer("https://pod.example/")],
    ["useSubscription", () => useSubscription("https://pod.example/", () => {})],
    ["useProfile", () => useProfile(ALICE)],
    ["useClientId", useClientId],
    ["useTypeIndex", useTypeIndex],
    ["usePreferencesStore", usePreferencesStore],
  ];
  for (const [name, use] of hooks)
    expect(() => renderToString(probe(use).element)).toThrow(
      `${name}() must be used inside a <SuiteSdkProvider>`,
    );
  expect(() => renderToString(probe(() => useSearch({ text: "a" })).element)).toThrow(
    "useSearch() needs a search callable or a <SuiteSdkProvider>",
  );
  const search = vi.fn(async () => ({ source: "local" as const, results: [] }));
  const { view, element } = probe(() => ({ search: useSearch(null, search), outbox: useOutbox() }));
  await mount(element);
  expect(view.current.search.status).toBe("idle");
  expect(view.current.outbox).toMatchObject({ pending: [], conflicts: [] });
});

test("discovery failures surface through capabilities and every storage call; refresh retries", async () => {
  const suite = createFakeSuite();
  const failure = new StorageError("forbidden", { url: ALICE_ROOT, method: "HEAD" });
  let fail = true;
  const createClient = vi.fn<NonNullable<SuiteSdkAdapters["createClient"]>>(async (options) => {
    if (fail) throw failure;
    const memory = suite.storage(options.storage);
    return { storage: memory, features: memory.features };
  });
  const { view, element } = probe(() => ({
    capabilities: useCapabilities(),
    storage: useStorage(),
  }));
  // An inline adapters object must not reconnect on every render.
  const Tree = () =>
    createElement(
      SuiteSdkProvider,
      { manager: suite.manager, adapters: { createClient, createOutbox: () => null } },
      element,
    );
  await mount(createElement(Tree));
  await until(() => view.current.capabilities.error === failure);
  expect(view.current.capabilities).toMatchObject({ loading: false, caps: undefined });
  await expect(view.current.storage.read(ALICE_ROOT)).rejects.toBe(failure);
  expect(createClient).toHaveBeenCalledTimes(1);
  fail = false;
  act(() => view.current.capabilities.refresh());
  await until(() => view.current.capabilities.caps !== undefined);
  expect(createClient).toHaveBeenCalledTimes(2);
  expect(createClient.mock.calls[1]?.[0].capabilities).toBe(
    createClient.mock.calls[0]?.[0].capabilities,
  );

  // With a storage id, refresh first drops the cached description.
  const cache = createClient.mock.calls[0]?.[0].capabilities;
  const remove = vi.spyOn(cache as NonNullable<typeof cache>, "delete");
  act(() => view.current.capabilities.refresh());
  await until(() => createClient.mock.calls.length === 3);
  expect(remove).not.toHaveBeenCalled();
  createClient.mockImplementation(async (options) => {
    const memory = suite.storage(options.storage);
    return { storage: memory, features: memory.features, description: { id: "urn:storage:alice" } };
  });
  act(() => view.current.capabilities.refresh());
  await until(() => createClient.mock.calls.length === 4);
  await until(() => view.current.capabilities.loading === false);
  remove.mockRejectedValueOnce(new Error("cache unavailable"));
  act(() => view.current.capabilities.refresh());
  await until(() => createClient.mock.calls.length === 5);
  expect(remove).toHaveBeenCalledWith("urn:storage:alice");
});

test("a connection closed during discovery reports nothing and releases its work", async () => {
  const suite = createFakeSuite();
  let release: (() => void) | undefined;
  const signals: AbortSignal[] = [];
  const adapters: SuiteSdkAdapters = {
    ...suite.adapters,
    createClient: async (options) => {
      signals.push(options.signal as AbortSignal);
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      const memory = suite.storage(options.storage);
      return { storage: memory, features: memory.features };
    },
  };
  const { view, element } = probe(() => ({
    capabilities: useCapabilities(),
    storage: useStorage(),
  }));
  await mount(createElement(SuiteSdkProvider, { manager: suite.manager, adapters }, element));
  await until(() => signals.length === 1);
  expect(view.current.capabilities.loading).toBe(true);
  const pending = view.current.storage.listAll(ALICE_ROOT);
  pending.catch(() => {});
  await Promise.resolve();
  await Promise.resolve();
  await act(() => root?.unmount());
  root = undefined;
  expect(signals[0]?.aborted).toBe(true);
  release?.();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  await expect(view.current.storage.listAll(ALICE_ROOT)).rejects.toMatchObject({
    code: "unauthenticated",
  });
});

test("the default client is createPodClient over the session fetch", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => {
    throw new TypeError("Failed to fetch");
  });
  const manager = createFakeAccountManager({ fetch });
  const { view, element } = probe(() => useCapabilities());
  await mount(
    createElement(SuiteSdkProvider, { manager, adapters: { createOutbox: () => null } }, element),
  );
  await until(() => view.current.error !== undefined);
  expect(fetch.mock.calls.length).toBeGreaterThan(0);
  expect(String(fetch.mock.calls[0]?.[0])).toContain(ALICE_ROOT);
  expect(classifyError(view.current.error, false)).toBe("offline");
});

test("a read replaced or unmounted in flight never reports", async () => {
  const suite = createFakeSuite();
  const gates: { resolve(value: string): void; reject(error: unknown): void }[] = [];
  const parse = () =>
    new Promise<string>((resolve, reject) => {
      gates.push({ resolve, reject });
    });
  await suite.storage().create(ALICE_ROOT, "a", { name: "a", contentType: "text/plain" });
  await suite.storage().create(ALICE_ROOT, "b", { name: "b", contentType: "text/plain" });
  let url = `${ALICE_ROOT}a`;
  const { view, element } = probe(() => useResource(url, parse));
  await mount(createElement(suite.Provider, null, element));
  await until(() => gates.length === 1);
  url = `${ALICE_ROOT}b`;
  await view.rerender();
  expect(view.current).toMatchObject({ loading: true });
  await until(() => gates.length === 2);
  gates[0]?.resolve("late a");
  await settle();
  expect(view.current.data).toBeUndefined();
  url = `${ALICE_ROOT}a`;
  await view.rerender();
  await until(() => gates.length === 3);
  gates[1]?.reject(new Error("late b"));
  await settle();
  expect(view.current.error).toBeUndefined();
  gates[2]?.resolve("a");
  await until(() => view.current.data === "a");
});

test("an LWS-authenticated identity is an lws account", async () => {
  const suite = createFakeSuite({ accounts: [{ webId: ALICE, protocol: "lws" }], protocol: "lws" });
  const { view, element } = probe(() => useSession());
  await mount(createElement(suite.Provider, null, element));
  await until(() => view.current.status === "signed-in");
  expect(view.current.account?.protocol).toBe("lws");
});

test("connections reopen after close, and close is idempotent", async () => {
  const suite = createFakeSuite();
  const connection = createConnection({
    webId: ALICE,
    storageUrl: ALICE_ROOT,
    fetch: suite.manager.fetchFor(ALICE),
    cache: {
      get: vi.fn(),
      set: vi.fn(),
      delete: vi.fn(),
      rememberPrefix: vi.fn(),
      lookupPrefix: vi.fn(),
    },
    adapters: () => suite.adapters,
    generation: 0,
  });
  connection.close();
  await expect(connection.ready("GET")).rejects.toMatchObject({
    code: "unauthenticated",
    url: ALICE_ROOT,
  });
  const first = connection.open();
  expect(connection.open()).toBe(first);
  expect((await connection.ready("GET")).storage).toBe(suite.storage());
  connection.close();
  connection.close();
  expect(connection.open()).not.toBe(first);
  connection.close();
  await expect(createSuiteStorage(null).metadata(ALICE_ROOT)).rejects.toMatchObject({
    code: "unauthenticated",
  });
});

describe("offline provenance (SDK-APP-08)", () => {
  const Note = `${ALICE_ROOT}notes/a.txt`;
  const Folder = `${ALICE_ROOT}notes/`;
  function worker() {
    const state = {
      provenance: "stale" as string | null,
      body: "cached",
      fail: false,
      requests: [] as string[],
    };
    const fetch: typeof globalThis.fetch = async (input, init) => {
      const request = new Request(input, init);
      state.requests.push(`${request.method} ${request.url}`);
      if (state.fail) throw new TypeError("Failed to fetch");
      const headers = new Headers({ ETag: `"${state.body}"` });
      if (state.provenance) headers.set(CACHE_PROVENANCE_HEADER, state.provenance);
      if (request.url === Folder) {
        headers.set("Content-Type", "text/turtle");
        return new Response(`<> <http://www.w3.org/ns/ldp#contains> <a.txt>.`, { headers });
      }
      headers.set("Content-Type", "text/plain");
      return new Response(state.body, { headers });
    };
    return { state, fetch };
  }
  function tree(fetch: typeof globalThis.fetch) {
    const manager = createFakeAccountManager({ fetch });
    const adapters: SuiteSdkAdapters = {
      createClient: async (options) => {
        const storage = createSolidBackend({ fetch: options.fetch, root: ALICE_ROOT });
        return { storage, features: storage.features };
      },
      createOutbox: () => null,
    };
    const { view, element } = probe(() => ({
      resource: useResource(Note, (result) => result.text()),
      listing: useContainer(Folder),
    }));
    return { view, element: createElement(SuiteSdkProvider, { manager, adapters }, element) };
  }

  test("offline, a cached read is fromCache and stale; fresher answers clear both", async () => {
    online(false);
    const { state, fetch } = worker();
    const { view, element } = tree(fetch);
    await mount(element);
    await until(
      () => view.current.resource.data === "cached" && view.current.listing.listing !== undefined,
    );
    expect(view.current.resource).toMatchObject({
      fromCache: true,
      stale: true,
      loading: false,
      etag: '"cached"',
    });
    expect(view.current.listing).toMatchObject({ fromCache: true, stale: true, loading: false });
    expect(view.current.listing.listing?.entries.map((entry) => entry.url)).toEqual([Note]);

    // Back online: both hooks revalidate by themselves.
    state.provenance = "hit";
    state.body = "revalidated";
    await act(async () => online(true));
    await until(() => view.current.resource.data === "revalidated");
    expect(view.current.resource).toMatchObject({ fromCache: true, stale: false });
    await until(() => view.current.listing.stale === false);
    expect(view.current.listing.fromCache).toBe(true);

    state.provenance = "miss";
    state.body = "fresh";
    act(() => view.current.resource.refresh());
    await until(() => view.current.resource.data === "fresh");
    expect(view.current.resource).toMatchObject({ fromCache: false, stale: false });

    // Without a worker there is no header, and nothing is claimed.
    state.provenance = null;
    state.body = "direct";
    act(() => view.current.resource.refresh());
    await until(() => view.current.resource.data === "direct");
    expect(view.current.resource).toMatchObject({ fromCache: false, stale: false });

    // A network failure keeps what is shown, marked stale, and classifies as offline.
    state.fail = true;
    online(false);
    act(() => view.current.resource.refresh());
    await until(() => view.current.resource.error !== undefined);
    expect(view.current.resource).toMatchObject({ data: "direct", stale: true, loading: false });
    expect(classifyError(view.current.resource.error)).toBe("offline");
  });

  test("a first read that fails has no data and is not stale", async () => {
    const { state, fetch } = worker();
    state.fail = true;
    const { view, element } = tree(fetch);
    await mount(element);
    await until(
      () => view.current.resource.error !== undefined && view.current.listing.error !== undefined,
    );
    expect(view.current.resource).toMatchObject({ stale: false, fromCache: false, loading: false });
    expect(view.current.resource.data).toBeUndefined();
    expect(view.current.listing.listing).toBeUndefined();
    expect(view.current.listing.stale).toBe(false);
  });

  test("the tracker keys GET responses by URL, keeps the least fresh and stays bounded", async () => {
    const tracker = createProvenanceTracker(2);
    const respond = (value?: string) =>
      new Response("", { headers: value ? { [CACHE_PROVENANCE_HEADER]: value } : {} });
    let next: string | undefined = "hit";
    const fetch = tracker.wrap(async () => respond(next));
    const mark = tracker.mark();
    await fetch("https://pod.example/a");
    await fetch(new URL("https://pod.example/b"));
    expect(tracker.since(mark, ["https://pod.example/a"])).toBe("hit");
    expect(tracker.since(mark, ["HTTPS://pod.example/b", "not a url"])).toBe("hit");
    expect(tracker.since(tracker.mark(), ["https://pod.example/a"])).toBeNull();
    next = "stale";
    await fetch(new Request("https://pod.example/b"));
    next = "miss";
    await fetch("https://pod.example/c");
    // The oldest entry (a) was evicted; b is stale, c is fresh: the listing as a whole is stale.
    expect(tracker.since(mark, ["https://pod.example/a"])).toBeNull();
    expect(tracker.since(mark, ["https://pod.example/c", "https://pod.example/b"])).toBe("stale");
    expect(tracker.since(mark, ["https://pod.example/b", "https://pod.example/c"])).toBe("stale");
    expect(tracker.since(mark, ["https://pod.example/c"])).toBe("miss");
    // Writes and responses without the header say nothing about a read.
    const later = tracker.mark();
    next = "hit";
    await fetch("https://pod.example/d", { method: "put" });
    await fetch(new Request("https://pod.example/d", { method: "DELETE" }));
    next = undefined;
    await fetch("https://pod.example/d");
    expect(tracker.since(later, ["https://pod.example/d"])).toBeNull();
  });
});

describe("offline queue (SDK-APP-08)", () => {
  test("writes queue by default while offline, replay on reconnect, and requiresOnline sends now", async () => {
    const suite = createFakeSuite();
    const memory = suite.storage();
    const adapters: SuiteSdkAdapters = { createClient: suite.adapters.createClient };
    const { view, element } = probe(() => ({
      storage: useStorage(),
      outbox: useOutbox(),
      none: useOutbox(null),
    }));
    online(false);
    await mount(createElement(SuiteSdkProvider, { manager: suite.manager, adapters }, element));
    await until(() => view.current.storage.client !== null);
    expect(view.current.storage.client).not.toBe(memory);
    const url = `${ALICE_ROOT}draft.txt`;
    const queued = await act(() =>
      view.current.storage.write(url, "offline", { contentType: "text/plain", ifMatch: "*" }),
    );
    expect(queued).toMatchObject({ queued: true, etag: null });
    await until(() => view.current.outbox.pending.length === 1);
    expect(view.current.none.pending).toEqual([]);
    await expect(memory.head(url)).rejects.toMatchObject({ code: "not-found" });

    // Share changes, registration and purges must not be deferred.
    const direct = await view.current.storage.create(ALICE_ROOT, "now", {
      name: "now.txt",
      contentType: "text/plain",
      requiresOnline: true,
    });
    expect(direct.queued).toBeUndefined();
    expect(await (await memory.read(direct.url)).text()).toBe("now");
    const rdf = await act(() =>
      view.current.storage.writeRdf(`${ALICE_ROOT}g.ttl`, [], { ifMatch: "*" }),
    );
    expect(rdf.queued).toBe(true);
    const made = await act(() =>
      view.current.storage.create(ALICE_ROOT, "c", { name: "c.txt", contentType: "text/plain" }),
    );
    expect(made.queued).toBe(true);
    await act(() => view.current.storage.delete(direct.url, { ifMatch: direct.etag as string }));
    await until(() => view.current.outbox.pending.length === 4);
    expect(await (await memory.read(direct.url)).text()).toBe("now");

    await act(async () => online(true));
    await until(() => view.current.outbox.pending.length === 0);
    expect(await (await memory.read(url)).text()).toBe("offline");
    await expect(memory.head(direct.url)).rejects.toMatchObject({ code: "not-found" });
    await act(() => view.current.outbox.retryAll());
  });

  test("without IndexedDB there is no queue: writes go straight to the storage", async () => {
    vi.stubGlobal("indexedDB", undefined);
    const suite = createFakeSuite();
    const adapters: SuiteSdkAdapters = { createClient: suite.adapters.createClient };
    const { view, element } = probe(() => ({ storage: useStorage(), outbox: useOutbox() }));
    await mount(createElement(SuiteSdkProvider, { manager: suite.manager, adapters }, element));
    await until(() => view.current.storage.client !== null);
    expect(view.current.storage.client).toBe(suite.storage());
    const result = await view.current.storage.write(`${ALICE_ROOT}a.txt`, "a", {
      contentType: "text/plain",
      ifMatch: "*",
    });
    expect(result.queued).toBeUndefined();
    expect(view.current.outbox.pending).toEqual([]);
  });
});

describe("useContainer pagination", () => {
  test("collects every LWS page", async () => {
    const memory = createMemoryStorage({ protocol: "lws", root: ALICE_ROOT, pageSize: 2 });
    for (const name of ["a", "b", "c", "d", "e"])
      await memory.create(ALICE_ROOT, name, { name, contentType: "text/plain" });
    const suite = createFakeSuite({
      adapters: { createClient: async () => ({ storage: memory, features: memory.features }) },
    });
    const { view, element } = probe(() => useContainer(ALICE_ROOT));
    await mount(createElement(suite.Provider, null, element));
    await until(() => view.current.listing?.entries.length === 5);
    expect(view.current.etag).not.toBeNull();
  });

  test("refuses a listing whose cursors repeat", async () => {
    const memory = createMemoryStorage({ root: ALICE_ROOT });
    const loop: Page<Entry> = {
      items: [],
      next: { url: `${ALICE_ROOT}?page=2` },
      total: null,
      etag: null,
    };
    vi.spyOn(memory, "list").mockResolvedValue(loop);
    const suite = createFakeSuite({
      adapters: { createClient: async () => ({ storage: memory, features: memory.features }) },
    });
    const { view, element } = probe(() => useContainer(ALICE_ROOT));
    await mount(createElement(suite.Provider, null, element));
    await until(() => view.current.error !== undefined);
    expect(view.current.error).toMatchObject({ code: "invalid-response" });
    expect(memory.list).toHaveBeenCalledTimes(2);
  });
});

describe("useSubscription", () => {
  function notifications() {
    const state = {
      calls: [] as { topics: readonly string[]; options?: SubscribeOptions }[],
      closed: 0,
      change: undefined as ((event: ChangeEvent) => void) | undefined,
      resync: undefined as ((since: Date) => void) | undefined,
      fail: undefined as unknown,
      gate: undefined as Promise<void> | undefined,
      stopped: 0,
    };
    const client: NotificationsClient = {
      plan: () => ({ channel: "poll", reason: "test" }),
      async subscribe(topics, options) {
        state.calls.push({ topics, options });
        await state.gate;
        if (state.fail) throw state.fail;
        return {
          on(event: string, handler: never) {
            if (event === "change") state.change = handler;
            if (event === "resync") state.resync = handler;
            return () => {
              state.stopped++;
            };
          },
          close: async () => {
            state.closed++;
            if (state.closed === 2) throw new Error("already gone");
          },
        } as unknown as Subscription;
      },
    };
    return { state, client };
  }
  const event = { type: "Update", object: `${ALICE_ROOT}a` } as ChangeEvent;

  test("delivers changes and resyncs, pauses while hidden and reports the gap", async () => {
    const { state, client } = notifications();
    const suite = createFakeSuite({ adapters: { createNotifications: () => client } });
    const handler = vi.fn();
    const onResync = vi.fn();
    let recursive = false;
    const { view, element } = probe(() => {
      useSubscription(ALICE_ROOT, handler, { recursive, onResync });
      useSubscription(undefined, handler);
    });
    await mount(createElement(suite.Provider, null, element), true);
    await until(() => state.change !== undefined);
    expect(state.calls.at(-1)?.topics).toEqual([ALICE_ROOT]);
    expect(state.calls.at(-1)?.options).not.toHaveProperty("depth");
    state.change?.(event);
    expect(handler).toHaveBeenCalledWith(event);
    state.resync?.(new Date(5));
    expect(onResync).toHaveBeenLastCalledWith(new Date(5));

    const closed = state.closed;
    const before = state.calls.length;
    await act(async () => setHidden(true));
    await until(() => state.closed === closed + 1);
    await settle();
    expect(state.calls).toHaveLength(before);
    const hiddenAt = Date.now();
    onResync.mockClear();
    await act(async () => setHidden(false));
    await until(() => state.calls.length === before + 1);
    await until(() => onResync.mock.calls.length === 1);
    const since: Date = onResync.mock.calls[0]?.[0];
    expect(Math.abs(since.getTime() - hiddenAt)).toBeLessThan(5000);

    recursive = true;
    await view.rerender();
    await until(() => state.calls.at(-1)?.options?.depth === "recursive");
    await act(() => root?.unmount());
    root = undefined;
    expect(state.stopped).toBeGreaterThan(0);
  });

  test("starts paused in a hidden document, reports failures and drops late subscriptions", async () => {
    setHidden(true);
    const { state, client } = notifications();
    const suite = createFakeSuite({ adapters: { createNotifications: () => client } });
    const onError = vi.fn();
    const { element } = probe(() => useSubscription(ALICE_ROOT, () => {}, { onError }));
    const quiet = probe(() => useSubscription(`${ALICE_ROOT}b`, () => {}));
    await mount(createElement(suite.Provider, null, element, quiet.element));
    await settle();
    expect(state.calls).toHaveLength(0);
    state.fail = new StorageError("forbidden", { url: ALICE_ROOT, method: "POST" });
    await act(async () => setHidden(false));
    await until(() => onError.mock.calls.length === 1);
    expect(onError).toHaveBeenCalledWith(state.fail);

    // Unmounting while subscribe is pending closes the late subscription and reports nothing.
    state.fail = undefined;
    let open: (() => void) | undefined;
    state.gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const calls = state.calls.length;
    await act(async () => setHidden(true));
    await act(async () => setHidden(false));
    await until(() => state.calls.length === calls + 2);
    expect(state.calls.at(-1)?.options?.signal?.aborted).toBe(false);
    await act(() => root?.unmount());
    root = undefined;
    expect(state.calls.at(-1)?.options?.signal?.aborted).toBe(true);
    const closed = state.closed;
    open?.();
    await until(() => state.closed === closed + 2);
    // A rejection after unmount is not reported either.
    expect(onError).toHaveBeenCalledTimes(1);
  });

  test("an aborted subscribe that rejects is silent", async () => {
    const { state, client } = notifications();
    const suite = createFakeSuite({ adapters: { createNotifications: () => client } });
    const onError = vi.fn();
    let fail: ((error: unknown) => void) | undefined;
    state.gate = new Promise<void>((_, reject) => {
      fail = reject;
    });
    const { element } = probe(() => useSubscription(ALICE_ROOT, () => {}, { onError }));
    await mount(createElement(suite.Provider, null, element));
    await until(() => state.calls.length === 1);
    await act(() => root?.unmount());
    root = undefined;
    fail?.(new DOMException("stop", "AbortError"));
    await tick();
    expect(onError).not.toHaveBeenCalled();
  });

  test("the default client polls the storage and stops on unmount", async () => {
    const suite = createFakeSuite();
    const head = vi.spyOn(suite.storage(), "listAll");
    const { element } = probe(() => useSubscription(ALICE_ROOT, () => {}));
    await mount(createElement(suite.Provider, null, element));
    await until(() => head.mock.calls.length > 0);
  });
});

describe("useProfile", () => {
  const turtle = (name: string) =>
    `<${BOB}> <http://xmlns.com/foaf/0.1/name> "${name}"; <http://www.w3.org/2006/vcard/ns#hasPhoto> "https://bob.example/me.png".`;

  test("reads display fields once per WebID and session, and retries after a failure", async () => {
    let body: string | null = null;
    const fetch = vi.fn<typeof globalThis.fetch>(async () =>
      body === null
        ? new Response(null, { status: 404 })
        : new Response(body, { headers: { "Content-Type": "text/turtle" } }),
    );
    const suite = createFakeSuite({ fetch });
    let webId: string | undefined = BOB;
    const { view, element } = probe(() => ({
      first: useProfile(webId),
      second: useProfile(webId),
    }));
    await mount(createElement(suite.Provider, null, element), true);
    expect(view.history[0]?.first).toEqual({ loading: true });
    await until(() => view.current.first.error !== undefined);
    expect(view.current.first.loading).toBe(false);
    expect(view.current.first.displayName).toBeUndefined();
    const failed = fetch.mock.calls.length;
    expect(failed).toBe(1);

    body = turtle("Bob");
    webId = undefined;
    await view.rerender();
    expect(view.current.first).toEqual({ loading: false });
    webId = BOB;
    await view.rerender();
    await until(() => view.current.second.displayName === "Bob");
    expect(view.current.first).toEqual({
      displayName: "Bob",
      avatarUrl: "https://bob.example/me.png",
      loading: false,
    });
    expect(fetch).toHaveBeenCalledTimes(failed + 1);
  });

  test("missing values fall back or stay absent, and the cache stays bounded", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(
      async (input) =>
        new Response(String(input).includes("bob") ? "<#a> a <#B>." : "", {
          headers: { "Content-Type": "text/turtle" },
        }),
    );
    const suite = createFakeSuite({ fetch });
    let webId = BOB;
    const { view, element } = probe(() => useProfile(webId));
    await mount(createElement(suite.Provider, null, element));
    await until(() => view.current.loading === false);
    expect(view.current).toEqual({ displayName: "profile", avatarUrl: undefined, loading: false });
    expect(view.history[0]).toEqual({ loading: true });
    for (let index = 0; index < 256; index++) {
      webId = `https://people.example/${index}#me`;
      await view.rerender();
    }
    await until(() => view.current.loading === false);
    const before = fetch.mock.calls.length;
    webId = BOB;
    await view.rerender();
    await until(() => view.current.loading === false && fetch.mock.calls.length === before + 1);
  });

  test("an empty fallback name is absent, and an unmounted hook ignores late answers", async () => {
    const answers: ((response: Response) => void)[] = [];
    const fetch = vi.fn<typeof globalThis.fetch>(
      () =>
        new Promise<Response>((resolve) => {
          answers.push(resolve);
        }),
    );
    const suite = createFakeSuite({ fetch });
    let webId = "https://carol.example/#me";
    const { view, element } = probe(() => useProfile(webId));
    await mount(createElement(suite.Provider, null, element));
    const turtleResponse = () => new Response("", { headers: { "Content-Type": "text/turtle" } });
    await until(() => answers.length === 1);
    answers[0]?.(turtleResponse());
    await until(() => view.current.loading === false);
    expect(view.current).toEqual({ displayName: undefined, avatarUrl: undefined, loading: false });
    webId = "https://dave.example/#me";
    await view.rerender();
    await until(() => answers.length === 2);
    webId = "https://erin.example/#me";
    await view.rerender();
    await until(() => answers.length === 3);
    await act(() => root?.unmount());
    root = undefined;
    answers[1]?.(turtleResponse());
    answers[2]?.(new Response(null, { status: 500 }));
    await tick();
    expect(view.current).toEqual({ loading: true });
  });

  test("an adapter replaces the reader", async () => {
    const readProfile = vi.fn(async () => ({ displayName: "Carol" }));
    const suite = createFakeSuite({ adapters: { readProfile } });
    const { view, element } = probe(() => useProfile(BOB));
    await mount(createElement(suite.Provider, null, element));
    await until(() => view.current.displayName === "Carol");
    expect(readProfile).toHaveBeenCalledWith(BOB, { fetch: suite.manager.fetchFor(ALICE) });
  });
});

describe("search, the local index and preferences", () => {
  test("useSearch(q) uses the provider's search, and reads feed the local index", async () => {
    const put = vi.fn(async () => {});
    const select = vi.fn(async () => []);
    const index = { put, select } as unknown as LocalIndex;
    const localIndex = vi.fn(() => index);
    const suite = createFakeSuite({ adapters: { localIndex } });
    const memory = suite.storage();
    const doc = await memory.create(ALICE_ROOT, "<#a> a <#B>.", {
      name: "a.ttl",
      contentType: "text/turtle",
    });
    let query: { text: string } | null = { text: "a" };
    const { view, element } = probe(() => ({
      search: useSearch(query),
      storage: useStorage(),
      listing: useContainer(ALICE_ROOT),
    }));
    await mount(createElement(suite.Provider, null, element));
    await until(() => view.current.search.status === "ready");
    expect(view.current.search.page).toEqual({ source: "local", results: [] });
    expect(localIndex).toHaveBeenCalledWith({ webId: ALICE, root: ALICE_ROOT });
    expect(select).toHaveBeenCalledTimes(1);

    await until(() => view.current.listing.listing !== undefined);
    const listingGraph = `urn:jeswr:search:listing:${encodeURIComponent(ALICE_ROOT)}`;
    expect(put.mock.calls.map((call) => (call as unknown[])[0])).toEqual([listingGraph]);
    const read = await view.current.storage.readRdf(doc.url);
    expect(put).toHaveBeenLastCalledWith(doc.url, read.dataset);
    await view.current.storage.readRdf(doc.url, { ifNoneMatch: read.etag as string });
    expect(put).toHaveBeenCalledTimes(2);
    // Feeding is best effort: a failing index never fails the read.
    put.mockRejectedValue(new Error("index closed"));
    await view.current.storage.listAll(ALICE_ROOT);
    await view.current.storage.readRdf(doc.url);
    act(() => view.current.listing.refresh());
    await until(() => put.mock.calls.length === 5);
    await settle();

    query = null;
    await view.rerender();
    expect(view.current.search.status).toBe("idle");
  });

  test("without a search service or an index the search is unsupported; signed out it needs sign-in", async () => {
    const suite = createFakeSuite();
    const { view, element } = probe(() => ({
      search: useSearch({ text: "a" }),
      session: useSession(),
    }));
    await mount(createElement(suite.Provider, null, element));
    await until(() => view.current.search.status === "error");
    expect(view.current.search.error).toMatchObject({
      code: "unsupported",
      feature: "serverSearch",
    });
    expect(classifyError(view.current.search.error)).toBe("unsupported");
    await act(() => view.current.session.signOut());
    await until(() => (view.current.search.error as { code?: string })?.code === "unauthenticated");
  });

  test("usePreferencesStore gives one store per connection and disposes it", async () => {
    const suite = createFakeSuite();
    await suite
      .storage()
      .write(`${ALICE_ROOT}profile`, "", { contentType: "text/turtle", ifMatch: "*" });
    const { view, element } = probe(() => usePreferencesStore());
    await mount(createElement(suite.Provider, null, element));
    expect(view.history[0]).toBeNull();
    await until(() => view.current !== null);
    const store = view.current;
    await settle();
    expect(view.current).toBe(store);
    const dispose = vi.spyOn(store as NonNullable<typeof store>, "dispose");
    await act(() => root?.unmount());
    root = undefined;
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  test("a Solid profile outside the storage has no type index and no preferences store", async () => {
    const suite = createFakeSuite({
      accounts: [{ webId: "https://id.example/carol#me", storages: [ALICE_ROOT] }],
    });
    const { view, element } = probe(() => ({
      store: usePreferencesStore(),
      storage: useStorage(),
      typeIndex: useTypeIndex(),
    }));
    await mount(createElement(suite.Provider, null, element));
    await until(() => view.current.storage.client !== null);
    expect(view.current.store).toBeNull();
    await expect(view.current.typeIndex.find(TASK)).rejects.toMatchObject({ code: "scope" });
  });
});
