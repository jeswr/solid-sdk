// AUTHORED-BY Claude Opus 5.5
// SDK-APP-06 request(): post to the owner's inbox, read back by listRequests, decided by decide().
import { describe, expect, it, vi } from "vitest";
import {
  buildPod,
  CONTACTS_CLASS,
  INBOX,
  OWNER,
  POD,
  REQUESTER,
} from "../../test/requests/fixtures.js";
import type { PodStub } from "../../test/requests/pod-stub.js";
import {
  AccessRequestError,
  decide,
  listRequests,
  MAX_PURPOSE_LENGTH,
  MAX_REQUEST_TARGETS,
  MAX_REQUEST_TEXT,
  request,
  requestTurtle,
  type SolidAccessRequest,
} from "./index.js";

const NOW = new Date("2026-11-01T12:00:00.000Z");
const SERVICE = "https://w3id.org/dpv#ServiceProvision";
const base: SolidAccessRequest = {
  owner: OWNER,
  requester: REQUESTER,
  requesterName: "Reader",
  dataTypes: [CONTACTS_CLASS],
  modes: ["read"],
  purpose: SERVICE,
  expiresAt: new Date("2027-01-01T00:00:00.000Z"),
};

/** A pod whose inbox accepts POSTs, answering with `location` (default: the stored child). */
function posting(location?: (stored: string) => string | null, status = 201) {
  const pod = buildPod();
  pod.delete(`${INBOX}request-1.ttl`);
  const posts: { url: string; init: RequestInit }[] = [];
  pod.intercept = (method, url, init) => {
    if (method !== "POST") return undefined;
    posts.push({ url, init: init as RequestInit });
    const stored = `${INBOX}posted-${posts.length}.ttl`;
    if (status === 201) pod.seed(stored, String(init?.body));
    const value = location ? location(stored) : "posted-1.ttl";
    return new Response(null, {
      status,
      headers: value === null ? {} : { location: value },
    });
  };
  const publicFetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) =>
    pod.fetch(input, init),
  ) as unknown as typeof fetch;
  return { pod, posts, publicFetch, options: { publicFetch, now: () => NOW } };
}
async function code(promise: Promise<unknown>): Promise<string> {
  const error = await promise.then(
    () => undefined,
    (cause: unknown) => cause,
  );
  expect(error).toBeInstanceOf(AccessRequestError);
  return (error as AccessRequestError).code;
}
function listOptions(pod: PodStub) {
  return {
    fetch: pod.fetch,
    webId: OWNER,
    storage: POD,
    now: () => NOW,
    publicFetch: vi.fn(async () => new Response(null, { status: 404 })) as typeof fetch,
  };
}

describe("request()", () => {
  it("posts an as:Offer the owner lists and can approve", async () => {
    const p = posting();
    const result = await request(base, p.options);
    expect(result).toEqual({ inbox: INBOX, url: `${INBOX}posted-1.ttl` });
    // Profile and inbox were reached only without credentials and without redirects.
    for (const [, init] of (p.publicFetch as unknown as ReturnType<typeof vi.fn>).mock.calls)
      expect(init).toMatchObject({ credentials: "omit", redirect: "error" });
    const body = String(p.posts[0]?.init.body);
    expect(new Headers(p.posts[0]?.init.headers).get("content-type")).toBe("text/turtle");
    expect(body).not.toContain("pod-access.invalid");
    expect(body).toContain("<>");
    const [listed] = await listRequests(listOptions(p.pod));
    expect(listed).toMatchObject({
      id: `${INBOX}posted-1.ttl`,
      status: "pending",
      requester: REQUESTER,
      requesterName: "Reader",
      dataTypes: [CONTACTS_CLASS],
      declaredDataTypes: [CONTACTS_CLASS],
      targets: [],
      modesByTarget: { [CONTACTS_CLASS]: ["read"] },
      modes: ["read"],
      purpose: SERVICE,
      expiresAt: "2027-01-01T00:00:00.000Z",
      created: "2026-11-01T12:00:00.000Z",
    });
    const decided = await decide(
      listed as NonNullable<typeof listed>,
      { approve: true, role: "viewer" },
      listOptions(p.pod),
    );
    expect(decided).toMatchObject({ status: "approved" });
  });

  it("returns the Location only when it is inside the inbox (L3)", async () => {
    for (const [location, url] of [
      [() => "https://evil.example/x", undefined],
      [() => INBOX, undefined],
      [() => `${POD}inbox`, undefined],
      [() => `${INBOX}?x`, undefined],
      [() => `${INBOX}#x`, undefined],
      [() => `${POD}elsewhere/x`, undefined],
      [() => "http://[", undefined],
      [() => "javascript:alert(1)", undefined],
      [() => null, undefined],
      [(stored: string) => stored, `${INBOX}posted-1.ttl`],
    ] as const) {
      const p = posting(location);
      expect(await request(base, { ...p.options, inbox: INBOX })).toEqual({
        inbox: INBOX,
        ...(url && { url }),
      });
    }
    // An inbox must be a container: one without a trailing slash is refused before any I/O.
    const p = posting(() => `${POD}inbox/x`);
    expect(await code(request(base, { ...p.options, inbox: `${POD}inbox` }))).toBe("no-inbox");
    expect(p.pod.log).toEqual([]);
  });

  it("keeps a text purpose as DPV metadata and caps it (L3)", async () => {
    const p = posting();
    await request({ ...base, purpose: "Back up my contacts", expiresAt: undefined }, p.options);
    const [listed] = await listRequests(listOptions(p.pod));
    expect(listed).toMatchObject({ purpose: "Back up my contacts" });
    expect(listed).not.toHaveProperty("expiresAt");
    for (const change of [
      { purpose: "x".repeat(MAX_PURPOSE_LENGTH + 1) },
      { requesterName: "n".repeat(MAX_PURPOSE_LENGTH + 1) },
      { message: "m".repeat(MAX_REQUEST_TEXT + 1) },
      { purpose: 42 as unknown as string },
    ])
      expect(await code(request({ ...base, ...change }, p.options))).toBe("invalid");
    expect(p.posts).toHaveLength(1);
    // Blank text is left out rather than refused; the rest is trimmed.
    await request(
      { ...base, purpose: "  ", requesterName: " ", message: "  A note \n" },
      { ...p.options, inbox: INBOX },
    );
    expect(p.posts).toHaveLength(2);
    const body = String(p.posts[1]?.init.body);
    expect(body).not.toContain("hasPurpose");
    expect(body).not.toContain("name");
    expect(body).toContain('"A note"');
  });

  it("requests exact targets without data classes", async () => {
    const p = posting();
    const target = `${POD}docs/report.ttl`;
    await request(
      { owner: OWNER, requester: REQUESTER, targets: [target, target], modes: ["read", "write"] },
      p.options,
    );
    const [listed] = await listRequests(listOptions(p.pod));
    expect(listed).toMatchObject({
      dataTypes: [target],
      declaredDataTypes: [],
      targets: [target],
      modes: ["read", "write"],
      modesByTarget: { [target]: ["read", "write"] },
    });
  });

  it("validates the request before any I/O", async () => {
    const p = posting();
    const cases: Partial<SolidAccessRequest>[] = [
      { dataTypes: [] },
      { dataTypes: Array.from({ length: MAX_REQUEST_TARGETS + 1 }, (_, i) => `${POD}c/${i}`) },
      { modes: [] },
      { modes: ["append"] },
      { modes: ["control" as never] },
      { expiresAt: new Date("2020-01-01T00:00:00Z") },
      { expiresAt: new Date("nope") },
      { expiresAt: "2030" as never },
      { dataTypes: ["https://pod-access.invalid/request/self"] },
      { requester: "https://pod-access.invalid/me" },
      { purpose: "https://pod-access.invalid/purpose" },
      { dataTypes: ["not a url"] },
      { targets: [`${POD}docs/report.ttl#it`] },
      { targets: [`${POD}docs/report.ttl?v=1`] },
      { requester: "http://xmlns.com/foaf/0.1/Agent" },
      { owner: "urn:example:owner" },
    ];
    for (const change of cases)
      expect(await code(request({ ...base, ...change }, p.options))).toBe("invalid");
    expect(p.pod.log).toEqual([]);
    expect(await code(requestTurtle({ ...base, dataTypes: undefined }, NOW))).toBe("invalid");
    // An owner the credential-free transport may not reach is refused before any I/O.
    for (const owner of ["http://pod.example/profile/card#me", "https://localhost/profile#me"])
      expect(await code(request({ ...base, owner }, p.options))).toBe("no-inbox");
    expect(p.pod.log).toEqual([]);
    // Without any transport nothing can be reached.
    expect(await code(request(base, { now: () => NOW }))).toBe("no-inbox");
  });

  it("needs exactly one discoverable inbox and a successful POST", async () => {
    const p = posting();
    p.pod.seed(
      `${POD}profile/card`,
      `<${OWNER}> <http://www.w3.org/ns/ldp#inbox> <${INBOX}>, <${POD}other/>.`,
    );
    await expect(request(base, p.options)).rejects.toThrow("no inbox for requests");
    p.pod.delete(`${POD}profile/card`);
    expect(await code(request(base, p.options))).toBe("no-inbox");
    for (const inbox of [`${INBOX}#x`, `${INBOX}?x`, "https://10.0.0.1/inbox/"])
      expect(await code(request(base, { ...p.options, inbox }))).toBe("no-inbox");
    // A profile's inbox that isn't a container is refused, too.
    p.pod.seed(
      `${POD}profile/card`,
      `<${OWNER}> <http://www.w3.org/ns/ldp#inbox> <${INBOX}x.ttl>.`,
    );
    expect(await code(request(base, p.options))).toBe("no-inbox");
    expect(p.posts).toHaveLength(0);
    expect(await code(request(base, posting(undefined, 403).options))).toBe("forbidden");
    expect(await code(request(base, posting(undefined, 500).options))).toBe("failed");
  });

  it("writes each target in its normalised form, the one the scope checks see", async () => {
    const body = await requestTurtle(
      {
        ...base,
        dataTypes: undefined,
        targets: [`${POD}alice/../docs/report.ttl`, "https://POD.example/docs/%2e%2e/x.ttl"],
      },
      NOW,
    );
    expect(body).toContain(`<${POD}docs/report.ttl>`);
    expect(body).toContain(`<${POD}x.ttl>`);
    expect(body).not.toContain("..");
    expect(body).not.toMatch(/POD\.example|%2e/);
  });

  it("uses the clock by default", async () => {
    const p = posting();
    await request(
      { ...base, expiresAt: new Date(Date.now() + 86_400_000) },
      {
        publicFetch: p.publicFetch,
      },
    );
    expect(p.posts).toHaveLength(1);
  });
});
