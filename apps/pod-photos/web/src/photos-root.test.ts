// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
// AUTHORED-BY Claude Fable 5.2 (which fetch reads a Type Index, confinement cases)
//
// Tests for resolvePhotosRoot — the host's Type-Index discovery of the
// schema:Photograph gallery container, with the conventional ${podRoot}photos/
// fallback. Covers the discovery gap roborev flagged (Medium): a profile may
// advertise a PRIVATE index that lacks the registration while the PUBLIC index
// HAS it — discovery must consult BOTH advertised indexes (private then public)
// before falling back, not just `privateIndex ?? publicIndex`.
//
// freshRdf reads `response.text()` and dispatches on the content-type header, so
// the stub fetch returns Turtle Responses keyed by URL — no live server.

import { describe, expect, it, vi } from "vitest";
import { isInsidePodRoot, resolvePhotosRoot } from "./photos-root";

const WEBID = "https://alice.example/profile/card#me";
const POD = "https://alice.example/";
const PRIVATE_INDEX = "https://alice.example/settings/privateTypeIndex.ttl";
const PUBLIC_INDEX = "https://alice.example/settings/publicTypeIndex.ttl";

const SOLID = "http://www.w3.org/ns/solid/terms#";
const SCHEMA = "https://schema.org/";

const FOAF = "http://xmlns.com/foaf/0.1/";

/**
 * A VALID WebID profile advertising the given type-index links (none ⇒ a
 * well-formed profile with zero solid:*TypeIndex links). The `a foaf:Person`
 * triple is always present so the no-link case is still parseable Turtle —
 * exercising "valid profile, no index advertised" rather than the
 * unparseable-profile catch path (which its own test covers).
 */
function profileTtl(opts: { privateIndex?: string; publicIndex?: string }): string {
  const triples = [`  a <${FOAF}Person>`];
  if (opts.privateIndex) triples.push(`  solid:privateTypeIndex <${opts.privateIndex}>`);
  if (opts.publicIndex) triples.push(`  solid:publicTypeIndex <${opts.publicIndex}>`);
  return `@prefix solid: <${SOLID}> .\n<${WEBID}>\n${triples.join(" ;\n")} .\n`;
}

/** A Type Index registering schema:Photograph at the given instanceContainer. */
function photographIndexTtl(container: string): string {
  return [
    `@prefix solid: <${SOLID}> .`,
    `@prefix schema: <${SCHEMA}> .`,
    `<#reg> a solid:TypeRegistration ;`,
    `  solid:forClass schema:Photograph ;`,
    `  solid:instanceContainer <${container}> .`,
  ].join("\n");
}

/** A Type Index with NO schema:Photograph registration (an unrelated class). */
function emptyIndexTtl(): string {
  return [
    `@prefix solid: <${SOLID}> .`,
    `@prefix schema: <${SCHEMA}> .`,
    `<#reg> a solid:TypeRegistration ;`,
    `  solid:forClass schema:TextDigitalDocument ;`,
    `  solid:instanceContainer <${POD}documents/> .`,
  ].join("\n");
}

function turtle(body: string): Response {
  return new Response(body, { status: 200, headers: { "content-type": "text/turtle" } });
}

/** Build a stub fetch that serves Turtle bodies per URL; unknown URLs 404. */
function stubFetch(routes: Record<string, string>): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    const body = routes[url];
    if (body === undefined) return new Response("not found", { status: 404 });
    if (/^[45]\d\d$/.test(body)) return new Response("denied", { status: Number(body) });
    return turtle(body);
  }) as unknown as typeof fetch;
}

describe("resolvePhotosRoot", () => {
  it("discovers the schema:Photograph container from the private Type Index", async () => {
    const container = `${POD}my-photos/`;
    const fetchImpl = stubFetch({
      [WEBID]: profileTtl({ privateIndex: PRIVATE_INDEX }),
      [PRIVATE_INDEX]: photographIndexTtl(container),
    });
    const root = await resolvePhotosRoot({ webId: WEBID, podRoot: POD, fetchImpl });
    expect(root).toEqual({ rootUrl: container, isFallback: false });
  });

  it("falls back to the public Type Index when the private one lacks the registration (roborev Medium)", async () => {
    const container = `${POD}public-photos/`;
    const fetchImpl = stubFetch({
      // Both indexes advertised; private one exists but has NO schema:Photograph.
      [WEBID]: profileTtl({ privateIndex: PRIVATE_INDEX, publicIndex: PUBLIC_INDEX }),
      [PRIVATE_INDEX]: emptyIndexTtl(),
      [PUBLIC_INDEX]: photographIndexTtl(container),
    });
    const root = await resolvePhotosRoot({ webId: WEBID, podRoot: POD, fetchImpl });
    // Must NOT fall straight back to ${podRoot}photos/ — the public index wins.
    expect(root).toEqual({ rootUrl: container, isFallback: false });
  });

  it("consults the public index when the private index is unreadable", async () => {
    const container = `${POD}public-photos/`;
    const fetchImpl = stubFetch({
      [WEBID]: profileTtl({ privateIndex: PRIVATE_INDEX, publicIndex: PUBLIC_INDEX }),
      // PRIVATE_INDEX intentionally absent (404 → unreadable) — must not abort.
      [PUBLIC_INDEX]: photographIndexTtl(container),
    });
    const root = await resolvePhotosRoot({ webId: WEBID, podRoot: POD, fetchImpl });
    expect(root).toEqual({ rootUrl: container, isFallback: false });
  });

  it.each([
    "gallery",
    "gallery?view=recent#x",
  ])("normalises the container pathname of %s", async (path) => {
    const fetchImpl = stubFetch({
      [WEBID]: profileTtl({ privateIndex: PRIVATE_INDEX }),
      [PRIVATE_INDEX]: photographIndexTtl(`${POD}${path}`),
    });
    const root = await resolvePhotosRoot({ webId: WEBID, podRoot: POD, fetchImpl });
    expect(root.rootUrl).toBe(`${POD}gallery/`);
    expect(root.isFallback).toBe(false);
  });

  it("falls back to the conventional <podRoot>photos/ when no index is advertised", async () => {
    const fetchImpl = stubFetch({ [WEBID]: profileTtl({}) });
    const root = await resolvePhotosRoot({ webId: WEBID, podRoot: POD, fetchImpl });
    expect(root).toEqual({ rootUrl: `${POD}photos/`, isFallback: true, reason: "unregistered" });
  });

  it("falls back when neither advertised index registers schema:Photograph", async () => {
    const fetchImpl = stubFetch({
      [WEBID]: profileTtl({ privateIndex: PRIVATE_INDEX, publicIndex: PUBLIC_INDEX }),
      [PRIVATE_INDEX]: emptyIndexTtl(),
      [PUBLIC_INDEX]: emptyIndexTtl(),
    });
    const root = await resolvePhotosRoot({ webId: WEBID, podRoot: POD, fetchImpl });
    expect(root).toEqual({ rootUrl: `${POD}photos/`, isFallback: true, reason: "unregistered" });
  });

  it("falls back when the profile itself is unreadable", async () => {
    const fetchImpl = stubFetch({}); // WebID 404s
    const root = await resolvePhotosRoot({ webId: WEBID, podRoot: POD, fetchImpl });
    expect(root).toEqual({ rootUrl: `${POD}photos/`, isFallback: true, reason: "unreadable" });
  });

  it.each([
    "401",
    "403",
    "500",
  ])("reports an index answering %s as unreadable, not as unregistered", async (status) => {
    const fetchImpl = stubFetch({
      [WEBID]: profileTtl({ privateIndex: PRIVATE_INDEX, publicIndex: PUBLIC_INDEX }),
      [PRIVATE_INDEX]: status,
      [PUBLIC_INDEX]: emptyIndexTtl(),
    });
    const root = await resolvePhotosRoot({ webId: WEBID, podRoot: POD, fetchImpl });
    expect(root).toEqual({ rootUrl: `${POD}photos/`, isFallback: true, reason: "unreadable" });
  });

  it("treats an advertised index that does not exist as registering nothing", async () => {
    const fetchImpl = stubFetch({ [WEBID]: profileTtl({ privateIndex: PRIVATE_INDEX }) });
    const root = await resolvePhotosRoot({ webId: WEBID, podRoot: POD, fetchImpl });
    expect(root).toEqual({ rootUrl: `${POD}photos/`, isFallback: true, reason: "unregistered" });
  });

  it.each([
    "https://evil.example/photos/",
    "https://alice.example.evil.example/photos/",
    "http://alice.example/photos/",
    "https://alice.example:8443/photos/",
    "https://user:pass@alice.example/photos/",
  ])("never opens a registered container outside the pod root: %s", async (container) => {
    const requested: string[] = [];
    const inner = stubFetch({
      [WEBID]: profileTtl({ publicIndex: PUBLIC_INDEX }),
      [PUBLIC_INDEX]: photographIndexTtl(container),
    });
    const fetchImpl: typeof fetch = async (input, init) => {
      requested.push(String(input));
      return inner(input, init);
    };
    const root = await resolvePhotosRoot({ webId: WEBID, podRoot: POD, fetchImpl });
    expect(root).toEqual({ rootUrl: `${POD}photos/`, isFallback: true, reason: "outside" });
    // Discovery itself never requests the foreign container.
    expect(requested).toEqual([WEBID, PUBLIC_INDEX]);
  });

  it("confines to the storage path, not just its origin", async () => {
    const podRoot = "https://storage.example/alice/";
    const fetchImpl = stubFetch({
      [WEBID]: profileTtl({ privateIndex: PRIVATE_INDEX, publicIndex: PUBLIC_INDEX }),
      [PRIVATE_INDEX]: photographIndexTtl("https://storage.example/alice-evil/photos/"),
      [PUBLIC_INDEX]: photographIndexTtl("https://storage.example/bob/photos/"),
    });
    // Both indexes are outside this pod root, so they are read with the public fetch.
    const root = await resolvePhotosRoot({
      webId: WEBID,
      podRoot,
      fetchImpl,
      publicFetch: fetchImpl,
    });
    expect(root).toEqual({ rootUrl: `${podRoot}photos/`, isFallback: true, reason: "outside" });
  });

  it("uses a usable registration from the public index when the private one points outside", async () => {
    const fetchImpl = stubFetch({
      [WEBID]: profileTtl({ privateIndex: PRIVATE_INDEX, publicIndex: PUBLIC_INDEX }),
      [PRIVATE_INDEX]: photographIndexTtl("https://evil.example/photos/"),
      [PUBLIC_INDEX]: photographIndexTtl(`${POD}mine/`),
    });
    const root = await resolvePhotosRoot({ webId: WEBID, podRoot: POD, fetchImpl });
    expect(root).toEqual({ rootUrl: `${POD}mine/`, isFallback: false });
  });
});

describe("isInsidePodRoot", () => {
  const root = "https://storage.example/alice/";
  it.each([
    [root, true],
    [`${root}photos/2026/`, true],
    ["https://storage.example/alice", false],
    ["https://storage.example/alice-evil/", false],
    ["https://storage.example/alice/../bob/", false],
    ["https://storage.example/alice/%2e%2e/bob/", false],
    ["https://storage.example/alice/a%2Fb/", false],
    ["https://storage.example/alice/a%5Cb/", false],
    ["https://x@storage.example/alice/photos/", false],
    ["https://x:y@storage.example/alice/photos/", false],
    ["http://storage.example/alice/photos/", false],
    ["/alice/photos/", false],
    ["", false],
    // Same rule as the gallery's thumbnail reads (guarded-fetch): other origins and ports,
    // look-alike hosts, every way of writing a dot segment, and non-HTTP schemes.
    ["https://storage.example:8443/alice/photos/", false],
    ["https://storage.example.evil.example/alice/photos/", false],
    ["https://evil.example/alice/photos/", false],
    ["https://storage.example/alice/photos/../../bob/", false],
    ["https://storage.example/alice/.%2E/bob/", false],
    ["https://storage.example/alice/%2e%2e%2fbob/", false],
    ["https://storage.example/alice\\..\\bob/", false],
    ["https://storage.example/alice/..%5cbob/", false],
    ["https://storage.example/", false],
    ["https://storage.example/alice?x=/alice/", false],
    ["//storage.example/alice/photos/", false],
    ["photos/", false],
    ["blob:https://storage.example/alice/photos/", false],
    ["https://storage.example/alice/photos/../albums/", true],
    ["https://storage.example/alice/./photos/", true],
    // The shared strict pod-root check (guarded-fetch `isWithinPodRoot`, sst-unew) refuses any
    // percent-encoded dot left in the path, as Health, Mail, Money and Music always did: a
    // registration spelled this way falls back to the conventional root.
    ["https://storage.example/alice/photos/2026%2E05/", false],
  ])("%s → %s", (url, expected) => {
    expect(isInsidePodRoot(url, root)).toBe(expected);
  });

  it("accepts a root given without its trailing slash and rejects unusable roots", () => {
    expect(isInsidePodRoot(`${root}photos/`, "https://storage.example/alice")).toBe(true);
    expect(isInsidePodRoot(`${root}photos/`, "not a url")).toBe(false);
    expect(isInsidePodRoot("data:text/plain,x", "data:text/plain,")).toBe(false);
  });
});

describe("resolvePhotosRoot — which fetch reads a Type Index", () => {
  const recording = (routes: Record<string, string>) => {
    const serve = stubFetch(routes);
    return vi.fn<typeof fetch>((input, init) => serve(input, init));
  };
  const urls = (mock: ReturnType<typeof recording>) => mock.mock.calls.map(([url]) => String(url));

  it("reads indexes inside the pod root with the session fetch only", async () => {
    const session = recording({
      [WEBID]: profileTtl({ privateIndex: PRIVATE_INDEX, publicIndex: PUBLIC_INDEX }),
      [PRIVATE_INDEX]: emptyIndexTtl(),
      [PUBLIC_INDEX]: photographIndexTtl(`${POD}mine/`),
    });
    const open = recording({});
    const root = await resolvePhotosRoot({
      webId: WEBID,
      podRoot: POD,
      fetchImpl: session,
      publicFetch: open,
    });
    expect(root).toEqual({ rootUrl: `${POD}mine/`, isFallback: false });
    expect(urls(session)).toEqual([WEBID, PRIVATE_INDEX, PUBLIC_INDEX]);
    expect(open).not.toHaveBeenCalled();
  });

  it.each([
    "https://evil.example/settings/privateTypeIndex.ttl",
    "https://alice.example:8443/settings/privateTypeIndex.ttl",
    "http://alice.example/settings/privateTypeIndex.ttl",
    "https://u:p@alice.example/settings/privateTypeIndex.ttl",
    "https://alice.example/settings/x%2Fy/privateTypeIndex.ttl",
    "https://alice.example/settings/x%5Cy/privateTypeIndex.ttl",
  ])("never offers the session fetch to an index outside the pod root: %s", async (indexUrl) => {
    const session = recording({
      [WEBID]: profileTtl({ privateIndex: indexUrl }),
      [indexUrl]: photographIndexTtl(`${POD}session-only/`),
    });
    const open = vi.fn<typeof fetch>(
      async () =>
        new Response(photographIndexTtl(`${POD}registered/`), {
          headers: { "content-type": "text/turtle" },
        }),
    );
    const root = await resolvePhotosRoot({
      webId: WEBID,
      podRoot: POD,
      fetchImpl: session,
      publicFetch: open,
    });
    expect(urls(session)).toEqual([WEBID]);
    expect(open).toHaveBeenCalledTimes(1);
    // What a public index says is still used when it points inside the pod.
    expect(root).toEqual({ rootUrl: `${POD}registered/`, isFallback: false });
  });

  it("confines by the pod root, not the origin: a sibling path gets the public fetch", async () => {
    const podRoot = "https://alice.example/pod/";
    const cases = [
      "https://alice.example/pod-evil/index.ttl",
      "https://alice.example/other/index.ttl",
      "https://alice.example/pod/../other/index.ttl",
      "https://alice.example/pod/%2e%2e/other/index.ttl",
      "https://alice.example/pod/.%2E/other/index.ttl",
    ];
    for (const indexUrl of cases) {
      const session = recording({ [WEBID]: profileTtl({ privateIndex: indexUrl }) });
      const open = recording({});
      const root = await resolvePhotosRoot({
        webId: WEBID,
        podRoot,
        fetchImpl: session,
        publicFetch: open,
      });
      expect(urls(session)).toEqual([WEBID]);
      expect(open).toHaveBeenCalledTimes(1);
      expect(root).toMatchObject({ rootUrl: `${podRoot}photos/`, isFallback: true });
    }
  });

  it("treats a private index on another storage as unreadable and still reads the next one", async () => {
    const outside = "https://second.example/settings/privateTypeIndex.ttl";
    const session = recording({
      [WEBID]: profileTtl({ privateIndex: outside, publicIndex: PUBLIC_INDEX }),
      [outside]: photographIndexTtl(`${POD}session-only/`),
      [PUBLIC_INDEX]: emptyIndexTtl(),
    });
    const open = recording({ [outside]: "401" });
    const root = await resolvePhotosRoot({
      webId: WEBID,
      podRoot: POD,
      fetchImpl: session,
      publicFetch: open,
    });
    expect(urls(open)).toEqual([outside]);
    expect(urls(session)).toEqual([WEBID, PUBLIC_INDEX]);
    expect(root).toEqual({ rootUrl: `${POD}photos/`, isFallback: true, reason: "unreadable" });
  });

  it("uses the global fetch, not the session fetch, when no public fetch is given", async () => {
    const outside = "https://second.example/settings/privateTypeIndex.ttl";
    const ambient = recording({ [outside]: "403" });
    vi.stubGlobal("fetch", ambient);
    try {
      const session = recording({ [WEBID]: profileTtl({ privateIndex: outside }) });
      const root = await resolvePhotosRoot({ webId: WEBID, podRoot: POD, fetchImpl: session });
      expect(urls(session)).toEqual([WEBID]);
      expect(urls(ambient)).toEqual([outside]);
      expect(root).toMatchObject({ isFallback: true, reason: "unreadable" });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("resolvePhotosRoot — an index on another verified storage (sst-t0ke L3)", () => {
  const SECOND = "https://second.example/alice/";
  const onSecond = `${SECOND}settings/privateTypeIndex.ttl`;
  const recording = (routes: Record<string, string>) => {
    const serve = stubFetch(routes);
    return vi.fn<typeof fetch>((input, init) => serve(input, init));
  };
  const urls = (mock: ReturnType<typeof recording>) => mock.mock.calls.map(([url]) => String(url));

  it("reads it with the session fetch and uses its registration", async () => {
    const session = recording({
      [WEBID]: profileTtl({ privateIndex: onSecond }),
      [onSecond]: photographIndexTtl(`${POD}mine/`),
    });
    const open = recording({ [onSecond]: "401" });
    const root = await resolvePhotosRoot({
      webId: WEBID,
      podRoot: POD,
      fetchImpl: session,
      publicFetch: open,
      credentialRoots: [POD, SECOND],
    });
    expect(urls(session)).toEqual([WEBID, onSecond]);
    expect(open).not.toHaveBeenCalled();
    expect(root).toEqual({ rootUrl: `${POD}mine/`, isFallback: false });
  });

  it.each([
    "https://second.example/alice-evil/privateTypeIndex.ttl",
    "https://second.example/bob/privateTypeIndex.ttl",
    "https://second.example/alice/../bob/privateTypeIndex.ttl",
    "https://second.example/alice/%2e%2e/bob/privateTypeIndex.ttl",
    "https://second.example/alice/x%2F..%2F..%2Fbob/privateTypeIndex.ttl",
    "https://second.example:8443/alice/settings/privateTypeIndex.ttl",
    "http://second.example/alice/settings/privateTypeIndex.ttl",
    "https://u:p@second.example/alice/settings/privateTypeIndex.ttl",
    "https://second.example.evil.example/alice/settings/privateTypeIndex.ttl",
    "https://third.example/alice/settings/privateTypeIndex.ttl",
  ])("never offers the session fetch to an index outside every verified storage: %s", async (indexUrl) => {
    const session = recording({
      [WEBID]: profileTtl({ privateIndex: indexUrl }),
      [indexUrl]: photographIndexTtl(`${POD}session-only/`),
    });
    const open = vi.fn<typeof fetch>(async () => new Response("denied", { status: 401 }));
    const root = await resolvePhotosRoot({
      webId: WEBID,
      podRoot: POD,
      fetchImpl: session,
      publicFetch: open,
      credentialRoots: [POD, SECOND],
    });
    expect(urls(session)).toEqual([WEBID]);
    expect(open).toHaveBeenCalledTimes(1);
    expect(root).toEqual({ rootUrl: `${POD}photos/`, isFallback: true, reason: "unreadable" });
  });

  it("offers the session fetch to no index when no storage is verified, the pod root included", async () => {
    const session = recording({
      [WEBID]: profileTtl({ privateIndex: PRIVATE_INDEX, publicIndex: onSecond }),
      [PRIVATE_INDEX]: photographIndexTtl(`${POD}session-only/`),
      [onSecond]: photographIndexTtl(`${POD}session-only/`),
    });
    const open = recording({ [PRIVATE_INDEX]: "403", [onSecond]: emptyIndexTtl() });
    const root = await resolvePhotosRoot({
      webId: WEBID,
      podRoot: POD,
      fetchImpl: session,
      publicFetch: open,
      credentialRoots: [],
    });
    expect(urls(session)).toEqual([WEBID]);
    expect(urls(open)).toEqual([PRIVATE_INDEX, onSecond]);
    expect(root).toEqual({ rootUrl: `${POD}photos/`, isFallback: true, reason: "unreadable" });
  });

  it("ignores an unusable verified root and still opens no container outside the pod root", async () => {
    const session = recording({
      [WEBID]: profileTtl({ privateIndex: onSecond }),
      [onSecond]: photographIndexTtl(`${SECOND}photos/`),
    });
    const open = recording({});
    const root = await resolvePhotosRoot({
      webId: WEBID,
      podRoot: POD,
      fetchImpl: session,
      publicFetch: open,
      credentialRoots: ["not a url", "ftp://second.example/alice/", SECOND],
    });
    expect(urls(session)).toEqual([WEBID, onSecond]);
    // The verified storages choose the fetch for an index; the gallery root stays in the pod root.
    expect(root).toEqual({ rootUrl: `${POD}photos/`, isFallback: true, reason: "outside" });
  });
});

// A scheme with no "//" parses alone as another host, but resolves against the root as a path.
describe("isInsidePodRoot — a scheme-only address on another host (round 3 review F1)", () => {
  it.each([
    "https:evil.example/mail/",
    "https:evil.example/",
    "https:/evil.example/x/",
    "https:pod.example/elsewhere/",
  ])("refuses %s", (address) => {
    expect(isInsidePodRoot(address, "https://pod.example/alice/")).toBe(false);
  });
  it("still accepts an address inside the root", () => {
    expect(isInsidePodRoot("https://pod.example/alice/data/", "https://pod.example/alice/")).toBe(
      true,
    );
  });
});

it("continues to the next gallery registration in the same Type Index", async () => {
  const fetchImpl = stubFetch({
    [WEBID]: profileTtl({ privateIndex: PRIVATE_INDEX }),
    [PRIVATE_INDEX]: [
      photographIndexTtl("https://other.example/photos/"),
      photographIndexTtl(`${POD}gallery/`).replace("#reg", "#second"),
    ].join("\n"),
  });
  expect(await resolvePhotosRoot({ webId: WEBID, podRoot: POD, fetchImpl })).toEqual({
    rootUrl: `${POD}gallery/`,
    isFallback: false,
  });
});
