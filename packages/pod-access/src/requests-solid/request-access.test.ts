// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it, vi } from "vitest";
import { buildPod, INBOX, OWNER, POD, PREFIXES } from "../../test/requests/fixtures.js";
import type { PodStub } from "../../test/requests/pod-stub.js";
import {
  AccessRequestError,
  DPV,
  decide,
  listRequests,
  MAX_REQUEST_TEXT,
  previewDecision,
  type RequestAccessOptions,
  requestAccess,
} from "./index.js";
import { originOnly } from "./request-access.js";

const ME = "https://reader.example/profile/card#me";
const TARGET = `${POD}docs/report.ttl`;
const NOW = new Date("2026-12-01T10:00:00.000Z");
const STORAGE_DESCRIPTION = "http://www.w3.org/ns/solid/terms#storageDescription";

/** Accept LDN POSTs into the inbox as new members, like a Solid server. */
function acceptPosts(pod: PodStub, location: (url: string) => string | null = (url) => url) {
  let count = 0;
  const posted: { url: string; body: string; headers: Headers }[] = [];
  pod.intercept = (method, url, init) => {
    if (method !== "POST") return undefined;
    count += 1;
    const created = `${url}posted-${count}.ttl`;
    const body = String(init?.body);
    posted.push({ url, body, headers: new Headers(init?.headers) });
    pod.seed(created, body);
    const header = location(created);
    return new Response(null, {
      status: 201,
      headers: header === null ? {} : { location: header },
    });
  };
  return posted;
}

function options(pod: PodStub, extra: Partial<RequestAccessOptions> = {}): RequestAccessOptions {
  return {
    fetch: pod.fetch,
    webId: ME,
    target: TARGET,
    modes: ["read"],
    owner: OWNER,
    now: () => NOW,
    ...extra,
  };
}

async function code(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => undefined,
    (cause: unknown) => cause,
  );
  expect(error).toBeInstanceOf(AccessRequestError);
  return (error as AccessRequestError).code;
}

function writes(pod: PodStub) {
  return pod.log.filter(({ method }) => method !== "GET" && method !== "HEAD");
}

describe("requestAccess", () => {
  it("writes a request the owner's listing projects exactly", async () => {
    const pod = buildPod();
    pod.delete(`${INBOX}request-1.ttl`);
    const posted = acceptPosts(pod);
    const result = await requestAccess(
      options(pod, {
        purpose: "  Prepare the quarterly review ",
        message: "Could I see this?",
        requesterName: "Reader",
      }),
    );
    expect(result).toEqual({ inbox: INBOX, url: `${INBOX}posted-1.ttl` });
    expect(posted).toHaveLength(1);
    expect(posted[0]?.headers.get("content-type")).toBe("text/turtle");
    // The request names itself relatively, so the inbox decides its IRI.
    expect(posted[0]?.body).toMatch(/^<> a <http:\/\/www\.w3\.org\/ns\/odrl\/2\/Offer>/m);
    const [entry] = await listRequests({ fetch: pod.fetch, webId: OWNER, storage: POD });
    expect(entry).toEqual({
      id: `${INBOX}posted-1.ttl`,
      status: "pending",
      requester: ME,
      requesterName: "Reader",
      purpose: "Prepare the quarterly review",
      message: "Could I see this?",
      dataTypes: [TARGET],
      modes: ["read"],
      modesByType: { [TARGET]: ["read"] },
      created: NOW.toISOString(),
    });
  });

  it("asks to edit with a DPV purpose IRI, and the owner can deny it", async () => {
    const pod = buildPod();
    pod.delete(`${INBOX}request-1.ttl`);
    acceptPosts(pod);
    await requestAccess(
      options(pod, {
        modes: ["read", "write", "write"],
        purpose: DPV.ns.concat("ServiceProvision"),
        now: undefined as unknown as () => Date,
      }),
    );
    const [entry] = await listRequests({ fetch: pod.fetch, webId: OWNER, storage: POD });
    expect(entry).toMatchObject({
      modes: ["read", "write"],
      purpose: "https://w3id.org/dpv#ServiceProvision",
    });
    expect(entry).not.toHaveProperty("message");
    const owner = { fetch: pod.fetch, webId: OWNER, storage: POD };
    // Approval resolves data types through the owner's Type Index only; a single-resource
    // request is listed and can be denied, but not yet approved through decide().
    await expect(
      previewDecision({ id: `${INBOX}posted-1.ttl` }, { approve: true }, owner),
    ).rejects.toThrow("owner registration");
    const denied = await decide({ id: `${INBOX}posted-1.ttl` }, { approve: false }, owner);
    expect(denied.status).toBe("denied");
  });

  it("finds the owner from the target storage's description, even when the target is forbidden", async () => {
    const pod = buildPod();
    const posted = acceptPosts(pod, () => null);
    const forbidden = `${POD}docs/secret.ttl`;
    const before = pod.intercept;
    pod.intercept = (method, url, init) => {
      if (method === "HEAD" && url === forbidden)
        return new Response(null, {
          status: 403,
          headers: { link: `<${POD}.well-known/solid>; rel="${STORAGE_DESCRIPTION}"` },
        });
      if (method === "HEAD" && url === POD)
        return new Response(null, {
          headers: {
            link: `<http://www.w3.org/ns/pim/space#Storage>; rel="type", <${POD}.well-known/solid>; rel="${STORAGE_DESCRIPTION}"`,
          },
        });
      if (method === "GET" && url === `${POD}.well-known/solid`)
        return new Response(`${PREFIXES}<${POD}> solid:owner <${OWNER}> .`, {
          headers: { "content-type": "text/turtle" },
        });
      return before?.(method, url, init);
    };
    const result = await requestAccess(options(pod, { target: forbidden, owner: undefined }));
    expect(result).toEqual({ inbox: INBOX, url: null });
    expect(posted).toHaveLength(1);
    expect(pod.log.every(({ url }) => url.startsWith(POD))).toBe(true);
  });

  it("refuses with no-inbox when discovery can't name an owner", async () => {
    // No storage description link.
    const pod = buildPod();
    expect(await code(requestAccess(options(pod, { owner: undefined })))).toBe("no-inbox");
    // A description without an owner.
    const described = buildPod();
    described.intercept = (method, url) => {
      if (method === "HEAD")
        return new Response(null, {
          headers: {
            link: `<http://www.w3.org/ns/pim/space#Storage>; rel="type", <${POD}.well-known/solid>; rel="${STORAGE_DESCRIPTION}"`,
          },
        });
      if (url === `${POD}.well-known/solid`)
        return new Response(`${PREFIXES}<${POD}> a pim:Storage .`, {
          headers: { "content-type": "text/turtle" },
        });
      return undefined;
    };
    expect(await code(requestAccess(options(described, { owner: undefined })))).toBe("no-inbox");
    expect(writes(pod)).toEqual([]);
    expect(writes(described)).toEqual([]);
  });

  it.each([
    ["a non-web owner", { owner: "urn:example:owner" }],
    ["an owner elsewhere, without a public transport", { owner: "https://other.example/me" }],
    ["a missing profile", { owner: `${POD}profile/missing#me` }],
    ["an inbox with a query", { inbox: `${INBOX}?x=1` }],
    ["an inbox that isn't a container", { inbox: `${INBOX}requests.ttl` }],
    ["an inbox elsewhere, without a public transport", { inbox: "https://other.example/inbox/" }],
    ["a malformed inbox", { inbox: "not a url" }],
  ] as const)("refuses %s before writing anything", async (_name, extra) => {
    const pod = buildPod();
    acceptPosts(pod);
    expect(await code(requestAccess(options(pod, extra)))).toBe("no-inbox");
    expect(writes(pod)).toEqual([]);
  });

  it.each([
    ["no inbox", `${PREFIXES}<${OWNER}> foaf:name "O" .`],
    ["two inboxes", `${PREFIXES}<${OWNER}> ldp:inbox <${INBOX}>, <${POD}other/> .`],
    ["a literal inbox", `${PREFIXES}<${OWNER}> ldp:inbox "${INBOX}" .`],
  ])("refuses a profile with %s", async (_name, profile) => {
    const pod = buildPod();
    pod.seed(`${POD}profile/card`, profile);
    acceptPosts(pod);
    expect(await code(requestAccess(options(pod)))).toBe("no-inbox");
    expect(writes(pod)).toEqual([]);
  });

  it("refuses an unreadable profile", async () => {
    const pod = buildPod();
    pod.intercept = () => new Response("down", { status: 500 });
    expect(await code(requestAccess(options(pod)))).toBe("no-inbox");
  });

  it("reads a foreign owner and inbox only without credentials, never through the session", async () => {
    const session = vi.fn(async () => new Response(null, { status: 500 }));
    const owner = "https://owner.example/profile#me";
    const inbox = "https://owner.example/inbox/";
    const publicFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(init).toMatchObject({ credentials: "omit", redirect: "error" });
      if (init?.method === "POST")
        return new Response(null, {
          status: 201,
          headers: { location: "https://elsewhere.example/x" },
        });
      expect(String(input)).toBe(owner);
      return new Response(`${PREFIXES}<${owner}> ldp:inbox <${inbox}> .`, {
        headers: { "content-type": "text/turtle" },
      });
    });
    const result = await requestAccess({
      fetch: session as typeof fetch,
      webId: ME,
      target: TARGET,
      modes: ["read"],
      owner,
      publicFetch: publicFetch as typeof fetch,
    });
    // A Location outside the inbox is not reported.
    expect(result).toEqual({ inbox, url: null });
    expect(session).not.toHaveBeenCalled();
    expect(publicFetch).toHaveBeenCalledTimes(2);
  });

  it("refuses a foreign inbox that isn't on the public web", async () => {
    const pod = buildPod();
    const publicFetch = vi.fn(async () => new Response(null, { status: 201 }));
    expect(
      await code(
        requestAccess(
          options(pod, {
            inbox: "https://localhost/inbox/",
            publicFetch: publicFetch as typeof fetch,
          }),
        ),
      ),
    ).toBe("no-inbox");
    expect(publicFetch).not.toHaveBeenCalled();
  });

  it.each([
    ["an agent-class requester", { webId: "http://xmlns.com/foaf/0.1/Agent" }],
    ["a malformed requester", { webId: "me" }],
    ["a target with a fragment", { target: `${TARGET}#it` }],
    ["a target with a query", { target: `${TARGET}?v=1` }],
    ["a non-web target", { target: "file:///etc/passwd" }],
    ["an unknown mode", { modes: ["control"] as never }],
    ["an append-only request", { modes: ["append"] as const }],
    ["no modes", { modes: [] }],
    ["an over-long message", { message: "x".repeat(MAX_REQUEST_TEXT + 1) }],
  ] as const)("refuses %s as invalid before any request", async (_name, extra) => {
    const pod = buildPod();
    expect(await code(requestAccess(options(pod, extra)))).toBe("invalid");
    expect(pod.log).toEqual([]);
  });

  it("omits blank text", async () => {
    const pod = buildPod();
    const posted = acceptPosts(pod);
    await requestAccess(options(pod, { purpose: "  ", message: "", modes: ["read", "append"] }));
    expect(posted[0]?.body).not.toContain("description");
    expect(posted[0]?.body).not.toContain("hasPurpose");
  });

  it.each([
    [401, "forbidden"],
    [403, "forbidden"],
    [500, "failed"],
  ])("reports an inbox answering %i as %s", async (status, expected) => {
    const pod = buildPod();
    pod.intercept = (method) => (method === "POST" ? new Response(null, { status }) : undefined);
    expect(await code(requestAccess(options(pod)))).toBe(expected);
  });

  it("reports a delivery that never reached the inbox, and ignores an unusable Location", async () => {
    const pod = buildPod();
    pod.intercept = (method) => {
      if (method === "POST") throw new Error("offline");
      return undefined;
    };
    expect(await code(requestAccess(options(pod)))).toBe("failed");
    const bad = buildPod();
    acceptPosts(bad, () => "http://[");
    expect(await requestAccess(options(bad))).toEqual({ inbox: INBOX, url: null });
  });

  it("rethrows an abort rather than reporting it as a refusal", async () => {
    for (const failAt of ["HEAD", "GET", "POST"]) {
      const pod = buildPod();
      const controller = new AbortController();
      const fetchFn: typeof fetch = async (input, init) => {
        if ((init?.method ?? "GET") === failAt) {
          controller.abort();
          throw new Error("aborted");
        }
        return pod.fetch(input, init);
      };
      await expect(
        requestAccess({
          ...options(pod, failAt === "HEAD" ? { owner: undefined } : {}),
          fetch: fetchFn,
          signal: controller.signal,
        }),
      ).rejects.toMatchObject({ name: "AbortError" });
    }
  });

  it("keeps the session on the target's origin", async () => {
    const inner = vi.fn(async () => new Response(null));
    const guarded = originOnly(inner as typeof fetch, POD);
    await expect(guarded("https://elsewhere.example/")).rejects.toThrow("target's origin");
    await guarded(new Request(TARGET));
    expect(inner).toHaveBeenCalledOnce();
  });
});
