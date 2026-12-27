// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6

import { de } from "@jeswr/suite-i18n";
import { I18nProvider } from "@jeswr/suite-i18n/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Doc, encodeStateAsUpdate } from "yjs";
import { pinScope } from "../src/apps/drive/state/saved-items";
import { openedWorkbooks, rememberWorkbook } from "../src/apps/sheets/lib/opened-shared";
import { walletCacheKey } from "../src/apps/wallet/state/offline-cache-key";
import { editNamespace } from "../src/lib/session/edit-scope";
import { registerOpenCopy } from "../src/lib/session/open-copies";
import {
  AccountsProvider,
  BEFORE_SWITCH_BOUND_MS,
  onBeforeSwitch,
  RECHECK_MS,
  RESTORE_BOUND_MS,
  SIGN_OUT_CLEANUP_BOUND_MS,
  useAccounts,
} from "../src/shell/session/accounts-provider";
import { EXTENSION_STILL_CONNECTED_NOTICE } from "../src/shell/session/extension-backend";
import { SessionGuard } from "../src/shell/session/session-guard";
import { onBeforeSignOut } from "../src/shell/session/sign-out-cleanup";
import { markSignedOut, SIGNED_OUT_KEY, signedOutAccounts } from "../src/shell/session/signed-out";
import type { SessionBackend, SignOutNotice, SuiteAccount } from "../src/shell/session/types";
import { OfflineProvider } from "../src/shell/sync/offline-provider";
import { act, h, mount } from "./drive-ui-dom";

const notices = vi.hoisted(() => ({
  toast: vi.fn(),
  dismiss: vi.fn(),
  shown: vi.fn((): { id: string | number }[] => []),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  toast: Object.assign(notices.toast, { dismiss: notices.dismiss, getToasts: notices.shown }),
}));

const nativeCache = vi.hoisted(() => ({ purge: vi.fn() }));
vi.mock("../src/lib/session/native-pod-cache", async (original) => {
  const actual = await original<typeof import("../src/lib/session/native-pod-cache")>();
  nativeCache.purge.mockImplementation(actual.purgeNativePodCache);
  return { ...actual, purgeNativePodCache: nativeCache.purge };
});
const chat = vi.hoisted(() => ({
  discard: vi.fn(async () => {}),
  count: vi.fn(
    async (_account: { webId: string; storageUrl: string }, _idb?: IDBFactory, _local?: boolean) =>
      0,
  ),
  local: vi.fn((_webId: string) => 0),
}));
vi.mock("../src/apps/chat/state/discard-unsent", () => ({
  discardUnsentChat: chat.discard,
  countUnsentChat: chat.count,
  countLocalUnsentChat: chat.local,
}));
const reminders = vi.hoisted(() => ({
  retire: vi.fn(),
  clearTray: vi.fn(async (_accountId: string) => {}),
}));
vi.mock("../src/apps/tasks/state/reminder-surfaces", () => ({
  retireReminderSurfaces: reminders.retire,
  clearReminderTray: reminders.clearTray,
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/search",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn() }),
}));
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
  chat.discard.mockClear();
  chat.count.mockReset();
  chat.count.mockResolvedValue(0);
  chat.local.mockReset();
  chat.local.mockReturnValue(0);
  reminders.retire.mockClear();
  reminders.clearTray.mockClear();
  notices.toast.mockClear();
  notices.dismiss.mockClear();
  nativeCache.purge.mockClear();
  localStorage.clear();
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: "one", accounts: [one, two] }),
  );
  for (const id of ["one", "two", "removed"]) localStorage.setItem(`suite.recent.v1.${id}`, "[]");
  for (const id of ["one", "two"]) {
    localStorage.setItem(`suite.docs.starred.v1.${id}`, "[]");
    localStorage.setItem(`suite.mail.account.v1.${id}`, "imported");
  }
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
  const ownFetch = vi.fn<typeof fetch>(async () => new Response(null));
  bindFetch.mockReturnValueOnce(ownFetch).mockReturnValue(podFetch);
  const otherFetch = vi.fn<typeof fetch>(async () => new Response(null));
  vi.spyOn(second, "fetchFor").mockReturnValue(otherFetch);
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
  // Each account's own transport is used, inside the guard that keeps `settings/` private.
  await accounts.fetchFor?.(one)(one.storageUrl);
  expect(ownFetch).toHaveBeenCalledExactlyOnceWith(one.storageUrl, undefined);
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
    else {
      await accounts.fetchFor?.(two)(two.storageUrl);
      expect(otherFetch).toHaveBeenCalledExactlyOnceWith(two.storageUrl, undefined);
      // The same transport each time, so that nothing keyed on it runs again.
      expect(accounts.fetchFor?.(two)).toBe(accounts.fetchFor?.(two));
    }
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
  // Per-account app preferences go with the account; the other account keeps its own.
  expect(localStorage.getItem("suite.docs.starred.v1.one")).toBeNull();
  expect(localStorage.getItem("suite.mail.account.v1.one")).toBeNull();
  expect(localStorage.getItem("suite.docs.starred.v1.two")).toBe("[]");
  expect(localStorage.getItem("suite.mail.account.v1.two")).toBe("imported");
  expect(localStorage.getItem("suite.outbox.v1.one")).toBe(outbox);
});

it("says which account only waits to be unlocked", async () => {
  const first = { ...backend(one), locked: (account: SuiteAccount) => account.id === one.id };
  await mount(h(AccountsProvider, { backends: [first, backend(two)], children: h(Probe) }));
  expect(accounts.isLockedAccount?.(one.id)).toBe(true);
  expect(accounts.isLockedAccount?.(two.id)).toBe(false);
  expect(accounts.isLockedAccount?.("someone else")).toBe(false);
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
  expect(
    Object.keys(localStorage).filter(
      (key) => key.startsWith("suite.docs.starred") || key.startsWith("suite.mail.account"),
    ),
  ).toEqual([]);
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
  // Contacts', Calendar's and Wallet's saved copies leave with every account.
  for (const account of [one, two]) {
    localStorage.setItem(contactsCacheKey(account), "cached");
    localStorage.setItem(calendarCacheKey(account), "cached");
    localStorage.setItem(walletCacheKey(account.webId, account.storageUrl), "cached");
  }
  await mount(h(AccountsProvider, { backends: [first, second], children: h(Probe) }));
  await act(async () => {
    await accounts.signOutAll();
  });
  expect(
    Object.keys(localStorage).filter(
      (key) =>
        key.startsWith("suite.contacts.cache.v1.") ||
        key.startsWith("suite.calendar.") ||
        key.startsWith("suite.wallet."),
    ),
  ).toEqual([]);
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
  // Simulate the UI timer only. Leave fake-indexeddb's setImmediate events
  // running so logout can finish the mandatory purge before it resolves.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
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
      { title: "Search", href: "/search" },
    ]);
  }
  localStorage.setItem(pinScope(one), "one");
  localStorage.setItem(pinScope(two), "two");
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
  expect(localStorage.getItem(pinScope(one))).toBe(transition === "switchTo" ? "one" : null);
  expect(localStorage.getItem(pinScope(two))).toBe(transition === "signOutAll" ? null : "two");
  expect(localStorage.getItem("suite.outbox.v1.one")).toBe(outbox);
  await view.unmount();
});

function removable(account: SuiteAccount, restored: SuiteAccount | null = account) {
  let expire: (accountId?: string) => void = () => {};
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
  return { session, expire: (accountId?: string) => expire(accountId) };
}
const tasksCacheKey = (account: SuiteAccount) =>
  `suite.tasks.cache.v1.${account.webId}\u0000${account.storageUrl}`;
const contactsCacheKey = (account: SuiteAccount) =>
  `suite.contacts.cache.v1.${account.webId}\u0000${account.storageUrl}`;
const calendarCacheKey = (account: SuiteAccount) =>
  `suite.calendar.cache.v1.${account.webId}\u0000${account.storageUrl}`;
const notesCopyKey = (account: SuiteAccount) =>
  `suite.notes.offline.v1\u0000${account.webId}\u0000${account.storageUrl}`;
const notesQueueKey = (account: SuiteAccount, id: string) =>
  `suite.notes.capture-queue.v1\u0000${account.webId}\u0000${id}`;
const notesChangeKey = (account: SuiteAccount, id: string) =>
  `suite.notes.change-queue.v1\u0000${account.webId}\u0000${id}`;
const contactsOutboxKey = (account: SuiteAccount, storage = account.storageUrl) =>
  `suite.contacts.outbox.v1.${account.webId}\u0000${storage}`;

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

it("finishes a sign-out that the page closed on, instead of signing the person back in", async () => {
  // The account left the screen at once, but its stored grant outlived the page.
  const slow = { ...backend(one), signOut: vi.fn(() => new Promise<void>(() => {})) };
  const first = await mount(h(AccountsProvider, { backends: [slow], children: h(Probe) }));
  await act(async () => {
    void accounts.signOut("one");
  });
  expect(accounts.accounts.map(({ id }) => id)).not.toContain("one");
  await first.unmount();

  // What the closed page had not cleared yet, beside another account that stays signed in.
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: "one", accounts: [one, two] }),
  );
  localStorage.setItem(`events:reply:${one.webId}:party`, "{}");
  let stored = true;
  const signOut = vi.fn(async () => {
    stored = false;
  });
  const next: SessionBackend = {
    ...backend(one),
    restore: async () => (stored ? one : null),
    signOut,
  };
  const second = await mount(
    h(AccountsProvider, { backends: [next, backend(two)], children: h(Probe) }),
  );
  expect(signOut).toHaveBeenCalledOnce();
  expect(accounts.accounts.map(({ id }) => id)).toEqual(["two"]);
  expect(accounts.isSignedInAccount?.("two")).toBe(true);
  expect(localStorage.getItem(`events:reply:${one.webId}:party`)).toBeNull();
  expect(accounts.isSignedInAccount?.("one")).toBe(false);
  await second.unmount();

  // Once finished it is over: a later sign-in is kept across a reload.
  const third = await mount(h(AccountsProvider, { backends: [backend(one)], children: h(Probe) }));
  expect(accounts.isSignedInAccount?.("one")).toBe(true);
  await third.unmount();
});

it("says while a sign-out finishes, here or at the next start, and refuses a sign-in until then", async () => {
  let ended = Promise.withResolvers<void>();
  const slow = { ...backend(one), signOut: vi.fn(() => ended.promise) };
  const first = await mount(h(AccountsProvider, { backends: [slow], children: h(Probe) }));
  expect(accounts.signingOut).toBe(false);
  await act(async () => {
    void accounts.signOut("one");
  });
  // The account has left the screen, and its session is still ending.
  expect(accounts.accounts.map(({ id }) => id)).not.toContain("one");
  expect(accounts.signingOut).toBe(true);
  await expect(accounts.signIn({ webId: one.webId })).rejects.toMatchObject({
    code: "in-progress",
  });
  await first.unmount();

  const second = await mount(h(AccountsProvider, { backends: [slow], children: h(Probe) }));
  expect(accounts.signingOut).toBe(true);
  await act(async () => ended.resolve());
  expect(accounts.signingOut).toBe(false);
  await act(async () => {
    await accounts.signIn({ webId: one.webId });
  });
  expect(accounts.isSignedInAccount?.("one")).toBe(true);
  ended = Promise.withResolvers<void>();
  await act(async () => {
    void accounts.signOutAll();
  });
  expect(accounts.signingOut).toBe(true);
  await act(async () => ended.resolve());
  expect(accounts.signingOut).toBe(false);
  await second.unmount();
});

it("waits for every backend that may hold an account before it calls the session ended", async () => {
  const other = { ...two, kind: one.kind };
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: one.id, accounts: [one, other] }),
  );
  const late = Promise.withResolvers<SuiteAccount>();
  const slow: SessionBackend = { ...backend(other), restore: () => late.promise };
  // The first backend of the kind answers for its own account only.
  const view = await mount(
    h(AccountsProvider, { backends: [backend(one), slow], children: h(Probe) }),
  );
  await act(async () => accounts.switchTo(other.id));
  expect(accounts.status).toBe("ready");
  await act(async () => late.resolve(other));
  expect(accounts.isSignedInAccount?.(other.id)).toBe(true);
  expect(accounts.status).toBe("ready");
  await view.unmount();
});

it("keeps an account signed out while its sign-out keeps failing, until it signs in again", async () => {
  const failing = {
    ...backend(one),
    discard: vi.fn(),
    signOut: vi.fn(async () => {
      throw new Error("Storage is busy");
    }),
  };
  const first = await mount(h(AccountsProvider, { backends: [failing], children: h(Probe) }));
  await act(async () => {
    await accounts.signOut("one").catch(() => {});
  });
  await first.unmount();
  const second = await mount(h(AccountsProvider, { backends: [failing], children: h(Probe) }));
  expect(failing.signOut).toHaveBeenCalledTimes(2);
  expect(failing.discard).toHaveBeenCalledWith(one);
  expect(accounts.isSignedInAccount?.("one")).toBe(false);
  await act(async () => {
    await accounts.signIn({ webId: one.webId });
  });
  await second.unmount();
  const third = await mount(h(AccountsProvider, { backends: [failing], children: h(Probe) }));
  expect(failing.signOut).toHaveBeenCalledTimes(2);
  expect(accounts.isSignedInAccount?.("one")).toBe(true);
  await third.unmount();
});

it("drops device-wide legacy preferences when the only account signs out", async () => {
  localStorage.setItem("suite.accounts.v1", JSON.stringify({ activeId: one.id, accounts: [one] }));
  // Written by an older build and never migrated (Docs and Mail were not opened).
  localStorage.setItem("suite.docs.starred", '["https://pod.example/private"]');
  localStorage.setItem("suite.mail.account", "work");
  await mount(h(AccountsProvider, { backends: [backend(one)], children: h(Probe) }));
  expect(accounts.status).toBe("ready");
  await act(() => accounts.signOut(one.id));
  expect(accounts.accounts).toEqual([]);
  expect(localStorage.getItem("suite.docs.starred")).toBeNull();
  expect(localStorage.getItem("suite.mail.account")).toBeNull();
  expect(localStorage.getItem("suite.docs.starred.v1.one")).toBeNull();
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
  localStorage.setItem("suite.docs.starred", "[]");
  await mount(h(AccountsProvider, { backends: [first, gone.session], children: h(Probe) }));
  expect(accounts.accounts).toEqual([one]);
  expect(accounts.active).toEqual(one);
  expect(accounts.status).toBe("ready");
  expect(localStorage.getItem("suite.recent.v1.two")).toBeNull();
  expect(localStorage.getItem("suite.recent.v1.one")).toBe("[]");
  expect(localStorage.getItem("suite.docs.starred.v1.two")).toBeNull();
  expect(localStorage.getItem("suite.docs.starred.v1.one")).toBe("[]");
  expect(localStorage.getItem("suite.docs.starred")).toBeNull();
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

it.each([
  ["a lost session", false],
  ["a manual sign-out", true],
])("keeps the WebID-keyed caches another account of the same person still uses after %s", async (_name, manual) => {
  // The same person through the extension and through a Solid sign-in.
  const twin: SuiteAccount = { ...one, id: `extension:${one.webId}`, kind: "extension" };
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: one.id, accounts: [one, twin] }),
  );
  localStorage.setItem(tasksCacheKey(one), "cached");
  localStorage.setItem(contactsCacheKey(one), "cached");
  localStorage.setItem(calendarCacheKey(one), "cached");
  localStorage.setItem(notesCopyKey(one), "cached");
  localStorage.setItem(`suite.recent.v1.${twin.id}`, "[]");
  const solid = backend(one);
  const extension = removable(twin);
  await mount(h(AccountsProvider, { backends: [solid, extension.session], children: h(Probe) }));
  expect(accounts.accounts).toEqual([one, twin]);
  if (manual) await act(() => accounts.signOut(twin.id));
  else await act(async () => extension.expire());
  expect(accounts.accounts).toEqual([one]);
  expect(localStorage.getItem(`suite.recent.v1.${twin.id}`)).toBeNull();
  expect(localStorage.getItem(tasksCacheKey(one))).toBe("cached");
  expect(localStorage.getItem(contactsCacheKey(one))).toBe("cached");
  expect(localStorage.getItem(calendarCacheKey(one))).toBe("cached");
  expect(localStorage.getItem(notesCopyKey(one))).toBe("cached");
  expect(nativeCache.purge).not.toHaveBeenCalled();
  // The twin shares the WebID and storage, so its unsent Chat text is still sent from there.
  expect(chat.count).not.toHaveBeenCalled();
  // The last account of that person takes the caches with it; Chat text is kept and counted.
  await act(() => accounts.signOut(one.id));
  expect(chat.count).toHaveBeenCalledExactlyOnceWith(one, undefined, false);
  expect(chat.local).toHaveBeenCalledExactlyOnceWith(one.webId);
  expect(chat.discard).not.toHaveBeenCalled();
  expect(localStorage.getItem(tasksCacheKey(one))).toBeNull();
  expect(localStorage.getItem(contactsCacheKey(one))).toBeNull();
  expect(localStorage.getItem(calendarCacheKey(one))).toBeNull();
  expect(localStorage.getItem(notesCopyKey(one))).toBeNull();
  expect(nativeCache.purge).toHaveBeenCalledWith(one.webId);
});

it("keeps the WebID-keyed caches of a live account when its twin was not restored", async () => {
  const twin: SuiteAccount = { ...one, id: `extension:${one.webId}`, kind: "extension" };
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: one.id, accounts: [one, twin, two] }),
  );
  localStorage.setItem(tasksCacheKey(one), "cached");
  localStorage.setItem(tasksCacheKey(two), "cached");
  localStorage.setItem(contactsCacheKey(one), "cached");
  localStorage.setItem(calendarCacheKey(one), "cached");
  localStorage.setItem(contactsCacheKey(two), "cached");
  localStorage.setItem(calendarCacheKey(two), "cached");
  localStorage.setItem(notesCopyKey(one), "cached");
  localStorage.setItem(notesCopyKey(two), "cached");
  localStorage.setItem(notesQueueKey(two, "a"), "{}");
  const gone: SessionBackend = { ...removable(twin, null).session };
  await mount(h(AccountsProvider, { backends: [backend(one), gone], children: h(Probe) }));
  // Both extension accounts are forgotten; only the one nobody else uses loses its caches.
  expect(accounts.accounts).toEqual([one]);
  expect(localStorage.getItem(tasksCacheKey(one))).toBe("cached");
  expect(localStorage.getItem(tasksCacheKey(two))).toBeNull();
  expect(localStorage.getItem(contactsCacheKey(one))).toBe("cached");
  expect(localStorage.getItem(calendarCacheKey(one))).toBe("cached");
  expect(localStorage.getItem(contactsCacheKey(two))).toBeNull();
  expect(localStorage.getItem(calendarCacheKey(two))).toBeNull();
  expect(localStorage.getItem(notesCopyKey(one))).toBe("cached");
  expect(localStorage.getItem(notesCopyKey(two))).toBeNull();
  expect(nativeCache.purge).toHaveBeenCalledExactlyOnceWith(two.webId);
  // The forgotten twin shares one's WebID and storage; two's Chat text is kept and counted.
  await vi.waitFor(() => expect(chat.count).toHaveBeenCalledExactlyOnceWith(two, undefined, false));
  expect(chat.discard).not.toHaveBeenCalled();
  // Both forgotten accounts' reminder tray items go (review F7).
  expect(reminders.clearTray.mock.calls.map(([id]) => id).sort()).toEqual([twin.id, two.id].sort());
  // The forgotten account's note made offline is kept for it, and the person is told.
  expect(localStorage.getItem(notesQueueKey(two, "a"))).toBe("{}");
  await vi.waitFor(() => expect(notices.toast).toHaveBeenCalled());
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(
    "1 note you made offline is still waiting on this device. It will be saved when you sign in again.",
    expect.objectContaining({ action: expect.objectContaining({ label: "Discard" }) }),
  );
});

it("removes Notes device copies at sign-out and lets the person discard notes made offline", async () => {
  localStorage.setItem(notesCopyKey(one), "cached");
  localStorage.setItem(notesCopyKey(two), "cached");
  for (const id of ["a", "b"]) localStorage.setItem(notesQueueKey(one, id), "{}");
  localStorage.setItem(notesQueueKey(two, "c"), "{}");
  localStorage.setItem(contactsCacheKey(one), "cached");
  await mount(h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }));
  await act(() => accounts.signOut(one.id));
  expect(localStorage.getItem(contactsCacheKey(one))).toBeNull();
  expect(localStorage.getItem(notesCopyKey(one))).toBeNull();
  expect(localStorage.getItem(notesCopyKey(two))).toBe("cached");
  // Kept for this account only until the person decides; never silently.
  expect(localStorage.getItem(notesQueueKey(one, "a"))).toBe("{}");
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(
    "2 notes you made offline are still waiting on this device. They will be saved when you sign in again.",
    {
      duration: Number.POSITIVE_INFINITY,
      closeButton: true,
      dismissible: true,
      action: { label: "Discard", onClick: expect.any(Function) },
      onDismiss: expect.any(Function),
    },
  );
  const discard = notices.toast.mock.calls[0]?.[1]?.action?.onClick as () => void;
  discard();
  expect(localStorage.getItem(notesQueueKey(one, "a"))).toBeNull();
  expect(localStorage.getItem(notesQueueKey(one, "b"))).toBeNull();
  expect(localStorage.getItem(notesQueueKey(two, "c"))).toBe("{}");

  // Signing out of everything clears every copy and covers every account's waiting notes.
  localStorage.setItem(contactsCacheKey(two), "cached");
  notices.toast.mockClear();
  await act(() => accounts.signOutAll());
  expect(localStorage.getItem(notesCopyKey(two))).toBeNull();
  expect(localStorage.getItem(contactsCacheKey(two))).toBeNull();
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(
    "1 note you made offline is still waiting on this device. It will be saved when you sign in again.",
    expect.anything(),
  );
  const discardAll = notices.toast.mock.calls[0]?.[1]?.action?.onClick as () => void;
  discardAll();
  expect(localStorage.getItem(notesQueueKey(two, "c"))).toBeNull();
});

it("counts waiting changes to notes in the sign-out notice", async () => {
  localStorage.setItem(notesQueueKey(one, "a"), "{}");
  localStorage.setItem(notesChangeKey(one, "b"), "{}");
  await mount(h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }));
  await act(() => accounts.signOut(one.id));
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(
    "1 note you made offline and changes to 1 note are still waiting on this device. They will be saved when you sign in again.",
    expect.anything(),
  );
  const discard = notices.toast.mock.calls[0]?.[1]?.action?.onClick as () => void;
  discard();
  expect(localStorage.getItem(notesQueueKey(one, "a"))).toBeNull();
  expect(localStorage.getItem(notesChangeKey(one, "b"))).toBeNull();
});

it("tells the person about queued Contacts changes at sign-out, and discards them on request (review L2)", async () => {
  localStorage.setItem(contactsOutboxKey(one), "[1,2]");
  localStorage.setItem(contactsOutboxKey(one, "https://other.example/"), "[3]");
  localStorage.setItem(contactsOutboxKey(two), "[4]");
  await mount(h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }));
  await act(() => accounts.signOut(one.id));
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(
    "3 changes to your contacts are still waiting on this device. They will be saved when you sign in again.",
    expect.objectContaining({ action: expect.objectContaining({ label: "Discard" }) }),
  );
  const discard = notices.toast.mock.calls[0]?.[1]?.action?.onClick as () => void;
  discard();
  expect(localStorage.getItem(contactsOutboxKey(one))).toBeNull();
  expect(localStorage.getItem(contactsOutboxKey(one, "https://other.example/"))).toBeNull();
  // Another account's queue is not this notice's to discard.
  expect(localStorage.getItem(contactsOutboxKey(two))).toBe("[4]");

  // Alongside notes, one notice covers both, and its Discard removes both.
  localStorage.setItem(notesQueueKey(two, "a"), "{}");
  notices.toast.mockClear();
  await act(() => accounts.signOutAll());
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(
    "1 note you made offline and 1 change to your contacts are still waiting on this device. They will be saved when you sign in again.",
    expect.anything(),
  );
  const discardAll = notices.toast.mock.calls[0]?.[1]?.action?.onClick as () => void;
  discardAll();
  expect(localStorage.getItem(contactsOutboxKey(two))).toBeNull();
  expect(localStorage.getItem(notesQueueKey(two, "a"))).toBeNull();
});

it("tells the person about a single queued Contacts change", async () => {
  localStorage.setItem(contactsOutboxKey(one), "[1]");
  await mount(h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }));
  await act(() => accounts.signOut(one.id));
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(
    "1 change to your contacts is still waiting on this device. It will be saved when you sign in again.",
    expect.anything(),
  );
});

it("takes back the sign-out notice when that account signs in again (review D6)", async () => {
  let next = 0;
  notices.toast.mockImplementation(() => `notice-${++next}`);
  for (const id of ["a", "b"]) localStorage.setItem(notesQueueKey(one, id), "{}");
  localStorage.setItem(notesQueueKey(two, "c"), "{}");
  await mount(h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }));
  await act(() => accounts.signOutAll());
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(
    "3 notes you made offline are still waiting on this device. They will be saved when you sign in again.",
    expect.anything(),
  );
  notices.toast.mockClear();
  // Avery signs in again: their notes will be sent, so Discard must no longer be offered for
  // them. Robin's waiting note still gets a notice of its own.
  await act(async () => {
    await accounts.signIn({ webId: one.webId });
  });
  expect(notices.dismiss).toHaveBeenCalledExactlyOnceWith("notice-1");
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(
    "1 note you made offline is still waiting on this device. It will be saved when you sign in again.",
    expect.anything(),
  );
  const discard = notices.toast.mock.calls[0]?.[1]?.action?.onClick as () => void;
  discard();
  expect(localStorage.getItem(notesQueueKey(one, "a"))).toBe("{}");
  expect(localStorage.getItem(notesQueueKey(two, "c"))).toBeNull();
  // A notice the person closed is gone for good: a later sign-in shows nothing again.
  const closed = notices.toast.mock.calls[0]?.[1]?.onDismiss as () => void;
  closed();
  notices.toast.mockClear();
  notices.dismiss.mockClear();
  await act(async () => {
    await accounts.signInWith("extension", { webId: two.webId });
  });
  expect(notices.dismiss).not.toHaveBeenCalled();
  expect(notices.toast).not.toHaveBeenCalled();
  notices.toast.mockReset();
});

it("says nothing about Notes when no note made offline is waiting", async () => {
  localStorage.setItem(notesCopyKey(one), "cached");
  localStorage.setItem(notesCopyKey(two), "cached");
  localStorage.setItem(contactsCacheKey(one), "cached");
  localStorage.setItem(contactsCacheKey(two), "cached");
  await mount(h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }));
  await act(() => accounts.signOutAll());
  expect(localStorage.getItem(notesCopyKey(one))).toBeNull();
  expect(localStorage.getItem(notesCopyKey(two))).toBeNull();
  // Sign-out-all clears every account's Contacts copy too (review D5).
  expect(localStorage.getItem(contactsCacheKey(one))).toBeNull();
  expect(localStorage.getItem(contactsCacheKey(two))).toBeNull();
  expect(notices.toast).not.toHaveBeenCalled();
});

it("removes only the account a backend names as lost", async () => {
  const other: SuiteAccount = { ...two, id: "three", webId: "https://example.net/three#me" };
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: two.id, accounts: [two, other] }),
  );
  // One backend that holds two accounts: the first restored, the second signed in.
  const shared = removable(two);
  shared.session.signIn = async () => other;
  const view = await mount(h(AccountsProvider, { backends: [shared.session], children: h(Probe) }));
  await act(() => accounts.signInWith("extension", { webId: "" }));
  expect(accounts.accounts).toEqual([two, other]);
  await act(async () => shared.expire(two.id));
  expect(accounts.accounts).toEqual([other]);
  expect(accounts.status).toBe("ready");
  expect(shared.session.signOut).toHaveBeenCalledExactlyOnceWith(two);
  // Without a name, every session of the backend is gone.
  await act(async () => shared.expire());
  expect(accounts.accounts).toEqual([]);
  await view.unmount();
});

it("releases the backend's session when a sign-in is discarded, unless an account still uses it", async () => {
  const solid = backend(one);
  const extension = { ...backend(two), discard: vi.fn() };
  let finish!: (account: SuiteAccount) => void;
  const pendingSignIn = () =>
    new Promise<SuiteAccount>((resolve) => {
      finish = resolve;
    });
  // Two remembered Solid accounts with no session here: signing one out is the account change.
  const spare = (id: string): SuiteAccount => ({
    ...one,
    id,
    webId: `https://example.org/${id}#me`,
    storageUrl: `https://example.org/${id}/`,
  });
  const [first, second] = [spare("spare-a"), spare("spare-b")];
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: one.id, accounts: [first, second, one] }),
  );
  extension.restore = async () => null as never;
  await mount(h(AccountsProvider, { backends: [solid, extension], children: h(Probe) }));
  expect(accounts.accounts).toEqual([first, second, one]);

  // An account is signed out while the extension's consent window is open. (A switch no longer
  // discards a sign-in; the next test pins that.)
  extension.signIn = vi.fn(pendingSignIn);
  const discarded = accounts.signInWith("extension", { webId: "" });
  await act(() => accounts.signOut(first.id));
  finish(two);
  await expect(discarded).rejects.toThrow("The account changed while signing in");
  expect(extension.discard).toHaveBeenCalledExactlyOnceWith(two);
  expect(accounts.accounts).toEqual([second, one]);

  // Two sign-ins share the backend's one session: the earlier, discarded one leaves it to the later.
  const finishers: ((account: SuiteAccount) => void)[] = [];
  extension.signIn = vi.fn(
    () =>
      new Promise<SuiteAccount>((resolve) => {
        finishers.push(resolve);
      }),
  );
  const earlier = accounts.signInWith("extension", { webId: "" });
  const later = accounts.signInWith("extension", { webId: "" });
  for (const resolve of finishers) resolve(two);
  await expect(earlier).rejects.toThrow("The account changed while signing in");
  await act(async () => {
    expect(await later).toEqual(two);
  });
  expect(extension.discard).toHaveBeenCalledOnce();
  expect(accounts.accounts).toEqual([second, one, two]);

  // A discarded re-sign-in of an account the provider lists keeps that account's session.
  extension.signIn = vi.fn(pendingSignIn);
  const again = accounts.signInWith("extension", { webId: "" });
  await act(() => accounts.signOut(second.id));
  finish(two);
  await expect(again).rejects.toThrow("The account changed while signing in");
  expect(extension.discard).toHaveBeenCalledOnce();
  expect(accounts.isSignedInAccount?.(two.id)).toBe(true);
  expect(accounts.accounts).toEqual([one, two]);
});

it("keeps a completed sign-in when a later sign-in failed, and lets a later one that is still waiting win", async () => {
  const three: SuiteAccount = { ...one, id: "three", webId: "https://example.org/three#me" };
  const solid = { ...backend(one), discard: vi.fn() };
  const extension = { ...backend(two), discard: vi.fn() };
  extension.restore = async () => null as never;
  let finish!: (account: SuiteAccount) => void;
  const windowOpen = () =>
    new Promise<SuiteAccount>((resolve) => {
      finish = resolve;
    });
  localStorage.setItem("suite.accounts.v1", JSON.stringify({ activeId: one.id, accounts: [one] }));
  await mount(h(AccountsProvider, { backends: [solid, extension], children: h(Probe) }));

  // The Solid sign-in window is open. The person presses the extension button and declines
  // there, and presses a demo button this deployment has no backend for: neither later
  // sign-in gave them an account, so the Solid sign-in they then complete is kept.
  solid.signIn = vi.fn(windowOpen);
  const completed = accounts.signIn({ issuer: "https://example.org/" });
  extension.signIn = vi.fn(async () => {
    throw new Error("declined");
  });
  await expect(accounts.signInWith("extension", { webId: "" })).rejects.toThrow("declined");
  await expect(accounts.signInDemo()).rejects.toMatchObject({ code: "unavailable" });
  await act(async () => {
    finish(three);
    expect(await completed).toEqual(three);
  });
  expect(solid.discard).not.toHaveBeenCalled();
  expect(accounts.accounts).toEqual([one, three]);
  expect(accounts.active?.id).toBe(three.id);

  // Intended, not a defect: a later sign-in that is still waiting when the earlier one
  // completes wins, because it is the last thing the person asked for. The earlier sign-in is
  // discarded (the backend revokes it) and the later one is kept when it completes.
  const four: SuiteAccount = { ...one, id: "four", webId: "https://example.org/four#me" };
  solid.signIn = vi.fn(windowOpen);
  const earlier = accounts.signIn({ issuer: "https://example.org/" });
  const finishEarlier = finish;
  extension.signIn = vi.fn(windowOpen);
  const later = accounts.signInWith("extension", { webId: "" });
  finishEarlier(four);
  await expect(earlier).rejects.toThrow("The account changed while signing in");
  expect(solid.discard).toHaveBeenCalledExactlyOnceWith(four);
  await act(async () => {
    finish(two);
    expect(await later).toEqual(two);
  });
  expect(extension.discard).not.toHaveBeenCalled();
  expect(accounts.accounts).toEqual([one, three, two]);
  expect(accounts.active?.id).toBe(two.id);
});

it("keeps an extension sign-in that completes after a switch, and releases nothing", async () => {
  const other: SuiteAccount = { ...one, id: "other", webId: "https://example.org/other#me" };
  const solid = backend(one);
  solid.restoreAll = async () => [one, other];
  const extension = { ...backend(two), discard: vi.fn() };
  extension.restore = async () => null as never;
  let finish!: (account: SuiteAccount) => void;
  extension.signIn = vi.fn(
    () =>
      new Promise<SuiteAccount>((resolve) => {
        finish = resolve;
      }),
  );
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: one.id, accounts: [one, other] }),
  );
  await mount(h(AccountsProvider, { backends: [solid, extension], children: h(Probe) }));
  const kept = accounts.signInWith("extension", { webId: "" });
  // The person switches Solid accounts while the extension's consent window is open.
  await act(() => accounts.switchTo(other.id));
  expect(accounts.active?.id).toBe(other.id);
  await act(async () => {
    finish(two);
    expect(await kept).toEqual(two);
  });
  expect(extension.discard).not.toHaveBeenCalled();
  expect(accounts.accounts).toEqual([one, other, two]);
  expect(accounts.active?.id).toBe(two.id);
  for (const account of [one, other, two])
    expect(accounts.isSignedInAccount?.(account.id)).toBe(true);
});

it("ends only the named account's session across a Solid backend and the extension", async () => {
  // Two Solid accounts and one extension account, all signed in at once.
  const other: SuiteAccount = { ...one, id: "other", webId: "https://example.org/other#me" };
  let expireSolid: (accountId?: string) => void = () => {};
  const solid: SessionBackend = {
    ...backend(one),
    restoreAll: async () => [one, other],
    onExpired: (cb) => {
      expireSolid = cb;
      return () => {};
    },
  };
  const extension = removable(two);
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: two.id, accounts: [one, other, two] }),
  );
  localStorage.setItem(tasksCacheKey(one), "cached");
  localStorage.setItem(tasksCacheKey(two), "cached");
  await mount(h(AccountsProvider, { backends: [solid, extension.session], children: h(Probe) }));
  expect(accounts.status).toBe("ready");
  for (const account of [one, other, two])
    expect(accounts.isSignedInAccount?.(account.id)).toBe(true);

  // A Solid account expires: it stays listed for reauthentication; the others are untouched.
  await act(async () => expireSolid(other.id));
  expect(accounts.accounts).toEqual([one, other, two]);
  expect(accounts.isSignedInAccount?.(other.id)).toBe(false);
  expect(accounts.isSignedInAccount?.(one.id)).toBe(true);
  expect(accounts.isSignedInAccount?.(two.id)).toBe(true);
  expect(accounts.status).toBe("ready");

  // A backend can only end its own accounts: another backend's ID is not acted on.
  await act(async () => extension.expire(one.id));
  await act(async () => expireSolid(two.id));
  expect(accounts.accounts).toEqual([one, other, two]);
  expect(accounts.isSignedInAccount?.(one.id)).toBe(true);
  expect(accounts.isSignedInAccount?.(two.id)).toBe(true);
  expect(extension.session.signOut).not.toHaveBeenCalled();

  // The extension account is lost: it alone is removed, with its own caches.
  await act(async () => extension.expire(two.id));
  expect(accounts.accounts).toEqual([one, other]);
  expect(extension.session.signOut).toHaveBeenCalledExactlyOnceWith(two);
  expect(solid.signOut).not.toHaveBeenCalled();
  expect(localStorage.getItem(tasksCacheKey(two))).toBeNull();
  expect(localStorage.getItem(tasksCacheKey(one))).toBe("cached");
  // Purged for the account leaving and again by its sign-out; never for another person.
  expect(nativeCache.purge).toHaveBeenCalledWith(two.webId);
  expect(nativeCache.purge).not.toHaveBeenCalledWith(one.webId);
  expect(nativeCache.purge).not.toHaveBeenCalledWith(other.webId);
  expect(accounts.isSignedInAccount?.(one.id)).toBe(true);
});

it("shows a backend's later sign-out notice until it is closed, in the catalog's words, without waiting for it", async () => {
  localStorage.setItem("suite.accounts.v1", JSON.stringify({ activeId: two.id, accounts: [two] }));
  const extension = backend(two);
  let finish!: (notice: SignOutNotice | undefined) => void;
  const later = new Promise<SignOutNotice | undefined>((resolve) => {
    finish = resolve;
  });
  vi.mocked(extension.signOut).mockResolvedValue({ later });
  await mount(h(AccountsProvider, { backends: [extension], children: h(Probe) }));
  // Sign-out is done, and a new sign-in allowed, while the backend is still checking.
  await act(() => accounts.signOut(two.id));
  expect(accounts.status).toBe("signed-out");
  expect(notices.toast).not.toHaveBeenCalled();
  await act(() => accounts.signInWith("extension", { webId: "" }));
  expect(accounts.status).toBe("ready");

  await act(async () => finish(EXTENSION_STILL_CONNECTED_NOTICE));
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(expect.anything(), {
    duration: Number.POSITIVE_INFINITY,
    closeButton: true,
    dismissible: true,
  });
  // The toaster renders it inside the language provider.
  const shown = await mount(
    h(I18nProvider, { locale: "de", children: notices.toast.mock.calls[0]?.[0] }),
  );
  expect(shown.host.textContent).toBe(de.account?.extensionStillConnected);
  expect(shown.host.textContent).toContain("Revoke");
  await shown.unmount();
});

it("shows nothing when a backend's later check finds nothing to say", async () => {
  localStorage.setItem("suite.accounts.v1", JSON.stringify({ activeId: two.id, accounts: [two] }));
  const extension = backend(two);
  vi.mocked(extension.signOut).mockResolvedValue({ later: Promise.resolve(undefined) });
  await mount(h(AccountsProvider, { backends: [extension], children: h(Probe) }));
  await act(() => accounts.signOut(two.id));
  await act(async () => {});
  expect(notices.toast).not.toHaveBeenCalled();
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
    expect(m.signIn).toHaveBeenLastCalledWith(
      { webId: three.webId },
      { chooseStorage: expect.any(Function) },
    );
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
    const discard = vi.fn();
    m.solid.discard = discard;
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
    // The backend had committed it: it is told to remove the session nobody lists.
    expect(discard).toHaveBeenCalledExactlyOnceWith(three);
  });
});

it("dismisses the previous account's toasts on an in-place switch only (sst-78ot)", async () => {
  await mount(h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }));
  await act(() => accounts.switchTo(one.id));
  expect(notices.dismiss).not.toHaveBeenCalled();
  // Dismissed while the previous account is still the active one. Sonner runs the dismissed
  // toasts' callbacks a frame later; a commit they start (Tasks' pending delete) goes through
  // the previous account's own session, which rejects it after the switch and never sends it
  // as the next account (shell-pod-session-account-fetch.test.tsx).
  let activeAtDismiss: unknown;
  notices.dismiss.mockImplementationOnce(() => {
    activeAtDismiss = accounts.active;
  });
  await act(() => accounts.switchTo(two.id));
  expect(notices.dismiss).toHaveBeenCalledExactlyOnceWith();
  expect(activeAtDismiss).toEqual(one);
  expect(accounts.active).toEqual(two);
});

it("takes away the messages of an account that signs out, and keeps sign-out notices", async () => {
  const leaving = {
    ...backend(one),
    signOut: vi.fn(async () => ({ notice: "Close the other window", persistent: true })),
  };
  await mount(h(AccountsProvider, { backends: [leaving, backend(two)], children: h(Probe) }));
  await act(() => accounts.switchTo(one.id));
  notices.toast.mockReturnValue("sign-out-notice");
  notices.shown.mockReturnValue([{ id: "undo" }]);
  try {
    await act(() => accounts.signOut(one.id));
    expect(notices.dismiss.mock.calls).toEqual([["undo"]]);
    await vi.waitFor(() =>
      expect(notices.toast).toHaveBeenCalledWith("Close the other window", expect.anything()),
    );
    // The next account's own messages go when it leaves; the notice still stands.
    notices.shown.mockReturnValue([{ id: "sign-out-notice" }, { id: "saved" }]);
    notices.dismiss.mockClear();
    await act(() => accounts.signOutAll());
    expect(notices.dismiss.mock.calls).toEqual([["saved"]]);
  } finally {
    notices.toast.mockReset();
    notices.shown.mockReturnValue([]);
  }
});

it("waits, bounded, for before-switch work of the account being left", async () => {
  await mount(h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }));
  await act(() => accounts.switchTo(one.id));
  let release!: () => void;
  const handler = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        release = resolve;
      }),
  );
  const failing = vi.fn(() => {
    throw new Error("cannot commit");
  });
  const stop = onBeforeSwitch(handler);
  const stopFailing = onBeforeSwitch(failing);
  try {
    // Re-selecting the active account runs nothing.
    await act(() => accounts.switchTo(one.id));
    expect(handler).not.toHaveBeenCalled();
    await act(() => accounts.switchTo(two.id));
    expect(handler).toHaveBeenCalledExactlyOnceWith(one);
    // Not switched, and toasts kept, until the pending work has settled.
    expect(accounts.active).toEqual(one);
    expect(notices.dismiss).not.toHaveBeenCalled();
    await act(async () => {
      release();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(accounts.active).toEqual(two);
    expect(notices.dismiss).toHaveBeenCalledOnce();
    // Work that never settles holds the switch for at most the bound.
    handler.mockImplementation(() => new Promise<void>(() => {}));
    vi.useFakeTimers();
    try {
      accounts.switchTo(one.id);
      // A later request supersedes the earlier one.
      accounts.switchTo(one.id);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(BEFORE_SWITCH_BOUND_MS - 1);
      });
      expect(accounts.active).toEqual(two);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(accounts.active).toEqual(one);
    } finally {
      vi.useRealTimers();
    }
  } finally {
    stop();
    stopFailing();
  }
  handler.mockClear();
  await act(() => accounts.switchTo(two.id));
  expect(handler).not.toHaveBeenCalled();
  expect(accounts.active).toEqual(two);
});

// The notice went with the other account's toasts when that account signed out.
it("keeps a notice about unfinished work when that account then signs out", async () => {
  await mount(h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }));
  await act(async () => {});
  await act(() => accounts.switchTo(one.id));
  const stop = onBeforeSwitch(
    async () => false,
    () => "unfinished",
  );
  try {
    await act(async () => {
      accounts.switchTo(two.id);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(accounts.active).toEqual(two);
    notices.dismiss.mockClear();
    notices.shown.mockReturnValue([{ id: "unfinished" }, { id: "undo" }]);
    await act(() => accounts.signOut(two.id));
    expect(notices.dismiss).toHaveBeenCalledWith("undo");
    expect(notices.dismiss).not.toHaveBeenCalledWith("unfinished");
  } finally {
    stop();
    notices.shown.mockReturnValue([]);
    notices.dismiss.mockReset();
  }
});

it("tells the person, after switching, about before-switch work that did not finish", async () => {
  await mount(h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }));
  await act(() => accounts.switchTo(one.id));
  const order: string[] = [];
  notices.dismiss.mockImplementation(() => order.push("dismiss"));
  const stuck = vi.fn();
  const declined = vi.fn();
  const finished = vi.fn();
  const failed = vi.fn();
  const stops = [
    onBeforeSwitch(
      () => new Promise<void>(() => {}),
      () => {
        order.push("stuck");
        stuck();
      },
    ),
    onBeforeSwitch(async () => false, declined),
    onBeforeSwitch(async () => true, finished),
    onBeforeSwitch(() => {
      throw new Error("cannot commit");
    }, failed),
    // A handler with no notice is never reported.
    onBeforeSwitch(async () => false),
  ];
  vi.useFakeTimers();
  try {
    accounts.switchTo(two.id);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BEFORE_SWITCH_BOUND_MS);
    });
    expect(accounts.active).toEqual(two);
    // Raised after the switch dismissed the old account's toasts, so it stays visible.
    expect(order).toEqual(["dismiss", "stuck"]);
    expect(declined).toHaveBeenCalledOnce();
    expect(failed).toHaveBeenCalledOnce();
    expect(finished).not.toHaveBeenCalled();
    // A superseded switch reports nothing; the switch that replaces it reports once.
    stuck.mockClear();
    accounts.switchTo(one.id);
    accounts.switchTo(one.id);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BEFORE_SWITCH_BOUND_MS);
    });
    expect(accounts.active).toEqual(one);
    expect(stuck).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
    for (const stop of stops) stop();
    notices.dismiss.mockReset();
  }
});

it.each([
  ["signOut", [one], "2 unsent Chat messages are"],
  ["signOutAll", [one, two], "4 unsent Chat messages are"],
] as const)("keeps unsent Chat text at %s, says how much waits, and discards it on request (review M2)", async (action, removed, phrase) => {
  chat.count.mockResolvedValue(2);
  await mount(h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }));
  await act(() => accounts[action]());
  expect(chat.count.mock.calls).toEqual(removed.map((account) => [account, undefined, false]));
  expect(chat.discard).not.toHaveBeenCalled();
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(
    `${phrase} still waiting on this device. They will be back in Chat when you sign in again.`,
    expect.objectContaining({ action: expect.objectContaining({ label: "Discard" }) }),
  );
  const discard = notices.toast.mock.calls[0]?.[1]?.action?.onClick as () => void;
  discard();
  expect(chat.discard.mock.calls).toEqual(removed.map((account) => [account, undefined, true]));
});

it.each([
  ["signOut", [one]],
  ["signOutAll", [one, two]],
] as const)("finishes %s while Chat's unsent count is still pending, then shows the notice", async (action, removed) => {
  // Counting Chat's queue waits on IndexedDB: sign-out and the cache purge never wait on it.
  const releases: ((count: number) => void)[] = [];
  chat.count.mockImplementation(
    () =>
      new Promise<number>((resolve) => {
        releases.push(resolve);
      }),
  );
  const backends = [backend(one), backend(two)];
  await mount(h(AccountsProvider, { backends, children: h(Probe) }));
  await act(() => accounts[action]());
  for (const [index, account] of removed.entries()) {
    expect(backends[index]?.signOut).toHaveBeenCalledWith(account);
    expect(nativeCache.purge).toHaveBeenCalledWith(account.webId);
  }
  expect(notices.toast).not.toHaveBeenCalled();
  expect(releases).toHaveLength(removed.length);
  await act(async () => {
    for (const release of releases) release(1);
  });
  const phrase = removed.length > 1 ? "2 unsent Chat messages are" : "1 unsent Chat message is";
  const pronoun = removed.length > 1 ? "They" : "It";
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(
    `${phrase} still waiting on this device. ${pronoun} will be back in Chat when you sign in again.`,
    expect.anything(),
  );
});

it("counts one unsent Chat message alongside a note in one notice (review M2)", async () => {
  chat.count.mockResolvedValue(1);
  localStorage.setItem(notesQueueKey(one, "a"), "{}");
  await mount(h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }));
  await act(() => accounts.signOut(one.id));
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(
    "1 note you made offline and 1 unsent Chat message are still waiting on this device. They will be saved, or be back in Chat, when you sign in again.",
    expect.anything(),
  );
  notices.toast.mockClear();
  chat.count.mockResolvedValue(1);
  await act(() => accounts.signOut(two.id));
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(
    "1 unsent Chat message is still waiting on this device. It will be back in Chat when you sign in again.",
    expect.anything(),
  );
});

it("keeps and counts the Chat text of an account whose grant expired (review M2)", async () => {
  chat.count.mockResolvedValue(3);
  localStorage.setItem("suite.accounts.v1", JSON.stringify({ activeId: two.id, accounts: [two] }));
  const extension = removable(two);
  await mount(h(AccountsProvider, { backends: [extension.session], children: h(Probe) }));
  await act(async () => extension.expire());
  await vi.waitFor(() =>
    expect(notices.toast).toHaveBeenCalledWith(
      "3 unsent Chat messages are still waiting on this device. They will be back in Chat when you sign in again.",
      expect.anything(),
    ),
  );
  expect(chat.count).toHaveBeenCalledExactlyOnceWith(two, undefined, false);
  expect(chat.discard).not.toHaveBeenCalled();
});

it("counts a same-WebID account's Chat text when its storage differs (review L1)", async () => {
  chat.count.mockResolvedValue(1);
  // The same person on another storage: notes and caches stay, its own Chat queue does not.
  const elsewhere: SuiteAccount = {
    ...one,
    id: `extension:${one.webId}`,
    kind: "extension",
    storageUrl: "https://example.org/elsewhere/",
  };
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: one.id, accounts: [one, elsewhere] }),
  );
  localStorage.setItem(notesQueueKey(one, "a"), "{}");
  await mount(
    h(AccountsProvider, {
      backends: [backend(one), removable(elsewhere).session],
      children: h(Probe),
    }),
  );
  // The WebID's drafts belong to the account that stays: never counted for this one (F1).
  chat.local.mockReturnValue(5);
  await act(() => accounts.signOut(elsewhere.id));
  expect(chat.count).toHaveBeenCalledExactlyOnceWith(elsewhere, undefined, false);
  expect(chat.local).not.toHaveBeenCalled();
  // Only Chat is counted: the WebID's notes are still sent by the remaining account.
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(
    "1 unsent Chat message is still waiting on this device. It will be back in Chat when you sign in again.",
    expect.anything(),
  );
  // Its Discard leaves the WebID's drafts to the account that stays.
  const discardLeft = notices.toast.mock.calls[0]?.[1]?.action?.onClick as () => void;
  discardLeft();
  expect(chat.discard).toHaveBeenCalledExactlyOnceWith(elsewhere, undefined, false);
  chat.local.mockReturnValue(0);
  // Signing in on that storage again takes back the notice covering its Chat text and notes.
  notices.toast.mockClear();
  notices.toast.mockImplementation(() => "notice-all");
  await act(() => accounts.signOutAll());
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(
    "1 note you made offline and 1 unsent Chat message are still waiting on this device. They will be saved, or be back in Chat, when you sign in again.",
    expect.anything(),
  );
  notices.toast.mockClear();
  await act(async () => {
    await accounts.signIn({ webId: one.webId });
  });
  expect(notices.dismiss).toHaveBeenCalledExactlyOnceWith("notice-all");
  expect(notices.toast).not.toHaveBeenCalled();
  notices.toast.mockReset();
});

it("counts a WebID's Chat drafts once, and never while another account of it is listed (review F1)", async () => {
  const elsewhere: SuiteAccount = {
    ...one,
    id: `extension:${one.webId}`,
    kind: "extension",
    storageUrl: "https://example.org/elsewhere/",
  };
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: one.id, accounts: [one, elsewhere] }),
  );
  chat.count.mockResolvedValue(1);
  chat.local.mockReturnValue(2);
  notices.toast.mockImplementation(() => "notice-all");
  const solid = backend(one);
  await mount(
    h(AccountsProvider, {
      backends: [solid, removable(elsewhere).session],
      children: h(Probe),
    }),
  );
  await act(() => accounts.signOutAll());
  // One queue each, plus the WebID's two drafts once.
  expect(chat.local).toHaveBeenCalledExactlyOnceWith(one.webId);
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(
    "4 unsent Chat messages are still waiting on this device. They will be back in Chat when you sign in again.",
    expect.anything(),
  );
  // The other storage signs in again: the notice now covers only this queue, not the drafts.
  notices.toast.mockClear();
  chat.local.mockClear();
  notices.toast.mockImplementation(() => "notice-rest");
  solid.signIn = async () => elsewhere;
  await act(async () => {
    await accounts.signIn({ webId: one.webId });
  });
  expect(notices.dismiss).toHaveBeenCalledExactlyOnceWith("notice-all");
  expect(chat.local).not.toHaveBeenCalled();
  expect(notices.toast).toHaveBeenCalledExactlyOnceWith(
    "1 unsent Chat message is still waiting on this device. It will be back in Chat when you sign in again.",
    expect.anything(),
  );
  const discardLeft = notices.toast.mock.calls[0]?.[1]?.action?.onClick as () => void;
  discardLeft();
  expect(chat.discard).toHaveBeenCalledExactlyOnceWith(one, undefined, false);
  notices.toast.mockReset();
});

it("retires reminders on screen at each session change and clears the tray at sign-out (review F6, F7)", async () => {
  await mount(h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }));
  expect(reminders.retire).toHaveBeenCalled();
  reminders.retire.mockClear();
  await act(() => accounts.switchTo(two.id));
  expect(reminders.retire).toHaveBeenCalled();
  expect(reminders.clearTray).not.toHaveBeenCalled();
  await act(() => accounts.signOut(one.id));
  expect(reminders.clearTray).toHaveBeenCalledExactlyOnceWith(one.id);
  reminders.clearTray.mockClear();
  await act(() => accounts.signOutAll());
  expect(reminders.clearTray).toHaveBeenCalledExactlyOnceWith(two.id);
});

it.each([
  "signOut",
  "signOutAll",
] as const)("reports a failed sign-out notice at %s instead of leaving it unhandled (review L1)", async (action) => {
  const failure = new Error("count failed");
  chat.count.mockRejectedValue(failure);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    await mount(
      h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }),
    );
    await act(() => accounts[action]());
    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        "Couldn't check for unsent changes after sign-out:",
        failure,
      ),
    );
    expect(notices.toast).not.toHaveBeenCalled();
  } finally {
    warn.mockRestore();
  }
});

describe("start-up without an answer from the sign-in provider", () => {
  const three: SuiteAccount = {
    id: "three",
    kind: "solid",
    name: "Kit Moss",
    webId: "https://example.net/three#me",
    storageUrl: "https://example.net/three/",
  };
  type Answer = "live" | "unreachable" | "ended";
  /** A provider per account; `silent` ones do not answer until `answer` says so. */
  function providers(listed: SuiteAccount[], answers: Record<string, Answer | "silent">) {
    const live = new Set<string>();
    let release = Promise.withResolvers<void>();
    const requests = vi.fn<typeof fetch>(async () => new Response("pod"));
    const restoreAll = vi.fn<NonNullable<SessionBackend["restoreAll"]>>(async (onRestored) => {
      await Promise.all(
        listed.map(async (account) => {
          while (answers[account.id] === "silent") await release.promise;
          if (answers[account.id] !== "live") return;
          live.add(account.id);
          onRestored?.({ ...account });
        }),
      );
      return listed.filter(({ id }) => live.has(id)).map((account) => ({ ...account }));
    });
    const solid: SessionBackend = {
      kind: "solid",
      restore: async () => null,
      restoreAll,
      unverified: ({ id }) => !live.has(id) && answers[id] === "unreachable",
      signIn: vi.fn(async () => {
        live.add(one.id);
        return { ...one };
      }),
      signOut: vi.fn(async () => {}),
      fetchFor: ({ id }) => {
        if (!live.has(id)) throw new Error("No credentials were available");
        return requests;
      },
      grantResource: vi.fn(async () => ({ fetch: requests, revoke: async () => {} }) as never),
      onExpired: () => () => {},
    };
    const answer = (id: string, value: Answer) => {
      answers[id] = value;
      release.resolve();
      release = Promise.withResolvers<void>();
    };
    return { solid, restoreAll, requests, answer };
  }
  const list = (...listed: SuiteAccount[]) =>
    localStorage.setItem(
      "suite.accounts.v1",
      JSON.stringify({ activeId: listed[0]?.id, accounts: listed }),
    );
  const start = (...backends: SessionBackend[]) =>
    mount(h(AccountsProvider, { backends, children: h(Probe) }));
  const online = (value: boolean) =>
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(value);
  afterEach(() => vi.restoreAllMocks());

  it("opens what is saved when it starts offline, sends nothing, and checks again when back online", async () => {
    list(one);
    const connection = online(false);
    const p = providers([one], { one: "unreachable" });
    await start(p.solid);
    expect(accounts.status).toBe("ready");
    expect(accounts.unverified).toMatchObject({ checking: false });
    expect(accounts.isSignedInAccount?.(one.id)).toBe(false);
    const kept = accounts.active;
    const version = accounts.sessionVersion;
    expect(accounts.isActiveAccount(one.id, version)).toBe(true);
    const handle = accounts.fetchFor?.(one);
    // Apps treat these as a lost connection: a TypeError caused by fetch's own.
    for (const request of [accounts.fetch(one.storageUrl), handle?.(one.storageUrl)])
      await expect(request).rejects.toMatchObject({
        name: "TypeError",
        cause: { message: "Failed to fetch" },
      });
    await expect(accounts.grantResource?.("https://other.example/")).rejects.toThrow(
      "hasn't been checked",
    );
    expect(p.solid.grantResource).not.toHaveBeenCalled();
    expect(p.requests).not.toHaveBeenCalled();

    p.answer(one.id, "live");
    connection.mockReturnValue(true);
    const focused = vi.fn();
    window.addEventListener("focus", focused);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    window.removeEventListener("focus", focused);
    expect(p.restoreAll).toHaveBeenLastCalledWith(expect.any(Function), { again: true });
    expect(accounts.status).toBe("ready");
    expect(accounts.unverified).toBeUndefined();
    expect(accounts.isSignedInAccount?.(one.id)).toBe(true);
    // Open apps keep their session (and what is being typed), and reload what they show.
    expect(accounts.active).toBe(kept);
    expect(accounts.sessionVersion).toBe(version);
    expect(focused).toHaveBeenCalled();
    expect(await (await handle?.(one.storageUrl))?.text()).toBe("pod");
    await expect(accounts.grantResource?.("https://other.example/")).resolves.toBeDefined();
  });

  it("gives up waiting for a silent provider after its limit, and takes a late answer", async () => {
    vi.useFakeTimers();
    list(one);
    const p = providers([one], { one: "silent" });
    await start(p.solid);
    await act(() => vi.advanceTimersByTimeAsync(RESTORE_BOUND_MS - 1));
    expect(accounts.status).toBe("loading");
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(accounts.status).toBe("ready");
    expect(accounts.unverified).toBeDefined();
    await expect(accounts.fetch(one.storageUrl)).rejects.toThrow("hasn't been checked");
    await act(async () => p.answer(one.id, "live"));
    expect(accounts.unverified).toBeUndefined();
    expect((await accounts.fetch(one.storageUrl)).ok).toBe(true);
  });

  it("retries on request, for no longer than its limit, and by itself while online", async () => {
    vi.useFakeTimers();
    list(one);
    const p = providers([one], { one: "unreachable" });
    await start(p.solid);
    p.answer(one.id, "silent" as Answer);
    let retrying: Promise<void> | undefined;
    await act(async () => {
      retrying = accounts.unverified?.retry();
    });
    expect(accounts.unverified?.checking).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(RESTORE_BOUND_MS));
    await retrying;
    expect(accounts.unverified?.checking).toBe(false);
    await act(async () => p.answer(one.id, "unreachable"));
    expect(accounts.status).toBe("ready");
    const tries = p.restoreAll.mock.calls.length;
    // Offline, the timer waits; online, it checks.
    const connection = online(false);
    await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
    expect(p.restoreAll).toHaveBeenCalledTimes(tries);
    connection.mockReturnValue(true);
    p.answer(one.id, "live");
    await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS));
    expect(p.restoreAll).toHaveBeenCalledTimes(tries + 1);
    expect(accounts.unverified).toBeUndefined();
    await act(() => vi.advanceTimersByTimeAsync(RECHECK_MS * 3));
    expect(p.restoreAll).toHaveBeenCalledTimes(tries + 1);
  });

  it("does not hold up one account for another provider that never answers", async () => {
    list(one, three);
    const p = providers([one, three], { one: "live", three: "silent" });
    await start(p.solid);
    expect(accounts.status).toBe("ready");
    expect(accounts.unverified).toBeUndefined();
    expect((await accounts.fetch(one.storageUrl)).ok).toBe(true);
    const session = accounts.active;
    const version = accounts.sessionVersion;
    expect(accounts.isSignedInAccount?.(three.id)).toBe(false);
    reminders.retire.mockClear();
    await act(async () => p.answer(three.id, "live"));
    expect(accounts.isSignedInAccount?.(three.id)).toBe(true);
    expect(accounts.accounts.map(({ id }) => id)).toEqual([one.id, three.id]);
    expect(accounts.active).toBe(session);
    expect(accounts.sessionVersion).toBe(version);
    expect(reminders.retire).not.toHaveBeenCalled();
  });

  it("asks to sign in again only once the provider says the session ended", async () => {
    vi.useFakeTimers();
    list(one);
    const p = providers([one], { one: "silent" });
    await start(p.solid);
    await act(() => vi.advanceTimersByTimeAsync(RESTORE_BOUND_MS));
    const version = accounts.sessionVersion;
    const handle = accounts.fetchFor?.(one);
    await act(async () => p.answer(one.id, "ended"));
    expect(accounts.status).toBe("expired");
    expect(accounts.unverified).toBeUndefined();
    expect(accounts.isActiveAccount(one.id, version)).toBe(false);
    await expect(handle?.(one.storageUrl)).rejects.toThrow("Sign in to continue");
  });

  it.each([
    "signOut",
    "signOutAll",
  ] as const)("never brings an account back that left by %s while it was being checked", async (action) => {
    vi.useFakeTimers();
    list(one);
    const p = providers([one], { one: "silent" });
    await start(p.solid);
    await act(() => vi.advanceTimersByTimeAsync(RESTORE_BOUND_MS));
    // Sign-out clears IndexedDB, which runs on real timers here.
    vi.useRealTimers();
    await act(() => accounts[action]());
    expect(p.solid.signOut).toHaveBeenCalledOnce();
    await act(async () => p.answer(one.id, "live"));
    expect(accounts.status).toBe("signed-out");
    expect(accounts.accounts).toEqual([]);
    expect(accounts.isSignedInAccount?.(one.id)).toBe(false);
  });

  it("takes a new sign-in for an unchecked account, and a session whose storage moved", async () => {
    list(one, three);
    const p = providers([one, { ...three, storageUrl: "https://moved.example/" }], {
      one: "unreachable",
      three: "unreachable",
    });
    await start(p.solid);
    const version = accounts.sessionVersion ?? 0;
    await act(async () => {
      await accounts.reauth();
    });
    expect(accounts.unverified).toBeUndefined();
    expect(accounts.sessionVersion).toBeGreaterThan(version);
    expect((await accounts.fetch(one.storageUrl)).ok).toBe(true);
    p.answer(three.id, "live");
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(accounts.active?.id).toBe(one.id);
    expect(accounts.accounts.find(({ id }) => id === three.id)?.storageUrl).toBe(
      "https://moved.example/",
    );
  });

  it("removes an extension account that turns out not to be connected after the shell opened", async () => {
    list(two, one);
    vi.useFakeTimers();
    const p = providers([one], { one: "live" });
    const connection = Promise.withResolvers<null>();
    const extension: SessionBackend = {
      ...backend(two),
      whenExpired: "remove",
      restore: () => connection.promise,
    };
    await start(p.solid, extension);
    expect(accounts.status).toBe("loading");
    await act(() => vi.advanceTimersByTimeAsync(RESTORE_BOUND_MS));
    expect(accounts.active?.id).toBe(two.id);
    expect(accounts.unverified).toBeDefined();
    vi.useRealTimers();
    await act(async () => connection.resolve(null));
    expect(accounts.accounts.map(({ id }) => id)).toEqual([one.id]);
    expect(accounts.active?.id).toBe(one.id);
    expect(accounts.status).toBe("ready");
    expect(accounts.unverified).toBeUndefined();
    expect(extension.signOut).not.toHaveBeenCalled();
    expect(localStorage.getItem("suite.recent.v1.two")).toBeNull();
  });

  it("says what still works, offers a retry, and never says that the session ended", async () => {
    list(one);
    const connection = online(false);
    const p = providers([one], { one: "unreachable" });
    const page = await mount(
      h(AccountsProvider, {
        backends: [p.solid],
        // Apps nest a guard inside the shell's: one notice only.
        children: h(SessionGuard, null, h(SessionGuard, null, h("p", null, "Saved notes"))),
      }),
    );
    const text = () => document.body.textContent ?? "";
    const button = (name: string) =>
      [...document.querySelectorAll("button")].find((item) => item.textContent === name);
    expect(document.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(text()).toContain("Saved notes");
    expect(text()).toContain("You're offline");
    expect(text()).not.toContain("session ended");
    expect(document.querySelector("[inert]")).toBeNull();
    expect(button("Sign in again")).toBeUndefined();

    connection.mockReturnValue(true);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    expect(text()).toContain("We couldn't reach your sign-in provider for Avery Reed.");
    vi.mocked(p.solid.signIn).mockRejectedValueOnce(new Error("The provider is not available."));
    await act(async () => button("Sign in again")?.click());
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      "The provider is not available.",
    );
    // The notice promises no more than an app can keep without a checked sign-in.
    expect(text()).toContain("Some changes can't be made until your sign-in is checked.");
    p.answer(one.id, "live");
    await act(async () => button("Try again")?.click());
    expect(document.querySelector('[role="status"]')).toBeNull();
    expect(text()).toContain("Saved notes");
    await page.unmount();
  });

  it("can hide the notice", async () => {
    list(one);
    const p = providers([one], { one: "unreachable" });
    await mount(h(AccountsProvider, { backends: [p.solid], children: h(SessionGuard, null) }));
    await act(async () =>
      [...document.querySelectorAll("button")].find((item) => item.textContent === "Hide")?.click(),
    );
    expect(document.querySelector('[role="status"]')).toBeNull();
  });

  it("ends an account as soon as its grant is refused, before and after the shell opens", async () => {
    vi.useFakeTimers();
    list(one, three);
    const p = providers([one, three], { one: "silent", three: "silent" });
    let refuse: (id: string) => void = () => {};
    p.solid.onExpired = (cb) => {
      refuse = cb;
      return () => {};
    };
    await start(p.solid);
    await act(async () => refuse(three.id));
    await act(() => vi.advanceTimersByTimeAsync(RESTORE_BOUND_MS));
    expect(accounts.unverified).toBeDefined();
    const version = accounts.sessionVersion;
    await act(async () => refuse(one.id));
    expect(accounts.status).toBe("expired");
    expect(accounts.unverified).toBeUndefined();
    expect(accounts.sessionVersion).not.toBe(version);
    await act(async () => accounts.switchTo(three.id));
    expect(accounts.status).toBe("expired");
  });
});

describe("a recorded sign-out", () => {
  const three: SuiteAccount = { ...one, id: "three", webId: "https://example.net/three#me" };
  function recorded(...listed: SuiteAccount[]) {
    const landing: ((account: SuiteAccount) => void)[] = [];
    const solid = {
      ...backend(one),
      restoreAll: vi.fn(async (onRestored?: (account: SuiteAccount) => void) => {
        if (onRestored) landing.push(onRestored);
        return listed;
      }),
      signIn: vi.fn(async () => one),
      signOut: vi.fn<SessionBackend["signOut"]>(async () => {}),
      signedOutElsewhere: vi.fn(),
    } satisfies SessionBackend;
    localStorage.setItem(
      "suite.accounts.v1",
      JSON.stringify({ activeId: listed[0]?.id, accounts: listed }),
    );
    return { solid, land: (account: SuiteAccount) => landing.at(-1)?.(account) };
  }
  const start = (solid: SessionBackend) =>
    mount(h(AccountsProvider, { backends: [solid], children: h(Probe) }));
  const marked = () => signedOutAccounts().map(({ id }) => id);
  /** What this tab hears when another one signs `account` out. */
  const elsewhere = (account: SuiteAccount, key: string | null = SIGNED_OUT_KEY) => {
    markSignedOut([account], true);
    window.dispatchEvent(
      Object.assign(new Event("storage"), {
        key,
        newValue: localStorage.getItem(SIGNED_OUT_KEY),
      }),
    );
  };

  it.each([
    "signOut",
    "signOutAll",
  ] as const)("is written by %s before any wait, and removed once the session has ended", async (action) => {
    const { solid } = recorded(one);
    await start(solid);
    const cleanup = Promise.withResolvers<void>();
    const stop = onBeforeSignOut(() => cleanup.promise);
    let leaving = Promise.resolve();
    try {
      await act(async () => {
        leaving = accounts[action]();
        expect(marked()).toEqual([one.id]);
      });
      expect(solid.signOut).not.toHaveBeenCalled();
      cleanup.resolve();
      await act(() => leaving);
      expect(solid.signOut).toHaveBeenCalledExactlyOnceWith(one);
      expect(localStorage.getItem(SIGNED_OUT_KEY)).toBeNull();
    } finally {
      stop();
    }
  });

  // This tab once stored the list it still read, moments after the other tab had taken the account
  // off it: the account was listed again, and Discard kept the unsaved work it was pressed for.
  it("is heard here without writing the list that the tab signing out is changing", async () => {
    const { solid } = recorded(one, three);
    await start(solid);
    const list = localStorage.getItem("suite.accounts.v1");
    const write = vi.spyOn(localStorage, "setItem");
    try {
      await act(async () => elsewhere(one));
      expect(accounts.accounts.map(({ id }) => id)).toEqual([three.id]);
      expect(accounts.active?.id).toBe(three.id);
      expect(write.mock.calls.filter(([key]) => key === "suite.accounts.v1")).toEqual([]);
      expect(localStorage.getItem("suite.accounts.v1")).toBe(list);
    } finally {
      write.mockRestore();
    }
    // The other tab finishes; signing in here again is an ordinary sign-in.
    localStorage.setItem(
      "suite.accounts.v1",
      JSON.stringify({ activeId: three.id, accounts: [three] }),
    );
    markSignedOut([one], false);
    await act(async () => void (await accounts.signIn({ webId: one.webId })));
    expect(accounts.active?.id).toBe(one.id);
    expect(localStorage.getItem("suite.accounts.v1")).toContain(one.id);
  });

  it("is not undone by this tab storing something else before the other has finished", async () => {
    const { solid } = recorded(one, two, three);
    await start(solid);
    await act(async () => elsewhere(one));
    // What this tab reads of the stored list still names the account.
    expect(localStorage.getItem("suite.accounts.v1")).toContain(`"${one.id}"`);
    await act(async () => accounts.switchTo(two.id));
    const stored = JSON.parse(localStorage.getItem("suite.accounts.v1") ?? "") as {
      accounts: SuiteAccount[];
    };
    expect(stored.accounts.map(({ id }) => id).sort()).toEqual([three.id, two.id].sort());
  });

  it("is kept when ending the session fails, and is finished on the next start", async () => {
    const { solid, land } = recorded(one, three);
    solid.signOut.mockRejectedValueOnce(new Error("storage unavailable"));
    const page = await start(solid);
    await act(() => expect(accounts.signOut(one.id)).rejects.toThrow("storage unavailable"));
    expect(marked()).toEqual([one.id]);
    await page.unmount();

    // The tab closed before the account list was written, and the session is still stored.
    localStorage.setItem(
      "suite.accounts.v1",
      JSON.stringify({ activeId: one.id, accounts: [one, three] }),
    );
    localStorage.setItem("suite.recent.v1.one", "[]");
    const ending = Promise.withResolvers<void>();
    solid.signOut.mockClear();
    solid.signOut.mockReturnValue(ending.promise);
    await start(solid);
    expect(accounts.accounts.map(({ id }) => id)).toEqual([three.id]);
    expect(accounts.active?.id).toBe(three.id);
    expect(localStorage.getItem("suite.recent.v1.one")).toBeNull();
    expect(solid.signOut).toHaveBeenCalledExactlyOnceWith(one);
    await expect(accounts.signIn({ webId: one.webId })).rejects.toThrow("in progress");
    await act(async () => ending.resolve());
    expect(marked()).toEqual([]);
    await act(async () => land(one));
    expect(accounts.accounts.map(({ id }) => id)).toEqual([three.id]);
    // Signing in again is an ordinary sign-in.
    await act(async () => void (await accounts.signIn({ webId: one.webId })));
    expect(accounts.active?.id).toBe(one.id);
  });

  it("stays recorded when the next start cannot finish it either", async () => {
    const { solid } = recorded(three);
    markSignedOut([one], true);
    solid.signOut.mockRejectedValue(new Error("storage unavailable"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await start(solid);
    expect(warn).toHaveBeenCalledWith("Couldn't finish an earlier sign-out:", expect.any(Error));
    expect(marked()).toEqual([one.id]);
    warn.mockRestore();
    // A new sign-in of the account replaces the record.
    await act(async () => void (await accounts.signIn({ webId: one.webId })));
    expect(marked()).toEqual([]);
  });

  it("still clears the account's copies when something else was signed in before the shell opened", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { solid } = recorded(three);
    markSignedOut([one], true);
    solid.restoreAll.mockImplementation(() => new Promise(() => {}));
    solid.signIn.mockResolvedValue(three);
    await start(solid);
    await act(async () => void (await accounts.signIn({ webId: three.webId })));
    expect(localStorage.getItem("suite.recent.v1.one")).toBe("[]");
    await act(() => vi.advanceTimersByTimeAsync(RESTORE_BOUND_MS));
    expect(localStorage.getItem("suite.recent.v1.one")).toBeNull();
    expect(accounts.active?.id).toBe(three.id);
  });

  it("takes effect at once in the other tabs, for checked and unchecked accounts", async () => {
    const { solid } = recorded(one, three);
    await start(solid);
    await act(async () => elsewhere(three, "suite.accounts.v1"));
    expect(accounts.accounts).toHaveLength(2);
    // The other tab closed its documents and took the account off the stored list.
    localStorage.setItem("suite.accounts.v1", JSON.stringify({ activeId: null, accounts: [] }));
    await act(async () => elsewhere(one));
    expect(accounts.accounts).toEqual([]);
    expect(accounts.status).toBe("signed-out");
    expect(solid.signedOutElsewhere.mock.calls.map(([account]) => account.id)).toEqual([
      one.id,
      three.id,
    ]);
    // The tab that signed out ends the session at the provider, not this one.
    expect(solid.signOut).not.toHaveBeenCalled();
    expect(localStorage.getItem("suite.recent.v1.one")).toBeNull();
    expect(() => accounts.fetchFor?.(one)).toThrow("Sign in to continue");
    // Hearing it again changes nothing.
    await act(async () => elsewhere(one));
    expect(solid.signedOutElsewhere).toHaveBeenCalledTimes(2);
  });

  /** Web Locks for one test, as several tabs of a browser share them. */
  function sharedLocks() {
    const tails = new Map<string, Promise<unknown>>();
    const request = vi.fn((name: string, work: () => unknown) => {
      const turn = (tails.get(name) ?? Promise.resolve()).then(work);
      tails.set(
        name,
        turn.catch(() => {}),
      );
      return turn;
    });
    Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
    return { request, stop: () => Reflect.deleteProperty(navigator, "locks") };
  }

  it("waits for the tab that signs out before it cleans up, or finishes that sign-out", async () => {
    const locks = sharedLocks();
    try {
      const { solid } = recorded(one, three);
      const page = await start(solid);
      const closed = Promise.withResolvers<void>();
      void locks.request(`suite-sign-out:${one.id}`, () => closed.promise);
      localStorage.setItem("suite.recent.v1.one", "[]");
      await act(async () => elsewhere(one));
      // Off the screen at once; what the other tab still saves is left alone.
      expect(accounts.accounts.map(({ id }) => id)).toEqual([three.id]);
      expect(localStorage.getItem("suite.recent.v1.one")).toBe("[]");
      await page.unmount();
      // A tab opened meanwhile doesn't end the session either.
      await start(solid);
      expect(accounts.accounts.map(({ id }) => id)).toEqual([three.id]);
      expect(solid.signOut).not.toHaveBeenCalled();
      await act(async () => closed.resolve());
      expect(solid.signOut).toHaveBeenCalledExactlyOnceWith(one);
      expect(marked()).toEqual([]);
    } finally {
      locks.stop();
    }
  });

  it("closes only the old tab's documents before waiting on the sign-out lock, even if the account comes back", async () => {
    const locks = sharedLocks();
    const { solid } = recorded(one, three);
    const release = Promise.withResolvers<void>();
    const closeOld = vi.fn(async () => {});
    const closeOther = vi.fn(async () => {});
    const closeNew = vi.fn(async () => {});
    const unregister: (() => void)[] = [];
    try {
      await start(solid);
      void locks.request(`suite-sign-out:${one.id}`, () => release.promise);
      unregister.push(
        registerOpenCopy(one.webId, closeOld),
        registerOpenCopy(three.webId, closeOther),
      );
      await act(async () => elsewhere(one));
      expect(closeOld).toHaveBeenCalledOnce();
      expect(closeOther).not.toHaveBeenCalled();
      // A sign-in completed while this page was waiting. These are not the copies
      // that were open when we heard about the sign-out.
      unregister.push(registerOpenCopy(one.webId, closeNew));
      localStorage.setItem(
        "suite.accounts.v1",
        JSON.stringify({ accounts: [one, three], activeId: one.id }),
      );
      localStorage.setItem("suite.recent.v1.one", "[]");
      await act(async () => {
        release.resolve();
        await locks.request(`suite-sign-out:${one.id}`, () => {});
      });
      expect(closeNew).not.toHaveBeenCalled();
      expect(closeOld).toHaveBeenCalledOnce();
      expect(localStorage.getItem("suite.recent.v1.one")).toBe("[]");
    } finally {
      release.resolve();
      for (const stop of unregister) stop();
      locks.stop();
    }
  });

  it("tells other tabs when its documents are closed", async () => {
    const locks = sharedLocks();
    const { solid } = recorded(one);
    await start(solid);
    const saving = Promise.withResolvers<void>();
    const stop = registerOpenCopy(one.webId, () => saving.promise);
    const heard = vi.fn();
    try {
      let leaving = Promise.resolve();
      await act(async () => {
        leaving = accounts.signOut(one.id);
        void locks.request(`suite-sign-out:${one.id}`, () => heard(storedIds()));
      });
      expect(marked()).toEqual([one.id]);
      expect(heard).not.toHaveBeenCalled();
      // Signing in now would undo the record while the sign-out goes on.
      await expect(accounts.signIn({ webId: one.webId })).rejects.toThrow("in progress");
      expect(marked()).toEqual([one.id]);
      saving.resolve();
      await act(() => leaving);
      expect(heard).toHaveBeenCalledExactlyOnceWith([]);
    } finally {
      stop();
      locks.stop();
    }
  });

  it("leaves a sign-in made in another tab, while documents closed here, as it is", async () => {
    const { solid } = recorded(one, three);
    await start(solid);
    const saving = Promise.withResolvers<void>();
    const stop = registerOpenCopy(one.webId, () => saving.promise);
    try {
      let leaving = Promise.resolve();
      await act(async () => {
        leaving = accounts.signOut(one.id);
      });
      markSignedOut([one], false);
      saving.resolve();
      await act(() => leaving);
      expect(accounts.accounts.map(({ id }) => id)).toEqual([three.id]);
      expect(solid.signOut).not.toHaveBeenCalled();
      expect(solid.signedOutElsewhere).toHaveBeenCalledExactlyOnceWith(one);
      expect(storedIds().sort()).toEqual([one.id, three.id]);
    } finally {
      stop();
    }
  });

  it("keeps a newer sign-in in the stored list when it hears of the sign-out late", async () => {
    const { solid } = recorded(one, three);
    await start(solid);
    const newValue = JSON.stringify({ activeId: null, accounts: [one] });
    localStorage.setItem("suite.recent.v1.one", "[]");
    await act(async () => {
      window.dispatchEvent(Object.assign(new Event("storage"), { key: SIGNED_OUT_KEY, newValue }));
    });
    expect(accounts.accounts.map(({ id }) => id)).toEqual([three.id]);
    expect(storedIds().sort()).toEqual([one.id, three.id]);
    expect(localStorage.getItem("suite.recent.v1.one")).toBe("[]");
  });

  it("removes an unchecked account in the other tabs, and leaves the rest alone", async () => {
    const { solid, land } = recorded(one, three);
    solid.restoreAll.mockImplementation(async (onRestored) => {
      onRestored?.(three);
      return [three];
    });
    const unverified = vi.fn(({ id }: SuiteAccount) => id === one.id);
    await start({ ...solid, unverified });
    expect(accounts.unverified).toBeDefined();
    await act(async () => elsewhere(one));
    expect(accounts.unverified).toBeUndefined();
    expect(accounts.active?.id).toBe(three.id);
    expect(accounts.isSignedInAccount?.(three.id)).toBe(true);
    await act(async () => land(one));
    expect(accounts.accounts.map(({ id }) => id)).toEqual([three.id]);
  });

  it("does not end a newer sign-in, made in another tab after that sign-out finished", async () => {
    const { solid } = recorded(one, three);
    const landing: ((account: SuiteAccount) => void)[] = [];
    solid.restoreAll.mockImplementation(async (onRestored) => {
      if (onRestored) landing.push(onRestored);
      onRestored?.(three);
      return [three];
    });
    const discard = vi.fn();
    await start({ ...solid, unverified: ({ id }: SuiteAccount) => id === one.id, discard });
    await act(async () => elsewhere(one));
    // While the record stands, a session that turns up late is let go of.
    await act(async () => landing.at(-1)?.(one));
    expect(discard).toHaveBeenCalledExactlyOnceWith(one);
    markSignedOut([one], false);
    await act(async () => landing.at(-1)?.(one));
    expect(discard).toHaveBeenCalledOnce();
    expect(accounts.accounts.map(({ id }) => id).sort()).toEqual([one.id, three.id].sort());
  });

  it("does not end a newer sign-in after finishing an earlier sign-out as it opened", async () => {
    const { solid } = recorded(one, three);
    markSignedOut([one], true);
    const landing: ((account: SuiteAccount) => void)[] = [];
    solid.restoreAll.mockImplementation(async (onRestored) => {
      if (onRestored) landing.push(onRestored);
      return [];
    });
    const discard = vi.fn();
    await start({ ...solid, unverified: ({ id }: SuiteAccount) => id === three.id, discard });
    expect(solid.signOut).toHaveBeenCalledExactlyOnceWith(one);
    expect(marked()).toEqual([]);
    // What a check begun before then still finds is the session that ended.
    await act(async () => landing[0]?.(one));
    expect(discard).toHaveBeenCalledExactlyOnceWith(one);
    expect(accounts.accounts.map(({ id }) => id)).toEqual([three.id]);
    // The person signed in again in another tab; this one checks the account it still waits for.
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(landing).toHaveLength(2);
    await act(async () => landing[1]?.(one));
    expect(discard).toHaveBeenCalledOnce();
    expect(accounts.accounts.map(({ id }) => id).sort()).toEqual([one.id, three.id].sort());
  });

  it("does not end a newer sign-in after another tab finished the sign-out this one could not", async () => {
    const { solid } = recorded(one, three);
    markSignedOut([one], true);
    solid.signOut.mockRejectedValue(new Error("storage unavailable"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const landing: ((account: SuiteAccount) => void)[] = [];
    solid.restoreAll.mockImplementation(async (onRestored) => {
      if (onRestored) landing.push(onRestored);
      return [];
    });
    const discard = vi.fn();
    await start({ ...solid, unverified: ({ id }: SuiteAccount) => id === three.id, discard });
    expect(marked()).toEqual([one.id]);
    const heard = () =>
      window.dispatchEvent(
        Object.assign(new Event("storage"), {
          key: SIGNED_OUT_KEY,
          newValue: localStorage.getItem(SIGNED_OUT_KEY),
        }),
      );
    // While the record stands, nothing has finished.
    await act(async () => void heard());
    markSignedOut([one], false);
    await act(async () => void heard());
    // What a check begun before then still finds is the session that ended.
    await act(async () => landing[0]?.(one));
    expect(discard).toHaveBeenCalledExactlyOnceWith(one);
    // The person signed in again in the other tab. This tab's next check finds that session, also
    // when the record changes once more while the check runs.
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(landing).toHaveLength(2);
    await act(async () => void heard());
    await act(async () => landing[1]?.(one));
    expect(discard).toHaveBeenCalledOnce();
    expect(accounts.accounts.map(({ id }) => id).sort()).toEqual([one.id, three.id].sort());
    warn.mockRestore();
  });

  it("is heard while the shell is still opening", async () => {
    const { solid } = recorded(one, three);
    const answer = Promise.withResolvers<void>();
    solid.restoreAll.mockImplementation(async (onRestored) => {
      onRestored?.(three);
      await answer.promise;
      return [one, three];
    });
    await start(solid);
    expect(accounts.status).toBe("loading");
    await act(async () => elsewhere(three));
    await act(async () => answer.resolve());
    expect(accounts.accounts.map(({ id }) => id)).toEqual([one.id]);
    expect(accounts.isSignedInAccount?.(three.id)).toBe(false);
    expect(solid.signedOutElsewhere).toHaveBeenCalledExactlyOnceWith(three);
  });

  it("does not keep the session for cleanup that never finishes", async () => {
    const { solid } = recorded(one);
    await start(solid);
    const later = globalThis.setTimeout;
    // Only the limit itself is shortened: IndexedDB needs its own timers.
    const limit = vi
      .spyOn(globalThis, "setTimeout")
      .mockImplementation(((run: () => void, ms?: number) =>
        later(run, ms === SIGN_OUT_CLEANUP_BOUND_MS ? 0 : ms)) as typeof setTimeout);
    const stop = onBeforeSignOut(() => new Promise(() => {}));
    try {
      await act(() => expect(accounts.signOut()).rejects.toThrow("did not finish in time"));
      expect(solid.signOut).toHaveBeenCalledOnce();
      expect(accounts.status).toBe("signed-out");
    } finally {
      limit.mockRestore();
      stop();
    }
  });

  it("does without a record where browser storage is blocked, and ignores a malformed one", () => {
    localStorage.setItem(SIGNED_OUT_KEY, "not JSON");
    expect(signedOutAccounts()).toEqual([]);
    markSignedOut([], true);
    expect(localStorage.getItem(SIGNED_OUT_KEY)).toBe("not JSON");
    const storage = localStorage;
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("blocked");
      },
    });
    try {
      expect(signedOutAccounts()).toEqual([]);
      expect(() => markSignedOut([one], true)).not.toThrow();
    } finally {
      vi.stubGlobal("localStorage", storage);
    }
  });
});

/** The stored list as another tab leaves it, and the event this tab then gets. */
async function otherTabStores(value: { activeId: string | null; accounts: SuiteAccount[] }) {
  localStorage.setItem("suite.accounts.v1", JSON.stringify(value));
  await act(async () => {
    window.dispatchEvent(Object.assign(new Event("storage"), { key: "suite.accounts.v1" }));
  });
}
const storedIds = () =>
  JSON.parse(localStorage.getItem("suite.accounts.v1") ?? "{}").accounts.map(
    ({ id }: SuiteAccount) => id,
  );
const three: SuiteAccount = {
  id: "three",
  kind: "solid",
  name: "Sam Hill",
  webId: "https://example.net/three#me",
  storageUrl: "https://example.net/three/",
};

describe("accounts shared between tabs", () => {
  it("reports the account that signed out without referring to tabs in the phone app", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
    try {
      await mount(
        h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }),
      );
      await otherTabStores({ activeId: "two", accounts: [two] });
      expect(notices.toast).toHaveBeenCalledWith("Avery Reed was signed out.");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("drops an account signed out in another tab, says so, and never stores it again", async () => {
    const live = backend(one);
    await mount(h(AccountsProvider, { backends: [live, backend(two)], children: h(Probe) }));
    localStorage.setItem("suite.recentSearches.v1.one", "[]");
    await otherTabStores({ activeId: "two", accounts: [two] });
    expect(accounts.accounts.map(({ id }) => id)).toEqual(["two"]);
    expect(accounts.active?.id).toBe("two");
    expect(() => accounts.fetchFor?.(one)).toThrow("Sign in to continue");
    expect(localStorage.getItem("suite.recentSearches.v1.one")).toBeNull();
    expect(notices.toast).toHaveBeenCalledWith("Avery Reed was signed out in another tab.");
    // The other tab ends the session; this one only lets go of it.
    expect(live.signOut).not.toHaveBeenCalled();
    await act(() => accounts.switchTo("two"));
    expect(storedIds()).toEqual(["two"]);
  });

  it("does not write back an account whose removal it has not been told of yet", async () => {
    await mount(
      h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }),
    );
    localStorage.setItem("suite.accounts.v1", JSON.stringify({ activeId: null, accounts: [] }));
    await act(() => accounts.switchTo("two"));
    expect(accounts.accounts).toEqual([]);
    expect(accounts.status).toBe("signed-out");
    expect(storedIds()).toEqual([]);
  });

  it("keeps its own active account when another tab adds or picks one", async () => {
    await mount(
      h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }),
    );
    await otherTabStores({ activeId: "three", accounts: [one, two, three] });
    expect(accounts.active?.id).toBe("one");
    expect(accounts.accounts.map(({ id }) => id).sort()).toEqual(["one", "two"]);
    // A later change here keeps the account that this tab does not list.
    await act(() => accounts.switchTo("two"));
    expect(storedIds().sort()).toEqual(["one", "three", "two"]);
    await act(() => accounts.signOut("two"));
    expect(storedIds().sort()).toEqual(["one", "three"]);
  });

  it("keeps both accounts when two tabs sign in at the same moment", async () => {
    localStorage.clear();
    const signingIn = { ...backend(one), restore: async () => null };
    await mount(h(AccountsProvider, { backends: [signingIn], children: h(Probe) }));
    await act(async () => {
      await accounts.signIn({ webId: one.webId });
    });
    // The other tab read the list before this sign-in was stored, and wrote last.
    await otherTabStores({ activeId: "three", accounts: [three] });
    expect(accounts.active?.id).toBe("one");
    expect(accounts.status).toBe("ready");
    expect(storedIds().sort()).toEqual(["one", "three"]);
  });
});

it("signs out of accounts other tabs added and of stored sign-ins no list names", async () => {
  const live = backend(one);
  live.storedAccounts = async () => [one, three];
  const added = { ...three, id: "added", webId: "https://example.net/added#me" };
  await mount(h(AccountsProvider, { backends: [live], children: h(Probe) }));
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: "one", accounts: [one, two, added] }),
  );
  await act(() => accounts.signOutAll());
  expect(
    vi
      .mocked(live.signOut)
      .mock.calls.map(([account]) => account.id)
      .sort(),
  ).toEqual(["added", "one", "three"]);
  expect(storedIds()).toEqual([]);
  expect(accounts.status).toBe("signed-out");
});

it("signs out of everything it knows when the stored sign-ins cannot be listed", async () => {
  const live = backend(one);
  live.storedAccounts = async () => {
    throw new Error("Storage is blocked");
  };
  await mount(h(AccountsProvider, { backends: [live], children: h(Probe) }));
  await act(() => accounts.signOutAll());
  expect(live.signOut).toHaveBeenCalled();
  expect(accounts.accounts).toEqual([]);
});

describe("before the first restore finishes", () => {
  async function restoring() {
    localStorage.setItem("suite.accounts.v1", JSON.stringify({ activeId: "one", accounts: [one] }));
    let finish = () => {};
    const slow = backend(one);
    slow.discard = vi.fn();
    slow.restore = () =>
      new Promise((resolve) => {
        finish = () => resolve(one);
      });
    const second = { ...backend(two), restore: async () => null };
    await mount(h(AccountsProvider, { backends: [slow, second], children: h(Probe) }));
    expect(accounts.status).toBe("loading");
    return { slow, second, finish: () => act(async () => finish()) };
  }

  it("lists the restored account beside one that signed in meanwhile", async () => {
    const { slow, second, finish } = await restoring();
    await act(async () => {
      await accounts.signInWith("extension", { webId: two.webId });
    });
    await finish();
    expect(accounts.active?.id).toBe("two");
    expect(accounts.accounts.map(({ id }) => id).sort()).toEqual(["one", "two"]);
    expect(storedIds().sort()).toEqual(["one", "two"]);
    await act(() => accounts.signOutAll());
    expect(slow.signOut).toHaveBeenCalledOnce();
    expect(second.signOut).toHaveBeenCalledOnce();
  });

  it("does not bring back an account that sign-out-all ended meanwhile", async () => {
    const { slow, finish } = await restoring();
    await act(() => accounts.signOutAll());
    await finish();
    expect(slow.signOut).toHaveBeenCalled();
    expect(slow.discard).toHaveBeenCalledWith(one);
    expect(accounts.accounts).toEqual([]);
    expect(storedIds()).toEqual([]);
  });
});

describe("what sign-out leaves on the device", () => {
  const root = `suite.docs.root:${JSON.stringify([one.webId, `${one.storageUrl}docs/a.ttl`])}`;
  const book = `suite.sheets.workbook:${JSON.stringify([one.webId, `${one.storageUrl}sheets/b/`])}`;
  const theirs = `suite.docs.root:${JSON.stringify([two.webId, `${two.storageUrl}docs/a.ttl`])}`;
  /** A mirror as Docs and Sheets keep it; `unsaved` holds an edit nothing confirmed. */
  async function mirror(name: string, unsaved: boolean) {
    const doc = new Doc();
    doc.getText("t").insert(0, "Budget");
    const update = encodeStateAsUpdate(doc);
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("updates", { autoIncrement: true });
        request.result.createObjectStore("custom");
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const transaction = request.result.transaction(["updates", "custom"], "readwrite");
        transaction.objectStore("updates").add(update);
        if (!unsaved)
          transaction.objectStore("custom").put(Uint8Array.from(update).buffer, "confirmed");
        transaction.oncomplete = () => {
          request.result.close();
          resolve();
        };
      };
    });
  }
  const databases = async () => (await indexedDB.databases()).map(({ name }) => name).sort();
  const render = () =>
    mount(h(AccountsProvider, { backends: [backend(one), backend(two)], children: h(Probe) }));
  const notice = () =>
    notices.toast.mock.calls.find(([text]) =>
      String(text).includes("still waiting on this device"),
    );

  it("deletes saved documents and keeps those with unsaved edits, saying so", async () => {
    await mirror(root, false);
    await mirror(book, true);
    await mirror(theirs, false);
    await render();
    await act(() => accounts.signOut("one"));
    expect(await databases()).toEqual([book, theirs].sort());
    await vi.waitFor(() => expect(notice()).toBeDefined());
    expect(notice()?.[0]).toBe(
      "1 spreadsheet with edits that may not be saved is still waiting on this device. It will be there when you sign in again.",
    );
    await act(async () => notice()?.[1].action.onClick());
    await vi.waitFor(async () => expect(await databases()).toEqual([theirs]));
  });

  it("says nothing when every document was saved", async () => {
    await mirror(root, false);
    await render();
    await act(() => accounts.signOutAll());
    expect(await databases()).toEqual([]);
    expect(notices.toast).not.toHaveBeenCalled();
  });

  async function waitingEdit(account: SuiteAccount) {
    const name = `solid-offline-outbox:${editNamespace(account.storageUrl)}:${encodeURIComponent(account.webId)}`;
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onupgradeneeded = () => request.result.createObjectStore("items").put("waiting", 1);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        request.result.close();
        resolve();
      };
    });
    return name;
  }

  it.each([
    "one pod",
    "both pods",
  ])("counts and offers to discard only the changes leaving with %s of one person", async (which) => {
    const elsewhere = { ...two, webId: one.webId };
    localStorage.setItem(
      "suite.accounts.v1",
      JSON.stringify({ activeId: one.id, accounts: [one, elsewhere] }),
    );
    const first = await waitingEdit(one);
    const second = await waitingEdit(elsewhere);
    const otherPerson = await waitingEdit(two);
    await mount(
      h(AccountsProvider, {
        backends: [backend(one), removable(elsewhere).session],
        children: h(Probe),
      }),
    );
    const all = which === "both pods";
    await act(() => (all ? accounts.signOutAll() : accounts.signOut(elsewhere.id)));
    await vi.waitFor(() =>
      expect(notice()?.[0]).toContain(all ? "2 other changes" : "1 other change"),
    );
    expect(await databases()).toEqual([first, second, otherPerson].sort());
    await act(async () => notice()?.[1].action.onClick());
    await vi.waitFor(async () =>
      expect(await databases()).toEqual(all ? [otherPerson] : [first, otherPerson].sort()),
    );
  });

  it.each([
    "signed in again",
    "cannot list",
    "cannot delete",
  ])("keeps the scoped phone queue when Discard cannot proceed (%s)", async (reason) => {
    const name = await waitingEdit(one);
    await render();
    await act(() => accounts.signOut("one"));
    await vi.waitFor(() => expect(notice()).toBeDefined());
    expect(await databases()).toContain(name);
    const list = indexedDB.databases.bind(indexedDB);
    const remove = indexedDB.deleteDatabase.bind(indexedDB);
    const blocked =
      reason === "cannot delete"
        ? vi.spyOn(indexedDB, "deleteDatabase").mockImplementation((target) => {
            if (target === name) throw new Error("Blocked");
            return remove(target);
          })
        : vi.spyOn(indexedDB, "databases").mockImplementationOnce(async () => {
            if (reason === "cannot list") throw new Error("No listing");
            localStorage.setItem(
              "suite.accounts.v1",
              JSON.stringify({ activeId: "one", accounts: [one, two] }),
            );
            return list();
          });
    try {
      await act(async () => notice()?.[1].action.onClick());
      await vi.waitFor(() =>
        expect(notices.toast).toHaveBeenCalledWith(
          "Some changes couldn't be discarded. They may still be on this device.",
        ),
      );
      expect(await databases()).toContain(name);
    } finally {
      blocked.mockRestore();
    }
  });

  it("reports an incomplete device check without suggesting clearing browser data in the phone app", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
    await render();
    const blocked = vi.spyOn(indexedDB, "databases").mockRejectedValue(new Error("No listing"));
    try {
      await act(() => accounts.signOut("one"));
      await vi.waitFor(() =>
        expect(notices.toast).toHaveBeenCalledWith(
          "Solid Suite couldn't check which documents are saved on this device. Some copies may still be here.",
        ),
      );
    } finally {
      blocked.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it("removes drafts that end with the session, and counts and can discard the rest", async () => {
    const removed = [
      `publish:outdated:1:${JSON.stringify([one.webId, `solid:${one.storageUrl}`])}`,
      "suite.notification-digest.v1.one",
      "suite.recentSearches.v1.one",
      `suite.notes.labels.${one.webId}`,
    ];
    const kept = {
      [`suite.notes.pending-drafts.${one.webId}:https://example.org/one/n.ttl:tab`]: JSON.stringify(
        {
          snapshot: { note: { url: "https://example.org/one/n.ttl" } },
        },
      ),
      "notes-capture-draft:tab": JSON.stringify({ webId: one.webId, title: "Call", body: "" }),
      [`suite:calendar:outbox:${one.webId}`]: JSON.stringify({ writes: [{}] }),
    };
    for (const key of removed) localStorage.setItem(key, "[]");
    for (const [key, value] of Object.entries(kept)) localStorage.setItem(key, value);
    await render();
    await act(() => accounts.signOut("one"));
    for (const key of removed) expect(localStorage.getItem(key), key).toBeNull();
    for (const key of Object.keys(kept)) expect(localStorage.getItem(key), key).not.toBeNull();
    await vi.waitFor(() => expect(notice()).toBeDefined());
    expect(notice()?.[0]).toBe(
      "2 unsaved notes and 1 change to your calendar are still waiting on this device. They will be there when you sign in again.",
    );
    await act(async () => notice()?.[1].action.onClick());
    for (const key of Object.keys(kept)) expect(localStorage.getItem(key), key).toBeNull();
  });

  const appDrafts = {
    [`whiteboard.drafts.v1:${encodeURIComponent(one.webId)}:${encodeURIComponent(one.storageUrl)}`]:
      JSON.stringify({ boards: [{ id: "a" }, { id: "b" }] }),
    [`solid-slides:drafts:solid:${one.webId}:${one.storageUrl}`]: JSON.stringify({
      version: 2,
      windows: { w: { at: 1, value: JSON.stringify({ drafts: [{ url: "x" }] }) } },
    }),
    [`publish:editor:1:${JSON.stringify([one.webId, `solid:${one.storageUrl}`, "p"])}`]:
      JSON.stringify({ draft: { title: "Post" } }),
    [`forms:answers:${one.webId}:https://host.example/f.ttl#form`]: JSON.stringify({
      id: "1",
      inputs: { name: "Ash" },
    }),
    [`recipes:list-changes:${one.webId}:${one.storageUrl}`]: JSON.stringify([
      { id: "1", op: "addItem", text: "Milk" },
      { id: "2", op: "addItem", text: "Tea" },
    ]),
  };
  it.each([
    "signOut",
    "signOutAll",
  ] as const)("%s keeps unsaved boards, presentations and pages, says so and can discard them", async (how) => {
    for (const [key, value] of Object.entries(appDrafts)) localStorage.setItem(key, value);
    await render();
    await act(() => accounts[how]());
    for (const key of Object.keys(appDrafts)) expect(localStorage.getItem(key), key).not.toBeNull();
    await vi.waitFor(() => expect(notice()).toBeDefined());
    expect(notice()?.[0]).toBe(
      "2 whiteboards with unsaved changes, 1 presentation with unsaved changes, 1 Publish page with unsaved changes, 1 form with unsent answers and 2 changes to your shopping list are still waiting on this device. They will be there when you sign in again.",
    );
    await act(async () => notice()?.[1].action.onClick());
    for (const key of Object.keys(appDrafts)) expect(localStorage.getItem(key), key).toBeNull();
  });

  // The list was cleared only at sign-out, so Discard deleted the edits and left the names behind.
  it("keeps other people's spreadsheets listed only while their edits are unsent", async () => {
    const theirs = "https://pal.example/sheets/plan/";
    const read = "https://pal.example/sheets/read/";
    rememberWorkbook(one.webId, theirs, "Pal's plan");
    rememberWorkbook(one.webId, read, "Only read");
    await mirror(`suite.sheets.workbook:${JSON.stringify([one.webId, theirs])}`, true);
    await render();
    await act(() => accounts.signOut("one"));
    await vi.waitFor(() => expect(notice()).toBeDefined());
    expect(openedWorkbooks(one.webId).map(({ container }) => container)).toEqual([theirs]);
    await act(async () => notice()?.[1].action.onClick());
    expect(localStorage.getItem(`suite.sheets.opened.v1:${one.webId}`)).toBeNull();
  });

  it("withdraws Discard once the account signs in again in another tab", async () => {
    await mirror(book, true);
    await render();
    notices.toast.mockReturnValue("notice");
    await act(() => accounts.signOut("one"));
    await vi.waitFor(() => expect(notice()).toBeDefined());
    const discard = notice()?.[1].action.onClick;
    notices.toast.mockReset();
    const queue = `suite:calendar:outbox:${one.webId}`;
    localStorage.setItem(queue, JSON.stringify({ writes: [{}] }));
    // Pressed before this tab hears of the sign-in.
    localStorage.setItem(
      "suite.accounts.v1",
      JSON.stringify({ activeId: "one", accounts: [one, two] }),
    );
    await act(async () => discard());
    expect(localStorage.getItem(queue)).not.toBeNull();
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(await databases()).toContain(book);
    expect(notices.toast).toHaveBeenCalledWith("You signed in again, so nothing was discarded.");
    notices.dismiss.mockClear();
    await otherTabStores({ activeId: "one", accounts: [one, two] });
    expect(notices.dismiss).toHaveBeenCalledExactlyOnceWith("notice");
  });

  it("closes open documents while the session can still save them", async () => {
    for (const how of ["signOut", "signOutAll"] as const) {
      const solid = backend(one);
      await mount(h(AccountsProvider, { backends: [solid, backend(two)], children: h(Probe) }));
      const seen: unknown[] = [];
      const stop = registerOpenCopy(one.webId, async () => {
        seen.push(typeof accounts.fetchFor?.(one), vi.mocked(solid.signOut).mock.calls.length);
      });
      await act(async () => {
        // Asking twice signs out once.
        await Promise.all([accounts[how](), how === "signOut" ? accounts.signOut() : undefined]);
      });
      stop();
      expect(seen.slice(0, 2)).toEqual(["function", 0]);
      expect(solid.signOut).toHaveBeenCalledOnce();
      await otherTabStores({ activeId: "one", accounts: [one, two] });
    }
  });

  it("says how much is unsaved when a copy takes too long to delete", async () => {
    await mirror(root, false);
    await mirror(book, true);
    await render();
    const remove = indexedDB.deleteDatabase.bind(indexedDB);
    const stuck = vi
      .spyOn(indexedDB, "deleteDatabase")
      .mockImplementation((name) => (name === root ? ({} as IDBOpenDBRequest) : remove(name)));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const done = act(() => accounts.signOut("one"));
      for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
      await vi.advanceTimersByTimeAsync(10_000);
      await done;
    } finally {
      vi.useRealTimers();
      stuck.mockRestore();
    }
    await vi.waitFor(() => expect(notice()).toBeDefined());
    expect(notice()?.[0]).toMatch(/^1 spreadsheet with edits/);
  });

  it("after a sign-out in another tab, reports edits in a document open only here", async () => {
    await mirror(root, true);
    await render();
    await otherTabStores({ activeId: "two", accounts: [two] });
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(notice()).toBeUndefined();

    await otherTabStores({ activeId: "two", accounts: [one, two] });
    await render();
    const close = vi.fn(async () => {});
    const stop = registerOpenCopy(one.webId, close);
    await otherTabStores({ activeId: "two", accounts: [two] });
    await vi.waitFor(() => expect(notice()).toBeDefined());
    stop();
    expect(close).toHaveBeenCalled();
    expect(notice()?.[0]).toContain("1 document with edits that may not be saved");
  });

  it("cleans up the same way after an account whose session ended elsewhere", async () => {
    const drafts = `publish:outdated:1:${JSON.stringify([two.webId, `extension:${two.storageUrl}`])}`;
    localStorage.setItem(drafts, "{}");
    localStorage.setItem("suite.recentSearches.v1.two", "[]");
    await mirror(theirs, false);
    const gone: SessionBackend = {
      ...backend(two),
      whenExpired: "remove",
      restore: async () => null,
    };
    await mount(h(AccountsProvider, { backends: [backend(one), gone], children: h(Probe) }));
    expect(accounts.accounts.map(({ id }) => id)).toEqual(["one"]);
    expect(localStorage.getItem(drafts)).toBeNull();
    expect(localStorage.getItem("suite.recentSearches.v1.two")).toBeNull();
    await vi.waitFor(async () => expect(await databases()).toEqual([]));
  });
});
