// AUTHORED-BY Claude Opus 5.5
// Regression tests for the review of d15c2c9d8 (M1, L1-L5, I1, I3); PROBE1-PROBE5 are the
// reviewer's probes, kept as tests.
import "fake-indexeddb/auto";
import { Blob as NodeBlob } from "node:buffer";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { IDBFactory } from "fake-indexeddb";
import { act, createElement, type ReactNode, StrictMode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AccountsSession, useAccounts } from "../accounts.js";
import { classifyError, SessionEndedError } from "../errors.js";
import { RefError } from "../refs.js";
import { createFakeSuite, type FakeSuite, type FakeSuiteOptions } from "../testing.js";
import { Connection, defaultAdapters } from "./connection.js";
import { type ClientIdInfo, type Session, useConnectionValue, useServices } from "./context.js";
import {
  type ReadState,
  SubscriptionClosedError,
  type SuiteStorage,
  type UseCapabilitiesResult,
  useCapabilities,
  useClientId,
  useProfile,
  useResource,
  useSession,
  useStorage,
  useSubscription,
  useTypeIndex,
} from "./hooks.js";
import { ProvenanceTracker, READ_TAG_HEADER, randomTag } from "./provenance.js";
import { SuiteSdkProvider } from "./provider.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALICE = "https://alice.example/profile/card#me";
const BOB = "https://bob.example/profile/card#me";
const ALICE_ROOT = "https://alice.example/";
const BOB_ROOT = "https://bob.example/";
const DOC = `${ALICE_ROOT}doc.txt`;
const TWO: FakeSuiteOptions = { accounts: [{ webId: ALICE }, { webId: BOB }] };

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
function deferred<T = void>() {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

interface Seen {
  connections: Connection[];
  session: Session;
  accounts: AccountsSession;
  storage: SuiteStorage;
  resource: ReadState & { data?: string };
}

/** Records every distinct connection and the hooks' latest values. */
function harness() {
  const seen = { connections: [] } as unknown as Seen;
  function Probe() {
    const { connection } = useConnectionValue();
    if (connection !== null && !seen.connections.includes(connection))
      seen.connections.push(connection);
    seen.session = useSession();
    seen.accounts = useAccounts();
    seen.storage = useStorage();
    seen.resource = useResource(DOC, (result) => result.text());
    return null;
  }
  return { seen, Probe };
}

function counting(fake: FakeSuite): { calls: number } {
  const count = { calls: 0 };
  const original = fake.adapters.createClient;
  fake.adapters.createClient = async (options) => {
    count.calls++;
    return original(options);
  };
  return count;
}

describe("M1: shell state changes keep the active connection", () => {
  it("PROBE1: an inactive account's expiry does not rebuild the active connection", async () => {
    const fake = createFakeSuite(TWO);
    await fake.storage(ALICE).write(DOC, "doc", { contentType: "text/plain", ifMatch: "*" });
    const created = counting(fake);
    const { seen, Probe } = harness();
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(seen.session.account?.webId).toBe(ALICE);
    expect(seen.resource.data).toBe("doc");
    const before = { connections: seen.connections.length, calls: created.calls };
    const states: (ReadState & { data?: string })[] = [];
    await act(async () => fake.manager.expire(BOB));
    states.push(seen.resource);
    await settle();
    states.push(seen.resource);
    expect(seen.session.account?.webId).toBe(ALICE);
    expect(seen.session.expired).toEqual([BOB]);
    expect(seen.connections).toHaveLength(before.connections);
    expect(created.calls).toBe(before.calls);
    expect(seen.connections.at(-1)?.closed).toBe(false);
    // PROBE3: the resource keeps its data, without a loading flash.
    for (const state of states) expect(state).toMatchObject({ data: "doc", loading: false });
  });

  it("dismissing an inactive expiry keeps the connection", async () => {
    const fake = createFakeSuite(TWO);
    const { seen, Probe } = harness();
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    await act(async () => fake.manager.expire(BOB));
    await settle();
    const before = seen.connections.length;
    act(() => seen.session.dismissExpired(BOB));
    await settle();
    expect(seen.session.expired).toEqual([]);
    expect(seen.connections).toHaveLength(before);
  });

  it("PROBE2: a parent re-render with an inline clientIdDocument keeps the connection", async () => {
    const fake = createFakeSuite();
    const { seen, Probe } = harness();
    let info = {} as ClientIdInfo;
    const infos = new Set<ClientIdInfo>();
    function Info() {
      info = useClientId();
      infos.add(info);
      return null;
    }
    let setName: (name: string) => void = () => {};
    let bump: () => void = () => {};
    function App() {
      const [name, set] = useState("Notes");
      const [, setCount] = useState(0);
      setName = set;
      bump = () => setCount((count) => count + 1);
      return createElement(
        SuiteSdkProvider,
        {
          manager: fake.manager,
          adapters: fake.adapters,
          clientIdDocument: { url: "https://app.example/id", name },
        },
        createElement(Probe),
        createElement(Info),
      );
    }
    await mount(createElement(App));
    const before = seen.connections.length;
    const first = info;
    await act(async () => bump());
    await settle();
    expect(seen.connections).toHaveLength(before);
    expect(info).toBe(first);
    await act(async () => setName("Notes 2"));
    await settle();
    expect(info).toEqual({ url: "https://app.example/id", name: "Notes 2" });
    expect(seen.connections).toHaveLength(before);
    expect(infos.has(first)).toBe(true);
  });

  it("PROBE5: an in-flight call survives another account's expiry", async () => {
    const fake = createFakeSuite(TWO);
    const gate = deferred();
    let slow = false;
    const original = fake.adapters.createClient;
    fake.adapters.createClient = async (options) =>
      original({
        ...options,
        fetch: async (input, init) => {
          if (slow) await gate.promise;
          return options.fetch(input, init);
        },
      });
    const { seen, Probe } = harness();
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    const storage = seen.storage;
    slow = true;
    const listing = storage.list(ALICE_ROOT);
    await settle(1);
    await act(async () => fake.manager.expire(BOB));
    await settle();
    gate.resolve();
    slow = false;
    await expect(listing).resolves.toMatchObject({ items: expect.any(Array) });
    expect(seen.storage).toBe(storage);
  });

  it("a subscription is not reopened when an inactive account expires", async () => {
    const fake = createFakeSuite(TWO);
    let subscribes = 0;
    const original = fake.adapters.createNotifications;
    fake.adapters.createNotifications = (options) => {
      const client = original(options);
      return {
        ...client,
        subscribe: (...args) => {
          subscribes++;
          return client.subscribe(...args);
        },
      };
    };
    const events: string[] = [];
    function Probe() {
      useSubscription(ALICE_ROOT, (event) => events.push(event.url));
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    const before = subscribes;
    expect(fake.subscriptions()).toEqual([[ALICE_ROOT]]);
    await act(async () => fake.manager.expire(BOB));
    await settle();
    expect(subscribes).toBe(before);
    fake.notify({ url: `${ALICE_ROOT}a` });
    expect(events).toEqual([`${ALICE_ROOT}a`]);
  });
});

describe("L1: background work never uses the interactive fetch", () => {
  it("replays the outbox with the account's non-interactive fetch", async () => {
    const fake = createFakeSuite();
    let storage = {} as SuiteStorage;
    function Probe() {
      storage = useStorage();
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    fake.setOnline(false);
    const result = await storage.write(`${ALICE_ROOT}queued.txt`, "q", {
      contentType: "text/plain",
      ifMatch: "*",
    });
    expect(result.queued).toBe(true);
    // The failed direct attempt was the user's own call: interactive.
    expect(fake.requests.at(-1)).toMatchObject({ method: "PUT", interactive: true });
    const before = fake.requests.length;
    await act(async () => fake.setOnline(true));
    await settle();
    const replayed = fake.requests.slice(before).filter((request) => request.method === "PUT");
    expect(replayed).toHaveLength(1);
    expect(replayed[0]).toMatchObject({ account: ALICE, interactive: false });
  });

  it("subscribes, reads the type index and detects the inbox non-interactively", async () => {
    const fake = createFakeSuite();
    const fetches: (typeof fetch)[] = [];
    const original = fake.adapters.createNotifications;
    fake.adapters.createNotifications = (options) => {
      fetches.push(options.fetch);
      return original(options);
    };
    const profileFetches: (typeof fetch)[] = [];
    const readProfile = fake.adapters.readProfile;
    fake.adapters.readProfile = (webId, options) => {
      profileFetches.push(options.fetch);
      return readProfile(webId, options);
    };
    let index = {} as ReturnType<typeof useTypeIndex>;
    function Probe() {
      useSubscription(ALICE_ROOT, () => {});
      index = useTypeIndex();
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(fetches).toHaveLength(1);
    const before = fake.requests.length;
    await (fetches[0] as typeof fetch)(`${ALICE_ROOT}x`);
    expect(fake.requests[before]).toMatchObject({ account: ALICE, interactive: false });
    const afterNotifications = fake.requests.length;
    await index.find("https://schema.org/Thing").catch(() => undefined);
    const typeIndexRequests = fake.requests.slice(afterNotifications);
    expect(typeIndexRequests.length).toBeGreaterThan(0);
    expect(typeIndexRequests.every((request) => !request.interactive)).toBe(true);
    // Inbox detection read the profile with the account's non-interactive fetch.
    expect(profileFetches).toContain(fake.manager.authFor(ALICE).nonInteractiveFetch);
    expect(profileFetches).not.toContain(fake.manager.authFor(ALICE).fetch);
  });

  it("useProfile reads the account's own profile non-interactively and others anonymously", async () => {
    const fake = createFakeSuite(TWO);
    const seen = new Map<string, typeof fetch>();
    const readProfile = fake.adapters.readProfile;
    fake.adapters.readProfile = (webId, options) => {
      seen.set(webId, options.fetch);
      return readProfile(webId, options);
    };
    const global = vi.fn(async () => new Response(null));
    function Probe() {
      useProfile(ALICE);
      useProfile(BOB);
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(seen.get(ALICE)).toBe(fake.manager.authFor(ALICE).nonInteractiveFetch);
    const anonymous = seen.get(BOB) as typeof fetch;
    expect(anonymous).not.toBe(fake.manager.authFor(ALICE).fetch);
    expect(anonymous).not.toBe(fake.manager.authFor(ALICE).nonInteractiveFetch);
    vi.stubGlobal("fetch", global);
    await anonymous(BOB, { redirect: "error" });
    expect(global).toHaveBeenCalledWith(BOB, { redirect: "error", credentials: "omit" });
  });
});

describe("L3: a retried connection recovers its resource hooks", () => {
  it("useResource and useSubscription read again after refresh() retries", async () => {
    const fake = createFakeSuite();
    await fake.storage().write(DOC, "back", { contentType: "text/plain", ifMatch: "*" });
    let fail = true;
    const original = fake.adapters.createClient;
    fake.adapters.createClient = async (options) => {
      if (fail) throw new TypeError("Failed to fetch");
      return original(options);
    };
    let caps = {} as UseCapabilitiesResult;
    let resource = {} as ReadState & { data?: string };
    const errors: unknown[] = [];
    function Probe() {
      caps = useCapabilities();
      resource = useResource(DOC, (result) => result.text());
      useSubscription(ALICE_ROOT, () => {}, { onError: (error) => errors.push(error) });
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(resource.error).toBeInstanceOf(TypeError);
    expect(errors).toHaveLength(1);
    expect(fake.subscriptions()).toEqual([]);
    fail = false;
    await act(async () => caps.refresh());
    await settle();
    expect(caps.caps?.protocol).toBe("solid");
    expect(resource).toMatchObject({ data: "back", loading: false, error: undefined });
    expect(fake.subscriptions()).toEqual([[ALICE_ROOT]]);
  });
});

describe("L4: classification of lifecycle and code-less errors", () => {
  it("N3: a call outliving a deliberate switch is SessionEndedError (unknown), wrapped or not", async () => {
    const fake = createFakeSuite(TWO);
    const { seen, Probe } = harness();
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    const stale = seen.storage;
    await act(async () => seen.accounts.switchTo(BOB));
    await settle();
    const direct = await stale.list(ALICE_ROOT).catch((error: unknown) => error);
    expect(direct).toBeInstanceOf(SessionEndedError);
    expect(direct).toMatchObject({ code: "unauthenticated", name: "SessionEndedError" });
    expect(classifyError(direct)).toBe("unknown");
    // storage-client wraps a rejected fetch as `network` with the cause.
    const wrapped = Object.assign(new Error("GET failed: network"), {
      code: "network",
      cause: direct,
    });
    expect(classifyError(wrapped, true)).toBe("unknown");
    expect(classifyError(wrapped, false)).toBe("unknown");
  });

  it("N3: a call with no session to serve it asks for sign-in, wrapped or not", async () => {
    const fake = createFakeSuite(TWO);
    const { seen, Probe } = harness();
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    await act(async () => fake.manager.expire(ALICE));
    await settle();
    expect(seen.session.status).toBe("expired");
    const direct = await seen.storage.list(ALICE_ROOT).catch((error: unknown) => error);
    expect(direct).not.toBeInstanceOf(SessionEndedError);
    expect(classifyError(direct)).toBe("reauth");
    const wrapped = Object.assign(new Error("GET failed: network"), {
      code: "network",
      cause: direct,
    });
    expect(classifyError(wrapped, false)).toBe("reauth");
  });

  it("only transport-shaped code-less errors are offline", () => {
    expect(classifyError(new RefError("bad ref"), false)).toBe("unknown");
    expect(classifyError(new SubscriptionClosedError("gone"), false)).toBe("unknown");
    expect(classifyError(new TypeError("Cannot read properties of undefined"), false)).toBe(
      "unknown",
    );
    expect(classifyError(new Error("plain"), false)).toBe("unknown");
    expect(classifyError({ message: "Failed to fetch" }, false)).toBe("unknown");
    // Programming errors that mention fetch or network are not transport failures (N3).
    for (const message of [
      "Failed to execute 'fetch' on 'Window': Invalid name",
      "x.fetch is not a function",
      "network is undefined",
      "failed to fetch",
    ])
      expect(classifyError(new TypeError(message), false)).toBe("unknown");
    for (const message of [
      "Failed to fetch",
      "NetworkError when attempting to fetch resource.",
      "Load failed",
      "fetch failed",
    ]) {
      expect(classifyError(new TypeError(message), false)).toBe("offline");
      expect(classifyError(new TypeError(message), true)).toBe("unreachable");
    }
  });
});

describe("L5: the fake suite tells accounts apart", () => {
  it("records account, interactivity and headers, and refuses another account's storage", async () => {
    const fake = createFakeSuite(TWO);
    await fake.manager.restoreAll();
    const alice = fake.manager.authFor(ALICE);
    expect(alice.nonInteractiveFetch).not.toBe(alice.fetch);
    expect(fake.manager.fetchFor(ALICE, { interactive: false })).toBe(alice.nonInteractiveFetch);
    expect(fake.manager.fetchFor(ALICE)).toBe(alice.fetch);
    await alice.fetch(`${ALICE_ROOT}a`, { method: "PUT", headers: { "X-Test": "1" } });
    expect(fake.requests.at(-1)).toEqual({
      method: "PUT",
      url: `${ALICE_ROOT}a`,
      account: ALICE,
      interactive: true,
      headers: { "x-test": "1" },
    });
    await fake.manager.nonInteractiveFetch(new Request(`${ALICE_ROOT}b`, { method: "HEAD" }));
    expect(fake.requests.at(-1)).toMatchObject({
      method: "HEAD",
      url: `${ALICE_ROOT}b`,
      account: ALICE,
      interactive: false,
    });
    // Alice's session never reads Bob's storage.
    expect((await alice.fetch(`${BOB_ROOT}x`)).status).toBe(403);
    const client = await fake.adapters.createClient({
      storage: BOB_ROOT,
      fetch: alice.fetch,
      capabilities: {} as never,
      signal: new AbortController().signal,
    });
    await expect(client.storage.list(BOB_ROOT)).rejects.toMatchObject({ code: "forbidden" });
    // Anonymous requests are not attributed to an account.
    await fake.manager.authFor(null).nonInteractiveFetch(`${BOB_ROOT}x`);
    expect(fake.requests.at(-1)).toMatchObject({ account: null, interactive: false });
  });

  it("forwards clientIdDocument and selfRegistration", async () => {
    const fake = createFakeSuite();
    let info = {} as ClientIdInfo;
    let caps = {} as UseCapabilitiesResult;
    function Probe() {
      info = useClientId();
      caps = useCapabilities();
      return null;
    }
    await mount(
      createElement(
        fake.Provider,
        {
          clientIdDocument: { url: "https://app.example/id", name: "App" },
          selfRegistration: true,
        },
        createElement(Probe),
      ),
    );
    expect(info).toEqual({ url: "https://app.example/id", name: "App" });
    expect(caps.caps?.selfRegistration).toBe(true);
  });
});

describe("I1: the read tag cannot leak or be guessed", () => {
  it("PROBE4: strips the tag from a Request input", async () => {
    const tracker = new ProvenanceTracker();
    const sent: Headers[] = [];
    const fetch = tracker.wrap(async (input, init) => {
      sent.push(new Headers(input instanceof Request ? input.headers : init?.headers));
      return new Response(null, { headers: { "x-solid-offline-cache": "hit" } });
    });
    const tag = tracker.open();
    await fetch(
      new Request("https://x.example/", {
        method: "PUT",
        body: "b",
        headers: { [READ_TAG_HEADER]: tag, a: "1" },
      }),
    );
    expect(sent[0]?.get(READ_TAG_HEADER)).toBeNull();
    expect(sent[0]?.get("a")).toBe("1");
    expect(tracker.close(tag)).toEqual({ fromCache: true, stale: false });
  });

  it("PROBE4: tags are random, and a tag the tracker did not open is ignored", async () => {
    const tracker = new ProvenanceTracker();
    const victim = tracker.open();
    const other = tracker.open();
    expect(victim).toMatch(/^[0-9a-f-]{36}$/);
    expect(other).not.toBe(victim);
    const fetch = tracker.wrap(
      async () => new Response(null, { headers: { "x-solid-offline-cache": "stale" } }),
    );
    for (const guess of ["r1", "r2", "1", "2"])
      await fetch("https://x.example/", { headers: { [READ_TAG_HEADER]: guess } });
    await fetch("https://x.example/");
    expect(tracker.close(victim)).toEqual({ fromCache: false, stale: false });
  });
});

describe("I3: signOut acts on the live account", () => {
  it("a handler kept from before a switch signs out the account active now", async () => {
    const fake = createFakeSuite(TWO);
    const { seen, Probe } = harness();
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    const stale = seen.session;
    await act(async () => seen.accounts.switchTo(BOB));
    await settle();
    await act(async () => stale.signOut());
    await settle();
    expect(seen.accounts.accounts.map((account) => account.webId)).toEqual([ALICE]);
  });
});

it("useServices throws outside the provider", () => {
  function Probe() {
    useServices();
    return null;
  }
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const local = createRoot(document.createElement("div"));
  expect(() => act(() => local.render(createElement(Probe)))).toThrow(/SuiteSdkProvider/);
  errors.mockRestore();
});

describe("N1: one discovery, over the non-interactive fetch", () => {
  const Pod = "https://pod.example/alice/";
  function server(cacheControl: string, typeLink: boolean): typeof fetch {
    return async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const method = init?.method ?? "GET";
      if (url === Pod) {
        const links = [
          `<${Pod}.well-known/solid>; rel="http://www.w3.org/ns/solid/terms#storageDescription"`,
        ];
        if (typeLink) links.push(`<http://www.w3.org/ns/pim/space#Storage>; rel="type"`);
        return new Response(null, {
          status: 200,
          headers: {
            link: links.join(", "),
            "cache-control": cacheControl,
            "accept-patch": "text/n3",
          },
        });
      }
      if (url.endsWith(".well-known/solid"))
        return new Response(`<${Pod}> a <http://www.w3.org/ns/pim/space#Storage> .`, {
          status: 200,
          headers: { "content-type": "text/turtle", "cache-control": cacheControl, etag: '"1"' },
        });
      return new Response(null, { status: method === "HEAD" || method === "GET" ? 404 : 405 });
    };
  }
  const log =
    (into: string[], to: typeof fetch): typeof fetch =>
    async (input, init) => {
      const request = input instanceof Request ? input : null;
      into.push(`${init?.method ?? request?.method ?? "GET"} ${request?.url ?? String(input)}`);
      return to(input, init);
    };

  for (const [cacheControl, typeLink] of [
    ["max-age=0", true],
    ["", false],
    ["", true],
  ] as const) {
    it(`sends nothing interactively before the app's first call (cache-control "${cacheControl}", type link ${typeLink})`, async () => {
      const srv = server(cacheControl, typeLink);
      // What one discovery sends.
      const once: string[] = [];
      const expected = await defaultAdapters.createClient({
        storage: Pod,
        fetch: log(once, srv),
        capabilities: createMemoryCache(),
        signal: new AbortController().signal,
      });
      const interactive: string[] = [];
      const background: string[] = [];
      const connection = new Connection({
        webId: `${Pod}profile#me`,
        storage: Pod,
        fetch: log(interactive, srv),
        background: log(background, srv),
        cache: createMemoryCache(),
        profile: async () => ({}),
        adapters: { ...defaultAdapters, createOutbox: () => null },
      });
      const client = await connection.client();
      expect(interactive).toEqual([]);
      expect(background).toEqual(once);
      // The same again on refresh().
      background.length = 0;
      await connection.refresh();
      expect(interactive).toEqual([]);
      expect(background).toEqual(once);
      // The app's own calls then use the interactive fetch.
      const current = await connection.client();
      await current.storage.head(`${Pod}x`).catch(() => undefined);
      expect(interactive).toEqual([`HEAD ${Pod}x`]);
      expect(client.storage.root).toBe(expected.storage.root);
      connection.close();
    });
  }

  it("falls back to the non-interactive fetch for a build request discovery did not send", async () => {
    const interactive: string[] = [];
    const background: string[] = [];
    let builds = 0;
    const respond: typeof fetch = async () => new Response("ok");
    const connection = new Connection({
      webId: ALICE,
      storage: ALICE_ROOT,
      fetch: log(interactive, respond),
      background: log(background, respond),
      cache: createMemoryCache(),
      profile: async () => ({}),
      adapters: {
        ...defaultAdapters,
        createOutbox: () => null,
        createClient: async (options) => {
          await options.fetch(new Request(`${ALICE_ROOT}seen`, { method: "HEAD" }));
          if (++builds === 2) {
            // The build replays discovery's response; it reaches neither transport again.
            const replayed = await options.fetch(`${ALICE_ROOT}seen`, { method: "HEAD" });
            expect(await replayed.text()).toBe("ok");
            await options.fetch(`${ALICE_ROOT}only-in-build`);
          }
          return fake.adapters.createClient(options);
        },
      },
    });
    const fake = createFakeSuite();
    await connection.client();
    expect(interactive).toEqual([]);
    expect(background).toEqual([`HEAD ${ALICE_ROOT}seen`, `GET ${ALICE_ROOT}only-in-build`]);
    connection.close();
  });
});

it("N4: read tags fall back to getRandomValues outside secure contexts", () => {
  vi.stubGlobal("crypto", { getRandomValues: (bytes: Uint8Array) => bytes.fill(171) });
  expect(randomTag()).toBe("ab".repeat(16));
  vi.unstubAllGlobals();
  expect(randomTag()).toMatch(/^[0-9a-f-]{36}$/);
});
