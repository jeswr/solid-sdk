// AUTHORED-BY Claude Fable 5.2
import { createHash } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import {
  type AgentSessionRecord,
  createAgentSession,
  parseAgentSessionRecord,
  SESSION_EXPIRY_MARGIN_MS,
} from "./agent-session.js";
import {
  type ClientCredentialsOptions,
  forCid,
  forClientCredentials,
  restoreClientCredentials,
} from "./node.js";
import { createAgentProviders } from "./providers.js";
import { createMockOp } from "./testing.js";
import type { KvStore } from "./types.js";

const credentials = { clientId: "test-agent", clientSecret: "test-credential-never-stored" };

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A store whose contents and calls are visible, and whose operations can be made to fail. */
function recordingStore() {
  const values = new Map<string, {}>();
  const calls: string[] = [];
  const failing: { get?: unknown; set?: unknown; remove?: unknown } = {};
  const store: KvStore = {
    getItem: async (key) => {
      calls.push("get");
      if ("get" in failing) throw failing.get;
      return values.get(key) ?? null;
    },
    setItem: async (key, value) => {
      calls.push("set");
      if ("set" in failing) throw failing.set;
      values.set(key, structuredClone(value));
    },
    removeItem: async (key) => {
      calls.push("remove");
      if ("remove" in failing) throw failing.remove;
      values.delete(key);
    },
  };
  const only = () => {
    expect(values.size).toBe(1);
    const [key, value] = [...values][0]!;
    return { key, record: value as AgentSessionRecord };
  };
  const tamper = (change: (record: Record<string, unknown>) => unknown) => {
    const { key, record } = only();
    const copy = structuredClone(record) as unknown as Record<string, unknown>;
    values.set(key, (change(copy) ?? copy) as {});
  };
  return { store, values, calls, failing, only, tamper };
}

function fixture() {
  const op = createMockOp({ clientCredentials: credentials });
  const stored = recordingStore();
  const tokenEndpoint = op.issuer + "token";
  const tokenPosts = () => op.requests.filter((request) => request.url === tokenEndpoint).length;
  const options: ClientCredentialsOptions = {
    issuer: op.issuer,
    ...credentials,
    boundary: [op.root],
    fetch: op.fetch,
    sessionStore: stored.store,
  };
  /** The transport for a restoring process: any token-endpoint request is a test failure. */
  const refused: Request[] = [];
  const noTokenEndpoint: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url === tokenEndpoint || request.method === "POST") {
      refused.push(request);
      throw new Error("restore must not contact the token endpoint");
    }
    return op.fetch(request);
  };
  return { op, stored, options, tokenPosts, noTokenEndpoint, refused, tokenEndpoint };
}

/** RFC 7638 thumbprint of the key a DPoP proof names. */
function proofThumbprint(request: Request) {
  const [head] = request.headers.get("dpop")!.split(".");
  const { crv, kty, x, y } = JSON.parse(Buffer.from(head!, "base64url").toString()).jwk;
  return createHash("sha256").update(JSON.stringify({ crv, kty, x, y })).digest("base64url");
}
function storedThumbprint(record: AgentSessionRecord) {
  const { crv, kty, x, y } = record.dpopKey;
  return createHash("sha256").update(JSON.stringify({ crv, kty, x, y })).digest("base64url");
}
const freezeDate = (now: number) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
};

test("a second agent restores the stored session with no token request and the same DPoP key", async () => {
  const f = fixture();
  const importKey = vi.spyOn(crypto.subtle, "importKey");
  const first = await forClientCredentials(f.options);
  expect(f.tokenPosts()).toBe(1);
  const { record } = f.stored.only();
  const granted = f.op.requests.find((request) => request.url === f.tokenEndpoint)!;
  expect(proofThumbprint(granted)).toBe(storedThumbprint(record));

  const before = f.op.requests.length;
  const second = await restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint });
  expect(second).not.toBeNull();
  expect(await second!.identity()).toEqual(await first.identity());
  expect(await second!.identity()).toEqual({
    webId: null,
    issuer: f.op.issuer,
    subject: credentials.clientId,
    clientId: credentials.clientId,
    protocol: "solid-oidc",
    storages: [f.op.root],
  });
  expect(await second!.restore()).toEqual(await second!.identity());
  expect(await second!.remembered()).toEqual([]);
  // Restore itself is discovery only.
  expect(f.op.requests.slice(before).map((request) => request.method)).toEqual(["GET"]);

  expect((await second!.fetch(f.op.root + "private")).status).toBe(200);
  expect((await second!.fetch(f.op.root + "other")).status).toBe(200);
  const resources = f.op.requests
    .slice(before)
    .filter((request) => request.url.startsWith(f.op.root) && request.headers.has("dpop"));
  expect(resources.length).toBe(2);
  for (const request of resources) {
    expect(proofThumbprint(request)).toBe(proofThumbprint(granted));
    expect(request.headers.get("authorization")).toBe(`DPoP ${record.accessToken}`);
  }
  expect(f.tokenPosts()).toBe(1);
  expect(f.op.stats.tokens).toBe(1);
  expect(f.refused).toEqual([]);
  // The record is used as stored: restoring does not rewrite it.
  expect(f.stored.only().record).toEqual(record);
  expect(f.stored.calls.filter((call) => call === "set").length).toBe(1);
  // Every private key this package imported is non-extractable, in both processes.
  const privateImports = importKey.mock.calls.filter(
    ([format, jwk]) => format === "jwk" && "d" in (jwk as JsonWebKey),
  );
  expect(privateImports.length).toBe(2);
  for (const call of privateImports) expect(call[3]).toBe(false);
  for (const result of importKey.mock.results) {
    const key = (await result.value) as CryptoKey;
    if (key.type === "private") expect(key.extractable).toBe(false);
  }
});

test("the stored record holds the token and key but never the client secret", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  const { key, record } = f.stored.only();
  expect(Object.keys(record).sort()).toEqual([
    "accessToken",
    "clientId",
    "dpopKey",
    "expiresAt",
    "issuer",
    "kind",
    "version",
  ]);
  expect(Object.keys(record.dpopKey).sort()).toEqual(["crv", "d", "kty", "x", "y"]);
  expect(record).toMatchObject({
    version: 1,
    kind: "client-credentials",
    issuer: f.op.issuer,
    clientId: credentials.clientId,
  });
  const serialized = JSON.stringify([...f.stored.values]);
  expect(serialized).not.toContain(credentials.clientSecret);
  expect(serialized).not.toContain(Buffer.from(credentials.clientSecret).toString("base64"));
  expect(serialized).not.toContain("clientSecret");
  // The store key is a hash: it names neither the issuer nor the client.
  expect(key).toMatch(/^pod-auth-agent-session:[0-9a-f]{64}$/);
});

test.each([
  ["omitted", {}],
  ["undefined", { sessionStore: undefined }],
])("with sessionStore %s the DPoP key is generated non-extractable and nothing is exported", async (_name, extra) => {
  const op = createMockOp({ clientCredentials: credentials });
  const generateKey = vi.spyOn(crypto.subtle, "generateKey");
  const exportKey = vi.spyOn(crypto.subtle, "exportKey");
  const importKey = vi.spyOn(crypto.subtle, "importKey");
  const auth = await forClientCredentials({
    issuer: op.issuer,
    ...credentials,
    boundary: [op.root],
    fetch: op.fetch,
    ...extra,
  } as ClientCredentialsOptions);
  expect((await auth.fetch(op.root + "private")).status).toBe(200);
  expect(generateKey.mock.calls.length).toBe(1);
  expect(generateKey.mock.calls[0]![1]).toBe(false);
  for (const result of exportKey.mock.results)
    expect(((await result.value) as JsonWebKey).d).toBeUndefined();
  expect(importKey.mock.calls.length).toBe(0);
  await auth.logout();
});

test("with a session store the key is exported once and the key in use is non-extractable", async () => {
  const f = fixture();
  const generateKey = vi.spyOn(crypto.subtle, "generateKey");
  const exportKey = vi.spyOn(crypto.subtle, "exportKey");
  const auth = await forClientCredentials(f.options);
  expect((await auth.fetch(f.op.root + "private")).status).toBe(200);
  expect(generateKey.mock.calls.map((call) => call[1])).toEqual([true]);
  const privateExports = [];
  for (const result of exportKey.mock.results) {
    const jwk = (await result.value) as JsonWebKey;
    if (jwk.d !== undefined) privateExports.push(jwk);
  }
  expect(privateExports.length).toBe(1);
  expect(privateExports[0]!.d).toBe(f.stored.only().record.dpopKey.d);
});

test("logout removes the stored session, for the agent that logged in and for a restored one", async () => {
  const f = fixture();
  const first = await forClientCredentials(f.options);
  expect(f.stored.values.size).toBe(1);
  await first.logout();
  expect(f.stored.values.size).toBe(0);
  expect(await restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint })).toBeNull();
  expect(f.refused).toEqual([]);

  const again = await forClientCredentials(f.options);
  const restored = (await restoreClientCredentials(f.options))!;
  const events: string[] = [];
  restored.on("logout", (event) => events.push(event.type));
  await restored.logout();
  expect(events).toEqual(["logout"]);
  expect(await restored.identity()).toBeNull();
  expect(f.stored.values.size).toBe(0);
  expect(await restoreClientCredentials(f.options)).toBeNull();
  // The other agent's logout finds nothing left to remove and still succeeds.
  await again.logout();
  expect(f.tokenPosts()).toBe(2);
});

test("a normal login replaces the stored session", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  const first = f.stored.only().record;
  await forClientCredentials(f.options);
  const second = f.stored.only().record;
  expect(second.accessToken).not.toBe(first.accessToken);
  expect(second.dpopKey.d).not.toBe(first.dpopKey.d);
  expect(f.tokenPosts()).toBe(2);
  const restored = (await restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint }))!;
  expect((await restored.fetch(f.op.root + "private")).status).toBe(200);
  expect(f.tokenPosts()).toBe(2);
});

test("agents for different clients or issuers share a store without colliding", async () => {
  const f = fixture();
  const other = { clientId: "other-agent", clientSecret: "other-credential-never-stored" };
  const otherOp = createMockOp({ clientCredentials: other });
  // The same issuer URL served by a second provider instance: a different client of that issuer.
  const otherOptions = { ...f.options, ...other, fetch: otherOp.fetch };
  const first = await forClientCredentials(f.options);
  await forClientCredentials(otherOptions);
  expect(f.stored.values.size).toBe(2);
  const tokens = [...f.stored.values.values()].map((v) => (v as AgentSessionRecord).accessToken);
  await expect((await restoreClientCredentials(f.options))!.identity()).resolves.toMatchObject({
    clientId: credentials.clientId,
  });
  await expect((await restoreClientCredentials(otherOptions))!.identity()).resolves.toMatchObject({
    clientId: other.clientId,
  });
  // A different issuer for the same client has its own key, so it finds nothing.
  expect(
    await restoreClientCredentials({ ...f.options, issuer: "https://elsewhere.example/" }),
  ).toBeNull();
  await first.logout();
  expect([...f.stored.values.values()].map((v) => (v as AgentSessionRecord).accessToken)).toEqual([
    tokens[1],
  ]);
});

test("the restored boundary comes from the options, never from the record", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  f.stored.tamper((record) => {
    // Claims a record cannot make: none of these members is read.
    record.boundary = ["https://foreign.example/"];
    record.storages = ["https://foreign.example/"];
    record.webId = "https://id.example/alice#me";
  });
  const narrow = f.op.root + "narrow/";
  const before = f.op.requests.length;
  const restored = (await restoreClientCredentials({
    ...f.options,
    boundary: [narrow],
    fetch: f.noTokenEndpoint,
  }))!;
  expect(await restored.identity()).toMatchObject({ webId: null, storages: [narrow] });
  expect((await restored.fetch(narrow + "private")).status).toBe(200);
  for (const url of [f.op.root + "private", "https://foreign.example/", "https://pod.example/x"])
    expect((await restored.fetch(url)).status).toBe(401);
  for (const request of f.op.requests.slice(before))
    if (!request.url.startsWith(narrow)) {
      expect(request.headers.has("authorization")).toBe(false);
      expect(request.headers.has("dpop")).toBe(false);
    }
  expect(f.tokenPosts()).toBe(1);
});

test("a session within 30 seconds of expiry is not restored, by the clock option", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  const { record } = f.stored.only();
  const at = (now: number) =>
    restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint, clock: () => now });
  // One millisecond more than the margin is enough.
  expect(await at(record.expiresAt - SESSION_EXPIRY_MARGIN_MS - 1)).not.toBeNull();
  expect(f.stored.values.size).toBe(1);
  // Exactly the margin is not, and the useless record is deleted.
  expect(await at(record.expiresAt - SESSION_EXPIRY_MARGIN_MS)).toBeNull();
  expect(f.stored.values.size).toBe(0);
  expect(f.tokenPosts()).toBe(1);
  expect(f.refused).toEqual([]);
});

test.each([
  ["one millisecond inside the margin", -1, true],
  ["exactly at the margin", 0, false],
  ["after expiry", SESSION_EXPIRY_MARGIN_MS + 1, false],
])("restore at the expiry boundary by wall clock: %s", async (_name, offset, restores) => {
  const f = fixture();
  await forClientCredentials(f.options);
  const { record } = f.stored.only();
  freezeDate(record.expiresAt - SESSION_EXPIRY_MARGIN_MS + offset);
  const restored = await restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint });
  expect(restored !== null).toBe(restores);
  expect(f.stored.values.size).toBe(restores ? 1 : 0);
  expect(f.tokenPosts()).toBe(1);
  expect(f.refused).toEqual([]);
});

test("a token the engine considers expired fails the restore instead of being renewed", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  const { record } = f.stored.only();
  const errors: unknown[] = [];
  // The agent's clock says the token is fresh; the wall clock the engine uses says it is not.
  freezeDate(record.expiresAt);
  const restored = await restoreClientCredentials({
    ...f.options,
    fetch: f.noTokenEndpoint,
    clock: () => record.expiresAt - 120_000,
    onSessionStoreError: (error) => errors.push(error),
  });
  expect(restored).toBeNull();
  expect(f.tokenPosts()).toBe(1);
  expect(f.refused).toEqual([]);
  expect(f.stored.values.size).toBe(0);
  expect(errors).toEqual([]);
});

const otherKey = async () =>
  await crypto.subtle.exportKey(
    "jwk",
    (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]))
      .privateKey,
  );

test.each<[string, (record: Record<string, any>) => unknown]>([
  [
    "another issuer",
    (r) => {
      r.issuer = "https://evil.example/";
    },
  ],
  [
    "an issuer differing only in spelling",
    (r) => {
      r.issuer = r.issuer.slice(0, -1);
    },
  ],
  [
    "another client",
    (r) => {
      r.clientId = "other-agent";
    },
  ],
  [
    "an unknown version",
    (r) => {
      r.version = 2;
    },
  ],
  [
    "another kind",
    (r) => {
      r.kind = "cid";
    },
  ],
  [
    "a missing token",
    (r) => {
      delete r.accessToken;
    },
  ],
  [
    "an empty token",
    (r) => {
      r.accessToken = "";
    },
  ],
  [
    "a non-string token",
    (r) => {
      r.accessToken = 7;
    },
  ],
  [
    "a token that is not a header value",
    (r) => {
      r.accessToken = "secret-token\r\nx: y";
    },
  ],
  [
    "a token with a space",
    (r) => {
      r.accessToken = "secret token";
    },
  ],
  [
    "an oversized token",
    (r) => {
      r.accessToken = "t".repeat(16 * 1024 + 1);
    },
  ],
  [
    "a missing expiry",
    (r) => {
      delete r.expiresAt;
    },
  ],
  [
    "a string expiry",
    (r) => {
      r.expiresAt = String(r.expiresAt);
    },
  ],
  [
    "an infinite expiry",
    (r) => {
      r.expiresAt = Number.POSITIVE_INFINITY;
    },
  ],
  [
    "a NaN expiry",
    (r) => {
      r.expiresAt = Number.NaN;
    },
  ],
  [
    "a missing key",
    (r) => {
      delete r.dpopKey;
    },
  ],
  [
    "a null key",
    (r) => {
      r.dpopKey = null;
    },
  ],
  [
    "a string key",
    (r) => {
      r.dpopKey = "key";
    },
  ],
  [
    "a key of another type",
    (r) => {
      r.dpopKey.kty = "RSA";
    },
  ],
  [
    "a key on another curve",
    (r) => {
      r.dpopKey.crv = "P-384";
    },
  ],
  [
    "a key without x",
    (r) => {
      delete r.dpopKey.x;
    },
  ],
  [
    "a key without y",
    (r) => {
      delete r.dpopKey.y;
    },
  ],
  [
    "a public key only",
    (r) => {
      delete r.dpopKey.d;
    },
  ],
  [
    "a key that is not on the curve",
    (r) => {
      r.dpopKey.x = r.dpopKey.y;
    },
  ],
  [
    "a key that is not base64url",
    (r) => {
      r.dpopKey.d = "secret-key-material!!";
    },
  ],
  ["corrupted JSON text", () => '{"version":1,"kind":"client-cred'],
  ["an array", () => []],
  ["an empty object", () => ({})],
])("a stored record with %s means no session and is deleted", async (_name, change) => {
  const f = fixture();
  await forClientCredentials(f.options);
  const { record } = f.stored.only();
  f.stored.tamper(change);
  const errors: unknown[] = [];
  const restored = await restoreClientCredentials({
    ...f.options,
    fetch: f.noTokenEndpoint,
    onSessionStoreError: (error) => errors.push(error),
  });
  expect(restored).toBeNull();
  expect(f.stored.values.size).toBe(0);
  expect(f.tokenPosts()).toBe(1);
  // Not even discovery: a bad record is rejected before any request.
  expect(f.refused).toEqual([]);
  expect(errors).toEqual([]);
  // A login afterwards works and stores a fresh session.
  await forClientCredentials(f.options);
  expect(f.stored.only().record.accessToken).not.toBe(record.accessToken);
});

test("a stored private key that does not match its public key means no session", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  const foreign = await otherKey();
  f.stored.tamper((record) => {
    (record.dpopKey as Record<string, unknown>).d = foreign.d;
  });
  expect(await restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint })).toBeNull();
  expect(f.stored.values.size).toBe(0);
  expect(f.refused).toEqual([]);
});

test("extra JWK members in a stored key are ignored, not imported", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  const importKey = vi.spyOn(crypto.subtle, "importKey");
  f.stored.tamper((record) => {
    Object.assign(record.dpopKey as object, {
      ext: true,
      key_ops: ["sign", "verify"],
      alg: "none",
    });
  });
  const restored = (await restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint }))!;
  expect((await restored.fetch(f.op.root + "private")).status).toBe(200);
  const imported = importKey.mock.calls.find(([, jwk]) => "d" in (jwk as JsonWebKey))!;
  expect(Object.keys(imported[1] as object).sort()).toEqual(["crv", "d", "kty", "x", "y"]);
  expect(imported[3]).toBe(false);
});

test("a failed discovery during restore means no session and keeps the record", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  const { record } = f.stored.only();
  const offline: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.includes(".well-known")) throw new TypeError("network down");
    return f.noTokenEndpoint(request);
  };
  expect(await restoreClientCredentials({ ...f.options, fetch: offline })).toBeNull();
  expect(f.stored.only().record).toEqual(record);
  // An issuer that no longer offers ES256 is equally "no session", without a grant.
  const downgraded: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const response = await f.noTokenEndpoint(request);
    return request.url.includes(".well-known")
      ? Response.json({ ...(await response.json()), dpop_signing_alg_values_supported: ["EdDSA"] })
      : response;
  };
  expect(await restoreClientCredentials({ ...f.options, fetch: downgraded })).toBeNull();
  expect(f.stored.only().record).toEqual(record);
  const restored = (await restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint }))!;
  expect((await restored.fetch(f.op.root + "private")).status).toBe(200);
  expect(f.tokenPosts()).toBe(1);
  expect(f.refused).toEqual([]);
});

test("after a restore the agent renews a rejected or expiring token and stores the new one", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  const first = f.stored.only().record;
  // The server no longer knows this token (for example it was revoked there).
  f.stored.tamper((record) => {
    record.accessToken = "revoked-elsewhere";
  });
  const restored = (await restoreClientCredentials(f.options))!;
  expect(f.tokenPosts()).toBe(1);
  expect((await restored.fetch(f.op.root + "private")).status).toBe(200);
  expect(f.tokenPosts()).toBe(2);
  const second = f.stored.only().record;
  expect(second.accessToken).not.toBe("revoked-elsewhere");
  expect(second.dpopKey.d).not.toBe(first.dpopKey.d);

  // Near expiry the engine renews on the next request; that token is stored as well.
  freezeDate(second.expiresAt - 1_000);
  expect((await restored.fetch(f.op.root + "other")).status).toBe(200);
  expect(f.tokenPosts()).toBe(3);
  const third = f.stored.only().record;
  expect(third.accessToken).not.toBe(second.accessToken);
  expect(third.expiresAt).toBeGreaterThan(second.expiresAt);
  const next = (await restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint }))!;
  expect((await next.fetch(f.op.root + "private")).status).toBe(200);
  expect(f.tokenPosts()).toBe(3);
});

test("a token without an expiry is used in memory and never stored", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  expect(f.stored.values.size).toBe(1);
  const noExpiry: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const response = await f.op.fetch(request);
    if (request.url !== f.tokenEndpoint) return response;
    const { expires_in: _dropped, ...body } = await response.json();
    return Response.json(body);
  };
  const auth = await forClientCredentials({ ...f.options, fetch: noExpiry });
  expect((await auth.fetch(f.op.root + "private")).status).toBe(200);
  // The earlier record was removed before the grant and nothing replaced it.
  expect(f.stored.values.size).toBe(0);
  expect(await restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint })).toBeNull();
});

test("a store that fails to read rejects restore with its own error and no grant", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  const failure = new Error("disk unavailable");
  f.stored.failing.get = failure;
  await expect(restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint })).rejects.toBe(
    failure,
  );
  expect(f.tokenPosts()).toBe(1);
  expect(f.refused).toEqual([]);
  // The record is untouched and restores once the store works again.
  delete f.stored.failing.get;
  expect(await restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint })).not.toBeNull();
});

test("a store that fails to write or remove never breaks login or requests", async () => {
  const f = fixture();
  const failure = new Error("disk full");
  f.stored.failing.set = failure;
  f.stored.failing.remove = failure;
  const errors: unknown[] = [];
  const auth = await forClientCredentials({
    ...f.options,
    onSessionStoreError: (error) => errors.push(error),
  });
  expect(await auth.identity()).toMatchObject({ clientId: credentials.clientId });
  expect((await auth.fetch(f.op.root + "private")).status).toBe(200);
  // The removal before the grant and the write after it both failed, and both were reported.
  expect(errors).toEqual([failure, failure]);
  expect(f.stored.values.size).toBe(0);
  expect(await restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint })).toBeNull();

  // Without an observer, and with an observer that throws, login still succeeds.
  await expect(forClientCredentials(f.options)).resolves.toBeDefined();
  await expect(
    forClientCredentials({
      ...f.options,
      onSessionStoreError: () => {
        throw new Error("observer");
      },
    }),
  ).resolves.toBeDefined();
});

test("a store whose methods throw synchronously is handled like one that rejects", async () => {
  const f = fixture();
  const failure = new Error("sync failure");
  const errors: unknown[] = [];
  const store = {
    getItem: () => {
      throw failure;
    },
    setItem: () => {
      throw failure;
    },
    removeItem: () => {
      throw failure;
    },
  } as unknown as KvStore;
  const options = { ...f.options, sessionStore: store };
  const auth = await forClientCredentials({
    ...options,
    onSessionStoreError: (error) => errors.push(error),
  });
  expect((await auth.fetch(f.op.root + "private")).status).toBe(200);
  expect(errors).toEqual([failure, failure]);
  await expect(restoreClientCredentials(options)).rejects.toBe(failure);
});

test("a failed removal at logout rejects after the session is gone and the event is sent", async () => {
  const f = fixture();
  const errors: unknown[] = [];
  const auth = await forClientCredentials({
    ...f.options,
    onSessionStoreError: (error) => errors.push(error),
  });
  const events: string[] = [];
  auth.on("logout", (event) => events.push(event.type));
  const failure = new Error("read-only file system");
  f.stored.failing.remove = failure;
  await expect(auth.logout()).rejects.toBe(failure);
  expect(errors).toEqual([failure]);
  expect(events).toEqual(["logout"]);
  expect(await auth.identity()).toBeNull();
  // A later logout that can remove the record succeeds and reports nothing stale.
  delete f.stored.failing.remove;
  await expect(auth.logout()).resolves.toBeUndefined();
  expect(f.stored.values.size).toBe(0);
});

test("a removal that fails while a bad record is discarded still means no session", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  f.stored.tamper((record) => {
    record.version = 99;
  });
  const failure = new Error("cannot delete");
  f.stored.failing.remove = failure;
  const errors: unknown[] = [];
  expect(
    await restoreClientCredentials({
      ...f.options,
      fetch: f.noTokenEndpoint,
      onSessionStoreError: (error) => errors.push(error),
    }),
  ).toBeNull();
  expect(errors).toEqual([failure]);
});

test("no error or observer value carries the token, the key or the client secret", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  const { record } = f.stored.only();
  const secrets = [record.accessToken, record.dpopKey.d, credentials.clientSecret];
  const seen: unknown[] = [];
  const observe = (error: unknown) => seen.push(error);
  const attempt = async (work: () => Promise<unknown>) => {
    try {
      seen.push(await work());
    } catch (error) {
      seen.push(error);
    }
  };
  const options = { ...f.options, fetch: f.noTokenEndpoint, onSessionStoreError: observe };
  // A key that fails to import, a token that is not a header value, and a failing store.
  f.stored.tamper((r) => {
    (r.dpopKey as Record<string, unknown>).x = "not-a-coordinate";
  });
  await attempt(() => restoreClientCredentials(options));
  await forClientCredentials(f.options);
  f.stored.tamper((r) => {
    r.accessToken = `${r.accessToken}\n`;
  });
  await attempt(() => restoreClientCredentials(options));
  const auth = await forClientCredentials({ ...f.options, onSessionStoreError: observe });
  secrets.push(f.stored.only().record.accessToken, f.stored.only().record.dpopKey.d);
  f.stored.failing.get = new Error("get failed");
  f.stored.failing.set = new Error("set failed");
  f.stored.failing.remove = new Error("remove failed");
  await attempt(() => restoreClientCredentials(options));
  await attempt(() => forClientCredentials({ ...f.options, onSessionStoreError: observe }));
  await attempt(() => auth.logout());
  expect(seen.length).toBeGreaterThan(5);
  const describe = (value: unknown): string =>
    value instanceof Error
      ? [value.name, value.message, value.stack, describe(value.cause)].join("\n")
      : String(JSON.stringify(value));
  const text = seen.map(describe).join("\n");
  for (const secret of secrets) expect(text).not.toContain(secret);
  expect(f.refused).toEqual([]);
});

test.each([
  ["a null store", { sessionStore: null }, "sessionStore must be a key-value store"],
  ["a store without getItem", { sessionStore: { setItem() {}, removeItem() {} } }, "sessionStore"],
  ["a store without setItem", { sessionStore: { getItem() {}, removeItem() {} } }, "sessionStore"],
  ["a store without removeItem", { sessionStore: { getItem() {}, setItem() {} } }, "sessionStore"],
  ["a non-function observer", { onSessionStoreError: "log" }, "onSessionStoreError must be"],
])("session options are validated before any request: %s", async (_name, extra, message) => {
  const f = fixture();
  const options = { ...f.options, ...extra } as unknown as ClientCredentialsOptions;
  await expect(forClientCredentials(options)).rejects.toThrow(message);
  await expect(restoreClientCredentials(options)).rejects.toThrow(message);
  expect(f.op.requests.length).toBe(0);
});

test("restore requires a session store and validates like a login", async () => {
  const f = fixture();
  const { sessionStore: _store, ...withoutStore } = f.options;
  await expect(restoreClientCredentials(withoutStore)).rejects.toThrow(
    "restoreClientCredentials requires a sessionStore",
  );
  await expect(restoreClientCredentials({ ...f.options, boundary: [] })).rejects.toThrow(
    "boundary",
  );
  await expect(restoreClientCredentials({ ...f.options, clientSecret: "" })).rejects.toThrow(
    "clientSecret",
  );
  await expect(
    restoreClientCredentials({ ...f.options, issuer: "http://op.example/" }),
  ).rejects.toThrow();
  expect(f.op.requests.length).toBe(0);
  expect(f.stored.calls).toEqual([]);
});

test("CID agents refuse a session store instead of ignoring it", async () => {
  const f = fixture();
  await expect(
    forCid({
      documentUrl: "https://agent.example/id",
      keyId: "https://agent.example/id#key",
      privateKey: {} as CryptoKey,
      boundary: [f.op.root],
      sessionStore: f.stored.store,
    } as Parameters<typeof forCid>[0]),
  ).rejects.toThrow("CID agents do not persist sessions");
  expect(f.stored.calls).toEqual([]);
});

test("agents composed without a session store have nothing to restore", async () => {
  const op = createMockOp({ clientCredentials: credentials });
  const hooks = { challenge: vi.fn(), session: vi.fn() };
  const policy = { boundary: { roots: [op.root], automatic: false }, fetch: op.fetch };
  const plain = createAgentProviders(
    policy,
    { kind: "client-credentials", issuer: op.issuer, ...credentials },
    hooks,
  );
  expect(await plain.restore()).toBe(false);
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
  ]);
  const cid = createAgentProviders(
    policy,
    {
      kind: "cid",
      cid: {
        documentUrl: "https://agent.example/id",
        keyId: "https://agent.example/id#key",
        privateKey: keys.privateKey,
      },
    },
    hooks,
  );
  expect(await cid.restore()).toBe(false);
  await cid.logout();
  expect(hooks.session).not.toHaveBeenCalled();
  expect(op.requests.length).toBe(0);
});

test("the engine cache mirrors only tokens whose key this session generated", async () => {
  const stored = recordingStore();
  const session = createAgentSession({
    store: stored.store,
    issuer: "https://op.example/",
    clientId: "test-agent",
    clock: Date.now,
  });
  const foreign = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const token = { accessToken: "in-memory-only", dpopKey: foreign, expiresAt: Date.now() + 60_000 };
  await session.tokenStore.setItem("k", { generation: 0, value: token });
  expect(await session.tokenStore.getItem("k")).toEqual({ generation: 0, value: token });
  expect(await session.tokenStore.getItem("other")).toBeNull();
  expect(stored.values.size).toBe(0);
  // The exported key is forgotten once its token was written: a second write stores nothing.
  const pair = await session.generateDpopKey();
  expect(pair.privateKey.extractable).toBe(false);
  const own = { accessToken: "stored-once", dpopKey: pair, expiresAt: Date.now() + 60_000 };
  await session.tokenStore.setItem("k", { generation: 0, value: own });
  expect(stored.only().record.accessToken).toBe("stored-once");
  stored.values.clear();
  await session.tokenStore.setItem("k", { generation: 0, value: own });
  expect(stored.values.size).toBe(0);
  session.seed("seeded", 3, token);
  expect(await session.tokenStore.getItem("seeded")).toEqual({ generation: 3, value: token });
  session.unseed();
  expect(await session.tokenStore.getItem("seeded")).toBeNull();
});

test("record parsing copies only known members", () => {
  const record = {
    version: 1,
    kind: "client-credentials",
    issuer: "https://op.example/",
    clientId: "agent",
    accessToken: "token",
    expiresAt: 1,
    dpopKey: { kty: "EC", crv: "P-256", x: "x", y: "y", d: "d", ext: true },
    clientSecret: "must not survive",
  };
  expect(parseAgentSessionRecord(record, "https://op.example/", "agent")).toEqual({
    version: 1,
    kind: "client-credentials",
    issuer: "https://op.example/",
    clientId: "agent",
    accessToken: "token",
    expiresAt: 1,
    dpopKey: { kty: "EC", crv: "P-256", x: "x", y: "y", d: "d" },
  });
  for (const value of [null, undefined, "text", 7, true])
    expect(parseAgentSessionRecord(value, "https://op.example/", "agent")).toBeNull();
});
