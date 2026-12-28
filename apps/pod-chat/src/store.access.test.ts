// AUTHORED-BY Claude Opus 5.5
/**
 * ensureContainers against the real `@jeswr/pod-access/roles` (no module mock):
 * a tiny in-memory WAC pod whose root grants the public Read by default, the
 * §8 pattern-1 hazard of bead sst-plbj. A freshly created `pod-chat/` must get
 * its own owner-only ACL; an existing one that inherits public Read is refused.
 */
import { describe, expect, it } from "vitest";
import { NotOwnerOnlyError, TypeIndexNotPrivateError } from "./errors.js";
import { createChatStore } from "./store.js";

const POD = "https://alice.pod/";
const WEBID = "https://alice.pod/profile/card#me";
const CHAT = `${POD}pod-chat/`;
const DESCRIPTION = `${POD}.well-known/solid`;

const ROOT_ACL = `@prefix acl: <http://www.w3.org/ns/auth/acl#> .
@prefix foaf: <http://xmlns.com/foaf/0.1/> .
<#owner> a acl:Authorization ; acl:agent <${WEBID}> ; acl:accessTo <./> ; acl:default <./> ;
  acl:mode acl:Read, acl:Write, acl:Control .
<#public> a acl:Authorization ; acl:agentClass foaf:Agent ; acl:accessTo <./> ; acl:default <./> ;
  acl:mode acl:Read .
`;

/** An in-memory WAC pod: containers, `.acl` documents with ETags, conditional PUTs. */
function wacPod(
  existing: string[] = [],
  { wacAllow = true, files = new Map<string, string>() } = {},
) {
  const containers = new Set<string>([POD, ...existing]);
  const acls = new Map<string, { body: string; etag: number }>([
    [`${POD}.acl`, { body: ROOT_ACL, etag: 1 }],
  ]);
  let clock = 1;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    const method = (init?.method ?? "GET").toUpperCase();
    const headers = new Headers(init?.headers);
    if (url.endsWith(".acl")) {
      const doc = acls.get(url);
      if (method === "PUT") {
        const match = headers.get("if-match");
        const none = headers.get("if-none-match");
        if ((none === "*" && doc) || (match && match !== `"${doc?.etag}"`))
          return new Response(null, { status: 412 });
        acls.set(url, { body: String(init?.body), etag: ++clock });
        return new Response(null, { status: doc ? 205 : 201 });
      }
      if (!doc) return new Response(null, { status: 404 });
      return new Response(method === "HEAD" ? null : doc.body, {
        status: 200,
        headers: { "content-type": "text/turtle", etag: `"${doc.etag}"` },
      });
    }
    if (url === DESCRIPTION)
      return new Response(`<${POD}> a <http://www.w3.org/ns/pim/space#Storage>.`, {
        headers: { "content-type": "text/turtle" },
      });
    if (method === "PUT" && url.endsWith("/")) {
      if (containers.has(url)) return new Response(null, { status: 412 });
      containers.add(url);
      return new Response(null, { status: 201 });
    }
    if (method === "PUT") {
      files.set(url, String(init?.body));
      return new Response(null, { status: 201 });
    }
    const file = files.get(url);
    if (!containers.has(url) && file === undefined) return new Response(null, { status: 404 });
    return new Response(method === "HEAD" || method === "OPTIONS" ? null : (file ?? ""), {
      status: 200,
      headers: {
        "content-type": "text/turtle",
        link: [
          `<${url}.acl>; rel="acl"`,
          ...(file === undefined ? [`<http://www.w3.org/ns/ldp#BasicContainer>; rel="type"`] : []),
          `<${DESCRIPTION}>; rel="http://www.w3.org/ns/solid/terms#storageDescription"`,
          ...(url === POD ? [`<http://www.w3.org/ns/pim/space#Storage>; rel="type"`] : []),
        ].join(", "),
        ...(wacAllow ? { "wac-allow": 'user="read write append control"' } : {}),
        etag: '"c"',
      },
    });
  }) as typeof fetch;
  return { fetchImpl, acls, files };
}

describe("ensureContainers with @jeswr/pod-access (sst-plbj)", () => {
  it("gives a new pod-chat/ its own owner-only ACL instead of the root's public Read", async () => {
    const pod = wacPod();
    await createChatStore({
      podRoot: POD,
      webId: WEBID,
      fetchImpl: pod.fetchImpl,
    }).ensureContainers();
    const acl = pod.acls.get(`${CHAT}.acl`)?.body ?? "";
    expect(acl).toContain(WEBID);
    expect(acl).not.toContain("foaf/0.1/Agent");
  });

  it("refuses an existing pod-chat/ that inherits the root's public Read, and leaves it as it is", async () => {
    const pod = wacPod([CHAT]);
    const err = await createChatStore({ podRoot: POD, webId: WEBID, fetchImpl: pod.fetchImpl })
      .ensureContainers()
      .catch((e) => e);
    expect(err).toBeInstanceOf(NotOwnerOnlyError);
    expect(err.url).toBe(CHAT);
    expect(pod.acls.has(`${CHAT}.acl`)).toBe(false);
  });

  it("refuses an owner-only pod-chat/ when the server shows no WAC evidence (checkOwnerOnly)", async () => {
    const pod = wacPod([], { wacAllow: false });
    const err = await createChatStore({ podRoot: POD, webId: WEBID, fetchImpl: pod.fetchImpl })
      .ensureContainers()
      .catch((e) => e);
    expect(err).toBeInstanceOf(NotOwnerOnlyError);
    expect(err.url).toBe(CHAT);
    // The new container did get its own owner-only ACL; only the verdict was withheld.
    const acl = pod.acls.get(`${CHAT}.acl`)?.body ?? "";
    expect(acl).toContain(WEBID);
    expect(acl).not.toContain("foaf/0.1/Agent");
  });
});

describe("createRoom and the private Type Index, with @jeswr/pod-access (sst-9ca1)", () => {
  const INDEX = `${POD}settings/privateTypeIndex.ttl`;
  const PROFILE = `${POD}profile/card`;
  const OWNER_ACL = ROOT_ACL.slice(0, ROOT_ACL.indexOf("<#public>"));
  const pod = () =>
    wacPod([`${POD}settings/`, `${POD}profile/`], {
      files: new Map([
        [WEBID, `<${WEBID}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${INDEX}> .`],
        [PROFILE, `<${WEBID}> <http://www.w3.org/ns/solid/terms#privateTypeIndex> <${INDEX}> .`],
        [INDEX, "<> a <http://www.w3.org/ns/solid/terms#TypeIndex> ."],
      ]),
    });
  const create = (fetchImpl: typeof fetch) =>
    createChatStore({ podRoot: POD, webId: WEBID, fetchImpl }).createRoom({
      name: "Surprise party",
      participants: [{ webId: WEBID }],
    });

  it("makes no room, and says where nothing, while anyone can read the index", async () => {
    const { fetchImpl, files } = pod();
    const before = new Map(files);
    const error = await create(fetchImpl).catch((e) => e);
    expect(error).toBeInstanceOf(TypeIndexNotPrivateError);
    expect(error.url).toBe(INDEX);
    expect(files).toEqual(before);
  });

  it("registers the rooms once the index is the owner's alone", async () => {
    const { fetchImpl, acls, files } = pod();
    acls.set(`${INDEX}.acl`, {
      body: OWNER_ACL.replaceAll("acl:accessTo <./> ; acl:default <./>", `acl:accessTo <${INDEX}>`),
      etag: 1,
    });
    const { url } = await create(fetchImpl);
    expect(files.get(INDEX)).toContain(`${CHAT}rooms/`);
    expect(files.get(url)).toContain("Surprise party");
  });
});
