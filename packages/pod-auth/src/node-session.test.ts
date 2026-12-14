// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { createHash } from "node:crypto";
import { afterEach, expect, test, vi } from "vitest";
import {
  type AgentSessionRecord,
  type AgentSessionSecrets,
  agentSessionSeal,
  createAgentSession,
  MAX_SESSION_LIFETIME_MS,
  MIN_SEALING_SECRET_LENGTH,
  parseAgentSessionSecrets,
  SESSION_EXPIRY_MARGIN_MS,
  SESSION_STORE_TIMEOUT_MS,
} from "./agent-session.js";
import {
  type ClientCredentialsOptions,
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
function recordingStore(
  sealing = { issuer: "https://op.example/", ...credentials } as {
    issuer: string;
    clientId: string;
    clientSecret: string;
  },
) {
  const values = new Map<string, {}>();
  const calls: string[] = [];
  const failing: { get?: unknown; set?: unknown; remove?: unknown } = {};
  const seal = agentSessionSeal(sealing);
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
  /** The single stored record: as stored (`sealed`) and opened with the right secret (`record`). */
  const only = async () => {
    expect(values.size).toBe(1);
    const [key, value] = [...values][0]!;
    const record = await seal.open(value);
    expect(record).not.toBeNull();
    return { key, sealed: value as AgentSessionRecord, record: record! };
  };
  /** Change the secrets and seal them again, as only a holder of the client secret can. */
  const tamper = async (change: (record: Record<string, any>) => void) => {
    const { key, record } = await only();
    const copy = structuredClone(record) as Record<string, any>;
    change(copy);
    values.set(key, await seal.seal(copy as AgentSessionSecrets));
  };
  /** Change the stored record itself, as anyone who can write the store can. */
  const tamperSealed = async (change: (record: Record<string, any>) => unknown) => {
    const { key, sealed } = await only();
    const copy = structuredClone(sealed) as Record<string, any>;
    values.set(key, (change(copy) ?? copy) as {});
  };
  return { store, values, calls, failing, only, tamper, tamperSealed, seal };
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
function storedThumbprint(record: AgentSessionSecrets) {
  const { crv, kty, x, y } = record.dpopKey;
  return createHash("sha256").update(JSON.stringify({ crv, kty, x, y })).digest("base64url");
}
/** Replace one character of a base64url string with a different valid one. */
const flip = (text: string, at = 0) => {
  const index = at < 0 ? text.length + at : at;
  return text.slice(0, index) + (text[index] === "A" ? "B" : "A") + text.slice(index + 1);
};
const freezeDate = (now: number) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
};

test("a second agent restores the stored session with no token request and the same DPoP key", async () => {
  const f = fixture();
  const importKey = vi.spyOn(crypto.subtle, "importKey");
  const first = await forClientCredentials(f.options);
  expect(f.tokenPosts()).toBe(1);
  const { record } = await f.stored.only();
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
  expect((await f.stored.only()).record).toEqual(record);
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

test("the stored record is sealed: no client secret, and no readable token or key", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  const { key, sealed, record } = await f.stored.only();
  expect(Object.keys(sealed).sort()).toEqual([
    "clientId",
    "issuer",
    "iv",
    "kind",
    "sealed",
    "version",
  ]);
  expect(sealed).toMatchObject({
    version: 2,
    kind: "client-credentials",
    issuer: f.op.issuer,
    clientId: credentials.clientId,
  });
  expect(sealed.iv).toMatch(/^[A-Za-z0-9_-]{16}$/);
  // Inside, exactly the token, its expiry and the five private JWK members.
  expect(Object.keys(record).sort()).toEqual(["accessToken", "dpopKey", "expiresAt"]);
  expect(Object.keys(record.dpopKey).sort()).toEqual(["crv", "d", "kty", "x", "y"]);
  const serialized = JSON.stringify([...f.stored.values]);
  for (const hidden of [
    credentials.clientSecret,
    Buffer.from(credentials.clientSecret).toString("base64"),
    Buffer.from(credentials.clientSecret).toString("base64url"),
    "clientSecret",
    record.accessToken,
    record.dpopKey.d,
    record.dpopKey.x,
  ])
    expect(serialized).not.toContain(hidden);
  // The store key is a hash: it names neither the issuer nor the client.
  expect(key).toMatch(/^pod-auth-agent-session:[0-9a-f]{64}$/);
  // Every write uses a new nonce, so equal contents never produce equal records.
  await forClientCredentials(f.options);
  expect((await f.stored.only()).sealed.iv).not.toBe(sealed.iv);
});

test("a session does not restore with another client secret, and the record is deleted", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  const restored = await restoreClientCredentials({
    ...f.options,
    clientSecret: "not-the-secret-that-sealed-it",
    fetch: f.noTokenEndpoint,
  });
  expect(restored).toBeNull();
  expect(f.stored.values.size).toBe(0);
  expect(f.tokenPosts()).toBe(1);
  expect(f.refused).toEqual([]);
});

test.each<[string, (record: Record<string, any>, other: Record<string, any>) => unknown]>([
  ["another issuer", (r) => void Object.assign(r, { issuer: "https://evil.example/" })],
  [
    "an issuer differing only in spelling",
    (r) => void Object.assign(r, { issuer: r.issuer.slice(0, -1) }),
  ],
  ["another client", (r) => void Object.assign(r, { clientId: "other-agent" })],
  ["the unsealed version", (r) => void Object.assign(r, { version: 1 })],
  ["an unknown version", (r) => void Object.assign(r, { version: 3 })],
  ["another kind", (r) => void Object.assign(r, { kind: "cid" })],
  ["a missing nonce", (r) => void Reflect.deleteProperty(r, "iv")],
  ["a non-string nonce", (r) => void Object.assign(r, { iv: 7 })],
  ["a short nonce", (r) => void Object.assign(r, { iv: r.iv.slice(1) })],
  ["a nonce that is not base64url", (r) => void Object.assign(r, { iv: `${r.iv.slice(1)}!` })],
  ["a changed nonce", (r) => void Object.assign(r, { iv: flip(r.iv) })],
  ["another record's nonce", (r, other) => void Object.assign(r, { iv: other.iv })],
  ["a missing ciphertext", (r) => void Reflect.deleteProperty(r, "sealed")],
  ["a non-string ciphertext", (r) => void Object.assign(r, { sealed: {} })],
  ["an empty ciphertext", (r) => void Object.assign(r, { sealed: "" })],
  ["a ciphertext that is not base64url", (r) => void Object.assign(r, { sealed: `${r.sealed}=` })],
  ["a ciphertext of impossible length", (r) => void Object.assign(r, { sealed: `${r.sealed}A` })],
  ["an oversized ciphertext", (r) => void Object.assign(r, { sealed: "A".repeat(64 * 1024 + 1) })],
  [
    "a changed first ciphertext character",
    (r) => void Object.assign(r, { sealed: flip(r.sealed) }),
  ],
  [
    "a changed final ciphertext character",
    (r) => void Object.assign(r, { sealed: flip(r.sealed, -3) }),
  ],
  ["a truncated ciphertext", (r) => void Object.assign(r, { sealed: r.sealed.slice(0, -4) })],
  ["another record's ciphertext", (r, other) => void Object.assign(r, { sealed: other.sealed })],
  ["corrupted JSON text", () => '{"version":2,"kind":"client-cred'],
  ["an array", () => []],
  ["an empty object", () => ({})],
])("a stored record with %s does not open: no session, and it is deleted", async (_name, change) => {
  const f = fixture();
  await forClientCredentials(f.options);
  const other = (await f.stored.only()).sealed;
  await forClientCredentials(f.options);
  await f.stored.tamperSealed((record) => change(record, other));
  const errors: unknown[] = [];
  const restored = await restoreClientCredentials({
    ...f.options,
    fetch: f.noTokenEndpoint,
    onSessionStoreError: (error) => errors.push(error),
  });
  expect(restored).toBeNull();
  expect(f.stored.values.size).toBe(0);
  expect(f.tokenPosts()).toBe(2);
  expect(f.refused).toEqual([]);
  expect(errors).toEqual([]);
});

test.each([
  ["an unsealed record with a token and key of the writer's choosing", false],
  ["a record sealed with a key the writer chose", true],
])("a planted record (%s) is never used", async (_name, sealedByWriter) => {
  const f = fixture();
  // The attacker has their own valid session at the same issuer and can write the store.
  const attacker = { clientId: "attacker-agent", clientSecret: "attacker-credential" };
  const attackerOp = createMockOp({ clientCredentials: attacker });
  const theirs = recordingStore({ issuer: f.op.issuer, ...attacker });
  await forClientCredentials({
    ...f.options,
    ...attacker,
    fetch: attackerOp.fetch,
    sessionStore: theirs.store,
  });
  const planted = (await theirs.only()).record;
  await forClientCredentials(f.options);
  const { key } = await f.stored.only();
  f.stored.values.set(
    key,
    sealedByWriter
      ? await agentSessionSeal({
          issuer: f.op.issuer,
          clientId: credentials.clientId,
          clientSecret: "guessed-wrong",
        }).seal(planted)
      : {
          version: 1,
          kind: "client-credentials",
          issuer: f.op.issuer,
          clientId: credentials.clientId,
          ...planted,
        },
  );
  const before = f.op.requests.length;
  expect(await restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint })).toBeNull();
  expect(f.stored.values.size).toBe(0);
  // Nothing was sent anywhere, so the planted token never left the process.
  expect(f.op.requests.length).toBe(before);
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
  expect(privateExports[0]!.d).toBe((await f.stored.only()).record.dpopKey.d);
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
  const first = (await f.stored.only()).record;
  await forClientCredentials(f.options);
  const second = (await f.stored.only()).record;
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
  const tokens = [...f.stored.values.values()].map((v) => (v as AgentSessionRecord).sealed);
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
  expect([...f.stored.values.values()].map((v) => (v as AgentSessionRecord).sealed)).toEqual([
    tokens[1],
  ]);
});

test("the restored boundary comes from the options, never from the record", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  await f.stored.tamper((record) => {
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
  const { record } = await f.stored.only();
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
  const { record } = await f.stored.only();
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
  const { record } = await f.stored.only();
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

test.each<[string, (record: Record<string, any>) => void]>([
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
  [
    "a token with a comma",
    (r) => {
      r.accessToken = "token,other";
    },
  ],
  [
    "a quoted token",
    (r) => {
      r.accessToken = '"token"';
    },
  ],
  [
    "a token with padding in the middle",
    (r) => {
      r.accessToken = "to=ken";
    },
  ],
  [
    "a token of padding only",
    (r) => {
      r.accessToken = "==";
    },
  ],
  [
    "an expiry further ahead than a day",
    (r) => {
      r.expiresAt = Date.now() + MAX_SESSION_LIFETIME_MS + 60_000;
    },
  ],
  [
    "an absurdly distant expiry",
    (r) => {
      r.expiresAt = 1e300;
    },
  ],
  [
    "a negative expiry",
    (r) => {
      r.expiresAt = -1;
    },
  ],
])("a correctly sealed record with %s means no session and is deleted", async (_name, change) => {
  const f = fixture();
  await forClientCredentials(f.options);
  const { record } = await f.stored.only();
  await f.stored.tamper(change);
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
  expect((await f.stored.only()).record.accessToken).not.toBe(record.accessToken);
});

test("a stored private key that does not match its public key means no session", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  const foreign = await otherKey();
  await f.stored.tamper((record) => {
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
  await f.stored.tamper((record) => {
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
  const { record } = await f.stored.only();
  const offline: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.includes(".well-known")) throw new TypeError("network down");
    return f.noTokenEndpoint(request);
  };
  expect(await restoreClientCredentials({ ...f.options, fetch: offline })).toBeNull();
  expect((await f.stored.only()).record).toEqual(record);
  // An issuer that no longer offers ES256 is equally "no session", without a grant.
  const downgraded: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const response = await f.noTokenEndpoint(request);
    return request.url.includes(".well-known")
      ? Response.json({ ...(await response.json()), dpop_signing_alg_values_supported: ["EdDSA"] })
      : response;
  };
  expect(await restoreClientCredentials({ ...f.options, fetch: downgraded })).toBeNull();
  expect((await f.stored.only()).record).toEqual(record);
  const restored = (await restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint }))!;
  expect((await restored.fetch(f.op.root + "private")).status).toBe(200);
  expect(f.tokenPosts()).toBe(1);
  expect(f.refused).toEqual([]);
});

test("after a restore the agent renews a rejected or expiring token and stores the new one", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  const first = (await f.stored.only()).record;
  // The server no longer knows this token (for example it was revoked there).
  await f.stored.tamper((record) => {
    record.accessToken = "revoked-elsewhere";
  });
  const restored = (await restoreClientCredentials(f.options))!;
  expect(f.tokenPosts()).toBe(1);
  expect((await restored.fetch(f.op.root + "private")).status).toBe(200);
  expect(f.tokenPosts()).toBe(2);
  const second = (await f.stored.only()).record;
  expect(second.accessToken).not.toBe("revoked-elsewhere");
  expect(second.dpopKey.d).not.toBe(first.dpopKey.d);

  // Near expiry the engine renews on the next request; that token is stored as well.
  freezeDate(second.expiresAt - 1_000);
  expect((await restored.fetch(f.op.root + "other")).status).toBe(200);
  expect(f.tokenPosts()).toBe(3);
  const third = (await f.stored.only()).record;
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
  await f.stored.tamperSealed((record) => {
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
  const { record } = await f.stored.only();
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
  await f.stored.tamper((r) => {
    (r.dpopKey as Record<string, unknown>).x = "not-a-coordinate";
  });
  await attempt(() => restoreClientCredentials(options));
  await forClientCredentials(f.options);
  await f.stored.tamper((r) => {
    r.accessToken = `${r.accessToken}\n`;
  });
  await attempt(() => restoreClientCredentials(options));
  const auth = await forClientCredentials({ ...f.options, onSessionStoreError: observe });
  secrets.push(
    (await f.stored.only()).record.accessToken,
    (await f.stored.only()).record.dpopKey.d,
  );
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
    ...credentials,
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
  expect((await stored.only()).record.accessToken).toBe("stored-once");
  stored.values.clear();
  await session.tokenStore.setItem("k", { generation: 0, value: own });
  expect(stored.values.size).toBe(0);
  session.seed("seeded", 3, token);
  expect(await session.tokenStore.getItem("seeded")).toEqual({ generation: 3, value: token });
  session.unseed();
  expect(await session.tokenStore.getItem("seeded")).toBeNull();
});

test("secrets parsing copies only known members", () => {
  const secrets = {
    accessToken: "token.with-all_allowed~chars+/==",
    expiresAt: 1,
    dpopKey: { kty: "EC", crv: "P-256", x: "x", y: "y", d: "d", ext: true },
    clientSecret: "must not survive",
  };
  expect(parseAgentSessionSecrets(secrets)).toEqual({
    accessToken: "token.with-all_allowed~chars+/==",
    expiresAt: 1,
    dpopKey: { kty: "EC", crv: "P-256", x: "x", y: "y", d: "d" },
  });
  for (const value of [null, undefined, "text", 7, true])
    expect(parseAgentSessionSecrets(value)).toBeNull();
});

test("a sealed record opens only for the issuer, client and secret that sealed it", async () => {
  const binding = { issuer: "https://op.example/", clientId: "agent", clientSecret: "s3cret-one" };
  const secrets: AgentSessionSecrets = {
    accessToken: "token",
    expiresAt: 1,
    dpopKey: { kty: "EC", crv: "P-256", x: "x", y: "y", d: "d" },
  };
  const record = await agentSessionSeal(binding).seal(secrets);
  expect(await agentSessionSeal(binding).open(record)).toEqual(secrets);
  expect(await agentSessionSeal(binding).open(structuredClone(record))).toEqual(secrets);
  for (const other of [
    { ...binding, clientSecret: "s3cret-two" },
    { ...binding, clientSecret: `${binding.clientSecret} ` },
    { ...binding, clientId: "agent2" },
    { ...binding, issuer: "https://op.example/x/" },
  ]) {
    // Not with the record as stored, and not with its clear members rewritten to match.
    expect(await agentSessionSeal(other).open(record)).toBeNull();
    expect(
      await agentSessionSeal(other).open({
        ...record,
        issuer: other.issuer,
        clientId: other.clientId,
      }),
    ).toBeNull();
  }
  // The split between issuer and client cannot be shifted.
  expect(
    await agentSessionSeal({
      ...binding,
      issuer: 'https://op.example/","agent',
      clientId: "",
    }).open({
      ...record,
      issuer: 'https://op.example/","agent',
      clientId: "",
    }),
  ).toBeNull();
  for (const value of [null, undefined, "text", 7])
    expect(await agentSessionSeal(binding).open(value)).toBeNull();
  // Sealed contents that are not well-formed secrets do not open either.
  const nonsense = await agentSessionSeal(binding).seal({ accessToken: 7 } as never);
  expect(await agentSessionSeal(binding).open(nonsense)).toBeNull();
});

test("a token the issuer says lives longer than a day is never stored", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  expect(f.stored.values.size).toBe(1);
  const lifetime =
    (seconds: number): typeof fetch =>
    async (input, init) => {
      const request = new Request(input, init);
      const response = await f.op.fetch(request);
      if (request.url !== f.tokenEndpoint) return response;
      return Response.json({ ...(await response.json()), expires_in: seconds });
    };
  const day = MAX_SESSION_LIFETIME_MS / 1000;
  const long = await forClientCredentials({ ...f.options, fetch: lifetime(day + 3600) });
  expect((await long.fetch(f.op.root + "private")).status).toBe(200);
  expect(f.stored.values.size).toBe(0);
  // Up to a day is stored and restores.
  await forClientCredentials({ ...f.options, fetch: lifetime(day - 60) });
  expect(f.stored.values.size).toBe(1);
  expect(await restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint })).not.toBeNull();
});

test("the longest lifetime accepted on restore is exactly one day by the clock", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  const { record } = await f.stored.only();
  const at = (now: number) =>
    restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint, clock: () => now });
  expect(await at(record.expiresAt - MAX_SESSION_LIFETIME_MS)).not.toBeNull();
  expect(f.stored.values.size).toBe(1);
  // One millisecond more could only come from a wrong clock or a forged record.
  expect(await at(record.expiresAt - MAX_SESSION_LIFETIME_MS - 1)).toBeNull();
  expect(f.stored.values.size).toBe(0);
  expect(f.refused).toEqual([]);
});

/** A store call that never settles, as a stalled network file system or remote store would. */
const never = () => new Promise<never>(() => {});
const realSetTimeout = globalThis.setTimeout;
const fakeTimeouts = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
const settle = async <T>(work: Promise<T>): Promise<T> => {
  let done = false;
  const tracked = work.finally(() => {
    done = true;
  });
  tracked.catch(() => {});
  // Each stalled store call gives up after the timeout; nothing else here waits on a timer.
  // Real work (key generation, hashing) runs between them, so let the event loop turn as well.
  for (let round = 0; round < 5000 && !done; round++) {
    await vi.advanceTimersByTimeAsync(SESSION_STORE_TIMEOUT_MS);
    await new Promise((resolve) => realSetTimeout(resolve, 2));
  }
  expect(done).toBe(true);
  return await tracked;
};

test("a store that never answers cannot hang login, renewal or logout", async () => {
  const f = fixture();
  const errors: unknown[] = [];
  const stalled: KvStore = { getItem: never, setItem: never, removeItem: never };
  const options = {
    ...f.options,
    sessionStore: stalled,
    onSessionStoreError: (error: unknown) => errors.push(error),
  };
  fakeTimeouts();
  const auth = await settle(forClientCredentials(options));
  expect(await auth.identity()).toMatchObject({ clientId: credentials.clientId });
  // The removal before the grant and the write after it each timed out and were reported.
  expect(errors.map((error) => (error as Error).message)).toEqual([
    "Session store timed out",
    "Session store timed out",
  ]);
  expect((await auth.fetch(f.op.root + "private")).status).toBe(200);
  // A restore reports the stalled read as a store failure, without a grant.
  const posts = f.tokenPosts();
  await expect(settle(restoreClientCredentials(options))).rejects.toThrow(
    "Session store timed out",
  );
  expect(f.tokenPosts()).toBe(posts);
  // Logout finishes, and says the stored record could not be removed.
  await expect(settle(auth.logout())).rejects.toThrow("Session store timed out");
  expect(await auth.identity()).toBeNull();
});

test("a store call that answers in time is not affected by the timeout, and a late answer is ignored", async () => {
  fakeTimeouts();
  const stored = recordingStore();
  const late = Promise.withResolvers<{} | null>();
  const started = Promise.withResolvers<void>();
  const session = createAgentSession({
    store: {
      ...stored.store,
      getItem: () => {
        started.resolve();
        return late.promise;
      },
    },
    issuer: "https://op.example/",
    ...credentials,
    clock: Date.now,
    storeTimeoutMs: 20,
  });
  const loading = expect(session.load()).rejects.toThrow("Session store timed out");
  await started.promise;
  await vi.advanceTimersByTimeAsync(20);
  await loading;
  // The abandoned call settling afterwards, either way, reaches nobody.
  late.reject(new Error("late failure"));
  await vi.advanceTimersByTimeAsync(5);
  const prompt = createAgentSession({
    store: stored.store,
    issuer: "https://op.example/",
    ...credentials,
    clock: Date.now,
    storeTimeoutMs: 20,
  });
  expect(await prompt.load()).toBeNull();
  await vi.advanceTimersByTimeAsync(40);
  expect(await prompt.load()).toBeNull();
});

test("a slow write that lands after the timeout cannot outlive the logout that follows it", async () => {
  const f = fixture();
  const events: string[] = [];
  const started = Promise.withResolvers<void>();
  // A custom store with no ordering of its own, whose writes take six seconds.
  const slow: KvStore = {
    getItem: f.stored.store.getItem,
    setItem: async (key, value) => {
      events.push("set issued");
      started.resolve();
      await new Promise((resolve) => setTimeout(resolve, 6_000));
      await f.stored.store.setItem(key, value);
      events.push("set landed");
    },
    removeItem: async (key) => {
      events.push(f.stored.values.size === 0 ? "remove (nothing there)" : "remove (record)");
      await f.stored.store.removeItem(key);
    },
  };
  const errors: unknown[] = [];
  const options = {
    ...f.options,
    sessionStore: slow,
    onSessionStoreError: (error: unknown) => errors.push(error),
  };
  fakeTimeouts();
  // Login stops waiting for the write after five seconds and says so.
  const login = forClientCredentials(options);
  await started.promise;
  await vi.advanceTimersByTimeAsync(SESSION_STORE_TIMEOUT_MS);
  const auth = await login;
  expect(errors.map((error) => (error as Error).message)).toEqual(["Session store timed out"]);
  // Logout: its removal reaches the store only after the write it follows has landed.
  const logout = auth.logout();
  await vi.advanceTimersByTimeAsync(1_000);
  await logout;
  expect(events).toEqual(["remove (nothing there)", "set issued", "set landed", "remove (record)"]);
  expect(f.stored.values.size).toBe(0);
  vi.useRealTimers();
  expect(await restoreClientCredentials({ ...f.options, fetch: f.noTokenEndpoint })).toBeNull();
  expect(f.tokenPosts()).toBe(1);
  expect(f.refused).toEqual([]);
});

test("store calls reach the store one at a time in the order issued, even after their caller gave up", async () => {
  fakeTimeouts();
  const stored = recordingStore();
  const order: string[] = [];
  const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const firstStarted = Promise.withResolvers<void>();
  const secondStarted = Promise.withResolvers<void>();
  const removed = Promise.withResolvers<void>();
  let writes = 0;
  const session = createAgentSession({
    store: {
      getItem: async (key) => {
        order.push("get");
        return await stored.store.getItem(key);
      },
      setItem: async (key, value) => {
        const gate = gates[writes++]!;
        order.push("set started");
        (writes === 1 ? firstStarted : secondStarted).resolve();
        await gate.promise;
        await stored.store.setItem(key, value);
        order.push("set finished");
      },
      removeItem: async (key) => {
        order.push("remove");
        await stored.store.removeItem(key);
        if (order.includes("get")) removed.resolve();
      },
    },
    issuer: "https://op.example/",
    ...credentials,
    clock: Date.now,
    storeTimeoutMs: 30,
  });
  const write = (dpopKey: CryptoKeyPair) =>
    session.tokenStore.setItem("k", {
      generation: 0,
      value: {
        accessToken: "token",
        dpopKey,
        expiresAt: Date.now() + 60_000,
      },
    });
  // Two writes that both outlive their timeout, then a removal (the engine dropping the token)
  // and a logout, all issued while the first write is still in flight.
  const first = write(await session.generateDpopKey());
  await firstStarted.promise;
  const second = write(await session.generateDpopKey());
  const removal = session.tokenStore.removeItem("k");
  const reading = session.load().then(
    () => undefined,
    (error: Error) => error,
  );
  const logout = expect(session.logout(() => session.tokenStore.clear())).rejects.toThrow(
    "Session store timed out",
  );
  await vi.advanceTimersByTimeAsync(30);
  await Promise.all([first, second, removal, logout]);
  expect((await reading)?.message).toBe("Session store timed out");
  expect(order).toEqual(["set started"]);
  gates[0]!.resolve();
  await secondStarted.promise;
  gates[1]!.reject(new Error("second write failed late"));
  await removed.promise;
  expect(order).toEqual(["set started", "set finished", "set started", "remove", "get", "remove"]);
  expect(stored.values.size).toBe(0);
});

test("a failure while sealing is reported as a fixed error and never breaks login", async () => {
  const f = fixture();
  const errors: unknown[] = [];
  const encrypt = vi.spyOn(crypto.subtle, "encrypt");
  encrypt.mockRejectedValueOnce(new Error("operation failed: secret-token-text"));
  const auth = await forClientCredentials({
    ...f.options,
    onSessionStoreError: (error) => errors.push(error),
  });
  expect((await auth.fetch(f.op.root + "private")).status).toBe(200);
  expect(errors).toHaveLength(1);
  expect(errors[0]).toBeInstanceOf(Error);
  expect((errors[0] as Error).message).toBe("Session record could not be sealed");
  expect((errors[0] as Error).cause).toBeUndefined();
  expect(f.stored.values.size).toBe(0);
  // Without an observer the failure is equally harmless.
  encrypt.mockRejectedValueOnce(new Error("again"));
  await expect(forClientCredentials(f.options)).resolves.toBeDefined();
  expect(f.stored.values.size).toBe(0);
});

test.each([
  ["longer than a restore accepts", "t".repeat(16 * 1024 + 1)],
  ["very long", "t".repeat(400_000)],
  ["not a b64token", "token,with=separators"],
])("a token that is %s is used in memory and never stored", async (_name, token) => {
  const f = fixture();
  await forClientCredentials(f.options);
  const errors: unknown[] = [];
  const odd: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const response = await f.op.fetch(request);
    if (request.url !== f.tokenEndpoint) return response;
    return Response.json({ ...(await response.json()), access_token: token });
  };
  await forClientCredentials({
    ...f.options,
    fetch: odd,
    onSessionStoreError: (error) => errors.push(error),
  });
  expect(f.stored.values.size).toBe(0);
  expect(errors).toEqual([new Error("Access token cannot be stored")]);
  expect((errors[0] as Error).cause).toBeUndefined();
});

test("a token at the length limit is stored and restores", async () => {
  const stored = recordingStore();
  const session = createAgentSession({
    store: stored.store,
    issuer: "https://op.example/",
    ...credentials,
    clock: Date.now,
  });
  const accessToken = "t".repeat(16 * 1024);
  await session.tokenStore.setItem("k", {
    generation: 0,
    value: {
      accessToken,
      dpopKey: await session.generateDpopKey(),
      expiresAt: Date.now() + 60_000,
    },
  });
  expect((await stored.only()).record.accessToken).toBe(accessToken);
  expect((await session.load())?.accessToken).toBe(accessToken);
});

test("a client secret too short to seal with is never used to store or read a session", async () => {
  const short = {
    clientId: "short-agent",
    clientSecret: "s".repeat(MIN_SEALING_SECRET_LENGTH - 1),
  };
  const op = createMockOp({ clientCredentials: short });
  const stored = recordingStore({ issuer: op.issuer, ...short });
  const errors: unknown[] = [];
  const options = {
    issuer: op.issuer,
    ...short,
    boundary: [op.root],
    fetch: op.fetch,
    sessionStore: stored.store,
    onSessionStoreError: (error: unknown) => errors.push(error),
  };
  const auth = await forClientCredentials(options);
  expect((await auth.fetch(op.root + "private")).status).toBe(200);
  expect(errors.map((error) => (error as Error).message)).toEqual([
    "The client secret is too short to seal a stored session",
  ]);
  expect(stored.values.size).toBe(0);
  expect(stored.calls).not.toContain("set");
  // A record someone sealed under the short secret is not opened either: no guessing oracle.
  const { clientSecret: _secret, ...clear } = short;
  stored.values.set("planted", {
    version: 2,
    kind: "client-credentials",
    issuer: op.issuer,
    ...clear,
  });
  const calls = stored.calls.length;
  expect(await restoreClientCredentials(options)).toBeNull();
  expect(stored.calls.length).toBe(calls);
  await auth.logout();
  // One character more is enough.
  const enough = { clientId: "short-agent", clientSecret: "s".repeat(MIN_SEALING_SECRET_LENGTH) };
  const other = createMockOp({ clientCredentials: enough });
  stored.values.clear();
  await forClientCredentials({ ...options, ...enough, fetch: other.fetch });
  expect(stored.values.size).toBe(1);
  expect(
    await restoreClientCredentials({ ...options, ...enough, fetch: other.fetch }),
  ).not.toBeNull();
});

test("the sealing key and the key material it is derived from are never extractable", async () => {
  const importKey = vi.spyOn(crypto.subtle, "importKey");
  const deriveKey = vi.spyOn(crypto.subtle, "deriveKey");
  const seal = agentSessionSeal({
    issuer: "https://op.example/",
    clientId: "agent",
    clientSecret: "a-long-enough-client-secret",
  });
  const record = await seal.seal({
    accessToken: "token",
    expiresAt: 1,
    dpopKey: { kty: "EC", crv: "P-256", x: "x", y: "y", d: "d" },
  });
  expect(await seal.open(record)).not.toBeNull();
  // Derived once, then reused.
  expect(deriveKey).toHaveBeenCalledTimes(1);
  expect(importKey).toHaveBeenCalledTimes(1);
  expect(importKey.mock.calls[0]![0]).toBe("raw");
  expect(importKey.mock.calls[0]![3]).toBe(false);
  expect(deriveKey.mock.calls[0]![3]).toBe(false);
  expect(deriveKey.mock.calls[0]![4]).toEqual(["encrypt", "decrypt"]);
  const base = (await importKey.mock.results[0]!.value) as CryptoKey;
  const key = (await deriveKey.mock.results[0]!.value) as CryptoKey;
  expect(base.extractable).toBe(false);
  expect(key.extractable).toBe(false);
  expect(key.algorithm).toMatchObject({ name: "AES-GCM", length: 256 });
  await expect(crypto.subtle.exportKey("raw", key)).rejects.toThrow();
});

test("a record encodes bytes with the unpadded URL-safe alphabet", async () => {
  vi.spyOn(crypto.subtle, "encrypt").mockResolvedValueOnce(Uint8Array.of(251, 255).buffer);
  const seal = agentSessionSeal({ ...credentials, issuer: "https://op.example/" });
  expect((await seal.seal({} as AgentSessionSecrets)).sealed).toBe("-_8");
});

test("logout queues behind sealing itself, even outside the provider fence", async () => {
  const stored = recordingStore();
  const session = createAgentSession({
    store: stored.store,
    issuer: "https://op.example/",
    ...credentials,
    clock: Date.now,
  });
  const encrypt = crypto.subtle.encrypt.bind(crypto.subtle);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  vi.spyOn(crypto.subtle, "encrypt").mockImplementationOnce(async (...args) => {
    started.resolve();
    await release.promise;
    return encrypt(...args);
  });
  const saving = session.tokenStore.setItem("k", {
    generation: 0,
    value: {
      accessToken: "token",
      dpopKey: await session.generateDpopKey(),
      expiresAt: Date.now() + 60_000,
    },
  });
  await started.promise;
  const logout = session.logout(() => session.tokenStore.clear());
  expect(await session.tokenStore.getItem("k")).toBeNull();
  release.resolve();
  await Promise.all([saving, logout]);
  expect(stored.calls).toEqual(["set", "remove"]);
  expect(stored.values.size).toBe(0);
});

test("cancelled client-credentials restore drops a late discovery and keeps the record", async () => {
  const f = fixture();
  await forClientCredentials(f.options);
  const controller = new AbortController();
  const started = Promise.withResolvers<Request>();
  const gate = Promise.withResolvers<void>();
  const restore = restoreClientCredentials({
    ...f.options,
    signal: controller.signal,
    fetch: async (input, init) => {
      const request = new Request(input, init);
      started.resolve(request);
      await gate.promise;
      return f.noTokenEndpoint(request);
    },
  });
  const request = await started.promise;
  controller.abort(new Error("abandoned"));
  gate.resolve();
  await expect(restore).rejects.toThrow("abandoned");
  expect(request.signal.aborted).toBe(true);
  expect(f.stored.values.size).toBe(1);
  expect(f.refused).toEqual([]);
  expect(await restoreClientCredentials(f.options)).not.toBeNull();
});
