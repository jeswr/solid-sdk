// AUTHORED-BY Claude Opus 5.6
// Denying where nothing can be approved: the request must not wait for good.
import { describe, expect, it, vi } from "vitest";
import {
  buildPod,
  INBOX,
  OWNER,
  POD,
  PREFIXES,
  RECORDS,
  REQUEST,
  rootAclTurtle,
} from "../../test/requests/fixtures.js";
import type { PodStub } from "../../test/requests/pod-stub.js";
import { type DecideOptions, decide, deny, denyUnreadable, listRequests } from "./index.js";

const JUNK = `${INBOX}junk.ttl`;
const opts = (pod: PodStub, extra: Partial<DecideOptions> = {}): DecideOptions => ({
  fetch: pod.fetch,
  webId: OWNER,
  storage: POD,
  ...extra,
});
const writes = (pod: PodStub) =>
  pod.log.filter(({ method }) => method !== "GET" && method !== "HEAD");
const DELETED = [{ method: "DELETE", url: REQUEST }];

/** A server whose rules can't be recognised: `accessModel` says so, and nothing can be approved. */
const unknownModel = (pod: PodStub) => {
  pod.intercept = (method, url) =>
    method === "HEAD" && url === POD ? new Response(null, { status: 200 }) : undefined;
  return pod;
};
/** The records folder is open to somebody else. */
function sharedRecords() {
  const pod = buildPod();
  pod.seed(RECORDS, "");
  pod.seed(
    `${RECORDS}.acl`,
    `${rootAclTurtle().replaceAll(`<${POD}>`, `<${RECORDS}>`)}
<#all> a acl:Authorization; acl:agentClass foaf:Agent; acl:accessTo <${RECORDS}>; acl:default <${RECORDS}>; acl:mode acl:Read .`,
  );
  return pod;
}

describe("deny", () => {
  it("records a denial, like decide(), where records can be kept", async () => {
    const pod = buildPod();
    const result = await deny({ id: REQUEST }, opts(pod));
    expect(result).toMatchObject({ status: "denied", notified: false, expiryEnforced: false });
    expect(pod.has(result.receiptUrl as string)).toBe(true);
    expect(pod.has(REQUEST)).toBe(true);
    expect((await listRequests(opts(pod)))[0]?.status).toBe("denied");
  });

  it.each([
    ["rules it can't recognise", () => unknownModel(buildPod())],
    ["a records folder that is shared", sharedRecords],
  ])("deletes the request on a storage with %s, changing nobody's access", async (_, make) => {
    const pod = make();
    await expect(decide({ id: REQUEST }, { approve: true }, opts(pod))).rejects.toThrow();
    await expect(decide({ id: REQUEST }, { approve: false }, opts(pod))).rejects.toThrow();
    expect(writes(pod)).toEqual([]);
    expect(await deny({ id: REQUEST }, opts(pod, { storage: POD.slice(0, -1) }))).toEqual({
      status: "denied",
      notified: false,
      expiryEnforced: false,
    });
    expect(writes(pod)).toEqual(DELETED);
    expect(await listRequests(opts(pod))).toEqual([]);
  });

  it("tells the person who asked, as any denial does", async () => {
    const pod = unknownModel(buildPod());
    const inbox = "https://app.example/inbox/";
    const publicFetch = vi.fn<typeof fetch>(async (_, init) =>
      init?.method === "POST"
        ? new Response(null, { status: 201 })
        : new Response(
            `<https://app.example/agents/reader#it> <http://www.w3.org/ns/ldp#inbox> <${inbox}>.`,
            {
              headers: { "content-type": "text/turtle" },
            },
          ),
    );
    expect(await deny({ id: REQUEST }, opts(pod, { publicFetch }))).toMatchObject({
      notified: true,
    });
    expect(publicFetch.mock.calls.at(-1)?.[0]).toBe(inbox);
  });

  it("keeps a request whose server is only down, or that changed meanwhile", async () => {
    for (const status of [500, 503]) {
      const down = buildPod();
      down.intercept = (_, url) => (url === POD ? new Response(null, { status }) : undefined);
      await expect(deny({ id: REQUEST }, opts(down))).rejects.toThrow();
      expect(down.has(REQUEST)).toBe(true);
    }
    const changed = unknownModel(buildPod());
    const model = changed.intercept;
    changed.intercept = (method, url) =>
      method === "DELETE" ? new Response(null, { status: 412 }) : model?.(method, url);
    await expect(deny({ id: REQUEST }, opts(changed))).rejects.toMatchObject({
      name: "RequestConflictError",
    });
    const broken = unknownModel(buildPod());
    broken.intercept = (method, url) =>
      method === "DELETE" ? new Response(null, { status: 500 }) : model?.(method, url);
    await expect(deny({ id: REQUEST }, opts(broken))).rejects.toThrow("(500)");
  });

  it("counts a request somebody else just deleted as denied", async () => {
    for (const status of [404, 410]) {
      const pod = unknownModel(buildPod());
      const model = pod.intercept;
      pod.intercept = (method, url) =>
        method === "DELETE" ? new Response(null, { status }) : model?.(method, url);
      expect((await deny({ id: REQUEST }, opts(pod))).status).toBe("denied");
    }
  });

  it("deletes only a listed request in this storage's inbox that has a version", async () => {
    const pod = unknownModel(buildPod());
    for (const id of ["https://other.example/x.ttl", `${POD}docs/report.ttl`])
      await expect(deny({ id }, opts(pod))).rejects.toThrow();
    expect(writes(pod)).toEqual([]);
    const model = pod.intercept;
    pod.intercept = (method, url) =>
      method === "GET" && url === REQUEST
        ? new Response(buildPod().body(REQUEST), { headers: { "content-type": "text/turtle" } })
        : model?.(method, url);
    await expect(deny({ id: REQUEST }, opts(pod))).rejects.toThrow();
    expect(writes(pod)).toEqual([]);
  });

  it("clears one that says approving had started only where nothing was ever recorded", async () => {
    const approving = (pod: PodStub) =>
      pod.seed(REQUEST, `${pod.body(REQUEST)} <${REQUEST}> accm:status accm:Approving .`);
    const never = unknownModel(buildPod());
    approving(never);
    expect((await listRequests(opts(never)))[0]?.status).toBe("approving");
    expect((await deny({ id: REQUEST }, opts(never))).status).toBe("denied");
    expect(never.has(REQUEST)).toBe(false);
    const recorded = sharedRecords();
    approving(recorded);
    await expect(deny({ id: REQUEST }, opts(recorded))).rejects.toThrow();
    expect(recorded.has(REQUEST)).toBe(true);
    const denied = unknownModel(buildPod());
    denied.seed(REQUEST, `${denied.body(REQUEST)} <${REQUEST}> accm:status accm:Denied .`);
    await expect(deny({ id: REQUEST }, opts(denied))).rejects.toThrow();
    expect(denied.has(REQUEST)).toBe(true);
  });
});

describe("denyUnreadable where no record can be kept", () => {
  function withJunk() {
    const pod = unknownModel(buildPod());
    pod.seed(JUNK, `${PREFIXES}<${JUNK}> foaf:name "not a request" .`);
    return pod;
  }
  const del = (pod: PodStub) => denyUnreadable({ id: JUNK }, { ...opts(pod), orDelete: true });

  it("deletes the item only when asked to", async () => {
    const pod = withJunk();
    await expect(denyUnreadable({ id: JUNK }, opts(pod))).rejects.toThrow();
    expect(writes(pod)).toEqual([]);
    expect(await del(pod)).toEqual({ status: "denied" });
    expect(writes(pod)).toEqual([{ method: "DELETE", url: JUNK }]);
  });

  it("deletes nothing it couldn't read, that changed, or that is a request", async () => {
    const changed = withJunk();
    const model = changed.intercept;
    changed.intercept = (method, url) =>
      method === "DELETE" ? new Response(null, { status: 412 }) : model?.(method, url);
    await expect(del(changed)).rejects.toMatchObject({ name: "RequestConflictError" });
    for (const status of [500, 404]) {
      const unread = withJunk();
      unread.intercept = (method, url) =>
        method === "GET" && url === JUNK ? new Response(null, { status }) : model?.(method, url);
      await expect(del(unread)).rejects.toThrow();
      expect(unread.has(JUNK)).toBe(true);
    }
    const pod = withJunk();
    await expect(denyUnreadable({ id: REQUEST }, { ...opts(pod), orDelete: true })).rejects.toThrow(
      "review it instead",
    );
    expect(writes(pod)).toEqual([]);
  });

  it("finds an item past the first hundred", async () => {
    const pod = buildPod();
    const many = Array.from({ length: 150 }, (_, i) => `${INBOX}n${i}.ttl`);
    for (const url of many) pod.seed(url, `${PREFIXES}<${url}> foaf:name "x" .`);
    const last = many.at(-1) as string;
    const { recordUrl } = await denyUnreadable({ id: last }, opts(pod));
    expect(pod.body(recordUrl as string)).toContain(last);
  });
});
