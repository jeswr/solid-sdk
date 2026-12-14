// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
// AUTHORED-BY Claude Fable 5.2 (which fetch reads a Type Index)
//
// Tests for the inbox mailbox-DOCUMENT discovery + the conventional fallback.
//
// These pin the two app-specific behaviours roborev flagged on the host shell:
//   1. `conventionalMailbox` always yields the mailbox DOCUMENT
//      (`<podRoot>mail/folders/inbox.ttl`), never a bare container — the shape
//      `<Inbox mailboxUrl />` requires.
//   2. `discoverMailbox` returns a Type-Index registration's inbox document when
//      one exists, and otherwise the conventional fallback with `isFallback`
//      — so an authenticated user is never stranded without an inbox to render.
//
// All RDF here is built by serialising Turtle to a parsed dataset via the data
// layer's own parser path (n3) — no hand-built quads in the assertions either.
import { folderDocument, WellKnownFolders } from "@jeswr/pod-mail";
import { Parser, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { conventionalMailbox, discoverMailbox, isMailContainerInPod } from "./mailbox-discovery";

const POD_ROOT = "https://alice.example/pod/";
const WEBID = "https://alice.example/profile/card#me";

/** Parse Turtle into a DatasetCore (an n3 Store) for the discovery readers. */
function datasetFromTurtle(turtle: string): Store {
  return new Store(new Parser({ baseIRI: WEBID }).parse(turtle));
}

describe("conventionalMailbox", () => {
  it("yields the mailbox DOCUMENT under <podRoot>mail/folders/, not a container", () => {
    const mb = conventionalMailbox(POD_ROOT);
    expect(mb.mailboxUrl).toBe(`${POD_ROOT}mail/folders/inbox.ttl`);
    expect(mb.mailboxUrl).toBe(folderDocument(POD_ROOT, WellKnownFolders.inbox));
    expect(mb.mailboxUrl.endsWith(".ttl")).toBe(true);
    expect(mb.mailboxUrl.endsWith("/")).toBe(false);
    expect(mb.isFallback).toBe(true);
    expect(mb.source).toBe("convention");
  });
});

describe("discoverMailbox", () => {
  it("falls back to the conventional inbox document when the profile has no Type Index", async () => {
    const profile = datasetFromTurtle(`
      <${WEBID}> <http://www.w3.org/ns/pim/space#storage> <${POD_ROOT}> .
    `);
    const mb = await discoverMailbox(WEBID, POD_ROOT, profile);
    expect(mb.mailboxUrl).toBe(`${POD_ROOT}mail/folders/inbox.ttl`);
    expect(mb.isFallback).toBe(true);
    expect(mb.source).toBe("convention");
  });

  it("derives the inbox document inside a discovered mail container from the public Type Index", async () => {
    const indexUrl = `${POD_ROOT}settings/publicTypeIndex.ttl`;
    const mailContainer = `${POD_ROOT}mail/`;
    const profile = datasetFromTurtle(`
      @prefix solid: <http://www.w3.org/ns/solid/terms#> .
      <${WEBID}> solid:publicTypeIndex <${indexUrl}> .
    `);
    const indexTurtle = `
      @prefix solid: <http://www.w3.org/ns/solid/terms#> .
      @prefix schema: <http://schema.org/> .
      <${indexUrl}#reg> a solid:TypeRegistration ;
        solid:forClass schema:EmailMessage ;
        solid:instanceContainer <${mailContainer}> .
    `;
    // Stub fetch: serve the Type-Index document; everything else 404s.
    const fetchImpl: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url === indexUrl) {
        return new Response(indexTurtle, {
          status: 200,
          headers: { "content-type": "text/turtle" },
        });
      }
      return new Response("", { status: 404 });
    };
    const mb = await discoverMailbox(WEBID, POD_ROOT, profile, fetchImpl);
    expect(mb.mailboxUrl).toBe(`${mailContainer}folders/inbox.ttl`);
    expect(mb.isFallback).toBe(false);
    expect(mb.source).toBe("type-index");
  });

  it("falls back to the convention when the Type-Index document is unreadable", async () => {
    const indexUrl = `${POD_ROOT}settings/publicTypeIndex.ttl`;
    const profile = datasetFromTurtle(`
      @prefix solid: <http://www.w3.org/ns/solid/terms#> .
      <${WEBID}> solid:publicTypeIndex <${indexUrl}> .
    `);
    const fetchImpl: typeof fetch = async () => new Response("", { status: 403 });
    const mb = await discoverMailbox(WEBID, POD_ROOT, profile, fetchImpl);
    expect(mb.mailboxUrl).toBe(`${POD_ROOT}mail/folders/inbox.ttl`);
    expect(mb.isFallback).toBe(true);
    expect(mb.source).toBe("convention");
  });

  const PRIVATE = `${POD_ROOT}settings/privateTypeIndex.ttl`;
  const PUBLIC = `${POD_ROOT}settings/publicTypeIndex.ttl`;
  const bothIndexes = () =>
    datasetFromTurtle(`
      @prefix solid: <http://www.w3.org/ns/solid/terms#> .
      <${WEBID}> solid:publicTypeIndex <${PUBLIC}> ; solid:privateTypeIndex <${PRIVATE}> .
    `);
  const registers = (predicate: string, target: string) => `
      @prefix solid: <http://www.w3.org/ns/solid/terms#> .
      @prefix schema: <http://schema.org/> .
      <#reg> a solid:TypeRegistration ;
        solid:forClass schema:EmailMessage ;
        solid:${predicate} <${target}> .`;
  /** Serve Turtle per URL; a number is a status; anything else is a 404. */
  function serve(routes: Record<string, string | number>) {
    const requested: string[] = [];
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      requested.push(url);
      const body = routes[url];
      return typeof body === "string"
        ? new Response(body, { headers: { "content-type": "text/turtle" } })
        : new Response("", { status: body ?? 404 });
    };
    return { fetchImpl, requested };
  }

  it("asks the private Type Index first and stops at its registration", async () => {
    const { fetchImpl, requested } = serve({
      [PRIVATE]: registers("instanceContainer", `${POD_ROOT}private-mail/`),
      [PUBLIC]: registers("instanceContainer", `${POD_ROOT}public-mail/`),
    });
    const mb = await discoverMailbox(WEBID, POD_ROOT, bothIndexes(), fetchImpl);
    expect(mb).toEqual({
      mailboxUrl: `${POD_ROOT}private-mail/folders/inbox.ttl`,
      isFallback: false,
      source: "type-index",
    });
    expect(requested).toEqual([PRIVATE]);
  });

  it.each([
    ["instanceContainer", "https://evil.example/mail/"],
    ["instanceContainer", "https://alice.example/other-pod/mail/"],
    ["instanceContainer", "https://alice.example/pod-evil/mail/"],
    ["instanceContainer", "http://alice.example/pod/mail/"],
    ["instance", "https://evil.example/mail/folders/inbox.ttl"],
    ["instanceContainer", "https://u:p@alice.example/pod/mail/"],
    ["instanceContainer", "https://alice.example/pod/%2e%2e/mail/"],
  ])("never uses a %s registration outside the pod root: %s", async (predicate, target) => {
    const { fetchImpl, requested } = serve({ [PUBLIC]: registers(predicate, target) });
    const mb = await discoverMailbox(WEBID, POD_ROOT, bothIndexes(), fetchImpl);
    expect(mb).toEqual({
      mailboxUrl: `${POD_ROOT}mail/folders/inbox.ttl`,
      isFallback: true,
      source: "convention",
      reason: "outside",
    });
    // Discovery reads the two index documents and nothing the registration names.
    expect(requested).toEqual([PRIVATE, PUBLIC]);
  });

  it.each([
    "post/folders/inbox.ttl",
    "custom/mailbox.ttl",
  ])("uses the registered document %s", async (path) => {
    const { fetchImpl } = serve({
      [PRIVATE]: registers("instance", `${POD_ROOT}${path}`),
    });
    const mb = await discoverMailbox(WEBID, POD_ROOT, bothIndexes(), fetchImpl);
    expect(mb.mailboxUrl).toBe(`${POD_ROOT}${path}`);
    expect(mb.isFallback).toBe(false);
  });

  it("resolves folders inside the container path even with a query and fragment", async () => {
    const { fetchImpl } = serve({
      [PRIVATE]: registers("instanceContainer", `${POD_ROOT}post?view=recent#x`),
    });
    const mb = await discoverMailbox(WEBID, POD_ROOT, bothIndexes(), fetchImpl);
    expect(mb.mailboxUrl).toBe(`${POD_ROOT}post/folders/inbox.ttl`);
    expect(mb.isFallback).toBe(false);
  });

  it.each([
    [401, "unreadable"],
    [403, "unreadable"],
    [500, "unreadable"],
    [404, "unregistered"],
    [410, "unregistered"],
  ] as const)("reports a private index answering %s as %s", async (status, reason) => {
    const { fetchImpl } = serve({ [PRIVATE]: status, [PUBLIC]: "" });
    const mb = await discoverMailbox(WEBID, POD_ROOT, bothIndexes(), fetchImpl);
    expect(mb).toMatchObject({ isFallback: true, source: "convention", reason });
  });

  it("still finds a public registration when the private index is unreadable", async () => {
    const { fetchImpl } = serve({
      [PRIVATE]: 403,
      [PUBLIC]: registers("instanceContainer", `${POD_ROOT}mail/`),
    });
    const mb = await discoverMailbox(WEBID, POD_ROOT, bothIndexes(), fetchImpl);
    expect(mb).toEqual({
      mailboxUrl: `${POD_ROOT}mail/folders/inbox.ttl`,
      isFallback: false,
      source: "type-index",
    });
  });

  it("marks the plain fallbacks as unregistered", async () => {
    expect(conventionalMailbox(POD_ROOT).reason).toBe("unregistered");
    expect(conventionalMailbox(POD_ROOT, "unreadable").reason).toBe("unreadable");
    const profile = datasetFromTurtle(`<${WEBID}> a <http://xmlns.com/foaf/0.1/Person> .`);
    expect((await discoverMailbox(WEBID, POD_ROOT, profile)).reason).toBe("unregistered");
  });
});

describe("isMailContainerInPod", () => {
  it.each([
    [`${POD_ROOT}mail/`, POD_ROOT, true],
    [`${POD_ROOT}mail/`, POD_ROOT.slice(0, -1), true],
    [POD_ROOT, POD_ROOT, true],
    ["https://alice.example/pod", POD_ROOT, false],
    [`${POD_ROOT}a%2Fb/`, POD_ROOT, false],
    [`${POD_ROOT}a%5cb/`, POD_ROOT, false],
    ["https://u@alice.example/pod/mail/", POD_ROOT, false],
    ["https://alice.example:444/pod/mail/", POD_ROOT, false],
    ["mail/", POD_ROOT, false],
    [`${POD_ROOT}mail/`, "nowhere", false],
    ["ftp://alice.example/pod/mail/", "ftp://alice.example/pod/", false],
  ])("%s in %s → %s", (container, pod, expected) => {
    expect(isMailContainerInPod(container, pod)).toBe(expected);
  });
});

describe("discoverMailbox — which fetch reads a Type Index", () => {
  const SOLID_NS = "http://www.w3.org/ns/solid/terms#";
  const inPod = `${POD_ROOT}settings/privateTypeIndex.ttl`;
  const profileWith = (privateIndex: string, publicIndex?: string) =>
    datasetFromTurtle(
      `<${WEBID}> <${SOLID_NS}privateTypeIndex> <${privateIndex}> ${
        publicIndex ? `; <${SOLID_NS}publicTypeIndex> <${publicIndex}> ` : ""
      }.`,
    );
  const indexFor = (container: string) => `
    @prefix solid: <${SOLID_NS}> .
    <#reg> a solid:TypeRegistration ;
      solid:forClass <http://schema.org/EmailMessage> ;
      solid:instanceContainer <${container}> .`;
  const serving = (body: string, status = 200) =>
    vi.fn<typeof fetch>(
      async () => new Response(body, { status, headers: { "content-type": "text/turtle" } }),
    );

  it("reads an index inside the pod root with the session fetch only", async () => {
    const session = serving(indexFor(`${POD_ROOT}mail/`));
    const open = serving("", 500);
    const mb = await discoverMailbox(WEBID, POD_ROOT, profileWith(inPod), session, open);
    expect(mb).toMatchObject({
      mailboxUrl: `${POD_ROOT}mail/folders/inbox.ttl`,
      isFallback: false,
    });
    expect(String(session.mock.calls[0][0])).toBe(inPod);
    expect(open).not.toHaveBeenCalled();
  });

  it.each([
    "https://evil.example/pod/settings/privateTypeIndex.ttl",
    "https://alice.example:8443/pod/settings/privateTypeIndex.ttl",
    "http://alice.example/pod/settings/privateTypeIndex.ttl",
    "https://alice.example/pod-evil/privateTypeIndex.ttl",
    "https://alice.example/other/privateTypeIndex.ttl",
    "https://alice.example/pod/../other/privateTypeIndex.ttl",
    "https://alice.example/pod/%2e%2e/other/privateTypeIndex.ttl",
    "https://alice.example/pod/x%2F..%2F..%2Fother/privateTypeIndex.ttl",
    "https://alice.example/pod/x%5C..%5Cother/privateTypeIndex.ttl",
    "https://u:p@alice.example/pod/settings/privateTypeIndex.ttl",
  ])("never offers the session fetch to an index outside the pod root: %s", async (indexUrl) => {
    const session = serving(indexFor(`${POD_ROOT}mail/`));
    const open = serving(indexFor(`${POD_ROOT}registered/`));
    const mb = await discoverMailbox(WEBID, POD_ROOT, profileWith(indexUrl), session, open);
    expect(session).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(1);
    // What a public index says is still used when it points inside the pod.
    expect(mb.mailboxUrl).toBe(`${POD_ROOT}registered/folders/inbox.ttl`);
  });

  it("treats a private index outside the pod root as unreadable and still reads the next one", async () => {
    const outside = "https://second.example/settings/privateTypeIndex.ttl";
    const publicIndex = `${POD_ROOT}settings/publicTypeIndex.ttl`;
    const session = serving(indexFor("https://evil.example/mail/"));
    const open = serving("", 401);
    const mb = await discoverMailbox(
      WEBID,
      POD_ROOT,
      profileWith(outside, publicIndex),
      session,
      open,
    );
    expect(open.mock.calls.map(([url]) => String(url))).toEqual([outside]);
    expect(session.mock.calls.map(([url]) => String(url))).toEqual([publicIndex]);
    expect(mb).toMatchObject({ isFallback: true, reason: "outside" });
  });

  it("uses the global fetch, not the session fetch, when no public fetch is given", async () => {
    const outside = "https://second.example/settings/privateTypeIndex.ttl";
    const ambient = serving("", 403);
    vi.stubGlobal("fetch", ambient);
    try {
      const session = serving(indexFor(`${POD_ROOT}mail/`));
      const mb = await discoverMailbox(WEBID, POD_ROOT, profileWith(outside), session);
      expect(session).not.toHaveBeenCalled();
      expect(ambient).toHaveBeenCalledTimes(1);
      expect(mb).toMatchObject({ isFallback: true, reason: "unreadable" });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("discoverMailbox — an index on another verified storage (sst-t0ke L3)", () => {
  const SOLID_NS = "http://www.w3.org/ns/solid/terms#";
  const SECOND = "https://second.example/alice/";
  const onSecond = `${SECOND}settings/privateTypeIndex.ttl`;
  const profileWith = (privateIndex: string, publicIndex?: string) =>
    datasetFromTurtle(
      `<${WEBID}> <${SOLID_NS}privateTypeIndex> <${privateIndex}> ${
        publicIndex ? `; <${SOLID_NS}publicTypeIndex> <${publicIndex}> ` : ""
      }.`,
    );
  const indexFor = (container: string) => `
    @prefix solid: <${SOLID_NS}> .
    <#reg> a solid:TypeRegistration ;
      solid:forClass <http://schema.org/EmailMessage> ;
      solid:instanceContainer <${container}> .`;
  const serving = (body: string, status = 200) =>
    vi.fn<typeof fetch>(
      async () => new Response(body, { status, headers: { "content-type": "text/turtle" } }),
    );
  const urls = (mock: ReturnType<typeof serving>) => mock.mock.calls.map(([url]) => String(url));

  it("reads it with the session fetch and uses its registration", async () => {
    const session = serving(indexFor(`${POD_ROOT}post/`));
    const open = serving("", 401);
    const mb = await discoverMailbox(WEBID, POD_ROOT, profileWith(onSecond), session, open, [
      POD_ROOT,
      SECOND,
    ]);
    expect(urls(session)).toEqual([onSecond]);
    expect(open).not.toHaveBeenCalled();
    expect(mb).toEqual({
      mailboxUrl: `${POD_ROOT}post/folders/inbox.ttl`,
      isFallback: false,
      source: "type-index",
    });
  });

  it.each([
    "https://second.example/alice-evil/privateTypeIndex.ttl",
    "https://second.example/bob/privateTypeIndex.ttl",
    "https://second.example/alice/../bob/privateTypeIndex.ttl",
    "https://second.example/alice/%2e%2e/bob/privateTypeIndex.ttl",
    "https://second.example/alice/x%2F..%2F..%2Fbob/privateTypeIndex.ttl",
    "https://second.example/alice/a%2eb/privateTypeIndex.ttl",
    "https://second.example:8443/alice/settings/privateTypeIndex.ttl",
    "http://second.example/alice/settings/privateTypeIndex.ttl",
    "https://u:p@second.example/alice/settings/privateTypeIndex.ttl",
    "https://second.example.evil.example/alice/settings/privateTypeIndex.ttl",
    "https://third.example/alice/settings/privateTypeIndex.ttl",
  ])("never offers the session fetch to an index outside every verified storage: %s", async (indexUrl) => {
    const session = serving(indexFor(`${POD_ROOT}session-only/`));
    const open = serving("", 401);
    const mb = await discoverMailbox(WEBID, POD_ROOT, profileWith(indexUrl), session, open, [
      POD_ROOT,
      SECOND,
    ]);
    expect(session).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(1);
    expect(mb).toMatchObject({ isFallback: true, reason: "unreadable" });
  });

  it("offers the session fetch to no index when no storage is verified, the pod root included", async () => {
    const inPod = `${POD_ROOT}settings/privateTypeIndex.ttl`;
    const session = serving(indexFor(`${POD_ROOT}session-only/`));
    const open = serving("", 403);
    const mb = await discoverMailbox(
      WEBID,
      POD_ROOT,
      profileWith(inPod, onSecond),
      session,
      open,
      [],
    );
    expect(session).not.toHaveBeenCalled();
    expect(urls(open)).toEqual([inPod, onSecond]);
    expect(mb).toMatchObject({ isFallback: true, reason: "unreadable" });
  });

  it("ignores an unusable verified root and still opens no mailbox outside the pod root", async () => {
    const session = serving(indexFor(`${SECOND}mail/`));
    const open = serving("", 401);
    const mb = await discoverMailbox(WEBID, POD_ROOT, profileWith(onSecond), session, open, [
      "not a url",
      "ftp://second.example/alice/",
      SECOND,
    ]);
    expect(urls(session)).toEqual([onSecond]);
    // The verified storages choose the fetch for an index; the mailbox stays in the pod root.
    expect(mb).toMatchObject({
      mailboxUrl: `${POD_ROOT}mail/folders/inbox.ttl`,
      isFallback: true,
      reason: "outside",
    });
  });
});

describe("isMailContainerInPod — guarded-fetch decides, the earlier refusals stay (sst-gy6b)", () => {
  it.each([
    [`${POD_ROOT}mail/../post/`, POD_ROOT, true],
    [`${POD_ROOT}./mail/`, POD_ROOT, true],
    [`${POD_ROOT}mail/../../other/`, POD_ROOT, false],
    [`${POD_ROOT}.%2E/other/`, POD_ROOT, false],
    [`${POD_ROOT}%2e%2e%2fother/`, POD_ROOT, false],
    ["https://alice.example/pod\\..\\other/", POD_ROOT, false],
    [`${POD_ROOT}mail/2026%2E05/`, POD_ROOT, false],
    ["https://alice.example.evil.example/pod/mail/", POD_ROOT, false],
    ["https://alice.example/pod-evil/mail/", POD_ROOT, false],
    ["https://alice.example/", POD_ROOT, false],
    ["https://alice.example/pod?x=/pod/", POD_ROOT, false],
    ["//alice.example/pod/mail/", POD_ROOT, false],
    ["blob:https://alice.example/pod/mail/", POD_ROOT, false],
    ["", POD_ROOT, false],
    // A root that is not a plain container address is refused whole.
    [`${POD_ROOT}mail/`, "https://u:p@alice.example/pod/", false],
    [`${POD_ROOT}mail/`, "https://alice.example/a%2Fb/", false],
    ["https://alice.example/podx/mail/", "https://alice.example/pod?x", false],
    [`${POD_ROOT}mail/`, "", false],
  ])("%s in %s → %s", (container, pod, expected) => {
    expect(isMailContainerInPod(container, pod)).toBe(expected);
  });
});

// A scheme with no "//" parses alone as another host, but resolves against the root as a path.
describe("isMailContainerInPod — a scheme-only address on another host (round 3 review F1)", () => {
  it.each([
    "https:evil.example/mail/",
    "https:evil.example/",
    "https:/evil.example/x/",
    "https:pod.example/elsewhere/",
  ])("refuses %s", (address) => {
    expect(isMailContainerInPod(address, "https://pod.example/alice/")).toBe(false);
  });
  it("still accepts an address inside the root", () => {
    expect(
      isMailContainerInPod("https://pod.example/alice/data/", "https://pod.example/alice/"),
    ).toBe(true);
  });
});
