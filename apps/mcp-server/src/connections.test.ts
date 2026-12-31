// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.1-Sol
import {
  buildConnectionRecord,
  connectionRecordUrl,
  MCP,
  parseConnectionRecord,
  revokeConnectionRecord,
} from "@jeswr/mcp-connections";
import type {
  AccessPrincipal,
  AuthorizationServerOptions,
  PodSessionProvider,
} from "@jeswr/mcp-oauth";
import { ownerOnlyWacAcl } from "@jeswr/pkg-memory";
import { ownerPolicy, writeAcp } from "@jeswr/pod-access";
import { serialize } from "@jeswr/rdf-serialize";
import { afterEach, describe, expect, it, vi } from "vitest";
import { connectionPod, ROOT, WEBID } from "../test/connection-pod.js";
import { createConnectionGate, provenanceId } from "./connections.js";

const RESOURCE = "https://mcp.example/mcp";
const ORIGIN = "https://mcp.example";
const principal: AccessPrincipal = {
  grantId: "verified-grant",
  sessionId: "session",
  webId: WEBID,
  clientId: "opaque",
  resource: RESOURCE,
  scope: "mcp",
};
const at = Date.parse("2026-11-11T23:55:00Z") / 1000;
const recordData = () => ({
  resource: RESOURCE,
  client: provenanceId(principal.clientId, ORIGIN),
  created: new Date(at * 1000),
  expiresAt: new Date((at + 86400) * 1000),
  access: `${MCP}ReadOnly` as const,
  personalDataMode: `${MCP}OwnerPolicy` as const,
});
async function fixture() {
  let now = at;
  const pod = connectionPod();
  const url = await connectionRecordUrl(ROOT, RESOURCE, principal.grantId);
  const original = buildConnectionRecord(url, recordData());
  await setRules(pod, new URL(".", url).href, WEBID);
  await pod.fetch(url, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: original,
  });
  const fetcher = vi.fn<typeof fetch>(pod.fetch);
  const sessions: PodSessionProvider = {
    begin: vi.fn(),
    complete: vi.fn(),
    fetchFor: vi.fn(async () => fetcher),
    revoke: vi.fn(),
  };
  const gate = createConnectionGate({
    resource: RESOURCE,
    origin: ORIGIN,
    sessions,
    upstreamFetch: pod.fetch,
    now: () => now,
  });
  return {
    pod,
    url,
    original,
    sessions,
    fetcher,
    gate,
    nextDay: () => {
      now += 86400;
    },
  };
}
function consent() {
  const grant = {
    id: "new-grant",
    clientId: "opaque",
    session: { id: "session", webId: WEBID },
    resource: RESOURCE,
    scope: "mcp",
    expiresAt: at + 86400,
    revoked: false,
    refreshAllowed: true,
  };
  const event: Parameters<NonNullable<AuthorizationServerOptions["grantCreated"]>>[0] = {
    grant,
    client: {
      client_id: "opaque",
      client_id_issued_at: at,
      client_name: "Test assistant",
      redirect_uris: ["https://assistant.example/callback"],
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    },
    redirectUri: "https://assistant.example/callback",
    issuedAt: at,
  };
  return { event, grant };
}

afterEach(() => vi.useRealTimers());
describe("private ACP connection records", () => {
  async function serveAcp(f: Awaited<ReturnType<typeof fixture>>, target: string, kind: string) {
    const folder = new URL(".", target).href;
    const rootRules = await writeAcp(ownerPolicy(WEBID, true), ROOT, `${ROOT}.acr`);
    const shared = async (at: string) =>
      writeAcp(ownerPolicy(`${ROOT}other#me`, at.endsWith("/")), at, `${at}.acr`);
    const writes: string[] = [];
    const deletes: [string, string | null][] = [];
    const observed: boolean[] = [];
    let receipt: string | null = null;
    f.fetcher.mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      const at = request.url;
      if (at.endsWith(".acr") && ["GET", "HEAD"].includes(request.method)) {
        let rules: string | undefined;
        if (at === `${ROOT}.acr`) rules = rootRules;
        if (kind === "shared folder" && at === `${folder}.acr`) rules = await shared(folder);
        if (at === `${target}.acr`) {
          observed.push(writes.includes(target));
          if (kind === "unreadable") return new Response(null, { status: 403 });
          if (
            kind === "preset" ||
            (!["private", "public GET"].includes(kind) && writes.includes(target))
          )
            rules = await shared(target);
        }
        const result = new Response(request.method === "GET" ? rules : null, {
          status: rules ? 200 : 404,
          headers: {
            "content-type": "text/turtle",
            ...(rules && kind !== "unversioned rules" ? { etag: '"rules"' } : {}),
          },
        });
        Object.defineProperty(result, "url", { value: at });
        return result;
      }
      if (request.method === "PUT") {
        writes.push(at);
        if (kind === "competing edit" && at === target) return new Response(null, { status: 412 });
      }
      if (request.method === "DELETE") {
        deletes.push([at, request.headers.get("if-match")]);
        if (kind === "delete refused") return new Response(null, { status: 403 });
        if (kind === "unconfirmed") return new Response(null, { status: 202 });
        if (kind === "new version") {
          await f.pod.fetch(at, {
            method: "PUT",
            headers: { "content-type": "text/turtle" },
            body: "",
          });
        }
      }
      const response = await f.pod.fetch(request);
      Object.defineProperty(response, "url", { value: at });
      response.headers.delete("wac-allow");
      if (kind === "public GET" && at === target && request.method === "GET")
        response.headers.set("wac-allow", 'user="read write",public="read"');
      if (at === target && request.method === "PUT") {
        receipt = response.headers.get("etag");
        if (kind === "missing receipt") response.headers.delete("etag");
      }
      if (
        ["HEAD", "GET", "OPTIONS"].includes(request.method) &&
        !(kind === "switched" && at === target && writes.includes(target))
      ) {
        response.headers.set(
          "link",
          (response.headers.get("link") ?? "").replaceAll(".acl>", ".acr>"),
        );
      }
      return response;
    });
    return { writes, deletes, observed, receipt: () => receipt };
  }

  it.each([
    "private",
    "preset",
    "shared folder",
    "unreadable",
    "unversioned rules",
    "public GET",
    "changed",
    "switched",
    "missing receipt",
    "delete refused",
    "unconfirmed",
    "new version",
  ])("checks before issuing a code and only removes a proven creation (%s)", async (kind) => {
    const f = await fixture();
    const { event } = consent();
    const target = await connectionRecordUrl(ROOT, RESOURCE, event.grant.id);
    const { writes, deletes, receipt } = await serveAcp(f, target, kind);
    const attempt = f.gate.record(event, "ReadOnly");
    if (kind === "private") await attempt;
    else if (["preset", "shared folder", "unreadable", "unversioned rules"].includes(kind)) {
      await expect(attempt).rejects.toThrow("protection unavailable");
      expect(writes).toEqual([]);
      expect(deletes).toEqual([]);
      return;
    } else if (["changed", "switched", "public GET"].includes(kind)) {
      await expect(attempt).rejects.toThrow(/Others may have read.*removed/);
    } else {
      await expect(attempt).rejects.toThrow(/Others may have read.*Check your pod/);
    }
    expect(writes).toEqual([target]);
    if (kind === "private" || kind === "missing receipt") expect(deletes).toEqual([]);
    else {
      expect(receipt()).toMatch(/^"/);
      expect(deletes).toEqual([[target, receipt()]]);
    }
    const saved = await f.pod.fetch(target);
    expect(saved.status).toBe(["changed", "switched", "public GET"].includes(kind) ? 404 : 200);
    if (kind === "new version") expect(await saved.text()).toBe("");
  });

  it("rechecks ACP on a revocation conflict and stops if a grant has appeared", async () => {
    const f = await fixture();
    const { writes, deletes, observed } = await serveAcp(f, f.url, "competing edit");
    await f.gate.revoke(principal, ROOT);
    expect(writes).toEqual([f.url]);
    expect(observed).toEqual([false, true]);
    expect(deletes).toEqual([]);
    expect(await (await f.pod.fetch(f.url)).text()).toBe(f.original);
  });

  it.each([
    "private",
    "preset",
    "shared folder",
    "unreadable",
    "public GET",
    "changed",
  ])("checks access for last use and revocation without ever deleting the record (%s)", async (kind) => {
    for (const operation of ["last use", "revoke"]) {
      const f = await fixture();
      const { writes, deletes, observed } = await serveAcp(f, f.url, kind);
      if (operation === "last use") expect(await f.gate.check(principal, ROOT)).toBe("live");
      else await f.gate.revoke(principal, ROOT);
      const allowed = kind === "private" || kind === "changed";
      expect(writes).toEqual(allowed ? [f.url] : []);
      expect(observed).toEqual(allowed ? [false, true] : kind === "public GET" ? [] : [false]);
      expect(deletes).toEqual([]);
      const saved = await (await f.pod.fetch(f.url)).text();
      if (!allowed) expect(saved).toBe(f.original);
      else {
        const record = await parseConnectionRecord(saved, "text/turtle", f.url);
        expect(operation === "last use" ? record.lastUsed : record.revokedAt).toBeInstanceOf(Date);
      }
    }
  });
});

async function setRules(pod: ReturnType<typeof connectionPod>, target: string, owner: string) {
  const acl = `${target}.acl`;
  const rules = ownerOnlyWacAcl(target, owner, acl, target.endsWith("/"));
  const result = await pod.fetch(acl, {
    method: "PUT",
    headers: { "content-type": "text/turtle" },
    body: await serialize([...rules], { format: "text/turtle" }),
  });
  expect(result.ok).toBe(true);
}

describe("private WAC connection records", () => {
  it.each([
    "another reader",
    "denied",
    "failed",
    "public HEAD",
  ])("refuses to send a connection record when its own rules override inheritance (%s)", async (kind) => {
    const f = await fixture();
    const { event } = consent();
    const target = await connectionRecordUrl(ROOT, RESOURCE, event.grant.id);
    const acl = `${target}.acl`;
    if (kind === "another reader") await setRules(f.pod, target, `${ROOT}other#me`);
    const requests: Request[] = [];
    f.fetcher.mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      requests.push(request);
      if (request.url === acl && request.method === "GET" && ["denied", "failed"].includes(kind))
        return new Response(null, { status: kind === "denied" ? 403 : 503 });
      const response = await f.pod.fetch(request);
      if (request.url === target && kind === "public HEAD" && request.method === "HEAD")
        response.headers.set("wac-allow", 'user="read",public="read"');
      return response;
    });
    await expect(f.gate.record(event, "ReadOnly")).rejects.toThrow(/protection unavailable/);
    expect(
      requests.filter((r) => [target, acl].includes(r.url) && ["PUT", "DELETE"].includes(r.method)),
    ).toEqual([]);
    expect((await f.pod.fetch(target)).status).toBe(404);
  });

  it.each([
    "public GET",
    "new rule",
    "changed parent",
    "concurrent edit",
    "no receipt",
  ])("rechecks the record and its governing rules before issuing a code (%s)", async (kind) => {
    const f = await fixture();
    const { event } = consent();
    const target = await connectionRecordUrl(ROOT, RESOURCE, event.grant.id);
    const removed: (string | null)[] = [];
    let receipt: string | null = null;
    f.fetcher.mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      if (request.url === target && request.method === "DELETE")
        removed.push(request.headers.get("if-match"));
      const response = await f.pod.fetch(request);
      if (request.url === target && request.method === "PUT") {
        receipt = response.headers.get("etag");
        if (kind === "no receipt") response.headers.delete("etag");
        if (kind !== "public GET")
          await setRules(
            f.pod,
            kind === "changed parent" ? new URL(".", target).href : target,
            `${ROOT}other#me`,
          );
      }
      if (request.url === target && request.method === "GET") {
        if (kind === "public GET") response.headers.set("wac-allow", 'user="read",public="read"');
        if (kind === "concurrent edit")
          await f.pod.fetch(target, {
            method: "PUT",
            headers: { "content-type": "text/turtle" },
            body: "",
          });
      }
      return response;
    });
    await expect(f.gate.record(event, "ReadOnly")).rejects.toThrow(/Others may have read/);
    expect(removed).toEqual(kind === "no receipt" ? [] : [receipt]);
    const saved = await f.pod.fetch(target);
    expect(saved.status).toBe(["concurrent edit", "no receipt"].includes(kind) ? 200 : 404);
    if (kind === "concurrent edit") expect(await saved.text()).toBe("");
  });

  it.each([
    "last use",
    "revoke",
  ])("leaves a record with a non-owner ACL alone on %s", async (kind) => {
    const f = await fixture();
    await setRules(f.pod, f.url, `${ROOT}other#me`);
    if (kind === "last use") expect(await f.gate.check(principal, ROOT)).toBe("live");
    else await f.gate.revoke(principal, ROOT);
    const requests = f.fetcher.mock.calls.map(([input, init]) => new Request(input, init));
    expect(requests.filter((r) => ["PUT", "DELETE"].includes(r.method))).toEqual([]);
    expect(await (await f.pod.fetch(f.url)).text()).toBe(f.original);
  });
});

describe("per-request denial gate", () => {
  it("does not provision or follow a record ACL outside the protected area", async () => {
    const f = await fixture();
    const { event } = consent();
    const target = await connectionRecordUrl(ROOT, RESOURCE, event.grant.id);
    const acl = `${ROOT}elsewhere/access.acl`;
    const requests: Request[] = [];
    f.fetcher.mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      requests.push(request);
      const response = await f.pod.fetch(request);
      if (request.method === "HEAD" && request.url === target)
        response.headers.set("link", `<${acl}>; rel="acl"`);
      return response;
    });
    await expect(f.gate.record(event, "ReadOnly")).rejects.toThrow("protection unavailable");
    expect(requests.some((request) => request.url === acl)).toBe(false);
    expect(
      requests.filter((request) => request.url === target).map((request) => request.method),
    ).toEqual(["HEAD"]);
    expect((await f.pod.fetch(target)).status).toBe(404);
  });

  it("keeps an unavailable record unavailable even if releasing its response body fails", async () => {
    const f = await fixture();
    const cancel = vi.fn(async () => {
      throw new Error("transport already closed");
    });
    f.fetcher.mockImplementation(
      async () => new Response(new ReadableStream({ cancel }), { status: 503 }),
    );
    // The transport for profile discovery must never be used for a grant check.
    const gate = createConnectionGate({
      resource: RESOURCE,
      origin: ORIGIN,
      sessions: f.sessions,
      now: () => at,
    });
    expect(await gate.check(principal, ROOT)).toBe("unavailable");
    expect(cancel).toHaveBeenCalledOnce();
    expect(f.sessions.revoke).not.toHaveBeenCalled();
  });

  it("never rewrites an empty, unversioned or already revoked record", async () => {
    const f = await fixture();
    const ended = await revokeConnectionRecord(f.original, "text/turtle", f.url, new Date());
    for (const kind of ["empty", "missing ETag", "weak ETag", "revoked"]) {
      f.fetcher.mockClear();
      f.fetcher.mockImplementation(async () => {
        if (kind === "empty") return new Response(null, { headers: { etag: '"one"' } });
        const headers = new Headers({ "content-type": "text/turtle" });
        if (kind !== "missing ETag")
          headers.set("etag", kind === "weak ETag" ? 'W/"one"' : '"one"');
        return new Response(kind === "revoked" ? ended : f.original, { headers });
      });
      if (kind === "empty") expect(await f.gate.check(principal, ROOT)).toBe("revoked");
      await f.gate.revoke(principal, ROOT);
      expect(f.fetcher.mock.calls.map(([input, init]) => new Request(input, init).method)).toEqual(
        kind === "empty" ? ["GET", "GET"] : ["GET"],
      );
    }
  });

  it("refuses consent on an empty record readback with no media type", async () => {
    const f = await fixture();
    const { event } = consent();
    const target = await connectionRecordUrl(ROOT, RESOURCE, event.grant.id);
    f.fetcher.mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "GET" && request.url === target) return new Response(null);
      return f.pod.fetch(request);
    });
    await expect(f.gate.record(event, "ReadOnly")).rejects.toThrow();
    expect((await f.pod.fetch(target)).status).toBe(200);
  });

  it.each([
    201, 204, 206, 301, 302, 303, 304, 307, 308, 400, 401, 403, 408, 412, 429, 500, 503, 404, 410,
  ])("classifies HTTP %s", async (status) => {
    const f = await fixture();
    f.fetcher.mockImplementation(async () => new Response(null, { status }));
    expect(await f.gate.check(principal, ROOT)).toBe(
      status === 404 || status === 410 ? "revoked" : "unavailable",
    );
  });
  it.each([
    "malformed",
    "resource",
    "client",
    "revoked",
    "oversized",
    "utf8",
    "type",
  ])("denies a %s record", async (kind) => {
    const f = await fixture();
    const data = recordData();
    if (kind === "resource") data.resource += "/other";
    if (kind === "client") data.client += "/other";
    let body = buildConnectionRecord(f.url, data);
    if (kind === "revoked")
      body = await revokeConnectionRecord(body, "text/turtle", f.url, new Date());
    if (kind === "malformed") body = "broken RDF";
    if (kind === "oversized") body = " ".repeat(65537);
    f.fetcher.mockImplementation(
      async () =>
        new Response(kind === "utf8" ? new Uint8Array([0xff]) : body, {
          headers: { "content-type": kind === "type" ? "text/plain" : "text/turtle" },
        }),
    );
    expect(await f.gate.check(principal, ROOT)).toBe("revoked");
  });
  it("reads every time and touches once per UTC day with the exact strong ETag", async () => {
    const f = await fixture();
    expect(await f.gate.check(principal, ROOT)).toBe("live");
    const writes = () =>
      f.fetcher.mock.calls
        .map(([input, init]) => (input instanceof Request ? input : new Request(input, init)))
        .filter((r) => r.method === "PUT");
    expect(writes()).toHaveLength(1);
    expect(
      f.fetcher.mock.calls
        .filter(([input]) => input instanceof Request && input.method === "GET")
        .every(([input]) => input instanceof Request && input.cache === "no-store"),
    ).toBe(true);
    expect(writes()[0]?.headers.get("if-match")).toMatch(/^"/);
    expect(writes()[0]?.headers.get("content-type")).toBe("text/turtle");
    expect(await f.gate.check(principal, ROOT)).toBe("live");
    expect(writes()).toHaveLength(1);
    f.nextDay();
    expect(await f.gate.check(principal, ROOT)).toBe("live");
    expect(writes()).toHaveLength(2);
    expect(
      (
        await parseConnectionRecord(await (await f.pod.fetch(f.url)).text(), "text/turtle", f.url)
      ).lastUsed?.toISOString(),
    ).toBe("2026-11-12T00:00:00.000Z");
  });
  it.each([
    "weak",
    "missing",
    "412",
    "500",
    "throw",
    "timeout",
  ])("ignores %s last-used failures", async (kind) => {
    const f = await fixture();
    f.fetcher.mockImplementation(async (input, init) => {
      const request = new Request(input, init);
      if (request.method === "PUT") {
        if (kind === "throw") throw new Error("upstream failed");
        if (kind === "timeout") return new Promise(() => {});
        return new Response(null, { status: Number(kind) });
      }
      const response = await f.pod.fetch(request);
      if (kind === "missing") response.headers.delete("etag");
      if (kind === "weak") response.headers.set("etag", 'W/"one"');
      return response;
    });
    const check = f.gate.check(principal, ROOT);
    expect(await check).toBe("live");
  });
  it.each([
    "network",
    "body",
    "timeout",
    "broker",
    "redirected",
    "url",
  ])("fails closed without revoking on %s failures", async (kind) => {
    const f = await fixture();
    if (kind === "broker")
      vi.mocked(f.sessions.fetchFor).mockRejectedValue(new Error("broker offline"));
    else
      f.fetcher.mockImplementation(async () => {
        if (kind === "network") throw new TypeError("network disconnected");
        if (kind === "timeout") return new Promise(() => {});
        if (kind === "body")
          return new Response(
            new ReadableStream({
              start(controller) {
                controller.error(new TypeError("body network error"));
              },
            }),
          );
        const response = new Response(f.original, { headers: { "content-type": "text/turtle" } });
        Object.defineProperty(response, kind === "redirected" ? "redirected" : "url", {
          value: kind === "redirected" ? true : "https://foreign.example/",
        });
        return response;
      });
    const check = f.gate.check(principal, ROOT);
    expect(await check).toBe("unavailable");
    expect(f.sessions.revoke).not.toHaveBeenCalled();
  });
  it("writes and verifies consent records as system writes, and time-bounds hung consent", async () => {
    const f = await fixture();
    const { event, grant } = consent();
    await f.gate.record(event, "ReadOnly");
    const url = await connectionRecordUrl(ROOT, RESOURCE, "new-grant");
    const record = await parseConnectionRecord(
      await (await f.pod.fetch(url)).text(),
      "text/turtle",
      url,
    );
    expect(record).toMatchObject({
      title: "Test assistant",
      access: `${MCP}ReadOnly`,
      personalDataMode: `${MCP}OwnerPolicy`,
      purposes: ["https://w3id.org/dpv#ServiceProvision", "https://w3id.org/dpv#Personalisation"],
    });
    expect((await f.pod.fetch(`${ROOT}private/pkg/clients/.acl`)).status).toBe(200);
    await expect(f.gate.record(event, "ReadOnly")).rejects.toThrow();
    await f.gate.record(
      {
        ...event,
        grant: { ...grant, id: "read-write" },
        client: { ...event.client, client_name: undefined },
      },
      "ReadWrite",
    );
    const writableUrl = await connectionRecordUrl(ROOT, RESOURCE, "read-write");
    expect(
      await parseConnectionRecord(
        await (await f.pod.fetch(writableUrl)).text(),
        "text/turtle",
        writableUrl,
      ),
    ).toMatchObject({ access: `${MCP}ReadWrite` });
    for (const status of [200, 404, 503]) {
      const id = `readback-${status}`;
      const target = await connectionRecordUrl(ROOT, RESOURCE, id);
      f.fetcher.mockImplementation(async (input, init) => {
        const request = new Request(input, init);
        if (request.method === "GET" && request.url === target) {
          const changed = buildConnectionRecord(target, {
            ...recordData(),
            client: "https://other.example/app",
          });
          return new Response(status === 200 ? changed : null, {
            status,
            headers: { "content-type": "text/turtle" },
          });
        }
        return f.pod.fetch(request);
      });
      await expect(
        f.gate.record({ ...event, grant: { ...grant, id } }, "ReadOnly"),
      ).rejects.toThrow("Connection verification failed");
    }
    f.fetcher.mockImplementation(f.pod.fetch);
    vi.mocked(f.sessions.fetchFor).mockImplementation(() => new Promise(() => {}));
    const writing = f.gate.record({ ...event, grant: { ...grant, id: "hung" } }, "ReadWrite");
    const assertion = expect(writing).rejects.toThrow("timed out");
    await assertion;
  });
});
