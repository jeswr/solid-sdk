// AUTHORED-BY Claude Opus 5.5
import { describe, expect, test, vi } from "vitest";
import {
  createRefreshTokenStore,
  createSecureStore,
  isUnlockRefused,
  type RefreshTokenGrant,
  refreshTokenKey,
  SecureStoreError,
  type SecureStorePlugin,
} from "./index.js";

const identity = {
  issuer: "https://op.example/",
  webId: "https://id.example/alice#me",
  clientId: "https://suite.example/.well-known/solid-client-id-mobile.jsonld",
};
const grantA: RefreshTokenGrant = { ...identity, grant: "a".repeat(64) };
const grantB: RefreshTokenGrant = { ...identity, grant: "b".repeat(64) };
const bob: RefreshTokenGrant = { ...grantA, webId: "https://id.example/bob#me" };

/** A native store with S3 semantics: versions survive removal as tombstones; gated reads prompt. */
function native() {
  const items = new Map<string, { value: string | null; version: number; gated: boolean }>();
  const state = {
    userPresence: true,
    prompts: 0,
    getError: undefined as string | undefined,
    setError: undefined as string | undefined,
  };
  const reject = (code: string) => Promise.reject(Object.assign(new Error("native"), { code }));
  const plugin: SecureStorePlugin = {
    takeMigrationNotice: async () => ({ signInAgain: false }),
    status: vi.fn(async () => ({
      available: true,
      userPresence: state.userPresence,
      hardwareBacked: true,
    })),
    get: vi.fn(async ({ key }) => {
      const item = items.get(key);
      if (item?.gated && item.value !== null) {
        state.prompts++;
        if (state.getError) return reject(state.getError);
      }
      return { value: item?.value ?? null, version: item?.version ?? 0 };
    }),
    set: vi.fn(async ({ key, value, userPresence, version }) => {
      if (state.setError) return reject(state.setError);
      const current = items.get(key)?.version ?? 0;
      if (version !== current) return reject("stale");
      items.set(key, { value, version: current + 1, gated: userPresence });
      return { version: current + 1 };
    }),
    remove: vi.fn(async ({ key }) => {
      const current = items.get(key)?.version ?? 0;
      items.set(key, { value: null, version: current + 1, gated: false });
      return {};
    }),
    clear: async () => ({}),
    cancel: async () => ({}),
  };
  const value = async (grant: RefreshTokenGrant) => {
    const item = items.get(await refreshTokenKey(grant));
    return item?.value == null
      ? null
      : (JSON.parse(item.value) as { v: number; tokens: Record<string, string> });
  };
  const raw = async (grant: RefreshTokenGrant) => items.get(await refreshTokenKey(grant));
  return { plugin, state, items, value, raw };
}

function setup(unlock: () => boolean | Promise<boolean> = () => true) {
  const n = native();
  const tokens = createRefreshTokenStore(createSecureStore(n.plugin), { unlock });
  return { ...n, tokens };
}

async function code(promise: Promise<unknown>) {
  const error = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(SecureStoreError);
  return (error as SecureStoreError).code;
}

describe("createRefreshTokenStore", () => {
  test("stores only refresh tokens under the S12 account key, one entry per grant", async () => {
    const s = setup();
    expect(await s.tokens.get(grantA)).toBeNull();
    await s.tokens.set(grantA, "token-a");
    await s.tokens.set(grantB, "token-b");
    await s.tokens.set(bob, "token-bob");
    expect([...s.items.keys()].sort()).toEqual(
      [await refreshTokenKey(identity), await refreshTokenKey(bob)].sort(),
    );
    expect(await s.value(grantA)).toEqual({
      v: 1,
      tokens: { [grantA.grant]: "token-a", [grantB.grant]: "token-b" },
    });
    expect(await s.tokens.get(grantA)).toBe("token-a");
    expect(await s.tokens.get(grantB)).toBe("token-b");
    expect(await s.tokens.get(bob)).toBe("token-bob");
    // A fresh instance (cold start) reads what the first wrote.
    const cold = createRefreshTokenStore(createSecureStore(s.plugin), { unlock: () => true });
    expect(await cold.get(grantB)).toBe("token-b");
  });

  test("a cold start prompts once; rotations reuse the version and never prompt", async () => {
    const s = setup();
    await s.tokens.set(grantA, "token-a");
    const cold = createRefreshTokenStore(createSecureStore(s.plugin), { unlock: () => true });
    expect(await cold.get(grantA)).toBe("token-a");
    expect(s.state.prompts).toBe(1);
    await cold.set(grantA, "rotated-1");
    await cold.set(grantA, "rotated-2");
    expect(await cold.get(grantA)).toBe("rotated-2");
    expect(s.state.prompts).toBe(1);
    expect(s.plugin.get).toHaveBeenCalledTimes(2);
    expect((await s.raw(grantA))?.version).toBe(3);
  });

  test.each([
    [true, true, true],
    [true, false, false],
    [false, true, false],
    [false, false, false],
  ])("userPresence %s and unlock %s gate the write: %s", async (presence, unlock, gated) => {
    const s = setup(async () => unlock);
    s.state.userPresence = presence;
    await s.tokens.set(grantA, "token");
    expect((await s.raw(grantA))?.gated).toBe(gated);
  });

  test("a non-boolean unlock answer never gates", async () => {
    const s = setup(() => "yes" as unknown as boolean);
    await s.tokens.set(grantA, "token");
    expect((await s.raw(grantA))?.gated).toBe(false);
  });

  test.each([
    "cancelled",
    "background",
    "lockout",
  ])("a %s unlock rejects, keeps the token, and a later get prompts again", async (refused) => {
    const s = setup();
    await s.tokens.set(grantA, "token-a");
    const cold = createRefreshTokenStore(createSecureStore(s.plugin), { unlock: () => true });
    s.state.getError = refused;
    const error = await cold.get(grantA).catch((caught: unknown) => caught);
    expect(error).toMatchObject({ code: refused });
    expect(isUnlockRefused(error)).toBe(true);
    expect(s.plugin.remove).not.toHaveBeenCalled();
    s.state.getError = undefined;
    expect(await cold.get(grantA)).toBe("token-a");
    expect(s.state.prompts).toBe(2);
  });

  test("a stale write (signed out elsewhere) rejects and drops the memory copy", async () => {
    const s = setup();
    await s.tokens.set(grantA, "token-a");
    // Another writer moves the version.
    const other = createSecureStore(s.plugin);
    const key = await refreshTokenKey(grantA);
    await other.delete(key);
    expect(await code(s.tokens.set(grantA, "rotated"))).toBe("stale");
    // The next read goes back to the store, which has nothing.
    expect(await s.tokens.get(grantA)).toBeNull();
    await s.tokens.set(grantB, "token-b");
    expect(await s.tokens.get(grantB)).toBe("token-b");
  });

  test("other write failures keep the committed memory copy", async () => {
    const s = setup();
    await s.tokens.set(grantA, "token-a");
    s.state.setError = "full";
    expect(await code(s.tokens.set(grantB, "token-b"))).toBe("full");
    s.state.setError = undefined;
    expect(await s.tokens.get(grantA)).toBe("token-a");
    expect(await s.tokens.get(grantB)).toBeNull();
    expect(s.plugin.get).toHaveBeenCalledTimes(1);
  });

  test("deleting the last grant removes the key; a deleted grant can never be written again", async () => {
    const s = setup();
    await s.tokens.set(grantA, "token-a");
    await s.tokens.delete(grantA);
    expect(s.plugin.remove).toHaveBeenCalledOnce();
    expect(await s.value(grantA)).toBeNull();
    // A refresh that was in flight when the account signed out.
    expect(await code(s.tokens.set(grantA, "late"))).toBe("stale");
    expect(await s.value(grantA)).toBeNull();
    // A new sign-in is a new grant.
    await s.tokens.set(grantB, "token-b");
    expect(await s.tokens.get(grantB)).toBe("token-b");
  });

  test("deleting one of several grants rewrites the value without prompting", async () => {
    const s = setup();
    await s.tokens.set(grantA, "token-a");
    await s.tokens.set(grantB, "token-b");
    await s.tokens.delete(grantA);
    expect(s.plugin.remove).not.toHaveBeenCalled();
    expect(await s.value(grantA)).toEqual({ v: 1, tokens: { [grantB.grant]: "token-b" } });
    expect(s.state.prompts).toBe(0);
  });

  test("deleting from a key never read deletes the whole key without a prompt", async () => {
    const s = setup();
    await s.tokens.set(grantA, "token-a");
    await s.tokens.set(grantB, "token-b");
    const cold = createRefreshTokenStore(createSecureStore(s.plugin), { unlock: () => true });
    await cold.delete(grantA);
    expect(s.state.prompts).toBe(0);
    expect(await s.value(grantA)).toBeNull();
  });

  test("a failed rewrite on delete falls back to deleting the whole key", async () => {
    const s = setup();
    await s.tokens.set(grantA, "token-a");
    await s.tokens.set(grantB, "token-b");
    s.state.setError = "failed";
    await s.tokens.delete(grantA);
    expect(await s.value(grantA)).toBeNull();
    s.state.setError = undefined;
    expect(await s.tokens.get(grantB)).toBeNull();
  });

  test("a failed whole-key delete rejects", async () => {
    const s = setup();
    vi.mocked(s.plugin.remove).mockRejectedValueOnce(
      Object.assign(new Error(), { code: "failed" }),
    );
    expect(await code(s.tokens.delete(grantA))).toBe("failed");
  });

  test("operations on one key run one at a time", async () => {
    const s = setup();
    await Promise.all([
      s.tokens.set(grantA, "token-a"),
      s.tokens.set(grantB, "token-b"),
      s.tokens.get(grantA),
    ]);
    expect(await s.value(grantA)).toEqual({
      v: 1,
      tokens: { [grantA.grant]: "token-a", [grantB.grant]: "token-b" },
    });
    // A failed operation does not block the queue.
    s.state.setError = "failed";
    const failed = s.tokens.set(grantA, "x");
    const next = s.tokens.get(grantB);
    expect(await code(failed)).toBe("failed");
    expect(await next).toBe("token-b");
  });

  test.each([
    ["not JSON", "{"],
    ["an array", "[]"],
    ["null", "null"],
    ["another format", JSON.stringify({ v: 2, tokens: {} })],
    ["tokens not an object", JSON.stringify({ v: 1, tokens: [] })],
    ["tokens null", JSON.stringify({ v: 1, tokens: null })],
    ["a malformed grant", JSON.stringify({ v: 1, tokens: { A: "t" } })],
    ["an empty token", JSON.stringify({ v: 1, tokens: { [grantA.grant]: "" } })],
    ["a non-string token", JSON.stringify({ v: 1, tokens: { [grantA.grant]: 1 } })],
  ])("a value holding %s reads as no tokens and is overwritten", async (_name, value) => {
    const s = setup();
    s.items.set(await refreshTokenKey(grantA), { value, version: 4, gated: false });
    expect(await s.tokens.get(grantA)).toBeNull();
    await s.tokens.set(grantA, "fresh");
    expect(await s.value(grantA)).toEqual({ v: 1, tokens: { [grantA.grant]: "fresh" } });
    expect((await s.raw(grantA))?.version).toBe(5);
  });

  test.each([
    ["no grant", null],
    ["an upper-case grant", { ...grantA, grant: "A".repeat(64) }],
    ["a short grant", { ...grantA, grant: "a".repeat(63) }],
  ])("rejects %s before the bridge", async (_name, grant) => {
    const s = setup();
    for (const call of [
      () => s.tokens.get(grant as RefreshTokenGrant),
      () => s.tokens.set(grant as RefreshTokenGrant, "t"),
      () => s.tokens.delete(grant as RefreshTokenGrant),
    ])
      expect(await code(call())).toBe("invalid");
    expect(s.plugin.get).not.toHaveBeenCalled();
  });

  test("rejects an incomplete identity and an empty or non-string token", async () => {
    const s = setup();
    await expect(s.tokens.get({ ...grantA, webId: "" })).rejects.toThrow(TypeError);
    expect(await code(s.tokens.set(grantA, ""))).toBe("invalid");
    expect(await code(s.tokens.set(grantA, 1 as unknown as string))).toBe("invalid");
    expect(s.plugin.set).not.toHaveBeenCalled();
  });
});

describe("isUnlockRefused", () => {
  test.each([
    ["cancelled", true],
    ["background", true],
    ["lockout", true],
    ["unavailable", false],
    ["stale", false],
    ["failed", false],
  ] as const)("%s: %s, directly and wrapped", (refused, expected) => {
    const error = new SecureStoreError(refused);
    expect(isUnlockRefused(error)).toBe(expected);
    expect(isUnlockRefused(new Error("Session storage failed", { cause: error }))).toBe(expected);
  });

  test("other failures are not refused unlocks", () => {
    expect(isUnlockRefused(new Error("x"))).toBe(false);
    expect(isUnlockRefused("cancelled")).toBe(false);
    expect(isUnlockRefused(undefined)).toBe(false);
    expect(isUnlockRefused(Object.assign(new Error(), { code: "cancelled" }))).toBe(false);
    const deep = new Error("1", {
      cause: new Error("2", {
        cause: new Error("3", { cause: new SecureStoreError("cancelled") }),
      }),
    });
    expect(isUnlockRefused(deep)).toBe(false);
  });
});
