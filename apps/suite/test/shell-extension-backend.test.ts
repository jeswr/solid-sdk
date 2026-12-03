// AUTHORED-BY Claude Fable 5.2
import { DataFactory, Store } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExtensionSessionError, STORAGE_CLASS } from "../src/lib/session/extension-pod-session";
import {
  EXTENSION_CHANNEL,
  EXTENSION_READY_EVENT,
  type SolidExtensionGrant,
} from "../src/lib/session/extension-session";
import { ACCOUNTS_KEY } from "../src/shell/lib/accounts-store";
import {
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
  const storage = {
    getItem: vi.fn((_key: string): string | null =>
      JSON.stringify({ activeId: remembered[0]?.id ?? null, accounts: remembered }),
    ),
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
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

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
    await expect(f.backend.restore()).rejects.toEqual(new ExtensionSessionError("unavailable"));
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
    await vi.waitFor(() => expect(f.expired).toHaveBeenCalledOnce());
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
    expect(f.expired).toHaveBeenCalledOnce(); // At once, without waiting for a grant read.
    await lost(f);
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
    expect(f.expired).toHaveBeenCalledOnce();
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
    expect(f.expired).toHaveBeenCalledOnce();
    expect(other).not.toHaveBeenCalled();
  });

  it("replaces the watched session on a second sign-in", async () => {
    const f = await signedIn();
    await f.backend.signIn(hint);
    f.revoke();
    f.broadcast();
    await settle();
    expect(f.expired).toHaveBeenCalledOnce();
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

  it("reports a failed disconnect and still lets go of the session", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockRejectedValue(new Error("worker"));
    await expect(f.backend.signOut(account)).rejects.toThrow("worker");
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
  });

  it("stops waiting for a disconnect that never answers", async () => {
    const f = fixture({ granted: true });
    await f.backend.signIn(hint);
    vi.useFakeTimers();
    vi.mocked(f.stub.disconnect as () => Promise<boolean>).mockReturnValue(new Promise(() => {}));
    const leaving = expect(f.backend.signOut(account)).rejects.toThrow("Read timed out");
    await vi.advanceTimersByTimeAsync(5000);
    await leaving;
    await expect(f.backend.fetchFor(account)(ROOT)).rejects.toThrow("Sign in to continue");
  });
});
