// AUTHORED-BY Claude Fable 5.2
/** Owner-only JSON resources: ACL discovery, gating, cancellation, bounds and conflicts. */
import { describe, expect, it, vi } from "vitest";
import { connectionRows, createConnectionStore } from "./connections-store.js";
import { PrivateDestinationError } from "./errors.js";
import { createOwnerJsonStore, type PrivateDestinationChecks } from "./owner-json.js";
import { MAX_CONNECTIONS, StateConflictError } from "./state.js";
import { ownerOnlyFixtureChecks, TEST_POD_ROOT, TEST_WEBID } from "./testing.js";
import { ConnectionRemovedError, type MutationGuard } from "./types.js";

const ROOT = `${TEST_POD_ROOT}integrations/`;
const URL_ = `${ROOT}settings.json`;

/** A minimal WAC-style server: versioned resources, `Link: rel="acl"` on HEAD. */
function server(options: { link?: string | null; headStatus?: number } = {}) {
  const resources = new Map<string, { body: string; version: number }>();
  const requests: string[] = [];
  let failPut: number | undefined;
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    requests.push(`${method} ${url}`);
    init?.signal?.throwIfAborted();
    const existing = resources.get(url);
    const headers = new Headers(init?.headers);
    if (method === "HEAD") {
      const link = options.link === undefined ? `<${url}.acl>; rel="acl"` : options.link;
      return new Response(null, {
        status: options.headStatus ?? (existing ? 200 : 404),
        headers: link === null ? {} : { link },
      });
    }
    if (method === "GET")
      return existing
        ? new Response(existing.body, { headers: { etag: `"v${existing.version}"` } })
        : new Response(null, { status: 404 });
    if (method === "PUT") {
      if (url === URL_ && failPut !== undefined) return new Response(null, { status: failPut });
      if (headers.get("if-none-match") === "*" && existing)
        return new Response(null, { status: 412 });
      const match = headers.get("if-match");
      if (match && match !== `"v${existing?.version}"`) return new Response(null, { status: 412 });
      const version = (existing?.version ?? 0) + 1;
      resources.set(url, { body: String(init?.body), version });
      return new Response(null, {
        status: existing ? 204 : 201,
        headers: { etag: `"v${version}"` },
      });
    }
    resources.delete(url);
    return new Response(null, { status: 204 });
  });
  return {
    fetch,
    resources,
    requests,
    failPutWith: (status: number | undefined) => {
      failPut = status;
    },
    mutations: () => requests.filter((request) => !/^(GET|HEAD) /.test(request)),
  };
}
const parse = (value: unknown) => value as { n: number };
function store(
  s: ReturnType<typeof server>,
  extra: Partial<Parameters<typeof createOwnerJsonStore<{ n: number }>>[0]> = {},
) {
  return createOwnerJsonStore({
    root: ROOT,
    url: URL_,
    webId: TEST_WEBID,
    fetch: s.fetch,
    parse,
    ...extra,
  });
}
const gate = (checks?: PrivateDestinationChecks) => ({
  privateDestination: { id: "settings", checks },
});

describe("owner identity and bounds", () => {
  it.each([
    "http://pod.test/alice/profile/card#me",
    "https://user:secret@pod.test/alice/profile/card#me",
  ])("refuses the owner WebID %s", (webId) => {
    expect(() => store(server(), { webId })).toThrow("Invalid owner");
  });

  it("requires a read before a write and bounds the serialised value", async () => {
    const s = server();
    const json = store(s, { maxBytes: 16 });
    await expect(json.write({ n: 1 })).rejects.toThrow("Read before writing private resource");
    await json.read();
    await expect(json.write({ n: 1e30, pad: "x".repeat(32) } as { n: number })).rejects.toThrow(
      "Private resource exceeds bounds",
    );
    expect(s.resources.has(URL_)).toBe(false);
  });

  it("reports a failed write and a failed peek without parsing their bodies", async () => {
    const s = server();
    const parser = vi.fn(parse);
    const json = store(s, { parse: parser });
    await json.read();
    s.failPutWith(500);
    await expect(json.write({ n: 1 })).rejects.toThrow("Private resource write failed");
    s.fetch.mockImplementationOnce(async () => new Response("secret", { status: 403 }));
    await expect(json.peek()).rejects.toThrow("Cannot read private resource safely");
    expect(parser).toHaveBeenCalledTimes(1);
    expect(parser).toHaveBeenCalledWith({ n: 1 });
  });

  it("counts a removal as a new revision", async () => {
    const s = server();
    const json = store(s);
    await json.read();
    await json.write({ n: 1 });
    expect(await json.read()).toEqual({ n: 1 });
    const revision = json.revision;
    s.resources.delete(URL_);
    expect(await json.read()).toBeUndefined();
    expect(json.revision).toBe(revision + 1);
    expect(await json.read()).toBeUndefined();
    expect(json.revision).toBe(revision + 1);
  });
});

describe("ACL discovery", () => {
  it.each([
    ["a failing HEAD", { headStatus: 500 }, "Private resource discovery failed"],
    ["no Link header", { link: null }, "No unambiguous WAC ACL link"],
    ["an oversized Link header", { link: `<${"a".repeat(16_400)}>; rel="acl"` }, "exceeds bounds"],
    ["a link without rel", { link: `<${URL_}.acl>; type="text/turtle"` }, "No unambiguous"],
    [
      "two ACL links",
      { link: `<${URL_}.acl>; rel=acl, <${URL_}.other>; rel="acl"` },
      "No unambiguous",
    ],
    ["a container ACL", { link: `<${ROOT}.acl>; rel="acl"` }, "Invalid ACL target"],
  ])("refuses %s before any mutation", async (_name, options, message) => {
    const s = server(options);
    await expect(store(s).read()).rejects.toThrow(message);
    expect(s.mutations()).toEqual([]);
  });

  it("accepts an unquoted rel among other links and installs the owner-only ACL there", async () => {
    const s = server({ link: `<${ROOT}>; rel="up", <settings.json.acl>; rel=acl` });
    expect(await store(s).read()).toBeUndefined();
    expect(s.mutations()).toEqual([`PUT ${URL_}.acl`]);
    expect(s.resources.get(`${URL_}.acl`)?.body).toContain(TEST_WEBID);
  });
});

describe("private-destination gate", () => {
  it("runs ungated when the resource is not private", async () => {
    const s = server();
    const json = store(s);
    await json.read();
    await json.write({ n: 1 });
    expect(JSON.parse(s.resources.get(URL_)?.body as string)).toEqual({ n: 1 });
  });

  it("combines the store and call signals for every request", async () => {
    const s = server();
    const whole = new AbortController();
    const call = new AbortController();
    const json = store(s, { signal: whole.signal, ...gate(ownerOnlyFixtureChecks) });
    expect(await json.read(call.signal)).toBeUndefined();
    call.abort(new Error("call cancelled"));
    await expect(json.read(call.signal)).rejects.toThrow("call cancelled");
    whole.abort(new Error("store closed"));
    await expect(json.read(new AbortController().signal)).rejects.toThrow("store closed");
  });

  it.each([
    "call",
    "store",
  ] as const)("treats a %s cancel during verification as a cancel, not a refusal", async (scope) => {
    const s = server();
    const controller = new AbortController();
    const verify = vi.fn(async () => {
      controller.abort(new Error("cancelled mid-check"));
      return false;
    });
    const options = gate({
      verifyPrivateDestination: verify,
      confirmPrivateWrite: async () => true,
    });
    const json = store(s, scope === "store" ? { ...options, signal: controller.signal } : options);
    const error = await json
      .read(scope === "call" ? controller.signal : undefined)
      .catch((caught: unknown) => caught);
    expect(error).not.toBeInstanceOf(PrivateDestinationError);
    expect((error as Error).message).toBe("cancelled mid-check");
    expect(s.requests).toEqual([]);
    if (scope === "call") {
      // The store is not poisoned: the next read verifies again.
      verify.mockImplementation(async () => true);
      expect(await json.read()).toBeUndefined();
      expect(verify).toHaveBeenCalledTimes(2);
    }
  });

  it("passes the mutation guard to a container-creating verifier and trips it on refusal", async () => {
    const s = server();
    let guard: MutationGuard | undefined;
    const beforeWrite = vi.fn(async (_url: string, g: MutationGuard) => {
      guard = g;
      return true;
    });
    const verify = Object.assign(
      vi.fn(async () => true),
      { beforeWrite },
    );
    const json = store(
      s,
      gate({ verifyPrivateDestination: verify, confirmPrivateWrite: async () => false }),
    );
    await json.read();
    expect(beforeWrite).toHaveBeenCalledWith(URL_, expect.any(Function));
    expect(verify).not.toHaveBeenCalled();
    expect(guard?.()).toBeUndefined();
    const refused = await json.write({ n: 1 }).catch((error: unknown) => error);
    expect(refused).toMatchObject({ name: "PrivateDestinationError", phase: "after-write" });
    // The refused create was removed, and a verifier still creating containers must stop.
    expect(s.resources.has(URL_)).toBe(false);
    await expect(guard?.()).rejects.toBe(refused);
    // Reads stay possible; every later mutation is refused without a request.
    expect(await json.read()).toBeUndefined();
    const before = s.mutations().length;
    await expect(json.write({ n: 2 })).rejects.toBe(refused);
    expect(s.mutations()).toHaveLength(before);
  });

  it("refuses only the current write when a container-creating verifier throws", async () => {
    const s = server();
    const beforeWrite = vi
      .fn<(url: string, g: MutationGuard) => Promise<boolean>>()
      .mockRejectedValueOnce(new Error("ACL fetch failed: secret detail"))
      .mockResolvedValue(true);
    const verify = Object.assign(async () => true, { beforeWrite });
    const json = store(
      s,
      gate({ verifyPrivateDestination: verify, confirmPrivateWrite: async () => true }),
    );
    const first = await json.read().catch((error: unknown) => error);
    expect(first).toBeInstanceOf(PrivateDestinationError);
    expect((first as Error).message).not.toContain("secret detail");
    expect(s.mutations()).toEqual([]);
    expect(await json.read()).toBeUndefined();
  });

  it("never lets a host port that throws while it is read escape or become the refusal", async () => {
    const s = server();
    const checks = {
      get verifyPrivateDestination(): never {
        throw new Error("host getter: secret detail");
      },
      confirmPrivateWrite: async () => true,
    };
    const json = store(s, gate(checks as unknown as PrivateDestinationChecks));
    const first = await json.read().catch((error: unknown) => error);
    expect(first).toBeInstanceOf(PrivateDestinationError);
    expect((first as Error).message).not.toContain("secret detail");
    // The refusal is sticky and stays the fixed error.
    await expect(json.read()).rejects.toBe(first);
    expect(s.requests).toEqual([]);
  });
});

describe("connection settings store", () => {
  const row = { connectorId: "spotify", account: "main", enabled: true };
  const settings = `${ROOT}connections.json`;
  function connections(s: ReturnType<typeof server>) {
    return createConnectionStore({
      podRoot: TEST_POD_ROOT,
      webId: TEST_WEBID,
      fetch: s.fetch,
      privateDestination: ownerOnlyFixtureChecks,
    });
  }
  const seed = (s: ReturnType<typeof server>, rows: unknown[]) =>
    s.resources.set(settings, { body: JSON.stringify(rows), version: 1 });

  it("rejects a settings document that is not a bounded array", () => {
    expect(() => connectionRows({})).toThrow("Invalid connector connections");
    expect(() => connectionRows(new Array(MAX_CONNECTIONS + 1).fill(row))).toThrow(
      "Invalid connector connections",
    );
    expect(connectionRows([row])).toEqual([row]);
  });

  it("rejects an invalid update before reading and reports a row missing from an absent document", async () => {
    const s = server();
    const store_ = connections(s);
    await expect(store_.update({ ...row, connectorId: "Not Valid" })).rejects.toThrow(
      "Invalid connector connection",
    );
    expect(s.requests).toEqual([]);
    await expect(store_.update(row)).rejects.toBeInstanceOf(ConnectionRemovedError);
    expect(s.resources.has(settings)).toBe(false);
  });

  it("treats a stored row with an unreadable enabledAt as re-enabled by the owner", async () => {
    const s = server();
    seed(s, [{ ...row, enabledAt: "not a date" }]);
    const result = await connections(s).update({
      ...row,
      enabled: false,
      status: "needs-reauth",
      enabledAt: "2026-11-01T12:00:00.000Z",
    });
    expect(result).toBe("superseded");
    expect(JSON.parse(s.resources.get(settings)?.body as string)).toEqual([
      { ...row, enabledAt: "not a date" },
    ]);
  });

  it("gives up after three conflicting writes", async () => {
    const s = server();
    seed(s, [row]);
    s.failPutWith(undefined);
    const put = vi.fn();
    const inner = s.fetch.getMockImplementation() as typeof fetch;
    s.fetch.mockImplementation(async (input, init) => {
      if (String(input) === settings && init?.method === "PUT") {
        put();
        return new Response(null, { status: 412 });
      }
      return inner(input, init);
    });
    await expect(connections(s).update({ ...row, enabled: false })).rejects.toBeInstanceOf(
      StateConflictError,
    );
    expect(put).toHaveBeenCalledTimes(3);
  });
});
