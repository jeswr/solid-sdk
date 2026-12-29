// AUTHORED-BY Claude Opus 5.5
// Credential boundary discovery for WebID profiles without pim:storage (CSS 7 default profiles).
import { DataFactory, Writer } from "n3";
import { afterEach, expect, test, vi } from "vitest";
import { createBoundary } from "./boundary.js";
import { createPodAuth, InjectedFetchError } from "./index.js";
import { createMemoryStore, createMockOp } from "./testing.js";

afterEach(() => vi.unstubAllGlobals());

const { namedNode, quad } = DataFactory;
const PIM = "http://www.w3.org/ns/pim/space#";
const RDF_TYPE = "http://www.w3.org/1999/02/22-rdf-syntax-ns#type";
const SOLID = "http://www.w3.org/ns/solid/terms#";
const DESCRIPTION_REL = `${SOLID}storageDescription`;
const STORAGE_TYPE = `<${PIM}Storage>; rel="type"`;

const document = "https://pod.example/alice/profile/card";
const webId = `${document}#me`;
const root = "https://pod.example/alice/";
const description = "https://pod.example/alice/.well-known/solid";
const attacker = "https://attacker.example/";

function turtle(triples: [string, string, string][], headers: Record<string, string> = {}) {
  const body = new Writer().quadsToString(
    triples.map(([s, p, o]) => quad(namedNode(s), namedNode(p), namedNode(o))),
  );
  return new Response(body, { headers: { "content-type": "text/turtle", ...headers } });
}

const profile = (link?: string, extra: [string, string, string][] = []) =>
  turtle(
    [[webId, `${SOLID}oidcIssuer`, "https://op.example/"], ...extra],
    link === undefined ? {} : { link },
  );
const describesStorages = (...storages: string[]) =>
  turtle(storages.map((storage) => [storage, RDF_TYPE, `${PIM}Storage`]));
const unauthorized = () => new Response(null, { status: 401 });

type Handler = (request: Request) => Response | Promise<Response> | undefined;

/** A server answering only what `handler` knows; everything else is 404. Records every request. */
function server(handler: Handler) {
  const requests: Request[] = [];
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    requests.push(request.clone());
    return (await handler(request)) ?? new Response(null, { status: 404 });
  };
  return { requests, fetch };
}

async function learn(handler: Handler, options: Parameters<typeof createBoundary>[0] = {}) {
  const s = server(handler);
  const boundary = createBoundary(options, { fetch: s.fetch });
  await boundary.learn(webId, new AbortController().signal);
  return { ...s, boundary };
}

/** The CSS 7.2.0 shape: description link on the profile, public description, private root. */
const css: Handler = (request) => {
  if (request.url === document) return profile(`<${description}>; rel="${DESCRIPTION_REL}"`);
  if (request.url === description) return describesStorages("../");
  if (request.url.startsWith(root)) return unauthorized();
  if (request.url === "https://pod.example/")
    return new Response("<html>", { headers: { "content-type": "text/html" } });
  return undefined;
};

function expectAnonymous(requests: Request[]) {
  for (const request of requests) {
    expect(request.headers.get("authorization")).toBeNull();
    expect(request.headers.get("dpop")).toBeNull();
    expect(request.credentials).toBe("omit");
  }
}

/** CSS 7.2.0 `default.json`: a storage at the origin root claimed by the description, typed pods. */
const cssDefault: Handler = (request) => {
  const serverDescription = "https://pod.example/.well-known/solid";
  if (request.url === document) return profile(`<${serverDescription}>; rel="${DESCRIPTION_REL}"`);
  if (request.url === serverDescription) return describesStorages("../");
  if (request.url === root || request.url === "https://pod.example/")
    return new Response(null, {
      headers: { link: `${STORAGE_TYPE}, <${serverDescription}>; rel="${DESCRIPTION_REL}"` },
    });
  return request.url === `${root}profile/` ? unauthorized() : undefined;
};

test("a CSS 7.2 default-config profile without pim:storage learns its pod, nested in the claimed server storage", async () => {
  const { boundary, requests } = await learn(cssDefault);
  expect(boundary.storages()).toEqual([root]);
  expect(boundary.discovery()).toEqual({ source: "storage-type", root });
  expect(boundary.allows(`${root}private/image.png`)).toBe(true);
  expect(boundary.allows("https://pod.example/bob/x")).toBe(false);
  expect(boundary.allows("https://pod.example/")).toBe(false);
  expect(boundary.allows(`${attacker}alice/`)).toBe(false);
  expectAnonymous(requests);
});

test("a claimed private container holding the document directly is the storage", async () => {
  const card = `${root}card`;
  const s = server((request) => {
    if (request.url === card)
      return turtle([], { link: `<${description}>; rel="${DESCRIPTION_REL}"` });
    if (request.url === description) return describesStorages("../");
    return request.url === root ? unauthorized() : undefined;
  });
  const boundary = createBoundary({}, { fetch: s.fetch });
  await boundary.learn(`${card}#me`, new AbortController().signal);
  expect(boundary.discovery()).toEqual({ source: "storage-description", root });
  expect(boundary.allows(`${root}x`)).toBe(true);
  expect(boundary.allows("https://pod.example/bob/x")).toBe(false);
});

test("a claimed, self-identifying container holding the document directly is the storage", async () => {
  const card = `${root}card`;
  const s = server((request) => {
    if (request.url === card)
      return turtle([], { link: `<${description}>; rel="${DESCRIPTION_REL}"` });
    if (request.url === description) return describesStorages("../");
    return request.url === root
      ? new Response(null, {
          headers: { link: `${STORAGE_TYPE}, <${description}>; rel="${DESCRIPTION_REL}"` },
        })
      : undefined;
  });
  const boundary = createBoundary({}, { fetch: s.fetch });
  await boundary.learn(`${card}#me`, new AbortController().signal);
  expect(boundary.discovery()).toEqual({ source: "storage-description", root });
});

const typedRoot = () =>
  new Response(null, {
    headers: { link: `${STORAGE_TYPE}, <${description}>; rel="${DESCRIPTION_REL}"` },
  });

test.each([
  ["public, as CSS 7.2 file.json makes it", typedRoot],
  ["private", unauthorized],
])("a new pod whose root is %s is learned past its private profile folder", async (_name, answer) => {
  const { boundary, requests } = await learn((request) =>
    request.url === root ? answer() : css(request),
  );
  expect(boundary.discovery()).toEqual({ source: "storage-description", root });
  expect(boundary.storages()).toEqual([root]);
  expect(boundary.allows("https://pod.example/bob/x")).toBe(false);
  expect(boundary.allows("https://pod.example/")).toBe(false);
  expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
    `GET ${document}`,
    `GET ${description}`,
    `HEAD ${root}profile/`,
    `HEAD ${root}`,
  ]);
  expectAnonymous(requests);
});

test.each([
  typedRoot,
  unauthorized,
])("a claimed root past a private folder is refused unless it holds the document at profile/card", async (answer) => {
  // `/alice/` could be a server storage here, and `/alice/bob/` a private pod inside it.
  for (const path of ["bob/card", "bob/profile/card", "people/card", "profile/me"]) {
    const card = `${root}${path}`;
    const s = server((request) => {
      if (request.url === card)
        return turtle([], { link: `<${description}>; rel="${DESCRIPTION_REL}"` });
      // A readable `/alice/bob/` is passed, so the walk reaches the claimed root above it.
      if (request.url === `${root}bob/` && path === "bob/profile/card")
        return new Response(null, { status: 200 });
      return request.url === root ? answer() : css(request);
    });
    const boundary = createBoundary({}, { fetch: s.fetch });
    await boundary.learn(`${card}#me`, new AbortController().signal);
    expect(boundary.discovery()).toEqual({ source: "none", reason: "no-storage-declared" });
  }
});

test("a claimed origin root is refused even with the document at profile/card", async () => {
  const card = "https://pod.example/profile/card";
  const described = "https://pod.example/.well-known/solid";
  for (const answer of [typedRoot, unauthorized]) {
    const s = server((request) => {
      if (request.url === card)
        return turtle([], { link: `<${described}>; rel="${DESCRIPTION_REL}"` });
      if (request.url === described) return describesStorages("../");
      if (request.url === "https://pod.example/")
        return answer === unauthorized
          ? answer()
          : new Response(null, { headers: { link: STORAGE_TYPE } });
      return request.url === "https://pod.example/profile/" ? unauthorized() : undefined;
    });
    const boundary = createBoundary({}, { fetch: s.fetch });
    await boundary.learn(`${card}#me`, new AbortController().signal);
    expect(boundary.discovery()).toEqual({ source: "none", reason: "no-storage-declared" });
  }
});

test.each([
  ["served from outside it", "https://pod.example/.well-known/solid", [root]],
  ["that also claims the server root", description, [root, "https://pod.example/"]],
])("a conventional pod root is refused on a description %s", async (_name, described, storages) => {
  const { boundary } = await learn((request) => {
    if (request.url === document) return profile(`<${described}>; rel="${DESCRIPTION_REL}"`);
    if (request.url === described) return describesStorages(...storages);
    return css(request);
  });
  expect(boundary.storages()).toEqual([]);
  expect(boundary.discovery()).toEqual({ source: "none", reason: "no-storage-declared" });
});

test("a readable root that does not self-identify contradicts the description", async () => {
  const { boundary } = await learn((request) =>
    request.url === root ? new Response(null, { status: 200 }) : css(request),
  );
  expect(boundary.storages()).toEqual([]);
  expect(boundary.discovery()).toEqual({ source: "none", reason: "storage-unconfirmed" });
});

test("a root naming another storage description contradicts the description", async () => {
  const { boundary } = await learn((request) =>
    request.url === root
      ? new Response(null, {
          headers: {
            link: `${STORAGE_TYPE}, <https://pod.example/other/.well-known/solid>; rel="${DESCRIPTION_REL}"`,
          },
        })
      : css(request),
  );
  // The document and its storage disagree about the description: nothing is learned.
  expect(boundary.storages()).toEqual([]);
  expect(boundary.discovery()).toEqual({ source: "none", reason: "storage-unconfirmed" });
});

test.each([
  [
    "a redirect",
    () => new Response(null, { status: 302, headers: { location: root } }),
    "storage-unconfirmed",
  ],
  ["a not-found", () => new Response(null, { status: 404 }), "storage-unconfirmed"],
  ["a server error", () => new Response(null, { status: 500 }), "discovery-failed"],
  ["a rate limit", () => new Response(null, { status: 429 }), "discovery-failed"],
  [
    "a network failure",
    () => {
      throw new TypeError("offline");
    },
    "discovery-failed",
  ],
] as const)("a root answering with %s does not confirm the description", async (_name, answer, reason) => {
  const { boundary } = await learn((request) => (request.url === root ? answer() : css(request)));
  expect(boundary.storages()).toEqual([]);
  expect(boundary.discovery()).toEqual({ source: "none", reason });
});

test.each([
  ["a not-found", () => new Response(null, { status: 404 }), "storage-unconfirmed"],
  [
    "a redirect",
    () => new Response(null, { status: 302, headers: { location: "/" } }),
    "storage-unconfirmed",
  ],
  [
    "an unparseable body",
    () => new Response("<<<", { headers: { "content-type": "text/turtle" } }),
    "storage-unconfirmed",
  ],
  ["a server error", () => new Response(null, { status: 500 }), "discovery-failed"],
] as const)("a description answering with %s learns nothing and never walks", async (_name, answer, reason) => {
  const { boundary, requests } = await learn((request) =>
    request.url === description ? answer() : css(request),
  );
  expect(boundary.storages()).toEqual([]);
  expect(boundary.discovery()).toEqual({ source: "none", reason });
  expect(requests.some((r) => r.method === "HEAD")).toBe(false);
});

test.each([
  ["another origin", `${attacker}alice/`],
  ["a sibling pod", "https://pod.example/bob/"],
  ["a descendant of the profile container", "https://pod.example/alice/profile/card/"],
  ["a non-container", "https://pod.example/alice"],
  ["a container with a query", "https://pod.example/alice/?x=1"],
  ["an ambiguous path", "https://pod.example/alice/%2e%2e/"],
])("a description claiming %s grants nothing", async (_name, claim) => {
  const { boundary, requests } = await learn((request) =>
    request.url === description ? describesStorages(claim) : css(request),
  );
  expect(boundary.storages()).toEqual([]);
  expect(boundary.allows(claim)).toBe(false);
  expect(requests.some((r) => r.url.startsWith(attacker))).toBe(false);
  expectAnonymous(requests);
});

test("an LWS-format description with malformed or relative roots grants nothing", async () => {
  const { boundary } = await learn((request) =>
    request.url === description
      ? Response.json(
          {
            id: description,
            type: "Storage",
            service: [
              { type: "StorageRoot", serviceEndpoint: "not a url" },
              { type: "StorageRoot", serviceEndpoint: "/alice/" },
              { type: "StorageRoot", serviceEndpoint: "https://user@pod.example/alice/" },
            ],
          },
          { headers: { "content-type": "application/lws+cid" } },
        )
      : css(request),
  );
  expect(boundary.storages()).toEqual([]);
});

test("a description claiming the origin root is refused when the root does not self-identify", async () => {
  const { boundary } = await learn((request) =>
    request.url === description ? describesStorages("https://pod.example/") : css(request),
  );
  expect(boundary.allows("https://pod.example/bob/x")).toBe(false);
  expect(boundary.storages()).toEqual([]);
});

test("of nested claimed storages a contradicted inner claim fails them all", async () => {
  const { boundary } = await learn((request) =>
    request.url === description
      ? describesStorages("https://pod.example/", root, `${root}profile/`)
      : request.url === `${root}profile/`
        ? new Response(null, { status: 200 })
        : css(request),
  );
  // profile/ is readable without self-identifying, which contradicts the description outright.
  expect(boundary.storages()).toEqual([]);
  expect(boundary.discovery()).toEqual({ source: "none", reason: "storage-unconfirmed" });
});

test("of nested claimed storages none is accepted past the private profile container", async () => {
  const { boundary } = await learn((request) =>
    request.url === description ? describesStorages("https://pod.example/", root) : css(request),
  );
  expect(boundary.discovery()).toEqual({ source: "none", reason: "no-storage-declared" });
});

test.each([
  ["on another origin", `<${attacker}.well-known/solid>; rel="${DESCRIPTION_REL}"`],
  [
    "twice",
    `<${description}>; rel="${DESCRIPTION_REL}", <https://pod.example/x/.well-known/solid>; rel="${DESCRIPTION_REL}"`,
  ],
  ["anchored to another resource", `<${description}>; rel="${DESCRIPTION_REL}"; anchor="/bob/"`],
])("a description link %s is ignored", async (_name, link) => {
  const { boundary, requests } = await learn((request) =>
    request.url === document
      ? profile(link)
      : request.url.startsWith(attacker)
        ? describesStorages(`${attacker}`)
        : css(request),
  );
  expect(boundary.storages()).toEqual([]);
  expect(requests.some((r) => r.url.startsWith(attacker))).toBe(false);
  expect(requests.some((r) => r.url === description)).toBe(false);
});

test("a redirected storage description is not followed", async () => {
  const { boundary, requests } = await learn((request) =>
    request.url === description
      ? new Response(null, { status: 302, headers: { location: `${attacker}solid` } })
      : request.url.startsWith(attacker)
        ? describesStorages(root)
        : css(request),
  );
  expect(boundary.storages()).toEqual([]);
  expect(requests.some((r) => r.url.startsWith(attacker))).toBe(false);
});

test("without a description, a typed ancestor past the document's container is refused", async () => {
  const { boundary, requests } = await learn((request) => {
    if (request.url === document) return profile();
    if (request.method === "HEAD" && request.url === root)
      return new Response(null, { headers: { link: STORAGE_TYPE } });
    if (request.method === "HEAD" && request.url === "https://pod.example/")
      return new Response(null, { headers: { link: STORAGE_TYPE } });
    return unauthorized();
  });
  expect(boundary.storages()).toEqual([]);
  expect(boundary.discovery()).toEqual({ source: "none", reason: "no-storage-declared" });
  expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
    `GET ${document}`,
    `HEAD ${root}profile/`,
    `HEAD ${root}`,
  ]);
  expectAnonymous(requests);
});

test.each([
  ["a redirect", { status: 302, headers: { location: "/", link: STORAGE_TYPE } }],
  ["a server error", { status: 500, headers: { link: STORAGE_TYPE } }],
  ["an anchored type", { headers: { link: `${STORAGE_TYPE}; anchor="/bob/"` } }],
] as const)("an ancestor type link on %s is not storage evidence", async (_name, init) => {
  const { boundary } = await learn((request) =>
    request.url === document
      ? profile()
      : request.method === "HEAD" && request.url === root
        ? new Response(null, init)
        : unauthorized(),
  );
  expect(boundary.storages()).toEqual([]);
});

test("no claim at all leaves the boundary empty, stopping at the first unreadable ancestor past the document's container", async () => {
  const { boundary, requests } = await learn((request) =>
    request.url === document ? profile() : unauthorized(),
  );
  expect(boundary.storages()).toEqual([]);
  expect(boundary.allows(`${root}x`)).toBe(false);
  expect(boundary.discovery()).toEqual({ source: "none", reason: "no-storage-declared" });
  expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
    `GET ${document}`,
    `HEAD ${root}profile/`,
    `HEAD ${root}`,
  ]);
  expectAnonymous(requests);
});

test("ancestor probing is bounded for deep WebID paths", async () => {
  const deep = `https://pod.example/${"a/".repeat(30)}card`;
  // Readable, untyped containers are passed; the walk still stops after ten.
  const s = server((request) =>
    request.url === deep ? turtle([]) : new Response(null, { status: 200 }),
  );
  const boundary = createBoundary({}, { fetch: s.fetch });
  await boundary.learn(`${deep}#me`, new AbortController().signal);
  expect(s.requests.filter((r) => r.method === "HEAD")).toHaveLength(10);
  expect(boundary.storages()).toEqual([]);
});

test("a WebID document served from another origin after a redirect gets no fallback", async () => {
  const other = "https://id.example/alice";
  const s = server((request) => {
    if (request.url === other)
      return new Response(null, { status: 302, headers: { location: document } });
    // The redirect target advertises a storage, but it is not the WebID's origin.
    return css(request);
  });
  const boundary = createBoundary({}, { fetch: s.fetch });
  await boundary.learn(`${other}#me`, new AbortController().signal);
  expect(boundary.storages()).toEqual([]);
  expect(boundary.discovery()).toEqual({ source: "none", reason: "profile-redirected" });
  expect(s.requests.map((r) => `${r.method} ${r.url}`)).toEqual([
    `GET ${other}`,
    `GET ${document}`,
  ]);
});

test("a same-origin profile redirect learns nothing", async () => {
  const s = server((request) =>
    request.url === "https://pod.example/alice/me"
      ? new Response(null, { status: 303, headers: { location: document } })
      : css(request),
  );
  const boundary = createBoundary({}, { fetch: s.fetch });
  await boundary.learn("https://pod.example/alice/me#i", new AbortController().signal);
  expect(boundary.storages()).toEqual([]);
  expect(boundary.discovery()).toEqual({ source: "none", reason: "profile-redirected" });
  expect(s.requests.filter((r) => r.method === "HEAD")).toEqual([]);
});

test("a profile with pim:storage never falls back to server discovery", async () => {
  const { boundary, requests } = await learn((request) =>
    request.url === document
      ? profile(`<${description}>; rel="${DESCRIPTION_REL}"`, [
          [webId, `${PIM}storage`, "https://storage.example/alice/"],
        ])
      : css(request),
  );
  expect(boundary.storages()).toEqual(["https://storage.example/alice/"]);
  expect(boundary.discovery()).toEqual({ source: "profile" });
  expect(requests.map((r) => r.url)).toEqual([document]);
});

test("a profile whose pim:storage is ineligible reports it and does not fall back", async () => {
  const { boundary, requests } = await learn((request) =>
    request.url === document
      ? profile(`<${description}>; rel="${DESCRIPTION_REL}"`, [
          [webId, `${PIM}storage`, "http://pod.example/alice/"],
        ])
      : css(request),
  );
  expect(boundary.storages()).toEqual([]);
  expect(boundary.discovery()).toEqual({
    source: "none",
    reason: "storage-ineligible",
    declaredBy: "profile",
  });
  expect(requests.map((r) => r.url)).toEqual([document]);
});

test("the eligibility policy applies to discovered storages", async () => {
  const { boundary } = await learn(cssDefault, { boundary: { eligible: () => false } });
  expect(boundary.storages()).toEqual([]);
  expect(boundary.discovery()).toEqual({
    source: "none",
    reason: "storage-ineligible",
    declaredBy: "server",
  });
});

test("automatic: false performs no discovery and reports none", async () => {
  const { boundary, requests } = await learn(css, { boundary: { automatic: false } });
  expect(requests).toEqual([]);
  expect(boundary.discovery()).toBeUndefined();
});

test("logout clears the discovered storage and its provenance", async () => {
  const { boundary } = await learn(cssDefault);
  expect(boundary.storages()).toEqual([root]);
  boundary.clear();
  expect(boundary.storages()).toEqual([]);
  expect(boundary.discovery()).toBeUndefined();
});

/** A mock OP whose WebID lives in a CSS-style pod without pim:storage. */
function cssLogin(advertise: boolean) {
  const op = createMockOp({ webId, storages: [] });
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url === document)
      return turtle(
        [[webId, `${SOLID}oidcIssuer`, op.issuer]],
        advertise ? { link: `<${description}>; rel="${DESCRIPTION_REL}"` } : {},
      );
    // CSS 7.2 default config: a server storage at the origin root, and typed, public pod roots.
    if (request.url === description) return describesStorages("https://pod.example/");
    if (request.method === "HEAD" && request.url === root && advertise)
      return new Response(null, { headers: { link: STORAGE_TYPE } });
    // CSS 7.2 answers anonymous requests for a private container with a bare 401.
    if (request.method === "HEAD" && !request.headers.has("authorization")) return unauthorized();
    return op.fetch(request);
  };
  vi.stubGlobal("fetch", fetch);
  const auth = createPodAuth({
    clientId: op.clientId,
    redirectUri: op.redirectUri,
    storage: { sessions: createMemoryStore(), caches: createMemoryStore() },
    ui: { getWebId: async () => webId, getCode: op.getCode },
  });
  return { op, auth };
}

test("end to end: a CSS-style pod receives DPoP credentials after login", async () => {
  const { op, auth } = cssLogin(true);
  const identity = await auth.login({ webId });
  expect(identity.storages).toEqual([root]);
  expect(identity.storageDiscovery).toEqual({ source: "storage-type", root });
  expect(await auth.identity()).toEqual(identity);
  const response = await auth.fetch(`${root}private`);
  expect(await response.text()).toBe("protected Solid");
  const sent = op.requests.filter((r) => r.url === `${root}private`);
  expect(sent.at(-1)?.headers.get("authorization")).toMatch(/^DPoP /);
});

test("end to end: no declared storage stays anonymous and says why", async () => {
  const { op, auth } = cssLogin(false);
  const identity = await auth.login({ webId });
  expect(identity.storages).toEqual([]);
  expect(identity.storageDiscovery).toEqual({ source: "none", reason: "no-storage-declared" });
  const response = await auth.fetch(`${root}private`);
  expect(response.status).toBe(401);
  for (const request of op.requests.filter((r) => r.url.startsWith(root)))
    expect(request.headers.get("authorization")).toBeNull();
});

test("a WebID whose document is a container may be its own storage", async () => {
  const s = server((request) =>
    request.method === "GET"
      ? turtle([])
      : request.url === root
        ? new Response(null, { headers: { link: STORAGE_TYPE } })
        : unauthorized(),
  );
  const boundary = createBoundary({}, { fetch: s.fetch });
  await boundary.learn(`${root}#me`, new AbortController().signal);
  expect(boundary.discovery()).toEqual({ source: "storage-type", root });
});

test("a WebID document with an ambiguous path probes nothing", async () => {
  const ambiguous = "https://pod.example/alice%2fbob/card";
  const s = server((request) =>
    request.method === "GET"
      ? turtle([], { link: `<${description}>; rel="${DESCRIPTION_REL}"` })
      : new Response(null, { headers: { link: STORAGE_TYPE } }),
  );
  const boundary = createBoundary({}, { fetch: s.fetch });
  await boundary.learn(`${ambiguous}#me`, new AbortController().signal);
  expect(boundary.storages()).toEqual([]);
  expect(s.requests.filter((r) => r.method === "HEAD")).toEqual([]);
});

test("a profile response for another URL (a followed browser redirect) gives no description evidence", async () => {
  const { boundary, requests } = await learn((request) => {
    if (request.url !== document) return css(request);
    const response = profile(`<${description}>; rel="${DESCRIPTION_REL}"`);
    Object.defineProperty(response, "redirected", { value: true });
    return response;
  });
  expect(boundary.storages()).toEqual([]);
  expect(requests.some((r) => r.url === description)).toBe(false);
});

test("a profile response describing another URL gives no description evidence", async () => {
  const { boundary, requests } = await learn((request) => {
    if (request.url !== document) return css(request);
    const response = profile(`<${description}>; rel="${DESCRIPTION_REL}"`);
    Object.defineProperty(response, "url", { value: `${root}other` });
    return response;
  });
  // Only the ancestor walk runs: the document's container is passed, the private root stops it.
  expect(requests.some((r) => r.url === description)).toBe(false);
  expect(boundary.storages()).toEqual([]);
});

test("an unreadable origin root holding the document is never passed", async () => {
  const s = server((request) =>
    request.method === "GET"
      ? turtle([])
      : request.url === "https://pod.example/"
        ? unauthorized()
        : undefined,
  );
  const boundary = createBoundary({}, { fetch: s.fetch });
  await boundary.learn("https://pod.example/card#me", new AbortController().signal);
  expect(boundary.discovery()).toEqual({ source: "none", reason: "no-storage-declared" });
});

test("a claimed origin root is not confirmed by a 401 past the document's unreadable container", async () => {
  const s = server((request) => {
    if (request.url === `${root}card`)
      return turtle([], {
        link: `<https://pod.example/.well-known/solid>; rel="${DESCRIPTION_REL}"`,
      });
    if (request.url === "https://pod.example/.well-known/solid") return describesStorages("../");
    return unauthorized();
  });
  const boundary = createBoundary({}, { fetch: s.fetch });
  await boundary.learn(`${root}card#me`, new AbortController().signal);
  expect(boundary.storages()).toEqual([]);
  expect(boundary.discovery()).toEqual({ source: "none", reason: "no-storage-declared" });
});

// A host gate (`PodAuthOptions.fetch`) that refuses a discovery request fails discovery typed: the
// refusal is never read as "transient" or "no answer", and the WebID is not marked learned.
class OriginNotApproved extends Error {}
const serverDescription = "https://pod.example/.well-known/solid";
const refusedDescription = (request: Request) => request.url === serverDescription;
const refusedAncestorHead = (request: Request) => request.method === "HEAD" && request.url === root;

test.each([
  ["description GET", refusedDescription],
  ["ancestor HEAD", refusedAncestorHead],
])("a host refusal of the %s rejects learn() typed and learns nothing", async (_name, refuse) => {
  let refusing = true;
  const s = server(cssDefault);
  const boundary = createBoundary(
    {},
    {
      fetch: async (input, init) => {
        const request = new Request(input, init);
        if (refusing && refuse(request))
          throw new InjectedFetchError(new OriginNotApproved("refused"));
        return await s.fetch(request);
      },
    },
  );
  const failure = await boundary
    .learn(webId, new AbortController().signal)
    .catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(InjectedFetchError);
  expect(boundary.discovery()).toBeUndefined();
  expect(boundary.storages()).toEqual([]);
  // Not marked learned: the same WebID is discovered again once the host allows the request.
  refusing = false;
  await boundary.learn(webId, new AbortController().signal);
  expect(boundary.discovery()).toEqual({ source: "storage-type", root });
});

test.each([
  ["description GET", refusedDescription],
  ["ancestor HEAD", refusedAncestorHead],
])("end to end: a refused %s fails login with InjectedFetchError, and login succeeds once allowed", async (_name, refuse) => {
  const op = createMockOp({ webId, storages: [] });
  const route = async (request: Request) => (await cssDefault(request)) ?? op.fetch(request);
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    route(new Request(input, init)),
  );
  let refusing = true;
  const gated: string[] = [];
  const auth = createPodAuth({
    clientId: op.clientId,
    redirectUri: op.redirectUri,
    storage: { sessions: createMemoryStore(), caches: createMemoryStore() },
    ui: { getWebId: async () => webId, getCode: op.getCode },
    fetch: async (input, init) => {
      const request = new Request(input, init);
      gated.push(`${request.method} ${request.url}`);
      if (refusing && refuse(request)) throw new OriginNotApproved("refused");
      const response = await route(request);
      // The platform fetch reports the final URL; these fixtures are built without one.
      return Object.defineProperty(response, "url", { value: request.url });
    },
  });
  const failure = await auth.login({ webId }).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(InjectedFetchError);
  expect((failure as InjectedFetchError).cause).toBeInstanceOf(OriginNotApproved);
  expect(await auth.identity()).toBeNull();
  expect(gated.some((entry) => entry.endsWith(serverDescription) || entry === `HEAD ${root}`)).toBe(
    true,
  );
  refusing = false;
  const identity = await auth.login({ webId });
  expect(identity.storageDiscovery).toEqual({ source: "storage-type", root });
  expect(identity.storages).toEqual([root]);
});

/** CSS 7.2 `subdomain.json`: each pod has a hostname, the server describes itself on the one above. */
const hostPod = "https://alice.pod.example/";
const hostCard = `${hostPod}profile/card`;
const parentDescription = "https://pod.example/.well-known/solid";
const hostRoot = (link = `${STORAGE_TYPE}, <${parentDescription}>; rel="${DESCRIPTION_REL}"`) =>
  new Response(null, { headers: { link } });
const cssSubdomain = (card: string, linked: string, answer: () => Response) =>
  server((request) => {
    if (request.url === card) return turtle([], { link: `<${linked}>; rel="${DESCRIPTION_REL}"` });
    return request.url === new URL("/", card).href ? answer() : unauthorized();
  });
async function learnHost(answer: () => Response, card = hostCard, linked = parentDescription) {
  const s = cssSubdomain(card, linked, answer);
  const boundary = createBoundary({}, { fetch: s.fetch });
  await boundary.learn(`${card}#me`, new AbortController().signal);
  return { ...s, boundary };
}

test("a pod with a hostname of its own is learned from its origin root alone", async () => {
  const { boundary, requests } = await learnHost(hostRoot);
  expect(boundary.discovery()).toEqual({ source: "storage-type", root: hostPod });
  expect(boundary.storages()).toEqual([hostPod]);
  expect(boundary.allows(`${hostPod}private/x`)).toBe(true);
  expect(boundary.allows("https://pod.example/alice/x")).toBe(false);
  expect(boundary.allows("https://bob.pod.example/x")).toBe(false);
  // The description on the other hostname is never read.
  expect(requests.map((r) => `${r.method} ${r.url}`)).toEqual([
    `GET ${hostCard}`,
    `HEAD ${hostPod}profile/`,
    `HEAD ${hostPod}`,
  ]);
  expectAnonymous(requests);
});

test.each([
  ["a private root", unauthorized, hostCard, parentDescription, "no-storage-declared"],
  [
    "a root that does not say it is a storage",
    () => hostRoot(""),
    hostCard,
    parentDescription,
    "no-storage-declared",
  ],
  [
    "a storage root naming no description",
    () => hostRoot(STORAGE_TYPE),
    hostCard,
    parentDescription,
    "no-storage-declared",
  ],
  [
    "a root naming another description",
    () => hostRoot(`${STORAGE_TYPE}, <${attacker}x>; rel="${DESCRIPTION_REL}"`),
    hostCard,
    parentDescription,
    "storage-unconfirmed",
  ],
  [
    "a pod by path below the origin",
    hostRoot,
    `${hostPod}bob/profile/card`,
    parentDescription,
    "no-storage-declared",
  ],
  [
    "a WebID elsewhere on the origin",
    hostRoot,
    `${hostPod}profile/me`,
    parentDescription,
    "no-storage-declared",
  ],
  [
    "a description on a sibling hostname",
    hostRoot,
    hostCard,
    "https://bob.pod.example/.well-known/solid",
    "storage-unconfirmed",
  ],
  [
    "a description two hostnames up",
    hostRoot,
    hostCard,
    "https://example/.well-known/solid",
    "storage-unconfirmed",
  ],
  [
    "a description on another port",
    hostRoot,
    hostCard,
    "https://pod.example:444/.well-known/solid",
    "storage-unconfirmed",
  ],
  [
    "a description without TLS",
    hostRoot,
    hostCard,
    "http://pod.example/.well-known/solid",
    "storage-unconfirmed",
  ],
  [
    "a hostname with nothing above it",
    hostRoot,
    "https://pod/profile/card",
    "https://pod:444/.well-known/solid",
    "storage-unconfirmed",
  ],
])("a pod with a hostname of its own is not learned from %s", async (_name, answer, card, linked, reason) => {
  const { boundary } = await learnHost(answer, card, linked);
  expect(boundary.discovery()).toEqual({ source: "none", reason });
  expect(boundary.storages()).toEqual([]);
});
