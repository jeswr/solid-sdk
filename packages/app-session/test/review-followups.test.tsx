// AUTHORED-BY Claude Fable 5.2
// Pins the sign-in batch review follow-ups: account-pinned fetch, link-suggested account label,
// verified pod root, same-account identity snapshots, account switch, timed cross-tab re-check.
import type { Identity } from "@jeswr/pod-auth";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { publicFetch } from "../src/pod-auth";
import type { Profile } from "../src/profile";
import { SessionGate } from "../src/SessionGate";
import {
  IDENTITY_RECHECK_MS,
  LINK_SUGGESTED_ACCOUNT_NAME,
  type SessionContextValue,
  SessionProvider,
  useSession,
} from "../src/SessionProvider";
import { deferred, fakePodAuth, ISSUER, identity, POD_ROOT, WEB_ID } from "../src/testing";

const BOB = "https://bob.example/profile/card#me";
const BOB_ROOT = "https://storage.example/bob/";
const bob: Identity = { ...identity, webId: BOB, subject: BOB, storages: [BOB_ROOT] };
const profileOf = (webId: string, storages: string[]): Profile => ({
  webId,
  name: webId === WEB_ID ? "Alice" : "Bob",
  storages,
  oidcIssuers: [],
});

let value: SessionContextValue;
// The pod root of every render of the observer, oldest first (null while there is no session).
const renderedRoots: (string | null)[] = [];
function Observer() {
  value = useSession();
  renderedRoots.push(value.session?.podRoot ?? null);
  return null;
}
const lifecycle = vi.fn();
function Content({ webId, podRoot }: { webId: string; podRoot: string }) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: records the mount identity only.
  useEffect(() => {
    lifecycle("mount", webId);
    return () => lifecycle("unmount", webId);
  }, []);
  return (
    <p data-testid="content">
      {webId} {podRoot}
    </p>
  );
}
type Reader = (webId: string, fetchImpl: typeof fetch, signal?: AbortSignal) => Promise<Profile>;
function mount(
  fake = fakePodAuth(),
  options: { restored?: Identity | null; readProfile?: Reader; recheck?: number } = {},
) {
  fake.auth.restore.mockResolvedValue(options.restored === undefined ? identity : options.restored);
  const view = render(
    <SessionProvider
      getPodAuth={async () => fake.auth}
      appName="T"
      auth={fake.auth}
      readProfile={
        options.readProfile ??
        (async (webId) => profileOf(webId, [webId === WEB_ID ? POD_ROOT : BOB_ROOT]))
      }
      identityRecheckMs={options.recheck}
    >
      <Observer />
      <SessionGate appName="T" login={<p>Sign in</p>}>
        {({ webId, session }) => <Content webId={webId} podRoot={session.podRoot} />}
      </SessionGate>
    </SessionProvider>,
  );
  return { ...view, ...fake };
}
const signedIn = (webId = WEB_ID) => waitFor(() => expect(value.session?.webId).toBe(webId));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  lifecycle.mockClear();
  history.replaceState(null, "", "/");
});

describe("verified storages", () => {
  const Second = "https://second.example/alice/";
  const Claimed = "https://claimed.example/alice/";

  it("lists every storage the core verified, in order, and none the profile only claims", async () => {
    const storages = [POD_ROOT, Second];
    mount(fakePodAuth(), {
      restored: { ...identity, storages },
      readProfile: async (webId) => profileOf(webId, [Claimed, POD_ROOT]),
    });
    await signedIn();
    expect(value.verifiedStorages).toEqual([POD_ROOT, Second]);
    expect(value.verifiedStorages).not.toBe(storages);
    expect(Object.isFrozen(value.verifiedStorages)).toBe(true);
  });

  it("is empty when the core verified none, even though the pod root comes from the profile", async () => {
    mount(fakePodAuth(), {
      restored: { ...identity, storages: [] },
      readProfile: async (webId) => profileOf(webId, [Claimed]),
    });
    await signedIn();
    expect(value.session?.podRoot).toBe(Claimed);
    expect(value.verifiedStorages).toEqual([]);
  });

  it("is empty for an identity without a WebID", async () => {
    const { webId: _none, ...anonymous } = identity;
    mount(fakePodAuth(), { restored: { ...anonymous, webId: null } as unknown as Identity });
    await waitFor(() => expect(value.restoringSession).toBe(false));
    expect(value.verifiedStorages).toEqual([]);
  });

  it("is empty before sign-in and after sign-out", async () => {
    const fake = mount(fakePodAuth(), { restored: null });
    await waitFor(() => expect(value.ready).toBe(true));
    expect(value.verifiedStorages).toEqual([]);
    await act(async () => fake.emit("login", identity));
    await signedIn();
    expect(value.verifiedStorages).toEqual([POD_ROOT]);
    await act(async () => value.logout());
    expect(value.verifiedStorages).toEqual([]);
  });

  it("follows an account switch at once and keeps its identity across snapshots of one account", async () => {
    const fake = mount();
    await signedIn();
    const before = value.verifiedStorages;
    await act(async () => fake.emit("login", { ...identity, grantId: "next" }));
    expect(value.verifiedStorages).toBe(before);
    await act(async () => fake.emit("login", bob));
    await signedIn(BOB);
    expect(value.verifiedStorages).toEqual([BOB_ROOT]);
  });

  it("follows another tab's account switch", async () => {
    const fake = mount();
    await signedIn();
    fake.auth.identity.mockResolvedValue(bob);
    await act(async () => window.dispatchEvent(new Event("focus")));
    await signedIn(BOB);
    expect(value.verifiedStorages).toEqual([BOB_ROOT]);
  });
});

describe("account-pinned fetch", () => {
  it("is the public fetch while signed out and never asks the core for a handle", async () => {
    const fake = mount(fakePodAuth(), { restored: null });
    await waitFor(() => expect(value.ready).toBe(true));
    expect(value.accountFetch).toBe(publicFetch);
    expect(fake.auth.fetchFor).not.toHaveBeenCalled();
  });

  it("sends each request through pod-auth's handle for the account signed in at that render", async () => {
    const fake = fakePodAuth();
    const forAlice = vi.fn<typeof fetch>(async () => new Response("alice"));
    const forBob = vi.fn<typeof fetch>(async () => new Response("bob"));
    fake.auth.fetchFor.mockImplementation((account) => (account.webId === BOB ? forBob : forAlice));
    mount(fake);
    await signedIn();
    const pinnedToAlice = value.accountFetch;
    expect(pinnedToAlice).not.toBe(fake.auth.fetch);
    const init = { method: "PUT", body: "x" };
    expect(await (await pinnedToAlice(`${POD_ROOT}a`, init)).text()).toBe("alice");
    expect(fake.auth.fetchFor).toHaveBeenLastCalledWith({ webId: WEB_ID, issuer: ISSUER });
    expect(forAlice).toHaveBeenCalledWith(`${POD_ROOT}a`, init);
    // The unpinned fetch is unchanged for existing hosts and was not used.
    expect(value.fetch).toBe(fake.auth.fetch);
    expect(fake.auth.fetch).not.toHaveBeenCalled();

    await act(async () => fake.emit("login", bob));
    await signedIn(BOB);
    expect(value.accountFetch).not.toBe(pinnedToAlice);
    expect(await (await value.accountFetch(`${BOB_ROOT}b`)).text()).toBe("bob");
    expect(fake.auth.fetchFor).toHaveBeenLastCalledWith({ webId: BOB, issuer: ISSUER });
    // The handle captured under Alice still asks for Alice: it never follows the new account.
    await pinnedToAlice(`${POD_ROOT}c`);
    expect(fake.auth.fetchFor).toHaveBeenLastCalledWith({ webId: WEB_ID, issuer: ISSUER });
  });

  it("rejects, without any request, once pod-auth no longer holds that account", async () => {
    const fake = fakePodAuth();
    mount(fake);
    await signedIn();
    const pinnedToAlice = value.accountFetch;
    // pod-auth's real `fetchFor` throws for an account that is not the current one.
    fake.auth.fetchFor.mockImplementation(() => {
      throw new Error("Account session is unavailable");
    });
    await act(async () => fake.emit("login", bob));
    await signedIn(BOB);
    await expect(pinnedToAlice(`${POD_ROOT}private`, { method: "PUT" })).rejects.toThrow(
      "Account session is unavailable",
    );
    await act(async () => value.logout());
    await expect(pinnedToAlice(`${POD_ROOT}private`)).rejects.toThrow(
      "Account session is unavailable",
    );
    expect(fake.auth.fetch).not.toHaveBeenCalled();
  });

  it("stays the same function across identity snapshots of the same account", async () => {
    const fake = mount();
    await signedIn();
    const before = value.accountFetch;
    await act(async () => fake.emit("login", { ...identity, grantId: "next" }));
    expect(value.accountFetch).toBe(before);
    await act(async () => fake.emit("login", { ...identity, issuer: "https://other.example/" }));
    expect(value.accountFetch).not.toBe(before);
  });

  it("returns to the public fetch after sign-out", async () => {
    mount();
    await signedIn();
    expect(value.accountFetch).not.toBe(publicFetch);
    await act(async () => value.logout());
    expect(value.accountFetch).toBe(publicFetch);
  });

  it("never pins an identity that has no WebID: two such subjects at one issuer look alike", async () => {
    const fake = fakePodAuth();
    mount(fake, { restored: { ...identity, webId: null } });
    await waitFor(() => expect(value.ready).toBe(true));
    expect(value.accountFetch).toBe(publicFetch);
    expect(fake.auth.fetchFor).not.toHaveBeenCalled();
  });
});

describe("link-suggested accounts", () => {
  it("labels an account that came from an inbound link", async () => {
    history.replaceState(null, "", `/#autologin/${encodeURIComponent(BOB)}`);
    const fake = fakePodAuth();
    fake.auth.remembered.mockResolvedValue([{ webId: WEB_ID, issuer: ISSUER, displayName: "Al" }]);
    mount(fake, { restored: null });
    await waitFor(() => expect(value.ready).toBe(true));
    expect(value.recentAccounts).toEqual([
      { webId: WEB_ID, name: "Al", photoUrl: undefined },
      { webId: BOB, name: LINK_SUGGESTED_ACCOUNT_NAME },
    ]);
    expect(LINK_SUGGESTED_ACCOUNT_NAME).toBe("Suggested by the link you opened");
    expect(fake.auth.login).not.toHaveBeenCalled();
  });

  it("does not relabel an account this browser already remembers", async () => {
    history.replaceState(null, "", `/#autologin/${encodeURIComponent(WEB_ID)}`);
    const fake = fakePodAuth();
    fake.auth.remembered.mockResolvedValue([{ webId: WEB_ID, issuer: ISSUER, displayName: "Al" }]);
    mount(fake, { restored: null });
    await waitFor(() => expect(value.ready).toBe(true));
    expect(value.recentAccounts).toEqual([{ webId: WEB_ID, name: "Al", photoUrl: undefined }]);
  });

  it("keeps the label when the list is rebuilt after sign-out", async () => {
    history.replaceState(null, "", `/#autologin/${encodeURIComponent(BOB)}`);
    const fake = mount();
    await signedIn();
    await act(async () => fake.emit("logout", null));
    expect(value.recentAccounts).toEqual([{ webId: BOB, name: LINK_SUGGESTED_ACCOUNT_NAME }]);
  });
});

describe("pod root comes from the verified storages", () => {
  it("ignores an unverified root the public profile lists first", async () => {
    mount(fakePodAuth(), {
      readProfile: async (webId) => profileOf(webId, ["https://evil.example/", POD_ROOT]),
    });
    await signedIn();
    expect(value.session).toMatchObject({
      podRoot: POD_ROOT,
      podRootIsFallback: false,
      displayName: "Alice",
    });
  });

  it("uses the profile's storages only when the core verified none", async () => {
    mount(fakePodAuth(), {
      restored: { ...identity, storages: [] },
      readProfile: async (webId) => profileOf(webId, ["https://public.example/alice"]),
    });
    await signedIn();
    expect(value.session).toMatchObject({
      podRoot: "https://public.example/alice/",
      podRootIsFallback: false,
    });
  });

  it("falls back to the WebID origin when the read fails and nothing is verified", async () => {
    mount(fakePodAuth(), {
      restored: { ...identity, storages: [] },
      readProfile: async () => {
        throw new Error("offline");
      },
    });
    await signedIn();
    expect(value.session).toMatchObject({
      podRoot: "https://alice.example/",
      podRootIsFallback: true,
    });
  });
});

describe("identity snapshots and account switches", () => {
  it("unmounts the first account's content and mounts fresh content for the second", async () => {
    // Hold Bob's profile: Alice's tree must already be gone while it is pending.
    const profile = deferred<Profile>();
    const reads: string[] = [];
    const second = mount(fakePodAuth(), {
      readProfile: async (webId) => {
        reads.push(webId);
        return webId === BOB ? profile.promise : profileOf(webId, [POD_ROOT]);
      },
    });
    await screen.findByTestId("content");
    await act(async () => second.emit("login", bob));
    expect(screen.queryByTestId("content")).toBeNull();
    expect(value.session).toBeNull();
    expect(lifecycle.mock.calls).toEqual([
      ["mount", WEB_ID],
      ["unmount", WEB_ID],
    ]);
    await act(async () => profile.resolve(profileOf(BOB, [BOB_ROOT])));
    expect(screen.getByTestId("content")).toHaveTextContent(`${BOB} ${BOB_ROOT}`);
    expect(lifecycle.mock.calls.at(-1)).toEqual(["mount", BOB]);
    expect(reads).toEqual([WEB_ID, BOB]);
  });

  it("keeps the signed-in tree mounted for a second snapshot of the same account", async () => {
    const reader = vi.fn<Reader>(async (webId) => profileOf(webId, [POD_ROOT]));
    const fake = mount(fakePodAuth(), { readProfile: reader });
    await screen.findByTestId("content");
    const before = value.session;
    await act(async () => fake.emit("login", { ...identity, storages: [...identity.storages] }));
    expect(value.session).toBe(before);
    expect(reader).toHaveBeenCalledTimes(1);
    expect(lifecycle.mock.calls).toEqual([["mount", WEB_ID]]);
  });

  it("moves the pod root at once, without unmounting, when the same account's verified storages change", async () => {
    const next = deferred<Profile>();
    const reader = vi
      .fn<Reader>()
      .mockResolvedValueOnce({ ...profileOf(WEB_ID, [POD_ROOT]), avatarUrl: "https://a.example/a" })
      .mockReturnValueOnce(next.promise);
    const fake = mount(fakePodAuth(), { readProfile: reader });
    await screen.findByTestId("content");
    const moved = "https://storage.example/alice-2/";
    // A second verified root and a root given without its slash: the first one is opened.
    await act(async () =>
      fake.emit("login", { ...identity, storages: [moved.slice(0, -1), POD_ROOT] }),
    );
    // The profile re-read is still pending: the root is already the newly verified one, the
    // display fields are the previous ones, and the tree stays.
    expect(value.session).toEqual({
      webId: WEB_ID,
      podRoot: moved,
      podRootIsFallback: false,
      displayName: "Alice",
      avatarUrl: "https://a.example/a",
    });
    expect(screen.getByTestId("content")).toHaveTextContent(`${WEB_ID} ${moved}`);
    expect(lifecycle.mock.calls).toEqual([["mount", WEB_ID]]);
    // The read then refreshes the display fields only; the public profile's storage is ignored.
    await act(async () => next.resolve({ ...profileOf(WEB_ID, [POD_ROOT]), name: "Alice A" }));
    expect(value.session).toEqual({
      webId: WEB_ID,
      podRoot: moved,
      podRootIsFallback: false,
      displayName: "Alice A",
      avatarUrl: undefined,
    });
    expect(lifecycle.mock.calls).toEqual([["mount", WEB_ID]]);
  });

  it("keeps the same session object when a further storage is verified behind the first", async () => {
    const next = deferred<Profile>();
    const reader = vi
      .fn<Reader>()
      .mockResolvedValueOnce(profileOf(WEB_ID, [POD_ROOT]))
      .mockReturnValueOnce(next.promise);
    const fake = mount(fakePodAuth(), { readProfile: reader });
    await screen.findByTestId("content");
    const before = value.session;
    await act(async () =>
      fake.emit("login", { ...identity, storages: [POD_ROOT, "https://storage.example/alice-2/"] }),
    );
    expect(value.session).toBe(before);
    expect(reader).toHaveBeenCalledTimes(2);
  });

  it("replaces an unverified fallback root as soon as the core verifies a storage", async () => {
    const next = deferred<Profile>();
    const reader = vi
      .fn<Reader>()
      .mockResolvedValueOnce(profileOf(WEB_ID, []))
      .mockReturnValueOnce(next.promise);
    const fake = mount(fakePodAuth(), {
      restored: { ...identity, storages: [] },
      readProfile: reader,
    });
    await signedIn();
    expect(value.session).toMatchObject({
      podRoot: "https://alice.example/",
      podRootIsFallback: true,
    });
    // The verified root happens to equal the fallback: it still stops being a fallback.
    await act(async () =>
      fake.emit("login", { ...identity, storages: ["https://alice.example/"] }),
    );
    expect(value.session).toMatchObject({
      podRoot: "https://alice.example/",
      podRootIsFallback: false,
      displayName: "Alice",
    });
    expect(reader).toHaveBeenCalledTimes(2);
  });

  it("never renders the previous root once the verified storages changed (review N4)", async () => {
    const next = deferred<Profile>();
    const reader = vi
      .fn<Reader>()
      .mockResolvedValueOnce(profileOf(WEB_ID, [POD_ROOT]))
      .mockReturnValueOnce(next.promise);
    const fake = mount(fakePodAuth(), { readProfile: reader });
    await screen.findByTestId("content");
    const moved = "https://storage.example/alice-2/";
    renderedRoots.length = 0;
    await act(async () => fake.emit("login", { ...identity, storages: [moved] }));
    // Every render since the new snapshot arrived, the first one included, names the new root.
    expect(renderedRoots.length).toBeGreaterThan(0);
    expect(new Set(renderedRoots)).toEqual(new Set([moved]));
    renderedRoots.length = 0;
    await act(async () => next.resolve(profileOf(WEB_ID, [POD_ROOT])));
    expect(new Set(renderedRoots)).toEqual(new Set([moved]));
    expect(lifecycle.mock.calls).toEqual([["mount", WEB_ID]]);
  });

  it("flags the previous root as a fallback while re-reading after the core verifies no storage any more (review N5)", async () => {
    const next = deferred<Profile>();
    const reader = vi
      .fn<Reader>()
      .mockResolvedValueOnce(profileOf(WEB_ID, [POD_ROOT]))
      .mockReturnValueOnce(next.promise);
    const fake = mount(fakePodAuth(), { readProfile: reader });
    await screen.findByTestId("content");
    const before = value.session;
    expect(before).toMatchObject({ podRoot: POD_ROOT, podRootIsFallback: false });
    await act(async () => fake.emit("login", { ...identity, storages: [] }));
    // Nothing verified to derive from: the root stays until the public profile is read, but it
    // is no longer shown as a storage the core vouches for. Name and tree are kept.
    expect(value.session).toEqual({ ...before, podRootIsFallback: true });
    const flagged = value.session;
    // A further snapshot that still verifies nothing changes nothing.
    await act(async () => fake.emit("login", { ...identity, storages: [] }));
    expect(value.session).toBe(flagged);
    const elsewhere = "https://storage.example/alice-3/";
    await act(async () => next.resolve(profileOf(WEB_ID, [elsewhere])));
    expect(value.session).toMatchObject({ podRoot: elsewhere, podRootIsFallback: false });
    expect(lifecycle.mock.calls).toEqual([["mount", WEB_ID]]);
  });

  it("leaves a root that was settled with nothing verified as the profile read derived it", async () => {
    const fake = mount(fakePodAuth(), {
      restored: { ...identity, storages: [] },
      readProfile: async (webId) => profileOf(webId, ["https://public.example/alice"]),
    });
    await signedIn();
    const before = value.session;
    expect(before).toMatchObject({
      podRoot: "https://public.example/alice/",
      podRootIsFallback: false,
    });
    await act(async () => fake.emit("login", { ...identity, storages: [] }));
    expect(value.session).toBe(before);
  });

  it("never carries a pod root from one account to the next when storages change with it", async () => {
    const profile = deferred<Profile>();
    const fake = mount(fakePodAuth(), {
      readProfile: async (webId) =>
        webId === BOB ? profile.promise : profileOf(webId, [POD_ROOT]),
    });
    await screen.findByTestId("content");
    await act(async () => fake.emit("login", bob));
    // Bob's verified root is known, but his session waits for his own profile read.
    expect(value.session).toBeNull();
    expect(screen.queryByTestId("content")).toBeNull();
  });

  it("explains an expired session instead of dropping to sign-in silently", async () => {
    const fake = mount();
    await signedIn();
    await act(async () => fake.emit("expired", null));
    expect(value.webId).toBeNull();
    expect(value.error).toBe("Your session ended. Sign in again.");
    // An ordinary sign-out carries no such message.
    await act(async () => fake.emit("login", identity));
    await act(async () => value.logout());
    expect(value.error).toBeNull();
  });
});

describe("timed cross-tab re-check", () => {
  const visible = (state: "visible" | "hidden") =>
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);

  it("re-asks the core on a timer while visible, with no focus or storage event", async () => {
    expect(IDENTITY_RECHECK_MS).toBe(30_000);
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    visible("visible");
    const fake = mount(fakePodAuth(), { recheck: 20 });
    await signedIn();
    fake.auth.identity.mockResolvedValue(null);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(value.webId).toBeNull();
    expect(value.session).toBeNull();
    // Signed out: the timer is gone.
    const calls = fake.auth.identity.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(80);
    });
    expect(fake.auth.identity).toHaveBeenCalledTimes(calls);
  });

  it("does not poll while the tab is hidden", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const fake = mount(fakePodAuth(), { recheck: 10 });
    await signedIn();
    visible("hidden");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60);
    });
    expect(fake.auth.identity).not.toHaveBeenCalled();
    expect(value.webId).toBe(WEB_ID);
  });

  it("refreshes the remembered accounts after another tab switched account", async () => {
    const fake = mount();
    await signedIn();
    expect(value.recentAccounts).toEqual([]);
    fake.auth.identity.mockResolvedValue(bob);
    fake.auth.remembered.mockResolvedValue([{ webId: BOB, issuer: ISSUER, displayName: "Bob" }]);
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await signedIn(BOB);
    await waitFor(() =>
      expect(value.recentAccounts).toEqual([{ webId: BOB, name: "Bob", photoUrl: undefined }]),
    );
  });

  it("refreshes the remembered accounts after another tab signed out", async () => {
    const fake = fakePodAuth();
    fake.auth.remembered.mockResolvedValue([{ webId: WEB_ID, issuer: ISSUER }]);
    mount(fake);
    await signedIn();
    await waitFor(() => expect(value.recentAccounts).toHaveLength(1));
    fake.auth.identity.mockResolvedValue(null);
    fake.auth.remembered.mockResolvedValue([]);
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(value.webId).toBeNull());
    await waitFor(() => expect(value.recentAccounts).toEqual([]));
  });

  it("keeps the session change when the remembered list cannot be read, or resolves late", async () => {
    const fake = mount();
    await signedIn();
    fake.auth.identity.mockResolvedValue(null);
    fake.auth.remembered.mockRejectedValue(new Error("denied"));
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(value.webId).toBeNull());
    expect(value.recentAccounts).toEqual([]);

    await act(async () => fake.emit("login", identity));
    await signedIn();
    const late = deferred<{ webId: string; issuer: string }[]>();
    fake.auth.identity.mockResolvedValue(bob);
    fake.auth.remembered.mockReturnValue(late.promise);
    await act(async () => void window.dispatchEvent(new Event("focus")));
    await signedIn(BOB);
    // Bob's identity replaced the effect that asked; its late answer is dropped.
    await act(async () => late.resolve([{ webId: "https://late.example/#me", issuer: ISSUER }]));
    expect(value.recentAccounts).toEqual([]);
  });
});
