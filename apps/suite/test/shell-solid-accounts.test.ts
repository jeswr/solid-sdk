// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Fable 5.2
// AUTHORED-BY Claude Opus 5.6
import { createPodAuth, type PodAuth } from "@jeswr/pod-auth";
import { type AccountManager, createAccountManager } from "@jeswr/pod-auth/accounts";
import { createMemoryStore, createMockOp } from "@jeswr/pod-auth/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  accountId,
  LEGACY_PURGED_KEY,
  PENDING_DISCARDS_KEY,
  RESTORE_TIMEOUT_MS,
  SolidBackend,
  type SolidBackendOptions,
} from "../src/shell/session/solid-backend";
import { type SessionBackend, SignInError, type SuiteAccount } from "../src/shell/session/types";

// Two real accounts signed in at once (SH-03), over pod-auth's real account manager and two mock
// OPs that check PKCE, DPoP binding and replay. The transport records, for every request to a
// pod, whose access token and whose DPoP key it carried, so each test can prove that no
// credential of one account is ever sent on a request made as the other.

type Name = "alice" | "bob";
interface Sent {
  url: string;
  token: Name | "unknown" | null;
  key: Name | "unknown" | null;
}

beforeEach(() => {
  // The mock OPs' callback is this origin's /auth/callback.html, which the backend derives.
  vi.stubGlobal("location", new URL("https://app.example/"));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function dpopKey(proof: string | null): string | null {
  if (!proof) return null;
  const header = JSON.parse(Buffer.from(proof.split(".")[0] ?? "", "base64url").toString());
  return `${header.jwk.x}:${header.jwk.y}`;
}

function fixture({ sharedIssuer = false } = {}) {
  const alice = createMockOp({ refreshTokens: true, revocation: true, requireInteraction: true });
  const bobRoot = "https://pod.example/bob/";
  const bob = createMockOp({
    issuer: sharedIssuer ? alice.issuer : "https://bob-op.example/",
    webId: "https://id.example/bob#me",
    subject: "https://id.example/bob",
    storages: [bobRoot],
    protectedUrls: [bobRoot],
    refreshTokens: true,
    revocation: true,
    requireInteraction: true,
  });
  // An account whose profile names two storages, which the shell must refuse.
  const carol = createMockOp({
    issuer: "https://carol-op.example/",
    webId: "https://id.example/carol#me",
    subject: "https://id.example/carol",
    storages: ["https://pod.example/carol/", "https://pod.example/carol2/"],
    refreshTokens: true,
    revocation: true,
  });
  const ops = { alice, bob, carol };
  const roots = { alice: alice.root, bob: bobRoot };
  if (!alice.webId || !bob.webId) throw new Error("The mock OPs issue WebIDs");
  const webIds = { alice: alice.webId, bob: bob.webId };
  // With a shared issuer the test names whose login is running; otherwise the OP says.
  let signingIn: Name = "alice";
  const keyOwner = new Map<string, Name>();
  const tokenOwner = new Map<string, Name>();
  const sent: Sent[] = [];
  const refuse = new Set<string>();
  const route = (url: string): Name | "carol" =>
    url.startsWith(carol.issuer) || url.startsWith("https://id.example/carol")
      ? "carol"
      : url.startsWith(bobRoot) || url.startsWith("https://id.example/bob")
        ? "bob"
        : url.startsWith(alice.root) || url.startsWith("https://id.example/alice")
          ? "alice"
          : sharedIssuer
            ? signingIn
            : url.startsWith(bob.issuer)
              ? "bob"
              : "alice";
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    const request = new Request(input, init);
    const key = dpopKey(request.headers.get("dpop"));
    // On a shared issuer, a refresh goes to the OP that issued the grant its DPoP key is bound to.
    const owner = key === null ? undefined : keyOwner.get(key);
    const name =
      sharedIssuer && owner && request.url.startsWith(alice.issuer) ? owner : route(request.url);
    const authorization = request.headers.get("authorization");
    if (request.url.startsWith("https://pod.example/")) {
      const token = authorization?.startsWith("DPoP ") ? authorization.slice(5) : null;
      sent.push({
        url: request.url,
        token: token === null ? null : (tokenOwner.get(token) ?? "unknown"),
        key: key === null ? null : (keyOwner.get(key) ?? "unknown"),
      });
      if ([...refuse].some((root) => request.url.startsWith(root)))
        return new Response(null, { status: 401 });
    }
    const op = ops[name];
    const response = await op.fetch(request);
    if (request.url === new URL("token", op.issuer).href && response.ok && key) {
      if (name === "carol") return response;
      const issuedTo = owner ?? (sharedIssuer ? signingIn : name);
      keyOwner.set(key, issuedTo);
      const body = (await response.clone().json()) as { access_token?: string };
      if (body.access_token) tokenOwner.set(body.access_token, issuedTo);
    }
    return response;
  });
  vi.stubGlobal("fetch", transport);
  const storage = { sessions: createMemoryStore(), caches: createMemoryStore() };
  const popup = {
    getCode: vi.fn((url: URL, signal: AbortSignal) => ops[route(url.href)].getCode(url, signal)),
    close: vi.fn(),
  };
  // A fresh backend over the same storage is a reload (or another tab) of this browser profile.
  const backend = (extra: SolidBackendOptions = {}) =>
    new SolidBackend({
      createManager: (options) =>
        createAccountManager({
          ...options,
          clientId: alice.clientId,
          redirectUri: alice.redirectUri,
          storage,
        }),
      resolveTarget: async (input) =>
        input.startsWith("https://id.example/")
          ? { kind: "webid", webId: input }
          : { kind: "issuer", issuer: input },
      publicFetch: transport,
      isNativeApp: () => false,
      openPopup: () => popup,
      ...extra,
    });
  const signIn = async (shell: SolidBackend, name: Name, signal?: AbortSignal) => {
    signingIn = name;
    return await shell.signIn({ webId: webIds[name] }, signal ? { signal } : {});
  };
  /** Requests sent while `work` ran. */
  const during = async (work: () => Promise<unknown>) => {
    const start = sent.length;
    await work();
    return sent.slice(start);
  };
  const authorizations = () =>
    alice.stats.authorizations + (sharedIssuer ? 0 : bob.stats.authorizations);
  return {
    ops,
    roots,
    webIds,
    sent,
    refuse,
    storage,
    popup,
    backend,
    signIn,
    during,
    authorizations,
  };
}

/**
 * Credentials were sent, and every credential on these requests is `name`'s: its access token
 * with its own DPoP key. A request may go out anonymously first and be answered with a 401.
 */
function onlyFrom(requests: Sent[], name: Name) {
  expect(requests.some((request) => request.token !== null)).toBe(true);
  for (const request of requests)
    expect(request).toMatchObject(
      request.token === null ? { token: null, key: null } : { token: name, key: name },
    );
}

describe.each([
  ["separate providers", false],
  ["one shared provider", true],
])("two Solid accounts at once (%s)", (_label, sharedIssuer) => {
  it("adds a second account without signing the first out, and never mixes their credentials", async () => {
    const f = fixture({ sharedIssuer });
    const shell = f.backend();
    const alice = await f.signIn(shell, "alice");
    const bob = await f.signIn(shell, "bob");
    expect(alice).toMatchObject({ id: accountId(f.webIds.alice), storageUrl: f.roots.alice });
    expect(bob).toMatchObject({ id: accountId(f.webIds.bob), storageUrl: f.roots.bob });
    const asAlice = shell.fetchFor(alice);
    const asBob = shell.fetchFor(bob);

    // Interleaved requests: each handle uses only its own token and its own DPoP key.
    const aliceSent: Sent[] = [];
    const bobSent: Sent[] = [];
    const responses = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        index % 2 === 0
          ? f.during(async () => {
              const response = await asAlice(`${f.roots.alice}private-${index}`);
              expect(response.status).toBe(200);
            })
          : f.during(async () => {
              const response = await asBob(`${f.roots.bob}private-${index}`);
              expect(response.status).toBe(200);
            }),
      ),
    );
    for (const [index, requests] of responses.entries())
      (index % 2 === 0 ? aliceSent : bobSent).push(...requests);
    onlyFrom(
      f.sent.filter((request) => request.url.startsWith(f.roots.alice)),
      "alice",
    );
    onlyFrom(
      f.sent.filter((request) => request.url.startsWith(f.roots.bob)),
      "bob",
    );

    // A request made as Bob to Alice's storage never carries Alice's credentials.
    const crossed = await f.during(async () => {
      expect((await asBob(`${f.roots.alice}private`)).status).toBe(401);
    });
    expect(crossed.length).toBeGreaterThan(0);
    for (const request of crossed) {
      expect(request.token).not.toBe("alice");
      expect(request.key).not.toBe("alice");
    }
    const reverse = await f.during(async () => {
      expect((await asAlice(`${f.roots.bob}private`)).status).toBe(401);
    });
    for (const request of reverse) {
      expect(request.token).not.toBe("bob");
      expect(request.key).not.toBe("bob");
    }
  });

  it("switches back to a live account without authorizing again", async () => {
    const f = fixture({ sharedIssuer });
    const shell = f.backend();
    const alice = await f.signIn(shell, "alice");
    await f.signIn(shell, "bob");
    const before = f.authorizations();
    const opened = f.popup.getCode.mock.calls.length;
    expect(await f.signIn(shell, "alice")).toBe(alice);
    expect(f.authorizations()).toBe(before);
    expect(f.popup.getCode.mock.calls.length).toBe(opened);
    onlyFrom(
      await f.during(async () => {
        expect((await shell.fetchFor(alice)(`${f.roots.alice}x`)).status).toBe(200);
      }),
      "alice",
    );
  });

  it("restores both accounts after a reload with their own credentials", async () => {
    const f = fixture({ sharedIssuer });
    const first = f.backend();
    await f.signIn(first, "alice");
    await f.signIn(first, "bob");
    const reloaded = f.backend();
    const restored = await reloaded.restoreAll();
    expect(restored.map((account) => account.webId).sort()).toEqual(
      [f.webIds.alice, f.webIds.bob].sort(),
    );
    const byName = (name: Name) => {
      const account = restored.find((item) => item.webId === f.webIds[name]);
      if (!account) throw new Error(`${name} was not restored`);
      return account;
    };
    for (const name of ["alice", "bob"] as const)
      onlyFrom(
        await f.during(async () => {
          expect((await reloaded.fetchFor(byName(name))(`${f.roots[name]}r`)).status).toBe(200);
        }),
        name,
      );
    // Restore never opens the login UI.
    expect(
      f.popup.getCode.mock.calls.every(([url]) => url.searchParams.get("prompt") !== "none"),
    ).toBe(true);
  });

  it("signs out of one account only, revoking that account's grant", async () => {
    const f = fixture({ sharedIssuer });
    const shell = f.backend();
    const alice = await f.signIn(shell, "alice");
    const bob = await f.signIn(shell, "bob");
    const asAlice = shell.fetchFor(alice);
    const revocations = f.ops.alice.stats.revocations + f.ops.bob.stats.revocations;
    await shell.signOut(alice);
    expect(f.ops.alice.stats.revocations + f.ops.bob.stats.revocations).toBe(revocations + 1);
    await expect(asAlice(`${f.roots.alice}x`)).rejects.toThrow("Sign in to continue");
    await expect(shell.fetchFor(alice)(`${f.roots.alice}x`)).rejects.toThrow("Sign in to continue");
    onlyFrom(
      await f.during(async () => {
        expect((await shell.fetchFor(bob)(`${f.roots.bob}x`)).status).toBe(200);
      }),
      "bob",
    );
    const reloaded = await f.backend().restoreAll();
    expect(reloaded.map((account) => account.webId)).toEqual([f.webIds.bob]);
  });

  it("ends only the expired account and reauthenticates that account by its WebID", async () => {
    const f = fixture({ sharedIssuer });
    const shell = f.backend();
    const expired = vi.fn();
    shell.onExpired(expired);
    const alice = await f.signIn(shell, "alice");
    const bob = await f.signIn(shell, "bob");
    const oldAlice = shell.fetchFor(alice);
    // Alice's own storage refuses her credentials; requests never prompt, so her session ends.
    f.refuse.add(f.roots.alice);
    expect((await oldAlice(`${f.roots.alice}x`)).status).toBe(401);
    expect(expired).toHaveBeenCalledExactlyOnceWith(alice.id);
    await expect(oldAlice(`${f.roots.alice}x`)).rejects.toThrow("Sign in to continue");
    onlyFrom(
      await f.during(async () => {
        expect((await shell.fetchFor(bob)(`${f.roots.bob}x`)).status).toBe(200);
      }),
      "bob",
    );
    f.refuse.clear();
    const before = f.authorizations();
    const again = await f.signIn(shell, "alice");
    expect(f.authorizations()).toBe(before + 1);
    expect(again).toMatchObject({ id: alice.id, webId: alice.webId });
    // The old handle stays dead; a new one carries the new grant, still Alice's alone.
    await expect(oldAlice(`${f.roots.alice}x`)).rejects.toThrow("Sign in to continue");
    onlyFrom(
      await f.during(async () => {
        expect((await shell.fetchFor(again)(`${f.roots.alice}x`)).status).toBe(200);
      }),
      "alice",
    );
  });
});

it("ends an account whose credentials pod-auth dropped in another tab, leaving the other", async () => {
  const f = fixture();
  const shell = f.backend();
  const expired = vi.fn();
  shell.onExpired(expired);
  const alice = await f.signIn(shell, "alice");
  const bob = await f.signIn(shell, "bob");
  // Another tab signs Alice out: her scope's credentials disappear from shared storage.
  const other = f.backend();
  await other.restoreAll();
  await other.signOut(alice);
  await expect(shell.fetchFor(alice)(`${f.roots.alice}x`)).rejects.toThrow();
  await vi.waitFor(() => expect(expired).toHaveBeenCalledWith(alice.id));
  expect(expired).not.toHaveBeenCalledWith(bob.id);
  onlyFrom(
    await f.during(async () => {
      expect((await shell.fetchFor(bob)(`${f.roots.bob}x`)).status).toBe(200);
    }),
    "bob",
  );
});

it("revokes an account that is remembered but not live in this tab when signing it out", async () => {
  const f = fixture();
  const first = f.backend();
  const alice = await f.signIn(first, "alice");
  await f.signIn(first, "bob");
  const revocations = f.ops.alice.stats.revocations;
  // A fresh tab that has not restored yet still purges Alice's grant, and only hers.
  await f.backend().signOut(alice);
  expect(f.ops.alice.stats.revocations).toBe(revocations + 1);
  expect((await f.backend().restoreAll()).map((account) => account.webId)).toEqual([f.webIds.bob]);
});

it("signs an account in again whose refresh persistently fails with invalid_client", async () => {
  const f = fixture();
  const first = f.backend();
  await f.signIn(first, "alice");
  await f.signIn(first, "bob");
  f.ops.alice.failRefresh("invalid_client");
  const reloaded = f.backend();
  expect((await reloaded.restoreAll()).map((account) => account.webId)).toEqual([f.webIds.bob]);
  const before = f.authorizations();
  const alice = await f.signIn(reloaded, "alice");
  expect(f.authorizations()).toBe(before + 1);
  onlyFrom(
    await f.during(async () => {
      expect((await reloaded.fetchFor(alice)(`${f.roots.alice}x`)).status).toBe(200);
    }),
    "alice",
  );
  f.ops.alice.failRefresh();
  expect((await f.backend().restoreAll()).map((account) => account.webId).sort()).toEqual(
    [f.webIds.alice, f.webIds.bob].sort(),
  );
});

it("removes a discarded sign-in from pod-auth, so a reload does not list it again", async () => {
  const f = fixture();
  const shell = f.backend();
  const expired = vi.fn();
  shell.onExpired(expired);
  const alice = await f.signIn(shell, "alice");
  const bob = await f.signIn(shell, "bob");
  const revocations = f.ops.alice.stats.revocations + f.ops.bob.stats.revocations;
  // The accounts provider discarded Bob's sign-in after pod-auth committed it: "sign out of
  // all" won while his profile was loading, so the provider never listed him.
  // Called as the provider calls it: `discard` is optional on a backend.
  const asBackend: SessionBackend = shell;
  asBackend.discard?.(bob);
  await expect(shell.fetchFor(bob)(`${f.roots.bob}x`)).rejects.toThrow("Sign in to continue");
  await vi.waitFor(() =>
    expect(f.ops.alice.stats.revocations + f.ops.bob.stats.revocations).toBe(revocations + 1),
  );
  // The provider does not list him, so there is nothing to report as expired.
  expect(expired).not.toHaveBeenCalled();
  onlyFrom(
    await f.during(async () => {
      expect((await shell.fetchFor(alice)(`${f.roots.alice}x`)).status).toBe(200);
    }),
    "alice",
  );
  expect((await f.backend().restoreAll()).map((account) => account.webId)).toEqual([
    f.webIds.alice,
  ]);

  // Only the sign-in that was discarded goes: Bob signs in again, and the earlier result
  // (discarded a second time, say) no longer names his session.
  const again = await f.signIn(shell, "bob");
  asBackend.discard?.(bob);
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect((await shell.fetchFor(again)(`${f.roots.bob}x`)).status).toBe(200);
  expect(f.ops.alice.stats.revocations + f.ops.bob.stats.revocations).toBe(revocations + 1);
  expect((await f.backend().restoreAll()).map((account) => account.webId).sort()).toEqual(
    [f.webIds.alice, f.webIds.bob].sort(),
  );
});

it("authorizes anew when the same WebID signs in while its discarded grant is still being removed", async () => {
  const f = fixture();
  // A session store that takes 30 ms per operation stands in for pod-auth's manager lock held
  // by another tab: the discarded grant stays in `accounts()` until its removal is persisted.
  const wait = () => new Promise((resolve) => setTimeout(resolve, 30));
  const sessions = f.storage.sessions;
  const slow: typeof f.storage = {
    ...f.storage,
    sessions: {
      getItem: async (key) => {
        await wait();
        return sessions.getItem(key);
      },
      setItem: async (key, value) => {
        await wait();
        return sessions.setItem(key, value);
      },
      removeItem: async (key) => {
        await wait();
        return sessions.removeItem(key);
      },
    },
  };
  const shell = f.backend({
    createManager: (options) =>
      createAccountManager({
        ...options,
        clientId: f.ops.alice.clientId,
        redirectUri: f.ops.alice.redirectUri,
        storage: slow,
      }),
  });
  const expired = vi.fn();
  shell.onExpired(expired);
  await f.signIn(shell, "alice");
  const bob = await f.signIn(shell, "bob");
  const before = f.authorizations();
  const revocations = f.ops.bob.stats.revocations;
  shell.discard(bob);
  // Straight after the discard: the dying grant must not be revived as a remembered session.
  const again = await f.signIn(shell, "bob");
  expect(again).not.toBe(bob);
  expect(f.authorizations()).toBe(before + 1);
  onlyFrom(
    await f.during(async () => {
      expect((await shell.fetchFor(again)(`${f.roots.bob}x`)).status).toBe(200);
    }),
    "bob",
  );
  // The removal of the discarded grant lands and leaves the new sign-in alone.
  await vi.waitFor(() => expect(f.ops.bob.stats.revocations).toBe(revocations + 1));
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect((await shell.fetchFor(again)(`${f.roots.bob}x`)).status).toBe(200);
  expect(expired).not.toHaveBeenCalled();
  expect(f.ops.bob.stats.revocations).toBe(revocations + 1);
  expect((await f.backend().restoreAll()).map((account) => account.webId).sort()).toEqual(
    [f.webIds.alice, f.webIds.bob].sort(),
  );
});

describe("a discarded sign-in whose removal did not complete", () => {
  /** This origin's `localStorage`, shared by every backend of a fixture as by reloads. */
  function browserStorage() {
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    });
    return values;
  }

  it("is not listed after a reload when the store refused the removal, and is removed then", async () => {
    const f = fixture();
    const values = browserStorage();
    // The session store refuses writes for a while (the removal's pointer write among them).
    let refuseWrites = false;
    const sessions = f.storage.sessions;
    const flaky: typeof f.storage = {
      ...f.storage,
      sessions: {
        getItem: (key) => sessions.getItem(key),
        setItem: async (key, value) => {
          if (refuseWrites) throw new Error("write refused");
          return sessions.setItem(key, value);
        },
        removeItem: (key) => sessions.removeItem(key),
      },
    };
    const createManager: SolidBackendOptions["createManager"] = (options) =>
      createAccountManager({
        ...options,
        clientId: f.ops.alice.clientId,
        redirectUri: f.ops.alice.redirectUri,
        storage: flaky,
      });
    const shell = f.backend({ createManager });
    await f.signIn(shell, "alice");
    const bob = await f.signIn(shell, "bob");
    const revocations = f.ops.bob.stats.revocations;
    refuseWrites = true;
    shell.discard(bob);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(f.ops.bob.stats.revocations).toBe(revocations); // The removal failed.
    const kept = values.get(PENDING_DISCARDS_KEY);
    refuseWrites = false;

    // After a reload Bob is not listed, and his stored session is removed and revoked.
    const reloaded = f.backend({ createManager });
    expect((await reloaded.restoreAll()).map((account) => account.webId)).toEqual([f.webIds.alice]);
    // What was kept names the grant only: pod-auth's ID for it, no WebID, token or key.
    expect(JSON.parse(kept ?? "null")).toEqual([
      expect.stringMatching(/^pod-auth-grant:[0-9a-f]{64}$/),
    ]);
    await vi.waitFor(() => expect(f.ops.bob.stats.revocations).toBe(revocations + 1));
    await vi.waitFor(() => expect(values.has(PENDING_DISCARDS_KEY)).toBe(false));
    expect((await f.backend().restoreAll()).map((account) => account.webId)).toEqual([
      f.webIds.alice,
    ]);
    // Signing in as Bob afterwards is an ordinary new sign-in, listed after the next reload.
    const before = f.authorizations();
    await f.signIn(reloaded, "bob");
    expect(f.authorizations()).toBe(before + 1);
    expect((await f.backend().restoreAll()).map((account) => account.webId).sort()).toEqual(
      [f.webIds.alice, f.webIds.bob].sort(),
    );
  });

  it("is not listed after a reload when the page closed before the removal ran", async () => {
    const f = fixture();
    const values = browserStorage();
    // The removal stays queued behind pod-auth's lock until the page is gone.
    const shell = f.backend({
      createManager: (options) => ({
        ...createAccountManager({
          ...options,
          clientId: f.ops.alice.clientId,
          redirectUri: f.ops.alice.redirectUri,
          storage: f.storage,
        }),
        remove: () => new Promise<void>(() => {}),
      }),
    });
    await f.signIn(shell, "alice");
    const bob = await f.signIn(shell, "bob");
    const revocations = f.ops.bob.stats.revocations;
    shell.discard(bob);
    expect(values.has(PENDING_DISCARDS_KEY)).toBe(true);

    const reloaded = f.backend();
    expect((await reloaded.restoreAll()).map((account) => account.webId)).toEqual([f.webIds.alice]);
    await vi.waitFor(() => expect(f.ops.bob.stats.revocations).toBe(revocations + 1));
    await vi.waitFor(() => expect(values.has(PENDING_DISCARDS_KEY)).toBe(false));
  });

  it("keeps other tabs' records, bounds the list and ignores a value that is not a list", async () => {
    const f = fixture();
    const values = browserStorage();
    const others = Array.from({ length: 40 }, (_item, index) => `other-${index}`);
    values.set(PENDING_DISCARDS_KEY, JSON.stringify(others));
    const shell = f.backend();
    await f.signIn(shell, "alice");
    const bob = await f.signIn(shell, "bob");
    const revocations = f.ops.bob.stats.revocations;
    shell.discard(bob);
    expect(JSON.parse(values.get(PENDING_DISCARDS_KEY) ?? "[]")).toHaveLength(32);
    await vi.waitFor(() => expect(f.ops.bob.stats.revocations).toBe(revocations + 1));
    // Its own record is taken back; the others stay.
    await vi.waitFor(() =>
      expect(JSON.parse(values.get(PENDING_DISCARDS_KEY) ?? "[]")).toEqual(others.slice(-31)),
    );
    values.set(PENDING_DISCARDS_KEY, JSON.stringify({ not: "a list" }));
    expect((await f.backend().restoreAll()).map((account) => account.webId)).toEqual([
      f.webIds.alice,
    ]);
  });
});

it("keeps the first account when adding a second is cancelled or refused", async () => {
  const f = fixture();
  const shell = f.backend();
  const alice = await f.signIn(shell, "alice");
  const controller = new AbortController();
  f.popup.getCode.mockImplementationOnce(async () => {
    controller.abort();
    throw new SignInError("cancelled");
  });
  await expect(f.signIn(shell, "bob", controller.signal)).rejects.toEqual(
    new SignInError("cancelled"),
  );
  onlyFrom(
    await f.during(async () => {
      expect((await shell.fetchFor(alice)(`${f.roots.alice}x`)).status).toBe(200);
    }),
    "alice",
  );
  expect((await f.backend().restoreAll()).map((account) => account.webId)).toEqual([
    f.webIds.alice,
  ]);
});

describe("fails closed", () => {
  it.each([
    [401, "profile-closed"],
    [403, "profile-closed"],
    [404, "failed"],
    [503, "failed"],
  ] as const)("tells a profile that isn't public from other trouble: %i is %s", async (status, code) => {
    const f = fixture();
    const transport = globalThis.fetch;
    const profile = f.webIds.alice.split("#")[0];
    const refused = vi.fn(async () => new Response(null, { status }));
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
      (input instanceof Request ? input.url : String(input)) === profile
        ? refused()
        : transport(input, init),
    );
    // The provider's address was given, so the account is known only once it has answered.
    await expect(f.backend().signIn({ issuer: f.ops.alice.issuer })).rejects.toMatchObject({
      code,
    });
    expect(f.authorizations()).toBe(1);
    expect(refused).toHaveBeenCalled();
  });

  it("refuses unknown, altered and non-Solid accounts before any request", async () => {
    const f = fixture();
    const shell = f.backend();
    const alice = await f.signIn(shell, "alice");
    const bob = await f.signIn(shell, "bob");
    const unknown: SuiteAccount = { ...alice, id: "solid:https://id.example/carol#me" };
    const variants: SuiteAccount[] = [
      unknown,
      { ...alice, webId: bob.webId },
      { ...alice, storageUrl: bob.storageUrl },
      { ...alice, issuer: "https://other-op.example/" },
      { ...alice, kind: "demo" },
      { ...bob, id: alice.id },
    ];
    for (const account of variants) {
      const sent = await f.during(async () => {
        await expect(shell.fetchFor(account)(`${f.roots.alice}x`)).rejects.toThrow(
          "Sign in to continue",
        );
      });
      expect(sent).toEqual([]);
      await expect(shell.grantResource(account, "https://pod.example/carol/")).rejects.toThrow(
        "Sign in to continue",
      );
    }
  });

  it("never opens the login UI outside an explicit sign-in", async () => {
    const f = fixture();
    const shell = f.backend();
    await f.signIn(shell, "alice");
    const calls = f.popup.getCode.mock.calls.length;
    // A reload restores without UI, even when the provider would ask for interaction.
    await f.backend().restoreAll();
    expect(f.popup.getCode.mock.calls.length).toBe(calls);
  });

  it("never lends another account's sign-in window to a request with no extra origins", async () => {
    const f = fixture();
    const shell = f.backend();
    const expired = vi.fn();
    shell.onExpired(expired);
    const alice = await f.signIn(shell, "alice");
    const release = Promise.withResolvers<void>();
    f.popup.getCode.mockImplementationOnce(async (url, signal) => {
      await release.promise;
      return await f.ops.bob.getCode(url, signal);
    });
    const calls = f.popup.getCode.mock.calls.length;
    const adding = f.signIn(shell, "bob");
    await vi.waitFor(() => expect(f.popup.getCode.mock.calls.length).toBe(calls + 1));
    // Bob's window is open. Alice's storage refuses her credentials on a push-style request and
    // her provider will not renew them: only an interactive fetch would start a code flow.
    f.refuse.add(f.roots.alice);
    f.ops.alice.failRefresh("invalid_grant");
    // Her session ends (pod-auth reports the failed renewal) instead of starting a code flow.
    await expect(
      shell.fetchFor(alice, { extraResourceOrigins: [] })(`${f.roots.alice}x`),
    ).rejects.toThrow("Sign in to continue");
    expect(expired).toHaveBeenCalledExactlyOnceWith(alice.id);
    expect(f.popup.getCode.mock.calls.length).toBe(calls + 1);
    release.resolve();
    await expect(adding).resolves.toMatchObject({ webId: f.webIds.bob });
  });

  it("refuses a second sign-in while one is in progress", async () => {
    const f = fixture();
    const shell = f.backend();
    const release = Promise.withResolvers<void>();
    f.popup.getCode.mockImplementationOnce(async (url, signal) => {
      await release.promise;
      return await f.ops.alice.getCode(url, signal);
    });
    const first = f.signIn(shell, "alice");
    await vi.waitFor(() => expect(f.popup.getCode).toHaveBeenCalled());
    await expect(f.signIn(shell, "bob")).rejects.toEqual(new SignInError("in-progress"));
    release.resolve();
    await expect(first).resolves.toMatchObject({ webId: f.webIds.alice });
  });

  it("refuses and removes an identity without exactly one storage, keeping the other account", async () => {
    const f = fixture();
    const shell = f.backend();
    const alice = await f.signIn(shell, "alice");
    await expect(shell.signIn({ webId: "https://id.example/carol#me" })).rejects.toEqual(
      new SignInError("invalid-identity"),
    );
    expect((await f.backend().restoreAll()).map((account) => account.webId)).toEqual([
      f.webIds.alice,
    ]);
    expect((await shell.fetchFor(alice)(`${f.roots.alice}x`)).status).toBe(200);
  });
});

describe("purging the single-session backend's credentials", () => {
  function storageStub() {
    const values = new Map<string, string>();
    const local = {
      getItem: vi.fn((key: string) => values.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => {
        values.set(key, value);
      }),
    };
    vi.stubGlobal("localStorage", local);
    return { values, local };
  }

  it("revokes the legacy grant once, without touching the manager's accounts", async () => {
    const { values } = storageStub();
    const f = fixture();
    // The pre-SH-03 core: unscoped, in the same browser storage as the manager.
    const legacyCore = (options: Parameters<typeof createPodAuth>[0]) =>
      createPodAuth({
        ...options,
        clientId: f.ops.alice.clientId,
        redirectUri: f.ops.alice.redirectUri,
        storage: f.storage,
      });
    const old = legacyCore({
      clientId: "",
      redirectUri: "",
      ui: {
        getWebId: async () => f.webIds.bob,
        getCode: (url, signal) => f.ops.bob.getCode(url, signal),
      },
    });
    await old.login({ webId: f.webIds.bob });
    expect(await old.remembered()).toHaveLength(1);
    old.dispose?.();
    // Alice is already in the manager's namespace (signed in by an earlier start).
    const first = f.backend();
    await f.signIn(first, "alice");

    const createLegacyAuth = vi.fn(legacyCore);
    const revocations = f.ops.bob.stats.revocations;
    const shell = f.backend({ createLegacyAuth });
    const restored = await shell.restoreAll();
    await shell.legacyCleanup();
    expect(createLegacyAuth).toHaveBeenCalledOnce();
    expect(f.ops.bob.stats.revocations).toBe(revocations + 1);
    expect(values.get(LEGACY_PURGED_KEY)).toBe("1");
    const reread = legacyCore({
      clientId: "",
      redirectUri: "",
      ui: { getWebId: async () => "", getCode: async () => "" },
    });
    expect(await reread.remembered()).toEqual([]);
    expect(await reread.restore()).toBeNull();
    // The manager's account is untouched, before and after a reload.
    expect(restored.map((account) => account.webId)).toEqual([f.webIds.alice]);
    for (const shellAfter of [shell, f.backend({ createLegacyAuth })]) {
      const [alice] = await shellAfter.restoreAll();
      if (!alice) throw new Error("Alice was not restored");
      onlyFrom(
        await f.during(async () => {
          expect((await shellAfter.fetchFor(alice)(`${f.roots.alice}x`)).status).toBe(200);
        }),
        "alice",
      );
      await shellAfter.legacyCleanup();
    }
    // Once per browser profile: the marker stops later starts from creating a legacy core.
    expect(createLegacyAuth).toHaveBeenCalledOnce();
  });

  it("treats a failed cleanup as non-fatal and retries it on a later start", async () => {
    const { values } = storageStub();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const f = fixture();
    const failing = {
      logout: vi.fn(async () => {
        throw new Error("revocation endpoint unreachable");
      }),
      dispose: vi.fn(),
    } as unknown as PodAuth;
    const createLegacyAuth = vi.fn(() => failing);
    const shell = f.backend({ createLegacyAuth });
    const alice = await f.signIn(shell, "alice");
    await shell.legacyCleanup();
    expect(failing.logout).toHaveBeenCalledOnce();
    expect(failing.dispose).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledOnce();
    expect(values.has(LEGACY_PURGED_KEY)).toBe(false);
    // Signing in and requests were unaffected.
    expect((await shell.fetchFor(alice)(`${f.roots.alice}x`)).status).toBe(200);
    // A construction failure is just as harmless; the next start tries again.
    const throwing = vi.fn(() => {
      throw new TypeError("storage blocked");
    });
    const next = f.backend({ createLegacyAuth: throwing });
    expect((await next.restoreAll()).map((account) => account.webId)).toEqual([f.webIds.alice]);
    await next.legacyCleanup();
    expect(throwing).toHaveBeenCalledOnce();
    expect(values.has(LEGACY_PURGED_KEY)).toBe(false);
    warn.mockRestore();
  });
});

describe("a session that cannot be checked at start-up", () => {
  /** Alice and Bob signed in on an earlier visit; `alice` says how her provider answers now. */
  async function reloaded() {
    const f = fixture();
    const first = f.backend();
    const alice = await f.signIn(first, "alice");
    const bob = await f.signIn(first, "bob");
    const network: { alice: "up" | "down" | "silent" } = { alice: "up" };
    const reachable = globalThis.fetch;
    const token = new URL("token", f.ops.alice.issuer).href;
    vi.stubGlobal("fetch", (async (input, init) => {
      const request = new Request(input, init);
      if (network.alice !== "up" && request.url === token) {
        if (network.alice === "down") throw new TypeError("Failed to fetch");
        await new Promise<never>((_resolve, reject) => {
          request.signal.addEventListener("abort", () => reject(request.signal.reason));
        });
      }
      return await reachable(request);
    }) satisfies typeof fetch);
    return { f, alice, bob, network, shell: f.backend() };
  }

  it("tells an unreachable provider from an ended grant, and restores on a later try", async () => {
    const { f, alice, bob, network, shell } = await reloaded();
    network.alice = "down";
    const heard = vi.fn();
    expect((await shell.restoreAll(heard)).map(({ id }) => id)).toEqual([bob.id]);
    expect(heard.mock.calls.map(([account]) => account.id)).toEqual([bob.id]);
    expect(shell.unverified(alice)).toBe(true);
    expect(shell.unverified(bob)).toBe(false);
    // An unverified account holds no credentials.
    const sent = await f.during(() =>
      expect(shell.fetchFor(alice)(`${f.roots.alice}x`)).rejects.toThrow("Sign in to continue"),
    );
    expect(sent).toEqual([]);

    const bobFetch = shell.fetchFor(bob);
    network.alice = "up";
    heard.mockClear();
    expect((await shell.restoreAll(heard, { again: true })).map(({ id }) => id).sort()).toEqual(
      [alice.id, bob.id].sort(),
    );
    expect(heard.mock.calls.map(([account]) => account.id).sort()).toEqual(
      [alice.id, bob.id].sort(),
    );
    expect(shell.unverified(alice)).toBe(false);
    onlyFrom(await f.during(() => shell.fetchFor(alice)(`${f.roots.alice}x`)), "alice");
    // The account that was live all along keeps its session.
    expect((await bobFetch(`${f.roots.bob}x`)).status).toBe(200);
  });

  it("does not wait for a check that can never run, as when sign-in cannot start here", async () => {
    const f = fixture();
    const shell = f.backend({
      createManager: () => {
        throw new TypeError("redirectUri requires HTTPS");
      },
    });
    const { alice } = await reloaded();
    await expect(shell.restoreAll()).rejects.toThrow("redirectUri requires HTTPS");
    expect(shell.unverified(alice)).toBe(false);
  });

  it("reports a refused grant as ended, not as unverified, and never tries it again", async () => {
    const { f, alice, bob, shell } = await reloaded();
    f.ops.alice.failRefresh("invalid_grant");
    expect((await shell.restoreAll()).map(({ id }) => id)).toEqual([bob.id]);
    expect(shell.unverified(alice)).toBe(false);
    expect((await shell.restoreAll(undefined, { again: true })).map(({ id }) => id)).toEqual([
      bob.id,
    ]);
    expect(shell.unverified(alice)).toBe(false);
  });

  it("hands over the other accounts while one provider does not answer, and then gives up on it", async () => {
    const { alice, bob, network, shell } = await reloaded();
    // Only the wait for a silent provider is shortened.
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    const limits = vi
      .spyOn(AbortSignal, "timeout")
      .mockImplementation((ms) => timeout(ms === RESTORE_TIMEOUT_MS ? 300 : ms));
    try {
      network.alice = "silent";
      const heard = vi.fn();
      let settled = false;
      const restoring = shell.restoreAll(heard).finally(() => {
        settled = true;
      });
      await vi.waitFor(() => expect(heard).toHaveBeenCalledOnce());
      expect(heard.mock.calls[0]?.[0].id).toBe(bob.id);
      expect(settled).toBe(false);
      // A second listener (StrictMode) hears of it too, and `again` joins the same round.
      const late = vi.fn();
      const joined = shell.restoreAll(late, { again: true });
      expect(late.mock.calls.map(([account]) => account.id)).toEqual([bob.id]);
      expect((await restoring).map(({ id }) => id)).toEqual([bob.id]);
      expect(await joined).toEqual(await restoring);
      expect(shell.unverified(alice)).toBe(true);
    } finally {
      limits.mockRestore();
    }
  });

  it("does not revive a session that its storage refused when it tries again", async () => {
    const { f, alice, bob, shell } = await reloaded();
    await shell.restoreAll();
    f.refuse.add(f.roots.alice);
    await shell.fetchFor(alice)(`${f.roots.alice}x`);
    expect(shell.unverified(alice)).toBe(false);
    f.refuse.clear();
    expect((await shell.restoreAll(undefined, { again: true })).map(({ id }) => id)).toEqual([
      bob.id,
    ]);
  });

  /** One tab of this browser profile, which can close with its work unfinished. */
  function tab(f: ReturnType<typeof fixture>) {
    let manager: AccountManager | undefined;
    const shell = f.backend({
      createManager: (options) => {
        manager = createAccountManager({
          ...options,
          clientId: f.ops.alice.clientId,
          redirectUri: f.ops.alice.redirectUri,
          storage: f.storage,
        });
        return manager;
      },
    });
    return { shell, close: () => manager?.dispose() };
  }
  const ids = (accounts: SuiteAccount[]) => accounts.map(({ id }) => id);
  /** Resolves only if `work` needs no answer from a provider that never gives one. */
  const promptly = <T>(work: Promise<T>) =>
    Promise.race([
      work,
      new Promise<never>((_resolve, reject) => {
        setTimeout(() => reject(new Error("still waiting")), 5_000);
      }),
    ]);

  it("signs an unchecked account out for good while its provider is silent", async () => {
    const { f, alice, bob, network } = await reloaded();
    network.alice = "silent";
    const first = tab(f);
    const heard = vi.fn();
    void first.shell.restoreAll(heard).catch(() => {});
    await vi.waitFor(() => expect(heard).toHaveBeenCalledOnce());
    expect(first.shell.unverified(alice)).toBe(true);
    await promptly(first.shell.signOut(alice));
    expect(first.shell.unverified(alice)).toBe(false);
    first.close();
    network.alice = "up";
    expect(ids(await tab(f).shell.restoreAll())).toEqual([bob.id]);
    expect(f.ops.alice.stats.revocations).toBeGreaterThan(0);
  });

  it("signs one account out for good while another account's check hangs", async () => {
    const { f, alice, bob, network } = await reloaded();
    network.alice = "silent";
    const first = tab(f);
    const heard = vi.fn();
    void first.shell.restoreAll(heard).catch(() => {});
    await vi.waitFor(() => expect(heard).toHaveBeenCalledOnce());
    await promptly(first.shell.signOut(bob));
    first.close();
    network.alice = "up";
    expect(ids(await tab(f).shell.restoreAll())).toEqual([alice.id]);
  });

  it("reports a refused grant at once, not when the slowest provider has answered", async () => {
    const { f, bob, network, shell } = await reloaded();
    network.alice = "silent";
    f.ops.bob.failRefresh("invalid_grant");
    const ended = vi.fn();
    shell.onExpired(ended);
    let settled = false;
    void shell.restoreAll().finally(() => {
      settled = true;
    });
    await vi.waitFor(() => expect(ended).toHaveBeenCalledExactlyOnceWith(bob.id));
    expect(settled).toBe(false);
  });

  it("lets go of an account that another tab signed out, never of a newer sign-in", async () => {
    const { f, alice, bob, network } = await reloaded();
    network.alice = "down";
    const first = tab(f);
    const second = tab(f);
    await first.shell.restoreAll();
    await second.shell.restoreAll();
    await first.shell.signOut(alice);
    second.shell.signedOutElsewhere(alice);
    expect(second.shell.unverified(alice)).toBe(false);

    // Bob is live in the second tab, and signs in anew in the first before that tab hears of it.
    const held = second.shell.fetchFor(bob);
    await first.shell.signOut(bob);
    network.alice = "up";
    await f.signIn(first.shell, "bob");
    second.shell.signedOutElsewhere(bob);
    await expect(held(`${f.roots.bob}x`)).rejects.toThrow("Sign in to continue");
    expect(await second.shell.restoreAll(undefined, { again: true })).toEqual([]);
    expect((await first.shell.fetchFor(bob)(`${f.roots.bob}x`)).status).toBe(200);
    expect(ids(await tab(f).shell.restoreAll())).toEqual([bob.id]);
  });
});

it("lists every stored sign-in, another tab's included, and can end one it never restored", async () => {
  const f = fixture();
  const first = f.backend();
  const alice = await f.signIn(first, "alice");
  await f.signIn(f.backend(), "bob");
  const remembered = await first.storedAccounts();
  expect(remembered.map(({ webId }) => webId).sort()).toEqual(Object.values(f.webIds).sort());
  expect(remembered).toContain(alice);
  for (const account of remembered) expect(await first.signOut(account)).toBeUndefined();
  expect(f.ops.bob.stats.revocations).toBeGreaterThan(0);
  const reload = f.backend();
  expect(await reload.storedAccounts()).toEqual([]);
  expect(await reload.restoreAll()).toEqual([]);
});
