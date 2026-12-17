// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-wire)
import { createMemoryStore, createMockOp } from "@jeswr/pod-auth/testing";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRealPodLogin, realPodIdentity } from "../src/real-pod-auth.js";
import { waitForCode } from "../src/real-sign-in.js";

const shop = "https://shop.example";
const rpc = "https://rpc.example";
const proxy = "https://model.example";

beforeEach(() => {
  vi.stubEnv("VITE_ERRAND_SHOP_ORIGIN", shop);
  vi.stubEnv("VITE_ERRAND_RPC_URL", `${rpc}/testnet`);
  vi.stubEnv("VITE_ERRAND_MODEL_PROXY", `${proxy}/api/model`);
  vi.stubEnv("VITE_ERRAND_POD_ORIGIN", undefined);
  vi.stubEnv("VITE_ERRAND_OIDC_ORIGIN", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function signInFixture(config: NonNullable<Parameters<typeof createMockOp>[0]>) {
  const op = createMockOp(config);
  const requests: Request[] = [];
  const fetch: typeof globalThis.fetch = (input, init) => {
    const request = new Request(input, init);
    requests.push(request.clone());
    if (request.url === "https://id.example/private") {
      return Promise.resolve(
        new Response(null, { status: 401, headers: { "www-authenticate": "DPoP" } }),
      );
    }
    return op.fetch(request);
  };
  vi.stubGlobal("fetch", fetch);
  const login = createRealPodLogin({
    clientId: op.clientId,
    redirectUri: op.redirectUri,
    storage: { sessions: createMemoryStore(), caches: createMemoryStore() },
    ui: {
      getWebId: async () => {
        throw new Error("Unexpected WebID prompt");
      },
      getCode: op.getCode,
    },
  });
  return { ...login, op, requests };
}

it("detaches the popup opener before navigating and retrieves the callback with the retained handle", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("window", { setInterval: globalThis.setInterval });
  const authorization = new URL("https://issuer.example/authorize");
  const callback = new URL("https://errand.example/errand-auth-callback.html");
  const returned = `${callback.href}?code=example&state=example`;
  const popup = {
    opener: {},
    location: {
      href: "about:blank",
      replace: vi.fn((href: string) => {
        expect(popup.opener).toBeNull();
        popup.location.href = href;
      }),
    },
    closed: false,
    history: { replaceState: vi.fn() },
    close: vi.fn(),
  };
  try {
    const code = waitForCode(
      popup as unknown as Window,
      authorization,
      callback,
      new AbortController().signal,
    );
    expect(popup.location.replace).toHaveBeenCalledExactlyOnceWith(authorization.href);
    popup.location.href = returned;
    await vi.advanceTimersByTimeAsync(200);
    await expect(code).resolves.toBe(returned);
    expect(popup.history.replaceState).toHaveBeenCalledExactlyOnceWith(null, "", callback.href);
    expect(popup.close).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it.each([
  {
    account: "alice",
    issuer: "https://issuer-one.example/",
    storage: "https://pod-one.example/alice/",
    byWebId: true,
  },
  {
    account: "bob",
    issuer: "https://issuer-two.example/",
    storage: "https://pod-two.example/bob/",
    byWebId: false,
  },
  {
    account: "carol",
    issuer: "https://issuer-three.example/",
    storage: "https://pod-three.example/carol/",
    byWebId: false,
    quickPick: true,
  },
])("signs in to $account's storage and sends its token only within that root", async ({
  account,
  issuer,
  storage,
  byWebId,
  quickPick,
}) => {
  const webId = `https://id.example/${account}#me`;
  // Even a profile that advertises Errand's services as its storage cannot grant them credentials.
  const serviceRoots = [shop, rpc, proxy, `${proxy}.`].map((origin) => `${origin}/claimed/`);
  const external = [
    ...serviceRoots.map((root) => `${root}private`),
    `${issuer}private`,
    "https://id.example/private",
    "https://unrelated.example/private",
    new URL("/sibling/private", storage).href,
  ];
  const own = `${storage}private`;
  const { auth, login, op, requests } = signInFixture({
    webId,
    issuer,
    storages: [storage, ...serviceRoots],
    protectedUrls: [own, ...external],
  });
  const selected = byWebId ? webId : issuer;
  const identity = await login(
    selected,
    AbortSignal.timeout(10_000),
    quickPick ? "issuer" : undefined,
  );
  expect(realPodIdentity(identity)).toEqual({ webId, storage });
  expect(identity.issuer).toBe(issuer);
  expect(op.stats.authorizations).toBe(1);
  expect((await auth.nonInteractiveFetch(own)).status).toBe(200);
  for (const url of external) {
    expect((await auth.nonInteractiveFetch(url)).status).toBe(401);
    const sent = requests.filter((request) => request.url === url);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.headers.has("authorization")).toBe(false);
    expect(sent[0]?.headers.has("dpop")).toBe(false);
  }
  const authorized = requests.filter((request) => request.headers.has("authorization"));
  expect(authorized.map((request) => request.url)).toEqual([own]);
  expect(authorized[0]?.headers.get("authorization")?.startsWith("DPoP ")).toBe(true);
  expect(authorized[0]?.headers.has("dpop")).toBe(true);
});

it("keeps both exact-origin pins and requires one eligible storage", async () => {
  const pod = "https://pod-one.example";
  const issuer = "https://issuer-one.example/";
  const webId = "https://id.example/alice#me";
  const storage = `${pod}/alice/`;
  const extra = "https://another-pod.example/alice/";
  vi.stubEnv("VITE_ERRAND_POD_ORIGIN", pod);
  const { login } = signInFixture({ webId, issuer, storages: [storage, extra] });
  const identity = await login(webId, AbortSignal.timeout(10_000));
  expect(identity.storages).toEqual([storage]);
  expect(realPodIdentity(identity)).toBeNull();
  vi.stubEnv("VITE_ERRAND_OIDC_ORIGIN", issuer);
  expect(realPodIdentity(identity)).toEqual({ webId, storage });
  expect(realPodIdentity({ ...identity, storages: [] })).toBeNull();
  expect(realPodIdentity({ ...identity, storages: [storage, extra] })).toBeNull();
});
