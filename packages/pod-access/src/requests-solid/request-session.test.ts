// AUTHORED-BY Claude Opus 5.5
// request() with a requester session: credentials only inside the target's described storage.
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
  type RequestMode,
  type RequestResult,
  request,
} from "./index.js";
import { originOnly } from "./request.js";

/** One target, asked for with the requester's session: the suite's "Request access" call. */
interface SessionRequest {
  fetch: typeof fetch;
  webId: string;
  target: string;
  modes: readonly RequestMode[];
  owner?: string;
  inbox?: string;
  publicFetch?: typeof fetch;
  purpose?: string;
  message?: string;
  requesterName?: string;
  now?: () => Date;
  signal?: AbortSignal;
}

function requestAccess({
  webId,
  target,
  modes,
  owner,
  purpose,
  message,
  requesterName,
  ...transport
}: SessionRequest): Promise<RequestResult> {
  return request(
    {
      requester: webId,
      targets: [target],
      modes,
      ...(owner !== undefined && { owner }),
      ...(purpose !== undefined && { purpose }),
      ...(message !== undefined && { message }),
      ...(requesterName !== undefined && { requesterName }),
    },
    transport,
  );
}

const ME = "https://reader.example/profile/card#me";
const TARGET = `${POD}docs/report.ttl`;
const NOW = new Date("2026-12-01T10:00:00.000Z");
const STORAGE_DESCRIPTION = "http://www.w3.org/ns/solid/terms#storageDescription";

const PIM_STORAGE = '<http://www.w3.org/ns/pim/space#Storage>; rel="type"';

/**
 * A server that describes its storage: every HEAD links the storage description, the pod root is
 * typed pim:Storage, and the description names the owner (unless the stub already serves one).
 */
function described(fetchFn: typeof fetch, root = POD, owner = OWNER): typeof fetch {
  const description = `${new URL("/", root).href}.well-known/solid`;
  return async (input, init) => {
    const url = new Request(input).url;
    const response = await fetchFn(input, init);
    if (url === description && response.status === 404)
      return new Response(`${PREFIXES}<${root}> solid:owner <${owner}> .`, {
        headers: { "content-type": "text/turtle" },
      });
    if ((init?.method ?? "GET") !== "HEAD") return response;
    const headers = new Headers(response.headers);
    headers.append("link", `<${description}>; rel="${STORAGE_DESCRIPTION}"`);
    if (url === root) headers.append("link", PIM_STORAGE);
    return new Response(null, { status: response.status, headers });
  };
}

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

function options(pod: PodStub, extra: Partial<SessionRequest> = {}): SessionRequest {
  return {
    fetch: described(pod.fetch),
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

describe("request() with a session", () => {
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
      declaredDataTypes: [],
      targets: [TARGET],
      resources: [TARGET],
      modesByTarget: { [TARGET]: ["read"] },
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
    // Approving would share that one document (sst-c88c); denying shares nothing.
    const preview = await previewDecision({ id: `${INBOX}posted-1.ttl` }, { approve: true }, owner);
    expect(preview.targets).toEqual([
      { url: TARGET, role: "editor", modes: ["append", "read", "write"], dataTypes: [TARGET] },
    ]);
    const acl = pod.body(`${TARGET}.acl`);
    const denied = await decide({ id: `${INBOX}posted-1.ttl` }, { approve: false }, owner);
    expect(denied.status).toBe("denied");
    expect(pod.body(`${TARGET}.acl`)).toBe(acl);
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
    expect(result).toEqual({ inbox: INBOX });
    expect(posted).toHaveLength(1);
    expect(pod.log.every(({ url }) => url.startsWith(POD))).toBe(true);
  });

  it("refuses with no-inbox when discovery can't name an owner", async () => {
    // No storage description link.
    const pod = buildPod();
    expect(await code(requestAccess(options(pod, { owner: undefined, fetch: pod.fetch })))).toBe(
      "no-inbox",
    );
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
    pod.intercept = (method, url) =>
      method === "GET" && url === `${POD}profile/card`
        ? new Response("down", { status: 500 })
        : undefined;
    const error = await requestAccess(options(pod)).catch((cause: unknown) => cause);
    expect(error).toMatchObject({ code: "no-inbox", message: "The owner's profile can't be read" });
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
    expect(result).toEqual({ inbox });
    // The session only ever read storage discovery on the target's origin.
    for (const [input, init] of session.mock.calls as unknown as [string, RequestInit][]) {
      expect(input.startsWith(POD)).toBe(true);
      expect(init.method ?? "GET").not.toBe("POST");
    }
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
    ["a non-web owner", { owner: "urn:example:owner" }],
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
    expect(await requestAccess(options(bad))).toEqual({ inbox: INBOX });
  });

  it("rethrows an abort rather than reporting it as a refusal", async () => {
    for (const failAt of ["HEAD", "GET", "POST"]) {
      const pod = buildPod();
      const controller = new AbortController();
      const fetchFn: typeof fetch = described(async (input, init) => {
        if ((init?.method ?? "GET") === failAt) {
          controller.abort();
          throw new Error("aborted");
        }
        return pod.fetch(input, init);
      });
      await expect(
        requestAccess({
          ...options(pod, failAt === "HEAD" ? { owner: undefined } : {}),
          fetch: fetchFn,
          signal: controller.signal,
        }),
      ).rejects.toMatchObject({ name: "AbortError" });
    }
  });

  it("never sends the session to another pod on the same origin", async () => {
    // A multi-pod server: the owner's profile, inside their pod, names the requester's own pod.
    const Host = "https://host.example/";
    const mallory = `${Host}mallory/`;
    const owner = `${mallory}profile/card#me`;
    const aliceInbox = `${Host}alice/inbox/`;
    const session = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new Request(input).url.split("#")[0];
      if (init?.method === "POST") return new Response(null, { status: 201 });
      if (url === `${mallory}profile/card`)
        return new Response(`${PREFIXES}<${owner}> ldp:inbox <${aliceInbox}> .`, {
          headers: { "content-type": "text/turtle" },
        });
      return new Response(null, { status: url.endsWith("/solid") ? 404 : 200 });
    });
    const base = {
      fetch: described(session as typeof fetch, mallory, owner),
      webId: ME,
      target: `${mallory}secret.ttl`,
      modes: ["read"] as const,
    };
    expect(await code(requestAccess(base))).toBe("no-inbox");
    expect(session.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
    // With a credential-free transport, only that transport carries the request.
    const publicFetch = vi.fn(async () => new Response(null, { status: 201 }));
    expect(await requestAccess({ ...base, publicFetch: publicFetch as typeof fetch })).toEqual({
      inbox: aliceInbox,
    });
    expect(publicFetch).toHaveBeenCalledWith(
      aliceInbox,
      expect.objectContaining({ method: "POST", credentials: "omit" }),
    );
    expect(session.mock.calls.some(([, init]) => init?.method === "POST")).toBe(false);
  });

  it("trusts no storage when the server only implies its origin is the root", async () => {
    const pod = buildPod();
    acceptPosts(pod);
    // A description link but no pim:Storage anywhere: the root is only assumed.
    const fetchFn: typeof fetch = async (input, init) => {
      const url = new Request(input).url;
      if (url === `${POD}.well-known/solid`)
        return new Response(`${PREFIXES}<${POD}> solid:owner <${OWNER}> .`, {
          headers: { "content-type": "text/turtle" },
        });
      const response = await pod.fetch(input, init);
      if (init?.method !== "HEAD") return response;
      const headers = new Headers(response.headers);
      headers.append("link", `<${POD}.well-known/solid>; rel="${STORAGE_DESCRIPTION}"`);
      return new Response(null, { status: response.status, headers });
    };
    expect(await code(requestAccess(options(pod, { fetch: fetchFn })))).toBe("no-inbox");
    expect(writes(pod)).toEqual([]);
  });

  it("uses the session only when every target is inside the one described storage", async () => {
    const pod = buildPod();
    pod.delete(`${INBOX}request-1.ttl`);
    const posted = acceptPosts(pod);
    const fetchFn = described(pod.fetch);
    // Data types plus targets inside the storage: the session discovers the owner and posts.
    const Class = "https://schema.example/vocab#Report";
    expect(
      await request(
        {
          requester: ME,
          dataTypes: [Class],
          targets: [TARGET, `${POD}docs/other.ttl`],
          modes: ["read"],
          expiresAt: new Date("2027-01-01T00:00:00.000Z"),
        },
        { fetch: fetchFn, now: () => NOW },
      ),
    ).toEqual({ inbox: INBOX, url: `${INBOX}posted-1.ttl` });
    const [entry] = await listRequests({ fetch: pod.fetch, webId: OWNER, storage: POD });
    expect(entry).toMatchObject({
      requester: ME,
      dataTypes: [Class],
      declaredDataTypes: [Class],
      targets: [TARGET, `${POD}docs/other.ttl`],
      modesByTarget: { [Class]: ["read"], [TARGET]: ["read"], [`${POD}docs/other.ttl`]: ["read"] },
      modes: ["read"],
      expiresAt: "2027-01-01T00:00:00.000Z",
    });
    // One target elsewhere: neither the described owner nor the session is trusted.
    const spread = {
      requester: ME,
      targets: [TARGET, "https://elsewhere.example/doc"],
      modes: ["read"] as const,
    };
    expect(await code(request(spread, { fetch: fetchFn }))).toBe("no-inbox");
    expect(await code(request({ ...spread, owner: OWNER }, { fetch: fetchFn }))).toBe("no-inbox");
    expect(posted).toHaveLength(1);
  });

  it("uses the session for a discovered inbox only when the storage names that owner", async () => {
    // A third party's profile names an inbox inside the target's storage.
    const pod = buildPod();
    pod.delete(`${INBOX}request-1.ttl`);
    const posted = acceptPosts(pod);
    const session = vi.fn(described(pod.fetch));
    const mallory = "https://evil.example/profile#me";
    const profile = `${PREFIXES}<${mallory}> ldp:inbox <${INBOX}> .`;
    const publicFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(init).toMatchObject({ credentials: "omit", redirect: "error" });
      if (String(input) === mallory)
        return new Response(profile, { headers: { "content-type": "text/turtle" } });
      return pod.fetch(input, init);
    });
    const base = options(pod, { fetch: session as typeof fetch, owner: mallory });
    // Without a credential-free transport the foreign profile isn't read at all.
    expect(await code(requestAccess(base))).toBe("no-inbox");
    expect(posted).toEqual([]);
    // With one, the POST into the storage carries no credentials.
    expect(await requestAccess({ ...base, publicFetch: publicFetch as typeof fetch })).toEqual({
      inbox: INBOX,
      url: `${INBOX}posted-1.ttl`,
    });
    expect(posted).toHaveLength(1);
    expect(publicFetch).toHaveBeenCalledWith(
      INBOX,
      expect.objectContaining({ method: "POST", credentials: "omit" }),
    );
    // An owner inside the storage that its description doesn't name: the session reads nothing.
    const other = `${POD}profile/other#me`;
    pod.seed(`${POD}profile/other`, `${PREFIXES}<${other}> ldp:inbox <${INBOX}> .`);
    session.mockClear();
    expect(await code(requestAccess({ ...base, owner: other }))).toBe("no-inbox");
    for (const [input, init] of session.mock.calls as unknown as [string, RequestInit][]) {
      expect(String(input)).not.toContain("profile/");
      expect(init?.method ?? "GET").not.toBe("POST");
    }
    expect(session.mock.calls.length).toBeGreaterThan(0);
    // A caller-supplied inbox is trusted as given: the session posts it inside the storage.
    session.mockClear();
    expect(await requestAccess({ ...base, inbox: INBOX })).toMatchObject({ inbox: INBOX });
    expect(session.mock.calls.some(([, init]) => init?.method === "POST")).toBe(true);
  });

  it("never sends the session to a second pod on the same origin", async () => {
    const Host = "https://host.example/";
    const alice = `${Host}alice/`;
    const owner = `${alice}profile/card#me`;
    const session = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new Request(input).url.split("#")[0];
      if (init?.method === "POST") return new Response(null, { status: 201 });
      if (url === `${alice}profile/card`)
        return new Response(`${PREFIXES}<${owner}> ldp:inbox <${alice}inbox/> .`, {
          headers: { "content-type": "text/turtle" },
        });
      return new Response(null, { status: url.endsWith("/solid") ? 404 : 200 });
    });
    const spread = {
      requester: ME,
      targets: [`${alice}notes.ttl`, `${Host}bob/secret.ttl`],
      modes: ["read"] as const,
    };
    const fetchFn = described(session as typeof fetch, alice, owner);
    expect(await code(request(spread, { fetch: fetchFn }))).toBe("no-inbox");
    expect(await code(request({ ...spread, owner }, { fetch: fetchFn }))).toBe("no-inbox");
    expect(session).toHaveBeenCalled();
    for (const [input, init] of session.mock.calls as unknown as [string, RequestInit][]) {
      const url = new Request(input).url;
      expect(url.startsWith(alice) || url === `${Host}.well-known/solid`).toBe(true);
      expect(url).not.toContain("profile");
      expect(init?.method ?? "GET").not.toBe("POST");
    }
  });

  it("refuses a redirect on the session path", async () => {
    // The owner's profile redirects: nothing is followed or written.
    const pod = buildPod();
    acceptPosts(pod);
    const accept = pod.intercept;
    pod.intercept = (method, url, init) =>
      method === "GET" && url === `${POD}profile/card`
        ? new Response(null, { status: 302, headers: { location: "https://evil.example/p" } })
        : accept?.(method, url, init);
    const error = await requestAccess(options(pod)).catch((cause: unknown) => cause);
    expect(error).toMatchObject({ code: "no-inbox", message: "The owner's profile can't be read" });
    expect(writes(pod)).toEqual([]);
    // The inbox redirects its POST: delivery fails, and the redirect is never followed.
    const inbox = buildPod();
    const seen: string[] = [];
    inbox.intercept = (method, url, init) => {
      seen.push(`${method} ${url}`);
      expect(init?.redirect).toBe("error");
      return method === "POST"
        ? new Response(null, { status: 307, headers: { location: "https://evil.example/in/" } })
        : undefined;
    };
    expect(await code(requestAccess(options(inbox)))).toBe("failed");
    expect(seen.filter((line) => line.includes("evil.example"))).toEqual([]);
  });

  it("refuses a described owner that isn't a usable web address", async () => {
    const pod = buildPod();
    acceptPosts(pod);
    const fetchFn = described(pod.fetch, POD, "https:///profile#me");
    expect(await code(requestAccess(options(pod, { fetch: fetchFn, owner: undefined })))).toBe(
      "no-inbox",
    );
    expect(writes(pod)).toEqual([]);
  });

  it("keeps the session on the target's origin", async () => {
    const inner = vi.fn(async () => new Response(null));
    const guarded = originOnly(inner as typeof fetch, POD);
    await expect(guarded("https://elsewhere.example/")).rejects.toThrow("target's origin");
    await guarded(new Request(TARGET));
    expect(inner).toHaveBeenCalledOnce();
  });
});
