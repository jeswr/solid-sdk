// AUTHORED-BY Claude Fable 5.2
import { DataFactory, Store } from "n3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExtensionSessionError, STORAGE_CLASS } from "../src/lib/session/extension-pod-session";
import {
  EXTENSION_CHANNEL,
  EXTENSION_READY_EVENT,
  type SolidExtensionGrant,
} from "../src/lib/session/extension-session";
import { ACCOUNTS_KEY } from "../src/shell/lib/accounts-store";
import {
  EXTENSION_SIGNED_OUT_KEY,
  EXTENSION_STILL_CONNECTED_NOTICE,
  ExtensionBackend,
  type ExtensionBackendDeps,
  extensionAccountId,
} from "../src/shell/session/extension-backend";
import type { SuiteAccount } from "../src/shell/session/types";

const { namedNode, literal, quad } = DataFactory;
const WEBID = "https://alice.example/profile/card#me";
const BOB = "https://bob.example/profile/card#me";
const ROOT = "https://alice.example/";
const FOAF_NAME = "http://xmlns.com/foaf/0.1/name";
const hint = { webId: "" };

const grantFor = (
  targets: readonly string[] = [ROOT],
  overrides: Partial<SolidExtensionGrant> = {},
): SolidExtensionGrant => ({
  grantId: "storage",
  dataClass: STORAGE_CLASS,
  modes: ["read", "write"],
  purpose: "Solid Suite",
  expiresAt: Date.now() + 60_000,
  targets: targets.map((url) => ({ url, kind: "container" })),
  ...overrides,
});
const account: SuiteAccount = {
  id: extensionAccountId(WEBID),
  webId: WEBID,
  name: "Alice Example",
  storageUrl: ROOT,
  kind: "extension",
};

/** A page with the extension's permanent stub; `grant()` and `revoke()` act as its worker. */
function fixture({ granted = false, remembered = [account] as SuiteAccount[] } = {}) {
  let marker: string | null = "1";
  const state = { grants: [grantFor()] as unknown };
  const podFetch = vi.fn<typeof fetch>(async () => new Response("pod bytes"));
  const listGrants = vi.fn(async () => state.grants as SolidExtensionGrant[]);
  const stub: Record<string, unknown> = {
    login: vi.fn(),
    requestAccess: vi.fn(async (_request: unknown) => {
      grant();
      return { ok: true };
    }),
    disconnect: vi.fn(async () => {
      revoke();
      broadcast();
      return true;
    }),
  };
  const win = Object.assign(new EventTarget(), {
    solid: stub as never,
    document: {
      documentElement: { getAttribute: () => marker },
      visibilityState: "visible",
    },
    setTimeout: ((callback: () => void, ms: number) =>
      globalThis.setTimeout(callback, ms)) as unknown as Window["setTimeout"],
    clearTimeout: ((id: number) => globalThis.clearTimeout(id)) as Window["clearTimeout"],
  });
  function grant(webId: string = WEBID) {
    Object.assign(stub, { webId, fetch: podFetch, listGrants });
  }
  function revoke() {
    for (const key of ["webId", "fetch", "listGrants"]) delete stub[key];
  }
  function broadcast() {
    win.dispatchEvent(
      Object.assign(new Event("message"), {
        source: win,
        data: { channel: EXTENSION_CHANNEL, dir: "to-page", type: "SOLID_STATE_UPDATE" },
      }),
    );
  }
  if (granted) grant();
  const dataset = new Store([
    quad(namedNode(WEBID), namedNode(FOAF_NAME), literal("Alice Example")),
  ]);
  const fetchRdf = vi.fn<NonNullable<ExtensionBackendDeps["fetchRdf"]>>(async () => ({ dataset }));
  const pageFetch = vi.fn<typeof fetch>(async () => new Response("public"));
  const stored = new Map([
    [ACCOUNTS_KEY, JSON.stringify({ activeId: remembered[0]?.id ?? null, accounts: remembered })],
  ]);
  const storage = {
    getItem: vi.fn((key: string): string | null => stored.get(key) ?? null),
    setItem: vi.fn((key: string, value: string) => void stored.set(key, value)),
    removeItem: vi.fn((key: string) => void stored.delete(key)),
  };
  const backend = new ExtensionBackend({ window: win, storage, fetch: pageFetch, fetchRdf });
  const expired = vi.fn();
  backend.onExpired(expired);
  return {
    backend,
    win,
    stub,
    state,
    grant,
    revoke,
    broadcast,
    podFetch,
    listGrants,
    fetchRdf,
    pageFetch,
    storage,
    expired,
    removeMarker: () => {
      marker = null;
    },
  };
}
/** State messages notify at once and again on the next task. */
const settle = () => vi.advanceTimersByTimeAsync(5);
/** What a sign-out ends with once the extension has answered, or the wait for it ran out. */
async function leave(backend: ExtensionBackend, leaving: SuiteAccount = account) {
  const result = await backend.signOut(leaving);
  if (!result || !("later" in result)) return result;
  // The check is bounded to five seconds in all.
  await vi.advanceTimersByTimeAsync(5000);
  return result.later;
}
/** The wait for the extension to explain a missing binding (DOUBT_MS in the backend). */
const DOUBT_MS = 1000;
const BOB_ACCOUNT: SuiteAccount = {
  ...account,
  id: extensionAccountId(BOB),
  webId: BOB,
  name: BOB,
  storageUrl: "https://bob.example/",
};

// Every wait here (DOUBT_MS, read bounds, the sign-out deadline) runs on fake time.
beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("sign-in", () => {
  it("asks for the storage grant, then opens the account on the grant's root without a token", async () => {
    const f = fixture();
    f.state.grants = [
      grantFor(["https://z.example/", "https://alice.example/b/", "https://alice.example/a/"]),
    ];
    const signedIn = await f.backend.signIn(hint);
    expect(signedIn).toEqual({ ...account, storageUrl: "https://alice.example/a/" });
    expect(f.backend.kind).toBe("extension");
    expect(f.backend.whenExpired).toBe("remove");
    expect(f.stub.requestAccess).toHaveBeenCalledExactlyOnceWith({
      classes: [STORAGE_CLASS],
      modes: ["read", "write"],
      purpose: "Solid Suite",
      duration: "P30D",
    });
    // The display name comes from the public profile with the page's fetch, never the pod fetch.
    expect(f.fetchRdf).toHaveBeenCalledExactlyOnceWith("https://alice.example/profile/card", {
      fetch: expect.any(Function),
    });
    expect(f.podFetch).not.toHaveBeenCalled();
    expect(JSON.stringify(signedIn)).not.toMatch(/token|secret|dpop/i);

    const response = await f.backend.fetchFor(signedIn)("https://alice.example/a/file", {
      method: "PUT",
      body: new Uint8Array([0, 255]),
    });
    expect(await response.text()).toBe("pod bytes");
    expect(f.podFetch).toHaveBeenCalledExactlyOnceWith("https://alice.example/a/file", {
      method: "PUT",
      body: new Uint8Array([0, 255]),
    });
    expect(f.podFetch.mock.contexts[0]).toBe(f.stub);
  });

  it("reads the public profile without credentials and falls back to the WebID", async () => {
    const f = fixture();
    f.fetchRdf.mockImplementation(async (url, { fetch }) => {
      await fetch(url);
      throw new Error("private profile");
    });
    expect((await f.backend.signIn(hint)).name).toBe(WEBID);
    const request = f.pageFetch.mock.calls[0]?.[0] as Request;
    expect(request.credentials).toBe("omit");
    expect(f.podFetch).not.toHaveBeenCalled();
  });

  it("uses a grant the person already approved without a second consent window", async () => {
    const f = fixture({ granted: true });
    expect(await f.backend.signIn(hint)).toEqual(account);
    expect(f.stub.requestAccess).not.toHaveBeenCalled();
  });

  it("asks again when the existing binding has no usable storage grant", async () => {
    const f = fixture({ granted: true });
    f.state.grants = [];
    vi.mocked(f.stub.requestAccess as () => Promise<{ ok: boolean }>).mockImplementation(
      async () => {
        f.state.grants = [grantFor()];
        return { ok: true };
      },
    );
    expect(await f.backend.signIn(hint)).toEqual(account);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
  });

  it("shares one consent window between concurrent sign-ins and allows a later retry", async () => {
    const f = fixture();
    const [first, second] = await Promise.all([f.backend.signIn(hint), f.backend.signIn(hint)]);
    expect(first).toEqual(second);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
    await f.backend.signIn(hint);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce(); // Granted now: no second consent.
  });

  it("cancels each concurrent sign-in by its own signal only", async () => {
    const f = fixture();
    let approve!: () => void;
    vi.mocked(f.stub.requestAccess as () => Promise<{ ok: boolean }>).mockImplementation(
      () =>
        new Promise((resolve) => {
          approve = () => {
            f.grant();
            resolve({ ok: true });
          };
        }),
    );
    const first = new AbortController();
    const second = new AbortController();
    const one = f.backend.signIn(hint, { signal: first.signal });
    const two = f.backend.signIn(hint, { signal: second.signal });
    const three = f.backend.signIn(hint);
    first.abort(new Error("first left"));
    await expect(one).rejects.toThrow("first left");
    approve();
    // The others never see the first caller's reason, and still share one consent window.
    expect(await two).toEqual(account);
    expect(await three).toEqual(account);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
    // A signal that fires after its sign-in settled changes nothing.
    second.abort(new Error("too late"));
    await f.backend.fetchFor(account)(ROOT);
    expect(f.podFetch).toHaveBeenCalledOnce();
    // Not even in the same tick as the result, before the signal's listener is removed.
    const third = new AbortController();
    await f.backend
      .signIn(hint, { signal: third.signal })
      .then(() => third.abort(new Error("too late")));
    await f.backend.fetchFor(account)(ROOT);
    expect(f.podFetch).toHaveBeenCalledTimes(2);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
  });

  it("stops the shared attempt once every caller has left, and starts afresh for the next", async () => {
    const f = fixture();
    const approvals: (() => void)[] = [];
    vi.mocked(f.stub.requestAccess as () => Promise<{ ok: boolean }>).mockImplementation(
      () =>
        new Promise((resolve) => {
          approvals.push(() => {
            f.grant();
            resolve({ ok: true });
          });
        }),
    );
    const first = new AbortController();
    const second = new AbortController();
    const one = f.backend.signIn(hint, { signal: first.signal });
    const two = f.backend.signIn(hint, { signal: second.signal });
    first.abort(new Error("first left"));
    second.abort(new Error("second left"));
    await expect(one).rejects.toThrow("first left");
    await expect(two).rejects.toThrow("second left");
    // The next caller is not handed the abandoned attempt (nor its abort reason).
    const next = f.backend.signIn(hint);
    expect(f.stub.requestAccess).toHaveBeenCalledTimes(2);
    // The abandoned attempt's consent answer signs nobody in.
    approvals[0]?.();
    await settle();
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
    approvals[1]?.();
    expect(await next).toEqual(account);
    // The abandoned attempt settling late must not clear a newer one.
    await f.backend.signIn(hint);
    expect(f.stub.requestAccess).toHaveBeenCalledTimes(2);
  });

  it("asks for consent inside the click's activation when the bound origin's grants answer slowly", async () => {
    vi.useFakeTimers();
    const f = fixture({ granted: true });
    let answer!: (grants: SolidExtensionGrant[]) => void;
    f.listGrants.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const signingIn = f.backend.signIn(hint);
    await vi.advanceTimersByTimeAsync(1999);
    expect(f.stub.requestAccess).not.toHaveBeenCalled();
    // Chromium keeps a click's activation for about five seconds; the pre-check gives up at two.
    await vi.advanceTimersByTimeAsync(1);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
    answer([grantFor()]);
    expect(await signingIn).toEqual(account);
  });

  it("fails as not granted when consent is declined", async () => {
    const f = fixture();
    vi.mocked(f.stub.requestAccess as () => Promise<unknown>).mockResolvedValue({ ok: false });
    await expect(f.backend.signIn(hint)).rejects.toEqual(new ExtensionSessionError("not-granted"));
    expect(f.listGrants).not.toHaveBeenCalled();
    expect(() => f.backend.fetchFor(account)).not.toThrow();
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
  });

  it.each([
    ["a grant with no targets", () => [grantFor([])], "no-storage"],
    [
      "only instance targets",
      () => [{ ...grantFor(), targets: [{ url: ROOT, kind: "instance" }] }],
      "no-storage",
    ],
    ["a non-http root", () => [grantFor(["ftp://alice.example/"])], "no-storage"],
    [
      "a root without a trailing slash",
      () => [grantFor(["https://alice.example/pod"])],
      "no-storage",
    ],
    [
      "a root with credentials",
      () => [grantFor(["https://user:pass@alice.example/"])],
      "no-storage",
    ],
    ["a read-only grant", () => [grantFor([ROOT], { modes: ["read"] })], "not-granted"],
    ["an expired grant", () => [grantFor([ROOT], { expiresAt: Date.now() - 1 })], "not-granted"],
    [
      "another data class",
      () => [grantFor([ROOT], { dataClass: "https://schema.org/Thing" })],
      "not-granted",
    ],
    ["no grants", () => [], "not-granted"],
  ] as const)("refuses %s", async (_name, grants, code) => {
    const f = fixture();
    f.state.grants = grants();
    await expect(f.backend.signIn(hint)).rejects.toEqual(new ExtensionSessionError(code));
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
    expect(f.podFetch).not.toHaveBeenCalled();
  });

  it("drops malformed grants and targets instead of trusting their shape", async () => {
    const f = fixture();
    const throwing = Object.defineProperty({}, "grantId", {
      get() {
        throw new Error("hostile getter");
      },
    });
    f.state.grants = [
      null,
      "grant",
      throwing,
      { ...grantFor(), grantId: 7 },
      { ...grantFor(), dataClass: undefined },
      { ...grantFor(), expiresAt: "tomorrow" },
      { ...grantFor(), expiresAt: Number.POSITIVE_INFINITY },
      { ...grantFor(), modes: "read write" },
      { ...grantFor(), targets: { url: ROOT } },
      {
        ...grantFor(),
        grantId: "kept",
        purpose: 42,
        modes: ["read", 3, "write"],
        targets: [
          null,
          "x",
          { url: 1, kind: "container" },
          { url: ROOT, kind: "folder" },
          { url: ROOT, kind: "container" },
        ],
      },
    ];
    expect(await f.backend.signIn(hint)).toEqual(account);
  });

  it("considers a bounded number of grants and targets", async () => {
    const f = fixture();
    f.state.grants = [...Array.from({ length: 64 }, () => grantFor([])), grantFor()];
    await expect(f.backend.signIn(hint)).rejects.toEqual(new ExtensionSessionError("no-storage"));
    f.state.grants = [
      {
        ...grantFor(),
        targets: [
          ...Array.from({ length: 64 }, () => ({ url: "ftp://x/", kind: "container" })),
          { url: ROOT, kind: "container" },
        ],
      },
    ];
    await expect(f.backend.signIn(hint)).rejects.toEqual(new ExtensionSessionError("no-storage"));
  });

  it.each([
    [
      "a non-array grant list",
      (f: ReturnType<typeof fixture>) => {
        f.state.grants = { length: 1 };
      },
    ],
    [
      "a missing listGrants",
      (f: ReturnType<typeof fixture>) =>
        vi.mocked(f.stub.requestAccess as () => Promise<unknown>).mockImplementation(async () => {
          Object.assign(f.stub, { webId: WEBID, fetch: f.podFetch });
          return { ok: true };
        }),
    ],
    [
      "a missing requestAccess",
      (f: ReturnType<typeof fixture>) => void delete f.stub.requestAccess,
    ],
    [
      "a non-http WebID",
      (f: ReturnType<typeof fixture>) =>
        vi.mocked(f.stub.requestAccess as () => Promise<unknown>).mockImplementation(async () => {
          f.grant("did:example:alice");
          return { ok: true };
        }),
    ],
  ])("is unavailable with %s", async (_name, arrange) => {
    const f = fixture();
    arrange(f);
    await expect(f.backend.signIn(hint)).rejects.toEqual(new ExtensionSessionError("unavailable"));
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
  });

  it.each([
    [
      "a throwing requestAccess",
      (f: ReturnType<typeof fixture>) =>
        vi.mocked(f.stub.requestAccess as () => Promise<unknown>).mockRejectedValue(new Error("x")),
    ],
    [
      "a requestAccess that answers nothing",
      (f: ReturnType<typeof fixture>) =>
        vi.mocked(f.stub.requestAccess as () => Promise<unknown>).mockResolvedValue(undefined),
    ],
    [
      "a truthy but non-boolean approval",
      (f: ReturnType<typeof fixture>) =>
        vi.mocked(f.stub.requestAccess as () => Promise<unknown>).mockResolvedValue({ ok: "yes" }),
    ],
    [
      "a synchronously throwing listGrants",
      (f: ReturnType<typeof fixture>) =>
        f.listGrants.mockImplementation(() => {
          throw new Error("x");
        }),
    ],
    [
      "an unparseable WebID",
      (f: ReturnType<typeof fixture>) =>
        vi.mocked(f.stub.requestAccess as () => Promise<unknown>).mockImplementation(async () => {
          f.grant("not a url");
          return { ok: true };
        }),
    ],
    [
      "a binding that vanishes during consent",
      (f: ReturnType<typeof fixture>) =>
        vi.mocked(f.stub.requestAccess as () => Promise<unknown>).mockResolvedValue({ ok: true }),
    ],
  ])("rejects with %s and opens nothing", async (_name, arrange) => {
    const f = fixture();
    arrange(f);
    await expect(f.backend.signIn(hint)).rejects.toThrow();
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
    expect(f.podFetch).not.toHaveBeenCalled();
  });

  it("stops waiting for a grant list that never answers", async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.listGrants.mockReturnValue(new Promise(() => {}));
    const attempt = expect(f.backend.signIn(hint)).rejects.toThrow("Read timed out");
    await vi.advanceTimersByTimeAsync(5000);
    await attempt;
  });

  it("honours cancellation before and after the consent window", async () => {
    const f = fixture();
    const aborted = AbortSignal.abort(new Error("cancelled"));
    await expect(f.backend.signIn(hint, { signal: aborted })).rejects.toThrow("cancelled");
    expect(f.stub.requestAccess).not.toHaveBeenCalled();
    const controller = new AbortController();
    vi.mocked(f.stub.requestAccess as () => Promise<unknown>).mockImplementation(async () => {
      f.grant();
      controller.abort(new Error("cancelled late"));
      return { ok: true };
    });
    await expect(f.backend.signIn(hint, { signal: controller.signal })).rejects.toThrow(
      "cancelled late",
    );
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
  });

  it.each([
    ["absent", (f: ReturnType<typeof fixture>) => f.removeMarker()],
    [
      "a non-object window.solid",
      (f: ReturnType<typeof fixture>) => {
        f.win.solid = "solid" as never;
      },
    ],
    [
      "a throwing window.solid",
      (f: ReturnType<typeof fixture>) =>
        Object.defineProperty(f.win, "solid", {
          get() {
            throw new Error("hostile getter");
          },
        }),
    ],
  ])("is unavailable when the extension is %s", async (_name, arrange) => {
    const f = fixture({ granted: true });
    arrange(f);
    await expect(f.backend.signIn(hint)).rejects.toEqual(new ExtensionSessionError("unavailable"));
    // Possibly transient: the provider keeps the remembered account as expired.
    const restoring = expect(f.backend.restore()).rejects.toEqual(
      new ExtensionSessionError("unavailable"),
    );
    await vi.advanceTimersByTimeAsync(2000);
    await restoring;
  });

  it("defaults to the browser window, its fetch and its storage", async () => {
    const f = fixture({ granted: true });
    vi.stubGlobal("window", f.win);
    vi.stubGlobal("localStorage", f.storage);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 404 })),
    );
    const backend = new ExtensionBackend();
    const controller = new AbortController();
    expect(await backend.signIn(hint, { signal: controller.signal })).toEqual({
      ...account,
      name: WEBID,
    });
    expect(await backend.restore()).toEqual({ ...account, name: WEBID });
    expect(f.podFetch).not.toHaveBeenCalled();
  });

  it("is unavailable and restores nothing without a browser window", async () => {
    const backend = new ExtensionBackend();
    await expect(backend.signIn(hint)).rejects.toEqual(new ExtensionSessionError("unavailable"));
    expect(await backend.restore()).toBeNull();
    await backend.signOut(account);
    backend.onExpired(() => {})();
  });
});

describe("restore", () => {
  it("restores a remembered account on its live grant without asking for consent", async () => {
    const f = fixture({ granted: true });
    expect(await f.backend.restore()).toEqual(account);
    expect(f.storage.getItem).toHaveBeenCalledWith(ACCOUNTS_KEY);
    expect(f.stub.requestAccess).not.toHaveBeenCalled();
    await f.backend.fetchFor(account)(ROOT);
    expect(f.podFetch).toHaveBeenCalledOnce();
  });

  it("waits for the extension to announce itself and send its first state", async () => {
    const f = fixture();
    f.removeMarker();
    const restored = f.backend.restore();
    await settle();
    f.win.document.documentElement.getAttribute = () => "1";
    f.win.dispatchEvent(new Event(EXTENSION_READY_EVENT));
    await settle();
    f.broadcast(); // A state message that grants nothing keeps waiting.
    await settle();
    f.grant();
    f.broadcast();
    expect(await restored).toEqual(account);
  });

  it("fails, rather than forgetting the account, when no binding appears in time", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const restored = f.backend.restore();
    const outcome = expect(restored).rejects.toEqual(new ExtensionSessionError("unavailable"));
    await vi.advanceTimersByTimeAsync(1500);
    await outcome;
    expect(f.listGrants).not.toHaveBeenCalled();
  });

  it("restores a binding that appears just as the wait ends", async () => {
    vi.useFakeTimers();
    const f = fixture();
    const restored = f.backend.restore();
    await vi.advanceTimersByTimeAsync(1499);
    f.grant();
    await vi.advanceTimersByTimeAsync(1);
    expect(await restored).toEqual(account);
  });

  it.each([
    ["no extension account is remembered", { remembered: [] }, () => {}],
    [
      "only other kinds are remembered",
      { remembered: [{ ...account, kind: "solid" as const }] },
      () => {},
    ],
    ["the extension now holds another WebID", {}, (f: ReturnType<typeof fixture>) => f.grant(BOB)],
    [
      "no grant is left",
      {},
      (f: ReturnType<typeof fixture>) => {
        f.state.grants = [];
      },
    ],
    [
      "the grant is read-only",
      {},
      (f: ReturnType<typeof fixture>) => {
        f.state.grants = [grantFor([ROOT], { modes: ["read"] })];
      },
    ],
    [
      "the grant has expired",
      {},
      (f: ReturnType<typeof fixture>) => {
        f.state.grants = [grantFor([ROOT], { expiresAt: Date.now() - 1 })];
      },
    ],
    [
      "the grant has no usable root",
      {},
      (f: ReturnType<typeof fixture>) => {
        f.state.grants = [grantFor(["https://alice.example/x"])];
      },
    ],
  ])("restores nothing when %s", async (_name, options, arrange) => {
    const f = fixture({ granted: true, ...options });
    arrange(f);
    expect(await f.backend.restore()).toBeNull();
    expect(f.stub.requestAccess).not.toHaveBeenCalled();
    expect(f.podFetch).not.toHaveBeenCalled();
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
  });

  it("fails, rather than forgetting the account, when the grant list fails", async () => {
    const f = fixture({ granted: true });
    f.listGrants.mockRejectedValue(new Error("x"));
    await expect(f.backend.restore()).rejects.toThrow("x");
    expect(f.podFetch).not.toHaveBeenCalled();
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
  });

  it("fails when the binding turns hostile during a failed read", async () => {
    const f = fixture({ granted: true });
    f.listGrants.mockImplementation(async () => {
      Object.defineProperty(f.win, "solid", {
        get() {
          throw new Error("hostile getter");
        },
      });
      throw new Error("x");
    });
    await expect(f.backend.restore()).rejects.toThrow("x");
  });

  it("restores nothing when the WebID changes while the session opens", async () => {
    const f = fixture({ granted: true });
    f.fetchRdf.mockImplementation(async () => {
      f.grant(BOB);
      return { dataset: new Store() };
    });
    expect(await f.backend.restore()).toBeNull();
  });

  it("restores nothing when the WebID changes between the state read and the session", async () => {
    const f = fixture({
      granted: true,
      remembered: [account, { ...account, id: "bob", webId: BOB }],
    });
    f.listGrants.mockImplementationOnce(async () => {
      f.grant(BOB);
      return [grantFor()];
    });
    expect(await f.backend.restore()).toBeNull();
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
  });

  it("restores nothing when browser storage is blocked", async () => {
    const f = fixture({ granted: true });
    f.storage.getItem.mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(await f.backend.restore()).toBeNull();
    vi.stubGlobal("localStorage", { getItem: () => null });
    expect(await new ExtensionBackend({ window: f.win }).restore()).toBeNull();
  });
});

describe("a grant that goes away", () => {
  async function signedIn(options?: Parameters<typeof fixture>[0]) {
    const f = fixture({ granted: true, ...options });
    await f.backend.signIn(hint);
    return f;
  }
  const lost = async (f: ReturnType<typeof fixture>) => {
    await vi.advanceTimersByTimeAsync(DOUBT_MS);
    expect(f.expired).toHaveBeenCalledExactlyOnceWith(undefined);
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
    // A lost session leaves the extension's binding alone, whoever it now belongs to.
    await f.backend.signOut(account);
    expect(f.stub.disconnect).not.toHaveBeenCalled();
    await settle();
    expect(f.expired).toHaveBeenCalledOnce();
  };

  it("reports a side-panel revoke on the extension's state message", async () => {
    const f = await signedIn();
    f.revoke();
    f.broadcast();
    // The extension also sends "no binding" for a moment when one of its own re-checks loses a
    // race, so the account waits for the next state message. Requests are fenced at once.
    expect(f.expired).not.toHaveBeenCalled();
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toEqual(
      new ExtensionSessionError("stale"),
    );
    expect(f.podFetch).not.toHaveBeenCalled();
    await settle();
    expect(f.expired).not.toHaveBeenCalled();
    await lost(f);
    expect(f.listGrants).toHaveBeenCalledOnce(); // Lost without waiting for a grant read.
  });

  it("keeps the account when the binding is back before the wait ends, after re-reading the grants", async () => {
    const f = await signedIn();
    f.revoke();
    f.broadcast();
    f.win.dispatchEvent(new Event("focus")); // More checks while waiting do not restart the wait.
    await settle();
    f.grant();
    f.broadcast();
    await vi.waitFor(() => expect(f.listGrants).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(1200);
    expect(f.expired).not.toHaveBeenCalled();
    await f.backend.fetchFor(account)(ROOT);
    expect(f.podFetch).toHaveBeenCalledOnce();
  });

  it("removes the account when the binding comes back without a live storage grant", async () => {
    const f = await signedIn();
    f.revoke();
    f.broadcast();
    await settle();
    f.state.grants = [];
    f.grant();
    f.broadcast();
    await lost(f);
  });

  it("verifies a binding that came back without a state message when the wait ends", async () => {
    const f = await signedIn();
    f.revoke();
    f.broadcast();
    await settle();
    f.grant(); // As after requestAccess: the stub is granted again, with no state message.
    await vi.advanceTimersByTimeAsync(DOUBT_MS - 6);
    expect(f.listGrants).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(f.listGrants).toHaveBeenCalledTimes(2);
    await settle();
    expect(f.expired).not.toHaveBeenCalled();
    f.revoke();
    f.broadcast();
    await settle();
    f.state.grants = [];
    f.grant();
    await lost(f);
  });

  it("does not report a loss for an account signed out while waiting", async () => {
    const f = await signedIn();
    f.revoke();
    f.broadcast();
    await settle();
    // The page shows no binding, but the extension may still hold one: it is asked all the same.
    expect(await leave(f.backend)).toBeUndefined();
    expect(f.stub.disconnect).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1200);
    expect(f.expired).not.toHaveBeenCalled();
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();
  });

  it("reports a revoke on the next focus when no state message arrived", async () => {
    const f = await signedIn();
    f.state.grants = [];
    f.win.dispatchEvent(new Event("focus"));
    await lost(f);
  });

  it("reports a class revoke that leaves the origin binding in place", async () => {
    const f = await signedIn();
    f.state.grants = [grantFor([ROOT], { dataClass: "https://schema.org/Thing" })];
    f.broadcast();
    await lost(f);
  });

  it("reports the extension switching this origin to another WebID", async () => {
    const f = await signedIn();
    f.grant(BOB);
    f.broadcast();
    expect(f.expired).toHaveBeenCalledOnce();
    await lost(f);
    expect(f.podFetch).not.toHaveBeenCalled();
  });

  it("reports the extension being removed or replaced", async () => {
    const removed = await signedIn();
    removed.removeMarker();
    removed.win.dispatchEvent(new Event("focus"));
    await lost(removed);
    const replaced = await signedIn();
    replaced.win.solid = { ...replaced.stub } as never;
    replaced.win.dispatchEvent(new Event("focus"));
    await lost(replaced);
    const hostile = await signedIn();
    Object.defineProperty(hostile.win, "solid", {
      get() {
        throw new Error("hostile getter");
      },
    });
    hostile.win.dispatchEvent(new Event("focus"));
    await lost(hostile);
  });

  it("reports expiry from a timer at the grant's expiresAt", async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const f = fixture({ granted: true });
    f.state.grants = [grantFor([ROOT], { expiresAt: 1_000_000 + 60_000 })];
    await f.backend.signIn(hint);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(f.expired).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(f.expired).toHaveBeenCalledOnce();
  });

  it("reports expiry even when the grant list cannot be read", async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const f = fixture({ granted: true });
    f.state.grants = [grantFor([ROOT], { expiresAt: 1_000_000 + 60_000 })];
    await f.backend.signIn(hint);
    f.listGrants.mockRejectedValue(new Error("worker asleep"));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(f.expired).toHaveBeenCalledOnce();
  });

  it("re-checks a thirty-day grant in timer-sized chunks", async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    const f = fixture({ granted: true });
    const expiresAt = 1_000_000 + 30 * 24 * 60 * 60 * 1000;
    f.state.grants = [grantFor([ROOT], { expiresAt })];
    const spy = vi.spyOn(f.win, "setTimeout");
    await f.backend.signIn(hint);
    expect(spy.mock.calls.map(([, ms]) => ms)).toContain(2_147_483_647);
    // The same grant on the first chunk re-arms the rest of the wait.
    await vi.advanceTimersByTimeAsync(2_147_483_647);
    expect(f.expired).not.toHaveBeenCalled();
    expect(spy.mock.calls.at(-1)?.[1]).toBe(expiresAt - Date.now());
    // A failed read that keeps the session re-arms too, and expiry is still reported.
    f.listGrants.mockRejectedValue(new Error("worker asleep"));
    await vi.advanceTimersByTimeAsync(expiresAt - Date.now() - 1000);
    expect(f.expired).not.toHaveBeenCalled();
    f.listGrants.mockResolvedValue([]);
    await vi.advanceTimersByTimeAsync(2000);
    expect(f.expired).toHaveBeenCalledOnce();
  });

  it("does not re-arm a session signed out during a failed grant read", async () => {
    const f = await signedIn();
    const spy = vi.spyOn(f.win, "setTimeout");
    // The binding still shows when the read fails (the extension has not broadcast yet).
    vi.mocked(f.stub.disconnect as () => Promise<void>).mockImplementationOnce(async () => {});
    f.listGrants.mockImplementationOnce(async () => {
      await f.backend.signOut(account);
      throw new Error("worker asleep");
    });
    f.win.dispatchEvent(new Event("focus"));
    await settle();
    expect(f.expired).not.toHaveBeenCalled();
    // Only read deadlines and settling: no expiry timer for the signed-out session.
    expect(spy.mock.calls.filter(([, ms]) => (ms ?? 0) > 5000)).toEqual([]);
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
  });

  it("keeps the session through a failed grant read while the grant is unexpired", async () => {
    const f = await signedIn();
    f.listGrants.mockRejectedValueOnce(new Error("worker asleep"));
    f.win.dispatchEvent(new Event("focus"));
    await settle();
    expect(f.expired).not.toHaveBeenCalled();
    await f.backend.fetchFor(account)(ROOT);
    expect(f.podFetch).toHaveBeenCalledOnce();
  });

  it("loses the session when the binding changes during a failed grant read", async () => {
    const f = await signedIn();
    f.listGrants.mockImplementationOnce(async () => {
      Object.assign(f.stub, { webId: BOB });
      throw new Error("x");
    });
    f.win.dispatchEvent(new Event("focus"));
    await lost(f);
  });

  it("loses the session when the binding changes during a successful grant read", async () => {
    const f = await signedIn();
    f.listGrants.mockImplementationOnce(async () => {
      Object.assign(f.stub, { webId: BOB });
      return [grantFor()];
    });
    f.win.dispatchEvent(new Event("focus"));
    await lost(f);
  });

  it("coalesces checks and runs one more after a burst", async () => {
    const f = await signedIn();
    f.listGrants.mockClear();
    let release!: (grants: SolidExtensionGrant[]) => void;
    f.listGrants.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    f.broadcast();
    f.win.dispatchEvent(new Event("focus"));
    f.broadcast();
    await settle();
    expect(f.listGrants).toHaveBeenCalledOnce();
    release([grantFor()]);
    await settle();
    expect(f.listGrants).toHaveBeenCalledTimes(2);
    expect(f.expired).not.toHaveBeenCalled();
  });

  it("keeps the account across a renewed grant for the same storage", async () => {
    const f = await signedIn();
    const renewed = grantFor([ROOT], { grantId: "renewed", expiresAt: Date.now() + 120_000 });
    f.state.grants = [renewed];
    f.broadcast();
    await vi.waitFor(() => expect(f.fetchRdf).toHaveBeenCalledTimes(2));
    await settle();
    expect(f.expired).not.toHaveBeenCalled();
    await f.backend.fetchFor(account)(ROOT);
    expect(f.podFetch).toHaveBeenCalledOnce();
  });

  it("loses the account when a replacement grant names another storage", async () => {
    const f = await signedIn();
    f.state.grants = [grantFor(["https://alice.example/other/"], { grantId: "other" })];
    f.broadcast();
    await lost(f);
  });

  it("loses the account when the replacement grant cannot be opened", async () => {
    const f = await signedIn();
    f.state.grants = [grantFor([ROOT], { grantId: "renewed" })];
    f.fetchRdf.mockImplementationOnce(async () => {
      Object.assign(f.stub, { webId: BOB });
      return { dataset: new Store() };
    });
    f.broadcast();
    await lost(f);
  });

  it("loses the account at once when the replacement grant expires while its session opens", async () => {
    const f = await signedIn();
    f.state.grants = [grantFor([ROOT], { grantId: "renewed", expiresAt: Date.now() + 30 })];
    f.fetchRdf.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
      return { dataset: new Store() };
    });
    f.broadcast();
    await vi.advanceTimersByTimeAsync(59);
    expect(f.expired).not.toHaveBeenCalled(); // The grant has expired; its session is still opening.
    // The binding is still on the page, so there is nothing more to wait for.
    await vi.advanceTimersByTimeAsync(1);
    expect(f.expired).toHaveBeenCalledOnce();
    await lost(f);
  });

  it("drops a replacement session that arrives after sign-out", async () => {
    const f = await signedIn();
    f.state.grants = [grantFor([ROOT], { grantId: "renewed" })];
    let release!: () => void;
    f.fetchRdf.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ dataset: new Store() });
        }),
    );
    f.broadcast();
    await vi.waitFor(() => expect(f.fetchRdf).toHaveBeenCalledTimes(2));
    await f.backend.signOut(account);
    release();
    await settle();
    expect(f.expired).not.toHaveBeenCalled();
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
  });

  it("waits, then removes the account, when the binding goes while a replacement session opens", async () => {
    const f = await signedIn();
    f.state.grants = [grantFor([ROOT], { grantId: "renewed" })];
    let release!: () => void;
    f.fetchRdf.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ dataset: new Store() });
        }),
    );
    f.broadcast();
    await vi.waitFor(() => expect(f.fetchRdf).toHaveBeenCalledTimes(2));
    f.revoke(); // No state message: the session's own fence and the re-check notice it.
    release();
    await settle();
    expect(f.expired).not.toHaveBeenCalled();
    await lost(f);
  });

  it("waits, then removes the account, when only the stub's fetch goes while a replacement session opens", async () => {
    const f = await signedIn();
    f.state.grants = [grantFor([ROOT], { grantId: "renewed" })];
    let release!: () => void;
    f.fetchRdf.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ dataset: new Store() });
        }),
    );
    f.broadcast();
    await vi.waitFor(() => expect(f.fetchRdf).toHaveBeenCalledTimes(2));
    delete f.stub.fetch; // The session opens (same WebID), but the page shows no binding.
    release();
    await settle();
    expect(f.expired).not.toHaveBeenCalled();
    await lost(f);
  });

  it("drops a replacement session when another sign-in took over meanwhile", async () => {
    const f = await signedIn();
    f.state.grants = [grantFor([ROOT], { grantId: "renewed" })];
    let release!: () => void;
    f.fetchRdf.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ dataset: new Store() });
        }),
    );
    f.broadcast();
    await vi.waitFor(() => expect(f.fetchRdf).toHaveBeenCalledTimes(2));
    await f.backend.signIn(hint);
    release();
    await settle();
    expect(f.expired).not.toHaveBeenCalled();
    await f.backend.fetchFor(account)(ROOT);
    expect(f.podFetch).toHaveBeenCalledOnce();
  });

  it("treats a window.solid that starts throwing mid-check as gone", async () => {
    const f = await signedIn();
    let reads = 0;
    Object.defineProperty(f.win, "solid", {
      get() {
        if (++reads > 1) throw new Error("hostile getter");
        return f.stub;
      },
    });
    f.win.dispatchEvent(new Event("focus"));
    await lost(f);
  });

  it("ignores a grant read that answers after sign-out", async () => {
    const f = await signedIn();
    let release!: (grants: SolidExtensionGrant[]) => void;
    f.listGrants.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = resolve;
        }),
    );
    f.win.dispatchEvent(new Event("focus"));
    f.win.dispatchEvent(new Event("focus")); // Queues one more check behind the pending read.
    await f.backend.signOut(account);
    release([]);
    await settle();
    expect(f.expired).not.toHaveBeenCalled();
  });

  it("re-checks when a request finds the session stale", async () => {
    const f = await signedIn();
    Object.assign(f.stub, { webId: BOB }); // No state message and no focus yet.
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toEqual(
      new ExtensionSessionError("stale"),
    );
    expect(f.expired).toHaveBeenCalledOnce();
    expect(f.podFetch).not.toHaveBeenCalled();
  });

  it("fails a request whose grant is revoked while it is in flight", async () => {
    const f = await signedIn();
    f.podFetch.mockImplementationOnce(async () => {
      f.revoke();
      f.broadcast();
      return new Response("late bytes");
    });
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toEqual(
      new ExtensionSessionError("stale"),
    );
    await lost(f);
  });

  it("lets a request in flight finish across a renewed grant for the same storage", async () => {
    const f = await signedIn();
    let respond!: (response: Response) => void;
    f.podFetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          respond = resolve;
        }),
    );
    const saving = f.backend.fetchFor(account)(`${ROOT}note`, { method: "PUT", body: "text" });
    await vi.waitFor(() => expect(f.podFetch).toHaveBeenCalledOnce());
    f.state.grants = [grantFor([ROOT], { grantId: "renewed", expiresAt: Date.now() + 120_000 })];
    f.broadcast();
    await vi.waitFor(() => expect(f.fetchRdf).toHaveBeenCalledTimes(2));
    await settle();
    respond(new Response(null, { status: 201 }));
    // The pod applied the write: it is not reported as stale.
    expect((await saving).status).toBe(201);
    expect(f.expired).not.toHaveBeenCalled();
    await f.backend.fetchFor(account)(ROOT);
    expect(f.podFetch).toHaveBeenCalledTimes(2);
  });

  it("still fences a request in flight across a renewal once the account is signed out", async () => {
    const f = await signedIn();
    let respond!: (response: Response) => void;
    f.podFetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          respond = resolve;
        }),
    );
    const saving = f.backend.fetchFor(account)(`${ROOT}note`, { method: "PUT", body: "text" });
    await vi.waitFor(() => expect(f.podFetch).toHaveBeenCalledOnce());
    f.state.grants = [grantFor([ROOT], { grantId: "renewed", expiresAt: Date.now() + 120_000 })];
    f.broadcast();
    await vi.waitFor(() => expect(f.fetchRdf).toHaveBeenCalledTimes(2));
    await settle();
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockImplementation(async () => true);
    await f.backend.signOut(account);
    respond(new Response(null, { status: 201 }));
    await expect(saving).rejects.toEqual(new ExtensionSessionError("stale"));
  });

  it("passes transport errors through without giving up the session", async () => {
    const f = await signedIn();
    f.podFetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Failed to fetch");
    await settle();
    expect(f.expired).not.toHaveBeenCalled();
  });

  it("stops reporting to a listener that unsubscribed", async () => {
    const f = fixture({ granted: true });
    const other = vi.fn();
    f.backend.onExpired(other)();
    await f.backend.signIn(hint);
    f.revoke();
    f.broadcast();
    await lost(f);
    expect(other).not.toHaveBeenCalled();
  });

  it("replaces the watched session on a second sign-in", async () => {
    const f = await signedIn();
    await f.backend.signIn(hint);
    await settle();
    expect(f.expired).not.toHaveBeenCalled(); // The same account: nothing was lost.
    f.revoke();
    f.broadcast();
    await lost(f);
  });

  it("names the account another sign-in replaced, after that sign-in has returned", async () => {
    const f = await signedIn();
    // The extension moved this origin to another profile and no check has run yet.
    f.state.grants = [grantFor(["https://bob.example/"])];
    f.grant(BOB);
    f.fetchRdf.mockResolvedValue({ dataset: new Store() });
    expect(await f.backend.signIn(hint)).toEqual(BOB_ACCOUNT);
    // Not during the sign-in: the provider would discard it when the earlier account goes.
    expect(f.expired).not.toHaveBeenCalled();
    await settle();
    expect(f.expired).toHaveBeenCalledExactlyOnceWith(account.id);
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
    await f.backend.fetchFor(BOB_ACCOUNT)("https://bob.example/");
    expect(f.podFetch).toHaveBeenCalledOnce();
  });

  it("names the replaced account even when the session that replaced it is discarded at once", async () => {
    const f = await signedIn();
    f.state.grants = [grantFor(["https://bob.example/"])];
    f.grant(BOB);
    f.fetchRdf.mockResolvedValue({ dataset: new Store() });
    f.backend.discard(await f.backend.signIn(hint));
    await settle();
    expect(f.expired).toHaveBeenCalledExactlyOnceWith(account.id);
  });

  it("does not name a replaced account that is held again by then", async () => {
    const f = await signedIn();
    f.state.grants = [grantFor(["https://bob.example/"])];
    f.grant(BOB);
    f.fetchRdf.mockResolvedValue({ dataset: new Store() });
    await f.backend.signIn(hint);
    f.state.grants = [grantFor()];
    f.grant();
    expect(await f.backend.signIn(hint)).toEqual({ ...account, name: WEBID });
    await settle();
    expect(f.expired).toHaveBeenCalledExactlyOnceWith(BOB_ACCOUNT.id);
  });

  it("lets go of a session whose sign-in the provider discarded, leaving the binding alone", async () => {
    const f = await signedIn();
    f.backend.discard(BOB_ACCOUNT); // Not the held account: nothing happens.
    await f.backend.fetchFor(account)(ROOT);
    expect(f.podFetch).toHaveBeenCalledOnce();
    f.backend.discard(account);
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
    f.backend.discard(account); // Nothing held.
    f.revoke();
    f.broadcast();
    await vi.advanceTimersByTimeAsync(1200);
    expect(f.expired).not.toHaveBeenCalled();
    expect(f.stub.disconnect).not.toHaveBeenCalled();
  });
});

describe("sign-out", () => {
  it("ends this origin's binding with disconnect and does not report a loss", async () => {
    const f = fixture({ granted: true });
    const signedIn = await f.backend.signIn(hint);
    const fetchPod = f.backend.fetchFor(signedIn);
    await f.backend.signOut(signedIn);
    expect(f.stub.disconnect).toHaveBeenCalledOnce();
    expect(vi.mocked(f.stub.disconnect as () => unknown).mock.contexts[0]).toBe(f.stub);
    expect(f.stub.login).not.toHaveBeenCalled();
    await settle();
    expect(f.expired).not.toHaveBeenCalled();
    await expect(fetchPod(ROOT)).rejects.toThrow("Sign in to continue");
    await f.backend.signOut(signedIn);
    expect(f.stub.disconnect).toHaveBeenCalledOnce();
  });

  it("ignores an account it does not hold", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    await f.backend.signOut({ ...account, id: extensionAccountId(BOB), webId: BOB });
    expect(f.stub.disconnect).not.toHaveBeenCalled();
    await expect(
      f.backend.fetchFor({ ...account, id: extensionAccountId(BOB) })(ROOT),
    ).rejects.toThrow("Sign in to continue");
    await f.backend.fetchFor(account)(ROOT);
    expect(f.podFetch).toHaveBeenCalledOnce();
  });

  it("leaves a binding that now belongs to another profile alone", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    Object.assign(f.stub, { webId: BOB });
    await f.backend.signOut(account);
    expect(f.stub.disconnect).not.toHaveBeenCalled();
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
  });

  const failing = (f: ReturnType<typeof fixture>) =>
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockRejectedValue(new Error("worker"));
  const another = (f: ReturnType<typeof fixture>) =>
    new ExtensionBackend({
      window: f.win,
      storage: f.storage,
      fetch: f.pageFetch,
      fetchRdf: f.fetchRdf,
    });
  const signedOutElsewhere = (f: ReturnType<typeof fixture>, newValue: string | null = "1") =>
    f.win.dispatchEvent(
      Object.assign(new Event("storage"), { key: EXTENSION_SIGNED_OUT_KEY, newValue }),
    );

  it("still marks the sign-out where the page has no randomUUID (an insecure context)", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    failing(f);
    const uuid = vi.spyOn(crypto, "randomUUID").mockImplementation(() => {
      throw new TypeError("crypto.randomUUID is not a function");
    });
    try {
      expect(await leave(f.backend)).toEqual(EXTENSION_STILL_CONNECTED_NOTICE);
    } finally {
      uuid.mockRestore();
    }
    const stored = JSON.parse(String(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY))) as string[];
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatch(/^[0-9a-z]+-[0-9a-z]+$/);
    // The marker still asks for a new approval before the next sign-in.
    const later = another(f);
    vi.mocked(f.stub.requestAccess as () => Promise<{ ok: boolean }>).mockResolvedValueOnce({
      ok: false,
    });
    await expect(later.signIn(hint)).rejects.toEqual(new ExtensionSessionError("not-granted"));
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
  });

  it("says so when the extension keeps the binding, and asks for a new approval to sign in again", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    failing(f);
    // No claim of a disconnect that did not happen: the result names what is left and how to end it.
    expect(await leave(f.backend)).toEqual(EXTENSION_STILL_CONNECTED_NOTICE);
    expect(EXTENSION_STILL_CONNECTED_NOTICE).toEqual({
      notice: expect.stringMatching(/side panel.*Revoke/),
      message: "account.extensionStillConnected",
      persistent: true,
    });
    expect(EXTENSION_STILL_CONNECTED_NOTICE.notice.split(" ").length).toBeLessThanOrEqual(20);
    expect(f.stub.disconnect).toHaveBeenCalledTimes(2); // Tried once more after checking.
    expect(f.listGrants).toHaveBeenCalledTimes(3); // Sign-in, then one check per failed attempt.
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
    // Remembered per origin, without a WebID or any other value.
    // The value is one random marker for this sign-out.
    expect(f.storage.setItem).toHaveBeenCalledExactlyOnceWith(
      EXTENSION_SIGNED_OUT_KEY,
      expect.stringMatching(/^\["[0-9a-f-]{36}"\]$/),
    );

    // The binding is still live, but signing in again takes the extension's consent window,
    // also from another tab or after a reload (a new backend over the same storage).
    const later = another(f);
    expect(f.stub.requestAccess).not.toHaveBeenCalled();
    vi.mocked(f.stub.requestAccess as () => Promise<{ ok: boolean }>).mockResolvedValueOnce({
      ok: false,
    });
    await expect(later.signIn(hint)).rejects.toEqual(new ExtensionSessionError("not-granted"));
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).not.toBeNull(); // Declined: still signed out.
    expect(await later.signIn(hint)).toEqual(account);
    expect(f.stub.requestAccess).toHaveBeenCalledTimes(2);
    // Approved in the extension: the next sign-in is an ordinary one again.
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();
    await later.signIn(hint);
    expect(f.stub.requestAccess).toHaveBeenCalledTimes(2);
  });

  it("does not restore a signed-out account that the list names again", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockResolvedValue(false);
    expect(await leave(f.backend)).toEqual(EXTENSION_STILL_CONNECTED_NOTICE);
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).not.toBeNull();
    // The account list still (or again) names the account: a second tab that never saw a
    // state message (the binding is intact) published its own in-memory list.
    expect(await another(f).restore()).toBeNull();
    expect(f.stub.requestAccess).not.toHaveBeenCalled();
    expect(f.listGrants).toHaveBeenCalledTimes(3); // Sign-in and the two sign-out checks only.
  });

  it("returns at once and treats the account as signed out while the extension has not answered", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    let answer!: (ok: boolean) => void;
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    // No timer has run: neither the redirect nor a following sign-in waits for the extension.
    const result = await f.backend.signOut(account);
    expect(result).toEqual({ later: expect.any(Promise) });
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).not.toBeNull();
    expect(await another(f).restore()).toBeNull();
    // Meanwhile a sign-in is not held up, and takes a new approval.
    expect(await f.backend.signIn(hint)).toEqual(account);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();
    // The extension never ends the earlier binding: the new approval stands, with no notice.
    await vi.advanceTimersByTimeAsync(5000);
    expect(await (result as { later: Promise<unknown> }).later).toBeUndefined();
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();
    // A late answer to the earlier disconnect changes nothing for the new session.
    answer(true);
    await vi.advanceTimersByTimeAsync(DOUBT_MS + 10);
    expect(f.stub.disconnect).toHaveBeenCalledOnce();
    expect(f.expired).not.toHaveBeenCalled();
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();
    await f.backend.fetchFor(account)(ROOT);
    expect(f.podFetch).toHaveBeenCalledOnce();
  });

  /** The worker fails the first disconnect after 3 s (a service worker restart). */
  const failingLate = (f: ReturnType<typeof fixture>) =>
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          setTimeout(() => reject(new Error("worker")), 3000);
        }),
    );

  it("sends no second disconnect once a new sign-in was approved after the sign-out", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    failingLate(f);
    const result = (await f.backend.signOut(account)) as { later: Promise<unknown> };
    // The person signs in again at once and approves in the consent window.
    expect(await f.backend.signIn(hint)).toEqual(account);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();
    await vi.advanceTimersByTimeAsync(3000);
    await vi.advanceTimersByTimeAsync(DOUBT_MS + 10);
    expect(await result.later).toBeUndefined();
    // The new approval stands: the retry would have ended it.
    expect(f.stub.disconnect).toHaveBeenCalledOnce();
    expect(f.expired).not.toHaveBeenCalled();
    expect(f.stub.webId).toBe(WEBID);
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();
    await f.backend.fetchFor(account)(ROOT);
    expect(f.podFetch).toHaveBeenCalledOnce();
  });

  it("sends no second disconnect once another tab's sign-in was approved", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    failingLate(f);
    const result = (await f.backend.signOut(account)) as { later: Promise<unknown> };
    const tabB = another(f);
    const expiredB = vi.fn();
    tabB.onExpired(expiredB);
    expect(await tabB.signIn(hint)).toEqual(account);
    await vi.advanceTimersByTimeAsync(3000);
    await vi.advanceTimersByTimeAsync(DOUBT_MS + 10);
    expect(await result.later).toBeUndefined();
    expect(f.stub.disconnect).toHaveBeenCalledOnce();
    expect(expiredB).not.toHaveBeenCalled();
    expect(f.stub.webId).toBe(WEBID);
  });

  it("sends no second disconnect while a new sign-in is waiting for approval, and keeps the key", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    failingLate(f);
    const result = (await f.backend.signOut(account)) as { later: Promise<unknown> };
    // The consent window is open and not answered yet.
    let approve!: (answer: { ok: boolean }) => void;
    vi.mocked(f.stub.requestAccess as () => Promise<unknown>).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          approve = resolve;
        }),
    );
    const signing = f.backend.signIn(hint);
    await vi.advanceTimersByTimeAsync(5000);
    expect(f.stub.disconnect).toHaveBeenCalledOnce();
    // Nothing was confirmed and nothing approved: the person is still told.
    expect(await result.later).toEqual(EXTENSION_STILL_CONNECTED_NOTICE);
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).not.toBeNull();
    approve({ ok: true });
    expect(await signing).toEqual(account);
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();
  });

  it("leaves the key alone when the disconnect is confirmed while a new sign-in waits for approval", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    let answer!: (ok: boolean) => void;
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const result = (await f.backend.signOut(account)) as { later: Promise<unknown> };
    let approve!: (answer: { ok: boolean }) => void;
    vi.mocked(f.stub.requestAccess as () => Promise<unknown>).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          approve = resolve;
        }),
    );
    const signing = f.backend.signIn(hint);
    answer(true);
    expect(await result.later).toBeUndefined();
    // Only the approval clears the key: until then a silent sign-in stays impossible.
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).not.toBeNull();
    approve({ ok: false });
    await expect(signing).rejects.toThrow();
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).not.toBeNull();
  });

  it("does not restore when another tab signs out while the restore is reading", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    failing(f);
    const tabB = another(f);
    const expiredB = vi.fn();
    tabB.onExpired(expiredB);
    // Tab B is loading: its restore is waiting for the grant list.
    let answer!: (grants: SolidExtensionGrant[]) => void;
    f.listGrants.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const restoring = tabB.restore();
    await vi.advanceTimersByTimeAsync(10);
    // Tab A signs out; tab B holds nothing yet, so the storage event reaches no listener.
    const result = (await f.backend.signOut(account)) as { later: Promise<unknown> };
    signedOutElsewhere(f);
    answer([grantFor()]);
    expect(await restoring).toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result.later).toEqual(EXTENSION_STILL_CONNECTED_NOTICE);
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).not.toBeNull();
    expect(expiredB).not.toHaveBeenCalled();
    await expect(tabB.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
  });

  it("asks for a new approval when another tab signs out during a silent sign-in", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    failing(f);
    const tabB = another(f);
    let answer!: (grants: SolidExtensionGrant[]) => void;
    f.listGrants.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const signing = tabB.signIn(hint);
    await vi.advanceTimersByTimeAsync(10);
    const result = (await f.backend.signOut(account)) as { later: Promise<unknown> };
    signedOutElsewhere(f);
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).not.toBeNull();
    expect(f.stub.requestAccess).not.toHaveBeenCalled();
    answer([grantFor()]);
    // Signed in only through the consent window, which clears the key.
    expect(await signing).toEqual(account);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result.later).toBeUndefined();
  });

  it("does not let an earlier sign-out's late answer clear a later one's key", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    let answer!: (ok: boolean) => void;
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const first = (await f.backend.signOut(account)) as { later: Promise<unknown> };
    await f.backend.signIn(hint);
    failing(f);
    const second = (await f.backend.signOut(account)) as { later: Promise<unknown> };
    answer(true);
    expect(await first.later).toBeUndefined();
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).not.toBeNull();
    expect(await second.later).toEqual(EXTENSION_STILL_CONNECTED_NOTICE);
  });

  it("asks the extension to disconnect even when the page shows no binding for a moment", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    // The extension's transient "no binding"; its worker does not answer the disconnect.
    f.revoke();
    f.broadcast();
    await settle();
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockReturnValue(new Promise(() => {}));
    const leaving = leave(f.backend);
    f.grant(); // The correcting state message.
    f.broadcast();
    expect(await leaving).toEqual(EXTENSION_STILL_CONNECTED_NOTICE);
    expect(f.stub.disconnect).toHaveBeenCalledOnce();
    // Not confirmed gone, so the next sign-in is not a silent one.
    await f.backend.signIn(hint);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
  });

  it("believes the extension's 'there was none' when the page shows no binding either", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    f.revoke();
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockResolvedValue(false);
    expect(await leave(f.backend)).toBeUndefined();
    expect(f.stub.disconnect).toHaveBeenCalledOnce();
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();
  });

  it("retries, then says so, when the page shows no binding and the extension gives no answer", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    f.revoke();
    failing(f);
    expect(await leave(f.backend)).toEqual(EXTENSION_STILL_CONNECTED_NOTICE);
    expect(f.stub.disconnect).toHaveBeenCalledTimes(2);
    expect(f.listGrants).toHaveBeenCalledOnce(); // The stub has no grant list to check.
  });

  it("ends the binding when the session's grant has expired and a renewal is still being checked", async () => {
    const f = fixture({ granted: true });
    f.state.grants = [grantFor([ROOT], { expiresAt: Date.now() + 40 })];
    await f.backend.signIn(hint);
    // Renewed elsewhere (another tab's consent); the re-check's read is slow.
    f.listGrants.mockImplementationOnce(() => new Promise(() => {}));
    f.state.grants = [grantFor([ROOT], { grantId: "renewed" })];
    await vi.advanceTimersByTimeAsync(80);
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toEqual(
      new ExtensionSessionError("stale"),
    );
    expect(await leave(f.backend)).toBeUndefined();
    expect(f.stub.disconnect).toHaveBeenCalledOnce();
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();
  });

  it("says so when the extension has no disconnect to call", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    delete f.stub.disconnect;
    expect(await leave(f.backend)).toEqual(EXTENSION_STILL_CONNECTED_NOTICE);
  });

  it("follows the stored key, so another tab's approval ends the extra consent here too", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockResolvedValue(false);
    await leave(f.backend);
    // Another tab signs in through the consent window and clears the key.
    await another(f).signIn(hint);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();
    await f.backend.signIn(hint);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
  });

  /** A disconnect that answers when the test says so. */
  const answeringLater = (f: ReturnType<typeof fixture>) => {
    let answer!: (ok: boolean) => void;
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    return (ok: boolean) => answer(ok);
  };

  it("does not let one tab's confirmed sign-out clear another tab's key", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    // Both tabs hold the account, and both sign out before either hears of the other.
    const tabB = another(f);
    expect(await tabB.restore()).toEqual(account);
    const answer = answeringLater(f);
    const first = (await f.backend.signOut(account)) as { later: Promise<unknown> };
    failing(f);
    const second = (await tabB.signOut(account)) as { later: Promise<unknown> };
    expect(JSON.parse(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY) ?? "null")).toHaveLength(2);
    // Tab A's disconnect is confirmed: it takes back its own marker and no other.
    answer(true);
    expect(await first.later).toBeUndefined();
    expect(JSON.parse(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY) ?? "null")).toHaveLength(1);
    // Tab B's was not: it still says so, and signing in still takes a new approval.
    await vi.advanceTimersByTimeAsync(5000);
    expect(await second.later).toEqual(EXTENSION_STILL_CONNECTED_NOTICE);
    expect(await another(f).restore()).toBeNull();
    await another(f).signIn(hint);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
    // One approval ends every earlier sign-out, whichever tab made it.
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();
  });

  it("does not take a later sign-out in another tab for its own", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    const answer = answeringLater(f);
    const first = (await f.backend.signOut(account)) as { later: Promise<unknown> };
    // Another tab signs in through the consent window, then signs out; the binding stays.
    const tabB = another(f);
    expect(await tabB.signIn(hint)).toEqual(account);
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();
    failing(f);
    const second = (await tabB.signOut(account)) as { later: Promise<unknown> };
    // Tab A's late answer belongs to a sign-out that the approval already ended.
    answer(true);
    expect(await first.later).toBeUndefined();
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).not.toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await second.later).toEqual(EXTENSION_STILL_CONNECTED_NOTICE);
    expect(f.stub.disconnect).toHaveBeenCalledTimes(3); // Tab A's one, tab B's two.
    expect(await another(f).restore()).toBeNull();
  });

  it("gives no notice for a sign-out that an approval ended, though a later one set the key", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockReturnValueOnce(
      new Promise(() => {}),
    );
    const first = (await f.backend.signOut(account)) as { later: Promise<unknown> };
    // Another tab's approval ends that sign-out; its own sign-out then leaves the binding.
    const tabB = another(f);
    await tabB.signIn(hint);
    failing(f);
    const second = (await tabB.signOut(account)) as { later: Promise<unknown> };
    await vi.advanceTimersByTimeAsync(5000);
    // Only the tab whose sign-out still stands says so.
    expect(await second.later).toEqual(EXTENSION_STILL_CONNECTED_NOTICE);
    expect(await first.later).toBeUndefined();
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).not.toBeNull();
  });

  it.each([
    ["an earlier build's value", "1"],
    ["an empty list", "[]"],
    ["a list of something else", "[1]"],
    ["text that is not JSON", "{"],
  ])("reads %s as signed out, and one approval clears it", async (_label, value) => {
    const f = fixture({ granted: true });
    f.storage.setItem(EXTENSION_SIGNED_OUT_KEY, value);
    expect(await f.backend.restore()).toBeNull();
    expect(f.listGrants).not.toHaveBeenCalled();
    expect(await f.backend.signIn(hint)).toEqual(account);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();
    // A stale marker cannot hide the fresh sign-in after a reload.
    expect(await another(f).restore()).toEqual(account);
  });

  it("keeps a marker it did not set (an earlier build's too) when its own sign-out is confirmed", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    // A tab still on the earlier build signed out; its storage event has not arrived here.
    f.storage.setItem(EXTENSION_SIGNED_OUT_KEY, "1");
    expect(await leave(f.backend)).toBeUndefined();
    expect(f.stub.disconnect).toHaveBeenCalledOnce();
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBe('["1"]');
    expect(await another(f).restore()).toBeNull();
  });

  it("stays signed in when another tab takes its marker back and others remain", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    const changed = (oldValue: string | null, newValue: string | null) =>
      f.win.dispatchEvent(
        Object.assign(new Event("storage"), { key: EXTENSION_SIGNED_OUT_KEY, oldValue, newValue }),
      );
    // A list that only shrinks is a confirmed disconnect elsewhere, not a new sign-out.
    changed('["a","b"]', '["b"]');
    changed('["a","b"]', '["b","a"]');
    expect(f.expired).not.toHaveBeenCalled();
    await f.backend.fetchFor(account)(ROOT);
    // A marker that was not there before is one.
    changed('["b"]', '["b","c"]');
    expect(f.expired).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it("leaves when another tab signs this origin out of the extension", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    // Other keys, and the key being cleared, are not a sign-out.
    f.win.dispatchEvent(Object.assign(new Event("storage"), { key: ACCOUNTS_KEY, newValue: "{}" }));
    signedOutElsewhere(f, null);
    expect(f.expired).not.toHaveBeenCalled();
    signedOutElsewhere(f);
    expect(f.expired).toHaveBeenCalledExactlyOnceWith(undefined);
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
    // The other tab is the one ending the binding.
    expect(f.stub.disconnect).not.toHaveBeenCalled();
    signedOutElsewhere(f); // No longer listening.
    expect(f.expired).toHaveBeenCalledOnce();
  });

  it("remembers the kept binding in memory only while browser storage is blocked", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    const real = [f.storage.getItem, f.storage.setItem, f.storage.removeItem].map((method) =>
      method.getMockImplementation(),
    );
    const methods = [f.storage.getItem, f.storage.setItem, f.storage.removeItem];
    for (const method of methods)
      method.mockImplementation(() => {
        throw new Error("blocked");
      });
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockResolvedValue(false);
    expect(await leave(f.backend)).toEqual(EXTENSION_STILL_CONNECTED_NOTICE);
    expect(await f.backend.signIn(hint)).toEqual(account);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
    await f.backend.signIn(hint);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
    // Storage works again, but it never received this sign-out's marker: the tab still
    // remembers it, so signing in takes a new approval, which ends the stand-in.
    await leave(f.backend);
    methods.forEach((method, index) => {
      method.mockImplementation(real[index] as never);
    });
    await f.backend.signIn(hint);
    expect(f.stub.requestAccess).toHaveBeenCalledTimes(2);
    await f.backend.signIn(hint);
    expect(f.stub.requestAccess).toHaveBeenCalledTimes(2);
  });

  it("remembers the kept binding in this tab when the marker cannot be written but the key can be read", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    // A full quota: writes throw, reads answer.
    const write = f.storage.setItem.getMockImplementation();
    f.storage.setItem.mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    failing(f);
    expect(await leave(f.backend)).toEqual(EXTENSION_STILL_CONNECTED_NOTICE);
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull(); // Nothing was stored.
    // This tab restores nothing and its next sign-in asks for a new approval.
    expect(await f.backend.restore()).toBeNull();
    expect(f.stub.requestAccess).not.toHaveBeenCalled();
    expect(await f.backend.signIn(hint)).toEqual(account);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
    // Approved: the stand-in is gone and the next sign-in is an ordinary one.
    await f.backend.signIn(hint);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
    // A confirmed disconnect ends the stand-in too.
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockImplementationOnce(async () => true);
    expect(await leave(f.backend)).toBeUndefined();
    await f.backend.signIn(hint);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
    // So does a later sign-out whose marker is stored: storage decides again.
    await leave(f.backend);
    f.storage.setItem.mockImplementation(write as never);
    await f.backend.signIn(hint);
    expect(f.stub.requestAccess).toHaveBeenCalledTimes(2);
    expect(await leave(f.backend)).toEqual(EXTENSION_STILL_CONNECTED_NOTICE);
    f.storage.removeItem(EXTENSION_SIGNED_OUT_KEY); // Another tab's approval.
    await f.backend.signIn(hint);
    expect(f.stub.requestAccess).toHaveBeenCalledTimes(2);
  });

  it("gives no notice for an unstored sign-out that an approval ended while storage is blocked", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    for (const method of [f.storage.getItem, f.storage.setItem, f.storage.removeItem])
      method.mockImplementation(() => {
        throw new Error("blocked");
      });
    failingLate(f);
    const { later } = (await f.backend.signOut(account)) as { later: Promise<unknown> };
    // Approved again before the extension answered: the stand-in is gone with the approval.
    await f.backend.signIn(hint);
    expect(f.stub.requestAccess).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await later).toBeUndefined();
    expect(f.stub.disconnect).toHaveBeenCalledOnce();
  });

  it("does not let an earlier sign-out's late answer end an unstored later one", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    let answer!: (ok: boolean) => void;
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const first = (await f.backend.signOut(account)) as { later: Promise<unknown> };
    await f.backend.signIn(hint);
    f.storage.setItem.mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    failing(f);
    const second = (await f.backend.signOut(account)) as { later: Promise<unknown> };
    answer(true);
    expect(await first.later).toBeUndefined();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await second.later).toEqual(EXTENSION_STILL_CONNECTED_NOTICE);
    await f.backend.signIn(hint);
    expect(f.stub.requestAccess).toHaveBeenCalledTimes(2);
  });

  it("treats an unreadable grant list as a binding that is still there", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    failing(f);
    f.listGrants.mockRejectedValue(new Error("worker"));
    expect(await leave(f.backend)).toEqual(EXTENSION_STILL_CONNECTED_NOTICE);
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).not.toBeNull();
  });

  it("is an ordinary sign-out when a disconnect that failed is found to have happened", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    // The reply was lost, and the extension was removed or handed the origin to another profile.
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockImplementation(async () => {
      f.grant(BOB);
      throw new Error("worker");
    });
    expect(await leave(f.backend)).toBeUndefined();
    expect(f.stub.disconnect).toHaveBeenCalledOnce();
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();

    // Or the page still shows the binding and the extension lists no storage grant for it.
    const g = fixture({ granted: true });
    await g.backend.signIn(hint);
    vi.mocked(g.stub.disconnect as () => Promise<boolean>).mockImplementation(async () => {
      g.state.grants = [];
      return false;
    });
    expect(await leave(g.backend)).toBeUndefined();
    expect(g.stub.disconnect).toHaveBeenCalledOnce();
    expect(g.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();
    await expect(g.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
  });

  it("is an ordinary sign-out when the second disconnect succeeds", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockRejectedValueOnce(
      new Error("worker"),
    );
    expect(await leave(f.backend)).toBeUndefined();
    expect(f.stub.disconnect).toHaveBeenCalledTimes(2);
    expect(f.storage.getItem(EXTENSION_SIGNED_OUT_KEY)).toBeNull();
    await settle();
    expect(f.expired).not.toHaveBeenCalled();
  });

  it("gives a silent extension five seconds in all, not five per step", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockReturnValue(new Promise(() => {}));
    f.listGrants.mockReturnValue(new Promise(() => {}));
    const { later } = (await f.backend.signOut(account)) as { later: Promise<unknown> };
    const settled = vi.fn();
    void later.then(settled);
    await vi.advanceTimersByTimeAsync(4999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledExactlyOnceWith(EXTENSION_STILL_CONNECTED_NOTICE);
    expect(f.stub.disconnect).toHaveBeenCalledOnce();
    expect(f.listGrants).toHaveBeenCalledOnce(); // No time left for a check or a second try.
  });

  it("stops a slow grant check at the deadline and does not try again", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    // The disconnect fails after four seconds; the check then has one second, not two.
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockImplementation(
      () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error("worker")), 4000)),
    );
    f.listGrants.mockReturnValue(new Promise(() => {}));
    const { later } = (await f.backend.signOut(account)) as { later: Promise<unknown> };
    const settled = vi.fn();
    void later.then(settled);
    await vi.advanceTimersByTimeAsync(4999);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledExactlyOnceWith(EXTENSION_STILL_CONNECTED_NOTICE);
    expect(f.stub.disconnect).toHaveBeenCalledOnce();
  });
});
