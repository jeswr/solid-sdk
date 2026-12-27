// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import {
  AmbiguousIssuerError,
  type Identity,
  IssuerNotAuthorizedError,
  type PodAuth,
  type PodAuthOptions,
  ProviderNotIdentifiedError,
  UnboundTokenError,
} from "@jeswr/pod-auth";
import {
  type AccountManager,
  RevocationPendingError,
  UnknownAccountError,
  UnlockRefusedError,
} from "@jeswr/pod-auth/accounts";
import { NotALoginAddressError, resolveLoginTarget } from "@jeswr/pod-auth/directory";
import {
  type AuthSessionPlugin,
  createNativeCodeDriver,
  isUnlockRefused,
  MOBILE_REDIRECT_URI,
  refreshTokenGrantKey,
  type SecureStorePlugin,
  USER_CANCELLED,
} from "@jeswr/suite-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CLIENT_ID_URL } from "../src/lib/urls";
import { ACCOUNTS_KEY } from "../src/shell/lib/storage-keys";
import {
  lockedSignOut,
  PENDING_DISCARDS_KEY,
  pendingSignOut,
  RESTORE_TIMEOUT_MS,
  refusedSignOut,
  SolidBackend,
  type SolidBackendOptions,
  signInDiagnostic,
  unendedSignOut,
  unrevokedSignOut,
} from "../src/shell/session/solid-backend";
import { SignInError, type SuiteAccount } from "../src/shell/session/types";

// Unit tests over a scripted account manager. The real manager and real credentials are in
// shell-solid-accounts.test.ts.

const nativeBindings = vi.hoisted(() => {
  const methods = { authenticate: vi.fn(), cancel: vi.fn(async () => {}) };
  // Like Capacitor's registerPlugin proxy: every other property, `then` included, is a method
  // that rejects as not implemented, so awaiting the binding itself fails.
  const authSessionPlugin = new Proxy(methods, {
    get: (target, property) =>
      property in target
        ? target[property as keyof typeof target]
        : () =>
            Promise.reject(
              new Error(`"SuiteAuthSession.${String(property)}()" is not implemented on android`),
            ),
  });
  // The same proxy shape for SuiteSecureStore, over an in-memory store with S3 versions.
  const items = new Map<string, { value: string; version: number; userPresence: boolean }>();
  const preference = { enabled: false };
  const store = {
    takeMigrationNotice: vi.fn(async () => ({ signInAgain: false })),
    status: vi.fn(async () => ({ available: true, userPresence: true, hardwareBacked: true })),
    get: vi.fn(async ({ key }: { key: string }) => ({
      value: items.get(key)?.value ?? null,
      version: items.get(key)?.version ?? 0,
    })),
    set: vi.fn(
      async (options: { key: string; value: string; userPresence: boolean; version: number }) => {
        const version = options.version + 1;
        items.set(options.key, { ...options, version });
        return { version };
      },
    ),
    remove: vi.fn(async ({ key }: { key: string }) => {
      items.delete(key);
      return {};
    }),
    clear: vi.fn(async () => ({})),
    cancel: vi.fn(async () => ({})),
    // The native unlock preference (sst-72th), off until set.
    unlockPreference: vi.fn(async () => ({ enabled: preference.enabled })),
    setUnlockPreference: vi.fn(async ({ enabled }: { enabled: boolean }) => {
      preference.enabled = enabled;
      return { enabled };
    }),
  };
  const secureStorePlugin = new Proxy(store, {
    get: (target, property) =>
      property in target
        ? target[property as keyof typeof target]
        : () =>
            Promise.reject(
              new Error(`"SuiteSecureStore.${String(property)}()" is not implemented on android`),
            ),
  });
  return {
    authSessionPlugin,
    secureStorePlugin,
    secureItems: items,
    secureStore: store,
    preference,
  };
});
vi.mock("@jeswr/suite-native/capacitor", () => nativeBindings);

const alice = {
  grantId: "alice-grant",
  webId: "https://pod.example/alice/profile#me",
  issuer: "https://id.example/",
  subject: "alice",
  clientId: "https://suite.example/.well-known/solid-client-id.jsonld",
  protocol: "solid-oidc",
  storages: ["https://pod.example/alice/"],
} satisfies Identity;
const bob = {
  ...alice,
  grantId: "bob-grant",
  webId: "https://pod.example/bob/profile#me",
  subject: "bob",
  storages: ["https://pod.example/bob/"],
} satisfies Identity;

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function harness(options: SolidBackendOptions = {}) {
  let config!: PodAuthOptions;
  const held = new Map<string, Identity>();
  const remembered = new Map<string, Identity>();
  const listeners = { change: new Set<() => void>(), expired: new Set<(webId: string) => void>() };
  const emitChange = () => {
    for (const listener of listeners.change) listener();
  };
  const resourceFetch = vi.fn<typeof fetch>(async () => new Response("private content"));
  const scopedFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
  const core = {
    fetchFor: vi.fn<PodAuth["fetchFor"]>(() => scopedFetch),
  } as Partial<PodAuth> & { fetchFor: PodAuth["fetchFor"] };
  const commit = (identity: Identity) => {
    if (identity.webId) {
      held.set(identity.webId, identity);
      remembered.set(identity.webId, identity);
    }
    emitChange();
    return identity;
  };
  const manager = {
    accounts: vi.fn(() => [...held.values()]),
    active: vi.fn(() => [...held.values()].at(-1) ?? null),
    switchTo: vi.fn(async () => {}),
    add: vi.fn<AccountManager["add"]>(async () => commit(alice)),
    remove: vi.fn<AccountManager["remove"]>(async (webId) => {
      if (!held.delete(webId)) throw new UnknownAccountError(webId);
      remembered.delete(webId);
      emitChange();
    }),
    restoreAll: vi.fn<AccountManager["restoreAll"]>(async () => {
      for (const [webId, identity] of remembered) held.set(webId, identity);
      emitChange();
      return [...held.values()];
    }),
    fetchFor: vi.fn<AccountManager["fetchFor"]>((webId) => {
      if (!held.has(webId)) throw new UnknownAccountError(webId);
      return resourceFetch;
    }),
    fetch: vi.fn<typeof fetch>(),
    nonInteractiveFetch: vi.fn<typeof fetch>(),
    authFor: vi.fn<AccountManager["authFor"]>((webId) => {
      if (webId === null || !held.has(webId)) throw new UnknownAccountError(String(webId));
      return core as PodAuth;
    }),
    on: vi.fn((event: "change" | "expired", handler: (value: never) => void) => {
      const set = listeners[event] as Set<(value: never) => void>;
      set.add(handler);
      return () => {
        set.delete(handler);
      };
    }) as AccountManager["on"],
    dispose: vi.fn(),
  } satisfies AccountManager;
  const createManager = vi.fn((value: PodAuthOptions) => {
    config = value;
    return manager;
  });
  const resolveTarget = vi.fn<typeof resolveLoginTarget>(async (input) =>
    input.includes("profile") ? { kind: "webid", webId: input } : { kind: "issuer", issuer: input },
  );
  const publicFetch = vi.fn<typeof fetch>(
    async () =>
      new Response(
        `<${alice.webId}> <http://xmlns.com/foaf/0.1/name> "Alice"; <http://www.w3.org/2006/vcard/ns#hasPhoto> "https://images.example/alice.png".`,
        { headers: { "content-type": "text/turtle" } },
      ),
  );
  const popup = {
    getCode: vi.fn(
      async (_url: URL, _signal: AbortSignal) =>
        "https://suite.example/auth/callback.html?code=example&state=example",
    ),
    close: vi.fn(),
  };
  const openPopup = vi.fn(() => popup);
  const backend = new SolidBackend({
    createManager,
    resolveTarget,
    publicFetch,
    openPopup,
    ...options,
  });
  return {
    backend,
    manager,
    core,
    held,
    remembered,
    resourceFetch,
    scopedFetch,
    createManager,
    resolveTarget,
    publicFetch,
    popup,
    openPopup,
    commit,
    config: () => config,
    expire: (webId: string) => {
      held.delete(webId);
      for (const listener of listeners.expired) listener(webId);
      emitChange();
    },
    emitChange,
  };
}

beforeEach(() => {
  vi.stubGlobal("location", new URL("https://suite.example/"));
});
afterEach(() => {
  // Drop any refusal a test queued but never consumed (Vitest 4 keeps the original fake).
  nativeBindings.secureStore.get.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const nativeCallback = `${MOBILE_REDIRECT_URI}?code=example&state=example&iss=https%3A%2F%2Fid.example%2F`;
function nativeAuthorizationUrl(prompt = "consent") {
  const url = new URL("https://id.example/authorize");
  url.search = new URLSearchParams({
    client_id: CLIENT_ID_URL,
    redirect_uri: MOBILE_REDIRECT_URI,
    response_type: "code",
    code_challenge: "example",
    code_challenge_method: "S256",
    state: "example",
    prompt,
  }).toString();
  return url;
}
function nativeHarness(options: SolidBackendOptions = {}) {
  const plugin = {
    authenticate: vi.fn<AuthSessionPlugin["authenticate"]>(async () => ({ url: nativeCallback })),
    cancel: vi.fn<AuthSessionPlugin["cancel"]>(async () => {}),
  };
  const loadPlugin = vi.fn<() => Promise<AuthSessionPlugin>>(async () => plugin);
  const createDriver = vi.fn(createNativeCodeDriver);
  return {
    ...harness({
      isNativeApp: () => true,
      loadAuthSessionPlugin: loadPlugin,
      createNativeCodeDriver: createDriver,
      ...options,
    }),
    plugin,
    loadPlugin,
    createDriver,
  };
}
/** Make the scripted add() authorize through the backend's UI seam first. */
function authorizeWith(h: ReturnType<typeof harness>, url: () => URL, identity: Identity = alice) {
  h.manager.add.mockImplementation(async (_hint, options) => {
    if (!options?.signal) throw new Error("Expected a login signal");
    await h.config().ui.getCode(url(), options.signal);
    return h.commit(identity);
  });
}

describe("native Solid shell over pod-auth", () => {
  it("loads the registered SuiteAuthSession binding by default", async () => {
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true, getPlatform: () => "android" });
    const h = harness();
    nativeBindings.authSessionPlugin.authenticate.mockResolvedValue({ url: nativeCallback });
    h.manager.add.mockImplementation(async (_hint, options) => {
      if (!options?.signal) throw new Error("Expected a login signal");
      expect(await h.config().ui.getCode(nativeAuthorizationUrl(), options.signal)).toBe(
        nativeCallback,
      );
      return h.commit(alice);
    });
    await h.backend.signIn({ issuer: alice.issuer });
    expect(nativeBindings.authSessionPlugin.authenticate).toHaveBeenCalledExactlyOnceWith({
      url: nativeAuthorizationUrl().href,
      callbackScheme: "org.jeswr.suite",
    });
    expect(h.openPopup).not.toHaveBeenCalled();
  });

  it.each([
    "capacitor://localhost/",
    "https://localhost/",
    "http://localhost:3210/",
    "https://suite.example/",
  ])("uses the public mobile identity and scheme callback from %s", async (origin) => {
    vi.stubGlobal("location", new URL(origin));
    const h = nativeHarness();
    h.manager.add.mockImplementation(async (_hint, options) => {
      if (!options?.signal) throw new Error("Expected a login signal");
      expect(await h.config().ui.getCode(nativeAuthorizationUrl(), options.signal)).toBe(
        nativeCallback,
      );
      return h.commit({ ...alice, clientId: CLIENT_ID_URL });
    });
    await h.backend.signIn({ issuer: alice.issuer });
    expect(h.config()).toMatchObject({
      clientId: CLIENT_ID_URL,
      redirectUri: MOBILE_REDIRECT_URI,
      allowInsecureLoopback: false,
      nativeRedirect: true,
      boundary: { storageEndpoints: ["/.notifications/"] },
    });
    expect(CLIENT_ID_URL).toBe(
      "https://solid-suite.vercel.app/.well-known/solid-client-id-mobile.jsonld",
    );
    expect(h.resolveTarget).toHaveBeenCalledWith(
      alice.issuer,
      expect.objectContaining({ allowInsecureLoopback: false }),
    );
    expect(h.createDriver).toHaveBeenCalledExactlyOnceWith({
      plugin: h.plugin,
      redirectUri: MOBILE_REDIRECT_URI,
      returns: "callback",
    });
    expect(h.plugin.authenticate).toHaveBeenCalledOnce();
    expect(h.openPopup).not.toHaveBeenCalled();
    expect(h.popup.getCode).not.toHaveBeenCalled();
    // Outside the attempt, the native driver is unreachable.
    await expect(
      h.config().ui.getCode(nativeAuthorizationUrl(), new AbortController().signal),
    ).rejects.toEqual(new SignInError("cancelled"));
    expect(h.plugin.authenticate).toHaveBeenCalledOnce();
  });

  it("rejects HTTP loopback providers even in a development WebView", async () => {
    vi.stubGlobal("location", new URL("https://localhost/"));
    const h = nativeHarness();
    await expect(h.backend.signIn({ issuer: "http://localhost:3000/" })).rejects.toEqual(
      new SignInError("invalid-url"),
    );
    expect(h.createManager).not.toHaveBeenCalled();
    expect(h.loadPlugin).not.toHaveBeenCalled();
    expect(h.openPopup).not.toHaveBeenCalled();
  });

  it.each([
    { prompt: "consent", signingIn: false },
    { prompt: "none", signingIn: false },
    { prompt: "consent", signingIn: true },
    { prompt: "none", signingIn: true },
  ])("blocks restore prompt=$prompt (inside sign-in: $signingIn)", async ({
    prompt,
    signingIn,
  }) => {
    const h = nativeHarness();
    h.manager.restoreAll.mockImplementation(async () => {
      await expect(
        h.config().ui.getCode(nativeAuthorizationUrl(prompt), new AbortController().signal),
      ).rejects.toEqual(new SignInError("cancelled"));
      return [];
    });
    if (signingIn) await h.backend.signIn({ issuer: alice.issuer });
    else expect(await h.backend.restore()).toBeNull();
    expect(h.manager.restoreAll).toHaveBeenCalledOnce();
    expect(h.manager.add).toHaveBeenCalledTimes(signingIn ? 1 : 0);
    expect(h.loadPlugin).not.toHaveBeenCalled();
    expect(h.plugin.authenticate).not.toHaveBeenCalled();
    expect(h.openPopup).not.toHaveBeenCalled();
  });

  it.each([
    "none",
    "consent none",
  ])("blocks prompt=%s even during explicit authorization", async (prompt) => {
    const h = nativeHarness();
    authorizeWith(h, () => nativeAuthorizationUrl(prompt));
    await expect(h.backend.signIn({ issuer: alice.issuer })).rejects.toEqual(
      new SignInError("cancelled"),
    );
    expect(h.loadPlugin).not.toHaveBeenCalled();
    expect(h.plugin.authenticate).not.toHaveBeenCalled();
  });

  it("refuses background authorization without reaching the native driver or ending sessions", async () => {
    const h = nativeHarness();
    const expired = vi.fn();
    h.backend.onExpired(expired);
    await h.backend.signIn({ issuer: alice.issuer });
    await expect(
      h.config().ui.getCode(nativeAuthorizationUrl(), new AbortController().signal),
    ).rejects.toEqual(new SignInError("cancelled"));
    // Requests are non-interactive; an unexpected UI call names no account, so it ends none.
    expect(expired).not.toHaveBeenCalled();
    expect(h.loadPlugin).not.toHaveBeenCalled();
    expect(h.plugin.authenticate).not.toHaveBeenCalled();
  });

  it("maps a dismissed system browser to cancelled", async () => {
    const h = nativeHarness();
    h.plugin.authenticate.mockRejectedValue({ code: USER_CANCELLED });
    authorizeWith(h, () => nativeAuthorizationUrl());
    await expect(h.backend.signIn({ issuer: alice.issuer })).rejects.toEqual(
      new SignInError("cancelled"),
    );
    expect(h.plugin.authenticate).toHaveBeenCalledOnce();
    expect(h.manager.remove).not.toHaveBeenCalled();
  });

  it("aborts the native driver without signing anyone out or opening a popup", async () => {
    const h = nativeHarness();
    const entered = deferred<void>();
    const callback = deferred<{ url: string }>();
    h.plugin.authenticate.mockImplementation(() => {
      entered.resolve();
      return callback.promise;
    });
    authorizeWith(h, () => nativeAuthorizationUrl());
    const cancel = new AbortController();
    const signingIn = h.backend.signIn({ issuer: alice.issuer }, { signal: cancel.signal });
    const rejected = expect(signingIn).rejects.toEqual(new SignInError("cancelled"));
    await entered.promise;
    cancel.abort();
    await rejected;
    callback.resolve({ url: nativeCallback });
    expect(h.plugin.cancel).toHaveBeenCalledOnce();
    expect(h.openPopup).not.toHaveBeenCalled();
    expect(h.manager.remove).not.toHaveBeenCalled();
  });

  it("does not open a late-loaded plugin after cancellation", async () => {
    const h = nativeHarness();
    const entered = deferred<void>();
    const loaded = deferred<AuthSessionPlugin>();
    h.loadPlugin.mockImplementationOnce(async () => {
      entered.resolve();
      return loaded.promise;
    });
    authorizeWith(h, () => nativeAuthorizationUrl());
    const cancel = new AbortController();
    const signingIn = h.backend.signIn({ issuer: alice.issuer }, { signal: cancel.signal });
    const rejected = expect(signingIn).rejects.toEqual(new SignInError("cancelled"));
    await entered.promise;
    cancel.abort();
    loaded.resolve(h.plugin);
    await rejected;
    expect(h.plugin.authenticate).not.toHaveBeenCalled();
  });

  describe("refresh token in the platform secure store (MOB-P4 S12)", () => {
    const grant = {
      issuer: alice.issuer,
      webId: alice.webId,
      clientId: CLIENT_ID_URL,
      grant: "c".repeat(64),
    };
    const storeOf = (h: ReturnType<typeof harness>) => {
      h.backend.restore();
      const tokens = h.config().refreshTokens;
      if (!tokens) throw new Error("Expected a refresh-token store");
      return tokens;
    };

    it("hands pod-auth a store over the registered SuiteSecureStore binding", async () => {
      vi.stubGlobal("window", {});
      vi.stubGlobal("localStorage", { getItem: () => null });
      nativeBindings.secureItems.clear();
      const tokens = storeOf(nativeHarness());
      await tokens.set(grant, "refresh-token");
      const key = await refreshTokenGrantKey(grant);
      expect([...nativeBindings.secureItems.keys()]).toEqual([key]);
      expect(nativeBindings.secureItems.get(key)).toMatchObject({ userPresence: false });
      expect(await tokens.get(grant)).toBe("refresh-token");
      await tokens.delete(grant);
      expect(nativeBindings.secureStore.remove).toHaveBeenCalledWith({ key });
      expect(nativeBindings.secureItems.size).toBe(0);
    });

    it.each([
      [true, true],
      [false, false],
    ])("gates the token when the native unlock preference is %s (sst-72th)", async (preference, gated) => {
      vi.stubGlobal("window", {});
      // The page-writable localStorage flag no longer counts.
      vi.stubGlobal("localStorage", { getItem: () => "on" });
      nativeBindings.secureItems.clear();
      nativeBindings.preference.enabled = preference;
      try {
        await storeOf(nativeHarness()).set(grant, "refresh-token");
      } finally {
        nativeBindings.preference.enabled = false;
      }
      expect(nativeBindings.secureItems.get(await refreshTokenGrantKey(grant))?.userPresence).toBe(
        gated,
      );
    });

    it("treats a native build without the preference as unlock off", async () => {
      vi.stubGlobal("window", {});
      nativeBindings.secureItems.clear();
      nativeBindings.secureStore.unlockPreference.mockRejectedValueOnce(
        new Error('"SuiteSecureStore.unlockPreference()" is not implemented on android'),
      );
      await storeOf(nativeHarness()).set(grant, "refresh-token");
      expect(nativeBindings.secureItems.get(await refreshTokenGrantKey(grant))?.userPresence).toBe(
        false,
      );
    });

    describe("the unlock setting (sst-72th)", () => {
      it("is native-only", async () => {
        const h = nativeHarness({ isNativeApp: () => false });
        await expect(h.backend.nativeUnlock()).resolves.toBeUndefined();
        await expect(h.backend.setNativeUnlock(true)).rejects.toMatchObject({
          code: "unavailable",
        });
        expect(nativeBindings.secureStore.setUnlockPreference).not.toHaveBeenCalled();
      });

      it.each([
        [
          "no screen lock",
          async () => ({ available: true, userPresence: false, hardwareBacked: true }),
        ],
        [
          "no secure store",
          async () => ({ available: false, userPresence: true, hardwareBacked: false }),
        ],
        [
          "an unreadable status",
          async () => {
            throw new Error("status failed");
          },
        ],
      ])("reports unlock unavailable on a device with %s (sst-e090)", async (_label, status) => {
        vi.stubGlobal("window", {});
        nativeBindings.secureStore.status.mockImplementationOnce(status);
        nativeBindings.preference.enabled = true;
        try {
          await expect(nativeHarness().backend.nativeUnlock()).resolves.toEqual({
            enabled: true,
            available: false,
          });
        } finally {
          nativeBindings.preference.enabled = false;
        }
      });

      it("turning unlock on re-gates the tokens this run holds, without a prompt", async () => {
        vi.stubGlobal("window", {});
        nativeBindings.secureItems.clear();
        const h = nativeHarness();
        const tokens = storeOf(h);
        await tokens.set(grant, "refresh-token");
        const key = await refreshTokenGrantKey(grant);
        expect(nativeBindings.secureItems.get(key)?.userPresence).toBe(false);
        expect(await h.backend.nativeUnlock()).toEqual({ enabled: false, available: true });
        const reads = nativeBindings.secureStore.get.mock.calls.length;
        try {
          await h.backend.setNativeUnlock(true);
          expect(await h.backend.nativeUnlock()).toEqual({ enabled: true, available: true });
          expect(nativeBindings.secureItems.get(key)).toMatchObject({
            value: "refresh-token",
            userPresence: true,
          });
          expect(nativeBindings.secureStore.get.mock.calls.length).toBe(reads);
          // Later rotations stay gated: the cached decision was reset.
          await tokens.set(grant, "rotated");
          expect(nativeBindings.secureItems.get(key)?.userPresence).toBe(true);
        } finally {
          nativeBindings.preference.enabled = false;
        }
      });

      it("a refused confirmation to turn it off changes nothing", async () => {
        vi.stubGlobal("window", {});
        nativeBindings.secureItems.clear();
        nativeBindings.preference.enabled = true;
        try {
          const h = nativeHarness();
          const tokens = storeOf(h);
          await tokens.set(grant, "refresh-token");
          nativeBindings.secureStore.setUnlockPreference.mockRejectedValueOnce(
            Object.assign(new Error("cancelled"), { code: "cancelled" }),
          );
          const error = await h.backend.setNativeUnlock(false).catch((caught: unknown) => caught);
          expect(isUnlockRefused(error)).toBe(true);
          expect(await h.backend.nativeUnlock()).toEqual({ enabled: true, available: true });
          expect(
            nativeBindings.secureItems.get(await refreshTokenGrantKey(grant))?.userPresence,
          ).toBe(true);
        } finally {
          nativeBindings.preference.enabled = false;
        }
      });

      it("a token that cannot be re-gated now does not undo the change", async () => {
        vi.stubGlobal("window", {});
        nativeBindings.secureItems.clear();
        const h = nativeHarness();
        await storeOf(h).set(grant, "refresh-token");
        nativeBindings.secureStore.set.mockRejectedValueOnce(
          Object.assign(new Error("failed"), { code: "failed" }),
        );
        try {
          await expect(h.backend.setNativeUnlock(true)).resolves.toBeUndefined();
          expect(await h.backend.nativeUnlock()).toEqual({ enabled: true, available: true });
        } finally {
          nativeBindings.preference.enabled = false;
        }
      });
    });

    it("loads the binding once, on first use, and retries a failed load", async () => {
      const plugin = { ...nativeBindings.secureStore };
      const load = vi
        .fn<() => Promise<SecureStorePlugin>>()
        .mockRejectedValueOnce(new Error("not yet"))
        .mockResolvedValue(plugin);
      const h = nativeHarness({ loadSecureStorePlugin: load, unlockEnabled: () => true });
      const tokens = storeOf(h);
      expect(load).not.toHaveBeenCalled();
      nativeBindings.secureItems.clear();
      await expect(tokens.set(grant, "refresh-token")).rejects.toMatchObject({ code: "failed" });
      expect(nativeBindings.secureItems.size).toBe(0);
      await tokens.set(grant, "refresh-token");
      expect(await tokens.get(grant)).toBe("refresh-token");
      expect(load).toHaveBeenCalledTimes(2);
      expect(nativeBindings.secureItems.get(await refreshTokenGrantKey(grant))?.userPresence).toBe(
        true,
      );
    });

    it.each([
      "cancelled",
      "background",
      "lockout",
    ] as const)("a %s unlock during sign-in keeps the stored session and never logs in", async (code) => {
      vi.stubGlobal("window", {});
      vi.stubGlobal("localStorage", { getItem: () => null });
      nativeBindings.secureItems.clear();
      // An earlier launch stored the grant; this launch's store has not read it yet.
      await storeOf(nativeHarness({ unlockEnabled: () => true })).set(grant, "refresh-token");
      const h = nativeHarness({ unlockEnabled: () => true });
      const tokens = storeOf(h);
      // The real manager reads each core's grant and swallows a failed restore.
      h.manager.restoreAll.mockImplementation(async () => {
        if ((await tokens.get(grant).catch(() => null)) === null) return [];
        h.remembered.set(alice.webId, alice);
        h.held.set(alice.webId, alice);
        return [alice];
      });
      h.manager.add.mockClear();
      nativeBindings.secureStore.get.mockRejectedValueOnce(
        Object.assign(new Error(code), { code }),
      );
      // A platform lockout says so (sst-nmgf); the others are a cancelled sign-in.
      await expect(h.backend.signIn({ webId: alice.webId })).rejects.toMatchObject({
        code: code === "lockout" ? "locked-out" : "cancelled",
      });
      expect(h.manager.add).not.toHaveBeenCalled();
      expect(h.manager.remove).not.toHaveBeenCalled();
      expect(nativeBindings.secureItems.size).toBe(1);
      // Unlocking on the next attempt restores the same session without a new login.
      expect((await h.backend.signIn({ webId: alice.webId })).webId).toBe(alice.webId);
      expect(h.manager.add).not.toHaveBeenCalled();
    });

    it("a refused unlock at start-up for one account never logs in over it while another is live (manager without single-account restore)", async () => {
      vi.stubGlobal("window", {});
      vi.stubGlobal("localStorage", { getItem: () => null });
      nativeBindings.secureItems.clear();
      const bobGrant = { ...grant, webId: bob.webId, grant: "d".repeat(64) };
      await storeOf(nativeHarness({ unlockEnabled: () => true })).set(bobGrant, "bob-token");
      const h = nativeHarness({ unlockEnabled: () => true });
      // Start-up restore: Alice's core restores, Bob's unlock is refused and swallowed.
      h.manager.restoreAll.mockImplementation(async () => {
        h.held.set(alice.webId, alice);
        h.remembered.set(alice.webId, alice);
        const bobToken = await h
          .config()
          .refreshTokens?.get(bobGrant)
          .catch(() => null);
        if (bobToken) h.held.set(bob.webId, bob);
        return [...h.held.values()];
      });
      nativeBindings.secureStore.get.mockRejectedValueOnce(
        Object.assign(new Error("cancelled"), { code: "cancelled" }),
      );
      expect((await h.backend.restoreAll()).map((account) => account.webId)).toEqual([alice.webId]);
      h.manager.add.mockClear();
      h.manager.restoreAll.mockClear();
      // "Sign in again" for Bob asks to unlock again; a second refusal cancels.
      nativeBindings.secureStore.get.mockRejectedValueOnce(
        Object.assign(new Error("lockout"), { code: "lockout" }),
      );
      await expect(h.backend.signIn({ webId: bob.webId })).rejects.toMatchObject({
        code: "locked-out",
      });
      expect(h.manager.add).not.toHaveBeenCalled();
      // Alice's live core is not restored again behind her back.
      expect(h.manager.restoreAll).not.toHaveBeenCalled();
      expect(nativeBindings.secureItems.size).toBe(1);
      // Once unlocked, the attempt may continue; the record is cleared.
      h.manager.add.mockImplementationOnce(async () => h.commit(bob));
      expect((await h.backend.signIn({ webId: bob.webId })).webId).toBe(bob.webId);
      expect(h.manager.add).toHaveBeenCalledOnce();
    });

    function lockedBob() {
      const bobGrant = { ...grant, webId: bob.webId, grant: "d".repeat(64) };
      return {
        bobGrant,
        async start() {
          vi.stubGlobal("window", {});
          vi.stubGlobal("localStorage", { getItem: () => null });
          nativeBindings.secureItems.clear();
          await storeOf(nativeHarness({ unlockEnabled: () => true })).set(bobGrant, "bob-token");
          const h = nativeHarness({ unlockEnabled: () => true });
          h.manager.restoreAll.mockImplementation(async () => {
            h.held.set(alice.webId, alice);
            h.remembered.set(alice.webId, alice);
            const bobToken = await h
              .config()
              .refreshTokens?.get(bobGrant)
              .catch(() => null);
            if (bobToken) h.held.set(bob.webId, bob);
            return [...h.held.values()];
          });
          nativeBindings.secureStore.get.mockRejectedValueOnce(
            Object.assign(new Error("cancelled"), { code: "cancelled" }),
          );
          await h.backend.restoreAll();
          h.manager.add.mockClear();
          return h;
        },
      };
    }

    /** pod-auth's single-account restore (sst-ab8d) over Bob's stored grant; Alice untouched. */
    function restoreBob(h: ReturnType<typeof harness>, bobGrant: typeof grant) {
      const restore = vi.fn<NonNullable<AccountManager["restore"]>>(async (webId) => {
        if (webId !== bob.webId) throw new UnknownAccountError(webId);
        const token = await h
          .config()
          .refreshTokens?.get(bobGrant)
          .catch(() => null);
        if (!token) return null;
        h.held.set(bob.webId, bob);
        h.emitChange();
        return bob;
      });
      Object.assign(h.manager, { restore });
      h.manager.restoreAll.mockClear();
      return restore;
    }

    it("an account unlocked after a refused start-up restores alone, without a new login (sst-ab8d)", async () => {
      const { bobGrant, start } = lockedBob();
      const h = await start();
      const restore = restoreBob(h, bobGrant);
      const listed = (webId: string) => ({ webId }) as SuiteAccount;
      expect(h.backend.locked(listed(bob.webId))).toBe(true);
      expect(h.backend.locked(listed(alice.webId))).toBe(false);
      // "Unlock" retries Bob's restore, which asks to unlock; a refusal cancels.
      nativeBindings.secureStore.get.mockRejectedValueOnce(
        Object.assign(new Error("lockout"), { code: "lockout" }),
      );
      await expect(h.backend.signIn({ webId: bob.webId })).rejects.toMatchObject({
        code: "locked-out",
      });
      expect(restore).toHaveBeenCalledExactlyOnceWith(bob.webId, { timeoutMs: RESTORE_TIMEOUT_MS });
      expect(h.manager.add).not.toHaveBeenCalled();
      expect(nativeBindings.secureItems.size).toBe(1);
      // Unlocked now: the stored grant restores. No login replaces it, and Alice's live core is
      // never restored again behind her back.
      expect((await h.backend.signIn({ webId: bob.webId })).webId).toBe(bob.webId);
      expect(h.backend.locked(listed(bob.webId))).toBe(false);
      expect(h.manager.add).not.toHaveBeenCalled();
      expect(h.manager.restoreAll).not.toHaveBeenCalled();
      expect(restore).toHaveBeenCalledTimes(2);
      expect(h.held.has(alice.webId)).toBe(true);
    });

    it("signing in retries the single restore once the recorded grant is unlocked (sst-ab8d)", async () => {
      const { bobGrant, start } = lockedBob();
      const h = await start();
      const restore = restoreBob(h, bobGrant);
      // The first retry fails before it reads the grant (offline, say); unlocking then restores.
      restore.mockResolvedValueOnce(null);
      const reads = nativeBindings.secureStore.get.mock.calls.length;
      expect((await h.backend.signIn({ webId: bob.webId })).webId).toBe(bob.webId);
      expect(restore).toHaveBeenCalledTimes(2);
      expect(h.manager.add).not.toHaveBeenCalled();
      // One prompt: the restore after the unlock reads the token the unlock kept in memory.
      expect(nativeBindings.secureStore.get.mock.calls.length).toBe(reads + 1);
    });

    it("an unlocked grant that still cannot restore signs in anew (sst-ab8d)", async () => {
      const { bobGrant, start } = lockedBob();
      const h = await start();
      const restore = restoreBob(h, bobGrant);
      restore.mockResolvedValue(null);
      h.manager.add.mockImplementationOnce(async () => h.commit(bob));
      expect((await h.backend.signIn({ webId: bob.webId })).webId).toBe(bob.webId);
      expect(restore).toHaveBeenCalledTimes(2);
      expect(h.manager.add).toHaveBeenCalledOnce();
    });

    it("cancelling a sign-in dismisses the single restore's unlock prompt (sst-ab8d, sst-nmgf)", async () => {
      const { bobGrant, start } = lockedBob();
      const h = await start();
      const restore = restoreBob(h, bobGrant);
      const prompting = deferred<void>();
      let dismiss = () => {};
      nativeBindings.secureStore.get.mockImplementationOnce(() => {
        prompting.resolve();
        return new Promise((_resolve, reject) => {
          dismiss = () => reject(Object.assign(new Error("cancelled"), { code: "cancelled" }));
        });
      });
      nativeBindings.secureStore.cancel.mockClear();
      nativeBindings.secureStore.cancel.mockImplementationOnce(async () => {
        dismiss();
        return {};
      });
      const cancel = new AbortController();
      const signingIn = h.backend.signIn({ webId: bob.webId }, { signal: cancel.signal });
      await prompting.promise;
      cancel.abort();
      await expect(signingIn).rejects.toMatchObject({ code: "cancelled" });
      expect(nativeBindings.secureStore.cancel).toHaveBeenCalledOnce();
      expect(restore).toHaveBeenCalledOnce();
      expect(h.manager.add).not.toHaveBeenCalled();
      expect(nativeBindings.secureItems.size).toBe(1);
    });

    it("cancelling a sign-in dismisses its repeated unlock prompt (sst-nmgf)", async () => {
      const h = await lockedBob().start();
      const prompting = deferred<void>();
      // The native read never answers on its own: only the store's cancel ends it.
      let dismiss = () => {};
      nativeBindings.secureStore.get.mockImplementationOnce(() => {
        prompting.resolve();
        return new Promise((_resolve, reject) => {
          dismiss = () => reject(Object.assign(new Error("cancelled"), { code: "cancelled" }));
        });
      });
      nativeBindings.secureStore.cancel.mockClear();
      nativeBindings.secureStore.cancel.mockImplementationOnce(async () => {
        dismiss();
        return {};
      });
      const cancel = new AbortController();
      const signingIn = h.backend.signIn({ webId: bob.webId }, { signal: cancel.signal });
      await prompting.promise;
      cancel.abort();
      await expect(signingIn).rejects.toMatchObject({ code: "cancelled" });
      expect(nativeBindings.secureStore.cancel).toHaveBeenCalledOnce();
      expect(h.manager.add).not.toHaveBeenCalled();
      // The grant stays locked: the next attempt asks again.
      nativeBindings.secureStore.get.mockRejectedValueOnce(
        Object.assign(new Error("cancelled"), { code: "cancelled" }),
      );
      await expect(h.backend.signIn({ webId: bob.webId })).rejects.toMatchObject({
        code: "cancelled",
      });
      expect(h.manager.add).not.toHaveBeenCalled();
    });

    it("pod-auth's read signal reaches the secure store; an abandoned read is no refusal (sst-nmgf)", async () => {
      vi.stubGlobal("window", {});
      vi.stubGlobal("localStorage", { getItem: () => null });
      nativeBindings.secureItems.clear();
      await storeOf(nativeHarness({ unlockEnabled: () => true })).set(grant, "refresh-token");
      const h = nativeHarness({ unlockEnabled: () => true });
      // The start-up restore is abandoned (pod-auth aborted its signal) before it read Alice's grant.
      h.manager.restoreAll.mockImplementation(async () => {
        await h
          .config()
          .refreshTokens?.get(grant, { signal: AbortSignal.abort() })
          .catch(() => null);
        return [];
      });
      nativeBindings.secureStore.get.mockClear();
      // A provider sign-in is not cancelled by it, as it would be by a refused unlock.
      h.manager.add.mockImplementationOnce(async () => h.commit(bob));
      expect((await h.backend.signIn({ issuer: alice.issuer })).webId).toBe(bob.webId);
      expect(nativeBindings.secureStore.get).not.toHaveBeenCalled();
      // Alice's grant is still unread, so signing in as Alice asks to unlock it before any login.
      nativeBindings.secureStore.get.mockRejectedValueOnce(
        Object.assign(new Error("cancelled"), { code: "cancelled" }),
      );
      await expect(h.backend.signIn({ webId: alice.webId })).rejects.toMatchObject({
        code: "cancelled",
      });
      expect(h.manager.add).toHaveBeenCalledOnce();
      expect(nativeBindings.secureItems.size).toBe(1);
    });

    it("a lockout during the start-up restore of a sign-in says so", async () => {
      vi.stubGlobal("window", {});
      vi.stubGlobal("localStorage", { getItem: () => null });
      nativeBindings.secureItems.clear();
      await storeOf(nativeHarness({ unlockEnabled: () => true })).set(grant, "refresh-token");
      const h = nativeHarness({ unlockEnabled: () => true });
      h.manager.restoreAll.mockImplementation(async () => {
        await h
          .config()
          .refreshTokens?.get(grant)
          .catch(() => null);
        return [];
      });
      nativeBindings.secureStore.get.mockRejectedValueOnce(
        Object.assign(new Error("lockout"), { code: "lockout" }),
      );
      await expect(h.backend.signIn({ issuer: alice.issuer })).rejects.toMatchObject({
        code: "locked-out",
      });
      expect(h.manager.add).not.toHaveBeenCalled();
    });

    it("a full secure store says so, so the user can sign out to free it (sst-06gd)", async () => {
      vi.stubGlobal("window", {});
      nativeBindings.secureItems.clear();
      const h = nativeHarness();
      h.manager.restoreAll.mockResolvedValue([]);
      // pod-auth wraps the storage error of the new grant's write.
      h.manager.add.mockImplementationOnce(async () => {
        await h.config().refreshTokens?.set(grant, "new-token");
        return h.commit(alice);
      });
      nativeBindings.secureStore.set.mockRejectedValueOnce(
        Object.assign(new Error("full"), { code: "full" }),
      );
      await expect(h.backend.signIn({ issuer: alice.issuer })).rejects.toMatchObject({
        code: "storage-full",
      });
    });

    it("a storage failure on the repeated unlock reports unavailable once, then signs in", async () => {
      const h = await lockedBob().start();
      nativeBindings.secureStore.get.mockRejectedValueOnce(
        Object.assign(new Error("failed"), { code: "failed" }),
      );
      await expect(h.backend.signIn({ webId: bob.webId })).rejects.toMatchObject({
        code: "unavailable",
      });
      expect(h.manager.add).not.toHaveBeenCalled();
      h.manager.add.mockImplementationOnce(async () => h.commit(bob));
      expect((await h.backend.signIn({ webId: bob.webId })).webId).toBe(bob.webId);
    });

    it("a stored grant written again clears its refused-unlock record", async () => {
      const { bobGrant, start } = lockedBob();
      const h = await start();
      await h.config().refreshTokens?.set(bobGrant, "rotated");
      const reads = nativeBindings.secureStore.get.mock.calls.length;
      h.manager.add.mockImplementationOnce(async () => h.commit(bob));
      expect((await h.backend.signIn({ webId: bob.webId })).webId).toBe(bob.webId);
      // No second unlock prompt: the record was cleared by the write.
      expect(nativeBindings.secureStore.get.mock.calls.length).toBe(reads);
    });

    describe("refusals outside the attempt's account (sst-c9cf)", () => {
      const carol = {
        ...alice,
        grantId: "carol-grant",
        webId: "https://pod.example/carol/profile#me",
        subject: "carol",
        storages: ["https://pod.example/carol/"],
      } satisfies Identity;
      const aliceGrant = { ...grant, grant: "a".repeat(64) };
      /** Bob locked and Alice live; while the attempt resolves its target, one read is refused. */
      async function refusedDuring(refusedGrant: typeof grant, lands: Identity = carol) {
        const h = await lockedBob().start();
        h.resolveTarget.mockImplementationOnce(async (input) => {
          nativeBindings.secureStore.get.mockRejectedValueOnce(
            Object.assign(new Error("cancelled"), { code: "cancelled" }),
          );
          await h
            .config()
            .refreshTokens?.get(refusedGrant)
            .catch(() => null);
          return input.includes("profile")
            ? { kind: "webid", webId: input }
            : { kind: "issuer", issuer: input };
        });
        h.manager.add.mockImplementationOnce(async () => h.commit(lands));
        return h;
      }

      it.each([
        ["a provider address", { issuer: carol.issuer }],
        ["a WebID", { webId: carol.webId }],
      ])("a refused refresh of a live account does not cancel signing in with %s", async (_label, hint) => {
        const h = await refusedDuring(aliceGrant);
        expect((await h.backend.signIn(hint)).webId).toBe(carol.webId);
        expect(h.manager.add).toHaveBeenCalledOnce();
      });

      it("a provider-address login that lands in the live account it refused to unlock is cancelled", async () => {
        const h = await refusedDuring(aliceGrant, alice);
        await expect(h.backend.signIn({ issuer: alice.issuer })).rejects.toMatchObject({
          code: "cancelled",
        });
        expect(h.manager.add).toHaveBeenCalledOnce();
        // The new grant used to stay stored, so the next start opened the account by itself.
        expect(h.manager.remove).toHaveBeenCalledExactlyOnceWith(alice.webId);
        expect(await h.backend.restoreAll()).toEqual([]);
      });

      it("a WebID sign-in is not cancelled by another account's refusal", async () => {
        const h = await refusedDuring(lockedBob().bobGrant);
        expect((await h.backend.signIn({ webId: carol.webId })).webId).toBe(carol.webId);
      });

      it("a provider-address sign-in is cancelled by a refusal for an account that is not live", async () => {
        const h = await refusedDuring(lockedBob().bobGrant);
        await expect(h.backend.signIn({ issuer: carol.issuer })).rejects.toMatchObject({
          code: "cancelled",
        });
        expect(h.manager.add).not.toHaveBeenCalled();
      });

      it("a locked record whose grant another tab replaced clears on its next read, without a prompt", async () => {
        const h = await lockedBob().start();
        // Another tab signed Bob in afresh: pod-auth deleted the old grant's key.
        nativeBindings.secureItems.clear();
        const bobAccount = {
          id: `solid:${bob.webId}`,
          kind: "solid" as const,
          webId: bob.webId,
          storageUrl: "https://pod.example/bob/",
          name: bob.webId,
        };
        // Isolate the clear-on-read path: the login fails, so no token write can clear the record.
        const before = nativeBindings.secureStore.get.mock.calls.length;
        const writes = nativeBindings.secureStore.set.mock.calls.length;
        h.manager.add.mockRejectedValueOnce(new Error("login failed"));
        await expect(h.backend.signIn({ webId: bob.webId })).rejects.toBeDefined();
        expect(h.manager.add).toHaveBeenCalledOnce();
        // Exactly one read of the recorded grant: it answered missing (no prompt, no refusal).
        expect(nativeBindings.secureStore.get.mock.calls.length).toBe(before + 1);
        expect(nativeBindings.secureStore.set.mock.calls.length).toBe(writes);
        // That read cleared the record: signing out reads no locked grant first.
        const reads = nativeBindings.secureStore.get.mock.calls.length;
        await h.backend.signOut(bobAccount);
        expect(nativeBindings.secureStore.get.mock.calls.length).toBe(reads);
      });
    });

    it("a provider-address sign-in is an explicit new login even for a locked account", async () => {
      const h = await lockedBob().start();
      h.manager.add.mockImplementationOnce(async () => h.commit(bob));
      expect((await h.backend.signIn({ issuer: bob.issuer })).webId).toBe(bob.webId);
      expect(h.manager.add).toHaveBeenCalledExactlyOnceWith(
        { issuer: bob.issuer },
        expect.anything(),
      );
    });

    describe("signing out of a locked account (sst-htgg)", () => {
      const bobAccount = {
        id: `solid:${bob.webId}`,
        kind: "solid" as const,
        webId: bob.webId,
        issuer: bob.issuer,
        storageUrl: "https://pod.example/bob/",
        name: bob.webId,
      };

      it.each([
        "cancelled",
        "background",
        "lockout",
      ] as const)("a %s unlock keeps the grant, revokes nothing and says so", async (code) => {
        const h = await lockedBob().start();
        h.manager.remove.mockClear();
        h.manager.restoreAll.mockClear();
        nativeBindings.secureStore.get.mockRejectedValueOnce(
          Object.assign(new Error(code), { code }),
        );
        expect(await h.backend.signOut(bobAccount)).toBe(lockedSignOut);
        expect(lockedSignOut.persistent).toBe(true);
        // pod-auth never ran its logout, so it could not purge the grant unrevoked.
        expect(h.manager.remove).not.toHaveBeenCalled();
        expect(h.manager.restoreAll).not.toHaveBeenCalled();
        expect(nativeBindings.secureItems.size).toBe(1);
        // Unlocked on the next try, the grant is restored from memory and removed (revoked).
        await expect(h.backend.signOut(bobAccount)).resolves.toBeUndefined();
        expect(h.manager.remove).toHaveBeenCalledWith(bob.webId);
        expect(h.held.has(bob.webId)).toBe(false);
      });

      it("unlocks once: the revocation reads the token without a second prompt", async () => {
        const h = await lockedBob().start();
        const reads = nativeBindings.secureStore.get.mock.calls.length;
        await expect(h.backend.signOut(bobAccount)).resolves.toBeUndefined();
        expect(nativeBindings.secureStore.get.mock.calls.length).toBe(reads + 1);
        expect(h.manager.remove).toHaveBeenLastCalledWith(bob.webId);
        expect(h.held.has(bob.webId)).toBe(false);
      });

      it("a storage failure on that unlock lets sign-out go on", async () => {
        const h = await lockedBob().start();
        nativeBindings.secureStore.get.mockRejectedValueOnce(
          Object.assign(new Error("failed"), { code: "failed" }),
        );
        await expect(h.backend.signOut(bobAccount)).resolves.toBeUndefined();
        expect(h.manager.restoreAll).toHaveBeenCalledTimes(2);
      });

      /** Bob live, plus an older superseded grant of his that this run never read. */
      async function twoGrants() {
        vi.stubGlobal("window", {});
        vi.stubGlobal("localStorage", { getItem: () => null });
        nativeBindings.secureItems.clear();
        const current = { ...grant, webId: bob.webId, grant: "d".repeat(64) };
        const superseded = { ...grant, webId: bob.webId, grant: "e".repeat(64) };
        const seed = storeOf(nativeHarness({ unlockEnabled: () => true }));
        await seed.set(current, "bob-token");
        await seed.set(superseded, "old-token");
        const h = nativeHarness({ unlockEnabled: () => true });
        h.manager.restoreAll.mockImplementation(async () => {
          if (await h.config().refreshTokens?.get(current)) h.held.set(bob.webId, bob);
          return [...h.held.values()];
        });
        await h.backend.restoreAll();
        // pod-auth's logout reads every grant of the scope; one it cannot read is purged unrevoked.
        const revoked: string[] = [];
        h.manager.remove.mockImplementation(async (webId) => {
          if (!h.held.delete(webId)) throw new UnknownAccountError(webId);
          for (const each of [current, superseded]) {
            const token = await h
              .config()
              .refreshTokens?.get(each)
              .catch(() => null);
            if (token) revoked.push(token);
          }
        });
        return { h, revoked };
      }

      it("a refused unlock of a superseded grant during removal says it was not ended (M1)", async () => {
        const { h, revoked } = await twoGrants();
        nativeBindings.secureStore.get.mockRejectedValueOnce(
          Object.assign(new Error("cancelled"), { code: "cancelled" }),
        );
        expect(await h.backend.signOut(bobAccount)).toBe(refusedSignOut);
        expect(refusedSignOut.persistent).toBe(true);
        expect(revoked).toEqual(["bob-token"]);
        expect(h.held.has(bob.webId)).toBe(false);
      });

      it("an unreadable grant during removal is reported as not ended, without blocking (M2)", async () => {
        const { h, revoked } = await twoGrants();
        nativeBindings.secureStore.get.mockRejectedValueOnce(
          Object.assign(new Error("failed"), { code: "failed" }),
        );
        expect(await h.backend.signOut(bobAccount)).toBe(unrevokedSignOut);
        expect(unrevokedSignOut.persistent).toBeUndefined();
        expect(revoked).toEqual(["bob-token"]);
      });

      it("a removal that reads every grant reports a clean sign-out", async () => {
        const { h, revoked } = await twoGrants();
        await expect(h.backend.signOut(bobAccount)).resolves.toBeUndefined();
        expect(revoked).toEqual(["bob-token", "old-token"]);
      });

      it("a refusal recorded before sign-out does not count against the removal", async () => {
        const { h } = await twoGrants();
        // Another WebID's refusal, or an earlier one of Bob's, is outside the removal.
        nativeBindings.secureStore.get.mockRejectedValueOnce(
          Object.assign(new Error("cancelled"), { code: "cancelled" }),
        );
        await h
          .config()
          .refreshTokens?.get({ ...grant, webId: bob.webId, grant: "e".repeat(64) })
          .catch(() => null);
        // That refusal left a locked record: sign-out unlocks it first, then removes cleanly.
        await expect(h.backend.signOut(bobAccount)).resolves.toBeUndefined();
      });

      it("a refusal during sign-out's own restore keeps the grant", async () => {
        vi.stubGlobal("window", {});
        vi.stubGlobal("localStorage", { getItem: () => null });
        nativeBindings.secureItems.clear();
        const bobGrant = { ...grant, webId: bob.webId, grant: "d".repeat(64) };
        await storeOf(nativeHarness({ unlockEnabled: () => true })).set(bobGrant, "bob-token");
        const h = nativeHarness({ unlockEnabled: () => true });
        h.manager.restoreAll.mockImplementation(async () => {
          const bobToken = await h
            .config()
            .refreshTokens?.get(bobGrant)
            .catch(() => null);
          if (bobToken) h.held.set(bob.webId, bob);
          return [...h.held.values()];
        });
        nativeBindings.secureStore.get.mockRejectedValueOnce(
          Object.assign(new Error("cancelled"), { code: "cancelled" }),
        );
        expect(await h.backend.signOut(bobAccount)).toBe(lockedSignOut);
        expect(h.manager.remove).toHaveBeenCalledOnce();
        expect(nativeBindings.secureItems.size).toBe(1);
      });
      describe("with single-account restore and forget (sst-cf30)", () => {
        async function notLiveBob() {
          vi.stubGlobal("window", {});
          vi.stubGlobal("localStorage", { getItem: () => null });
          nativeBindings.secureItems.clear();
          const bobGrant = { ...grant, webId: bob.webId, grant: "d".repeat(64) };
          await storeOf(nativeHarness({ unlockEnabled: () => true })).set(bobGrant, "bob-token");
          const h = nativeHarness({ unlockEnabled: () => true });
          h.manager.restoreAll.mockImplementation(async () => {
            h.held.set(alice.webId, alice);
            return [alice];
          });
          await h.backend.restoreAll();
          h.manager.restoreAll.mockClear();
          const read = () =>
            h
              .config()
              .refreshTokens?.get(bobGrant)
              .catch(() => null);
          const restore = vi.fn<NonNullable<AccountManager["restore"]>>(async () => {
            if (!(await read())) return null;
            h.held.set(bob.webId, bob);
            return bob;
          });
          // pod-auth's logout of the remembered scope reads the token to revoke it.
          const forget = vi.fn<NonNullable<AccountManager["forget"]>>(async () => {
            await read();
            nativeBindings.secureItems.clear();
          });
          Object.assign(h.manager, { restore, forget });
          return { h, restore, forget };
        }

        it("a refusal during sign-out's own single restore keeps the grant", async () => {
          const { h, restore, forget } = await notLiveBob();
          nativeBindings.secureStore.get.mockRejectedValueOnce(
            Object.assign(new Error("cancelled"), { code: "cancelled" }),
          );
          expect(await h.backend.signOut(bobAccount)).toBe(lockedSignOut);
          expect(restore).toHaveBeenCalledExactlyOnceWith(bob.webId, {
            timeoutMs: RESTORE_TIMEOUT_MS,
          });
          expect(forget).not.toHaveBeenCalled();
          expect(h.manager.restoreAll).not.toHaveBeenCalled();
          expect(h.held.has(alice.webId)).toBe(true);
          expect(nativeBindings.secureItems.size).toBe(1);
        });

        it("restores the one account and removes it, leaving the others alone", async () => {
          const { h, restore, forget } = await notLiveBob();
          await expect(h.backend.signOut(bobAccount)).resolves.toBeUndefined();
          expect(restore).toHaveBeenCalledExactlyOnceWith(bob.webId, {
            timeoutMs: RESTORE_TIMEOUT_MS,
          });
          expect(h.manager.remove).toHaveBeenLastCalledWith(bob.webId);
          expect(forget).not.toHaveBeenCalled();
          expect(h.manager.restoreAll).not.toHaveBeenCalled();
          expect(h.held.has(alice.webId)).toBe(true);
        });

        it("does not wait for a provider whose check read the grant and got no answer", async () => {
          const { h, restore, forget } = await notLiveBob();
          const remembered = vi.fn(async () => [{ webId: bob.webId, live: false, active: false }]);
          Object.assign(h.manager, { remembered });
          await h.backend.restoreAll(undefined, { again: true });
          expect(h.backend.unverified(bobAccount)).toBe(true);
          await expect(h.backend.signOut(bobAccount)).resolves.toBeUndefined();
          expect(restore).not.toHaveBeenCalled();
          expect(forget).toHaveBeenCalledExactlyOnceWith(bob.webId);
          expect(h.backend.unverified(bobAccount)).toBe(false);
        });

        it("a refusal while forgetting an unrestorable grant says it was not ended", async () => {
          const { h, restore, forget } = await notLiveBob();
          restore.mockResolvedValueOnce(null);
          nativeBindings.secureStore.get.mockRejectedValueOnce(
            Object.assign(new Error("cancelled"), { code: "cancelled" }),
          );
          expect(await h.backend.signOut(bobAccount)).toBe(refusedSignOut);
          expect(forget).toHaveBeenCalledExactlyOnceWith(bob.webId);
        });

        it("an unreadable grant while forgetting is reported as not ended", async () => {
          const { h, restore } = await notLiveBob();
          restore.mockResolvedValueOnce(null);
          nativeBindings.secureStore.get.mockRejectedValueOnce(
            Object.assign(new Error("failed"), { code: "failed" }),
          );
          expect(await h.backend.signOut(bobAccount)).toBe(unrevokedSignOut);
        });
      });
    });

    it("a provider sign-in during a start-up restore whose unlock is refused is cancelled", async () => {
      vi.stubGlobal("window", {});
      vi.stubGlobal("localStorage", { getItem: () => null });
      nativeBindings.secureItems.clear();
      await storeOf(nativeHarness({ unlockEnabled: () => true })).set(grant, "refresh-token");
      const h = nativeHarness({ unlockEnabled: () => true });
      let release = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      h.manager.restoreAll.mockImplementation(async () => {
        await gate;
        await h
          .config()
          .refreshTokens?.get(grant)
          .catch(() => null);
        return [];
      });
      nativeBindings.secureStore.get.mockRejectedValueOnce(
        Object.assign(new Error("background"), { code: "background" }),
      );
      const startup = h.backend.restore();
      const attempt = h.backend.signIn({ issuer: alice.issuer });
      release();
      await expect(attempt).rejects.toMatchObject({ code: "cancelled" });
      await expect(startup).resolves.toBeNull();
      expect(h.manager.add).not.toHaveBeenCalled();
    });

    it("signs in as usual when no stored grant needed unlocking", async () => {
      const h = nativeHarness();
      h.manager.restoreAll.mockResolvedValue([]);
      await expect(h.backend.signIn({ issuer: alice.issuer })).resolves.toBeDefined();
      expect(h.manager.add).toHaveBeenCalledOnce();
    });
  });

  it("keeps the web popup path without loading native bindings", async () => {
    const h = nativeHarness({ isNativeApp: () => false });
    h.manager.add.mockImplementation(async (_hint, options) => {
      if (!options?.signal) throw new Error("Expected a login signal");
      expect(await h.config().ui.getCode(nativeAuthorizationUrl(), options.signal)).toContain(
        "/auth/callback.html?",
      );
      return h.commit(alice);
    });
    await h.backend.signIn({ issuer: alice.issuer });
    expect(h.config()).toMatchObject({
      clientId: alice.clientId,
      redirectUri: "https://suite.example/auth/callback.html",
      allowInsecureLoopback: false,
    });
    expect(h.config()).not.toHaveProperty("nativeRedirect");
    expect(h.config()).not.toHaveProperty("refreshTokens");
    expect(h.openPopup).toHaveBeenCalledExactlyOnceWith("https://suite.example/auth/callback.html");
    expect(h.popup.getCode).toHaveBeenCalledOnce();
    expect(h.popup.close).toHaveBeenCalledOnce();
    expect(h.loadPlugin).not.toHaveBeenCalled();
  });
});

describe("Solid shell over the account manager", () => {
  it.each([
    { issuer: alice.issuer },
    { webId: alice.webId },
  ])("maps and authenticates %j without storing credentials", async (hint) => {
    const h = harness();
    const localStorage = { setItem: vi.fn() };
    vi.stubGlobal("localStorage", localStorage);
    const account = await h.backend.signIn(hint);
    expect(h.manager.add).toHaveBeenCalledWith(hint, { signal: expect.any(AbortSignal) });
    expect(account).toEqual({
      id: `solid:${alice.webId}`,
      kind: "solid",
      webId: alice.webId,
      issuer: alice.issuer,
      name: "Alice",
      photoUrl: "https://images.example/alice.png",
      storageUrl: alice.storages[0],
    });
    expect(h.config()).toMatchObject({
      clientId: alice.clientId,
      redirectUri: "https://suite.example/auth/callback.html",
      allowInsecureLoopback: false,
    });
    expect(h.config().boundary).toBeUndefined();
    expect(h.publicFetch).toHaveBeenCalledWith(
      alice.webId,
      expect.objectContaining({ credentials: "omit" }),
    );
    expect(localStorage.setItem).not.toHaveBeenCalled();
    expect(h.openPopup).toHaveBeenCalledBefore(h.resolveTarget);
    expect(h.popup.close).toHaveBeenCalledOnce();
    const init = { method: "GET", headers: { accept: "text/turtle" } };
    expect(
      await (await h.backend.fetchFor(account)(`${account.storageUrl}private`, init)).text(),
    ).toBe("private content");
    // The request names its account and never prompts; the active-account fetch is unused.
    expect(h.manager.fetchFor).toHaveBeenCalledWith(alice.webId, { interactive: false });
    // A stored answer is checked with the pod before it is used.
    expect(h.resourceFetch).toHaveBeenCalledWith(`${account.storageUrl}private`, {
      ...init,
      cache: "no-cache",
    });
    expect(h.manager.fetch).not.toHaveBeenCalled();
    expect(h.manager.nonInteractiveFetch).not.toHaveBeenCalled();
  });

  it("passes the complete popup callback to pod-auth's UI seam", async () => {
    const h = harness();
    h.manager.add.mockImplementation(async (_hint, options) => {
      const url = new URL("https://id.example/authorize?prompt=consent");
      if (!options?.signal) throw new Error("Expected a login signal");
      expect(await h.config().ui.getCode(url, options.signal)).toContain("&state=example");
      return h.commit(alice);
    });
    await h.backend.signIn({ issuer: alice.issuer });
    expect(h.popup.getCode).toHaveBeenCalledOnce();
    // Once the attempt ends, nothing can reach the popup.
    await expect(
      h.config().ui.getCode(new URL("https://id.example/authorize"), new AbortController().signal),
    ).rejects.toEqual(new SignInError("cancelled"));
    expect(h.popup.getCode).toHaveBeenCalledOnce();
  });

  it.each([
    "http://localhost:3210/",
    "http://127.0.0.1:3210/",
    "http://[::1]:3210/",
  ])("reuses Drive's development registration at %s", async (origin) => {
    vi.stubGlobal("location", new URL(origin));
    const h = harness();
    await h.backend.signIn({ issuer: "http://localhost:3000/" });
    expect(h.config()).toMatchObject({
      clientId: { dynamicRegistration: true },
      allowInsecureLoopback: true,
      redirectUri: new URL("/auth/callback.html", origin).href,
    });
  });

  it("keeps production HTTPS-only even when served on localhost", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubGlobal("location", new URL("https://localhost/"));
    const h = harness();
    await h.backend.signIn({ issuer: alice.issuer });
    expect(h.config().clientId).toBe("https://localhost/.well-known/solid-client-id.jsonld");
    expect(h.config().allowInsecureLoopback).toBe(false);
    await expect(h.backend.signIn({ issuer: "http://localhost:3000/" })).rejects.toMatchObject({
      code: "invalid-url",
    });
  });

  it("restores every account once across StrictMode replay, with the manager's active first", async () => {
    const h = harness();
    h.remembered.set(alice.webId, alice);
    h.remembered.set(bob.webId, bob);
    const [first, second] = await Promise.all([h.backend.restoreAll(), h.backend.restoreAll()]);
    expect(first.map((account) => account.webId)).toEqual([alice.webId, bob.webId]);
    expect(second).toEqual(first);
    expect(h.manager.restoreAll).toHaveBeenCalledOnce();
    expect((await h.backend.restore())?.webId).toBe(bob.webId);
    // A later call reports only accounts that are still live.
    const [restoredAlice] = first;
    if (!restoredAlice) throw new Error("Alice was not restored");
    await h.backend.signOut(restoredAlice);
    expect((await h.backend.restoreAll()).map((account) => account.webId)).toEqual([bob.webId]);
  });

  it("adds a second account without removing the first", async () => {
    const h = harness();
    const first = await h.backend.signIn({ webId: alice.webId });
    h.manager.add.mockImplementationOnce(async () => h.commit(bob));
    const second = await h.backend.signIn({ webId: bob.webId });
    expect(second.webId).toBe(bob.webId);
    expect(h.manager.remove).not.toHaveBeenCalled();
    await h.backend.fetchFor(first)(`${first.storageUrl}a`);
    await h.backend.fetchFor(second)(`${second.storageUrl}b`);
    expect(h.manager.fetchFor.mock.calls.map(([webId]) => webId)).toEqual([alice.webId, bob.webId]);
  });

  it("switches to a live account by WebID without authorizing or opening UI", async () => {
    const h = harness();
    const first = await h.backend.signIn({ webId: alice.webId });
    h.manager.add.mockImplementationOnce(async () => h.commit(bob));
    await h.backend.signIn({ webId: bob.webId });
    expect(await h.backend.signIn({ webId: alice.webId })).toBe(first);
    expect(h.manager.add).toHaveBeenCalledTimes(2);
    expect(h.popup.getCode).not.toHaveBeenCalled();
    expect(h.popup.close).toHaveBeenCalledTimes(3);
  });

  it("signs in again when a provider hint is used for an already live account", async () => {
    const h = harness();
    const first = await h.backend.signIn({ webId: alice.webId });
    const old = h.backend.fetchFor(first);
    h.manager.add.mockImplementationOnce(async () => h.commit({ ...alice, grantId: "renewed" }));
    const renewed = await h.backend.signIn({ issuer: alice.issuer });
    expect(renewed).not.toBe(first);
    await expect(old(`${first.storageUrl}x`)).rejects.toThrow("Sign in to continue");
    expect((await h.backend.fetchFor(renewed)(`${first.storageUrl}x`)).ok).toBe(true);
  });

  it("signs out of one account only and invalidates its handles", async () => {
    const h = harness();
    const first = await h.backend.signIn({ webId: alice.webId });
    h.manager.add.mockImplementationOnce(async () => h.commit(bob));
    const second = await h.backend.signIn({ webId: bob.webId });
    const handle = h.backend.fetchFor(first);
    expect(await h.backend.signOut(first)).toBeUndefined();
    expect(h.manager.remove).toHaveBeenCalledExactlyOnceWith(alice.webId);
    await expect(handle(`${first.storageUrl}x`)).rejects.toThrow("Sign in to continue");
    expect((await h.backend.fetchFor(second)(`${second.storageUrl}x`)).ok).toBe(true);
    // Other kinds and mismatched IDs are not this backend's to sign out.
    await h.backend.signOut({ ...second, kind: "demo" });
    await h.backend.signOut({ ...second, id: "solid:someone-else" });
    expect(h.manager.remove).toHaveBeenCalledOnce();
  });

  it("restores once to remove an account that is remembered but not live here", async () => {
    const h = harness();
    h.remembered.set(alice.webId, alice);
    await h.backend.signOut({
      id: `solid:${alice.webId}`,
      kind: "solid",
      webId: alice.webId,
      issuer: alice.issuer,
      name: "Alice",
      storageUrl: "https://pod.example/alice/",
    });
    expect(h.manager.restoreAll).toHaveBeenCalledOnce();
    expect(h.manager.remove).toHaveBeenCalledTimes(2);
    expect(h.held.size).toBe(0);
    expect(h.remembered.size).toBe(0);
    // A restore in progress elsewhere cannot bring the signed-out account back.
    expect(await h.backend.restoreAll()).toEqual([]);
  });

  it("propagates sign-out failures other than an unknown account", async () => {
    const h = harness();
    const account = await h.backend.signIn({ webId: alice.webId });
    h.manager.remove.mockRejectedValueOnce(new Error("storage unavailable"));
    await expect(h.backend.signOut(account)).rejects.toThrow("storage unavailable");
    // The shell session ended regardless.
    await expect(h.backend.fetchFor(account)(account.storageUrl)).rejects.toThrow(
      "Sign in to continue",
    );
  });

  it("reports expiry of one account by its shell ID and supports unsubscribe", async () => {
    const h = harness();
    const first = await h.backend.signIn({ webId: alice.webId });
    h.manager.add.mockImplementationOnce(async () => h.commit(bob));
    const second = await h.backend.signIn({ webId: bob.webId });
    const expired = vi.fn();
    const stop = h.backend.onExpired(expired);
    h.backend.onExpired(() => {
      throw new Error("observer");
    });
    h.expire(alice.webId);
    expect(expired).toHaveBeenCalledExactlyOnceWith(first.id);
    await expect(h.backend.fetchFor(first)(first.storageUrl)).rejects.toThrow(
      "Sign in to continue",
    );
    expect((await h.backend.fetchFor(second)(second.storageUrl)).ok).toBe(true);
    // So does a refusal for one that was only remembered: the shell may list it as unchecked.
    h.expire("https://pod.example/carol/profile#me");
    expect(expired).toHaveBeenLastCalledWith("solid:https://pod.example/carol/profile#me");
    stop();
    h.expire(bob.webId);
    expect(expired).toHaveBeenCalledTimes(2);
  });

  it("ends an account whose exact grant the manager no longer holds", async () => {
    const h = harness();
    const account = await h.backend.signIn({ webId: alice.webId });
    const expired = vi.fn();
    h.backend.onExpired(expired);
    // Another add in this browser replaced the grant: the old handle must not use the new one.
    h.held.set(alice.webId, { ...alice, grantId: "replacement" });
    h.emitChange();
    expect(expired).toHaveBeenCalledExactlyOnceWith(account.id);
    await expect(h.backend.fetchFor(account)(account.storageUrl)).rejects.toThrow("Sign in");
    expect(h.manager.fetchFor).not.toHaveBeenCalled();
  });

  it("does not mistake transient errors or 401s outside the account's storage for expiry", async () => {
    const h = harness();
    const account = await h.backend.signIn({ webId: alice.webId });
    const expired = vi.fn();
    h.backend.onExpired(expired);
    h.resourceFetch.mockRejectedValueOnce(new TypeError("offline"));
    await expect(h.backend.fetchFor(account)(account.storageUrl)).rejects.toThrow("offline");
    h.resourceFetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect((await h.backend.fetchFor(account)("https://pod.example/bob/x")).status).toBe(401);
    h.resourceFetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
    // Same origin, sibling path: still not the account's storage.
    expect((await h.backend.fetchFor(account)("https://pod.example/alice2/x")).status).toBe(401);
    h.resourceFetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
    expect((await h.backend.fetchFor(account)(`${account.storageUrl}x`)).status).toBe(403);
    expect(expired).not.toHaveBeenCalled();
    h.resourceFetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
    const request = new Request(`${account.storageUrl}x`);
    expect((await h.backend.fetchFor(account)(request)).status).toBe(401);
    expect(expired).toHaveBeenCalledExactlyOnceWith(account.id);
  });

  it("fences a response that arrives after its account signed out", async () => {
    const h = harness();
    const account = await h.backend.signIn({ webId: alice.webId });
    const gate = deferred<Response>();
    h.resourceFetch.mockReturnValueOnce(gate.promise);
    const pending = h.backend.fetchFor(account)(account.storageUrl);
    await h.backend.signOut(account);
    gate.resolve(new Response("late"));
    await expect(pending).rejects.toThrow("Sign in to continue");
  });

  it("obtains a relay-scoped fetch from that account's own core without widening it", async () => {
    const h = harness();
    const account = await h.backend.signIn({ issuer: alice.issuer });
    const origins = ["https://relay.example"];
    const fetch = h.backend.fetchFor(account, { extraResourceOrigins: origins });
    origins.push("https://evil.example");
    await fetch("https://relay.example/push/registrations/id", { method: "PUT" });
    await fetch("https://relay.example/push/registrations/id", { method: "PUT" });
    expect(h.manager.authFor).toHaveBeenCalledWith(alice.webId);
    expect(h.core.fetchFor).toHaveBeenCalledExactlyOnceWith(
      { webId: account.webId, issuer: alice.issuer },
      { extraResourceOrigins: ["https://relay.example"] },
    );
    expect(h.manager.fetch).not.toHaveBeenCalled();
    await h.backend.signOut(account);
    await expect(fetch("https://relay.example/push/registrations/id")).rejects.toThrow("Sign in");
    expect(h.scopedFetch).toHaveBeenCalledTimes(2);
  });

  it("never uses an interactive fetch: no extra origins, or a request outside them", async () => {
    const h = harness();
    const account = await h.backend.signIn({ issuer: alice.issuer });
    const expired = vi.fn();
    h.backend.onExpired(expired);
    // The push runtime's default: an empty list grants nothing and must not reach the core's
    // interactive fallback.
    await h.backend.fetchFor(account, { extraResourceOrigins: [] })(`${account.storageUrl}a`);
    const scoped = h.backend.fetchFor(account, {
      extraResourceOrigins: ["https://relay.example"],
    });
    h.resourceFetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
    // The account's own storage through a relay-scoped handle: still non-interactive, so a
    // refusal returns its 401 and ends the session instead of starting a sign-in.
    expect((await scoped(`${account.storageUrl}b`)).status).toBe(401);
    expect(h.manager.fetchFor).toHaveBeenCalledTimes(2);
    for (const call of h.manager.fetchFor.mock.calls)
      expect(call).toEqual([alice.webId, { interactive: false }]);
    expect(h.core.fetchFor).not.toHaveBeenCalled();
    expect(h.scopedFetch).not.toHaveBeenCalled();
    expect(h.manager.fetch).not.toHaveBeenCalled();
    expect(expired).toHaveBeenCalledExactlyOnceWith(account.id);
  });

  it("gives the sign-in window once, to the attempt that opened it", async () => {
    const h = harness();
    const second = vi.fn();
    h.manager.add.mockImplementation(async (_hint, options) => {
      if (!options?.signal) throw new Error("Expected a login signal");
      await h.config().ui.getCode(new URL("https://id.example/authorize"), options.signal);
      // Another core's code flow while this attempt still authorizes is refused, and never
      // reaches the window this attempt opened.
      await h
        .config()
        .ui.getCode(new URL("https://other-op.example/authorize"), new AbortController().signal)
        .catch(second);
      return h.commit(alice);
    });
    await h.backend.signIn({ issuer: alice.issuer });
    expect(second).toHaveBeenCalledExactlyOnceWith(new SignInError("cancelled"));
    expect(h.popup.getCode).toHaveBeenCalledOnce();
    expect(h.popup.getCode.mock.calls[0]?.[0].href).toBe("https://id.example/authorize");
  });

  it("closes the window with its attempt even when the code flow's own signal stays open", async () => {
    const h = harness();
    const controller = new AbortController();
    let seen: AbortSignal | undefined;
    h.popup.getCode.mockImplementation(
      (_url: URL, signal: AbortSignal) =>
        new Promise<string>((_resolve, reject) => {
          seen = signal;
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    );
    h.manager.add.mockImplementation(async () => {
      // pod-auth's own signal for the flow is not the attempt's.
      await h
        .config()
        .ui.getCode(new URL("https://id.example/authorize"), new AbortController().signal);
      return h.commit(alice);
    });
    const pending = h.backend.signIn({ issuer: alice.issuer }, { signal: controller.signal });
    await vi.waitFor(() => expect(seen).toBeDefined());
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "cancelled" });
    expect(seen?.aborted).toBe(true);
  });

  it("revives a remembered account that missed start-up restore instead of authorizing it", async () => {
    const h = harness();
    h.remembered.set(bob.webId, bob);
    // Bob's refresh failed transiently at start-up; the restore itself succeeded.
    h.manager.restoreAll.mockImplementationOnce(async () => []);
    expect(await h.backend.restoreAll()).toEqual([]);
    const account = await h.backend.signIn({ webId: bob.webId });
    expect(account).toMatchObject({ webId: bob.webId });
    expect(h.manager.add).not.toHaveBeenCalled();
    expect(h.popup.getCode).not.toHaveBeenCalled();
    expect(h.manager.restoreAll).toHaveBeenCalledTimes(2);
    await h.backend.fetchFor(account)(`${account.storageUrl}x`);
    expect(h.manager.fetchFor).toHaveBeenLastCalledWith(bob.webId, { interactive: false });
  });

  it("never restores again while another account is live, so its cores are not disturbed", async () => {
    const h = harness();
    h.remembered.set(alice.webId, alice);
    h.remembered.set(bob.webId, bob);
    h.manager.restoreAll.mockImplementationOnce(async () => {
      h.held.set(alice.webId, alice);
      h.emitChange();
      return [alice];
    });
    const [first] = await h.backend.restoreAll();
    if (!first) throw new Error("Expected Alice to restore");
    const relay = h.backend.fetchFor(first, { extraResourceOrigins: ["https://relay.example"] });
    await relay("https://relay.example/push");
    // Bob missed start-up restore, and a brand-new WebID was never remembered: neither restores
    // Alice's core again (which would start a new session epoch for it).
    const carol = {
      ...bob,
      grantId: "carol-grant",
      webId: "https://pod.example/carol/profile#me",
      subject: "carol",
      storages: ["https://pod.example/carol/"],
    };
    h.manager.add
      .mockImplementationOnce(async () => h.commit(bob))
      .mockImplementationOnce(async () => h.commit(carol));
    await h.backend.signIn({ webId: bob.webId });
    await h.backend.signIn({ webId: carol.webId });
    expect(h.manager.restoreAll).toHaveBeenCalledOnce();
    expect(h.manager.add).toHaveBeenCalledTimes(2);
    await relay("https://relay.example/push");
    expect(h.core.fetchFor).toHaveBeenCalledOnce();
    expect(h.scopedFetch).toHaveBeenCalledTimes(2);
  });

  it("makes a fresh relay-scoped fetch after the cached one fails", async () => {
    const h = harness();
    const account = await h.backend.signIn({ issuer: alice.issuer });
    const relay = h.backend.fetchFor(account, { extraResourceOrigins: ["https://relay.example"] });
    h.scopedFetch.mockRejectedValueOnce(new Error("Session changed during authentication"));
    await expect(relay("https://relay.example/push")).rejects.toThrow("Session changed");
    expect((await relay("https://relay.example/push")).status).toBe(204);
    expect(h.core.fetchFor).toHaveBeenCalledTimes(2);
    for (const nth of [1, 2])
      expect(h.core.fetchFor).toHaveBeenNthCalledWith(
        nth,
        { webId: alice.webId, issuer: alice.issuer },
        { extraResourceOrigins: ["https://relay.example"] },
      );
  });

  it("authorizes afresh for a grant whose session ended here, even though the manager holds it", async () => {
    const h = harness();
    const account = await h.backend.signIn({ webId: alice.webId });
    h.resourceFetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
    expect((await h.backend.fetchFor(account)(`${account.storageUrl}x`)).status).toBe(401);
    expect(h.held.has(alice.webId)).toBe(true);
    h.manager.add.mockImplementationOnce(async () => h.commit({ ...alice, grantId: "renewed" }));
    await h.backend.signIn({ webId: alice.webId });
    expect(h.manager.add).toHaveBeenCalledTimes(2);
  });

  it("grants a shared address to the live account only, and drops a grant that outlives it", async () => {
    const h = harness();
    const shared = "https://pod.example/bob/sheets/budget/";
    const account = await h.backend.signIn({ issuer: alice.issuer });
    await expect(h.backend.grantResource(account, shared)).rejects.toThrow("isn't available");
    const grant = { root: shared, origin: "https://pod.example", created: 1 };
    const grantResource = vi.fn<NonNullable<PodAuth["grantResource"]>>(async () => grant);
    const revokeResource = vi.fn<NonNullable<PodAuth["revokeResource"]>>(() => true);
    Object.assign(h.core, { grantResource, revokeResource });
    const handle = await h.backend.grantResource(account, shared);
    handle.revoke();
    expect(revokeResource).toHaveBeenCalledExactlyOnceWith(grant);
    revokeResource.mockClear();
    expect(grantResource).toHaveBeenCalledExactlyOnceWith(shared);
    for (const other of [
      { ...account, id: "solid:other" },
      { ...account, kind: "demo" as const },
    ])
      await expect(h.backend.grantResource(other, shared)).rejects.toThrow("Sign in to continue");
    expect(grantResource).toHaveBeenCalledOnce();
    const gate = deferred<typeof grant>();
    grantResource.mockReturnValueOnce(gate.promise);
    const pending = h.backend.grantResource(account, shared);
    await h.backend.signOut(account);
    gate.resolve(grant);
    await expect(pending).rejects.toThrow("Sign in to continue");
    expect(revokeResource).toHaveBeenCalledExactlyOnceWith(grant);
    await expect(h.backend.grantResource(account, shared)).rejects.toThrow("Sign in to continue");
  });

  it("keeps a replacement grant when an earlier read is denied late", async () => {
    const h = harness();
    const url = "https://pod.example/bob/notes/shared.ttl";
    const account = await h.backend.signIn({ issuer: alice.issuer });
    const first = { root: url, origin: new URL(url).origin, created: 1 };
    let current = first;
    const revokeResource = vi.fn(() => true);
    Object.assign(h.core, {
      grantResource: async () => current,
      grants: () => [current],
      revokeResource,
    });
    const old = await h.backend.grantResource(account, url);
    current = { ...first, created: 2 };
    const replacement = await h.backend.grantResource(account, url);
    old.revoke();
    expect(revokeResource).not.toHaveBeenCalled();
    replacement.revoke();
    expect(revokeResource).toHaveBeenCalledExactlyOnceWith(current);
  });

  it("counts holders of a shared covering grant: a failed read in one feature keeps another's (sst-3f71)", async () => {
    const h = harness();
    const account = await h.backend.signIn({ issuer: alice.issuer });
    // Drive shared a folder; Sheets then asks for a workbook inside it. pod-auth returns the
    // identical covering grant to both.
    const covering = {
      root: "https://pod.example/bob/shared/",
      origin: "https://pod.example",
      created: 1,
    };
    const revokeResource = vi.fn(() => true);
    Object.assign(h.core, {
      grantResource: async () => covering,
      grants: () => [covering],
      revokeResource,
    });
    const drive = await h.backend.grantResource(account, covering.root);
    const sheets = await h.backend.grantResource(account, `${covering.root}budget/`);
    // Sheets' account read failed: it lets go, and Drive's share stays open.
    sheets.revoke();
    sheets.revoke();
    expect(revokeResource).not.toHaveBeenCalled();
    drive.revoke();
    expect(revokeResource).toHaveBeenCalledExactlyOnceWith(covering);
    drive.revoke();
    expect(revokeResource).toHaveBeenCalledOnce();
    // A later holder counts from zero again.
    const again = await h.backend.grantResource(account, covering.root);
    again.revoke();
    expect(revokeResource).toHaveBeenCalledTimes(2);
  });

  it("the last holder of a grant pod-auth already ended revokes nothing (sst-3f71)", async () => {
    const h = harness();
    const account = await h.backend.signIn({ issuer: alice.issuer });
    const grant = { root: "https://pod.example/bob/x/", origin: "https://pod.example", created: 1 };
    const revokeResource = vi.fn(() => true);
    Object.assign(h.core, { grantResource: async () => grant, grants: () => [], revokeResource });
    (await h.backend.grantResource(account, grant.root)).revoke();
    expect(revokeResource).not.toHaveBeenCalled();
  });

  describe("with pod-auth's single-account restore and forget (sst-ab8d, sst-cf30)", () => {
    const bobAccount = {
      id: `solid:${bob.webId}`,
      kind: "solid" as const,
      webId: bob.webId,
      issuer: bob.issuer,
      storageUrl: "https://pod.example/bob/",
      name: bob.webId,
    };
    function single(h: ReturnType<typeof harness>) {
      const restore = vi.fn<NonNullable<AccountManager["restore"]>>(async (webId) => {
        const identity = h.remembered.get(webId);
        if (!identity) throw new UnknownAccountError(webId);
        h.held.set(webId, identity);
        h.emitChange();
        return identity;
      });
      const forget = vi.fn<NonNullable<AccountManager["forget"]>>(async (webId) => {
        if (!h.remembered.delete(webId)) throw new UnknownAccountError(webId);
        h.held.delete(webId);
        h.emitChange();
      });
      Object.assign(h.manager, { restore, forget });
      return { restore, forget };
    }
    /** Alice live; Bob remembered but not restored (offline at start-up, or another tab's). */
    async function aliceLiveBobRemembered() {
      const h = harness();
      await h.backend.signIn({ webId: alice.webId });
      h.remembered.set(bob.webId, bob);
      h.manager.restoreAll.mockClear();
      h.manager.add.mockClear();
      return { h, ...single(h) };
    }

    it("revives a remembered account while another is live, restoring only that one", async () => {
      const { h, restore } = await aliceLiveBobRemembered();
      expect((await h.backend.signIn({ webId: bob.webId })).webId).toBe(bob.webId);
      expect(restore).toHaveBeenCalledExactlyOnceWith(bob.webId, { timeoutMs: RESTORE_TIMEOUT_MS });
      expect(h.manager.restoreAll).not.toHaveBeenCalled();
      expect(h.manager.add).not.toHaveBeenCalled();
    });

    it("authorizes a WebID the manager does not remember", async () => {
      const { h, restore } = await aliceLiveBobRemembered();
      h.remembered.delete(bob.webId);
      h.manager.add.mockImplementationOnce(async () => h.commit(bob));
      expect((await h.backend.signIn({ webId: bob.webId })).webId).toBe(bob.webId);
      expect(restore).toHaveBeenCalledOnce();
      expect(h.manager.add).toHaveBeenCalledOnce();
    });

    it("never restores a grant whose session ended in this tab", async () => {
      const h = harness();
      const { restore } = single(h);
      const account = await h.backend.signIn({ webId: alice.webId });
      h.resourceFetch.mockResolvedValueOnce(new Response(null, { status: 401 }));
      await h.backend.fetchFor(account)(`${account.storageUrl}x`);
      h.held.delete(alice.webId);
      restore.mockClear();
      h.manager.add.mockImplementationOnce(async () => h.commit({ ...alice, grantId: "renewed" }));
      await h.backend.signIn({ webId: alice.webId });
      expect(restore).not.toHaveBeenCalled();
      expect(h.manager.add).toHaveBeenCalledTimes(2);
    });

    it("signs out of a non-live account without asking its provider for a session first", async () => {
      const { h, restore, forget } = await aliceLiveBobRemembered();
      await expect(h.backend.signOut(bobAccount)).resolves.toBeUndefined();
      expect(restore).not.toHaveBeenCalled();
      expect(forget).toHaveBeenCalledExactlyOnceWith(bob.webId);
      expect(h.manager.restoreAll).not.toHaveBeenCalled();
      expect(h.remembered.has(bob.webId)).toBe(false);
      expect(h.held.has(alice.webId)).toBe(true);
    });

    it("forgets a remembered account that cannot restore, so it does not come back", async () => {
      const { h, restore, forget } = await aliceLiveBobRemembered();
      restore.mockResolvedValueOnce(null);
      await expect(h.backend.signOut(bobAccount)).resolves.toBeUndefined();
      expect(forget).toHaveBeenCalledExactlyOnceWith(bob.webId);
      expect(h.remembered.has(bob.webId)).toBe(false);
      expect(h.held.has(alice.webId)).toBe(true);
      // A failing restore is the same: nothing restorable, so the pointer is forgotten.
      h.remembered.set(bob.webId, bob);
      restore.mockRejectedValueOnce(new Error("offline"));
      await expect(h.backend.signOut(bobAccount)).resolves.toBeUndefined();
      expect(h.remembered.has(bob.webId)).toBe(false);
    });

    // pod-auth deletes such a sign-in here and resolves, so this used to look like a clean sign-out.
    it("a provider that refused to end a sign-in is reported, for that sign-out only", async () => {
      const h = harness();
      const account = await h.backend.signIn({ issuer: alice.issuer });
      h.manager.remove.mockImplementationOnce(async () => {
        h.config().onError?.(new Error("refused"));
      });
      expect(await h.backend.signOut(account)).toBe(unendedSignOut);
      expect(unendedSignOut.persistent).toBeUndefined();
      const again = await h.backend.signIn({ issuer: alice.issuer });
      await expect(h.backend.signOut(again)).resolves.toBeUndefined();
    });

    // sst-6c4a: pod-auth reports what a sign-out could not finish; it used to reject as an error.
    it("a provider that could not be reached is reported plainly and asked again when online", async () => {
      const page = new EventTarget();
      vi.stubGlobal("window", page);
      const h = harness();
      const finishSignOuts = vi.fn(async () => {
        throw new RevocationPendingError();
      });
      Object.assign(h.manager, { finishSignOuts });
      const account = await h.backend.signIn({ issuer: alice.issuer });
      h.manager.remove.mockRejectedValueOnce(new RevocationPendingError());
      expect(await h.backend.signOut(account)).toBe(pendingSignOut);
      expect(pendingSignOut.persistent).toBeUndefined();
      page.dispatchEvent(new Event("online"));
      expect(finishSignOuts).toHaveBeenCalledOnce();
      // A manager that keeps nothing to finish is left alone.
      Object.assign(h.manager, { finishSignOuts: undefined });
      page.dispatchEvent(new Event("online"));
      expect(finishSignOuts).toHaveBeenCalledOnce();
    });

    it("an unlock pod-auth asked for and was declined keeps the account, and says so", async () => {
      const h = harness();
      const account = await h.backend.signIn({ issuer: alice.issuer });
      h.manager.remove.mockRejectedValueOnce(new UnlockRefusedError(new Error("cancelled")));
      expect(await h.backend.signOut(account)).toBe(lockedSignOut);
      expect(h.held.has(alice.webId)).toBe(true);
    });

    it("any other failure to sign out is still an error", async () => {
      const h = harness();
      const account = await h.backend.signIn({ issuer: alice.issuer });
      h.manager.remove.mockRejectedValueOnce(new Error("storage failed"));
      await expect(h.backend.signOut(account)).rejects.toThrow("storage failed");
    });

    it("signs out of an account nothing remembers without error", async () => {
      const { h, forget } = await aliceLiveBobRemembered();
      h.remembered.delete(bob.webId);
      await expect(h.backend.signOut(bobAccount)).resolves.toBeUndefined();
      expect(forget).toHaveBeenCalledOnce();
    });

    it("a failed revocation while forgetting fails the sign-out", async () => {
      const { h, restore, forget } = await aliceLiveBobRemembered();
      restore.mockResolvedValueOnce(null);
      forget.mockRejectedValueOnce(new Error("revocation failed"));
      await expect(h.backend.signOut(bobAccount)).rejects.toThrow("revocation failed");
    });

    it("without forget, an unrestorable pointer keeps its record", async () => {
      const { h, restore } = await aliceLiveBobRemembered();
      Object.assign(h.manager, { forget: undefined });
      restore.mockResolvedValueOnce(null);
      await expect(h.backend.signOut(bobAccount)).resolves.toBeUndefined();
      expect(h.remembered.has(bob.webId)).toBe(true);
      expect(h.manager.restoreAll).not.toHaveBeenCalled();
    });
  });

  it("cancels login with a signal, closes the popup, and keeps other accounts", async () => {
    const h = harness();
    await h.backend.signIn({ webId: alice.webId });
    const entered = deferred<void>();
    h.manager.add.mockImplementationOnce(
      (_hint, options) =>
        new Promise((_resolve, reject) => {
          entered.resolve();
          const signal = options?.signal;
          if (!signal) throw new Error("Expected a login signal");
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    );
    const cancel = new AbortController();
    const signingIn = h.backend.signIn({ webId: bob.webId }, { signal: cancel.signal });
    const rejected = expect(signingIn).rejects.toMatchObject({ code: "cancelled" });
    await entered.promise;
    cancel.abort();
    await rejected;
    expect(h.popup.close).toHaveBeenCalledTimes(2);
    expect(h.manager.remove).not.toHaveBeenCalled();
    expect(h.held.has(alice.webId)).toBe(true);
  });

  it("refuses a concurrent sign-in", async () => {
    const h = harness();
    const gate = deferred<Identity>();
    h.manager.add.mockImplementationOnce(() => gate.promise);
    const first = h.backend.signIn({ webId: alice.webId });
    await vi.waitFor(() => expect(h.manager.add).toHaveBeenCalled());
    await expect(h.backend.signIn({ webId: bob.webId })).rejects.toEqual(
      new SignInError("in-progress"),
    );
    gate.resolve(h.commit(alice));
    await expect(first).resolves.toMatchObject({ webId: alice.webId });
  });

  it("cancels immediately while restore is pending, preserving the restoring sessions", async () => {
    const h = harness();
    const gate = deferred<Identity[]>();
    h.manager.restoreAll.mockReturnValueOnce(gate.promise);
    const restoring = h.backend.restore();
    const cancel = new AbortController();
    const signingIn = h.backend.signIn({ issuer: alice.issuer }, { signal: cancel.signal });
    const rejected = expect(signingIn).rejects.toMatchObject({ code: "cancelled" });
    cancel.abort();
    await rejected;
    expect(h.popup.close).toHaveBeenCalled();
    expect(h.manager.add).not.toHaveBeenCalled();
    h.held.set(alice.webId, alice);
    gate.resolve([alice]);
    expect((await restoring)?.webId).toBe(alice.webId);
  });

  it("signs in after a restore failure", async () => {
    const h = harness();
    h.manager.restoreAll.mockRejectedValueOnce(new Error("storage blocked"));
    expect((await h.backend.signIn({ webId: alice.webId })).webId).toBe(alice.webId);
  });

  it("does not revive a grant whose discard is still pending when the start-up restore failed", async () => {
    vi.stubGlobal("localStorage", {
      getItem: (key: string) =>
        key === PENDING_DISCARDS_KEY ? JSON.stringify([alice.grantId]) : null,
    });
    const h = harness();
    h.remembered.set(alice.webId, alice);
    h.manager.restoreAll.mockRejectedValueOnce(new Error("storage blocked"));
    // The retried restore brings the discarded grant back; signing in must authorize anew.
    expect((await h.backend.signIn({ webId: alice.webId })).webId).toBe(alice.webId);
    expect(h.manager.restoreAll).toHaveBeenCalledTimes(2);
    expect(h.manager.add).toHaveBeenCalledOnce();
  });

  it("does not abandon a committed grant when cancellation arrives during optional display reads", async () => {
    const h = harness();
    const entered = deferred<void>();
    const profile = deferred<Response>();
    h.publicFetch.mockImplementationOnce(() => {
      entered.resolve();
      return profile.promise;
    });
    const cancel = new AbortController();
    const signingIn = h.backend.signIn({ issuer: alice.issuer }, { signal: cancel.signal });
    await entered.promise;
    cancel.abort();
    profile.resolve(new Response("", { headers: { "content-type": "text/turtle" } }));
    const account = await signingIn;
    expect((await h.backend.fetchFor(account)(account.storageUrl)).ok).toBe(true);
    expect(h.manager.remove).not.toHaveBeenCalled();
  });

  it("does not resurrect an account signed out while display metadata loads", async () => {
    const h = harness();
    const entered = deferred<void>();
    const profile = deferred<Response>();
    h.publicFetch.mockImplementationOnce(() => {
      entered.resolve();
      return profile.promise;
    });
    const signingIn = h.backend.signIn({ webId: alice.webId });
    await entered.promise;
    h.expire(alice.webId);
    profile.resolve(new Response("", { headers: { "content-type": "text/turtle" } }));
    await expect(signingIn).rejects.toEqual(new SignInError("cancelled"));
    expect(await h.backend.restoreAll()).toEqual([]);
  });

  it.each([
    [new IssuerNotAuthorizedError(alice.webId, alice.issuer), "issuer-not-authorized"],
    [new ProviderNotIdentifiedError(alice.issuer, "missing"), "provider-unconfirmed"],
    [new ProviderNotIdentifiedError(alice.issuer, "different"), "provider-mismatch"],
    [new UnboundTokenError(alice.issuer), "provider-unsupported"],
    [new AmbiguousIssuerError(), "ambiguous-issuer"],
    [new DOMException("cancel", "AbortError"), "cancelled"],
    // Pressing Cancel on the provider's own page used to read as "We couldn't sign you in".
    [Object.assign(new Error("refused"), { error: "access_denied" }), "cancelled"],
    [
      new Error("sign-in", { cause: Object.assign(new Error("no"), { error: "access_denied" }) }),
      "cancelled",
    ],
    [Object.assign(new Error("broken"), { error: "server_error" }), "failed"],
    // The library uses the same ending for the app's client ID and the user's profile.
    ...[401, 403].map(
      (status) =>
        [
          new Error("sign-in", {
            cause: Object.assign(
              new Error(`Client ID document could not be retrieved (${status})`),
              { name: "ReactiveAuthenticationError" },
            ),
          }),
          "failed",
        ] as const,
    ),
    [
      Object.assign(new Error(`${alice.webId} could not be retrieved (403)`), {
        name: "ReactiveAuthenticationError",
      }),
      "profile-closed",
    ],
    [new Error("secret access_token=must-not-be-shown"), "failed"],
  ] as const)("maps protocol failures safely: %s", async (error, code) => {
    const h = harness();
    h.manager.add.mockRejectedValue(error);
    await expect(h.backend.signIn({ issuer: alice.issuer })).rejects.toEqual(new SignInError(code));
    expect(h.publicFetch).not.toHaveBeenCalled();
    expect(h.manager.remove).not.toHaveBeenCalled();
  });

  it.each([
    new NotALoginAddressError("example"),
    new TypeError("offline"),
    new DOMException("timeout", "TimeoutError"),
  ])("keeps discovery failures invalid-url: %s", async (error) => {
    const h = harness();
    h.resolveTarget.mockRejectedValue(error);
    await expect(h.backend.signIn({ issuer: alice.issuer })).rejects.toEqual(
      new SignInError("invalid-url"),
    );
    expect(h.manager.add).not.toHaveBeenCalled();
  });

  describe("an account ID whose profile refuses visitors", () => {
    // The real lookup, over a transport that answers for the profile and nothing else.
    const lookUp = async (
      hint: { webId: string } | { issuer: string },
      answer: (url: string) => Response | Promise<Response>,
    ) => {
      const h = harness({
        resolveTarget: resolveLoginTarget,
        publicFetch: async (input) => answer(new Request(input).url),
      });
      const failure = await h.backend.signIn(hint).catch((error: unknown) => error);
      expect(h.manager.add).not.toHaveBeenCalled();
      return (failure as SignInError).code;
    };
    const profile = alice.webId.split("#")[0];
    const notFound = () => new Response(null, { status: 404 });

    it.each([401, 403])("says that the profile isn't public: %i", async (status) => {
      expect(
        await lookUp({ webId: ` ${alice.webId}` }, (url) =>
          url === profile ? new Response(null, { status }) : notFound(),
        ),
      ).toBe("profile-closed");
    });

    it.each([
      ["the profile is missing", notFound],
      ["the server is failing", () => new Response(null, { status: 503 })],
      ["the page is no profile", () => new Response("hello")],
      [
        "the refusal is a redirect's final response",
        () =>
          Object.defineProperties(new Response(null, { status: 403 }), {
            redirected: { value: true },
            url: { value: "https://issuer.example/login" },
          }),
      ],
      [
        "the refusal is about a different document",
        () =>
          Object.defineProperty(new Response(null, { status: 401 }), "url", {
            value: "https://issuer.example/login",
          }),
      ],
      ["there is no answer", () => Promise.reject(new TypeError("offline"))],
    ])("does not say so when %s", async (_case, answer) => {
      expect(await lookUp({ webId: alice.webId }, answer)).toBe("invalid-url");
    });

    it("does not say so when only the sign-in service lookup is refused", async () => {
      expect(
        await lookUp({ webId: alice.webId }, (url) =>
          url === profile ? notFound() : new Response(null, { status: 403 }),
        ),
      ).toBe("invalid-url");
    });

    it("does not say so for a provider's address", async () => {
      const closed = () => new Response(null, { status: 401 });
      expect(await lookUp({ issuer: "https://id.example/" }, closed)).toBe("invalid-url");
      expect(await lookUp({ webId: "https://id.example/" }, closed)).toBe("invalid-url");
    });
  });

  it("preserves the field semantics when directory resolution finds the other kind", async () => {
    const h = harness();
    h.resolveTarget.mockResolvedValue({ kind: "webid", webId: alice.webId });
    await expect(h.backend.signIn({ issuer: alice.issuer })).rejects.toMatchObject({
      code: "invalid-url",
    });
    expect(h.manager.add).not.toHaveBeenCalled();
  });

  it.each([
    [{ ...alice, webId: null }, "invalid-identity"],
    [{ ...alice, storages: [] }, "no-storage"],
    [{ ...alice, storages: [...alice.storages, "https://second.example/"] }, "invalid-identity"],
  ])("does not invent a WebID or storage, or select between pods", async (identity, code) => {
    const h = harness();
    h.manager.add.mockImplementationOnce(async () => h.commit(identity));
    await expect(h.backend.signIn({ issuer: alice.issuer })).rejects.toMatchObject({ code });
    // Only that grant is removed, and only when the manager holds it.
    expect(h.manager.remove).toHaveBeenCalledTimes(identity.webId ? 1 : 0);
    expect((await h.backend.signIn({ issuer: alice.issuer })).webId).toBe(alice.webId);
  });

  describe("a WebID with several storages", () => {
    const second = "https://second.example/data/";
    const several = { ...alice, storages: [...alice.storages, second] } satisfies Identity;
    /** What this device lists: `storageUrl` is the one the account used last. */
    const listed = (storageUrl?: string) => {
      const accounts = storageUrl
        ? [{ id: `solid:${alice.webId}`, kind: "solid", name: "A", webId: alice.webId, storageUrl }]
        : [];
      vi.stubGlobal("localStorage", {
        getItem: (key: string) =>
          key === ACCOUNTS_KEY ? JSON.stringify({ accounts, activeId: null }) : null,
        setItem: vi.fn(),
        removeItem: vi.fn(),
      });
    };
    const signedInto = (h: ReturnType<typeof harness>) =>
      h.manager.add.mockImplementationOnce(async () => h.commit(several));

    it("asks which to use once the sign-in window has closed", async () => {
      listed();
      const h = harness();
      signedInto(h);
      const chooseStorage = vi.fn(async () => {
        expect(h.popup.close).toHaveBeenCalled();
        return second;
      });
      const account = await h.backend.signIn({ issuer: alice.issuer }, { chooseStorage });
      expect(account.storageUrl).toBe(second);
      expect(chooseStorage).toHaveBeenCalledExactlyOnceWith(
        { webId: alice.webId, storages: several.storages },
        expect.any(AbortSignal),
      );
    });

    it.each([
      ["nothing", async () => undefined],
      ["a storage the profile does not name", async () => "https://evil.example/"],
      ["an error", () => Promise.reject(new Error("closed"))],
    ])("cancels and signs out again when the answer is %s", async (_, chooseStorage) => {
      listed();
      const h = harness();
      signedInto(h);
      await expect(
        h.backend.signIn({ issuer: alice.issuer }, { chooseStorage }),
      ).rejects.toMatchObject({ code: "cancelled" });
      expect(h.held.size).toBe(0);
    });

    it("cancels without another sign-out when the grant ended while the question was open", async () => {
      listed();
      const h = harness();
      signedInto(h);
      const chooseStorage = async () => {
        h.held.clear();
        return undefined;
      };
      await expect(
        h.backend.signIn({ issuer: alice.issuer }, { chooseStorage }),
      ).rejects.toMatchObject({ code: "cancelled" });
      expect(h.manager.remove).not.toHaveBeenCalled();
    });

    it("withdraws the question when the sign-in is cancelled, before or while it is open", async () => {
      listed();
      const h = harness();
      const attempt = new AbortController();
      const options = {
        signal: attempt.signal,
        chooseStorage: vi.fn(
          (_choice: unknown, signal: AbortSignal) =>
            new Promise<undefined>((resolve) => {
              signal.addEventListener("abort", () => resolve(undefined));
              attempt.abort();
            }),
        ),
      };
      signedInto(h);
      await expect(h.backend.signIn({ issuer: alice.issuer }, options)).rejects.toMatchObject({
        code: "cancelled",
      });
      expect(h.held.size).toBe(0);
      const early = new AbortController();
      h.manager.add.mockImplementationOnce(async () => {
        early.abort();
        return h.commit(several);
      });
      options.chooseStorage.mockClear();
      await expect(
        h.backend.signIn({ issuer: alice.issuer }, { ...options, signal: early.signal }),
      ).rejects.toMatchObject({ code: "cancelled" });
      expect(options.chooseStorage).not.toHaveBeenCalled();
    });

    it("asks before moving an account whose own storage is gone to the one left", async () => {
      listed("https://gone.example/");
      const h = harness();
      h.remembered.set(alice.webId, alice);
      expect(await h.backend.restoreAll()).toEqual([]);
      const chooseStorage = vi.fn(async () => alice.storages[0]);
      const account = await h.backend.signIn({ webId: alice.webId }, { chooseStorage });
      expect(account.storageUrl).toBe(alice.storages[0]);
      expect(chooseStorage).toHaveBeenCalledOnce();
    });

    it("keeps using the one this device already uses, at sign-in and at start-up", async () => {
      listed(second);
      const h = harness();
      signedInto(h);
      const chooseStorage = vi.fn();
      const account = await h.backend.signIn({ issuer: alice.issuer }, { chooseStorage });
      expect(account.storageUrl).toBe(second);
      expect(chooseStorage).not.toHaveBeenCalled();
      const next = harness();
      next.remembered.set(alice.webId, several);
      expect((await next.backend.restoreAll()).map((item) => item.storageUrl)).toEqual([second]);
    });

    it("asks again, without a new login, when the one it used left the profile", async () => {
      listed("https://gone.example/");
      const h = harness();
      h.remembered.set(alice.webId, several);
      expect(await h.backend.restoreAll()).toEqual([]);
      // The grant stays, so the listed account shows as ended and can be signed in again.
      expect(h.manager.remove).not.toHaveBeenCalled();
      const account = await h.backend.signIn(
        { webId: alice.webId },
        { chooseStorage: async () => second },
      );
      expect(account.storageUrl).toBe(second);
      expect(h.manager.add).not.toHaveBeenCalled();
    });

    it("ends an unanswered sign-in at the next start: no account here uses it", async () => {
      listed();
      const h = harness();
      h.remembered.set(alice.webId, several);
      expect(await h.backend.restoreAll()).toEqual([]);
      expect(h.manager.remove).toHaveBeenCalledExactlyOnceWith(alice.webId);
    });

    it("does not ask about a storage's own identifier beside its root", async () => {
      listed();
      const h = harness();
      h.manager.add.mockImplementationOnce(async () =>
        h.commit({ ...alice, storages: ["https://pod.example/storage-id", ...alice.storages] }),
      );
      const account = await h.backend.signIn({ issuer: alice.issuer });
      expect(account.storageUrl).toBe(alice.storages[0]);
    });
  });

  it("skips a restored identity without exactly one storage and keeps the others", async () => {
    const h = harness();
    h.remembered.set(alice.webId, { ...alice, storages: [] });
    h.remembered.set(bob.webId, bob);
    expect((await h.backend.restoreAll()).map((account) => account.webId)).toEqual([bob.webId]);
    expect(h.manager.remove).toHaveBeenCalledExactlyOnceWith(alice.webId);
  });

  it("reads the profile while the session is still being restored, and only once", async () => {
    const h = harness();
    h.remembered.set(alice.webId, alice);
    Object.assign(h.manager, {
      remembered: vi.fn(async () => [{ webId: alice.webId, live: false, active: true }]),
    });
    const gate = deferred<void>();
    h.manager.restoreAll.mockImplementation(async () => {
      await gate.promise;
      return [h.commit(alice)];
    });
    const restoring = h.backend.restoreAll();
    await vi.waitFor(() => expect(h.publicFetch).toHaveBeenCalledOnce());
    // Nothing is listed until pod-auth has verified the session.
    expect(h.manager.accounts()).toEqual([]);
    gate.resolve();
    expect(await restoring).toEqual([
      expect.objectContaining({ webId: alice.webId, name: "Alice" }),
    ]);
    expect(h.publicFetch).toHaveBeenCalledOnce();
    expect(h.publicFetch.mock.calls[0]?.[1]).toMatchObject({ credentials: "omit" });
  });

  it("lists no account for a profile read ahead when its session does not restore", async () => {
    const h = harness();
    Object.assign(h.manager, {
      remembered: vi.fn(async () => [{ webId: alice.webId, live: false, active: true }]),
    });
    expect(await h.backend.restoreAll()).toEqual([]);
    await vi.waitFor(() => expect(h.publicFetch).toHaveBeenCalledOnce());
  });

  it("reads the profile again when the early read failed", async () => {
    const h = harness();
    h.remembered.set(alice.webId, alice);
    Object.assign(h.manager, {
      remembered: vi.fn(async () => [{ webId: alice.webId, live: false, active: true }]),
    });
    h.publicFetch.mockRejectedValueOnce(new Error("offline"));
    h.manager.restoreAll.mockImplementation(async () => {
      await vi.waitFor(() => expect(h.publicFetch).toHaveBeenCalledOnce());
      return [h.commit(alice)];
    });
    expect((await h.backend.restoreAll())[0]?.name).toBe("Alice");
    expect(h.publicFetch).toHaveBeenCalledTimes(2);
  });

  it("does not wait a second time for a profile that took too long", async () => {
    const h = harness();
    h.remembered.set(alice.webId, alice);
    Object.assign(h.manager, {
      remembered: vi.fn(async () => [{ webId: alice.webId, live: false, active: true }]),
    });
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(limit.signal);
    try {
      h.publicFetch.mockImplementation(async () => {
        limit.abort(new DOMException("Too slow", "TimeoutError"));
        throw limit.signal.reason;
      });
      expect((await h.backend.restoreAll())[0]?.name).toBe("alice");
      expect(h.publicFetch).toHaveBeenCalledOnce();
    } finally {
      timeout.mockRestore();
    }
  });

  it("restores accounts when the remembered list cannot be read ahead", async () => {
    const h = harness();
    h.remembered.set(alice.webId, alice);
    Object.assign(h.manager, {
      remembered: vi
        .fn(async () => [{ webId: alice.webId, live: true, active: true }])
        .mockRejectedValueOnce(new Error("storage unavailable")),
    });
    expect((await h.backend.restoreAll())[0]?.name).toBe("Alice");
    expect(h.publicFetch).toHaveBeenCalledOnce();
  });

  it.each([
    ["", "alice"],
    ['<http://www.w3.org/2006/vcard/ns#fn> " ".', "alice"],
    ['<http://www.w3.org/2006/vcard/ns#fn> "Alice Wood".', "Alice Wood"],
    ['<http://xmlns.com/foaf/0.1/name> "Alice W".', "Alice W"],
  ])("names an account from its profile (%j), never by the end of its WebID", async (body, name) => {
    const h = harness();
    // A new pod's profile has no name; the account was then called "profile" or "card".
    h.publicFetch.mockResolvedValue(
      new Response(body && `<${alice.webId}> ${body}`, {
        headers: { "content-type": "text/turtle" },
      }),
    );
    expect((await h.backend.signIn({ issuer: alice.issuer })).name).toBe(name);
  });

  it("keeps verified roots and names the account from its address when profile display reads fail", async () => {
    const h = harness();
    h.publicFetch.mockRejectedValue(new Error("offline"));
    const account = await h.backend.signIn({ issuer: alice.issuer });
    expect(account.name).toBe("alice");
    expect(account.storageUrl).toBe(alice.storages[0]);
    expect(account.photoUrl).toBeUndefined();
  });
});

describe("signInDiagnostic", () => {
  it("keeps error names and drops URLs and long values", () => {
    const cause = new TypeError(
      "Failed to fetch https://pod.example/.oidc/token?code=abc&state=xyz with eyJhbGciOiJFUzI1NiJ9xxxx",
    );
    const error = new Error("Token exchange failed", { cause });
    const text = signInDiagnostic(error);
    expect(text).toBe(
      "Error: Token exchange failed <- TypeError: Failed to fetch [value] with [value]",
    );
    expect(text).not.toContain("pod.example");
    expect(text).not.toContain("code=");
    expect(signInDiagnostic(new Error("org.jeswr.suite:/oauth/callback?code=1"))).toBe(
      "Error: [value]",
    );
    expect(
      signInDiagnostic(
        new Error("bad https%3A%2F%2Fpod.example did:key:z6Mk urn:x:y a@b.example c0de"),
      ),
    ).toBe("Error: bad [value] [value] [value] [value] c0de");
    const odd = new Error("x");
    Object.defineProperty(odd, "message", { value: 42 });
    expect(signInDiagnostic(odd)).toBe("Error: 42");
    expect(signInDiagnostic(new TypeError("Symbol.dispose is not defined."))).toBe(
      "TypeError: Symbol.dispose is not defined.",
    );
    expect(signInDiagnostic("nope")).toBe("string");
  });
});
