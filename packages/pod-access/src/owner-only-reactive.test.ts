// AUTHORED-BY Claude Opus 5.5
// The WAC evidence gate under reactive (anonymous-first) authentication. A publicly readable
// resource answers the anonymous HEAD at once with `user="read",public="read"`, which the real
// Solid backend reports as `allow: null` (the anonymous view is no evidence). Missing evidence
// may only withhold `private: true`; the public grant in the ACL must still be reported.
import { deriveFeatures } from "@jeswr/storage-capabilities";
import { createSolidBackend } from "@jeswr/storage-client/solid";
import { describe, expect, test, vi } from "vitest";
import { checkOwnerOnly, checkOwnerOnlyAuto, detectAccessControl } from "./index.js";

const ROOT = "https://pod.example/";
const NOTE = `${ROOT}note.txt`;
const ACL_URL = `${NOTE}.acl`;
const OWNER = `${ROOT}profile/card#me`;
const OWNER_RULE = `@prefix acl: <http://www.w3.org/ns/auth/acl#>.
<#owner> a acl:Authorization; acl:agent <${OWNER}>; acl:accessTo <${NOTE}>;
  acl:mode acl:Read, acl:Write, acl:Control.
`;
const PUBLIC_RULE = `<#public> a acl:Authorization; acl:agentClass <http://xmlns.com/foaf/0.1/Agent>;
  acl:accessTo <${NOTE}>; acl:mode acl:Read.
`;
const PUBLIC_ACL = OWNER_RULE + PUBLIC_RULE;

interface Server {
  acl: string;
  /** True: the resource answers an anonymous request (it is public-read). */
  publicRead: boolean;
  /** WAC-Allow on the resource's anonymous and authenticated responses; null sends none. */
  anonymousHeader: string | null;
  authenticatedHeader: string | null;
}

function pod(server: Server) {
  const answer = (method: string, url: string, authenticated: boolean) => {
    if (url === NOTE && (method === "HEAD" || method === "GET")) {
      if (!authenticated && !server.publicRead) return new Response(null, { status: 401 });
      const header = authenticated ? server.authenticatedHeader : server.anonymousHeader;
      return new Response(null, {
        status: 200,
        headers: {
          "content-type": "text/plain",
          link: `<http://www.w3.org/ns/ldp#Resource>; rel="type", <${ACL_URL}>; rel="acl"`,
          ...(header === null ? {} : { "wac-allow": header }),
        },
      });
    }
    if (url === ACL_URL && (method === "HEAD" || method === "GET")) {
      if (!authenticated) return new Response(null, { status: 401 });
      return new Response(method === "GET" ? server.acl : null, {
        status: 200,
        headers: { "content-type": "text/turtle", etag: '"1"' },
      });
    }
    return new Response(null, { status: 404 });
  };
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const first = answer(method, url, false);
    return first.status === 401 ? answer(method, url, true) : first;
  });
  const features = deriveFeatures({
    protocol: "solid",
    id: ROOT,
    root: ROOT,
    owner: null,
    descriptionUrl: null,
    services: [],
    capabilities: [],
    sources: ["probe"],
    fetchedAt: 0,
    etag: null,
  });
  return createSolidBackend({
    fetch,
    root: ROOT,
    features: {
      ...features,
      accessControl: { state: "available", detail: { model: "wac" }, evidence: "test" },
    },
  });
}

const publicRead = () =>
  pod({
    acl: PUBLIC_ACL,
    publicRead: true,
    anonymousHeader: 'user="read",public="read"',
    authenticatedHeader: 'user="read write append control",public="read"',
  });

const options = (storage: ReturnType<typeof pod>) => ({ storage, url: NOTE, ownerWebId: OWNER });
const publicReason = { subject: "public", modes: ["read"], reason: "non-owner" };

describe("a public-read WAC resource probed anonymously", () => {
  test("the anonymous view is no WAC evidence", async () => {
    const storage = publicRead();
    expect((await storage.head(NOTE, { revalidate: true })).allow).toBeNull();
    expect(await detectAccessControl({ storage, url: NOTE })).toEqual({
      model: "undecided",
      reason: "no-wac-evidence",
    });
  });

  test("checkOwnerOnly still reports the public grant", async () => {
    const storage = publicRead();
    expect(await checkOwnerOnly(options(storage))).toEqual({
      private: false,
      reasons: [publicReason],
    });
    expect(await checkOwnerOnly({ ...options(storage), accessModel: "wac" })).toEqual({
      private: false,
      reasons: [publicReason],
    });
  });

  test("checkOwnerOnlyAuto still reports the public grant, with the detection", async () => {
    expect(await checkOwnerOnlyAuto(options(publicRead()))).toEqual({
      private: false,
      reasons: [publicReason],
      detected: { model: "undecided", reason: "no-wac-evidence" },
      decidedBy: ACL_URL,
      evaluated: [ACL_URL],
    });
  });
});

describe("an owner-only ACL without WAC evidence is never private", () => {
  const cases: [string, Server][] = [
    [
      "no WAC-Allow header",
      { acl: OWNER_RULE, publicRead: false, anonymousHeader: null, authenticatedHeader: null },
    ],
    [
      "only an anonymous-view header",
      {
        acl: OWNER_RULE,
        publicRead: true,
        anonymousHeader: 'user="read",public="read"',
        authenticatedHeader: null,
      },
    ],
  ];

  test.each(cases)("%s", async (_name, server) => {
    const storage = pod(server);
    const refusal = (reason: string) => ({
      private: false,
      reasons: [{ subject: "unknown", modes: [], reason }],
    });
    expect(await checkOwnerOnly(options(storage))).toEqual(refusal("no-wac-evidence"));
    expect(await checkOwnerOnly({ ...options(storage), accessModel: "wac" })).toEqual(
      refusal("no-wac-evidence"),
    );
    expect(await checkOwnerOnlyAuto(options(storage))).toMatchObject(refusal("undecided"));
  });

  test("the same ACL with evidence is private", async () => {
    const storage = pod({
      acl: OWNER_RULE,
      publicRead: false,
      anonymousHeader: null,
      authenticatedHeader: 'user="read write append control",public=""',
    });
    expect(await checkOwnerOnly(options(storage))).toEqual({ private: true });
    expect((await checkOwnerOnlyAuto(options(storage))).private).toBe(true);
  });
});
