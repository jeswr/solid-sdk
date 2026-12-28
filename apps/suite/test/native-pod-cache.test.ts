// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
import { createPageCache, purgeForWebId } from "@jeswr/suite-sdk/offline";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { openNativePodCache, purgeNativePodCache } from "../src/lib/session/native-pod-cache";
import { ShellPodSessionProvider, usePodSessionState } from "../src/lib/session/shell-pod-session";
import { shellPodFetch, useShellPodCache } from "../src/lib/session/use-shell-pod-cache";
import {
  type AccountsContextValue,
  AccountsProvider,
  useAccounts,
} from "../src/shell/session/accounts-provider";
import type { SessionBackend, SuiteAccount } from "../src/shell/session/types";
import { registerServiceWorker, rememberPage } from "../src/shell/sync/service-worker";
import { act, deferred, h, mount } from "./drive-ui-dom";

vi.mock("@jeswr/suite-sdk/offline", async (original) => {
  const api = await original<typeof import("@jeswr/suite-sdk/offline")>();
  return {
    ...api,
    purgeForWebId: vi.fn(api.purgeForWebId),
    createPageCache: vi.fn((options) => {
      const cache = api.createPageCache(options);
      // Transport subscription lifecycle is covered in solid-offline; these tests
      // exercise real IndexedDB reads through the actual suite session provider.
      vi.spyOn(cache, "start").mockResolvedValue();
      return cache;
    }),
  };
});

const alice: SuiteAccount = {
  id: "solid:alice",
  kind: "solid",
  name: "Alice",
  webId: "https://pod.example/alice/#me",
  storageUrl: "https://pod.example/alice/",
};
const bob: SuiteAccount = {
  ...alice,
  id: "solid:bob",
  webId: "https://pod.example/bob/#me",
  storageUrl: "https://pod.example/bob/",
};
const url = `${alice.storageUrl}doc`;
let state: ReturnType<typeof usePodSessionState>;
function Probe() {
  state = usePodSessionState();
  return null;
}
function session() {
  if (state.status !== "ready") throw new Error("Expected session");
  return state.session;
}
function accounts(active: SuiteAccount | null = alice): AccountsContextValue {
  return {
    active,
    accounts: active ? [active] : [],
    status: active ? "ready" : "signed-out",
    isActiveAccount: (id) => active?.id === id,
    fetch: vi.fn(async () => new Response("private body", { headers: { etag: "v1" } })),
    signIn: vi.fn(),
    signInDemo: vi.fn(),
    signInWith: vi.fn(),
    add: vi.fn(),
    switchTo: vi.fn(),
    signOut: vi.fn(),
    signOutAll: vi.fn(),
    reauth: vi.fn(),
    backendKinds: ["solid"],
  };
}
const tree = (value: AccountsContextValue) =>
  h(ShellPodSessionProvider, { accounts: value, children: h(Probe) });
beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "native");
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  vi.mocked(createPageCache).mockClear();
  vi.mocked(purgeForWebId).mockClear();
  localStorage.clear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each(["native", "web"])("uses the page adapter only for the %s target", async (target) => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", target);
  const value = accounts();
  const mounted = await mount(tree(value));
  const pod = session();
  const fresh = await pod.fetch(url);
  expect(await fresh.text()).toBe("private body");
  if (target === "web") {
    expect(createPageCache).not.toHaveBeenCalled();
    expect(fresh.headers.has("x-solid-offline-cache")).toBe(false);
  } else {
    expect(createPageCache).toHaveBeenCalledOnce();
    expect(fresh.headers.get("x-solid-offline-cache")).toBe("miss");
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    vi.mocked(value.fetch).mockRejectedValue(new TypeError("Offline"));
    const cached = await pod.fetch(url);
    expect(await cached.text()).toBe("private body");
    expect(cached.headers.get("x-solid-offline-cache")).toBe("stale");
    expect(value.fetch).toHaveBeenCalledOnce();
    await mounted.unmount();
    // A page reload can reopen the same durable data for the same active account.
    await mount(tree(value));
    expect(await (await session().fetch(url)).text()).toBe("private body");
  }
});

it("fences cached and in-flight native reads using the live account before React commits", async () => {
  const value = accounts();
  let live = true;
  value.isActiveAccount = () => live;
  const mounted = await mount(tree(value));
  const pod = session();
  await pod.fetch(url);
  live = false;
  await expect(pod.fetch(url)).rejects.toThrow("Sign in");
  live = true;
  const late = deferred<Response>();
  vi.mocked(value.fetch).mockReturnValueOnce(late.promise);
  const pending = pod.fetch(url);
  const rejected = expect(pending).rejects.toThrow("Sign in");
  await vi.waitFor(() => expect(value.fetch).toHaveBeenCalledTimes(2));
  live = false;
  late.resolve(new Response("late"));
  await rejected;
  await mounted.render(tree(accounts(bob)));
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  await expect(pod.fetch(url)).rejects.toThrow("Sign in");
});

it("relays adapter updates to the session subscribers, and keeps Strict Mode cleanup restartable", async () => {
  const { StrictMode } = await import("react");
  const value = accounts();
  await mount(h(StrictMode, null, tree(value)));
  expect(await (await session().fetch(url)).text()).toBe("private body");
  const listener = vi.fn();
  const stop = session().subscribe(listener);
  const options = vi.mocked(createPageCache).mock.calls.at(-1)?.[0];
  options?.onEvent?.({ event: "updated", url });
  expect(listener).toHaveBeenCalledWith(url);
  stop();
  options?.onEvent?.({ event: "updated", url });
  expect(listener).toHaveBeenCalledOnce();
});

it("opens without a network on what was read before, sends no change, and reads again once online", async () => {
  const online = vi.spyOn(navigator, "onLine", "get");
  const value = accounts();
  const first = await mount(tree(value));
  const check = { cache: "no-store" } as const;
  await session().fetch(url, check);
  await session().fetch(url, { method: "HEAD" });
  // Kept in the background, so that saving never delays a read.
  await new Promise((resolve) => setTimeout(resolve, 50));
  await first.unmount();

  online.mockReturnValue(false);
  vi.mocked(value.fetch).mockClear().mockRejectedValue(new TypeError("Offline"));
  await mount(tree(value));
  const pod = session();
  const listener = vi.fn();
  const stop = pod.subscribe(listener);
  expect(await (await pod.fetch(url, check)).text()).toBe("private body");
  expect((await pod.fetch(url, { method: "HEAD" })).headers.get("etag")).toBe("v1");
  await expect(pod.fetch(url, { method: "PUT", body: "new" })).rejects.toThrow(TypeError);
  expect(value.fetch).not.toHaveBeenCalled();

  online.mockReturnValue(true);
  vi.mocked(value.fetch).mockImplementation(async () => new Response("new body"));
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  // The same session goes on, so an app keeps what was being typed, and its apps read again.
  expect(session()).toBe(pod);
  expect(listener).toHaveBeenCalledExactlyOnceWith(alice.storageUrl);
  listener.mockClear();
  expect(await (await pod.fetch(url, check)).text()).toBe("new body");
  expect((await pod.fetch(url, { method: "PUT", body: "new" })).ok).toBe(true);

  // Losing the network later never brings the old answers back: a change could rest on them.
  online.mockReturnValue(false);
  await act(async () => {
    window.dispatchEvent(new Event("offline"));
  });
  vi.mocked(value.fetch).mockRejectedValue(new TypeError("Offline"));
  await expect(pod.fetch(url, check)).rejects.toThrow("Offline");
  online.mockReturnValue(true);
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  expect(session()).toBe(pod);
  expect(listener).not.toHaveBeenCalled();
  stop();
});

// The demo keeps no cache, and once went through the one of the account before it, which refuses.
it("reads and saves in the demo after switching to it from an account", async () => {
  const mounted = await mount(tree(accounts()));
  await session().fetch(url);
  const demo: SuiteAccount = { ...bob, id: "demo", kind: "demo", name: "Demo" };
  const value = accounts(demo);
  await mounted.render(tree(value));
  expect(session().mode).toBe("demo");
  expect(await (await session().fetch(`${demo.storageUrl}doc`)).text()).toBe("private body");
  expect((await session().fetch(`${demo.storageUrl}doc`, { method: "PUT", body: "x" })).ok).toBe(
    true,
  );
  expect(value.fetch).toHaveBeenCalledTimes(2);
});

it("tries a save again after the app closed, once the network is back and access is unchanged", async () => {
  const online = vi.spyOn(navigator, "onLine", "get");
  const rules = `${url}.acl`;
  let body = "<#o> <http://www.w3.org/ns/auth/acl#agent> <https://pod.example/alice/#me>.";
  const value = accounts();
  vi.mocked(value.fetch).mockImplementation(async () => new Response(body));
  const first = await mount(tree(value));
  await session().fetch(rules, { cache: "no-store" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  await first.unmount();

  online.mockReturnValue(false);
  const away = await mount(tree(value));
  const pod = session();
  await pod.fetch(rules, { cache: "no-store" });
  await expect(pod.fetch(url, { method: "PUT", body: "x" })).rejects.toThrow(TypeError);
  await away.unmount();
  vi.mocked(value.fetch).mockClear();
  await expect(pod.fetch(url, { method: "PUT", body: "x" })).rejects.toThrow(TypeError);
  expect(value.fetch).not.toHaveBeenCalled();

  // Nothing of the app renders any more, so nothing told it that the network came back.
  online.mockReturnValue(true);
  const later = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60_000);
  await expect(pod.fetch(url, { method: "PUT", body: "x" })).rejects.toThrow("Sign in");
  expect(pod.resume?.()).toBe(true);
  expect((await pod.fetch(url, { method: "PUT", body: "x" })).ok).toBe(true);
  const sent = () =>
    vi.mocked(value.fetch).mock.calls.map(([input, init]) => {
      const request = new Request(input, init);
      return `${request.method} ${request.url}`;
    });
  expect(sent()).toEqual([`GET ${rules}`, `PUT ${url}`]);

  // The same again, but someone else was let in meanwhile.
  online.mockReturnValue(false);
  const again = await mount(tree(value));
  const other = session();
  await other.fetch(rules, { cache: "no-store" });
  await again.unmount();
  online.mockReturnValue(true);
  body = body.replace("alice", "bob");
  vi.mocked(value.fetch).mockClear();
  await expect(other.fetch(url, { method: "PUT", body: "x" })).rejects.toThrow(TypeError);
  expect(sent()).toEqual([`GET ${rules}`]);
  later.mockRestore();
});

it("shows only saved reads for an account whose sign-in could not be checked yet", async () => {
  const value = accounts();
  const first = await mount(tree(value));
  await session().fetch(url);
  await first.unmount();
  let signedIn = false;
  value.isSignedInAccount = () => signedIn;
  vi.mocked(value.fetch).mockClear();
  const mounted = await mount(tree(value));
  const unchecked = session();
  expect(await (await unchecked.fetch(url, { cache: "no-store" })).text()).toBe("private body");
  await expect(unchecked.fetch(url, { method: "DELETE" })).rejects.toThrow(TypeError);
  // Still so until the accounts say otherwise.
  signedIn = true;
  await expect(unchecked.fetch(url, { method: "DELETE" })).rejects.toThrow(TypeError);
  expect(value.fetch).not.toHaveBeenCalled();
  await mounted.render(tree({ ...value }));
  const live = session();
  expect(live).toBe(unchecked);
  await live.fetch(url, { method: "DELETE" });
  expect(value.fetch).toHaveBeenCalledOnce();
  // A sign-in that ends later is the account's to report: old answers do not hide it.
  signedIn = false;
  await mounted.render(tree({ ...value }));
  expect(session()).toBe(live);
  vi.mocked(value.fetch).mockRejectedValue(new Error("Session ended"));
  await expect(live.fetch(url, { cache: "no-store" })).rejects.toThrow("Session ended");
});

it.each([
  "no-store",
  "private",
  "no-etag",
  "unchanged-etag",
])("does not feed %s read completions back into subscribers that reread", async (policy) => {
  const value = accounts();
  vi.mocked(value.fetch).mockImplementation(
    async () =>
      new Response("same bytes", {
        headers:
          policy === "no-etag"
            ? {}
            : policy === "unchanged-etag"
              ? { etag: "v1" }
              : { "cache-control": policy },
      }),
  );
  await mount(tree(value));
  const pod = session();
  const reads: Promise<string>[] = [];
  const listener = vi.fn((changed: string) => {
    // The bound makes a broken relay terminate deterministically, while still
    // performing real subscriber reads through the provider and IndexedDB.
    if (reads.length < 5) reads.push(pod.fetch(changed).then((response) => response.text()));
  });
  const stop = pod.subscribe(listener);
  try {
    expect(await (await pod.fetch(url)).text()).toBe("same bytes");
    const options = vi.mocked(createPageCache).mock.calls.at(-1)?.[0];
    // A real resource-change event must still prompt a read.
    options?.onEvent?.({ event: "updated", url });
    for (let index = 0; index < reads.length; index++) await reads[index];
    expect(listener).toHaveBeenCalledOnce();
    expect(value.fetch).toHaveBeenCalledTimes(2);
  } finally {
    stop();
  }
});

it("relays a changed body once even if the ETag is unchanged and the subscriber rereads", async () => {
  // Reads join only within a few milliseconds of each other, so hold the clock still.
  vi.useFakeTimers({ toFake: ["performance"] });
  const value = accounts();
  await mount(tree(value));
  const pod = session();
  await pod.fetch(url);
  vi.mocked(value.fetch).mockImplementation(
    async () => new Response("changed body", { headers: { etag: "v1" } }),
  );
  const reads: Promise<string>[] = [];
  const listener = vi.fn((changed: string) => {
    if (reads.length < 5) reads.push(pod.fetch(changed).then((response) => response.text()));
  });
  const stop = pod.subscribe(listener);
  try {
    expect(await (await pod.fetch(url)).text()).toBe("changed body");
    for (let index = 0; index < reads.length; index++)
      expect(await reads[index]).toBe("changed body");
    expect(listener).toHaveBeenCalledOnce();
    // The subscriber's read shares the request that brought the change.
    expect(value.fetch).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
    stop();
  }
});

it.each([
  "switch",
  "switch-back",
  "sign-out",
  "sign-out-all",
  "sign-out-failure",
  "sign-out-all-failure",
])("purges native persisted reads through the existing %s path", async (operation) => {
  let current!: AccountsContextValue;
  const backend = (account: SuiteAccount): SessionBackend => ({
    kind: account.kind,
    restore: async () => account,
    signIn: async () => account,
    signOut: vi.fn(async () => {}),
    fetchFor: () => async () => new Response("private body"),
    onExpired: () => () => {},
  });
  const first = backend(alice);
  if (operation.endsWith("failure"))
    vi.mocked(first.signOut).mockRejectedValue(new Error("Provider unavailable"));
  const second = backend({ ...bob, kind: "extension" });
  localStorage.setItem(
    "suite.accounts.v1",
    JSON.stringify({ activeId: alice.id, accounts: [alice, { ...bob, kind: "extension" }] }),
  );
  function Connected() {
    current = useAccounts();
    return tree(current);
  }
  await mount(h(AccountsProvider, { backends: [first, second], children: h(Connected) }));
  await session().fetch(url);
  expect((await indexedDB.databases()).length).toBeGreaterThan(0);
  const old = session();
  await act(async () => {
    if (operation === "switch") current.switchTo(bob.id);
    else if (operation === "switch-back") {
      current.switchTo(bob.id);
      current.switchTo(alice.id);
    } else if (operation === "sign-out") await current.signOut();
    else if (operation === "sign-out-failure")
      await expect(current.signOut()).rejects.toThrow("Provider unavailable");
    else if (operation === "sign-out-all-failure")
      await expect(current.signOutAll()).rejects.toThrow("Provider unavailable");
    else await current.signOutAll();
  });
  await vi.waitFor(async () =>
    expect(
      (await indexedDB.databases()).some((db) =>
        db.name?.includes(encodeURIComponent(alice.webId)),
      ),
    ).toBe(false),
  );
  await expect(old.fetch(url)).rejects.toThrow("Sign in");
  if (operation.startsWith("switch")) {
    expect(first.signOut).not.toHaveBeenCalled();
    expect(
      await (await session().fetch(operation === "switch" ? bob.storageUrl : url)).text(),
    ).toBe("private body");
  } else expect(first.signOut).toHaveBeenCalledWith(alice);
});

it("blocks reopened caches after incomplete purge and allows an explicit cleanup retry", async () => {
  const identity = "https://pod.example/cleanup-retry/#me";
  vi.mocked(purgeForWebId).mockResolvedValueOnce({
    cacheName: "",
    dbName: "",
    cacheDeleted: false,
    dbDeleted: false,
    dbBlocked: true,
    errors: [],
  });
  await expect(purgeNativePodCache(identity)).rejects.toThrow("could not be cleared");
  const options = {
    webId: identity,
    storageRoot: alice.storageUrl,
    usable: () => true,
    fetch: vi.fn(async () => new Response("fresh")),
  };
  const blocked = openNativePodCache(options);
  await expect(blocked.cache.fetch(url)).rejects.toThrow("could not be cleared");
  await purgeNativePodCache(identity);
  const reopened = openNativePodCache(options);
  try {
    expect(await (await reopened.cache.fetch(url)).text()).toBe("fresh");
  } finally {
    blocked.close();
    reopened.close();
  }
});

it.each([
  "native",
  "web",
])("registers and messages the service worker only on the web target (%s)", async (target) => {
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", target);
  vi.stubEnv("NODE_ENV", "production");
  const postMessage = vi.fn();
  const register = vi.fn(async () => ({}));
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: { register, ready: Promise.resolve({ active: { postMessage } }) },
  });
  registerServiceWorker();
  rememberPage("/drive/my");
  await Promise.resolve();
  expect(register).toHaveBeenCalledTimes(target === "web" ? 1 : 0);
  expect(postMessage).toHaveBeenCalledTimes(target === "web" ? 1 : 0);
  Reflect.deleteProperty(navigator, "serviceWorker");
});

it("starts a new session when someone changed the access rules while the app was offline", async () => {
  const online = vi.spyOn(navigator, "onLine", "get");
  const rules = `${url}.acl`;
  const value = accounts();
  const answer = (version: string) =>
    vi
      .mocked(value.fetch)
      .mockImplementation(async () => new Response(version, { headers: { etag: version } }));
  answer("private");
  const first = await mount(tree(value));
  await session().fetch(rules, { cache: "no-store" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  await first.unmount();
  online.mockReturnValue(false);
  await mount(tree(value));
  const pod = session();
  expect(await (await pod.fetch(rules, { cache: "no-store" })).text()).toBe("private");

  // An app remembers for a while that its folder is private, by its session's fetch. That must
  // not let a save through once the folder is public.
  answer("public");
  vi.mocked(value.fetch).mockClear();
  online.mockReturnValue(true);
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  const save = { method: "PUT", body: "new" };
  await act(async () => {
    await expect(pod.fetch(url, save)).rejects.toThrow();
  });
  // Only the rules were asked for.
  expect(value.fetch).toHaveBeenCalledOnce();
  await expect(pod.fetch(url, save)).rejects.toThrow("Sign in");
  expect(value.fetch).toHaveBeenCalledOnce();
  expect(session().fetch).not.toBe(pod.fetch);
  expect((await session().fetch(url, { method: "PUT", body: "new" })).ok).toBe(true);
});

it("keeps what an app saves as it closes, on this phone too", async () => {
  const value = accounts();
  const mounted = await mount(tree(value));
  const pod = session();
  await pod.fetch(url);
  await mounted.unmount();
  const saved = await pod.fetch(url, { method: "PUT", body: "last words" });
  expect(saved.ok).toBe(true);
  // Reads go through the phone's copy for as long, and sign-out still finds and clears it.
  expect((await pod.fetch(url)).headers.get("x-solid-offline-cache")).not.toBeNull();
  await purgeNativePodCache(alice.webId);
  await expect(pod.fetch(url)).rejects.toThrow("Sign in");
});

it("lets the shell's own pages read what was saved, whichever app is open", async () => {
  let savedOnly: boolean | undefined;
  const Shell = ({ value, children }: { value: AccountsContextValue; children?: ReactNode }) => {
    savedOnly = useShellPodCache(value);
    return children;
  };
  const value = accounts();
  const shell = (current: AccountsContextValue, app = false) =>
    h(Shell, { value: current }, app ? tree(current) : null);
  const mounted = await mount(shell(value));
  expect(savedOnly).toBe(false);
  expect(await (await shellPodFetch(alice)?.(url))?.text()).toBe("private body");
  expect(shellPodFetch({ ...alice, storageUrl: "https://pod.example/other/" })).toBeUndefined();
  // Opened again without a network, with no app open: what was read before.
  await mounted.unmount();
  expect(shellPodFetch(alice)).toBeUndefined();
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  vi.mocked(value.fetch).mockClear();
  const again = await mount(shell(value));
  expect(savedOnly).toBe(true);
  const saved = shellPodFetch(alice);
  expect(await (await saved?.(url, { cache: "no-store" }))?.text()).toBe("private body");
  expect(value.fetch).not.toHaveBeenCalled();
  // An app that opens or closes does not take the shell's reads with it.
  await again.render(shell(value, true));
  await again.render(shell(value));
  expect(shellPodFetch(alice)).toBe(saved);
  online.mockReturnValue(true);
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  expect(savedOnly).toBe(false);
  expect((await shellPodFetch(alice)?.(url, { cache: "no-store" }))?.ok).toBe(true);
  expect(value.fetch).toHaveBeenCalledOnce();
  // Another account, a sign-out and the web have nothing of this one's to read.
  await again.render(shell(accounts(bob)));
  expect(shellPodFetch(alice)).toBeUndefined();
  await expect(saved?.(url)).rejects.toThrow("Sign in");
  await again.render(shell(accounts(null)));
  expect(shellPodFetch(bob)).toBeUndefined();
  vi.stubEnv("NEXT_PUBLIC_SUITE_TARGET", "web");
  await again.render(shell(accounts()));
  expect(shellPodFetch(alice)).toBeUndefined();
});
