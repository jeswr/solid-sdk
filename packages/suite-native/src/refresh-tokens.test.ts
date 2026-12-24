// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import { describe, expect, test, vi } from "vitest";
import {
  createRefreshTokenStore,
  createSecureStore,
  isUnlockRefused,
  type RefreshTokenGrant,
  refreshTokenGrantKey,
  refreshTokenKey,
  SecureStoreError,
  type SecureStorePlugin,
  secureStoreFailure,
  unlockRefusal,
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
    statusError: undefined as string | undefined,
  };
  const reject = (code: string) => Promise.reject(Object.assign(new Error("native"), { code }));
  const plugin = {
    takeMigrationNotice: async () => ({ signInAgain: false }),
    status: vi.fn(async () => {
      if (state.statusError) return reject(state.statusError);
      return { available: true, userPresence: state.userPresence, hardwareBacked: true };
    }),
    get: vi.fn(async ({ key }: { key: string }) => {
      const item = items.get(key);
      if (item?.gated && item.value !== null) {
        state.prompts++;
        if (state.getError) return reject(state.getError);
      }
      return { value: item?.value ?? null, version: item?.version ?? 0 };
    }),
    set: vi.fn(
      async ({
        key,
        value,
        userPresence,
        version,
      }: {
        key: string;
        value: string;
        userPresence: boolean;
        version: number;
      }) => {
        if (state.setError) return reject(state.setError);
        const current = items.get(key)?.version ?? 0;
        if (version !== current) return reject("stale");
        if (
          items.get(key)?.value == null &&
          [...items.values()].filter((entry) => entry.value !== null).length >= 32
        )
          return reject("full");
        items.set(key, { value, version: current + 1, gated: userPresence });
        return { version: current + 1 };
      },
    ),
    remove: vi.fn(async ({ key }: { key: string }) => {
      const current = items.get(key)?.version ?? 0;
      items.set(key, { value: null, version: current + 1, gated: false });
      return {};
    }),
    clear: async () => ({}),
    cancel: vi.fn(async () => ({})),
    unlockPreference: async () => ({ enabled: false }),
    setUnlockPreference: async ({ enabled }: { enabled: boolean }) => ({ enabled }),
  } satisfies SecureStorePlugin;
  const raw = async (grant: RefreshTokenGrant) => items.get(await refreshTokenGrantKey(grant));
  return { plugin, state, items, raw };
}

function setup(unlock: () => boolean | Promise<boolean> = () => true) {
  const n = native();
  const open = () => createRefreshTokenStore(createSecureStore(n.plugin), { unlock });
  return { ...n, open, tokens: open() };
}

async function code(promise: Promise<unknown>) {
  const error = await promise.catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(SecureStoreError);
  return (error as SecureStoreError).code;
}

describe("refreshTokenGrantKey", () => {
  test("hashes the account identity with the grant tag, and never collides across accounts", async () => {
    const digest = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(
        JSON.stringify([grantA.issuer, grantA.webId, grantA.clientId, grantA.grant]),
      ),
    );
    const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    expect(await refreshTokenGrantKey(grantA)).toBe(`pod-auth:refresh:${hex}`);
    const keys = await Promise.all([grantA, grantB, bob].map(refreshTokenGrantKey));
    expect(new Set(keys).size).toBe(3);
    // Unlike S12's per-account key, which every grant of one account would share.
    expect(keys).not.toContain(await refreshTokenKey(identity));
    for (const key of keys) expect(key).toMatch(/^pod-auth:refresh:[0-9a-f]{64}$/);
  });

  test.each([
    "issuer",
    "webId",
    "clientId",
  ] as const)("rejects an empty or missing %s", async (field) => {
    await expect(refreshTokenGrantKey({ ...grantA, [field]: "" })).rejects.toThrow(TypeError);
    await expect(
      refreshTokenGrantKey({ ...grantA, [field]: undefined } as unknown as RefreshTokenGrant),
    ).rejects.toThrow(TypeError);
  });
});

describe("createRefreshTokenStore", () => {
  test("stores each grant's token alone under its own key", async () => {
    const s = setup();
    expect(await s.tokens.get(grantA)).toBeNull();
    await s.tokens.set(grantA, "token-a");
    await s.tokens.set(grantB, "token-b");
    await s.tokens.set(bob, "token-bob");
    expect((await s.raw(grantA))?.value).toBe("token-a");
    expect((await s.raw(grantB))?.value).toBe("token-b");
    expect((await s.raw(bob))?.value).toBe("token-bob");
    expect(s.items.size).toBe(3);
    // A fresh instance (cold start) reads what the first wrote.
    expect(await s.open().get(grantB)).toBe("token-b");
  });

  test("a write never prompts: not for a new grant, not beside a gated sibling, not on rotation", async () => {
    const s = setup();
    await s.tokens.set(grantA, "token-a");
    expect((await s.raw(grantA))?.gated).toBe(true);
    // Cold start: a new grant of the same account is written without reading grant A.
    const cold = s.open();
    await cold.set(grantB, "token-b");
    expect(s.state.prompts).toBe(0);
    // Unlocking grant A prompts once; its rotations reuse the version and never prompt.
    expect(await cold.get(grantA)).toBe("token-a");
    expect(s.state.prompts).toBe(1);
    await cold.set(grantA, "rotated-1");
    await cold.set(grantA, "rotated-2");
    expect(await cold.get(grantA)).toBe("rotated-2");
    expect(s.state.prompts).toBe(1);
    expect((await s.raw(grantA))?.version).toBe(3);
  });

  test("deleting one grant leaves its siblings, without reading anything", async () => {
    const s = setup();
    await s.tokens.set(grantA, "token-a");
    await s.tokens.set(grantB, "token-b");
    const cold = s.open();
    await cold.delete(grantA);
    expect(s.plugin.get).toHaveBeenCalledTimes(2);
    expect(s.state.prompts).toBe(0);
    expect((await s.raw(grantA))?.value).toBeNull();
    expect(await cold.get(grantB)).toBe("token-b");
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

  test("the gating policy is decided once, at the first read, so a rotation makes no extra bridge call", async () => {
    const unlock = vi.fn(() => true);
    const s = setup(unlock);
    await s.tokens.set(grantA, "token-a");
    const cold = s.open();
    s.plugin.status.mockClear();
    unlock.mockClear();
    expect(await cold.get(grantA)).toBe("token-a");
    expect(s.plugin.status).toHaveBeenCalledOnce();
    // The issuer has rotated; the bridge now fails everything but the write itself.
    s.state.statusError = "failed";
    unlock.mockImplementation(() => {
      throw new Error("preference unreadable");
    });
    await cold.set(grantA, "rotated");
    await cold.set(grantB, "token-b");
    expect((await s.raw(grantA))?.value).toBe("rotated");
    expect(s.plugin.status).toHaveBeenCalledOnce();
    expect(unlock).toHaveBeenCalledOnce();
    // A later preference change applies from the next cold start.
    s.state.statusError = undefined;
    unlock.mockReturnValue(false);
    await cold.set(grantA, "rotated-2");
    expect((await s.raw(grantA))?.gated).toBe(true);
    const fresh = s.open();
    await fresh.get(bob);
    await fresh.set(bob, "token-bob");
    expect((await s.raw(bob))?.gated).toBe(false);
  });

  test("a failed policy decision fails that write and is retried on the next one", async () => {
    const s = setup();
    s.state.statusError = "unavailable";
    expect(await code(s.tokens.set(grantA, "token-a"))).toBe("unavailable");
    expect(s.items.size).toBe(0);
    // A read never fails for the policy.
    expect(await s.tokens.get(grantA)).toBeNull();
    s.state.statusError = undefined;
    await s.tokens.set(grantA, "token-a");
    expect((await s.raw(grantA))?.value).toBe("token-a");
  });

  test.each([
    "cancelled",
    "background",
    "lockout",
  ])("a %s unlock rejects, keeps the token, and a later get prompts again", async (refused) => {
    const s = setup();
    await s.tokens.set(grantA, "token-a");
    const cold = s.open();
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
    await createSecureStore(s.plugin).delete(await refreshTokenGrantKey(grantA));
    expect(await code(s.tokens.set(grantA, "rotated"))).toBe("stale");
    expect(await s.tokens.get(grantA)).toBeNull();
  });

  test("other write failures keep the committed memory copy", async () => {
    const s = setup();
    await s.tokens.set(grantA, "token-a");
    s.state.setError = "full";
    expect(await code(s.tokens.set(grantA, "rotated"))).toBe("full");
    s.state.setError = undefined;
    expect(await s.tokens.get(grantA)).toBe("token-a");
    await s.tokens.set(grantA, "rotated");
    expect(s.plugin.get).toHaveBeenCalledTimes(1);
  });

  test("a deleted grant can never be written again; a new grant can", async () => {
    const s = setup();
    await s.tokens.set(grantA, "token-a");
    await s.tokens.delete(grantA);
    expect(s.plugin.remove).toHaveBeenCalledOnce();
    // A refresh that was in flight when the account signed out.
    expect(await code(s.tokens.set(grantA, "late"))).toBe("stale");
    expect((await s.raw(grantA))?.value).toBeNull();
    await s.tokens.set(grantB, "token-b");
    expect(await s.tokens.get(grantB)).toBe("token-b");
  });

  test("a failed delete rejects", async () => {
    const s = setup();
    s.plugin.remove.mockRejectedValueOnce(Object.assign(new Error(), { code: "failed" }));
    expect(await code(s.tokens.delete(grantA))).toBe("failed");
  });

  test("operations on one key run one at a time; a failure does not block the queue", async () => {
    const s = setup();
    await Promise.all([s.tokens.set(grantA, "token-a"), s.tokens.get(grantA)]);
    expect((await s.raw(grantA))?.value).toBe("token-a");
    s.state.setError = "failed";
    const failed = s.tokens.set(grantA, "x");
    const next = s.tokens.get(grantA);
    expect(await code(failed)).toBe("failed");
    expect(await next).toBe("token-a");
  });

  test("an empty stored value reads as no token", async () => {
    const s = setup();
    s.items.set(await refreshTokenGrantKey(grantA), { value: "", version: 4, gated: false });
    expect(await s.tokens.get(grantA)).toBeNull();
    await s.tokens.set(grantA, "fresh");
    expect(await s.raw(grantA)).toMatchObject({ value: "fresh", version: 5 });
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

  test("rejects an empty or non-string token before the bridge", async () => {
    const s = setup();
    expect(await code(s.tokens.set(grantA, ""))).toBe("invalid");
    expect(await code(s.tokens.set(grantA, 1 as unknown as string))).toBe("invalid");
    expect(s.plugin.set).not.toHaveBeenCalled();
  });
});

describe("cancellable reads (sst-nmgf)", () => {
  /** A gated token whose next native read waits on the prompt until answered or cancelled. */
  async function prompting() {
    const s = setup();
    await s.tokens.set(grantA, "token-a");
    const reader = s.open();
    let answer!: (refused: boolean) => void;
    let asked!: () => void;
    const askedPromise = new Promise<void>((resolve) => {
      asked = resolve;
    });
    s.plugin.get.mockImplementationOnce(
      async ({ key }) =>
        await new Promise((resolve, reject) => {
          asked();
          answer = (refused) =>
            refused
              ? reject(Object.assign(new Error("native"), { code: "cancelled" }))
              : resolve({ value: "token-a", version: s.items.get(key)?.version ?? 0 });
        }),
    );
    s.plugin.cancel.mockImplementation(async () => {
      answer(true);
      return {};
    });
    return { ...s, reader, asked: askedPromise, answer: (refused: boolean) => answer(refused) };
  }

  test("an already aborted read never reaches native code and wipes nothing", async () => {
    const s = setup();
    await s.tokens.set(grantA, "token-a");
    const reader = s.open();
    s.plugin.get.mockClear();
    expect(await code(reader.get(grantA, { signal: AbortSignal.abort() }))).toBe("cancelled");
    expect(s.plugin.get).not.toHaveBeenCalled();
    expect((await s.raw(grantA))?.value).toBe("token-a");
    expect(await reader.get(grantA)).toBe("token-a");
  });

  test("aborting dismisses the unlock prompt, keeps the token, and the next read asks again", async () => {
    const s = await prompting();
    const controller = new AbortController();
    const reading = s.reader.get(grantA, { signal: controller.signal });
    await s.asked;
    controller.abort();
    expect(await code(reading)).toBe("cancelled");
    expect(s.plugin.cancel).toHaveBeenCalledOnce();
    expect((await s.raw(grantA))?.value).toBe("token-a");
    // Nothing was remembered for the abandoned read: the next one reads (and prompts) again.
    const prompts = s.state.prompts;
    expect(await s.reader.get(grantA)).toBe("token-a");
    expect(s.state.prompts).toBe(prompts + 1);
  });

  test("a read abandoned while queued behind another never prompts or cancels that one", async () => {
    const s = await prompting();
    const first = s.reader.get(grantA);
    await s.asked;
    const controller = new AbortController();
    const listening = vi.spyOn(controller.signal, "addEventListener");
    const second = s.reader.get(grantA, { signal: controller.signal });
    // Abort only once the read is queued (it listens after joining the key's queue).
    await vi.waitFor(() => expect(listening).toHaveBeenCalled());
    controller.abort();
    expect(await code(second)).toBe("cancelled");
    expect(s.plugin.cancel).not.toHaveBeenCalled();
    // The first read is refused; the abandoned one, now at the head of the queue, stays silent.
    s.answer(true);
    expect(await code(first)).toBe("cancelled");
    await s.reader.get(grantB);
    expect(s.plugin.get).toHaveBeenCalledTimes(3);
    expect(s.plugin.cancel).not.toHaveBeenCalled();
  });

  test("a read with a signal that never aborts returns the token", async () => {
    const s = await prompting();
    const controller = new AbortController();
    const reading = s.reader.get(grantA, { signal: controller.signal });
    await s.asked;
    s.answer(false);
    expect(await reading).toBe("token-a");
    controller.abort();
    expect(s.plugin.cancel).not.toHaveBeenCalled();
  });
});

describe("regate (sst-72th)", () => {
  test("rewrites held tokens under the new preference without reading or prompting", async () => {
    let unlock = false;
    const s = setup(() => unlock);
    await s.tokens.set(grantA, "token-a");
    await s.tokens.set(grantB, "token-b");
    expect((await s.raw(grantA))?.gated).toBe(false);
    const reads = s.plugin.get.mock.calls.length;
    unlock = true;
    await s.tokens.regate();
    expect(await s.raw(grantA)).toMatchObject({ value: "token-a", gated: true });
    expect(await s.raw(grantB)).toMatchObject({ value: "token-b", gated: true });
    expect(s.plugin.get.mock.calls.length).toBe(reads);
    expect(s.state.prompts).toBe(0);
    // The new versions are threaded on: a rotation after it is not stale.
    await s.tokens.set(grantA, "rotated");
    expect(await s.raw(grantA)).toMatchObject({ value: "rotated", gated: true });
    // Turned off again, the next regate writes them ungated.
    unlock = false;
    await s.tokens.regate();
    expect((await s.raw(grantB))?.gated).toBe(false);
  });

  test("a device without user presence never gates", async () => {
    const s = setup(() => true);
    s.state.userPresence = false;
    await s.tokens.set(grantA, "token-a");
    await s.tokens.regate();
    expect((await s.raw(grantA))?.gated).toBe(false);
  });

  test("skips deleted grants and grants read as absent", async () => {
    const s = setup(() => true);
    await s.tokens.set(grantA, "token-a");
    await s.tokens.delete(grantA);
    expect(await s.tokens.get(bob)).toBeNull();
    const writes = s.plugin.set.mock.calls.length;
    await s.tokens.regate();
    expect(s.plugin.set.mock.calls.length).toBe(writes);
    expect((await s.raw(grantA))?.value).toBeNull();
  });

  test("tries every held token, then rejects with the first failure", async () => {
    let unlock = false;
    const s = setup(() => unlock);
    await s.tokens.set(grantA, "token-a");
    await s.tokens.set(grantB, "token-b");
    // Signed out elsewhere: grant A's key moved on without this instance.
    await createSecureStore(s.plugin).delete(await refreshTokenGrantKey(grantA));
    unlock = true;
    expect(await code(s.tokens.regate())).toBe("stale");
    expect((await s.raw(grantB))?.gated).toBe(true);
    // The stale copy was dropped: grant A reads as signed out, not as its old token.
    expect(await s.tokens.get(grantA)).toBeNull();
  });

  test("a failed policy decision rejects and is retried next time", async () => {
    const s = setup(() => true);
    await s.tokens.set(grantA, "token-a");
    s.state.statusError = "failed";
    expect(await code(s.tokens.regate())).toBe("failed");
    s.state.statusError = undefined;
    await s.tokens.regate();
    expect((await s.raw(grantA))?.gated).toBe(true);
  });
});

describe("isUnlockRefused", () => {
  test.each([
    ["cancelled", true],
    ["background", true],
    ["lockout", true],
    ["unavailable", false],
    ["stale", false],
    ["full", false],
    ["failed", false],
  ] as const)("%s: %s, directly and wrapped", (refused, expected) => {
    const error = new SecureStoreError(refused);
    expect(isUnlockRefused(error)).toBe(expected);
    expect(isUnlockRefused(new Error("Session storage failed", { cause: error }))).toBe(expected);
    // unlockRefusal names which refusal it was, so the shell can word a lockout differently.
    const code = expected ? refused : undefined;
    expect(unlockRefusal(error)).toBe(code);
    expect(unlockRefusal(new Error("Session storage failed", { cause: error }))).toBe(code);
    expect(secureStoreFailure(new Error("Session storage failed", { cause: error }))).toBe(refused);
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
    expect(unlockRefusal(deep)).toBeUndefined();
    expect(unlockRefusal("lockout")).toBeUndefined();
    expect(secureStoreFailure(deep)).toBeUndefined();
    expect(secureStoreFailure(new Error("x"))).toBeUndefined();
  });
});

test("a 32-key bridge reuses retired slots while retaining versions against late writes", async () => {
  const s = setup();
  const grant = (i: number) => ({ ...identity, grant: i.toString(16).padStart(64, "0") });
  const live = () => [...s.items.values()].filter((entry) => entry.value !== null).length;
  // Leave one free slot alongside a current grant and 30 unrelated live grants.
  for (let i = 0; i <= 30; i++) await s.tokens.set(grant(i), "fixture-" + i);
  const oldTab = s.open();
  expect(await oldTab.get(grant(30))).toBe("fixture-30");
  for (let i = 31; i <= 70; i++) {
    await s.tokens.set(grant(i), "fixture-" + i);
    expect(live()).toBe(32);
    if (i === 31) {
      expect(await code(s.tokens.set(grant(99), "overflow"))).toBe("full");
      expect(await s.tokens.get(grant(30))).toBe("fixture-30");
      await s.tokens.set(grant(i), "rotated");
    }
    await s.tokens.delete(grant(i - 1));
    expect(live()).toBe(31);
  }
  expect(s.state.prompts).toBe(1);
  expect(await code(oldTab.set(grant(30), "late"))).toBe("stale");
  expect(await oldTab.get(grant(30))).toBeNull();
  expect(await s.open().get(grant(70))).toBe("fixture-70");
  await s.tokens.delete(grant(70));
  expect(live()).toBe(30);
});

test("the store tells pod-auth a declined unlock from a read that can never work (sst-6c4a)", () => {
  const { tokens } = setup();
  for (const refusal of ["cancelled", "background", "lockout"] as const)
    expect(tokens.refused?.(new SecureStoreError(refusal))).toBe(true);
  for (const other of ["failed", "unavailable", "invalid", "stale", "full"] as const)
    expect(tokens.refused?.(new SecureStoreError(other))).toBe(false);
  expect(tokens.refused?.(new Error("cancelled"))).toBe(false);
});
