// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
import { SecureStoreError } from "@jeswr/suite-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountsProvider, useAccounts } from "../src/shell/session/accounts-provider";
import { onBeforeSignOut } from "../src/shell/session/sign-out-cleanup";
import type { SessionBackend, SuiteAccount } from "../src/shell/session/types";
import { OfflineProvider } from "../src/shell/sync/offline-provider";
import { act, h, mount } from "./drive-ui-dom";

const notices = vi.hoisted(() => ({ toast: vi.fn() }));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: notices.toast,
}));

vi.mock("next/navigation", () => ({ usePathname: () => "/search" }));
// Supplied backends own these session tests; demo seeding loads unrelated application services.
vi.mock("../src/shell/session/demo-backend", () => ({
  DemoBackend: vi.fn(),
  demoAccount: { id: "demo" },
}));
vi.mock("../src/shell/settings/preferences", () => ({
  useAllPreferences: () => ({
    preferences: { offline: true, offlineHintSeen: true },
    ready: true,
  }),
}));
vi.mock("../src/shell/sync/service-worker", () => ({ rememberPage: vi.fn() }));
vi.mock("../src/shell/sync/connection-state", async (original) => ({
  ...(await original<typeof import("../src/shell/sync/connection-state")>()),
  useConnectionState: () => "online",
}));

const one: SuiteAccount = {
  id: "one",
  kind: "solid",
  name: "Avery Reed",
  webId: "https://example.org/one#me",
  storageUrl: "https://example.org/one/",
};
const two: SuiteAccount = {
  id: "two",
  kind: "extension",
  name: "Robin Fern",
  webId: "https://example.com/two#me",
  storageUrl: "https://example.com/two/",
};
let accounts: ReturnType<typeof useAccounts>;
function Probe() {
  accounts = useAccounts();
  return null;
}
function backend(account: SuiteAccount): SessionBackend {
  return {
    kind: account.kind,
    restore: async () => account,
    signIn: async () => account,
    signOut: vi.fn(async () => {}),
    fetchFor: () => fetch,
    onExpired: () => () => {},
  };
}
beforeEach(() => {
  notices.toast.mockClear();
  localStorage.clear();
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: "one", accounts: [one, two] }),
  );
  for (const id of ["one", "two", "removed"]) localStorage.setItem(`suite.recent.v1.${id}`, "[]");
  localStorage.setItem(
    "suite.outbox.v1.one",
    JSON.stringify({
      pending: [
        {
          id: "unsent",
          label: "Rename",
          where: "Drive",
          state: "pending",
          queuedAt: "2026-11-01T12:00:00Z",
        },
      ],
      conflicts: [],
    }),
  );
});
afterEach(() => vi.useRealTimers());

it("uses the requested Solid session even when the selected account has expired", async () => {
  const expired = { ...two, kind: "solid" as const };
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: one.id, accounts: [one, expired] }),
  );
  const live = backend(one);
  const response = new Response(null, { status: 204 });
  const transport = vi.fn<typeof fetch>().mockResolvedValue(response);
  const bindFetch = vi.spyOn(live, "fetchFor").mockReturnValue(transport);
  await mount(h(AccountsProvider, { backends: [live], children: h(Probe) }));
  const { fetchFor } = accounts;
  if (!fetchFor) throw new Error("Missing account-bound fetch");

  await act(() => accounts.switchTo(expired.id));
  expect(accounts.status).toBe("expired");
  expect(accounts.active).toEqual(expired);
  expect(() => fetchFor(expired)).toThrow("Sign in to continue");
  await expect(accounts.fetch(expired.storageUrl)).rejects.toThrow("Sign in to continue");

  const relay = "https://relay.example";
  const renewal = `${relay}/push/registrations/one`;
  const options = { extraResourceOrigins: [relay] };
  expect(await fetchFor(one, options)(renewal, { method: "PUT" })).toBe(response);

  const checkRetirement = vi.fn(async () => {
    expect(() => fetchFor(one, options)).toThrow("Sign in to continue");
  });
  const stop = onBeforeSignOut(checkRetirement);
  try {
    await act(() => accounts.signOut(one.id));
    expect(checkRetirement).toHaveBeenCalledOnce();
    expect(() => fetchFor(one, options)).toThrow("Sign in to continue");
  } finally {
    stop();
  }
  expect(bindFetch).toHaveBeenCalledExactlyOnceWith(one, options);
  expect(transport).toHaveBeenCalledExactlyOnceWith(renewal, { method: "PUT" });
});

it.each([
  "signOut",
  "signOutAll",
] as const)("silences push before %s revokes credentials and fences sign-in during cleanup", async (action) => {
  const first = backend(one);
  const second = backend(two);
  const podFetch = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }));
  const bindFetch = vi.spyOn(first, "fetchFor");
  bindFetch.mockReturnValueOnce(fetch).mockReturnValue(podFetch);
  await mount(h(AccountsProvider, { backends: [first, second], children: h(Probe) }));
  const order: string[] = [];
  let finish = () => {};
  const cleanup = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let cleanupFetch: typeof fetch | undefined;
  const stop = onBeforeSignOut(async (account, fetchPod) => {
    if (account.id === one.id) cleanupFetch = fetchPod;
    order.push(`silence:${account.id}`);
    await cleanup;
  });
  vi.mocked(first.signOut).mockImplementation(async () => {
    order.push("revoke:one");
  });
  let pending = Promise.resolve();
  expect(accounts.fetchFor?.(one)).toBe(fetch);
  try {
    await act(() => {
      pending = accounts[action]();
    });
    expect(order[0]).toBe("silence:one");
    expect(first.signOut).not.toHaveBeenCalled();
    expect(accounts.isActiveAccount("one")).toBe(false);
    // No account-bound fetch can be minted while beforeSignOut is still pending.
    expect(() => accounts.fetchFor?.(one)).toThrow("Sign in to continue");
    await expect(accounts.fetch(one.storageUrl)).rejects.toThrow("Sign in to continue");
    if (!cleanupFetch) throw new Error("Missing sign-out cleanup fetch");
    await expect(cleanupFetch(two.storageUrl)).rejects.toThrow();
    await expect(cleanupFetch(one.storageUrl, { method: "POST" })).rejects.toThrow();
    await expect(cleanupFetch(one.storageUrl, { method: "DELETE" })).rejects.toThrow();
    const sibling = new URL("/another-pod/file", one.storageUrl).href;
    await expect(cleanupFetch(sibling, { method: "DELETE" })).rejects.toThrow();
    expect(podFetch).not.toHaveBeenCalled();
    const channel = new URL("/.notifications/one", one.storageUrl).href;
    expect((await cleanupFetch(channel, { method: "DELETE" })).status).toBe(204);
    const request = podFetch.mock.calls[0]?.[0];
    expect(request).toMatchObject({
      url: channel,
      method: "DELETE",
      credentials: "omit",
      redirect: "error",
    });
    expect(bindFetch).toHaveBeenLastCalledWith(one);
    if (action === "signOutAll")
      expect(() => accounts.fetchFor?.(two)).toThrow("Sign in to continue");
    else expect(accounts.fetchFor?.(two)).toBe(fetch);
    await expect(accounts.signIn({ issuer: "https://id.example" })).rejects.toThrow("in progress");
    await act(async () => {
      finish();
      await pending;
    });
    expect(order.indexOf("revoke:one")).toBeGreaterThan(order.indexOf("silence:one"));
    await expect(cleanupFetch(channel, { method: "DELETE" })).rejects.toThrow();
    expect(podFetch).toHaveBeenCalledOnce();
  } finally {
    stop();
    finish();
    await pending;
  }
});

it("removes only the signed-out account's history and retains its pending outbox even if logout fails", async () => {
  const first = backend(one);
  const failure = vi.spyOn(first, "signOut").mockRejectedValue(new Error("provider unavailable"));
  await mount(h(AccountsProvider, { backends: [first, backend(two)], children: h(Probe) }));
  expect(accounts.status).toBe("ready");
  const outbox = localStorage.getItem("suite.outbox.v1.one");
  await act(async () => {
    await expect(accounts.signOut("one")).rejects.toThrow("provider unavailable");
  });
  expect(failure).toHaveBeenCalledWith(one);
  expect(accounts.active?.id).toBe("two");
  expect(localStorage.getItem("suite.recent.v1.one")).toBeNull();
  expect(localStorage.getItem("suite.recent.v1.two")).toBe("[]");
  expect(localStorage.getItem("suite.outbox.v1.one")).toBe(outbox);
});

it.each([
  "signOut",
  "signOutAll",
] as const)("completes %s and revocation after rejecting push cleanup, retaining retry metadata", async (action) => {
  const first = backend(one);
  const second = backend(two);
  await mount(h(AccountsProvider, { backends: [first, second], children: h(Probe) }));
  const failure = new Error("Push cleanup pending");
  const retry = { registrationId: "registration", removing: true, topics: ["inbox"] };
  localStorage.setItem("suite.push.v1.https://relay.example", JSON.stringify(retry));
  const cleanup = vi.fn(async (account: SuiteAccount) => {
    expect(accounts.isSignedInAccount?.(account.id)).toBe(false);
    if (account.id === one.id) throw failure;
  });
  const stop = onBeforeSignOut(cleanup);
  try {
    await act(async () => {
      await expect(accounts[action]()).rejects.toBe(failure);
    });
    expect(first.signOut).toHaveBeenCalledExactlyOnceWith(one);
    expect(accounts.isSignedInAccount?.(one.id)).toBe(false);
    expect(localStorage.getItem("suite.recent.v1.one")).toBeNull();
    expect(accounts.accounts).toEqual(action === "signOut" ? [two] : []);
    expect(accounts.status).toBe(action === "signOut" ? "ready" : "signed-out");
    if (action === "signOutAll") {
      expect(second.signOut).toHaveBeenCalledExactlyOnceWith(two);
      expect(cleanup).toHaveBeenCalledTimes(2);
    }
    expect(JSON.parse(localStorage.getItem("suite.push.v1.https://relay.example")!)).toEqual(retry);
    expect(() => accounts.fetchFor?.(one)).toThrow("Sign in");
  } finally {
    stop();
  }
});

it.each([
  "signOut",
  "signOutAll",
] as const)("reports push and credential failures after %s completes", async (action) => {
  const first = backend(one);
  const second = backend(two);
  const pushError = new Error("Push cleanup pending");
  const credentialError = new Error("Revocation failed");
  vi.mocked(first.signOut).mockRejectedValue(credentialError);
  await mount(h(AccountsProvider, { backends: [first, second], children: h(Probe) }));
  const stop = onBeforeSignOut(async (account) => {
    if (account.id === one.id) throw pushError;
  });
  try {
    await act(async () => {
      await expect(accounts[action]()).rejects.toMatchObject({
        errors: [pushError, credentialError],
      });
    });
    if (action === "signOutAll") expect(second.signOut).toHaveBeenCalledWith(two);
    expect(accounts.accounts).toEqual(action === "signOut" ? [two] : []);
  } finally {
    stop();
  }
});

it("clears every recent-items key on sign-out-all while preserving unsent changes", async () => {
  await mount(h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }));
  const outbox = localStorage.getItem("suite.outbox.v1.one");
  await act(async () => {
    await accounts.signOutAll();
  });
  expect(accounts.status).toBe("signed-out");
  expect(accounts.accounts).toEqual([]);
  expect(Object.keys(localStorage).filter((key) => key.startsWith("suite.recent.v1."))).toEqual([]);
  expect(localStorage.getItem("suite.outbox.v1.one")).toBe(outbox);
});

it.each([
  "signOut",
  "signOutAll",
] as const)("shows a skipped-retirement notice after %s removes the account", async (operation) => {
  const first = backend(one);
  const notice = "Signed out here. A session in another tab may still be active.";
  vi.spyOn(first, "signOut").mockResolvedValue({ notice });
  await mount(h(AccountsProvider, { backends: [first, backend(two)], children: h(Probe) }));
  await act(async () => {
    await accounts[operation]();
  });
  expect(accounts.accounts.some((account) => account.id === one.id)).toBe(false);
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(notice);
});

it("shows a repeated skipped-retirement notice once when sign-out-all removes several accounts", async () => {
  const first = backend(one);
  const second = backend(two);
  const notice = "Signed out here. A session in another tab may still be active.";
  vi.spyOn(first, "signOut").mockResolvedValue({ notice });
  vi.spyOn(second, "signOut").mockResolvedValue({ notice });
  await mount(h(AccountsProvider, { backends: [first, second], children: h(Probe) }));
  await act(async () => {
    await accounts.signOutAll();
  });
  expect(first.signOut).toHaveBeenCalledWith(one);
  expect(second.signOut).toHaveBeenCalledWith(two);
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(notice);
});

it.each(
  (["signOut", "signOutAll", "switchTo"] as const).flatMap((transition) =>
    (["timer", "observer"] as const).map((callback) => ({ transition, callback })),
  ),
)("blocks the $callback immediately on $transition, before React commits", async ({
  transition,
  callback,
}) => {
  vi.useFakeTimers();
  document.title = "Search · Solid Suite";
  const view = await mount(
    h(AccountsProvider, {
      backends: [backend(one), backend(two)],
      children: h(OfflineProvider, { children: h(Probe) }),
    }),
  );
  if (callback === "observer") {
    await act(() => vi.advanceTimersByTime(0));
    expect(JSON.parse(localStorage.getItem("suite.recent.v1.one") ?? "[]")).toMatchObject([
      { title: document.title, href: "/search" },
    ]);
  }
  const history = localStorage.getItem("suite.recent.v1.one");
  const outbox = localStorage.getItem("suite.outbox.v1.one");
  await act(async () => {
    // React still exposes the old account to its consumers during these callbacks.
    const pending = transition === "switchTo" ? accounts.switchTo("two") : accounts[transition]();
    expect(accounts.active?.id).toBe("one");
    const afterTransition = localStorage.getItem("suite.recent.v1.one");
    if (callback === "observer") {
      document.title = "A late private title";
      await Promise.resolve();
    } else vi.advanceTimersByTime(0);
    expect(localStorage.getItem("suite.recent.v1.one")).toBe(afterTransition);
    await pending;
  });
  await act(async () => {
    document.title = "A title after React commits";
    vi.advanceTimersByTime(0);
  });
  expect(localStorage.getItem("suite.recent.v1.one")).toBe(
    transition === "switchTo" ? history : null,
  );
  expect(localStorage.getItem("suite.recent.v1.two")).toBe(
    transition === "signOutAll" ? null : "[]",
  );
  expect(localStorage.getItem("suite.outbox.v1.one")).toBe(outbox);
  await view.unmount();
});

function removable(account: SuiteAccount, restored: SuiteAccount | null = account) {
  let expire = () => {};
  const session: SessionBackend = {
    ...backend(account),
    whenExpired: "remove",
    restore: async () => restored,
    onExpired: (cb) => {
      expire = cb;
      return () => {
        expire = () => {};
      };
    },
  };
  return { session, expire: () => expire() };
}

it("removes an account whose backend cannot renew a lost session, instead of asking to sign in again", async () => {
  const first = backend(one);
  const second = removable(two);
  const cleaned = vi.fn(async () => {});
  const stop = onBeforeSignOut(cleaned);
  try {
    await mount(h(AccountsProvider, { backends: [first, second.session], children: h(Probe) }));
    await act(() => accounts.switchTo(two.id));
    expect(accounts.status).toBe("ready");
    await act(async () => second.expire());
    expect(accounts.accounts).toEqual([one]);
    expect(accounts.active).toEqual(one);
    expect(accounts.status).toBe("ready");
    expect(accounts.isSignedInAccount?.(two.id)).toBe(false);
    expect(cleaned).toHaveBeenCalledExactlyOnceWith(two, undefined);
    expect(second.session.signOut).toHaveBeenCalledExactlyOnceWith(two);
    expect(first.signOut).not.toHaveBeenCalled();
    expect(localStorage.getItem("suite.recent.v1.two")).toBeNull();
    expect(localStorage.getItem("suite.recent.v1.one")).toBe("[]");
    expect(JSON.parse(localStorage.getItem("suite.accounts.v1") ?? "{}")).toEqual({
      activeId: one.id,
      accounts: [one],
    });
  } finally {
    stop();
  }
});

it("signs out, rather than expiring, when the only account's unrenewable session is lost", async () => {
  localStorage.setItem("suite.accounts.v1", JSON.stringify({ activeId: two.id, accounts: [two] }));
  const only = removable(two);
  vi.mocked(only.session.signOut).mockRejectedValue(new Error("already gone"));
  await mount(h(AccountsProvider, { backends: [only.session], children: h(Probe) }));
  expect(accounts.status).toBe("ready");
  await act(async () => only.expire());
  expect(accounts.status).toBe("signed-out");
  expect(accounts.accounts).toEqual([]);
});

it("forgets a remembered account that its unrenewable backend did not restore", async () => {
  const first = backend(one);
  const gone = removable(two, null);
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: two.id, accounts: [one, two] }),
  );
  await mount(h(AccountsProvider, { backends: [first, gone.session], children: h(Probe) }));
  expect(accounts.accounts).toEqual([one]);
  expect(accounts.active).toEqual(one);
  expect(accounts.status).toBe("ready");
  expect(localStorage.getItem("suite.recent.v1.two")).toBeNull();
  expect(localStorage.getItem("suite.recent.v1.one")).toBe("[]");
  expect(gone.session.signOut).not.toHaveBeenCalled();
});

it("keeps a remembered account as expired when its unrenewable backend could not answer", async () => {
  const unsure: SessionBackend = {
    ...removable(two).session,
    restore: async () => {
      throw new Error("extension slow to answer");
    },
  };
  localStorage.setItem("suite.accounts.v1", JSON.stringify({ activeId: two.id, accounts: [two] }));
  localStorage.setItem("suite.recent.v1.two", "[]");
  await mount(h(AccountsProvider, { backends: [unsure], children: h(Probe) }));
  expect(accounts.accounts).toEqual([two]);
  expect(accounts.status).toBe("expired");
  expect(localStorage.getItem("suite.recent.v1.two")).toBe("[]");
});

it("keeps a remembered account as expired when its backend can renew sessions", async () => {
  const renewable: SessionBackend = { ...backend(two), restore: async () => null };
  localStorage.setItem("suite.accounts.v1", JSON.stringify({ activeId: two.id, accounts: [two] }));
  await mount(h(AccountsProvider, { backends: [renewable], children: h(Probe) }));
  expect(accounts.accounts).toEqual([two]);
  expect(accounts.status).toBe("expired");
});

it("offers grants only for an active account whose backend supports them, and fences sign-out", async () => {
  const solid = backend(one);
  const handle = { revoke: vi.fn() };
  const grant = vi.fn(async (_account: SuiteAccount, _url: string) => handle);
  solid.grantResource = grant;
  await mount(h(AccountsProvider, { backends: [solid, backend(two)], children: h(Probe) }));
  expect(accounts.active?.id).toBe("one");
  const granting = accounts.grantResource as NonNullable<typeof accounts.grantResource>;
  await expect(granting("https://example.org/other/notes/a.ttl")).resolves.toBe(handle);
  expect(grant).toHaveBeenCalledExactlyOnceWith(one, "https://example.org/other/notes/a.ttl");
  await act(() => accounts.switchTo("two"));
  expect(accounts.grantResource).toBeUndefined();
  await expect(granting("https://example.org/other/notes/b.ttl")).rejects.toThrow(
    "Sign in to continue",
  );
  expect(grant).toHaveBeenCalledOnce();
});

// MOB-P4 S12: a cold restore whose unlock was refused leaves the account expired, not removed.
// "Sign in again" (reauth) unlocks the stored session before asking for a new authorization.
function lockedBackend() {
  const live = backend(one);
  const restore = vi.fn<SessionBackend["restore"]>();
  restore.mockRejectedValueOnce(new Error("storage", { cause: new SecureStoreError("cancelled") }));
  live.restore = restore;
  const signIn = vi.fn<SessionBackend["signIn"]>(async () => one);
  live.signIn = signIn;
  return { live, restore, signIn };
}

it("reauth unlocks the stored session without signing in again", async () => {
  const { live, restore, signIn } = lockedBackend();
  await mount(h(AccountsProvider, { backends: [live], children: h(Probe) }));
  expect(accounts.status).toBe("expired");
  restore.mockResolvedValueOnce(one);
  await act(async () => {
    expect(await accounts.reauth()).toEqual(one);
  });
  expect(accounts.status).toBe("ready");
  expect(signIn).not.toHaveBeenCalled();
  expect(live.signOut).not.toHaveBeenCalled();
});

it("a refused unlock on reauth stays signed out without signing in over the session", async () => {
  const { live, restore, signIn } = lockedBackend();
  await mount(h(AccountsProvider, { backends: [live], children: h(Probe) }));
  restore.mockRejectedValueOnce(new SecureStoreError("lockout"));
  let failure: unknown;
  await act(async () => {
    failure = await accounts.reauth().catch((error: unknown) => error);
  });
  expect(failure).toMatchObject({ name: "SignInError", code: "cancelled" });
  expect(accounts.status).toBe("expired");
  expect(signIn).not.toHaveBeenCalled();
  expect(live.signOut).not.toHaveBeenCalled();
});

it.each([
  ["no session", async () => null],
  ["a transient failure", async () => Promise.reject(new TypeError("offline"))],
  ["another account", async () => two],
])("reauth signs in when the restore retry yields %s", async (_name, retry) => {
  const { live, restore, signIn } = lockedBackend();
  await mount(h(AccountsProvider, { backends: [live], children: h(Probe) }));
  restore.mockImplementationOnce(retry as SessionBackend["restore"]);
  await act(async () => {
    expect(await accounts.reauth()).toEqual(one);
  });
  expect(signIn).toHaveBeenCalledOnce();
  expect(accounts.status).toBe("ready");
});

describe("several accounts from one backend (SH-03)", () => {
  const three: SuiteAccount = {
    id: "three",
    kind: "solid",
    name: "Kit Moss",
    webId: "https://example.net/three#me",
    storageUrl: "https://example.net/three/",
  };
  function multi(initial: SuiteAccount[]) {
    let expire: (accountId?: string) => void = () => {};
    const signIn = vi.fn(async (hint: { webId: string } | { issuer: string }) => {
      const found = initial.find((account) => "webId" in hint && account.webId === hint.webId);
      if (!found) throw new Error("unknown");
      return found;
    });
    const solid: SessionBackend = {
      kind: "solid",
      restore: async () => initial[0] ?? null,
      restoreAll: vi.fn(async () => initial),
      signIn,
      signOut: vi.fn(async () => {}),
      fetchFor: (account) => async () => new Response(account.id),
      onExpired: (cb) => {
        expire = cb;
        return () => {};
      },
    };
    return { solid, signIn, expire: (id?: string) => expire(id) };
  }

  it("restores every account, keeps the remembered active one, and ends only the expired one", async () => {
    const solidOne = { ...one };
    localStorage.setItem(
      "suite.accounts.v1",
      JSON.stringify({ activeId: three.id, accounts: [solidOne, three] }),
    );
    const m = multi([solidOne, three]);
    await mount(h(AccountsProvider, { backends: [m.solid], children: h(Probe) }));
    expect(accounts.status).toBe("ready");
    expect(accounts.active?.id).toBe(three.id);
    expect(accounts.isSignedInAccount?.(one.id)).toBe(true);
    // The inactive account expires: the active one stays ready.
    await act(() => m.expire(one.id));
    expect(accounts.status).toBe("ready");
    expect(accounts.isSignedInAccount?.(one.id)).toBe(false);
    expect(accounts.isSignedInAccount?.(three.id)).toBe(true);
    expect(() => accounts.fetchFor?.(one)).toThrow("Sign in to continue");
    expect(await (await accounts.fetch(three.storageUrl)).text()).toBe(three.id);
    // Switching to it asks for reauthentication of that account only.
    await act(() => accounts.switchTo(one.id));
    expect(accounts.status).toBe("expired");
    await act(() => accounts.switchTo(three.id));
    expect(accounts.status).toBe("ready");
    // The active account expires: only its session and its handles end.
    const before = accounts.sessionVersion ?? 0;
    await act(() => m.expire(three.id));
    expect(accounts.status).toBe("expired");
    expect(accounts.isActiveAccount(three.id, before)).toBe(false);
    await expect(accounts.fetch(three.storageUrl)).rejects.toThrow("Sign in to continue");
    // Reauthentication names the expired account's WebID, never a provider.
    await act(async () => {
      await accounts.reauth();
    });
    expect(m.signIn).toHaveBeenLastCalledWith({ webId: three.webId }, undefined);
    expect(accounts.status).toBe("ready");
    expect(accounts.active?.id).toBe(three.id);
    expect(accounts.isSignedInAccount?.(one.id)).toBe(false);
  });

  it("adds an account while another stays signed in, and an expiry without an ID ends them all", async () => {
    const solidOne = { ...one };
    localStorage.setItem(
      "suite.accounts.v1",
      JSON.stringify({ activeId: one.id, accounts: [solidOne] }),
    );
    const m = multi([solidOne, three]);
    m.solid.restoreAll = vi.fn(async () => [solidOne]);
    await mount(h(AccountsProvider, { backends: [m.solid], children: h(Probe) }));
    await act(async () => {
      await accounts.add({ webId: three.webId });
    });
    expect(accounts.active?.id).toBe(three.id);
    expect(accounts.accounts.map((account) => account.id)).toEqual([one.id, three.id]);
    expect(accounts.isSignedInAccount?.(one.id)).toBe(true);
    await act(() => m.expire());
    expect(accounts.isSignedInAccount?.(one.id)).toBe(false);
    expect(accounts.isSignedInAccount?.(three.id)).toBe(false);
    expect(accounts.status).toBe("expired");
  });

  it("keeps a sign-in that completes after a switch made while its window was open", async () => {
    const solidOne = { ...one };
    localStorage.setItem(
      "suite.accounts.v1",
      JSON.stringify({ activeId: one.id, accounts: [solidOne, two] }),
    );
    const m = multi([solidOne, two, three]);
    m.solid.restoreAll = vi.fn(async () => [solidOne, two]);
    await mount(h(AccountsProvider, { backends: [m.solid], children: h(Probe) }));
    let finish: (account: SuiteAccount) => void = () => {};
    m.signIn.mockImplementationOnce(
      () =>
        new Promise<SuiteAccount>((resolve) => {
          finish = resolve;
        }),
    );
    let added: Promise<SuiteAccount> | undefined;
    await act(async () => {
      added = accounts.add({ webId: three.webId });
    });
    // The person switches accounts while the provider's window is still open.
    await act(() => accounts.switchTo(two.id));
    expect(accounts.active?.id).toBe(two.id);
    await act(async () => {
      finish(three);
      await expect(added).resolves.toBe(three);
    });
    // The backend committed the session; the shell records it instead of reporting a failure.
    expect(accounts.accounts.map((account) => account.id)).toEqual([one.id, two.id, three.id]);
    expect(accounts.active?.id).toBe(three.id);
    expect(accounts.isSignedInAccount?.(three.id)).toBe(true);
    expect(accounts.status).toBe("ready");
    expect(m.solid.signOut).not.toHaveBeenCalled();
  });

  it("still discards a sign-in that completes after a sign-out", async () => {
    const solidOne = { ...one };
    localStorage.setItem(
      "suite.accounts.v1",
      JSON.stringify({ activeId: one.id, accounts: [solidOne, two] }),
    );
    const m = multi([solidOne, two, three]);
    m.solid.restoreAll = vi.fn(async () => [solidOne, two]);
    await mount(h(AccountsProvider, { backends: [m.solid], children: h(Probe) }));
    let finish: (account: SuiteAccount) => void = () => {};
    m.signIn.mockImplementationOnce(
      () =>
        new Promise<SuiteAccount>((resolve) => {
          finish = resolve;
        }),
    );
    let added: Promise<SuiteAccount> | undefined;
    await act(async () => {
      added = accounts.add({ webId: three.webId });
    });
    await act(async () => {
      await accounts.signOut(two.id);
    });
    await act(async () => {
      finish(three);
      await expect(added).rejects.toThrow("The account changed while signing in");
    });
    expect(accounts.accounts.map((account) => account.id)).toEqual([one.id]);
  });
});
