// AUTHORED-BY Claude Opus 5.5
// MOB-P4 S12: the refresh-token store seam. Native builds keep refresh tokens in the platform
// secure store; the session record in `storage.sessions` keeps everything else.
import type { RefreshSessionRecord } from "@jeswr/reactive-authentication";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { createPodAuth, type PodAuthOptions, type RefreshTokenGrant } from "./index.js";
import { StorageFailure, scopedStore } from "./kv.js";
import { memoryStore, sessionStorage } from "./sessions.js";
import { createMemoryStore, createMockOp } from "./testing.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const namespace = "refresh-tokens-test";
const webId = "https://id.example/alice#me",
  issuer = "https://op.example/",
  clientId = "https://app.example/client";

/** A locked unlock, shaped like suite-native's SecureStoreError. */
class Locked extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function tokenStore() {
  const values = new Map<string, string>();
  const grants: RefreshTokenGrant[] = [];
  let failGet: Error | undefined;
  let failSet: Error | undefined;
  const store = {
    get: vi.fn(async (grant: RefreshTokenGrant) => {
      grants.push(grant);
      if (failGet) throw failGet;
      return values.get(grant.grant) ?? null;
    }),
    set: vi.fn(async (grant: RefreshTokenGrant, token: string) => {
      grants.push(grant);
      if (failSet) throw failSet;
      values.set(grant.grant, token);
    }),
    delete: vi.fn(async (grant: RefreshTokenGrant) => {
      grants.push(grant);
      values.delete(grant.grant);
    }),
  };
  return {
    store,
    values,
    grants,
    failGet: (error?: Error) => {
      failGet = error;
    },
    failSet: (error?: Error) => {
      failSet = error;
    },
  };
}

const keyPair = () =>
  crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]) as Promise<CryptoKeyPair>;

let record: RefreshSessionRecord;
beforeAll(async () => {
  record = {
    generation: 0,
    created: Date.now(),
    refreshToken: "test-refresh",
    dpopKey: await keyPair(),
    client: { client_id: clientId },
    authorizationServer: { issuer },
    identity: { issuer, subject: "alice", webId, webIdVerified: true, audience: [clientId] },
  };
});

function setup(tokens = tokenStore()) {
  const raw = memoryStore();
  const state = scopedStore<Record<string, unknown>>(raw, namespace + ":sessions");
  const options: PodAuthOptions = {
    clientId,
    redirectUri: "https://app.example/callback",
    ui: { getWebId: async () => webId, getCode: async () => "" },
    refreshTokens: tokens.store,
  };
  const load = (withTokens = true) =>
    sessionStorage(raw, namespace, withTokens ? options : { ...options, refreshTokens: undefined });
  const credential = async (key = "account") => {
    const accounts = (await state.getItem("accounts")) as unknown as {
      key: string;
      credential: string;
    }[];
    return accounts.find((account) => account.key === key)!.credential;
  };
  const stored = async (key = "account") => await state.getItem(await credential(key));
  return { raw, state, tokens, load, credential, stored };
}

const account = { webId, issuer, selected: {}, requestUrl: issuer, context: "context" };

async function hex(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

test("records persist without their refresh token, which the token store holds per grant", async () => {
  const s = setup();
  const p = s.load();
  await p.sessions.setItem("account", record);
  const stored = await s.stored();
  expect(stored).not.toHaveProperty("refreshToken");
  expect(JSON.stringify(stored)).not.toContain("test-refresh");
  const grant = s.tokens.store.set.mock.calls[0]![0];
  expect(grant).toEqual({ issuer, webId, clientId, grant: await hex(await s.credential()) });
  expect(grant.grant).toMatch(/^[0-9a-f]{64}$/);
  expect(s.tokens.values.get(grant.grant)).toBe("test-refresh");
  // A fresh instance reads the token back from the store.
  const reloaded = s.load();
  expect(await reloaded.sessions.getItem("account")).toEqual(record);
  // Rotation keeps the grant tag and replaces only the token.
  const rotated = { ...record, refreshToken: "rotated" };
  await reloaded.sessions.setItem("account", rotated);
  expect(s.tokens.store.set.mock.calls[1]![0]).toEqual(grant);
  expect(s.tokens.values.get(grant.grant)).toBe("rotated");
  expect(await s.stored()).not.toHaveProperty("refreshToken");
  expect(await s.load().sessions.getItem("account")).toEqual(rotated);
});

test("independent grants of one account keep separate tokens; aliases share one", async () => {
  const s = setup();
  const p = s.load();
  const other = { ...record, refreshToken: "other", dpopKey: await keyPair() };
  await p.sessions.setItem("first", record);
  await p.sessions.setItem("alias", record);
  await p.sessions.setItem("second", other);
  expect(s.tokens.values.size).toBe(2);
  const reloaded = s.load();
  expect(await reloaded.sessions.getItem("first")).toEqual(record);
  expect(await reloaded.sessions.getItem("alias")).toEqual(record);
  expect(await reloaded.sessions.getItem("second")).toEqual(other);
  await reloaded.sessions.removeItem("second");
  expect(s.tokens.values.size).toBe(1);
  expect(await reloaded.sessions.getItem("first")).toEqual(record);
});

test("web builds without a token store keep the refresh token in the record, as before", async () => {
  const s = setup();
  await s.load(false).sessions.setItem("account", record);
  expect((await s.stored()) as unknown).toEqual(record);
  expect(s.tokens.store.set).not.toHaveBeenCalled();
});

test("a token stored before the token store existed moves there on the first read, even a presence check", async () => {
  const s = setup();
  await s.load(false).sessions.setItem("account", record);
  const p = s.load();
  expect(await p.present(account)).toBe(true);
  // The move checks the grant's own (empty) entry, writes, then strips the record.
  expect(s.tokens.store.get).toHaveBeenCalledOnce();
  expect(s.tokens.store.set).toHaveBeenCalledOnce();
  expect(await s.stored()).not.toHaveProperty("refreshToken");
  expect(s.tokens.values.get(await hex(await s.credential()))).toBe("test-refresh");
  expect(await p.sessions.getItem("account")).toEqual(record);
  expect(await s.load().sessions.getItem("account")).toEqual(record);
  expect(s.tokens.store.set).toHaveBeenCalledOnce();
});

test("every catalogued legacy token moves at once: superseded grants and other contexts too", async () => {
  const s = setup();
  const web = s.load(false);
  const other = { ...record, refreshToken: "other-context", dpopKey: await keyPair() };
  const replacement = { ...record, refreshToken: "replacement", dpopKey: await keyPair() };
  await web.sessions.setItem("account", record);
  await web.sessions.setItem("account", replacement); // keeps `record` as a superseded alias
  await web.sessions.setItem("second-context", other);
  await web.sessions.setItem("alias", other); // the same credential under a second key
  const keys = await web.keys();
  expect(keys.some((key) => key.startsWith("superseded:"))).toBe(true);
  // Restoring one context moves every token, without any token being read for refresh.
  const p = s.load();
  expect(await p.sessions.getItem("account")).toEqual(replacement);
  expect([...s.tokens.values.values()].sort()).toEqual(
    ["other-context", "replacement", "test-refresh"].sort(),
  );
  expect(s.tokens.store.set).toHaveBeenCalledTimes(3);
  for (const key of keys) {
    const stored = await s.state.getItem(await s.credential(key));
    expect(stored).not.toHaveProperty("refreshToken");
  }
  // Each grant reads back its own token.
  for (const [key, expected] of [
    ["second-context", other],
    ["alias", other],
  ] as const)
    expect(await s.load().sessions.getItem(key)).toEqual(expected);
});

test("a token already in the store wins over the record's legacy copy, which is only stripped", async () => {
  const s = setup();
  await s.load(false).sessions.setItem("account", record);
  s.tokens.values.set(await hex(await s.credential()), "rotated-already");
  const p = s.load();
  expect(await p.sessions.getItem("account")).toEqual({
    ...record,
    refreshToken: "rotated-already",
  });
  expect(s.tokens.store.set).not.toHaveBeenCalled();
  expect(await s.stored()).not.toHaveProperty("refreshToken");
});

test("the eager move skips records that fail validation and runs once per instance", async () => {
  const s = setup();
  const web = s.load(false);
  await web.sessions.setItem("account", record);
  await web.sessions.setItem("broken", { ...record, dpopKey: await keyPair() });
  await s.state.setItem(await s.credential("broken"), {
    ...(await s.stored("broken"))!,
    refreshToken: "",
  });
  const p = s.load();
  expect(await p.present(account)).toBe(true);
  expect(s.tokens.store.set).toHaveBeenCalledOnce();
  // Reads after the first do not repeat the catalog walk.
  s.tokens.store.get.mockClear();
  await p.present(account);
  expect(s.tokens.store.get).not.toHaveBeenCalled();
});

test("an unreadable catalog does not block the read and is retried on the next one", async () => {
  const s = setup();
  await s.load(false).sessions.setItem("account", record);
  const getItem = s.raw.getItem;
  let fail = true;
  s.raw.getItem = async (key) => {
    if (fail && JSON.parse(key)[1] === "accounts") throw new Error("read denied");
    return await getItem(key);
  };
  const p = s.load();
  await expect(p.sessions.getItem("account")).rejects.toBeInstanceOf(StorageFailure);
  fail = false;
  expect(await p.sessions.getItem("account")).toEqual(record);
  expect(await s.stored()).not.toHaveProperty("refreshToken");
});

test("a web build discards a stored record without a refresh token (the web guard holds)", async () => {
  const s = setup();
  await s.load(false).sessions.setItem("account", record);
  const { refreshToken: _token, ...rest } = record;
  await s.state.setItem(await s.credential(), rest);
  const web = s.load(false);
  expect(await web.present(account)).toBe(false);
  expect(await s.stored()).toBeNull();
  await s.state.setItem(await s.credential(), rest);
  expect(await web.sessions.getItem("account")).toBeNull();
  expect(s.tokens.store.get).not.toHaveBeenCalled();
});

test("a failed migration keeps the token in the record for the next attempt", async () => {
  const s = setup();
  await s.load(false).sessions.setItem("account", record);
  s.tokens.failSet(new Locked("full"));
  const failure = await s
    .load()
    .sessions.getItem("account")
    .catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(StorageFailure);
  expect((failure as StorageFailure).cause).toEqual(new Locked("full"));
  expect(((await s.stored()) as unknown as RefreshSessionRecord).refreshToken).toBe("test-refresh");
  s.tokens.failSet();
  expect(await s.load().sessions.getItem("account")).toEqual(record);
  expect(await s.stored()).not.toHaveProperty("refreshToken");
});

test("logout reads a token still in the record in place, without migrating it", async () => {
  const s = setup();
  await s.load(false).sessions.setItem("account", record);
  const p = s.load();
  expect(await p.raw(() => p.sessions.getItem("account"))).toEqual(record);
  expect(s.tokens.store.set).not.toHaveBeenCalled();
  expect(((await s.stored()) as unknown as RefreshSessionRecord).refreshToken).toBe("test-refresh");
});

test.each([
  "cancelled",
  "background",
  "lockout",
  "failed",
])("a %s token read keeps the grant and reports the failure; presence never reads the token", async (code) => {
  const s = setup();
  await s.load().sessions.setItem("account", record);
  s.tokens.failGet(new Locked(code));
  const p = s.load();
  const failure = await p.sessions.getItem("account").catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(StorageFailure);
  expect((failure as StorageFailure).cause).toEqual(new Locked(code));
  expect(s.tokens.store.delete).not.toHaveBeenCalled();
  expect(await s.stored()).not.toBeNull();
  s.tokens.store.get.mockClear();
  expect(await p.present(account)).toBe(true);
  expect(s.tokens.store.get).not.toHaveBeenCalled();
  s.tokens.failGet();
  expect(await p.sessions.getItem("account")).toEqual(record);
});

test("logout and retirement skip (and so do not revoke) a grant whose token cannot be read", async () => {
  const s = setup();
  await s.load().sessions.setItem("account", record);
  s.tokens.failGet(new Locked("cancelled"));
  const p = s.load();
  expect(await p.raw(() => p.sessions.getItem("account"))).toBeNull();
  expect(await s.stored()).not.toBeNull();
  await p.clear();
  expect(s.tokens.store.delete).toHaveBeenCalledOnce();
  expect(s.tokens.values.size).toBe(0);
  expect(await p.keys()).toEqual([]);
});

test("a token the store no longer has ends that grant", async () => {
  const s = setup();
  await s.load().sessions.setItem("account", record);
  s.tokens.values.clear();
  const p = s.load();
  expect(await p.sessions.getItem("account")).toBeNull();
  expect(await s.stored()).toBeNull();
  expect(await p.present(account)).toBe(false);
});

test.each([
  ["an empty token", { refreshToken: "" }],
  ["a non-string token", { refreshToken: 1 }],
])("a record with %s is discarded with its stored token", async (_name, corrupt) => {
  const s = setup();
  await s.load().sessions.setItem("account", record);
  await s.state.setItem(await s.credential(), { ...(await s.stored())!, ...corrupt });
  const p = s.load();
  expect(await p.present(account)).toBe(false);
  expect(s.tokens.store.delete).toHaveBeenCalledOnce();
  expect(s.tokens.values.size).toBe(0);
  expect(s.tokens.store.get).not.toHaveBeenCalled();
});

test("an invalid key pair is discarded before any token read", async () => {
  const s = setup();
  await s.load().sessions.setItem("account", record);
  const extractable = (await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  await s.state.setItem(await s.credential(), { ...(await s.stored())!, dpopKey: extractable });
  expect(await s.load().sessions.getItem("account")).toBeNull();
  expect(s.tokens.store.get).not.toHaveBeenCalled();
  expect(s.tokens.store.delete).toHaveBeenCalledOnce();
});

test("a failed token write stores no record, and the catalogued grant reads as missing", async () => {
  const s = setup();
  s.tokens.failSet(new Locked("stale"));
  const p = s.load();
  await expect(p.sessions.setItem("account", record)).rejects.toBeInstanceOf(StorageFailure);
  expect(await s.stored()).toBeNull();
  expect(await p.sessions.getItem("account")).toBeNull();
  expect(s.tokens.store.get).not.toHaveBeenCalled();
  // Logout still finds the catalogued grant and deletes any token written for it.
  await p.clear();
  expect(s.tokens.store.delete).toHaveBeenCalledOnce();
});

test("removal and clear delete the token with the record", async () => {
  const s = setup();
  const p = s.load();
  await p.sessions.setItem("account", record);
  await p.sessions.removeItem("account");
  expect(s.tokens.values.size).toBe(0);
  expect(await s.stored()).toBeNull();
  await p.sessions.setItem("account", record);
  await p.clear();
  expect(s.tokens.values.size).toBe(0);
  expect(s.tokens.store.delete).toHaveBeenCalledTimes(2);
});

test("a rejected login attempt deletes the token of the grant it installed", async () => {
  const s = setup();
  const p = s.load();
  await p.sessions.setItem("kept", { ...record, dpopKey: await keyPair() });
  await p.exclusive(async () => await p.begin({}));
  await p.sessions.setItem("account", record);
  expect(s.tokens.values.size).toBe(2);
  await p.discard();
  p.end();
  expect(s.tokens.values.size).toBe(1);
  const deleted = s.tokens.store.delete.mock.calls[0]![0];
  expect(deleted).toMatchObject({ issuer, webId, clientId });
  expect(await p.sessions.getItem("kept")).not.toBeNull();
});

function fixture(config: Parameters<typeof createMockOp>[0] = {}) {
  const op = createMockOp({ refreshTokens: true, revocation: true, ...config });
  vi.stubGlobal("fetch", op.fetch);
  const values = new Map<string, {}>();
  const sessions = {
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: {}) => {
      values.set(key, structuredClone(value));
    },
    removeItem: async (key: string) => {
      values.delete(key);
    },
  };
  const tokens = tokenStore();
  const options: PodAuthOptions = {
    clientId: op.clientId,
    redirectUri: op.redirectUri,
    storage: { sessions, caches: createMemoryStore() },
    boundary: { roots: [op.root], automatic: false },
    ui: { getWebId: vi.fn(async () => op.webId!), getCode: vi.fn(op.getCode) },
    refreshTokens: tokens.store,
  };
  const load = (withTokens = true) =>
    createPodAuth(withTokens ? options : { ...options, refreshTokens: undefined });
  const records = () =>
    [...values.values()].filter(
      (value) => typeof value === "object" && "dpopKey" in value,
    ) as RefreshSessionRecord[];
  return { op, options, load, values, tokens, records };
}

test("login and restore run on the token store; no stored record carries a refresh token", async () => {
  const f = fixture();
  await f.load().login();
  expect(f.records()).toHaveLength(1);
  expect(f.records()[0]).not.toHaveProperty("refreshToken");
  const [issued] = [...f.tokens.values.values()];
  expect(issued).toEqual(expect.any(String));
  const restored = f.load();
  expect((await restored.restore())?.webId).toBe(f.op.webId);
  expect(f.op.stats.refreshes).toBe(1);
  expect(f.op.stats.reuse).toBe(0);
  expect(f.tokens.store.get).toHaveBeenCalledOnce();
  // The rotated token replaced the consumed one in the store.
  expect([...f.tokens.values.values()]).not.toContain(issued);
  expect(f.tokens.values.size).toBe(1);
  expect(f.records()[0]).not.toHaveProperty("refreshToken");
  expect((await restored.fetch(f.op.root + "private")).status).toBe(200);
});

test.each([
  "cancelled",
  "background",
  "lockout",
])("a %s unlock leaves the user signed out but restorable: nothing is wiped", async (code) => {
  const f = fixture();
  await f.load().login();
  f.tokens.failGet(new Locked(code));
  const auth = f.load();
  const expired = vi.fn();
  auth.on("expired", expired);
  const failure = await auth.restore().catch((error: unknown) => error);
  expect(failure).toEqual(new Locked(code));
  expect(f.tokens.store.get).toHaveBeenCalledOnce();
  expect(expired).not.toHaveBeenCalled();
  expect(await auth.identity()).toBeNull();
  expect(await auth.remembered()).toEqual([{ webId: f.op.webId, issuer: f.op.issuer }]);
  expect(f.tokens.store.delete).not.toHaveBeenCalled();
  expect(f.records()).toHaveLength(1);
  expect(f.op.stats.refreshes).toBe(0);
  // Unlock: the same instance restores once the token can be read.
  f.tokens.failGet();
  expect((await auth.restore())?.webId).toBe(f.op.webId);
  expect(f.op.stats.refreshes).toBe(1);
});

test("a rotation the token store cannot write ends the session, as a failed IndexedDB write does", async () => {
  // The issuer has already consumed the old token, so nothing usable is left to keep.
  const f = fixture();
  await f.load().login();
  const auth = f.load();
  f.tokens.failSet(new Locked("full"));
  await expect(auth.restore()).rejects.toEqual(new Locked("full"));
  expect(f.op.stats.refreshes).toBe(1);
  expect(await auth.identity()).toBeNull();
  expect(f.records()).toHaveLength(0);
  expect(f.tokens.values.size).toBe(0);
});

test("signing out without an unlock still purges the grant and its token locally", async () => {
  const f = fixture();
  await f.load().login();
  f.tokens.failGet(new Locked("cancelled"));
  const auth = f.load();
  await auth.logout();
  expect(await auth.remembered()).toEqual([]);
  expect(f.records()).toHaveLength(0);
  expect(f.tokens.values.size).toBe(0);
  // The token was never read, so it could not be revoked.
  expect(f.op.stats.revocations).toBe(0);
});

test("signing out after an unlock revokes the token from the store", async () => {
  const f = fixture();
  await f.load().login();
  const auth = f.load();
  await auth.restore();
  await auth.logout();
  expect(f.op.stats.revocations).toBeGreaterThan(0);
  expect(f.tokens.values.size).toBe(0);
  expect(f.records()).toHaveLength(0);
});

test("a session stored by a web build moves its token to the store on the first native restore", async () => {
  const f = fixture();
  await f.load(false).login();
  expect(f.records()[0]!.refreshToken).toEqual(expect.any(String));
  const auth = f.load();
  expect((await auth.restore())?.webId).toBe(f.op.webId);
  expect(f.op.stats.reuse).toBe(0);
  expect(f.records()[0]).not.toHaveProperty("refreshToken");
  expect(f.tokens.values.size).toBe(1);
  expect((await f.load().restore())?.webId).toBe(f.op.webId);
  expect(f.op.stats.refreshes).toBe(2);
});

test.each([
  null,
  {},
  { get: async () => null, set: async () => {} },
])("refreshTokens must supply get, set and delete (%j)", (refreshTokens) => {
  expect(() =>
    createPodAuth({
      clientId,
      redirectUri: "https://app.example/callback",
      ui: { getWebId: async () => webId, getCode: async () => "" },
      refreshTokens: refreshTokens as never,
    }),
  ).toThrow("refreshTokens requires get, set and delete");
});
