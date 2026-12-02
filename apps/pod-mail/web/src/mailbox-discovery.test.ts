// AUTHORED-BY Claude Opus 4.8 (Fable unavailable) — re-review/upgrade candidate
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
import { describe, expect, it } from "vitest";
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

  it("uses a single-instance registration's parent when it is inside the pod", async () => {
    const { fetchImpl } = serve({
      [PRIVATE]: registers("instance", `${POD_ROOT}post/folders/inbox.ttl`),
    });
    const mb = await discoverMailbox(WEBID, POD_ROOT, bothIndexes(), fetchImpl);
    expect(mb.mailboxUrl).toBe(`${POD_ROOT}post/folders/folders/inbox.ttl`);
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
