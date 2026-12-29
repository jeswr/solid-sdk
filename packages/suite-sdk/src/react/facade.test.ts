// AUTHORED-BY Claude Opus 5.5
import "fake-indexeddb/auto";
import { Blob as NodeBlob } from "node:buffer";
import { StorageError } from "@jeswr/storage-client";
import { IDBFactory } from "fake-indexeddb";
import { act, createElement, type ReactNode, StrictMode, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type AccountsSession, useAccounts } from "../accounts.js";
import { classifyError, SessionExpiredError } from "../errors.js";
import { createFakeSuite, type FakeSuiteOptions } from "../testing.js";
import type { Session } from "./context.js";
import {
  type SuiteStorage,
  type UseCapabilitiesResult,
  useCapabilities,
  useSession,
  useStorage,
} from "./hooks.js";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ALICE = "https://alice.example/profile/card#me";
const BOB = "https://bob.example/profile/card#me";
const ALICE_ROOT = "https://alice.example/";
const BOB_ROOT = "https://bob.example/";
const TWO = { accounts: [{ webId: ALICE, name: "Alice" }, { webId: BOB }] };

let root: Root | undefined;

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
  // jsdom's Blob has no stream(); the memory backend streams bodies.
  vi.stubGlobal("Blob", NodeBlob);
  // One realm for bytes: structuredClone (fake-indexeddb) and TextEncoder make Node's.
  vi.stubGlobal("Uint8Array", new TextEncoder().encode("").constructor);
});
afterEach(async () => {
  if (root) await act(async () => root?.unmount());
  root = undefined;
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function settle(rounds = 4): Promise<void> {
  for (let round = 0; round < rounds; round++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
}

async function mount(node: ReactNode): Promise<void> {
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root?.render(createElement(StrictMode, null, node)));
  await settle();
}

interface Seen {
  session: Session;
  accounts: AccountsSession;
  storage: SuiteStorage;
  caps: UseCapabilitiesResult;
}

function harness(options: FakeSuiteOptions = {}, extra?: () => void) {
  const fake = createFakeSuite(options);
  const seen = {} as Seen;
  function Probe() {
    seen.session = useSession();
    seen.accounts = useAccounts();
    seen.storage = useStorage();
    seen.caps = useCapabilities();
    extra?.();
    return null;
  }
  return { fake, seen, Probe };
}

describe.each(["solid", "lws"] as const)("on %s", (protocol) => {
  it("signs in, then lists a container through useStorage", async () => {
    const { fake, seen, Probe } = harness({ protocol, signedIn: [] });
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(seen.session.status).toBe("signed-out");
    expect(seen.session.account).toBeUndefined();
    await act(async () => seen.session.signIn());
    await settle();
    expect(seen.session.status).toBe("signed-in");
    expect(seen.session.account).toEqual({
      webId: ALICE,
      issuer: "https://alice.example",
      storages: [ALICE_ROOT],
      protocol,
    });
    expect(seen.caps.loading).toBe(false);
    expect(seen.caps.caps?.protocol).toBe(protocol);
    expect(seen.storage.root).toBe(ALICE_ROOT);
    expect(seen.storage.protocol).toBe(protocol);
    expect(seen.storage.client).toBeDefined();
    expect(seen.storage.isWithinStorage(`${ALICE_ROOT}x`)).toBe(true);
    await seen.storage.create(ALICE_ROOT, "hello", { contentType: "text/plain", name: "a.txt" });
    const page = await seen.storage.list(ALICE_ROOT);
    expect(page.items).toHaveLength(1);
    expect(await seen.storage.listAll(ALICE_ROOT)).toHaveLength(1);
  });
});

describe("session", () => {
  it("restores, reports restoring first, and exposes the session fetch", async () => {
    const { fake, seen, Probe } = harness();
    let release: () => void = () => {};
    const restoreAll = fake.manager.restoreAll;
    fake.manager.restoreAll = async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return restoreAll();
    };
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(seen.session.status).toBe("restoring");
    expect(seen.caps.loading).toBe(true);
    expect(seen.caps.caps).toBeUndefined();
    await act(async () => release());
    await settle();
    expect(seen.session.status).toBe("signed-in");
    const response = await seen.session.fetch(`${ALICE_ROOT}x`);
    expect(response.status).toBe(204);
  });

  it("signs in with the provider's idp, an issuer or a WebID hint", async () => {
    const { fake, seen, Probe } = harness({ ...TWO, signedIn: [] });
    await mount(createElement(fake.Provider, { idp: "https://bob.example" }, createElement(Probe)));
    await act(async () => seen.session.signIn());
    await settle();
    expect(seen.session.account?.webId).toBe(BOB);
    await act(async () => seen.session.signIn({ issuer: "https://alice.example" }));
    await settle();
    expect(seen.session.account?.webId).toBe(ALICE);
    await act(async () => seen.session.signIn({ webId: BOB, issuer: "https://bob.example" }));
    await settle();
    expect(seen.session.account?.webId).toBe(BOB);
    await expect(seen.session.signIn({ webId: "https://nobody.example/#me" })).rejects.toThrow();
  });

  it("signs out the active account, then every account", async () => {
    const { fake, seen, Probe } = harness(TWO);
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(seen.accounts.accounts).toHaveLength(2);
    await act(async () => seen.session.signOut());
    await settle();
    expect(seen.session.account?.webId).toBe(BOB);
    await act(async () => seen.session.signIn({ webId: ALICE }));
    await act(async () => seen.session.signOut({ all: true }));
    await settle();
    expect(seen.session.status).toBe("signed-out");
    expect(seen.accounts.accounts).toEqual([]);
    // Signed out: nothing to remove.
    await act(async () => seen.session.signOut());
    expect(seen.session.status).toBe("signed-out");
  });

  it("follows the active account; a retained façade never reaches the next one", async () => {
    const { fake, seen, Probe } = harness(TWO);
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    const aliceStorage = seen.storage;
    await act(async () => seen.accounts.switchTo(BOB));
    await settle();
    expect(seen.session.account?.webId).toBe(BOB);
    expect(seen.storage).not.toBe(aliceStorage);
    expect(seen.storage.root).toBe(BOB_ROOT);
    const before = fake.requests.length;
    const error = await aliceStorage.list(ALICE_ROOT).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(StorageError);
    expect((error as StorageError).code).toBe("unauthenticated");
    expect(aliceStorage.client).toBeUndefined();
    expect(aliceStorage.root).toBeUndefined();
    expect(aliceStorage.protocol).toBeUndefined();
    expect(aliceStorage.isWithinStorage(`${ALICE_ROOT}x`)).toBe(false);
    expect(fake.requests.length).toBe(before);
  });

  it("reports an account without a storage", async () => {
    const fake = createFakeSuite();
    const restoreAll = fake.manager.restoreAll;
    const accounts = fake.manager.accounts;
    fake.manager.restoreAll = restoreAll;
    fake.manager.accounts = () => accounts().map((identity) => ({ ...identity, storages: [] }));
    const active = fake.manager.active;
    fake.manager.active = () => {
      const identity = active();
      return identity === null ? null : { ...identity, storages: [] };
    };
    const seen = {} as Seen;
    function Probe() {
      seen.session = useSession();
      seen.storage = useStorage();
      seen.caps = useCapabilities();
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(seen.session.status).toBe("signed-in");
    expect(seen.caps.loading).toBe(false);
    expect(String(seen.caps.error)).toMatch(/no storage/);
    await expect(seen.storage.list(ALICE_ROOT)).rejects.toMatchObject({ code: "unauthenticated" });
  });

  it("throws outside the provider", () => {
    function Probe() {
      useSession();
      return null;
    }
    const container = document.createElement("div");
    const local = createRoot(container);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() =>
      act(() => {
        local.render(createElement(Probe));
      }),
    ).toThrow(/SuiteSdkProvider/);
    errors.mockRestore();
  });
});

describe("expiry (review M1, M2)", () => {
  it("M1: an expired active account reports expired even when another account is selected", async () => {
    const { fake, seen, Probe } = harness(TWO);
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(seen.session.account?.webId).toBe(ALICE);
    const history: string[] = [];
    await act(async () => fake.manager.expire(ALICE));
    await settle();
    history.push(seen.session.status);
    // The manager auto-selected Bob; the façade does not silently continue as Bob.
    expect(seen.accounts.active?.webId).toBe(BOB);
    expect(seen.session.status).toBe("expired");
    expect(seen.session.account).toBeUndefined();
    expect(seen.session.expired).toEqual([ALICE]);
    await expect(seen.session.fetch(`${BOB_ROOT}x`)).rejects.toBeInstanceOf(SessionExpiredError);
    const error = await seen.storage.list(BOB_ROOT).catch((caught: unknown) => caught);
    expect(classifyError(error)).toBe("reauth");
    // Re-authenticating the same account in place clears the expiry.
    await act(async () => seen.session.signIn({ webId: ALICE }));
    await settle();
    expect(seen.session.status).toBe("signed-in");
    expect(seen.session.account?.webId).toBe(ALICE);
    expect(seen.session.expired).toEqual([]);
    expect(history).toEqual(["expired"]);
  });

  it("M1: switching explicitly continues as the other account and keeps the expiry listed", async () => {
    const { fake, seen, Probe } = harness(TWO);
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    await act(async () => fake.manager.expire(ALICE));
    await settle();
    expect(seen.session.status).toBe("expired");
    await act(async () => seen.accounts.switchTo(BOB));
    await settle();
    expect(seen.session.status).toBe("signed-in");
    expect(seen.session.account?.webId).toBe(BOB);
    expect(seen.session.expired).toEqual([ALICE]);
    await expect(seen.storage.list(BOB_ROOT)).resolves.toMatchObject({ items: [] });
    act(() => seen.session.dismissExpired(ALICE));
    expect(seen.session.expired).toEqual([]);
  });

  it("M1: the only account expiring reports expired; signOut dismisses it", async () => {
    const { fake, seen, Probe } = harness();
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    await act(async () => fake.manager.expire(ALICE));
    await settle();
    expect(seen.session.status).toBe("expired");
    expect(seen.session.expired).toEqual([ALICE]);
    await act(async () => seen.session.signOut());
    await settle();
    expect(seen.session.status).toBe("signed-out");
    expect(seen.session.expired).toEqual([]);
  });

  it("M2: an inactive expiry is listed, and an explicit sign-out of the other is signed-out", async () => {
    const { fake, seen, Probe } = harness(TWO);
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    await act(async () => fake.manager.expire(BOB));
    await settle();
    expect(seen.session.status).toBe("signed-in");
    expect(seen.session.account?.webId).toBe(ALICE);
    expect(seen.session.expired).toEqual([BOB]);
    await act(async () => seen.accounts.remove(ALICE));
    await settle();
    expect(seen.session.status).toBe("signed-out");
    expect(seen.session.expired).toEqual([BOB]);
    // Signing Bob in again clears his expiry; a later removal is a plain sign-out.
    await act(async () => seen.accounts.add({ webId: BOB }));
    await settle();
    expect(seen.session.expired).toEqual([]);
    await act(async () => seen.accounts.remove(BOB));
    await settle();
    expect(seen.session.status).toBe("signed-out");
  });

  it("M2: adding another account does not clear or revive a stale expiry", async () => {
    const { fake, seen, Probe } = harness({ ...TWO, signedIn: [ALICE] });
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    await act(async () => fake.manager.expire(ALICE));
    await settle();
    expect(seen.session.status).toBe("expired");
    await act(async () => seen.accounts.add({ webId: BOB }));
    await settle();
    expect(seen.session.status).toBe("signed-in");
    expect(seen.session.expired).toEqual([ALICE]);
    await act(async () => seen.session.signOut({ all: true }));
    await settle();
    expect(seen.session.status).toBe("signed-out");
    expect(seen.session.expired).toEqual([]);
  });

  it("L2: an account expiring during restore is reported, not silently replaced", async () => {
    const { fake, seen, Probe } = harness({ ...TWO, expiredOnRestore: [ALICE] });
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    // Bob restored, but nothing acts as Bob until the user chooses.
    expect(seen.session.status).toBe("expired");
    expect(seen.session.account).toBeUndefined();
    expect(seen.session.expired).toEqual([ALICE]);
    expect(seen.accounts.active?.webId).toBe(BOB);
    const before = fake.requests.length;
    await expect(seen.storage.list(BOB_ROOT)).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(seen.session.fetch(BOB_ROOT)).rejects.toBeInstanceOf(SessionExpiredError);
    expect(fake.requests.length).toBe(before);
    // Dismissing the expiry is the explicit choice to carry on as Bob.
    act(() => seen.session.dismissExpired(ALICE));
    await settle();
    expect(seen.session.status).toBe("signed-in");
    expect(seen.session.account?.webId).toBe(BOB);
    expect((await seen.storage.list(BOB_ROOT)).items).toEqual([]);
    await act(async () => seen.accounts.remove(BOB));
    await settle();
    expect(seen.session.status).toBe("signed-out");
  });

  it("N2: an inactive account expiring during restore does not block the last active one", async () => {
    const { fake, seen, Probe } = harness({
      ...TWO,
      expiredOnRestore: [ALICE],
      rememberedActive: BOB,
    });
    expect(fake.manager.rememberedActive?.()).toBeNull();
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(fake.manager.rememberedActive?.()).toBe(BOB);
    // Bob was active last time and restored: the session carries on as Bob at once.
    expect(seen.session.status).toBe("signed-in");
    expect(seen.session.account?.webId).toBe(BOB);
    // Alice stays listed for a non-blocking re-auth.
    expect(seen.session.expired).toEqual([ALICE]);
    expect((await seen.storage.list(BOB_ROOT)).items).toEqual([]);
  });

  it("N2: the last active account expiring during restore still blocks the restored one", async () => {
    const { fake, seen, Probe } = harness({
      ...TWO,
      expiredOnRestore: [BOB],
      rememberedActive: BOB,
    });
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(seen.session.status).toBe("expired");
    expect(seen.session.account).toBeUndefined();
    expect(seen.session.expired).toEqual([BOB]);
    expect(seen.accounts.active?.webId).toBe(ALICE);
    const before = fake.requests.length;
    await expect(seen.storage.list(ALICE_ROOT)).rejects.toMatchObject({ code: "unauthenticated" });
    await expect(seen.session.fetch(ALICE_ROOT)).rejects.toBeInstanceOf(SessionExpiredError);
    expect(fake.requests.length).toBe(before);
    act(() => seen.session.dismissExpired(BOB));
    await settle();
    expect(seen.session.status).toBe("signed-in");
    expect(seen.session.account?.webId).toBe(ALICE);
  });

  it("sst-tgzs: a last active account that did not restore blocks the one that did", async () => {
    // Bob was active last time; his restore was refused (or failed) without an expiry.
    const { fake, seen, Probe } = harness({ ...TWO, signedIn: [ALICE], rememberedActive: BOB });
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(seen.session.status).toBe("expired");
    expect(seen.session.account).toBeUndefined();
    expect(seen.session.expired).toEqual([BOB]);
    expect(seen.accounts.active?.webId).toBe(ALICE);
    const before = fake.requests.length;
    await expect(seen.storage.list(ALICE_ROOT)).rejects.toMatchObject({ code: "unauthenticated" });
    expect(fake.requests.length).toBe(before);
    // Choosing to carry on as the restored account is explicit.
    act(() => seen.session.dismissExpired(BOB));
    await settle();
    expect(seen.session.status).toBe("signed-in");
    expect(seen.session.account?.webId).toBe(ALICE);
  });

  it("L2: switching to the restored account also acknowledges the expiry", async () => {
    const { fake, seen, Probe } = harness({ ...TWO, expiredOnRestore: [ALICE] });
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(seen.session.status).toBe("expired");
    await act(async () => seen.accounts.switchTo(BOB));
    await settle();
    expect(seen.session.status).toBe("signed-in");
    expect(seen.session.account?.webId).toBe(BOB);
    // Alice stays listed for a non-blocking re-auth.
    expect(seen.session.expired).toEqual([ALICE]);
  });

  it("M2: the only remembered account failing restore is expired", async () => {
    const { fake, seen, Probe } = harness({ expiredOnRestore: [ALICE] });
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    expect(seen.session.status).toBe("expired");
    expect(seen.session.expired).toEqual([ALICE]);
    await expect(seen.storage.list(ALICE_ROOT)).rejects.toMatchObject({ code: "unauthenticated" });
    await act(async () => seen.session.signIn({ webId: ALICE }));
    await settle();
    expect(seen.session.status).toBe("signed-in");
    expect(seen.session.expired).toEqual([]);
  });

  it("dismisses every expiry at once", async () => {
    const { fake, seen, Probe } = harness(TWO);
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    await act(async () => fake.manager.expire(BOB));
    await settle();
    act(() => seen.session.dismissExpired());
    expect(seen.session.expired).toEqual([]);
  });
});

describe("useStorage façade (review L1, L2)", () => {
  it("L1: calls made while restoring wait for the session instead of rejecting", async () => {
    const fake = createFakeSuite();
    let release: () => void = () => {};
    const restoreAll = fake.manager.restoreAll;
    fake.manager.restoreAll = async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return restoreAll();
    };
    const results: unknown[] = [];
    function Lister() {
      const storage = useStorage();
      useEffect(() => {
        storage.list(ALICE_ROOT).then(
          (page) => results.push(page.items.length),
          (error: unknown) => results.push(classifyError(error)),
        );
      }, [storage]);
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Lister)));
    expect(results).toEqual([]);
    await act(async () => release());
    await settle();
    // StrictMode runs the mount effect twice and the subtree remounts on sign-in: every call
    // resolves against the restored account; none rejects as "sign in again".
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((result) => result === 0)).toBe(true);
  });

  it("L1: calls made while restoring reject once restore ends signed out", async () => {
    const fake = createFakeSuite({ signedIn: [] });
    let release: () => void = () => {};
    const restoreAll = fake.manager.restoreAll;
    fake.manager.restoreAll = async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return restoreAll();
    };
    const results: unknown[] = [];
    function Lister() {
      const storage = useStorage();
      useEffect(() => {
        storage.list(ALICE_ROOT).catch((error: unknown) => results.push(classifyError(error)));
      }, [storage]);
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Lister)));
    await act(async () => release());
    await settle();
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((result) => result === "reauth")).toBe(true);
  });

  it("L2: the façade keeps one identity per account session", async () => {
    const fake = createFakeSuite({ signedIn: [] });
    let session: Session | undefined;
    const effects: SuiteStorage[] = [];
    function Counter() {
      const storage = useStorage();
      session = useSession();
      useEffect(() => {
        effects.push(storage);
      }, [storage]);
      return null;
    }
    await mount(createElement(fake.Provider, null, createElement(Counter)));
    await act(async () => session?.signIn());
    effects.length = 0;
    // Connection, discovery and later renders keep the identity: one façade, one effect run
    // (StrictMode replays the mount effect with the same identity).
    await settle();
    await act(async () => session?.fetch(`${ALICE_ROOT}x`));
    await settle();
    expect(new Set(effects).size).toBeLessThanOrEqual(1);
    expect(effects.length).toBeLessThanOrEqual(2);
  });

  it("queues writes offline by default, and sends requiresOnline writes directly", async () => {
    const { fake, seen, Probe } = harness();
    await mount(createElement(fake.Provider, null, createElement(Probe)));
    fake.setOnline(false);
    const queued = await seen.storage.write(`${ALICE_ROOT}a.txt`, "a", {
      contentType: "text/plain",
      ifMatch: "*",
    });
    expect(queued).toMatchObject({ queued: true, etag: null });
    await expect(
      seen.storage.write(`${ALICE_ROOT}b.txt`, "b", {
        contentType: "text/plain",
        ifMatch: "*",
        requiresOnline: true,
      }),
    ).rejects.toMatchObject({ code: "network" });
    fake.setOnline(true);
  });
});
