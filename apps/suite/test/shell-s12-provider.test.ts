// AUTHORED-BY Claude Opus 5.5
// sst-c9cf (review mobile-merge-dd52368c, finding 3): the S12 refused-unlock flow at provider
// level, over a real SolidBackend with the native secure store, not a fake backend contract.
import type { Identity, PodAuthOptions } from "@jeswr/pod-auth";
import type { AccountManager } from "@jeswr/pod-auth/accounts";
import { UnknownAccountError } from "@jeswr/pod-auth/accounts";
import type { SecureStorePlugin } from "@jeswr/suite-native";
import { beforeEach, expect, it, vi } from "vitest";
import { AccountsProvider, useAccounts } from "../src/shell/session/accounts-provider";
import { SolidBackend } from "../src/shell/session/solid-backend";
import { act, h, mount } from "./drive-ui-dom";

vi.mock("next/navigation", () => ({ usePathname: () => "/home" }));
vi.mock("../src/shell/session/demo-backend", () => ({ DemoBackend: vi.fn(), demoAccount: {} }));
vi.mock("../src/shell/settings/preferences", () => ({
  useAllPreferences: () => ({ preferences: { offline: true, offlineHintSeen: true }, ready: true }),
}));
vi.mock("../src/shell/sync/service-worker", () => ({ rememberPage: vi.fn() }));

const alice = {
  grantId: "alice-grant",
  webId: "https://pod.example/alice/profile#me",
  issuer: "https://id.example/",
  subject: "alice",
  clientId: "https://suite.example/.well-known/solid-client-id.jsonld",
  protocol: "solid-oidc",
  storages: ["https://pod.example/alice/"],
} satisfies Identity;
const grant = {
  issuer: alice.issuer,
  webId: alice.webId,
  clientId: alice.clientId,
  grant: "c".repeat(64),
};
const remembered = {
  id: `solid:${alice.webId}`,
  kind: "solid" as const,
  name: "Alice",
  webId: alice.webId,
  issuer: alice.issuer,
  storageUrl: "https://pod.example/alice/",
};

/** SuiteSecureStore over memory, unlock on; `refuse` answers the next reads with a refusal. */
function secureStore() {
  const items = new Map<string, { value: string; version: number }>();
  const refusals: string[] = [];
  const preference = { enabled: true };
  const plugin: SecureStorePlugin = {
    takeMigrationNotice: async () => ({ signInAgain: false }),
    status: async () => ({ available: true, userPresence: true, hardwareBacked: true }),
    get: vi.fn(async ({ key }: { key: string }) => {
      const code = refusals.shift();
      if (code) throw Object.assign(new Error(code), { code });
      return { value: items.get(key)?.value ?? null, version: items.get(key)?.version ?? 0 };
    }),
    set: async ({ key, value, version }) => {
      items.set(key, { value, version: version + 1 });
      return { version: version + 1 };
    },
    remove: async ({ key }) => {
      items.delete(key);
      return {};
    },
    clear: async () => ({}),
    cancel: async () => ({}),
    unlockPreference: async () => ({ enabled: preference.enabled }),
    setUnlockPreference: vi.fn(async ({ enabled }: { enabled: boolean }) => {
      preference.enabled = enabled;
      return { enabled };
    }),
  };
  return {
    plugin,
    items,
    refuse: (code: string) => refusals.push(code),
    pending: () => refusals.length,
  };
}

/** pod-auth's account manager as S12 sees it: each restore reads the grant and swallows a refusal. */
function backendOver(store: ReturnType<typeof secureStore>) {
  let config!: PodAuthOptions;
  const held = new Map<string, Identity>();
  const add = vi.fn<AccountManager["add"]>(async () => {
    throw new Error("S12: no new login over a stored grant");
  });
  const restoreAll = vi.fn<AccountManager["restoreAll"]>(async () => {
    const token = await config.refreshTokens?.get(grant).catch(() => null);
    if (token) held.set(alice.webId, alice);
    return [...held.values()];
  });
  const manager = {
    accounts: () => [...held.values()],
    active: () => [...held.values()].at(-1) ?? null,
    switchTo: async () => {},
    add,
    remove: async (webId: string) => {
      if (!held.delete(webId)) throw new UnknownAccountError(webId);
    },
    restoreAll,
    fetchFor: () => async () => new Response(null, { status: 204 }),
    fetch: vi.fn<typeof fetch>(),
    nonInteractiveFetch: vi.fn<typeof fetch>(),
    authFor: vi.fn(),
    on: () => () => {},
    dispose: vi.fn(),
  } as unknown as AccountManager;
  const backend = new SolidBackend({
    isNativeApp: () => true,
    loadSecureStorePlugin: async () => store.plugin,
    unlockEnabled: () => true,
    createManager: (options) => {
      config = options;
      return manager;
    },
    resolveTarget: async (input) => ({ kind: "webid", webId: input }),
    publicFetch: async () => new Response(null, { status: 404 }),
  });
  return { backend, manager: { add, restoreAll }, tokens: () => config.refreshTokens };
}

let accounts: ReturnType<typeof useAccounts>;
function Probe() {
  accounts = useAccounts();
  return null;
}

beforeEach(() => {
  vi.stubGlobal("location", window.location);
  localStorage.clear();
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: remembered.id, accounts: [remembered] }),
  );
});

it("a refused unlock at start-up leaves the account expired; reauth asks again and never logs in", async () => {
  const store = secureStore();
  // An earlier launch stored Alice's grant.
  const seed = backendOver(store);
  await seed.backend.restoreAll();
  await seed.tokens()?.set(grant, "refresh-token");
  const { backend, manager } = backendOver(store);
  store.refuse("cancelled");
  const view = await mount(h(AccountsProvider, { backends: [backend], children: h(Probe) }));
  // The start-up restore loads the secure store lazily before it reads the grant.
  for (let turn = 0; turn < 50 && accounts.status === "loading"; turn++)
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  expect(accounts.status).toBe("expired");
  expect(accounts.active?.id).toBe(remembered.id);
  // "Sign in again" retries the restore, whose unlock is refused once more: cancelled.
  store.refuse("cancelled");
  let failure: unknown;
  await act(async () => {
    failure = await accounts.reauth().catch((error: unknown) => error);
  });
  expect(failure).toMatchObject({ code: "cancelled" });
  // Both refusals came from real reads of the stored grant (start-up, then the retry).
  expect(store.pending()).toBe(0);
  expect(manager.restoreAll).toHaveBeenCalledTimes(2);
  expect(accounts.status).toBe("expired");
  // Unlocked on the next attempt, the same stored session comes back without a new login.
  await act(async () => {
    await accounts.reauth();
  });
  expect(accounts.status).toBe("ready");
  expect(accounts.active?.webId).toBe(alice.webId);
  expect(manager.add).not.toHaveBeenCalled();
  expect(store.items.size).toBe(1);
  await view.unmount();
});

it("hands Settings the native unlock preference of the Solid backend (sst-e090)", async () => {
  const store = secureStore();
  const { backend } = backendOver(store);
  const view = await mount(h(AccountsProvider, { backends: [backend], children: h(Probe) }));
  const control = accounts.nativeUnlock;
  if (!control) throw new Error("Expected the native unlock control");
  await expect(control.get()).resolves.toEqual({ enabled: true, available: true });
  await control.set(false);
  expect(store.plugin.setUnlockPreference).toHaveBeenCalledWith({ enabled: false });
  await expect(control.get()).resolves.toEqual({ enabled: false, available: true });
  await view.unmount();
});

it("offers no native unlock control when no backend keeps the preference", async () => {
  const web = {
    kind: "solid" as const,
    restore: async () => null,
    signIn: async () => remembered,
    signOut: async () => undefined,
    fetchFor: () => fetch,
    onExpired: () => () => {},
  };
  const view = await mount(h(AccountsProvider, { backends: [web], children: h(Probe) }));
  expect(accounts.nativeUnlock).toBeUndefined();
  await view.unmount();
});
