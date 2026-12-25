// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY Claude Opus 5.5
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PodSession } from "../src/lib/session/pod-session";

const opened = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@jeswr/storage-client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@jeswr/storage-client")>()),
  createPodClient: opened.open,
}));
const { destinationConfirmer, destinationGuard, presetGuard } = await import(
  "../src/apps/photos/lib/data/private-destination"
);

const root = "https://pod.example/alice/";
const owner = "https://alice.example/profile#me";
const bob = "https://bob.example/#me";
const PIM_STORAGE = "http://www.w3.org/ns/pim/space#Storage";
const PREFIX =
  "@prefix acl: <http://www.w3.org/ns/auth/acl#>. @prefix foaf: <http://xmlns.com/foaf/0.1/>.\n";
const ownerAll = "acl:Read, acl:Write, acl:Control";
const wac = (target: string, agent: string, modes: string) =>
  `[] a acl:Authorization; acl:accessTo <${target}>; acl:default <${target}>; ${agent}; acl:mode ${modes}.\n`;
const originals = `${root}photos/originals/`;

/** A WAC pod over fetch. Containers advertise their own `.acl`; missing documents are 404. */
function pod(docs: Record<string, string>, failing: string[] = []) {
  const containers = new Set([
    root,
    `${root}photos/`,
    originals,
    `${root}photos/thumbs/`,
    `${root}photos/items/`,
  ]);
  const requests: { method: string; url: string }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    requests.push({ method, url });
    if (failing.includes(url)) throw new TypeError("network down");
    if (containers.has(url)) {
      const link = [
        `<${url}.acl>; rel="acl"`,
        '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
        ...(url === root ? [`<${PIM_STORAGE}>; rel="type"`] : []),
      ];
      return new Response(method === "HEAD" ? null : "", {
        headers: {
          link: link.join(", "),
          etag: '"c"',
          "content-type": "text/turtle",
          // A WAC server (CSS) always reports the requester's permissions.
          "wac-allow": 'user="read write append control",public=""',
        },
      });
    }
    const doc = docs[url];
    if (doc === undefined) return new Response(null, { status: 404 });
    return new Response(method === "HEAD" ? null : PREFIX + doc, {
      headers: {
        "content-type": "text/turtle",
        etag: '"1"',
        // A stored file advertises its own (possibly missing) access document.
        ...(url.endsWith(".acl")
          ? {}
          : { link: `<${url}.acl>; rel="acl"`, "wac-allow": 'user="read write",public=""' }),
      },
    });
  }) as unknown as typeof globalThis.fetch;
  const storage = createSolidBackend({
    fetch,
    root,
    features: {
      ...createMemoryStorage({ root }).features,
      accessControl: { state: "available", detail: { model: "wac" }, evidence: "fixture" },
    },
  });
  opened.open.mockResolvedValue({ storage });
  const session = { mode: "solid", storageUrl: root, webId: owner, fetch } as unknown as PodSession;
  return { session, requests };
}
const writes = (requests: { method: string; url: string }[]) =>
  requests.filter(({ method }) => !["GET", "HEAD"].includes(method));

beforeEach(() => {
  opened.open.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("destinationGuard against a stubbed pod", () => {
  it("allows a container whose inherited policy is owner-only, and never writes", async () => {
    const { session, requests } = pod({
      [`${root}.acl`]: wac(root, `acl:agent <${owner}>`, ownerAll),
    });
    expect(await destinationGuard(session)(originals)).toBe(true);
    expect(requests.length).toBeGreaterThan(0);
    expect(writes(requests)).toEqual([]);
  });
  it("refuses when the inherited root policy also grants public read", async () => {
    const { session, requests } = pod({
      [`${root}.acl`]:
        wac(root, `acl:agent <${owner}>`, ownerAll) +
        wac(root, "acl:agentClass foaf:Agent", "acl:Read"),
    });
    expect(await destinationGuard(session)(originals)).toBe(false);
    expect(writes(requests)).toEqual([]);
  });
  it("refuses when the container's own policy shares it with someone else", async () => {
    const { session, requests } = pod({
      [`${root}.acl`]: wac(root, `acl:agent <${owner}>`, ownerAll),
      [`${originals}.acl`]:
        wac(originals, `acl:agent <${owner}>`, ownerAll) +
        wac(originals, `acl:agent <${bob}>`, "acl:Read"),
    });
    expect(await destinationGuard(session)(originals)).toBe(false);
    expect(writes(requests)).toEqual([]);
  });
  it("refuses a folder just created whose own access can't be written", async () => {
    // This pod takes no writes.
    const { session, requests } = pod({
      [`${root}.acl`]: wac(root, `acl:agent <${owner}>`, ownerAll),
    });
    expect(await destinationGuard(session)(originals, { created: true })).toBe(false);
    expect(writes(requests).map(({ url }) => url)).toEqual([`${originals}.acl`]);
  });
  it("refuses when no access document can be read at all", async () => {
    const { session } = pod({});
    expect(await destinationGuard(session)(originals)).toBe(false);
  });
  it("refuses when a policy request throws, and recovers once the pod answers", async () => {
    const acl = `${root}.acl`;
    const down = pod({ [acl]: wac(root, `acl:agent <${owner}>`, ownerAll) }, [acl]);
    expect(await destinationGuard(down.session)(originals)).toBe(false);
    const up = pod({ [acl]: wac(root, `acl:agent <${owner}>`, ownerAll) });
    expect(await destinationGuard(up.session)(originals)).toBe(true);
  });
  it("refuses when the storage client cannot be opened, then opens it again next time", async () => {
    const { session } = pod({ [`${root}.acl`]: wac(root, `acl:agent <${owner}>`, ownerAll) });
    const { storage } = await opened.open();
    opened.open.mockClear();
    opened.open.mockRejectedValueOnce(new Error("discovery failed")).mockResolvedValue({ storage });
    const guard = destinationGuard(session);
    expect(await guard(originals)).toBe(false);
    expect(await guard(originals)).toBe(true);
    expect(opened.open).toHaveBeenCalledTimes(2);
  });
  it("opens the storage client once per session", async () => {
    const { session } = pod({ [`${root}.acl`]: wac(root, `acl:agent <${owner}>`, ownerAll) });
    const guard = destinationGuard(session);
    await guard(originals);
    await guard(`${root}photos/thumbs/`);
    expect(opened.open).toHaveBeenCalledTimes(1);
  });
  it("refuses a destination outside the storage", async () => {
    const { session } = pod({ [`${root}.acl`]: wac(root, `acl:agent <${owner}>`, ownerAll) });
    expect(await destinationGuard(session)("https://evil.example/photos/originals/")).toBe(false);
  });
  it("trusts the demo pod only through its explicit isolated-backend marker", async () => {
    const marked = vi.fn(
      async () => new Response(null, { headers: { "X-Solid-Demo-Access-Control": "none" } }),
    );
    const demo = (fetch: unknown) =>
      ({ mode: "demo", storageUrl: root, webId: owner, fetch }) as unknown as PodSession;
    expect(await destinationGuard(demo(marked))(originals)).toBe(true);
    expect(await destinationGuard(demo(vi.fn(async () => new Response())))(originals)).toBe(false);
    expect(opened.open).not.toHaveBeenCalled();
  });
});

describe("an ACP pod whose dialect the app does not know beforehand", () => {
  const Acp = "http://www.w3.org/ns/solid/acp#";
  // Both name modes acl:*. Who may change the rules is the mode Control on one server, and
  // policies for the access document itself on the other.
  const wildcard = { css: "acl:Read, acl:Write, acl:Control", ess: "acl:Read, acl:Write" };
  const acr = (dialect: "css" | "ess", target: string, reader?: string) =>
    `@prefix acp: <${Acp}>. ${PREFIX}
    <> a acp:AccessControlResource; acp:resource <${target}>;
      acp:accessControl <#c>; acp:memberAccessControl <#c>
      ${dialect === "ess" ? "; acp:access <#o>. <#o> acp:allow acl:Read, acl:Write; acp:allOf <#m>" : ""}.
    <#c> acp:apply <#p>${reader ? ", <#r>" : ""}.
    <#p> acp:allow ${wildcard[dialect]}; acp:allOf <#m>. <#m> acp:agent <${owner}>.
    ${reader ? `<#r> acp:allow acl:Read; acp:allOf <#n>. <#n> acp:agent <${reader}>.` : ""}`;
  /** Containers advertise their own `.acr`, which can be written. */
  function acpPod(docs: Record<string, string>) {
    const written: string[] = [];
    const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = String(input);
      const method = init.method ?? "GET";
      if (method === "PUT") {
        written.push(url);
        docs[url] = String(init.body);
        return new Response(null, { status: 201 });
      }
      if (url.endsWith("/"))
        return new Response(method === "HEAD" ? null : "", {
          headers: {
            link: [
              `<${url}.acr>; rel="acl"`,
              '<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"',
              ...(url === root ? [`<${PIM_STORAGE}>; rel="type"`] : []),
            ].join(", "),
            etag: '"c"',
            "content-type": "text/turtle",
          },
        });
      const doc = docs[url];
      return doc === undefined
        ? new Response(null, { status: 404 })
        : new Response(method === "HEAD" ? null : doc, {
            headers: {
              "content-type": "text/turtle",
              etag: '"1"',
              link: `<${Acp}AccessControlResource>; rel="type"`,
            },
          });
    }) as typeof globalThis.fetch;
    const storage = createSolidBackend({
      fetch,
      root,
      features: {
        ...createMemoryStorage({ root }).features,
        accessControl: { state: "available", detail: { model: "acp" }, evidence: "fixture" },
      },
    });
    opened.open.mockResolvedValue({ storage });
    const session = { mode: "solid", storageUrl: root, webId: owner, fetch };
    return { session: session as unknown as PodSession, written };
  }
  // Photos used to read every such pod in one dialect, and refused all uploads to the others.
  it.each(["css", "ess"] as const)("accepts owner-only access written in %s", async (dialect) => {
    // What is above the storage is looked at without signing in, as anyone could.
    vi.stubGlobal("fetch", async () => new Response(null, { status: 401 }));
    const { session, written } = acpPod({
      [`${root}.acr`]: acr(dialect, root),
      [`${root}photos/.acr`]: acr(dialect, `${root}photos/`),
      [`${originals}.acr`]: acr(dialect, originals),
    });
    expect(await destinationGuard(session)(originals)).toBe(true);
    expect(written).toEqual([]);
    expect(await destinationGuard(session)(originals, { created: true })).toBe(true);
  });
  it.each(["css", "ess"] as const)("refuses anyone else's access in %s", async (dialect) => {
    const { session } = acpPod({
      [`${root}.acr`]: acr(dialect, root),
      [`${root}photos/.acr`]: acr(dialect, `${root}photos/`, bob),
      [`${originals}.acr`]: acr(dialect, originals),
    });
    expect(await destinationGuard(session)(originals)).toBe(false);
    expect(await destinationGuard(session)(originals, { created: true })).toBe(false);
  });
  it.each(["css", "ess"] as const)("judges a new document's own rules in %s", async (dialect) => {
    const file = `${originals}new.jpg`;
    const base = { [`${root}.acr`]: acr(dialect, root) };
    const check = (own: string) => presetGuard(acpPod({ ...base, [`${file}.acr`]: own }).session);
    expect(await check(acr(dialect, file))(file)).toBe(true);
    expect(await check(acr(dialect, file, bob))(file)).toBe(false);
  });
});

describe("destinationConfirmer (after-write) against a stubbed pod", () => {
  const file = `${originals}a.jpg`;
  const stored = { [file]: "" };
  it("confirms a stored file whose inherited policy is owner-only, bound to its ETag", async () => {
    const { session, requests } = pod({
      ...stored,
      [`${root}.acl`]: wac(root, `acl:agent <${owner}>`, ownerAll),
    });
    expect(await destinationConfirmer(session)(file, { etag: '"1"' })).toBe(true);
    expect(await destinationConfirmer(session)(file, {})).toBe(true);
    expect(writes(requests)).toEqual([]);
  });
  it("refuses another version than the one written", async () => {
    const { session } = pod({
      ...stored,
      [`${root}.acl`]: wac(root, `acl:agent <${owner}>`, ownerAll),
    });
    expect(await destinationConfirmer(session)(file, { etag: '"2"' })).toBe(false);
  });
  it("refuses a stored file the inherited policy shares publicly", async () => {
    const { session } = pod({
      ...stored,
      [`${root}.acl`]:
        wac(root, `acl:agent <${owner}>`, ownerAll) +
        wac(root, "acl:agentClass foaf:Agent", "acl:Read"),
    });
    expect(await destinationConfirmer(session)(file, { etag: '"1"' })).toBe(false);
  });
  it("refuses a file that is not there, and a pod it cannot open", async () => {
    const { session } = pod({ [`${root}.acl`]: wac(root, `acl:agent <${owner}>`, ownerAll) });
    expect(await destinationConfirmer(session)(file, {})).toBe(false);
    opened.open.mockRejectedValue(new Error("discovery failed"));
    expect(await destinationConfirmer(session)(`${originals}b.jpg`, {})).toBe(false);
  });
});

describe("presetGuard (a new document's pre-set access) against a stubbed pod", () => {
  const file = `${originals}new.jpg`;
  const base = { [`${root}.acl`]: wac(root, `acl:agent <${owner}>`, ownerAll) };
  const own = (modes: string, agent: string) =>
    `[] a acl:Authorization; acl:accessTo <${file}>; ${agent}; acl:mode ${modes}.\n`;
  it("passes when no access document is set up for the document, and never writes", async () => {
    const { session, requests } = pod(base);
    expect(await presetGuard(session)(file)).toBe(true);
    expect(requests.map(({ url }) => url)).toContain(`${file}.acl`);
    expect(writes(requests)).toEqual([]);
  });
  it("passes a pre-set access document held only by the owner", async () => {
    const { session } = pod({ ...base, [`${file}.acl`]: own(ownerAll, `acl:agent <${owner}>`) });
    expect(await presetGuard(session)(file)).toBe(true);
  });
  it("refuses a pre-set access document that admits anyone else", async () => {
    const { session } = pod({
      ...base,
      [`${file}.acl`]:
        own(ownerAll, `acl:agent <${owner}>`) + own("acl:Read", "acl:agentClass foaf:Agent"),
    });
    expect(await presetGuard(session)(file)).toBe(false);
  });
  it("refuses when the check cannot run, and recovers once the pod opens", async () => {
    const { session } = pod(base);
    const { storage } = await opened.open();
    opened.open.mockReset();
    opened.open.mockRejectedValueOnce(new Error("discovery failed")).mockResolvedValue({ storage });
    const guard = presetGuard(session);
    expect(await guard(file)).toBe(false);
    expect(await guard(file)).toBe(true);
  });
  it("passes the demo pod without opening storage", async () => {
    const demo = { mode: "demo", storageUrl: root, webId: owner } as unknown as PodSession;
    expect(await presetGuard(demo)(file)).toBe(true);
    expect(opened.open).not.toHaveBeenCalled();
  });
});
