// AUTHORED-BY Claude Opus 5.6
import { afterEach, describe, expect, test, vi } from "vitest";
import { createPodAuth } from "./index.js";
import { createMemoryStore, createMockOp } from "./testing.js";
import type { KvStore, PodAuthOptions } from "./types.js";

// What the owner gets above their own pod. Community Solid Server answers there 401 without
// credentials, 403 to an agent without access, 404 for a missing name to one that may read, and
// 400 for a token it does not accept.

const ROOT = "https://pod.example/alice/";
/** The only address the call may use: a random name in the folder that holds the pod. */
const BESIDE =
  /^https:\/\/pod\.example(?::8443\/people)?\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const challenge = (value = 'DPoP algs="ES256"', status = 401) =>
  new Response(null, { status, headers: { "www-authenticate": value } });
const status = (code: number, headers?: Record<string, string>) =>
  new Response(null, { status: code, ...(headers && { headers }) });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Answer = (request: Request, signedIn: boolean) => Response | Promise<Response>;

function fixture(
  answer: Answer = (_, signedIn) => (signedIn ? status(403) : challenge()),
  extra: Partial<PodAuthOptions> = {},
  config: Parameters<typeof createMockOp>[0] = {},
) {
  const op = createMockOp({ refreshTokens: true, ...config });
  const held: { revocation: Promise<void>; refresh?: (signal: AbortSignal) => Promise<void> } = {
    revocation: Promise.resolve(),
  };
  const above: Request[] = [];
  const all: Request[] = [];
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    all.push(request);
    if (request.url === `${op.issuer}revoke`) await held.revocation;
    if (request.url === `${op.issuer}token` && held.refresh !== undefined) {
      const { signal } = request;
      const response = await op.fetch(request); // The issuer has rotated the refresh token.
      await held.refresh(signal);
      return response;
    }
    if (!BESIDE.test(request.url)) return await op.fetch(request);
    above.push(request);
    return await answer(request, request.headers.has("authorization"));
  });
  const options: PodAuthOptions = {
    clientId: op.clientId,
    redirectUri: op.redirectUri,
    storage: { sessions: createMemoryStore(), caches: createMemoryStore() },
    ui: { getWebId: vi.fn(async () => op.webId!), getCode: vi.fn(op.getCode) },
    ...extra,
  };
  const auth = createPodAuth(options);
  const ask = (storage = ROOT, signal?: AbortSignal) =>
    auth.accessAboveStorage!(storage, signal && { signal });
  return {
    op,
    held,
    above,
    all,
    options,
    auth,
    ask,
    login: () => auth.login({ webId: op.webId! }),
  };
}

describe("closed", () => {
  test("only a 403 to the account's own token: one HEAD beside the pod, twice sent", async () => {
    const f = fixture();
    const identity = await f.login();
    const events = vi.fn();
    f.auth.on("challenge", events);
    await f.auth.fetch(`${ROOT}private`);
    events.mockClear();
    const before = f.all.length;
    expect(await f.ask()).toBe("closed");
    // Nothing else is asked of anyone: no discovery, sign-in or renewal.
    expect(f.all.slice(before)).toEqual(f.above);
    expect(f.above).toHaveLength(2);
    const [first, second] = f.above as [Request, Request];
    expect(first.url).toBe(second.url);
    expect([first.headers.has("authorization"), first.headers.has("dpop")]).toEqual([false, false]);
    const token = second.headers.get("authorization");
    expect(token).toMatch(/^DPoP /);
    expect(token).toBe(
      f.all.findLast((r) => r.url === `${ROOT}private`)!.headers.get("authorization"),
    );
    for (const request of f.above) {
      expect(request.method).toBe("HEAD");
      expect(request.credentials).toBe("omit");
      expect(request.cache).toBe("no-store");
    }
    expect(first.redirect).toBe("error");
    expect(second.redirect).toBe("manual"); // The engine refuses a credentialed redirect itself.
    expect(f.options.ui.getCode).toHaveBeenCalledOnce();
    expect(events).not.toHaveBeenCalled();
    // The boundary gained nothing: the same address stays without credentials for `fetch`.
    expect((await f.auth.fetch(first.url)).status).toBe(401);
    expect(f.above.at(-1)!.headers.has("authorization")).toBe(false);
    expect((await f.auth.identity())?.storages).toEqual(identity.storages);
  });

  test("a new name each time, also for preemptive sessions and after a restore", async () => {
    const f = fixture(undefined, { preemptive: true });
    await f.login();
    expect(await f.ask()).toBe("closed");
    const restored = createPodAuth(f.options);
    await restored.restore();
    expect(await restored.accessAboveStorage!(ROOT)).toBe("closed");
    expect(new Set(f.above.map(({ url }) => url)).size).toBe(2);
    expect(f.above.map((r) => r.headers.has("authorization"))).toEqual([false, true, false, true]);
    expect(f.options.ui.getCode).toHaveBeenCalledOnce();
  });

  test("a deeper pod is asked about in its own folder, on its own port", async () => {
    const root = "https://pod.example:8443/people/alice/";
    const f = fixture(undefined, {}, { storages: [root] });
    await f.login();
    expect(await f.ask(root)).toBe("closed");
    expect(f.above).toHaveLength(2);
    expect(f.above[0]!.url).toContain("https://pod.example:8443/people/");
  });
});

describe("open", () => {
  test.each([
    ["a missing name to a stranger", 404, 404],
    ["a server that says 200 to everything", 200, 200],
    ["a missing name to signed-in accounts only", undefined, 404],
    ["anything at all to signed-in accounts only", undefined, 200],
  ])("%s", async (_, anonymous, signedIn) => {
    const f = fixture((_request, credentialed) =>
      credentialed ? status(signedIn) : anonymous === undefined ? challenge() : status(anonymous),
    );
    await f.login();
    expect(await f.ask()).toBe("open");
    expect(f.above).toHaveLength(anonymous === undefined ? 2 : 1);
  });
});

describe("a pod at its origin's root", () => {
  test("has nothing above it, and nothing is asked", async () => {
    const root = "https://alice.example/";
    const f = fixture(undefined, {}, { storages: [root] });
    await f.login();
    const before = f.all.length;
    expect(await f.ask(root)).toBe("none");
    expect(f.all).toHaveLength(before);
  });
});

describe("unknown", () => {
  test.each<[string, Answer, number]>([
    // No credentials went out, so nothing says what the account would get.
    ["403 without a challenge", () => status(403), 1],
    // A page may not see the scheme, so the token is tried; the 401 to it still says nothing.
    ["401 without a scheme", () => status(401), 2],
    ["Basic", () => challenge('Basic realm="pod"'), 1],
    // The account's token was not accepted. Nor is the session made to renew it.
    ["401 to the token", () => challenge(), 2],
    ["400 to the token", (_, signedIn) => (signedIn ? status(400) : challenge()), 2],
    // Other protocols are not used here, so their credentials never leave.
    ["UMA", () => challenge('UMA as_uri="https://pod.example/", ticket="t"'), 1],
    ["LWS", () => challenge('Bearer resource_metadata="https://pod.example/meta"'), 1],
    ["429", () => status(429), 1],
    ["503", () => status(503), 1],
    ["503 to the token", (_, signedIn) => (signedIn ? status(503) : challenge()), 2],
    ["a redirect", () => status(302, { location: "https://evil.example/" }), 1],
    [
      "a redirect of the token",
      (_, signedIn) =>
        signedIn ? status(307, { location: "https://evil.example/" }) : challenge(),
      2,
    ],
    ["a dropped connection", () => Promise.reject(new TypeError("Failed to fetch")), 1],
  ])("%s", async (_, answer, sent) => {
    const f = fixture(answer);
    await f.login();
    const { refreshes } = f.op.stats;
    expect(await f.ask()).toBe("unknown");
    expect(f.above).toHaveLength(sent);
    expect(f.all.some(({ url }) => url.startsWith("https://evil.example"))).toBe(false);
    expect(f.op.stats).toMatchObject({ refreshes, authorizations: 1, exchanges: 0 });
    expect(f.options.ui.getCode).toHaveBeenCalledOnce();
    // Still signed in.
    expect((await f.auth.fetch(`${ROOT}private`)).status).toBe(200);
  });

  test("anything that is not exactly a storage of the WebID is refused without a request", async () => {
    const configured = "https://pod.example/other/";
    const f = fixture(undefined, {
      boundary: { roots: [configured], storageEndpoints: ["/account/", "/api"] },
    });
    await f.login();
    await f.auth.grantResource!("https://bob.example/shared/");
    const before = f.all.length;
    for (const storage of [
      configured,
      "https://pod.example/account/",
      "https://pod.example/api",
      "https://bob.example/shared/",
      `${ROOT}notes/`,
      "https://pod.example/",
      "https://pod.example/alice",
      "https://pod.example/./alice/",
      `${ROOT}?`,
      `${ROOT}#`,
      "https://evil.example/alice/",
      "https://pod.example.evil.example/alice/",
      "not a url",
      "",
      undefined as unknown as string,
    ])
      expect(await f.auth.accessAboveStorage!(storage), String(storage)).toBe("unknown");
    expect(f.all).toHaveLength(before);
  });

  test("a storage that only the application configured is not one", async () => {
    const f = fixture(undefined, { boundary: { roots: [ROOT], automatic: false } });
    await f.login();
    expect(await f.ask()).toBe("unknown");
    expect(f.above).toEqual([]);
  });

  test("the application's own boundary policy has a veto", async () => {
    const f = fixture(undefined, { boundary: { eligible: (url) => url.href.startsWith(ROOT) } });
    await f.login();
    expect(await f.ask()).toBe("unknown");
    expect(f.above).toEqual([]);
  });

  test("without a Solid-OIDC session: before login, on LWS, after logout and disposal", async () => {
    const f = fixture();
    expect(await f.ask()).toBe("unknown");
    await f.login();
    await f.auth.fetch(`${ROOT}lws`);
    expect((await f.auth.identity())?.protocol).toBe("lws");
    expect(await f.ask()).toBe("unknown");
    await f.auth.logout();
    expect(await f.ask()).toBe("unknown");
    f.auth.dispose!();
    expect(await f.ask()).toBe("unknown");
    expect(f.above).toEqual([]);
    expect(f.options.ui.getCode).toHaveBeenCalledOnce();
  });

  test("a sign-out on another page counts", async () => {
    const f = fixture();
    await f.login();
    await createPodAuth(f.options).logout();
    expect(await f.ask()).toBe("unknown");
    expect(f.above).toEqual([]);
  });

  test("never opens an issuer picker or a sign-in", async () => {
    const values = new Map<string, unknown>();
    const caches: KvStore = {
      getItem: async (key) => (values.get(key) as object) ?? null,
      setItem: async (key, value) => void values.set(key, value),
      removeItem: async (key) => void values.delete(key),
    };
    const chooseIssuer = vi.fn(async (issuers: string[]) => issuers[0]!);
    const f = fixture(
      undefined,
      { storage: { sessions: createMemoryStore(), caches } },
      { issuers: ["https://op.example/", "https://other.example/"] },
    );
    f.options.ui.chooseIssuer = chooseIssuer;
    await f.login();
    expect(await f.ask()).toBe("closed");
    expect(chooseIssuer).toHaveBeenCalledOnce();
    values.clear();
    expect(await f.ask()).toBe("unknown");
    expect(chooseIssuer).toHaveBeenCalledOnce();
    expect(f.options.ui.getCode).toHaveBeenCalledOnce();
  });

  test("a session that can no longer be renewed is not replaced by a sign-in", async () => {
    const f = fixture();
    await f.login();
    f.op.failRefresh("server_error");
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3_600_000);
    expect(await f.ask()).toBe("unknown");
    expect(f.above.every((request) => !request.headers.has("authorization"))).toBe(true);
    expect(f.options.ui.getCode).toHaveBeenCalledOnce();
  });
});

describe("endings while it waits", () => {
  /** A server that takes the first (or the credentialed) request and never answers. */
  const silent = (from: "stranger" | "token") => {
    const asked = Promise.withResolvers<void>();
    const answer: Answer = (_, signedIn) => {
      if (!signedIn && from === "token") return challenge();
      asked.resolve();
      return new Promise<Response>(() => {});
    };
    return { asked: asked.promise, answer };
  };

  test("a server that never answers is unknown after the deadline, even one that ignores it", async () => {
    const { asked, answer } = silent("token");
    const f = fixture(answer);
    await f.login();
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(deadline.signal);
    const result = f.ask();
    await asked;
    expect(timeout).toHaveBeenCalledWith(10_000);
    deadline.abort(new DOMException("Too late", "TimeoutError"));
    expect(await result).toBe("unknown");
  });

  test("the caller's own abort rejects with its reason, before and during", async () => {
    const { asked, answer } = silent("stranger");
    const f = fixture(answer);
    await f.login();
    const reason = new Error("closed the window");
    await expect(f.ask(ROOT, AbortSignal.abort(reason))).rejects.toBe(reason);
    expect(f.above).toEqual([]);
    const controller = new AbortController();
    const result = f.ask(ROOT, controller.signal);
    await asked;
    controller.abort(reason);
    await expect(result).rejects.toBe(reason);
  });

  test.each([
    "stranger",
    "token",
  ] as const)("a sign-out while the %s's request is out ends it, revocation finished or not", async (stage) => {
    for (const slow of [false, true]) {
      const asked = Promise.withResolvers<void>();
      const proceed = Promise.withResolvers<void>();
      const revoked = Promise.withResolvers<void>();
      const f = fixture(
        async (_, signedIn) => {
          if (signedIn === (stage === "token")) {
            asked.resolve();
            await proceed.promise;
          }
          return signedIn ? status(403) : challenge();
        },
        {},
        { revocation: true },
      );
      await f.login();
      const result = f.ask();
      await asked.promise;
      if (slow) f.held.revocation = revoked.promise;
      const leaving = f.auth.logout();
      if (!slow) await leaving;
      proceed.resolve();
      expect(await result).toBe("unknown");
      revoked.resolve();
      await leaving;
      expect(f.above.filter((r) => r.headers.has("authorization"))).toHaveLength(
        stage === "token" ? 1 : 0,
      );
      expect(f.options.ui.getCode).toHaveBeenCalledOnce();
    }
  });
});

// The deadline and the caller's signal used to reach the refresh grant. When one fired after the
// issuer had rotated the refresh token, the new one was lost, and the next refresh, with the used
// one, ended the session.
describe("a token refresh that is running when it ends", () => {
  /** Signed in with an expired token; the issuer answers a refresh only once `answer` resolves. */
  const refreshing = async () => {
    const f = fixture();
    await f.login();
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3_600_000);
    const rotated = Promise.withResolvers<AbortSignal>();
    const answer = Promise.withResolvers<void>();
    f.held.refresh = async (signal) => {
      rotated.resolve(signal);
      // As a real fetch does, the answer is lost once its signal fires.
      const lost = new Promise<never>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
      await Promise.race([answer.promise, lost]);
    };
    return { ...f, rotated: rotated.promise, answer: answer.resolve };
  };

  test.each(["deadline", "caller"] as const)("the %s does not cut it off", async (ended) => {
    const f = await refreshing();
    const ending = new AbortController();
    const reason = new DOMException("Too late", "TimeoutError");
    if (ended === "deadline") vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(ending.signal);
    const result = f.ask(ROOT, ended === "caller" ? ending.signal : undefined);
    const signal = await f.rotated;
    ending.abort(reason);
    // The caller has its answer although the issuer has not given one.
    if (ended === "caller") await expect(result).rejects.toBe(reason);
    else expect(await result).toBe("unknown");
    expect(signal.aborted).toBe(false);
    f.answer();
    delete f.held.refresh;
    expect((await f.auth.nonInteractiveFetch(`${ROOT}private`)).status).toBe(200);
    // The ended call never sent the token it had asked for.
    expect(f.above).toHaveLength(1);
    expect(f.above[0]!.headers.has("authorization")).toBe(false);
    // One refresh served both, its token was kept, and the next one succeeds too.
    expect(f.op.stats).toMatchObject({ refreshes: 1, reuse: 0 });
    vi.spyOn(Date, "now").mockReturnValue(Date.now() + 3_600_000);
    expect(await f.ask()).toBe("closed");
    expect(f.op.stats).toMatchObject({ refreshes: 2, reuse: 0, authorizations: 1 });
    expect(await f.auth.identity()).not.toBeNull();
  });

  test.each(["logout", "dispose"] as const)("%s still does", async (ending) => {
    const f = await refreshing();
    const result = f.ask();
    const signal = await f.rotated;
    const left = f.auth[ending]!();
    expect(await result).toBe("unknown");
    await left;
    expect(signal.aborted).toBe(true);
    expect(f.above).toHaveLength(1);
  });

  test("the request with the token carries the call's own signal again", async () => {
    const asked = Promise.withResolvers<void>();
    const f = fixture((_, signedIn) => {
      if (!signedIn) return challenge();
      asked.resolve();
      return new Promise<Response>(() => {});
    });
    await f.login();
    const controller = new AbortController();
    const result = f.ask(ROOT, controller.signal);
    await asked.promise;
    expect(f.above[1]!.signal.aborted).toBe(false);
    controller.abort(new Error("stop"));
    await expect(result).rejects.toThrow("stop");
    expect(f.above[1]!.signal.aborted).toBe(true);
  });
});

test("a DPoP nonce challenge gets one more HEAD, to the same address with a new proof", async () => {
  const claims = (request: Request) =>
    JSON.parse(
      Buffer.from(request.headers.get("dpop")!.split(".")[1]!, "base64url").toString(),
    ) as Record<string, unknown>;
  const f = fixture((request, signedIn) => {
    if (!signedIn) return challenge();
    if (claims(request)["nonce"] === "n1") return status(403);
    return status(401, {
      "www-authenticate": 'DPoP error="use_dpop_nonce"',
      "dpop-nonce": "n1",
    });
  });
  await f.login();
  expect(await f.ask()).toBe("closed");
  expect(f.above).toHaveLength(3);
  expect(new Set(f.above.map(({ url }) => url)).size).toBe(1);
  expect(claims(f.above[1]!)["jti"]).not.toBe(claims(f.above[2]!)["jti"]);
});
