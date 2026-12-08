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
  decide,
  listRequests,
  MAX_PURPOSE_LENGTH,
  MAX_REQUEST_TARGETS,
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
    // An inbox without a trailing slash still scopes its children.
    const p = posting(() => `${POD}inbox/x`);
    expect(await request(base, { ...p.options, inbox: `${POD}inbox` })).toEqual({
      inbox: `${POD}inbox`,
      url: `${POD}inbox/x`,
    });
  });

  it("keeps a text purpose as DPV metadata and caps it (L3)", async () => {
    const p = posting();
    await request({ ...base, purpose: "Back up my contacts", expiresAt: undefined }, p.options);
    const [listed] = await listRequests(listOptions(p.pod));
    expect(listed).toMatchObject({ purpose: "Back up my contacts" });
    expect(listed).not.toHaveProperty("expiresAt");
    for (const purpose of ["x".repeat(MAX_PURPOSE_LENGTH + 1), "  "])
      await expect(request({ ...base, purpose }, p.options)).rejects.toBeInstanceOf(RangeError);
    await expect(
      request({ ...base, requesterName: "n".repeat(MAX_PURPOSE_LENGTH + 1) }, p.options),
    ).rejects.toBeInstanceOf(RangeError);
    expect(p.posts).toHaveLength(1);
  });

  it("requests exact targets without data classes", async () => {
    const p = posting();
    const target = `${POD}docs/report.ttl`;
    await request(
      { owner: OWNER, requester: REQUESTER, targets: [target, target], modes: ["read", "write"] },
      p.options,
    );
    const [listed] = await listRequests(listOptions(p.pod));
    expect(listed).toMatchObject({ dataTypes: [target], modes: ["read", "write"] });
  });

  it("validates the request before any I/O", async () => {
    const p = posting();
    const cases: [Partial<SolidAccessRequest>, ErrorConstructor | RangeErrorConstructor][] = [
      [{ dataTypes: [] }, RangeError],
      [
        { dataTypes: Array.from({ length: MAX_REQUEST_TARGETS + 1 }, (_, i) => `${POD}c/${i}`) },
        RangeError,
      ],
      [{ modes: [] }, TypeError],
      [{ modes: ["control" as never] }, TypeError],
      [{ expiresAt: new Date("2020-01-01T00:00:00Z") }, RangeError],
      [{ expiresAt: new Date("nope") }, TypeError],
      [{ expiresAt: "2030" as never }, TypeError],
      [{ dataTypes: ["https://pod-access.invalid/request/self"] }, TypeError],
      [{ dataTypes: ["not a url"] }, TypeError],
      [{ requester: "http://xmlns.com/foaf/0.1/Agent" }, TypeError],
      [{ owner: "http://pod.example/profile/card#me" }, TypeError],
      [{ owner: "https://localhost/profile#me" }, TypeError],
    ];
    for (const [change, type] of cases)
      await expect(request({ ...base, ...change }, p.options)).rejects.toBeInstanceOf(type);
    expect(p.pod.log).toEqual([]);
    await expect(requestTurtle({ ...base, dataTypes: undefined }, NOW)).rejects.toBeInstanceOf(
      RangeError,
    );
  });

  it("needs exactly one discoverable inbox and a successful POST", async () => {
    const p = posting();
    p.pod.seed(
      `${POD}profile/card`,
      `<${OWNER}> <http://www.w3.org/ns/ldp#inbox> <${INBOX}>, <${POD}other/>.`,
    );
    await expect(request(base, p.options)).rejects.toThrow("single inbox");
    p.pod.delete(`${POD}profile/card`);
    await expect(request(base, p.options)).rejects.toThrow("single inbox");
    await expect(request(base, { ...p.options, inbox: `${INBOX}#x` })).rejects.toBeInstanceOf(
      TypeError,
    );
    await expect(request(base, { ...p.options, inbox: `${INBOX}?x` })).rejects.toBeInstanceOf(
      TypeError,
    );
    await expect(
      request(base, { ...p.options, inbox: "https://10.0.0.1/inbox/" }),
    ).rejects.toBeInstanceOf(TypeError);
    const refused = posting(undefined, 403);
    await expect(request(base, refused.options)).rejects.toThrow("refused the request (403)");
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
