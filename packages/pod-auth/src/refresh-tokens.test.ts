// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// MOB-P4 S12: the refresh-token store seam. Native builds keep refresh tokens in the platform
// secure store; the session record in `storage.sessions` keeps everything else.
import { type RefreshSessionRecord, withLock } from "@jeswr/reactive-authentication";
import { afterEach, assert, beforeAll, expect, test, vi } from "vitest";
import {
  createPodAuth,
  OwnershipChangedError,
  type PodAuthOptions,
  type RefreshTokenGrant,
} from "./index.js";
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
  let peak = 0;
  let failGet: Error | undefined;
  let failSet: Error | undefined;
  const store = {
    get: vi.fn(async (grant: RefreshTokenGrant, _options?: { signal?: AbortSignal }) => {
      grants.push(grant);
      if (failGet) throw failGet;
      return values.get(grant.grant) ?? null;
    }),
    set: vi.fn(async (grant: RefreshTokenGrant, token: string) => {
      grants.push(grant);
      if (failSet) throw failSet;
      if (!values.has(grant.grant) && values.size >= 32) throw new Locked("full");
      values.set(grant.grant, token);
      peak = Math.max(peak, values.size);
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
    peak: () => peak,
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
  return { op, options, load, values, tokens, records, sessions, hint: { webId: op.webId! } };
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

test("restore hands its cancellation signal to the token read, so an unlock prompt can be dismissed", async () => {
  // sst-8769 / sst-nmgf: the restore's AbortSignal reaches the secure-store read.
  const f = fixture();
  await f.load().login();
  const auth = f.load();
  let seen: AbortSignal | undefined;
  let prompt!: () => void;
  const shown = new Promise<void>((resolve) => {
    prompt = resolve;
  });
  f.tokens.store.get.mockImplementationOnce(
    async (_grant: RefreshTokenGrant, options?: { signal?: AbortSignal }) => {
      seen = options?.signal;
      prompt();
      // A store that honours the signal dismisses its prompt and rejects.
      return await new Promise<string | null>((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () => reject(new Locked("cancelled")), {
          once: true,
        });
      });
    },
  );
  const controller = new AbortController();
  const restoring = auth.restore({ signal: controller.signal }).catch((error: unknown) => error);
  await shown;
  expect(seen).toBeInstanceOf(AbortSignal);
  expect(seen!.aborted).toBe(false);
  controller.abort(new Error("user cancelled"));
  expect(await restoring).toEqual(new Error("user cancelled"));
  expect(seen!.aborted).toBe(true);
  // Nothing was wiped: the next restore reads the token again and succeeds.
  expect(f.records()).toHaveLength(1);
  expect(f.tokens.store.delete).not.toHaveBeenCalled();
  expect((await auth.restore())?.webId).toBe(f.op.webId);
  // Reads outside a restore (logout's revocation read) carry no options.
  f.tokens.store.get.mockClear();
  await auth.logout();
  for (const call of f.tokens.store.get.mock.calls) expect(call).toHaveLength(1);
});

test("a token read during an uncancellable restore still receives the restore's signal", async () => {
  const f = fixture();
  await f.load().login();
  const auth = f.load();
  expect((await auth.restore())?.webId).toBe(f.op.webId);
  const [, options] = f.tokens.store.get.mock.calls[0] as unknown as [
    RefreshTokenGrant,
    { signal?: AbortSignal } | undefined,
  ];
  expect(options?.signal).toBeInstanceOf(AbortSignal);
  expect(options?.signal?.aborted).toBe(false);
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

test("40 same-context replacements stay within a bounded native store, preserving an independent scope", async () => {
  const f = fixture();
  const { hint } = f;
  const other = () => createPodAuth({ ...f.options, sessionScope: "other" });
  const independent = await other().login(hint);
  const first = await f.load().login(hint);
  const ids = new Set([first.grantId]);
  let current = first;
  for (let i = 0; i < 40; i++) {
    current = await f.load().login(hint, { reauthorize: true });
    ids.add(current.grantId);
    expect(f.tokens.values.size).toBe(2);
    expect(f.op.stats.revocations).toBe(i + 1);
  }
  expect(f.op.stats.authorizations).toBe(42);
  expect(ids.size).toBe(41);
  expect(f.tokens.peak()).toBe(3);
  expect(f.records()).toHaveLength(2);
  const auth = f.load();
  expect((await auth.restore())?.grantId).toBe(current.grantId);
  expect((await auth.fetch(`${f.op.root}private`)).status).toBe(200);
  expect(f.op.stats.reuse).toBe(0);
  await auth.logout();
  expect(f.tokens.values.size).toBe(1);
  const remaining = other();
  expect((await remaining.restore())?.grantId).toBe(independent.grantId);
  await remaining.logout({ scope: "session" });
  expect(f.tokens.values.size).toBe(0);
  expect(f.records()).toHaveLength(0);
  expect(f.op.stats.revocations).toBe(42);
});

test.each([
  "full",
  "token",
  "record",
  "pointer",
  "catalog",
])("a failed native replacement (%s) leaves the previous grant restorable", async (failure) => {
  const f = fixture();
  const { hint } = f;
  const first = await f.load().login(hint);
  const { sessions } = f;
  const original = sessions.setItem;
  if (failure === "full") for (let i = 0; i < 31; i++) f.tokens.values.set(`other${i}`, "other");
  if (failure === "token") f.tokens.failSet(new Locked("failed"));
  if (["record", "pointer", "catalog"].includes(failure))
    sessions.setItem = async (key, value) => {
      if (
        (failure === "record" && "dpopKey" in value) ||
        (failure === "pointer" && key.endsWith('"active"]')) ||
        (failure === "catalog" && key.endsWith('"accounts"]'))
      ) {
        sessions.setItem = original;
        throw new Error("store failure");
      }
      await original(key, value);
    };
  const before = [...f.tokens.values];
  const replacing = f.load();
  await expect(replacing.login(hint, { reauthorize: true })).rejects.toBeInstanceOf(StorageFailure);
  f.tokens.failSet();
  expect(await replacing.identity()).toBeNull();
  expect([...f.tokens.values]).toEqual(before);
  expect(f.records()).toHaveLength(1);
  expect(f.op.stats.revocations).toBe(0);
  const restored = f.load();
  expect((await restored.restore())?.grantId).toBe(first.grantId);
  expect((await restored.fetch(`${f.op.root}private`)).status).toBe(200);
  await restored.logout();
  expect(f.tokens.values.size).toBe(before.length - 1);
});

test.each([
  "cancelled",
  "revocation",
  "delete",
])("a deferred native retirement (%s) leaves a usable replacement and can finish on logout", async (failure) => {
  const f = fixture();
  const { hint } = f;
  await f.load().login(hint);
  if (failure === "cancelled") f.tokens.failGet(new Locked("cancelled"));
  if (failure === "revocation") f.op.failRevocation(true);
  if (failure === "delete") f.tokens.store.delete.mockRejectedValueOnce(new Locked("failed"));
  const replacement = await f.load().login(hint, { reauthorize: true });
  expect(f.tokens.store.get).toHaveBeenCalledOnce();
  expect(f.tokens.values.size).toBe(2);
  expect(f.records()).toHaveLength(2);
  expect(f.op.stats.revocations).toBe(failure === "cancelled" ? 0 : 1);
  f.tokens.failGet();
  f.op.failRevocation(false);
  const auth = f.load();
  expect((await auth.restore())?.grantId).toBe(replacement.grantId);
  expect((await auth.fetch(`${f.op.root}private`)).status).toBe(200);
  await auth.logout();
  expect(f.records()).toHaveLength(0);
  expect(f.tokens.values.size).toBe(0);
  expect(f.op.stats.revocations).toBe(failure === "cancelled" ? 2 : 3);
});

test.each([
  [401, "invalid_client"],
  [400, "invalid_grant"],
  [400, "unauthorized_client"],
  [400, "unsupported_token_type"],
] as const)("a permanent revocation failure (%i, %s) never blocks the next replacement", async (status, error) => {
  const f = fixture();
  const report = vi
    .fn()
    .mockImplementationOnce(() => {
      throw new Error("observer");
    })
    .mockRejectedValueOnce(new Error("async observer"));
  f.options.onError = report;
  const revoked: (string | null)[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url !== `${f.op.issuer}revoke`) return f.op.fetch(request);
    revoked.push(new URLSearchParams(await request.text()).get("token"));
    const headers = new Headers();
    if (status === 401) headers.set("www-authenticate", 'Basic realm="issuer"');
    return Response.json({ error, error_description: "private response" }, { status, headers });
  });
  let latest = await f.load().login(f.hint);
  const previous: string[] = [];
  for (let i = 0; i < 3; i++) {
    previous.push(...f.tokens.values.values());
    latest = await f.load().login(f.hint, { reauthorize: true });
    expect(revoked).toEqual(previous);
    expect(f.tokens.values.size).toBe(1);
    expect(f.records()).toHaveLength(1);
    expect(report).toHaveBeenCalledTimes(i + 1);
    const warning = report.mock.calls[i]?.[0];
    expect(warning).toBeInstanceOf(Error);
    expect(warning.message).toBe(
      "Previous grant removed locally without confirmed issuer revocation",
    );
    expect(warning.cause).toBeUndefined();
  }
  expect(f.op.stats.authorizations).toBe(4);
  expect(f.tokens.peak()).toBe(2);
  const auth = f.load();
  expect((await auth.restore())?.grantId).toBe(latest.grantId);
  // Normal logout still reports the issuer's refusal after local cleanup.
  await expect(auth.logout()).rejects.toThrow();
  expect(revoked).toHaveLength(4);
  expect(f.tokens.values.size).toBe(0);
  expect(report).toHaveBeenCalledTimes(3);
});

test.each([
  [429, "invalid_client"],
  [407, "invalid_client"],
  [408, "invalid_grant"],
  [425, "unauthorized_client"],
  [403, "invalid_client"],
  [403, undefined],
  [404, undefined],
  [401, undefined],
  [400, undefined],
  [503, "unsupported_token_type"],
  [401, "temporarily_unavailable"],
  [400, "bad json"],
  [401, "text/html"],
] as const)("an inconclusive revocation (%i, %s) remains retryable", async (status, body) => {
  const f = fixture();
  const report = vi.fn();
  f.options.onError = report;
  await f.load().login(f.hint);
  const old = [...f.tokens.values.values()][0];
  const attempts: (string | null)[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url !== `${f.op.issuer}revoke`) return f.op.fetch(request);
    attempts.push(new URLSearchParams(await request.text()).get("token"));
    if (body === undefined) return new Response(null, { status });
    if (body === "bad json")
      return new Response("{", { status, headers: { "content-type": "application/json" } });
    if (body === "text/html")
      return new Response('{"error":"invalid_client"}', {
        status,
        headers: { "content-type": body },
      });
    return Response.json({ error: body }, { status });
  });
  const current = await f.load().login(f.hint, { reauthorize: true });
  await expect(f.load().login(f.hint, { reauthorize: true })).rejects.toThrow();
  expect(attempts).toEqual([old, old]);
  expect(f.op.stats.authorizations).toBe(2);
  expect(f.tokens.values.size).toBe(2);
  expect(f.records()).toHaveLength(2);
  vi.stubGlobal("fetch", f.op.fetch);
  expect((await f.load().restore())?.grantId).toBe(current.grantId);
  await f.load().login(f.hint, { reauthorize: true });
  expect(f.op.stats.revocations).toBe(2);
  expect(f.tokens.values.size).toBe(1);
  expect(report).not.toHaveBeenCalled();
});

test("401 headers with a stalled body do not authorize local deletion on timeout", async () => {
  const f = fixture();
  const report = vi.fn();
  f.options.onError = report;
  await f.load().login(f.hint);
  const started = Promise.withResolvers<void>();
  let finish!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      finish = controller;
    },
  });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url !== `${f.op.issuer}revoke`) return f.op.fetch(request);
    started.resolve();
    return new Response(body, { status: 401, headers: { "content-type": "application/json" } });
  });
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const login = f.load().login(f.hint, { reauthorize: true });
    await started.promise;
    await vi.advanceTimersByTimeAsync(5_000);
    await login;
  } finally {
    finish.enqueue(new TextEncoder().encode('{"error":"invalid_client"}'));
    finish.close();
    vi.useRealTimers();
  }
  expect(f.tokens.values.size).toBe(2);
  expect(f.records()).toHaveLength(2);
  expect(report).not.toHaveBeenCalled();
  vi.stubGlobal("fetch", f.op.fetch);
  await f.load().logout();
  expect(f.op.stats.revocations).toBe(2);
});

test("the retirement error observer must be callable", () => {
  const f = fixture();
  expect(() => createPodAuth({ ...f.options, onError: true as never })).toThrow("onError");
});

test("a transport error during retirement is retried before a new code is spent", async () => {
  const f = fixture();
  await f.load().login(f.hint);
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url === `${f.op.issuer}revoke`) throw new TypeError("offline");
    return f.op.fetch(request);
  });
  const replacement = await f.load().login(f.hint, { reauthorize: true });
  await expect(f.load().login(f.hint, { reauthorize: true })).rejects.toThrow();
  expect(f.op.stats.authorizations).toBe(2);
  expect(f.tokens.values.size).toBe(2);
  vi.stubGlobal("fetch", f.op.fetch);
  expect((await f.load().restore())?.grantId).toBe(replacement.grantId);
  await f.load().login(f.hint, { reauthorize: true });
  expect(f.tokens.values.size).toBe(1);
  expect(f.op.stats.revocations).toBe(2);
});

test("a partially failed retirement retry persists the removal of earlier aliases", async () => {
  const s = setup();
  const p = s.load();
  await p.sessions.setItem("first", record);
  await p.sessions.setItem("second", { ...record, dpopKey: await keyPair() });
  const first = await s.credential("first");
  const entries = (await s.state.getItem("accounts")) as unknown as { credential: string }[];
  const deferred = entries.map((entry) => ({
    ...entry,
    key: `superseded:${entry.credential}`,
    superseded: true,
    deferred: true,
    replacedFor: "main",
  }));
  await s.state.setItem("accounts", deferred);
  const remove = s.tokens.store.delete.getMockImplementation();
  assert.isDefined(remove);
  s.tokens.store.delete
    .mockImplementationOnce(remove)
    .mockRejectedValueOnce(new Locked("unavailable"));
  await expect(p.retryRetirement("main", vi.fn())).rejects.toBeInstanceOf(StorageFailure);
  expect(await s.state.getItem("accounts")).toEqual([deferred[1]]);
  expect(await s.state.getItem(first)).toBeNull();
  expect(s.tokens.values.size).toBe(1);
  await s.load().retryRetirement("main", vi.fn());
  expect(await s.state.getItem("accounts")).toEqual([]);
  expect(s.tokens.store.delete).toHaveBeenCalledTimes(3);
  expect(s.tokens.values.size).toBe(0);
});

test("a provider without revocation needs no unlock to retire a superseded token", async () => {
  const f = fixture({ revocation: false });
  const report = vi.fn();
  f.options.onError = report;
  const { hint } = f;
  await f.load().login(hint);
  f.tokens.failGet(new Locked("cancelled"));
  await f.load().login(hint, { reauthorize: true });
  expect(f.tokens.store.get).not.toHaveBeenCalled();
  expect(report).toHaveBeenCalledOnce();
  expect(f.tokens.values.size).toBe(1);
  expect(f.op.stats.revocations).toBe(0);
  await f.load().logout();
  expect(f.tokens.values.size).toBe(0);
});

test("concurrent tabs cannot retire the winning grant while one is between credential and pointer writes", async () => {
  const f = fixture();
  const { hint } = f;
  await f.load().login(hint);
  const paused = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  let written = false;
  const { sessions } = f;
  const get = sessions.getItem;
  const set = sessions.setItem;
  sessions.setItem = async (key, value) => {
    await set(key, value);
    if (typeof value === "object" && "dpopKey" in value) written = true;
  };
  sessions.getItem = async (key) => {
    if (written && key.includes("pod-auth:fence:")) {
      sessions.getItem = get;
      paused.resolve();
      await resume.promise;
    }
    return await get(key);
  };
  const loser = f.load();
  const pending = loser.login(hint, { reauthorize: true });
  await paused.promise;
  const winner = f.load();
  const accepted = await winner.login(hint, { reauthorize: true }).finally(() => resume.resolve());
  await expect(pending).rejects.toBeInstanceOf(OwnershipChangedError);
  expect(await loser.identity()).toBeNull();
  expect((await winner.fetch(`${f.op.root}private`)).status).toBe(200);
  expect((await f.load().restore())?.grantId).toBe(accepted.grantId);
  expect(f.tokens.values.size).toBe(1);
  expect(f.records()).toHaveLength(1);
  expect(f.op.stats.reuse).toBe(0);
  await winner.logout();
  expect(f.tokens.values.size).toBe(0);
  // The rejected attempt was never published. Only the two accepted grants were revoked.
  expect(f.op.stats.revocations).toBe(2);
});

test("another tab remains usable while a new native grant is being saved", async () => {
  const f = fixture();
  const { hint } = f;
  const original = f.load();
  await original.login(hint);
  const expired = vi.fn();
  original.on("expired", expired);
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const write = f.tokens.store.set.getMockImplementation()!;
  f.tokens.store.set.mockImplementationOnce(async (grant, token) => {
    started.resolve();
    await release.promise;
    await write(grant, token);
  });
  const replacing = f.load().login(hint, { reauthorize: true });
  await started.promise;
  // Observe the other tab's unlocked presence check, then let the queued provider
  // proceed. The complete fetch itself must wait for the engine's session lock.
  const read = Promise.withResolvers<boolean>();
  const { sessions } = f;
  const get = sessions.getItem;
  sessions.getItem = async (key) => {
    const value = await get(key);
    if (key.startsWith("[") && JSON.parse(key)[1].startsWith("[")) read.resolve(value !== null);
    return value;
  };
  const request = original.fetch(`${f.op.root}private`);
  const present = await read.promise;
  release.resolve();
  expect(present).toBe(true);
  expect((await request).status).toBe(200);
  expect(expired).not.toHaveBeenCalled();
  const replacement = await replacing;
  expect((await f.load().restore())?.grantId).toBe(replacement.grantId);
  expect(f.tokens.values.size).toBe(1);
});

test("a failed pointer write restores the prior owner even when native deletion is unavailable", async () => {
  const f = fixture();
  const { hint } = f;
  const initial = await f.load().login(hint);
  const { sessions } = f;
  const set = sessions.setItem;
  sessions.setItem = async (key, value) => {
    if (key.endsWith('"active"]')) {
      sessions.setItem = set;
      throw new Error("pointer unavailable");
    }
    await set(key, value);
  };
  const remove = f.tokens.store.delete.getMockImplementation()!;
  f.tokens.store.delete.mockRejectedValue(new Locked("unavailable"));
  await expect(f.load().login(hint, { reauthorize: true })).rejects.toBeInstanceOf(StorageFailure);
  expect(f.tokens.values.size).toBe(2);
  f.tokens.store.delete.mockImplementation(remove);
  const auth = f.load();
  expect((await auth.restore())?.grantId).toBe(initial.grantId);
  expect(await auth.retireIfOwnedBy(initial)).toEqual({ retired: true });
  expect(f.tokens.values.size).toBe(0);
  expect(f.records()).toHaveLength(0);
});

test("a native store unavailable for both set and delete preserves the prior session for retry", async () => {
  const f = fixture();
  const { hint } = f;
  const initial = await f.load().login(hint);
  const remove = f.tokens.store.delete.getMockImplementation()!;
  f.tokens.failSet(new Locked("unavailable"));
  f.tokens.store.delete.mockRejectedValue(new Locked("unavailable"));
  await expect(f.load().login(hint, { reauthorize: true })).rejects.toBeInstanceOf(StorageFailure);
  f.tokens.failSet();
  f.tokens.store.delete.mockImplementation(remove);
  const auth = f.load();
  expect((await auth.restore())?.grantId).toBe(initial.grantId);
  await auth.logout();
  expect(f.tokens.values.size).toBe(0);
});

test("a refused retirement is retried before another code can consume a secure-store slot", async () => {
  const f = fixture();
  const { hint } = f;
  await f.load().login(hint);
  f.tokens.failGet(new Locked("cancelled"));
  const replacement = await f.load().login(hint, { reauthorize: true });
  const failure = await f
    .load()
    .login(hint, { reauthorize: true })
    .catch((error) => error);
  expect(failure).toBeInstanceOf(StorageFailure);
  expect(failure.cause).toEqual(new Locked("cancelled"));
  expect(f.op.stats.authorizations).toBe(2);
  expect(f.tokens.values.size).toBe(2);
  f.tokens.failGet();
  expect((await f.load().restore())?.grantId).toBe(replacement.grantId);
  const another = await f.load().login(hint, { reauthorize: true });
  expect(another.grantId).not.toBe(replacement.grantId);
  expect(f.tokens.peak()).toBe(2);
  expect(f.tokens.values.size).toBe(1);
  expect(f.op.stats.revocations).toBe(2);
  await f.load().logout();
  expect(f.op.stats.revocations).toBe(3);
});

test("an access-only response cannot displace the last native refresh grant", async () => {
  const f = fixture();
  const { hint } = f;
  const first = await f.load().login(hint);
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const result = await f.op.fetch(req);
    if (req.url !== `${f.op.issuer}token`) return result;
    const { refresh_token: _omitted, ...rest } = await result.json();
    return Response.json(rest);
  });
  await expect(f.load().login(hint, { reauthorize: true })).rejects.toThrow(
    "requires a refresh token",
  );
  vi.stubGlobal("fetch", f.op.fetch);
  expect((await f.load().restore())?.grantId).toBe(first.grantId);
  expect(f.tokens.values.size).toBe(1);
});

test("a lost old token is removed without revoking the replacement", async () => {
  const f = fixture();
  const { hint } = f;
  await f.load().login(hint);
  f.tokens.values.clear();
  const accepted = await f.load().login(hint, { reauthorize: true });
  expect(f.op.stats.revocations).toBe(0);
  expect(f.records()).toHaveLength(1);
  expect((await f.load().restore())?.grantId).toBe(accepted.grantId);
});

test("logout while retirement is waiting for unlock fences the login and completes cleanup", async () => {
  const f = fixture();
  const { hint } = f;
  await f.load().login(hint);
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  f.tokens.store.get.mockImplementationOnce(async () => {
    entered.resolve();
    await release.promise;
    throw new Locked("cancelled");
  });
  const auth = f.load();
  const pending = auth.login(hint, { reauthorize: true });
  await entered.promise;
  const logout = auth.logout();
  release.resolve();
  await expect(pending).rejects.toThrow();
  await logout;
  expect(await auth.identity()).toBeNull();
  expect(f.tokens.values.size).toBe(0);
  expect(f.records()).toHaveLength(0);
  expect(await f.load().restore()).toBeNull();
});

test("native publication waits for a rotation of the grant being replaced and revokes its latest token", async () => {
  const s = setup();
  const rotating = s.load();
  const old = {
    ...record,
    authorizationServer: { issuer, revocation_endpoint: `${issuer}revoke` },
  };
  await rotating.sessions.setItem("first", old);
  const p = s.load();
  await p.begin({ reauthorize: webId });
  p.bypass("first");
  await p.sessions.setItem("first", { ...old, refreshToken: "new", dpopKey: await keyPair() });
  const order: string[] = [];
  let published!: Promise<void>;
  await withLock(await rotating.lock("first"), async () => {
    published = p.withPublicationLock(true, new AbortController().signal, async () => {
      order.push("publish");
      await p.exclusive(() => p.remember(account));
    });
    await rotating.exclusive(() =>
      rotating.sessions.setItem("first", { ...old, refreshToken: "rotated" }),
    );
    order.push("rotated");
  });
  await published;
  expect(order).toEqual(["rotated", "publish"]);
  const revoke = vi.fn();
  await p.retireReplaced(revoke);
  expect(revoke).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ refreshToken: "rotated" }),
  );
  expect((await s.load().sessions.getItem("first"))?.refreshToken).toBe("new");
  expect(s.tokens.values.size).toBe(1);
});

test("native retirement skips a newer mapping and a grant shared by a second context", async () => {
  const s = setup();
  const p = s.load();
  await p.sessions.setItem("first", record);
  await p.sessions.setItem("second", record);
  await p.begin({ reauthorize: webId });
  p.bypass("first");
  const replacement = { ...record, refreshToken: "new", dpopKey: await keyPair() };
  await p.sessions.setItem("first", replacement);
  await p.remember(account);
  const revoke = vi.fn();
  await p.retireReplaced(revoke);
  expect((await p.sessions.getItem("second"))?.refreshToken).toBe("test-refresh");
  const newer = { ...record, refreshToken: "newer", dpopKey: await keyPair() };
  await s.load().sessions.setItem("first", newer);
  await p.retireReplaced(revoke);
  expect((await p.sessions.getItem("first"))?.refreshToken).toBe("newer");
  expect(s.tokens.store.delete).not.toHaveBeenCalled();
  expect(revoke).not.toHaveBeenCalled();
});
