// AUTHORED-BY Claude Sonnet 5.5
// A host fetch that rejects a discovery probe (a Tauri host refusing an origin the app has not
// admitted, or simply an unreachable server) is reported as `fetch-rejected` with the probed URL
// and the host's own thrown value. It never learns a root and never fails sign-in; the next login
// for the same WebID re-runs discovery.
import { DataFactory, Writer } from "n3";
import { afterEach, expect, test, vi } from "vitest";
import { createBoundary, storageDescriptionRoots } from "./boundary.js";
import { createPodAuth } from "./index.js";
import { createMemoryStore, createMockOp } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

const { namedNode, quad } = DataFactory;
const PIM = "http://www.w3.org/ns/pim/space#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const SOLID = "http://www.w3.org/ns/solid/terms#";
const DESCRIPTION_REL = `${SOLID}storageDescription`;
const STORAGE_TYPE = `<${PIM}Storage>; rel="type"`;

const origin = "https://pod.example/";
const root = `${origin}alice/`;
const profileContainer = `${root}profile/`;
const document = `${profileContainer}card`;
const webId = `${document}#me`;
const description = `${root}.well-known/solid`;

const turtle = (triples: [string, string, string][], headers: Record<string, string> = {}) =>
  new Response(
    new Writer().quadsToString(
      triples.map(([s, p, o]) => quad(namedNode(s), namedNode(p), namedNode(o))),
    ),
    { headers: { "content-type": "text/turtle", ...headers } },
  );
const profile = (link?: string) =>
  turtle([[webId, `${SOLID}oidcIssuer`, "https://op.example/"]], link ? { link } : {});
const describesStorages = (...storages: string[]) =>
  turtle(storages.map((storage) => [storage, RDF_TYPE, `${PIM}Storage`]));
const typed = () => new Response(null, { headers: { link: STORAGE_TYPE } });

/** Thrown values a host fetch may produce; none is an HTTP status. */
const thrown: [string, unknown][] = [
  ["a TypeError", new TypeError("Failed to fetch")],
  ["a host policy error", Object.assign(new Error("origin not admitted"), { name: "Refused" })],
  ["a string", "url not allowed by scope"],
  ["undefined", undefined],
  ["a plain object", { code: "ORIGIN_NOT_ADMITTED", origin }],
];

type Handler = (request: Request) => Response | undefined;

/** A host whose fetch throws `value` for the requests `refuse` selects. */
function host(handler: Handler, refuse: (request: Request) => boolean, value: unknown) {
  const requests: Request[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push(request.clone());
    if (refuse(request)) throw value;
    return handler(request) ?? new Response(null, { status: 404 });
  };
  return { requests, fetch };
}

async function learn(handler: Handler, refuse: (request: Request) => boolean, value: unknown) {
  const h = host(handler, refuse, value);
  const boundary = createBoundary({}, { fetch: h.fetch });
  await boundary.learn(webId, new AbortController().signal);
  return { ...h, boundary };
}

const head = (url: string) => (request: Request) =>
  request.method === "HEAD" && request.url === url;

/** The profile advertises a description claiming `root`; `root` is a private storage. */
const described: Handler = (request) => {
  if (request.url === document) return profile(`<${description}>; rel="${DESCRIPTION_REL}"`);
  if (request.url === description) return describesStorages(root);
  return undefined;
};
/** No description: the walk probes the ancestors of the document. */
const walking: Handler = (request) => (request.url === document ? profile() : undefined);

function expectRejected(boundary: ReturnType<typeof createBoundary>, url: string, value: unknown) {
  const discovery = boundary.discovery();
  expect(discovery).toMatchObject({
    source: "none",
    reason: "fetch-rejected",
    url,
    origin: new URL(url).origin,
  });
  expect(Object.hasOwn(discovery as object, "cause")).toBe(true);
  // The host's own value, untouched, by identity.
  expect((discovery as { cause: unknown }).cause).toBe(value);
  expect(boundary.storages()).toEqual([]);
  for (const target of [root, `${root}x`, origin, profileContainer, document])
    expect(boundary.allows(target)).toBe(false);
}

test.each(
  thrown,
)("a HEAD of a claimed container throwing %s is a refusal, not a root", async (_n, value) => {
  const { boundary, requests } = await learn(described, head(profileContainer), value);
  expectRejected(boundary, profileContainer, value);
  // Never retried, and the walk stops at the refusal.
  expect(requests.filter((r) => r.method === "HEAD").map((r) => r.url)).toEqual([profileContainer]);
});

test.each(thrown)("a HEAD of the first ancestor throwing %s is a refusal", async (_n, value) => {
  const { boundary, requests } = await learn(walking, head(profileContainer), value);
  expectRejected(boundary, profileContainer, value);
  expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
    `GET ${document}`,
    `HEAD ${profileContainer}`,
  ]);
});

test.each(
  thrown,
)("a later ancestor throwing %s after a readable untyped one is a refusal", async (_n, value) => {
  // The document's own container is readable and untyped (passed); the next HEAD is refused.
  const { boundary, requests } = await learn(
    (request) => (request.url === profileContainer ? new Response(null) : walking(request)),
    head(root),
    value,
  );
  expectRejected(boundary, root, value);
  expect(requests.filter((r) => r.method === "HEAD").map((r) => r.url)).toEqual([
    profileContainer,
    root,
  ]);
});

test("a refusal two steps in never reaches the typed origin root above it", async () => {
  const value = new TypeError("blocked");
  const { boundary, requests } = await learn(
    (request) => {
      if (request.url === origin) return typed();
      return request.url === profileContainer || request.url === root
        ? new Response(null)
        : walking(request);
    },
    head(root),
    value,
  );
  expectRejected(boundary, root, value);
  expect(requests.some((r) => r.url === origin)).toBe(false);
});

test.each(
  thrown,
)("a description GET throwing %s is a refusal, and nothing is walked", async (_n, value) => {
  const { boundary, requests } = await learn(
    described,
    (request) => request.method === "GET" && request.url === description,
    value,
  );
  expectRejected(boundary, description, value);
  expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
    `GET ${document}`,
    `GET ${description}`,
  ]);
});

test("a cross-origin description link is never fetched and never reported as a rejection", async () => {
  // The host rejects every request to other.example; the link must not even be attempted.
  const other = "https://other.example/.well-known/solid";
  const { boundary, requests } = await learn(
    (request) =>
      request.url === document ? profile(`<${other}>; rel="${DESCRIPTION_REL}"`) : undefined,
    (request) => new URL(request.url).origin === "https://other.example",
    new TypeError("origin not admitted"),
  );
  expect(boundary.discovery()).toEqual({ source: "none", reason: "storage-unconfirmed" });
  expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([`GET ${document}`]);
});

test("a host rejecting only another origin never affects a probe of the WebID's own origin", async () => {
  const blocked = "https://other.example";
  const { boundary, requests } = await learn(
    (request) => (request.url === profileContainer ? typed() : walking(request)),
    (request) => new URL(request.url).origin === blocked,
    new TypeError("origin not admitted"),
  );
  expect(boundary.discovery()).toEqual({ source: "storage-type", root: profileContainer });
  expect(requests.some((r) => new URL(r.url).origin === blocked)).toBe(false);
});

test("the reported url never carries the fragment of a Link-advertised description", async () => {
  const value = new TypeError("blocked");
  const { boundary } = await learn(
    (request) =>
      request.url === document
        ? profile(`<${description}?admit=evil.example#frag>; rel="${DESCRIPTION_REL}"`)
        : undefined,
    (request) => request.method === "GET" && request.url !== document,
    value,
  );
  expect(boundary.discovery()).toEqual({
    source: "none",
    reason: "fetch-rejected",
    url: `${description}?admit=evil.example`,
    origin: "https://pod.example",
    cause: value,
  });
});

test("a Link-advertised description with userinfo is discovery-failed and never fetched", async () => {
  const { boundary, requests } = await learn(
    (request) =>
      request.url === document
        ? profile(`<https://user:pw@pod.example/alice/.well-known/solid>; rel="${DESCRIPTION_REL}"`)
        : undefined,
    () => false,
    undefined,
  );
  expect(boundary.discovery()).toEqual({ source: "none", reason: "discovery-failed" });
  expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([`GET ${document}`]);
});

test("a redirect refused by redirect: error on the description is a rejection", async () => {
  const value = new TypeError("redirect mode is set to error");
  const seen: string[] = [];
  const boundary = createBoundary(
    {},
    {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        if (request.url !== description)
          return described(request) ?? new Response(null, { status: 404 });
        seen.push(request.redirect);
        // What a real fetch does when the description answers with a redirect.
        if (request.redirect === "error") throw value;
        return new Response(null, { status: 302, headers: { location: `${root}elsewhere` } });
      },
    },
  );
  await boundary.learn(webId, new AbortController().signal);
  expect(seen).toEqual(["error"]);
  expect(boundary.discovery()).toMatchObject({
    reason: "fetch-rejected",
    url: description,
    cause: value,
  });
  expect(boundary.storages()).toEqual([]);
});

/** Values whose inspection throws: a throwing `name` getter and a revoked Proxy. */
const hostile = (): [string, unknown][] => {
  const revocable = Proxy.revocable({}, {});
  revocable.revoke();
  return [
    [
      "a throwing name getter",
      Object.defineProperty({}, "name", {
        get() {
          throw new Error("getter boom");
        },
      }),
    ],
    ["a revoked Proxy", revocable.proxy],
  ];
};

test.each(
  hostile(),
)("a description GET throwing %s is still a rejection, not a failed login", async (_n, value) => {
  const { boundary } = await learn(
    described,
    (request) => request.method === "GET" && request.url === description,
    value,
  );
  expectRejected(boundary, description, value);
});

test.each(
  hostile(),
)("a HEAD throwing %s is still a rejection, not a failed login", async (_n, value) => {
  const { boundary } = await learn(walking, head(profileContainer), value);
  expectRejected(boundary, profileContainer, value);
});

test.each(hostile())("storageDescriptionRoots and trustLws survive %s", async (_n, value) => {
  const signal = new AbortController().signal;
  const fetch = vi.fn(async () => {
    throw value;
  });
  expect(await storageDescriptionRoots(description, { fetch }, { signal })).toEqual([]);
  expect(await trustLws(fetch)).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("the refused URL is the probed one, never a credential-bearing or redirected one", async () => {
  const value = new Error("nope");
  const { boundary, requests } = await learn(walking, head(profileContainer), value);
  expectRejected(boundary, profileContainer, value);
  for (const request of requests) {
    expect(request.headers.get("authorization")).toBeNull();
    expect(request.credentials).toBe("omit");
  }
});

test.each([
  ["a 503 on a container HEAD", walking, head(profileContainer), 503],
  ["a 429 on a container HEAD", walking, head(profileContainer), 429],
] as const)("%s stays discovery-failed, distinguishable from a refusal", async (_n, base, match, status) => {
  const { boundary } = await learn(
    (request) => (match(request) ? new Response(null, { status }) : base(request)),
    () => false,
    undefined,
  );
  expect(boundary.discovery()).toEqual({ source: "none", reason: "discovery-failed" });
  expect(boundary.storages()).toEqual([]);
});

test("a 503 on the description stays discovery-failed", async () => {
  const { boundary } = await learn(
    (request) =>
      request.url === description ? new Response(null, { status: 503 }) : described(request),
    () => false,
    undefined,
  );
  expect(boundary.discovery()).toEqual({ source: "none", reason: "discovery-failed" });
});

test.each([
  ["AbortError", "AbortError"],
  ["TimeoutError", "TimeoutError"],
])("a platform %s rejection (timeout) stays discovery-failed on a HEAD", async (_n, name) => {
  const { boundary } = await learn(walking, head(profileContainer), new DOMException("t", name));
  expect(boundary.discovery()).toEqual({ source: "none", reason: "discovery-failed" });
});

test.each([
  ["AbortError", "AbortError"],
  ["TimeoutError", "TimeoutError"],
])("a platform %s rejection (timeout) stays discovery-failed on the description GET", async (_n, name) => {
  const { boundary } = await learn(
    described,
    (request) => request.url === description,
    new DOMException("t", name),
  );
  expect(boundary.discovery()).toEqual({ source: "none", reason: "discovery-failed" });
});

test("a caller abort during a HEAD still rejects the login and reports no refusal", async () => {
  const controller = new AbortController();
  const h = host(walking, () => false, undefined);
  const boundary = createBoundary(
    {},
    {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        if (request.method !== "HEAD") return h.fetch(input, init);
        controller.abort(new Error("caller gave up"));
        throw new TypeError("aborted");
      },
    },
  );
  await expect(boundary.learn(webId, controller.signal)).rejects.toThrow("caller gave up");
  expect(boundary.discovery()).toBeUndefined();
  expect(boundary.storages()).toEqual([]);
});

test("a caller abort during the description GET still rejects the login and reports no refusal", async () => {
  const controller = new AbortController();
  const boundary = createBoundary(
    {},
    {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        if (request.url !== description)
          return described(request) ?? new Response(null, { status: 404 });
        controller.abort(new Error("caller gave up"));
        throw "refused";
      },
    },
  );
  await expect(boundary.learn(webId, controller.signal)).rejects.toThrow("caller gave up");
  expect(boundary.discovery()).toBeUndefined();
});

test("a plain-http WebID rejects the login before any probe is sent", async () => {
  const insecure = "http://pod.example/alice/profile/card";
  const calls: string[] = [];
  const boundary = createBoundary(
    {},
    {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        calls.push(`${request.method} ${request.url}`);
        return profile();
      },
    },
  );
  await expect(boundary.learn(`${insecure}#me`, new AbortController().signal)).rejects.toThrow();
  expect(boundary.discovery()).toBeUndefined();
  expect(calls).toEqual([]);
});

test("profile-listed storages never produce a refusal (the profile source is unchanged)", async () => {
  const value = new TypeError("blocked");
  const boundary = createBoundary(
    {},
    {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        if (request.method === "HEAD") throw value;
        return turtle([
          [webId, `${PIM}storage`, root],
          [webId, `${SOLID}oidcIssuer`, "https://op.example/"],
        ]);
      },
    },
  );
  await boundary.learn(webId, new AbortController().signal);
  expect(boundary.discovery()).toEqual({ source: "profile" });
  expect(boundary.storages()).toEqual([root]);
});

/** Sign-in against a mock OP whose server throws `value` on the pod's container HEAD. */
function login(value: unknown) {
  const op = createMockOp({ webId, storages: [] });
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url === document) return profile();
    if (request.method === "HEAD" && request.url.startsWith(origin)) throw value;
    return op.fetch(request);
  };
  vi.stubGlobal("fetch", fetch);
  return {
    op,
    auth: createPodAuth({
      clientId: op.clientId,
      redirectUri: op.redirectUri,
      storage: { sessions: createMemoryStore(), caches: createMemoryStore() },
      ui: { getWebId: async () => webId, getCode: op.getCode },
    }),
  };
}

test.each(
  thrown,
)("sign-in still resolves when the host refuses a probe (%s), pod requests stay anonymous", async (_n, value) => {
  const { op, auth } = login(value);
  const identity = await auth.login({ webId });
  expect(identity.webId).toBe(webId);
  expect(identity.storages).toEqual([]);
  expect(identity.storageDiscovery).toMatchObject({
    source: "none",
    reason: "fetch-rejected",
    url: profileContainer,
    origin: "https://pod.example",
  });
  expect((identity.storageDiscovery as { cause: unknown }).cause).toBe(value);
  expect(await auth.identity()).toEqual(identity);
  const response = await auth.fetch(`${root}private`);
  expect(response.status).toBe(401);
  for (const request of op.requests.filter((r) => r.url.startsWith(origin)))
    expect(request.headers.get("authorization")).toBeNull();
});

/** `trustLws` for a resource in a configured root whose realm is a description to be fetched. */
async function trustLws(fetch: typeof globalThis.fetch) {
  const boundary = createBoundary({ boundary: { roots: [root] } }, { fetch });
  return await boundary.trustLws(
    {
      authorizationServer: new URL(`${origin}as`),
      realm: new URL(description),
      resource: new URL(`${root}x`),
    } as Parameters<typeof boundary.trustLws>[0],
    new AbortController().signal,
  );
}

test("trustLws with a rejecting transport is false after exactly one probe", async () => {
  const fetch = vi.fn(async () => {
    throw new TypeError("blocked");
  });
  expect(await trustLws(fetch)).toBe(false);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("storageDescriptionRoots stays best-effort: a refusal or an insecure URL yields no roots", async () => {
  const signal = new AbortController().signal;
  const fetch = vi.fn(async () => {
    throw new TypeError("blocked");
  });
  expect(await storageDescriptionRoots(description, { fetch }, { signal })).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(
    await storageDescriptionRoots("http://pod.example/.well-known/solid", { fetch }, { signal }),
  ).toEqual([]);
  expect(fetch).toHaveBeenCalledTimes(1);
});

/**
 * A pod whose container HEAD the host rejects, answers with a status, or admits, by `mode`.
 * `failFirstLogin` makes the second session-store write fail, which rejects the first login after
 * discovery has run and published (an identity login on a live session returns without learning).
 */
function relogin(
  options: {
    sessions?: ReturnType<typeof createMemoryStore>;
    failFirstLogin?: boolean;
    refresh?: boolean;
  } = {},
) {
  const op = createMockOp({
    webId,
    storages: [],
    ...(options.refresh === true ? { refreshTokens: true, revocation: true } : {}),
  });
  const state: { mode: "reject" | "admit" | number; heads: number } = { mode: "reject", heads: 0 };
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url === document) return profile();
    if (request.method === "HEAD" && request.url.startsWith(origin)) {
      ++state.heads;
      if (state.mode === "reject") throw new TypeError(`blocked #${state.heads}`);
      return typeof state.mode === "number" ? new Response(null, { status: state.mode }) : typed();
    }
    return op.fetch(request);
  };
  vi.stubGlobal("fetch", fetch);
  const inner = options.sessions ?? createMemoryStore();
  let writes = 0;
  const sessions: typeof inner = {
    getItem: (key) => inner.getItem(key),
    removeItem: (key) => inner.removeItem(key),
    setItem: async (key, value) => {
      if (options.failFirstLogin === true && ++writes === 2) throw new Error("disk full");
      await inner.setItem(key, value);
    },
  };
  const make = () =>
    createPodAuth({
      clientId: op.clientId,
      redirectUri: op.redirectUri,
      storage: { sessions, caches: createMemoryStore() },
      ui: { getWebId: async () => webId, getCode: op.getCode },
    });
  return { op, state, make, auth: make() };
}

/** The first login fails after discovery; the second is the person signing in again. */
async function failedThenAgain(h: ReturnType<typeof relogin>, then: () => void) {
  await expect(h.auth.login({ webId })).rejects.toThrow("Session storage failed");
  expect(await h.auth.identity()).toBeNull();
  then();
  return await h.auth.login({ webId });
}

test("signing in again after the host admits the origin re-probes and replaces the stale refusal", async () => {
  const h = relogin({ failFirstLogin: true });
  const second = await failedThenAgain(h, () => {
    expect(h.state.heads).toBe(1);
    h.state.mode = "admit";
  });
  expect(h.state.heads).toBe(2);
  expect(second.storageDiscovery).toEqual({ source: "storage-type", root: profileContainer });
  expect(second.storages).toEqual([profileContainer]);
  expect(await h.auth.identity()).toEqual(second);
});

test("on a live session a plain second login does not re-probe; logout then login does, end to end", async () => {
  const h = relogin();
  const first = await h.auth.login({ webId });
  expect(first.storageDiscovery).toMatchObject({ reason: "fetch-rejected", url: profileContainer });
  expect(first.storages).toEqual([]);
  h.state.mode = "admit";
  // A login on a live session returns the existing identity: no probe, still the stale outcome.
  const same = await h.auth.login({ webId });
  expect(h.state.heads).toBe(1);
  expect(same.storageDiscovery).toMatchObject({ reason: "fetch-rejected" });
  expect(same.storages).toEqual([]);
  // The documented sequence: logout() clears the boundary, so the next login discovers afresh.
  await h.auth.logout();
  const fresh = await h.auth.login({ webId });
  expect(h.state.heads).toBe(2);
  expect(fresh.storageDiscovery).toEqual({ source: "storage-type", root: profileContainer });
  expect(fresh.storages).toEqual([profileContainer]);
  const before = h.op.requests.length;
  await h.auth.fetch(`${profileContainer}private`);
  const sent = h.op.requests.slice(before).filter((r) => r.url === `${profileContainer}private`);
  expect(sent.length).toBeGreaterThan(0);
  expect(sent.some((r) => r.headers.get("authorization") !== null)).toBe(true);
});

test("signing in again while the host still rejects yields a fresh rejection and one new probe", async () => {
  const h = relogin({ failFirstLogin: true });
  const second = await failedThenAgain(h, () => {});
  expect(h.state.heads).toBe(2);
  expect((second.storageDiscovery as { cause: Error }).cause.message).toBe("blocked #2");
  expect(second.storages).toEqual([]);
  // Signing in on the live session again neither probes nor loops.
  await h.auth.login({ webId });
  expect(h.state.heads).toBe(2);
});

test("a transient discovery-failed outcome is re-run by the next login too", async () => {
  const h = relogin({ failFirstLogin: true });
  h.state.mode = 503;
  const second = await failedThenAgain(h, () => {
    h.state.mode = "admit";
  });
  expect(h.state.heads).toBe(2);
  expect(second.storageDiscovery).toEqual({ source: "storage-type", root: profileContainer });
});

test("a learned root and any other none reason are not re-probed by the next login", async () => {
  const learned = relogin({ failFirstLogin: true });
  learned.state.mode = "admit";
  const again = await failedThenAgain(learned, () => {
    learned.state.mode = "reject";
  });
  expect(learned.state.heads).toBe(1);
  expect(again.storageDiscovery).toEqual({ source: "storage-type", root: profileContainer });

  const unconfirmed = relogin({ failFirstLogin: true });
  unconfirmed.state.mode = 404;
  const kept = await failedThenAgain(unconfirmed, () => {
    unconfirmed.state.mode = "admit";
  });
  expect(unconfirmed.state.heads).toBe(1);
  expect(kept.storageDiscovery).toEqual({ source: "none", reason: "storage-unconfirmed" });
});

test("two logins for the same WebID in flight after a rejection leave one coherent discovery", async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let heads = 0;
  const boundary = createBoundary(
    {},
    {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        if (request.url === document) return profile();
        const n = ++heads;
        // Probe 1 (initial) and probe 2 (the first concurrent re-run) are rejected, the second
        // concurrent re-run is admitted; the rejected one settles last.
        if (n === 2) {
          await gate;
          throw new TypeError("late rejection");
        }
        if (n === 1) throw new TypeError("blocked");
        release();
        return typed();
      },
    },
  );
  const signal = new AbortController().signal;
  await boundary.learn(webId, signal);
  expect(boundary.discovery()).toMatchObject({ reason: "fetch-rejected" });
  await Promise.all([boundary.learn(webId, signal), boundary.learn(webId, signal)]);
  // The last fresh discovery to finish replaces the state as a whole: never a mixture.
  const discovery = boundary.discovery() as { reason?: string; root?: string };
  expect(discovery.reason).toBe("fetch-rejected");
  expect(boundary.storages()).toEqual([]);
  // The next login heals it by a further fresh discovery.
  await boundary.learn(webId, signal);
  expect(boundary.discovery()).toEqual({ source: "storage-type", root: profileContainer });
  expect(boundary.storages()).toEqual([profileContainer]);
});

test("a restored session publishes the fetch-rejected outcome", async () => {
  const sessions = createMemoryStore();
  const first = relogin({ sessions, refresh: true });
  first.state.mode = "admit";
  await first.auth.login({ webId });
  first.state.mode = "reject";
  first.state.heads = 0;
  const restored = first.make();
  const identity = await restored.restore();
  expect(identity?.webId).toBe(webId);
  expect(identity?.storages).toEqual([]);
  expect(identity?.storageDiscovery).toMatchObject({
    source: "none",
    reason: "fetch-rejected",
    url: profileContainer,
    origin: "https://pod.example",
  });
  expect(first.state.heads).toBe(1);
});
