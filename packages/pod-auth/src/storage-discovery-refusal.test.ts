// AUTHORED-BY Claude Sonnet 5.5
// A host fetch that rejects a discovery probe (a Tauri host refusing an origin the app has not
// admitted) is reported as `fetch-refused` with the probed URL and the host's own thrown value.
// It never learns a root, never retries, and never fails sign-in.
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

function expectRefused(boundary: ReturnType<typeof createBoundary>, url: string, value: unknown) {
  const discovery = boundary.discovery();
  expect(discovery).toMatchObject({
    source: "none",
    reason: "fetch-refused",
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
  expectRefused(boundary, profileContainer, value);
  // Never retried, and the walk stops at the refusal.
  expect(requests.filter((r) => r.method === "HEAD").map((r) => r.url)).toEqual([profileContainer]);
});

test.each(thrown)("a HEAD of the first ancestor throwing %s is a refusal", async (_n, value) => {
  const { boundary, requests } = await learn(walking, head(profileContainer), value);
  expectRefused(boundary, profileContainer, value);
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
  expectRefused(boundary, root, value);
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
  expectRefused(boundary, root, value);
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
  expectRefused(boundary, description, value);
  expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
    `GET ${document}`,
    `GET ${description}`,
  ]);
});

test("a host refusing one origin reports that origin", async () => {
  const value = new TypeError("origin not admitted");
  const blocked = "https://other.example";
  // The profile (pod.example) is reachable; the host admits only pod.example for HEAD... except a
  // Link-advertised description is same-origin by rule, so the refused origin is the walk's own.
  const { boundary } = await learn(
    walking,
    (request) => new URL(request.url).origin !== blocked && request.method === "HEAD",
    value,
  );
  const discovery = boundary.discovery();
  expect(discovery).toMatchObject({ reason: "fetch-refused", origin: "https://pod.example" });
});

test("the refused URL is the probed one, never a credential-bearing or redirected one", async () => {
  const value = new Error("nope");
  const { boundary, requests } = await learn(walking, head(profileContainer), value);
  expectRefused(boundary, profileContainer, value);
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

test("a non-HTTPS probe is a policy error, not a host refusal", async () => {
  const insecure = "http://pod.example/alice/profile/card";
  const calls: string[] = [];
  const boundary = createBoundary(
    {},
    {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        calls.push(request.method);
        return request.method === "GET" ? profile() : new Response(null, { status: 404 });
      },
    },
  );
  // The WebID is plain http: the document fetch itself is refused by the HTTPS rule, as before.
  await expect(boundary.learn(`${insecure}#me`, new AbortController().signal)).rejects.toThrow();
  expect(boundary.discovery()).toBeUndefined();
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
    reason: "fetch-refused",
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
