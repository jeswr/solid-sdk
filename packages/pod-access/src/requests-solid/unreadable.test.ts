// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it } from "vitest";
import {
  buildPod,
  INBOX,
  OWNER,
  POD,
  PREFIXES,
  RECORDS,
  REQUEST,
} from "../../test/requests/fixtures.js";
import type { PodStub } from "../../test/requests/pod-stub.js";
import { denyUnreadable, listRequests, UnsupportedAccessModelError } from "./index.js";

const JUNK = `${INBOX}junk.ttl`;
const opts = (pod: PodStub, extra: Record<string, unknown> = {}) => ({
  fetch: pod.fetch,
  webId: OWNER,
  storage: POD,
  ...extra,
});
const writes = (pod: PodStub, from = 0) =>
  pod.log.slice(from).filter(({ method }) => method !== "GET" && method !== "HEAD");
const ids = async (pod: PodStub, extra: Record<string, unknown> = {}) =>
  (await listRequests(opts(pod, extra))).map((entry) => `${entry.id} ${entry.status}`);

function withJunk(): PodStub {
  const pod = buildPod();
  pod.seed(JUNK, `${PREFIXES}<${JUNK}> foaf:name "not a request" .`);
  return pod;
}

describe("denyUnreadable", () => {
  it("records the owner's denial and later listings leave the item out", async () => {
    const pod = withJunk();
    expect(await ids(pod)).toEqual([`${REQUEST} pending`, `${JUNK} unreadable`]);
    const body = pod.body(JUNK);
    const result = await denyUnreadable({ id: JUNK }, opts(pod, { storage: POD.slice(0, -1) }));
    expect(result.status).toBe("denied");
    expect(result.recordUrl.startsWith(`${RECORDS}unreadable-`)).toBe(true);
    expect(pod.body(result.recordUrl)).toContain(JUNK);
    expect(pod.body(JUNK)).toBe(body);
    expect(await ids(pod)).toEqual([`${REQUEST} pending`]);
    // Idempotent: the same denial is returned again.
    expect(await denyUnreadable({ id: JUNK }, opts(pod))).toEqual(result);
  });

  it("denies a listed member whose document can't be read", async () => {
    const pod = withJunk();
    pod.intercept = (method, url) =>
      method === "GET" && url === JUNK ? new Response("down", { status: 500 }) : undefined;
    await denyUnreadable({ id: JUNK }, opts(pod));
    pod.intercept = undefined;
    expect(await ids(pod)).toEqual([`${REQUEST} pending`]);
  });

  it.each([
    ["a readable request", REQUEST],
    ["a resource outside the inbox", `${POD}docs/report.ttl`],
    ["a resource outside the storage", "https://elsewhere.example/inbox/junk.ttl"],
    ["an inbox access document", `${INBOX}.acl`],
    ["a member that isn't listed", `${INBOX}missing.ttl`],
  ])("refuses %s before any write", async (_name, id) => {
    const pod = withJunk();
    await expect(denyUnreadable({ id }, opts(pod))).rejects.toThrow();
    expect(writes(pod)).toEqual([]);
  });

  it("refuses without an inbox or its listing", async () => {
    const noInbox = withJunk();
    noInbox.seed(`${POD}profile/card`, `${PREFIXES}<${OWNER}> foaf:name "O" .`);
    await expect(denyUnreadable({ id: JUNK }, opts(noInbox))).rejects.toThrow("inbox");
    const missing = withJunk();
    missing.intercept = (method, url) =>
      method === "GET" && url === INBOX ? new Response(null, { status: 404 }) : undefined;
    await expect(denyUnreadable({ id: JUNK }, opts(missing))).rejects.toThrow("not in your inbox");
    expect(writes(noInbox)).toEqual([]);
    expect(writes(missing)).toEqual([]);
  });

  it("refuses an unknown access model", async () => {
    const pod = withJunk();
    pod.intercept = (method, url) =>
      method === "HEAD" && url === POD ? new Response(null, { status: 200 }) : undefined;
    await expect(denyUnreadable({ id: JUNK }, opts(pod))).rejects.toBeInstanceOf(
      UnsupportedAccessModelError,
    );
    expect(writes(pod)).toEqual([]);
  });

  it("refuses when the record slot holds something other than this denial", async () => {
    const pod = withJunk();
    pod.intercept = (method, url) => {
      if (!url.startsWith(`${RECORDS}unreadable-`)) return undefined;
      if (method === "PUT") return new Response(null, { status: 412 });
      if (method === "GET") return new Response(null, { status: 404 });
      return undefined;
    };
    await expect(denyUnreadable({ id: JUNK }, opts(pod))).rejects.toThrow("recorded differently");
  });

  it("propagates an abort while reading the member", async () => {
    const pod = withJunk();
    const controller = new AbortController();
    pod.intercept = (method, url) => {
      if (method === "GET" && url === JUNK) {
        controller.abort();
        throw new Error("aborted");
      }
      return undefined;
    };
    await expect(
      denyUnreadable({ id: JUNK }, opts(pod, { signal: controller.signal })),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("keeps denied items listed when the records can't be checked", async () => {
    const pod = withJunk();
    await denyUnreadable({ id: JUNK }, opts(pod));
    pod.intercept = (method, url) =>
      url === RECORDS && method === "HEAD" ? new Response(null, { status: 500 }) : undefined;
    expect(await ids(pod)).toContain(`${JUNK} unreadable`);
    pod.intercept = (method, url) =>
      method === "GET" && url.startsWith(`${RECORDS}unreadable-`)
        ? new Response("down", { status: 500 })
        : undefined;
    expect(await ids(pod)).toContain(`${JUNK} unreadable`);
  });

  it("propagates an abort while checking denials", async () => {
    for (const failing of ["folder", "record"]) {
      const pod = withJunk();
      await denyUnreadable({ id: JUNK }, opts(pod));
      const controller = new AbortController();
      pod.intercept = (method, url) => {
        const hit =
          failing === "folder"
            ? url === RECORDS && method === "HEAD"
            : method === "GET" && url.startsWith(`${RECORDS}unreadable-`);
        if (!hit) return undefined;
        controller.abort();
        throw new Error("aborted");
      };
      await expect(ids(pod, { signal: controller.signal })).rejects.toMatchObject({
        name: "AbortError",
      });
    }
  });
});
