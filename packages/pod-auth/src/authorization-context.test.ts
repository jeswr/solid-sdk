// AUTHORED-BY Claude Opus 5.5
// sst-b160: ui.getCode receives the issuer and account an authorization is for.
import { afterEach, expect, test, vi } from "vitest";
import { createAccountManager } from "./accounts.js";
import { type AuthorizationRequestContext, createPodAuth, type PodAuthOptions } from "./index.js";
import { createMemoryStore, createMockLwsAs, createMockOp } from "./testing.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function fixture(
  transform?: (op: ReturnType<typeof createMockOp>) => typeof fetch,
  protectedUrls: string[] = [],
) {
  const op = createMockOp({ refreshTokens: true, requireInteraction: true, protectedUrls });
  vi.stubGlobal("fetch", transform?.(op) ?? op.fetch);
  const contexts: (AuthorizationRequestContext | undefined)[] = [];
  const ui = {
    getWebId: vi.fn(async () => op.webId!),
    getCode: vi.fn(async (url: URL, signal: AbortSignal, context?: AuthorizationRequestContext) => {
      contexts.push(context);
      return await op.getCode(url, signal);
    }),
  };
  const options: PodAuthOptions = {
    clientId: op.clientId,
    redirectUri: op.redirectUri,
    storage: { sessions: createMemoryStore(), caches: createMemoryStore() },
    boundary: { roots: [op.root], automatic: false },
    ui,
  };
  return { op, ui, options, contexts };
}

test("a WebID login names its issuer and WebID", async () => {
  const f = fixture();
  await createPodAuth(f.options).login({ webId: f.op.webId });
  expect(f.contexts).toEqual([{ issuer: f.op.issuer, webId: f.op.webId, sessionScope: null }]);
});

test("a login that prompts for the WebID names the prompted WebID", async () => {
  const f = fixture();
  await createPodAuth(f.options).login();
  expect(f.ui.getWebId).toHaveBeenCalledOnce();
  expect(f.contexts).toEqual([{ issuer: f.op.issuer, webId: f.op.webId, sessionScope: null }]);
});

test("an issuer-only login names the issuer and no WebID", async () => {
  const f = fixture();
  await createPodAuth(f.options).login({ issuer: f.op.issuer });
  expect(f.contexts).toEqual([{ issuer: f.op.issuer, webId: null, sessionScope: null }]);
});

test("a later reactive authorization names the signed-in account's selection", async () => {
  const other = "https://pod.example/other/";
  const f = fixture(undefined, [other]);
  const auth = createPodAuth({ ...f.options, boundary: { roots: [f.op.root, other] } });
  await auth.login({ webId: f.op.webId });
  expect((await auth.fetch(other + "private")).status).toBe(200);
  expect(f.contexts).toEqual([
    { issuer: f.op.issuer, webId: f.op.webId, sessionScope: null },
    { issuer: f.op.issuer, webId: f.op.webId, sessionScope: null },
  ]);
});

test("a first reactive sign-in with no hint names the WebID the user just chose", async () => {
  const f = fixture();
  const auth = createPodAuth(f.options);
  expect((await auth.fetch(f.op.root + "private")).status).toBe(200);
  expect(f.ui.getWebId).toHaveBeenCalledOnce();
  expect(f.contexts).toEqual([{ issuer: f.op.issuer, webId: f.op.webId, sessionScope: null }]);
});

test("an account manager's authorization names the account's own session scope", async () => {
  const f = fixture();
  const manager = createAccountManager(f.options);
  try {
    await manager.add({ webId: f.op.webId });
    const [context] = f.contexts;
    expect(context).toMatchObject({ issuer: f.op.issuer, webId: f.op.webId });
    expect(context?.sessionScope).toMatch(/^[0-9a-f-]{36}$/);
  } finally {
    manager.dispose();
  }
});

test("an authorization endpoint two issuers advertise is attributed to neither", async () => {
  const second = "https://second-op.example/";
  const f = fixture((op) => async (input, init) => {
    const request = new Request(input, init);
    if (request.url === `${second}.well-known/openid-configuration`) {
      const metadata = await (
        await op.fetch(`${op.issuer}.well-known/openid-configuration`)
      ).json();
      return Response.json({ ...metadata, issuer: second });
    }
    return await op.fetch(request);
  });
  const auth = createPodAuth(f.options);
  await auth.login({ issuer: f.op.issuer });
  await auth.logout();
  f.ui.getCode.mockImplementationOnce(async (_url, _signal, context) => {
    f.contexts.push(context);
    throw new Error("refused by host");
  });
  await expect(auth.login({ issuer: second })).rejects.toThrow("refused by host");
  expect(f.contexts.at(-1)).toEqual({ issuer: null, webId: null, sessionScope: null });
});

test("metadata without an authorization endpoint never reaches getCode", async () => {
  const f = fixture((op) => async (input, init) => {
    const request = new Request(input, init);
    if (request.url === `${op.issuer}.well-known/openid-configuration`) {
      const { authorization_endpoint: _omitted, ...metadata } = await (
        await op.fetch(request)
      ).json();
      return Response.json(metadata);
    }
    return await op.fetch(request);
  });
  await expect(createPodAuth(f.options).login({ issuer: f.op.issuer })).rejects.toThrow(
    "authorization_endpoint",
  );
  expect(f.ui.getCode).not.toHaveBeenCalled();
});

// sst-f721: concurrent upgrades for different accounts at one issuer cannot be told apart by the
// authorization URL, so neither authorization names an account (never the other's).
test("concurrent reactive sign-ins for different accounts at one issuer name no WebID", async () => {
  const other = "https://pod.example/other/";
  const bob = "https://id.example/bob";
  const f = fixture(undefined, [other]);
  f.ui.getWebId.mockResolvedValueOnce(f.op.webId!).mockResolvedValueOnce(bob);
  let release: () => void = () => {};
  const both = new Promise<void>((resolve) => {
    release = resolve;
  });
  f.ui.getCode.mockImplementation(async (_url, _signal, context) => {
    f.contexts.push(context);
    if (f.contexts.length === 2) release();
    await Promise.race([both, new Promise((resolve) => setTimeout(resolve, 2000))]);
    throw new Error("refused by host");
  });
  const auth = createPodAuth({ ...f.options, boundary: { roots: [f.op.root, other] } });
  const results = await Promise.allSettled([
    auth.fetch(f.op.root + "private"),
    auth.fetch(other + "private"),
  ]);
  expect(results.map(({ status }) => status)).toEqual(["rejected", "rejected"]);
  expect(f.ui.getWebId).toHaveBeenCalledTimes(2);
  expect(f.contexts).toEqual([
    { issuer: f.op.issuer, webId: null, sessionScope: null },
    { issuer: f.op.issuer, webId: null, sessionScope: null },
  ]);
});

// sst-f721: the LWS path records its selection for the ID-token authorization too.
test("a first LWS sign-in with no hint names the WebID the user just chose", async () => {
  const op = createMockOp({ requireInteraction: true });
  const as = createMockLwsAs({
    challenge: "resource_metadata",
    subject: {
      issuer: op.issuer,
      subject: op.subject,
      clientId: op.clientId,
      publicKey: op.publicKey,
      tokenType: "id_token",
    },
  });
  vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    return new URL(request.url).origin === new URL(as.issuer).origin
      ? as.fetch(request)
      : op.fetch(request);
  });
  const contexts: (AuthorizationRequestContext | undefined)[] = [];
  const ui = {
    getWebId: vi.fn(async () => op.webId!),
    getCode: vi.fn(async (url: URL, signal: AbortSignal, context?: AuthorizationRequestContext) => {
      contexts.push(context);
      return await op.getCode(url, signal);
    }),
  };
  const auth = createPodAuth({
    clientId: op.clientId,
    redirectUri: op.redirectUri,
    boundary: { roots: [as.root], automatic: false },
    lws: { subject: "oidc-id-token" },
    ui,
  });
  expect((await auth.fetch(as.root + "private")).status).toBe(200);
  expect(ui.getWebId).toHaveBeenCalledOnce();
  expect(contexts).toEqual([{ issuer: op.issuer, webId: op.webId, sessionScope: null }]);
});
